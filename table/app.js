import { editorFor, editableReleases, releaseFor, rowValues, loadOperations } from './editors.js';
import { downloadStandards } from './standards.js';
import { lengthDisplay, showLength } from '../common/length.js';
import { requestError } from './operations.js';
import { cellPanel } from './cells.js';
import { displayValue, fieldSettings, node, typeName, valueControl } from './controls.js';
import { finishSignIn, signInUrl, signOutUrl } from './cognito.js';
import {detect,exitAddress} from '../common/client.js';
import { exchange, forgetSession, hasSession, restoreSession, revokeRenewal, trackSession, loginGuard } from '../common/session.js';
import {sessionResource} from '../common/oauth.js';
import {consoleScope} from '../common/library.js';
import {currentField,settingsForm,settingsPath,reviewPath,reviewLabel} from '../common/field-settings.js';
import {record} from './records.js';
import {readOnlyForm} from './forms.js';
import {runPanel,ownerPanel,workflowOptions,ownerTools} from './actions.js';
import {deliveryPanel} from './delivery.js';
import {positions} from './positions.js';
const features = {};
const downloads=loginGuard();
const emptyCatalog=()=>({workspace:null,tables:[]});
let closePositions=()=>{};
function clearTools(){
  closePositions();
  $('table-tools').replaceChildren();
  $('table-tools').hidden=true;
}

const $ = (id) => document.getElementById(id);
let host = '',
  token = '',
  active = null,
  generation = 0,
  inFlight = 0,
  stop;
const loopback = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const suggestions = new WeakMap();
const panel = cellPanel($('cell'), { api, action, node, status, openTable, refreshAfterWrite, suggestions,
  shared: field => releaseFor(field,releases)?.shared,
  orderedTags: field => releaseFor(field,releases)?.interpretFormat === 'pims.operations.v1',
  graphemes: field => releaseFor(field,releases)?.inputUnit === 'grapheme',
  supported: field => editorFor(field, releases) });
let releases = [], operatorPins = [], operations = [], readSettings;
function selectType() {
  const item = releases.find(p => !p.shared && p.manifestDigest === $('type').value);
  $('create-field').disabled = !item;
  for (const id of ['options', 'approval-label', 'required-label']) $(id).hidden = !item;
  // Only a recognized installation declaring the new format can offer Return.
  for (const option of $('approval').options) {
    if (!['manual','automatic','allowPartial'].includes(option.value)) {
      option.hidden = option.disabled = item?.mergeFormat !== 'pims.resolutions.v1';
    }
  }
  if ($('approval').selectedOptions[0]?.disabled) $('approval').value='automatic';
  readSettings = fieldSettings($('options'),item?.name,item?.inputUnit==='grapheme');
  $('required').checked = false;
}
$('type').onchange = selectType;
function toggleField(open) {
  $('add-field').hidden = !open;
  $('new-field').setAttribute('aria-expanded',String(open));
  if (open) {
    $('create-field').disabled = !$('type').value;
    $('field-name').focus();
  }
}
$('new-field').onclick = () => toggleField($('add-field').hidden);
$('cancel-field').onclick = () => toggleField(false);
const redirect = location.origin + '/';
let login, modern=true;
$('find-table').oninput=()=>{
  const query=$('find-table').value.toLowerCase();
  for(const b of $('tables').children)b.hidden=!b.textContent.toLowerCase().includes(query);
};
action($('refresh-tables'),'click',()=>refresh());
action($('export-workspace'),'click',async()=>{
  const current=downloads.capture();
  const data=await api('/v1/workspace/export');
  if(!current())return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  const a=node('a');a.href=url;a.download='pims-workspace.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),15000);
  status('Workspace export prepared with version history. Store the file privately.');
});

