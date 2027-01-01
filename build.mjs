import { build } from 'esbuild';
import {readFile,writeFile,readdir} from 'node:fs/promises';
const options = {
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  external: ['/common/editor.js'],
  legalComments: 'inline'
};
const licensed = new Set();
for (const [entry, outfile] of [
  ['table/layout.js','table/layout.bundle.js'],
  ['common/markdown.js', 'common/editor.js'],
  ['pages/app.js', 'pages/bundle.js'],
  ['sticky/app.js', 'sticky/bundle.js']
]) {
  const result=await build({ ...options, entryPoints: [entry], outfile, metafile:true });
  if(entry==='common/markdown.js' || entry==='table/layout.js'){
    const packages=new Set(Object.keys(result.metafile.inputs).map(s=>s.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean));
    for(const dir of packages) licensed.add(dir);
    const unicode = (await readFile('common/graphemes.js','utf8')).match(/\/\*[\s\S]*?\*\//)?.[0];
    if (!unicode?.includes('UNICODE LICENSE V3')) throw Error('Missing Unicode notice.');
    const licenses=[unicode];
    for(const dir of licensed){
      const file=(await readdir(dir)).find(f=>/^licen[cs]e(\..+)?$/i.test(f));
      if (!file) throw Error('No license for '+dir);
      licenses.push(dir.slice(13)+'\n'+await readFile(dir+'/'+file,'utf8'));
    }
    await writeFile('common/licenses.txt',licenses.join('\n\n'));
  }
}
