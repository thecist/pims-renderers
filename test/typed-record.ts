import type {ValueOf,ActionInputs} from '../table/schema-types.js';
import {record,prepareRun} from '../table/records.js';

const duration={type:'object',properties:{milliseconds:{type:'integer'}},
  additionalProperties:false,required:['milliseconds']} as const;
const args={minutes:{type:'integer',minimum:1,maximum:60}} as const;
type Time=ValueOf<typeof duration>;
type LogTime=ActionInputs<typeof args>;
const row={id:'r',values:{time:{milliseconds:900000}}};
const table={fields:[{id:'time',name:'Time',valueSchema:duration,typeRef:{settings:{}}}]};
const cell=record<{time:Time}>(table,row).field('time');
const minutes:number=(cell.value()?.milliseconds??0)/60000;
const display:string=cell.display(v=>String(v.milliseconds/60000)+'m');
prepareRun<LogTime>({id:'registration'},{minutes});
// @ts-expect-error A label isn't a typed input.
prepareRun<LogTime>({id:'registration'},{minutes:display});
// @ts-expect-error A snapshot cannot select an undeclared field by name.
record<{time:Time}>(table,row).field('other');
// @ts-expect-error Missing type information requires narrowing.
const unchecked:number=record<Record<string,unknown>>(table,row).field('time').value().milliseconds;
