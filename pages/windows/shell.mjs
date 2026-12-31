import { app, BrowserWindow, dialog, nativeTheme, session, shell } from 'electron';
import { join } from 'node:path';
import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { appOrigin, connectionFields, desktopRouter, installerURL, navigation, publicSettings, releaseURL } from './routes.mjs';
import { operationPins } from '../../common/editors.js';

export async function openPages({hidden=false}={}) {
  const profile=app.getPath('userData');
  const file=join(profile,'connection.env');
  const entry=appOrigin+'/pages/';
  const ses=session.defaultSession;
  let config, choosing;
  const win=new BrowserWindow({
    title:'PIMS Pages', width:1160,height:805,minWidth:440,minHeight:450,show:false,
    backgroundColor:nativeTheme.shouldUseDarkColors?'#191a1c':'#ffffff',
    icon:join(__dirname,'pages.ico'),
    webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,
      devTools:!app.isPackaged,webviewTag:false,spellcheck:false,backgroundThrottling:true}
  });
  win.removeMenu();
  const wc=win.webContents;
  const atHome=()=>wc.getURL().split(/[?#]/)[0]===entry;
  async function choose() {
    if (!atHome()) return null;
    const {filePaths}=await dialog.showOpenDialog(win,{
      title:'Choose a trusted PIMS renderer connection file',properties:['openFile','showHiddenFiles']
    });
    if (!filePaths.length || !atHome()) return null;
    try {
      const info=await stat(filePaths[0]);
      if(!info.isFile() || info.size>32768) throw Error();
      const text=await readFile(filePaths[0],'utf8');
      const fields=connectionFields(text);
      const pins=operationPins(JSON.parse(fields.PIMS_RENDERER_OPERATIONS ?? '[]'));
      const review=pins.length ? '\n\nAlso trust these reviewed editing operations?\n'+
        pins.map(op=>op.id+'  '+op.digest).join('\n') : '';
      const url=new URL(fields.PIMS_COGNITO_HOST ?? fields.PIMS_AUTH_HOST);
      const authority=fields.PIMS_AUTH_SERVER || fields.PIMS_OIDC_ISSUER ||
        (fields.PIMS_COGNITO_PREFIX ? fields.PIMS_COGNITO_PREFIX+'.auth.'+
        fields.PIMS_COGNITO_POOL_ID.split('_')[0]+'.amazoncognito.com' : 'Discovery on this host');
      const answer=await dialog.showMessageBox(win,{type:'question',buttons:['Cancel','Use connection'],
        defaultId:0,cancelId:0,message:'Use these PIMS login settings?',
        detail:'Host  '+url.origin+'\nSign-in  '+authority+review+'\n\nOnly use a connection from a trusted operator. Device notes stay on this computer.'});
      if(answer.response!==1 || !atHome()) return null;
      const next=await publicSettings(text);
      await writeFile(file+'.tmp',next.source,{mode:0o600});
      await rename(file+'.tmp',file);
      config=next.config;
      return config;
    } catch {
      await dialog.showMessageBox(win,{type:'error',message:'Could not verify that connection.',
        detail:'Choose the public renderer configuration from your PIMS operator. Check your network if it uses discovery.'});
      return null;
    }
  }
  function selectFile() {
    choosing ??= choose().finally(()=>{choosing=null;});
    return choosing;
  }
  async function connection() {
    if (!atHome()) return null;
    if (config) return config;
    try { config=(await publicSettings(await readFile(file,'utf8'))).config; }
    catch(error) { if (error.code==='ENOENT') return selectFile(); throw error; }
    return config;
  }
  const route=desktopRouter({
    asset:name=>readFile(join(__dirname,name),'utf8'),connection,active:atHome,
    forward:request=>ses.fetch(request,{bypassCustomProtocolHandlers:true,redirect:'error',credentials:'omit'})
  });
  ses.protocol.handle('http',async request=>{
    try { return await route(request); }
    catch { return new Response(null,{status:502}); }
  });
  ses.setPermissionRequestHandler((_wc,_permission,respond)=>respond(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.on('will-download',(event,item,owner)=>{
    if(owner!==wc || !atHome() || !item.getURL().startsWith('blob:'+appOrigin+'/') ||
        !item.getFilename().toLowerCase().endsWith('.md')) event.preventDefault();
  });
  wc.setWindowOpenHandler(({url})=>{
    if (atHome()) {
      const target = url===appOrigin+'/installer'?installerURL:url===appOrigin+'/releases'?releaseURL:null;
      if(target) void shell.openExternal(target).catch(()=>dialog.showErrorBox('PIMS Pages','Unable to open GitHub.'));
      if(url===appOrigin+'/choose-connection') void selectFile();
    }
    return {action:'deny'};
  });
  function guard(event,url) {
    const action=navigation(url,config);
    if(action!=='allow') event.preventDefault();
    if(action==='return') void win.loadURL(entry);
  }
  wc.on('will-navigate',guard);
  wc.on('will-redirect',guard);
  wc.on('will-prevent-unload',event=>{
    const leave=dialog.showMessageBoxSync(win,{
      type:'warning',buttons:['Keep writing','Leave anyway'],defaultId:0,cancelId:0,
      message:'Some changes have not been saved. Leave this page?'
    });
    if(leave===1) event.preventDefault();
  });
  wc.on('before-input-event',(event,key)=>{
    if(key.type==='keyDown' && key.key==='Escape' && !atHome()){
      event.preventDefault();
      void win.loadURL(entry);
    }
  });
  wc.on('did-fail-load',(_event,code,_description,url,main)=>{
    if(main && code!==-3 && url!==entry && !win.isDestroyed()) {
      void win.loadURL(entry);
      if(!hidden) void dialog.showMessageBox(win,{type:'warning',message:'Could not reach the sign-in service. You can keep writing on this device.'});
    }
  });
  if(!hidden) win.once('ready-to-show',()=>win.show());
  await win.loadURL(entry);
  return win;
}
