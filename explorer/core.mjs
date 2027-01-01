const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const table = '/v1/tables/'+id;
const cell = '/rows/'+id+'/cells/'+id+'(?:/versions/[1-9][0-9]{0,9}|/signals)?';
const allowed = new RegExp('^(?:/healthz|/openapi\\.json|/v1/types|/v1/tables|'+table+
  '(?:/rows|/changes\\?after=(?:0|[1-9][0-9]{0,18})|'+cell+')?)$','i');

export function cursor(value) {
  if(typeof value!=='string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) ||
     BigInt(value)>9223372036854775807n) throw Error('Use a valid change cursor, starting with 0.');
  return value;
}
export function readPath(path) {
  if(typeof path!=='string'||!allowed.test(path)) throw Error('Choose a supported GET request.');
  if(path.includes('?')) cursor(path.split('=')[1]);
  return path;
}

// The viewer never accepts a host or arbitrary URL from the address bar.
export function reader(host,current,send=fetch) {
  return async (path,signal=AbortSignal.timeout(15000))=>{
    readPath(path);
    const protectedRead=/^\/v1\//i.test(path);
    const access=protectedRead?current():'';
    if(protectedRead && !access) throw Error('Sign in to read this resource.');
    const r=await send(host+path,{
      method:'GET',cache:'no-store',redirect:'error',credentials:'omit',signal,
      headers:access?{Authorization:'Bearer '+access}:{}
    });
    if(!r.ok)throw Object.assign(Error('GET failed ('+r.status+').'),{status:r.status});
    const data=await r.json();
    if(protectedRead && access!==current()) throw Error('The session ended.');
    return data;
  };
}

// Cursor order is per observed stream. Visibility restrictions can leave gaps.
// Keep progress in memory for just this table and session.
export function feed(tableId,from='0') {
  const base=readPath('/v1/tables/'+tableId+'/changes?after=0').split('=')[0]+'=';
  let after=cursor(from), events=[], total=0;
  return {
    get after(){return after;},
    get path(){return base+after;},
    get events(){return events.slice();},
    get total(){return total;},
    clear(){after='0';events=[];total=0;},
    take({changes,nextCursor}) {
      if(!Array.isArray(changes) || changes.length>100) throw Error('Invalid page size.');
      let last=after;
      for(const e of changes){
        const token=cursor(e?.cursor);
        if(BigInt(token)<=BigInt(last) || typeof e.kind!=='string' || !e.kind)
          throw Error('Unexpected change order or missing kind.');
        last=token;
      }
      if(last!==cursor(nextCursor)) throw Error('Unexpected next cursor.');
      events=events.concat(changes).slice(-200);
      total+=changes.length;
      after=last;
      return changes.length;
    }
  };
}

// A fixed ASCII sample avoids assumptions about position units on real fields.
export const sample='Review the draft together';
export function localSignal(now=()=>performance.now()){
  let at=null, until=0;
  return {
    receive(offset){
      if(!Number.isInteger(offset)||offset<0||offset>sample.length)return false;
      at=offset; until=now()+4000;
      return true;
    },
    position(){if(now()>=until) at=null; return at;},
    clear(){at=null;until=0;}
  };
}
