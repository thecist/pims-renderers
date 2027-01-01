import {node} from './controls.js';
import {inputControl} from './forms.js';

function label(text,input){
  const el=node('label',text);
  el.append(input);
  return el;
}
function select(options){
  const el=node('select');
  for(const [id,name] of options)el.add(new Option(name,id));
  return el;
}
function section(title){
  const el=node('details');
  el.append(node('summary',title));
  return el;
}
const controls=()=>node('form',undefined,'action-controls');
function textInput(maxLength){
  const el=node('input');
  el.required=true;
  el.maxLength=maxLength;
  return el;
}

function configure(root,methods,{api,action,approve,reload}){
  const box=section('Configure delivery');
  box.append(node('p','Register named destinations here. Set the URLs and signing keys in the external worker.'));
  const register=controls(),name=textInput(160),description=textInput(512),labels=textInput(2048);
  labels.placeholder='Office, Lab';
  register.append(label('Webhook name',name),label('What it delivers and where',description),
    label('Destination names, separated by commas',labels),node('button','Register method'));
  box.append(register);
  action(register,'submit',async()=>{
    const values=labels.value.split(',').map(value=>value.trim());
    if(values.length>32 || new Set(values).size!==values.length ||
      values.some(value=>!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/.test(value)))
      throw Error('Use up to 32 distinct destination names. Start each with a letter or number and use up to 64 letters, numbers, spaces, underscores, dots or hyphens.');
    await api(root+'/delivery-methods','POST',{name:name.value.trim(),description:description.value.trim(),
      schema:{type:'object',required:['endpoint'],properties:{endpoint:{type:'string',enum:values}},additionalProperties:false}});
    await reload('Delivery method registered. Authorize its worker separately.');
  });
  if(!methods.length)return box;
  const form=controls(),subject=textInput(255);
  const pick=select(methods.map(m=>[m.id,m.name+' · '+(m.active?'Authorized':'Awaiting authorization')]));
  const details=node('p');
  pick.onchange=()=>{
    const method=methods.find(m=>m.id===pick.value);
    details.textContent='Method ID · '+method.id+' · '+(method.description??'');
  };
  pick.onchange();
  form.append(label('Delivery method',pick),details,label('Worker’s provider subject',subject),
    node('p','A separate worker identity can deliver assigned references for this method until revoked. Review and sign the grant in the approval app. Revoke it in Sharing.'),
    node('button','Review worker grant'));
  action(form,'submit',()=>approve({action:'grant',grants:[{subject:subject.value.trim(),
    permission:'deliver:method:'+pick.value,effect:'allow',expiresAt:null}]}));
  box.append(form);
  return box;
}

export function deliveryPanel(container,table,tools){
  const {api,action,reload}=tools;
  const {methods,subscriptions}=table.delivery;
  const root='/v1/tables/'+table.id;
  const available=methods.filter(m=>m.active);
  if(table.delivery.canSubscribe!==false && (available.length || subscriptions.length)){
    const box=section('Subscribe to changes · '+subscriptions.length+' saved');
    box.append(node('p','Each notification identifies a committed cell and its version. Subscriptions continue after sign-out while you have access.'));
    if(available.length){
      const form=controls(),pick=select(available.map(m=>[m.id,m.name]));
      const field=select([['','All fields'],...table.fields.map(f=>[f.id,f.name])]);
      const description=node('p'),settings=node('div');
      let control;
      pick.onchange=()=>{
        const method=available.find(m=>m.id===pick.value);
        description.textContent=[method.description,method.standard].filter(Boolean).join(' · ');
        control=inputControl('Destination',method.schema);
        settings.replaceChildren(control.el);
      };
      pick.onchange();
      form.append(label('Delivery method',pick),label('Committed changes',field),description,settings,
        node('button','Subscribe'));
      action(form,'submit',async()=>{
        await api(root+'/subscriptions','POST',{methodId:pick.value,...(field.value?{fieldId:field.value}:{}),
          destination:control.read()});
        await reload('Subscription saved.');
      });
      box.append(form);
    }
    for(const item of subscriptions){
      const method=available.find(m=>m.id===item.methodId);
      const field=item.fieldId?table.fields.find(f=>f.id===item.fieldId)?.name??item.fieldId:'All fields';
      const line=node('p',[method?.name??'Method unavailable',field,
        ...Object.entries(item.destination).map(([name,value])=>name+' · '+value)].join(' / '));
      const cancel=node('button','Unsubscribe','quiet');
      cancel.type='button';
      cancel.setAttribute('aria-label','Unsubscribe from '+line.textContent);
      action(cancel,'click',async()=>{
        await api(root+'/subscriptions/'+item.id+'/cancel','POST',{});
        await reload('Subscription cancelled.');
      });
      line.append(cancel);
      box.append(line);
    }
    container.append(box);
  }
  if(table.access==='owner' && table.delivery.canRegister!==false)container.append(configure(root,methods,tools));
}
