import {signInUrl,finishSignIn,signOutUrl} from './cognito.js';
import {reader,readPath,feed,localSignal,sample} from './core.mjs';
import {exchange,sessionScope} from './session.mjs';

const $=id=>document.getElementById(id);
const all=q=>Array.from(document.querySelectorAll(q));
const json=x=>JSON.stringify(x,null,2);
const callback=location.origin+'/';
const params=new URLSearchParams(location.search);
const returning=['code','error','state'].some(k=>params.has(k));
if(returning) history.replaceState(null,'','/');
let config,get,bearer='',scope='',expiry,epoch=0,readId=0,view='requests';
let stream,watching=false,job=0,timer,pending,signalChannel,tick;
const bell=localSignal();

function notice(message=''){
  $('notice').textContent=message;
  $('notice').hidden=!message;
}
function switchView(target){
  if(view!==target){
    stop();stopSignal();notice();
    view=target;
  }
  for(const button of all('nav button')){
    const name=button.dataset.page;
    $(name).hidden=name!==view;
    if(name===view)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  if(view==='signals' && bearer && !signalChannel)startSignal();
}
for(const b of all('nav button'))b.onclick=()=>switchView(b.dataset.page);
function identity(label){
  $('identity').textContent=label||'Read-only access';
  $('account').textContent=bearer?'Sign out':'Sign in with Cognito';
  $('signalHelp').hidden=!!bearer;
  $('experiment').hidden=!bearer;
  $('account').disabled=!config;
  for(const btn of all('[data-path]'))btn.disabled=btn.dataset.path.startsWith('/v1/')&&!bearer;
}
function resetResources(){
  stop();stream?.clear();stream=null;
  $('resource').hidden=$('cellInputs').hidden=$('watcher').hidden=true;
  for(const id of ['table','streamTable','row','field','list','endpoint','next','count'])$(id).replaceChildren();
  $('after').value='0';
  $('eventsHelp').hidden=false;
  $('eventsHelp').textContent=bearer?'Read Tables in Requests to refresh accessible tables.':'Sign in with Cognito to choose a table. This viewer requests read access only.';
}
function clearSession(){
  epoch++;readId++;clearTimeout(expiry);
  bearer='';stopSignal();resetResources();identity();
  $('intro').textContent='Check the host or read its public contract. Sign in to explore your tables and their history.';
  $('path').value='/healthz';$('json').textContent='';$('status').textContent='Ready';
  $('send').disabled=!get;setExample();
}
function failure(e,where='request'){
  if(e.status===401){clearSession();notice('The session ended. Sign in again.');return;}
  if([403,404].includes(e.status)){
    readId++;resetResources();
    $('path').value='/v1/tables';$('json').textContent='';$('send').disabled=false;
    $('status').textContent=String(e.status);setExample();
    notice('This resource is unavailable. Read Tables again to check your current access.');
    return;
  }
  notice(e.status?'The host returned '+e.status+'. Check the request and try again.':
    e.name==='TypeError'||e.name==='TimeoutError'?'Cannot reach the host. Check the local service, then retry the '+where+'.':
    e.message||'Check this '+where+'.');
}
function setExample(){
  const path=$('path').value;
  for(const b of all('[data-path]'))b.toggleAttribute('data-selected',path===b.dataset.path);
  try{readPath(path);}catch{
    $('how').textContent='Select a supported request or enter a read path.';
    $('code').textContent='';return;
  }
  const auth=path.startsWith('/v1/');
  $('how').textContent=auth?'In your own client, pass a scoped PIMS session as accessToken. This example contains no credentials.':'This endpoint is public. Run the example with Node.js 24 or later.';
  $('code').textContent='const response = await fetch('+JSON.stringify((config?.host||'http://127.0.0.1:8081')+path)+', {\n'+
    (auth?'  headers: { Authorization: "Bearer " + accessToken },\n':'')+
    '  credentials: "omit", redirect: "error", cache: "no-store"\n});\nif (!response.ok) throw Error(String(response.status));\nconsole.log(await response.json());';
}
function options(id,items,label){
  const sel=$(id),before=sel.value;
  sel.replaceChildren(...items.map((x,i)=>new Option(label(x,i),x.id)));
  if(items.some(x=>x.id===before))sel.value=before;
}
function loadTables(tables){
  const active=$('streamTable').value;
  for(const id of ['table','streamTable'])options(id,tables,x=>x.name);
  $('cellInputs').hidden=true;
  $('resource').hidden=$('watcher').hidden=!tables.length;
  $('eventsHelp').hidden=!!tables.length;
  $('eventsHelp').textContent='No visible tables. Open or create a PIMS notebook in Pages, then read Tables again.';
  if(active!==$('streamTable').value||!stream)resetFeed();
}
const base=()=>'/v1/tables/'+$('table').value;
async function show(path){
  notice();
  stop();
  $('path').value=path; setExample();
  const n=++readId, started=performance.now();
  $('send').disabled=true;
  $('status').className='';$('status').textContent='Reading…';$('json').textContent='';
  try{
    const data=await get(path);
    if(n!==readId)return;
    $('status').className='ok';
    $('status').textContent='200 OK · '+Math.round(performance.now()-started)+' ms';
    $('json').textContent=json(data);
    if(path==='/v1/tables')loadTables(data.tables);
    if(path==='/healthz'){
      $('health').textContent=data.status==='ready'?'Host ready':'Check host';
      $('dot').classList.toggle('on',data.status==='ready');
    }
    if(path===base()+'/rows' && $('table').value){
      $('cellInputs').hidden=true;
      const def=await get(base());
      if(n!==readId)return;
      options('row',data.rows,(r,i)=>'Row '+(i+1)+' · '+r.id.slice(0,8));
      options('field',def.fields,x=>x.name);
      $('cellInputs').hidden=!(data.rows.length&&def.fields.length);
    }
  }catch(e){
    if(n!==readId)return;
    $('status').textContent='Unavailable';
    if(path==='/healthz'){$('health').textContent='Host unavailable';$('dot').className='';}
    failure(e);
  }finally{if(n===readId)$('send').disabled=false;}
}
$('request').onsubmit=e=>{e.preventDefault();show($('path').value.trim());};
$('path').oninput=setExample;
$('path').disabled=false;
for(const b of all('[data-path]'))b.onclick=()=>show(b.dataset.path);
$('copy').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(config.host+readPath($('path').value));
    $('copy').textContent='Copied';setTimeout(()=>$('copy').textContent='Copy URL',1400);
  }catch{notice('Select a valid path and allow clipboard access to copy the URL.');}
};
$('schema').onclick=()=>show(base());
$('rows').onclick=()=>show(base()+'/rows');
$('changes').onclick=()=>show(base()+'/changes?after=0');
$('history').onclick=()=>show(base()+'/rows/'+$('row').value+'/cells/'+$('field').value);
$('table').onchange=()=>{$('cellInputs').hidden=true;show(base());};
$('track').onclick=()=>{
  if($('streamTable').value!==$('table').value){$('streamTable').value=$('table').value;resetFeed();}
  switchView('events');watch();
};

