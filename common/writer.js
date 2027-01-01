import { measured, scopeForLength } from './length.js';
import { editableReleases, releaseFor, loadOperations } from './editors.js';
import { currentField, settingsPath, reviewPath } from './field-settings.js';
import { model, track, validate, observeChanges } from './text.js';
import { client } from './client.js';
import { list, localNote, persist, keyOf } from './device.js';
import {
  baseFor,
  createNotebook,
  entries,
  destination,
  submitText,
  writable,
  portion
} from './library.js';

export const $ = (id) => document.getElementById(id);
export const el = (tag, text, klass) => {
  const x = document.createElement(tag);
  x.textContent = text ?? '';
  if (klass) x.className = klass;
  return x;
};
export function button(title, fn, klass) {
  const b = el('button', title, klass);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
export const titleOf = (s) =>
  s
    .split('\n', 1)[0]
    .replace(/^#{1,6}\s+/, '')
    .trim()
    .slice(0, 120) || 'Untitled';
export const subtitle = (s) =>
  s
    .slice(s.indexOf('\n') + 1)
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 105);
export function download(s) {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([s], { type: 'text/markdown;charset=utf-8' }));
  a.download =
    titleOf(s)
      .replace(/[^\p{L}\p{N}_. -]+/gu, '')
      .slice(0, 72) + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
export function theme(value = localStorage.getItem('pims.appearance') || 'system') {
  document.documentElement.dataset.theme =
    value === 'system' ? (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light') : value;
  return value;
}
export function appearance() {
  const select = el('select');
  select.setAttribute('aria-label', 'Appearance');
  for (const name of ['System', 'Light', 'Dark']) select.add(new Option(name, name.toLowerCase()));
  select.value = theme();
  select.onchange = () => localStorage.setItem('pims.appearance', theme(select.value));
  return select;
}

export function writer(ui) {
  let turn = 0,
    commitTimer,
    editor,
    localTimer,
    loaded,
    loadTurn = 0;
  let releases = [],
    tables = [],
    home,
    active,
    view,
    notes = [],
    busy = false,
    workspace = 'device';
  const auth = client(() => {
    auto?.cancel();
    live?.watch(null);
    ++turn;
    tables = [];
    home = null;
    view = null;
    workspace = 'device';
    releases = [];
    if (active && !active.note.local) {
      if (!active.dirty && !active.m.pending) clear();
      else {
        active.cell = null;
        delete active.measurement;
        delete active.latest;
        active.locked = true;
        active.note = { id: 'unsent', source: 'Unsent text', access: 'expired' };
        mount(false);
      }
    }
    document.querySelector('dialog[open]')?.close();
    notes = list();
    ui.render();
    ui.notice('Session ended. Sign in again to use PIMS. Copy any unsent text first.');
  });
  const api = auth.api;
  const live = ui.follow?.({api, refresh:catchUp, denied:lostAccess, pause:ui.pause});
  let liveEpoch=0, opening, deciding=false, composing=false;
  if(live){
    $('editor-panel').addEventListener('compositionstart',()=>{composing=true;auto?.cancel();});
    $('editor-panel').addEventListener('compositionend',()=>{composing=false;auto?.edited();});
  }
  const call =
    (fn) =>
    async (...args) => {
      try {
        return await fn(...args);
      } catch (e) {
        ui.notice(e.message || 'Unable to complete the action.', true);
      }
    };
  const auto=ui.autoSubmit?.({
    current:()=>active, identity:()=>auth.identity, notice:ui.notice,
    waiting:()=>busy || deciding || composing || !!document.querySelector('dialog[open]'),
    send:call(()=>save('auto'))
  });
  function refreshList() {
    if (workspace === 'device') {
      notes = list();
      if (active?.note.local && !notes.some((n) => n.id === active.note.id)) notes.unshift(active.note);
    }
    ui.list();
  }
  function flush() {
    clearTimeout(localTimer);
    if (active?.note.local && active.dirty) {
      persist(active.note, active.m.value);
      active.dirty = false;
      ui.changed();
      refreshList();
    }
  }
  function changed(value, hint) {
    track(active.m, value, active.note.field?.typeRef.settings, hint);
    if(live && !active.dirty)ui.notice('');
    active.dirty = true;
    if(!composing)auto?.edited();
    if (active.note.local) {
      active.m.ops.length = 0;
      active.m.typed = false;
    }
    if (active.note.local) {
      clearTimeout(localTimer);
      localTimer = setTimeout(call(flush), 180);
    }
    clearTimeout(commitTimer);
    commitTimer = setTimeout(() => ui.changed(), 80);
  }
  function destroy() {
    auto?.cancel();
    composing=false;
    ++loadTurn;
    editor?.destroy();
    editor = null;
    $('editor-panel').replaceChildren();
  }
  function clear() {
    destroy();
    active = null;
    clearTimeout(commitTimer);
  }
  function leave() {
    if (busy) return false;
    flush();
    if (active?.dirty && !confirm('Discard the unsent changes in this tab? Cancel to keep writing.'))
      return false;
    ++turn;
    clear();
    return true;
  }
  function mount(focus) {
    destroy();
    const current = active,
      generation = loadTurn,
      parent = $('editor-panel');
    const options = {
      headline: ui.pages,
      readonly: current.locked || busy || !!current.m.pending,
      change: changed,
      commands: ui.commands
    };
    function formatted(lib, selection) {
      parent.replaceChildren();
      editor = lib.mount(parent, current.m.value, { ...options, selection });
      if (focus) editor.focus();
    }
    if (loaded) {
      formatted(loaded);
      return;
    }
    // Accept typing on the first frame, before downloading the optional Markdown engine.
    const input = el('textarea');
    input.className = 'fallback';
    input.placeholder = ui.pages ? 'Untitled' : 'Leave a thought…';
    input.setAttribute('aria-label', ui.pages ? 'Page content' : 'Note text');
    input.value = current.m.value;
    input.readOnly = options.readonly;
    parent.append(input);
    let edited = false;
    observeChanges(input, (value, selection) => {
      edited = true;
      changed(value, selection);
    });
    if (focus) input.focus();
    editor = {
      focus: () => input.focus(),
      remote({from,to,insert}) {
        input.setRangeText(insert,from,to,'preserve');
        return true;
      },
      destroy: () => input.remove(),
      wrap: (p, s = '') => {
        const a = input.selectionStart,
          b = input.selectionEnd;
        input.setRangeText(p + input.value.slice(a, b) + s, a, b, 'end');
        input.dispatchEvent(new Event('input'));
        input.focus();
      }
    };
    import('/common/editor.js')
      .then((lib) => {
        loaded = lib;
        if (generation !== loadTurn || !input.isConnected) return;
        if (edited) return; // preserve the native undo stack of early typists
        focus = document.activeElement === input;
        formatted(lib, { anchor: input.selectionStart, head: input.selectionEnd });
      })
      .catch(() => ui.notice('Plain text mode. Markdown formatting could not load.'));
  }
  function show(note, focus = true, cell, scope=scopeForLength(note)) {
    const start = cell?.state?.value ?? note.value;
    active = {
      note,
      m: model(start,[],releaseFor(note.field,releases)?.inputUnit==='grapheme'),
      locked: !note.local && (!writable(note.access) || !!note.shared && !note.present),
      cell,
      measurement: measured(scope,cell?.state,cell?.valueLength,cell?.version),
      dirty: false
    };
    ui.render();
    mount(focus);
    ui.changed();
  }
  async function open(note, focus = true) {
    if (!note || active?.note.id === note.id) {
      editor?.focus();
      return;
    }
    if (!leave()) return;
    ui.render();
    if (note.local) return show(note, focus);
    const ticket = turn;
    const scope=scopeForLength(note);
    opening=ticket;
    let cell;
    try {cell=await api(note.path);}
    finally {if(opening===ticket)opening=undefined;}
    if (ticket !== turn) return;
    const value = cell.state.present ? cell.state.value : '';
    Object.assign(note, { value, version: cell.version, present: cell.state.present });
    show(note, focus, cell, scope);
  }
  function fresh() {
    if (!leave()) return;
    const local = workspace === 'device';
    if (local) show(localNote());
    else {
      const field = view && destination(view, releases);
      if (!field) {
        ui.render();
        return ui.notice('Choose a writable notebook or create one first.');
      }
      show({
        id: 'new',
        isNew: true,
        view: view.id,
        value: '',
        field,
        access: view.access,
        source: view.name
      });
    }
  }
  async function save(source) {
    if (!active || busy || active.locked) return;
    const background=source==='auto';
    auto?.cancel();
    if (active.note.local) {
      flush();
      ui.notice('Saved on this device.');
      return;
    }
    if (!auth.identity) throw Error('Save a device copy before signing in again.');
    const { note, m } = active,
      current = active;
    // Keep the exact boundary of an in-flight batch. Typing can continue in
    // Pages while it travels, even if delivery later needs a manual retry.
    const scope=scopeForLength(note);
    const sent=background?{count:m.ops.length,value:m.value}:current.autoRetry;
    const trailing=()=>sent && m.ops.length>sent.count
      ? {value:sent.value,rest:m.ops.slice(sent.count)}:undefined;
    validate(sent?.value??m.value, note.field.typeRef.settings, m.graphemes);
    if (!active.dirty && !note.isNew) return ui.notice('No unsent changes.');
    if (note.uncertain) throw Error('Check the notebook for this page before creating another copy.');
    let part=trailing();
    if (!sent && note.present && m.ops.length > 64) {
      part = portion(m, note.field.typeRef.settings);
      if (
        !m.pending &&
        !confirm(
          'PIMS accepts 64 edits per revision. Send the first 64 now and keep the remaining ' +
            part.rest.length +
            ' edits in this tab?'
        )
      )
        return;
    }
    busy = true;
    ++liveEpoch;
    if(background){
      current.sending=true;
      m.typed=false;
    }else mount(false);
    ui.changed();
    try {
      let path = note.path,
        message;
      if (note.isNew) {
        let row;
        try {
          row = await api(baseFor(note.view) + '/rows', 'POST', {
            values: { [note.field.id]: m.value }
          });
        } catch (e) {
          if (!e.status || e.status >= 500) note.uncertain = true;
          throw e;
        }
        path =
          baseFor(note.view) +
          '/rows/' +
          encodeURIComponent(row.id) +
          '/cells/' +
          encodeURIComponent(note.field.id);
        Object.assign(note, { isNew: false, id: path, rowId: row.id, path, value: m.value, version: 1, present: true });
        notes.unshift(note);
        message = 'Saved to PIMS.';
      } else {
        const receipt = await submitText(api, note, m, part);
        if(active!==current || active.note!==note)return;
        const measurement=measured(scope,receipt.submission?.proposed,receipt.proposedLength,note.version);
        if (measurement) current.measurement=measurement;
        delete current.autoRetry;
        if(sent)part=trailing();
        const outcome = receipt.decision?.outcome;
        if(outcome==='partial')live?.announce();
        if (outcome !== 'applied') {
          active.locked = true;
          active.submitted = outcome ?? 'pending';
          active.receipt = { proposalId:receipt.proposalId, revision:receipt.revision };
          active.dirty = !!part;
          if(sent && part) {
            active.afterSubmit=part;
            return ui.notice('Submitted for review. Your later typing is still in this tab.');
          }
          if (part)
            return ui.notice(
              'The first 64 edits need review. Save a device copy of the full text before leaving.',
              true
            );
          const hint = note.shared ? 'Check the proposal in a renderer with review access.' :
            ui.pages && note.access==='owner' ? 'Open … → Proposals.' : 'Check Console for details.';
          ui.notice((outcome ? 'Decision recorded. ' : 'Sent for review. ') + hint);
          return;
        }
        message = 'Saved to PIMS.';
      }
      if(!background){
        active.dirty = !!part;
        active.locked = true;
      }
      live?.announce();
      let cell;
      try {
        cell = await api(path);
      } catch (e) {
        if(background && active===current && current.note===note){
          current.afterSubmit=trailing();
          current.dirty=!!current.afterSubmit;
          current.locked=true;
        }
        throw Error(message + ' Reopen the page to see the committed version.');
      }
      if (active !== current || active.note!==note) return;
      if(sent)part=trailing();
      active.dirty=!!part;
      const value = cell.state.present ? cell.state.value : '';
      Object.assign(note, { value, version: cell.version, present: cell.state.present });
      active.cell = cell;
      active.measurement=measured(scope,cell.state,cell.valueLength,cell.version);
      if (part && (!cell.state.present || value !== part.value)) {
        active.locked=true;
        ui.notice(
          'The committed text differs from the first batch. Save a device copy before reconciling the rest.',
          true
        );
        return;
      }
      active.m = model(value, part?.rest, m.graphemes);
      delete active.latest;
      active.locked = false;
      if(background) {
        if(active.m.value!==m.value && !editor?.remote(ui.replacement(m.value,active.m.value)))mount(true);
        ui.list();
        return;
      }
      if (part) message = 'First 64 edits saved. The rest are still in your draft.';
      ui.render();
      ui.notice(message);
    } catch (e) {
      auto?.cancel();
      if(background && m.pending)current.autoRetry=sent;
      if (note.uncertain)
        throw Error(
          'The save could not be confirmed. Keep a device copy and check PIMS before adding the page again.'
        );
      if (m.pending)
        throw Error('Delivery unconfirmed. Retry the same submission or save a device copy.');
      throw e;
    } finally {
      busy = false;
      if (active === current) {
        delete active.sending;
        if(!background || active.locked || m.pending)mount(!background);
        ui.changed();
      }
    }
  }
  async function select(id, auto = false) {
    if (!leave()) return;
    live?.watch(null);
    const ticket = turn;
    view = null;
    notes = [];
    if (id === 'device') {
      workspace = 'device';
      notes = list();
      ui.render();
    } else {
      const chosen = tables.find((t) => t.id === id);
      workspace = chosen?.access === 'owner' || (!chosen && home) ? 'mine' : 'shared';
      ui.render();
      if (!chosen) return;
      const path = baseFor(id);
      const [table, data] = await Promise.all([api(path), api(path + '/rows')]);
      if (ticket !== turn) return;
      view = table;
      notes = entries(table, data.rows, releases).reverse();
      if(auth.capabilities?.changes)live?.watch(table);
      ui.render();
    }
    if (ui.pages && auto && notes.length) await open(notes[0], false);
  }
  async function load(preferred, initialTables) {
    const ticket = turn;
    const [catalog, result, operations] = await Promise.all([api('/v1/types'), initialTables ?? api('/v1/tables'), loadOperations()]);
    if (ticket !== turn) return;
    releases = editableReleases(catalog.packages,[],operations);
    tables = result.tables;
    home = result.workspace;
    const first =
      tables.find((t) => t.id === preferred) ??
      tables.find((t) => t.access === 'owner' && t.name === 'Notes') ??
      (home ? undefined : tables[0]);
    await select(first?.id ?? 'none', true);
  }
  async function create(name = 'Notes') {
    if (!home || !name.trim() || busy || !leave()) return;
    busy = true;
    ui.render();
    let id;
    try {
      id = await createNotebook(api, releases, name.trim());
    } finally {
      busy = false;
      ui.render();
    }
    await load(id);
    if (view?.id === id) fresh();
  }
  function deviceCopy() {
    if (!active || busy) return;
    const copy = localNote();
    persist(copy, active.m.value);
    live?.watch(null);
    clear();
    workspace = 'device';
    view = null;
    notes = list();
    show(copy);
    ui.notice('A separate copy was saved on this device.');
  }
  async function sendCopy(id) {
    if (busy || !active?.note.local) return;
    flush();
    const value = active.m.value;
    if (!value.trim()) throw Error('Write something first.');
    const t = await api(baseFor(id)),
      field = destination(t, releases);
    if (!field) throw Error('Choose a notebook with a supported multiline field.');
    validate(value, field.typeRef.settings, releaseFor(field,releases)?.inputUnit==='grapheme');
    if (
      !confirm(
        'Add a new copy to “' +
          t.name +
          '”? Your device note will stay separate. Anyone with access to this view can see the new page.'
      )
    )
      return;
    busy = true;
    try {
      await api(baseFor(id) + '/rows', 'POST', { values: { [field.id]: value } });
      live?.announce();
      ui.notice('Copied to PIMS. You’re still editing the device note.');
    } finally {
      busy = false;
    }
  }
  // Pages follows one authorized notebook at a time. A slow result cannot
  // replace a new selection, an in-flight save, or a newer local decision.
  function lostAccess(table) {
    if(view!==table)return;
    ++turn;
    view=null;
    notes=[];
    tables=tables.filter(t=>t.id!==table.id);
    document.querySelector('dialog[open]')?.close();
    if(active?.dirty || active?.m.pending) {
      active.cell=null;
      delete active.measurement;
      delete active.latest;
      active.note={id:'unsent',source:'Unsent text',access:'expired'};
      active.locked=true;
      mount(false);
    }else clear();
    ui.render();
    ui.notice('Notebook unavailable. Copy any unsent text before leaving.');
  }
  async function catchUp(table,events) {
    const ticket=turn,epoch=liveEpoch,current=active,page=current?.note;
    const ready=()=>view===table && turn===ticket && active===current && epoch===liveEpoch &&
      !!auth.identity && opening!==ticket && !busy && !deciding && !composing;
    if(!ready())return false;
    const here=e=>page?.path && page.rowId===e.rowId && page.field.id===e.fieldId;
    const decided=e=>current?.receipt && e.proposalId===current.receipt.proposalId &&
      e.revision===current.receipt.revision && e.kind!=='submitted';
    const needCell=events.some(e=>here(e) &&
      ((e.kind==='cell' && e.version>page.version) || decided(e)));
    const metadata=events.some(e=>e.kind==='field'||e.kind==='permissions');
    const sidebar=metadata || events.some(e=>e.kind==='row' || (e.kind==='cell' && !here(e)));
    const base=baseFor(table.id);
    const scope=scopeForLength(page);
    const [cell,rows,definition]=await Promise.all([
      needCell?api(page.path):null, sidebar?api(base+'/rows'):null,
      metadata || (needCell && table.access!=='owner')?api(base):null
    ]);
    if(!ready())return false;
    if(definition) {
      if(definition.access!==table.access){
        if(current?.dirty || current?.m.pending || definition.access==='owner' || table.access==='owner') {
          live.watch(null);
          lostAccess(table);
          return true;
        }
        table.access=definition.access;
        for(const note of notes)note.access=table.access;
        if(current && !current.submitted){
          page.access=table.access;
          current.locked=!writable(table.access) || !!page.shared && !page.present;
          mount(false);
        }
      }
      // Keep field object identities used by open menus and drafts.
      table.fields=definition.fields.map(f=>{
        const existing=table.fields.find(old=>old.id===f.id);
        return existing?Object.assign(existing,f):f;
      });
    }
    if(rows) {
      const old=new Map(notes.map(n=>[n.id,n]));
      notes=entries(table,rows.rows,releases).reverse().map(n=>{
        const prior=old.get(n.id);
        if(!prior || prior===page)return prior??n;
        return Object.assign(prior,n);
      });
    }
    if(cell && cell.version>=page.version) {
      const receipt=cell.proposals.find(p=>p.proposalId===current.receipt?.proposalId &&
        p.revision===current.receipt?.revision);
      const outcome=receipt?.decision?.outcome;
      const text=cell.state.present?cell.state.value:'';
      if(outcome && outcome!=='applied')current.submitted=outcome;
      if(cell.version>page.version) {
        const hold=current.m.pending || (current.submitted && outcome!=='applied');
        const tail=current.afterSubmit;
        const resume=outcome==='applied' && tail && cell.state.present && text===tail.value;
        const next=resume?model(text,tail.rest,current.m.graphemes):hold?null:
          current.dirty ? (page.shared ? null : ui.followDraft(current,cell)) :
          model(text,[],current.m.graphemes);
        if(!next)current.latest=cell;
        else {
          const unlock=current.locked && outcome==='applied';
          if(!unlock && current.m.value!==next.value &&
              !editor?.remote(ui.replacement(current.m.value,next.value)))return false;
          Object.assign(page,{value:text,version:cell.version,present:cell.state.present});
          current.m=next;
          current.cell=cell;
          current.measurement=measured(scope,cell.state,cell.valueLength,cell.version);
          delete current.latest;
          if(page.shared && !page.present) {
            current.locked=true;
            mount(false);
          }
          if(unlock){
            current.locked=!writable(page.access) || !!page.shared && !page.present;
            delete current.submitted;
            delete current.receipt;
            delete current.afterSubmit;
            mount(false);
            ui.notice(resume?'Edit approved. Later typing is still in your draft.':'Your edit was approved.');
          }
        }
      }
    }
    if(rows || cell || definition) {
      ui.list();
      ui.changed();
      ui.updated(events);
    }
    return true;
  }
  // Only the current owner can open these controls. Every request is
  // authorized again by the host. Never navigate away from an unsent draft.
  function management() {
    const table=view, note=active?.note;
    const field=note?.field ?? (table && destination(table,releases));
    if(!ui.pages || !auth.identity || table?.access!=='owner' || !field || note?.local ||
        !table.fields.includes(field)) return;
    const release=releaseFor(field,releases);
    if(release?.name!=='string' || release.shared) return;
    const ticket=turn;
    const check=()=>{
      if(!auth.identity || view!==table || turn!==ticket || table.access!=='owner')
        throw Error('Reopen the notebook to continue.');
    };
    const pages=notes.filter(n=>n.field===field && n.path);
    const canReview=auth.capabilities.review;
    return {
      table, field, release, pages, canReview, canConfigure:auth.capabilities.configure,
      async refreshField(){
        check();
        const latest=await currentField(api,table,field);
        check();
        if(releaseFor(latest,releases)!==release) throw Error('Reopen the notebook to continue.');
        Object.assign(field,latest);
      },
      async configure(body){
        check();
        ++liveEpoch;
        const updated=await api(settingsPath(table,field),'PUT',body);
        check();
        ++liveEpoch;
        Object.assign(field,updated);
        ui.changed();
      },
      async counts(){
        check();
        const result=await api(reviewPath(table));
        check();
        return result.cells.filter(c=>c.fieldId===field.id);
      },
      async read(page){
        check();
        if(!pages.includes(page))throw Error('Unknown page.');
        const result=await api(page.path);
        check();
        return result;
      },
      async decide(page,receipt,headVersion,choice){
        check();
        if(!pages.includes(page) || busy || receipt.decision) throw Error('Reopen the proposal to continue.');
        const scope=scopeForLength(page);
        const {proposalId,revision}=receipt;
        let cell;
        ++liveEpoch;
        deciding=true;
        try {
          await api(page.path+'/decisions','POST',{proposalId,revision,headVersion,...choice});
          check();
          live?.announce();
          try {cell=await api(page.path);}
          catch {throw Error('Decision saved. Reopen the notebook to see the result.');}
        } finally {deciding=false;}
        check();
        const text=cell.state.present?cell.state.value:'';
        if(active?.note===page && (active.dirty || active.m.pending)) {
          if(cell.version>page.version){
            active.latest=cell;
            ui.changed();
          }
          return 'Decision saved. Your unsent draft is still open.';
        }
        Object.assign(page,{value:text,version:cell.version,present:cell.state.present});
        if(active?.note===page) show(page,false,cell,scope);
        else ui.list();
        return 'Decision saved.';
      }
    };
  }
  async function start() {
    theme();
    notes = list();
    ui.render();
    const init = auth.setup();
    performance.mark('pims-list-ready');
    const tables = await init;
    if (tables) await load(undefined, tables);
    else if (ui.pages && notes.length) await open(notes[0], false);
  }
  addEventListener('storage', (e) => {
    if (e.key === 'pims.appearance') theme();
    if (workspace !== 'device' || !e.key?.startsWith(keyOf(''))) return;
    refreshList();
    if (!active?.note.local || active.dirty || e.key !== keyOf(active.note.id)) return;
    const updated = notes.find((n) => n.id === active.note.id);
    if (updated) show(updated, false);
  });
  addEventListener('pagehide', () => {
    auto?.cancel();
    try {
      flush();
    } catch {}
  });
  addEventListener('pageshow', (e) => {
    if (e.persisted && auth.identity) location.reload();
  });
  addEventListener('beforeunload', (e) => {
    try {
      flush();
    } catch {}
    if (active?.dirty || busy) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (document.querySelector('dialog[open]')) return;
      call(save)();
    }
  });
  return {
    get active() {
      return active;
    },
    get view() {
      return view;
    },
    get workspace() {
      return workspace;
    },
    get home() {
      return home;
    },
    get notes() {
      return notes;
    },
    get tables() {
      return tables;
    },
    get editor() {
      return editor;
    },
    get signed() {
      return auth.identity;
    },
    get busy() {
      return busy;
    },
    get canNew() {
      return workspace === 'device' || !!(view && destination(view, releases));
    },
    get canSetup() {
      return home && releases.some((p) => !p.shared && p.name === 'string');
    },
    management,
    cancelAutoSubmit:()=>auto?.cancel(),
    start: call(start),
    save: call(save),
    open: call(open),
    fresh: call(fresh),
    create: call(create),
    select: call(select),
    deviceCopy: call(deviceCopy),
    sendCopy: call(sendCopy),
    refresh: call(async () => {
      if (!leave()) return;
      ui.render();
      if (auth.identity && workspace !== 'device') await load(view?.id);
      else refreshList();
    }),
    login: call(async () => {
      // Keep the saved device page mounted when connection setup is cancelled.
      if (active?.note.local) flush();
      else if (!leave()) return;
      await auth.login();
    }),
    logout: call(() => {
      if (leave()) return auth.logout();
    }),
    back: call(() => {
      if (leave()) {
        refreshList();
        ui.render();
      }
    }),
    group: call((group) =>
      group === 'device'
        ? select('device', true)
        : select(tables.find((t) => (t.access === 'owner') === (group === 'mine'))?.id ?? 'none', true)
    ),
    download: () => {
      if (active) download(active.m.value);
    }
  };
}
