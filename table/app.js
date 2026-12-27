import { editorFor, editableReleases, releaseFor, rowValues } from './editors.js';
import { cellPanel } from './cells.js';
import { displayValue, fieldSettings, node, typeName, valueControl } from './controls.js';
import { finishSignIn, signInUrl, signOutUrl } from './cognito.js';

const $ = (id) => document.getElementById(id);
let host = '',
  token = '',
  active = null,
  generation = 0,
  expiryTimer;
const loopback = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const suggestions = new WeakMap();
const panel = cellPanel($('cell'), { api, action, node, status, openTable, refreshAfterWrite, suggestions,
  orderedTags: field => releaseFor(field,releases)?.interpretFormat === 'pims.operations.v1',
  supported: field => editorFor(field, releases) });
let releases = [], operatorPins = [], readSettings;
function selectType() {
  const item = releases.find(p => p.manifestDigest === $('type').value);
  $('create-field').disabled = !item;
  for (const id of ['options', 'approval-label', 'required-label']) $(id).hidden = !item;
  // Only a recognized installation declaring the new format can offer Return.
  for (const option of $('approval').options) {
    if (!['manual','automatic','allowPartial'].includes(option.value)) {
      option.hidden = option.disabled = item?.mergeFormat !== 'pims.resolutions.v1';
    }
  }
  if ($('approval').selectedOptions[0]?.disabled) $('approval').value='automatic';
  readSettings = fieldSettings($('options'),item?.name);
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
let login;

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
  stopSharing();
  renderGrants(null,[],[],[]);
  ++generation;
  panel.reset();
  releases = [];
  clearTimeout(expiryTimer);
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
  const end = api('/v1/session', 'DELETE', undefined, AbortSignal.timeout(5000));
  disconnect();
  $('sign-in').disabled = true;
  status('Signing out…');
  try {
    await end;
  } catch (error) {
    if (error.status !== 401) sessionStorage.setItem('pims.logoutUnconfirmed', '1');
  }
  location.replace(signOutUrl(login, redirect));
});

