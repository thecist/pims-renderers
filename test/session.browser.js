// Only isolated automated callbacks. No real provider, credentials or workspace.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from '../table/server.js';

const paths = ['/', '/pages/', '/sticky/'];
const token = 'session-from-test-host';
let browser;
test.before(async () => {
  browser = await chromium.launch({ channel: process.env.PIMS_BROWSER_CHANNEL || undefined });
});
test.after(() => browser?.close());

async function fixture(t, path, modern = true, renewable = false) {
  const config = { issuer: 'https://issuer.invalid', clientId: 'test' };
  const provider = [];
  if (renewable) config.renewal = { idleSeconds:600, maxSeconds:3600 };
  const server = createServer(config, [], [], {send:async (url, {body}) => {
    provider.push(body.get('grant_type') ?? 'revoke');
    if (url.endsWith('/revoke')) return new Response('');
    if (state.refuse) return new Response('',{status:400});
    const claims = {iss:config.issuer,aud:config.clientId,token_use:'id',
      sub:'test-account','cognito:username':'Sam',exp:Date.now()/1000+1200,
      ...(body.has('code') && {nonce})};
    return Response.json({id_token:'test.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.signature',
      refresh_token:'private-provider-token'});
  }});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  config.host = config.domain = origin;
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  t.after(() => page.close());
  const state = {
    config, page, origin, modern, provider, status: 200, lifetime: 300, exchanges: 0, scopes: [],
    reads: [], writes: [], errors: []
  };
  let nonce;
  page.on('pageerror', error => state.errors.push(error.message));
  await page.route(origin + '/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const name = url.pathname;
    const send = json => route.fulfill({ json });
    if (name === '/oauth2/authorize' || name === '/logout')
      return route.fulfill({ contentType: 'text/html', body: '<title>Test provider</title>' });
    if (name === '/oauth2/token') {
      state.exchanges++;
      const claims = { nonce, iss: config.issuer, aud: config.clientId, token_use: 'id',
        sub: 'test-account', 'cognito:username': 'Sam', exp: Date.now() / 1000 + 600 };
      return send({
        id_token: 'test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature',
        access_token: 'discard-provider-access', refresh_token: 'discard-provider-refresh'
      });
    }
    if (name === '/openapi.json')
      return send({ paths: { '/v1/tables': {}, ...(state.modern && { '/v1/views': {} }) } });
    if (name === '/v1/token') {
      state.scopes.push(req.postDataJSON().scope);
      if (req.headers().authorization || req.postData().includes('private-provider-token'))
        state.errors.push('Unexpected credential at exchange');
      return send({ access_token: state.scopes.length === 1 || !renewable ? token : 'replacement',
        expires_in: state.lifetime });
    }
    if (!name.startsWith('/v1/')) return route.continue();
    if (req.headers().authorization !== 'Bearer ' + (renewable && state.scopes.length > 1 &&
        (req.method() === 'GET' || state.writes.length) ? 'replacement' : token))
      state.errors.push('Incorrect bearer for ' + name);
    if (req.method() !== 'GET') {
      state.writes.push(req.method() + ' ' + name);
      return route.fulfill({ status: 204 });
    }
    state.reads.push(name);
    if (state.status !== 200) return route.fulfill({ status: state.status, json: { error_description: 'Test refusal' } });
    if (name === '/v1/types') return send({ packages: [] });
    if (name === '/v1/tables') return send({ workspace: { name: 'Test home' }, tables: [] });
    state.errors.push('Unexpected read ' + name);
    return route.fulfill({ status: 404 });
  });
  const sticky = path === '/sticky/';
  const consoleApp = path === '/';
  const button = name => page.getByRole('button', {name, exact:true});
  state.signedIn = async () => {
    if (sticky) {
      await page.locator('#open-settings').click();
      await page.locator('#settings-panel p').filter({hasText:'Sam'}).waitFor();
    } else {
      await page.locator('#workspace-name').filter({hasText:'Test home'}).waitFor();
      assert.match(await page.locator(consoleApp ? '#username' : '#connect').innerText(), /Sam/);
    }
  };
  state.login = async () => {
    await page.goto(origin + path);
    if (sticky) await page.locator('#open-settings').click();
    await (path === '/pages/' ? page.locator('#connect') : button(sticky ? 'Sign in to PIMS' : 'Sign in with Cognito')).click();
    await page.waitForURL('**/oauth2/authorize?*');
    const params = new URL(page.url()).searchParams;
    nonce = params.get('nonce');
    await page.goto(origin + '/?code=once&state=' + params.get('state'));
    await page.waitForURL(origin + path);
  };
  state.logout = async () => {
    if (path === '/pages/') await page.locator('#workspace').click();
    await button('Sign out').click();
    await page.waitForURL('**/logout?*');
  };
  return state;
}

