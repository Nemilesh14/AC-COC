'use strict';
// Runs Claude Code, Codex and Gemini CLIs as headless War Room agents.
// Each account is a separate config folder, so several accounts (or several instances of one account)
// can run side by side.
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const {spawn, execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');

const bundle = path.join(__dirname, '..', 'agents', 'node_modules');
const CLIS = {
  'claude-cli': {label: 'Claude Code', home: 'CLAUDE_CONFIG_DIR', models: ['default', 'opus', 'sonnet', 'haiku'], efforts: ['low', 'medium', 'high']},
  'codex-cli': {label: 'Codex', home: 'CODEX_HOME', models: ['default', 'gpt-5.5', 'gpt-5.5-codex', 'gpt-5-codex', 'gpt-5'], efforts: ['low', 'medium', 'high']},
  'gemini-cli': {label: 'Gemini CLI', home: 'GEMINI_CLI_HOME', models: ['default', 'gemini-3-pro-preview', 'gemini-2.5-pro', 'gemini-2.5-flash'], efforts: []}
};

function which(name) {
  // Windows uses where.exe (as in Studio); macOS and Linux use which (standalone app).
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  try { return execFileSync(finder, [name], {encoding: 'utf8', windowsHide: true}).split(/\r?\n/).find(Boolean) || null; } catch { return null; }
}
// On Windows, Codex's bin/codex.js starts codex.exe with a plain spawn, so every agent call opened a visible
// terminal window. Start the native codex.exe directly instead (hidden, like every other agent process) with the
// same environment codex.js would set. Looks in Studio's bundle, then next to a global npm install.
function codexNative(roots = [bundle], platform = process.platform, arch = process.arch) {
  if (platform !== 'win32') return null;
  const [pkg, triple] = arch === 'arm64' ? ['codex-win32-arm64', 'aarch64-pc-windows-msvc'] : ['codex-win32-x64', 'x86_64-pc-windows-msvc'];
  for (const root of roots) {
    for (const dir of [path.join(root, '@openai', pkg), path.join(root, '@openai', 'codex', 'node_modules', '@openai', pkg)]) {
      const exe = path.join(dir, 'vendor', triple, 'bin', 'codex.exe');
      if (fs.existsSync(exe)) return {exe, env: {CODEX_MANAGED_PACKAGE_ROOT: path.join(root, '@openai', 'codex'), CODEX_MANAGED_BY_NPM: '1'}};
    }
  }
  return null;
}

// Returns {file, args, env} for launching a CLI. Bundled CLIs run on Studio's own Node runtime.
function launcher(cli) {
  const node = {ELECTRON_RUN_AS_NODE: '1'};
  if (cli === 'codex-cli') {
    const globalCodex = process.platform === 'win32' ? which('codex') : null;
    const native = codexNative([bundle, ...(globalCodex ? [path.join(path.dirname(globalCodex), 'node_modules')] : [])]);
    if (native) return {file: native.exe, args: [], env: native.env, bundled: native.exe.startsWith(bundle)};
    const js = path.join(bundle, '@openai', 'codex', 'bin', 'codex.js');
    if (fs.existsSync(js)) return {file: process.execPath, args: [js], env: node, bundled: true};
    const found = which('codex');
    return found ? {file: found, args: [], env: {}, bundled: false} : null;
  }
  if (cli === 'gemini-cli') {
    const pkg = path.join(bundle, '@google', 'gemini-cli');
    const bin = (() => { try { const b = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).bin; return typeof b === 'string' ? b : b?.gemini; } catch { return null; } })();
    if (bin && fs.existsSync(path.join(pkg, bin))) return {file: process.execPath, args: [path.join(pkg, bin)], env: node, bundled: true};
    const found = which('gemini');
    return found ? {file: found, args: [], env: {}, bundled: false} : null;
  }
  if (cli === 'claude-cli') {
    const local = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    const found = fs.existsSync(local) ? local : which('claude');
    return found ? {file: found, args: [], env: {}, bundled: false} : null;
  }
  return null;
}

