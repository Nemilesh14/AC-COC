#!/usr/bin/env node
'use strict';
// One-command replay of recorded War Room runs: no phone, no model, no API key.
//   node demo/replay.js                 replays demo/runs/*.json, prints every decision, writes demo/out/war-room-replay.html
//   node demo/replay.js my-run.json     replays a recording made in Studio with WAR_ROOM_RECORD=<folder>
// The recordings hold only the agents' outputs. The engine, guardrails, objection ledger and scheduler run live here,
// so the printed decisions are what the current code does with those outputs.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.join(__dirname, '..');
const {Council} = require(path.join(root, 'runtime/council'));
const {WarRoom, roleTitle} = require(path.join(root, 'runtime/warroom'));
const {replayAsk} = require(path.join(root, 'runtime/recorder'));

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const files = args.filter(a => !a.startsWith('--'));
const runs = files.length ? files : fs.readdirSync(path.join(__dirname, 'runs')).filter(f => f.endsWith('.json')).sort().map(f => path.join(__dirname, 'runs', f));
const out = path.join(__dirname, 'out');

const c = process.stdout.isTTY ? {b: s => '\x1b[1m' + s + '\x1b[0m', g: s => '\x1b[32m' + s + '\x1b[0m', r: s => '\x1b[31m' + s + '\x1b[0m', y: s => '\x1b[33m' + s + '\x1b[0m', d: s => '\x1b[2m' + s + '\x1b[0m'}
  : {b: s => s, g: s => s, r: s => s, y: s => s, d: s => s};
const log = (...a) => { if (!quiet) console.log(...a); };

async function replay(file) {
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'war-replay-'));
  const council = new Council(dir, () => null);
  let id, completed = 0;
  const actions = [...(rec.actions || [])].sort((a, b) => a.afterCalls - b.afterCalls);
  const war = new WarRoom(council, {ask: replayAsk(rec, {delay: 2, onCall: () => {
    completed++;
    // Overrides land when the recorded number of model calls has completed, as they did in the live run.
    while (actions[0]?.type === 'override' && actions[0].afterCalls <= completed) war.override(id, actions.shift().value);
  }})});
  // Recorded war times are shifted so the schedule is as far away now as it was when recorded.
  const shift = Date.now() - (rec.recordedAt || Date.now());
  const memWar = {...(rec.memory?.war || {})};
  for (const k of ['nextWar', 'endTime']) if (memWar[k]) memWar[k] = new Date(Date.parse(memWar[k]) + shift).toISOString();
  war.remember('rules', rec.memory?.rules || []);
  war.remember('war', memWar);
  war.remember('profile', rec.memory?.profile || {});
  id = war.create(rec.kind, rec.request, rec.attachments || {}, {...rec.config, accounts: []});
  for (let i = 0; i < 3000; i++) {
    const run = council.read(id);
    if (run.events.at(-1)?.kind === 'question' && actions[0]?.type === 'answer') war.answer(id, actions.shift().value);
    if (!['running', 'paused'].includes(run.state)) break;
    await new Promise(r => setTimeout(r, 5));
  }
  const run = council.read(id);
  council.db.close?.();
  fs.rmSync(dir, {recursive: true, force: true});
  return {rec, run};
}

