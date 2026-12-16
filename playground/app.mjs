const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = value => String(value).replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const json = x => JSON.stringify(x, null, 2);
const oneLine = x => JSON.stringify(x);
const show = x => typeof x === 'string' ? x : oneLine(x);
const titleCase = s => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
const bytes = id => Uint8Array.from(atob($('#' + id).textContent), ch => ch.charCodeAt(0));
const receipt = JSON.parse(new TextDecoder().decode(bytes('receipt')));
const releases = [...receipt.packages].sort((a,b) => fixture(a).title.localeCompare(fixture(b).title));
const storageKey = 'pims.playground.aliases.v1';
function readSaved() {
  try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; }
}
const aliases = assignAliases(releases, readSaved());
const alias = item => aliases.get(pinKey(item));
const draftKey = () => pinKey(current()) + mode;
const current = () => releases[selected];
const drafts = new Map();
const history = [];
const modal = $('#modal');
let selected = 0, mode = 'edit', busy = false, ready = false, fatal = false;
let worker, serial = 0, revision = 0, toastTimer, activeHistory;
const waiting = new Map();

function toast(message) {
  clearTimeout(toastTimer);
  $('#toasts').textContent = message;
  $('#toasts').classList.add('on');
  toastTimer = setTimeout(() => $('#toasts').classList.remove('on'), 2500);
}

function square(action, symbol, title) {
  return '<button class="square" data-action="'+action+'" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+icon(symbol,16)+'</button>';
}
function setEngine(text, state) {
  $('#status').className = 'status ' + state;
  $('#status').innerHTML = '<span></span>' + esc(text);
}
function stopEngine() {
  worker?.terminate();
  fatal = true;
  ready = false;
  for (const q of waiting.values()) q.reject(Error('The local engine stopped.'));
  waiting.clear();
  setEngine('Engine stopped', 'bad');
  $('#result').innerHTML = '<div class="notice error"><b>Engine unavailable</b><p>Open the original HTML in a current desktop browser with WebAssembly and workers enabled.</p><button class="btn" data-action="restart">Restart engine</button></div>';
  $('#run').disabled = true;
  if (labActive) $('#lab').innerHTML='<div class="loading">The local engine stopped. <button class="btn" data-lab="reload">Reload playground</button></div>';
}
function startEngine() {
  setEngine('Loading engine', '');
  fatal = false;
  const url = URL.createObjectURL(new Blob([bytes('worker')], { type: 'text/javascript' }));
  worker = new Worker(url);
  const startup = setTimeout(stopEngine, 12000);
  worker.onerror = e => { console.error('Playground worker:', e.message,e.lineno,e.colno); clearTimeout(startup); URL.revokeObjectURL(url); stopEngine(); };
  worker.onmessage = ({ data }) => {
    if (data.ready) {
      clearTimeout(startup);
      URL.revokeObjectURL(url);
      ready = true;
      setEngine('Running locally','good');
      document.body.dataset.ready = 'yes';
      if (labActive) loadLab(); else run();
      return;
    }
    const pending = waiting.get(data.request);
    if (!pending) return;
    waiting.delete(data.request);
    if (data.error) pending.reject(Error(data.error));
    else pending.resolve(data.value);
  };
}
async function invoke(pin, method, args) {
  const request = ++serial;
  const timer = setTimeout(stopEngine, 4000);
  try {
    return await new Promise((resolve,reject) => {
      waiting.set(request, { resolve, reject });
      worker.postMessage({ request, pin, method, args });
    });
  } finally { clearTimeout(timer); }
}

