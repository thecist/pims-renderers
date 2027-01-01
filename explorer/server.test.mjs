import test from 'node:test';
import assert from 'node:assert/strict';
import {createExplorer} from './server.mjs';
import {sessionScope,exchange} from './session.mjs';

test('AUTH-01/02 PORT-01 require operator configuration, allow only explicit public assets',async t=>{
  assert.throws(()=>createExplorer({}));
  const env={PIMS_COGNITO_HOST:'http://127.0.0.1:8081',PIMS_COGNITO_POOL_ID:'us-west-2_example',
     PIMS_COGNITO_CLIENT_ID:'testclient',PIMS_COGNITO_PREFIX:'example',PRIVATE:'never send'};
  const server=createExplorer(env);
  await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  // This separate reader has a PKCE callback but no provider-renewal route.
  const publicConfig=await (await fetch(base+'/auth.json')).json();
  assert.equal(Object.hasOwn(publicConfig,'renewal'),false);
  assert.equal(publicConfig.host,env.PIMS_COGNITO_HOST);
  for(const asset of ['/','/?code=test&state=x','/app.mjs','/style.css','/core.mjs','/session.mjs','/cognito.js','/auth.json']){
    const r=await fetch(base+asset);
    assert.equal(r.status,200,asset);
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.doesNotMatch(await r.text(),/never send|code=test/);
  }
  const seen=new Set();
  async function checkImports(url) {
    if(seen.has(url)) return;
    seen.add(url);
    const response=await fetch(url);
    assert.equal(response.status,200,url);
    for(const [,specifier] of (await response.text()).matchAll(/\b(?:import|from)\s*['"]([^'"]+)['"]/g)){
      await checkImports(new URL(specifier,url).href);
    }
  }
  await checkImports(base+'/app.mjs');
  for(const asset of ['/.env.cognito','/server.mjs','/common/session.js','/core.test.mjs','//auth.json','/v1/token','/.git/config']){
    assert.equal((await fetch(base+asset)).status,404,asset);
  }
  assert.equal((await fetch(base+'/',{method:'POST'})).status,404);
});
test('AUTH-01/08 request exactly the host read scope, fail closed on a wider scope',async()=>{
  for(const scope of ['tables:read','read:view']){
    const paths={'/v1/tables':{get:{}},'/v1/tables/{tableId}/changes':{get:{}}};
    if(scope==='read:view')paths['/v1/views']={get:{}};
    assert.equal(sessionScope({paths}),scope);
    const token={access_token:'fixture',expires_in:100,scope};
    const send=async(url,o)=>{
      assert.equal(o.method,'POST');
      assert.equal(o.redirect,'error');
      assert.equal(o.credentials,'omit');
      assert.equal(JSON.parse(o.body).scope,scope);
      return Response.json(token);
    };
    assert.deepEqual(await exchange('http://127.0.0.1:8081','test',scope,send),token);
    token.scope+=' tables:write';
    await assert.rejects(exchange('http://127.0.0.1:8081','test',scope,send));
  }
  assert.throws(()=>sessionScope({paths:{}}));
});
