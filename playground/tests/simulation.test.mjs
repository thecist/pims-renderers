import test from 'node:test';
import assert from 'node:assert/strict';
import {Collaboration,approvalFor} from '../simulation.mjs';
import {simulationType} from '../simulation-types.mjs';
import {labStories,seedLab} from '../scenarios.mjs';

const graph=simulationType('diagram');
const call=(name,args)=>graph[name](...args);
const start=(id='split',options={})=>seedLab(Collaboration,{...labStories.find(s=>s.id===id),...options},call);
const rename=(label,id='web')=>({kind:'Rename',id,label});
const label=(value,id)=>value.nodes.find(n=>n.id===id)?.label;

test('the field owns approval and never automatically resolves NeedsReview',()=>{
  const choices=['Apply','Partial','NeedsReview'];
  assert.deepEqual(choices.map(k=>approvalFor(k,'clean')),['automatic','approve','resolve']);
  assert.deepEqual(choices.map(k=>approvalFor(k,'auto')),['automatic','automatic','resolve']);
  assert.deepEqual(choices.map(k=>approvalFor(k,'manual')),['approve','approve','resolve']);
  assert.throws(()=>approvalFor('SomethingElse','auto'));
  assert.throws(()=>approvalFor('Apply','unrecognized'));
});

test('a dependent subgraph stays together in both directions, even across unrelated edits',async()=>{
  const s=await start(),t=s.pending.Bob;
  assert.deepEqual(t.outcome.remaining,[1,2,3]);
  assert.deepEqual(t.outcome.edits,[rename('Postgres','db')]);
  assert.equal(t.proposal.entries.length,4);
  assert.equal(label(t.preview,'cache'),undefined);
  assert.equal(label(t.preview,'jobs'),undefined);
  assert.equal(label(t.preview,'db'),'Postgres');
  const [base,committed,proposed,settings]=t.arguments;
  const rearranged=[proposed[1],proposed[0],proposed[3],proposed[2]];
  const outcome=graph.merge(base,committed,rearranged,settings);
  assert.deepEqual(outcome.remaining,[0,2,3]);
  assert.deepEqual(outcome.edits,[proposed[0]]);
  assert.equal(Object.isFrozen(t.proposal.entries[0].edit),true);
  assert.throws(()=>{t.proposal.entries[0].edit.label='Changed'});
});

test('partial approval keeps late work, pauses autosubmit and survives a retry and withdrawal',async()=>{
  const s=await start(),t=s.pending.Bob,token=[...s.receipts.keys()].at(-1);
  await s.add('Bob',rename('Portal'));
  assert.equal(t.proposal.entries.length,4);
  assert.equal((await s.submit('Bob')).status,'waiting');
  const result=await s.decide(t,'approve');
  assert.equal(result.status,'needsAuthor');
  assert.deepEqual(result.returned.held.map(e=>e.seq),[2,3,4,5]);
  assert.equal(result.returned.proposal.base,1);
  assert.equal(label(result.returned.proposal.value,'web'),'Portal');
  assert.equal(s.draft('Bob').base,3);
  assert.equal(label(s.tip.value,'web'),'Web');
  assert.equal(label(s.tip.value,'db'),'Postgres');
  assert.equal(s.draft('Bob').auto,true);
  await s.add('Bob',rename('Site'));
  assert.equal((await s.submit('Bob',{automatic:true})).status,'needsAuthor');
  const retry=await s.submit('Bob',{retry:token});
  assert.equal(retry.status,'duplicate');
  assert.equal(retry.receipt.status,'waiting');
  assert.deepEqual(retry.decision,{status:'needsAuthor',through:4,committedVersion:3,base:3,returnedRevisions:[2,3,4,5]});
  await assert.rejects(s.submit('Alice',{retry:token}),/Unknown submission/);
  await assert.rejects(s.decide(t,'approve'),/closed/);
  const v=s.tip;
  s.withdraw('Bob');
  assert.equal(s.tip,v);
  assert.equal(s.tip.number,3);
  assert.deepEqual(s.draft('Bob').entries,[]);
  assert.equal(s.draft('Bob').returned,null);
});

test('explicit revised work has a new identity and keeps the original proposal recoverable',async()=>{
  const s=await start('split',{policy:'auto'});
  const old=s.tip, d=s.draft('Bob');
  assert.equal(old.decision,'Auto-approved');
  assert.equal(old.outcome.kind,'Partial');
  assert.equal(d.returned.held.length,3);
  assert.notEqual(d.id,old.proposal.id);
  await s.add('Bob',d.returned.held[0].input);
  await s.add('Bob',{kind:'Connect',id:'api',to:'cache'});
  await s.add('Bob',d.returned.held[2].input);
  assert.equal(s.tip.number,3);
  await s.submit('Bob');
  assert.equal(s.tip.number,4);
  assert.equal(s.tip.proposal.previous,old.proposal.id);
  assert.equal(s.tip.proposal.base,3);
  assert.deepEqual(s.tip.value.edges.slice(-2),[['api','cache'],['cache','db']]);
  assert.equal(old.proposal.entries[2].edit.id,'jobs');
  assert.equal(s.draft('Bob').returned,null);
  assert.equal(s.draft('Bob').auto,true);
});

