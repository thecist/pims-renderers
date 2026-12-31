import { tokenRequest } from './oauth.js';
const key = 'pims.cognito.pending';
const encode = (bytes) => btoa(String.fromCharCode(...bytes))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function signInUrl(config, redirect, storage, scope) {
  const verifier = random();
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const state = random(), nonce = random();
  const managed = config.flow === 'managed';
  if (managed && !scope) throw Error('Choose a PIMS scope before signing in.');
  const url = config.authorizationEndpoint
    ? new URL(config.authorizationEndpoint) : new URL('/oauth2/authorize', config.domain);
  const params = {
    response_type:'code', client_id:config.clientId, redirect_uri:redirect, state,
    ...(managed ? {scope,resource:config.host} : {scope:'openid',nonce}),
    ...(!config.flow && {prompt:'login'}),
    code_challenge_method:'S256', code_challenge:encode(new Uint8Array(bytes))
  };
  for (const [name,value] of Object.entries(params)) url.searchParams.set(name,value);
  storage.setItem(key, JSON.stringify({
    ...config, redirect, state, verifier, nonce, requestedScope:scope, deadline: Date.now() + 10 * 60_000
  }));
  return url;
}

export function signOutUrl(config, redirect) {
  if (config.flow) return new URL(redirect);
  const url = new URL('/logout', config.domain);
  url.search = new URLSearchParams({ client_id: config.clientId, logout_uri: redirect });
  return url;
}

function readClaims(token) {
  try {
    const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(part), c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw Error('The provider did not return a readable ID token.');
  }
}

export async function finishSignIn(config, redirect, params, storage, send = fetch, scope) {
  const saved = storage.getItem(key);
  storage.removeItem(key);
  const pending = JSON.parse(saved);
  if (!pending || Date.now() >= pending.deadline ||
      params.getAll('state').length !== 1 || params.get('state') !== pending.state ||
      pending.redirect !== redirect || pending.host !== config.host ||
      pending.clientId !== config.clientId || pending.issuer !== config.issuer ||
      pending.domain !== config.domain || pending.flow !== config.flow ||
      pending.authorizationServer !== config.authorizationServer ||
      pending.authorizationEndpoint !== config.authorizationEndpoint ||
      pending.tokenEndpoint !== config.tokenEndpoint ||
      (config.flow === 'managed' && (!scope || scope !== pending.requestedScope)) ||
      (config.requireIssuer && !params.has('iss')) ||
      (params.has('iss') && (params.getAll('iss').length !== 1 ||
        params.get('iss') !== (config.authorizationServer ?? config.issuer)))) {
    throw Error('This sign-in has expired or belongs to a different tab. Please sign in again.');
  }
  if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code')) {
    throw Error('The provider did not complete sign-in. Please try again.');
  }
  const started = Date.now();
  const code = params.get('code');
  if (config.renewal) {
    const response = await rendererAuth('', {code, verifier:pending.verifier,
      ...(config.flow === 'managed' ? {scope} : {nonce:pending.nonce})}, send);
    if (!response.ok) throw Error('Could not redeem this code. Please sign in again.');
    const result = await response.json();
    const {id_token,renewal} = result;
    if (config.flow === 'managed') return {managed:result,started,renewal};
    return {...identityFor(config,id_token,pending.nonce), ...(renewal && {renewal})};
  }
  const response = await send(config.tokenEndpoint ?? config.domain + '/oauth2/token',
    tokenRequest(config,{grant_type:'authorization_code',redirect_uri:redirect,
      code,code_verifier:pending.verifier}));
  if (!response.ok) throw Error('Could not redeem this code. Please sign in again.');
  if (config.flow === 'managed') return {managed:await response.json(),started};
  // A static client without the renewal service retains no provider credentials.
  return identityFor(config, (await response.json()).id_token, pending.nonce);
}

export function rendererAuth(id, data, send = fetch) {
  if (id && !/^[\w-]{32}$/.test(id)) throw Error('Invalid renewal session.');
  const proof = globalThis.document?.querySelector?.('meta[name="pages-window"]')?.content;
  return send('/auth/session' + (id ? '/' + id : ''), {
    method:'POST', redirect:'error', credentials:'same-origin', cache:'no-store',
    headers:{'Content-Type':'application/json', ...(proof && {'X-Pages-Window':proof})}, body:JSON.stringify(data),
    signal:AbortSignal.timeout(12000)
  });
}

// The initial response must carry the PKCE flow's nonce. A refreshed ID token
// may omit it. The renderer server checks it if supplied. PIMS verifies the JWT.
export function identityFor(config, jwt, nonce, subject) {
  const claims = readClaims(jwt);
  if (!claims || (subject === undefined ? claims.nonce !== nonce :
        claims.sub !== subject || (nonce && claims.nonce !== undefined && claims.nonce !== nonce)) ||
      claims.iss !== config.issuer ||
      claims.aud !== config.clientId || (claims.azp !== undefined && claims.azp !== config.clientId) ||
      ((config.flow !== 'oidc' || claims.token_use !== undefined) && claims.token_use !== 'id') ||
      typeof claims.sub !== 'string' || !claims.sub.trim() ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) {
    throw Error('The identity response did not match this sign-in.');
  }
  return { jwt, subject: claims.sub, username: claims['cognito:username'] || claims.preferred_username || claims.sub };
}
