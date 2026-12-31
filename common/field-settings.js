// Shared by Pages and Console. The server checks both the current identity
// and the complete original binding. No type or release picker here.
function node(tag,text,cls) {
  const x=document.createElement(tag);
  if (text!==undefined) x.textContent=text;
  if (cls) x.className=cls;
  return x;
}
const policies=[
  ['manual','Always require review'],
  ['automatic','Auto-approve complete changes'],
  ['allowPartial','Auto-approve complete and partial changes'],
  ['Return','Automatically return only'],
  ['Partial','Auto-approve partial changes only'],
  ['Apply,Return','Auto-approve complete changes and returns'],
  ['Partial,Return','Auto-approve partial changes and returns'],
  ['Apply,Partial,Return','Auto-approve all selected resolutions']
];
const asOption = p=>{
  if(typeof p==='string') return p;
  const list=['Apply','Partial','Return'].filter(k=>p.automatic.includes(k)).join(',');
  return ({'':'manual',Apply:'automatic','Apply,Partial':'allowPartial'})[list] ?? list;
};

// Another renderer may have saved a new policy since this page was opened.
export async function currentField(api,table,field) {
  const latest=await api('/v1/tables/'+encodeURIComponent(table.id));
  const current=latest.fields.find(f=>f.id===field.id);
  if(latest.access!=='owner' || latest.id!==table.id || !current)
    throw Error('This field is unavailable. Reopen the table.');
  return current;
}

export function settingsForm({table,field,release,onSave,onCancel}) {
  if(table.access!=='owner'||!release) throw Error('Field settings unavailable.');
  const expected=structuredClone(field.typeRef), initial=expected.settings;
  const form=node('form',undefined,'settings-form');
  const hint=node('p',table.name+' / '+field.name+' · Changes affect every row in this field.','settings-hint');
  const select=node('select');
  select.name='approval';
  const chosen=asOption(expected.approval);
  const list=['pims.resolutions.v1','pims.resolutions.v2'].includes(release.mergeFormat);
  for(const [value,text] of policies) {
    if(!list && !['manual','automatic','allowPartial',chosen].includes(value)) continue;
    select.add(new Option(text,value));
  }
  select.value=chosen;
  const label=node('label','Approval');
  label.append(select);
  const advanced=node('details');
  advanced.append(node('summary','More settings'));
  const feedback=node('p',undefined,'settings-error');
  feedback.setAttribute('role','alert');
  const buttons=node('div',undefined,'settings-actions');
  const cancel=node('button','Cancel','secondary'), save=node('button','Save settings','primary');
  cancel.type='button';
  cancel.onclick=onCancel;
  save.type='submit';
  buttons.append(cancel,save);
  const controls=node('fieldset');
  controls.append(hint,label,node('p','Applies to future submissions. Pending proposals still need a decision.','settings-hint'),advanced);
  form.append(controls,feedback,buttons);

  const edits=[];
  function option(key,title,kind,defaultValue,options) {
    const input=node(options?'select':kind==='list'?'textarea':'input');
    const base=initial[key] ?? defaultValue;
    input.name=key;
    if(options) for (const [value,text] of options) input.add(new Option(text,value));
    else if(kind!=='list') input.type=kind;
    if(kind==='checkbox') input.checked=!!base;
    else if(kind==='list') {input.rows=4;input.value=(base||[]).join('\n');}
    else {
      if(kind==='number'){
        input.min='0';input.step='1';input.max=String(Number.MAX_SAFE_INTEGER);
        input.placeholder=defaultValue===undefined?'No limit':String(defaultValue);
      }
      input.value=String(base??'');
    }
    const line=node('label',title);
    if(kind==='checkbox'){line.className='settings-toggle';line.prepend(input);}
    else line.append(input);
    advanced.append(line);
    const read=()=>kind==='checkbox'?input.checked:input.value;
    const before=read();
    edits.push(settings=>{
      if(read()===before)return;
      if(kind==='number') {
        if(input.value==='')delete settings[key];
        else settings[key]=input.valueAsNumber;
      } else if(kind==='list') settings[key]=input.value.split(/\r?\n/).filter(s=>s.length);
      else settings[key]=read();
    });
    return input;
  }
  const required=node('input');
  required.type='checkbox';
  required.name='required';
  required.checked=expected.required;
  const requiredLabel=node('label','Require a value in every row','settings-toggle');
  requiredLabel.prepend(required);
  advanced.append(requiredLabel);
  const text=release.name==='string';
  option('autoResolveConflicts','Resolve conflicts automatically','checkbox',!text);
  if(text) {
    const unit=release.inputUnit==='grapheme'?'visible characters':'code points';
    option('minLength','Minimum '+unit,'number',0);
    option('maxLength','Maximum '+unit,'number',65536);
    option('allowNewlines','Allow line breaks','checkbox',true);
    if (release.inputUnit!=='grapheme') {
      option('useGraphemeClusters','Keep joined characters together','checkbox',false);
    }
  } else if(release.name==='milliseconds'){
    option('maxMilliseconds','Maximum milliseconds','number');
    option('strategy','Edits from an older version','select','requireLatestVersion',[
      ['requireLatestVersion','Require a fresh revision'],['latestSubmission','Use the submitted target']]);
  } else if(release.name==='duration') option('maxSeconds','Maximum seconds','number');
  else if(release.name==='tag-set'){
    option('maxTags','Maximum tags','number');
    option('atomic','Keep tag changes together','checkbox',false);
    const restrict=node('input');
    restrict.type='checkbox';restrict.checked=initial.allowedTags!==undefined;
    const restrictLabel=node('label','Limit available tags','settings-toggle');
    restrictLabel.prepend(restrict);
    advanced.append(restrictLabel);
    const tags=option('allowedTags','Allowed tags, one per line','list');
    restrict.onchange=()=>{tags.parentElement.hidden=!restrict.checked;};
    restrict.onchange();
    edits.push(settings=>{
      if(!restrict.checked)delete settings.allowedTags;
      else if(!settings.allowedTags)settings.allowedTags=[];
    });
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const settings=structuredClone(initial);
    for(const edit of edits) edit(settings);
    const approval=chosen===select.value?expected.approval:
      /^[A-Z]/.test(select.value)?{automatic:select.value.split(',')}:select.value;
    controls.disabled=save.disabled=cancel.disabled=true;
    feedback.textContent='';
    save.textContent='Saving…';
    try {await onSave({expected,required:required.checked,approval,settings});}
    catch(error){feedback.textContent=error.message;}
    finally {controls.disabled=save.disabled=cancel.disabled=false;save.textContent='Save settings';}
  };
  return form;
}

export const settingsPath=(table,field)=>'/v1/tables/'+encodeURIComponent(table.id)+'/fields/'+encodeURIComponent(field.id)+'/settings';
export const reviewPath=table=>'/v1/tables/'+encodeURIComponent(table.id)+'/review';
export const reviewLabel=({pending,total})=>pending?pending+' pending':total+' proposal'+(total===1?'':'s');
