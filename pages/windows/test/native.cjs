// Automated checks with a disposable Chromium profile. Never run in the installed app.
const {app,session,dialog,shell}=require('electron');
const {writeFileSync,mkdirSync}=require('node:fs');
const assert=require('node:assert/strict');
const {join,resolve}=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const http=require('node:http');
const root=process.env.PAGES_TEST_PROFILE;
const action=process.argv[2];
if(!/pages-test-[a-z0-9]+$/i.test(root)) throw Error('Use a disposable test directory.');
const profile=join(root,action==='login'?'auth':'device');
mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.on('window-all-closed',()=>{});
const {openPages}=require(join(resolve(process.env.PAGES_TEST_APP || 'app'),'shell.cjs'));
const origin='http://127.0.0.1:4196';
const note='Night train 🌙';
const links=[];
shell.openExternal=async url=>{links.push(url);};
dialog.showMessageBoxSync=()=>0;
dialog.showMessageBox=async()=>({response:0});
dialog.showOpenDialog=async()=>({filePaths:[]});
let win, server, apiCalls=[], nonce, exchanges=0;
const js=s=>win.webContents.executeJavaScript(s);
const click=sel=>js("document.querySelector("+JSON.stringify(sel)+").click();true");
async function waitFor(condition) {
  for(let i=0;i<240;i++) {
    try { if(await js(condition)) return; } catch {}
    await sleep(50);
  }
  throw Error('Timeout on '+condition+' '+await js('document.body.innerText.slice(-250)'));
}
async function prepareLogin() {
  const digest='sha256:'+'a'.repeat(64);
  const operation={id:'pims.text.replace@1',kind:'replace',digest};
  const onlyShared={id:digest,digest,version:'1.0.0',manifestDigest:digest,standardsDigest:digest,
    apiVersion:'2.0.0',operations:[operation]};
  server=http.createServer((req,res)=>{
    apiCalls.push([req.method,req.url,req.headers.authorization]);
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Methods','GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','authorization,content-type');
    res.setHeader('Content-Type','application/json');
    if(req.method==='OPTIONS') return res.writeHead(204).end();
    if(req.url==='/openapi.json') return res.end(JSON.stringify({paths:{'/v1/tables':{},'/v1/views':{}}}));
    if(req.url==='/v1/token'){
      exchanges++;
      return res.end(JSON.stringify({access_token:'test-only',expires_in:120}));
    }
    if(req.headers.authorization!=='Bearer test-only')return res.writeHead(401).end();
    if(req.url==='/v1/tables')return res.end(JSON.stringify({tables:[],workspace:{name:'Test workspace'}}));
    if(req.url==='/v1/types')return res.end(JSON.stringify({packages:[onlyShared]}));
    if(req.url==='/v1/session' && req.method==='DELETE')return res.writeHead(204).end();
    res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  writeFileSync(join(profile,'connection.env'),[
    'PIMS_COGNITO_HOST=http://127.0.0.1:'+server.address().port,'PIMS_COGNITO_POOL_ID=us-west-2_Example',
    'PIMS_COGNITO_PREFIX=fixture','PIMS_COGNITO_CLIENT_ID=client','PIMS_USE_REGISTERED_LOGOUT=4174',
    'PIMS_RENDERER_OPERATIONS='+JSON.stringify([operation])
  ].join('\n'));
  const provider='https://fixture.auth.us-west-2.amazoncognito.com';
  session.defaultSession.protocol.handle('https',req=>{
    const url=new URL(req.url);
    if(url.origin!==provider)return new Response(null,{status:403});
    if(url.pathname==='/logout')return new Response('<script>location.replace("http://127.0.0.1:4174/")</script>',{headers:{'content-type':'text/html'}});
    assert.equal(url.searchParams.get('redirect_uri'),origin+'/');
    nonce=url.searchParams.get('nonce');
    const callback=origin+'/?code=isolated&state='+encodeURIComponent(url.searchParams.get('state'));
    return new Response('<script>location.replace('+JSON.stringify(callback)+')</script>',{headers:{'content-type':'text/html'}});
  });
  globalThis.fetch=async (url,opts)=>{
    if(url===provider+'/oauth2/revoke')return new Response('');
    assert.equal(url,provider+'/oauth2/token');
    assert.equal(opts.body.get('code'),'isolated');
    const claims={nonce,aud:'client',sub:'temporary',iss:'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_Example',
      token_use:'id',exp:Date.now()/1000+120};
    return Response.json({id_token:'fixture.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture',
      refresh_token:'never-in-renderer'});
  };
}
async function run() {
  if(action==='login') await prepareLogin();
  const start=performance.now();
  win=await openPages({hidden:true});
  win.webContents.on('console-message',event=>{
    if(event.level==='error') console.error('Renderer',event.message.slice(0,150));
  });
  await waitFor("performance.getEntriesByName('pages-ready').length===1");
  console.log(action, 'window to editable (ms)', Math.round(performance.now()-start),
    'document (ms)',await js("Math.round(performance.getEntriesByName('pages-ready')[0].startTime)"));
  assert.equal(await js("typeof require+':'+typeof process"),'undefined:undefined');
  assert.equal(await js("!!document.querySelector('textarea.fallback,.cm-content')"),true);
  assert.equal(await js("performance.getEntriesByType('resource').some(i=>!i.name.startsWith(location.origin+'/common/editor.js'))"),false);
  await waitFor("!!document.querySelector('.cm-content')");
  if(action==='login'){
    await click('#connect');
    await waitFor("document.querySelector('#connect').innerText.includes('temporary')");
    assert.equal(exchanges,1);
    assert.ok(apiCalls.some(([method,path,auth])=>path==='/v1/tables'&&method==='GET'&&auth==='Bearer test-only'));
    assert.equal(await js("JSON.stringify([localStorage,sessionStorage]).includes('never-in-renderer')"),false);
    const reloaded=new Promise(ok=>win.webContents.once('did-finish-load',ok));
    win.reload();
    await reloaded;
    await waitFor("document.querySelector('#connect').innerText.includes('temporary')");
    assert.equal(exchanges,1);
    await click('#connect');
    assert.equal(await js("document.querySelector('dialog').innerText.includes('Create a notebook')"),false,
      'A shared operation cannot initialize a new notebook');
    await js("Array.from(document.querySelectorAll('dialog button')).find(b=>b.innerText.includes('Sign out')).click();true");
    await waitFor("document.querySelector('#connect').innerText.includes('Connect to PIMS') && !sessionStorage.getItem('pims.logoutUnconfirmed')");
    assert.ok(apiCalls.some(([method,path])=>method==='DELETE'&&path==='/v1/session'));
  } else {
    if(action==='write'){
      await js("document.querySelector('.cm-content').focus();true");
      win.webContents.insertText(note);
      await waitFor("document.querySelector('#current').innerText.includes('Night train')");
      await click('#star');
    } else {
      assert.equal(await js("document.querySelector('.cm-content').textContent"),note);
      assert.equal(await js("document.querySelector('#star').getAttribute('aria-pressed')"),'true');
    }
    await click('#settings');
    assert.ok(await js("document.querySelector('dialog').innerText.includes('Download latest installer')"));
    await click('a[href="/installer"]');
    await sleep(120);
    assert.deepEqual(links,['https://github.com/thecist/pims-renderers/releases/latest/download/PIMS-Pages-Setup.exe']);
    await js("window.open('https://other.invalid/');true");
    await sleep(60);
    assert.equal(links.length,1);
    if (process.env.PAGES_TEST_SHOT) {
      await sleep(160);
      const image=await win.webContents.capturePage();
      writeFileSync(join(root,'settings.png'),image.toPNG());
    }
    await click('#close');
    assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"),true);
  }
  win.close();
  await sleep(180);
  console.log('PASS',action);
}
app.whenReady().then(run).then(()=>app.quit()).catch(error=>{
  console.error(error.message, apiCalls.map(([method,path])=>[method,path]));
  app.exit(1);
});
