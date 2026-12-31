import { build } from 'esbuild';
import { readFile, writeFile, copyFile, mkdir, readdir } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
import pkg from './package.json' with { type: 'json' };
const {version} = pkg;

await mkdir('app', { recursive:true });
const text = name => readFile(name,'utf8');
const [html, styles, settings, bundle, svg] = await Promise.all([
  '../index.html','../style.css','../../common/settings.css','../bundle.js','pages.svg'
].map(text));
// One shell on disk. Markdown is intentionally absent from the first paint.
const template = html
  .replace(/<link rel="(?:stylesheet|modulepreload)"[^>]+>\s*/g, '')
  .replace('<title>', '<meta name="pages-version" content="'+ version +'"><title>')
  .replace(/<script type="module"[^>]+><\/script>/, () =>
    '<style nonce="__EDITOR_NONCE__">'+styles+'\n'+settings+'</style>'+
    '<script type="module" nonce="__EDITOR_NONCE__">'+bundle.replaceAll(/<\/script/gi,'<\\/script')+'</script>');
if (!template.includes('pages-ready') || template.includes('src="/pages/'))
  throw Error('Expected the bundled Pages entry.');
await writeFile('app/index.html',template);
for(const file of ['editor.js','licenses.txt']) await copyFile('../../common/'+file,'app/'+file);
await build({entryPoints:['main.cjs','shell.mjs'],outdir:'app',entryNames:'[name]',
  outExtension:{'.js':'.cjs'},format:'cjs',platform:'node',target:'node24',bundle:true,
  external:['electron','./shell.cjs'], legalComments:'inline'});

const sizes=[16,24,32,48,64,128,256];
const header=Buffer.alloc(6+16*sizes.length);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
let offset=header.length;
const images=sizes.map((size,i)=>{
  const image=new Resvg(svg,{fitTo:{mode:'width',value:size}}).render().asPng();
  const pos=6+i*16;
  header[pos]=header[pos+1]=size%256;
  header.writeUInt16LE(1,pos+4);
  header.writeUInt16LE(32,pos+6);
  header.writeUInt32LE(image.length,pos+8);
  header.writeUInt32LE(offset,pos+12);
  offset+=image.length;
  return image;
});
await writeFile('app/pages.ico',Buffer.concat([header,...images]));
const files=['editor.js','index.html','licenses.txt','main.cjs','pages.ico','shell.cjs'];
if ((await readdir('app')).sort().join() !== files.join()) throw Error('Unexpected files in app.');
