import {node} from './controls.js';
import {fieldSources,prepareRun} from './records.js';
import {inputControl,layout} from './forms.js';

// An owner can be restricted to one resource. The table discovery response
// indicates whether the current bearer can also access the whole workspace.
export async function ownerTools(api,base,features){
  const result={grants:[],inherited:[],groups:[]};
  if(features.canManage){
    result.grants=(await api(base+'/grants')).grants;
    if(features.workspace){
      const [rules,directory]=await Promise.all([api('/v1/workspace/grants'),api('/v1/groups')]);
      result.inherited=rules.grants;
      result.groups=directory.groups;
    }
  }
  if(features.workspace && features.canConfigure){
    const [{packages},{registrations}]=await Promise.all([api('/v1/actions'),api(base+'/registrations')]);
    result.actions={packages,registrations,actionApproval:features.actionApproval};
  }
  return result;
}

function select(pairs){
  const el=node('select');
  for(const [id,label] of pairs)el.add(new Option(label,id));
  return el;
}
function label(name,el){
  const item=node('label',name);
  item.append(el);
  return item;
}
function block(title){
  const box=node('details');
  box.append(node('summary',title));
  return box;
}

export function runPanel(container,items,{api,action}){
  container.replaceChildren();
  container.hidden=!items.length;
  if(!items.length)return;
  const box=block('Run an action · '+items.length);
  const pick=select(items.map(i=>[i.id,i.name]));
  const form=node('form',undefined,'action-controls');
  const inputs=node('div',undefined,'action-controls'),submit=node('button','Run');
  const message=node('p');message.setAttribute('role','status');
  const reset=node('button','Start a new request','quiet');reset.type='button';reset.hidden=true;
  const fields=node('fieldset',undefined,'action-controls');
  fields.append(label('Action',pick),inputs);
  form.append(fields,submit,reset);
  box.append(form,message);
  container.append(box);
  let pending,read;
  function setup(){
    const registration=items.find(i=>i.id===pick.value);
    inputs.replaceChildren();
    const controls=layout(Object.entries(registration.inputSchema.properties)).map(([key,schema])=>{
      const input=inputControl(key,schema);
      inputs.append(input.el);
      return [key,input];
    });
    read=()=>prepareRun(registration,Object.fromEntries(controls.map(([k,c])=>[k,c.read()])));
    message.textContent='';
  }
  function fresh(){
    pending=null;
    submit.textContent='Run';
    fields.disabled=false;reset.hidden=true;
  }
  reset.onclick=()=>{fresh();message.textContent='Check the previous request before starting another.';};
  pick.onchange=setup;setup();
  action(form,'submit',async()=>{
    pending??=read();
    fields.disabled=true;reset.hidden=true;
    message.textContent='Submitting…';
    try{
      const result=await pending(api);
      message.textContent='Accepted · '+result.invocationId+' · This receipt confirms submission only.';
      fresh();
    }catch(error){
      if(error.status && error.status<500){fresh();message.textContent='Action unavailable or input refused.';}
      else{
        reset.hidden=false;submit.textContent='Retry same request';
        message.textContent='No confirmation received. Retry with the same request ID to avoid a second submission.';
      }
    }
  });
}

function binding(name,schema,fields){
  const el=node('fieldset',undefined,'action-controls');
  const sources=fieldSources(fields,schema);
  const modes=[['caller','Ask the caller'],['fixed','Fixed value']];
  if(sources.length)modes.push(['record','From the saved row']);
  const source=select(modes),slot=node('div');
  el.append(label(name+' · '+schema.type,source),slot);
  let read;
  source.onchange=()=>{
    slot.replaceChildren();
    if(source.value==='fixed'){
      const input=inputControl(name,schema);slot.append(input.el);
      read=()=>({source:'fixed',value:input.read()});
    }else if(source.value==='record'){
      const pick=select(sources.map((s,i)=>[String(i),s.label]));
      slot.append(label('Field or property',pick));
      read=()=>{
        const {fieldId,path}=sources[Number(pick.value)];
        return {source:'record',fieldId,path};
      };
    }else read=()=>({source:'caller'});
  };
  source.onchange();
  return {el,read:()=>read()};
}

function approvalControls(){
  const el=node('fieldset',undefined,'action-controls');
  const source=select([['field','Follow the field’s current rules'],['registration','Choose for this action']]);
  const choices=node('div',undefined,'approval-kinds');
  el.append(node('legend','Approval'),label('Approval rules',source),choices);
  choices.append(node('p','These choices replace the field’s rules for anyone who runs this action. Leave all unchecked to require review.'));
  const boxes=[['Apply','Apply the complete change'],['Partial','Apply the resolved part and return the rest'],
    ['Return','Return the proposal without changing the value']].map(([kind,description])=>{
    const box=node('input');box.type='checkbox';box.value=kind;
    const item=node('label');
    item.append(box,node('span','Automatic '+kind+' · '+description));
    choices.append(item);
    return box;
  });
  el.append(node('p','If the type selects no outcome, a reviewer must choose. An action may also request review.'));
  source.onchange=()=>{
    choices.hidden=source.value==='field';
    for(const box of boxes){
      box.disabled=choices.hidden;
      if(choices.hidden)box.checked=false;
    }
  };
  source.onchange();
  return {el,read:()=>source.value==='registration' ?
    {approval:{automatic:boxes.filter(box=>box.checked).map(box=>box.value)}} : {}};
}

