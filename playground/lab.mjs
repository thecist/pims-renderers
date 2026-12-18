let labActive=false, labBusy=false, labStory=labStories[0], labSession, labReview=null;
const labStored=new Map(), labInputs=new Map();
const labPolicy={clean:'Auto-approve Apply',manual:'Require every approval',auto:'Auto-approve Apply and Partial'};
const labIcons={duration:'clock',tags:'tag',diagram:'nodes'};
const labButton=(cmd,label,css='btn',attrs='')=>'<button type="button" class="'+css+'" data-lab="'+cmd+'" '+attrs+'>'+label+'</button>';
const labBadge=(text,css='')=>'<span class="lab-badge '+css+'">'+esc(text)+'</span>';
const labOption=(v,title,checked)=>'<option value="'+esc(v)+'" '+(checked?'selected':'')+'>'+esc(title)+'</option>';
const labUser=who=>'<span class="person '+who+'">'+who[0]+'</span>';
function showLab(active) {
  labActive=active;
  document.body.classList.remove('drawer');
  document.body.classList.toggle('simulating',active);
  $('#lab').hidden=!active;
  $('#original').hidden=active;
  $('.top .export').hidden=active;
  $('#typesTab').setAttribute('aria-pressed',String(!active));
  $('#labTab').setAttribute('aria-pressed',String(active));
  if (active) {
    if (!labSession) $('#lab').innerHTML='<div class="loading">Loading the simulator…</div>';
    if(ready && !labBusy) loadLab();
  } else if (ready && !last) run();
}
async function loadLab(story=labStory,reset=false) {
  labBusy=true;
  $('#lab').setAttribute('aria-busy','true');
  try {
    const root=releases.find(r=>fixture(r).kind===story.kind);
    if (story.kind!=='diagram' && !root) throw Error('Choose a verified API 2 example digest when building the playground.');
    const pin={...(root?pinOf(root):{}),simulation:story.kind};
    const call=(method,args)=>invoke(pin,method,args);
    const session=(!reset && labStored.get(story.id)) || await seedLab(Collaboration,story,call);
    labStored.set(story.id,session);
    labSession=session; labStory=story;
    if (reset) for(const who of ['Alice','Bob']) labInputs.delete(story.id+who);
    drawLab();
  } catch(e) {
    if (!labSession) $('#lab').innerHTML='<div class="loading">'+esc(e.message)+'</div>';
    toast(e.message);
  } finally {
    $('#lab').setAttribute('aria-busy','false');
    labBusy=false;
  }
}
function labRail() {
  const group=labStory.kind;
  const options=Object.keys(labNames).map(kind=>labButton('kind',
    '<span class="typeicon '+kind+'">'+icon(labIcons[kind],19)+'</span>'+labNames[kind],
    'lab-link','data-value="'+kind+'" aria-pressed="'+(kind===group)+'"')).join('');
  const scenarios=labStories.filter(s=>s.kind===group).map(s=>labButton('story',
    icon(s.id.startsWith('start-')?'plus':'play',14)+s.title,'lab-link scenario',
    'data-value="'+s.id+'" aria-pressed="'+(s===labStory)+'"')).join('');
  return '<button class="lab-scrim" aria-label="Close sidebar" data-action="menu"></button><aside>'+
    '<section class="sideblock"><div class="section-label">Simulated types</div>'+options+'</section>'+
    '<section class="sideblock lab-stories"><div class="section-label">Scenarios</div>'+scenarios+'</section>'+
    '<section class="sideblock lab-links">'+labButton('log',icon('history')+'Decision log','lab-link')+
    labButton('help',icon('help')+'How it works','lab-link')+'</section>'+
    '<div class="lab-local">'+icon('cpu',19)+'<span>In memory only<small>Reloading clears all runs</small></span></div></aside>';
}
function labGraph(value) {
  // Every node has a stable ID. Positions are presentation only.
  const width=440, rows=Math.max(1,Math.ceil(value.nodes.length/3)), height=rows*77;
  if (!value.nodes.length) return '<div class="lab-empty">No nodes</div>';
  const positions=new Map(value.nodes.map(({id},i)=>{
    const count=Math.min(3,value.nodes.length-3*Math.floor(i/3));
    return [id,[(i%3+1)*width/(count+1)+(i%3-(count-1)/2)*39,38+77*Math.floor(i/3)]];
  }));
  let lines='';
  for (const [a,b] of value.edges) {
    const [x,y]=positions.get(a),[u,v]=positions.get(b);
    let sx=x,sy=y,tx=u,ty=v,cx,cy,dx,dy;
    if (y===v) {
      const sign=Math.sign(u-x);
      if (Math.abs(x-u)>235 || value.edges.some(([c,d])=>c===b&&d===a)) {
        sy=ty=y-sign*19; cx=x; dx=u; cy=dy=y-sign*41;
      } else {
        sx+=sign*56; tx-=sign*56; cx=dx=(x+u)/2; cy=dy=y;
      }
    } else {
      const sign=Math.sign(v-y);
      sy+=sign*19; ty-=sign*19; cx=x; dx=u; cy=dy=(sy+ty)/2;
    }
    const r=Math.atan2(ty-dy,tx-dx)*180/Math.PI;
    lines+='<path d="M'+sx+' '+sy+' C'+cx+' '+cy+' '+dx+' '+dy+' '+tx+' '+ty+'" fill="none" stroke="#8b8fb5" stroke-width="1.8"/>'+
      '<path d="M0 0l-8 -4v8z" fill="#75789f" transform="translate('+tx+' '+ty+') rotate('+r+')"/>';
  }
  const nodes=value.nodes.map(n=>{
    const [x,y]=positions.get(n.id), label=n.label.length>13?n.label.slice(0,12)+'…':n.label;
    return '<g transform="translate('+x+' '+y+')"><title>'+esc(n.label+' ('+n.id+')')+'</title>'+
      '<rect x="-55" y="-18" width="110" height="36" rx="9" fill="white" stroke="#c8c4ee" stroke-width="1.3"/>'+
      '<text y="-1" font-size="13" font-weight="600" fill="#373360">'+esc(label)+'</text>'+
      '<text y="12" font-size="10" fill="#767492">'+esc(n.id.slice(0,15))+'</text></g>';
  }).join('');
  return '<svg class="graph" viewBox="0 0 440 '+height+'" role="img" aria-label="'+
    esc(value.nodes.map(n=>n.label).join(', ')+'. '+value.edges.map(e=>e.join(' to ')).join(', '))+
    '" text-anchor="middle">'+lines+nodes+'</svg>';
}
function labValue(v) {
  if (v?.nodes) return labGraph(v);
  if (Array.isArray(v)) return '<div class="lab-tags">'+(v.map(t=>'<span>'+icon('tag',13)+esc(t)+'</span>').join('')||'No tags')+'</div>';
  return '<div class="lab-time">'+icon('clock',23)+esc(durationLabel(v.seconds))+'<code>'+v.seconds+' s</code></div>';
}
function labDescription(e) {
  const x=e.input;
  if (typeof x==='string') return x;
  if (x.kind==='Add') return 'Add '+x.label+' ('+x.id+')';
  if (x.kind==='Remove') return 'Remove '+x.id;
  if (x.kind==='Rename') return 'Rename '+x.id+' → '+x.label;
  return x.kind+' '+x.id+' → '+x.to;
}
function labList(entries,mark=null,restore=false) {
  return '<div class="lab-list">'+entries.map((entry,i)=>{
    const desc=labDescription(entry);
    const onHold=mark?.includes(i);
    return '<div><code>r'+entry.seq+'</code><span>'+esc(desc)+'</span>'+
      (mark?labBadge(onHold?'Return':'Ready',onHold?'review':'ok'):'')+
      (restore?labButton('reuse','Load input','subtle','data-value="'+i+'"'):'')+'</div>';
  }).join('')+'</div>';
}
function labHead() {
  const sim=labSession, tip=sim.tip;
  const timeline=sim.versions.map((c,i)=>(i?'<span class="vline"></span>':'')+
    labButton('version','v'+c.number,'version-node '+(c===tip?'latest':''),'data-value="'+c.number+
      '" title="'+esc(c.author??'Starting point')+' · '+esc(c.decision)+'"')).join('');
  return '<section class="panel shared"><div class="shared-info"><div class="shared-title"><h2>Shared value</h2>'+
    labBadge('v'+tip.number+' · Latest','current')+'</div><p>'+
    (tip.author?esc(tip.author+' · '+tip.decision+' from v'+tip.proposal.base):'Everyone starts from this revision.')+'</p>'+
    '<div class="timeline">'+timeline+'</div></div><div class="lab-visual">'+labValue(tip.value)+'</div>'+
    labButton('log',icon('history',17)+'History','subtle')+'</section>';
}
function labNotices() {
  const sim=labSession;
  return Object.values(sim.pending).map(t=>{
    const o=t.outcome,stale=sim.stale(t);
    const detail=stale?'Recheck against the latest value and rules.':
      o.kind==='Partial'?o.edits.length+' ready to commit · '+o.remaining.length+' return to '+t.author:
      o.kind==='Apply'?'The field requires approval.':o.reason;
    return '<div class="lab-notice '+(stale||o.kind!=='Apply'?'attention':'')+'">'+
      icon(stale?'reset':o.kind==='NeedsReview'?'alert':'merge',22)+'<div><b>'+esc(t.author)+
      ' · '+(stale?'Review out of date':o.kind==='Partial'?'Partial reconciliation':o.kind==='NeedsReview'?'Needs review':'Awaiting approval')+
      '</b><p>'+esc(detail)+'</p></div>'+labButton('review','Review changes '+icon('arrow',15),'btn primary','data-who="'+t.author+'"')+'</div>';
  }).join('');
}
function labForm(who,d,value) {
  const kind=labStory.kind, key=labStory.id+who, input=labInputs.get(key)??{};
  if(kind!=='diagram') {
    const example=kind==='tags'?'+urgent':' +5m';
    return '<div class="addrow"><input class="entry mono" aria-label="'+who+' input" data-prop="value" value="'+esc(input.value??'')+
      '" placeholder="'+example.trim()+'" autocomplete="off">'+labButton('add',icon('plus',15)+'Add edit')+'</div>'+
      '<div class="lab-hint">'+(kind==='duration'?'Try +5m, *2 or 1h 30m':labSession.settings.allowedTags?'Allowed tags · '+esc(labSession.settings.allowedTags.join(', ')):
        'Use +tag or −tag'+(labSession.settings.maxTags?' · Maximum '+labSession.settings.maxTags:' · One tag per edit'))+'</div>';
  }
  const opts=['Add','Rename','Remove','Connect','Disconnect'];
  const op=input.op??(value.nodes.length?'Rename':'Add');
  const node=(prop,sel)=>'<select aria-label="'+who+' '+prop+'" class="entry" data-prop="'+prop+'">'+
    value.nodes.map(n=>labOption(n.id,n.label+' · '+n.id,n.id===sel)).join('')+'</select>';
  const text=(prop,placeholder)=>'<input autocomplete="off" aria-label="'+who+' '+prop+'" class="entry" data-prop="'+prop+'" placeholder="'+placeholder+'" value="'+esc(input[prop]??'')+'">';
  return '<div class="diagramform"><select class="entry" aria-label="'+who+' operation" data-prop="op">'+
    opts.map(t=>labOption(t,t,t===op)).join('')+'</select>'+
    (op==='Add'?text('id','New ID'):node('id',input.id))+
    (op==='Add'||op==='Rename'?text('label','Node label'):op==='Remove'?'':node('to',input.to??value.nodes[1]?.id))+
    labButton('add',icon('plus',15)+'Add edit')+'</div>';
}
function labActor(who) {
  const sim=labSession,d=sim.draft(who),t=sim.pending[who],n=d.entries.length,v=sim.value(d);
  const returned=d.returned, pause=!!returned || !!t;
  const behind=d.base!==sim.tip.number;
  const btn=(action,text,style='btn',attr='')=>labButton(action,text,style,'data-who="'+who+'" '+attr);
  const old=returned&&!t?'<div class="held"><b>'+icon('alert',15)+' '+returned.held.length+' returned to '+who+'</b>'+
    '<p>Autosubmit paused. Recreate the changes you still want on v'+d.base+'. Sending replaces the returned draft.</p>'+
    labList(returned.held,null,true)+'<details><summary>Original view '+icon('down',14)+'</summary>'+labValue(returned.proposal.value)+'</details></div>':'';
  const history=n?'<details class="lab-edits" '+(n<=4?'open':'')+'><summary>'+n+' edit'+(n===1?'':'s')+
    (t?' · Reviewing through r'+t.proposal.cutoff:'')+icon('down',15)+'</summary>'+labList(d.entries)+'</details>':'';
  const status=d.queued?'Queued offline · r'+d.queued.cutoff:t?'In review':returned?'Needs author':n?'Draft saved':'Ready';
  const queued=d.queued&&d.offline,extendQueue=queued&&n>d.queued.cutoff;
  const base=!n&&!returned&&!d.offline?'<select class="basepicker" aria-label="'+who+' base revision" data-version>'+
    sim.versions.map(c=>labOption(c.number,'From v'+c.number+(c===sim.tip?' · Latest':''),c.number===d.base)).join('')+'</select>':
    '<small>From v'+d.base+'</small>';
  return '<section class="panel actor" data-actor="'+who+'"><div class="actorhead">'+labUser(who)+
    '<div><h2>'+who+'</h2>'+base+'</div>'+btn('offline',icon(d.offline?'offline':'online',15)+(d.offline?'Reconnect':'Online'),
      'subtle '+(d.offline?'offline':''),'aria-label="'+(d.offline?'Reconnect ':'Disconnect ')+who+'" title="'+(d.offline?'Reconnect':'Go offline')+'"')+'</div>'+
    old+'<div class="lab-visual">'+labValue(v)+'</div>'+
    '<div class="draftmeta">'+labBadge(status,pause||d.queued?'review':'')+
    (behind?'<span>Shared is at v'+sim.tip.number+'</span>':'<span>Based on latest</span>')+'</div>'+
    history+(n&&!t&&!sim.settings.atomic?btn('checkpoint',d.checkpoints.includes(n)?'Cutoff offered at r'+n:'Allow approval through r'+n,'subtle offer',d.checkpoints.includes(n)?'disabled':''):'')+
    '<div class="lab-controls">'+labForm(who,d,v)+'</div>'+
    '<div class="auto"><label><input role="switch" type="checkbox" data-auto '+(d.auto?'checked':'')+'>Autosubmit'+(pause?' · paused':'')+'</label>'+
    (n||returned?btn('withdraw','Withdraw','subtle'):'')+'</div>'+
    '<div class="actorbottom">'+(t?btn('review','Review through r'+t.proposal.cutoff,'btn'):btn('submit',
      returned?'Send revised draft':extendQueue?'Queue through r'+n:queued?'Queued for reconnect':d.offline?'Queue for reconnect':'Submit proposal',
      'btn '+(n?'primary':''),!n||(queued&&!extendQueue)||(returned&&d.offline)?'disabled':''))+
    (behind&&!n&&!returned&&!d.offline?btn('latest','Use latest','btn'):'')+'</div>'+
    '<div class="actor-error" role="alert"></div></section>';
}
function drawLab() {
  const sim=labSession;
  const oldOffsets=$$('#lab aside,.timeline').map(x=>[x.scrollTop,x.scrollLeft]);
  $('#lab').innerHTML=labRail()+'<main><div class="lab-content"><div class="lab-title"><div><div class="lab-eyebrow">Collaboration simulator '+labBadge('Experimental')+'</div>'+
    '<h1>'+labNames[sim.kind]+'</h1></div><div class="lab-tools">'+labButton('rules',icon('sliders',16)+'Field rules')+
    labButton('reset',icon('reset',16)+'Reset','btn lab-reset')+'</div></div>'+
    '<p class="lab-intro">'+esc(labStory.hint)+'</p>'+
    '<div class="lab-config">'+labButton('rules',icon('verified',14)+labPolicy[sim.policy],'subtle')+
    (sim.settings.atomic?labBadge('Atomic'):sim.kind==='duration'?'':labBadge('Partial allowed'))+
    (!sim.settings.autoResolve?labBadge('Review concurrent edits','review'):'')+
    labButton('browse',icon('menu',15)+'Scenarios','btn lab-browse')+'</div>'+
    labHead()+labNotices()+'<div class="actors">'+labActor('Alice')+labActor('Bob')+'</div>'+
    '<div class="lab-end">Experimental history-based merge · '+(sim.kind==='diagram'?'Local graph model':'Uses signed API 2 value operations')+' · No database writes</div></div></main>';
  $$('#lab aside,.timeline').forEach((x,i)=>{if(oldOffsets[i])x.scrollTo(oldOffsets[i][1],oldOffsets[i][0]);});
  const timeline=$('.timeline');
  if (timeline) timeline.scrollLeft=timeline.scrollWidth;
}

