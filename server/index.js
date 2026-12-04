#!/usr/bin/env node
'use strict';
// Standalone AC War Room: the same engine, controller and UI as AC Council Studio, in your browser.
//   npm start            (or node server/index.js)   then open the printed address
//   --port 4173  --no-open  --no-demo  --data <folder>
// Keys come from the environment or a .env file (see .env.example). With no keys it runs on local Ollama
// models, and the scripted demo runs are loaded so there is always something to inspect.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('AC War Room needs Node.js 22.13 or newer (24 recommended). You have ' + process.version + '. Get it from https://nodejs.org');
  process.exit(1);
}
// node:sqlite is stable enough for this app; keep its experimental notice out of the startup message.
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...rest) => /SQLite is an experimental/.test(String(warning)) ? undefined : emitWarning.call(process, warning, ...rest);
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const root = path.join(__dirname, '..');

// ---------- options, .env and storage ----------
const args = process.argv.slice(2);
const flag = name => args.includes('--' + name);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
loadEnv(path.join(root, '.env'));
const port = Number(option('port', process.env.PORT || 4173));
const dataDir = path.resolve(option('data', process.env.AC_DATA_DIR || path.join(root, 'data', 'standalone')));
fs.mkdirSync(dataDir, {recursive: true});
const prefsFile = path.join(dataDir, 'settings.json');
let prefs = {};
try { prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8')); } catch {}
function persist(key, value) {
  prefs[key] = value;
  fs.writeFileSync(prefsFile + '.tmp', JSON.stringify(prefs, null, 1));
  fs.renameSync(prefsFile + '.tmp', prefsFile);
}
// Keys stay in memory only: from the environment, or typed in Settings for this session.
const secrets = {
  'council.openai': process.env.OPENAI_API_KEY, 'council.anthropic': process.env.ANTHROPIC_API_KEY,
  'council.google': process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY, 'council.coc': process.env.COC_API_TOKEN
};
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

// ---------- events to the browser (Server-Sent Events) ----------
const clients = new Set();
function post(message) { const data = 'data: ' + JSON.stringify(message) + '\n\n'; for (const res of clients) res.write(data); }
const pending = new Map();
function prompt(options) {
  const id = crypto.randomUUID();
  return new Promise(resolve => { pending.set(id, resolve); post({type: 'desktopPrompt', id, ...options}); });
}

// ---------- the same host and storage the Studio window gives the controller ----------
const host = {
  workspace: {workspaceFolders: [], isTrusted: false, openTextDocument: async doc => doc},
  window: {
    async showInputBox({title, value, password, validateInput}) {
      let error;
      do {
        value = await prompt({kind: 'input', title, value, password, error});
        if (value == null) return;
        error = validateInput?.(value);
      } while (error);
      return value;
    },
    showQuickPick: (items, options) => prompt({kind: 'pick', items, ...options}),
    async showWarningMessage(title, options, accept) { return await prompt({kind: 'pick', title, items: [accept, 'Cancel']}) === accept ? accept : undefined; },
    showTextDocument: doc => post({type: 'desktopReport', content: doc.content})
  }
};
const subscriptions = [];
const context = {
  globalStorageUri: {fsPath: dataDir}, subscriptions,
  globalState: {get: (k, fallback) => prefs[k] ?? fallback, update: async (k, v) => persist(k, v)},
  workspaceState: {get: k => prefs['workspace:' + k], update: async (k, v) => persist('workspace:' + k, v)},
  secrets: {get: async k => secrets[k], store: async (k, v) => { secrets[k] = v; }}
};

// ---------- live war coaching (the Studio main process does this in desktop/main.cjs) ----------
const agents = require('../runtime/agents'), coc = require('../runtime/coc');
const {splitSeat} = require('../runtime/providers');
const {liveCoach, screenshot} = require('../runtime/usb-live.cjs');
const warDefaults = require('../runtime/warroom').defaults;
const live = liveCoach({
  post,
  keyFor: provider => secrets['council.' + provider],
  resolveSeat(value) {
    const seat = value === 'tactician' ? (prefs['warroom.settings']?.seats?.tactician || warDefaults.seats.tactician) : value;
    let parsed;
    try { parsed = splitSeat(seat); } catch { return {seat}; }
    if (!agents.CLIS[parsed.provider]) return {seat};
    const account = agents.seatAccount(parsed.provider, parsed.account, prefs['warroom.accounts'] || []);
    return {seat: parsed.provider + '/' + parsed.model + '#' + account.id, account};
  },
  fetchWar: async (clanTag, signal) => coc.summarizeWar(await coc.fetchCurrentWar(clanTag, secrets['council.coc'], signal)),
  capture: async signal => ({mime: 'image/png', data: (await screenshot(signal)).toString('base64')})
});

// ---------- the page: Studio's desktop window markup, served with the browser bridge ----------
const token = crypto.randomBytes(24).toString('hex');
function page() {
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  // Same assembly as integrate.py does for Studio's desktop window.
  let markup = read('ui/home.html').replace('{{COUNCIL_REVIEW}}', () => read('ui/review.html')).replace('{{COUNCIL_LANDSCAPE}}', () => read('ui/stronghold.svg'));
  markup = markup.split(/\r?\n/).filter(l => !l.includes('data-action="extensions"') && !l.includes('data-action="commands"')).join('\n');
  markup = markup.replace('title="Open project in the editor"', 'title="Open project folder"').replace('#cc-i-editor"', '#cc-i-folder"')
    .replace('title="Commands" aria-label="Commands"', 'title="Council settings" aria-label="Council settings"').replace('Restricted Mode · Manage workspace trust', 'Trust this project');
  const cut = markup.lastIndexOf('</section>');
  markup = markup.slice(0, cut) + '<dialog id="cc-desktop-dialog" aria-labelledby="cc-desktop-heading"><form method="dialog"><h2 id="cc-desktop-heading"></h2><div id="cc-desktop-fields"></div>' +
    '<p id="cc-desktop-error" role="status"></p><footer><button value="accept">Continue</button><button value="cancel">Close</button></footer></form></dialog>' + markup.slice(cut);
  return read('desktop/index.html').replace('{{COUNCIL}}', () => markup)
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'"><meta name="ac-token" content="${token}">`)
    .replace('<title>AC Council Studio</title>', '<title>AC War Room</title>')
    .replace(/(href|src)="\.\.\/ui\//g, '$1="/ui/').replace(/(href|src)="(live\.css|live\.js|window\.js)"/g, '$1="/desktop/$2"')
    .replace('<script src="/ui/review.js">', '<script src="/bridge.js"></script><script src="/ui/review.js">');
}
const types = {'.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.html': 'text/html', '.gif': 'image/gif'};
function serveFile(res, dir, name) {
  const file = path.join(root, dir, name);
  if (!file.startsWith(path.join(root, dir) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, {'Content-Type': (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store'});
  fs.createReadStream(file).pipe(res);
}
function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > 20e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// ---------- start ----------
(async () => {
  if (!flag('no-demo')) await seedDemoRuns().catch(e => console.warn('Could not load the scripted demo runs: ' + e.message));
  const {attach} = require('../runtime/home.cjs');
  let receive;
  attach(host, context, {onDidDispose: () => {}, webview: {postMessage: post, onDidReceiveMessage: fn => { receive = fn; }}});
  let queue = Promise.resolve();
  const handle = m => {
    if (m.type === 'usbLive') {
      try {
        if (m.action === 'start') live.start(m);
        if (m.action === 'ask') live.question(m.question);
        if (m.action === 'stop') live.stop();
      } catch (e) { live.stop(e.message); }
      return;
    }
    if (m.type === 'council') {
      if (m.action === 'ready') post({type: 'state', folders: [], workspaceTrusted: true});
      queue = queue.then(() => receive(m)).catch(e => post({type: 'councilError', text: e.message}));
      return;
    }
    if (m.type === 'action') post({type: 'councilInfo', text: 'Project folders and terminals are part of the Studio desktop app. The War Room works fully here.'});
  };
  const server = http.createServer(async (req, res) => {
    // Only this machine, only this page: check the Host header (DNS rebinding) and the per-start token.
    if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(req.headers.host || '')) { res.writeHead(403); return res.end(); }
    const url = new URL(req.url, 'http://localhost');
    const authorized = req.headers['x-ac-token'] === token || url.searchParams.get('token') === token;
    try {
      if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}); return res.end(page()); }
      if (req.method === 'GET' && url.pathname === '/bridge.js') return serveFile(res, 'server', 'bridge.js');
      if (req.method === 'GET' && url.pathname.startsWith('/ui/')) return serveFile(res, 'ui', url.pathname.slice(4));
      if (req.method === 'GET' && /^\/desktop\/(live\.css|live\.js|window\.js)$/.test(url.pathname)) return serveFile(res, 'desktop', url.pathname.slice(9));
      if (req.method === 'GET' && url.pathname === '/health') { res.writeHead(200, {'Content-Type': 'application/json'}); return res.end(JSON.stringify({ok: true})); }
      if (!authorized) { res.writeHead(403); return res.end('Reload the page.'); }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive'});
        res.write(': connected\n\n');
        clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25000);
        req.on('close', () => { clearInterval(ping); clients.delete(res); });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/message') { handle(await body(req)); res.writeHead(204); return res.end(); }
      if (req.method === 'POST' && url.pathname === '/api/reply') { const {id, value} = await body(req); pending.get(id)?.(value); pending.delete(id); res.writeHead(204); return res.end(); }
      res.writeHead(404); res.end();
    } catch (e) { res.writeHead(400); res.end(e.message); }
  });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? 'Port ' + port + ' is in use. Start with --port 4174 (or set PORT).' : e.message); process.exit(1); });
  server.listen(port, '127.0.0.1', async () => {
    const address = 'http://127.0.0.1:' + port + '/';
    console.log('\nAC War Room is running at ' + address);
    console.log('Data: ' + dataDir);
    console.log('Models: ' + await modelSummary());
    console.log('Press Ctrl+C to stop.\n');
    if (!flag('no-open') && !process.env.CI) openBrowser(address);
  });
  const stop = () => { live.stop(); subscriptions.forEach(s => s.dispose?.()); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})();

