const { app, dialog } = require('electron');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');

app.setName('PIMS Pages');
app.setAppUserModelId('dev.thecist.pims.pages');
const profile=join(app.getPath('appData'),'PIMS Pages');
mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  let win;
  app.on('second-instance',()=>{
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.on('window-all-closed',()=>app.quit());
  app.whenReady().then(async()=>{
    win=await require('./shell.cjs').openPages();
  }).catch(()=>{
    dialog.showErrorBox('PIMS Pages','Pages could not start. Close Pages and try the installer again. Your notes are stored separately.');
    app.exit(1);
  });
}
