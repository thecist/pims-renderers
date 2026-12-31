import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { followPages } from '../pages/live.js';
import { editableReleases, supported } from '../common/editors.js';
import { appOrigin, navigation, publicSettings, desktopRouter, releaseURL } from '../pages/windows/routes.mjs';

const env = 'PIMS_COGNITO_HOST=http://127.0.0.1:8081\nPIMS_COGNITO_CLIENT_ID=client\n' +
  'PIMS_COGNITO_PREFIX=example\nPIMS_COGNITO_POOL_ID=us-west-2_Example\nPIMS_USE_REGISTERED_LOGOUT=4174';
const settings = { host: 'http://127.0.0.1:8081', domain:'https://login.example.com',
  logout:'http://127.0.0.1:4174/' };

test('RENDER-15 keep a stable app ID, per-user installer, version-independent filename and profile',async()=>{
  const pkg = JSON.parse(await readFile(new URL('../pages/windows/package.json',import.meta.url)));
  assert.equal(pkg.build.appId,'dev.thecist.pims.pages');
  assert.equal(pkg.build.nsis.perMachine,false);
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall,false);
  assert.equal(pkg.build.nsis.artifactName,'PIMS-Pages-Setup.exe');
  assert.equal(releaseURL,'https://github.com/thecist/pims-renderers/releases/latest');
  assert.deepEqual(pkg.build.files,['app/**','package.json']);
});

test('AUTH-01/02/12 import only public client settings and reject an incomplete or unsafe connection',async()=>{
  const {config, source}=await publicSettings(env+'\nAWS_SECRET_ACCESS_KEY=discard\nPIMS_RENDERER_EDITORS=discard');
  assert.equal(config.host,settings.host);
  assert.equal(config.logout,settings.logout);
  assert.doesNotMatch(source,/discard|AWS_/);
  for(const value of ['', 'PIMS_AUTH_HOST=https://example.com',env.replace(settings.host,appOrigin),
    env.replace(settings.host,'http://insecure.invalid'),env.replace(settings.host,'https://user@other.example')])
    await assert.rejects(publicSettings(value));
});

test('AUTH-01 RENDER-15 restrict app, login and callback navigation to the chosen origins',()=>{
  for(const url of [appOrigin+'/pages/',appOrigin+'/?code=x&state=y',settings.domain+'/login'])
    assert.equal(navigation(url,settings),'allow',url);
  assert.equal(navigation(settings.logout,settings),'return');
  for(const url of [settings.domain+'.evil.test/',settings.domain+'@evil.test/','javascript:foo',
    'file:///C:/example',appOrigin+'/etc',settings.host+'/',settings.logout+'?code=secret',releaseURL])
    assert.equal(navigation(url,settings),'deny',url);
  assert.equal(navigation(settings.domain,null),'deny');
});

test('RENDER-14 Windows retains independently pinned operations and rejects unreviewed changes', async()=>{
  const pin=supported.find(p=>p.editor==='string');
  const operation={id:'pims.text.replace@1',kind:'replace',digest:pin.digest};
  const data=ops=>env+'\nPIMS_RENDERER_OPERATIONS='+JSON.stringify(ops);
  const settings=await publicSettings(data([operation]));
  const { config }=await publicSettings(settings.source);
  const route=desktopRouter({connection:async()=>config,active:()=>true});
  const request=path=>route(new Request(appOrigin+path)).then(response=>response.json());
  assert.deepEqual(await request('/operations.json'),[]);
  await request('/auth.json');
  const approved=await request('/operations.json');
  assert.deepEqual(approved,[operation]);
  const release={...pin,version:'0.0.1',apiVersion:'2.0.0',operations:[operation],standardsDigest:pin.digest};
  assert.equal(editableReleases([release],[],approved)[0].name,'string');
  const changed={...release,operations:[{...operation,digest:'sha256:'+'f'.repeat(64)}]};
  assert.deepEqual(editableReleases([changed],[],approved),[]);
  for(const invalid of [[operation,operation],[{...operation,digest:'bad'}],[{...operation,kind:'insert'}],{}])
    await assert.rejects(publicSettings(data(invalid)));
  assert.deepEqual(await request('/operations.json'),approved);
});

test('RENDER-15 only Pages assets can load, no default provider and no fallback to other services',async()=>{
  const reads=[];
  const route = desktopRouter({asset:async name=>{reads.push(name);return '__EDITOR_NONCE__';},
    connection:async()=>null});
  const get=path=>route(new Request(appOrigin+path));
  const one=await get('/pages/');
  assert.equal(one.status,200);
  assert.match(one.headers.get('content-security-policy'),/script-src 'self' 'nonce-/);
  assert.notEqual(await one.text(),await (await get('/pages/')).text());
  assert.deepEqual(reads,['index.html','index.html']);
  assert.equal(await (await get('/auth.json')).json(),null);
  for(const path of ['/.env','/pages/../config.json','/main.cjs','/test/desktop.js','/sticky/','/pages/bundle.js'])
    assert.equal((await get(path)).status,404,path);
  assert.equal((await route(new Request('http://127.0.0.1:8123/pages/'))).status,403);
  assert.deepEqual(reads,['index.html','index.html']);
});

test('AUTH-02/11 reject cross-origin renewal before reaching the provider',async()=>{
  const {config}=await publicSettings(env);
  let calls=0;
  const route=desktopRouter({connection:async()=>config,active:()=>true,asset:async()=>'<head>',send:async()=>{calls++;}});
  const getKey=async()=> (await (await route(new Request(appOrigin+'/pages/'))).text()).match(/content="([^"]+)"/)[1];
  const old=await getKey(), current=await getKey();
  assert.notEqual(old,current);
  await route(new Request(appOrigin+'/auth.json'));
  for(const [origin,proof] of [['https://unrelated.example',current],['null',current],['http://127.0.0.1:4174',current],
      [appOrigin,old],[appOrigin,''],[undefined,''],[undefined,old]]){
    const request=new Request(appOrigin+'/auth/session',{method:'POST',
      headers:{...(origin&&{origin}),'x-pages-window':proof,'content-type':'application/json'},body:JSON.stringify({code:'x',verifier:'a'.repeat(43),nonce:'b'.repeat(43)})});
    assert.equal((await route(request)).status,403);
  }
  assert.equal(calls,0);
});

test('RENDER-09/15 SYNC-02 suspend hidden feed and catch up once on return',async t=>{
  const doc=new EventTarget(), win=new EventTarget();
  doc.hidden=true;
  for(const [key,value] of [['document',doc],['window',win],['BroadcastChannel',undefined]]){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>old?Object.defineProperty(globalThis,key,old):Reflect.deleteProperty(globalThis,key));
  }
  const urls=[];
  const watcher=followPages({api:async url=>{urls.push(url);return {changes:[],nextCursor:'17'};}});
  t.after(()=>watcher.watch(null));
  const tick=()=>new Promise(resolve=>setTimeout(resolve,35));
  const show=hidden=>{doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'));};
  watcher.watch({id:'T'});
  await tick();
  assert.equal(urls.length,0);
  show(false);
  await tick();
  show(true);
  win.dispatchEvent(new Event('focus'));
  await tick();
  assert.equal(urls.length,1);
  show(false);
  await tick();
  assert.deepEqual(urls,['/v1/tables/T/changes?after=0','/v1/tables/T/changes?after=17']);
});
