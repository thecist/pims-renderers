export function parseJSON(raw) {
  try { return JSON.parse(raw); }
  catch { throw Error('Enter valid JSON. Put quotes around text.'); }
}

// A queued submission captures one base and input sequence. Further typing starts
// a separate draft. Retrying the queue reuses its immutable ID and revision.
export function queueRevision(draft) {
  const identity = draft.identity ?? { proposalId: crypto.randomUUID(), revision: 1 };
  const payload = { ...identity, baseVersion: draft.version };
  if (draft.clear) return { ...payload, clear: true };
  const input = parseJSON(draft.raw);
  if (!draft.present) return { ...payload, initialize: input };
  if (!Array.isArray(input) || !input.length) throw Error('Enter an ordered JSON array of instructions.');
  return { ...payload, inputs: input };
}

const display = state => state.present ? JSON.stringify(state.value) : 'Empty';

// JSONB can reorder object keys. Preserve exact retries even if the
// stored request arrives in a different property order.
function sameJSON(a,b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.hasOwn(b,k) && sameJSON(a[k],b[k]));
}

export function cellPanel(root, { api, action, node, status, openTable, supported, refreshAfterWrite }) {
  const drafts = new Map();
  let ticket = 0;
  function close() {
    ++ticket;
    root.hidden = true;
    root.replaceChildren();
  }
  function reset() {
    close();
    drafts.clear();
  }
  async function show(table, rowId, field, snapshot) {
    if (!field || !supported(field)) {
      close();
      status('This type is read-only in this renderer.');
      return;
    }
    const turn = ++ticket;
    const path = '/v1/tables/' + table.id + '/rows/' + rowId + '/cells/' + field.id;
    const delivery = drafts.get(path)?.delivery;
    if (delivery) {
      // A cell reopened during a write must read the result of that write.
      await delivery.catch(() => {});
      if (turn !== ticket || !supported(field)) return;
    }
    const cell = snapshot ?? await api(path);
    if (turn !== ticket || !supported(field)) return;
    const local = drafts.get(path) ?? {};
    drafts.set(path, local);
    const { version, state, proposals } = cell;
    const canEdit = table.access === 'owner';
    // Local actions swap the editor synchronously. Never leave a detached
    // draft accepting keystrokes while waiting for a network response.
    const redraw = () => show(table,rowId,field,cell);
    const latest = new Map();
    for (const p of proposals) {
      if ((latest.get(p.proposalId)?.revision ?? 0) < p.revision) latest.set(p.proposalId,p);
    }
    function revisable(p) {
      return p?.mine && canEdit && latest.get(p.proposalId) === p &&
        (!p.decision || ['return','partial'].includes(p.decision.outcome));
    }
    const controls = [];
    root.replaceChildren();
    root.hidden = false;
    function button(parent, label, fn) {
      const b = node('button',label);
      b.type = 'button';
      controls.push(b);
      action(b,'click',async () => { if (ticket === turn && !local.delivery && supported(field)) await fn(); });
      parent.append(b);
    }
    function detail(parent, label, data) {
      const d = node('details');
      d.append(node('summary',label),node('pre',JSON.stringify(data,null,2)));
      parent.append(d);
    }
    async function reload(message) {
      if (ticket !== turn) return;
      const refreshed = await openTable(table.id);
      if (!refreshed || ticket !== turn + 1) return;
      await show(refreshed,rowId,refreshed.fields.find(f => f.id === field.id));
      if (message) status(message);
    }
    function saved(message) {
      if (ticket === turn) return refreshAfterWrite(message, () => reload());
      if (drafts.get(path) === local) status(message);
    }
    async function send(endpoint, payload) {
      // Keep typing enabled while the exact queued payload is in flight.
      for (const control of controls) control.disabled = true;
      try {
        local.delivery = api(path+endpoint,'POST',payload);
        return await local.delivery;
      } finally {
        delete local.delivery;
        for (const control of controls) control.disabled = false;
      }
    }
    const title = node('div');
    title.className = 'title';
    title.append(node('h2', field.name + ' · v' + version));
    button(title,'Refresh cell',() => reload('Cell updated.'));
    button(title,'Close',close);
    root.append(title,node('p','Committed value · ' + display(state)));
    detail(root,'Field settings and value schema',{...field.typeRef,valueSchema:field.valueSchema});
    detail(root,'Version history (' + cell.history.length + ')',cell.history);

    function startDraft(identity, raw = '') {
      if (local.draft?.raw && !confirm('Replace the current local draft?')) return;
      local.draft = { identity, version, present: state.present, raw };
      return redraw();
    }
    if (canEdit) {
      const draft = local.draft ??= { version, present: state.present, raw: '' };
      if (!draft.raw && !draft.identity) Object.assign(draft,{version,present:state.present});
      root.append(node('h3','Local draft · base v' + draft.version));
      if (draft.version !== version) {
        root.append(node('p','This draft retains its earlier base. The host will reconcile it on submission.'));
        button(root,'Start from current value',() => startDraft());
      }
      const label = node('label',draft.present
        ? 'Ordered inputs as JSON, for example ["+15m"] or ["urgent"]'
        : 'Initial value as JSON, for example {"seconds":900} or ["bug"]');
      const input = node('textarea');
      input.value = draft.raw;
      input.rows = 2;
      input.oninput = () => { draft.raw = input.value; };
      label.append(input);
      root.append(label);
      const enqueue = clear => {
        if (local.queued) throw Error('Submit or discard the existing queue first.');
        local.queued = queueRevision({ ...draft, clear });
        // A clear preserves unrelated typing, but consumes the revision ID.
        local.draft = clear ? { ...draft, identity:undefined } : undefined;
        return redraw();
      };
      const parent = latest.get(draft.identity?.proposalId);
      if (draft.identity && (!revisable(parent) || parent.revision+1 !== draft.identity.revision)) {
        root.append(node('p','The original revision has changed or closed. Your draft is still here.'));
        button(root,'Use draft for a new proposal',() => {
          delete draft.identity;
          return redraw();
        });
      } else {
        button(root,'Queue revision',() => enqueue(false));
        if (draft.present && !field.typeRef.required) button(root,'Queue clear',() => enqueue(true));
      }
      if (local.queued) {
        const queued = local.queued;
        root.append(node('h3','Queued revision ' + queued.revision + ' · base v' + queued.baseVersion),
          node('pre',JSON.stringify(queued.inputs ?? queued, null, 2)));
        const last = latest.get(queued.proposalId);
        const retry = proposals.some(p => p.mine && p.proposalId === queued.proposalId &&
          p.revision === queued.revision && sameJSON(p.submission.request,queued));
        const available = queued.revision === 1 ? !last :
          revisable(last) && last.revision+1 === queued.revision;
        if (available || retry) {
          button(root,'Submit queued revision',async () => {
            const receipt = await send('/proposals',queued);
            if (local.queued === queued) delete local.queued;
            await saved(receipt.decision ? 'Decision recorded.' : 'Revision submitted for review.');
          });
        } else {
          root.append(node('p','This revision is no longer available. The queued work is unchanged.'));
          button(root,'Use queue for a new proposal',() => {
            local.queued = { ...queued, proposalId:crypto.randomUUID(), revision:1 };
            return redraw();
          });
        }
        button(root,'Discard queue',() => {
          if (local.queued === queued) delete local.queued;
          return redraw();
        });
      }
    }
    if (proposals.length) root.append(node('h3','Proposals'));
    for (const p of [...proposals].sort((a,b) => Number(!!a.decision) - Number(!!b.decision))) {
      const article = node('article');
      const { submission, decision, preview } = p;
      article.append(node('strong',p.author.subject + ' · revision ' + p.revision +
        ' · ' + (decision?.outcome ?? preview.kind)),
        node('p','From v' + submission.request.baseVersion + ' · Proposed ' + display(submission.proposed)));
      if (preview?.candidate) article.append(node('p','After approval · ' + display(preview.candidate)));
      if (preview?.reason) article.append(node('p',preview.reason));
      detail(article,'Submitted intent and decision',p);
      const decide = async (action,other = {}) => {
        await send('/decisions',{
          proposalId:p.proposalId, revision:p.revision, headVersion:version, action, ...other
        });
        await saved('Decision recorded.');
      };
      if (revisable(p)) {
        if (!decision) button(article,'Withdraw',() => decide('withdraw'));
        const request = submission.request;
        const inputs = decision?.unresolvedIndices?.map(i => request.inputs[i]) ?? request.inputs;
        const restored = state.present ? inputs : request.initialize;
        if (local.queued?.proposalId !== p.proposalId) {
          button(article,'Revise locally',() => startDraft({proposalId:p.proposalId, revision:p.revision+1},
            restored === undefined ? '' : JSON.stringify(restored)));
        }
      }
      if (!decision && canEdit) {
        if (preview.candidate) button(article,preview.kind==='Partial' ? 'Approve partial' : 'Approve',() => decide('approve'));
        for (const choice of preview.choices ?? []) {
          button(article,choice.label + ' · ' + display(choice.candidate),() => decide('choose',{choiceId:choice.id}));
        }
        if (preview.kind === 'NeedsReview' && state.present && submission.kind === 'edit') {
          button(article,'Keep current value',() => decide('keep'));
          button(article,'Accept proposed value',() => decide('acceptProposed'));
        }
        button(article,'Return to author',() => decide('return'));
        button(article,'Reject',() => decide('reject'));
      }
      root.append(article);
    }
  }
  return { show, reset, close };
}
