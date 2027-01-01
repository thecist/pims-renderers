import { activeLength, showLength } from '../common/length.js';
import { writer, $, el, button, appearance } from '../common/writer.js';

const lib = writer({ pages: false, notice, render, list, changed });
const root = document.documentElement;
root.classList.toggle('native', /Electron\//.test(navigator.userAgent));
let settingsOpen = false,
  page = 0,
  timeout;
const menu = $('note-menu'),
  opts = $('note-menu-toggle'),
  panel = $('settings-panel'),
  size = 35;
function notice(message, error = false) {
  clearTimeout(timeout);
  $('notice').hidden = !message;
  $('status').textContent = message;
  $('recover-note').hidden = !lib.active || !error;
  if (!error) timeout = setTimeout(() => ($('notice').hidden = true), 5500);
}
function menuOpen(on) {
  menu.hidden = !on;
  opts.setAttribute('aria-expanded', String(on));
  if (on) $('show-notes').focus();
}
function list() {
  const entries = lib.notes;
  page = Math.min(page, Math.max(0, Math.ceil(entries.length / size) - 1));
  const query = $('search').value.toLowerCase();
  const ul = $('note-list');
  ul.replaceChildren();
  for (const n of entries.slice(page * size, (page + 1) * size)) {
    const pos = n.value.toLowerCase().indexOf(query);
    if (pos < 0) continue;
    const li = el('li'),
      open = button('', () => lib.open(n), 'note-row');
    const value = n.value || 'Untitled';
    if (!n.local && n.source) open.append(el('span', n.source, 'source-label'));
    if (!query) open.append(value.slice(0, 1500));
    else {
      const left = Math.max(0, pos - 45);
      open.append(
        (left ? '…' : '') + value.slice(left, pos),
        el('mark', value.slice(pos, pos + query.length)),
        value.slice(pos + query.length, pos + query.length + 600)
      );
    }
    li.append(open);
    ul.append(li);
  }
  const empty = $('empty-list');
  empty.hidden = !!ul.childElementCount;
  empty.textContent = query
    ? 'No matches on this page.'
    : lib.canNew
      ? 'Select + to leave a thought.'
      : 'No compatible notes here.';
  if (!query && !lib.canNew && lib.canSetup && lib.workspace !== 'shared')
    empty.append(el('br'), button('Create Notes', setup));
  $('previous-page').hidden = !page;
  $('next-page').hidden = entries.length <= (page + 1) * size;
}
function changed() {
  const a = lib.active;
  showLength($('length'),settingsOpen?{label:'',limit:'',outside:false}:activeLength(a));
  $('quick-save').hidden = settingsOpen || !a || !a.dirty || a.locked || a.note.local || !lib.signed;
  $('quick-save').disabled = lib.busy;
  $('quick-save').textContent = lib.busy
    ? 'Saving…'
    : a?.m.pending
      ? 'Retry submit'
      : a?.note.isNew
        ? 'Save to PIMS'
        : 'Submit';
  $('save-note').hidden = !a || a.note.local || a.locked || !lib.signed;
  $('versions').hidden = !a?.cell;
  $('new-note').disabled = lib.busy || !lib.canNew;
}
function render() {
  const a = lib.active;
  menuOpen(false);
  root.dataset.view = settingsOpen ? 'settings' : a ? 'editor' : 'list';
  $('list-panel').hidden = !!a || settingsOpen;
  $('editor-panel').hidden = !a || settingsOpen;
  $('open-settings').hidden = !!a;
  opts.hidden = !a || settingsOpen;
  panel.hidden = !settingsOpen;
  $('source-label').hidden = settingsOpen || !a || a.note.local;
  $('source-label').textContent =
    a && !a.note.local ? a.note.source + (a.locked ? ' · Read only' : '') : '';
  if (settingsOpen) settings();
  else panel.replaceChildren();
  if (!a) list();
  changed();
}
function closeSettings() {
  settingsOpen = false;
  render();
  if (lib.active) lib.editor?.focus();
}
function settings() {
  panel.replaceChildren(el('h1', 'Settings'));
  const label = el('label', 'Appearance');
  label.append(appearance());
  panel.append(label);
  panel.append(el('h2', 'Notebooks'));
  const choose = async (id) => {
    settingsOpen = false;
    await lib.select(id);
    render();
    page = 0;
    $('search').value = '';
    list();
  };
  panel.append(
    button('On this device', () => choose('device'), lib.workspace === 'device' ? 'active' : '')
  );
  for (const t of lib.tables) {
    panel.append(
      button(
        t.name + (t.access === 'owner' ? '' : t.access === 'write' ? ' · Shared' : ' · Read only'),
        () => choose(t.id),
        lib.view?.id === t.id ? 'active' : ''
      )
    );
  }
  if (lib.canSetup) panel.append(button('New notebook', setup));
  if (lib.active?.note.local && lib.signed) {
    panel.append(el('h2', 'Copy this note to PIMS'));
    for (const t of lib.tables.filter((t) => ['owner', 'write'].includes(t.access)))
      panel.append(button(t.name, () => lib.sendCopy(t.id)));
  }
  panel.append(
    el('h2', 'Connection'),
    el('p', lib.signed?.name ?? 'Device notes are saved locally in this app profile.')
  );
  if (lib.signed)
    panel.append(
      button('Refresh', () => {
        settingsOpen = false;
        lib.refresh();
      }),
      button('Sign out', lib.logout)
    );
  else panel.append(button('Sign in to PIMS', lib.login));
  panel.append(
    el(
      'p',
      'Ctrl S saves a note. Submit sends a PIMS edit for approval. Alt N starts a note. Ctrl B formats a selection.'
    )
  );
}
function setup() {
  if (
    !confirm(
      'Create a Notes notebook in PIMS? This creates a new table with a required String field for your notes.'
    )
  )
    return;
  settingsOpen = false;
  lib.create('Notes');
}
function showSettings() {
  settingsOpen = true;
  render();
  panel.querySelector('select').focus();
}
function historyView() {
  const detail = $('details');
  detail.replaceChildren(el('h2', 'Version history'));
  for (const h of lib.active.cell.history.toReversed()) {
    const entry = el('details');
    entry.append(
      el('summary', 'Version ' + h.version),
      el('pre', h.state.present ? h.state.value : 'No value')
    );
    detail.append(entry);
  }
  $('extra').showModal();
}
$('dismiss').onclick = () => $('extra').close();
$('search').oninput = list;
$('new-note').onclick = lib.fresh;
$('open-settings').onclick = $('menu-settings').onclick = showSettings;
$('back-to-notes').onclick = closeSettings;
$('show-notes').onclick = lib.back;
$('quick-save').onclick = $('save-note').onclick = lib.save;
$('export').onclick = lib.download;
$('copy').onclick = $('recover-note').onclick = lib.deviceCopy;
$('versions').onclick = historyView;
$('close-window').onclick = () => {
  if (settingsOpen) return closeSettings();
  if (!root.classList.contains('native') && lib.active) return lib.back();
  if (root.classList.contains('native') || window.opener) window.close();
  else location.assign('/pages/');
};
opts.onclick = () => menuOpen(menu.hidden);
document.addEventListener('click', (e) => {
  if (!opts.contains(e.target)) menuOpen(false);
});
function move(dir) {
  page += dir;
  $('list-panel').scrollTop = 0;
  $('search').value = '';
  list();
}
$('previous-page').onclick = () => move(-1);
$('next-page').onclick = () => move(1);
document.addEventListener('keydown', (e) => {
  if (e.isComposing || $('extra').open) return;
  if (e.key === 'Escape') {
    if (!menu.hidden) {
      menuOpen(false);
      opts.focus();
    } else if (settingsOpen) closeSettings();
    else if (lib.active) lib.back();
    else {
      $('search').value = '';
      list();
    }
  }
  if (e.altKey && e.key.toLowerCase() === 'n' && lib.canNew) {
    e.preventDefault();
    settingsOpen = false;
    lib.fresh();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !lib.active && !settingsOpen) {
    e.preventDefault();
    $('search').focus();
  }
  if (!menu.hidden && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
    e.preventDefault();
    const buttons = [...menu.querySelectorAll('button:not([hidden])')];
    buttons[
      (buttons.indexOf(document.activeElement) + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) %
        buttons.length
    ].focus();
  }
});
let pull;
$('list-panel').addEventListener(
  'touchstart',
  (e) => {
    pull = $('list-panel').scrollTop === 0 ? e.touches[0].clientY : null;
  },
  { passive: true }
);
$('list-panel').addEventListener('touchend', (e) => {
  if (pull != null && e.changedTouches[0].clientY - pull > 85) lib.refresh();
  pull = null;
});
lib.start();
