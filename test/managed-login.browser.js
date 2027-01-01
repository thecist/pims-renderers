// Isolated OAuth service and HTTP resource. No interactive account or external calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from '../table/server.js';
import { scopeFor } from '../common/library.js';

let browser;
test.before(async () => {
  browser = await chromium.launch({channel:process.env.PIMS_BROWSER_CHANNEL || undefined});
});
test.after(() => browser?.close());

async function fixture(t,path,{renewable=true,direct=false}={}) {
  const as='https://login.invalid/tenant';
  const config={host:'',domain:'https://login.invalid',clientId:'client',flow:direct?'oidc':'managed',
    authorizationEndpoint:'https://login.invalid/authorize',tokenEndpoint:'https://login.invalid/token',
    revocationEndpoint:'https://login.invalid/revoke',requireIssuer:true,authorizationServer:as,
    ...(direct && {issuer:as}),renewal:{idleSeconds:600,maxSeconds:3600}};
  let nonce;
  const events=[], errors=[], posts=[];
  const send=async (url,{body})=>{
    const q=Object.fromEntries(body);
    if (url===config.revocationEndpoint) {
      events.push('revoke');
      assert.equal(q.token,'private-refresh');
      return new Response('');
    }
    assert.equal(url,config.tokenEndpoint);
    assert.equal(q.resource,direct ? undefined : config.host);
    events.push(q.grant_type);
    const first=!!q.code;
    if (!first) assert.equal(q.refresh_token,'private-refresh');
    const claims={iss:as,sub:'direct-user',aud:config.clientId,exp:Date.now()/1000+1200,...first&&{nonce}};
    return Response.json({access_token:direct?'provider-only':first?'original':'replacement',
      token_type:'Bearer',expires_in:300,...renewable && first && {refresh_token:'private-refresh'},
      id_token:direct?'test.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.test':'ignored'});
  };
  const server=createServer(config,[],[],{send});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin=config.host='http://127.0.0.1:'+server.address().port;
  const page=await browser.newPage();
  t.after(()=>page.close());
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install();
  await page.route('https://login.invalid/**',route=>route.fulfill({body:'Login',contentType:'text/html'}));
  await page.route(origin+'/**',route=>{
    const req=route.request(), url=new URL(req.url()), p=url.pathname;
    const json=data=>route.fulfill({json:data});
    if(p==='/openapi.json') return json({paths:{'/v1/views':{},'/v1/tables':{}}});
    if(!p.startsWith('/v1/'))return route.continue();
    if(/private-refresh|provider-only/.test(JSON.stringify([req.headers(),req.postData()])))errors.push('provider credential');
    if(p==='/v1/token') {
      posts.push(req.postDataJSON());
      return json({access_token:posts.length===1?'original':'replacement',expires_in:300});
    }
    const bearer=req.headers().authorization;
    if(!['Bearer original','Bearer replacement'].includes(bearer)) errors.push('unexpected bearer');
    if(req.method()==='DELETE' && p==='/v1/session') {
      events.push('end '+bearer);
      return route.fulfill({status:204});
    }
    if(req.method()!=='GET') errors.push('unexpected write');
    if(p==='/v1/tables') return json({workspace:{name:'Fixture'},tables:[]});
    if(p==='/v1/types') return json({packages:[]});
    return route.fulfill({status:404,json:{}});
  });
  await page.goto(origin+path);
  const sticky=path==='/sticky/';
  if(sticky)await page.locator('#open-settings').click();
  await (path==='/pages/' ? page.locator('#connect') :
    page.getByRole('button',{name:/^Sign in/})).click();
  await page.waitForURL('https://login.invalid/**');
  const url=new URL(page.url()), q=url.searchParams;
  assert.equal(url.origin+url.pathname,config.authorizationEndpoint);
  assert.equal(q.get('scope'),direct?'openid':scopeFor(true,path==='/'));
  assert.equal(q.get('resource'),direct?null:origin);
  assert.equal(q.get('redirect_uri'),origin+'/');
  assert.equal(q.get('code_challenge_method'),'S256');
  nonce=q.get('nonce');
  await page.goto(origin+'/?'+new URLSearchParams({iss:as,code:'once',state:q.get('state')}));
  await page.waitForURL(origin+path);
  const ready=async()=>{
    if(sticky) {
      await page.locator('#open-settings').click();
      await page.getByRole('button',{name:'Sign out'}).waitFor();
    } else await page.locator('#workspace-name').filter({hasText:'Fixture'}).waitFor();
  };
  await ready();
  return {events,errors,posts,page,ready,origin};
}

