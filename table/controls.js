import { changedTags, describeEdit, duration, formatTime, tagValue, timeChanges, timeParts, timeStep, valueLabel, whole } from './values.js';

import {advancedControl,initial,options} from './advanced.js';
export const typeName = editor => ({duration:'Duration',milliseconds:'Duration · milliseconds',string:'String', 'tag-set':'Tags'})[editor];

export function node(tag, text, style) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (style) element.className = style;
  return element;
}

function button(label, fn, style='secondary') {
  const control = node('button',label,style);
  control.type = 'button';
  control.onclick = fn;
  return control;
}

function check(label, checked = false) {
  const element = node('label',undefined,'check');
  const input = node('input');
  input.type = 'checkbox';
  input.checked = checked;
  element.append(input,label);
  return {element,input};
}

function number(label, value, update) {
  const input = node('input');
  input.setAttribute('aria-label',label);
  input.inputMode = 'numeric';
  input.placeholder = '0';
  input.value = value ?? '';
  input.oninput = () => update(input.value);
  return input;
}

function clock(prefix, parts, update) {
  const group = node('div',undefined,'clock');
  for (const unit of ['hours','minutes','seconds']) {
    const label = node('label');
    const input = number(prefix+' '+unit,parts[unit],value => {
      parts[unit] = value;
      update();
    });
    label.append(input,node('span',unit[0]));
    group.append(label);
  }
  return group;
}

export function displayValue(editor, state) {
  const view = node('span',undefined,'value '+editor);
  if (editor==='tag-set' && state.present && state.value.length) {
    for (const tag of state.value) view.append(chip(tag));
  } else {
    view.textContent = valueLabel(editor,state);
    if (!state.present) view.classList.add('absent');
  }
  return view;
}

// The model belongs to the draft, not to the DOM. Redrawing a cell or
// submitting a different revision must leave partially entered work intact.
export function draftModel(editor, state, restored, graphemes = false) {
  if (editor==='string'||editor==='milliseconds') return initial(editor,state,restored,graphemes);
  if (!state.present) {
    if (editor==='duration') return restored ? timeParts(restored.seconds) : {};
    return {tags:restored ?? [],empty:restored?.length===0};
  }
  if (editor==='duration') return {steps:restored?.length ? restored.map(timeStep) : [{action:'add'}]};
  return {changes:restored ? structuredClone(restored) : []};
}

function timeEditor(base, settings, model, changed) {
  const element = node('div',undefined,'time-editor');
  const list = node('div',undefined,'steps');
  const preview = node('output',undefined,'preview');
  const {steps} = model;
  const read = () => timeChanges(steps,base,settings);
  function update() {
    try {
      preview.textContent = 'Draft result · '+formatTime(read().value.seconds);
      preview.classList.remove('warning');
    } catch (error) {
      const blank = steps.length===1 && !steps[0].original && !steps[0].hours && !steps[0].minutes && !steps[0].seconds && !steps[0].factor;
      preview.textContent = blank ? 'Enter an amount to preview the change.' : error.message;
      preview.classList.toggle('warning',!blank);
    }
  }
  function draw() {
    list.replaceChildren();
    steps.forEach((step,i) => {
      const row = node('div',undefined,'step');
      const name = 'Change '+(i+1);
      const select = node('select');
      select.setAttribute('aria-label',name);
      for (const [action,label] of [['add','Add'],['subtract','Subtract'],['set','Set to'],['multiply','Multiply by']]) {
        select.add(new Option(label,action));
      }
      select.value = step.action;
      const edit = () => { delete step.original; changed(); update(); };
      const parts = node('div');
      const showParts = () => {
        parts.replaceChildren(step.action==='multiply'
          ? number(name+' factor',step.factor,value=>{step.factor = value; edit();})
          : clock(name,step,edit));
      };
      select.onchange = () => {
        step.action = select.value;
        showParts();
        edit();
      };
      showParts();
      row.append(select,parts);
      if (steps.length>1) {
        const remove = button('×',()=>{steps.splice(i,1); changed(); draw();},'icon');
        remove.setAttribute('aria-label','Remove step '+(i+1));
        row.append(remove);
      }
      list.append(row);
    });
    update();
  }
  const add = button('Add step',()=>{
    if (steps.length>=64) return;
    steps.push({action:'add'});
    changed();
    draw();
    list.lastChild.querySelector('select').focus();
  },'link');
  draw();
  element.append(list,add,preview);
  return {element, read:()=>read().inputs};
}

