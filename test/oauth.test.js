import test from 'node:test';
import assert from 'node:assert/strict';
import { loginConfig } from '../common/config.js';
import { createServer } from '../table/server.js';
import { signInUrl, finishSignIn } from '../common/cognito.js';
import { managedSession, nextRefreshToken } from '../common/oauth.js';

const host = 'https://pims.example';
const as = 'https://login.example/tenant';
const env = {PIMS_AUTH_HOST:host,PIMS_AUTH_CLIENT_ID:'client',PIMS_AUTH_SERVER:as};
const service = {issuer:as,authorization_endpoint:'https://login.example/start?theme=light',
  token_endpoint:'https://login.example/token',revocation_endpoint:'https://login.example/revoke',
  authorization_response_iss_parameter_supported:true,response_types_supported:['code'],
  token_endpoint_auth_methods_supported:['none'],code_challenge_methods_supported:['S256']};
const resource = {resource:host,authorization_servers:[as]};
const token = {access_token:'valid-bearer',token_type:'bearer',expires_in:300};
const scope = 'read:view write:view';
const redirect = 'https://renderer.example/';
const metadata = (r=resource,s=service,seen=[]) => async (url,init) => {
  assert.equal(init.redirect,'error');
  assert.equal(init.credentials,'omit');
  seen.push(url);
  return Response.json(url.startsWith(host+'/') ? r : s);
};

test('AUTH-13 explicit or protected-resource discovery pins one authorization server',async()=>{
  const seen=[];
  const managed=await loginConfig({...env,PIMS_AUTH_SERVER:undefined,PIMS_AUTH_DISCOVER:'true'},
    metadata(resource,service,seen));
  assert.deepEqual(seen,[host+'/.well-known/oauth-protected-resource',
    'https://login.example/.well-known/oauth-authorization-server/tenant']);
  assert.equal(managed.flow,'managed');
  assert.equal(managed.authorizationServer,as);
  assert.equal(managed.issuer,undefined);
  assert.equal(managed.tokenEndpoint,service.token_endpoint);
  assert.deepEqual(await loginConfig(env,metadata()),managed);
  const many={...resource,authorization_servers:['https://another.example',as]};
  assert.deepEqual(await loginConfig({...env,PIMS_AUTH_DISCOVER:'true'},metadata(many)),managed);
  await assert.rejects(loginConfig({...env,PIMS_AUTH_SERVER:undefined,PIMS_AUTH_DISCOVER:'true'},metadata(many)));
  for (const bad of [{resource:host+'/'},{authorization_servers:['https://other.example']},
    {authorization_servers:[]},{authorization_servers:'wrong'}]) {
    const calls=[];
    await assert.rejects(loginConfig({...env,PIMS_AUTH_DISCOVER:'true'},metadata({...resource,...bad},service,calls)));
    assert.equal(calls.length,1);
  }
});

test('AUTH-01/13 provider metadata cannot redirect a client or silently change flow',async()=>{
  for(const patch of [{issuer:as+'/'},{token_endpoint:'http://insecure.example'},
    {authorization_endpoint:'https://u:p@login.example/start'}, {revocation_endpoint:'https://x.example/#bad'},
    {authorization_endpoint:as+'?redirect_uri=https://bad.example'},
    {grant_types_supported:['password']},{response_types_supported:['token']},
    {code_challenge_methods_supported:['plain']},{token_endpoint_auth_methods_supported:['client_secret_post']}])
    await assert.rejects(loginConfig(env,metadata(resource,{...service,...patch})));
  for(const patch of [{PIMS_AUTH_HOST:'https://pims.example/path'}, {PIMS_OIDC_ISSUER:as},
    {PIMS_AUTH_SERVER:'https://issuer.example/#fragment'}, {PIMS_AUTH_SERVER:'http://host.invalid'},
    {PIMS_COGNITO_POOL_ID:'us-west-2_Example'}, {PIMS_AUTH_CLIENT_ID:''}])
    await assert.rejects(loginConfig({...env,...patch},metadata()));
  await assert.rejects(loginConfig(env,async()=>new Response('bad',{status:500})));
  const urls=[];
  const config=await loginConfig({...env,PIMS_AUTH_SERVER:undefined,PIMS_OIDC_ISSUER:as},
    metadata(resource,service,urls));
  assert.deepEqual(urls,[as+'/.well-known/openid-configuration']);
  assert.equal(config.issuer,as);
  assert.equal(config.flow,'oidc');
});

test('AUTH-12/13 PKCE and RFC 9207 bind the callback to the selected service, host and scope',async()=>{
  const login=await loginConfig(env,metadata());
  const values=new Map();
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  for(const change of ['iss','repeat','missing','host','flow','scope','endpoint']) {
    const url=await signInUrl(login,redirect,storage,scope);
    assert.equal(url.pathname,'/start');
    const q=url.searchParams;
    assert.equal(q.get('theme'),'light');
    assert.equal(q.get('scope'),scope);
    assert.equal(q.get('resource'),host);
    assert.equal(q.get('code_challenge_method'),'S256');
    assert.equal(q.has('nonce'),false);
    const params=new URLSearchParams({code:'once',state:q.get('state'),iss:as});
    const cfg={...login};
    if(change==='iss')params.set('iss','https://other.example');
    if(change==='repeat')params.append('iss',as);
    if(change==='missing')params.delete('iss');
    if(change==='host')cfg.host='https://other.example';
    if(change==='flow')cfg.flow='oidc';
    if(change==='endpoint')cfg.tokenEndpoint='https://other.example/token';
    let called=false;
    await assert.rejects(finishSignIn(cfg,redirect,params,storage,()=>{called=true;},
      change==='scope'?'read:view':scope));
    assert.equal(called,false);
    assert.equal(values.size,0);
  }
});

