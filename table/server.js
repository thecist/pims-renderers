import http from 'node:http';
import { readFile } from 'node:fs/promises';
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/cells.js', ['cells.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
export function createServer({ hostPort = 8080, issuerPort = 4100 } = {}) {
  for (const port of [hostPort, issuerPort]) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Expected a local demo port.');
  }
  return http.createServer(async (req, res) => {
    const entry = files.get((req.url ?? '').split('?', 1)[0]);
    if (!entry || req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    let bytes = await readFile(new URL(entry[0], import.meta.url));
    if (entry[0] === 'index.html') bytes = bytes.toString('utf8')
      .replace('127.0.0.1:8080', '127.0.0.1:' + hostPort)
      .replace('127.0.0.1:4100', '127.0.0.1:' + issuerPort);
    res.writeHead(200, {
      'Content-Type': entry[1] + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; connect-src https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    });
    res.end(bytes);
  });
}
