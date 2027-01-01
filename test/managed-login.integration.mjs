// The login service is isolated to this test. The resulting PIMS bearer,
// signature verification, scope and resource checks are real host behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from '../table/server.js';
import { scopeFor } from '../common/library.js';

const root = process.env.PIMS_TEST_HOST;
test('AUTH-03/08/10/12/13 managed OAuth retains issuer, account, host, scope and table restrictions',
  {skip:!root || !process.env.PIMS_TEST_DATABASE_URL}, async t=>{
    const {isolatedStore,session,request,grantRead,revokeRead} =
      await import(pathToFileURL(resolve(root,'test/support.js')));
    const start = await isolatedStore(t);
    const {app,store} = await start(randomUUID(),'owner');
    const other = await start(randomUUID(),'owner');
    const owner = await session(app,'owner');
    const table = await request(app,'POST','/v1/tables',owner,{name:'Permitted'},201);
    const sibling = await request(app,'POST','/v1/tables',owner,{name:'Separate'},201);
    const modern = !!(await app.inject({url:'/openapi.json'})).json().paths['/v1/views'];
    const scope = scopeFor(modern,false);
    const base = '/v1/tables/' + table.id;
    const otherPath = '/v1/tables/' + sibling.id;
    const allow = path => grantRead ? grantRead(app,path,owner,'guest') :
      request(app,'PUT',path+'/grants',owner,{subject:'guest'});
    const grant = await allow(base);
    await allow(otherPath);
    const original = await request(app,'GET',base+'/rows',owner);

    const host='https://resource.example',as='https://service.example';
    const config={flow:'managed',host,clientId:'pages',authorizationServer:as,
      tokenEndpoint:as+'/token',revocationEndpoint:as+'/revoke',renewal:{idleSeconds:60,maxSeconds:120}};
    const calls=[];
    // A third-party service exchanges a provider proof through the ordinary
    // host API. It never signs a PIMS identity or gets administrator access.
    const server=createServer(config,[],[],{send:async (url,{body})=>{
      const q=Object.fromEntries(body);
      calls.push(q);
      if (url===config.revocationEndpoint) return new Response();
      assert.equal(url,config.tokenEndpoint);
      assert.equal(q.resource,host);
      assert.equal(q.client_id,config.clientId);
      const first=q.grant_type==='authorization_code';
      if(!first) {
        assert.equal(q.refresh_token,'service-private');
        assert.equal(q.scope,scope);
      }
      const access_token=await session(app,'guest',scope,table.id);
      return Response.json({access_token,token_type:'Bearer',expires_in:290,scope,
        ...(first && {refresh_token:'service-private'})});
    }});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>server.close());
    const origin='http://127.0.0.1:'+server.address().port;
    let id='',cookie='';
    const send=data=>fetch(origin+'/auth/session'+(id?'/'+id:''),{method:'POST',
      headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(data)});
    const res=await send({code:'single-use',verifier:'k'.repeat(43),scope});
    assert.equal(res.status,200);
    cookie=res.headers.get('set-cookie').split(';')[0];
    const first=await res.json();
    id=first.renewal;
    const second=await (await send({op:'renew'})).json();
    assert.notEqual(first.access_token,second.access_token);
    for (const result of [first,second]) {
      assert.ok(!('refresh_token' in result || 'id_token' in result));
      const bearer=result.access_token;
      const current=await store.session(createHash('sha256').update(bearer).digest());
      assert.equal(current.subject,'guest');
      assert.equal(current.issuer,store.config.identity.issuer);
      assert.equal(current.tableId,table.id);
      assert.deepEqual(current.scopes,scope.split(' '));
      await request(other.app,'GET',base,bearer,undefined,401);
      await request(app,'GET',base,bearer);
      await request(app,'GET',otherPath,bearer,undefined,404);
      await request(app,'POST',base+'/rows',bearer,{values:{}},403);
      assert.deepEqual(await request(app,'GET',base+'/rows',owner),original);
    }
    await request(app,'DELETE','/v1/session',first.access_token,undefined,204);
    await request(app,'GET',base,first.access_token,undefined,401);
    if (revokeRead) await revokeRead(app,base,owner,grant.id);
    else await request(app,'DELETE',base+'/grants/'+grant.id,owner,undefined,204);
    await request(app,'GET',base,second.access_token,undefined,404);
    assert.equal((await send({op:'end'})).status,204);
    assert.equal(calls.at(-1).token,'service-private');
    assert.equal((await send({op:'renew'})).status,403);
    assert.equal(calls.length,3);
    assert.deepEqual(await request(app,'GET',base+'/rows',owner),original);
  });
