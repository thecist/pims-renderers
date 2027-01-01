import { scopeFor, consoleScope } from './library.js';
import { managedSession, nextRefreshToken, tokenRequest } from './oauth.js';
import { randomBytes } from 'node:crypto';
import { identityFor } from './cognito.js';

export function renewalSettings(env) {
  function seconds(value, fallback) {
    const n = Number(value ?? fallback);
    if (!Number.isSafeInteger(n) || n < 1 || n > 86400 * 365)
      throw Error('Use a positive number of seconds up to one year for each renewal limit.');
    return n;
  }
  return {
    idleSeconds: seconds(env.PIMS_RENEW_IDLE_SECONDS, 600),
    maxSeconds: seconds(env.PIMS_RENEW_MAX_SECONDS, 3600)
  };
}

// Only this renderer process retains provider refresh tokens. Each login gets
// both a tab-local selector and an HttpOnly cookie on its own path.
export function renewalRoutes(config, {send = fetch, now = Date.now, consoleLogin = false} = {}) {
  const sessions = new Map();
  const { idleSeconds, maxSeconds } = config.renewal;
  const path = '/auth/session';
  const random = () => randomBytes(24).toString('base64url');
  const managed = config.flow === 'managed';
  const scopes = new Set([scopeFor(true,true),scopeFor(true,false),scopeFor(false,false)]);
  if(consoleLogin){
    for(const flags of [{actions:true},{delivery:true},{actions:true,delivery:true}])
      scopes.add(consoleScope(true,flags));
  }
  const endpoint = config.tokenEndpoint ?? config.domain + '/oauth2/token';
  const revocation = config.flow ? config.revocationEndpoint : config.domain + '/oauth2/revoke';
  const grant = fields => send(endpoint, tokenRequest(config,fields));
  async function revoke(token) {
    if (!revocation) return false;
    try {
      const response = await send(revocation, {
        method:'POST', redirect:'error', credentials:'omit', cache:'no-store',
        signal:AbortSignal.timeout(10000),
        body:new URLSearchParams({client_id:config.clientId, token})
      });
      return response.ok;
    } catch { return false; }
  }
  function remove(id, entry) {
    sessions.delete(id);
    clearTimeout(entry.timer);
    return revoke(entry.token);
  }
  function remaining(entry) {
    return Math.min(entry.until, entry.last + idleSeconds * 1000) - now();
  }
  function schedule(id, entry) {
    clearTimeout(entry.timer);
    const delay = remaining(entry);
    if (delay <= 0) return void remove(id,entry);
    entry.timer = setTimeout(() => schedule(id,entry), Math.min(delay, 2147483647));
    entry.timer.unref();
  }

  return async (req, res) => {
    const finish = (status, data) => {
      res.writeHead(status, {'Cache-Control':'no-store','Content-Type':'application/json',
        'X-Content-Type-Options':'nosniff'});
      res.end(data ? JSON.stringify(data) : undefined);
    };
    let origin;
    try { origin = new URL(req.headers.origin); } catch { return finish(403); }
    if (req.method !== 'POST' || origin.origin !== req.headers.origin ||
        origin.host !== req.headers.host ||
        (origin.protocol !== 'https:' && !(origin.protocol === 'http:' &&
          ['localhost','127.0.0.1','[::1]'].includes(origin.hostname))) ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        req.headers['content-type'] !== 'application/json') return finish(403);
    let input;
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 16384) return finish(413);
      }
      input = JSON.parse(raw);
    } catch { return finish(400); }
    if (!input || typeof input !== 'object') return finish(400);
    const cookie = (id, value, ttl) => res.setHeader('Set-Cookie',
      'pims=' + value + '; HttpOnly; SameSite=Strict; Path=' + path + '/' + id +
      '; Max-Age=' + ttl + (origin.protocol === 'https:' ? '; Secure' : ''));

    if (req.url === path) {
      const {code, verifier, nonce, scope} = input;
      if (typeof code !== 'string' || !code || typeof verifier !== 'string' ||
          !/^[\w-]{43}$/.test(verifier) || (managed ? !scopes.has(scope) :
            typeof nonce !== 'string' || !/^[\w-]{43}$/.test(nonce))) return finish(400);
      let token;
      try {
        const response = await grant({grant_type:'authorization_code',
          code, code_verifier:verifier, redirect_uri:origin.origin+'/'});
        if (!response.ok) return finish(403);
        const result = await response.json();
        token = nextRefreshToken(result);
        const subject = managed ? undefined : identityFor(config,result.id_token,nonce).subject;
        const credentials = managed ? managedSession(result,scope) : {id_token:result.id_token};
        if (!token) return finish(200, credentials);
        const id = random();
        const entry = {secret:random(), origin:origin.origin, token, subject, nonce, scope:credentials.scope,
          last:now(), until:now() + maxSeconds * 1000};
        sessions.set(id,entry);
        schedule(id,entry);
        cookie(id,entry.secret,maxSeconds);
        return finish(200, {...credentials, renewal:id});
      } catch {
        if (typeof token === 'string' && token) void revoke(token);
        return finish(502);
      }
    }

    const id = req.url.slice(path.length + 1);
    const entry = sessions.get(id);
    if (!entry || entry.origin !== origin.origin ||
        !req.headers.cookie?.split(/;\s*/).includes('pims=' + entry.secret)) return finish(403);
    const close = () => {
      cookie(id,'',0);
      return remove(id,entry);
    };
    if (input.op === 'end') return finish(await close() ? 204 : 502);
    if (remaining(entry) <= 0) {
      void close();
      return finish(403);
    }
    if (input.op === 'touch') {
      entry.last = now();
      schedule(id,entry);
      return finish(204);
    }
    if (input.op !== 'renew') return finish(400);
    if (entry.busy) return finish(409);
    entry.busy = true;
    try {
      const response = await grant({grant_type:'refresh_token', refresh_token:entry.token,
        ...(managed && {scope:entry.scope})});
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) return finish(503);
        void close();
        return finish(403);
      }
      const result = await response.json();
      entry.token = nextRefreshToken(result,entry.token);
      // A sign-out or timeout can race the provider. Never reinsert the entry.
      if (sessions.get(id) !== entry || remaining(entry) <= 0) {
        void close();
        return finish(403);
      }
      if (managed) {
        const credentials = managedSession(result,entry.scope);
        entry.scope = credentials.scope;
        return finish(200,credentials);
      }
      const {id_token} = result;
      identityFor(config,id_token,entry.nonce,entry.subject);
      return finish(200, {id_token});
    } catch {
      void close();
      return finish(502);
    } finally {
      entry.busy = false;
    }
  };
}
