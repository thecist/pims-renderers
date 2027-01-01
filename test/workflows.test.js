import test from 'node:test';
import assert from 'node:assert/strict';
import {runPanel,ownerPanel,workflowOptions} from '../table/actions.js';
import {readOnlyForm} from '../table/forms.js';
import {record} from '../table/records.js';
import {createServer} from '../table/server.js';
import {detect} from '../common/client.js';
import {deliveryPanel} from '../table/delivery.js';
import {ownerTools} from '../table/actions.js';
import {cellPanel,hasPendingWork} from '../table/cells.js';
import {loginGuard} from '../common/session.js';

test('AUTH-12 restricted owner can open a table without workspace discovery',async()=>{
  const calls=[];
  const api=async path=>{
    calls.push(path);
    if(path==='/v1/tables/a/grants')return {grants:[{id:'direct'}]};
    throw Object.assign(Error('no workspace'),{status:403});
  };
  const features={canManage:true,canConfigure:true,workspace:false};
  const result=await ownerTools(api,'/v1/tables/a',features);
  assert.deepEqual(calls,['/v1/tables/a/grants']);
  assert.deepEqual(result,{grants:[{id:'direct'}],groups:[],inherited:[]});
  assert.deepEqual(await ownerTools(api,'/v1/tables/a',{}),{grants:[],groups:[],inherited:[]});
  assert.equal(calls.length,1);
});

test('REVIEW-03 AUTH-11 draft detection is independent of painted tables',()=>{
  const panel=cellPanel({replaceChildren(){}},{});
  assert.equal(panel.hasDraft(),false);
  for(const draft of [{draft:{dirty:true}},{queued:{}},{operation:{input:'letter'}}])
    assert.equal(hasPendingWork(draft),true);
  assert.equal(hasPendingWork({draft:{dirty:false}}),false);
});

test('AUTH-02 AUTH-11 downloads survive a bearer change only within the same login',()=>{
  const valid=loginGuard();
  const old=valid.capture();
  assert.equal(old(),true);
  valid.end();
  assert.equal(old(),false);
  assert.equal(valid.capture()(),true);
});

class Element{
  children=[];value='';textContent='';hidden=false;
  constructor(tag){this.tag=tag;}
  append(...nodes){this.children.push(...nodes);}
  setAttribute(){}
  get valueAsNumber(){return Number(this.value);}
  checkValidity(){return !this.required || this.value!=='';}
  add(option){if(!this.children.length)this.value=option.value;this.append(option);}
  get options(){return this.children;}
  replaceChildren(...nodes){this.children=nodes;this.textContent='';}
  find(tag){return [this,...this.children.flatMap(c=>c.find?.(tag)??[])].filter(n=>n.tag===tag);}
}
const tools={action(node,kind,fn){node[kind]=fn;}};
function dom(t){
  globalThis.document={createElement:tag=>new Element(tag)};
  globalThis.Option=class{constructor(text,value){this.textContent=text;this.value=value;}};
  t.after(()=>{delete globalThis.document;delete globalThis.Option;});
  return new Element('div');
}

test('EVENT-02/03 DELIVERY-02 subscribers choose unfamiliar method inputs and only cancel their own subscriptions',async t=>{
  const panel=dom(t),calls=[];
  const table={id:'t',access:'read',fields:[{id:'f',name:'Count'}],
    delivery:{methods:[{id:'m',name:'Office display',description:'Paired screen',active:true,
      schema:{type:'object',required:['device'],properties:{device:{type:'string',enum:['Lobby','Lab']}}}}],
      subscriptions:[{id:'s',methodId:'m',destination:{device:'Lobby'}}]}};
  deliveryPanel(panel,table,{...tools,api:async(...args)=>calls.push(args),reload:()=>{}});
  assert.equal(panel.find('form').length,1);
  assert.equal(panel.find('input').length,0);
  const form=panel.find('form')[0];
  const [method,field,device]=form.find('select');
  assert.equal(method.value,'m');
  field.value='f';device.value='Lab';
  await form.submit();
  await panel.find('button').find(b=>b.textContent==='Unsubscribe').click();
  assert.deepEqual(calls,[
    ['/v1/tables/t/subscriptions','POST',{methodId:'m',fieldId:'f',destination:{device:'Lab'}}],
    ['/v1/tables/t/subscriptions/s/cancel','POST',{}]
  ]);
});

test('DELIVERY-03 owner registration and signed worker approval are separate steps',async t=>{
  const panel=dom(t),calls=[],grants=[];
  const table={id:'t',access:'owner',fields:[],delivery:{methods:[{id:'m',name:'Events',active:false}],subscriptions:[]}};
  deliveryPanel(panel,table,{...tools,api:async(...args)=>calls.push(args),reload:()=>{},approve:g=>grants.push(g)});
  const [register,authorize]=panel.find('form');
  const [name,description,labels]=register.find('input');
  name.value='Webhook';description.value='Signed HTTPS';labels.value='Office, Lab';
  await register.submit();
  assert.deepEqual(calls,[['/v1/tables/t/delivery-methods','POST',{name:'Webhook',description:'Signed HTTPS',
    schema:{type:'object',required:['endpoint'],properties:{endpoint:{type:'string',enum:['Office','Lab']}},additionalProperties:false}}]]);
  assert.equal(grants.length,0);
  authorize.find('input')[0].value='relay';
  await authorize.submit();
  assert.deepEqual(grants,[{action:'grant',grants:[{subject:'relay',permission:'deliver:method:m',effect:'allow',expiresAt:null}]}]);
});

