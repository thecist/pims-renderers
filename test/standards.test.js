import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { supported } from '../table/editors.js';
import { supportsOperation, downloadStandards } from '../table/standards.js';

const {id,version,digest,manifestDigest} = supported.find(p => p.editor==='string');
const pin = {id,version,digest,manifestDigest};
const field = {typeRef:{pin,settings:{},required:false,approval:'manual'}};
const operation = {id:'pims.text.replace@1',kind:'replace',digest:'sha256:'+'a'.repeat(64)};
const release = {...pin,standardsDigest:'sha256:'+'d'.repeat(64),apiVersion:'2.0.0',standards:['pims.text.edit@1'],operations:[operation]};

test('INPUT-05 RENDER-14 opt in to the exact operation on any correctly pinned type',() => {
  assert.ok(supportsOperation(field,[release],operation));
  for (const wrong of [{id:'pims.text.replace@2'},{kind:'set'},{digest:'sha256:'+'b'.repeat(64)}]) {
    assert.equal(supportsOperation(field,[release],{...operation,...wrong}),false);
  }
  const other = {...pin,digest:'sha256:'+'c'.repeat(64)};
  const newField={typeRef:{...field.typeRef,pin:other}}, unknown={...release,...other};
  assert.equal(supportsOperation(newField,[unknown],operation),true);
  assert.equal(supportsOperation(field,[unknown],operation),false);
  for (const bad of [{apiVersion:'1.0.0'},{operations:[]},{operations:[operation,operation]},
      {operations:[{...operation,digest:other.digest}]},{standardsDigest:null}]) {
    assert.equal(supportsOperation(newField,[{...unknown,...bad}],operation),false);
  }
  assert.equal(supportsOperation(field,[{...pin,apiVersion:'2.0.0'}],operation),false);
  assert.equal(supportsOperation(field,[release],{id:operation.id}),false);
});

test('INPUT-07 download asks only the selected host and checks canonical content before saving',async () => {
  const record = {behavior:'Signed example',id:operation.id};
  const bundle = {definitions:[{record,signature:'test'}],format:'pims.inputs.v1',standards:release.standards};
  const hash = 'sha256:'+createHash('sha256').update(JSON.stringify(bundle)).digest('hex');
  const item = {...release,standardsDigest:hash};
  const api = async (path,method,body) => {
    assert.equal(path,'/v1/types/standards');
    assert.equal(method,'POST');
    assert.deepEqual(body,{pin});
    return {bundle:{...bundle,definitions:[{signature:'test',record:{id:record.id,behavior:record.behavior}}]}};
  };
  assert.deepEqual(await downloadStandards(item,api),bundle);
  record.behavior = 'Substituted';
  await assert.rejects(downloadStandards(item,api),/digest/);
  await assert.rejects(downloadStandards(item,async()=>({bundle:null})),/digest/);
});

test('RENDER-14 one shared operation permits no raw writes, initialization, or other text gestures',async()=>{
  const {editableReleases,releaseFor,rowValues,operationPins}=await import('../table/editors.js');
  const {entries,submitText,destination,createNotebook}=await import('../common/library.js');
  const {model}=await import('../common/text.js');
  const other={...pin,digest:'sha256:'+'e'.repeat(64)};
  const unknown={...release,...other,name:'Unseen',shared:[],inputUnit:'byte'};
  const releases=editableReleases([unknown],[],[operation]);
  const f={id:'f',typeRef:{...field.typeRef,pin:other},valueSchema:{type:'string'}};
  const table={id:'t',fields:[f],access:'write'};
  assert.deepEqual(releaseFor(f,releases).shared,[operation]);
  assert.equal(releaseFor({...f,valueSchema:{type:'array'}},releases),undefined);
  assert.throws(()=>operationPins([operation,operation]));
  assert.throws(()=>operationPins([{...operation,kind:'delete'}]));
  assert.equal(destination(table,releases),undefined);
  assert.deepEqual(rowValues([f],new Map(),releases),{});
  assert.throws(()=>rowValues([f],new Map([['f',{read:()=>''}]]),releases),/read-only/);
  const [item]=entries(table,[{id:'r',values:{f:'tea'}}],releases);
  let sent=0;
  const api=async (_url,_method,body)=>{sent++;return body;};
  await assert.rejects(createNotebook(api,releases,'x'),/supported/);
  const m=model('tea',[{kind:'delete',start:0,end:1}],true);
  await assert.rejects(submitText(api,item,m),/existing/);
  item.present=true;
  await assert.rejects(submitText(api,item,m),/support/);
  assert.equal(m.value,'ea');
  assert.equal(sent,0);
  const replace={kind:'replace',start:0,end:3,text:'coffee'};
  assert.deepEqual((await submitText(api,item,model('tea',[replace],true))).inputs,[replace]);
  assert.equal(sent,1);
});

