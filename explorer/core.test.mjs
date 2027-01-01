import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readPath, reader, feed, cursor, localSignal, sample} from './core.mjs';

const t='67ecbcbb-e4ee-46cb-aedd-051f3812288d';
const root='/v1/tables/'+t, cell=root+'/rows/'+t+'/cells/'+t;
const batch=(...ids)=>({changes:ids.map(cursor=>({kind:'cell',cursor})), nextCursor:ids.at(-1)??'0'});

test('AUTH-01/02 PORT-01 only known read URLs, no bearer on public requests',async()=>{
  const calls=[];
  const get=reader('http://127.0.0.1:8081',()=> 'fixture',async(url,options)=>{
    calls.push({url,options}); return Response.json({ok:true});
  });
  for(const path of ['/healthz','/openapi.json','/v1/tables','/v1/types',root,root+'/rows',root+'/changes?after=0',cell,cell+'/versions/23',cell+'/signals']){
    assert.equal(readPath(path),path);
    assert.equal((await get(path)).ok,true);
    const {url,options}=calls.at(-1);
    assert.equal(url,'http://127.0.0.1:8081'+path);
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.cache,'no-store');
    assert.equal(options.headers.Authorization,path.startsWith('/v1/')?'Bearer fixture':undefined);
  }
  for(const path of ['//evil.example','/v1/token',cell+'/proposals',cell+'/decisions',cell+'/versions/0',root+'/grants',root+'/../tokens','/v1/workspace/export',root+'/changes?after=3&key=secret',root+'#access','/v1/tables\n'])
    await assert.rejects(get(path));
  await assert.rejects(reader('http://127.0.0.1:8081',()=>'',()=>calls.push('bad'))(root));
  assert.equal(calls.length,10);
});
test('AUTH-03 / ACCESS-07 discard an in-flight read after sign-out and expose status only on denial',async()=>{
  let token='fixture';
  const get=reader('http://127.0.0.1:8081',()=>token,async()=>{token='';return Response.json({private:true});});
  await assert.rejects(get(root));
  for(const status of [401,403,404]){
    const deny=reader('http://127.0.0.1:8081',()=> 'fixture',async()=>Response.json({content:'private'},{status}));
    await assert.rejects(deny(root),e=>e.status===status && !e.message.includes('private'));
  }
});
test('SYNC-01 cursor stays a decimal string, gaps and repeated cell versions are legal',()=>{
  assert.equal(cursor('9223372036854775807'),'9223372036854775807');
  for(const value of [1,'001','-1','foo','3.5','9223372036854775808','1\n'])assert.throws(()=>cursor(value));
  const f=feed(t,'0');
  assert.equal(f.path,root+'/changes?after=0');
  const changes=[{kind:'submitted',cursor:'23'},{kind:'return',cursor:'9007199254740999'}];
  f.take({changes,nextCursor:'9007199254740999'});
  assert.deepEqual(f.events,changes);
  const before=f.events;
  for(const invalid of [batch('23'),batch('9007199254741000','9007199254741000'),{changes:[],nextCursor:'9007199254741007'}, {changes:[{cursor:'9007199254741001',kind:'cell'}],nextCursor:'9007199254741002'}])
    assert.throws(()=>f.take(invalid));
  assert.deepEqual(f.events,before);
  assert.equal(f.path,root+'/changes?after=9007199254740999');
});
test('SYNC-01 / HISTORY-01 drain 100 at a time, resume on the same cursor, clear memory',()=>{
  const f=feed(t);
  for(let i=0;i<3;i++) assert.equal(f.take(batch(...Array.from({length:100},(_,j)=>String(100*i+j+1)))),100);
  assert.equal(f.events.length,200);
  assert.equal(f.total,300);
  assert.equal(f.after,'300');
  assert.equal(f.take({changes:[],nextCursor:'300'}),0);
  f.clear();
  assert.deepEqual(f.events,[]);
  assert.equal(f.after,'0');
  assert.equal(f.total,0);
});
test('Signal sketch passes just an offset, discards invalid input, expires, cannot replay after reset',()=>{
  let time=100;
  const s=localSignal(()=>time);
  assert.equal(s.position(),null);
  for(const v of [-1, sample.length+1, '0', 1.5, {position:3,secret:'x'}])assert.equal(s.receive(v),false);
  assert.equal(s.receive(0),true);
  assert.equal(s.position(),0);
  time+=3000;
  s.receive(sample.length);
  time+=1001;
  assert.equal(s.position(),sample.length);
  time+=2999;
  assert.equal(s.position(),null);
  s.receive(3);
  s.clear(); assert.equal(s.position(),null);
});