function stop(){
  job++;clearTimeout(timer);pending?.abort();pending=null;watching=false;
  $('watchStatus').textContent='Paused';
  $('watch').textContent=stream?'Resume':'Watch';$('after').disabled=false;
}
function resetFeed(){
  stop();stream?.clear();stream=null;
  $('after').value='0';$('watch').textContent='Watch';
  $('watchStatus').textContent='Ready';$('list').replaceChildren();
  drawFeed();
}
function drawFeed(){
  if(!$('streamTable').value)return;
  const src=stream||feed($('streamTable').value);
  $('after').value=src.after;
  $('next').textContent='Cursor '+src.after;
  $('count').textContent=src.total+(src.total===1?' change':' changes');
  $('endpoint').textContent=src.path;
  const list=$('list');
  const open=new Set(Array.from(list.querySelectorAll('details[open]'),d=>d.dataset.cursor));
  const nodes=src.events.reverse().map(e=>{
    const item=document.createElement('details'), title=document.createElement('summary');
    const cursor=document.createElement('code'), desc=document.createElement('span');
    item.dataset.cursor=e.cursor;item.open=open.has(e.cursor);
    cursor.textContent='#'+e.cursor;
    desc.textContent=[e.version?'v'+e.version:'',e.rowId?'row '+e.rowId.slice(0,8):'',e.revision?'revision '+e.revision:''].filter(Boolean).join(' · ');
    title.append(cursor,e.kind,desc);
    const raw=document.createElement('pre');raw.textContent=json(e);
    item.append(title,raw);
    if(e.kind==='cell' && e.version && e.fieldId && e.rowId){
      const link=document.createElement('button');
      const table=$('streamTable').value;
      link.textContent='Read version '+e.version;
      link.onclick=()=>{
        switchView('requests');$('table').value=table;$('cellInputs').hidden=true;
        show('/v1/tables/'+table+'/rows/'+e.rowId+'/cells/'+e.fieldId+'/versions/'+e.version);
      };
      item.append(link);
    }
    return item;
  });
  if(!nodes.length){
    const el=document.createElement('div');el.className='pad';
    el.textContent=watching?'No visible changes yet.':'Choose Watch to read this table’s history from the cursor above.';
    nodes.push(el);
  }
  list.replaceChildren(...nodes);
}
function watch(){
  stop();notice();
  if(!bearer||!$('streamTable').value)return;
  try{if(!stream||stream.after!==$('after').value)stream=feed($('streamTable').value,$('after').value);}
  catch(e){failure(e);return;}
  $('watch').textContent='Pause';$('after').disabled=true;watching=true;drawFeed();
  const run=job;
  async function poll(){
    if(run!==job)return;
    if(document.hidden){$('watchStatus').textContent='Waiting for tab';return;}
    $('watchStatus').textContent='Watching';
    pending=new AbortController();
    try{
      const data=await get(stream.path,AbortSignal.any([pending.signal,AbortSignal.timeout(12000)]));
      if(run!==job)return;
      const count=stream.take(data);
      if(count)drawFeed();
      timer=setTimeout(poll,count===100?0:1200);
    }catch(e){
      if(run!==job)return;
      stop();failure(e,'feed');
    }
  }
  poll();
}
$('streamTable').onchange=resetFeed;
$('reset').onclick=resetFeed;
$('watch').onclick=()=>watching?stop():watch();
$('after').oninput=()=>{
  $('watch').textContent=stream?.after===$('after').value?'Resume':'Watch';
  $('endpoint').textContent='/v1/tables/'+$('streamTable').value+'/changes?after='+$('after').value;
};
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&watching)watch();
  if(document.hidden && signalChannel){stopSignal();}
  if(!document.hidden&&view==='signals'&&bearer&&!signalChannel)startSignal();
});

