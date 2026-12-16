export const labNames={diagram:'Structured diagram',duration:'Duration',tags:'TagSet'};
const initialDiagram={
  nodes:[['web','Web'],['api','API'],['db','Database'],['jobs','Jobs']].map(([id,label])=>({id,label})),
  edges:[['web','api'],['api','db'],['jobs','api']]
};
const seeds={diagram:initialDiagram,duration:{seconds:900},tags:['bug']};
const cacheWork=[{kind:'Rename',id:'db',label:'Postgres'},{kind:'Add',id:'cache',label:'Cache'},
  {kind:'Connect',id:'jobs',to:'cache'},{kind:'Connect',id:'cache',to:'db'}];
export const labStories=[
  {id:'split',kind:'diagram',title:'Partial approval',hint:'Alice removed Jobs. Bob renamed Database and added a cache that depends on Jobs. Review the split.',
    alice:[{kind:'Remove',id:'jobs'}],bob:cacheWork,submit:true,auto:true},
  {id:'parallel',kind:'diagram',title:'Independent changes',hint:'Alice renamed a node. Bob added a connection to the same node by ID. Submit his draft.',
    alice:[{kind:'Rename',id:'api',label:'Gateway'}],bob:[{kind:'Connect',id:'api',to:'jobs'}]},
  {id:'atomic',kind:'diagram',title:'Keep edits together',hint:'The diagram is configured to stay atomic. Try switching it off under Field rules, then recheck.',
    alice:[{kind:'Remove',id:'jobs'}],bob:cacheWork,settings:{atomic:true},submit:true},
  {id:'counter',kind:'duration',title:'Add or multiply?',hint:'Both edits reach 30 minutes from 15. Their intentions differ. Review Bob’s proposal.',
    alice:['+15m'],bob:['*2'],submit:true},
  {id:'offline',kind:'duration',title:'Offline catch-up',hint:'Bob queued two additions at v1. Alice committed twice. Reconnect Bob to reconcile both histories.',
    alice:['+5m','+10m'],bob:['+10m','+5m'],offline:true,submit:true},
  {id:'cutoff',kind:'duration',title:'Approval cutoff',hint:'Bob submitted three edits. Review through edit 2 and inspect what happens to the last one.',
    bob:['+10m','+5m','*2'],checkpoint:2,policy:'manual',submit:true},
  {id:'tags',kind:'tags',title:'Two-tag limit',hint:'Bob added urgent, then removed bug. Submit both changes together to stay within the two-tag limit.',
    alice:['+backend'],bob:['+urgent','-bug'],settings:{maxTags:2}},
  {id:'tagSplit',kind:'tags',title:'Keep or remove?',hint:'Alice removed bug. Bob explicitly kept it and added urgent. Only the independent tag is safe to publish.',
    alice:['-bug'],bob:['+bug','+urgent'],submit:true},
  {id:'choices',kind:'tags',title:'Allowed choices',hint:'Try adding +urgent or +finance. This field accepts bug, backend and urgent.',
    settings:{allowedTags:['backend','bug','urgent']}},
  ...Object.keys(labNames).map(kind=>({id:'start-'+kind,title:'Free play',kind,
    hint:'Add edits for Alice and Bob, then submit in either order. Each draft starts from the version its author saw.'}))
];
export async function seedLab(Session,story,call) {
  const sim=new Session({...story,initial:seeds[story.kind],call});
  if (story.offline) await sim.offline('Bob',true);
  for (const edit of story.bob??[]) {
    await sim.add('Bob',edit);
    if (sim.draft('Bob').entries.length===story.checkpoint) sim.checkpoint('Bob');
  }
  for (const edit of story.alice??[]) {
    await sim.add('Alice',edit);
    await sim.submit('Alice');
  }
  sim.authors.Bob.auto=!!story.auto;
  if (story.submit) await sim.submit('Bob');
  return sim;
}
