// These helpers use Web APIs only. No identity trust or endpoint is derived
// from a callback, bearer, account label or arbitrary query parameter.
function https(value, identifier = false) {
  if (typeof value !== 'string' || !value || value !== value.trim() ||
      value.includes('#') || (identifier && value.includes('?'))) throw Error('Invalid OAuth URL.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password)
    throw Error('OAuth discovery and endpoints require HTTPS without credentials.');
  return url;
}

async function metadata(url, send) {
  const res = await send(url, {
    cache:'no-store', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{Accept:'application/json'}
  });
  if (!res.ok || !/^application\/json\b/i.test(res.headers.get('content-type') ?? ''))
    throw Error('Cannot read the configured login metadata.');
  return res.json();
}

function supports(meta, field, value) {
  const list = meta[field];
  if (list !== undefined && (!Array.isArray(list) || !list.includes(value)))
    throw Error('The login service does not advertise support for ' + value + '.');
}

// The renderer operator selects one login route. RFC 9728 is opt-in. Its
// authorization_servers list cannot add an identity issuer to a PIMS host.
export async function discoverLogin({host,clientId,server,issuer,discover=false},send=fetch) {
  if (typeof clientId !== 'string' || !clientId.trim() ||
      (issuer !== undefined && (server !== undefined || discover)) ||
      (issuer === undefined && server === undefined && !discover))
    throw Error('Configure a client and one direct issuer or managed login route.');
  const resource = new URL(host);
  // Match the existing local development renderer. RFC 9728 discovery
  // itself always uses an HTTPS resource identifier.
  const loopback = !discover && resource.protocol === 'http:' &&
    ['localhost','127.0.0.1','[::1]'].includes(resource.hostname);
  if (resource.origin !== host || (resource.protocol !== 'https:' && !loopback))
    throw Error('Use an HTTPS PIMS origin or an explicit loopback development host.');
  if (discover) {
    const doc = await metadata(host + '/.well-known/oauth-protected-resource', send);
    const choices = doc.authorization_servers;
    if (doc.resource !== host || !Array.isArray(choices) || !choices.length)
      throw Error('Missing or mismatched PIMS resource metadata.');
    for (const value of choices) https(value,true);
    if (server === undefined && choices.length === 1) server = choices[0];
    if (!choices.includes(server)) throw Error('Select one advertised authorization server.');
  }
  const authority = issuer ?? server;
  const url = https(authority,true);
  const path = url.pathname.replace(/\/$/,'');
  const location = issuer
    ? authority.replace(/\/$/,'') + '/.well-known/openid-configuration'
    : url.origin + '/.well-known/oauth-authorization-server' + path;
  const meta = await metadata(location, send);
  if (!meta || meta.issuer !== authority) throw Error('Authorization server metadata does not match.');
  if (meta.authorization_response_iss_parameter_supported !== undefined &&
      typeof meta.authorization_response_iss_parameter_supported !== 'boolean')
    throw Error('Invalid authorization server metadata.');
  const auth = https(meta.authorization_endpoint);
  https(meta.token_endpoint);
  if (meta.revocation_endpoint !== undefined) https(meta.revocation_endpoint);
  for (const key of ['client_id','redirect_uri','response_type','scope','resource','state','nonce',
    'code_challenge','code_challenge_method']) {
    if (auth.searchParams.has(key)) throw Error('Ambiguous authorization endpoint.');
  }
  supports(meta,'response_types_supported','code');
  supports(meta,'grant_types_supported','authorization_code');
  supports(meta,'code_challenge_methods_supported','S256');
  supports(meta,'token_endpoint_auth_methods_supported','none');
  if (issuer) supports(meta,'id_token_signing_alg_values_supported','RS256');
  return {
    host, clientId, flow:issuer ? 'oidc' : 'managed',
    ...(issuer && {issuer}), authorizationServer:authority, domain:auth.origin,
    authorizationEndpoint:meta.authorization_endpoint, tokenEndpoint:meta.token_endpoint,
    ...(meta.revocation_endpoint && {revocationEndpoint:meta.revocation_endpoint}),
    requireIssuer:meta.authorization_response_iss_parameter_supported === true
  };
}

// OAuth 2.0 sections 5.1 and 6. Only a replacement changes the stored token.
export function nextRefreshToken(response, previous) {
  if (response.refresh_token === undefined) return previous;
  const value = response.refresh_token;
  if (typeof value !== 'string' || !value.trim() || !/^[\x20-\x7e]+$/.test(value))
    throw Error('Invalid refresh credential.');
  return value;
}

// Probe only a resource included in the returned grant. An action runner
// can discover registrations without gaining access to the table catalog.
export function sessionResource(scope) {
  const scopes=new Set(scope.split(' '));
  const canRead=['read:view','write:view','tables:read','tables:write'].some(s=>scopes.has(s));
  return scopes.has('run:action') && !canRead ? 'registrations' : 'tables';
}

export function managedSession(response, allowed) {
  const {access_token, token_type, expires_in, scope = allowed} = response;
  if (typeof access_token !== 'string' || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(access_token) ||
      typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer' ||
      !Number.isSafeInteger(expires_in) || expires_in < 1 || expires_in > 900 ||
      typeof scope !== 'string' || !scope ||
      scope.split(' ').some(value => !value || !allowed.split(' ').includes(value)))
    throw Error('Login did not supply a usable, scoped PIMS bearer.');
  return {access_token, token_type, expires_in, scope};
}

export function tokenRequest(config, grant) {
  const inputs = {client_id:config.clientId, ...grant};
  if (config.flow === 'managed') inputs.resource = config.host;
  return {method:'POST',redirect:'error',credentials:'omit',cache:'no-store',
    signal:AbortSignal.timeout(10000),body:new URLSearchParams(inputs)};
}