// Environment for an agent process: the user's environment minus any host Claude session variables.
function cleanEnv(base) {
  const env = {...base};
  for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_PREVIEW)/i.test(k)) delete env[k];
  return env;
}
function accountEnv(cli, account) {
  const env = {};
  if (!account?.dir) return env;
  fs.mkdirSync(account.dir, {recursive: true});
  env[CLIS[cli].home] = account.dir;
  return env;
}

function signedIn(cli, account) {
  const dir = account?.dir;
  const home = os.homedir();
  if (cli === 'claude-cli') return fs.existsSync(path.join(dir || path.join(home, '.claude'), '.credentials.json'));
  if (cli === 'codex-cli') return fs.existsSync(path.join(dir || path.join(home, '.codex'), 'auth.json'));
  if (cli === 'gemini-cli') return fs.existsSync(path.join(dir || home, '.gemini', 'oauth_creds.json')) || fs.existsSync(path.join(dir || home, '.gemini', 'google_accounts.json'));
  return false;
}

function loginCommand(cli) {
  return {'claude-cli': ['auth', 'login'], 'codex-cli': ['login'], 'gemini-cli': []}[cli];
}

function kill(child) {
  if (!child.pid || child.exitCode != null) return;
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'}); } catch { child.kill(); }
}

async function run({cli, model, effort, account, prompt, images = [], signal, timeoutMs = 10 * 60_000}) {
  const launch = launcher(cli);
  if (!launch) throw Error(CLIS[cli].label + ' is not installed. ' + (cli === 'claude-cli' ? 'Install Claude Code from claude.com/code.' : 'Reinstall Studio to restore the bundled CLI.'));
  if (!signedIn(cli, account)) throw Error((account?.label || CLIS[cli].label) + ' is not signed in. Open War Room team → Accounts and choose Sign in.');
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'warroom-agent-'));
  try {
    const files = [];
    for (const [i, img] of images.entries()) {
      const file = path.join(work, 'image-' + (i + 1) + (img.mime === 'image/png' ? '.png' : '.jpg'));
      await fsp.writeFile(file, Buffer.from(img.data, 'base64'));
      files.push(file);
    }
    const m = model && model !== 'default' ? model : null;
    let args = [...launch.args], stdin = prompt, outFile = null;
    if (cli === 'claude-cli') {
      args.push('-p', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config',
        '--disallowedTools', 'Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task');
      if (files.length) { args.push('--allowedTools', 'Read', '--add-dir', work); stdin = 'Screenshots to read with the Read tool: ' + files.join(', ') + '\n\n' + prompt; }
      if (m) args.push('--model', m);
      if (effort) args.push('--effort', effort);
    } else if (cli === 'codex-cli') {
      outFile = path.join(work, 'answer.txt');
      // Read-only agent: never pause for approvals (a headless run cannot answer them) and keep no session.
      args.push('exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '-c', 'approval_policy="never"', '--output-last-message', outFile);
      if (m) args.push('-m', m);
      if (effort) args.push('-c', 'model_reasoning_effort="' + effort + '"');
      for (const f of files) args.push('-i', f);
      args.push('-');
    } else if (cli === 'gemini-cli') {
      args.push('--output-format', 'json');
      if (m) args.push('-m', m);
      args.push('-p', files.length ? 'Read these screenshots: ' + files.map(f => '@' + path.basename(f)).join(' ') + '. Then follow the instructions on stdin.' : 'Follow the instructions on stdin.');
    }
    const env = {...cleanEnv(process.env), ...launch.env, ...accountEnv(cli, account), NO_COLOR: '1'};
    if (!launch.env.ELECTRON_RUN_AS_NODE) delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(launch.file, args, {cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
    let out = '', err = '';
    child.stdout.setEncoding('utf8').on('data', d => { out += d; if (out.length > 8e6) out = out.slice(-4e6); });
    child.stderr.setEncoding('utf8').on('data', d => { err += d; if (err.length > 2e5) err = err.slice(-1e5); });
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
    const stop = () => kill(child);
    signal?.addEventListener('abort', stop, {once: true});
    const timer = setTimeout(stop, timeoutMs);
    const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); }).finally(() => {
      clearTimeout(timer); signal?.removeEventListener('abort', stop);
    });
    signal?.throwIfAborted();
    let text = '', usage = {input: Math.ceil(prompt.length / 3.5), output: 0};
    if (cli === 'claude-cli') {
      const data = (() => { try { return JSON.parse(out.trim().split(/\r?\n/).filter(Boolean).at(-1)); } catch { return null; } })();
      if (!data) throw Error('Claude Code failed (exit ' + code + '): ' + (err || out).trim().slice(-400));
      if (data.is_error) throw Error('Claude Code: ' + String(data.result || data.subtype).slice(0, 400));
      text = String(data.result || '');
      if (data.usage) usage = {input: (data.usage.input_tokens || 0) + (data.usage.cache_read_input_tokens || 0) + (data.usage.cache_creation_input_tokens || 0), output: data.usage.output_tokens || 0};
    } else if (cli === 'codex-cli') {
      for (const line of out.split(/\r?\n/)) {
        try { const e = JSON.parse(line); if (e.type === 'turn.completed' && e.usage) usage = {input: e.usage.input_tokens || 0, output: e.usage.output_tokens || 0}; if (e.type === 'error' || e.type === 'turn.failed') err += '\n' + (e.message || e.error?.message || ''); } catch {}
      }
      text = fs.existsSync(outFile) ? await fsp.readFile(outFile, 'utf8') : '';
      if (!text.trim()) throw Error('Codex failed (exit ' + code + '): ' + err.trim().slice(-400));
    } else {
      const data = (() => { try { return JSON.parse(out.slice(out.indexOf('{'))); } catch { return null; } })();
      if (!data || data.error) throw Error('Gemini CLI failed (exit ' + code + '): ' + String(data?.error?.message || err || out).trim().slice(-400));
      text = String(data.response || '');
      const models = data.stats?.models ? Object.values(data.stats.models) : [];
      const tokens = models.reduce((t, x) => ({input: t.input + (x.tokens?.prompt || 0), output: t.output + (x.tokens?.candidates || 0)}), {input: 0, output: 0});
      if (tokens.input) usage = tokens;
    }
    if (code !== 0 && !text.trim()) throw Error(CLIS[cli].label + ' exited with code ' + code + ': ' + err.trim().slice(-400));
    return {text, usage};
  } finally {
    fsp.rm(work, {recursive: true, force: true}).catch(() => {});
  }
}