// Use the same multi-select for new rows, field options and existing tags.
// The filter is independent of the selected chips. Only a deliberate selection
// creates an operation in a draft, including an explicit keep of an existing tag.
let listId = 0;
function chip(tag) {
  let color = 0;
  for (const letter of tag) color = (color*31 + letter.codePointAt(0)) % 7;
  return node('span',tag,'chip tone-'+color);
}

export function positionPicker(menu,anchor) {
  const rect = anchor.getBoundingClientRect();
  const gap = 8;
  const below = window.innerHeight-rect.bottom-gap;
  const above = rect.top-gap;
  const up = below<240 && above>below;
  menu.style.left = Math.max(gap,Math.min(rect.left,window.innerWidth-menu.offsetWidth-gap))+'px';
  menu.style.top = up ? 'auto' : rect.bottom+3+'px';
  menu.style.bottom = up ? window.innerHeight-rect.top+3+'px' : 'auto';
  menu.style.maxHeight = Math.max(100,(up ? above : below)-4)+'px';
}

function tagEditor(prefix, settings, model, changed, {base, draft, suggestions = [], ordered = false, allowedList = false} = {}) {
  const {allowedTags} = settings;
  const editing = base !== undefined;
  const element = node('div',undefined,'tag-editor');
  const entry = node('div',undefined,'tag-entry');
  const chips = node('div',undefined,'value');
  const input = node('input');
  input.setAttribute('aria-label',prefix+' tag');
  input.autocomplete = 'off';
  input.value = model.pending ?? '';
  const menu = node('div',undefined,'options');
  const list = node('div');
  const notice = node('div',undefined,'hint');
  notice.setAttribute('role','status');
  list.id = 'tag-options-'+(++listId);
  list.setAttribute('role','listbox');
  input.setAttribute('role','combobox');
  input.setAttribute('aria-controls',list.id);
  input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-expanded',String(!!draft));
  menu.append(list,notice);
  entry.append(chips,input);
  element.append(entry,menu);
  const undo = editing && draft?.identity ? button('Undo last tag edit',undoTagEdit) : null;
  if (undo) element.append(undo);
  let choices = [], active = -1;

  const current = () => editing ? changedTags(base,model.changes) : model.tags;
  const read = () => {
    const pending = input.value.trim();
    if (draft && pending) throw Error('Select a tag or clear the search first.');
    if (editing) {
      if (!model.changes.length) throw Error(ordered ? 'Add or remove a tag first.' : 'Add, keep or remove a tag first.');
      changedTags(base,model.changes,settings);
      return model.changes;
    }
    const tags = pending ? [...model.tags,pending] : model.tags;
    if (tags.length || model.empty || allowedList || draft) return tagValue(tags,settings);
  };
  function highlight(index) {
    active = index;
    for (const [i,option] of Array.from(list.children).entries()) {
      option.setAttribute('aria-selected',String(i===active));
    }
    const selected = list.children[active];
    if (selected) {
      input.setAttribute('aria-activedescendant',selected.id);
      selected.scrollIntoView({block:'nearest'});
    } else input.removeAttribute('aria-activedescendant');
  }
  function suggest() {
    const query = input.value.trim();
    const tags = current();
    const available = allowedTags ?? suggestions;
    const selected = new Set(tags);
    const filter = query.toLowerCase();
    const matches = available.filter(t=>!selected.has(t) && t.toLowerCase().includes(filter));
    const exact = query && (available.includes(query) || tags.includes(query));
    const keep = editing && !ordered && tags.includes(query);
    const create = query && !allowedTags && !exact;
    choices = ordered && selected.has(query) ? [] : matches;
    if (create || keep || matches.includes(query)) choices = [query,...matches.filter(t=>t!==query)];
    list.replaceChildren();
    for (const [i,tag] of choices.entries()) {
      const item = node('div',undefined,'option');
      item.id = list.id+'-'+i;
      item.setAttribute('role','option');
      if (i===0 && (create || keep)) item.append(keep?'Keep ':'Create ');
      item.append(chip(tag));
      item.onmousedown = e => e.preventDefault();
      item.onclick = () => add(tag);
      list.append(item);
    }
    notice.textContent = choices.length ? '' : query && tags.includes(query) ? 'Already selected' :
      allowedTags ? (query ? 'No matching tags' : 'No more options') : 'Type to create a tag';
    highlight(query && choices.length ? 0 : -1);
    if (!draft && menu.matches(':popover-open')) positionPicker(menu,entry);
  }
  function draw() {
    chips.replaceChildren();
    if (undo) undo.disabled = !model.changes.length;
    const tags = current();
    for (const tag of tags) {
      const token = chip(tag);
      const remove = button('×',()=>drop(tag),'icon');
      remove.tabIndex = -1;
      remove.onmousedown = event=>event.preventDefault();
      remove.setAttribute('aria-label','Remove '+tag);
      token.append(remove);
      chips.append(token);
    }
    input.placeholder = tags.length ? '' : allowedTags ? 'Select tags…' : 'Search or create…';
    suggest();
  }
  function update() {
    changed();
    draw();
    input.focus({preventScroll:true});
  }
  function undoTagEdit() {
    model.changes.pop();
    update();
  }
  function drop(tag) {
    if (editing) {
      if (model.changes.length>=64) {
        notice.textContent = 'Use up to 64 changes per revision.';
        return;
      }
      model.changes.push({kind:'TagsChanged',add:[],remove:[tag]});
    } else {
      model.tags = model.tags.filter(t=>t!==tag);
      model.empty = !model.tags.length;
    }
    update();
  }
  function add(tag) {
    try {
      if (editing) {
        changedTags(base,[...model.changes,tag],settings);
        model.changes.push(tag);
      } else {
        model.tags = tagValue([...model.tags,tag],settings);
        model.empty = false;
      }
    } catch (error) {
      notice.textContent = error.message;
      return;
    }
    input.value = model.pending = '';
    update();
  }
  input.oninput = () => {
    model.pending = input.value;
    changed();
    suggest();
  };
  input.onkeydown = event => {
    if (event.isComposing) return;
    const key = event.key;
    if (key==='Enter') {
      event.preventDefault();
      if (active>=0) add(choices[active]);
    } else if (key==='ArrowDown' || key==='ArrowUp') {
      event.preventDefault();
      if (choices.length) highlight(key==='ArrowDown' ? (active+1)%choices.length : active<=0 ? choices.length-1 : active-1);
    } else if (key==='Backspace' && !input.value && current().length) {
      event.preventDefault();
      drop(current().at(-1));
    } else if (key==='z' && (event.ctrlKey || event.metaKey) && !input.value && editing) {
      event.preventDefault();
      undoTagEdit();
    } else if (key==='Escape' && !draft) {
      event.preventDefault();
      input.blur();
    }
  };
  entry.onclick = event => { if (!event.target.closest('button')) input.focus(); };
  if (!draft) {
    menu.popover = 'manual';
    input.onfocus = () => {
      menu.showPopover();
      input.setAttribute('aria-expanded','true');
      positionPicker(menu,entry);
    };
    input.onblur = () => {
      if (menu.isConnected) menu.hidePopover();
      input.setAttribute('aria-expanded','false');
    };
  }
  draw();
  return {element,read};
}

