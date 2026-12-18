import test from 'node:test';
import assert from 'node:assert/strict';
import { queueRevision, parseJSON } from './cells.js';

test('each queued edit preserves the base, order and identity captured before more typing', () => {
  const draft = { version: 2, present: true, raw: '["+5m", "*2"]' };
  const first = queueRevision(draft);
  draft.version = 3;
  draft.raw = '["+7m"]';
  const second = queueRevision(draft);
  assert.notEqual(first.proposalId, second.proposalId);
  assert.deepEqual(first, { proposalId: first.proposalId, revision: 1, baseVersion: 2, inputs: ['+5m', '*2'] });
  const identity = { proposalId: first.proposalId, revision: 2 };
  assert.deepEqual(queueRevision({ ...draft, identity }), { ...identity, baseVersion: 3, inputs: ['+7m'] });
});

test('initial null, a clear, an empty instruction list and invalid JSON are distinct', () => {
  assert.equal(queueRevision({ version: 0, present: false, raw: 'null' }).initialize, null);
  const clear = queueRevision({ version: 1, present: true, clear: true, raw: 'unfinished' });
  assert.equal(clear.clear, true);
  assert.ok(!Object.hasOwn(clear, 'initialize'));
  assert.throws(() => queueRevision({ version: 1, present: true, raw: '[]' }), /ordered/);
  assert.throws(() => parseJSON('unfinished'), /valid JSON/);
});
