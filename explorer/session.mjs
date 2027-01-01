export function sessionScope({paths}){
  if(!paths?.['/v1/tables']?.get || !paths['/v1/tables/{tableId}/changes']?.get)
    throw Error('The host needs to expose tables and the change feed.');
  return paths['/v1/views']?.get?'read:view':'tables:read';
}

export async function exchange(host,jwt,scope,send=fetch){
  if(!['read:view','tables:read'].includes(scope))throw Error('Choose a read-only scope.');
  const response=await send(host+'/v1/token',{
    method:'POST',cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      grant_type:'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token_type:'urn:ietf:params:oauth:token-type:jwt',subject_token:jwt,scope
    })
  });
  if(!response.ok)throw Error('The host refused this sign-in.');
  const data=await response.json();
  if(typeof data.access_token!=='string'||!data.access_token||data.scope!==scope||
    !Number.isFinite(data.expires_in)||data.expires_in<=0||data.expires_in>900)
    throw Error('The host did not return a read-only session.');
  return data;
}
