import test from 'node:test';
import assert from 'node:assert/strict';
import {autoSubmit,eligible,preferenceKey,setEnabled,enabled} from '../pages/auto-submit.js';

const user={host:'https://store.invalid',issuer:'https://login.invalid',subject:'one'};
const draft=()=>({note:{access:'write',present:true,path:'/notes/1'},dirty:true,
  m:{value:'edited',base:'base',ops:[{kind:'append',text:'!'}]}});
test('Auto-submit only schedules changed, writable existing pages',()=>{
  assert.ok(eligible(draft()));
  for (const note of [{access:'read'},{local:true},{isNew:true},{path:''},{present:false}])
    assert.equal(eligible({...draft(),note:{...draft().note,...note}}),false);
  for (const change of [{dirty:false},{submitted:'pending'},{latest:{}},{locked:true}])
    assert.equal(eligible({...draft(),...change}),false);
  for(const change of [{pending:{revision:1}},{ops:[]},{value:'base'}])
    assert.equal(eligible({...draft(),m:{...draft().m,...change}}),false);
});
test('Auto-submit is opt-in per account, never decides or retries, and cancels stale timers',t=>{
  const values=new Map();
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)
  }});
  t.after(()=>saved?Object.defineProperty(globalThis,'localStorage',saved):delete globalThis.localStorage);
  t.mock.timers.enable({apis:['setTimeout']});
  const advance=n=>t.mock.timers.tick(n);
  let page=draft(),who=user,hold=false,posts=0,warnings=0;
  const timer=autoSubmit({current:()=>page,identity:()=>who,waiting:()=>hold,
    send:()=>posts++,notice:()=>warnings++});
  timer.edited();advance(3000);assert.equal(posts,0);
  setEnabled(user,true);
  assert.ok(enabled({...user,view:'another'}));
  for(const change of [{subject:'two'},{host:'other'},{issuer:'elsewhere'}])
    assert.equal(enabled({...user,...change}),false);
  assert.equal(preferenceKey(null),undefined);
  timer.edited();advance(1500);timer.edited();advance(1999);assert.equal(posts,0);
  advance(1);advance(10000);assert.equal(posts,1);
  timer.edited();timer.cancel();advance(2200);
  timer.edited();page=draft();advance(2200);
  timer.edited();who={...user,subject:'two'};advance(2200);who=user;
  timer.edited();page.m.pending={};advance(2200);
  page=draft();timer.edited();page.latest={};advance(2200);
  page=draft();page.m.ops=Array(65).fill({});timer.edited();advance(2200);
  assert.equal(warnings,1);assert.equal(posts,1);
  page=draft();hold=true;timer.edited();advance(2000);assert.equal(posts,1);
  hold=false;advance(350);assert.equal(posts,2);
  timer.edited();setEnabled(user,false);advance(2500);assert.equal(posts,2);
});

test('AUTH-12 / RENDER-12 a managed login cannot inherit a previous account preference',t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  const data=new Map();
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)
  }});
  t.after(()=>saved?Object.defineProperty(globalThis,'sessionStorage',saved):delete globalThis.sessionStorage);
  const first={managedKey:'login-a'}, next={managedKey:'login-b'};
  setEnabled(first,true);
  assert.equal(enabled({...first}),true);
  assert.equal(enabled(next),false);
  assert.notEqual(preferenceKey(first),preferenceKey(user));
  setEnabled(first,false);
  assert.equal(data.size,0);
});
