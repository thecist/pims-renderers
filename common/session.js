import { managedSession, sessionResource } from './oauth.js';
import { identityFor, rendererAuth } from './cognito.js';

// Each renderer resumes only its own scoped PIMS session in this tab. Never
// serialize the provider response or any part of a collaborative document.
const slot = () => 'pims.session.v1:' + location.pathname;
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));

// IndexedDB holds only a non-exportable, origin-local Web Crypto key. A copy
// of Web Storage alone cannot be used as a bearer. Same-origin code remains
// trusted, just as it is while the renderer is making authenticated requests.
async function storageKey() {
  const candidate = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('pims.session-keys', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys').put(candidate, 'browser');
    open.onerror = open.onblocked = () => reject(Error('Session storage unavailable.'));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const read = db.transaction('keys').objectStore('keys').get('browser');
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

function algorithm(config, scope, iv) {
  const {host,issuer,clientId,domain,flow} = config;
  const context = [slot(),host,issuer,clientId,domain,scope];
  if (flow) context.push(flow,config.authorizationServer,config.authorizationEndpoint,config.tokenEndpoint);
  const additionalData = encode(context);
  return { name: 'AES-GCM', iv, additionalData };
}

export function hasSession() {
  try { return !!sessionStorage.getItem(slot()); } catch { return false; }
}

export function forgetSession() {
  try { sessionStorage.removeItem(slot()); } catch { /* Storage blocked. */ }
}

export async function restoreSession(config, scope) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(slot()));
    const data = await crypto.subtle.decrypt(
      algorithm(config, scope, bytes(saved.iv)), await storageKey(), bytes(saved.data)
    );
    const session = JSON.parse(new TextDecoder().decode(data));
    if (Number.isSafeInteger(session.expiresAt) && session.expiresAt > Date.now()) return session;
  } catch {
    // Corrupt, from another configuration, or the browser key is gone.
  }
  forgetSession();
}

async function fromService(config, response, scope, started, renewal, previous) {
  const {access_token:bearer, expires_in:seconds, scope:grantedScope} =
    managedSession(response,previous?.grantedScope ?? scope);
  if (previous?.bearer === bearer) throw Error('Expected a replacement PIMS session.');
  const expiresAt = Math.floor(started / 1000) * 1000 + seconds * 1000;
  if (expiresAt <= Date.now()) throw Error('The returned session has expired.');
  // PIMS bearers are opaque. Check a candidate against only the configured
  // host, without replacing the editor's current bearer or replaying a write.
  const resource=sessionResource(grantedScope);
  const check = await fetch(config.host + '/v1/'+resource, {
    headers:{Authorization:'Bearer ' + bearer}, credentials:'omit', redirect:'error',
    cache:'no-store', signal:AbortSignal.timeout(10000)
  });
  if (!check.ok || !Array.isArray((await check.json())[resource]) || expiresAt <= Date.now())
    throw Error('The PIMS host did not accept this session.');
  // This random preference key identifies one login, never an account.
  return {bearer, expiresAt, grantedScope, renewal, username:'PIMS session',
    managedKey:previous?.managedKey ?? crypto.randomUUID()};
}

// Rotating a bearer preserves the login. Forget pending downloads at logout
// or expiry, even when the same account immediately connects again.
export function loginGuard() {
  let epoch=0;
  return {
    capture(){const saved=epoch;return ()=>saved===epoch;},
    end(){++epoch;}
  };
}

export async function exchange(api, user, scope, config) {
  try {
    const session = config?.flow === 'managed'
      ? await fromService(config,user.managed,scope,user.started,user.renewal)
      : await requestSession(api,user,scope);
    await saveSession(session,config,scope);
    return session;
  } catch (error) {
    void revokeRenewal(user.renewal);
    throw error;
  }
}

async function requestSession(api, { jwt, username, subject, renewal }, scope) {
  // Count from the request, not from the response or the most recent reload.
  const started = Math.floor(Date.now() / 1000) * 1000;
  const response = await api('/v1/token', 'POST', {
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    subject_token: jwt,
    scope
  });
  const { access_token: bearer, expires_in: seconds } = response ?? {};
  if (typeof bearer !== 'string' || !bearer.trim() ||
      !Number.isInteger(seconds) || seconds < 1 || seconds > 900)
    throw Error('Sign-in did not return a usable session.');
  const session = { bearer, username, subject, expiresAt: started + seconds * 1000 };
  if (session.expiresAt <= Date.now()) throw Error('This session has expired. Please sign in again.');
  if (renewal) session.renewal = renewal;
  return session;
}

