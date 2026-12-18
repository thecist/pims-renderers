import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './server.js';

test('the table UI serves its own assets without a host or database', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const [path, mime] of [['/', 'text/html'], ['/app.js', 'text/javascript'],
    ['/cells.js', 'text/javascript'], ['/style.css', 'text/css']]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert(response.headers.get('content-type').startsWith(mime));
    assert((await response.text()).length > 100);
  }
  for (const path of ['/serve.js', '/.env', '/playground/build.mjs']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
});

test('the local host and issuer hints use validated port numbers', async t => {
  assert.throws(() => createServer({ hostPort: '80' }), /local demo port/);
  const server = createServer({ hostPort: 8186, issuerPort: 4186 });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const page = await (await fetch('http://127.0.0.1:' + server.address().port)).text();
  assert.ok(page.includes('http://127.0.0.1:8186'));
  assert.ok(page.includes('http://127.0.0.1:4186'));
});
