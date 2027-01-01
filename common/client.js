import { signInUrl, signOutUrl, finishSignIn } from './cognito.js';
import { scopeFor } from './library.js';
import { exchange, forgetSession, hasSession, restoreSession, revokeRenewal, trackSession } from './session.js';
export const callback = () => location.origin + '/';
export const exitAddress = (login) => login.logout ?? callback();

export async function detect(host, capabilities = {}) {
  const response = await fetch(host + '/openapi.json', {
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit'
  });
  if (!response.ok) throw Error('Cannot read this host’s API contract.');
  const { paths } = await response.json();
  if (!paths?.['/v1/tables']) throw Error('Check the PIMS host configuration.');
  capabilities.configure = !!paths['/v1/tables/{tableId}/fields/{fieldId}/settings']?.put;
  capabilities.review = !!paths['/v1/tables/{tableId}/review']?.get;
  capabilities.changes = !!paths['/v1/tables/{tableId}/changes']?.get;
  const methods=paths['/v1/tables/{tableId}/delivery-methods'];
  const subs=paths['/v1/tables/{tableId}/subscriptions'];
  capabilities.delivery=!!(methods?.get && methods.post && subs?.get && subs.post &&
    paths['/v1/tables/{tableId}/subscriptions/{subscriptionId}/cancel']?.post);
  capabilities.actions = !!paths['/v1/registrations']?.get &&
    !!paths['/v1/registrations/{registrationId}/run']?.post;
  const register = paths['/v1/tables/{tableId}/registrations']?.post;
  const targets = register?.requestBody?.content?.['application/json']?.schema?.oneOf;
  capabilities.actionApproval = capabilities.actions && Array.isArray(targets) && targets.length>0 &&
    targets.every(target=>target?.properties?.approval?.properties?.automatic?.type==='array');
  capabilities.signals = !!paths['/v1/tables/{tableId}/rows/{rowId}/cells/{fieldId}/signals']?.post;
  return !!paths['/v1/views'];
}
export function client(expire) {
  const capabilities = {};
  let config,
    bearer = '',
    stop,
    inFlight = 0,
    identity,
    version = 0;
  const params = new URLSearchParams(location.search);
  const returning = ['state', 'error', 'code'].some((key) => params.has(key));
  if (returning) {
    forgetSession();
    history.replaceState(null, '', location.pathname);
  }
  async function settings() {
    const r = await fetch('/auth.json', { cache: 'no-store', redirect: 'error' });
    if (!r.ok) throw Error('Could not load the sign-in settings.');
    config = await r.json();
    if (!config) {
      forgetSession();
      throw Error('To sign in, choose a trusted renderer connection file in Settings. Device notes work offline.');
    }
  }
  async function setup() {
    if (!returning && !hasSession()) return;
    await settings();
    if (returning) sessionStorage.removeItem('pims.return');
    const modern = await detect(config.host, capabilities);
    const scope = scopeFor(modern, false);
    const user = returning && await finishSignIn(config,callback(),params,sessionStorage,fetch,scope);
    const session = user
      ? await exchange(api, user, scope, config)
      : await restoreSession(config, scope);
    if (!session) return;
    bearer = session.bearer;
    // The host must accept this session before we show the saved account.
    try {
      const tables = await api('/v1/tables');
      stop = trackSession(session, config, scope, api, {
        change: next => { bearer = next.bearer; },
        expire: end,
        busy: () => inFlight > 0
      });
      identity = session.managedKey
        ? {name:session.username,host:config.host,managedKey:session.managedKey}
        : {name:session.username,subject:session.subject,host:config.host,issuer:config.issuer,
            directOidc:config.flow === 'oidc'};
      return tables;
    } catch (error) {
      if (error.status === 401) void revokeRenewal(session.renewal);
      bearer = '';
      throw error;
    }
  }
  function end() {
    forgetSession();
    stop?.();
    version++;
    identity = null;
    bearer = '';
    expire();
  }
  async function api(...args) {
    inFlight++;
    try { return await request(...args); }
    finally { inFlight--; }
  }
  async function request(path, method = 'GET', data) {
    const sent = path === '/v1/token' ? '' : bearer;
    const current = version;
    if (!bearer && path !== '/v1/token') throw Error('Sign in to PIMS to continue.');
    const response = await fetch(config.host + path, {
      method,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
      headers: {
        ...(sent ? { Authorization: 'Bearer ' + sent } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {})
      },
      body: data ? JSON.stringify(data) : undefined
    });
    const json = response.status === 204 ? null : await response.json().catch(() => null);
    // The session monitor must see and retire a token returned after logout.
    if (current !== version && path !== '/v1/token') throw Error('The session ended.');
    if (!response.ok) {
      if (response.status === 401 && sent && sent === bearer) end();
      throw Object.assign(
        Error(
          json?.error_description || 'PIMS could not complete this request (' + response.status + ').'
        ),
        { status: response.status }
      );
    }
    return json;
  }
  return {
    api,
    capabilities,
    setup,
    get identity() {
      return identity;
    },
    async login() {
      await settings();
      forgetSession();
      sessionStorage.setItem('pims.return', location.pathname);
      const scope = config.flow === 'managed' ? scopeFor(await detect(config.host),false) : undefined;
      location.assign(await signInUrl(config,callback(),sessionStorage,scope));
    },
    async logout() {
      forgetSession();
      try {
        const [revoked, ended] = await Promise.allSettled([stop?.(), api('/v1/session', 'DELETE')]);
        if (revoked.value === false || (ended.status === 'rejected' && ended.reason.status !== 401))
          sessionStorage.setItem('pims.logoutUnconfirmed', '1');
      } finally {
        if (bearer) end();
        location.replace(config.flow ? location.pathname : signOutUrl(config, exitAddress(config)));
      }
    }
  };
}
