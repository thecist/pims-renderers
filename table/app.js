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
  supported: field => field.typeRef?.pin && editorFor(field, releases) });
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
    scope: 'tables:read tables:write grants:manage'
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
  let table, data, grants;
  try {
    [table, data] = await Promise.all([api(base), api(base + '/rows')]);
    grants = table.access === 'owner' ? (await api(base + '/grants')).grants : [];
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
  $('permission').textContent = table.access === 'owner' ? 'Owner' : 'Read only';
  $('type').value = '';
  selectType();
  toggleField(false);
  $('approval').value = 'automatic';
  $('new-field').hidden = $('sharing').hidden = table.access !== 'owner';
  $('field-name').value = $('recipient').value = '';
  $('grant-end').value = $('apply-by').value = '';
  renderRows(table, data.rows);
  renderGrants(table, grants);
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
  const owner = table.access === 'owner';
  const head = grid.createTHead().insertRow();
  if (!table.fields.length) head.append(node('th', 'Row'));
  for (const field of table.fields) {
    const th = node('th', field.name);
    const editor = editorFor(field, releases);
    if (!editor) th.append(node('small','Unsupported type · read only'));
    else if (editor !== 'text') {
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
  if (owner) head.append(node('th', ''));
  const body = grid.createTBody();
  function rowEditor(row, index) {
    const tr = body.insertRow(),
      inputs = new Map();
    if (!row) tr.className = 'new-row';
    const blocked = !row && table.fields.some(f => !editorFor(f, releases) && f.typeRef?.required);
    if (!table.fields.length) tr.insertCell().textContent = String(index + 1);
    for (const field of table.fields) {
      const td = tr.insertCell(),
        value = row?.values[field.id] ?? '';
      const editor = editorFor(field, releases);
      if (!editor) {
        td.textContent = !row && field.typeRef?.required ? 'Required · use a supported renderer' : 'Read only';
        continue;
      }
      if (row && editor !== 'text') {
        const inspect = node('button',undefined,'cell-value');
        inspect.append(displayValue(editor,{present:Object.hasOwn(row.values,field.id),value}));
        inspect.setAttribute('aria-label', 'Open ' + field.name + ' row ' + (index + 1));
        if (owner) panel.decorate(inspect,table.id,row.id,field);
        action(inspect, 'click', () => panel.show(table, row.id, field, undefined, inspect));
        td.append(inspect);
        continue;
      }
      if (!owner) {
        td.textContent = value;
        continue;
      }
      if (editor !== 'text') {
        const control = valueControl(editor,field,undefined,suggestions.get(field));
        inputs.set(field.id,control);
        td.append(control.element);
        continue;
      }
      const input = node('input');
      input.value = value;
      if (!row) input.placeholder = field.name;
      input.maxLength = 65536;
      input.setAttribute('aria-label', row ? field.name + ' row ' + (index + 1) : 'New ' + field.name);
      inputs.set(field.id, input);
      td.append(input);
    }
    if (!owner) return;
    const button = node('button', row ? 'Save changes' : 'Add row');
    button.className = row ? 'secondary' : '';
    const actions = tr.insertCell();
    if (inputs.size && !blocked) actions.append(button);
    if (row) {
      button.hidden = true;
      tr.oninput = () => {
        button.hidden = ![...inputs].some(([id,input]) => input.value !== (row.values[id] ?? ''));
      };
    }
    action(button, 'click', async () => {
      const values = rowValues(table.fields,inputs,row,releases);
      if (row && !Object.keys(values).length) return status('No edits to save.');
      const base = '/v1/tables/' + table.id + '/rows';
      await api(row ? base + '/' + row.id : base, row ? 'PATCH' : 'POST', { values });
      await refreshAfterWrite(row ? 'Changes saved.' : 'Row added.', () => openTable(table.id));
    });
  }
  rows.forEach(rowEditor);
  if (owner && table.fields.length) rowEditor(null, rows.length);
}

function renderGrants(table, grants) {
  $('grants').replaceChildren();
  for (const grant of grants) {
    const li = node('li'),
      revoke = node('button', 'Revoke');
    revoke.setAttribute('aria-label', 'Revoke ' + grant.subject);
    li.append(node('span', grant.subject + ' · read · ' + (grant.expiresAt ?
      'ends ' + new Date(grant.expiresAt).toLocaleString() : 'until revoked')), revoke);
    $('grants').append(li);
    action(revoke, 'click', () => share(table.id, {action:'revoke', grantIds:[grant.id]}));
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

async function share(id, scope) {
  if (waiting || active?.id !== id || active.access !== 'owner') return;
  const input = { ...scope, useBefore:deadline('apply-by') };
  const root = '/v1/tables/' + id + '/sharing-requests';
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
      return refreshAfterWrite(scope.action === 'grant' ? 'Read access granted.' : 'Access revoked.',
        () => openTable(id));
    }
  } finally {
    if (!opened) tab?.close();
    if (waiting === current) stopSharing();
  }
}

action($('grant-form'), 'submit', async () => {
  const subjects = $('recipient').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (!subjects.length || new Set(subjects).size !== subjects.length)
    throw Error('Enter a different account on each line.');
  const expiresAt = deadline('grant-end');
  await share(active.id, {action:'grant', grants:subjects.map(subject=>({subject, permission:'read', expiresAt}))});
});

window.addEventListener('pageshow', (event) => {
  if (event.persisted && login) location.reload();
});
start().catch(error => {
  if (login && !token) $('connect').hidden = false;
  status(error.message, true);
});
