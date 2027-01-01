export type Schema = { type?: string; properties?: Record<string,Schema>; [key:string]:unknown };
export type Field = {id:string; name:string; valueSchema?:Schema; typeRef:{settings:unknown}};
export type Cell<T> = {id:string; present:boolean; value():T | undefined; display(format?:(value:T)=>string):string;
  settings():unknown; schema():Schema|undefined};
export function record<T extends object=Record<string,unknown>>(table:{fields:Field[]},row:{id:string;values:Partial<T>}):
  {id:string;field<K extends keyof T & string>(id:K):Cell<T[K]>};
export function viewRows(schema:Schema|undefined,value:unknown):[string,string][];
export function fieldSources(fields:Field[],input:Schema):{fieldId:string;path:string[];label:string}[];
export interface Receipt {invocationId:string;accepted:true}
export function prepareRun<T extends object>(registration:{id:string},inputs:T):
  (api:(path:string,method:'POST',body:{invocationId:string;inputs:T})=>Promise<Receipt>)=>Promise<Receipt>;