function initial(item, tab, example) {
  const ex = fixture(item);
  const [base, left, right, settings] = example
    ? tab === 'merge' ? example.slice(1) : [example[1], example[2], null, example[3]]
    : [ex.base, ex.input, ex.right, {}];
  return {
    base: oneLine(base), left: show(left), right: show(right),
    leftKind: typeof left === 'string' ? 'text' : 'json',
    rightKind: typeof right === 'string' ? 'text' : 'json',
    settings: json(settings ?? {}), open: !!settings && Object.keys(settings).length > 0,
    raw: ex.kind === 'generic', method: 'validate', args: json(sampleArgs(item, 'validate'))
  };
}
function draft() {
  if (!drafts.has(draftKey())) drafts.set(draftKey(),initial(current(),mode));
  return drafts.get(draftKey());
}
function catalog() {
  const query = $('#filter').value.trim().toLowerCase();
  $('#total').textContent = releases.length;
  $('#catalog').innerHTML = releases.map((item,index) => {
    const ex = fixture(item);
    if (![ex.title,item.name,alias(item),item.id,item.version].some(v => v.toLowerCase().includes(query))) return '';
    return '<button class="package" data-package="'+index+'" aria-current="'+(selected===index)+'">'+
      '<span class="typeicon '+ex.kind+'">'+icon(ex.icon,20)+'</span><span class="pkgtext"><b>'+esc(ex.title)+'</b>'+
      '<small class="typekey">v'+esc(item.version)+' <span>·</span> '+shortId(item,releases)+'</small>'+
      (alias(item) !== assignAliases([item]).get(pinKey(item)) ? '<small class="alias">as '+esc(alias(item))+'</small>' : '')+
      '</span>' + (selected === index ? icon('check',15) : '')+'</button>';
  }).join('') || '<p class="empty">No matching releases.</p>';
}
function renderHistory() {
  $('#clear-history').hidden = !history.length;
  $('#history').innerHTML = history.map((item,i) =>
    '<button class="historyitem" data-history="'+i+'" title="'+esc('Restore '+item.title+' · '+item.outcome)+'" aria-current="'+(activeHistory===item)+'">'+
    '<span class="tiny '+item.status+'">'+icon(item.status==='ok'?'check':'alert',13)+'</span>'+
    '<span class="pkgtext"><b>'+esc(item.title)+'</b><small>'+esc(alias(releases[item.selected]))+' · '+esc(item.mode==='api'?'API':titleCase(item.mode))+'</small></span>'+
    '<time>'+esc(item.time)+'</time></button>').join('') || '<p class="empty">Your next run will appear here.</p>';
}

function hero() {
  const item = current(), ex = fixture(item);
  document.body.dataset.kind = ex.kind;
  $('#hero').innerHTML = '<div class="heading"><div class="title"><h1>'+esc(ex.title)+'</h1>'+
    '<span class="version">v'+esc(item.version)+'</span><button class="verified" data-action="details" title="Verified at export">'+icon('verified',16)+'Verified</button></div>'+
    '<div class="identity"><button class="mono" title="Set local alias" data-action="alias"><span>as</span> '+esc(alias(item))+icon('pencil',13)+'</button>'+
    '<span class="split"></span><button title="Copy full type ID" data-action="copy-id" class="mono hash">'+shortId(item,releases)+'… '+icon('copy',13)+'</button></div></div>'+
    '<button data-action="details" class="btn details">'+icon('box')+'Package details</button>';
}
function presets() {
  const ex = fixture(current());
  const rows = mode === 'api' ? Object.keys(methods).map(name=>[name]) : ex[mode+'Examples'];
  $('#presetsButton').hidden = !rows.length;
  $('#examples').innerHTML = rows.map(([title],i) => '<button data-example="'+i+'">'+esc(title)+'</button>').join('');
  toggleExamples(false);
}
function toggleExamples(open) {
  $('#examples').hidden = !open;
  $('#presetsButton').setAttribute('aria-expanded', String(open));
}

function inputField(side, name) {
  const state = draft(), kind = state[side+'Kind'];
  const who = mode === 'merge' ? '<span class="avatar '+side+'">'+name[0]+'</span>' : '';
  const switcher = ['text','json'].map(k => '<button data-switch="'+side+'" data-kind="'+k+'" aria-pressed="'+(kind===k)+'">'+(k==='text'?'Text':'JSON')+'</button>').join('');
  return '<div class="field"><div class="labelrow"><label for="'+side+'">'+who+name+'</label><div class="switch">'+switcher+'</div></div>'+
    (kind === 'text' ? '<input type="text" id="'+side+'" data-field="'+side+'" class="entry mono" value="'+esc(state[side])+'" autocomplete="off" spellcheck="false">'
      : '<textarea spellcheck="false" rows="3" id="'+side+'" data-field="'+side+'" class="entry mono">'+esc(state[side])+'</textarea>')+'</div>';
}

