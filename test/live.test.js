import assert from 'node:assert/strict';
import test from 'node:test';
import {model,replay} from '../common/text.js';
import {followDraft,replacement} from '../pages/live.js';

function draft(base,ops) {
  return {m:model(base,ops),dirty:true,note:{field:{typeRef:{settings:{}}},version:1,present:true}};
}
function edits(base,...steps) {
  const history=steps.map((ops,i)=>{
    base=replay(base,ops);
    return {kind:'edit',version:i+2,effectiveEdits:ops,state:{value:base,present:true}};
  });
  return {history,version:steps.length+1,state:history.at(-1).state};
}
test('SYNC-01 RENDER-04 independent draft gestures follow approved Unicode edits in version order',()=>{
  const base='🌳 alpha beta',active=draft(base,[
    {kind:'replace',start:2,end:7,text:'A'},
    {kind:'insert',at:3,text:'!'}
  ]);
  const unchanged=structuredClone(active);
  const cell=edits(base,[{kind:'prepend',text:'💾 '}],[{kind:'append',text:' gamma'}]);
  const matched=followDraft(active,cell);
  assert.equal(matched.base,'💾 🌳 alpha beta gamma');
  assert.equal(matched.value,'💾 🌳 A! beta gamma');
  assert.deepEqual(matched.ops,[{kind:'replace',start:4,end:9,text:'A'},{kind:'insert',at:5,text:'!'}]);
  assert.deepEqual(active,unchanged);
});
test('REVIEW-03 overlapping changes, presence gaps, partial drafts and unknown delivery stay intact',()=>{
  const active=draft('hello',[{kind:'insert',at:5,text:' local'}]);
  const independent=edits('hello',[{kind:'prepend',text:'!'}]);
  assert.equal(followDraft(active,edits('hello',[{kind:'append',text:' there'}])),undefined);
  for(const change of [{version:3},{kind:'initialize'},{kind:'clear'}]){
    const cell=structuredClone(independent);
    Object.assign(cell.history[0],change);
    assert.equal(followDraft(active,cell),undefined);
  }
  for(const a of [{...active,locked:true},{...active,submitted:'partial'},
      {...active,m:{...active.m,pending:{revision:1}}}]){
    const before=structuredClone(a);
    assert.equal(followDraft(a,independent),undefined);
    assert.deepEqual(a,before);
  }
});
test('SYNC-01 the editor patch retains untouched text and whole surrogate pairs',()=>{
  for (const [before,after] of [['😊 text','😃 text'],['','hello'],['intro','intro🌲'],['x🌲','x'],['line\n2','new\nline\n2']]){
    const {from,to,insert}=replacement(before,after);
    assert.equal(before.slice(0,from)+insert+before.slice(to),after);
    assert.equal(insert.isWellFormed(),true);
  }
});
