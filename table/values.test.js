import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, formatTime, timeStep, timeChanges, tagValue, changedTags, describeEdit } from './values.js';

test('FIELD-01 an omitted duration, zero, a long interval and an invalid interval differ', () => {
  assert.equal(duration({}),undefined);
  assert.deepEqual(duration({minutes:'0'}),{seconds:0});
  assert.deepEqual(duration({minutes:'90',seconds:'8'}),{seconds:5408});
  assert.equal(formatTime(5408),'1h 30m 8s');
  assert.equal(formatTime(0),'0s');
  assert.equal(formatTime(36*3600),'36h');
  for (const minutes of ['-1','3.2','3x','1e2','9007199254740992']) {
    assert.throws(()=>duration({minutes}));
  }
  assert.throws(()=>duration({seconds:'1'},{maxSeconds:0}),/0s/);
});

test('REVIEW-02 ordered steps retain signed and object input forms and validate each step', () => {
  const inputs = ['+5m','-10s','*2',{kind:'SecondsSet',seconds:900},{kind:'MinutesAdded',minutes:-3}];
  assert.deepEqual(timeChanges(inputs.map(timeStep),{seconds:60}),{inputs,value:{seconds:720}});
  assert.equal(timeStep('+90m').minutes,'90');
  assert.equal(timeStep('×2').factor,'2');
  assert.equal(describeEdit('duration',inputs[4]),'Subtract 3m');
  assert.throws(()=>timeChanges([timeStep('-2m'),timeStep('+2m')],{seconds:60}));
  assert.throws(()=>timeChanges([timeStep('*3')],{seconds:600},{maxSeconds:900}));
  assert.throws(()=>timeChanges([timeStep('*2')],{seconds:Number.MAX_SAFE_INTEGER}));
  assert.throws(()=>timeChanges(Array(65).fill(timeStep('+1m')),{seconds:0}));
});

test('FIELD-01 tag sets are ordered, distinct, constrained and safe to enter literally', () => {
  assert.deepEqual(tagValue(['z','a','a','bug, fix','<p>']),['<p>','a','bug, fix','z']);
  assert.deepEqual(tagValue([],{maxTags:0,allowedTags:[]}),[]);
  assert.throws(()=>tagValue(['a'],{maxTags:0}));
  assert.throws(()=>tagValue(['a'],{allowedTags:['b']}));
  assert.throws(()=>tagValue(['a'],{allowedTags:[]}));
  const change = {kind:'TagsChanged',add:['b','d'],remove:['a']};
  assert.deepEqual(changedTags(['a'],['a',change,'c']),['b','c','d']);
  assert.throws(()=>changedTags(['a'],['c',change],{maxTags:1}));
  assert.match(describeEdit('tag-set',change),/b.*d.*a/);
});
