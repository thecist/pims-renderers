import test from 'node:test';
import assert from 'node:assert/strict';
import { supported, editableReleases, editorFor, rowValues, editorPins } from './editors.js';
import { cellPanel } from './cells.js';

const release = { ...supported[0], name: 'duration', apiVersion: '2.0.0' };
const field = pin => ({ id: 'time', typeRef: {pin,required:false} });
const text = { id:'title',typeRef:{id:'pims.text',version:'1.0.0'} };

test('only exact supported editor pins allow reads of raw metadata or editing', async () => {
  const releases = editableReleases([release]);
  assert.equal(editorFor(field(release),releases),'duration');
  assert.equal(editorFor(text, releases),'text');
  assert.equal(editorFor({typeRef:{id:'other'}},releases),null);
  assert.equal(editableReleases([{...release,apiVersion:'1.0.0'}]).length,0);
  for (const key of ['id','version','manifestDigest','digest']) {
    const lookalike = { ...release, [key]: 'changed' };
    assert.deepEqual(editableReleases([lookalike]),[]);
    const unknown = field(lookalike);
    assert.equal(editorFor(unknown,releases),null);
    const inputs = new Map([['time',{value:'{"private":true}'}]]);
    assert.throws(()=>rowValues([unknown],inputs,null,releases),/read-only/);
    assert.throws(()=>rowValues([unknown],inputs,{values:{}},releases),/read-only/);
    const title = new Map([['title',{value:'ok'}]]);
    assert.deepEqual(rowValues([text,unknown],title,null,releases),{title:'ok'});
    unknown.typeRef.required = true;
    assert.throws(()=>rowValues([unknown,text],title,null,releases),/read-only/);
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
  assert.deepEqual(rowValues([field(dev)],new Map([['time',{read:()=>({seconds:90})}]]),null,releases),
    {time:{seconds:90}});
  assert.throws(()=>editorPins([{...dev,editor:'other'}]));
  assert.throws(()=>editorPins([{...dev,digest:undefined}]));
  assert.equal(editableReleases(supported.map(p=>({...p,apiVersion:'2.0.0'}))).length,2);
});