function parseObject(value) {
  const obj = parseBox(value,'Settings');
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('Settings must be a JSON object.');
  return obj;
}
function fieldSettings() {
  const state = draft(), schema = current().settingsSchema, keys = Object.keys(schema.properties);
  let obj, rawError='';
  try { obj=parseObject(state.settings); } catch(e) { state.raw=true; obj={}; rawError=e.message; }
  const count = Object.keys(obj).length;
  const schemaFields = keys.map((key,i) => {
    const config = schema.properties[key], text = esc(titleCase(key));
    if (config?.type === 'integer') {
      return '<div class="setting"><label for="set'+i+'">'+text+'<code>'+esc(key)+'</code></label>'+
        '<input id="set'+i+'" class="entry mono" data-setting="'+i+'" type="number" min="0" step="1" value="'+esc(obj[key]??'')+'" placeholder="No limit"></div>';
    }
    if (config?.type === 'boolean') {
      return '<div class="setting"><label for="set'+i+'">'+text+'<code>'+esc(key)+'</code></label>'+
        '<input id="set'+i+'" data-setting="'+i+'" type="checkbox" role="switch" '+((obj[key]??config.default)?'checked':'')+'></div>';
    }
    return '';
  }).join('');
  return '<details id="settings" '+(state.open?'open':'')+'><summary>'+icon('sliders',16)+'Field settings<span id="overrides">'+
    (count?count+' set':'Defaults')+'</span>'+icon('down',15)+'</summary><div class="settingsbody">'+
    (state.raw ? '<label class="sr" for="rawsettings">Settings JSON</label><textarea id="rawsettings" data-field="settings" class="entry mono" rows="4" spellcheck="false">'+esc(state.settings)+'</textarea><small>'+esc(rawError)+'</small>' : schemaFields)+
    '<div class="tools">'+(fixture(current()).kind==='generic'?'':'<button data-action="raw">'+(state.raw?'Use controls':'Edit JSON')+'</button>')+
    '<button data-action="schema">View schema</button></div></div></details>';
}

function editor() {
  const state = draft(), ex = fixture(current());
  const label = mode==='edit'?'Run edit':mode==='merge'?'Run merge':'Run method';
  const row = '<div class="labelrow"><label for="base">'+(mode==='edit'?'Current value':'Shared base')+'</label><span class="language">JSON</span></div>';
  const standard = '<div class="field">'+row+'<textarea spellcheck="false" id="base" data-field="base" class="entry mono base" rows="2">'+esc(state.base)+'</textarea></div>'+
    inputField('left',mode==='edit'?'Input':'Alice')+
    (mode==='merge'?inputField('right','Bob'):'<div class="quick">'+ex.quick.map(v=>'<button data-quick="'+esc(v)+'">'+esc(v)+'</button>').join('')+'</div>')+
    fieldSettings();
  const api = '<div class="field"><label for="method">Method</label><select class="entry mono" id="method">'+
    Object.keys(methods).map(m=>'<option value="'+m+'" '+(state.method===m?'selected':'')+'>'+m+'('+methods[m].join(', ')+')</option>').join('')+'</select></div>'+
    '<div class="field"><div class="labelrow"><label for="args">Arguments</label><span class="language">JSON array</span></div>'+
    '<textarea id="args" class="entry mono" data-field="args" rows="10" spellcheck="false">'+esc(state.args)+'</textarea></div>'+
    '<div class="tools"><button data-action="format">Format JSON</button><button data-action="schema">View schema</button></div>';
  $('#editor').innerHTML = '<div class="panelhead"><h2>'+icon('input',18)+(mode==='edit'?'Input':mode==='merge'?'Concurrent edits':'Method call')+'</h2>'+
    '<button class="subtle" data-action="reset">'+icon('reset',15)+'Reset</button></div><div class="body">'+(mode==='api'?api:standard)+'</div>'+
    '<div class="runbar"><button id="run" class="btn primary" data-action="run" '+(busy||!ready?'disabled':'')+'>'+icon('play',15)+label+'<kbd>Ctrl '+icon('enter',12)+'</kbd></button></div>';
  if ($('#settings')) $('#settings').ontoggle = e => { state.open = e.target.open; };
}

