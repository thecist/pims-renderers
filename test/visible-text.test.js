import test from 'node:test';
import assert from 'node:assert/strict';
import {model, track} from '../common/text.js';
import {submitText, portion} from '../common/library.js';
import {followDraft} from '../pages/live.js';
import {editableReleases, supported} from '../common/editors.js';
import {settingsForm} from '../common/field-settings.js';

const erase={kind:'delete',start:1,end:2};
const item={path:'/body',field:{typeRef:{settings:{}}},version:1,present:true,access:'write'};
function send(m,part) { return submitText(async (path,method,payload)=>payload.inputs,item,m,part); }
function element(tag) {
  return {tag,children:[],append(...items){this.children.push(...items);},
    prepend(...items){this.children.unshift(...items);},add(){},setAttribute(){},focus(){}};
}

test('STRING-14 RENDER-04 Pages submit the public range, preserving the local edit',async()=>{
  const m=model('A👩‍💻B',[],true);
  track(m,'AB',{}, {from:1,to:6,insert:''});
  const saved=structuredClone(m.ops);
  assert.deepEqual(await send(m),[erase]);
  assert.deepEqual(m.ops,saved);
  const old=model('A👩‍💻B');
  track(old,'AB',{useGraphemeClusters:true},{from:1,to:6,insert:''});
  assert.deepEqual(await send(old),[{...erase,end:4}]);
});

test('STRING-14 FIELD-06 Pages settings omit the unit switch on the new release',async t=>{
  globalThis.document={createElement:element};
  globalThis.Option=class {};
  t.after(()=>{Reflect.deleteProperty(globalThis,'document');Reflect.deleteProperty(globalThis,'Option');});
  const field={name:'Title',typeRef:{...item.field.typeRef,required:false,approval:'manual'}};
  const release={name:'string',inputUnit:'grapheme',mergeFormat:'pims.resolutions.v1'};
  let saved;
  const form=()=>settingsForm({field,table:{access:'owner'},release,onSave:next=>{saved=next;}});
  const nodes=element=>[element,...element.children.flatMap(nodes)];
  const ui=form();
  assert.ok(nodes(ui).some(el=>el.textContent==='Maximum visible characters'));
  assert.ok(nodes(ui).some(el=>el.textContent==='Minimum visible characters'));
  assert.equal(nodes(ui).some(el=>el.name==='useGraphemeClusters'),false);
  await ui.onsubmit({preventDefault(){}});
  assert.deepEqual(saved.settings,{});
  delete release.inputUnit;
  assert.ok(nodes(form()).some(el=>el.textContent==='Maximum code points'));
  assert.ok(nodes(form()).some(el=>el.name==='useGraphemeClusters'));
  assert.throws(()=>settingsForm({field,release,table:{access:'write'}}),/unavailable/);
});

test('STRING-14 ordered operations resegment after joining and across the first 64 edits',async()=>{
  const m=model('A👩B',[],true);
  track(m,'A👩‍💻B',{}, {from:3,to:3,insert:'‍💻'});
  track(m,'AB',{}, {from:1,to:6,insert:''});
  assert.deepEqual(await send(m),[{kind:'insert',at:2,text:'‍💻'},erase]);
  const long=model('👩‍💻',[],true);
  for (let i=0;i<65;i++) track(long,long.value+'e\u0301');
  const part=portion(long,{});
  const first=await send(long,part);
  assert.equal(first.length,64);
  assert.equal(first[63].at,64);
  assert.deepEqual(await send(model(part.value,part.rest,true)),[{kind:'insert',at:65,text:'e\u0301'}]);
});

test('STRING-14 SYNC-02 a live independent change updates the position without splitting clusters',async()=>{
  const m=model('AB👩‍💻Z',[],true);
  track(m,'ABZ',{}, {from:2,to:7,insert:''});
  const note={...item,version:1};
  const follow=followDraft({m,note},{version:2,state:{present:true,value:'e\u0301AB👩‍💻Z'},
    history:[{version:2,kind:'edit',effectiveEdits:[{kind:'prepend',text:'e\u0301'}],state:{value:'e\u0301AB👩‍💻Z'}}]});
  assert.equal(follow.value,'e\u0301ABZ');
  assert.deepEqual(await send(follow),[{kind:'delete',start:3,end:4}]);
});

test('RENDER-14 require operation approval, ignore untrusted catalog capabilities',()=>{
  const legacy=supported.find(x=>x.editor==='string');
  const pin={...legacy,version:'0.0.0',digest:'sha256:'+'b'.repeat(64),standardsDigest:'sha256:'+'c'.repeat(64)};
  const op={id:'pims.text.delete@1',kind:'delete',digest:legacy.digest};
  const release={...pin,name:'other',apiVersion:'2.0.0',operations:[op],inputUnit:'grapheme'};
  assert.deepEqual(editableReleases([release]),[]);
  assert.equal(editableReleases([release],[],[op])[0].inputUnit,'grapheme');
  assert.deepEqual(editableReleases([{...release,operations:[{...op,digest:pin.digest}]}],[],[op]),[]);
  const pretend={...legacy,apiVersion:'2.0.0',inputUnit:'grapheme'};
  assert.notEqual(editableReleases([pretend])[0].inputUnit,'grapheme');
});