function report({rec, run}) {
  const who = a => roleTitle[a] || {scheduler: 'Scheduler (code)', player: 'You', system: 'War Room'}[a] || a || '';
  log('\n' + c.b('━━ ' + (rec.label || rec.request)) + (rec.scripted ? c.y('  [scripted demo outputs]') : c.d('  [recorded ' + new Date(rec.recordedAt).toISOString().slice(0, 16) + ']')));
  log(c.d('Request: ') + rec.request);
  let seenLedger = '';
  for (const e of run.events) {
    const d = e.data;
    if (e.kind === 'question') log(c.y('  ? ' + d.headline));
    else if (e.kind === 'answer') log(c.g('  ↳ You: ' + d.headline));
    else if (e.kind === 'override') log(c.y('  ⚑ Commander override: ') + d.text + (d.war ? c.d('  → war window now starts ' + d.war.nextWar.slice(0, 16)) : ''));
    else if (e.kind === 'guardrail') {
      if (d.autoFixed?.length) { log(c.y('  ⚙ Code repaired the army: ') + d.autoFixed.join(' ')); continue; }
      const a = d.army;
      const head = a ? 'Army check ' + a.housing + '/' + a.capacity + ' housing, ' + a.spellSpace + '/' + a.spellCapacity + ' spells (' + (a.source || '?') + (a.enemyTownHall ? '; enemy TH' + a.enemyTownHall : '') + ')' : 'Schedule check';
      log((d.violations.length ? c.r('  ✗ ') : c.g('  ✓ ')) + head + (d.violations.length ? ': ' + d.violations.length + ' violation(s)' : ': passed'));
      for (const v of d.violations) log(c.r('      · ' + v.text));
      for (const x of d.deferred || []) log(c.d('      · not scheduled: ' + x.target + ' — ' + x.reason));
    } else if (e.kind === 'objections') {
      const key = JSON.stringify(d.items.map(o => [o.id, o.status, o.note]));
      if (key === seenLedger) continue;
      seenLedger = key;
      for (const o of d.items) log('  ' + (o.status === 'fixed' ? c.g('✓') : o.status === 'dismissed' ? c.g('–') : c.r('!')) + ' ' + o.id + ' [' + o.status + '] ' + o.issue + (o.note ? c.d(' — ' + o.note) : o.resolution ? c.d(' — ' + (o.resolution.change || o.resolution.evidence)) : ''));
    } else if (['scout', 'proposal', 'critique', 'revision', 'verdict', 'callout'].includes(e.kind)) {
      log('  ' + c.b(who(d.agent)) + ' · ' + e.kind + ': ' + String(d.headline || '').slice(0, 160));
      for (const m of d.moves || []) log(c.d('      ↪ ' + m.target + ': ' + m.from + ' → ' + m.to + '. ' + (m.why || '')));
    } else if (e.kind === 'blueprint') {
      log(c.g('  ★ Blueprint: ') + d.plan.strategy);
      log(c.d('      entry ' + d.plan.entry?.direction + ' · army ' + d.armyCheck.housing + '/' + d.armyCheck.capacity + ' (your TH' + d.attacker.townHall + ' vs enemy TH' + d.townHall + ') · ' + d.objections.length + ' objection(s), ' + d.objections.filter(o => ['fixed', 'dismissed'].includes(o.status)).length + ' resolved'));
    } else if (e.kind === 'schedule') {
      log(c.g('  ★ Schedule: ') + d.items.length + ' upgrades placed, ' + (d.deferred || []).length + ' deferred');
      for (const i of [...d.items].sort((a, b) => a.startHours - b.startHours)) log(c.d('      ' + String(i.startHours).padStart(5) + 'h  ' + i.track.padEnd(10) + ' ' + i.target.padEnd(20) + ' ' + (i.why || '')));
      if (d.moves?.length) { log('  What moved since the first proposal, and why:'); for (const m of d.moves) log('      ↪ ' + m.target + ': ' + m.from + ' → ' + m.to + '. ' + c.d(m.why || '')); }
    } else if (e.kind === 'decision') log(c.g('  ✔ Decision: ') + String(d.decision).slice(0, 400));
    else if (e.kind === 'error') log(c.r('  ✘ ' + d.message));
  }
  log((run.state === 'complete' ? c.g : c.r)('  State: ' + run.state));
}

// A standalone page that runs the real War Room UI files against the replayed events.
function page(results) {
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  const markup = read('ui/home.html').replace('{{COUNCIL_REVIEW}}', read('ui/review.html')).replace('{{COUNCIL_LANDSCAPE}}', read('ui/stronghold.svg'));
  const css = ['ui/review.css', 'ui/home.css', 'ui/warroom.css'].map(read).join('\n');
  const js = ['ui/review.js', 'ui/home.js', 'ui/warroom.js'].map(read).join('\n;\n');
  const data = results.map(({rec, run}) => ({label: rec.label, scripted: !!rec.scripted, note: rec.note || '', scope: ':' + rec.kind + ':', memory: {rules: rec.memory?.rules || [], profile: run.events.find(e => e.kind === 'answer')?.data.value || rec.memory?.profile || {}, war: rec.memory?.war || {}, attacks: []}, run}));
  const safe = s => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AC War Room · replay</title>
<style>${css}
body{margin:0;background:#101815;color-scheme:dark}
#cc-form,#cc-brief-label,.cc-composer-meta{display:none!important}
#replay-bar{position:fixed;z-index:50;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:8px;align-items:center;padding:8px 12px;border-radius:12px;background:#1d2923ee;border:1px solid #2e3d35;font:13px "Segoe UI",system-ui,sans-serif;color:#f3ecda;box-shadow:0 8px 30px #0008}
#replay-bar button,#replay-bar select{font:inherit;color:inherit;background:#26342c;border:1px solid #3a4a41;border-radius:8px;padding:5px 10px;cursor:pointer}
#replay-bar output{min-width:13em;color:#c9c1a9}
#replay-note{position:fixed;z-index:50;top:8px;right:12px;max-width:420px;font:12px "Segoe UI",system-ui,sans-serif;color:#e7c66a;background:#1d2923ee;border:1px solid #4a4020;border-radius:8px;padding:6px 10px}
</style></head><body><main>${markup}</main>
<div id="replay-note" hidden></div>
<div id="replay-bar"><select id="replay-run" aria-label="Recorded run"></select><button id="replay-play">Pause</button><button id="replay-step">Step</button><button id="replay-end">End</button><output id="replay-pos"></output></div>
<script>window.REPLAY=${safe(JSON.stringify(data))};
window.acCouncilHost={postMessage(m){window.replayHost&&window.replayHost(m);}};</script>
<script>${safe(js)}</script>
<script>${safe(read('demo/player.js'))}</script>
</body></html>`;
}

(async () => {
  const results = [];
  for (const file of runs) { const r = await replay(file); results.push(r); report(r); }
  fs.mkdirSync(out, {recursive: true});
  const html = path.join(out, 'war-room-replay.html');
  fs.writeFileSync(html, page(results));
  fs.writeFileSync(path.join(out, 'runs.json'), JSON.stringify(results.map(r => ({label: r.rec.label, state: r.run.state, events: r.run.events})), null, 1));
  log('\nOpen ' + path.relative(process.cwd(), html) + ' in a browser to step through the runs in the real War Room UI.');
  process.exitCode = results.every(r => r.run.state === 'complete') ? 0 : 1;
})();