export function valueControl(editor, field, draft, suggestions, ordered = false) {
  const settings = field.typeRef.settings ?? {};
  const model = draft?.model ?? draftModel(editor,{present:false});
  const changed = () => { if (draft) draft.dirty = true; };
  const base = draft?.state.present ? draft.state.value : undefined;
  const name = (draft?'':'New ')+field.name;
  if (editor==='string'||editor==='milliseconds') return advancedControl(editor,name,model,field,base,changed);
  if (editor==='tag-set') {
    // Only an empty set can satisfy these limits. Display that value explicitly.
    if (!draft && field.typeRef.required && (settings.maxTags===0 || settings.allowedTags?.length===0)) {
      return {element:displayValue(editor,{present:true,value:[]}),read:()=>[]};
    }
    const control = tagEditor(name,settings,model,() => {
      if (draft) {
        draft.dirty = Boolean(draft.identity || model.pending || model.changes?.length || model.tags?.length || model.empty);
        control.element.dispatchEvent(new Event('tagchange'));
      }
    },{base,draft,suggestions,ordered});
    return control;
  }
  if (base) return timeEditor(base,settings,model,changed);
  return {element:clock(name,model,changed), read:()=>duration(model,settings)};
}

export function fieldSettings(root, editor, graphemes = false) {
  root.replaceChildren();
  if (!editor) return;
  if (editor==='string'||editor==='milliseconds') return options(root,editor,graphemes);
  const auto = check('Combine compatible changes automatically',true);
  const limit = node('div',undefined,'limit');
  let limits;
  if (editor==='duration') {
    const parts = {};
    limit.append(node('span','Maximum duration','caption'),clock('Maximum',parts,()=>{}),
      node('span','Leave blank for no limit.','hint'));
    limits = () => {
      const maximum = duration(parts);
      return maximum ? {maxSeconds:maximum.seconds} : {};
    };
  } else {
    const maximum = number('Maximum tags',undefined,()=>{});
    maximum.placeholder = 'No limit';
    const label = node('label','Maximum tags');
    label.append(maximum);
    const restrict = check('Limit to these tags');
    const allowed = tagEditor('Allowed',{}, {tags:[]},()=>{}, {allowedList:true});
    allowed.element.hidden = true;
    allowed.element.append(node('span','Press Enter after each tag. An empty list allows no tags.','hint'));
    restrict.input.onchange = () => { allowed.element.hidden = !restrict.input.checked; };
    const atomic = check('Keep tag changes together');
    limit.append(label,atomic.element,restrict.element,allowed.element);
    limits = () => ({
      ...(maximum.value ? {maxTags:whole(maximum.value,'tags')} : {}),
      ...(restrict.input.checked ? {allowedTags:allowed.read()} : {}),
      ...(atomic.input.checked ? {atomic:true} : {})
    });
  }
  root.append(limit,auto.element);
  return () => ({...limits(),...(!auto.input.checked ? {autoResolveConflicts:false} : {})});
}

