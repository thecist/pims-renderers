// Each object is a snapshot of one authorized row. A draft lives in a separate
// control. Formatting is one-way and never substitutes for a typed operation.
export function record(table,row){
  const fields=new Map(table.fields.map(f=>[f.id,f]));
  return {id:row.id,field(id){
    const field=fields.get(id);
    if(!field)throw Error('Unknown field.');
    const present=Object.hasOwn(row.values,id);
    const raw=present?structuredClone(row.values[id]):undefined;
    const value=()=>structuredClone(raw);
    return {id,present,value,
      settings:()=>structuredClone(field.typeRef.settings),
      display:(format=plain)=>present?format(value()):'Empty',
      schema:()=>structuredClone(field.valueSchema)
    };
  }};
}
const plain=value=>typeof value==='string'?value:JSON.stringify(value)??'Empty';
export function viewRows(schema,value){
  const rows=[];
  function visit(s,v,key,depth){
    const label=key||'Value';
    if(v===null || typeof v!=='object' || depth>=6 || !Object.keys(v).length){
      rows.push([label,plain(v)]);return;
    }
    const names=Array.isArray(v)?Object.keys(v):
      new Set([...Object.keys(s?.properties??{}),...Object.keys(v)]);
    for(const k of names)if(Object.hasOwn(v,k)){
      if(rows.length>=100){rows.push([label,'More values in JSON']);return;}
      visit(Array.isArray(v)?s?.items:s?.properties?.[k],v[k],key?key+'.'+k:k,depth+1);
    }
  }
  visit(schema,value,'',0);
  return rows;
}

export function fieldSources(fields,input){
  const sources=[];
  function walk(field,s,path){
    if(!s || path.length>5)return;
    if(s.type===input.type || s.type==='integer' && input.type==='number')
      sources.push({fieldId:field.id,path,label:[field.name,...path].join('.')});
    if(s.type==='object')for(const [k,sub] of Object.entries(s.properties??{})){
      if(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(k))walk(field,sub,[...path,k]);
    }
  }
  for(const f of fields)walk(f,f.valueSchema,[]);
  return sources;
}

export function prepareRun(registration,inputs){
  const path='/v1/registrations/'+encodeURIComponent(registration.id)+'/run';
  const body={invocationId:crypto.randomUUID(),inputs:structuredClone(inputs)};
  return api=>api(path,'POST',structuredClone(body));
}
