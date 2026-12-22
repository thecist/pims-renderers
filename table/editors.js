// This renderer knows exactly these release builds. Only the renderer operator
// can add a separately reviewed build of one of the same two editors.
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

export function editableReleases(catalog, additional = []) {
  const pins = supported.concat(editorPins(additional));
  return catalog.flatMap(p => {
    if (p.apiVersion !== '2.0.0') return [];
    const match = pins.find(pin => matches(p,pin));
    return match ? [{ ...p, name: match.editor }] : [];
  });
}

export function releaseFor(field, releases) {
  return releases.find(item => matches(field?.typeRef?.pin,item));
}

export function editorFor(field, releases) {
  const ref = field?.typeRef;
  if (ref?.id === 'pims.text' && ref.version === '1.0.0' && Object.keys(ref).length === 2) return 'text';
  return releaseFor(field,releases)?.name ?? null;
}

// An optional unfamiliar column can be omitted. Creating a row that requires
// an unfamiliar value must wait for a renderer that understands that field.
export function rowValues(fields, inputs, existing, releases) {
  const values = {};
  for (const field of fields) {
    const editor = editorFor(field, releases);
    const input = inputs.get(field.id);
    if (!editor) {
      if (input || (!existing && field.typeRef?.required)) throw Error('Unsupported field is read-only.');
      continue;
    }
    if (editor === 'text') {
      if (input && (!existing || input.value !== (existing.values[field.id] ?? ''))) values[field.id] = input.value;
    } else if (!existing) {
      const value = input?.read();
      if (value !== undefined) values[field.id] = value;
      else if (field.typeRef.required) throw Error('Enter a value for '+field.name+'.');
    }
  }
  return values;
}
