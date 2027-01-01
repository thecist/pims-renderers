// Native, hidden Electron application tests. No user's browser, identity or profile.
const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync, mkdtempSync } = require('node:fs');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const output = resolve(process.env.PIMS_TEST_OUTPUT || '.scratch/desktop');
mkdirSync(output, { recursive: true });
app.setPath('userData', mkdtempSync(join(output, 'profile-')));
app.disableHardwareAcceleration();
let server, win, base;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const evaluate = (js) => win.webContents.executeJavaScript(js);
const click = (selector) =>
  evaluate('document.querySelector(' + JSON.stringify(selector) + ').click();true');
async function waitFor(js) {
  for (let i = 0; i < 150; i++) {
    if (await evaluate(js)) return;
    await sleep(70);
  }
  throw Error('Timeout on ' + js + ': ' + (await evaluate('document.body.innerText')).slice(0, 350));
}
async function shot(name) {
  await evaluate(
    'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))'
  );
  await sleep(300);
  const img = (await win.webContents.capturePage()).resize({ width: win.getContentSize()[0] });
  writeFileSync(join(output, name + '.png'), img.toPNG());
}
async function go(route, width, height) {
  win.setContentSize(width, height);
  const now = performance.now();
  await win.loadURL(base + route);
  await waitFor("document.readyState==='complete'");
  console.log(route, 'loaded', Math.round(performance.now() - now), 'ms');
}
async function type(text) {
  await waitFor("document.querySelector('.cm-content')");
  await evaluate("document.querySelector('.cm-content').focus();true");
  await win.webContents.insertText(text);
  await sleep(270);
}
const overflows = () =>
  evaluate(
    'document.documentElement.scrollWidth>innerWidth || document.querySelector("main").scrollWidth>document.querySelector("main").clientWidth+2'
  );
