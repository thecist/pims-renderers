import { editorPins } from './editors.js';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/editors.js', ['editors.js', 'text/javascript']],
  ['/values.js', ['values.js', 'text/javascript']],
  ['/controls.js', ['controls.js', 'text/javascript']],
  ['/cells.js', ['cells.js', 'text/javascript']],
  ['/cognito.js', ['cognito.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);

// Only the renderer operator chooses the endpoints that receive a code or ID token.
export function publicLogin(env) {
  const {
    PIMS_COGNITO_HOST: host, PIMS_COGNITO_POOL_ID: pool,
    PIMS_COGNITO_CLIENT_ID: clientId, PIMS_COGNITO_PREFIX: prefix
  } = env;
  if (![host, pool, clientId, prefix].some(Boolean)) return null;
  const region = /^([a-z]{2}(?:-[a-z]+)+-\d+)_[a-zA-Z0-9]+$/.exec(pool ?? '')?.[1];
  if (!region || !/^[a-z0-9]{1,128}$/.test(clientId ?? '') ||
      !/^[a-z0-9-]{1,63}$/.test(prefix ?? '') || !host) {
    throw Error('Configure the PIMS host, Cognito pool ID, app client ID and domain prefix together.');
  }
  const url = new URL(host);
  if (host !== url.origin || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw Error('PIMS_COGNITO_HOST must be an HTTPS origin or an HTTP loopback origin.');
  }
  return {
    host, clientId,
    issuer: 'https://cognito-idp.' + region + '.amazonaws.com/' + pool,
    domain: 'https://' + prefix + '.auth.' + region + '.amazoncognito.com'
  };
}

export function createServer(login = null, extraPins = []) {
  const pins = JSON.stringify(editorPins(extraPins));
  return http.createServer(async (req, res) => {
    const path = (req.url ?? '').split('?', 1)[0];
    const entry = files.get(path);
    if (req.method !== 'GET' || (!entry && path !== '/auth.json' && path !== '/editors.json')) {
      res.writeHead(404).end();
      return;
    }
    const bytes = entry ? await readFile(new URL(entry[0], import.meta.url)) : path === '/editors.json' ? pins : JSON.stringify(login);
    res.writeHead(200, {
      'Content-Type': (entry?.[1] ?? 'application/json') + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; connect-src https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    });
    res.end(bytes);
  });
}
