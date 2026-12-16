// One cell, one linear history. A laboratory controller with no persistence.
// The simulated host owns authorship, admission, approval and versioning.
function labRequire(condition, message) { if (!condition) throw Error(message); }
function frozenLab(value) {
  if (value && typeof value==='object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) frozenLab(value[key]);
    Object.freeze(value);
  }
  return value;
}
export function approvalFor(kind,policy) {
  labRequire(['clean','manual','auto'].includes(policy),'Unknown field policy.');
  labRequire(['Apply','Partial','NeedsReview'].includes(kind),'Unknown reconciliation result.');
  if (kind==='NeedsReview') return 'resolve';
  if (policy==='manual' || (kind==='Partial' && policy!=='auto')) return 'approve';
  return 'automatic';
}
export class Collaboration {
  constructor({kind,initial,settings={},policy='clean',call}) {
    this.kind=kind;
    this.call=call;
    this.policy=policy;
    this.settings=frozenLab({autoResolve:true,...(kind==='duration'?{}:{atomic:false}),...settings});
    this.epoch=1;
    this.serial=0;
    this.versions=[frozenLab({number:1,parent:null,value:initial,edits:[],decision:'Initial value'})];
    this.audit=[];
    this.pending={};
    this.receipts=new Map();
    this.decisions=new Map();
    this.authors={Alice:this.start('Alice'),Bob:this.start('Bob')};
  }
  get tip() { return this.versions.at(-1); }
  note(action,author,details={}) {
    const event=frozenLab({event:this.audit.length+1,action,author,at:this.tip.number,...details});
    this.audit.push(event);
    return event;
  }
  start(author,base=this.tip.number,returned=null) {
    const before=this.authors?.[author];
    return {author,id:++this.serial,base,entries:[],checkpoints:[],returned,
      offline:before?.offline??false,auto:before?.auto??false,queued:null};
  }
  draft(author) {
    labRequire(Object.hasOwn(this.authors,author),'Unknown simulated author.');
    return this.authors[author];
  }
  value(draft) { return draft.entries.at(-1)?.after ?? this.versions[draft.base-1].value; }
  checkpoint(author) {
    const d=this.draft(author), cutoff=d.entries.length;
    labRequire(!this.settings.atomic && cutoff && !this.pending[author],'No checkpoint available.');
    if (!d.checkpoints.includes(cutoff)) d.checkpoints.push(cutoff);
    this.note('Author offered cutoff',author,{proposal:this.snapshot(author)});
  }
  cutoffs(ticket) {
    return [...(this.settings.atomic?[]:ticket.checkpoints),ticket.submittedThrough];
  }
  snapshot(author,cutoff=this.draft(author).entries.length) {
    const d=this.draft(author);
    labRequire(Number.isInteger(cutoff) && cutoff>0 && cutoff<=d.entries.length,'Invalid proposal cutoff.');
    return frozenLab({author,id:d.id,base:d.base,cutoff,entries:d.entries.slice(0,cutoff),
      value:d.entries[cutoff-1].after,previous:d.returned?.proposal.id??null,
      checkpoints:d.checkpoints.filter(n=>n<cutoff)});
  }
  changeBase(author,number) {
    const d=this.draft(author);
    labRequire(!d.entries.length && !this.pending[author] && !d.returned && !d.offline,'Withdraw pending work before switching bases.');
    labRequire(this.versions[number-1]?.number===number,'Unknown revision.');
    d.base=number;
  }
  configure({policy=this.policy,autoResolve=this.settings.autoResolve,atomic=this.settings.atomic}) {
    labRequire(['clean','manual','auto'].includes(policy),'Unknown field policy.');
    this.policy=policy;
    this.settings=frozenLab({...this.settings,autoResolve,...(this.kind==='duration'?{}:{atomic})});
    this.epoch++;
    this.note('Field rules changed','Reviewer',{policy,settings:this.settings});
  }
  async add(author,input) {
    const d=this.draft(author), previous=this.value(d), index=d.entries.length;
    const edit=await this.call('interpret',[previous,input,this.settings]);
    const after=await this.call('apply',[previous,edit]);
    labRequire(await this.call('validate',[after,this.settings]),'Invalid value for this field.');
    labRequire(this.draft(author)===d && index===d.entries.length,'The draft moved. Check it and try again.');
    d.entries.push(frozenLab({seq:index+1,input,edit,after}));
    // Autosave never has authority to reopen a returned proposal.
    if (d.auto && !d.returned && !this.pending[author]) return this.submit(author,{automatic:true});
    return {status:d.returned?'needsAuthor':'saved'};
  }
  async offline(author,flag) {
    const d=this.draft(author);
    d.offline=flag;
    if (!flag && d.queued) return this.submit(author,{automatic:true});
    return {status:flag?'offline':'online'};
  }
  async submit(author,{automatic=false,retry=null}={}) {
    if (retry) {
      const known=this.receipts.get(retry);
      labRequire(known?.author===author,'Unknown submission.');
      return {status:'duplicate',receipt:known,decision:this.decisions.get(retry)??null};
    }
    const d=this.draft(author);
    if (d.returned && automatic) return {status:'needsAuthor'};
    if (this.pending[author]) return {status:'waiting'};
    labRequire(d.entries.length,'Add at least one edit before submitting.');
    if (d.offline) {
      labRequire(!d.returned,'Reconnect and send revised work explicitly.');
      // A manual offline send covers only the revision the author selected.
      d.queued=this.snapshot(author);
      return {status:'queued'};
    }
    const proposal=d.queued??this.snapshot(author);
    const token=author+'/'+proposal.id+'/'+proposal.cutoff;
    if (this.receipts.has(token)) return this.submit(author,{retry:token});
    const ticket=await this.plan(proposal);
    labRequire(this.authors[author]===d && !this.pending[author],'Another delivery changed this proposal.');
    d.queued=null;
    this.pending[author]=ticket;
    this.note('Submitted',author,{proposal,token});
    const result=await this.route(ticket);
    this.receipts.set(token,frozenLab({author,token,status:result.status,at:this.tip.number}));
    return result;
  }
  async plan(proposal) {
    const {author,base,entries}=proposal;
    const tip=this.tip, epoch=this.epoch, settings=this.settings, policy=this.policy;
    const committed=this.versions.slice(base).flatMap(c=>c.edits);
    const proposed=entries.map(e=>e.edit);
    const args=[this.versions[base-1].value,committed,proposed,settings];
    const outcome=await this.call('merge',args);
    const {kind,remaining=[],edits=[]}=outcome;
    labRequire(['Apply','Partial','NeedsReview'].includes(kind) &&
      (kind==='NeedsReview'||Array.isArray(outcome.edits)) && Array.isArray(remaining) &&
      (kind==='Partial'||!remaining.length),'Invalid merge response.');
    if (kind==='Partial') {
      labRequire(!settings.atomic && this.kind!=='duration' && edits.length && remaining.length>0 &&
        remaining.length<entries.length && new Set(remaining).size===remaining.length &&
        remaining.every(i=>Number.isInteger(i)&&i>=0&&i<entries.length),'Unsafe partial plan.');
      // The prototype supports splits only on complete edit boundaries.
      const accepted=proposed.filter((_,i)=>!remaining.includes(i));
      labRequire(JSON.stringify(edits)===JSON.stringify(accepted),'Incomplete split.');
    }
    const preview=kind==='NeedsReview'?null:await this.replay(tip.value,edits,settings);
    labRequire(tip===this.tip && epoch===this.epoch,'The field changed. Recheck the proposal.');
    return frozenLab({author,proposal,submittedThrough:proposal.cutoff,checkpoints:proposal.checkpoints,
      head:tip.number,epoch,settings,policy,outcome,preview,
      approval:approvalFor(kind,policy),arguments:args});
  }
  async replay(value,edits,settings) {
    for (const edit of edits) value=await this.call('apply',[value,edit]);
    labRequire(await this.call('validate',[value,settings]),'The resulting value is invalid.');
    return value;
  }
  stale(ticket) { return ticket.head!==this.tip.number || ticket.epoch!==this.epoch; }
  async recheck(author,cutoff) {
    const ticket=this.pending[author];
    labRequire(ticket && this.cutoffs(ticket).includes(cutoff),'Choose an author-offered cutoff.');
    const refreshed=await this.plan(this.snapshot(author,cutoff));
    labRequire(ticket===this.pending[author],'The review changed.');
    this.pending[author]=frozenLab({...refreshed,submittedThrough:ticket.submittedThrough,checkpoints:ticket.checkpoints});
    this.note('Review refreshed',author,{cutoff,head:refreshed.head,epoch:refreshed.epoch});
    // Rechecking an existing review never grants approval by itself.
    return {status:'waiting'};
  }
  async route(ticket) {
    if(ticket.approval==='automatic') return this.decide(ticket,'automatic');
    return {status:'waiting'};
  }
  async decide(ticket,choice) {
    const {author,proposal,outcome,settings,epoch,policy}=ticket;
    const d=this.draft(author);
    const guard=()=>{
      labRequire(this.pending[author]===ticket && d.id===proposal.id,'That review is closed.');
      labRequire(!this.stale(ticket),'The shared version or rules changed. Recheck before deciding.');
    };
    guard();
    if (choice==='return') return this.finish(ticket,proposal.entries,'Sent back for revision');
    if (choice==='reject') return this.finish(ticket,[],'Rejected');
    const review=outcome.kind==='NeedsReview';
    if (review) labRequire(choice==='replace' || choice==='keep','Resolve explicitly before approving.');
    else labRequire(choice==='approve' || (ticket.approval==='automatic' && choice==='automatic'),'Approval required.');
    const edits=review?(choice==='replace'?[{kind:'ResolvedValue',value:proposal.value}]:[]):outcome.edits;
    const value=await this.replay(this.tip.value,edits,settings);
    guard();
    if (!review) labRequire(JSON.stringify(value)===JSON.stringify(ticket.preview),'Preview changed.');
    const decision=choice==='replace'?'Approved replacement':choice==='keep'?'Kept committed value':
      choice==='automatic'?'Auto-approved':'Approved';
    const commit=frozenLab({number:this.tip.number+1,parent:this.tip.number,author,value,edits,proposal,
      decision,reviewer:choice==='automatic'?null:'Reviewer',outcome,settings,policy,epoch});
    this.versions.push(commit);
    const remaining=(outcome.remaining??[]).map(i=>proposal.entries[i]);
    return this.finish(ticket,remaining,decision,commit);
  }
  finish(ticket,remaining,reason,commit=null) {
    const {author,proposal}=ticket,d=this.draft(author);
    const later=d.entries.slice(proposal.cutoff);
    const held=remaining.concat(later);
    const returned=held.length?frozenLab({reason,proposal:this.snapshot(author),held,
      through:proposal.cutoff,base:this.tip.number,decision:ticket.outcome}):null;
    this.note(reason,author,{proposal,returned,version:commit?.number??null});
    const status=returned?'needsAuthor':commit?'committed':'rejected';
    this.recordDecision(ticket,status,commit,held);
    delete this.pending[author];
    this.authors[author]=this.start(author,this.tip.number,returned);
    return {status,commit,returned};
  }
  recordDecision(ticket,status,commit,held) {
    const {author,proposal,submittedThrough}=ticket;
    // The original receipt never changes. A later retry also gets the final
    // disposition for this exact submission, including an earlier cutoff.
    const token=author+'/'+proposal.id+'/'+submittedThrough;
    this.decisions.set(token,frozenLab({status,through:proposal.cutoff,
      committedVersion:commit?.number??null,base:this.tip.number,
      returnedRevisions:held.map(e=>e.seq)}));
  }
  withdraw(author) {
    const d=this.draft(author);
    this.note('Withdrawn',author,{proposal:d.entries.length?this.snapshot(author):null,returned:d.returned});
    if (this.pending[author]) this.recordDecision(this.pending[author],'withdrawn',null,[]);
    delete this.pending[author];
    this.authors[author]=this.start(author);
    return {status:'withdrawn'};
  }
}
