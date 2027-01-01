import {lengthDisplay,showLength} from '../common/length.js';
import {stops} from '../common/graphemes.js';

export function requestError(status,body) {
  return Object.assign(Error(body?.error_description || 'The request failed ('+status+').'),
    {status,code:body?.error});
}

export function lengthHint(value,schema) {
  return lengthDisplay(value,schema).label;
}

// Position units belong to the matched text operation, independently of
// which measurement (if any) supplies the displayed length.
export function previewText(value,edit) {
  if (typeof value!=='string') return;
  if (edit.kind==='prepend') return edit.text+value;
  if (edit.kind==='append') return value+edit.text;
  const edges=stops(value);
  const first=edit.at??edit.start,last=edit.at??edit.end;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first<0 ||
      last>=edges.length || (edit.kind==='insert'?first!==last:first>=last)) return;
  const points=Array.from(value);
  return points.slice(0,edges[first]).join('')+(edit.text??'')+points.slice(edges[last]).join('');
}

function compatibleValue(value,kind) {
  if (kind==='TagsChanged') return Array.isArray(value) && value.every(t=>typeof t==='string');
  if (kind==='set' || kind==='adjust') return Number.isSafeInteger(value?.milliseconds) &&
    Object.keys(value).length===1;
  return typeof value==='string';
}

function readInput(kind,values) {
  const integer=key=>{
    const value=values[key];
    if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw Error('Enter a whole number for '+key+'.');
    }
    return Number(value);
  };
  const text=values.text??'';
  switch (kind) {
    case 'append': case 'prepend': return {kind,text};
    case 'insert': return {kind,at:integer('at'),text};
    case 'delete': case 'replace':
      return {kind,start:integer('start'),end:integer('end'),...(kind==='replace'?{text}:{})};
    case 'set': case 'adjust': return {kind,milliseconds:integer('milliseconds')};
    case 'TagsChanged': {
      const tag=values.tag??'';
      return {kind,add:values.remove?[]:[tag],remove:values.remove?[tag]:[]};
    }
    default: throw Error('Choose a supported operation.');
  }
}

// Only the mutually supported operations get controls. A type's effective
// history can have entirely different edits, so there is no replay here.
export function operationForm({root,node,button,shared,field,state,version,valueLength,canEdit,local,send,saved}) {
  const value=state.value;
  root.append(node('pre',state.present?(typeof value==='string'?value:JSON.stringify(value)):'Empty'));
  const savedLength=lengthDisplay(value,field.valueSchema,state.present?valueLength:undefined);
  if (savedLength.label) {
    const counter=node('small',undefined,'length-hint');
    showLength(counter,savedLength);
    root.append(counter);
  }
  const allowed=shared.filter(op=>state.present && compatibleValue(value,op.kind));
  if (!canEdit || !allowed.length) {
    root.append(node('p',canEdit?'No compatible operation for this value.':'Read only.'));
    return;
  }
  const id=field.typeRef.pin.manifestDigest;
  const draft=local.operation??{id,version,kind:allowed[0].kind,values:{}};
  if (draft.id!==id || !allowed.some(op=>op.kind===draft.kind)) {
    root.append(node('p','The field has changed. This draft cannot be submitted.'));
    return;
  }
  const select=node('select'), label=node('label','Operation'), controls=node('div');
  for (const {kind} of allowed) {
    const option=node('option',kind);
    option.value=kind;
    select.append(option);
  }
  select.value=draft.kind;
  label.append(select);
  root.append(label,controls);
  const feedback=node('p');
  feedback.setAttribute('role','status');
  if (version!==draft.version) root.append(node('p','Your draft is based on v'+draft.version+'.'));
  const {values}=draft;
  const after=node('small',undefined,'length-hint');
  after.hidden=true;
  root.append(after);
  function update() {
    after.hidden=true;
    if (!savedLength.label || draft.version!==version || typeof value!=='string') return;
    let edit;
    try { edit=readInput(draft.kind,values); } catch { return; }
    const next=previewText(value,edit);
    if (next===undefined || next===value) return;
    const info=lengthDisplay(next,field.valueSchema);
    if (info.count!==undefined) showLength(after,{...info,label:'After edit · '+info.label});
  }
  function input(key,title,type='text') {
    const box=node(type==='textarea'?'textarea':'input'), fieldLabel=node('label',title);
    if (type!=='textarea') box.type=type;
    box.name=key;
    if (type==='checkbox') box.checked=!!values[key];
    else box.value=values[key]??'';
    box.oninput=()=>{
      local.operation=draft;
      values[key]=type==='checkbox'?box.checked:box.value;
      update();
    };
    fieldLabel.append(box);
    controls.append(fieldLabel);
  }
  function draw() {
    controls.replaceChildren();
    const {kind}=draft;
    if (kind==='TagsChanged') {
      input('tag','Tag');
      input('remove','Remove this tag instead of adding it','checkbox');
    } else if (kind==='set' || kind==='adjust') input('milliseconds','Milliseconds','number');
    else {
      if (['insert','delete','replace'].includes(kind)) {
        controls.append(node('p','Count visible characters from zero. The end position is excluded.','hint'));
        if (kind==='insert') input('at','Position','number');
        else { input('start','Start','number'); input('end','End','number'); }
      }
      if (kind!=='delete') input('text','Text','textarea');
    }
    update();
  }
  select.onchange=()=>{
    if (!allowed.some(op=>op.kind===select.value)) return;
    local.operation=draft;
    draft.kind=select.value;
    draw();
  };
  draw();
  const submit=button(root,'Submit',async()=>{
    if (!allowed.some(op=>op.kind===draft.kind)) return;
    feedback.textContent='';
    let receipt;
    local.operation=draft;
    try {
      // An uncertain delivery retries the exact proposal. A definite domain
      // rejection unlocks the original fields for correction without retyping.
      draft.pending??={proposalId:crypto.randomUUID(),revision:1,baseVersion:draft.version,
        inputs:[readInput(draft.kind,values)]};
      select.disabled=true;
      controls.inert=true;
      receipt=await send('/proposals',draft.pending);
    } catch (error) {
      if ([400,403,404,409,422].includes(error.status)) delete draft.pending;
      feedback.className='error';
      feedback.textContent=error.status===403?'You do not have permission to submit this change.':
        error.code==='type_rejected'?error.message:
        draft.pending?'Delivery is uncertain. Retry this same submission.':error.message;
      select.disabled=controls.inert=!!draft.pending;
      submit.textContent=draft.pending?'Retry submission':'Submit';
      return;
    }
    delete local.operation;
    await saved(receipt.decision?'Decision recorded.':'Revision submitted for review.');
  });
  if (draft.pending) {
    select.disabled=controls.inert=true;
    submit.textContent='Retry submission';
  }
  root.append(feedback);
}
