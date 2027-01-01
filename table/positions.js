import {node} from './controls.js';

export function position(event,rect,version){
  const x=(event.clientX-rect.left)/rect.width,y=(event.clientY-rect.top)/rect.height;
  return x>=0 && y>=0 && x<=1 && y<=1?{kind:'pointer',version,x,y}:null;
}

// A renderer can ignore signals entirely. This surface is opt-in and uses
// the approved text, never an editor or its unsaved selection.
export function positions(container,table,rows,api){
  const box=node('details'),summary=node('summary','Live positions');
  const controls=node('div',undefined,'action-controls');
  const row=node('select'),field=node('select');
  row.setAttribute('aria-label','Row for live positions');
  field.setAttribute('aria-label','Field for live positions');
  rows.forEach((r,i)=>row.add(new Option('Row '+(i+1),r.id)));
  table.fields.forEach(f=>field.add(new Option(f.name,f.id)));
  const info=node('p','While open, share your pointer and text position with other readers on this saved value. Close to stop.');
  const frame=node('div',undefined,'live-frame');
  const text=node('pre'),layer=node('canvas'),note=node('small');
  layer.setAttribute('aria-hidden','true');
  text.tabIndex=0;
  frame.append(text,layer);
  controls.append(row,field);
  box.append(summary,info,controls,frame,note);
  container.append(box);
  let cancel=()=>{};
  async function open(){
    cancel();
    if(!box.open || !box.isConnected)return;
    let active=true,timer,sendTimer,expiry,latest=new Map();
    const abort=new AbortController(),ctx=layer.getContext('2d');
    const clear=()=>{ctx.clearRect(0,0,layer.width,layer.height);note.textContent='';};
    cancel=()=>{
      active=false;
      abort.abort();
      clearTimeout(timer);clearTimeout(sendTimer);clearTimeout(expiry);
      frame.onpointermove=text.onpointerup=text.onkeyup=null;
      clear();text.textContent='';
    };
    const cell='/v1/tables/'+table.id+'/rows/'+row.value+'/cells/'+field.value;
    function stop(){
      if(!active)return;
      cancel();
      note.textContent='Positions stopped. Reopen to check access and refresh the saved value.';
    }
    try{
      const {version,state}=await api(cell,'GET',undefined,abort.signal);
      if(!active)return;
      if(!state.present){note.textContent='Choose a saved value.';return;}
      const isText=typeof state.value==='string';
      text.textContent=isText?state.value:JSON.stringify(state.value,null,2);
      const path=cell+'/signals';
      function queue(signal){
        if(!active || !signal)return;
        latest.set(signal.kind,signal);
        sendTimer??=setTimeout(async()=>{
          const pending=latest;latest=new Map();
          try{
            for(const signal of pending.values()){
              if(!active)return;
              await api(path,'POST',signal,abort.signal);
            }
            sendTimer=undefined;
            if(latest.size)queue(latest.values().next().value);
          }catch{stop();}
        },300);
      }
      frame.onpointermove=e=>queue(position(e,text.getBoundingClientRect(),version));
      if(isText)text.onpointerup=text.onkeyup=()=>{
        const selection=document.getSelection();
        if(selection?.focusNode!==text.firstChild || !text.firstChild)return;
        queue({kind:'caret',version,unit:'utf16',offset:selection.focusOffset});
      };
      async function poll(){
        if(!active)return;
        try{
          const start=performance.now();
          const page=await api(path,'GET',undefined,abort.signal);
          if(!active)return;
          if(page.version!==version)return stop();
          clearTimeout(expiry);clear();
          const rect=text.getBoundingClientRect();
          layer.width=Math.min(2048,Math.ceil(rect.width));
          layer.height=Math.min(4096,Math.ceil(rect.height));
          const markers=page.signals.filter(s=>s.version===version && s.expiresInMs>performance.now()-start);
          const labels=[];
          for(const s of markers){
            ctx.fillStyle='#bd4528';
            if(s.kind==='pointer'){
              ctx.beginPath();ctx.arc(s.x*layer.width,s.y*layer.height,5,0,2*Math.PI);ctx.fill();
              labels.push('Pointer '+Math.round(100*s.x)+'%, '+Math.round(100*s.y)+'%');
            }else if(s.kind==='caret'){
              labels.push('Caret '+s.offset+' ('+s.unit+')');
              if(!isText || s.unit!=='utf16' || !text.firstChild || s.offset>text.textContent.length)continue;
              const range=new Range();range.setStart(text.firstChild,s.offset);range.collapse(true);
              const r=range.getBoundingClientRect();
              if(r.height)ctx.fillRect((r.left-rect.left)*layer.width/rect.width,
                (r.top-rect.top)*layer.height/rect.height,3,r.height*layer.height/rect.height);
            }
          }
          note.textContent=labels.join(' · ')||'No other positions visible.';
          if(markers.length)expiry=setTimeout(clear,Math.max(0,Math.min(...markers.map(s=>s.expiresInMs))-(performance.now()-start)));
          timer=setTimeout(poll,900);
        }catch{stop();}
      }
      await poll();
    }catch{stop();}
  }
  row.onchange=field.onchange=box.ontoggle=open;
  return ()=>{box.ontoggle=null;cancel();box.remove();};
}
