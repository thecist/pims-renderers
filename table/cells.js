import { operationForm } from './operations.js';
import { displayValue, draftModel, fieldSummary, positionPicker, valueControl } from './controls.js';
import { changedTags, describeEdit, valueLabel } from './values.js';

// Queue one immutable copy, independent of later work in the editor.
export function queueRevision(draft, input) {
  const identity = draft.identity ?? { proposalId: crypto.randomUUID(), revision: 1 };
  const payload = { ...identity, baseVersion: draft.version };
  if (draft.clear) return { ...payload, clear: true };
  if (input===undefined) throw Error('Enter an initial value first.');
  if (!draft.state.present) return { ...payload, initialize: structuredClone(input) };
  if (!Array.isArray(input) || !input.length) throw Error('Enter a change first.');
  return { ...payload, inputs: structuredClone(input) };
}

const outcomes = {
  Apply:'Ready for review', Partial:'Partial match', Return:'Return awaiting approval', NeedsReview:'Needs a decision',
  applied:'Applied', partial:'Partly applied', return:'Returned', reject:'Rejected',
  withdraw:'Withdrawn', superseded:'Superseded'
};

// A single paste can leave more operations than the host accepts as
// separate inputs. Ordered TagSet re-expands this input in the same order.
function tagRevision(operations) {
  if (operations.length <= 64) return operations;
  return [{kind:'TagsChanged',remove:operations.flatMap(e=>e.remove),add:operations.flatMap(e=>e.add)}];
}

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

export const hasPendingWork=local=>Boolean(local.draft?.dirty || local.queued || local.operation);

