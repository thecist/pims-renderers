import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicLogin } from '../common/config.js';
import { createServer } from './renewal-fixture.js';

const env = {
  PIMS_COGNITO_POOL_ID: 'us-west-2_Example', PIMS_COGNITO_CLIENT_ID: 'abc',
  PIMS_COGNITO_PREFIX: 'login', PIMS_COGNITO_HOST: 'https://host.invalid'
};
const code = { code:'once', verifier:'v'.repeat(43), nonce:'n'.repeat(43) };

async function setup(t) {
  const config = publicLogin({...env,PIMS_RENEW_IDLE_SECONDS:'60',PIMS_RENEW_MAX_SECONDS:'120'});
  const state = {now:Date.now(), calls:[], claims:{}, refresh:'secret-one'};
  const send = async (url, options) => {
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');
    const form = Object.fromEntries(options.body);
    assert.equal(form.client_id, config.clientId);
    state.calls.push(form);
    if (url === config.domain + '/oauth2/revoke') return new Response('', {status:state.revokeStatus ?? 200});
    assert.equal(url,config.domain + '/oauth2/token');
    if (state.block) await state.block;
    if (state.refuse) return Response.json({error:'invalid_grant'}, {status:400});
    const claims = { sub:'same', iss:config.issuer, aud:config.clientId, token_use:'id',
      exp:Date.now()/1000 + 300, ...form.code && {nonce:code.nonce}, ...state.claims };
    const jwt = 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test';
    return Response.json({id_token:state.omit ? undefined : jwt, access_token:'secret-access',
      refresh_token:state.refresh});
  };
  const server = createServer(config, [], {send, now:() => state.now});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  state.post = (op, {cookie=state.cookie, from=origin, id=state.id, data}={}) => {
    const start = op === 'start';
    return fetch(origin+'/auth/session'+(start?'':'/'+id), {
      method:'POST', headers:{origin:from, 'content-type':'application/json', ...cookie && {cookie}},
      body:JSON.stringify(data ?? (start ? code : {op}))
    });
  };
  state.login = async () => {
    const res = await state.post('start');
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'no-store');
    const json = await res.json();
    assert.doesNotMatch(JSON.stringify(json), /secret-/);
    assert.ok(json.id_token);
    if (!state.refresh) return assert.equal(json.renewal,undefined);
    state.id = json.renewal;
    assert.match(state.id, /^[a-zA-Z0-9_-]{32}$/);
    const header = res.headers.get('set-cookie');
    assert.match(header,/HttpOnly/i);
    assert.match(header,/SameSite=Strict/i);
    assert.ok(header.includes('Path=/auth/session/'+state.id));
    state.cookie = header.split(';')[0];
    assert.deepEqual(state.calls[0], {client_id:'abc', grant_type:'authorization_code',
      code:'once', code_verifier:code.verifier, redirect_uri:origin+'/'});
  };
  return state;
}

test('AUTH-11 renewal is bounded by finite operator settings', () => {
  for (const value of ['-1','0','Infinity','abc','1.5'])
    assert.throws(() => publicLogin({...env,PIMS_RENEW_IDLE_SECONDS:value}));
});

test('AUTH-02/11 only this login can renew, rotate and revoke through the configured domain', async t => {
  const f = await setup(t);
  assert.equal((await f.post('start',{from:'https://attacker.invalid'})).status,403);
  assert.equal((await f.post('start',{data:{code:'incomplete'}})).status,400);
  assert.equal(f.calls.length,0);
  await f.login();
  for (const opt of [{from:'https://other.invalid'},{cookie:''},{cookie:'pims=other'}])
    assert.equal((await f.post('renew',opt)).status,403);
  assert.equal(f.calls.length,1);
  f.refresh='secret-two';
  for (const expected of ['secret-one','secret-two','secret-two']) {
    const res = await f.post('renew');
    assert.equal(res.status,200);
    assert.doesNotMatch(await res.text(), /secret-/);
    assert.deepEqual(f.calls.at(-1), {grant_type:'refresh_token',client_id:'abc',refresh_token:expected});
    f.refresh=undefined;
  }
  assert.equal((await f.post('end')).status,204);
  assert.deepEqual(f.calls.at(-1),{client_id:'abc',token:'secret-two'});
  assert.equal((await f.post('renew')).status,403);
});

test('AUTH-11 logout wins against rotation already in flight', async t => {
  const f = await setup(t);
  await f.login();
  const {promise,resolve} = Promise.withResolvers();
  f.block=promise;
  f.refresh='secret-two';
  const pending = f.post('renew');
  while(f.calls.length < 2) await new Promise(resolve => setTimeout(resolve,5));
  assert.equal((await f.post('renew')).status,409);
  // Wait for actual revocation before allowing the blocked provider to reply.
  const end = await f.post('end');
  resolve();
  assert.equal(end.status,204);
  assert.equal((await pending).status,403);
  assert.ok(f.calls.some(c => c.token==='secret-two'));
  assert.equal((await f.post('renew')).status,403);
});

test('AUTH-11 idle and absolute deadlines survive rotation and touches', async t => {
  const f = await setup(t);
  await f.login();
  f.now+=45000;
  await f.post('renew');
  f.now+=15000;
  assert.equal((await f.post('renew')).status,403);
  await f.login();
  for (let i=0;i<3;i++) {
    f.now+=35000;
    assert.equal((await f.post('touch')).status,204);
  }
  f.now+=15000;
  assert.equal((await f.post('renew')).status,403);
});

test('AUTH-01/11 failed, incomplete and changed identities do not create a renewable session', async t => {
  const f = await setup(t);
  f.refresh=undefined;
  await f.login();
  f.refresh='secret-one';
  for (const v of [{sub:'another'},{iss:'wrong'},{aud:'wrong'},{nonce:'wrong'},{exp:1},
    {token_use:'access'},{omit:true},{refuse:true}]) {
    await f.login();
    f.claims=v;
    f.omit=v.omit;
    f.refuse=v.refuse;
    const res = await f.post('renew');
    assert.ok(res.status>=400);
    assert.doesNotMatch(await res.text(), /secret-|id_token/);
    assert.equal((await f.post('renew')).status,403);
    f.claims={};
    f.omit=f.refuse=false;
  }
  await f.login();
  f.revokeStatus=500;
  assert.ok((await f.post('end')).status>=400);
  assert.equal((await f.post('renew')).status,403);
});