async function saveSession(session, config, scope, current = () => true) {
  // A manually entered host has no operator-configured destination on reload.
  if (config) {
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(algorithm(config, scope, iv), await storageKey(), encode(session));
      if (current()) sessionStorage.setItem(slot(), JSON.stringify({ iv: base64(iv), data: base64(data) }));
    } catch {
      // Quota or storage restrictions should not prevent in-memory sign-in.
      if (current()) forgetSession();
    }
  }
}

// Closing a tab or losing storage may strand a handle until the bounded
// server timeout. A deliberate sign-out also asks the provider to revoke it.
export async function revokeRenewal(id) {
  if (!id) return true;
  try { return (await rendererAuth(id,{op:'end'})).ok; }
  catch { return false; }
}

async function endBearer(host, bearer) {
  try {
    await fetch(host + '/v1/session', {
      method:'DELETE', headers:{Authorization:'Bearer ' + bearer},
      redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(5000)
    });
  } catch { /* The retired bearer still has its original host deadline. */ }
}

// Renew the same login and scope without replaying the action that caused
// activity. Old sessions and approvals are never transferred to a new bearer.
export function trackSession(session, config, scope, api, {change, expire, busy}) {
  let deadline, attempt, stopped, renewing = false, active = false, lastTouch = 0;
  const events = new AbortController();
  const id = config?.renewal && session.renewal;
  const idle = config?.renewal?.idleSeconds * 1000;
  let due;
  function stop() {
    if (!stopped) {
      events.abort();
      clearTimeout(deadline);
      clearTimeout(attempt);
      // Sign-out must not navigate away while an exchange can still return
      // a bearer. A late response is retired below, never installed.
      stopped = Promise.all([revokeRenewal(id), renewing]).then(([ok]) => ok);
    }
    return stopped;
  }
  function schedule() {
    clearTimeout(deadline);
    clearTimeout(attempt);
    const left = session.expiresAt - Date.now();
    deadline = setTimeout(() => {
      stop();
      forgetSession();
      expire();
    }, Math.max(0,left));
    if (id && left > 2000) {
      due = session.expiresAt - Math.min(60000, Math.floor(left / 3));
      attempt = setTimeout(renew, due - Date.now());
    }
  }
  function retry() {
    clearTimeout(attempt);
    attempt = setTimeout(renew, 3000);
  }
  function activity(event) {
    if (!event.isTrusted || document.hidden || Date.now() >= session.expiresAt) return;
    active = true;
    if (Date.now() - lastTouch >= Math.min(30000, idle / 3)) {
      lastTouch = Date.now();
      rendererAuth(id,{op:'touch'}).catch(() => {});
    }
    if (Date.now() >= due && !renewing) {
      clearTimeout(attempt);
      attempt = setTimeout(renew, 0);
    }
  }
  async function renew() {
    if (stopped || renewing || !active || document.hidden || Date.now() >= session.expiresAt) return;
    // A permission change can be applied only by the session that initiated it.
    if (busy()) return retry();
    active = false;
    renewing = replaceSession();
    try { await renewing; }
    finally { renewing = false; }
  }
  async function replaceSession() {
    try {
      const started = Date.now();
      const response = await rendererAuth(id,{op:'renew'});
      if (stopped && config.flow !== 'managed') return;
      if (!response.ok) {
        if (response.status === 503 || response.status === 409) {
          active = true;
          retry();
        } else events.abort();
        return;
      }
      const result = await response.json();
      let next;
      if (config.flow === 'managed') {
        next = await fromService(config,result,scope,started,id,session);
      } else {
        const user = identityFor(config,result.id_token,undefined,session.subject);
        if (stopped || Date.now() >= session.expiresAt) return;
        next = await requestSession(api, {...user,renewal:id}, scope);
      }
      if (stopped || busy() || Date.now() >= session.expiresAt) {
        await endBearer(config.host,next.bearer);
        if (!stopped) {
          active = true;
          retry();
        }
        return;
      }
      const old = session;
      session = next;
      change(next);
      schedule();
      await saveSession(next,config,scope,() => !stopped && session === next);
      await endBearer(config.host,old.bearer);
    } catch {
      // The original session remains usable until its own expiry. Never
      // replay a failed host request or discard an editor's unsent work.
      events.abort();
    }
  }
  if (id) {
    for (const type of ['keydown','pointerdown','wheel','input','touchstart'])
      document.addEventListener(type,activity,{capture:true, passive:true, signal:events.signal});
  }
  schedule();
  return stop;
}
