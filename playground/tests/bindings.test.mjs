import assert from 'node:assert/strict';
import test from 'node:test';
import { assignAliases, aliasProblem, bindingSource, pinKey, pinOf, shortId } from '../bindings.mjs';

function pkg(ch, version = '1.0.0') {
  const id = 'sha256:' + 'a'.repeat(8) + ch.repeat(56);
  return { id, version, name:'duration', digest:'sha256:' + '3'.repeat(64), manifestDigest:'sha256:' + ch.repeat(64) };
}
const one = pkg('b'), two = pkg('c'), newer = pkg('b', '2.0.0');
const releases = [one, two, newer];

test('same name and version under different identities, plus two versions of one identity', () => {
  const names = assignAliases(releases);
  assert.equal(new Set(names.values()).size, 3);
  assert.deepEqual(names, assignAliases([...releases].reverse()));
  assert.notEqual(shortId(one,releases), shortId(two,releases));
  assert.equal(shortId(one,releases), 'aaaaaaaabbbb');
});

test('saved aliases are scoped to the four exact pin fields', () => {
  const local = { [pinKey(one)]:'focusTime', [pinKey(two)]:'meetingTime' };
  const names = assignAliases(releases,local);
  assert.equal(names.get(pinKey(one)), 'focusTime');
  assert.equal(names.get(pinKey(two)), 'meetingTime');
  assert.notEqual(names.get(pinKey(newer)), 'focusTime');
  const changed = { ...one, digest:two.manifestDigest };
  assert.notEqual(assignAliases([changed],local).get(pinKey(changed)), 'focusTime');
  assert.equal(pinKey({ ...one, name:'other', source:'mirror', alias:'personal' }), pinKey(one));
});

test('renaming a JS import leaves the exported frozen pin intact', async () => {
  const aliases = assignAliases(releases, { [pinKey(one)]:'focusTime', [pinKey(two)]:'meetingTime' });
  const asModule = js => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
  const exports = asModule(bindingSource(releases, aliases));
  const { a, b } = await import(asModule('export { focusTime as a, meetingTime as b } from "' + exports + '"'));
  assert.deepEqual(a, pinOf(one));
  assert.deepEqual(b, pinOf(two));
  assert.throws(() => { a.id = b.id; }, TypeError);
  assert.deepEqual(Object.keys(a), ['id','version','digest','manifestDigest']);
});

test('invalid or duplicate export names cannot generate JavaScript', () => {
  for (const alias of ['time-clock', 'x;', 'default', 'await', '1time', 'Object', 'one'])
    assert.ok(aliasProblem(alias, ['one']));
  assert.equal(aliasProblem('clock_2', ['one']), '');
  const conflicted = assignAliases(releases);
  conflicted.set(pinKey(two), conflicted.get(pinKey(one)));
  assert.throws(() => bindingSource(releases,conflicted));
  const unsafe = { ...one, name:'Deadline / meeting-time' };
  assert.equal(aliasProblem(assignAliases([unsafe]).get(pinKey(unsafe))), '');
});