function labHelp() {
  dialog('Collaboration simulator','<p>Experiment with one shared cell and two single-author proposals. Nothing is saved to a database. Reload to clear all scenarios.</p>'+
    '<h3>Build a proposal</h3><p>Select a starting revision for an empty draft. Add edits in order, then submit. Disconnect a simulated author and queue edits to try offline delivery.</p>'+
    '<h3>Field rules</h3><p>Type settings decide whether to combine edits or keep a group together. Approval is a separate field policy. A conflict always needs an explicit decision.</p>'+
    '<h3>Review a cutoff</h3><p>After adding an edit, its author can offer that revision for approval before adding more. Atomic mode requires the full submission. Later edits and anything that could not be applied go back to the author. Autosubmit stays paused until the author sends a new draft or withdraws it.</p>'+
    '<h3>Inspect intent and outcome</h3><p>Click any version in the shared history. Each accepted result adds a new version, including an explicit decision to retain the existing value. Use the decision log to inspect original proposals.</p>'+
    '<p>Duration and TagSet use their signed value operations with experimental history-based merge functions. The diagram is an experimental node and edge model. This playground simulates the reviewer and both authors locally.</p>');
}
function labDetails(title,data) {
  return '<details class="lab-data"><summary>'+esc(title)+icon('down',14)+'</summary><pre>'+esc(json(data))+'</pre></details>';
}
function labVersion(n) {
  const c=labSession.versions[n-1];
  dialog('Committed version '+n,
    '<p>'+esc(c.author?c.author+' · '+c.decision+' · Advanced v'+c.parent+' to v'+n:'Initial value')+'</p>'+
    '<div class="lab-visual">'+labValue(c.value)+'</div>'+
    (c.author?'<h3>Original intent · based on v'+c.proposal.base+'</h3>'+labList(c.proposal.entries)+
      '<h3>Decision</h3><p>'+esc(c.outcome.kind+' · '+c.decision+'. '+(c.outcome.reason??''))+'</p>'+
      labDetails('Effective edits from v'+c.parent,c.edits):'')+labDetails('Full version record',c));
}
function labLog() {
  const sim=labSession;
  dialog('Decision log','<p>One shared history. Select a version to compare the proposal with what actually changed.</p>'+
    '<div class="lab-log">'+[...sim.versions].reverse().map(v=>labButton('version',
      '<code>v'+v.number+'</code> '+esc(v.author??'Start')+'<small>'+esc(v.decision)+'</small>'+icon('right',14),
      'lab-logrow','data-value="'+v.number+'"')).join('')+'</div>'+
    '<h3>Events</h3>'+([...sim.audit].reverse().map(e=>labDetails('#'+e.event+' · '+e.author+' · '+e.action,e)).join('')||'<p>No events yet.</p>')+
    (sim.receipts.size?'<div class="dialogfoot">'+labButton('retry','Retry last delivery','btn')+'</div>':''));
}
function labRules() {
  const sim=labSession;
  dialog('Field rules','<h3>Approval policy</h3><p>The simulated host enforces this field’s approval rules. NeedsReview always requires a decision.</p>'+
    '<div class="policy">'+[['clean','Auto-approve Apply','Review every Partial result. Default.'],['manual','Require every approval','Even a clean edit waits for a reviewer.'],
      ['auto','Auto-approve Apply and Partial','Independent edits can go live before the author revises the rest.']].map(([name,label,text])=>
        '<label><input type="radio" name="policy" value="'+name+'" '+(sim.policy===name?'checked':'')+'><span>'+label+'<small>'+text+'</small></span></label>').join('')+
    '</div><h3>'+labNames[sim.kind]+' settings</h3>'+
    '<label class="lab-setting"><input id="labAutoResolve" type="checkbox" role="switch" '+(sim.settings.autoResolve?'checked':'')+'>Reconcile compatible concurrent changes</label>'+
    (sim.kind==='duration'?'<p>Duration keeps the entire edit sequence together.</p>':
      '<label class="lab-setting"><input id="labAtomic" type="checkbox" role="switch" '+(sim.settings.atomic?'checked':'')+'>Keep all edits together (atomic)</label>')+
    '<p>Changing rules makes outstanding reviews stale. Recheck before approval.</p>'+
    '<div class="dialogfoot">'+labButton('close','Cancel')+labButton('saveRules','Save rules','btn primary')+'</div>');
}
function labReviewDialog(t) {
  labReview=t;
  const sim=labSession, stale=sim.stale(t), o=t.outcome, p=t.proposal;
  const later=sim.authors[t.author].entries.length-p.cutoff;
  const partial=o.kind==='Partial', conflict=o.kind==='NeedsReview';
  const allowed=sim.cutoffs(t);
  const cutoff='<label for="cutoff">Review through</label><select class="entry" id="cutoff" '+(allowed.length===1?'disabled':'')+'>'+
    allowed.map(i=>labOption(i,'Revision '+i+' of '+t.submittedThrough+(i===t.submittedThrough?' · Full submission':' · Author checkpoint'),p.cutoff===i)).join('')+'</select>';
  const changes='<h3>Proposal '+p.id+' · from v'+p.base+'</h3>'+labList(p.entries,partial?o.remaining:null)+
    (later?'<p>'+later+' later edit'+(later===1?' stays':'s stay')+' outside this decision.</p>':'');
  const explain=stale?'<p>The field has moved since this preview. Recheck it before approving anything.</p>':
    '<p>'+esc(o.reason??'All proposed changes can be applied.')+'</p>';
  const views=conflict?'<h3>Current · v'+t.head+'</h3><div class="lab-visual">'+labValue(sim.tip.value)+'</div>'+
    '<h3>'+t.author+'’s proposed value</h3><div class="lab-visual">'+labValue(p.value)+'</div>'+
    '<p>Replacing the shared value can discard other changes. Return the draft if the author should revise it.</p>':
    '<h3>After approval · v'+(t.head+1)+'</h3><div class="lab-visual">'+labValue(t.preview)+'</div>'+
    (partial?'<p>Only the ready group will publish. The rest returns to '+t.author+' with autosubmit paused.</p>':'');
  const footer=stale?labButton('recheck','Recheck against v'+sim.tip.number,'btn primary'):
    labButton('confirmReject','Reject','subtle')+labButton('return','Send back')+(conflict?labButton('keep','Keep shared')+labButton('confirmReplace','Use proposal…','btn primary'):
      labButton('approve',partial?'Approve '+o.edits.length+(o.edits.length===1?' edit':' edits'):'Approve through r'+p.cutoff,'btn primary'));
  dialog(t.author+' · '+(stale?'Recheck required':o.kind),cutoff+changes+explain+(stale?'':views)+
    labDetails('Type inputs and response',{arguments:t.arguments,outcome:o})+'<div class="dialogfoot reviewfoot">'+footer+'</div>');
}
function labConfirm(title,description,action,label,who='') {
  dialog(title,'<p>'+esc(description)+'</p><div class="dialogfoot">'+labButton('close','Cancel')+
    labButton(action,label,'btn primary','data-who="'+who+'"')+'</div>');
}
function labGetInput(actor) {
  const fields=Object.fromEntries([...actor.querySelectorAll('[data-prop]')].map(el=>[el.dataset.prop,el.value.trim()]));
  if (labStory.kind!=='diagram') {
    labRequire(fields.value,'Enter an edit first.');
    return fields.value.replace(/^−/,'-');
  }
  const {op:kind,id,label,to}=fields;
  labRequire(id,'Choose a node ID.');
  if (kind==='Add') labRequire(/^[a-z][a-z0-9_-]{0,17}$/.test(id),'Use a lowercase ID starting with a letter, up to 18 characters.');
  if (kind==='Add'||kind==='Rename') {
    labRequire(label && label.length<=32,'Enter a label of up to 32 characters.');
    return {kind,id,label};
  }
  if (kind==='Remove') return {kind,id};
  labRequire(to && to!==id,'Choose two different nodes.');
  return {kind,id,to};
}
function announceLab(result) {
  if (!result?.status) return;
  const messages={committed:'Published v'+labSession.tip.number,waiting:'Ready for review',saved:'Saved to the draft',
    offline:'Disconnected. New edits stay local.',online:'Connected',queued:'Queued for reconnect',
    rejected:'Rejected. The shared value is unchanged.',needsAuthor:'Unpublished work is back with its author. Autosubmit is paused.',withdrawn:'Withdrawn. Shared history is unchanged.'};
  toast(messages[result.status]??result.status);
}
async function labAction(button) {
  const {lab:cmd,value}=button.dataset;
  const actor=button.closest('[data-actor]');
  const who=button.dataset.who??actor?.dataset.actor;
  const sim=labSession;
  if (cmd==='types'||cmd==='open') {location.hash=cmd==='types'?'types':'collaboration';return;}
  if (cmd==='reload') {location.reload();return;}
  if (cmd==='close') {modal.close();return;}
  if (cmd==='help') {labHelp();return;}
  if (cmd==='browse') {document.body.classList.add('drawer');return;}
  if (cmd==='kind'||cmd==='story') {
    document.body.classList.remove('drawer');
    await loadLab(labStories.find(s=>cmd==='kind'?s.kind===value:s.id===value));return;
  }
  if (cmd==='reset') return labConfirm('Reset this scenario?','This resets both drafts and the simulated version history for this scenario only.','resetYes','Reset scenario');
  if (cmd==='resetYes') {modal.close();await loadLab(labStory,true);return;}
  if (cmd==='rules') return labRules();
  if (cmd==='log') return labLog();
  if (cmd==='version') return labVersion(Number(value));
  if (cmd==='review') return labReviewDialog(sim.pending[who]);
  if (cmd==='confirmReject') return labConfirm('Reject the selected revisions?','The shared value will stay unchanged. Edits after the selected cutoff return to the author.','reject','Reject revisions');
  if (cmd==='reuse') {
    const d=sim.draft(who), input=d.returned.held[Number(value)].input;
    const fields=typeof input==='string'?{value:input}:{...input,op:input.kind};
    if (labStory.kind==='diagram' && input.kind!=='Add') {
      const nodes=sim.value(d).nodes.map(n=>n.id);
      const missing=[input.id,input.to].filter(id=>id&&!nodes.includes(id));
      labRequire(!missing.length,'Missing node: '+missing.join(', ')+'. Add the node or choose a different connection.');
    }
    labInputs.set(labStory.id+who,fields);
    drawLab();
    const control=$('[data-actor="'+who+'"] .lab-controls');
    control.scrollIntoView({block:'nearest'});
    control.querySelector('input,select')?.focus();
    toast('Input loaded. Review it before adding.');return;
  }
  if (cmd==='confirmReplace') return labConfirm('Replace the current value?','Approve the selected proposal as a new version. Its value will replace the shared value. Earlier revisions stay available.','replace','Approve replacement');
  if (cmd==='withdraw') return labConfirm('Withdraw '+who+'’s draft?','All remaining work will leave the queue. Previously committed changes stay published.','withdrawYes','Withdraw draft',who);
  if (cmd==='retry') {
    const r=Array.from(sim.receipts.values()).at(-1);
    const reply=await sim.submit(r.author,{retry:r.token});
    dialog('Duplicate delivery','<p>The host recognized this submission. Its receipt is still available. The latest version remains v'+sim.tip.number+'.</p>'+
      '<pre>'+esc(json(reply))+'</pre>'+labButton('log','Back to log'));return;
  }
  let result;
  if (cmd==='saveRules') {
    sim.configure({policy:$('input[name="policy"]:checked').value,
      autoResolve:$('#labAutoResolve').checked,atomic:$('#labAtomic')?.checked});
    toast('Field rules updated');
  } else if(cmd==='withdrawYes') {
    result=sim.withdraw(who); labInputs.delete(labStory.id+who);
  } else if(cmd==='checkpoint') {
    sim.checkpoint(who);
    toast('This revision can be approved separately after submission.');
  } else if(cmd==='add') {
    result=await sim.add(who,labGetInput(actor)); labInputs.delete(labStory.id+who);
  } else if(cmd==='offline') result=await sim.offline(who,!sim.draft(who).offline);
  else if(cmd==='latest') sim.changeBase(who,sim.tip.number);
  else if(cmd==='submit') result=await sim.submit(who);
  else if(cmd==='recheck'||cmd==='cutoff') {
    const author=labReview.author;
    await sim.recheck(author,Number($('#cutoff').value));
    drawLab();labReviewDialog(sim.pending[author]);return;
  } else if(['approve','return','replace','keep','reject'].includes(cmd)) result=await sim.decide(labReview,cmd);
  else return;
  if(modal.open)modal.close();
  drawLab(); announceLab(result);
}
async function labDispatch(button) {
  if(labBusy)return;
  labBusy=true;
  $('#lab').setAttribute('aria-busy','true');
  try { await labAction(button); }
  catch(error) {
    const msg=error.message.includes('execution failed')?({
      diagram:'Check the node IDs and connections. IDs must be unique and each connection must exist exactly once.',
      duration:'Check the duration. Try +5m, *2 or 1h. The result cannot be negative.',
      tags:'Check the tag name, allowed choices and maximum tag count.'
    })[labStory.kind]:error.message;
    const box=button.closest?.('.actor')?.querySelector('.actor-error');
    if (box) {box.textContent=msg;box.scrollIntoView({block:'nearest'});}
    else if (modal.open) {
      let node=modal.querySelector('.inlineError');
      if (!node) {node=document.createElement('p');node.className='inlineError';$('.dialogbody').prepend(node);}
      node.textContent=msg;
    } else toast(msg);
  } finally {labBusy=false;$('#lab').setAttribute('aria-busy','false');}
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button[data-lab]');
  if (button) labDispatch(button);
});
document.addEventListener('keydown',event=>{
  if(event.key==='Enter' && event.target.matches('#lab input[data-prop]')){
    event.preventDefault(); labDispatch(event.target.closest('.actor').querySelector('[data-lab="add"]'));
  }
});
document.addEventListener('input',event=>{
  const field=event.target, who=field.closest('.actor')?.dataset.actor;
  if (!who || !field.dataset.prop)return;
  const key=labStory.id+who;
  labInputs.set(key,{...labInputs.get(key),[field.dataset.prop]:field.value});
});
document.addEventListener('change',event=>{
  const f=event.target,who=f.closest('.actor')?.dataset.actor;
  if (f.id==='cutoff') {labDispatch({dataset:{lab:'cutoff'},closest:()=>null});return;}
  if(!who || !labActive || labBusy)return;
  if (f.dataset.prop==='op') {
    labInputs.set(labStory.id+who,{op:f.value});
    f.closest('.lab-controls').innerHTML=labForm(who,labSession.draft(who),labSession.value(labSession.draft(who)));
  } else if (f.hasAttribute('data-auto')) {
    labSession.draft(who).auto=f.checked;
    toast(f.checked?'Future edits will submit when eligible':'Autosubmit off');
  } else if (f.hasAttribute('data-version')) {
    labSession.changeBase(who,Number(f.value));drawLab();
  }
});