async function api(path, method = 'GET', body, signal) {
  const requestToken = token;
  const headers = {};
  if (requestToken) headers.Authorization = 'Bearer ' + requestToken;
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(host + path, {
      method,
      signal,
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
      disconnect();
      throw Error('Your session is no longer valid. Please sign in again.');
    }
    const error = await response.json().catch(() => ({}));
    throw Object.assign(Error(error.error_description || 'The request failed (' + response.status + ').'),
      { status: response.status });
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
  status('Opening Cognito…');
  location.assign(await signInUrl(login, redirect, sessionStorage));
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

async function connect(origin, { jwt, username, subject }) {
  host = origin;
  const session = await api('/v1/token', 'POST', {
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    subject_token: jwt,
    scope: 'read:view write:view manage:grants'
  });
  $('jwt').value = '';
  token = session.access_token;
  const lifetime = session.expires_in * 1000;
  const deadline = new Date(Date.now() + lifetime);
  const expiry = $('session-expiry');
  expiry.dateTime = deadline.toISOString();
  expiry.textContent = 'Session ends around ' + deadline.toLocaleTimeString() + '.';
  expiry.hidden = false;
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => {
    expiry.textContent = 'Sign in again to continue.';
    if (!login) $('disconnect').textContent = 'Reconnect';
  }, lifetime);
  if (login) {
    $('account').hidden = false;
    $('username').textContent = username;
    $('subject').textContent = subject;
    $('disconnect').textContent = 'Sign out';
  } else {
    localStorage.setItem('pims.host', host);
  }
  $('host-label').textContent = host;
  $('connect').hidden = true;
  $('workspace').hidden = $('disconnect').hidden = false;
  const loginToken = token;
  const catalog = await api('/v1/types').catch(error => {
    if (error.status === 404) return null;
    throw error;
  });
  if (loginToken !== token) return;
  releases = editableReleases(catalog?.packages ?? [], operatorPins);
  const placeholder = new Option('Choose a type','',true,true);
  placeholder.disabled = true;
  $('type').replaceChildren(placeholder);
  for (const p of releases) {
    const multiple = releases.filter(r => r.name===p.name).length>1;
    const suffix = multiple ? ' · '+p.manifestDigest.slice(7,15) : '';
    $('type').add(new Option(typeName(p.name)+suffix, p.manifestDigest));
  }
  $('type-picker').hidden = !releases.length;
  $('type').disabled = !releases.length;
  $('no-types').hidden = !!releases.length;
  selectType();
  await refresh();
  if (token) status(login ? 'Signed in as ' + username + '.' : 'Connected.');
}

async function start() {
  const params = new URLSearchParams(location.search);
  const callback = params.has('code') || params.has('error') || params.has('state');
  if (callback) history.replaceState(null, '', '/');
  const response = await fetch('/auth.json', { cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw Error('Could not load the sign-in settings.');
  login = await response.json();
  const editors = await fetch('/editors.json', { cache: 'no-store', redirect: 'error' });
  if (!editors.ok) throw Error('Could not load editor pins.');
  operatorPins = await editors.json();
  $('managed').hidden = !login;
  $('login').hidden = !!login;
  if (!login) {
    $('address').value = localStorage.getItem('pims.host') || '';
  } else {
    $('destination').textContent = 'PIMS host · ' + login.host;
    if (sessionStorage.getItem('pims.logoutUnconfirmed')) {
      sessionStorage.removeItem('pims.logoutUnconfirmed');
      status('Signed out here. The host could not confirm sign-out. The old session may last up to 15 minutes.', true);
    }
    if (callback) {
      status('Completing sign-in…');
      const identity = await finishSignIn(login, redirect, params, sessionStorage);
      await connect(login.host, identity);
      return;
    }
  }
  $('connect').hidden = false;
}

async function refresh(preferred = active?.id ?? localStorage.getItem('pims.table.' + host)) {
  const turn = ++generation;
  const data = await api('/v1/tables');
  if (turn !== generation) return;
  $('workspace-name').textContent = data.workspace?.name ?? 'Shared with me';
  $('create-table').hidden = !data.workspace;
  $('tables').replaceChildren();
  for (const table of data.tables) {
    const button = node('button', table.name);
    button.dataset.id = table.id;
    action(button, 'click', () => openTable(table.id));
    $('tables').append(button);
  }
  const selected = data.tables.find((t) => t.id === preferred) ?? data.tables[0];
  if (selected) return openTable(selected.id);
  active = null;
  $('detail').hidden = true;
  $('empty').hidden = false;
  $('empty-copy').textContent = data.workspace
    ? 'Create your first table to add fields and rows.'
    : 'No tables have been shared with you.';
}

async function openTable(id) {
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
    if (table.access === 'owner') {
      const [direct, workspace, directory] = await Promise.all([
        api(base + '/grants'), api('/v1/workspace/grants'), api('/v1/groups')
      ]);
      grants = direct.grants;
      inherited = workspace.grants;
      groups = directory.groups;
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
  $('new-field').hidden = $('sharing').hidden = table.access !== 'owner';
  $('field-name').value = $('recipient').value = '';
  $('grant-end').value = $('apply-by').value = '';
  renderRows(table, data.rows);
  renderGrants(table, grants, inherited, groups);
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
  const release = releases.find(p => p.manifestDigest === $('type').value);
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
    else {
      th.append(node('small', typeName(editor) +
        (field.typeRef.required ? ' · required' : '')));
    }
    head.append(th);
  }
  for (const field of table.fields) {
    if (editorFor(field,releases)==='tag-set' && !field.typeRef.settings?.allowedTags) {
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
      if (!editor) {
        td.textContent = !row && field.typeRef?.required ? 'Required · use a supported renderer' : 'Read only';
        continue;
      }
      if (row) {
        const inspect = node('button',undefined,'cell-value');
        inspect.append(displayValue(editor,{present:Object.hasOwn(row.values,field.id),value:row.values[field.id]}));
        inspect.setAttribute('aria-label', 'Open ' + field.name + ' row ' + (index + 1));
        if (canEdit) panel.decorate(inspect,table.id,row.id,field);
        action(inspect, 'click', () => panel.show(table, row.id, field, undefined, inspect));
        td.append(inspect);
        continue;
      }
      const control = valueControl(editor,field,undefined,suggestions.get(field));
      inputs.set(field.id,control);
      td.append(control.element);
    }
    if (!canEdit) return;
    const actions = tr.insertCell();
    if (row || !inputs.size || table.fields.some(f => !editorFor(f, releases) && f.typeRef?.required)) return;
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
      const what = (grant.effect==='deny'?'Deny ':'Allow ')+(grant.permission==='write:view'?'editing':'reading');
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

async function share(id, scope, target = 'view') {
  if (waiting || active?.id !== id || active.access !== 'owner') return;
  const input = { ...scope, useBefore:deadline('apply-by') };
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
  const rule = {effect:$('effect').value,permission:$('permission-kind').value,expiresAt:deadline('grant-end')};
  const grants = audience==='group' ? [{groupId:group.id,...rule}] :
    accounts(audience==='snapshot'?'snapshot-members':'recipient').map(subject=>({subject,...rule}));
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
