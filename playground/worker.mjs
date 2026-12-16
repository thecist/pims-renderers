// Bundled as a dedicated worker. No guest JavaScript runs in the DOM.
function wrap(factory) {
  const mod = { exports: {} };
  factory(mod, mod.exports, name => {
    if (name !== '@jitl/quickjs-ffi-types') throw new Error('Unknown engine dependency.');
    return ffiTypes;
  });
  return mod.exports;
}

const Buffer = { byteLength: text => new TextEncoder().encode(text).length };
const posix = {
  dirname: path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.',
  join(base, name) {
    const parts = [];
    for (const part of (base + '/' + name).split('/')) {
      if (part === '.' || !part) continue;
      if (part === '..') {
        if (!parts.length) throw new Error('Import left this package.');
        parts.pop();
      } else parts.push(part);
    }
    return parts.join('/') + (name.endsWith('/') ? '/' : '');
  }
};
const wasmBinary = Uint8Array.from(atob(snapshot.binary), c => c.charCodeAt(0));
const wasm = {
  type: 'sync',
  importFFI: async () => QuickJSFFI,
  importModuleLoader: async () => () => QuickJSRaw({ wasmBinary, locateFile: file => file })
};
const byHash = new Map(snapshot.sources);
const catalog = new Map(snapshot.releases.map(({ pin, entry, modules }) => [
  pin.id + '@' + pin.version, {
    pin, entry, modules: new Map(modules.map(([file, hash]) => [file, byHash.get(hash)]))
  }
]));
const binaryHash = new Uint8Array(await crypto.subtle.digest('SHA-256', wasmBinary));
if (snapshot.engineDigest !== 'sha256:' + Array.from(binaryHash, b => b.toString(16).padStart(2, '0')).join('')) {
  throw Error('Engine mismatch.');
}
const engine = createDriver(await newQuickJSWASMModuleFromVariant(wasm), snapshot.engineDigest,
  { posix, Buffer, DefaultIntrinsics, Scope });
const { operations } = engine;
for (const { entry, modules } of catalog.values()) engine.run(modules, entry, 'inspect', []);
// Experimental adapters are deliberately outside the signed package catalog.
const adapters=new Map();
function sandboxFor(pin) {
  const kind=pin.simulation;
  if (!['duration','tags','diagram'].includes(kind)) throw Error('Unknown experiment.');
  const release=kind==='diagram'?null:catalog.get(pin.id+'@'+pin.version);
  if (kind!=='diagram' && (!release || !Object.keys(release.pin).every(k=>release.pin[k]===pin[k])))
    throw Error('Missing experimental dependency.');
  const key=kind+'@'+(release?.pin.manifestDigest??'local');
  if (!adapters.has(key)) {
    const modules=new Map(release?.modules);
    const original=release?'import original from '+JSON.stringify(release.entry)+';':'const original = null;';
    const entry='__pims_collaboration_experiment.mjs';
    if (modules.has(entry)) throw Error('Reserved experimental entry.');
    modules.set(entry,original+'\n'+snapshot.simulations+'\nexport default simulationType('+JSON.stringify(kind)+', original);');
    adapters.set(key,{modules,entry:'./'+entry});
  }
  return adapters.get(key);
}
self.onmessage = ({ data: { request, pin, method, args } }) => {
  try {
    const found = pin.simulation ? sandboxFor(pin) : catalog.get(pin.id + '@' + pin.version);
    if (!found || (!pin.simulation && !Object.keys(found.pin).every(key => found.pin[key] === pin[key]))) {
      throw Error('The exact release is missing.');
    }
    if (!operations.includes(method) || !Array.isArray(args)) throw Error('Unknown operation.');
    const value = engine.run(found.modules, found.entry, method, args);
    if (method === 'validate' && typeof value !== 'boolean') throw Error('Expected a boolean.');
    self.postMessage({ request, value });
  } catch (error) {
    self.postMessage({ request, error: error.message });
  }
};
self.postMessage({ ready: true });