test('INPUT-13 count only recognized Unicode rules, unsupported annotations never block the operation',async()=>{
  const {lengthHint}=await import('../table/operations.js');
  const schema={'x-pims-graphemeLength':{minimum:1,maximum:3,unicode:'17.0.0'}};
  assert.match(lengthHint('A👩‍💻B',schema),/3 visible characters.*1.*3/);
  assert.equal(lengthHint('👩‍💻',{}),'');
  schema['x-pims-graphemeLength'].unicode='99.0.0';
  assert.equal(lengthHint('👩‍💻',schema),'');
});

test('INPUT-13 show bounds even without a unit or a known measurement',async()=>{
  const {lengthHint}=await import('../table/operations.js');
  const schema=rule=>({'x-pims-length':rule});
  assert.equal(lengthHint('abc',schema({maximum:100})),'Maximum 100');
  assert.equal(lengthHint('abc',schema({maximum:100,unit:'characters'})),'Maximum 100 characters');
  assert.equal(lengthHint('abc',schema({minimum:2,unit:'pages',measurement:'other'})),'Minimum 2 pages');
  assert.equal(lengthHint('👩‍💻',schema({maximum:1,unit:'characters',measurement:'unicode-grapheme-17.0.0'})),'1 / 1 characters');
  assert.equal(lengthHint('abc',schema({maximum:0,unit:'items'})),'Maximum 0 items');
  assert.equal(lengthHint('abc',schema({maximum:-1})), '');
});

test('INPUT-13 type counts win for matching values only, including delayed replies and changes to settings',async()=>{
  const {activeLength,scopeForLength,measured}=await import('../common/length.js');
  const rule={unit:'characters',maximum:10,measurement:'custom-v1'};
  const f={id:'f',typeRef:{settings:{limit:10}},valueSchema:{'x-pims-length':rule}};
  const note={field:f,path:'/cell',version:2}, active={note,m:{value:'**coffee**'}};
  const scope=scopeForLength(note);
  const state={present:true,value:'**coffee**'};
  active.measurement=measured(scope,state,6,2);
  assert.equal(activeLength(active).label,'6 / 10 characters');
  active.m.value='**coffee!**';
  assert.equal(activeLength(active).label,'Maximum 10 characters');
  rule.measurement='unicode-grapheme-17.0.0';
  assert.equal(activeLength(active).label,'11 / 10 characters · 1 over');
  active.m.value=state.value;
  assert.equal(activeLength(active).count,10);
  active.measurement=measured(scopeForLength(note),state,9,2);
  assert.equal(activeLength(active).count,9);
  note.version=3;
  assert.equal(activeLength(active).count,10);
  note.version=2;
  f.typeRef.settings.limit=7;
  assert.equal(activeLength(active).count,10);
  assert.equal(measured(scope,{present:false},0,2),undefined);
  assert.equal(measured(scope,state,-1,2),undefined);
  assert.equal(measured(scope,state,0,2).count,0);
});

test('INPUT-13 Console previews resegment the complete result without confusing length and positions',async()=>{
  const {previewText}=await import('../table/operations.js');
  const {lengthDisplay}=await import('../common/length.js');
  const schema={'x-pims-length':{minimum:2,maximum:8,unit:'characters',measurement:'unicode-grapheme-17.0.0'}};
  const joined=previewText('👩💻',{kind:'insert',at:1,text:'\u200d'});
  assert.equal(joined,'👩‍💻');
  assert.equal(lengthDisplay(joined,schema).label,'1 / 8 characters · 1 below minimum');
  assert.equal(previewText('A👩‍💻B',{kind:'delete',start:1,end:2}),'AB');
  assert.equal(previewText('A👩‍💻B',{kind:'delete',start:1,end:4}),undefined);
  const field={'x-pims-length':{maximum:100,unit:'source characters',measurement:'other'}};
  assert.equal(lengthDisplay('abc',field,7).label,'7 / 100 source characters');
  assert.equal(lengthDisplay('abc',field).label,'Maximum 100 source characters');
});
