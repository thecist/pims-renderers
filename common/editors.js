// These release-specific adapters are independent of future input standards.
// Never use a name, inferred JSON shape or an advertised type alone.
export const supported = [
  {
    "editor": "duration",
    "id": "sha256:b916c74b2d23d2999ae9b1c7b2e5f3485ad686c0a7d21f7391aeab648b3e090a",
    "version": "2.0.0",
    "digest": "sha256:caadcd91a0c6fac5ad4b06af39b4f24680aec5a78b3a5a4b5f1afccb22b3eee1",
    "manifestDigest": "sha256:5aa4be248b0074a3ebdfe71f1192bd5b6c8f1949e8bd863160ec29d8813354e6"
  },
  {
    "editor": "tag-set",
    "id": "sha256:2dd9b51ea4154a958debc504a1272e7f6351213c4f073c1bc61ef78f60d26dfc",
    "version": "2.0.0",
    "digest": "sha256:f8aef4b3a815e2bea80f4da9b6ebf2b65436c374e1309a86cd4c8fbf67135cbe",
    "manifestDigest": "sha256:1ff216efd1a76f873266517171a7f87acf4d5938fdf5a79dec91d544d3664462"
  },{
    editor:'string', version:'3.0.0',
    id:'sha256:0013b9df125825004ebb7aa4b4f77605339197ead4cda194e7865184da73544d',
    digest:'sha256:02e4d2570b819bf336f20b2a8e638e4b3745ec072ebd3f683a5fa76427b89eed',
    manifestDigest:'sha256:f75d8c8aeb3d19f42654b8f62356d8400b54744ed16a05b9da479063443fd2ae'
  },{
    editor:'tag-set', version:'3.0.0',
    id:'sha256:2dd9b51ea4154a958debc504a1272e7f6351213c4f073c1bc61ef78f60d26dfc',
    digest:'sha256:52bd9521578444b3cf1c7b0c024c2f3b8f2b8642b152139d10062e3886bc8750',
    manifestDigest:'sha256:a91c7c427d31249f5841ed9b5ea571455980e21473a25af265b9447c5667709c'
  },{
    editor:'milliseconds', version:'3.0.0',
    id:'sha256:b916c74b2d23d2999ae9b1c7b2e5f3485ad686c0a7d21f7391aeab648b3e090a',
    digest:'sha256:41f6d04bd9e67877cca835253d8cefac644d0fce5618758e30be71112c4b1e53',
    manifestDigest:'sha256:e5509534b4d799151f20738bba1b19b7113dc5eaa89f427bbf4bac3fe2fe3750'
  }
];

const keys = ['id', 'version', 'digest', 'manifestDigest'];
const matches = (a,b) => keys.every(k => typeof a?.[k] === 'string' && a[k] === b?.[k]);

export function editorPins(entries) {
  if (!Array.isArray(entries) || entries.some(p => !p ||
    !['duration','tag-set'].includes(p.editor) || p.version !== '2.0.0' ||
    keys.some(k => k !== 'version' && (typeof p[k] !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(p[k]))))) {
    throw Error('Expected reviewed Duration or TagSet 2.0.0 editor pins.');
  }
  return entries.map(({editor,id,version,digest,manifestDigest}) => ({editor,id,version,digest,manifestDigest}));
}

// These are renderer capabilities. Verification is independent of the host's
// catalog and of the type package that happens to implement an operation.
const families = new Map([
  ...['insert','delete','replace','append','prepend'].map(kind => ['pims.text.'+kind+'@1',['string',kind]]),
  ['pims.tags.change@1',['tag-set','TagsChanged']],
  ['pims.duration.set@1',['milliseconds','set']],
  ['pims.duration.adjust@1',['milliseconds','adjust']]
]);
const digest = s => typeof s==='string' && /^sha256:[0-9a-f]{64}$/.test(s);
function known(op) {
  const contract=families.get(op?.id);
  return contract && contract[1]===op.kind && digest(op.digest);
}