export function cellPanel(root, { api, action, node, status, openTable, supported, refreshAfterWrite, suggestions,
  shared = () => undefined, orderedTags = () => false, graphemes = () => false }) {
  const drafts = new Map();
  const pathFor = (tableId,rowId,field) => '/v1/tables/'+tableId+'/rows/'+rowId+'/cells/'+field.id;
  let ticket = 0;
  let repaint;
  function decorate(anchor,tableId,rowId,field) {
    const local = drafts.get(pathFor(tableId,rowId,field));
    if (!local) return;
    const draft = local.draft;
    const editor = supported(field);
    anchor.querySelector('.draft-mark')?.remove();
    if (draft?.dirty && editor==='tag-set') {
      const value = draft.state.present ? changedTags(draft.state.value,draft.model.changes) : draft.model.tags;
      anchor.replaceChildren(displayValue(editor,{present:true,value}));
    }
    if (hasPendingWork(local)) {
      anchor.append(node('span',local.queued?'Queued':'Draft','draft-mark'));
    }
  }
  root.oncancel = event => {
    event.preventDefault();
    close();
  };
  function close() {
    ++ticket;
    repaint?.();
    repaint = undefined;
    root.onkeydown = null;
    if (root.open) root.close();
    root.hidden = true;
    root.replaceChildren();
  }
  function reset() {
    close();
    drafts.clear();
  }
  async function show(table, rowId, field, snapshot, anchor, submitNow, jumpToReview=false) {
    if (!field || !supported(field)) {
      close();
      status('This type is read-only in this renderer.');
      return;
    }
    const turn = ++ticket;
    const path = pathFor(table.id,rowId,field);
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
    const canEdit = table.access === 'owner' || table.access === 'write';
    // Local actions swap the editor synchronously. Never leave a detached
    // draft accepting keystrokes while waiting for a network response.
    if (anchor && canEdit) repaint = () => {
      if (!shared(field)) anchor.replaceChildren(displayValue(supported(field),state));
      decorate(anchor,table.id,rowId,field);
    };
    const redraw = sendNow => show(table,rowId,field,cell,undefined,sendNow);
    let submit;
    root.onkeydown = null;
    root.classList.remove('picker');
    root.removeAttribute('style');
    const latest = new Map();
    for (const p of proposals) {
      if ((latest.get(p.proposalId)?.revision ?? 0) < p.revision) latest.set(p.proposalId,p);
    }
    function revisable(p) {
      return p?.mine && !p.registration && canEdit && latest.get(p.proposalId) === p &&
        (!p.decision || ['return','partial'].includes(p.decision.outcome));
    }
    const controls = [];
    root.replaceChildren();
    root.hidden = false;
    function button(parent, label, fn) {
      const primary = ['Submit','Submit queued revision','Approve','Approve partial'].includes(label);
      const b = node('button',label,primary?'primary':'secondary');
      b.type = 'button';
      controls.push(b);
      action(b,'click',async () => { if (ticket === turn && !local.delivery && supported(field)) await fn(); });
      parent.append(b);
      return b;
    }
    function detail(parent, label) {
      const d = node('details');
      d.append(node('summary',label));
      parent.append(d);
      return d;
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
    const editor = supported(field);
    const operations=shared(field);
    if (operations) {
      const title=node('div',undefined,'title');
      title.append(node('h2',field.name+' · v'+version));
      if (local.operation && !local.operation.pending) {
        button(title,'Discard draft',()=>{
          delete local.operation;
          return redraw();
        });
      }
      button(title,'Close',close);
      root.append(title);
      operationForm({root,node,button,shared:operations,field,state,version,valueLength:cell.valueLength,canEdit,local,send,saved});
      if (!root.open) root.showModal();
      return;
    }
    if (anchor && canEdit && editor==='tag-set' && !local.queued &&
        !local.draft?.identity && (!local.draft?.dirty || local.draft.version===version)) {
      const draft = local.draft = local.draft?.dirty ? local.draft : fresh();
      const control = valueControl(editor,field,draft,suggestions.get(field),orderedTags(field));
      const bar = node('div',undefined,'picker-actions');
      const more = button(bar,'History and review',()=>redraw());
      const sendDraft = button(bar,'Submit',()=>{
        local.queued = queueRevision(draft,control.read());
        local.draft = undefined;
        return redraw(local.queued);
      });
      const update = () => {
        const selected = draft.model.changes?.length || draft.model.tags?.length || draft.model.empty;
        sendDraft.hidden = !selected || !!draft.model.pending?.trim();
        more.textContent = selected ? 'Review changes' : 'History and review';
        if (root.open) positionPicker(root,anchor);
      };
      control.element.addEventListener('tagchange',update);
      root.onkeydown = event => {
        const last = sendDraft.hidden ? more : sendDraft;
        const leaving = event.shiftKey ? event.target.tagName==='INPUT' : event.target===last;
        if (event.key==='Tab' && leaving) {
          event.preventDefault();
          close();
          anchor.focus();
        }
      };
      root.classList.add('picker');
      root.append(control.element,bar);
      root.showModal();
      update();
      control.element.querySelector('input').focus({preventScroll:true});
      return;
    }
    const title = node('div',undefined,'title');
    title.append(node('h2', field.name + ' · v' + version));
    button(title,'Refresh cell',() => reload('Cell updated.'));
    button(title,'Close',close);
    root.append(title,node('p',fieldSummary(editor,field.typeRef,graphemes(field)),'hint'));

    function valueLine(parent,label,state) {
      const line = node('div',undefined,'value-line');
      line.append(node('span',label,'caption'),displayValue(editor,state));
      parent.append(line);
    }
    function edits(parent,items,recorded=false) {
      if (graphemes(field)) parent.append(node('small',
        recorded ? 'Recorded positions in code points' : 'Input positions in visible characters'));
      const list = node('ol',undefined,'edits');
      for (const input of items) list.append(node('li',describeEdit(editor,input,orderedTags(field))));
      parent.append(list);
    }
    function intent(parent,request) {
      if (request.clear) parent.append(node('p','Clear this cell'));
      else if (request.inputs) edits(parent,request.inputs);
      else valueLine(parent,'Initial value',{present:true,value:request.initialize});
    }
    valueLine(root,'Current value',state);
    const history = detail(root,'Version history (' + cell.history.length + ')');
    if (!cell.history.length) history.append(node('p','This cell has no saved values yet.'));
    for (const entry of cell.history.toReversed()) {
      const item = node('div',undefined,'history-entry');
      const kind = {initialize:'Initial value',clear:'Cleared',edit:'Approved change'}[entry.kind];
      valueLine(item,'v'+entry.version+' · '+kind,entry.state);
      if (entry.effectiveEdits.length) edits(item,entry.effectiveEdits,true);
      else if (entry.kind==='edit') item.append(node('p','Current value kept.'));
      history.append(item);
    }

    function fresh(identity,restore) {
      return { identity, version, state, model:draftModel(editor,state,restore,graphemes(field)), dirty:restore!==undefined };
    }
    function startDraft(identity, restore) {
      if (local.draft?.dirty && !confirm('Replace the current local draft?')) return;
      local.draft = fresh(identity,restore);
      return redraw();
    }
    if (canEdit) {
      if (!local.draft?.dirty && !local.draft?.identity) local.draft = fresh();
      const draft = local.draft;
      const form = node('div',undefined,'draft');
      root.append(form);
      form.append(node('h3','Local draft · base v' + draft.version));
      if (draft.version !== version) {
        valueLine(form,'Draft started from',draft.state);
        form.append(node('p','This draft keeps its earlier base. PIMS will check for other changes when you submit.'));
        button(form,'Start from current value',() => startDraft());
      }
      const control = valueControl(editor,field,draft,suggestions.get(field),orderedTags(field));
      if (!draft.state.present) form.append(node('p','Enter the first value for this cell.'));
      form.append(control.element);
      const enqueue = (clear, deliver=false) => {
        if (local.queued) throw Error('Submit or discard the existing queue first.');
        local.queued = queueRevision({ ...draft, clear },clear ? undefined : control.read());
        // A clear preserves unrelated typing, but consumes the revision ID.
        local.draft = clear ? { ...draft, identity:undefined } : undefined;
        return redraw(deliver ? local.queued : undefined);
      };
      const parent = latest.get(draft.identity?.proposalId);
      if (draft.identity && (!revisable(parent) || parent.revision+1 !== draft.identity.revision)) {
        form.append(node('p','The original revision has changed or closed. Your draft is still here.'));
        button(form,'Use draft for a new proposal',() => {
          delete draft.identity;
          return redraw();
        });
      } else {
        if (!local.queued) button(form,'Submit',() => enqueue(false,true));
        button(form,'Queue revision',() => enqueue(false));
        if (draft.state.present && !field.typeRef.required) button(form,'Queue clear',() => enqueue(true));
      }
      if (draft.dirty) button(form,'Discard draft',()=>startDraft());
      if (local.queued) {
        const queued = local.queued;
        const queue = node('div',undefined,'queue');
        root.append(queue);
        queue.append(node('h3','Queued revision ' + queued.revision + ' · base v' + queued.baseVersion));
        intent(queue,queued);
        const last = latest.get(queued.proposalId);
        const retry = proposals.some(p => p.mine && p.proposalId === queued.proposalId &&
          p.revision === queued.revision && sameJSON(p.submission.request,queued));
        const available = queued.revision === 1 ? !last :
          revisable(last) && last.revision+1 === queued.revision;
        if (available || retry) {
          submit = async () => {
            const receipt = await send('/proposals',queued);
            if (local.queued === queued) delete local.queued;
            await saved(receipt.decision ? 'Decision recorded.' : 'Revision submitted for review.');
          };
          button(queue,'Submit queued revision',submit);
        } else {
          queue.append(node('p','This revision is no longer available. The queued work is unchanged.'));
          button(queue,'Use queue for a new proposal',() => {
            local.queued = { ...queued, proposalId:crypto.randomUUID(), revision:1 };
            return redraw();
          });
        }
        button(queue,'Discard queue',() => {
          if (local.queued === queued) delete local.queued;
          return redraw();
        });
      }
    }
    const section=node('h3','Proposals');
    if (proposals.length) {
      section.tabIndex=-1;
      root.append(section);
    }
    for (const p of [...proposals].sort((a,b) => Number(!!a.decision) - Number(!!b.decision))) {
      const article = node('article');
      const { submission, decision, preview } = p;
      // A partial points into the interpreted sequence. The opted-in TagSet
      // accepts its own per-tag edits as revision inputs. Old releases keep
      // their original input spellings and one-to-one indices.
      const operations = submission.inputIndices ? submission.edits : submission.request.inputs;
      const remaining = indices => indices.map(i => operations[i]);
      const outcome = decision?.outcome ?? preview.kind;
      const badge = node('span',outcomes[outcome],'badge '+outcome);
      article.append(badge,node('strong',(p.mine?'You':p.author.subject)+' · revision '+p.revision));
      if(p.registration)article.append(node('p','Action · '+p.registration.name+' · '+p.registration.invocationId));
      valueLine(article,'Proposed from v'+submission.request.baseVersion,submission.proposed);
      const selection = preview?.resolutions?.find(r=>r.id===preview.selectedId);
      if (selection) article.append(node('p','Type selection · '+selection.label));
      else if (preview?.resolutions) article.append(node('p','No type selection · Choose an offered option.'));
      if (preview?.candidate) valueLine(article,'After approval',preview.candidate);
      const applied = decision?.version && cell.history.find(h=>h.version===decision.version);
      if (applied) valueLine(article,'Saved at v'+decision.version,applied.state);
      if (preview?.reason || decision?.reason) article.append(node('p',preview?.reason ?? decision.reason));
      const unresolved = preview?.unresolvedIndices ?? decision?.unresolvedIndices;
      if (unresolved?.length) {
        article.append(node('p','Still unresolved'));
        edits(article,remaining(unresolved));
      }
      const info = detail(article,'Submitted changes and decision');
      if (submission.base) valueLine(info,'Original value',submission.base);
      intent(info,submission.request);
      if (preview?.effectiveEdits?.length) {
        info.append(node('p','Changes on approval'));
        edits(info,preview.effectiveEdits,true);
      }
      if (decision?.actor) {
        const action = {choose:'Selected an offered option',keep:'Kept the current value',
          acceptProposed:'Accepted the proposal',automatic:outcome==='return'?'Returned automatically':
            outcome==='partial'?'Partly applied automatically':'Applied automatically'}[decision.request.action];
        info.append(node('p',(action ?? outcomes[outcome])+' · '+decision.actor.subject+' at v'+decision.headVersion));
      }
      if (applied?.effectiveEdits.length) {
        info.append(node('p','Changes applied'));
        edits(info,applied.effectiveEdits,true);
      }
      const decide = async (action,other = {}) => {
        await send('/decisions',{
          proposalId:p.proposalId, revision:p.revision, headVersion:version, action, ...other
        });
        await saved('Decision recorded.');
      };
      if (revisable(p)) {
        if (!decision) button(article,'Withdraw',() => decide('withdraw'));
        const request = submission.request;
        const returned = decision?.outcome === 'return' && submission.inputIndices;
        // Ordered tag edits are relative to their original membership. An
        // unchanged add could undo someone else's removal on the new base.
        const staleTags = !decision && editor==='tag-set' && orderedTags(field) &&
          submission.inputIndices && request.baseVersion!==version;
        const work = decision?.unresolvedIndices ? remaining(decision.unresolvedIndices) :
          returned ? submission.returnDraft : undefined;
        const inputs = work && editor==='tag-set' && orderedTags(field) ? tagRevision(work) :
          work ?? (returned || staleTags ? [] : request.inputs);
        if (staleTags) article.append(node('p','The tags changed. Start a fresh revision from the current tags. Your original edits are shown above.'));
        else if (returned && !work) article.append(node('p','Use the submitted changes above to prepare a fresh revision.'));
        // Never replay stale coordinates on unrelated text or drop later time steps.
        const needsFresh=(editor==='string'&&(request.baseVersion!==version||decision?.outcome==='partial'))||
          (editor==='milliseconds'&&(inputs?.length>1||typeof inputs?.[0]==='string'||request.baseVersion!==version));
        if(needsFresh) article.append(node('p','Start from the current value. Original operations remain visible above.'));
        const restored = needsFresh?undefined:state.present ? inputs : request.initialize;
        if (local.queued?.proposalId !== p.proposalId) {
          button(article,'Revise locally',() => startDraft({proposalId:p.proposalId, revision:p.revision+1},
            restored));
        }
      }
      if (!decision && table.access === 'owner') {
        for (const offer of preview.resolutions ?? []) {
          const block=node('section');
          const summary=offer.kind==='Return'?'Return all · no new version':
            (offer.kind==='Partial'?'Apply part · ':'Apply · ')+valueLabel(editor,offer.candidate);
          button(block,offer.label+' · '+summary,() => decide('choose',{choiceId:offer.id}));
          if (offer.reason && offer.reason!==preview.reason) block.append(node('p',offer.reason));
          if (offer.kind==='Partial') {
            block.append(node('p','Returned to author'));
            edits(block,remaining(offer.unresolvedIndices));
          }
          if (offer.effectiveEdits?.length) edits(detail(block,'Changes for this option'),offer.effectiveEdits,true);
          article.append(block);
        }
        if (!preview.resolutions && preview.candidate) button(article,preview.kind==='Partial' ? 'Approve partial' : 'Approve',() => decide('approve'));
        if (!preview.resolutions) {
          for (const choice of preview.choices ?? []) {
            button(article,choice.label + ' · ' + valueLabel(editor,choice.candidate),() => decide('choose',{choiceId:choice.id}));
          }
          if (!preview.requiresFreshBase && preview.kind === 'NeedsReview' && state.present && submission.kind === 'edit') {
            button(article,'Keep current value',() => decide('keep'));
            button(article,'Accept proposed value',() => decide('acceptProposed'));
          }
          button(article,'Return to author',() => decide('return'));
        }
        button(article,'Reject',() => decide('reject'));
      }
      root.append(article);
    }
    const feedback = node('div');
    feedback.id = 'cell-feedback';
    feedback.setAttribute('role','status');
    root.append(feedback);
    if (!root.open) root.showModal();
    if(jumpToReview && proposals.length){
      section.focus({preventScroll:true});
      section.scrollIntoView({block:'start'});
      return;
    }
    const focus = root.querySelector('.draft input') ?? root.querySelector('button');
    if (snapshot) root.scrollTop = 0;
    focus?.focus({preventScroll:true});
    if (submitNow && local.queued === submitNow) await submit?.();
  }
  return { show, reset, close, decorate, hasDraft:()=>Array.from(drafts.values()).some(hasPendingWork) };
}
