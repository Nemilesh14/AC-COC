'use strict';
// Codex on Windows must run as its native codex.exe (hidden), not through bin/codex.js,
// which starts codex.exe in a visible terminal window on every agent call.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {codexNative} = require('../runtime/agents');

function fakeExe(root, ...parts) {
  const file = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, '');
  return file;
}

test('finds the bundled native codex.exe for x64 and arm64 Windows', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-'));
  const x64 = fakeExe(root, '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
  const arm = fakeExe(root, '@openai', 'codex-win32-arm64', 'vendor', 'aarch64-pc-windows-msvc', 'bin', 'codex.exe');
  const found = codexNative([root], 'win32', 'x64');
  assert.equal(found.exe, x64);
  assert.equal(found.env.CODEX_MANAGED_BY_NPM, '1');
  assert.equal(found.env.CODEX_MANAGED_PACKAGE_ROOT, path.join(root, '@openai', 'codex'));
  assert.equal(codexNative([root], 'win32', 'arm64').exe, arm);
});

test('finds codex.exe nested under a global npm install, and is a no-op off Windows', () => {
  const bundle = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-'));
  const global = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-'));
  const exe = fakeExe(global, '@openai', 'codex', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
  assert.equal(codexNative([bundle, global], 'win32', 'x64').exe, exe);
  assert.equal(codexNative([bundle], 'win32', 'x64'), null, 'falls back to codex.js when no binary is found');
  assert.equal(codexNative([global], 'linux', 'x64'), null);
  assert.equal(codexNative([global], 'darwin', 'arm64'), null);
});
