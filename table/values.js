import {formatMs} from './advanced.js';
// Presentation adapters for reviewed releases. The host still
// interprets and validates every operation and owns all reconciliation.
export function formatTime(total) {
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return [h && h+'h', m && m+'m', s && s+'s'].filter(Boolean).join(' ') || '0s';
}

export function whole(text, name) {
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw Error('Enter a whole number of ' + name + ' starting at 0.');
  }
  return Number(text);
}

function withinLimit(seconds, {maxSeconds} = {}) {
  if (!Number.isSafeInteger(seconds) || seconds < 0) throw Error('Use a shorter duration or a smaller adjustment. Time cannot go below zero.');
  if (maxSeconds !== undefined && seconds > maxSeconds) throw Error('The maximum duration is '+formatTime(maxSeconds)+'.');
  return {seconds};
}

export function duration({hours, minutes, seconds}, settings) {
  if (!hours && !minutes && !seconds) return undefined;
  const total = whole(hours || '0','hours') * 3600 + whole(minutes || '0','minutes') * 60 + whole(seconds || '0','seconds');
  return withinLimit(total, settings);
}

export function timeParts(total) {
  return {hours:String(Math.floor(total/3600)), minutes:String(Math.floor(total/60)%60), seconds:String(total%60)};
}

// Reopen an existing submission from its operations, never from its final value.
// An untouched step keeps the original input, including its choice of units.
export function timeStep(input) {
  const step = {original:input};
  if (typeof input === 'string') {
    const text = input.trim();
    if (/^[*×]/.test(text)) return {...step, action:'multiply',factor:text.slice(1)};
    const [,sign,hours,minutes,seconds] = /^([+-])?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/.exec(text);
    return {...step,action:sign==='-'?'subtract':sign?'add':'set',hours,minutes,seconds};
  }
  if (input.kind==='Multiplied') return {...step,action:'multiply',factor:String(input.factor)};
  if (input.kind==='SecondsSet') return {...step,action:'set',...timeParts(input.seconds)};
  const value = input.minutes ?? input.seconds;
  const parts = input.kind==='MinutesAdded' ? {minutes:String(Math.abs(value))} : timeParts(Math.abs(value));
  return {...step, action:value<0?'subtract':'add',...parts};
}

export function timeChanges(steps, base, settings) {
  if (steps.length > 64) throw Error('Use up to 64 changes per revision.');
  let value = base;
  const inputs = steps.map((step,i) => {
    const {action,hours,minutes,seconds,factor} = step;
    if (action==='multiply') {
      if (!factor) throw Error('Enter a multiplier for step '+(i+1)+'.');
      value = withinLimit(value.seconds * whole(factor,'times'),settings);
      return step.original ?? '*'+factor;
    }
    const amount = duration(step);
    if (!amount) throw Error('Enter a duration for step '+(i+1)+'.');
    const sign = action==='set' ? '' : action==='subtract' ? '-' : '+';
    value = withinLimit(sign ? value.seconds + (sign==='-'?-1:1)*amount.seconds : amount.seconds,settings);
    return step.original ?? sign + (hours ? hours+'h' : '') + (minutes ? minutes+'m' : '') + (seconds ? seconds+'s' : '');
  });
  return {inputs,value};
}

export function tagValue(tags, {maxTags,allowedTags} = {}) {
  const value = [...new Set(tags)].sort();
  if (maxTags !== undefined && value.length>maxTags) throw Error('Choose up to '+maxTags+(maxTags===1?' tag.':' tags.'));
  if (allowedTags && value.some(tag=>!allowedTags.includes(tag))) throw Error('Choose a tag from the allowed list.');
  return value;
}

export function changedTags(base, changes, settings) {
  if (changes.length>64) throw Error('Use up to 64 changes per revision.');
  let tags = base;
  for (const change of changes) {
    const {add,remove} = typeof change==='string' ? {add:[change.trim()],remove:[]} : change;
    tags = tagValue([...tags.filter(t=>!remove.includes(t)),...add],settings);
  }
  return tags;
}

const quoted = tags => tags.map(t=>'“'+t+'”').join(', ');
export function describeEdit(editor, input, ordered = false) {
  if(editor==='string') {
    const position=input.at??input.start;
    const range=position===undefined?'':' at '+position+(input.end!==undefined?'–'+input.end:'');
    return input.kind+range+(input.text!==undefined?' “'+input.text+'”':'');
  }
  if(editor==='milliseconds') return typeof input==='string'?input:
    (input.kind==='adjust'?'Adjust by ':'Set to ')+formatMs(input.milliseconds);
  if (editor==='duration') {
    const step = timeStep(input);
    if (step.action==='multiply') return 'Multiply by '+step.factor;
    const verb = {set:'Set to',add:'Add',subtract:'Subtract'}[step.action];
    return verb+' '+formatTime(duration(step).seconds);
  }
  const add = ordered ? 'Add ' : 'Add or keep ';
  if (typeof input==='string') return add+quoted([input.trim()]);
  const adding = input.add.length && add+quoted(input.add);
  const removing = input.remove.length && 'Remove '+quoted(input.remove);
  return (ordered ? [removing,adding] : [adding,removing]).filter(Boolean).join(' · ') || 'Leave tags unchanged';
}

export function valueLabel(editor, state) {
  if (!state.present) return 'Empty';
  if(editor==='string')return state.value===''?'Empty string':state.value;
  if(editor==='milliseconds')return formatMs(state.value.milliseconds);
  if (editor==='duration') return formatTime(state.value.seconds);
  return state.value.length ? quoted(state.value) : 'No tags';
}
