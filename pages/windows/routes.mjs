import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
import { loginConfig } from '../../common/config.js';
import { operationPins } from '../../common/editors.js';
import { renewalRoutes } from '../../common/renewal.js';

// A private Electron session serves this origin without opening a TCP port.
// Keep both the registered callback and the local storage origin across updates.
export const appOrigin = 'http://127.0.0.1:4196';
export const releaseURL = 'https://github.com/thecist/pims-renderers/releases/latest';
export const installerURL = releaseURL + '/download/PIMS-Pages-Setup.exe';
const allowed = new Set([
  'PIMS_COGNITO_HOST', 'PIMS_COGNITO_POOL_ID', 'PIMS_COGNITO_CLIENT_ID',
  'PIMS_COGNITO_PREFIX', 'PIMS_USE_REGISTERED_LOGOUT', 'PIMS_RENEW_IDLE_SECONDS',
  'PIMS_RENEW_MAX_SECONDS', 'PIMS_AUTH_HOST', 'PIMS_AUTH_CLIENT_ID',
  'PIMS_AUTH_SERVER', 'PIMS_AUTH_DISCOVER', 'PIMS_OIDC_ISSUER', 'PIMS_RENDERER_OPERATIONS'
]);

export function connectionFields(text) {
  if (Buffer.byteLength(text) > 32768) throw Error('Connection file too large.');
  return Object.fromEntries(Object.entries(parseEnv(text)).filter(([key]) => allowed.has(key)));
}

export async function publicSettings(text) {
  const fields = connectionFields(text);
  const operations = operationPins(JSON.parse(fields.PIMS_RENDERER_OPERATIONS ?? '[]'));
  const config = await loginConfig(fields);
  if (!config || config.host === appOrigin || config.host === config.logout?.slice(0,-1))
    throw Error('Choose a PIMS host separate from Pages.');
  const source = Object.entries(fields).map(([key,value]) => {
    if (key==='PIMS_RENDERER_OPERATIONS') return key + '=' + JSON.stringify(operations);
    if (/["\\\r\n]/.test(value)) throw Error('Invalid connection setting.');
    return key + '="' + value + '"';
  }).join('\n') + '\n';
  return { config:{...config,operations},source };
}

export function navigation(input, config) {
  let url;
  try { url = new URL(input); } catch { return 'deny'; }
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return 'deny';
  if (url.origin === appOrigin && ['/pages/', '/'].includes(url.pathname)) return 'allow';
  if (url.href === config?.logout) return 'return';
  return url.protocol === 'https:' && url.origin === config?.domain ? 'allow' : 'deny';
}

function reply(body, type='text/plain', status=200, extra={}) {
  return new Response(body, { status, headers:{
    'Content-Type':type+'; charset=utf-8', 'Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', ...extra
  }});
}

// Keep the renewal cookie in the main process. Only the isolated renderer
// knows the corresponding random handle. Neither survives a process exit.
function renewal(config, send) {
  const handle = renewalRoutes(config,{send});
  const cookies = new Map();
  return async (request, url) => {
    if (request.method !== 'POST' ||
        request.headers.get('content-type') !== 'application/json' ||
        !/^\/auth\/session(?:\/[\w-]{32})?$/.test(url.pathname) || url.search)
      return reply(null,'text/plain',403);
    const raw = await request.text();
    const req = {
      method:'POST', url:url.pathname,
      headers:{origin:appOrigin,host:url.host,'content-type':'application/json',
        'sec-fetch-site':request.headers.get('sec-fetch-site'),cookie:cookies.get(url.pathname)},
      async *[Symbol.asyncIterator]() { yield raw; }
    };
    let status, response;
    await handle(req,{
      setHeader(name,value) {
        if(name !== 'Set-Cookie') return;
        const path = value.match(/Path=([^;]+)/)[1];
        if(value.includes('Max-Age=0')) cookies.delete(path);
        else {
          cookies.clear();
          cookies.set(path,value.split(';')[0]);
        }
      },
      writeHead(code) { status=code; },
      end(body) { response=reply(body, 'application/json', status); }
    });
    return response;
  };
}

export function desktopRouter({asset, connection, send, forward, active=()=>false}) {
  let config, renew, proof;
  return async request => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (url.origin !== appOrigin) {
      if (!active() || !forward || !config || config.host !== url.origin || url.username || url.password ||
          !(path === '/openapi.json' || path.startsWith('/v1/'))) return reply(null,'text/plain',403);
      return forward(request);
    }
    if (path.startsWith('/auth/session')) {
      // Electron omits Origin on requests intercepted by a protocol handler.
      // Require a fresh, main-frame-only capability even when Origin is present.
      const origin=request.headers.get('origin');
      if (!active() || !renew || !proof || (origin!==null && origin!==appOrigin) ||
          request.headers.get('x-pages-window')!==proof) return reply(null,'text/plain',403);
      return renew(request,url);
    }
    if (request.method !== 'GET') return reply(null,'text/plain',403);
    if (path === '/auth.json') {
      const current = await connection();
      if (current !== config) {
        config = current;
        renew = config ? renewal(config,send) : null;
      }
      return reply(JSON.stringify(config),'application/json');
    }
    if (path === '/operations.json') return reply(JSON.stringify(config?.operations ?? []),'application/json');
    if (path === '/common/editor.js') return reply(await asset('editor.js'),'text/javascript');
    if (path === '/common/licenses.txt') return reply(await asset('licenses.txt'));
    if (path !== '/pages/' && path !== '/') return reply(null,'text/plain',404);
    const nonce = randomBytes(18).toString('base64');
    const csp = "default-src 'none'; script-src 'self' 'nonce-"+nonce+"'; style-src 'self' 'nonce-"+nonce+
      "'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; "+
      "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
    if(path==='/pages/') proof=randomBytes(24).toString('base64url');
    const html = path === '/' ?
      '<!doctype html><title>Pages</title><script nonce="'+nonce+'">location.replace("/pages/"+location.search)</script>' :
      (await asset('index.html')).replaceAll('__EDITOR_NONCE__',nonce)
        .replace('<head>', '<head><meta name="pages-window" content="'+proof+'">');
    return reply(html,'text/html',200,{'Content-Security-Policy':csp});
  };
}