function status(message, error = false) {
  $('status').textContent = message;
  $('status').className = error ? 'error' : '';
  const feedback = $('cell-feedback');
  if (feedback) {
    feedback.textContent = error ? message : '';
    feedback.className = error ? 'error' : '';
  }
}
function disconnect() {
  downloads.end();
  forgetSession();
  $('field-config').close();
  $('field-config').replaceChildren();
  features.configure=features.review=features.signals=features.actions=features.actionApproval=features.delivery=false;
  clearTools();
  runPanel($('run-actions'),[],{api,action});
  stopSharing();
  renderGrants(null,[],[],[]);
  ++generation;
  panel.reset();
  releases = [];
  $('inspect').replaceChildren();
  $('catalog').replaceChildren();
  $('find-table').value='';
  $('add-field').reset();
  $('options').replaceChildren();
  stop?.();
  token = '';
  active = null;
  $('session-expiry').hidden = true;
  $('disconnect').textContent = 'Disconnect';
  $('jwt').value = '';
  $('account').hidden = true;
  $('account').open = false;
  $('subject').textContent = $('username').textContent = '';
  $('workspace').hidden = $('disconnect').hidden = true;
  $('connect').hidden = false;
  $('host-label').textContent = 'Local renderer';
  for (const id of ['tables', 'grid', 'grants', 'table-title', 'workspace-name'])
    $(id).replaceChildren();
  status('Disconnected.');
}
action($('disconnect'), 'click', async () => {
  if (!login) return disconnect();
  const revoked = stop?.();
  const end = token && api('/v1/session', 'DELETE', undefined, AbortSignal.timeout(5000));
  disconnect();
  $('sign-in').disabled = true;
  status('Signing out…');
  try {
    await end;
  } catch (error) {
    if (error.status !== 401) sessionStorage.setItem('pims.logoutUnconfirmed', '1');
  }
  if (await revoked === false) sessionStorage.setItem('pims.logoutUnconfirmed', '1');
  location.replace(signOutUrl(login, exitAddress(login)));
});

async function api(...args) {
  inFlight++;
  try { return await request(...args); }
  finally { inFlight--; }
}

async function request(path, method = 'GET', body, signal) {
  if (!token && path !== '/v1/token') throw Error('Please sign in again. Copy any unsent work first.');
  const requestToken = path === '/v1/token' ? '' : token;
  const headers = {};
  if (requestToken) headers.Authorization = 'Bearer ' + requestToken;
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(host + path, {
      method,
      signal: signal ?? (path === '/v1/token' ? AbortSignal.timeout(20000) : undefined),
      headers,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store'
    });
  } catch {
    throw new Error(
      'Could not reach ' + host + ' from ' + location.origin +
      '. Check the host address, network connection, and HTTPS certificate if applicable.'
    );
  }
  if (!response.ok) {
    if (response.status === 401 && requestToken && requestToken === token) {
      if ($('cell').open || panel.hasDraft()) {
        stop?.();
        forgetSession();
        sessionExpired();
      } else disconnect();
      throw Object.assign(Error('Your session is no longer valid. Please sign in again.'), {status:401});
    }
    const error = await response.json().catch(() => ({}));
    throw requestError(response.status,error);
  }
  return response.status === 204 ? null : response.json();
}

