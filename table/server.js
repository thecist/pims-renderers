import { renewalRoutes } from '../common/renewal.js';
import { editorPins, operationPins } from './editors.js';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
const files = new Map([
  ['/common/licenses.txt', ['../common/licenses.txt','text/plain']],
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/actions.js', ['actions.js', 'text/javascript']],
  ['/delivery.js', ['delivery.js', 'text/javascript']],
  ['/positions.js', ['positions.js', 'text/javascript']],
  ['/forms.js', ['forms.js', 'text/javascript']],
  ['/records.js', ['records.js', 'text/javascript']],
  ['/layout.js', ['layout.bundle.js', 'text/javascript']],
  ['/editors.js', ['editors.js', 'text/javascript']],
  ['/operations.js', ['operations.js', 'text/javascript']],
  ['/standards.js', ['standards.js', 'text/javascript']],
  ['/values.js', ['values.js', 'text/javascript']],
  ['/controls.js', ['controls.js', 'text/javascript']],
  ['/cells.js', ['cells.js', 'text/javascript']],
  ['/cognito.js', ['cognito.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);

for (const name of ['pages', 'sticky']) {
  files.set('/' + name + '/', ['../' + name + '/index.html', 'text/html']);
  for (const asset of ['app.js', 'style.css'])
    files.set('/' + name + '/' + asset, [
      '../' + name + '/' + asset,
      asset.endsWith('css') ? 'text/css' : 'text/javascript'
    ]);
  files.set('/' + name + '/bundle.js', ['../' + name + '/bundle.js', 'text/javascript']);
}
for (const name of ['text', 'graphemes', 'length', 'editors', 'cognito', 'library', 'client', 'session', 'oauth', 'managed', 'device', 'editor', 'boot', 'writer', 'icons']) {
  files.set('/common/' + name + '.js', ['../common/' + name + '.js', 'text/javascript']);
}
files.set('/table/editors.js', files.get('/editors.js'));
files.set('/common/field-settings.js', ['../common/field-settings.js', 'text/javascript']);
files.set('/common/settings.css', ['../common/settings.css', 'text/css']);
files.set('/pages/proposals.js', ['../pages/proposals.js','text/javascript']);
files.set('/pages/live.js', ['../pages/live.js','text/javascript']);
files.set('/pages/auto-submit.js', ['../pages/auto-submit.js','text/javascript']);
files.set('/table/cognito.js', files.get('/cognito.js'));
files.set('/advanced.js', ['advanced.js', 'text/javascript']);
files.set('/console.css', ['console.css', 'text/css']);

export { publicLogin, loginConfig } from '../common/config.js';

export function createServer(login = null, extraPins = [], approvedOperations = [], options) {
  const operations=JSON.stringify(operationPins(approvedOperations));
  const renew = login?.renewal && renewalRoutes(login, {...options,consoleLogin:true});
  const pins = JSON.stringify(editorPins(extraPins));
  const compressed = new Map();
  const bundles = new Map();
  for (const name of ['pages', 'sticky']) {
    const path = '/' + name + '/';
    bundles.set(
      path,
      Promise.all(
        ['index.html', 'style.css', 'bundle.js'].map((file) =>
          readFile(new URL('../' + name + '/' + file, import.meta.url), 'utf8')
        )
      )
        .then(([html, css, js]) =>
          html
            .replace(
              /<link rel="stylesheet"[^>]+>/,
              '<style nonce="__EDITOR_NONCE__">' + css + '</style>'
            )
            .replace(/<link rel="modulepreload"[^>]+>/, '')
            .replace(
              /<script type="module"[^>]+><\/script>/,
              () =>
                '<script type="module" nonce="__EDITOR_NONCE__">' +
                js.replaceAll(/<\/script/gi, '<\\/script') +
                '</script>'
            )
        )
        .catch(() => null)
    );
  }
  return http.createServer(async (req, res) => {
    const path = (req.url ?? '').split('?', 1)[0];
    if (renew && (path === '/auth/session' || path.startsWith('/auth/session/'))) return renew(req,res);
    const entry = files.get(path);
    if (req.method !== 'GET' || (!entry && path !== '/auth.json' && path !== '/editors.json' && path !== '/operations.json')) {
      res.writeHead(404).end();
      return;
    }
    let bytes, nonce;
    const gzip =
      entry && entry[1] !== 'text/html' && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    try {
      if (gzip && compressed.has(path)) bytes = compressed.get(path);
      else if (entry) {
        bytes = (await bundles.get(path)) ?? (await readFile(new URL(entry[0], import.meta.url)));
        if (entry[1] === 'text/html') {
          nonce = randomBytes(18).toString('base64');
          bytes = bytes.toString().replaceAll('__EDITOR_NONCE__', nonce);
        } else if (gzip) {
          bytes = gzipSync(bytes, { level: 3 });
          compressed.set(path, bytes);
        }
      } else bytes = path === '/editors.json' ? pins : path === '/operations.json' ? operations : JSON.stringify(login);
    } catch {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': (entry?.[1] ?? 'application/json') + '; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'" +
        (nonce
          ? "; style-src 'self' 'nonce-" + nonce + "'; script-src 'self' 'nonce-" + nonce + "'"
          : '')
    });
    res.end(bytes);
  });
}
