import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from './server.js';

test('AUTH-04/05/07 only an approved exact request is applied, including revocations', async t => {
  const server = createServer();
  await new Promise(ok => server.listen(0,'127.0.0.1',ok));
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:'+server.address().port;
  const browser = await chromium.launch({channel:process.env.PIMS_BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const table = {id:'T', name:'Inventory', fields:[], access:'owner'};
  const root = '/v1/tables/T';
  const changes = root+'/sharing-requests';
  const grants = [], pending = [], mutations = [], unexpected = [];
  let state = 'pending', unsafe = false;
  await page.context().route('https://independent.example/**',route=>route.fulfill({body:'Outside app'}));
  await page.route(base+'/v1/**',route=>{
    const req = route.request(), path = new URL(req.url()).pathname;
    const send = json => route.fulfill({json});
    if (path==='/v1/token') return send({access_token:'isolated-fixture',expires_in:900});
    if (req.method()==='GET') {
      if (path==='/v1/tables') return send({workspace:{name:'Workspace'},tables:[table]});
      if (path==='/v1/types') return send({packages:[]});
      if (path===root) return send(table);
      if (path===root+'/rows') return send({rows:[]});
      if (path===root+'/grants') return send({grants});
      if (path==='/v1/workspace/grants') return send({grants:[]});
      if (path==='/v1/groups') return send({groups:[
        {id:'G',name:'Family',members:['ada','jo']},
        {id:'M',name:'Mixed',members:['ada','owner']},
        {id:'O',name:'Owner only',members:['owner']}
      ]});
      if (path===changes+'/'+pending.length) return send({id:String(pending.length),status:state});
    }
    if (path===changes && req.method()==='POST') {
      pending.push(req.postDataJSON());
      state='pending';
      return send({id:String(pending.length),approvalUrl:unsafe?'javascript:document.title="unsafe"':
        'https://independent.example/#request-'+pending.length});
    }
    if (path===changes+'/'+pending.length+'/apply' && req.method()==='POST') {
      mutations.push([state,req.postDataJSON()]);
      if (pending.at(-1).action==='grant') grants.push(...pending.at(-1).grants.map((g,i)=>({...g,id:'G'+i})));
      else grants.splice(0,1);
      state='applied';
      return send({id:String(pending.length),status:state});
    }
    unexpected.push([req.method(),path]);
    return route.abort();
  });
  await page.goto(base);
  await page.locator('#address').fill(base);
  await page.locator('#jwt').fill('isolated-fixture');
  await page.locator('#login button').click();
  await page.getByText('Sharing',{exact:true}).click();
  await page.locator('#recipient').fill('ada\njo');
  const popup = page.waitForEvent('popup');
  await page.locator('#grant').click();
  const external = await popup;
  await external.waitForURL('https://independent.example/#request-1');
  assert.equal(await external.evaluate(()=>window.opener===null),true);
  assert.deepEqual(pending[0],{action:'grant',useBefore:null,grants:['ada','jo'].map(subject=>({
    subject,permission:'read:view',effect:'allow',expiresAt:null}))});
  assert.deepEqual(mutations,[]);
  state='cancelled';
  await page.getByText('Request cancelled. Access is unchanged.',{exact:true}).waitFor();
  assert.deepEqual(mutations,[]);
  await page.locator('#grant').click();
  await page.locator('#approval-link').waitFor();
  state='approved';
  const revoke = page.getByRole('button',{name:'Revoke ada'});
  await revoke.waitFor();
  // Return from the approval window and scroll clear of the sticky session footer.
  await page.bringToFront();
  await revoke.evaluate(button => button.scrollIntoView({block:'center'}));
  await revoke.click({timeout:15000});
  await page.locator('#approval-link').waitFor();
  assert.deepEqual(pending.at(-1),{action:'revoke',grantIds:['G0'],useBefore:null});
  assert.equal(mutations.length,1);
  state='approved';
  await page.getByText('Rule removed.',{exact:true}).waitFor();
  assert.deepEqual(mutations,[['approved',{}],['approved',{}]]);
  await page.selectOption('#audience','group');
  await page.selectOption('#effect','deny');
  await page.selectOption('#permission-kind','write:view');
  await page.locator('#grant').click();
  await page.locator('#approval-link').waitFor();
  assert.deepEqual(pending.at(-1),{action:'grant',useBefore:null,grants:[
    {groupId:'G',permission:'write:view',effect:'deny',expiresAt:null}]});
  state='cancelled';
  await page.getByText('Request cancelled. Access is unchanged.',{exact:true}).waitFor();
  await page.selectOption('#audience','snapshot');
  await page.locator('#grant').click();
  await page.locator('#approval-link').waitFor();
  assert.deepEqual(pending.at(-1).grants,['ada','jo'].map(subject=>({
    subject,permission:'write:view',effect:'deny',expiresAt:null})));
  state='cancelled';
  await page.getByText('Request cancelled. Access is unchanged.',{exact:true}).waitFor();
  // ACCESS-06/09 A fixed batch can omit an owner without changing the group.
  await page.selectOption('#recipient-group','O');
  const list=page.locator('#snapshot-members');
  await list.waitFor();
  assert.equal(await list.inputValue(),'owner');
  await list.fill('');
  const before=pending.length;
  await page.locator('#grant').click();
  assert.equal(await list.evaluate(e=>e.validity.valueMissing),true);
  assert.equal(pending.length,before);
  await page.selectOption('#recipient-group','M');
  assert.equal(await list.inputValue(),'ada\nowner');
  await list.fill('ada');
  await page.selectOption('#effect','allow');
  await page.locator('#grant').click();
  await page.locator('#approval-link').waitFor();
  assert.deepEqual(pending.at(-1).grants,[
    {subject:'ada',permission:'write:view',effect:'allow',expiresAt:null}]);
  state='cancelled';
  await page.getByText('Request cancelled. Access is unchanged.',{exact:true}).waitFor();
  await page.selectOption('#audience','accounts');
  assert.equal(await list.isVisible(),false);
  assert.equal(await list.isDisabled(),true);
  unsafe=true;
  await page.locator('#recipient').fill('eva');
  await page.locator('#grant').click();
  await page.getByText('The approval link is invalid.',{exact:true}).waitFor();
  assert.deepEqual(unexpected,[]);
  assert.equal(mutations.length,2);
});
