import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
const out=await build({entryPoints:['examples/field-lab.js'],bundle:true,write:false,minify:true,
  format:'iife',platform:'browser',target:'es2022',legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'}});
const js=out.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const html=await readFile('examples/field-lab.html','utf8');
const notices=(await readFile('common/licenses.txt','utf8')).replaceAll('&','&amp;').replaceAll('<','&lt;');
await writeFile(process.argv[2]??'PIMS-Field-Lab.html',
  html.replace('__HASH__',createHash('sha256').update(js).digest('base64'))
    .replace('__LICENSES__',()=>notices).replace('__APP__',()=>js));
