import test from 'node:test';
import assert from 'node:assert/strict';
import { exchange } from '../common/session.js';

test('AUTH-02/09 invalid exchange responses never become saved sessions', async () => {
  const user = { jwt: 'isolated-test', username: 'Sam', subject: 'test' };
  for (const response of [
    null, {}, { access_token: '', expires_in: 900 }, { access_token: 1, expires_in: 5 },
    ...[0, -1, 0.8, 901, Infinity, null, '300'].map(expires_in => ({ access_token: 'test', expires_in }))
  ]) {
    await assert.rejects(exchange(async () => response, user, 'read:view', {}), /usable session/);
  }
});

test('AUTH-01/02/09 the session omits all provider credentials and respects the shorter host expiry', async () => {
  const user = { jwt: 'isolated-test', username: 'Sam', subject: 'test' };
  const start = Math.floor(Date.now() / 1000) * 1000;
  const result = await exchange(async (path, method, body) => {
    assert.equal(path, '/v1/token');
    assert.equal(method, 'POST');
    assert.equal(body.subject_token, user.jwt);
    assert.equal(body.scope, 'read:view write:view');
    return { access_token: 'pims', expires_in: 60, refresh_token: 'must-discard' };
  }, user, 'read:view write:view');
  assert.ok(result.expiresAt >= start + 60000 && result.expiresAt <= Date.now() + 60000);
  assert.deepEqual(result, { bearer: 'pims', username: 'Sam', subject: 'test', expiresAt: result.expiresAt });
});

// Hold the host response past sign-out, after provider renewal has succeeded.
test('AUTH-05/11 approvals defer renewal and sign-out drains an in-flight exchange', async t => {
  const {trackSession} = await import('../common/session.js');
  const config = {host:'https://host.invalid', issuer:'https://issuer.invalid', clientId:'test',
    renewal:{idleSeconds:600,maxSeconds:3600}};
  const session = {bearer:'old', subject:'same', renewal:'q'.repeat(32), expiresAt:Date.now()+300000};
  const jwt = 'test.' + Buffer.from(JSON.stringify({sub:'same',iss:config.issuer,aud:config.clientId,
    exp:Date.now()/1000+900,token_use:'id'})).toString('base64url') + '.fixture';
  const calls = [];
  let input, busy = true;
  globalThis.document = {hidden:false,addEventListener(type,fn){if(type==='input')input=fn;}};
  t.after(() => {delete globalThis.document;});
  t.mock.method(globalThis,'fetch',async (url,req) => {
    if(url===config.host+'/v1/session') {
      calls.push(req.headers.Authorization);
      return new Response(null,{status:204});
    }
    const {op}=JSON.parse(req.body);
    calls.push(op);
    return Response.json({id_token:jwt});
  });
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
  const host = Promise.withResolvers();
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const stop = trackSession(session,config,'read:view',async (path,method,body) => {
    calls.push([path,method,body.scope]);
    return host.promise;
  },{busy:() => busy,change:() => calls.push('reconnected'),expire:() => calls.push('expired')});
  input({isTrusted:true});
  t.mock.timers.tick(240001);
  await turn();
  assert.deepEqual(calls,['touch']);
  busy=false;
  t.mock.timers.tick(3000);
  await turn();
  assert.deepEqual(calls.at(-1),['/v1/token','POST','read:view']);
  let ended=false;
  const result = stop().then(() => {ended=true;});
  await turn();
  assert.equal(ended,false,'wait for the pending bearer before navigating away');
  host.resolve({access_token:'late',expires_in:300});
  await result;
  assert.deepEqual(calls.slice(-2),['end','Bearer late']);
  assert.ok(!calls.includes('reconnected'));
});