test('RENDER-13 later type shows structured saved values without an editor or executable markup',t=>{
  const schema={type:'object',properties:{milliseconds:{type:'integer'},billable:{type:'boolean'}}};
  const table={fields:[{id:'f',valueSchema:schema}]};
  dom(t);
  const el=readOnlyForm(record(table,{values:{f:{milliseconds:900000,billable:false,note:'<script>alert()</script>'}}}).field('f'));
  assert.deepEqual(el.find('dd').map(n=>n.textContent),['900000','false','<script>alert()</script>']);
  assert.equal(el.find('input').length,0);
  assert.equal(el.find('button').length,0);
});

test('ACTION-01/02/05 JSON Forms caller inputs and explicit retry keep protected parameters out',async t=>{
  const panel=dom(t),calls=[];
  runPanel(panel,[{id:'abc',name:'Log time',inputSchema:{properties:{minutes:{type:'integer'},
    record:{type:'string',enum:['Review']}}}}],{...tools,api:async(...call)=>{
    calls.push(call);if(calls.length===1)throw Error('disconnected');
    return {invocationId:call[2].invocationId,accepted:true};
  }});
  panel.find('input')[0].value='12';
  panel.find('select')[1].value='Review';
  const form=panel.find('form')[0];
  await form.submit();
  assert.equal(panel.find('fieldset')[0].disabled,true);
  await form.submit();
  assert.deepEqual(calls[0],calls[1]);
  assert.deepEqual(calls[0][2].inputs,{minutes:12,record:'Review'});
  assert.match(panel.find('p')[0].textContent,/Accepted/);
  assert.doesNotMatch(panel.find('p')[0].textContent,/Field approval rules|automatic|manual/i);
});

test('ACTION-07 Console hides overrides for an older registration contract',async t=>{
  const paths={'/v1/tables':{},'/v1/registrations':{get:{}},'/v1/registrations/{registrationId}/run':{post:{}},
    '/v1/tables/{tableId}/registrations':{post:{requestBody:{content:{'application/json':{
      schema:{oneOf:[{properties:{rowId:{}}},{properties:{records:{}}}]}
    }}}}}};
  const features={actionApproval:true};
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({paths})}));
  await detect('http://127.0.0.1',features);
  assert.equal(features.actions,true);
  assert.equal(features.actionApproval,false);
  const panel=dom(t),requests=[];
  const table={id:'t',fields:[{id:'f',name:'Time'}]};
  const pkg={name:'Original',version:'1',inputs:{}};
  ownerPanel(panel,table,[{id:'r'}],{packages:[{id:'p',package:pkg,digest:'sha256:00000000'}],
    registrations:[],actionApproval:features.actionApproval},{...tools,api:async(...args)=>requests.push(args),reload:()=>{}});
  const form=panel.find('form')[1];
  assert.equal(form.find('select').length,3);
  const [,target,row]=form.find('select');
  target.value='f';row.value='r';
  form.find('input')[0].value='Original';
  await form.submit();
  assert.equal('approval' in requests[0][2],false);
});

test('ACTION-02/03/07 visual owner binding creates a concrete target. New workflow choices start unchecked',async t=>{
  const panel=dom(t),requests=[];
  const table={id:'t',fields:[{id:'f',name:'Time',valueSchema:{type:'object',properties:{milliseconds:{type:'integer'}}}}]};
  const pkg={name:'Log',version:'1',inputs:{minutes:{type:'integer'}}};
  ownerPanel(panel,table,[{id:'r'}],{packages:[{id:'p',package:pkg,digest:'sha256:00000000'}],
    registrations:[],actionApproval:true},{...tools,api:async(...args)=>requests.push(args),reload:()=>{}});
  const form=panel.find('form')[1];
  const [,target,row,mode]=form.find('select');
  target.value='f';row.value='r';row.onchange();
  form.find('input')[0].value='Timer';
  mode.value='fixed';mode.onchange();
  form.find('input')[1].value='25';
  await form.submit();
  assert.deepEqual(requests[0][2],{packageId:'p',name:'Timer',rowId:'r',fieldId:'f',
    bindings:{minutes:{source:'fixed',value:25}}});
  mode.value='record';mode.onchange();
  await form.submit();
  assert.deepEqual(requests[1][2].bindings.minutes,{source:'record',fieldId:'f',path:['milliseconds']});
  const policy=form.find('select').at(-1);
  assert.equal(policy.value,'field');
  const checks=form.find('input').filter(el=>el.type==='checkbox');
  assert.deepEqual(checks.map(c=>c.value),['Apply','Partial','Return']);
  assert.ok(checks.every(c=>!c.checked && c.disabled));
  policy.value='registration';policy.onchange();
  assert.ok(checks.every(c=>!c.checked && !c.disabled));
  await form.submit();
  assert.deepEqual(requests[2][2].approval,{automatic:[]});
  checks[0].checked=checks[2].checked=true;
  await form.submit();
  assert.deepEqual(requests[3][2].approval,{automatic:['Apply','Return']});
  policy.value='field';policy.onchange();
  await form.submit();
  assert.equal('approval' in requests[4][2],false);
  assert.ok(checks.every(c=>!c.checked && c.disabled));
  workflowOptions([{name:'Timer',id:'one'},{name:'Timesheet',id:'two'}],new Element('select'),panel);
  assert.deepEqual(panel.find('input').map(n=>n.value),['read:view','write:view','run:action:one','run:action:two']);
  assert.ok(panel.find('input').every(n=>!n.checked));
});

test('Console serves the JSON Forms bundle and new modules from the same origin',async t=>{
  const server=createServer();
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(()=>server.close());
  for(const path of ['layout','records','actions','forms','positions','delivery']){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/'+path+'.js');
    assert.equal(response.status,200,path);
    const js=await response.text();
    assert.ok(js.length>300 && !js.includes("from '@jsonforms/core'"));
  }
});