for(const path of ['/','/pages/','/sticky/']) {
  test('AUTH-12/13 '+path+' uses managed access directly, renews, restores and signs out',async t=>{
    const f=await fixture(t,path);
    const {page,origin}=f;
    assert.deepEqual(f.posts,[]);
    const retired=page.waitForResponse(r=>r.url()===origin+'/v1/session');
    await page.keyboard.press('Shift');
    await page.clock.fastForward(255000);
    await retired;
    assert.deepEqual(f.events,['authorization_code','refresh_token','end Bearer original']);
    await page.reload();
    await f.ready();
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage,document.cookie])),
      /private-refresh|original|replacement|ignored/);
    if(path==='/pages/') await page.locator('#workspace').click();
    const leaving=page.waitForEvent('framenavigated',frame=>frame===page.mainFrame());
    await page.getByRole('button',{name:'Sign out'}).click();
    await leaving;
    assert.deepEqual(f.events.slice(-2).sort(),['end Bearer replacement','revoke']);
    assert.deepEqual(f.posts,[]);
    assert.deepEqual(f.errors,[]);
  });
}

test('AUTH-12 a managed login without a refresh token expires normally',async t=>{
  const f=await fixture(t,'/pages/',{renewable:false});
  await f.page.keyboard.press('Shift');
  await f.page.clock.fastForward(301000);
  await f.page.locator('#workspace-name').filter({hasText:'On this device'}).waitFor();
  assert.deepEqual(f.events,['authorization_code']);
  assert.deepEqual(f.posts,[]);
});

test('AUTH-12 a refused replacement leaves the original session and deadline intact',async t=>{
  const f=await fixture(t,'/');
  // Make the resource refuse the next managed bearer before replacement.
  await f.page.route(f.origin+'/v1/tables',async route=>{
    if(route.request().headers().authorization==='Bearer replacement')
      return route.fulfill({status:401,json:{}});
    return route.fallback();
  });
  const refused=f.page.waitForResponse(r=>r.status()===401);
  await f.page.keyboard.press('Shift');
  await f.page.clock.fastForward(255000);
  await refused;
  await f.page.reload();
  await f.ready();
  assert.ok(!f.events.includes('end Bearer original'));
  assert.deepEqual(f.posts,[]);
});

test('AUTH-01/12 direct OpenID login exchanges only fresh ID tokens at the host',async t=>{
  const f=await fixture(t,'/pages/',{direct:true});
  const retired=f.page.waitForResponse(r=>r.url()===f.origin+'/v1/session');
  await f.page.keyboard.press('Shift');
  await f.page.clock.fastForward(255000);
  await retired;
  assert.equal(f.posts.length,2);
  for (const request of f.posts) {
    assert.match(request.subject_token,/^test\./);
    assert.equal(request.scope,'read:view write:view');
  }
  assert.deepEqual(f.errors,[]);
});

// Serve the portable files unbundled in a real browser. All requests use the
// isolated service below and no interactive login or provider account.
test('AUTH-12 a browser-only renderer can use the portable ES modules', async t => {
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const page=await browser.newPage();
  t.after(()=>page.close());
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const result=await page.evaluate(async()=>{
    const {managedLogin}=await import('/common/managed.js');
    const host='https://store.invalid', service='https://service.invalid';
    const requests=[];
    const send=async (url,options)=>{
      requests.push([new URL(url).pathname,options.method ?? 'GET']);
      if (url===host+'/.well-known/oauth-protected-resource')
        return Response.json({resource:host,authorization_servers:[service]});
      if (url===service+'/.well-known/oauth-authorization-server')
        return Response.json({issuer:service,authorization_endpoint:service+'/start',
          token_endpoint:service+'/token',revocation_endpoint:service+'/revoke',response_types_supported:['code']});
      if (url===host+'/v1/tables')return Response.json({tables:[]});
      if (url===host+'/v1/session' || url===service+'/revoke') return new Response(null,{status:204});
      if (url===service+'/token' && options.body.get('resource')===host)
        return Response.json({token_type:'Bearer',expires_in:300,
          ...(options.body.has('code')?{access_token:'test-initial',refresh_token:'test-private'}:
            {access_token:'test-next'})});
      throw Error('Unexpected endpoint');
    };
    const client=await managedLogin({host,discover:true,clientId:'web',scope:'read:view',
      redirect:location.origin+'/callback'},sessionStorage,send);
    const q=(await client.authorize()).searchParams;
    const grant=await client.finish(new URLSearchParams({state:q.get('state'),code:'test-code'}));
    const changed=(await grant.renew()).access_token==='test-next';
    const stored=JSON.stringify([localStorage,sessionStorage,history.state]);
    const signedOut=await grant.signOut();
    return {changed,signedOut,stored,requests};
  });
  assert.ok(result.changed && result.signedOut);
  assert.doesNotMatch(result.stored,/test-initial|test-next|test-private/);
  assert.equal(result.requests.filter(([path])=>path==='/token').length,2);
  assert.equal(result.requests.filter(([path])=>path==='/v1/session').length,2);
  assert.equal(result.requests.filter(([path])=>path==='/revoke').length,1);
});
