import { activeLength, showLength } from '../common/length.js';
import { writer, $, el, button, titleOf, subtitle, appearance } from '../common/writer.js';
import { icon } from '../common/icons.js';
import { settingsForm } from '../common/field-settings.js';
import { showProposals } from './proposals.js';
import { followPages, followDraft, replacement } from './live.js';
import { autoSubmit, enabled, setEnabled, preferenceKey } from './auto-submit.js';
const desktop = document.querySelector('meta[name="pages-version"]')?.content;

for (const element of document.querySelectorAll('[data-icon]')) {
  const glyph = icon(element.dataset.icon);
  if (element.localName === 'i') element.replaceWith(glyph);
  else element.append(glyph);
}
const mobile = matchMedia('(max-width:800px)');
const dialog = $('dialog'),
  body = $('dialog-body');
let noticeTimer;
function notice(text) {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  $('notice').hidden = !text;
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 6500);
}
const lib = writer({ pages: true, notice, render, list, changed, commands,
  follow:followPages, followDraft, replacement, updated, autoSubmit,
  pause:paused=>{ $('reconnecting').hidden=!paused; }
});
const favorites = new Set(JSON.parse(localStorage.getItem('pims.pages.stars') || '[]'));
const starStorage = () => lib.signed?.managedKey ? sessionStorage : localStorage;
function stars() {
  if (!lib.signed) return 'pims.pages.stars';
  if (lib.signed.managedKey) return 'pims.pages.stars.managed.' + lib.signed.managedKey;
  if (!lib.signed.directOidc) return 'pims.pages.stars.' + lib.signed.subject;
  return 'pims.pages.stars.oidc.' + JSON.stringify([lib.signed.host,lib.signed.issuer,lib.signed.subject]);
}
let starKey = 'pims.pages.stars';
function toggleBar(open) {
  if (mobile.matches) {
    document.body.classList.toggle('open', open);
    document.body.classList.remove('folded');
  } else document.body.classList.toggle('folded', !open);
  (open ? $('workspace') : $('reveal')).focus();
}
function narrow() {
  document.body.classList.remove('open');
}
function action(text, name, run, hint) {
  const b = button('', run, 'nav-item');
  b.append(icon(name), el('span', text, 'nav-title'));
  if (hint) b.append(el('small', hint));
  b.title = text;
  return b;
}
function modal(name) {
  dialog.classList.toggle('dropdown', name === 'Workspaces');
  $('dialog-title').textContent = name;
  body.replaceChildren();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function pick(text, name, run, hint) {
  const b = action(
    text,
    name,
    () => {
      dialog.close();
      narrow();
      run();
    },
    hint
  );
  body.append(b);
  return b;
}
function link(title, name, path) {
  const a = el('a');
  a.href = path;
  a.target = '_blank';
  a.rel = 'noopener';
  a.append(icon(name), title);
  body.append(a);
}
const section = (name) => body.append(el('h3', name));
const starKeyFor = (note) => note.id;
function list() {
  if (starKey !== stars()) {
    starKey = stars();
    favorites.clear();
    for (const key of JSON.parse(starStorage().getItem(starKey) || '[]')) favorites.add(key);
  }
  const fav = $('stars'),
    nav = $('list');
  nav.replaceChildren();
  fav.replaceChildren();
  const items = lib.notes.slice();
  if (lib.active && !items.some((n) => n.id === lib.active.note.id)) items.unshift(lib.active.note);
  for (const n of items) {
    const curr = n.id === lib.active?.note.id,
      star = favorites.has(starKeyFor(n));
    const name = titleOf(curr ? lib.active.m.value : n.value);
    const b = action(name, star ? 'star' : 'file', () => {
      narrow();
      lib.open(n);
    });
    if (curr) b.setAttribute('aria-current', 'true');
    (star ? fav : nav).append(b);
  }
  $('fav').hidden = !fav.children.length;
  if (!items.length) nav.append(el('span', 'No pages yet', 'muted'));
}
function render() {
  const local = lib.workspace === 'device',
    shared = lib.workspace === 'shared';
  $('workspace-name').textContent = local
    ? 'On this device'
    : shared
      ? 'Shared with me'
      : (lib.home?.name ?? 'Workspace');
  $('folder').textContent = lib.view?.name ?? $('workspace-name').textContent;
  $('section-label').textContent = lib.view?.name ?? 'Pages';
  $('connect').lastElementChild.textContent = lib.signed?.name ?? 'Connect to PIMS';
  $('views').hidden = local;
  $('notebooks').replaceChildren();
  if (!local) {
    for (const t of lib.tables.filter((t) => (shared ? t.access !== 'owner' : t.access === 'owner'))) {
      const b = action(t.name, 'book', () => {
        narrow();
        lib.select(t.id, true);
      });
      if (lib.view?.id === t.id) b.setAttribute('aria-current', 'true');
      $('notebooks').append(b);
    }
    if (!shared && lib.canSetup) $('notebooks').append(action('New notebook', 'plus', setup));
  }
  $('new').disabled = lib.busy || !lib.canNew;
  $('empty').hidden = !!lib.active;
  $('editor-panel').hidden = !lib.active;
  $('format').hidden = !lib.active || lib.active.locked;
  $('prompt').hidden = true;
  $('begin').hidden = !lib.canNew && (!lib.canSetup || shared);
  $('begin').textContent = lib.canNew ? 'New page' : 'Create notebook';
  $('lead').textContent = lib.notes.length
    ? 'Choose a page'
    : local
      ? 'Start a page'
      : (lib.view?.name ?? 'Your workspace');
  $('explain').textContent = lib.notes.length
    ? 'Select a page on the left or search the notebook.'
    : local
      ? 'Write here on this device, or connect to your PIMS workspace.'
      : lib.canNew
        ? 'Your first page will appear here.'
        : shared
          ? 'This view has no readable text pages. Open Console to see its other fields.'
          : lib.canSetup
            ? 'Create a notebook for your writing.'
            : 'This host needs a compatible String release.';
  list();
  changed();
  $('scroll').scrollTop = 0;
}
function changed() {
  const a = lib.active,
    content = a?.m.value ?? '';
  $('new').disabled = lib.busy || !lib.canNew;
  $('current').textContent = a ? titleOf(content) : 'Pages';
  document.title = $('current').textContent + ' · Pages';
  const count = content.match(/\S+/gu)?.length ?? 0;
  showLength($('length'),activeLength(a));
  $('measure').textContent = a
    ? count.toLocaleString() +
      (count === 1 ? ' word' : ' words') +
      '   ·   ' +
      Math.max(1, Math.ceil(count / 225)) +
      ' min read'
    : '';
  $('mode').textContent = !a
    ? ''
    : a.note.local
      ? 'On this device'
      : a.note.source + (a.note.version ? '  ·  v' + a.note.version : '');
  $('new-version').hidden=!a?.latest;
  if(a?.latest)$('new-version').textContent='View v'+a.latest.version;
  $('submit').hidden = !a || a.note.local || a.locked;
  $('submit').disabled = lib.busy || !a || (!a.dirty && !a.note.isNew) || !lib.signed;
  $('submit').textContent = a?.m.pending && !lib.busy ? 'Retry submit' : a?.note.isNew ? 'Save to PIMS' : 'Submit';
  $('status').textContent = !a
    ? ''
    : lib.busy
      ? a.sending ? 'Submitting…' : 'Saving…'
      : a.locked
        ? a.note.access === 'read'
          ? 'Read only'
          : a.submitted==='pending' ? 'Pending review' : 'Check decision'
        : a.dirty
          ? a.note.local
            ? 'Saving…'
            : 'Draft'
          : a.note.isNew
            ? 'New page'
            : a.note.local
              ? a.note.stamp
                ? 'Saved locally'
                : ''
              : 'Saved';
  $('prompt').hidden = !a || !!content || a.locked;
  $('star').hidden = !a || a.note.isNew;
  $('star').setAttribute('aria-pressed', String(!!a && favorites.has(starKeyFor(a.note))));
  $('toc').hidden = !a;
  $('format').hidden = !a || a.locked || (!a.sending && (lib.busy || !!a.m.pending));
  const selected = document.querySelector('#sidebar [aria-current=true] .nav-title:not(#notebooks *)');
  if (selected && a) selected.textContent = titleOf(content);
}
function workspaces() {
  modal('Workspaces');
  pick('On this device', 'laptop', () => lib.group('device'), 'Local');
  if (lib.home) pick(lib.home.name, 'cloud', () => lib.group('mine'), 'Owner');
  if (lib.tables.some((t) => t.access !== 'owner'))
    pick('Shared with me', 'users', () => lib.group('shared'));
  if (!lib.signed) pick('Sign in to PIMS', 'arrow', lib.login);
  else {
    section(lib.signed.name);
    if (lib.canSetup) pick('Create a notebook', 'plus', setup);
    pick('Sign out', 'arrow', lib.logout);
  }
}
function setup() {
  modal('Create a PIMS notebook');
  const input = el('input');
  input.value = 'Notes';
  input.maxLength = 160;
  input.setAttribute('aria-label', 'Notebook name');
  body.append(
    input,
    el(
      'p',
      'The first line is the page title. This creates a table with a required String field called Body. Existing workspace access applies to saved pages.'
    )
  );
  const create = pick('Create notebook', 'book', () => lib.create(input.value));
  input.oninput = () => (create.disabled = !input.value.trim());
  input.onkeydown = (e) => {
    if (e.key === 'Enter') create.click();
  };
  input.focus();
  input.select();
}
function filterMenu(title, items, placeholder) {
  modal(title);
  const q = el('input');
  q.type = 'search';
  q.placeholder = placeholder;
  q.setAttribute('aria-label', title);
  body.append(q);
  let buttons = [],
    index = 0;
  const draw = () => {
    while (body.lastChild !== q) body.lastChild.remove();
    const term = q.value.toLowerCase().trim();
    buttons = items
      .filter((item) => (item[0] + ' ' + (item[4] ?? '')).toLowerCase().includes(term))
      .slice(0, 80)
      .map((item) => pick(...item));
    index = 0;
    if (!buttons.length) body.append(el('p', 'No matches.'));
    else buttons[0].classList.add('selected');
  };
  q.oninput = draw;
  q.onkeydown = (e) => {
    if (e.isComposing || !buttons.length) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      buttons[index].click();
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      buttons[index].classList.remove('selected');
      index = (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[index].classList.add('selected');
      buttons[index].scrollIntoView({ block: 'nearest' });
    }
  };
  draw();
  q.focus();
}
function search() {
  const items = lib.notes.map((n) => [
    titleOf(n.value),
    'file',
    () => lib.open(n),
    n.source ?? 'Device',
    n.value
  ]);
  filterMenu('Search this notebook', items, 'Search titles and text…');
}
function insert(p, s = '') {
  lib.editor?.wrap(p, s);
}
function commands() {
  const rows = [
    ['Heading 1', 'file', () => insert('# '), '#'],
    ['Heading 2', 'file', () => insert('## '), '##'],
    ['Heading 3', 'file', () => insert('### '), '###'],
    ['Bulleted list', 'order', () => insert('- ')],
    ['Numbered list', 'order', () => insert('1. ')],
    ['To-do list', 'order', () => insert('- [ ] ')],
    ['Quote', 'pen', () => insert('> ')],
    ['Code block', 'terminal', () => insert('~~~\n', '\n~~~')],
    ['Divider', 'file', () => insert('\n\n---\n\n')],
    ['Today', 'history', () => insert(new Date().toLocaleDateString(undefined, { dateStyle: 'long' }))],
    [
      'Meeting notes',
      'book',
      () => insert('Meeting notes\n\n## Agenda\n- \n\n## Decisions\n- \n\n## Actions\n- [ ] ')
    ],
    [
      'Daily log',
      'book',
      () =>
        insert(
          new Date().toLocaleDateString(undefined, { dateStyle: 'full' }) +
            '\n\n## Today\n- \n\n## Tomorrow\n- '
        )
    ],
    ['Literal slash', 'pen', () => insert('/'), '/']
  ];
  filterMenu('Insert', rows, 'Find a command…');
}
function outline() {
  modal('Page outline');
  const lines = lib.active.m.value.split('\n');
  lines.forEach((line, i) => {
    if (i === 0 || /^#{1,6}\s/.test(line)) pick(titleOf(line), 'file', () => lib.editor?.jump?.(i + 1));
  });
}
function latestView(){
  const cell=lib.active?.latest;
  if(!cell)return;
  modal('Approved version · v'+cell.version);
  body.append(el('p','Your text is still open. Viewing this version leaves it unchanged.'),
    el('pre',cell.state.present?cell.state.value:'Empty field'));
  pick('Back to my text','pen',()=>lib.editor?.focus());
  pick('Download my text','down',lib.download);
}
function updated(events){
  if(!dialog.open)return;
  const title=$('dialog-title').textContent;
  if(title==='Version history')historyView();
  if(title.startsWith('Approved version ·'))latestView();
  if(events.some(e=>e.kind==='cell'))
    body.querySelector('.page-review')?.dispatchEvent(new Event('approved'));
}
function historyView() {
  modal('Version history');
  for (const h of (lib.active?.latest?.history ?? lib.active?.cell?.history ?? []).toReversed()) {
    const block = el('details');
    block.append(
      el('summary', 'Version ' + h.version + ' · ' + h.kind),
      el('pre', h.state.present ? h.state.value : 'No value')
    );
    body.append(block);
  }
}
function menu() {
  modal('Page options');
  const a = lib.active;
  const tools = lib.management();
  if (tools?.canReview && tools.pages.length)
    pick('Proposals', 'file', () => {
      modal('Proposals');
      showProposals({tools,body,dialog,notice,current:a?.note});
    });
  if (tools?.canConfigure)
    pick('Field settings','settings',async ()=>{
      modal('Field settings');
      const loading=el('p','Loading settings…');
      body.append(loading);
      try {await tools.refreshField();}
      catch(e){loading.textContent=e.message;return;}
      if(!dialog.open || !body.contains(loading))return;
      loading.remove();
      const form=settingsForm({...tools,onCancel:()=>dialog.close(),onSave:async value=>{
        await tools.configure(value);
        if(body.contains(form))dialog.close();
        notice('Field settings saved. Pending proposals are unchanged.');
      }});
      body.append(form);
      form.querySelector('select').focus();
    });
  if (a) {
    if (a.cell) pick('Version history', 'history', historyView);
    if (a.note.local && lib.signed) {
      for (const t of lib.tables.filter((t) => ['owner', 'write'].includes(t.access)))
        pick('Copy to ' + t.name, 'cloud', () => lib.sendCopy(t.id));
    }
    pick('Duplicate on this device', 'copy', lib.deviceCopy);
    pick('Download Markdown', 'down', lib.download);
    if (!a.locked) pick('Insert a block', 'plus', commands, '/');
    section('Layout');
  }
  pick('Toggle full width', 'expand', () => toggle('wide'));
  pick('Toggle serif type', 'pen', () => toggle('serif'));
  pick('Focus mode', 'side', () => toggleBar(document.body.classList.contains('folded')));
  if (!desktop) {
    section('More');
    link('Open Console', 'terminal', '/');
    link('Open Sticky', 'sticky', '/sticky/');
  }
}
function toggle(key) {
  const on = document.body.classList.toggle(key);
  localStorage.setItem('pims.pages.' + key, String(on));
}
function settings() {
  modal('Settings');
  const label = el('label', 'Appearance');
  label.append(appearance());
  body.append(label);
  const user=lib.signed;
  if(user && lib.tables.some(t=>['owner','write'].includes(t.access))){
    const row=el('label','Auto-submit','auto-submit');
    const input=el('input');
    input.type='checkbox';
    input.id='auto-submit';
    input.setAttribute('role','switch');
    input.setAttribute('aria-describedby','auto-submit-hint');
    input.checked=enabled(user);
    const hint=el('p','Send edits to existing pages after 2 seconds without typing. Applies across your notebooks ' + (user.managedKey ? 'during this login' : desktop ? 'in this app' : 'in this browser') + '. Each field keeps its approval rules.');
    hint.id='auto-submit-hint';
    input.onchange=()=>{
      if(user!==lib.signed)return dialog.close();
      try{
        setEnabled(user,input.checked);
        if(!input.checked)lib.cancelAutoSubmit();
      }catch{
        input.checked=enabled(user);
        hint.textContent='Unable to save this preference. Check your browser storage settings.';
      }
    };
    row.append(input);
    body.append(row,hint);
  }
  pick('Workspace and account', 'cloud', workspaces);
  if (desktop && !user) link('Choose PIMS connection file…', 'cloud', '/choose-connection');
  pick('Toggle full width', 'expand', () => toggle('wide'));
  pick('Toggle serif type', 'pen', () => toggle('serif'));
  section('Shortcuts');
  body.append(
    el(
      'p',
      'Ctrl K to search · Alt N for a new page · Ctrl S to save · Ctrl B and Ctrl I to format. Type / at the start of a line for blocks.'
    )
  );
  body.append(
    el(
      'p',
      'Save new pages to PIMS manually. Device notes stay in this ' + (desktop ? 'app' : 'browser') +
      '. Download a copy before closing unsent work.'
    )
  );
  if (desktop) {
    section('PIMS Pages ' + desktop);
    link('View latest release', 'history', '/releases');
    link('Download latest installer', 'down', '/installer');
    body.append(el('p','Save your work and close Pages before running the installer. Your device notes and settings will stay here.'));
  } else {
    link('Console', 'terminal', '/');
    link('Sticky', 'sticky', '/sticky/');
  }
}
for (const key of ['serif', 'wide'])
  document.body.classList.toggle(key, localStorage.getItem('pims.pages.' + key) === 'true');
for (const [label, title, p, s] of [
  ['B', 'Bold', '**', '**'],
  ['I', 'Italic', '*', '*'],
  ['<>', 'Inline code', '\x60', '\x60'],
  ['H1', 'Heading 1', '# '],
  ['H2', 'Heading 2', '## '],
  ['•', 'Bulleted list', '- '],
  ['❝', 'Quote', '> ']
]) {
  if (label === 'H1') $('format').append(el('span', '', 'divider'));
  const b = button(label, () => insert(p, s));
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onmousedown = (e) => e.preventDefault();
  $('format').append(b);
}
$('format').append(button('+ Insert', commands));
$('close').onclick = () => dialog.close();
dialog.onclick = (e) => {
  if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left) dialog.close();
};
$('more').onclick = menu;
$('new-version').onclick = latestView;
$('find').onclick = search;
$('settings').onclick = settings;
addEventListener('storage',event=>{
  if(event.key!==null && event.key!==preferenceKey(lib.signed))return;
  const on=enabled(lib.signed);
  if(!on)lib.cancelAutoSubmit();
  if($('auto-submit'))$('auto-submit').checked=on;
});
$('toc').onclick = outline;
$('submit').onclick = lib.save;
$('new').onclick = () => {
  narrow();
  lib.fresh();
};
$('star').onclick = () => {
  const id = starKeyFor(lib.active.note);
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  starStorage().setItem(starKey, JSON.stringify([...favorites]));
  list();
  changed();
};
$('begin').onclick = () => (lib.canNew ? lib.fresh() : setup());
$('workspace').onclick = workspaces;
$('connect').onclick = () => (lib.signed ? workspaces() : lib.login());
$('refresh').onclick = lib.refresh;
$('collapse').onclick = () => toggleBar(false);
$('reveal').onclick = () => toggleBar(true);
$('shade').onclick = narrow;
$('slash').onclick = commands;
document.addEventListener('keydown', (e) => {
  if (dialog.open || e.isComposing) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    search();
  }
  if (e.altKey && e.key.toLowerCase() === 'n' && lib.canNew) {
    e.preventDefault();
    $('new').click();
  }
  if (e.key === 'Escape') narrow();
});
await lib.start();
if (!lib.active && !lib.signed && lib.workspace === 'device' && !lib.notes.length) lib.fresh();
performance.mark('pages-ready');
