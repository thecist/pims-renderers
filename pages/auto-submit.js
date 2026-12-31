import { writable } from '../common/library.js';

// One opt-in for this account across the Pages renderer on this browser.
// No draft contents, tokens, field identifiers or approval rules are stored.
export function preferenceKey(user) {
  if (user?.managedKey) return 'pims.pages.autoSubmit.managed.' + user.managedKey;
  if (!user?.host || !user.issuer || !user.subject) return;
  return 'pims.pages.autoSubmit.' + JSON.stringify([user.host,user.issuer,user.subject]);
}
const preferences = user => user?.managedKey ? sessionStorage : localStorage;
export function enabled(user) {
  const key=preferenceKey(user);
  try { return !!key && preferences(user).getItem(key)==='true'; }
  catch { return false; }
}
export function setEnabled(user,on) {
  const key=preferenceKey(user);
  if(!key)throw Error('Sign in before changing auto-submit.');
  if(on)preferences(user).setItem(key,'true');
  else preferences(user).removeItem(key);
}
export function eligible(a) {
  return !!(a?.dirty && !a.locked && !a.submitted && !a.latest && !a.m.pending &&
    a.note.path && !a.note.isNew && !a.note.local && a.note.present &&
    writable(a.note.access) && a.m.ops.length && a.m.value!==a.m.base);
}
export function autoSubmit({current,identity,waiting,send,notice}) {
  let timer;
  function cancel(){clearTimeout(timer);}
  function edited(){
    cancel();
    const page=current(), user=identity();
    if(!page?.note.path || !enabled(user))return;
    const deliver=()=>{
      if(current()!==page || identity()!==user || !enabled(user))return;
      if(waiting()){timer=setTimeout(deliver,350);return;}
      if(!eligible(page))return;
      if(page.m.ops.length>64){
        notice('More than 64 edits. Use Submit to review the first batch.');
        return;
      }
      send();
    };
    timer=setTimeout(deliver,2000);
  }
  return {edited,cancel};
}