function stopSignal(){
  clearInterval(tick);bell.clear();
  if(signalChannel){signalChannel.port1.close();signalChannel.port2.close();signalChannel=null;}
  $('echo').textContent=sample;$('ttl').textContent='Waiting';$('meter').value=0;
}
function startSignal(){
  const channel=new MessageChannel();
  signalChannel=channel;
  channel.port2.onmessage=e=>{
    if(signalChannel!==channel||!bell.receive(e.data))return;
    const now=performance.now(),offset=e.data;
    clearInterval(tick);
    $('echo').replaceChildren(sample.slice(0,offset),document.createElement('b'),sample.slice(offset));
    $('ttl').textContent='Position '+offset;
    $('meter').value=4000;
    tick=setInterval(()=>{
      $('meter').value=Math.max(0,4000-(performance.now()-now));
      if(bell.position()===null){clearInterval(tick);$('meter').value=0;$('echo').textContent=sample;$('ttl').textContent='Expired';}
    },80);
  };
}
$('caret').value=sample;
for(const event of ['click','keyup','select'])$('caret').addEventListener(event,()=>{
  if(view==='signals'&&bearer)signalChannel?.port1.postMessage($('caret').selectionStart);
});
window.addEventListener('pagehide',clearSession);
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});

$('account').onclick=async()=>{
  if(!config)return;
  if(!bearer){
    try{
      $('account').disabled=true;
      sessionStorage.setItem('pims.explorer.panel',view);
      location.assign(await signInUrl(config,callback,sessionStorage));
    }catch{notice('Could not start Cognito. Allow session storage and try again.');$('account').disabled=false;}
  }else{
    const token=bearer;clearSession();$('account').disabled=true;
    try{
      const r=await fetch(config.host+'/v1/session',{method:'DELETE',redirect:'error',cache:'no-store',
        credentials:'omit',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(7000)});
      if(!r.ok && r.status!==401)throw Error();
    }catch{
      notice('Local access cleared. The host did not confirm session termination. The session will expire automatically.');
      $('account').disabled=false;
      return;
    }
    location.replace(signOutUrl(config,config.logout));
  }
};

async function init(){
  for(const b of all('[data-path]'))b.disabled=true;
  const res=await fetch('/auth.json',{cache:'no-store',credentials:'omit',redirect:'error'});
  if(!res.ok)throw Error();
  config=await res.json();
  get=reader(config.host,()=>bearer);setExample();
  const seq=epoch;
  const auth=returning?finishSignIn(config,callback,params,sessionStorage):null;
  const [user,spec,health]=await Promise.allSettled([auth,get('/openapi.json'),get('/healthz')]);
  if(seq!==epoch)return;
  const ready=health.value?.status==='ready';
  $('health').textContent=ready?'Host ready':'Host unavailable';$('dot').classList.toggle('on',ready);
  identity();$('send').disabled=false;
  if(!returning){await show('/healthz');return;}
  try{
    const page=sessionStorage.getItem('pims.explorer.panel');
    sessionStorage.removeItem('pims.explorer.panel');
    if(!user.value)throw Error();
    scope=sessionScope(spec.value);
    const data=await exchange(config.host,user.value.jwt,scope);
    if(seq!==epoch)return;
    bearer=data.access_token;
    const until=new Date(Date.now()+data.expires_in*1000);
    expiry=setTimeout(()=>{clearSession();notice('Session expired. Sign in to continue.');},data.expires_in*1000);
    identity(user.value.username+' · Read only until '+until.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));
    $('intro').textContent='Select a table to read its definition, rows or changes. Choose Rows to inspect a cell’s history.';
    await show('/v1/tables');
    if(page==='events'||page==='signals')switchView(page);
  }catch{
    clearSession();
    notice('Sign-in could not finish. Check the host and try again with Cognito.');
  }
}
init().catch(()=>{notice('Cannot connect to the local configuration. Reload to try again.');});
