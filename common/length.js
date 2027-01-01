import {stops} from './graphemes.js';

const natural=n=>Number.isSafeInteger(n) && n>=0;
const empty={label:'',limit:'',outside:false};
const plain=s=>typeof s==='string' && !!s.trim() && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(s);

// The unit is only a label. Never guess how to count from a label, type
// name or settings. Unknown measurements still leave the bounds useful.
export function lengthDisplay(value,schema,reported) {
  const rule=schema?.['x-pims-length'];
  if (!rule) {
    // Keep the original local annotation legible on earlier packages.
    const old=schema?.['x-pims-graphemeLength'];
    if (typeof value!=='string' || old?.unicode!=='17.0.0' || Object.keys(old).length!==3 ||
        !natural(old.minimum) || !natural(old.maximum) || old.minimum>old.maximum) return empty;
    const count=stops(value).length-1;
    const limit='allowed '+old.minimum+' to '+old.maximum;
    return {count,limit,label:count+' visible character'+(count===1?'':'s')+' · '+limit,
      outside:count<old.minimum || count>old.maximum};
  }
  const {minimum:min,maximum:max,measurement}=rule;
  if ((min===undefined && max===undefined) || (min!==undefined && !natural(min)) ||
      (max!==undefined && !natural(max)) || min>max) return empty;
  const unit=plain(rule.unit)?' '+rule.unit:'';
  const limit=(max===undefined?'Minimum '+min:
    min===max?'Exactly '+max:min?min+'–'+max:'Maximum '+max)+unit;
  const count=natural(reported)?reported:
    measurement==='unicode-grapheme-17.0.0' && typeof value==='string'?stops(value).length-1:undefined;
  if (count===undefined) return {...empty,label:limit,limit};
  const warning=count>max?(count-max)+' over':count<min?(min-count)+' below minimum':'';
  const label=(max===undefined?count+unit+' · Minimum '+min:count+' / '+max+unit)+
    (warning?' · '+warning:min && min!==max && max!==undefined?' · Minimum '+min:'');
  return {count,limit,label,outside:!!warning};
}

// Capture the original field at request time. A note can keep the same
// version while its settings change or its author continues typing.
export function scopeForLength(note) {
  const field=note?.field;
  if (field?.valueSchema?.['x-pims-length']) {
    return JSON.stringify([note.path,field.id,field.typeRef,field.valueSchema['x-pims-length']]);
  }
}
export function measured(scope,state,count,version) {
  if (scope && state?.present && natural(count)) return {scope,value:state.value,count,version};
}
export function activeLength(active) {
  if (!active?.note?.field || active.note.local) return empty;
  const {note,m,measurement}=active;
  const matches=measurement && measurement.version===note.version && measurement.value===m.value &&
    measurement.scope===scopeForLength(note);
  return lengthDisplay(m.value,note.field.valueSchema,matches?measurement.count:undefined);
}
export function showLength(el,info) {
  el.textContent=info.label;
  el.hidden=!info.label;
  el.title=info.limit;
  el.setAttribute('data-outside',String(info.outside));
}