function parseBox(text,label) {
  try { return JSON.parse(text); } catch { throw Error(label+' must be valid JSON. Check quotes, brackets and commas.'); }
}
function scenario(data) {
  if (mode==='api') {
    const args = parseBox(data.args,'Arguments');
    if (!Array.isArray(args) || args.length !== methods[data.method].length)
      throw Error('Pass '+methods[data.method].length+' arguments as an array for '+data.method+'('+methods[data.method].join(', ')+').');
    return { mode, method:data.method, args };
  }
  const input = key => data[key+'Kind']==='json' ? parseBox(data[key],key==='right'?'Bob’s input':'Input') : data[key];
  return {
    mode, settings:parseObject(data.settings), base:parseBox(data.base,'Current value'),
    left:input('left'), right:mode==='merge'?input('right'):undefined
  };
}

function durationLabel(seconds) {
  const h=Math.floor(seconds/3600), m=Math.floor(seconds/60)%60, s=seconds%60;
  return [h?h+' hr':'',m?m+' min':'',s||!seconds?s+' sec':''].filter(Boolean).join(' ');
}
function dial(seconds) {
  const offset = seconds%3600 || (seconds ? 3600 : 0);
  const angle = offset/10;
  const ticks = Array.from({length:60},(_,i) =>
    '<line x1="64" y1="14" x2="64" y2="'+(i%5?'17':'20')+'" stroke-width="'+(i%5?'1':'1.7')+'" transform="rotate('+i*6+' 64 64)" />').join('');
  return '<svg class="dial" width="127" height="127" viewBox="0 0 128 128" aria-hidden="true">'+
    '<circle fill="white" cx="64" cy="64" r="57"/><circle fill="none" stroke="#dedafc" stroke-width="6" cx="64" cy="64" r="57"/>'+
    '<circle fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" pathLength="360" stroke-dasharray="'+angle+' 360" cx="64" cy="64" r="57" transform="rotate(-90 64 64)"/>'+
    '<g stroke="#a39cc7">'+ticks+'</g><path d="M64 64V29" stroke="currentColor" stroke-linecap="round" stroke-width="3.5" transform="rotate('+angle+' 64 64)"/>'+
    '<circle fill="currentColor" cx="64" cy="64" r="5"/><circle fill="white" cx="64" cy="64" r="1.7"/></svg>';
}
function present(value) {
  const ex=fixture(current());
  if (ex.kind==='duration' && Number.isSafeInteger(value?.seconds)) return esc(durationLabel(value.seconds));
  if (ex.kind==='tags' && Array.isArray(value)) return value.length
    ? '<span class="tags">'+value.map(tag=>'<span>'+icon('tag',14)+esc(tag)+'</span>').join('')+'</span>'
    : 'Empty set';
  return '<code>'+esc(oneLine(value))+'</code>';
}
function traceRows(trace) {
  return '<section class="trace"><div class="tracetitle"><h3>Execution trace</h3><button class="subtle" data-action="trace">Expand all</button></div>'+
    trace.map(entry=>{
      const {method, label, value, error, args}=entry;
      const fail = error || (value===false && method==='validate');
      const review = value?.kind==='NeedsReview';
      const short=error?'Failed':(value?.kind??oneLine(value));
      return '<details class="step"><summary><span class="tiny '+(fail?'error':review?'review':'ok')+'">'+icon(fail||review?'alert':'check',13)+'</span>'+
        '<code>'+method+'</code><small>'+esc(label??'')+'</small><span class="returned" title="'+esc(short)+'">'+esc(short)+'</span>'+icon('down',15)+'</summary>'+
        '<div class="tracebody"><strong>'+method+'('+methods[method].join(', ')+')</strong><pre>'+esc(json(args))+'</pre><strong>'+(error?'Error':'Return value')+'</strong><pre>'+esc(error??json(value))+'</pre></div></details>';
    }).join('')+'</section>';
}
function result(data) {
  const {status,trace,value,branches,message}=data;
  const ok=status==='ok', review=status==='review', api=mode==='api', has=Object.hasOwn(data,'value');
  const summary=ok ? api?'Returned':mode==='merge'?'Merged':'Valid' :review?'Needs review':status==='invalid'?'Invalid':'Run failed';
  let html='<div class="panelhead"><h2>'+icon('output',18)+'Result <span class="badge '+status+'">'+icon(ok?'check':'alert',14)+summary+'</span></h2>'+
    (has?'<button class="subtle" data-action="copy-result">'+icon('copy',15)+'Copy JSON</button>':'')+'</div><div class="resultbody">';
  if (message) {
    const failure = trace.at(-1);
    let guidance = '';
    if (failure?.error && failure.method === 'interpret') {
      const settings = failure.args[2], ex=fixture(current());
      const maximum = ex.kind==='duration' ? settings?.maxSeconds : ex.kind==='tags' ? settings?.maxTags : undefined;
      const limit = Number.isSafeInteger(maximum) ?
        'The field allows up to '+maximum.toLocaleString()+(ex.kind==='duration'?' seconds. ':' tags. ') : '';
      guidance='<small>'+esc(limit + ex.help)+'</small>';
    }
    html+='<div class="notice '+status+'"><b>'+icon('alert')+(review?'Review required':status==='invalid'?'Invalid value':'Check your inputs')+'</b><p>'+esc(message)+'</p>'+
      (review?'<small>Alice’s edit stays committed while Bob’s edit waits for review.</small>':guidance)+'</div>';
  }
  if (branches) html+='<div class="branches">'+branches.map((v,i)=>'<div><small>'+(i?'Bob':'Alice')+'</small><b>'+present(v)+'</b></div>').join('')+'</div>';
  if (api && has) html+='<div class="apiresult"><small>Return value</small><pre>'+esc(json(value))+'</pre></div>';
  if (!api && ok) {
    html+='<div class="preview"><div class="primaryvalue"><small>'+(branches?'Merged value':'New value')+'</small><div class="big">'+present(value)+'</div><code>'+esc(oneLine(value))+'</code></div>'+
      (fixture(current()).kind==='duration'?dial(value.seconds):'')+'</div>';
  }
  if (trace.length) html+=traceRows(trace);
  html+='</div>';
  if (ok && !api) html+='<div class="continue"><button class="subtle" data-action="chain">Use result as current value '+icon('arrow',15)+'</button></div>';
  $('#result').classList.remove('stale');
  $('#result').innerHTML=html;
  $('#announce').textContent=summary+' '+(message??oneLine(value));
}

