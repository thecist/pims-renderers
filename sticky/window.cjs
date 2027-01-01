const { app, BrowserWindow, dialog, session, nativeTheme } = require('electron');
const { existsSync, readFileSync, mkdtempSync } = require('node:fs');
const { join } = require('node:path');
const { parseEnv } = require('node:util');
const check = process.argv.includes('--check-window');
const origin = 'http://127.0.0.1:4197';
const profile = check
  ? mkdtempSync(join(app.getPath('temp'), 'pims-window-'))
  : join(app.getPath('appData'), 'PIMS Sticky 3');
app.setName('PIMS Sticky');
app.setPath('userData', profile);
app.setAppUserModelId('dev.thecist.pims.sticky');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win, server;
  app.on('second-instance', () => {
    if (win) {
      win.restore();
      win.show();
      win.focus();
    }
  });
  app.on('window-all-closed', () => {
    server?.close();
    app.quit();
  });
  app
    .whenReady()
    .then(async () => {
      const { loginConfig, createServer } = await import('../table/server.js');
      const path = join(__dirname, '../.env.cognito');
      const config = await loginConfig(
        existsSync(path)
          ? { ...parseEnv(readFileSync(path, 'utf8')), PIMS_USE_REGISTERED_LOGOUT: '4174' }
          : process.env
      );
      server = createServer(config, JSON.parse(process.env.PIMS_RENDERER_EDITORS || '[]'),
        JSON.parse(process.env.PIMS_RENDERER_OPERATIONS || '[]'));
      await new Promise((resolve, reject) =>
        server.once('error', reject).listen(check ? 0 : 4197, '127.0.0.1', resolve)
      );
      const base = check ? 'http://127.0.0.1:' + server.address().port : origin;
      const entry = base + '/sticky/';
      session.defaultSession.setPermissionRequestHandler((_wc, _p, respond) => respond(false));
      win = new BrowserWindow({
        width: 430,
        height: 540,
        minWidth: 285,
        minHeight: 260,
        frame: false,
        show: false,
        title: 'PIMS Sticky',
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#292824' : '#fff3b3',
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
      });
      win.setMenuBarVisibility(false);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      function navigation(e, url) {
        const target = new URL(url);
        if (target.href === config?.logout) {
          e.preventDefault();
          win.loadURL(entry);
          return;
        }
        if (target.origin !== base && target.origin !== config?.domain) e.preventDefault();
      }
      win.webContents.on('will-navigate', navigation);
      win.webContents.on('will-redirect', navigation);
      win.webContents.on('will-prevent-unload', (e) => {
        if (
          dialog.showMessageBoxSync(win, {
            type: 'warning',
            buttons: ['Keep writing', 'Close anyway'],
            defaultId: 0,
            cancelId: 0,
            message: 'There are unsent changes. Close without saving?'
          }) === 1
        )
          e.preventDefault();
      });
      win.webContents.on('before-input-event', (event, key) => {
        if (
          key.type === 'keyDown' &&
          key.key === 'Escape' &&
          new URL(win.webContents.getURL()).origin !== base
        ) {
          event.preventDefault();
          win.loadURL(entry);
        }
      });
      if (!check) win.once('ready-to-show', () => win.show());
      await win.loadURL(entry);
      if (check) {
        const ready = await win.webContents.executeJavaScript(
          "!!document.getElementById('new-note').onclick && performance.getEntriesByName('pims-list-ready')[0].startTime"
        );
        if (!ready) throw Error('List startup failed');
        console.log('Native Sticky ready in ' + Math.round(ready) + ' ms of document navigation.');
        win.close();
      }
    })
    .catch((e) => {
      if (check) console.error(e.message);
      else dialog.showErrorBox('PIMS Sticky', 'Could not open the local app. ' + e.message);
      app.exit(1);
    });
}
