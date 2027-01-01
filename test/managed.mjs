// This fixture exists only while the hidden application test is running.
import assert from 'node:assert/strict';
import { once } from 'node:events';
export async function exercise({ win, createServer, data, click, waitFor, evaluate, type, shot }) {
  const cfg = { clientId: 'fixture', issuer: 'https://test.invalid', domain: '', host: '' };
  const server = createServer(cfg);
  const [serve] = server.listeners('request');
  server.removeListener('request', serve);
  const calls = [];
  let exchanges = 0;
  const send = (res, value) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  const table = data['/v1/tables/log'];
  table.name = 'Notes';
  data['/v1/tables/log/rows'].rows.length = 1;
  data['/v1/tables'].tables = [table, { id: 'shared', name: 'Shared project', access: 'read' }];
  data['/v1/tables/shared'] = { ...table, id: 'shared', access: 'read', name: 'Shared project' };
  data['/v1/tables/shared/rows'] = { rows: [{ id: 'shared', values: { f0: 'Shared document' } }] };
  data['/v1/tables/shared/rows/shared/cells/f0'] = {
    version: 1,
    state: { present: true, value: 'Shared document' },
    history: []
  };
  server.on('request', async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/oauth2/token') {
      const claims = {
        nonce: 'test',
        iss: cfg.issuer,
        sub: 'only-in-tests',
        token_use: 'id',
        aud: cfg.clientId,
        exp: Date.now() / 1000 + 180
      };
      return send(res, {
        id_token: 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture'
      });
    }
    if (path === '/v1/token') {
      exchanges++;
      return send(res, { access_token: 'fixture', expires_in: 120 });
    }
    if (path.startsWith('/v1/') && req.headers.authorization !== 'Bearer fixture')
      return res.writeHead(401).end();
    if (path === '/v1/tables/log/rows' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { values } = JSON.parse(body);
      calls.push(values);
      const row = { id: 'new', values };
      data[path].rows.push(row);
      data[path + '/new/cells/f0'] = {
        version: 1,
        state: { present: true, value: values.f0 },
        history: []
      };
      return send(res, row);
    }
    if (path === '/v1/tables/log/rows/new/cells/f0/proposals') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      calls.push(payload);
      const cell = data[path.slice(0, -10)];
      const { replay } = await import('../common/text.js');
      cell.state.value = replay(cell.state.value, payload.inputs);
      cell.version++;
      data['/v1/tables/log/rows'].rows.at(-1).values.f0 = cell.state.value;
      return send(res, { decision: { outcome: 'applied', version: cell.version } });
    }
    if (data[path]) return send(res, data[path]);
    serve(req, res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  cfg.host = cfg.domain = base;
  async function login(route) {
    await win.loadURL(base + route);
    const pending = {
      ...cfg,
      redirect: base + '/',
      state: 'state',
      nonce: 'test',
      verifier: 'test',
      deadline: Date.now() + 120000
    };
    await evaluate(
      "sessionStorage.setItem('pims.return'," +
        JSON.stringify(route) +
        ");sessionStorage.setItem('pims.cognito.pending'," +
        JSON.stringify(JSON.stringify(pending)) +
        ');true'
    );
    // The callback immediately replaces the root navigation. Wait for the
    // actual exchange on the destination instead of the transient root load.
    const expected = exchanges + 1;
    await evaluate("location.assign('/?state=state&code=test');true");
    for (let i = 0; i < 100 && exchanges < expected; i++) {
      await new Promise(ok => setTimeout(ok, 100));
    }
    assert.equal(exchanges, expected);
    assert.equal(win.webContents.getURL(), base + route);
  }
  async function checkReload(ready) {
    await waitFor(ready);
    const count = exchanges;
    const loaded = once(win.webContents, 'did-finish-load');
    win.webContents.reload();
    await loaded;
    await waitFor(ready);
    assert.equal(exchanges, count, 'AUTH-09 reload must reuse the original session');
  }
  try {
    win.setContentSize(1200, 760);
    await login('/pages/');
    await checkReload(
      "document.getElementById('workspace-name')?.textContent==='My workspace' && document.querySelector('.cm-content')"
    );
    await click('#new');
    await type('A private note');
    assert.equal(calls.length, 0);
    await click('#submit');
    await waitFor("document.getElementById('mode').textContent.includes('v1')");
    assert.deepEqual(calls, [{ f0: 'A private note' }]);
    await type('Added ');
    await click('#submit');
    await waitFor("document.getElementById('mode').textContent.includes('v2')");
    await waitFor("!document.getElementById('new').disabled");
    assert.equal(calls[1].baseVersion, 1);
    await click('#workspace');
    await shot('workspace-connected');
    await evaluate(
      "Array.from(document.querySelectorAll('#dialog-body button')).find(b=>b.textContent.includes('Shared with me')).click();true"
    );
    await waitFor("document.getElementById('status').textContent==='Read only'");
    assert.equal(
      await evaluate(
        "document.querySelector('#submit').hidden && document.querySelector('#new').disabled"
      ),
      true
    );
    await shot('shared');
    win.setContentSize(430, 540);
    await login('/sticky/');
    await checkReload("document.querySelector('.note-row')?.innerText.includes('Added ')");
    await click('.note-row');
    await waitFor("document.querySelector('.cm-content')?.innerText.includes('A private note')");
    assert.equal(
      await evaluate(
        "Object.keys(localStorage).some(k=>localStorage.getItem(k).includes('A private note'))"
      ),
      false
    );
    assert.equal(calls.length, 2);
    console.log(
      'Verified callback routing, session reloads, explicit saves, shared reader, cross-renderer reopening and local privacy.'
    );
  } finally {
    server.close();
  }
}
