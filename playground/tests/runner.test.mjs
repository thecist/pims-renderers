import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCase } from '../runner.mjs';

const args = {mode:'merge', base:10, left:3, right:7, settings:{limit:20}};
const guest = {
  validate: (v, s) => v <= s.limit,
  interpret: (_v, input) => ({ delta:input }),
  apply: (v, edit) => v+edit.delta,
  diff: (_a,b) => ({ set:b }),
  merge: (_base, _left, right) => ({kind:'Apply', effectiveEdits:right})
};
const call = (name, values) => guest[name](...values);

test('the left edit commits first, then the returned edit applies to that value', async () => {
  const { trace, value, branches } = await evaluateCase(call,args);
  assert.deepEqual(branches,[13,17]);
  assert.equal(value,20);
  assert.deepEqual(trace.find(t=>t.method==='merge').args,[10,[{delta:3}],[{delta:7}],args.settings]);
  assert.deepEqual(trace.at(-1).value,{set:20});
  assert.deepEqual(trace.at(-2).args,[20,args.settings]);
});

test('review preserves both proposals without inventing a combined value', async () => {
  const decision = {kind:'NeedsReview', reason:'Conflict'};
  const result = await evaluateCase((name,values) => name==='merge'?decision:call(name,values),args);
  assert.equal(result.status,'review');
  assert.deepEqual(result.value,decision);
  assert.equal(result.trace.at(-1).method,'merge');
});

test('invalid inputs stop evaluation and rejected operations remain inspectable', async () => {
  const invalid = await evaluateCase(call,{...args,base:40});
  assert.equal(invalid.status,'invalid');
  assert.equal(invalid.trace.length,1);
  const err = await evaluateCase(() => { throw Error('Rejected'); },args);
  assert.equal(err.status,'error');
  assert.equal(err.trace[0].error,'Rejected');
  const direct = await evaluateCase(call,{mode:'api',method:'validate',args:[21,args.settings]});
  assert.equal(direct.value,false);
});

test('effective edits replay in order from the committed head, including an empty sequence', async () => {
  for (const edits of [[], [{delta:-3}, {delta:1}]]) {
    const result = await evaluateCase((name, values) => name === 'merge'
      ? {kind:'Apply', effectiveEdits:edits} : call(name,values), args);
    assert.equal(result.status, 'ok');
    assert.equal(result.value, edits.length ? 11 : 13);
  }
});