for (const path of paths) {
  test('AUTH-09 ' + path + ' reuses only the live PIMS session across reloads and forgets it on logout', async t => {
    const f = await fixture(t, path);
    const { page } = f;
    await f.login();
    await f.signedIn();
    const expiry = () => page.locator('#session-expiry').getAttribute('datetime');
    const deadline = path === '/' && await expiry();
    await page.reload();
    await f.signedIn();
    if (deadline) assert.equal(await expiry(), deadline);
    assert.equal(f.exchanges, 1);
    assert.deepEqual(f.scopes, [path === '/' ? 'read:view write:view manage:grants' : 'read:view write:view']);
    assert.equal(f.reads.filter(p => p === '/v1/tables').length, 2);
    assert.deepEqual(f.writes, []);
    const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state]));
    assert.doesNotMatch(stored, /session-from-test-host|discard-provider|\.signature|test-account/);
    await f.logout();
    await page.goto(f.origin + path);
    await page.waitForLoadState('networkidle');
    assert.deepEqual(f.writes, ['DELETE /v1/session']);
    assert.equal(f.reads.filter(p => p === '/v1/tables').length, 2);
    assert.deepEqual(f.errors, []);
  });
}

for (const path of ['/', '/pages/']) {
  test('AUTH-03/09 ' + path + ' drops a rejected session without retrying or writing', async t => {
    const f = await fixture(t, path, false);
    await f.login();
    await f.signedIn();
    await f.page.reload();
    await f.signedIn();
    assert.deepEqual(f.scopes, ['tables:read tables:write']);
    f.status = 401;
    await f.page.reload({ waitUntil: 'networkidle' });
    const count = f.reads.length;
    assert.ok(count > 4);
    f.status = 200;
    await f.page.reload({ waitUntil: 'networkidle' });
    assert.equal(f.reads.length, count);
    assert.equal(f.exchanges, 1);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.errors, []);
  });
}

test('AUTH-09 expiry is measured from exchange, including time across reloads', async t => {
  const f = await fixture(t, '/pages/');
  const start = Date.now();
  await f.page.clock.setFixedTime(start);
  await f.login();
  await f.signedIn();
  await f.page.clock.setFixedTime(start + 290000);
  await f.page.reload();
  await f.signedIn();
  const count = f.reads.length;
  await f.page.clock.setFixedTime(start + 301000);
  await f.page.reload({ waitUntil: 'networkidle' });
  assert.equal(f.reads.length, count);
  assert.equal(f.exchanges, 1);
  assert.deepEqual(f.errors, []);
});

test('AUTH-02/08/09 changing renderer, scope or provider cannot forward the session', async t => {
  const f = await fixture(t, '/');
  await f.login();
  await f.signedIn();
  const count = f.reads.length;
  for (const path of ['/pages/', '/sticky/']) {
    await f.page.goto(f.origin + path, { waitUntil:'networkidle' });
    assert.equal(f.reads.length, count);
  }
  f.modern = false;
  await f.page.goto(f.origin + '/', { waitUntil:'networkidle' });
  assert.equal(f.reads.length, count);
  f.modern = true;
  await f.login();
  await f.signedIn();
  const before = f.reads.length;
  f.config.clientId = 'a-different-client';
  await f.page.reload({waitUntil:'networkidle'});
  assert.equal(f.reads.length, before);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.errors, []);
});

test('AUTH-01/09 a failed callback cannot fall back to a remembered account', async t => {
  const f = await fixture(t, '/sticky/');
  await f.login();
  await f.signedIn();
  const count = f.reads.length;
  await f.page.goto(f.origin + '/sticky/?state=wrong&code=invalid', {waitUntil:'networkidle'});
  await f.page.reload({waitUntil:'networkidle'});
  assert.equal(f.reads.length, count);
  assert.equal(f.exchanges, 1);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.errors, []);
});

