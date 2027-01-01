// A DOM and Fetch fixture for the module under test. No browser, account or network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

class Element {
  value=''; dataset={}; children=[]; textContent=''; listeners={};
  classList={toggle(){}};
  constructor(tag=''){this.tag=tag;}
  replaceChildren(...nodes){
    this.children=nodes;this.textContent='';
    if(this.tag==='select')this.value=nodes[0]?.value??'';
  }
  addEventListener(type,f){this.listeners[type]=f;}
  append(...nodes){this.children.push(...nodes);}
  setAttribute(){} removeAttribute(){} toggleAttribute(){}
  querySelectorAll(){return [];}
}
async function wait(test){
  for(let i=0;i<200;i++){if(test())return;await sleep(10);}
  throw Error('Missing expected UI state');
}
test('Viewer module with isolated fixtures: change → version, pause, denial, signal, sign-out',async t=>{
  const html=await readFile(new URL('./index.html',import.meta.url),'utf8');
  const fields=new Map();
  for(const m of html.matchAll(/<(\w+)\b[^>]*\sid="([^"]+)"[^>]*>/g)){
    const field=new Element(m[1]);
    field.value=m[0].match(/value="([^"]*)"/)?.[1]??'';
    field.hidden=m[0].includes(' hidden');
    fields.set(m[2],field);
  }
  const $=id=>{assert.ok(fields.has(id),id);return fields.get(id);};
  const group=key=>Array.from(html.matchAll(new RegExp('data-'+key+'="([^"]+)"','g')),m=>{
    const b=new Element();b.dataset[key]=m[1];return b;
  });
  const nav=group('page'),paths=group('path');
  globalThis.document={hidden:false,addEventListener(){},getElementById:$,createElement:tag=>new Element(tag),
    querySelectorAll:q=>q==='nav button'?nav:paths};
  globalThis.window=new Element();
  globalThis.Option=class {constructor(label,value){this.label=label;this.value=value;}};
  const origin='http://127.0.0.1:4198';
  const config={host:'http://127.0.0.1:8081',domain:'https://provider.invalid',issuer:'https://issuer.invalid',
    clientId:'test',logout:origin+'/'};
  const memory=new Map([['pims.cognito.pending',JSON.stringify({...config,state:'match',nonce:'test',
    redirect:origin+'/',deadline:Date.now()+10000,verifier:'test'})]]);
  globalThis.sessionStorage={getItem:k=>memory.get(k)??null,removeItem:k=>memory.delete(k)};
  globalThis.location={origin,search:'?code=fixture&state=match',replace(){}};
  globalThis.history={replaceState(){}};
  const table=randomUUID(),row=randomUUID(),field=randomUUID();
  const root='/v1/tables/'+table, cell=root+'/rows/'+row+'/cells/'+field;
  const data=new Map([
    ['/auth.json',config],['/healthz',{status:'ready'}],
    ['/openapi.json',{paths:{'/v1/tables':{get:{}},'/v1/tables/{tableId}/changes':{get:{}}}}],
    ['/v1/token',{access_token:'opaque',expires_in:60,scope:'tables:read'}],
    ['/v1/tables',{tables:[{name:'Notes',id:table}]}],
    [root,{fields:[{id:field,name:'Body'}]}],[root+'/rows',{rows:[{id:row,values:{[field]:'first'}}]}],
    [cell,{version:2}],[cell+'/versions/2',{state:{value:'saved'}}],
    [root+'/changes?after=0',{changes:[{rowId:row,fieldId:field,kind:'cell',version:2,cursor:'5'}],nextCursor:'5'}]
  ]);
  const calls=[];
  globalThis.fetch=async(url,options={})=>{
    const path=url.replace(config.host,'');calls.push([options.method||'GET',path]);
    if(url===config.domain+'/oauth2/token'){
      const claims={iss:config.issuer,nonce:'test',aud:config.clientId,token_use:'id',sub:'test',exp:Math.ceil(Date.now()/1000)+60};
      return Response.json({id_token:'fixture.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture'});
    }
    if(path==='/v1/session')return new Response(null,{status:204});
    if(path.startsWith('/v1/')&&path!=='/v1/token')assert.equal(options.headers.Authorization,'Bearer opaque');
    if(!data.has(path))return Response.json({error:'hidden'},{status:404});
    return Response.json(data.get(path));
  };
  const hook=registerHooks({resolve(specifier,context,next){
    if(specifier==='./cognito.js')return next(new URL('../table/cognito.js',import.meta.url).href,context);
    return next(specifier,context);
  }});
  t.after(()=>{window.listeners.pagehide?.();hook.deregister();});
  await import('./app.mjs');
  await wait(()=>$('table').value===table);
  assert.equal(memory.size,0);
  assert.equal($('account').textContent,'Sign out');
  await $('rows').onclick();
  assert.equal($('cellInputs').hidden,false);
  await $('history').onclick();
  assert.equal(JSON.parse($('json').textContent).version,2);
  $('track').onclick();
  await wait(()=>$('next').textContent==='Cursor 5');
  assert.equal($('watch').textContent,'Pause');
  $('watch').onclick();
  assert.equal($('watch').textContent,'Resume');
  const button=$('list').children[0].children.at(-1);
  assert.equal(button.textContent,'Read version 2');
  button.onclick();
  await wait(()=>$('json').textContent.includes('saved'));
  assert.equal($('path').value,cell+'/versions/2');
  nav[1].onclick();
  $('watch').onclick();
  await wait(()=>$('notice').textContent.includes('unavailable'));
  assert.equal($('watcher').hidden,true);
  assert.equal($('json').textContent,'');
  assert.equal($('list').children.length,0);
  assert.equal($('table').value,'');
  assert.ok(calls.some(([,p])=>p===root+'/changes?after=5'));
  nav[2].onclick();
  const prior=calls.length;
  $('caret').selectionStart=4;
  $('caret').listeners.click();
  await wait(()=>$('ttl').textContent==='Position 4');
  assert.equal(calls.length,prior);
  await $('account').onclick();
  assert.equal($('experiment').hidden,true);
  assert.deepEqual(calls.filter(([verb])=>verb!=='GET'),[
    ['POST',config.domain+'/oauth2/token'],['POST','/v1/token'],['DELETE','/v1/session']]);
});
