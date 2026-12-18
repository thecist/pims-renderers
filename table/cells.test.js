import test from 'node:test';
import assert from 'node:assert/strict';
import { queueRevision } from './cells.js';

test('each queued edit preserves the base, order and identity captured before more typing', () => {
  const draft = { version: 2, state:{present:true} };
  const input = ['+5m','*2'];
  const first = queueRevision(draft,input);
  draft.version = 3;
  input.splice(0,2,'+7m');
  const second = queueRevision(draft,input);
  assert.notEqual(first.proposalId, second.proposalId);
  assert.deepEqual(first, { proposalId: first.proposalId, revision: 1, baseVersion: 2, inputs: ['+5m', '*2'] });
  const identity = { proposalId: first.proposalId, revision: 2 };
  assert.deepEqual(queueRevision({ ...draft, identity },input), { ...identity, baseVersion: 3, inputs: ['+7m'] });
});

test('initial null, a clear, an empty instruction list and absent input are distinct', () => {
  const empty = {version:0,state:{present:false}};
  const existing = {version:1,state:{present:true}};
  assert.equal(queueRevision(empty,null).initialize, null);
  assert.deepEqual(queueRevision(empty,[]).initialize,[]);
  const clear = queueRevision({...existing,clear:true});
  assert.equal(clear.clear, true);
  assert.ok(!Object.hasOwn(clear, 'initialize'));
  assert.throws(() => queueRevision(existing,[]), /change/);
  assert.throws(() => queueRevision(empty,undefined), /initial/);
});