function action(element, event, fn) {
  element.addEventListener(event, async (e) => {
    e.preventDefault();
    const button = e.submitter ?? (element.tagName === 'BUTTON' ? element : null);
    if (button) button.disabled = true;
    try {
      await fn();
    } catch (error) {
      status(error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

action($('sign-in'), 'click', async () => {
  forgetSession();
  status('Opening sign-in…');
  sessionStorage.removeItem('pims.return');
  const scope = login.flow === 'managed' ? consoleScope(await detect(login.host,features),features) : undefined;
  location.assign(await signInUrl(login,redirect,sessionStorage,scope));
});

action($('login'), 'submit', async () => {
  if (login) return;
  const address = new URL($('address').value);
  if (
    address.username ||
    address.password ||
    address.search ||
    address.hash ||
    address.pathname !== '/' ||
    (address.protocol !== 'https:' && !(address.protocol === 'http:' && loopback(address.hostname)))
  ) {
    throw Error('Enter an HTTPS host origin, or use HTTP on loopback for development.');
  }
  await connect(address.origin, { jwt: $('jwt').value.trim() });
});

function sessionExpired() {
  downloads.end();
  token = '';
  closePositions();
  stopSharing();
  $('session-expiry').textContent = 'Sign in again to continue. Copy any unsent work first.';
  if (!login) $('disconnect').textContent = 'Reconnect';
}

async function connect(origin, user) {
  host = origin;
  if (login) {
    try { modern = await detect(host,features); }
    catch (error) {
      void revokeRenewal(user?.renewal);
      throw error;
    }
  }
  else await detect(host,features).catch(()=>{ features.configure=features.review=features.signals=features.actions=features.actionApproval=features.delivery=false; });
  const scope = consoleScope(modern,features);
  const session = user
    ? await exchange(api, user, scope, login)
    : await restoreSession(login, scope);
  if (!session) return;
  $('jwt').value = '';
  const { username, subject } = session;
  downloads.end();
  token = session.bearer;
  let initialTables;
  if (!user) {
    try {
      if(sessionResource(session.grantedScope??scope)==='registrations'){
        await api('/v1/registrations');
        initialTables=emptyCatalog();
      }else initialTables = await api('/v1/tables');
    } catch (error) {
      if (error.status === 401) void revokeRenewal(session.renewal);
      token = '';
      throw error;
    }
  }
  const expiry = $('session-expiry');
  function showSession(current) {
    token = current.bearer;
    // The managed service can return a narrower grant, including on renewal.
    const allowed = new Set((current.grantedScope ?? scope).split(' '));
    features.canRead=sessionResource(current.grantedScope??scope)==='tables';
    features.canManage = modern && allowed.has('manage:grants');
    features.canRun = features.actions && allowed.has('run:action');
    features.canConfigure = features.actions && allowed.has('configure:action');
    features.canSubscribe = features.delivery && allowed.has('subscribe:view');
    features.canRegister = features.delivery && allowed.has('configure:delivery') && features.canManage;
    const deadline = new Date(current.expiresAt);
    expiry.dateTime = deadline.toISOString();
    expiry.textContent = 'Session ends around ' + deadline.toLocaleTimeString() + '.';
    expiry.hidden = false;
  }
  showSession(session);
  stop = trackSession(session, login, scope, api, {
    change: showSession,
    busy: () => waiting || inFlight > 0,
    expire: sessionExpired
  });
  if (login) {
    $('account').hidden = false;
    $('username').textContent = username;
    $('subject').textContent = subject ?? '';
    $('subject').hidden = $('account').querySelector('p').hidden = !subject;
    $('disconnect').textContent = 'Sign out';
  } else {
    localStorage.setItem('pims.host', host);
  }
  $('host-label').textContent = host;
  $('connect').hidden = true;
  $('workspace').hidden = $('disconnect').hidden = false;
  const currentLogin = downloads.capture();
  const catalog = !features.canRead ? null : await api('/v1/types').catch(error => {
    if (error.status === 404) return null;
    throw error;
  });
  if (!currentLogin()) return;
  releases = editableReleases(catalog?.packages ?? [], operatorPins, operations);
  $('reference').href=host+'/docs';$('openapi').href=host+'/openapi.json';
  $('catalog').replaceChildren(...(catalog?.packages??[]).map(p => {
    const known = releases.find(r => r.manifestDigest === p.manifestDigest);
    const row = node('li',p.name+' '+p.version+(known?.shared ? ' · shared operations' : known ? '' : ' · read only'));
    if (p.standards?.length && p.standardsDigest) {
      const details = node('details');
      details.append(node('summary','Input standards'),node('p',p.standards.join(', ')));
      const button = node('button','Download standards','secondary');
      button.type = 'button';
      action(button,'click',async () => {
        const bundle = await downloadStandards(p,api);
        if (!currentLogin()) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)+'\n'],{type:'application/json'}));
        const a = node('a');
        a.href = url;
        a.download = 'pims-inputs-'+p.standardsDigest.slice(7,19)+'.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url),15000);
        status('Downloaded the input standards for '+p.name+' '+p.version+'.');
      });
      details.append(button);
      row.append(details);
    }
    return row;
  }));
  const placeholder = new Option('Choose a type','',true,true);
  placeholder.disabled = true;
  $('type').replaceChildren(placeholder);
  const adapters=releases.filter(r=>!r.shared);
  for (const p of adapters) {
    const multiple = adapters.filter(r => r.name===p.name).length>1;
    const suffix = multiple ? ' · '+p.version+' · '+p.manifestDigest.slice(7,15) : '';
    $('type').add(new Option(typeName(p.name)+suffix, p.manifestDigest));
  }
  $('type-picker').hidden = !adapters.length;
  $('type').disabled = !adapters.length;
  $('no-types').hidden = !!adapters.length;
  selectType();
  await refresh(undefined, initialTables);
  if (token) status(login && subject ? 'Signed in as ' + username + '.' : 'Connected.');
}

async function start() {
  const params = new URLSearchParams(location.search);
  const callback = params.has('code') || params.has('error') || params.has('state');
  if (callback) {
    forgetSession();
    history.replaceState(null, '', '/');
  }
  const response = await fetch('/auth.json', { cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw Error('Could not load the sign-in settings.');
  login = await response.json();
  const editors = await fetch('/editors.json', { cache: 'no-store', redirect: 'error' });
  if (!editors.ok) throw Error('Could not load editor pins.');
  operatorPins = await editors.json();
  operations = await loadOperations();
  $('managed').hidden = !login;
  $('login').hidden = !!login;
  if (!login) {
    forgetSession();
    $('address').value = localStorage.getItem('pims.host') || '';
  } else {
    $('destination').textContent = 'PIMS host · ' + login.host;
    if (login.flow) {
      $('sign-in').textContent = 'Sign in with ' + new URL(login.authorizationEndpoint).hostname;
      $('destination').textContent += ' · Login via ' + login.domain;
    }
    if (sessionStorage.getItem('pims.logoutUnconfirmed')) {
      sessionStorage.removeItem('pims.logoutUnconfirmed');
      status('Signed out here. Could not confirm sign-out with the host or provider.', true);
    }
    if (callback) {
      status('Completing sign-in…');
      const scope = login.flow === 'managed' ? consoleScope(await detect(login.host,features),features) : undefined;
      const identity = await finishSignIn(login,redirect,params,sessionStorage,fetch,scope);
      await connect(login.host, identity);
      return;
    }
    if (hasSession()) {
      await connect(login.host);
      if (token) return;
    }
  }
  $('connect').hidden = false;
}

async function refresh(preferred = active?.id ?? localStorage.getItem('pims.table.' + host), initialTables) {
  const turn = ++generation;
  clearTools();
  runPanel($('run-actions'),[],{api,action});
  const [data,runnable] = await Promise.all([initialTables ?? (features.canRead?api('/v1/tables'):emptyCatalog()),
    features.canRun ? api('/v1/registrations') : {registrations:[]}]);
  if (turn !== generation) return;
  runPanel($('run-actions'),runnable.registrations,{action,api});
  features.workspace=Boolean(data.workspace);
  $('workspace-name').textContent = data.workspace?.name ?? 'Shared with me';
  $('create-table').hidden = !data.workspace;
  $('export-workspace').hidden = !data.workspace;
  $('tables').replaceChildren();
  for (const table of data.tables) {
    const button = node('button', table.name);
    button.dataset.id = table.id;
    action(button, 'click', () => openTable(table.id));
    $('tables').append(button);
  }
  $('find-table').oninput();
  const selected = data.tables.find((t) => t.id === preferred) ?? data.tables[0];
  if (selected) return openTable(selected.id);
  active = null;
  $('detail').hidden = true;
  $('empty').hidden = false;
  $('empty-copy').textContent = data.workspace
    ? 'Create your first table to add fields and rows.'
    : 'No tables have been shared with you.';
}

async function configure(table,field){
  if(active!==table || table.access!=='owner' || releaseFor(field,releases)?.shared) return;
  field=await currentField(api,table,field);
  if(active!==table)return;
  const dialog=$('field-config');
  const title=node('h2','Field settings');
  title.id='config-title';
  const form=settingsForm({table,field,release:releaseFor(field,releases),
    onCancel:()=>dialog.close(),
    onSave:async body=>{
      if(active!==table || !dialog.open || !dialog.contains(form))return;
      await api(settingsPath(table,field),'PUT',body);
      if(active!==table)return;
      dialog.close();
      await refreshAfterWrite('Field settings saved.',()=>openTable(table.id));
    }});
  dialog.replaceChildren(title,form);
  dialog.showModal();
}

async function openTable(id) {
  clearTools();
  $('field-config').close();
  $('field-config').replaceChildren();
  stopSharing();
  panel.close();
  const turn = ++generation;
  active = null;
  $('detail').hidden = true;
  $('empty-copy').textContent = 'Opening table…';
  $('empty').hidden = false;
  const base = '/v1/tables/' + id;
  let table, data, grants = [], inherited = [], groups = [];
  try {
    [table, data] = await Promise.all([api(base), api(base + '/rows')]);
    if(features.canSubscribe || (features.canRegister && table.access==='owner')){
      const [{methods},{subscriptions}]=await Promise.all([api(base+'/delivery-methods'),
        features.canSubscribe?api(base+'/subscriptions'):{subscriptions:[]}]);
      table.delivery={methods,subscriptions,canSubscribe:features.canSubscribe,canRegister:features.canRegister};
    }
    if (features.review && table.access==='owner') {
      const result = await api(reviewPath(table)).catch(e=>{
        if (e.status!==403 && e.status!==404) throw e;
      });
      if(result) table.review = new Map(result.cells.map(item=>[item.rowId+'/'+item.fieldId,item]));
    }
    if (modern && table.access === 'owner') {
      const tools=await ownerTools(api,base,features);
      ({grants,inherited,groups}=tools);
      if(tools.actions)table.actions=tools.actions;
    }
  } catch (error) {
    if (turn === generation) $('empty-copy').textContent = 'This table could not be opened.';
    throw error;
  }
  if (turn !== generation) return;
  active = table;
  localStorage.setItem('pims.table.' + host, id);
  for (const button of $('tables').children)
    button.setAttribute('aria-current', String(button.dataset.id === id));
  $('table-title').textContent = table.name;
  $('permission').textContent = table.access === 'owner' ? 'Owner' : table.access === 'write' ? 'Can edit' : 'Read only';
  $('type').value = '';
  selectType();
  toggleField(false);
  $('approval').value = 'automatic';
  $('new-field').hidden = table.access !== 'owner';
  $('sharing').hidden = table.access !== 'owner'||!modern||!features.canManage;
  $('group-form').hidden = !features.workspace;
  $('permission-note').hidden = table.access!=='owner'||modern;
  $('inspect').textContent=JSON.stringify({id,views:table.views,fields:table.fields.map(f=>
    editorFor(f,releases) && !releaseFor(f,releases)?.shared ? {id:f.id,name:f.name,binding:f.typeRef}:{id:f.id,name:f.name,supported:false})},null,2);
  $('inspector').open=false;
  $('field-name').value = $('recipient').value = '';
  $('grant-end').value = $('apply-by').value = '';
  renderRows(table, data.rows);
  renderGrants(table, grants, inherited, groups);
  const tools=$('table-tools');
  if(table.delivery)deliveryPanel(tools,table,{api,action,
    approve:input=>share(table.id,input,'view',null),
    reload:message=>active===table && refreshAfterWrite(message,()=>refresh(id))});
  if(table.actions)ownerPanel(tools,table,data.rows,table.actions,{api,action,
    reload:message=>active===table && refreshAfterWrite(message,()=>refresh(id))});
  if(features.signals && data.rows.length && table.fields.length)
    closePositions=positions(tools,table,data.rows,api);
  tools.hidden=!tools.childElementCount;
  $('empty').hidden = true;
  $('detail').hidden = false;
  status(table.name + ' opened.');
  return table;
}

async function refreshAfterWrite(message, reload) {
  // The mutation has committed. A separate read can require a fresh session.
  status(message);
  try {
    await reload();
  } catch (error) {
    throw Error(message + ' ' + error.message);
  }
  status(message);
}

action($('create-table'), 'submit', async () => {
  const table = await api('/v1/tables', 'POST', { name: $('table-name').value.trim() });
  $('table-name').value = '';
  localStorage.setItem('pims.table.' + host, table.id);
  await refreshAfterWrite('Table created.', () => refresh(table.id));
});
action($('add-field'), 'submit', async () => {
  const id = active.id;
  const body = { name: $('field-name').value.trim() };
  const release = releases.find(p => !p.shared && p.manifestDigest === $('type').value);
  if (!release) throw Error('Choose an installed field type.');
  const { id: typeId, version, digest, manifestDigest } = release;
  body.binding = { pin: { id:typeId, version, digest, manifestDigest },
    settings: readSettings(), required: $('required').checked,
    approval: ['manual','automatic','allowPartial'].includes($('approval').value) ?
      $('approval').value : {automatic:$('approval').value.split(',')} };
  await api('/v1/tables/' + id + '/fields', 'POST', body);
  await refreshAfterWrite('Field added.', () => openTable(id));
});

function renderRows(table, rows) {
  const grid = $('grid');
  $('row-count').textContent = rows.length + (rows.length===1?' row':' rows');
  grid.replaceChildren();
  if (!table.fields.length && !rows.length) {
    const tr = grid.insertRow();
    tr.insertCell().textContent = 'This table has no fields yet.';
    return;
  }
  const canEdit = table.access === 'owner' || table.access === 'write';
  const head = grid.createTHead().insertRow();
  if (!table.fields.length) head.append(node('th', 'Row'));
  for (const field of table.fields) {
    const th = node('th', field.name);
    const editor = editorFor(field, releases);
    if (!editor) th.append(node('small','Unsupported type · read only'));
    else if (releaseFor(field,releases)?.shared) th.append(node('small','Shared operations'));
    else {
      if (table.access==='owner' && features.configure && (!features.review || table.review)) {
        const settings=node('button','…','field-menu');
        settings.type='button';
        settings.title='Field settings';
        settings.setAttribute('aria-label','Settings for '+field.name);
        action(settings,'click',()=>configure(table,field));
        th.append(settings);
      }
      th.append(node('small', typeName(editor) +
        (field.typeRef.required ? ' · required' : '')));
    }
    head.append(th);
  }
  for (const field of table.fields) {
    if (editorFor(field,releases)==='tag-set' && !releaseFor(field,releases)?.shared && !field.typeRef.settings?.allowedTags) {
      suggestions.set(field,[...new Set(rows.flatMap(row => row.values[field.id] ?? []))].sort());
    }
  }
  if (canEdit) head.append(node('th', ''));
  const body = grid.createTBody();
  function rowEditor(row, index) {
    const tr = body.insertRow(),
      inputs = new Map();
    if (!row) tr.className = 'new-row';
    if (!table.fields.length) tr.insertCell().textContent = String(index + 1);
    for (const field of table.fields) {
      const td = tr.insertCell();
      const editor = editorFor(field, releases);
      const shared=releaseFor(field,releases)?.shared;
      if (!editor || (shared && !row)) {
        if(row)td.append(readOnlyForm(record(table,row).field(field.id)));
        else td.textContent = field.typeRef?.required ? 'Required · use a supported renderer' : 'Read only';
        continue;
      }
      if (row) {
        const inspect = node('button',undefined,'cell-value');
        const value=row.values[field.id];
        if (shared) inspect.textContent=typeof value==='string'?value:JSON.stringify(value)??'Empty';
        else inspect.append(displayValue(editor,{present:Object.hasOwn(row.values,field.id),value}));
        inspect.setAttribute('aria-label', 'Open ' + field.name + ' row ' + (index + 1));
        if (canEdit) panel.decorate(inspect,table.id,row.id,field);
        action(inspect, 'click', () => panel.show(table, row.id, field, undefined, inspect));
        td.append(inspect);
        if (shared && field.valueSchema?.['x-pims-length']) {
          const hint=node('small',undefined,'length-hint');
          showLength(hint,lengthDisplay(value,field.valueSchema));
          td.append(hint);
        }
        const count=table.review?.get(row.id+'/'+field.id);
        if(count && !shared && table.access==='owner'){
          const jump=node('button',reviewLabel(count),'proposal-count'+(count.pending?' pending':''));
          jump.type='button';
          jump.title='Open proposals for '+field.name+' · row '+(index+1);
          action(jump,'click',()=>panel.show(table,row.id,field,undefined,undefined,undefined,true));
          td.append(jump);
        }
        continue;
      }
      const control = valueControl(editor,field,undefined,suggestions.get(field));
      inputs.set(field.id,control);
      td.append(control.element);
    }
    if (!canEdit) return;
    const actions = tr.insertCell();
    if (row || !inputs.size || table.fields.some(f => (!editorFor(f,releases) || releaseFor(f,releases)?.shared) && f.typeRef?.required)) return;
    const button = node('button', 'Add row');
    actions.append(button);
    action(button, 'click', async () => {
      const values = rowValues(table.fields,inputs,releases);
      await api('/v1/tables/' + table.id + '/rows', 'POST', { values });
      await refreshAfterWrite('Row added.', () => openTable(table.id));
    });
  }
  rows.forEach(rowEditor);
  if (canEdit && table.fields.length) rowEditor(null, rows.length);
}

let directory = [];
function selectedGroup(id) {
  return directory.find(g => g.id === $(id).value);
}
function audienceChanged(event) {
  const accounts = $('audience').value === 'accounts';
  const snapshot = $('audience').value === 'snapshot';
  $('group-label').hidden = accounts;
  $('snapshot-label').hidden = !snapshot;
  $('snapshot-members').disabled = !snapshot;
  if (snapshot && (event?.target === $('audience') || event?.target === $('recipient-group'))) {
    $('snapshot-members').value = selectedGroup('recipient-group').members.join('\n');
  }
  $('account-label').hidden = !accounts;
  $('recipient').disabled = !accounts;
  $('recipient-group').disabled = accounts;
  const deny = $('effect').value==='deny', read = $('permission-kind').value==='read:view';
  const workflow=$('permission-kind').value==='workflow';
  $('behavior-selection').hidden=!workflow;
  $('grant-target').disabled=workflow;
  if(workflow){
    $('grant-target').value='view';
    $('rule-note').textContent='Only checked permissions will be submitted for review. Running an action alone gives no table access.';
    return;
  }
  $('rule-note').textContent = deny ?
    (read ? 'Deny reading and editing, even if another rule allows them.' :
      'Block editing. Reading can still be allowed.') :
    (read ? 'Allow reading. A matching deny always wins.' :
      'Allow reading, adding rows and proposing cell edits. Field review rules and denies still apply.');
}
function groupChanged() {
  const create = $('group-action').value==='createGroup';
  $('group-name-label').hidden = !create;
  $('group-name').disabled = !create;
  $('group-edit-label').hidden = create;
  $('edit-group').disabled = create;
  $('group-members').required = !create;
  $('members-now').textContent = create ? 'Leave the list empty to start with no members.' :
    'Current members · '+(selectedGroup('edit-group')?.members.join(', ') || 'None');
}
for (const id of ['audience','recipient-group','effect','permission-kind']) $(id).onchange = audienceChanged;
for (const id of ['group-action','edit-group']) $(id).onchange = groupChanged;

function renderGrants(table, grants, inherited, groups) {
  directory = groups;
  const registrations=table?.actions?.registrations??[];
  workflowOptions(registrations,$('permission-kind'),$('behavior-selection'));
  $('grants').replaceChildren();
  $('grant-form').reset();
  $('group-form').reset();
  for (const id of ['recipient-group','edit-group']) {
    $(id).replaceChildren(...groups.map(g=>new Option(g.name,g.id)));
  }
  for (const id of ['audience','group-action']) {
    for (const option of [...$(id).options].slice(1)) option.disabled = !groups.length;
  }
  audienceChanged();
  groupChanged();
  for (const [source,rules] of [['view',grants],['workspace',inherited]]) {
    for (const grant of rules) {
      const li = node('li'), revoke = node('button','Revoke');
      const who = grant.groupId ? 'Group · '+(groups.find(g=>g.id===grant.groupId)?.name ?? grant.groupId) :
        grant.subject;
      const where = source==='view'?'This view':'All workspace views';
      const what = (grant.effect==='deny'?'Deny ':'Allow ')+(grant.permission.startsWith('run:action:')?
        'running '+(registrations.find(r=>r.id===grant.permission.slice(11))?.name??grant.permission):
        grant.permission.startsWith('deliver:method:')?
        'delivering via '+(table.delivery?.methods.find(m=>'deliver:method:'+m.id===grant.permission)?.name??grant.permission):
        grant.permission==='write:view'?'editing':'reading');
      li.dataset.effect = grant.effect;
      revoke.setAttribute('aria-label','Revoke '+who+' · '+what+' · '+where);
      li.append(node('span',who+' · '+what+' · '+where+' · '+(grant.expiresAt ?
        'ends '+new Date(grant.expiresAt).toLocaleString() : 'until revoked')),revoke);
      $('grants').append(li);
      action(revoke,'click',()=>share(table.id,{action:'revoke',grantIds:[grant.id]},source));
    }
  }
}
let waiting;
function stopSharing() {
  waiting = null;
  $('sharing-controls').disabled = false;
  $('approval-pending').hidden = true;
  $('approval-link').removeAttribute('href');
  $('approval-site').textContent = '';
}
$('stop-waiting').onclick = () => {
  stopSharing();
  status('Stopped waiting. This does not cancel an approval on the other page.');
};

function deadline(id) {
  const input = $(id);
  if (!input.validity.valid) throw Error('Enter a valid date and time.');
  if (!input.value) return null;
  const date = new Date(input.value);
  if (!(date > Date.now())) throw Error('Choose a time in the future.');
  return date.toISOString();
}

async function share(id, scope, target = 'view', useBefore) {
  if (waiting || active?.id !== id || active.access !== 'owner') return;
  const input = { ...scope, useBefore:useBefore===undefined?deadline('apply-by'):useBefore };
  const root = (target==='workspace'?'/v1/workspace':'/v1/tables/'+id)+'/sharing-requests';
  const current = waiting = {};
  $('sharing-controls').disabled = true;
  status('Preparing your approval link…');
  // Retain the in-memory session here. The other tab is never a decision channel.
  const tab = window.open('about:blank', '_blank');
  if (tab) tab.opener = null;
  let opened = false;
  try {
    const pending = await api(root,'POST',input);
    if (waiting !== current) return;
    const url = new URL(pending.approvalUrl);
    if (url.username || url.password || (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && loopback(url.hostname)))) throw Error('The approval link is invalid.');
    $('approval-link').href = url.href;
    $('approval-site').textContent = url.origin;
    $('approval-pending').hidden = false;
    status('Waiting for your decision. Use the approval link if the new tab did not open.');
    if (tab && !tab.closed) {
      tab.location.replace(url.href);
      opened = true;
    }
    const path = root + '/' + encodeURIComponent(pending.id);
    while (waiting === current) {
      await new Promise(resolve => setTimeout(resolve,1200));
      if (waiting !== current) return;
      const result = await api(path);
      if (waiting !== current) return;
      if (result.id !== pending.id) throw Error('The request reference changed.');
      if (result.status === 'pending') continue;
      if (result.status === 'cancelled') return status('Request cancelled. Access is unchanged.');
      if (result.status !== 'approved') throw Error('The request is no longer available. Refresh sharing to check access.');
      $('approval-pending').hidden = true;
      status('Applying the approved request…');
      await api(path+'/apply','POST',{});
      if (waiting !== current) return;
      return refreshAfterWrite(scope.action === 'grant' ? 'Rules saved.' : scope.action === 'revoke' ? 'Rule removed.' : 'Group saved.',
        () => openTable(id));
    }
  } finally {
    if (!opened) tab?.close();
    if (waiting === current) stopSharing();
  }
}

function accounts(id,allowEmpty=false) {
  const subjects = $(id).value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
  if ((!allowEmpty && !subjects.length) || new Set(subjects).size!==subjects.length)
    throw Error('Enter a different account on each line.');
  return subjects;
}
action($('grant-form'), 'submit', async () => {
  const audience = $('audience').value, group = selectedGroup('recipient-group');
  const selected=$('permission-kind').value;
  const permissions=selected==='workflow'?
    [...$('behavior-selection').querySelectorAll('input:checked')].map(i=>i.value):[selected];
  if(!permissions.length)throw Error('Select at least one permission.');
  const rule = {effect:$('effect').value,expiresAt:deadline('grant-end')};
  const recipients=audience==='group' ? [{groupId:group.id}] :
    accounts(audience==='snapshot'?'snapshot-members':'recipient').map(subject=>({subject}));
  const grants=recipients.flatMap(who=>permissions.map(permission=>({...who,...rule,permission})));
  await share(active.id,{action:'grant',grants},$('grant-target').value);
});

action($('group-form'),'submit',async()=>{
  const action = $('group-action').value, create = action==='createGroup';
  const target = create ? {name:$('group-name').value.trim()} : {groupId:selectedGroup('edit-group').id};
  await share(active.id,{action,...target,members:accounts('group-members',create)},'workspace');
});

window.addEventListener('pageshow', (event) => {
  if (event.persisted && login) location.reload();
});
start().catch(error => {
  if (login && !token) $('connect').hidden = false;
  status(error.message, true);
});
