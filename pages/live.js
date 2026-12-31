import { baseFor } from '../common/library.js';
import { lengthOf, model, replay, validate, publicInputs } from '../common/text.js';

// The feed is a wakeup signal. Only an authorized cell read can supply text.
// Never broadcast content, identifiers, credentials or cursors between tabs.
export function followPages({api, refresh, denied, pause}) {
  let current, timer, dormant=false;
  const channel=typeof BroadcastChannel==='function' ? new BroadcastChannel('pims.pages.refresh') : null;
  const visible=()=>!dormant && !document.hidden;
  function schedule(delay=0) {
    clearTimeout(timer);
    if(!current || !visible()) return;
    if(current.running) {current.again=true;return;}
    timer=setTimeout(poll,delay);
  }
  async function poll(){
    const task=current;
    if(!task || !visible() || task.running) return;
    task.running=true;
    let delay=850;
    try {
      const {table,cursor}=task;
      const {changes,nextCursor}=await api(baseFor(table.id)+'/changes?after='+cursor);
      if(task!==current || !visible())return;
      if(!Array.isArray(changes) || !/^[0-9]+$/.test(nextCursor) ||
          (changes.length && BigInt(nextCursor)<=BigInt(cursor)))throw Error('Invalid change feed');
      if(!changes.length || await refresh(table,changes)){
        task.cursor=nextCursor;
        if(changes.length>=100)delay=0;
      }else delay=400;
      if(task.errors)pause(false);
      task.errors=0;
    }catch(e){
      if(task!==current)return;
      if(e.status===403 || e.status===404) {
        watch(null);
        denied(task.table);
        return;
      }
      task.errors++;
      if(task.errors===2)pause(true);
      delay=Math.min(15000,1000*2**Math.min(task.errors,4));
    }finally{
      task.running=false;
      if(current===task){schedule(task.again?0:delay);task.again=false;}
    }
  }
  function watch(table){
    if(current?.errors)pause(false);
    current=table?{table,cursor:'0',errors:0}:null;
    schedule();
  }
  const wake=()=>schedule();
  channel?.addEventListener('message',wake);
  document.addEventListener('visibilitychange',wake);
  window.addEventListener('focus',wake);
  window.addEventListener('online',wake);
  window.addEventListener('pagehide',()=>{dormant=true;clearTimeout(timer);});
  window.addEventListener('pageshow',()=>{dormant=false;wake();});
  return {watch, announce(){channel?.postMessage(1);schedule();}};
}

function span(op,size) {
  if(op.kind==='append')return [size,size];
  if(op.kind==='prepend')return [0,0];
  if(op.kind==='insert')return [op.at,op.at];
  if(op.kind==='replace'||op.kind==='delete')return [op.start,op.end];
  throw Error('Unknown operation');
}
function shift(op,delta) {
  if(op.kind==='insert')op.at+=delta;
  else {op.start+=delta;op.end+=delta;}
}

// Translate only independent, still-local gestures across committed edits.
// The draft may follow a new base only if both orders yield the exact same
// text. Leave all ambiguous positions and submitted revisions on their base.
export function followDraft(active,cell) {
  const {m,note}=active, settings=note.field.typeRef.settings;
  if(m.pending || active.locked || active.submitted || note.isNew || !note.present ||
      !cell.state.present || settings.useGraphemeClusters || m.ops.length>64) return;
  try{
    let base=m.base, shown=m.value, version=note.version;
    const ops=structuredClone(m.ops);
    for(const step of cell.history){
      if(step.version<=version)continue;
      if(step.kind!=='edit'||step.version!==++version)return;
      for(const edit of step.effectiveEdits){
        let [start,end]=span(edit,lengthOf(base));
        const text=edit.text??'', delta=lengthOf(text)-(end-start);
        base=replay(base,[edit]);
        for(const op of ops){
          if(!['insert','delete','replace'].includes(op.kind))return;
          const [a,b]=span(op);
          if(end<a)shift(op,delta);
          else if(b<start){
            const offset=lengthOf(op.text??'')-(b-a);
            start+=offset;end+=offset;
          }else return;
        }
        shown=replay(shown,[{start,end,text}]);
      }
      if(base!==step.state.value)return;
    }
    if(version!==cell.version || base!==cell.state.value)return;
    let check=base;
    for(const op of ops)check=validate(replay(check,[op]),settings,m.graphemes);
    if(check!==shown)return;
    const draft=model(base,ops,m.graphemes);
    if(m.graphemes) publicInputs(draft); // a concurrent join may erase a boundary
    return draft;
  }catch{return;}
}

// CodeMirror and textarea selections use UTF-16, unlike the host offsets.
export function replacement(before,after) {
  let from=0,to=before.length,end=after.length;
  while(from<to && from<end && before[from]===after[from])from++;
  while(to>from && end>from && before[to-1]===after[end-1]){to--;end--;}
  if(/[\udc00-\udfff]/.test(before[from]??''))from--;
  if(/[\udc00-\udfff]/.test(before[to]??'')){to++;end++;}
  return {from,to,insert:after.slice(from,end)};
}