function record(data,state) {
  const value=data.value;
  const outcome = data.message ?? (fixture(current()).kind==='duration' && Number.isSafeInteger(value?.seconds)
    ? durationLabel(value.seconds) : oneLine(value));
  const title = mode==='api'?state.method+'()':mode==='merge'?state.left+' / '+state.right:
    state.left+(data.status==='ok'?' → '+outcome:'');
  if (history[0]?.selected===selected && history[0]?.mode===mode &&
      JSON.stringify(state)===JSON.stringify(history[0].state)) history.shift();
  activeHistory={selected,mode,title:(title || '(empty)').slice(0,100),outcome:outcome.slice(0,130),status:data.status,state,
    time:new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',hour12:false})};
  history.unshift(activeHistory);
  if (history.length>30) history.pop();
  renderHistory();
}
let last;
async function run() {
  if (!ready || busy) return;
  busy=true;
  const version=++revision, state={...draft()}, pin=pinOf(current());
  $('#run').disabled=true;
  let report;
  try {
    report=await evaluateCase((op,args)=>invoke(pin,op,args),scenario(state));
  } catch(e) { report={ status:'error',message:e.message,trace:[] }; }
  busy=false;
  if (fatal) return;
  $('#run').disabled=false;
  if (version!==revision) return;
  last=report;
  result(report);
  record(report,state);
}
function dirty() {
  revision++;
  activeHistory=undefined;
  $('#result').classList.add('stale');
  $$('#result [data-action="chain"]').forEach(b=>b.disabled=true);
  renderHistory();
}
function render() {
  revision++;
  last=null;
  hero(); catalog(); presets(); editor(); renderHistory();
  $$('nav button').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.mode)));
  $('#result').classList.remove('stale');
  $('#result').innerHTML='<div class="loading">Preparing type…</div>';
  if (fatal) { stopEngine(); return; }
  if (ready && !busy) run();
  else if (busy) {
    const token=revision;
    const check = () => {
      if (token!==revision || !ready) return;
      if (!busy) run(); else setTimeout(check,30);
    };
    setTimeout(check,30);
  }
}