test('AUTH-12 optional initial renewal, retained and rotated credentials, no scope escalation',()=>{
  assert.equal(nextRefreshToken({}),undefined);
  assert.equal(nextRefreshToken({},'old'),'old');
  assert.equal(nextRefreshToken({refresh_token:'new'},'old'),'new');
  for(const value of [null,'',1,'  ']) assert.throws(()=>nextRefreshToken({refresh_token:value},'old'));
  const first=managedSession({...token,scope:'read:view',refresh_token:'never-forward',id_token:'unrelated'},scope);
  assert.deepEqual(first,{...token,scope:'read:view'});
  assert.equal(managedSession(token,first.scope).scope,'read:view');
  for(const patch of [{access_token:null},{access_token:'bad token'},{token_type:'other'},
    {expires_in:901},{expires_in:0},{expires_in:'300'},{scope:''},{scope:'read:view manage:grants'},
    {scope:'read:view write:view'}])
    assert.throws(()=>managedSession({...token,...patch},first.scope));
});

test('AUTH-11/12 managed flow uses only the chosen service and the same resource on renewal',async t=>{
  const login=await loginConfig(env,metadata());
  const calls=[];
  let result;
  const server=createServer(login,[],[],{send:async (url,options)=>{
    calls.push({url,form:Object.fromEntries(options.body)});
    assert.equal(options.redirect,'error');
    return Response.json(result);
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const start={code:'once',verifier:'v'.repeat(43),scope};
  const post=(data,id='',cookie='')=>fetch(origin+'/auth/session'+(id?'/'+id:''),{
    method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(data)});
  result=token;
  assert.equal((await post({...start,scope:'arbitrary'})).status,400);
  assert.equal((await post({...start,scope:'deliver:job'})).status,400);
  assert.equal(calls.length,0);
  const once=await post(start);
  assert.equal(once.status,200);
  assert.equal(once.headers.has('set-cookie'),false);
  assert.deepEqual(await once.json(),{...token,scope});
  const consoleScope='read:view write:view manage:grants run:action configure:action subscribe:view configure:delivery';
  const toolSession=await post({...start,scope:consoleScope});
  assert.equal(toolSession.status,200);
  assert.equal((await toolSession.json()).scope,consoleScope);
  assert.deepEqual(calls[0],{url:service.token_endpoint,form:{grant_type:'authorization_code',
    code:'once',code_verifier:start.verifier,redirect_uri:origin+'/',client_id:'client',resource:host}});
  result={...token,scope:'read:view',refresh_token:'secret',id_token:'ignored'};
  const response=await post(start);
  const {renewal,...publicPart}=await response.json();
  assert.deepEqual(publicPart,{...token,scope:'read:view'});
  const cookie=response.headers.get('set-cookie').split(';')[0];
  const renew=()=>post({op:'renew',resource:'https://wrong.invalid',scope:'manage:grants'},renewal,cookie);
  for (const [old,next] of [['secret',undefined],['secret','new'],['new',undefined]]) {
    result={...token,access_token:'renewed',refresh_token:next};
    const r=await renew();
    assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{...token,access_token:'renewed',scope:'read:view'});
    assert.deepEqual(calls.at(-1),{url:service.token_endpoint,form:{client_id:'client',
      grant_type:'refresh_token',refresh_token:old,resource:host,scope:'read:view'}});
  }
  result={...token,scope};
  assert.ok((await renew()).status>=400);
  assert.equal((await renew()).status,403);
  assert.equal(calls.at(-1).url,service.revocation_endpoint);
  assert.equal(calls.at(-1).form.token,'new');
});

test('AUTH-13 only explicit settings preserve loopback PIMS access for development',async()=>{
  const local={...env,PIMS_AUTH_HOST:'http://127.0.0.1:8081'};
  const result=await loginConfig(local,metadata());
  assert.equal(result.host,local.PIMS_AUTH_HOST);
  assert.equal((await loginConfig({...local,PIMS_AUTH_SERVER:undefined,PIMS_OIDC_ISSUER:as},metadata())).flow,'oidc');
  const sent=[];
  for(const patch of [{PIMS_AUTH_DISCOVER:'true'},{PIMS_AUTH_HOST:'http://other.example'},
    {PIMS_AUTH_HOST:'http://127.0.0.1:8081/path'},{PIMS_AUTH_HOST:'http://user@localhost'},
    {PIMS_AUTH_SERVER:'http://127.0.0.1:9000'}])
    await assert.rejects(loginConfig({...local,...patch},metadata(resource,service,sent)));
  assert.deepEqual(sent,[]);
});
