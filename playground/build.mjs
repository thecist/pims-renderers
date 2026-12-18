import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';

const { values } = parseArgs({ options: Object.fromEntries(
  ['host', 'types', 'fingerprint', 'out', 'duration', 'tag-set'].map(key => [key, { type: 'string' }])
) });
if (!values.host || !values.fingerprint) {
  throw new Error('Usage: node build.mjs --host PATH --fingerprint sha256:… [--types DIR] [--out FILE.html]');
}
const root = resolve(values.host);
const dir = resolve(values.types ?? join(root, '.pims/types'));
const project = dirname(fileURLToPath(import.meta.url));
const out = resolve(values.out ?? join(project, '../PIMS-Type-Playground.html'));
if (!out.endsWith('.html')) throw new Error('Choose an .html file.');
const fromProject = createRequire(import.meta.url);
const tooling = await import(pathToFileURL(join(root, 'host/types/tooling.js')));
if (tooling.version !== 1) throw new Error('Expected host type tooling API 1.');
const { receipt, releases, sources } = await tooling.snapshot(dir, values.fingerprint);
if (!receipt.packages.length) throw new Error('Install at least one release first.');
if (receipt.packages.some(p => p.apiVersion !== '2.0.0')) throw Error('Only type API 2.0.0 is supported.');
// Select example controls from an explicit, verified digest. Names alone never select a package.
const examples = {};
for (const name of ['duration', 'tag-set']) {
  const digest = values[name];
  if (!digest) continue;
  const selected = receipt.packages.find(p => p.manifestDigest === digest && p.name === name);
  if (!selected) throw Error('Expected a verified manifest digest for ' + name);
  examples[digest] = name;
}
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const local = file => read(join(project, file));
const variant = '@jitl/quickjs-wasmfile-release-sync';
const wasm = readFileSync(fromProject.resolve(variant + '/wasm'));
if ('sha256:' + createHash('sha256').update(wasm).digest('hex') !== receipt.engineDigest) throw new Error('Engine changed since verification.');
const wrapperPath = dirname(fromProject.resolve(variant));
// Embed the portable guest driver exposed by the trusted local adapter.
const driver = 'const createDriver = ' + tooling.createDriver.toString() + ';';
const cjs = name => 'wrap(function(module, exports, require) {\n' +
  read(fromProject.resolve(name)).replace(/^\/\/# sourceMappingURL=.*/gm, '') + '\n})';
const engineSource = [
  read(join(wrapperPath, 'emscripten-module.browser.mjs'))
    .replace('export default QuickJSRaw;', '').replaceAll('import.meta.url', 'self.location.href'),
  'const ffiTypes = ' + cjs('@jitl/quickjs-ffi-types') + ';',
  'const { DefaultIntrinsics, Scope, newQuickJSWASMModuleFromVariant } = ' + cjs('quickjs-emscripten-core') + ';',
  'const { QuickJSFFI } = ' + cjs(variant + '/ffi') + ';',
  driver, local('worker.mjs')
].join('\n');
const payload = { engineDigest: receipt.engineDigest, binary: wasm.toString('base64'), releases, sources,
  simulations: local('simulation-types.mjs') };
// Classic blob workers work from file:// where a module worker may be blocked.
const worker = "'use strict';\n(async () => {\nconst snapshot = " + JSON.stringify(payload) +
  ';\n' + engineSource + '\n})().catch(e => { throw e; });';
const toBase64 = data => Buffer.from(data).toString('base64');
const js = ['bindings.mjs', 'examples.mjs', 'icons.mjs', 'runner.mjs', 'simulation.mjs', 'scenarios.mjs', 'lab.mjs', 'app.mjs'].map(f => local(f)).join('\n');
if (/<\/script/i.test(js)) throw new Error('Invalid embedded script.');
const hash = createHash('sha256').update(js).digest('base64');
const parts = {
  HASH: hash,
  STYLE: local('app.css')+'\n'+local('lab.css'),
  LICENSE: read(join(wrapperPath, '../LICENSE')).replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
  WORKER: toBase64(worker),
  RECEIPT: toBase64(JSON.stringify({ ...receipt, examples })),
  SCRIPT: js
};
const html = local('shell.html').replace(/@@([A-Z]+)@@/g, (_, key) => parts[key]);
writeFileSync(out, html);
console.log('Exported ' + releases.length + ' verified releases to ' + out + '\n' + receipt.fingerprint);