function dialog(title,content) {
  modal.innerHTML='<div class="dialoghead"><h2 id="modal-title">'+esc(title)+'</h2>'+square('dismiss','close','Close')+'</div>'+
    '<div class="dialogbody">'+content+'</div>';
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
}
function info(label,text) {
  return '<div class="info"><b>'+esc(label)+'</b><code>'+esc(text)+'</code></div>';
}
function packageDetails() {
  const p=current();
  dialog('Package details','<div class="packhead"><span class="typeicon '+fixture(p).kind+'">'+icon('box',20)+'</span><b>'+esc(p.name)+'</b><code>v'+esc(p.version)+'</code></div>'+
    '<p class="trust">'+icon('verified',18)+'Verified when this playground was built</p>'+
    '<p>The host checked the creation record, signing history, release signature and both digests against the pinned installation. This snapshot contains '+p.rotations+' key rotation'+(p.rotations===1?'':'s')+'.</p>'+
    info('Type ID',p.id)+info('Archive digest',p.digest)+info('Manifest digest',p.manifestDigest)+
    '<p>API '+esc(p.apiVersion)+' · Local alias <code>'+esc(alias(p))+'</code></p>'+
    '<details><summary>Field settings schema '+icon('down')+'</summary><pre>'+esc(json(p.settingsSchema))+'</pre></details>'+
    '<div class="dialogfoot"><button class="btn" data-action="alias">Edit alias</button><button data-action="copy-pin" class="btn primary">'+icon('copy')+'Copy release pin</button></div>');
}
function aliasDialog() {
  const p=current();
  dialog('Local alias','<p>Give <b>'+esc(p.name)+'</b> v'+esc(p.version)+' a JavaScript name. Other developers can use different names for the same signed release.</p>'+
    '<label for="alias">Export as</label><input class="entry mono" id="alias" maxlength="96" spellcheck="false" autocapitalize="none" autocomplete="off" value="'+esc(alias(p))+'">'+
    '<p class="inlineError" role="alert"></p><pre id="snippet"></pre>'+info('Type ID stays fixed',p.id)+
    '<div class="dialogfoot"><button class="btn" data-action="dismiss">Cancel</button><button id="save-alias" class="btn primary" data-action="save">Save alias</button></div>');
  $('#alias').focus(); $('#alias').select(); checkAlias();
}
function checkAlias() {
  const value=$('#alias').value.trim();
  const problem=aliasProblem(value, releases.filter(r=>r!==current()).map(alias));
  $('#save-alias').disabled=!!problem;
  $('.inlineError').textContent=problem;
  $('#snippet').textContent=problem?'Choose a valid local name.':'import { '+value+' } from "./pims-types.mjs"';
  return problem?null:value;
}
function saveAlias() {
  const name=checkAlias();
  if (!name) return;
  aliases.set(pinKey(current()),name);
  let text='Alias saved in this browser';
  try {
    localStorage.setItem(storageKey,JSON.stringify({...readSaved(),...Object.fromEntries(aliases)}));
  } catch { text='Alias saved for this session only'; }
  modal.close(); hero(); catalog(); renderHistory(); toast(text);
}
function snippet() {
  const name=alias(current());
  const localName=name==='localType'?'myType':'localType';
  const args=sampleArgs(current(),'validate');
  return 'import { '+name+' as '+localName+' } from "./pims-types.mjs"\n'+
    'import { loadTypes } from "./host/types/registry.js"\n\n'+
    'const types = await loadTypes(".pims/types",\n  "'+receipt.fingerprint+'")\n'+
    'console.log(types.run('+localName+', "validate", '+oneLine(args[0])+', {}))';
}
function exportDialog() {
  dialog('Export bindings','<p>Each export is a frozen release pin. Use any local variable name when you import it. The host checks all four fields when you call a method.</p>'+
    '<div class="aliaslist">'+releases.map((p,index)=>'<button data-alias="'+index+'"><span>'+esc(p.name)+' <small>v'+esc(p.version)+' · '+shortId(p,releases)+'</small></span>'+icon('arrow',14)+'<code>'+esc(alias(p))+'</code>'+icon('pencil',14)+'</button>').join('')+'</div>'+
    '<h3>Use with the PIMS registry</h3><p>Place the download and this example together in the PIMS root. Run the example as a Node.js module.</p><pre>'+esc(snippet())+'</pre>'+
    '<p>The file includes references only. You still need the matching releases installed.</p>'+
    '<div class="dialogfoot"><button class="btn" data-action="copy-snippet">'+icon('copy')+'Copy example</button><button class="btn primary" data-action="download">'+icon('download')+'pims-types.mjs</button></div>');
}