test('changes to the shared version and to field rules both invalidate a pending review',async()=>{
  const s=await start();
  const t=s.pending.Bob;
  await s.add('Alice',rename('Gateway','api'));
  await s.submit('Alice');
  await assert.rejects(s.decide(t,'approve'),/Recheck/);
  await s.recheck('Bob',4);
  const refreshed=s.pending.Bob;
  assert.equal(refreshed.head,3);
  assert.equal(refreshed.arguments[1].length,2);
  s.configure({atomic:true,policy:'auto'});
  await assert.rejects(s.decide(refreshed,'approve'),/Recheck/);
  await s.recheck('Bob',4);
  const atomic=s.pending.Bob;
  assert.equal(atomic.outcome.kind,'NeedsReview');
  await assert.rejects(s.decide(atomic,'automatic'),/explicitly/);
  await assert.rejects(s.decide(atomic,'approve'),/explicitly/);
  await s.decide(atomic,'return');
  assert.equal(s.tip.number,3);
  assert.equal(s.draft('Bob').returned.held.length,4);
});

test('only offered cutoffs are available and the rest always returns to its author',async()=>{
  const s=await start('start-diagram',{policy:'manual'});
  await s.add('Bob',rename('First'));
  await s.add('Bob',rename('Second'));
  s.checkpoint('Bob');
  await s.add('Bob',rename('Third'));
  await s.submit('Bob');
  await s.add('Bob',rename('Fourth'));
  assert.deepEqual(s.cutoffs(s.pending.Bob),[2,3]);
  await assert.rejects(s.recheck('Bob',1),/author-offered/);
  await assert.rejects(s.recheck('Bob',4),/author-offered/);
  await s.recheck('Bob',2);
  await s.decide(s.pending.Bob,'approve');
  assert.equal(label(s.tip.value,'web'),'Second');
  assert.deepEqual(s.draft('Bob').returned.held.map(e=>e.seq),[3,4]);
  const retry=await s.submit('Bob',{retry:[...s.receipts.keys()].at(-1)});
  assert.equal(retry.decision.through,2);
  assert.deepEqual(retry.decision.returnedRevisions,[3,4]);
  s.withdraw('Bob');
  s.configure({atomic:true});
  await s.add('Bob',rename('Fifth'));
  assert.throws(()=>s.checkpoint('Bob'),/checkpoint/);
});

test('offline reconnect freezes manual submissions while respecting opted-in autosubmit',async()=>{
  const s=await start('start-diagram');
  await s.offline('Bob',true);
  await s.add('Bob',rename('One'));
  assert.equal((await s.submit('Bob')).status,'queued');
  await s.add('Bob',rename('Two'));
  assert.equal(s.draft('Bob').queued.cutoff,1);
  await s.offline('Bob',false);
  assert.equal(label(s.tip.value,'web'),'One');
  assert.equal(s.draft('Bob').returned.held[0].edit.label,'Two');
  s.withdraw('Bob');
  await s.offline('Bob',true);
  s.draft('Bob').auto=true;
  await s.add('Bob',rename('Three'));
  await s.add('Bob',rename('Four'));
  await s.offline('Bob',false);
  assert.equal(label(s.tip.value,'web'),'Four');
  assert.equal(s.tip.proposal.entries.length,2);
  assert.equal(s.tip.number,3);
});

test('different bases supply exactly the effective edits since each base and no identities',async()=>{
  const s=await start('parallel');
  await s.submit('Bob');
  s.changeBase('Alice',1);
  await s.add('Alice',rename('Dashboard'));
  await s.submit('Alice');
  s.changeBase('Bob',2);
  await s.add('Bob',rename('Data','db'));
  s.configure({policy:'manual'});
  await s.submit('Bob');
  const t=s.pending.Bob;
  assert.deepEqual(t.arguments,[s.versions[1].value,[...s.versions[2].edits,...s.versions[3].edits],
    [rename('Data','db')],{autoResolve:true,atomic:false}]);
  assert.doesNotMatch(JSON.stringify(t.arguments),/Alice|Bob|permission|reviewer|policy|proposal/i);
  await s.decide(t,'approve');
  for(const v of s.versions.slice(1)) {
    assert.equal(v.parent,v.number-1);
    assert.deepEqual(await s.replay(s.versions[v.parent-1].value,v.edits,v.settings),v.value);
  }
});

test('keeping creates a revision, rejection does not, and replacement is visible to stale writers',async()=>{
  const s=await start('atomic');
  const original=s.tip;
  await s.decide(s.pending.Bob,'keep');
  assert.equal(s.tip.number,3);
  assert.deepEqual(s.tip.value,original.value);
  assert.deepEqual(s.tip.edits,[]);
  const a=await start('atomic');
  await a.decide(a.pending.Bob,'reject');
  assert.equal(a.tip.number,2);
  assert.equal(a.draft('Bob').returned,null);
  const b=await start('atomic');
  await b.decide(b.pending.Bob,'replace');
  assert.equal(b.tip.edits[0].kind,'ResolvedValue');
  await b.add('Alice',rename('New'));
  await b.submit('Alice');
  assert.equal(b.pending.Alice.outcome.kind,'NeedsReview');
  assert.match(b.pending.Alice.outcome.reason,/replaced/);
});

test('the host refuses an incomplete split and invalid results before publication',async()=>{
  const s=await start('start-diagram');
  await s.add('Bob',rename('Test'));
  await s.add('Bob',rename('Two','db'));
  s.call=(name,args)=>name==='merge'?{kind:'Partial',remaining:[1],edits:[rename('Unrelated')]}:call(name,args);
  await assert.rejects(s.submit('Bob'),/Incomplete split/);
  s.call=(name,args)=>name==='merge'?{kind:'Apply',edits:[{kind:'ResolvedValue',value:{}}]}:call(name,args);
  await assert.rejects(s.submit('Bob'),/invalid/);
  assert.equal(s.tip.number,1);
  assert.equal(s.pending.Bob,undefined);
});