export function ownerPanel(container,table,rows,{packages,registrations,actionApproval},{action,api,reload}){
  const box=block('Configure actions · '+registrations.length);
  container.append(box);
  box.append(node('p','Install a reviewed function, then register it as a named action. Choose who can run it under Sharing.'));
  const install=node('form',undefined,'action-controls'),file=node('input');
  file.type='file';file.accept='.json,application/json';file.required=true;
  const inspect=node('pre'),save=node('button','Install package');
  save.disabled=true;
  const confirm=node('input');confirm.type='checkbox';confirm.required=true;
  install.append(label('Action package',file),label('I reviewed this source',confirm),save);
  let definition;
  file.onchange=async()=>{
    const item=file.files[0];
    definition=null;confirm.checked=false;save.disabled=true;
    try{
      if(!item || item.size>32768)throw Error();
      const pkg=JSON.parse(await item.text());
      if(item!==file.files[0])return;
      definition=pkg;inspect.textContent=JSON.stringify(pkg,null,2);save.disabled=false;
    }catch{inspect.textContent='Select a valid JSON package up to 32 KiB.';}
  };
  action(install,'submit',async()=>{
    if(!definition || !confirm.checked)return;
    await api('/v1/actions','POST',definition);
    await reload('Package installed.');
  });
  box.append(install,inspect);
  for(const r of registrations){
    const detail=block(r.name);
    const pkg=packages.find(p=>p.id===r.packageId);
    const kinds=r.config.approval?.automatic;
    detail.append(node('p',!kinds?'Follows the field’s current approval rules.':
      kinds.length?'Automatic outcomes for this action · '+kinds.join(', '):'All submissions require review.'));
    detail.append(node('pre',JSON.stringify({id:r.id,package:pkg?.digest,...r.config},null,2)));
    box.append(detail);
  }
  if(!packages.length)return;
  if(!rows.length || !table.fields.length){
    box.append(node('p','Create a field and save a row to configure a target.'));return;
  }
  const form=node('form'),general=node('div',undefined,'action-controls');
  const pick=select(packages.map(p=>[p.id,p.package.name+' '+p.package.version+' · '+p.digest.slice(7,15)]));
  const name=node('input');name.required=true;name.maxLength=100;
  const target=select([['','Choose field'],...table.fields.map(f=>[f.id,f.name])]);
  const row=select([['','Choose row'],['choice','Caller chooses a label'],...rows.map((r,i)=>[r.id,'Row '+(i+1)+' · '+r.id.slice(0,8)])]);
  target.required=row.required=true;
  general.append(label('Package',pick),label('Registration name',name),label('Target field',target),label('Target row',row));
  const choices=node('div',undefined,'action-controls'),params=node('div'),description=block('Review operation and source');
  let controls,labels;
  function update(){
    params.replaceChildren();
    const pkg=packages.find(p=>p.id===pick.value).package;
    description.replaceChildren(node('summary','Review '+pkg.operation+' and source'),node('pre',JSON.stringify(pkg,null,2)));
    controls=layout(Object.entries(pkg.inputs)).map(([k,s])=>{
      const control=binding(k,s,table.fields);
      params.append(control.el);
      return [k,control];
    });
  }
  row.onchange=()=>{
    choices.replaceChildren();labels=[];
    if(row.value!=='choice')return;
    choices.append(node('p','Only named rows will be offered. Every runner can see these labels.'));
    labels=rows.map((r,i)=>{
      const input=node('input');input.maxLength=100;
      choices.append(label('Row '+(i+1)+' label',input));
      return {rowId:r.id,input};
    });
  };
  pick.onchange=update;update();
  const policy=actionApproval ? approvalControls() : null;
  form.append(general,description,choices,params);
  if(policy)form.append(policy.el);
  form.append(node('button','Register action'));
  box.append(form);
  action(form,'submit',async()=>{
    const selected=row.value==='choice'?
      {records:labels.filter(l=>l.input.value.trim()).map(l=>({rowId:l.rowId,label:l.input.value.trim()}))}:
      {rowId:row.value};
    if(!selected.rowId && !selected.records.length)throw Error('Name at least one record.');
    const bindings=Object.fromEntries(controls.map(([k,c])=>[k,c.read()]));
    await api('/v1/tables/'+table.id+'/registrations','POST',
      {packageId:pick.value,name:name.value.trim(),fieldId:target.value,...selected,bindings,...policy?.read()});
    await reload('Registered. Existing recipients keep their previous permissions.');
  });
}

export function workflowOptions(registrations,picker,panel){
  for(const option of [...picker.options])if(option.value==='workflow')option.remove();
  panel.replaceChildren();panel.hidden=true;
  if(!registrations.length)return;
  picker.add(new Option('Selected actions…','workflow'));
  panel.append(node('legend','Include only these permissions'));
  for(const [permission,title] of [['read:view','Read this view'],['write:view','Edit this view'],
    ...registrations.map(r=>['run:action:'+r.id,'Run '+r.name])]){
    const check=node('input');check.type='checkbox';check.value=permission;
    panel.append(label(title,check));
  }
}
