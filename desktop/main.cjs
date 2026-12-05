'use strict';
const { app, BrowserWindow, Menu, ipcMain, dialog, shell, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { attach } = require('../runtime/home.cjs');
const { nativeImage } = require('electron');
const { liveCoach, screenshot } = require('../runtime/usb-live.cjs');
const agents = require('../runtime/agents');
const coc = require('../runtime/coc');
const { splitSeat } = require('../runtime/providers');
const warDefaults = require('../runtime/warroom').defaults;

app.setName('AC Council Studio');
const profile = path.resolve(path.dirname(process.execPath), 'data/user-data');
app.setPath('userData', path.join(profile, 'CouncilDesktop'));
const storage = path.join(profile, 'User/globalStorage/ac-council.ac-workspace');
fs.mkdirSync(storage, { recursive: true });
const prefsFile = path.join(storage, 'desktop.json');
let prefs = {};
try { if (fs.existsSync(prefsFile)) prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8')); }
catch { fs.copyFileSync(prefsFile, prefsFile + '.corrupt-' + Date.now()); }
if (!prefs['council.settings']) {
  const legacyPath = path.join(profile, 'User/globalStorage/state.vscdb');
  if (fs.existsSync(legacyPath)) try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(legacyPath, { readOnly: true });
    try {
      const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get('ac-council.ac-workspace');
      if (row) prefs['council.settings'] = JSON.parse(Buffer.from(row.value).toString())['council.settings'];
    } finally { db.close(); }
  } catch {}
}
function persist(key, value) {
  const next = { ...prefs, [key]: value };
  fs.writeFileSync(prefsFile + '.tmp', JSON.stringify(next), { mode: 0o600 });
  fs.renameSync(prefsFile + '.tmp', prefsFile);
  Object.assign(prefs, next);
}
function directory(candidate) {
  if (!candidate || candidate.startsWith('-')) return;
  try { if (fs.statSync(candidate).isDirectory()) return fs.realpathSync.native(candidate); } catch {}
}
function requestedFolder(args, cwd) {
  return args.slice(1).filter(arg => !arg.startsWith('-')).map(arg => directory(path.resolve(cwd,arg))).find(Boolean);
}
let folder = requestedFolder(process.argv, process.cwd()) || directory(prefs.folder);
const workspace = {
  get workspaceFolders() { return folder ? [{ uri: { fsPath: folder } }] : []; },
  get isTrusted() { return !!folder && (prefs.trusted || []).includes(folder); },
  openTextDocument: async doc => doc
};
let win, receive;
const subscriptions = [];
const pending = new Map();
function post(message) { if (win && !win.isDestroyed()) win.webContents.send('council:event', message); }
const live = liveCoach({
  post,
  keyFor(provider) {
    const encrypted = prefs['council.' + provider];
    return encrypted && safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  },
  // "tactician" means the same model and account as the War Room Tactician. CLI seats use their signed-in account, not an API key.
  resolveSeat(value) {
    const seat = value === 'tactician' ? (prefs['warroom.settings']?.seats?.tactician || warDefaults.seats.tactician) : value;
    let parsed;
    try { parsed = splitSeat(seat); } catch { return { seat }; }
    if (!agents.CLIS[parsed.provider]) return { seat };
    const account = agents.seatAccount(parsed.provider, parsed.account, prefs['warroom.accounts'] || []);
    return { seat: parsed.provider + '/' + parsed.model + '#' + account.id, account };
  },
  // "team": the War Room Tactician and Critics, each on the model and account chosen under War Room team.
  teamSettings: () => { const c = prefs['warroom.settings'] || {}; return {...warDefaults, ...c, seats: {...warDefaults.seats, ...c.seats}}; },
  async fetchWar(clanTag, signal) {
    const encrypted = prefs['council.coc'];
    const token = encrypted && safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
    return coc.summarizeWar(await coc.fetchCurrentWar(clanTag, token, signal));
  },
  async capture(signal) {
    let image = nativeImage.createFromBuffer(await screenshot(signal));
    if (image.isEmpty()) throw Error('Unable to decode the USB screen capture.');
    const {width, height} = image.getSize();
    if (Math.max(width, height) > 1440) image = image.resize(width >= height ? {width:1440} : {height:1440});
    return {mime:'image/jpeg', data:image.toJPEG(75).toString('base64')};
  }
});
function prompt(options) {
  const id = randomUUID();
  return new Promise(resolve => {
    pending.set(id, resolve);
    post({ type: 'desktopPrompt', id, ...options });
  });
}
function state() { post({ type: 'state', folders: folder ? [folder] : [], workspaceTrusted: !folder || workspace.isTrusted }); }
let queue = Promise.resolve();
function enqueue(operation) {
  queue = queue.then(operation).catch(err => post({ type: 'councilError', text: err.message }));
}
async function openDirectory(target) {
  folder = target;
  persist('folder', folder);
  state();
  await receive({ type: 'council', action: 'ready' });
}
const host = { workspace, window: {
  async showInputBox({ title, value, password, validateInput }) {
    let error;
    do {
      value = await prompt({ kind: 'input', title, value, password, error });
      if (value == null) return;
      error = validateInput?.(value);
    } while (error);
    return value;
  },
  showQuickPick: (items, options) => prompt({ kind: 'pick', items, ...options }),
  async showWarningMessage(title, options, accept) {
    const result = await dialog.showMessageBox(win, { type: 'question', message: title, buttons: ['Cancel', accept], cancelId: 0, defaultId: 0 });
    if (result.response === 1) return accept;
  },
  showTextDocument: doc => post({ type: 'desktopReport', content: doc.content })
}};
async function handle(message) {
  if (message.type === 'council') {
    if (message.action === 'ready') state();
    return receive(message);
  }
  if (message.type !== 'action') return;
  switch (message.action) {
    case 'openFolder': {
      const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
      if (result.canceled) return;
      return openDirectory(directory(result.filePaths[0]));
    }
    case 'manageTrust':
      if (!folder || !await host.window.showWarningMessage('Allow Council to run project tasks in ' + folder + '?', {}, 'Trust project')) return;
      persist('trusted', [...new Set([...(prefs.trusted || []), folder])]);
      break;
    case 'explorer':
      if (!folder) return handle({ type: 'action', action: 'openFolder' });
      const error = await shell.openPath(folder);
      if (error) throw Error(error);
      return;
    case 'terminal':
      if (!workspace.isTrusted) throw Error('Trust this project in Council settings before opening a terminal.');
      const terminal = spawn(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NoExit'], { cwd: folder, detached: true, stdio: 'ignore' });
      terminal.on('error', err => post({ type: 'councilError', text: err.message }));
      terminal.unref();
      return;
    default: return;
  }
  state();
  await receive({ type: 'council', action: 'ready' });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_, args, cwd) => {
    const target = requestedFolder(args,cwd);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (target && target !== folder) enqueue(() => openDirectory(target));
    } else if (target) folder = target;
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const supportsAcrylic = process.platform === 'win32' && Number(require('node:os').release().split('.')[2]) >= 22621;
    win = new BrowserWindow({
      width: 1320, height: 860, minWidth: 540, minHeight: 400, show: false,
      title: 'AC Council Studio', titleBarStyle: 'hidden',
      backgroundMaterial: supportsAcrylic ? 'acrylic' : 'none',
      backgroundColor: supportsAcrylic ? '#00000000' : '#101815',
      titleBarOverlay: { color: '#15201b', symbolColor: '#f3ecda', height: 44 },
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('render-process-gone', () => live.stop());
    win.webContents.on('did-start-loading', () => live.stop());
    win.on('closed', () => live.stop());
    attach(host, {
      globalStorageUri: { fsPath: storage }, subscriptions,
      globalState: { get: (k, fallback) => prefs[k] ?? fallback, update: persist },
      workspaceState: { get: k => prefs[JSON.stringify([folder,k])], update: (k,v) => persist(JSON.stringify([folder,k]),v) },
      secrets: {
        get: k => prefs[k] ? safeStorage.decryptString(Buffer.from(prefs[k], 'base64')) : undefined,
        store: (k,v) => persist(k, safeStorage.encryptString(v).toString('base64'))
      }
    }, { onDidDispose: () => {}, webview: { postMessage: post, onDidReceiveMessage: fn => { receive = fn; } } });
    ipcMain.on('council:action', (event,m) => {
      if (event.senderFrame !== win.webContents.mainFrame || !m) return;
      if (m.type === 'usbLive') {
        try {
          if (m.action === 'start') live.start(m);
          if (m.action === 'ask') live.question(m.question);
          if (m.action === 'stop') live.stop();
        } catch (e) { live.stop(e.message); }
        return;
      }
      enqueue(() => handle(m));
    });
    ipcMain.on('council:reply', (event,id,value) => {
      if (event.senderFrame !== win.webContents.mainFrame) return;
      pending.get(id)?.(value);
      pending.delete(id);
    });
    win.once('ready-to-show', () => { win.maximize(); win.show(); });
    win.loadFile(path.join(__dirname,'index.html'));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => subscriptions.forEach(item => item.dispose()));
}
