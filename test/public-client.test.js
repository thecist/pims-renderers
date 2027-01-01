import test from 'node:test';
import assert from 'node:assert/strict';
import { managedLogin } from '../common/managed.js';
import { sessionResource } from '../common/oauth.js';

test('AUTH-12 ACCESS-08 a writer who can run actions still discovers tables',()=>{
  for (const scope of ['write:view','tables:write','read:view','tables:read'])
    assert.equal(sessionResource('run:action '+scope),'tables',scope);
  assert.equal(sessionResource('run:action'),'registrations');
});

const host='https://store.example', server='https://accounts.example';
const settings={host,server,clientId:'web',scope:'read:view',redirect:'https://app.example/'};
async function begin(initial={refresh_token:'first'},scope=settings.scope) {
  const pending=new Map(), calls=[];
  const control={};
  const storage={setItem:(k,v)=>pending.set(k,v),getItem:k=>pending.get(k),removeItem:k=>pending.delete(k)};
  let count=0;
  const send=async (url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    if(url===server+'/.well-known/oauth-authorization-server')
      return Response.json({issuer:server,authorization_endpoint:server+'/start',
        token_endpoint:server+'/token',revocation_endpoint:server+'/end',response_types_supported:['code']});
    if(url===host+'/v1/tables') {
      assert.notEqual(initial.scope,'run:action','a run-only bearer cannot read tables');
      return Response.json({tables:[]});
    }
    if(url===host+'/v1/registrations'){
      control.checkedRun=true;
      return Response.json({registrations:[]});
    }
    if(url===host+'/v1/session'){
      calls.push(options.headers.Authorization);
      return new Response(null,{status:204});
    }
    const form=Object.fromEntries(options.body);
    calls.push(form);
    if(url===server+'/end')return new Response(null,{status:200});
    assert.equal(url,server+'/token');
    assert.equal(form.resource,host);
    if(control.delay)await control.delay;
    if(control.fail)return Response.json({error:'invalid_grant'},{status:400});
    return Response.json({access_token:'session-'+(++count),token_type:'Bearer',expires_in:300,
      ...(form.code?initial:control.next)});
  };
  const client=await managedLogin({...settings,scope},storage,send);
  const url=await client.authorize();
  assert.equal(url.searchParams.get('scope'),scope);
  assert.equal(url.searchParams.get('resource'),host);
  const active=await client.finish(new URLSearchParams({state:url.searchParams.get('state'),code:'one'}));
  assert.equal(pending.size,0);
  return {active,control,calls};
}

test('AUTH-12 ACTION-05 a narrowed action-only grant verifies without reading a table',async()=>{
  const {active,control}=await begin({scope:'run:action'},'read:view run:action');
  assert.equal(control.checkedRun,true);
  assert.equal(active.current.scope,'run:action');
});

test('AUTH-12 a public renderer holds only its managed refresh credential in memory',async()=>{
  const {active,control,calls}=await begin();
  assert.equal(active.current.access_token,'session-1');
  assert.ok(!JSON.stringify(active).includes('first'));
  assert.ok(active.canRenew);
  await active.renew();
  control.next={refresh_token:'second'};
  await active.renew();
  await active.renew();
  assert.equal(active.current.access_token,'session-4');
  assert.deepEqual(calls.flatMap(c=>c.refresh_token?[c.refresh_token]:[]),['first','first','second']);
  assert.equal(await active.signOut(),true);
  assert.ok(calls.some(c=>c.token==='second'));
  for(let n=1;n<=4;n++) assert.ok(calls.includes('Bearer session-'+n));
  assert.equal(active.current,undefined);
  await assert.rejects(active.renew());
});

test('AUTH-12 nonrenewable and refused public sessions still end normally',async()=>{
  const {active}=await begin({});
  assert.equal(active.canRenew,false);
  await assert.rejects(active.renew());
  assert.equal(await active.signOut(),true);
  const f=await begin();
  f.control.fail=true;
  await assert.rejects(f.active.renew());
  assert.equal(f.active.canRenew,false);
  assert.equal(f.active.current.access_token,'session-1');
  await f.active.signOut();
});

test('AUTH-12 concurrent public renewals share one grant and logout retires a late session',async()=>{
  const {promise,resolve}=Promise.withResolvers();
  const {active,control,calls}=await begin();
  control.delay=promise;
  control.next={refresh_token:'rotated'};
  const requests=[active.renew(),active.renew()];
  const ended=active.signOut();
  resolve();
  await Promise.allSettled(requests);
  await ended;
  assert.equal(active.current,undefined);
  assert.equal(calls.filter(c=>c.refresh_token).length,1);
  assert.ok(calls.includes('Bearer session-2'));
  assert.ok(calls.some(c=>c.token==='rotated'));
});
