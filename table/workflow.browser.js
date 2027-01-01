import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from './server.js';
import { supported } from './editors.js';

// Everything, including the identity and all writes, is local to this fixture.
test('owner workflow with independent cell and session responses', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({channel:process.env.PIMS_BROWSER_CHANNEL || undefined});
  t.after(() => browser.close());
  const {editor,...pin} = supported[0];
  const table = {id:'T',name:'Trial',access:'owner',
    fields:[{id:'D',name:'Time',typeRef:{pin,required:false,settings:{},approval:'manual'}}]};
  const state = {present:true,value:{seconds:60}};
  const receipt = {proposalId:'existing', revision:1, mine:true, author:{subject:'owner'},
    submission:{kind:'edit',request:{baseVersion:1,inputs:['+1m']},proposed:state},
    preview:{kind:'Apply',candidate:state}};
  async function fixture(t, proposals = [], expire = false) {
    const page = await browser.newPage();
    t.after(() => page.close());
    page.setDefaultTimeout(6000);
    const writes = [];
    await page.route(origin+'/v1/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const send = json => route.fulfill({json});
      if (path === '/v1/token') return send({access_token:'isolated',expires_in:900});
      if (request.method() === 'POST' && expire === 'reject') return route.fulfill({status:401,json:{}});
      if (request.method() === 'POST') {
        writes.push(request.postDataJSON());
        return send({});
      }
      if (expire && writes.length) return route.fulfill({status:401,json:{}});
      if (path === '/v1/types') return send({packages:[{...pin,name:editor,apiVersion:'2.0.0',settingsSchema:{}}]});
      if (path === '/v1/tables') return send({workspace:{name:'Fixture'},tables:[table]});
      if (path === '/v1/tables/T') return send(table);
      if (path.endsWith('/grants')) return send({grants:[]});
      if (path==='/v1/groups') return send({groups:[]});
      if (path.endsWith('/rows')) return send({rows:[{id:'R',values:{D:state.value}}]});
      if (path.endsWith('/cells/D')) return send({state,version:1,history:[],proposals});
      throw Error('Unexpected route '+path);
    });
    await page.goto(origin);
    await page.locator('#address').fill(origin);
    await page.locator('#jwt').fill('isolated');
    await page.locator('#login button').click();
    const button = name => page.getByRole('button',{name,exact:true});
    await button('Open Time row 1').click();
    const input = page.locator('#cell [aria-label="Change 1 minutes"]');
    await input.waitFor();
    return {page,button,input,writes};
  }

  await t.test('REVIEW-09 manual review can choose a different kind by ID without editing it',async t=>{
    const proposals=[{...receipt,submission:{...receipt.submission,request:{baseVersion:1,inputs:['+1m','+2m']}},
      preview:{kind:'Partial',selectedId:'part',resolutions:[
        {id:'back',kind:'Return',label:'Send both back',reason:'Revise both'},
        {id:'part',kind:'Partial',label:'Accept one',reason:'Only one fits',unresolvedIndices:[1],candidate:state},
        {id:'all',kind:'Apply',label:'Accept both',candidate:state}
      ]}}];
    const {page,button,writes}=await fixture(t,proposals);
    await page.getByText('Type selection · Accept one',{exact:true}).waitFor();
    assert.equal(await button('Approve').count(),0);
    assert.equal(await button('Approve partial').count(),0);
    assert.equal(await button('Return to author').count(),0);
    assert.equal(await page.getByRole('button',{name:/^Accept both/}).count(),1);
    assert.equal(await page.getByRole('button',{name:/^Accept one/}).count(),1);
    await page.getByRole('button',{name:/^Send both back/}).click();
    await page.getByText('Decision recorded.',{exact:true}).waitFor();
    assert.deepEqual(writes,[{proposalId:'existing',revision:1,headVersion:1,action:'choose',choiceId:'back'}]);
  });

  await t.test('REVIEW-11 an unselected offer is the only resolution, with separate lifecycle actions',async t=>{
    const {page,button,writes}=await fixture(t,[{...receipt,preview:{kind:'NeedsReview',selectedId:null,
      reason:'Choose explicitly',resolutions:[{kind:'Return',id:'only',label:'Revise both',reason:'Limit'}]}}]);
    await page.getByText('Choose explicitly',{exact:true}).waitFor();
    assert.equal(await button('Approve').count(),0);
    assert.equal(await page.getByRole('button',{name:/^Revise both/}).count(),1);
    for (const alias of ['Accept proposed value','Keep current value','Return to author']) {
      assert.equal(await button(alias).count(),0,alias);
    }
    for (const action of ['Reject','Withdraw']) assert.equal(await button(action).count(),1);
    assert.deepEqual(writes,[]);
    await page.getByRole('button',{name:/^Revise both/}).click();
    await page.getByText('Decision recorded.',{exact:true}).waitFor();
    assert.deepEqual(writes,[{proposalId:'existing',revision:1,headVersion:1,action:'choose',choiceId:'only'}]);
  });

  await t.test('REVIEW-11 a recreated cell can request a revision but cannot accept a stale edit',async t=>{
    const {button,writes,page}=await fixture(t,[{...receipt,preview:{
      kind:'NeedsReview',requiresFreshBase:true,reason:'Cell presence changed.'}}]);
    await page.getByText('Cell presence changed.',{exact:true}).waitFor();
    for(const name of ['Keep current value','Accept proposed value','Approve']) {
      assert.equal(await button(name).count(),0,name);
    }
    await button('Return to author').click();
    await page.getByText('Decision recorded.',{exact:true}).waitFor();
    assert.deepEqual(writes,[{proposalId:'existing',revision:1,headVersion:1,action:'return'}]);
  });

  await t.test('REVIEW-03 immediate typing after queue survives and the submission is unchanged', async t => {
    const {page,button,input,writes} = await fixture(t);
    await input.fill('5');
    // Type in the visible editor before any follow-up network round trip can finish.
    await page.evaluate(() => {
      Array.from(document.querySelectorAll('#cell button')).find(b=>b.textContent==='Queue revision').click();
      const editor = document.querySelector('#cell [aria-label="Change 1 minutes"]');
      editor.value = '7';
      editor.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await button('Submit queued revision').waitFor();
    assert.equal(await input.inputValue(),'7');
    await button('Submit queued revision').click();
    await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    assert.deepEqual(writes.map(w=>w.inputs),[['+5m']]);
    assert.equal(await input.inputValue(),'7');
  });

  await t.test('REVIEW-02 only the latest open revision can be revised', async t => {
    for (const outcome of ['return','partial']) {
      const {button,writes} = await fixture(t,[{...receipt,revision:2,decision:{outcome:'applied'}},
        {...receipt,decision:{outcome}}]);
      assert.equal(await button('Revise locally').count(),0);
      assert.deepEqual(writes,[]);
    }
  });

  await t.test('REVIEW-03 queue clear consumes a revision identity only once', async t => {
    const {page,button,input,writes} = await fixture(t,[receipt]);
    await button('Revise locally').click();
    await page.waitForFunction(()=>document.querySelector('#cell [aria-label="Change 1 minutes"]')?.value==='1');
    await button('Queue clear').click();
    await button('Submit queued revision').click();
    await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    assert.deepEqual(writes,[{proposalId:'existing',revision:2,baseVersion:1,clear:true}]);
    await input.fill('4');
    await button('Queue revision').click();
    await button('Submit queued revision').click();
    await page.waitForFunction(()=>document.querySelector('#cell [aria-label="Change 1 minutes"]') && document.querySelector('#status')?.textContent==='Revision submitted for review.' && !document.body.innerText.includes('Submit queued revision'));
    assert.equal(writes.length,2);
    assert.notEqual(writes[1].proposalId,'existing');
    assert.equal(writes[1].revision,1);
  });

  await t.test('REVIEW-02 a draft from a closed revision requires a deliberate new proposal', async t => {
    const proposals = [{...receipt}];
    const {button,input,writes,page} = await fixture(t,proposals);
    await button('Revise locally').click();
    await input.fill('8');
    proposals[0].decision = {outcome:'withdraw'};
    await button('Refresh cell').click();
    await page.getByText('Cell updated.',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'8');
    assert.equal(await button('Queue revision').count(),0);
    assert.deepEqual(writes,[]);
    await button('Use draft for a new proposal').click();
    await button('Queue revision').click();
    await button('Submit queued revision').click();
    await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    assert.deepEqual(writes[0].inputs,['+8m']);
    assert.notEqual(writes[0].proposalId,'existing');
    assert.equal(writes[0].revision,1);
  });

  await t.test('REVIEW-02 a queued revision cannot reuse an occupied identity after refresh',async t => {
    const proposals = [{...receipt}];
    const {page,button,input,writes} = await fixture(t,proposals);
    await button('Revise locally').click();
    await input.fill('9');
    await button('Queue revision').click();
    await input.fill('11');
    proposals[0].decision = {outcome:'superseded'};
    proposals.push({...receipt,revision:2});
    await button('Refresh cell').click();
    await page.getByText('Cell updated.',{exact:true}).waitFor();
    assert.equal(await button('Submit queued revision').count(),0);
    assert.deepEqual(writes,[]);
    await button('Use queue for a new proposal').click();
    assert.deepEqual(writes,[]);
    await button('Submit queued revision').click();
    await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    assert.equal(writes[0].revision,1);
    assert.notEqual(writes[0].proposalId,'existing');
    assert.deepEqual(writes[0].inputs,['+9m']);
    assert.equal(await input.inputValue(),'11');
  });

  await t.test('REVIEW-02 refresh still permits exact retries with reordered JSON keys',async t => {
    const proposals = [{...receipt}];
    const {page,button,input,writes} = await fixture(t,proposals);
    await button('Revise locally').click();
    await input.fill('9');
    await button('Queue revision').click();
    proposals[0].decision = {outcome:'superseded'};
    const request = {baseVersion:1,inputs:['+9m'],revision:2,proposalId:'existing'};
    proposals.push({...receipt,revision:2,submission:{...receipt.submission,request}});
    await button('Refresh cell').click();
    await page.getByText('Cell updated.',{exact:true}).waitFor();
    await button('Submit queued revision').click();
    await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    assert.deepEqual(writes,[request]);
  });

  await t.test('REVIEW-03 an in-flight submission cannot be discarded',async t => {
    const {page,button,input,writes} = await fixture(t);
    let release, started;
    const pending = new Promise(resolve => { release = resolve; });
    const received = new Promise(resolve => { started = resolve; });
    await page.route('**/cells/D/proposals',async route => {
      started();
      await pending;
      await route.fallback();
    });
    await input.fill('1');
    await button('Queue revision').click();
    await button('Submit queued revision').click();
    await received;
    try {
      assert.equal(await button('Discard queue').isEnabled(),false);
      await input.fill('2');
    } finally { release(); }
    await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    assert.equal(writes.length,1);
    assert.equal(await input.inputValue(),'2');
  });

  await t.test('AUTH-11 / REVIEW-03 a rejected session preserves unsent Console input',async t=>{
    const {page,button,input,writes}=await fixture(t,[],'reject');
    await input.fill('1');
    await button('Queue revision').click();
    await input.fill('2');
    await button('Submit queued revision').click();
    await page.locator('#status').filter({hasText:'Please sign in again'}).waitFor();
    assert.equal(await input.inputValue(),'2');
    assert.equal(writes.length,0);
  });

  for (const action of ['submit','approve']) {
    await t.test('AUTH-03 '+action+' is acknowledged when the next read returns 401', async t => {
      const {page,button,input,writes} = await fixture(t,action==='submit' ? [] : [receipt],true);
      if (action==='submit') {
        await input.fill('1');
        await button('Queue revision').click();
        await button('Submit queued revision').click();
      } else await button('Approve').click();
      await page.getByText(/Please sign in again/).waitFor();
      assert.equal(writes.length,1);
      const message = await page.locator('#status').innerText();
      assert.match(message,action==='submit' ? /Revision submitted for review/ : /Decision recorded/);
    });
  }
});