export function operationPins(entries) {
  if (!Array.isArray(entries) || entries.some(op=>!known(op)) ||
      new Set(entries.map(op=>op.id)).size!==entries.length) {
    throw Error('Expected a unique reviewed digest for each supported operation.');
  }
  return entries.map(({id,kind,digest})=>({id,kind,digest}));
}

// The renderer's own server supplies these pins. An unavailable configuration
// leaves the release-specific adapters usable. No definition lookup on edits.
export async function loadOperations() {
  try {
    const response=await fetch('/operations.json',{cache:'no-store',redirect:'error'});
    if (response.ok) return operationPins(await response.json());
  } catch { /* No independent approval available. */ }
  return [];
}

function compatible(p,reviewed) {
  if (!digest(p.standardsDigest) || !Array.isArray(p.operations) ||
      !keys.every(k=>k==='version' ? typeof p[k]==='string' && !!p[k] : digest(p[k])) ||
      new Set(p.operations.map(op=>op?.id)).size!==p.operations.length ||
      new Set(p.operations.map(op=>op?.kind)).size!==p.operations.length) return [];
  return reviewed.filter(pin=>known(pin) && p.operations.some(op=>
    op?.id===pin.id && op.kind===pin.kind && op.digest===pin.digest));
}

export function editableReleases(catalog, additional = [], operations = []) {
  const pins = supported.concat(editorPins(additional)), reviewed=operationPins(operations);
  return catalog.flatMap(p => {
    if (p.apiVersion !== '2.0.0') return [];
    const match = pins.find(pin => matches(p,pin));
    const {inputUnit,shared,...metadata} = p;
    if (match) return [{ ...metadata, name: match.editor }];
    const allowed=compatible(p,reviewed);
    return ['string','tag-set','milliseconds'].flatMap(name=>{
      const shared=allowed.filter(op=>families.get(op.id)[0]===name);
      return shared.length ? [{...metadata,name,shared,inputUnit:name==='string'?'grapheme':undefined}] : [];
    });
  });
}

export function supportsOperation(field,catalog,expected) {
  if (!bindingShape(field?.typeRef) || !known(expected)) return false;
  return catalog.some(p=>p.apiVersion==='2.0.0' && matches(field.typeRef.pin,p) &&
    compatible(p,[expected]).length===1);
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const shape = (value, names) => record(value) && Object.keys(value).length === names.length &&
  names.every(k => Object.hasOwn(value,k));

// Check the wire shape before revealing controls. The host verifies the
// installation and validates settings against the release's signed schema.
function bindingShape(ref) {
  if (!shape(ref,['pin','settings','required','approval']) || !shape(ref.pin,keys) ||
      !record(ref.settings) || typeof ref.required !== 'boolean') return false;
  if (['manual','automatic','allowPartial'].includes(ref.approval)) return true;
  if (!shape(ref.approval,['automatic'])) return false;
  const kinds = ref.approval.automatic;
  return Array.isArray(kinds) && kinds.length <= 3 && kinds.length === new Set(kinds).size &&
    kinds.every(kind => ['Apply','Partial','Return'].includes(kind));
}

export function releaseFor(field, releases) {
  if (!bindingShape(field?.typeRef)) return undefined;
  const type=field.valueSchema?.type;
  const choices=releases.filter(item => matches(field.typeRef.pin,item) &&
    (!item.shared || !type || type==={string:'string','tag-set':'array',milliseconds:'object'}[item.name]));
  return choices.length===1 ? choices[0] : undefined;
}

export function editorFor(field, releases) {
  return releaseFor(field,releases)?.name ?? null;
}

// An optional unfamiliar column can be omitted. Creating a row that requires
// an unfamiliar value must wait for a renderer that understands that field.
export function rowValues(fields, inputs, releases) {
  const values = {};
  for (const field of fields) {
    const release = releaseFor(field, releases);
    const input = inputs.get(field.id);
    if (!release || release.shared) {
      if (inputs.has(field.id) || field.typeRef?.required) throw Error('Unsupported field is read-only.');
      continue;
    }
    const value = input?.read();
    if (value !== undefined) values[field.id] = value;
    else if (field.typeRef.required) throw Error('Enter a value for '+field.name+'.');
  }
  return values;
}
