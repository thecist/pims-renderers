// Isolated table API. The submitted values below are the public API 2 shapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from './server.js';
import { supported } from './editors.js';

test('RENDER-02 human-readable table controls', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({channel:process.env.PIMS_BROWSER_CHANNEL || undefined});
  t.after(() => browser.close());
  const [time,tags] = supported.map(({editor,...pin}) => pin);
  const packages = [time,tags].map(pin => ({...pin, apiVersion:'2.0.0'}));
  const present = value => ({present:true,value});
  const fields = [
    {id:'D',name:'Effort',typeRef:{pin:time,approval:'manual',settings:{maxSeconds:7200},required:false}},
    {id:'T',name:'Labels',typeRef:{pin:tags,approval:'manual',settings:{maxTags:3,allowedTags:['bug','high priority','docs']},required:false}}
  ];
  const rows = [{id:'R',values:{D:{seconds:3665},T:['bug']}},{id:'S',values:{}}];
  async function setup(t, {access = 'owner', proposals = [], width = 1220, tagSettings, required = false,
                           marked = false, expanded = false, initialTags = ['bug'], catalog = packages} = {}) {
    const page = await browser.newPage({viewport:{width,height:850}});
    t.after(() => page.close());
    page.setDefaultTimeout(10000);
    const writes = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors,[]));
    const table = {id:'A',name:'Sprint',access,fields:structuredClone(fields)};
    const currentRows = structuredClone(rows);
    currentRows[0].values.T = initialTags;
    if (tagSettings) table.fields[1].typeRef = {pin:tags,approval:'manual',settings:tagSettings,required};
    await page.route(origin+'/v1/**', route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      const send = json => route.fulfill({json});
      if (path === '/v1/token') return send({access_token:'isolated',expires_in:900});
      if (req.method() !== 'GET') {
        writes.push({path,body:req.postDataJSON()});
        return send({});
      }
      if (path === '/v1/types') return send({packages:marked ?
        packages.map(p=>({...p,mergeFormat:'pims.resolutions.v1',
          ...(expanded && p.id===tags.id ? {interpretFormat:'pims.operations.v1'} : {})})) : catalog});
      if (path === '/v1/tables') return send({tables:[table]});
      if (path === '/v1/tables/A') return send(table);
      if (path.endsWith('/grants')) return send({grants:[]});
      if (path==='/v1/groups') return send({groups:[]});
      if (path.endsWith('/rows')) return send({rows:currentRows});
      const [,row,field] = path.match(/\/rows\/(.)\/cells\/(.)$/);
      const value = currentRows.find(x => x.id===row).values[field];
      if (value===undefined) return send({state:{present:false},version:0,history:[],proposals:[]});
      const state = present(value);
      return send({state,version:1,history:[{kind:'initialize',version:1,state,effectiveEdits:[]}],proposals});
    });
    await page.goto(origin);
    await page.locator('#address').fill(origin);
    await page.locator('#jwt').fill('isolated');
    await page.locator('#login button').click();
    const button = name => page.getByRole('button',{name,exact:true});
    const input = name => page.getByLabel(name,{exact:true});
    await button(catalog === packages ? 'Open Effort row 1' : 'New field').waitFor();
    async function submit() {
      await button('Queue revision').click();
      await button('Submit queued revision').click();
      await page.getByText('Revision submitted for review.',{exact:true}).waitFor();
    }
    return {page,writes,input,button,submit};
  }

  await t.test('FIELD-01 readable cells and initial inputs handle zero, limits, sorting and pending tags',async t => {
    const {page,writes,input,button} = await setup(t);
    assert.equal(await button('Open Effort row 1').innerText(),'1h 1m 5s');
    assert.equal(await button('Open Labels row 1').innerText(),'bug');
    assert.doesNotMatch(await page.locator('#detail').textContent(),/JSON|seconds":|\["bug"\]/);
    await input('New Effort hours').fill('3');
    await button('Add row').click();
    assert.deepEqual(writes,[]);
    await input('New Effort hours').fill('0');
    const tag = input('New Labels tag');
    await tag.fill('illegal');
    await button('Add row').click();
    assert.deepEqual(writes,[]);
    await tag.fill('high priority');
    await tag.press('Enter');
    await tag.fill('bug');
    await button('Add row').click();
    await page.getByText('Row added.',{exact:true}).waitFor();
    assert.deepEqual(writes[0].body.values,{D:{seconds:0},T:['bug','high priority']});
    await button('Add row').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='Row added.');
    assert.deepEqual(writes[1].body.values,{});
  });

  await t.test('FIELD-02 field creation requires an explicit verified release',async t=>{
    const string = {name:'string',apiVersion:'2.0.0',version:'3.0.0',
      id:'sha256:0013b9df125825004ebb7aa4b4f77605339197ead4cda194e7865184da73544d',
      digest:'sha256:02e4d2570b819bf336f20b2a8e638e4b3745ec072ebd3f683a5fa76427b89eed',
      manifestDigest:'sha256:f75d8c8aeb3d19f42654b8f62356d8400b54744ed16a05b9da479063443fd2ae'};
    const mismatched={...string,manifestDigest:'sha256:'+'0'.repeat(64)};
    for(const [catalog,names] of [[packages,['Duration','Tags']],[[],[]],[[string],['String']],[[mismatched],[]]]){
      const installed = names.length>0;
      const {page,button,writes}=await setup(t,{catalog});
      await button('New field').click();
      await page.locator('#field-name').fill('Notes');
      assert.deepEqual(await page.locator('#type option').allTextContents(),
        ['Choose a type',...names]);
      assert.equal(await button('Add field').isDisabled(),true);
      if (!installed) assert.match(await page.locator('#add-field').innerText(),/no supported field types/i);
      await page.locator('#field-name').press('Enter');
      assert.deepEqual(writes,[]);
      if (installed) {
        await page.locator('#type').selectOption({label:names.at(-1)});
        assert.equal(await button('Add field').isEnabled(),true);
      }
    }
  });

  await t.test('FIELD-01 field setup uses named options and the selected pin',async t => {
    const {page,writes,input,button} = await setup(t);
    await button('New field').click();
    await page.locator('#field-name').fill('Estimate');
    await page.locator('#type').selectOption({label:'Duration'});
    await input('Maximum hours').fill('2');
    await input('Maximum minutes').fill('10');
    await page.locator('#required').check();
    await button('Add field').click();
    await page.getByText('Field added.',{exact:true}).waitFor();
    assert.deepEqual(writes[0].body.binding,{pin:time,settings:{maxSeconds:7800},required:true,approval:'automatic'});
    await button('New field').click();
    await page.locator('#field-name').fill('Status');
    await page.locator('#type').selectOption({label:'Tags'});
    await input('Maximum tags').fill('2');
    await input('Limit to these tags').check();
    await input('Allowed tag').fill('To do');
    await input('Allowed tag').press('Enter');
    await input('Allowed tag').fill('Done');
    await input('Keep tag changes together').check();
    await button('Add field').click();
    await page.waitForFunction(()=>document.querySelector('#status').textContent==='Field added.');
    assert.deepEqual(writes[1].body.binding,{pin:tags,settings:{maxTags:2,allowedTags:['Done','To do'],atomic:true},
      required:false,approval:'automatic'});
  });

  await t.test('REVIEW-02 duration steps stay ordered and distinguish set, subtract and multiply',async t => {
    const {page,button,writes,input,submit} = await setup(t);
    await button('Open Effort row 1').click();
    await input('Change 1').selectOption({label:'Set to'});
    await input('Change 1 minutes').fill('30');
    await button('Add step').click();
    await input('Change 2').selectOption({label:'Subtract'});
    await input('Change 2 seconds').fill('10');
    await button('Add step').click();
    await input('Change 3').selectOption({label:'Multiply by'});
    await input('Change 3 factor').fill('2');
    assert.match(await page.locator('#cell').innerText(),/59m 40s/);
    await submit();
    assert.deepEqual(writes[0].body.inputs,['30m','-10s','*2']);
  });

  await t.test('REVIEW-03 tags keep explicit intent through undo, close, reopen and queue',async t => {
    const {button,writes,input,page,submit} = await setup(t);
    await button('Open Labels row 1').click();
    await page.getByRole('option',{name:'docs'}).click();
    await input('Labels tag').press('Backspace');
    await input('Labels tag').press('Control+z');
    await input('Labels tag').press('Control+z');
    await input('Labels tag').fill('bug');
    await input('Labels tag').press('Enter');
    await input('Labels tag').fill('docs');
    await page.keyboard.press('Escape');
    await page.locator('#cell').waitFor({state:'hidden'});
    assert.deepEqual(writes,[]);
    await button('Open Labels row 1').click();
    assert.equal(await input('Labels tag').inputValue(),'docs');
    await input('Labels tag').press('Enter');
    await button('Remove bug').click();
    await button('Review changes').click();
    await submit();
    assert.deepEqual(writes[0].body.inputs,['bug','docs',{kind:'TagsChanged',add:[],remove:['bug']}]);
    assert.doesNotMatch(await page.locator('#cell').textContent(),/TagsChanged|JSON|sha256/);
  });

  await t.test('FIELD-01 empty cells initialize with a duration or an explicit empty tag set',async t => {
    for (const field of ['Effort','Labels']) {
      const {button,writes,input,submit} = await setup(t);
      await button('Open '+field+' row 2').click();
      if (field === 'Effort') await input('Effort minutes').fill('15');
      else {
        await input('Labels tag').fill('docs');
        await input('Labels tag').press('Enter');
        await input('Labels tag').press('Backspace');
        await button('Review changes').click();
      }
      await submit();
      assert.deepEqual(writes[0].body.initialize,field==='Effort'?{seconds:900}:[]);
      assert.equal(writes[0].body.baseVersion,0);
    }
  });

  await t.test('REVIEW-09 only marked releases expose opt-in automatic return',async t=>{
    const {page,button,writes}=await setup(t,{marked:true});
    await button('New field').click();
    await page.locator('#field-name').fill('Estimate');
    await page.locator('#type').selectOption({label:'Duration'});
    await page.locator('#approval').selectOption('Apply,Return');
    await button('Add field').click();
    await page.getByText('Field added.',{exact:true}).waitFor();
    assert.deepEqual(writes[0].body.binding,{pin:time,settings:{},required:false,approval:{automatic:['Apply','Return']}});
    const old=await setup(t);
    await old.button('New field').click();
    await old.page.locator('#type').selectOption({label:'Tags'});
    assert.ok(await old.page.locator('#approval option[value="Apply,Return"]').isDisabled());
  });

  await t.test('TYPE-06 TAGSET-03 split a pasted input, show the exact remainder and revise only that member',async t=>{
    const add=tags=>({kind:'TagsChanged',add:tags,remove:[]});
    const submission={kind:'edit',request:{baseVersion:0,inputs:[add(['z','a, x'])]},
      proposed:present(['a, x','z']),edits:[add(['z']),add(['a, x'])],inputIndices:[0,0]};
    const {page,button,input,writes,submit}=await setup(t,{marked:true,expanded:true,
      tagSettings:{maxTags:3},initialTags:['work','z'],proposals:[{
        proposalId:'P',mine:true,author:{subject:'owner'},revision:1,submission,
        decision:{outcome:'partial',unresolvedIndices:[1],reason:'Make room for the remaining tag.'}
      }]});
    await button('Open Labels row 1').click();
    await input('Labels tag').fill('work');
    assert.equal(await page.getByRole('option',{name:'Keep work'}).count(),0);
    await input('Labels tag').fill('');
    await button('History and review').click();
    assert.equal(await page.locator('#cell article > ol.edits li').first().textContent(),'Add “a, x”');
    await button('Revise locally').click();
    assert.deepEqual(writes,[]);
    await submit();
    assert.deepEqual(writes[0].body,{proposalId:'P',revision:2,baseVersion:1,inputs:[add(['a, x'])]});
  });

  await t.test('TAGSET-01 TYPE-06 a pending stale revision cannot revive a neutral tag on a new base',async t=>{
    const add=tags=>({kind:'TagsChanged',add:tags,remove:[]});
    const {page,button,input,writes,submit}=await setup(t,{marked:true,expanded:true,
      tagSettings:{maxTags:3},initialTags:[],proposals:[{proposalId:'P',mine:true,
        author:{subject:'owner'},revision:1,submission:{kind:'edit',base:present(['bug']),
          request:{baseVersion:0,inputs:[add(['bug','urgent'])]},proposed:present(['bug','urgent']),
          edits:[add(['bug']),add(['urgent'])],inputIndices:[0,0]},
        preview:{kind:'NeedsReview',selectedId:null,resolutions:[
          {id:'apply',label:'Save',kind:'Apply',candidate:present(['urgent'])}]}}]});
    await button('Open Labels row 1').click();
    await button('History and review').click();
    await button('Revise locally').click();
    assert.deepEqual(writes,[]);
    assert.match(await page.locator('#cell article').textContent(),/fresh revision/);
    await input('Labels tag').fill('urgent');
    await input('Labels tag').press('Enter');
    await submit();
    assert.deepEqual(writes[0].body,{proposalId:'P',revision:2,baseVersion:1,inputs:['urgent']});
  });

  await t.test('TAGSET-01 full return preserves history while a local retry omits the redundant add',async t=>{
    const add=tags=>({kind:'TagsChanged',add:tags,remove:[]});
    const {page,button,writes,submit}=await setup(t,{marked:true,expanded:true,tagSettings:{maxTags:2},
      initialTags:['work'],proposals:[{proposalId:'P',mine:true,author:{subject:'owner'},revision:1,
        submission:{kind:'edit',request:{baseVersion:0,inputs:[add(['bug','urgent'])]},
          proposed:present(['bug','urgent']),edits:[add(['bug']),add(['urgent'])],inputIndices:[0,0],
          returnDraft:[add(['urgent'])]},
        decision:{outcome:'return',reason:'The tags did not fit.'}}]});
    await button('Open Labels row 1').click();
    await button('History and review').click();
    assert.match(await page.locator('#cell article').textContent(),/“bug”, “urgent”/);
    await button('Revise locally').click();
    assert.deepEqual(writes,[]);
    await submit();
    assert.deepEqual(writes[0].body.inputs,[add(['urgent'])]);
  });

  await t.test('TYPE-06 a long ordered remainder can be queued within the 64-input envelope',async t=>{
    const add=tags=>({kind:'TagsChanged',add:tags,remove:[]});
    const tags=Array.from({length:66},(_,i)=>'t'+(66-i));
    const {button,writes,submit}=await setup(t,{marked:true,expanded:true,tagSettings:{maxTags:70},
      initialTags:[tags[0]],proposals:[{proposalId:'P',mine:true,author:{subject:'owner'},revision:1,
        submission:{kind:'edit',request:{baseVersion:0,inputs:[add(tags)]},
          proposed:present(tags.toSorted()),edits:tags.map(t=>add([t])),inputIndices:tags.map(()=>0)},
        decision:{outcome:'partial',unresolvedIndices:tags.slice(1).map((_,i)=>i+1)}}]});
    await button('Open Labels row 1').click();
    await button('History and review').click();
    await button('Revise locally').click();
    assert.deepEqual(writes,[]);
    await submit();
    assert.deepEqual(writes[0].body.inputs,[add(tags.slice(1))]);
  });

  await t.test('TAGSET-03 pending partial uses interpreted indices and only sends an offered ID',async t=>{
    const add=tags=>({kind:'TagsChanged',add:tags,remove:[]});
    const {page,button,writes}=await setup(t,{marked:true,expanded:true,tagSettings:{maxTags:2},
      initialTags:['work'],proposals:[{proposalId:'P',mine:true,author:{subject:'owner'},revision:1,
        submission:{kind:'edit',request:{baseVersion:0,inputs:[add(['z','a'])]},
          proposed:present(['a','z']),edits:[add(['z']),add(['a'])],inputIndices:[0,0]},
        preview:{kind:'Partial',selectedId:'in-order',resolutions:[{kind:'Partial',id:'in-order',
          label:'Accept what fits',reason:'Remove one tag.',candidate:present(['work','z']),
          effectiveEdits:[add(['z'])],unresolvedIndices:[1]}]}}]});
    await button('Open Labels row 1').click();
    await button('History and review').click();
    assert.equal(await page.locator('#cell article section > ol.edits li').first().textContent(),'Add “a”');
    await page.getByRole('button',{name:/Accept what fits/}).click();
    await page.getByText('Decision recorded.',{exact:true}).waitFor();
    assert.deepEqual(writes[0].body,{proposalId:'P',revision:1,headVersion:1,action:'choose',choiceId:'in-order'});
  });

  await t.test('REVIEW-08 a returned addition can be undone locally to free a slot before re-adding',async t=>{
    const {button,input,writes,submit}=await setup(t,{tagSettings:{maxTags:2},initialTags:['bug','work'],proposals:[{
      proposalId:'P',mine:true,author:{subject:'owner'},revision:1,
      submission:{kind:'edit',request:{baseVersion:0,inputs:['bug','docs']},proposed:present(['bug','docs'])},
      decision:{outcome:'partial',unresolvedIndices:[1]}
    }]});
    await button('Open Labels row 1').click();
    await button('History and review').click();
    await button('Revise locally').click();
    assert.equal(await button('Undo last tag edit').count(),1);
    await button('Undo last tag edit').click();
    await button('Remove bug').click();
    await input('Labels tag').fill('docs');
    await input('Labels tag').press('Enter');
    assert.deepEqual(writes,[]);
    await submit();
    assert.deepEqual(writes[0].body,{proposalId:'P',revision:2,baseVersion:1,
      inputs:[{kind:'TagsChanged',add:[],remove:['bug']},'docs']});
  });

  await t.test('REVIEW-03 partial revisions only restore unresolved tag operations', async t => {
    const remove = {kind:'TagsChanged',add:[],remove:['bug']};
    const {page,button,writes,submit} = await setup(t,{proposals:[{
      proposalId:'P',mine:true,author:{subject:'owner'},revision:1,
      submission:{kind:'edit',request:{baseVersion:1,inputs:['docs',remove]},proposed:present(['docs'])},
      decision:{outcome:'partial',unresolvedIndices:[1]}
    }]});
    await button('Open Labels row 1').click();
    await button('History and review').click();
    await button('Revise locally').click();
    assert.deepEqual(writes,[]);
    assert.doesNotMatch(await page.locator('#cell').textContent(),/TagsChanged|unresolvedIndices|\["docs"\]/);
    await submit();
    assert.deepEqual(writes[0].body,{proposalId:'P',revision:2,baseVersion:1,inputs:[remove]});
  });

  await t.test('RENDER-02 picker changes stay private on blur and Tab until explicit submission',async t => {
    const {button,input,writes,page} = await setup(t,{width:375});
    await button('Open Labels row 1').click();
    const box = input('Labels tag');
    await box.fill('prior');
    await box.press('Enter');
    assert.equal(await button('Remove high priority').count(),1);
    assert.equal(await page.locator('#cell').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await page.mouse.click(5,5);
    await page.locator('#cell').waitFor({state:'hidden'});
    assert.deepEqual(writes,[]);
    assert.match(await button('Open Labels row 1').innerText(),/high priority/);
    await button('Open Labels row 1').click();
    await box.press('Tab');
    assert.ok(await button('Review changes').evaluate(b=>b===document.activeElement));
    await page.keyboard.press('Tab');
    assert.ok(await button('Submit').evaluate(b=>b===document.activeElement));
    await page.keyboard.press('Tab');
    await page.locator('#cell').waitFor({state:'hidden'});
    assert.deepEqual(writes,[]);
    await button('Open Labels row 1').click();
    await button('Submit').click();
    await page.locator('#status').filter({hasText:'Revision submitted for review.'}).waitFor();
    assert.deepEqual(writes.map(w=>w.body.inputs),[['high priority']]);
  });

  await t.test('RENDER-02 unrestricted tags suggest only column values and accept literal multiword input',async t => {
    const {button,input,writes,page} = await setup(t,{tagSettings:{maxTags:2}});
    await button('Open Labels row 2').click();
    const box = input('Labels tag');
    await box.press('ArrowDown');
    await box.press('Enter');
    const name = '<b>Needs, review</b>';
    await box.fill(name);
    await box.press('Enter');
    await button('Remove '+name).waitFor();
    assert.equal(await page.locator('#cell b').count(),0);
    await box.fill('third');
    await box.press('Enter');
    await page.getByText('Choose up to 2 tags.',{exact:true}).waitFor();
    assert.deepEqual(writes,[]);
    await box.fill('');
    await box.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.locator('#status').filter({hasText:'Revision submitted for review.'}).waitFor();
    assert.deepEqual(writes.map(w=>w.body.initialize),[[name,'bug']]);
  });

  await t.test('FIELD-01 a required tag field accepting only the empty set can create a row',async t => {
    const {button,writes,page} = await setup(t,{tagSettings:{allowedTags:[]},required:true});
    await button('Add row').click();
    await page.getByText('Row added.',{exact:true}).waitFor();
    assert.deepEqual(writes.map(w=>w.body.values),[{T:[]}]);
  });

  await t.test('ACCESS-01 mobile readers get readable history without any edit controls',async t => {
    const {page,button,writes} = await setup(t,{access:'read',width:375});
    await button('Open Effort row 1').click();
    await page.getByText('Version history (1)',{exact:true}).click();
    const cell = page.locator('#cell');
    assert.equal(await cell.locator('input,textarea,select,pre').count(),0);
    assert.match(await cell.innerText(),/1h 1m 5s/);
    assert.doesNotMatch(await cell.textContent(),/seconds":|sha256/);
    assert.ok(await cell.evaluate(e => e.scrollWidth<=e.clientWidth));
    await page.keyboard.press('Escape');
    await cell.waitFor({state:'hidden'});
    assert.equal(await button('Add row').count(),0);
    assert.deepEqual(writes,[]);
  });
});
