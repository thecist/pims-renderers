// Local test fixture only. The browser does not contact an external issuer or a live workspace.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from './server.js';
import {supported} from './editors.js';

test('RENDER-01 unknown pins cannot expose data or acquire write controls, even with a familiar name',async t=>{
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({channel:process.env.PIMS_BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  const {editor,...pin}=supported[0];
  const stranger={...pin,digest:'sha256:'+'4'.repeat(64),manifestDigest:'sha256:'+'5'.repeat(64)};
  const table={id:'T',name:'Policy test',access:'owner',fields:[
    {id:'unverified',name:'Unverified',typeRef:{pin}},
    {id:'known',name:'Time',typeRef:{pin,settings:{},required:false,approval:'manual'}},
    {id:'unknown',name:'Private',typeRef:{pin:stranger,required:false,approval:'manual',settings:{hidden:'unsafe-config'}}}]};
  const writes=[];
  await page.route(origin+'/v1/**',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    const send=json=>route.fulfill({json});
    if (path==='/v1/token') return send({access_token:'automated-fixture',expires_in:900});
    if (req.method()!=='GET') {writes.push([req.method(),path,req.postDataJSON()]);return send({});}
    if (path==='/v1/types') return send({packages:[pin,stranger].map(p=>({
      ...p,name:editor,apiVersion:'2.0.0',settingsSchema:{}
    }))});
    if (path==='/v1/tables') return send({workspace:{name:'Fixture'},tables:[table]});
    if (path==='/v1/tables/T') return send(table);
    if (path==='/v1/groups') return send({groups:[]});
    if (path.endsWith('/grants')) return send({grants:[]});
    if (path.endsWith('/rows')) return send({rows:[{id:'R',values:{unverified:'unsafe-unbound',known:{seconds:1},
      unknown:{secret:'unsafe-value'}}}]});
    if (path.endsWith('/cells/known')) return send({state:{present:true,value:{seconds:1}},
      version:1,history:[],proposals:[{proposalId:'P',revision:1,mine:true,author:{subject:'owner'},
        submission:{kind:'edit',request:{baseVersion:1,inputs:['+1m']},proposed:{present:true,value:{seconds:61}}},
        preview:{kind:'NeedsReview',reason:'Conflict',choices:[{id:'one',label:'Offered',candidate:{present:true,value:{seconds:61}}}]}}]});
    writes.push(['unexpected',path]);return route.abort();
  });
  await page.goto(origin);
  await page.locator('#address').fill(origin);
  await page.locator('#jwt').fill('automated-fixture');
  await page.locator('#login button').click();
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('Open Time row 1').waitFor();
  assert.equal(await button('Open Private row 1').count(),0);
  assert.equal(await page.getByLabel('New Private').count(),0);
  assert.equal(await page.locator('#type option').count(),2);
  assert.doesNotMatch(await page.locator('body').innerText(),/unsafe-value|unsafe-config|unsafe-unbound/);
  assert.equal(await page.getByLabel(/Unverified/).count(),0);
  assert.equal(await page.locator('#grid tbody tr:first-child input').count(),0);
  await page.getByLabel('New Time hours',{exact:true}).fill('1');
  await button('Add row').click();
  await page.getByText('Row added.',{exact:true}).waitFor();
  assert.deepEqual(writes,[['POST','/v1/tables/T/rows',{values:{known:{seconds:3600}}}]]);
  table.fields[2].typeRef.required=true;
  await button('Policy test').click();
  await page.getByText('Required · use a supported renderer').waitFor();
  assert.equal(await button('Add row').count(),0);
  await button('Open Time row 1').click();
  await button('Queue revision').waitFor();
  for(const name of ['Queue clear','Revise locally','Keep current value','Accept proposed value']) {
    assert.equal(await button(name).count(),1);
  }
  assert.equal(await button('Choose replacement').count(),0);
  assert.equal(await page.getByRole('button',{name:/^Offered/}).count(),1);
  assert.equal(await page.locator('#delete-table,#role').count(),0);
  await button('Revise locally').click();
  await page.getByText('Local draft · base v1',{exact:true}).waitFor();
  assert.equal(writes.length,1);
  await button('Accept proposed value').click();
  await page.getByText('Decision recorded.',{exact:true}).waitFor();
  assert.deepEqual(writes[1],['POST','/v1/tables/T/rows/R/cells/known/decisions',
    {proposalId:'P', revision:1, headVersion:1, action:'acceptProposed'}]);
  assert.equal(writes.length,2);
  // The success message can appear while the saved cell is still reloading.
  // Close the refreshed dialog before switching the fixture to another role.
  await button('Close').click();
  await page.locator('#cell').waitFor({state:'hidden'});
  table.access='write';
  table.fields[2].typeRef.required=false;
  await button('Policy test').click();
  await page.getByText('Can edit',{exact:true}).waitFor();
  assert.ok(await page.locator('#new-field').isHidden());
  assert.ok(await page.locator('#sharing').isHidden());
  await button('Add row').waitFor();
  await button('Open Time row 1').click();
  await button('Submit').waitFor();
  await button('Withdraw').waitFor();
  for (const name of ['Accept proposed value','Reject','Return to author','Keep current value']) {
    assert.equal(await button(name).count(),0);
  }
  await button('Close').click();
  await page.locator('#cell').waitFor({state:'hidden'});
  table.access='read';
  await button('Policy test').click();
  await page.locator('#permission').filter({hasText:'Read only'}).waitFor();
  assert.equal(await button('Add row').count(),0);
  await button('Open Time row 1').click();
  await page.locator('#cell[open]').waitFor();
  assert.equal(await button('Submit').count(),0);
  assert.equal(writes.length,2);
});
