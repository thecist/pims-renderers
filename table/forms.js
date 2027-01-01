import {Generate} from './layout.js';
import {node} from './controls.js';
import {viewRows} from './records.js';

// JSON Forms generates layout only. Give it local property slots, never
// remote references or code from a type. PIMS owns interpretation and validation.
export function layout(entries){
  if(!entries.length)return [];
  const properties=Object.fromEntries(entries.map(([_,s],i)=>['p'+i,
    {type:['boolean','integer','number','string'].includes(s?.type)?s.type:'string'}]));
  const ui=Generate.uiSchema({type:'object',properties});
  return ui.elements.map(({scope})=>entries[Number(scope.split('/').at(-1).slice(1))]);
}

export function readOnlyForm(cell){
  const form=node('div',undefined,'typed-preview'),list=node('dl');
  const data=cell.value(),rows=viewRows(cell.schema(),data);
  for(const [key,text] of layout(rows)){
    list.append(node('dt',key),node('dd',text===''?'""':text));
  }
  form.append(list,node('small','Read only'));
  if(data!==undefined && typeof data==='object' && data!==null){
    const raw=node('details');
    raw.append(node('summary','Saved JSON'),node('pre',JSON.stringify(data,null,2)));
    form.append(raw);
  }
  return form;
}

export function inputControl(name,schema){
  if(schema.type==='object'){
    const el=node('fieldset');
    el.append(node('legend',name));
    const inputs=layout(Object.entries(schema.properties)).map(([key,s])=>{
      const child=inputControl(key,s);
      el.append(child.el);
      return [key,child];
    });
    return {el,read:()=>Object.fromEntries(inputs.map(([key,child])=>[key,child.read()]))};
  }
  const el=node('label',name);
  const numeric=['number','integer'].includes(schema.type);
  const input=node(schema.enum?'select':'input');
  if(schema.enum){
    input.add(new Option('Choose an option',''));
    for(const value of schema.enum)input.add(new Option(value,value));
  }else if(schema.type==='boolean'){
    input.type='checkbox';
  }else if(numeric){
    input.type='number';
    input.step=schema.type==='integer'?'1':'any';
    if(schema.minimum!==undefined)input.min=schema.minimum;
    if(schema.maximum!==undefined)input.max=schema.maximum;
    input.placeholder=[schema.minimum??'',schema.maximum??''].join(' – ');
  }else input.type='text';
  input.required=numeric || !!schema.enum || schema.minLength>0;
  el.append(input);
  return {el,read(){
    if(!input.checkValidity())throw Error('Check '+name+'.');
    return numeric?input.valueAsNumber:schema.type==='boolean'?input.checked:input.value;
  }};
}
