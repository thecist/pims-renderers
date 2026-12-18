import { cellPanel, parseJSON } from './cells.js';
import { finishSignIn, signInUrl, signOutUrl } from './cognito.js';

const $ = (id) => document.getElementById(id);
const node = (tag, content) => {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  return element;
};
let host = '',
  token = '',
  active = null,
  generation = 0,
  expiryTimer;
const loopback = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const panel = cellPanel($('cell'), { api, action, node, status, openTable });
let releases = [];
function selectType() {
  const item = releases.find(p => p.manifestDigest === $('type').value);
  for (const id of ['options', 'approval-label', 'required-label', 'schema-info']) $(id).hidden = !item;
  $('schema').textContent = item ? JSON.stringify(item.settingsSchema, null, 2) : '';
  $('settings').value = '{}';
  $('required').checked = false;
}
$('type').onchange = selectType;
$('role').onchange = () => {
  $('grant').textContent = ({ read: 'Grant read access', propose: 'Allow proposals', review: 'Allow review' })[$('role').value];
};
const redirect = location.origin + '/';
let login;

function status(message, error = false) {
  $('status').textContent = message;
  $('status').className = error ? 'error' : '';
}
function disconnect() {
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
  releases = catalog?.packages?.filter(p => p.apiVersion === '2.0.0') ?? [];
  $('type').replaceChildren(new Option('Text',''));
  for (const p of releases) {
    $('type').add(new Option(p.name + ' ' + p.version + ' · ' + p.id.slice(7,15), p.manifestDigest));
  }
  $('role-label').hidden = !catalog;
  $('type-picker').hidden = !releases.length;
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
  $('permission').textContent = ({owner:'Owner', propose:'Can propose', review:'Can review'})[table.access] ?? 'Read only';
  $('role').value = 'read';
  $('role').onchange();
  $('type').value = '';
  selectType();
  $('delete-table').hidden = $('add-field').hidden = $('sharing').hidden = table.access !== 'owner';
  $('field-name').value = $('recipient').value = '';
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
  if (release) {
    const { id, version, digest, manifestDigest } = release;
    body.binding = { pin: { id, version, digest, manifestDigest },
      settings: parseJSON($('settings').value), required: $('required').checked, approval: $('approval').value };
  }
  await api('/v1/tables/' + id + '/fields', 'POST', body);
  await refreshAfterWrite('Field added.', () => openTable(id));
});

action($('delete-table'), 'click', async () => {
  const table = active;
  if (!confirm('Permanently delete “' + table.name + '” and all its rows, fields, views and sharing grants?')) return;
  await api('/v1/tables/' + table.id, 'DELETE');
  if (!token) return;
  if (active?.id === table.id) {
    active = null;
    $('detail').hidden = true;
    localStorage.removeItem('pims.table.' + host);
  }
  await refreshAfterWrite('Table deleted.', () => refresh());
});

function renderRows(table, rows) {
  const grid = $('grid');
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
    if (field.typeRef.pin) {
      const release = releases.find(p => p.manifestDigest === field.typeRef.pin.manifestDigest);
      th.append(node('small', (release?.name ?? 'JSON') + ' · ' + field.typeRef.pin.version +
        (field.typeRef.required ? ' · required' : '')));
    }
    head.append(th);
  }
  if (owner) head.append(node('th', 'Actions'));
  const body = grid.createTBody();
  function rowEditor(row, index) {
    const tr = body.insertRow(),
      inputs = new Map();
    if (!table.fields.length) tr.insertCell().textContent = String(index + 1);
    for (const field of table.fields) {
      const td = tr.insertCell(),
        value = row?.values[field.id] ?? '';
      if (row && field.typeRef.pin) {
        const label = Object.hasOwn(row.values,field.id) ? JSON.stringify(row.values[field.id]) : 'Empty';
        const inspect = node('button', label);
        inspect.className = 'cell-value';
        inspect.setAttribute('aria-label', 'Open ' + field.name + ' row ' + (index + 1));
        action(inspect, 'click', () => panel.show(table, row.id, field));
        td.append(inspect);
        continue;
      }
      if (!owner) {
        td.textContent = value;
        continue;
      }
      const input = node('input');
      input.value = value;
      if (field.typeRef.pin) {
        input.dataset.typed = 'true';
        input.required = field.typeRef.required;
        input.placeholder = 'Initial JSON value';
      }
      input.maxLength = 65536;
      input.setAttribute('aria-label', row ? field.name + ' row ' + (index + 1) : 'New ' + field.name);
      inputs.set(field.id, input);
      td.append(input);
    }
    if (!owner) return;
    const button = node('button', row ? 'Save changes' : 'Add row');
    button.className = row ? 'secondary' : '';
    const actions = tr.insertCell();
    if (inputs.size) actions.append(button);
    action(button, 'click', async () => {
      const values = {};
      for (const [id, input] of inputs) {
        if (input.dataset.typed) {
          if (input.value.trim()) values[id] = parseJSON(input.value);
          else if (input.required) throw Error('Supply all required values as JSON.');
          continue;
        }
        if (!row || input.value !== (row.values[id] ?? '')) values[id] = input.value;
      }
      if (row && !Object.keys(values).length) return status('No edits to save.');
      const base = '/v1/tables/' + table.id + '/rows';
      await api(row ? base + '/' + row.id : base, row ? 'PATCH' : 'POST', { values });
      await refreshAfterWrite(row ? 'Changes saved.' : 'Row added.', () => openTable(table.id));
    });
    if (row) {
      const remove = node('button', 'Delete row');
      remove.className = 'delete';
      remove.setAttribute('aria-label', 'Delete row ' + (index + 1));
      actions.append(remove);
      action(remove, 'click', async () => {
        if (!confirm('Permanently delete row ' + (index + 1) + ' from “' + table.name + '”?')) return;
        await api('/v1/tables/' + table.id + '/rows/' + row.id, 'DELETE');
        if (active?.id === table.id) {
          await refreshAfterWrite('Row deleted.', () => openTable(table.id));
        }
      });
    }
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
    li.append(node('span', grant.subject + ' · ' + (grant.permission ?? 'read')), revoke);
    $('grants').append(li);
    action(revoke, 'click', async () => {
      await api('/v1/tables/' + table.id + '/grants/' + grant.id, 'DELETE');
      await refreshAfterWrite('Access revoked.', () => openTable(table.id));
    });
  }
}
action($('grant-form'), 'submit', async () => {
  const id = active.id;
  const permission = $('role').value;
  await api('/v1/tables/' + id + '/grants', 'PUT', { subject: $('recipient').value.trim(),
    ...($('role-label').hidden ? {} : { permission }) });
  await refreshAfterWrite(permission === 'read' ? 'Read access granted.' : 'Permission saved.', () => openTable(id));
});

window.addEventListener('pageshow', (event) => {
  if (event.persisted && login) location.reload();
});
start().catch(error => {
  if (login && !token) $('connect').hidden = false;
  status(error.message, true);
});