async function modelSummary() {
  const keys = ['openai', 'anthropic', 'google'].filter(p => secrets['council.' + p]);
  let ollama = false;
  try { ollama = (await fetch('http://127.0.0.1:11434/api/tags', {signal: AbortSignal.timeout(1500)})).ok; } catch {}
  const parts = [ollama ? 'Ollama is running (default team)' : 'Ollama not found (the default team needs it: https://ollama.com)'];
  parts.push(keys.length ? 'API keys: ' + keys.join(', ') : 'no API keys (optional, see .env.example)');
  parts.push(secrets['council.coc'] ? 'Clash of Clans API token set' : 'no Clash of Clans API token (optional)');
  return parts.join(' · ') + '. The scripted demo runs work without any of these.';
}
function openBrowser(url) {
  const [cmd, cmdArgs] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, cmdArgs, {stdio: 'ignore', detached: true}).on('error', () => {}).unref(); } catch {}
}

// The bundled scripted runs, replayed once through the real engine so a fresh install has a Battle and a Village run to open.
async function seedDemoRuns() {
  const {Council} = require('../runtime/council');
  const {replayRecording} = require('../runtime/recorder');
  const storage = path.join(dataDir, 'council');
  fs.mkdirSync(storage, {recursive: true});
  const council = new Council(storage, () => null);
  try {
    const have = council.db.prepare("SELECT COUNT(*) n FROM runs WHERE request LIKE '[Scripted demo]%'").get().n;
    if (have) return;
    const dir = path.join(root, 'demo', 'runs');
    let battleId = null;
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
      const rec = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const run = await replayRecording(council, rec, {delay: 0, requestPrefix: '[Scripted demo] ', keepMemory: true, extraConfig: {scripted: true, note: rec.note || ''}});
      if (rec.kind === 'battle') battleId = run.id;
      console.log('Loaded scripted demo run: ' + rec.label + ' (' + run.state + ')');
    }
    // First start opens on the scripted Battle run.
    if (battleId && !prefs['workspace:council.selection']) persist('workspace:council.selection', {repo: null, scope: ':battle:', id: battleId});
  } finally { council.db.close(); }
}
