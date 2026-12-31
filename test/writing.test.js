import assert from 'node:assert/strict';
import test from 'node:test';
import { supported, editableReleases, editorFor, rowValues } from '../common/editors.js';
import { track, model, validate, changeAt, replay } from '../common/text.js';
import { scan, destination, entries, submitText, scopeFor, portion } from '../common/library.js';

const catalog = supported.map((p) => ({ ...p, apiVersion: '2.0.0' }));
const releases = editableReleases(catalog);
const text = releases.find((x) => x.name === 'string');
const field = (id, required = false) => {
  const { version, digest, manifestDigest, id: kind } = text;
  return {
    id,
    name: id,
    typeRef: {
      required,
      settings: {},
      approval: 'automatic',
      pin: { id: kind, version, digest, manifestDigest }
    }
  };
};
test('RENDER-09 only installed, supported, correctly bound fields enable input', () => {
  assert.equal(text.version, '3.0.0');
  const f = field('Body');
  assert.equal(editorFor(f, releases), 'string');
  assert.equal(editorFor(f, []), null);
  assert.deepEqual(rowValues([f], new Map([[f.id, { read: () => '' }]]), releases), { Body: '' });
  const table = { id: 'id', access: 'owner', fields: [f] };
  const fake = field('Secret', true);
  fake.typeRef.pin.digest = 'sha256:' + '1'.repeat(64);
  table.fields.push(fake);
  assert.deepEqual(scan(table, releases), [f]);
  assert.equal(destination(table, releases), undefined);
  assert.equal(
    entries(table, [{ id: '1', values: { Secret: 'do not show', Body: 'first' } }], releases).length,
    1
  );
  assert.equal(
    JSON.stringify(
      entries(table, [{ id: '1', values: { Secret: 'do not show', Body: 'first' } }], releases)
    ).includes('do not show'),
    false
  );
  table.fields.pop();
  assert.equal(destination(table, releases), f);
  for (const access of ['read', 'other', undefined])
    assert.equal(destination({ ...table, access }, releases), undefined);
  assert.equal(destination({ ...table, access: 'write' }, releases), f);
  f.typeRef.settings.allowNewlines = false;
  assert.equal(destination(table, releases), undefined);
  assert.equal(scopeFor(false, false), 'tables:read tables:write');
  assert.equal(scopeFor(true, false), 'read:view write:view');
});
test('RENDER-04 String gestures keep original positions, Unicode, paste, delete then insert and empty text', () => {
  const m = model('🌿 Lee');
  track(m, '🌿 Li', {}, { from: 3, to: 6, insert: 'Li' });
  track(m, '🌿 Li!', {}, { from: 5, to: 5, insert: '!' });
  assert.deepEqual(m.ops, [
    { kind: 'replace', start: 2, end: 5, text: 'Li' },
    { kind: 'insert', at: 4, text: '!' }
  ]);
  assert.equal(replay('🌿 Lee', m.ops), '🌿 Li!');
  assert.deepEqual(changeAt('aaa', 'aa', { from: 0, to: 1, insert: '' }), {
    kind: 'delete',
    start: 0,
    end: 1
  });
  const n = model('one');
  track(n, '', {});
  track(n, 'two', {});
  assert.deepEqual(
    n.ops.map((x) => x.kind),
    ['delete', 'insert']
  );
  assert.equal(validate('', {}), '');
  assert.throws(() => validate('a\nb', { allowNewlines: false }));
  assert.throws(() => validate('ab', { maxLength: 1 }));
  assert.throws(() => validate('\ud800', {}));
  assert.equal(validate('🌿', { maxLength: 1 }), '🌿');
  const c = model('👩‍💻A');
  track(c, '👩A', { useGraphemeClusters: true });
  assert.equal(c.ops[0].end, 3);
  assert.equal(replay('👩‍💻A', c.ops), '👩A');
});
test('RENDER-09 explicit delivery deduplicates retries, recognizes review and never writes for readers', async () => {
  const draft = model('dog');
  track(draft, 'dogs', {});
  const calls = [];
  const req = async (path, method, payload) => {
    calls.push({ path, payload });
    if (calls.length === 1) throw Error('offline');
    return { decision: null };
  };
  const record = { access: 'write', path: '/v1/cell', field: field('Body'), version: 1, present: true };
  await assert.rejects(submitText(req, { ...record, access: 'read' }, draft), /read.only/i);
  assert.equal(calls.length, 0);
  await assert.rejects(submitText(req, record, draft), /offline/);
  assert.equal((await submitText(req, record, draft)).decision, null);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].payload.baseVersion, 1);
  assert.equal(calls[0].path, '/v1/cell/proposals');
});
test('RENDER-04 and REVIEW-03 leave later work unsent after the first 64 operations', async () => {
  const draft = model('Start');
  for (let i = 0; i < 72; i++) track(draft, draft.value + '!', {});
  const part = portion(draft, {});
  const item = { field: field('Body'), access: 'owner', path: '/cell', present: true, version: 1 };
  const sent = [];
  const api = async (_url, _kind, payload) => sent.push(payload);
  await assert.rejects(submitText(api, item, draft), /Confirm/);
  assert.equal(sent.length, 0);
  await submitText(api, item, draft, part);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].inputs.length, 64);
  assert.equal(part.rest.length, 8);
  assert.equal(model(part.value, part.rest).value, draft.value);
});
