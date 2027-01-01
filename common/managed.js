// Public browser client for a managed OAuth service. It has no Node or
// renderer-server dependencies. The application decides when to renew.
import { signInUrl, finishSignIn } from '../table/cognito.js';
import { discoverLogin, managedSession, nextRefreshToken, tokenRequest, sessionResource } from './oauth.js';

export async function managedLogin({scope,redirect,...settings},storage=sessionStorage,send=fetch) {
  if (typeof scope !== 'string' || !scope.trim() || typeof redirect !== 'string')
    throw Error('Configure the exact callback and requested scope.');
  const callback = new URL(redirect);
  if (callback.hash || callback.username || callback.password ||
      (callback.protocol !== 'https:' && !(callback.protocol === 'http:' &&
       ['127.0.0.1','localhost','[::1]'].includes(callback.hostname))))
    throw Error('Use an HTTPS or loopback callback.');
  const config = await discoverLogin(settings,send);
  if (config.flow !== 'managed') throw Error('Select a managed OAuth authorization server.');
  const options = () => ({redirect:'error',cache:'no-store',credentials:'omit',
    signal:AbortSignal.timeout(10000)});
  async function retire(token) {
    try {
      const r = await send(config.host+'/v1/session',{...options(),method:'DELETE',
        headers:{Authorization:'Bearer '+token}});
      return r.ok || r.status===401;
    } catch { return false; }
  }
  async function revoke(token) {
    if (!token) return true;
    if (!config.revocationEndpoint) return false;
    try {
      const r = await send(config.revocationEndpoint,{...options(),method:'POST',
        body:new URLSearchParams({client_id:config.clientId,token})});
      return r.ok;
    } catch { return false; }
  }
  async function accept(response, allowed, started) {
    const grant = managedSession(response,allowed);
    const expiresAt = Math.floor(started/1000)*1000 + grant.expires_in*1000;
    const resource=sessionResource(grant.scope);
    const check = await send(config.host+'/v1/'+resource,{...options(),
      headers:{Authorization:'Bearer '+grant.access_token}});
    if (!check.ok || !Array.isArray((await check.json())[resource]) || Date.now() >= expiresAt)
      throw Error('The resource did not accept this session.');
    return Object.freeze({...grant,expiresAt});
  }
  async function finish(params) {
    const login = await finishSignIn(config,redirect,params,storage,send,scope);
    let credential = nextRefreshToken(login.managed);
    let current, pending, closing, refused = false;
    try { current = await accept(login.managed,scope,login.started); }
    catch (error) { await revoke(credential); throw error; }
    async function replace() {
      const started = Date.now();
      const response = await send(config.tokenEndpoint,tokenRequest(config,{
        grant_type:'refresh_token',refresh_token:credential,scope:current.scope
      }));
      if (!response.ok) {
        if (response.status < 500 && response.status !== 429) refused = true;
        throw Error('The login service could not renew this session.');
      }
      const result = await response.json();
      let candidate;
      try {
        credential = nextRefreshToken(result,credential);
        candidate = await accept(result,current.scope,started);
        if (candidate.access_token === current.access_token)
          throw Error('Expected a replacement PIMS session.');
      } catch (error) { refused = true; throw error; }
      if (closing) {
        await retire(candidate.access_token);
        throw Error('This login ended during renewal.');
      }
      const old = current;
      current = candidate;
      await retire(old.access_token);
      return candidate;
    }
    return {
      get current() { return !closing && Date.now() < current.expiresAt ? current : undefined; },
      get canRenew() { return !!credential && !closing && !refused; },
      async renew() {
        if (closing || !credential || refused) throw Error('Sign in to renew this session.');
        pending ??= replace().finally(()=>{ pending=undefined; });
        return pending;
      },
      signOut() {
        // Wait for a possible rotation, then revoke the latest credential.
        closing ??= (async()=>{
          await pending?.catch(()=>{});
          const results = await Promise.all([retire(current.access_token),revoke(credential)]);
          current = credential = undefined;
          return results.every(Boolean);
        })();
        return closing;
      }
    };
  }
  return {authorize:()=>signInUrl(config,redirect,storage,scope),finish};
}