async function run() {
  const { createServer } = await import('../table/server.js');
  const { supported } = await import('../table/editors.js');
  server = createServer({
    host: 'http://127.0.0.1:8081',
    issuer: 'https://issuer.example.test',
    domain: 'https://login.example.test',
    clientId: 'test'
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
  win = new BrowserWindow({
    width: 430,
    height: 540,
    frame: false,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  const errors = [];
  win.webContents.on('console-message', (_event, details) => {
    if (details.level === 'error') {
      console.log('script error', details.message, details.sourceId, details.lineNumber);
      errors.push(details.message);
    }
  });
  win.webContents.on('did-fail-load', (_e, c, description) =>
    console.error('Failed load', c, description)
  );
  await go('/sticky/', 430, 540);
  await waitFor("!!document.querySelector('#new-note').onclick");
  console.log(
    'Sticky list ready',
    await evaluate("Math.round(performance.getEntriesByName('pims-list-ready')[0].startTime)"),
    'ms'
  );
  assert.equal(
    await evaluate("performance.getEntriesByType('resource').some(e=>e.name.endsWith('/editor.js'))"),
    false
  );
  await shot('sticky-empty');
  await click('#new-note');
  await type(
    'Ideas for the garden\n\n- Plant mint by the steps\n- Pick up two clay pots\n- Ask Ada about the lemon tree'
  );
  await shot('sticky-edit');
  await click('#note-menu-toggle');
  await click('#show-notes');
  for (const value of [
    'Reading list\nThe Dispossessed\nA Room of One’s Own',
    'Pick up the prints\n\nThe shop closes at six.'
  ]) {
    await click('#new-note');
    await type(value);
    await click('#note-menu-toggle');
    await click('#show-notes');
  }
  assert.equal(await evaluate("document.querySelectorAll('.note-row').length"), 3);
  await evaluate(
    "localStorage.setItem('pims.appearance','light');document.documentElement.dataset.theme='light'"
  );
  await shot('sticky');
  await click('#open-settings');
  await evaluate("const sel=document.querySelector('select');sel.value='dark';sel.onchange();true");
  await click('#back-to-notes');
  await shot('sticky-dark');
  await evaluate("const q=document.querySelector('#search');q.value='lemon';q.oninput();true");
  assert.equal(await evaluate("document.querySelectorAll('.note-row').length"), 1);
  await click('.note-row');
  await waitFor("document.querySelector('.cm-content')?.innerText.includes('lemon')");
  await click('#note-menu-toggle');
  await click('#menu-settings');
  await evaluate("const sel2=document.querySelector('select');sel2.value='light';sel2.onchange();true");
  await go('/pages/', 1280, 810);
  await waitFor("document.querySelector('.cm-content')?.innerText.includes('prints')");
  await click('#new');
  await type(
    'A small garden in the city\n\nI came home with two pots of basil and a packet of seeds. By the end of the afternoon I had plans for half the balcony.\n\n## Before the weekend\n- Measure the railing for the planter boxes.\n- Ask Ada which herbs made it through winter.\n- Move the mint into a pot of its own.\n\n## A note for next time\nLeave space for a chair. I want to sit out there with a book.'
  );
  await click('#star');
  assert.equal(await overflows(), false);
  await shot('pages');
  await click('#slash');
  await shot('commands');
  await evaluate(
    "const input=document.querySelector('#dialog input');input.value='Divider';input.oninput();true"
  );
  await click('#dialog-body button');
  await waitFor(
    "Object.keys(localStorage).filter(k=>k.startsWith('pims.device.note.')).some(k=>JSON.parse(localStorage.getItem(k)).value.includes('---'))"
  );
  await click('#workspace');
  await shot('workspaces');
  await click('#close');
  await click('#find');
  await evaluate(
    "const search=document.querySelector('#dialog input');search.value='Ada';search.oninput();true"
  );
  assert.equal(await evaluate("document.querySelectorAll('#dialog-body button').length"), 2);
  await click('#close');
  win.setContentSize(370, 720);
  await shot('pages-mobile');
  assert.equal(await overflows(), false);
  await go('/', 1180, 740);
  await waitFor("!document.querySelector('#connect').hidden");
  await shot('console-login');
  // Exercise public presentation code with a deterministic in-memory API fixture.
  const fixture = supported.map(({ editor, ...p }) => ({
    ...p,
    apiVersion: '2.0.0',
    name: editor,
    ...(p.version === '3.0.0'
      ? { mergeFormat: editor === 'milliseconds' ? 'pims.resolutions.v2' : 'pims.resolutions.v1' }
      : {}),
    ...(p.version === '3.0.0' && editor === 'tag-set' ? { interpretFormat: 'pims.operations.v1' } : {})
  }));
  const fields = ['string', 'tag-set', 'milliseconds'].map((name, index) => {
    const { editor, ...pin } = supported.find((p) => p.editor === name && p.version === '3.0.0');
    return {
      name: ['Task', 'Tags', 'Duration'][index],
      id: 'f' + index,
      typeRef: { required: index === 0, settings: {}, approval: 'automatic', pin }
    };
  });
  const table = { name: 'Reading log', id: 'log', access: 'owner', fields, views: [] };
  const rows = [
    'Read the first chapter',
    'Outline the review',
    'Compare both editions',
    'Send notes to Ada'
  ].map((s, i) => ({
    id: 'r' + i,
    values: {
      f0: s,
      f1: [['History'], ['Draft'], ['Review'], ['Draft', 'History']][i],
      f2: { milliseconds: (i + 1) * 910000 }
    }
  }));
  const data = {
    '/openapi.json': { paths: { '/v1/tables': {}, '/v1/views': {} } },
    '/v1/types': { packages: fixture },
    '/v1/tables': {
      workspace: { name: 'My workspace' },
      tables: [
        table,
        { ...table, name: 'Projects', id: 'projects' },
        { ...table, name: 'Archive', id: 'archive' }
      ]
    },
    '/v1/tables/log': table,
    '/v1/tables/log/rows': { rows },
    '/v1/tables/log/grants': { grants: [] },
    '/v1/workspace/grants': { grants: [] },
    '/v1/groups': { groups: [] },
    '/v1/tables/log/rows/r0/cells/f0': {
      version: 1,
      state: { present: true, value: rows[0].values.f0 },
      proposals: [],
      history: [
        {
          version: 1,
          kind: 'initialize',
          effectiveEdits: [],
          state: { present: true, value: rows[0].values.f0 }
        }
      ]
    }
  };
  const local = await import('../table/server.js');
  const fixtureServer = local.createServer();
  await new Promise((ok) => fixtureServer.listen(0, '127.0.0.1', ok));
  base = 'http://127.0.0.1:' + fixtureServer.address().port;
  await go('/', 1280, 810);
  await waitFor("!document.querySelector('#connect').hidden");
  await evaluate(
    'window.fixture=' +
      JSON.stringify(data) +
      ";window.calls=[];window.fetch=async(url,options)=>{let key=new URL(url).pathname;calls.push([key,options?.body]);return Response.json(key==='/v1/token'?{access_token:'fixture',expires_in:600}:fixture[key]??{}, {status:key==='/v1/token'||fixture[key]?200:404})};document.querySelector('#address').value='http://127.0.0.1:8081';document.querySelector('#jwt').value='automated-fixture';document.querySelector('#login').requestSubmit();true"
  );
  await waitFor("document.querySelectorAll('#grid tbody tr').length===5");
  await shot('console');
  await click('#grid .cell-value');
  await waitFor("document.querySelector('#cell textarea')");
  await evaluate(
    "const area=document.querySelector('#cell textarea');area.value+='!';area.dispatchEvent(new Event('input'));true"
  );
  await evaluate(
    "Array.from(document.querySelectorAll('#cell button')).find(b=>b.innerText==='Queue revision').click();true"
  );
  await waitFor("document.querySelector('.queue')?.innerText.includes('insert')");
  assert.equal(await evaluate("calls.some(([p])=>p.endsWith('/proposals'))"), false);
  await shot('console-edit');
  await evaluate(
    "Array.from(document.querySelectorAll('#cell button')).find(b=>b.innerText==='Close').click();true"
  );
  await click('#new-field');
  await waitFor("!document.querySelector('#add-field').hidden");
  assert.equal(await evaluate("document.querySelectorAll('#type option').length"), 6);
  await shot('console-field');
  fixtureServer.close();
  const { exercise } = await import('./managed.mjs');
  await exercise({ win, createServer, data, click, waitFor, evaluate, type, shot });
  assert.deepEqual(errors, []);
  console.log('Native application checks passed.');
}
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e.stack);
    app.exit(1);
  });