test('AUTH-02/09 damaged storage is discarded and a 403 does not erase the session', async t => {
  const f = await fixture(t, '/pages/');
  await f.login();
  await f.signedIn();
  f.status = 403;
  await f.page.reload({ waitUntil: 'networkidle' });
  assert.equal(await f.page.locator('#workspace-name').innerText(), 'On this device');
  f.status = 200;
  await f.page.reload();
  await f.signedIn();
  assert.equal(f.exchanges, 1);
  const count = f.reads.length;
  const slot = 'pims.session.v1:/pages/';
  await f.page.evaluate(key => {
    const entry = JSON.parse(sessionStorage.getItem(key));
    entry.data = (entry.data[0] === 'A' ? 'B' : 'A') + entry.data.slice(1);
    sessionStorage.setItem(key, JSON.stringify(entry));
  }, slot);
  await f.page.reload({ waitUntil: 'networkidle' });
  assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), slot), null);
  assert.equal(f.reads.length, count);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.errors, []);
});

test('AUTH-09 storage unavailable keeps the active login in memory', async t => {
  const f = await fixture(t, '/');
  await f.page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
  });
  await f.login();
  await f.signedIn();
  const count = f.reads.length;
  assert.equal(await f.page.evaluate(() => sessionStorage.length), 0);
  await f.page.reload({ waitUntil: 'networkidle' });
  assert.equal(f.reads.length, count);
  assert.deepEqual(f.errors, []);
});

for (const path of paths) {
  test('AUTH-09/11 ' + path + ' active renewal preserves scope, reload and sign-out', async t => {
    const f = await fixture(t,path,true,true);
    await f.page.clock.install();
    await f.login();
    await f.signedIn();
    assert.deepEqual(f.provider,['authorization_code']);
    await f.page.reload();
    await f.signedIn();
    await f.page.keyboard.press('Shift');
    const renewed = f.page.waitForResponse(r => r.url().endsWith('/v1/session'));
    await f.page.clock.fastForward(255000);
    await renewed;
    assert.deepEqual(f.provider,['authorization_code','refresh_token']);
    assert.deepEqual(f.scopes,[f.scopes[0],f.scopes[0]]);
    assert.deepEqual(f.writes,['DELETE /v1/session']);
    await f.page.reload();
    await f.signedIn();
    assert.equal(await f.page.evaluate(() => document.cookie), '');
    assert.doesNotMatch(await f.page.evaluate(() => JSON.stringify([sessionStorage,localStorage])),
      /private-provider-token|replacement|\.signature/);
    await f.logout();
    assert.deepEqual(f.provider,['authorization_code','refresh_token','revoke']);
    assert.deepEqual(f.writes,['DELETE /v1/session','DELETE /v1/session']);
    assert.deepEqual(f.errors,[]);
  });
}

test('AUTH-11 passive Pages polling and a reload alone cannot renew a login', async t => {
  const f = await fixture(t,'/pages/',true,true);
  await f.page.clock.install();
  await f.login();
  await f.signedIn();
  await f.page.reload();
  await f.signedIn();
  await f.page.clock.fastForward(301000);
  await f.page.locator('#workspace-name').filter({hasText:'On this device'}).waitFor();
  assert.equal(f.scopes.length,1);
  assert.ok(!f.provider.includes('refresh_token'));
  assert.deepEqual(f.writes,[]);
});

test('AUTH-03/11 provider refusal never replays a request or extends the host deadline', async t => {
  const f = await fixture(t,'/pages/',true,true);
  await f.page.clock.install();
  await f.login();
  await f.signedIn();
  f.refuse = true;
  await f.page.keyboard.press('Shift');
  const denied = f.page.waitForResponse(r => r.url().includes('/auth/session/') && r.status()===403);
  await f.page.clock.fastForward(255000);
  await denied;
  await f.signedIn();
  await f.page.clock.fastForward(46000);
  await f.page.locator('#workspace-name').filter({hasText:'On this device'}).waitFor();
  assert.equal(f.scopes.length,1);
  assert.equal(f.provider.filter(s=>s==='refresh_token').length,1);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.errors,[]);
});
