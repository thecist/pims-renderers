import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {publicLogin} from '../table/server.js';

const assets=new Map([
  ['/', ['index.html','text/html']], ['/style.css',['style.css','text/css']],
  ['/app.mjs',['app.mjs']], ['/session.mjs',['session.mjs']], ['/core.mjs',['core.mjs']],
  ['/cognito.js',['../table/cognito.js']],
  ['/common/cognito.js',['../common/cognito.js']],
  ['/common/oauth.js',['../common/oauth.js']]
]);
export function createExplorer(env) {
  const config=publicLogin(env);
  if(!config || config.host!=='http://127.0.0.1:8081')throw Error('Start with the local renderer’s public Cognito configuration for port 8081.');
  // Explorer uses Cognito PKCE directly. Only the separate renderer server
  // exposes the provider renewal service.
  delete config.renewal;
  config.logout='http://127.0.0.1:4174/';
  const csp="default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self' "+
    config.host+' '+config.domain+"; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
  return createServer(async(req,res)=>{
    const path=req.url.split('?')[0], file=assets.get(path);
    if(req.method!=='GET'||(!file && path!=='/auth.json'))return res.writeHead(404).end();
    try{
      const data=file?await readFile(new URL(file[0],import.meta.url)):JSON.stringify(config);
      res.writeHead(200,{
        'Content-Type':(file?(file[1]||'text/javascript'):'application/json')+'; charset=utf-8',
        'Content-Security-Policy':csp, 'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
        'Cross-Origin-Opener-Policy':'same-origin'
      });
      res.end(data);
    }catch{res.writeHead(404).end();}
  });
}
if(import.meta.main)createExplorer(process.env).listen(4198,process.env.EXPLORER_IN_CONTAINER==='1'?'0.0.0.0':'127.0.0.1');