function status(accounts = []) {
  return Object.entries(CLIS).map(([cli, info]) => {
    const launch = launcher(cli);
    return {cli, label: info.label, installed: !!launch, bundled: !!launch?.bundled, models: info.models, efforts: info.efforts,
      accounts: accounts.filter(a => a.cli === cli).map(a => ({...a, signedIn: signedIn(cli, a)}))};
  });
}

// Every account Studio knows: the default "This PC login" per CLI plus the accounts added under War Room team.
function allAccounts(saved = []) {
  const pc = Object.keys(CLIS).filter(cli => !saved.some(a => a.id === 'pc-' + cli)).map(cli => ({id: 'pc-' + cli, cli, label: 'This PC login', dir: null, maxInstances: 2}));
  return [...pc, ...saved];
}

// Picks the account a CLI seat runs on and explains exactly what is missing. No API key is involved.
function seatAccount(cli, accountId, saved = []) {
  const info = CLIS[cli];
  if (!info) return null;
  const all = allAccounts(saved).filter(a => a.cli === cli);
  const account = accountId ? all.find(a => a.id === accountId) : all.find(a => signedIn(cli, a)) || all[0];
  if (!account) throw Error('The ' + info.label + ' account for this seat no longer exists. Pick another in War Room team → Accounts.');
  if (!launcher(cli)) throw Error(info.label + ' is not installed. ' + (cli === 'claude-cli' ? 'Install Claude Code from claude.com/code.' : 'Reinstall Studio to restore the bundled CLI.'));
  if (!signedIn(cli, account)) throw Error(info.label + ' (' + account.label + ') is not signed in. Open War Room team → Accounts and choose Sign in.');
  return account;
}

module.exports = {CLIS, run, status, launcher, accountEnv, cleanEnv, loginCommand, signedIn, allAccounts, seatAccount, codexNative};
