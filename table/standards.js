export {supportsOperation} from './editors.js';

async function digestOf(bundle) {
  const json = JSON.stringify(bundle, (_, value) =>
    !value || typeof value !== 'object' || Array.isArray(value) ? value :
      Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]])));
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return 'sha256:' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
}

// A user-initiated download from the configured host. Editing never awaits a
// definition fetch. Checking the catalog digest detects a mismatched response.
export async function downloadStandards(release, api) {
  const {id,version,digest,manifestDigest,standardsDigest} = release;
  const {bundle} = await api('/v1/types/standards','POST',{pin:{id,version,digest,manifestDigest}});
  if (bundle?.format !== 'pims.inputs.v1' || await digestOf(bundle) !== standardsDigest) {
    throw Error('The downloaded standards do not match the installed digest.');
  }
  return bundle;
}
