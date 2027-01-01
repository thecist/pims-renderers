import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, publicLogin } from './server.js';

test('the table UI serves its own assets without a host or database', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal(await (await fetch(origin + '/auth.json')).json(), null);
  assert.deepEqual(await (await fetch(origin + '/editors.json')).json(), []);
  const page = await (await fetch(origin + '/')).text();
  assert.doesNotMatch(page, /Delete (row|table)|value="(review|propose)"/);
  for (const value of ['allow','deny','read:view','write:view','group','snapshot','addMembers','removeMembers']) {
    assert.ok(page.includes('value="'+value+'"'), 'Missing sharing choice '+value);
  }
  for (const [path, mime] of [['/', 'text/html'], ['/app.js', 'text/javascript'],
    ['/editors.js', 'text/javascript'], ['/controls.js', 'text/javascript'], ['/values.js', 'text/javascript'],
     ['/cells.js', 'text/javascript'], ['/cognito.js', 'text/javascript'], ['/style.css', 'text/css'],
     ['/common/cognito.js','text/javascript'], ['/common/editors.js','text/javascript'],
     ['/common/length.js','text/javascript'], ['/common/oauth.js','text/javascript']]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert(response.headers.get('content-type').startsWith(mime));
    const source=await response.text();
    if(path==='/cognito.js' || path==='/editors.js'){
      assert.equal(source.trim(),"export * from '../common"+path+"';");
    } else assert(source.length > 100,path);
  }
  assert.doesNotMatch(await (await fetch(origin + '/')).text(), /demo-link|127\.0\.0\.1:4100/);
  for (const path of ['/serve.js', '/.env', '/.env.cognito', '/playground/build.mjs']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
});

test('Cognito mode exposes only public settings and refuses unsafe destinations', async t => {
  const env = {
    PIMS_COGNITO_POOL_ID: 'us-west-2_Example',
    PIMS_COGNITO_PREFIX: 'example',
    PIMS_COGNITO_HOST: 'http://127.0.0.1:8081',
    PIMS_COGNITO_CLIENT_ID: 'abc123',
    UNRELATED_SECRET: 'should stay private'
  };
  assert.equal(publicLogin({}), null);
  assert.throws(() => publicLogin({ PIMS_COGNITO_HOST: env.PIMS_COGNITO_HOST }));
  assert.throws(() => publicLogin({ ...env, PIMS_COGNITO_PREFIX: 'evil.example/path' }));
  for (const host of ['http://remote.example', 'https://a:b@host', 'https://host/path', 'file:///tmp']) {
    assert.throws(() => publicLogin({ ...env, PIMS_COGNITO_HOST: host }));
  }
  const server = createServer(publicLogin(env));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/auth.json');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), {
    host: env.PIMS_COGNITO_HOST,
    issuer: 'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_Example',
    domain: 'https://example.auth.us-west-2.amazoncognito.com',
    renewal: {idleSeconds:600, maxSeconds:3600},
    clientId: 'abc123'
  });
});
