const key = 'pims.cognito.pending';
const encode = (bytes) => btoa(String.fromCharCode(...bytes))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function signInUrl(config, redirect, storage) {
  const verifier = random();
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const state = random(), nonce = random();
  const url = new URL('/oauth2/authorize', config.domain);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: config.clientId, redirect_uri: redirect,
    scope: 'openid', prompt: 'login', state, nonce,
    code_challenge_method: 'S256', code_challenge: encode(new Uint8Array(bytes))
  });
  storage.setItem(key, JSON.stringify({
    ...config, redirect, state, verifier, nonce, deadline: Date.now() + 10 * 60_000
  }));
  return url;
}

export function signOutUrl(config, redirect) {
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
    throw Error('Cognito did not return a readable ID token.');
  }
}

export async function finishSignIn(config, redirect, params, storage, send = fetch) {
  const saved = storage.getItem(key);
  storage.removeItem(key);
  const pending = JSON.parse(saved);
  if (!pending || Date.now() >= pending.deadline ||
      params.getAll('state').length !== 1 || params.get('state') !== pending.state ||
      pending.redirect !== redirect || pending.host !== config.host ||
      pending.clientId !== config.clientId || pending.issuer !== config.issuer ||
      pending.domain !== config.domain) {
    throw Error('This sign-in has expired or belongs to a different tab. Please sign in again.');
  }
  if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code')) {
    throw Error('Cognito did not complete sign-in. Please try again.');
  }
  const response = await send(config.domain + '/oauth2/token', {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: config.clientId,
      redirect_uri: redirect, code: params.get('code'), code_verifier: pending.verifier
    })
  });
  if (!response.ok) throw Error('Cognito could not redeem this code. Please sign in again.');
  // Discard the provider access and refresh tokens. PIMS verifies the signature at exchange.
  const { id_token: jwt } = await response.json();
  const claims = readClaims(jwt);
  if (claims?.nonce !== pending.nonce || claims.iss !== config.issuer ||
      claims.aud !== config.clientId || claims.token_use !== 'id' ||
      typeof claims.sub !== 'string' || !claims.sub.trim() ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) {
    throw Error('The identity response did not match this sign-in.');
  }
  return { jwt, subject: claims.sub, username: claims['cognito:username'] || claims.sub };
}