function helpDialog() {
  dialog('About this playground','<p>This file runs the signed releases from a verified PIMS installation. Each operation starts a fresh QuickJS runtime. No table, issuer or server connection is involved.</p>'+
    '<h3>Edit</h3><p>Supply a JSON value and an input. The trace shows the edit the type understood, the new value, validation and a snapshot diff. Use the result to try another edit.</p>'+
    '<h3>Merge</h3><p>Both people start from the same value. Alice commits first. The type decides how to apply Bob’s change or whether to ask for review.</p>'+
    '<h3>API console</h3><p>Call any one of the five methods with a JSON argument array. The Examples menu loads a sample for each method.</p>'+
    '<h3>Local data</h3><p>Aliases stay in browser storage when available. The last 30 runs live in this tab until reload. Click a run to repeat it. Press Ctrl + Enter to run or / to search.</p>'+
    info('Installation fingerprint',receipt.fingerprint)+info('QuickJS engine',receipt.engineDigest)+
    '<p>Rebuild the HTML after changing the installation. Share this file only with people who should receive the included type code.</p>'+
    '<details><summary>Third-party licenses '+icon('down')+'</summary><pre>'+esc($('#license').content.textContent)+'</pre></details>');
}
async function copy(text,button) {
  try {
    await navigator.clipboard.writeText(text);
    const previous=button.innerHTML;
    button.innerHTML=icon('check',15)+'Copied';
    setTimeout(()=>button.innerHTML=previous,1300);
  } catch {
    dialog('Copy text','<textarea class="entry mono" rows="10" readonly>'+esc(text)+'</textarea>');
    modal.querySelector('textarea').select();
  }
}
function download() {
  const url=URL.createObjectURL(new Blob([bindingSource(releases,aliases)],{type:'text/javascript'}));
  const a=document.createElement('a'); a.href=url; a.download='pims-types.mjs';
  a.click(); setTimeout(()=>URL.revokeObjectURL(url),5000);
}

function setMethod(method) {
  Object.assign(draft(),{method, args:json(sampleArgs(current(),method))});
  render();
}
function updateOverride() {
  let count;
  try { count=Object.keys(parseObject(draft().settings)).length; } catch { count=null; }
  $('#overrides').textContent=count===null?'Check JSON':count?count+' set':'Defaults';
}
function updateSetting(field) {
  const config=Object.entries(current().settingsSchema.properties)[Number(field.dataset.setting)];
  const [name,schema]=config;
  const obj=parseObject(draft().settings);
  if (schema.type==='boolean') {
    if (field.checked===schema.default) delete obj[name]; else obj[name]=field.checked;
  } else if (field.value==='') delete obj[name]; else obj[name]=Number(field.value);
  draft().settings=json(obj); updateOverride(); dirty();
}

