import test from 'node:test';
import assert from 'node:assert/strict';
import { supported, editableReleases, editorFor, rowValues, editorPins } from './editors.js';
import { cellPanel } from './cells.js';

const release = { ...supported[0], name: 'duration', apiVersion: '2.0.0' };
const field = ({id,version,digest,manifestDigest}) => ({
  id:'time', typeRef:{pin:{id,version,digest,manifestDigest},settings:{},required:false,approval:'manual'}
});

test('FIELD-05 a recognized pin alone cannot authorize an editor', () => {
  const releases = editableReleases([release]);
  const {typeRef} = field(release);
  const input = new Map([['time',{read:()=>assert.fail('Unexpected editor read')}]]);
  for (const change of [
    {settings:undefined}, {settings:null}, {settings:[]}, {required:undefined}, {required:'false'},
    {approval:undefined}, {approval:'unsupported'}, {approval:{automatic:['Unknown']}},
    {pin:{...typeRef.pin,other:true}}, {extra:1}
  ]) {
    const malformed = {id:'time',typeRef:{...typeRef,...change}};
    assert.equal(editorFor(malformed,releases),null);
    assert.throws(()=>rowValues([malformed],input,releases),/read-only/);
  }
  for(const approval of ['automatic','allowPartial',{automatic:[]},{automatic:['Apply','Return']}]) {
    assert.equal(editorFor({typeRef:{...typeRef,approval}},releases),'duration');
  }
});

test('FIELD-05 an incomplete or unrecognized pin cannot supply a row value', () => {
  const releases = editableReleases([release]);
  const input = new Map([['time',{read:()=>assert.fail('Unexpected editor read')}]]);
  for (const typeRef of [undefined, {}, {pin:null}, {pin:{id:release.id}}, {name:'duration'}]) {
    const incomplete = {id:'time',typeRef};
    assert.equal(editorFor(incomplete,releases),null);
    assert.throws(()=>rowValues([incomplete],input,releases),/read-only/);
  }
});

test('only exact supported editor pins allow reads of raw metadata or editing', async () => {
  const releases = editableReleases([release]);
  assert.equal(editorFor(field(release),releases),'duration');
  assert.equal(editorFor({typeRef:{id:'other'}},releases),null);
  assert.equal(editableReleases([{...release,apiVersion:'1.0.0'}]).length,0);
  for (const key of ['id','version','manifestDigest','digest']) {
    const lookalike = { ...release, [key]: 'changed' };
    assert.deepEqual(editableReleases([lookalike]),[]);
    const unknown = field(lookalike);
    assert.equal(editorFor(unknown,releases),null);
    const inputs = new Map([['time',{value:'{"private":true}'}]]);
    assert.throws(()=>rowValues([unknown],inputs,releases),/read-only/);
    const sibling = {...field(release),id:'sibling'};
    const controls = new Map([['sibling',{read:()=>({seconds:5})}]]);
    assert.deepEqual(rowValues([sibling,unknown],controls,releases),{sibling:{seconds:5}});
    unknown.typeRef.required = true;
    assert.throws(()=>rowValues([unknown,sibling],controls,releases),/read-only/);
    let notice = '';
    const root = {hidden:false,replaceChildren() {}};
    const panel = cellPanel(root,{
      supported: f=>!!editorFor(f,releases),
      status: s=>{notice=s;},
      api: ()=>assert.fail('No history, revision, approval or write requests for an unknown field'),
      node: ()=>assert.fail('No draft, clear, queue, replacement or review controls')
    });
    await panel.show({id:'table',access:'owner'},'row',unknown);
    assert.equal(root.hidden,true);
    assert.match(notice,/read-only/);
  }
});

test('explicit operator pins support a separate build without trusting the host display name', () => {
  const dev = { ...release, id:'sha256:'+'7'.repeat(64), name:'tag-set' };
  assert.equal(editableReleases([dev]).length,0);
  const releases = editableReleases([dev],[dev]);
  assert.equal(editorFor(field(dev), releases),'duration');
  assert.deepEqual(rowValues([field(dev)],new Map([['time',{read:()=>({seconds:90})}]]),releases),
    {time:{seconds:90}});
  assert.throws(()=>editorPins([{...dev,editor:'other'}]));
  assert.throws(()=>editorPins([{...dev,digest:undefined}]));
  assert.deepEqual(editableReleases(supported.map(p=>({...p,apiVersion:'2.0.0'}))).map(p=>p.name),
    ['duration','tag-set','string','tag-set','milliseconds']);
});