export function fieldSummary(editor, {settings = {}, required, approval}, graphemes = false) {
  const parts = [typeName(editor),required?'Required':'Optional'];
  const length=n=>n+(graphemes?' visible character':' code point')+(n===1?'':'s');
  if (settings.minLength!==undefined) parts.push('Minimum '+length(settings.minLength));
  if (settings.maxLength!==undefined) parts.push('Maximum '+length(settings.maxLength));
  if (settings.useGraphemeClusters) parts.push('Grapheme clusters');
  if (settings.strategy) parts.push(settings.strategy==='latestSubmission'?'Latest submitted target':'Require latest version');
  if (settings.maxSeconds!==undefined) parts.push('Up to '+formatTime(settings.maxSeconds));
  if (settings.maxTags!==undefined) parts.push('Up to '+settings.maxTags+' tags');
  if (settings.atomic) parts.push('Tag changes stay together');
  if (settings.autoResolveConflicts===false) parts.push('Automatic reconciliation off');
  const rule = {manual:'Always review',automatic:'Review conflicts and partial changes',allowPartial:'Allow automatic partial changes'};
  if (Array.isArray(approval?.automatic)) {
    const labels={Apply:'complete changes',Partial:'partial changes',Return:'full returns'};
    parts.push(approval.automatic.length ? 'Auto-approve '+approval.automatic.map(k=>labels[k]).join(', ') : rule.manual);
  } else if (rule[approval]) parts.push(rule[approval]);
  return parts.join(' · ');
}