document.addEventListener('input', e => {
  const field=e.target;
  if (field.id==='alias') return checkAlias();
  if (field.id==='filter') return catalog();
  if (field.hasAttribute('data-setting')) return updateSetting(field);
  if (field.dataset.field) {
    draft()[field.dataset.field]=field.value;
    if (field.dataset.field==='settings') updateOverride();
    dirty();
  }
});
document.addEventListener('change', e => {
  if (e.target.id==='method') setMethod(e.target.value);
});
function setPackage(index) {
  selected=index;
  document.body.classList.remove('drawer');
  $('#filter').value='';
  render();
}
function selection(button) {
  if (button.dataset.lab) return;
  if (labActive && button.dataset.action==='help') return labHelp();
  const d=button.dataset;
  if (d.package!==undefined) return setPackage(Number(d.package));
  if (d.alias!==undefined) {
    modal.close();
    if (selected!==Number(d.alias)) setPackage(Number(d.alias));
    return aliasDialog();
  }
  if (d.mode) { mode=d.mode; render(); return; }
  if (d.example!==undefined) {
    if (mode==='api') return setMethod(Object.keys(methods)[Number(d.example)]);
    drafts.set(draftKey(),initial(current(),mode,fixture(current())[mode+'Examples'][d.example]));
    render(); return;
  }
  if (d.switch) {
    const state=draft(), side=d.switch;
    if (state[side+'Kind']===d.kind) return;
    if (d.kind==='json') state[side]=oneLine(state[side]);
    else {
      try { state[side]=show(JSON.parse(state[side])); } catch {}
    }
    state[side+'Kind']=d.kind;
    editor(); dirty(); $('#'+side).focus(); return;
  }
  if (d.quick!==undefined) {
    Object.assign(draft(),{left:d.quick,leftKind:'text'});
    editor(); run(); return;
  }
  if (d.history!==undefined) {
    const item=history[Number(d.history)];
    selected=item.selected; mode=item.mode;
    drafts.set(draftKey(), {...item.state});
    document.body.classList.remove('drawer');
    $('#filter').value=''; render(); return;
  }
  switch (d.action) {
    case 'menu': document.body.classList.toggle('drawer'); break;
    case 'clear': history.length=0; renderHistory(); break;
    case 'run': run(); break;
    case 'restart': startEngine(); break;
    case 'reset': drafts.delete(draftKey()); render(); break;
    case 'chain': if (last?.status==='ok') { draft().base=oneLine(last.value); editor(); dirty(); $('#left').select(); } break;
    case 'format':
      try { draft().args=json(parseBox(draft().args,'Arguments')); editor(); }
      catch(e) { toast(e.message); }
      break;
    case 'raw': draft().raw=!draft().raw; draft().open=true; editor(); break;
    case 'schema': dialog('Field settings schema','<pre>'+esc(json(current().settingsSchema))+'</pre>'); break;
    case 'trace': {
      const expand=button.textContent==='Expand all';
      $$('.step').forEach(step=>step.open=expand);
      button.textContent=expand?'Collapse all':'Expand all'; break;
    }
    case 'examples': toggleExamples($('#examples').hidden); break;
    case 'alias': aliasDialog(); break;
    case 'save': saveAlias(); break;
    case 'details': packageDetails(); break;
    case 'help': helpDialog(); break;
    case 'bindings': exportDialog(); break;
    case 'download': download(); break;
    case 'copy-result': copy(json(last.value),button); break;
    case 'copy-id': copy(current().id,button); break;
    case 'copy-pin': copy(json(pinOf(current())),button); break;
    case 'copy-snippet': copy(snippet(),button); break;
    case 'dismiss': modal.close(); break;
  }
}
document.addEventListener('click',e => {
  const button=e.target.closest('button');
  if (button?.dataset.action!=='examples') toggleExamples(false);
  if (button) selection(button);
});
modal.addEventListener('click',e => {
  if(e.target!==modal)return;
  const rect=modal.getBoundingClientRect();
  if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom) modal.close();
});
document.addEventListener('keydown',e=>{
  if (modal.open) {
    if(e.target.id==='alias' && e.key==='Enter') { e.preventDefault(); saveAlias(); }
    return;
  }
  if (e.key==='Escape') { toggleExamples(false); document.body.classList.remove('drawer'); }
  if (labActive) return;
  if ((e.ctrlKey||e.metaKey)&&e.key==='Enter') { e.preventDefault(); run(); }
  if (e.key==='/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
    e.preventDefault();
    if (matchMedia('(max-width: 850px)').matches) document.body.classList.add('drawer');
    $('#filter').focus();
  }
});
$$('[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
render();
showLab(location.hash!=='#types');
window.addEventListener('hashchange',()=>showLab(location.hash!=='#types'));
try { startEngine(); } catch (error) { console.error(error); stopEngine(); }
