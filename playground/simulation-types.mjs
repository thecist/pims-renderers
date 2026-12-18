// Experimental type logic. The worker injects only the domain implementation.
// No credentials, proposal IDs, authors, permissions or field policies enter merge().
export function simulationType(kind, original) {
  const graph = kind === 'diagram';
  const tags = kind === 'tags';
  const duration = kind === 'duration';
  const ok = (value, message) => { if (!value) throw Error(message); };
  const basic = s => tags ? {maxTags:s.maxTags} : {maxSeconds:s.maxSeconds};
  const clean = s => Object.fromEntries(Object.entries(basic(s)).filter(([,v])=>v!==undefined));
  const has = (v,id) => v.nodes.some(n=>n.id===id);
  const edge = (v,from,to) => v.edges.some(([a,b])=>a===from && b===to);
  const validId = id => typeof id==='string' && /^[a-z][a-z0-9_-]{0,17}$/.test(id);
  function validate(value, settings) {
    if (!graph) return original.validate(value,clean(settings)) &&
      (!tags || settings.allowedTags==null || value.every(t=>settings.allowedTags.includes(t)));
    return !!value && Array.isArray(value.nodes) && Array.isArray(value.edges) &&
      value.nodes.length<=12 && new Set(value.nodes.map(n=>n.id)).size===value.nodes.length &&
      value.nodes.every(n=>validId(n.id) && typeof n.label==='string' && n.label.trim() && n.label.length<=32) &&
      new Set(value.edges.map(e=>JSON.stringify(e))).size===value.edges.length &&
      value.edges.every(([a,b])=>a!==b && has(value,a) && has(value,b));
  }
  function apply(value,e) {
    if (e.kind==='ResolvedValue') return e.value;
    if (!graph) return original.apply(value,e);
    let {nodes,edges}=value;
    const {kind:action,id,label,to}=e;
    if (action==='Add') {
      ok(!has(value,id),'ID already in use.');
      nodes=[...nodes,{id,label}];
    } else {
      ok(has(value,id),'Missing node.');
      if (action==='Rename') nodes=nodes.map(n=>n.id===id?{id,label}:n);
      else if (action==='Remove') {
        nodes=nodes.filter(n=>n.id!==id);
        edges=edges.filter(([a,b])=>a!==id && b!==id);
      } else if (action==='Connect') {
        ok(has(value,to) && !edge(value,id,to),'Missing endpoint or duplicate edge.');
        edges=[...edges,[id,to]];
      } else if (action==='Disconnect') {
        ok(edge(value,id,to),'Missing edge.');
        edges=edges.filter(([a,b])=>a!==id||b!==to);
      } else throw Error('Unknown operation.');
    }
    const result={nodes,edges};
    ok(validate(result,{}),'Invalid graph.');
    return result;
  }
  function interpret(value,input,settings) {
    let edit=input;
    if (tags && typeof input==='string') {
      const remove=input.startsWith('-'), tag=input.replace(/^[-+]/,'').trim();
      edit={kind:'TagsChanged',add:remove?[]:[tag],remove:remove?[tag]:[]};
    }
    if (!graph) edit=original.interpret(value,edit,clean(settings));
    ok(edit.kind!=='ResolvedValue' && validate(apply(value,edit),settings),'Invalid edit.');
    return edit;
  }
  const replay=(base,edits)=>edits.reduce(apply,base);
  const review=reason=>({kind:'NeedsReview',reason});
  const all=edits=>({kind:'Apply',edits});
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function merge(base,committed,proposed,settings) {
    const head=replay(base,committed), target=replay(base,proposed);
    ok(validate(target,settings) && validate(head,settings),'Invalid branch.');
    if (!committed.length) return all(proposed);
    if (!settings.autoResolve) return review('Automatic reconciliation is off for concurrent edits.');
    if (committed.some(e=>e.kind==='ResolvedValue'))
      return review('The shared value was replaced by a reviewer. Check the new context.');
    if (duration) {
      const ops=committed.concat(proposed);
      const additive=ops.every(e=>['SecondsAdded','MinutesAdded'].includes(e.kind));
      const factors=ops.every(e=>e.kind==='Multiplied');
      if (ops.every(e=>e.kind==='SecondsSet' && e.seconds===ops[0].seconds)) return all([]);
      if (additive || factors) {
        try {
          if (validate(replay(head,proposed),settings)) return all(proposed);
        } catch {}
        return review('The combined duration would exceed its allowed range.');
      }
      return review('Competing duration instructions. A multiplier and an addition can depend on order.');
    }
    // Each group must remain together. Node creation/destruction couples all
    // dependent links. A label update alone does not change endpoint identity.
    const nodeChange=e=>['Add','Remove'].includes(e.kind);
    const related=(a,b)=>{
      if (tags) return a.add.concat(a.remove).some(t=>b.add.includes(t)||b.remove.includes(t));
      if (nodeChange(a)) return a.id===b.id || a.id===b.to;
      if (nodeChange(b)) return b.id===a.id || b.id===a.to;
      return a.id===b.id && a.to===b.to;
    };
    const conflict=(a,b)=>{
      if (tags) return a.add.some(t=>b.remove.includes(t))||a.remove.some(t=>b.add.includes(t));
      if (!related(a,b)) return false;
      return !(a.kind==='Rename' && b.kind==='Rename' && a.label===b.label);
    };
    const blocked=new Set();
    proposed.forEach((edit,i)=>{
      if (committed.some(c=>conflict(c,edit))) blocked.add(i);
    });
    // Compute the whole connected component, including earlier dependencies.
    for (const i of blocked) proposed.forEach((e,j)=>{ if (related(proposed[i],e)) blocked.add(j); });
    const reason=tags?'The same tag was added and removed.':'A node or connection changed. Its dependent edits stay together.';
    if (blocked.size && (settings.atomic || blocked.size===proposed.length))
      return review(settings.atomic?'Keep all edits together. '+reason:reason);
    const applicable=proposed.filter((_,i)=>!blocked.has(i));
    try {
      // A settings constraint applies at the boundary of the complete commit.
      if (!validate(replay(head,applicable),settings))
        return review(tags?'The combined tags exceed the field limit.':'The combined diagram is invalid.');
    } catch { return review('These edits cannot be replayed safely on the shared value.'); }
    return blocked.size ? {kind:'Partial',edits:applicable,remaining:[...blocked].sort((a,b)=>a-b),reason}
      : all(applicable);
  }
  return {
    settingsSchema:{type:'object',properties:{autoResolve:{type:'boolean'},...(!duration?{atomic:{type:'boolean'}}:{}),
      ...(tags?{maxTags:{type:'integer'},allowedTags:{type:['array','null'],items:{type:'string'}}}:{}),
      ...(duration?{maxSeconds:{type:'integer'}}:{})},additionalProperties:false},
    describe(settings) {
      if (!graph) return original.describe(clean(settings));
      return { $schema:'https://json-schema.org/draft/2020-12/schema', type:'object',
        required:['nodes','edges'], properties:{nodes:{type:'array',maxItems:12},edges:{type:'array'}} };
    },
    validate,apply,interpret,merge,
    diff(before,after) { return graph?{kind:'ResolvedValue',value:after}:original.diff(before,after); }
  };
}
