import { discoverLogin } from './oauth.js';
import { renewalSettings } from './renewal.js';

// Only the renderer operator chooses the endpoints that receive a code or ID token.
export function publicLogin(env) {
  const {
    PIMS_COGNITO_HOST: host,
    PIMS_COGNITO_POOL_ID: pool,
    PIMS_COGNITO_CLIENT_ID: clientId,
    PIMS_COGNITO_PREFIX: prefix
  } = env;
  if (![host, pool, clientId, prefix].some(Boolean)) return null;
  const region = /^([a-z]{2}(?:-[a-z]+)+-\d+)_[a-zA-Z0-9]+$/.exec(pool ?? '')?.[1];
  if (
    !region ||
    !/^[a-z0-9]{1,128}$/.test(clientId ?? '') ||
    !/^[a-z0-9-]{1,63}$/.test(prefix ?? '') ||
    !host
  ) {
    throw Error('Configure the PIMS host, Cognito pool ID, app client ID and domain prefix together.');
  }
  const url = new URL(host);
  if (
    host !== url.origin ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  ) {
    throw Error('PIMS_COGNITO_HOST must be an HTTPS origin or an HTTP loopback origin.');
  }
  return {
    host,
    renewal: renewalSettings(env),
    clientId,
    issuer: 'https://cognito-idp.' + region + '.amazonaws.com/' + pool,
    domain: 'https://' + prefix + '.auth.' + region + '.amazoncognito.com',
    ...(env.PIMS_USE_REGISTERED_LOGOUT === '4174' ? { logout: 'http://127.0.0.1:4174/' } : {})
  };
}

// Resolve only deployment configuration, once before accepting requests.
export async function loginConfig(env, send = fetch) {
  const {PIMS_AUTH_HOST:host, PIMS_AUTH_CLIENT_ID:clientId, PIMS_OIDC_ISSUER:issuer,
    PIMS_AUTH_SERVER:server, PIMS_AUTH_DISCOVER:selection} = env;
  const cognito = publicLogin(env);
  if (![host, clientId, issuer, server, selection].some(value => value !== undefined)) return cognito;
  if (cognito || ![undefined,'false','true'].includes(selection))
    throw Error('Configure one login route and use true or false for discovery.');
  const config = await discoverLogin({host,clientId,issuer,server,discover:selection==='true'},send);
  return {...config,renewal:renewalSettings(env)};
}
