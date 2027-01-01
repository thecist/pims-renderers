import test from 'node:test';
import assert from 'node:assert/strict';
import {record,viewRows,fieldSources,prepareRun} from '../table/records.js';
import {position} from '../table/positions.js';
import {readFile} from 'node:fs/promises';

const schema={type:'object',properties:{milliseconds:{type:'integer'},billable:{type:'boolean'},
  details:{type:'object',properties:{currency:{type:'string'}}}}};
const field={id:'f',name:'Time',typeRef:{settings:{max:5},pin:{id:'new-release'}},valueSchema:schema};
const value={milliseconds:900000,billable:false,details:{currency:'USD'}};

test('RENDER-13 existing renderer presents an unfamiliar type using only schema and authorized data',async()=>{
  const cell=record({fields:[field]},{id:'r',values:{f:value}}).field('f');
  assert.deepEqual(cell.value(),value);
  assert.equal(cell.display(v=>v.milliseconds/60000+'m'),'15m');
  assert.deepEqual(cell.settings(),{max:5});
  const copy=cell.value();copy.billable=true;
  assert.equal(cell.value().billable,false);
  assert.deepEqual(viewRows(schema,cell.value()),[
    ['milliseconds','900000'],['billable','false'],['details.currency','USD']]);
  assert.deepEqual(viewRows(schema,{...value,unlisted:0}).at(-1),['unlisted','0']);
  assert.deepEqual(viewRows(schema,undefined),[['Value','Empty']]);
  assert.deepEqual(viewRows({},null),[['Value','null']]);
  assert.equal(record({fields:[field]},{values:{}}).field('f').present,false);
  assert.throws(()=>record({fields:[field]},{values:{}}).field('missing'));
  const app=await readFile(new URL('../table/app.js',import.meta.url),'utf8');
  assert.match(app,/readOnlyForm\(/);
});

test('ACTION-02/05 offer compatible paths and send exactly the public inputs with stable retry ID',async()=>{
  const sources=fieldSources([field],{type:'integer'});
  assert.deepEqual(sources.map(s=>s.path),[['milliseconds']]);
  const run=prepareRun({id:'reg'},{record:'Monday',minutes:5}),calls=[];
  const api=(...args)=>calls.push(structuredClone(args));
  await run(api);await run(api);
  assert.deepEqual(calls[0],calls[1]);
  const [path,method,body]=calls[0];
  assert.equal(path,'/v1/registrations/reg/run');
  assert.equal(method,'POST');
  assert.deepEqual(Object.keys(body).sort(),['inputs','invocationId']);
  assert.deepEqual(body.inputs,{record:'Monday',minutes:5});
});
test('SIGNAL-02 normalized pointer frame excludes text, unrelated identity and screen origin',()=>{
  const bounds={left:20,top:20,width:200,height:100};
  assert.deepEqual(position({clientX:40,clientY:70,target:{value:'private'}},bounds,3),
    {kind:'pointer',version:3,x:0.1,y:0.5});
  assert.equal(position({clientX:300,clientY:70},bounds,3),null);
});
