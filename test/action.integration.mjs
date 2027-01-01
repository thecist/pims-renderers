import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {prepareRun,record,viewRows} from '../table/records.js';
import {detect} from '../common/client.js';
import {editorFor} from '../table/editors.js';

const {PIMS_TEST_HOST:root,PIMS_TEST_DATABASE_URL:url,PIMS_TEST_STRING_TYPES:dir,PIMS_TEST_STRING_FINGERPRINT:fp}=process.env;
test('ACTION-01/02/05/07 EVENT-01/02/03 DELIVERY-03 RENDER-13 signed Duration, polling and push through review',
 {skip:!root||!url||!dir||!fp},async t=>{
  const load=path=>import(pathToFileURL(resolve(root,path)));
  const {isolatedStore,session,request,approvedSharing}=await load('test/support.js');
  const {loadTypes}=await load('host/types/registry.js');
  const {openLedger,consume,actionHook}=await load('worker/events.js');
  const {deliverOne}=await load('worker/webhook.js');
  const types=await loadTypes(dir,fp);
  const start=await isolatedStore(t),{app}=await start(randomUUID(),'owner',types);
  const features={};
  const original=globalThis.fetch;
  try{
    globalThis.fetch=async()=>({ok:true,json:async()=>(await app.inject({url:'/openapi.json'})).json()});
    assert.equal(await detect('http://127.0.0.1',features),true);
    assert.ok(features.actions && features.signals && features.actionApproval && features.delivery);
  }finally{globalThis.fetch=original;}
  const owner=await session(app,'owner','read:view write:view manage:grants run:action configure:action configure:delivery');
  const api=who=>(path,method='GET',body)=>request(app,method,path,who,body,
    method==='POST' && !path.endsWith('/run')?201:200);
  const admin=api(owner);
  const table=await admin('/v1/tables','POST',{name:'Timers'}),path='/v1/tables/'+table.id;
  const {id,version,digest,manifestDigest}=types.receipt.packages.find(p=>p.name==='duration');
  const field=await admin(path+'/fields','POST',{name:'Time',binding:{pin:{id,version,digest,manifestDigest},
    approval:'automatic',settings:{},required:false}});
  const row=async()=>admin(path+'/rows','POST',{values:{[field.id]:{milliseconds:900000}}});
  const source=await row(),target=await row();
  const pkg=JSON.parse(await readFile(resolve(root,'host/actions/log-time.json'),'utf8'));
  const saved=await admin('/v1/actions','POST',pkg);
  const reg=async(r,name)=>admin(path+'/registrations','POST',{packageId:saved.id,name,fieldId:field.id,rowId:r.id,
    bindings:{minutes:{source:'caller'}}});
  const chime=await reg(source,'Chime'),recordTime=await reg(target,'Record time');
  await approvedSharing(app,path,owner,{action:'grant',grants:[
    {subject:'runner',permission:'run:action:'+recordTime.id,effect:'allow',expiresAt:null},
    {subject:'watch',permission:'read:view',effect:'allow',expiresAt:null}]});
  const run=api(await session(app,'runner','run:action',table.id));
  const read=api(await session(app,'watch','read:view',table.id));
  const before=await read(path);
  assert.equal(editorFor(before.fields[0],[]),null);
  async function value(){
    const {rows}=await read(path+'/rows');
    const cell=record(before,rows.find(r=>r.id===target.id)).field(field.id);
    return viewRows(cell.schema(),cell.value());
  }
  assert.deepEqual(await value(),[['milliseconds','900000']]);
  const [visible]=(await run('/v1/registrations')).registrations;
  const result=await prepareRun(visible,{minutes:1})(run);
  assert.deepEqual(Object.keys(result).sort(),['accepted','invocationId']);
  assert.deepEqual(await value(),[['milliseconds','960000']]);
  const ledger=openLedger(':memory:','http://127.0.0.1',table.id,'record time');
  t.after(()=>ledger.close());
  await consume(ledger,read);
  await admin('/v1/registrations/'+chime.id+'/run','POST',{invocationId:randomUUID(),inputs:{minutes:1}});
  let drop=true;
  const hook=actionHook({rowId:source.id,fieldId:field.id,registrationId:visible.id,inputs:{minutes:2}},async(...args)=>{
    const receipt=await run(...args);
    if(drop){drop=false;throw Error('Acknowledgement lost');}
    return receipt;
  });
  const cursor=ledger.after();
  await assert.rejects(consume(ledger,read,hook),/Acknowledgement lost/);
  assert.equal(ledger.after(),cursor);
  await consume(ledger,read,hook);
  assert.equal(await consume(ledger,read,hook),0);
  assert.deepEqual(await value(),[['milliseconds','1080000']]);
  ledger.replay();
  await consume(ledger,read,hook);
  assert.deepEqual(await value(),[['milliseconds','1080000']]);
  assert.equal(ledger.count(),3);

  // A registration may opt into Apply on a manual field. A module can
  // still request review without changing that field or the other uses.
  await request(app,'PUT',path+'/fields/'+field.id+'/settings',owner,{
    expected:field.typeRef,required:false,settings:{},approval:'manual'
  });
  const cautious=JSON.parse(await readFile(resolve(root,'host/actions/review-time.json'),'utf8'));
  const reviewId=(await admin('/v1/actions','POST',cautious)).id;
  const review=await admin(path+'/registrations','POST',{packageId:reviewId,name:'Review long sessions',
    rowId:target.id,fieldId:field.id,bindings:{minutes:{source:'caller'}},approval:{automatic:['Apply']}});
  const method=await admin(path+'/delivery-methods','POST',{name:'Timesheet',description:'Signed references',
    schema:{type:'object',required:['endpoint'],additionalProperties:false,
      properties:{endpoint:{type:'string',enum:['Office']}}}});
  await approvedSharing(app,path,owner,{action:'grant',grants:[
    {subject:'relay',permission:'deliver:method:'+method.id,effect:'allow',expiresAt:null},
    {subject:'runner',permission:'run:action:'+review.id,effect:'allow',expiresAt:null}]});
  const subscriber=await session(app,'watch','read:view subscribe:view',table.id);
  await api(subscriber)(path+'/subscriptions','POST',{methodId:method.id,fieldId:field.id,destination:{endpoint:'Office'}});
  await request(app,'DELETE','/v1/session',subscriber,undefined,204);
  const relay=await session(app,'relay','deliver:job',table.id);
  const notices=[];
  const deliver=()=>deliverOne((path,body)=>request(app,'POST',path,relay,body),method.id,
    async job=>notices.push(job.event));
  assert.equal(await deliver(),'idle');
  const registered=(await run('/v1/registrations')).registrations.find(r=>r.id===review.id);
  assert.deepEqual(Object.keys(registered).sort(),['id','inputSchema','name']);
  await prepareRun(registered,{minutes:10})(run);
  assert.deepEqual(await value(),[['milliseconds','1680000']]);
  const privateReceipt=await prepareRun(registered,{minutes:45})(run);
  assert.deepEqual(Object.keys(privateReceipt).sort(),['accepted','invocationId']);
  assert.deepEqual(await value(),[['milliseconds','1680000']]);
  const after=await admin(path+'/rows/'+target.id+'/cells/'+field.id);
  const notice={type:'cell.changed',tableId:table.id,rowId:target.id,fieldId:field.id,version:after.version};
  assert.equal(await deliver(),'ack');
  assert.equal(await deliver(),'idle');
  assert.deepEqual(notices,[notice]);
  const pending=after.proposals.filter(p=>!p.decision && p.registration.id===review.id);
  assert.equal(pending.length,1);
  assert.equal((await admin(path)).fields[0].typeRef.approval,'manual');
  assert.equal(pending[0].submission.request.inputs[0].milliseconds,2700000);
  const exact=(await admin(path+'/grants')).grants.find(g=>g.permission==='run:action:'+review.id);
  await approvedSharing(app,path,owner,{action:'revoke',grantIds:[exact.id]});
  assert.ok(!(await run('/v1/registrations')).registrations.some(r=>r.id===review.id));
  await request(app,'POST',path+'/rows/'+target.id+'/cells/'+field.id+'/decisions',owner,{
    action:'approve',proposalId:pending[0].proposalId,revision:1,headVersion:after.version
  });
  assert.deepEqual(await value(),[['milliseconds','4380000']]);
  assert.equal(await deliver(),'ack');
  assert.equal(await deliver(),'idle');
  assert.deepEqual(notices,[notice,{...notice,version:notice.version+1}]);
  const archive=await admin('/v1/workspace/export');
  assert.ok(!JSON.stringify(archive).includes(method.id));
  const destination=await (await isolatedStore(t))(archive.workspace.id,'new-owner',types);
  const recipient=await session(destination.app,'new-owner','read:view write:view');
  await request(destination.app,'POST','/v1/workspace/import',recipient,archive,201);
  assert.deepEqual(await request(destination.app,'GET',path+'/delivery-methods',recipient),{methods:[]});
  assert.deepEqual(await request(destination.app,'GET','/v1/workspace/export',recipient),archive);
});
