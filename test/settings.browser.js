// Isolated, disposable sign-in fixture. Run with a test host checkout and a test database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../table/server.js';

const {PIMS_TEST_HOST:root,PIMS_TEST_DATABASE_URL:url,PIMS_TEST_STRING_TYPES:dir,
  PIMS_TEST_STRING_FINGERPRINT:fp}=process.env;
test('Inventory from Pages and Console • only authorized reviewers see field settings and decisions',
  {skip:!root||!url||!dir||!fp,timeout:200000},async t=>{
  const load=path=>import(pathToFileURL(resolve(root,path)));
  const {loadTypes}=await load('host/types/registry.js');
  const support=await load('test/support.js');
  const {isolatedStore,session,request}=support;
  // Stop active feed requests before the test store closes its Fastify app.
  let browser;
  t.after(async()=>{
    if(!browser)return;
    const pages=browser.contexts().flatMap(c=>c.pages());
    await Promise.all(pages.map(p=>p.unrouteAll({behavior:'wait'})));
    await browser.close();
  });
  const types=await loadTypes(dir,fp);
  const {id,digest,version,manifestDigest}=types.receipt.packages.find(p=>p.name==='string');
  const {app}=await (await isolatedStore(t))(randomUUID(),'owner',types);
  const owner=await session(app,'owner');
  const {id:tid}=await request(app,'POST','/v1/tables',owner,{name:'Inventory'},201);
  const base='/v1/tables/'+tid;
  const binding={pin:{id,digest,version,manifestDigest},settings:{},required:false,approval:'manual'};
  const field=await request(app,'POST',base+'/fields',owner,{name:'Item',binding},201);
  const add=name=>request(app,'POST',base+'/rows',owner,{values:{[field.id]:name}},201);
  const row=await add('First note');
  await add('Second note');
  const cell=base+'/rows/'+row.id+'/cells/'+field.id;
  const read=()=>request(app,'GET',cell,owner);
  const modern=!!support.approvedSharing;
  if(modern) await support.approvedSharing(app,base,owner,{action:'grant',grants:[
    {subject:'reader',effect:'allow',permission:'read:view',expiresAt:null},
    {subject:'writer',effect:'allow',permission:'write:view',expiresAt:null}],useBefore:null});
  else await request(app,'PUT',base+'/grants',owner,{subject:'reader'});
  const cfg={clientId:'fixture',issuer:'https://test.invalid'};
  const server=createServer(cfg);
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  cfg.host=cfg.domain=origin;
  browser=await chromium.launch({channel:process.env.PIMS_BROWSER_CHANNEL || undefined});
  const errors=[];
  const deliveries=[];
  let delayResponse;
  async function login(route,subject, timed = false) {
    const token=await session(app,subject);
    let exchanges=0;
    const page=await browser.newPage({viewport:{width:1150,height:780}});
    if (timed) await page.clock.install();
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>errors.push(String(e)));
    await page.route(origin+'/**',async match=>{
      const req=match.request(),path=new URL(req.url()).pathname;
      const send=json=>match.fulfill({json});
      if(path==='/oauth2/token') {
        const payload={nonce:'test',iss:cfg.issuer,aud:cfg.clientId,sub:subject,token_use:'id',exp:Date.now()/1000+300};
        return send({id_token:'test.'+Buffer.from(JSON.stringify(payload)).toString('base64url')+'.test'});
      }
      if (path==='/v1/token') {
        exchanges++;
        return send({access_token:token,expires_in:300});
      }
      if (path.startsWith('/v1/')||path==='/openapi.json') {
        if(route==='/pages/' && req.method()==='POST' && path!== '/v1/token')deliveries.push(path);
        const res=await app.inject({method:req.method(),url:req.url().slice(origin.length),headers:{
          ...(req.headers().authorization?{authorization:req.headers().authorization}:{}),
          ...(req.postData()?{'content-type':'application/json'}:{})
        },payload:req.postData()??undefined});
        if(delayResponse && path.endsWith('/proposals'))await delayResponse;
        return match.fulfill({status:res.statusCode,contentType:'application/json',body:res.body});
      }
      return match.continue();
    });
    await page.goto(origin+route);
    await page.evaluate(({cfg,route})=>{
      if(route!=='/')sessionStorage.setItem('pims.return',route);
      sessionStorage.setItem('pims.cognito.pending',JSON.stringify({...cfg,redirect:cfg.host+'/',
        state:'test',nonce:'test',verifier:'test',deadline:Date.now()+120000}));
    },{cfg,route});
    await page.goto(origin+'/?state=test&code=test');
    // AUTH-09: exercise review, permissions and live updates on restored sessions.
    const inventory = route==='/pages/' ? '#notebooks button' : '#table-title';
    await page.locator(inventory).filter({hasText:'Inventory'}).first().waitFor();
    await page.reload();
    if(route==='/pages/'){
      await page.locator('#notebooks button').filter({hasText:'Inventory'}).first().click();
      await page.locator('#list button').filter({hasText:'First note'}).first().click();
      await page.locator('#mode').filter({hasText:'Inventory'}).waitFor();
    } else await page.locator('#table-title').filter({hasText:'Inventory'}).waitFor();
    assert.equal(exchanges,1);
    return page;
  }
  const pages=await login('/pages/','owner');
  const viewer=await login('/pages/','reader');
  const viewerText=viewer.locator('.cm-content');
  await viewerText.filter({hasText:'First note'}).waitFor();
  const menu=async (page,text)=>{
    await page.locator('#more').click();
    await page.locator('#dialog-body button').filter({hasText:text}).first().click();
  };
  const screenshot=async (p,name)=>{
    if(process.env.PIMS_TEST_SHOTS) await p.screenshot({path:resolve(process.env.PIMS_TEST_SHOTS,name+'.png')});
  };
  assert.equal(await pages.getByText('Field settings').count(),0);
  const toggle=async(page,before,after)=>{
    await page.locator('#settings').click();
    const switcher=page.getByRole('switch',{name:'Auto-submit',exact:true});
    await switcher.waitFor();
    assert.equal(await switcher.isChecked(),before);
    await switcher.setChecked(after);
    if(after)await screenshot(page,'auto-submit');
    await page.locator('#close').click();
  };
  await toggle(pages,false,true);
  const editor=pages.locator('.cm-content');
  await editor.filter({hasText:'First note'}).click();
  await editor.press('Control+End');
  await pages.keyboard.insertText(' edit');
  await pages.waitForTimeout(900);
  await pages.keyboard.insertText('ed');
  await pages.waitForTimeout(1350);
  assert.deepEqual(deliveries,[]);
  await pages.locator('#status').filter({hasText:'Pending review'}).waitFor();
  assert.deepEqual(deliveries,[cell+'/proposals']);
  const submitted=await read();
  assert.equal(submitted.proposals[0].decision,null);
  assert.equal((await request(app,'GET',base,owner)).fields[0].typeRef.approval,'manual');
  assert.equal(submitted.state.value,'First note');
  assert.equal(submitted.proposals[0].submission.proposed.value,'First note edited');
  assert.equal(await viewerText.innerText(),'First note');
  await menu(pages,'Field settings');
  await pages.locator('select[name="approval"]').waitFor();
  assert.equal(await pages.locator('select[name="approval"]').inputValue(),'manual');
  await screenshot(pages,'page-settings');
  await pages.selectOption('select[name="approval"]','automatic');
  await pages.getByRole('button',{name:'Save settings'}).click();
  await pages.locator('#dialog').waitFor({state:'hidden'});
  assert.equal((await read()).proposals[0].decision,null);
  const consolePage=await login('/','owner');
  await consolePage.getByRole('button',{name:'1 pending'}).click();
  await consolePage.locator('#cell').getByText('Proposals',{exact:true}).waitFor();
  await screenshot(consolePage,'console-proposal');
  await consolePage.locator('#cell').getByRole('button',{name:'Close',exact:true}).click();
  await consolePage.getByRole('button',{name:'Settings for Item'}).click();
  await consolePage.locator('select[name="approval"]').waitFor();
  assert.equal(await consolePage.locator('select[name="approval"]').inputValue(),'automatic');
  await consolePage.locator('summary').filter({hasText:'More settings'}).click();
  await consolePage.locator('[name="maxLength"]').fill('140');
  await screenshot(consolePage,'console-settings');
  await consolePage.getByRole('button',{name:'Save settings'}).click();
  await consolePage.locator('#field-config').waitFor({state:'hidden'});
  assert.equal((await request(app,'GET',base,owner)).fields[0].typeRef.settings.maxLength,140);
  await menu(pages,'Field settings');
  await pages.locator('summary').filter({hasText:'More settings'}).click();
  assert.equal(await pages.locator('[name="maxLength"]').inputValue(),'140');
  await pages.getByRole('button',{name:'Cancel'}).click();
  await pages.locator('#list button').filter({hasText:'Second note'}).first().click();
  await pages.locator('#current').filter({hasText:'Second note'}).waitFor();
  await menu(pages,'Proposals');
  const next=pages.getByRole('button',{name:/1 pending on other pages/});
  await next.waitFor();
  await screenshot(pages,'page-find');
  await next.click();
  await pages.getByRole('button',{name:'Approve',exact:true}).waitFor();
  await pages.locator('#close').click();
  assert.equal(await pages.locator('#current').innerText(),'Second note');
  await pages.locator('#list button').filter({hasText:'First note'}).first().click();
  await pages.locator('#current').filter({hasText:'First note'}).waitFor();
  await pages.setViewportSize({width:390,height:780});
  await menu(pages,'Proposals');
  const approve=pages.getByRole('button',{name:'Approve',exact:true});
  await approve.waitFor();
  assert.equal(await pages.evaluate(()=>document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth+1),true);
  await screenshot(pages,'page-review');
  await approve.click();
  await pages.locator('#dialog').waitFor({state:'hidden'});
  assert.equal((await read()).state.value,'First note edited');
  await pages.locator('#mode').filter({hasText:'v2'}).waitFor();
  await viewer.locator('#mode').filter({hasText:'v2'}).waitFor();
  assert.equal(await viewerText.innerText(),'First note edited');
  assert.equal(await viewer.locator('#submit').isVisible(),false);
  await menu(pages,'Proposals');
  await pages.locator('.page-review').getByText('Applied',{exact:true}).waitFor();
  assert.equal(await approve.count(),0);
  await pages.locator('#close').click();
  await editor.filter({hasText:'First note edited'}).click();
  await editor.press('Control+End');
  await pages.keyboard.insertText(' again');
  await pages.locator('#mode').filter({hasText:'v3'}).waitFor();
  await pages.setViewportSize({width:1150,height:780});
  await toggle(pages,true,false);
  assert.equal((await read()).state.value,'First note edited again');
  await viewer.locator('#mode').filter({hasText:'v3'}).waitFor();
  assert.equal(await viewerText.innerText(),'First note edited again');
  const later=async(baseVersion,input)=>request(app,'POST',cell+'/proposals',owner,{
    proposalId:randomUUID(),revision:1,baseVersion,inputs:[input]});
  await editor.click();
  await editor.press('Control+End');
  await pages.keyboard.insertText(' local');
  await later(3,{kind:'insert',at:0,text:'Remote '});
  await pages.locator('#mode').filter({hasText:'v4'}).waitFor();
  assert.equal(await editor.innerText(),'Remote First note edited again local');
  assert.equal(await pages.locator('#status').textContent(),'Draft');
  assert.equal((await read()).proposals.length,3);
  await pages.keyboard.insertText('!');
  assert.equal(await editor.innerText(),'Remote First note edited again local!');
  await later(4,{kind:'append',text:' remote'});
  await pages.locator('#new-version').waitFor();
  await screenshot(pages,'live-draft');
  assert.equal(await editor.innerText(),'Remote First note edited again local!');
  await pages.locator('#new-version').click();
  await pages.locator('#dialog-body pre').filter({hasText:'Remote First note edited again remote'}).waitFor();
  await pages.locator('#close').click();
  await viewer.locator('#mode').filter({hasText:'v5'}).waitFor();
  assert.equal(await viewerText.innerText(),'Remote First note edited again remote');
  await add('New page from another session');
  await viewer.locator('#list button').filter({hasText:'New page from another session'}).waitFor();
  assert.equal((await read()).proposals.length,4);
  // A manual decision in Console should unlock the original Pages tab by
  // itself. This path also exercises a tab with a submitted, locked editor.
  const original=(await request(app,'GET',base,owner)).fields[0].typeRef;
  await request(app,'PUT',base+'/fields/'+field.id+'/settings',owner,{
    expected:original,approval:'manual',required:original.required,settings:original.settings});
  const author=await login('/pages/',modern?'writer':'owner');
  await toggle(author,false,true);
  await author.locator('#list button').filter({hasText:'Second note'}).first().click();
  const otherEditor=author.locator('.cm-content');
  await otherEditor.filter({hasText:'Second note'}).click();
  await otherEditor.press('Control+End');
  await author.keyboard.insertText(' approved in Console');
  await author.locator('#status').filter({hasText:'Pending review'}).waitFor();
  const reviewer=await login('/','owner');
  await reviewer.getByRole('button',{name:'1 pending'}).click();
  assert.equal(await viewer.locator('#list button').filter({hasText:'approved in Console'}).count(),0);
  await reviewer.locator('#cell').getByRole('button',{name:/ · Apply · /}).first().click();
  await author.locator('#mode').filter({hasText:'v2'}).waitFor();
  await author.locator('#status').filter({hasText:'Saved'}).waitFor();
  assert.equal(await otherEditor.getAttribute('contenteditable'),'true');
  await viewer.locator('#list button').filter({hasText:'Second note approved in Console'}).waitFor();
  assert.equal(await viewerText.innerText(),'Remote First note edited again remote');
  assert.match(await viewer.locator('#mode').textContent(),/v5$/);
  for(const who of (modern?['reader','writer']:['reader'])){
    const restricted=await login('/pages/',who);
    await restricted.locator('#more').click();
    assert.equal(await restricted.getByText(/Field settings|Proposals|First note edited edited/).count(),0);
    const table=await login('/',who);
    assert.equal(await table.getByRole('button',{name:'Settings for Item'}).count(),0);
    assert.equal(await table.locator('.proposal-count').count(),0);
  }
  // One preference follows the account across notebooks. A delayed response
  // must never consume or duplicate typing that happened after submission.
  const other=await request(app,'POST','/v1/tables',owner,{name:'Journal'},201);
  const journal='/v1/tables/'+other.id;
  const textField=await request(app,'POST',journal+'/fields',owner,
    {name:'Note',binding:{...binding,approval:'automatic'}},201);
  const entry=await request(app,'POST',journal+'/rows',owner,{values:{[textField.id]:'Morning'}},201);
  const entryPath=journal+'/rows/'+entry.id+'/cells/'+textField.id;
  const notebook=await login('/pages/','owner',true);
  await toggle(notebook,false,true);
  await notebook.locator('#notebooks button').filter({hasText:'Journal'}).first().click();
  const content=notebook.locator('.cm-content');
  await content.filter({hasText:'Morning'}).click();
  await content.press('Control+End');
  let release;
  delayResponse=new Promise(resolve=>{release=resolve;});
  const before=deliveries.length;
  try{
    const sent=notebook.waitForRequest(req=>req.url().endsWith(entryPath+'/proposals'));
    await notebook.keyboard.insertText(' coffee');
    await sent;
    await notebook.keyboard.insertText(' and tea');
    assert.equal(await content.innerText(),'Morning coffee and tea');
  }finally{release();delayResponse=null;}
  await notebook.locator('#mode').filter({hasText:'v3'}).waitFor();
  assert.equal(await content.innerText(),'Morning coffee and tea');
  const posted=await request(app,'GET',entryPath,owner);
  assert.equal(posted.history[1].state.value,'Morning coffee');
  assert.equal(posted.state.value,'Morning coffee and tea');
  assert.deepEqual(deliveries.slice(before),[entryPath+'/proposals',entryPath+'/proposals']);
  await content.press('Control+End');
  await notebook.keyboard.insertText(' only here');
  await toggle(notebook,true,false);
  await notebook.waitForTimeout(2200);
  assert.equal(deliveries.length,before+2);
  assert.equal(await content.innerText(),'Morning coffee and tea only here');
  // AUTH-11 / REVIEW-03 expiry must leave the unsent text available to copy.
  await notebook.clock.fastForward(301000);
  await notebook.locator('#workspace-name').filter({hasText:'On this device'}).waitFor();
  assert.equal(await content.innerText(),'Morning coffee and tea only here');
  assert.equal(deliveries.length,before+2);
  assert.equal((await request(app,'GET',entryPath,owner)).state.value,'Morning coffee and tea');
  assert.deepEqual(errors,[]);
});
