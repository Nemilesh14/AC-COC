#!/usr/bin/env node
'use strict';
// Records demo/out/war-room-replay.html into docs/media/war-room-replay.gif (needs Playwright and ffmpeg).
// Run `node demo/replay.js` first. Usage: node demo/record.js [out.gif]
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const page = path.join(__dirname, 'out', 'war-room-replay.html');
const gif = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'media', 'war-room-replay.gif'));

(async () => {
  if (!fs.existsSync(page)) throw Error('Run node demo/replay.js first.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'war-rec-'));
  const browser = await chromium.launch();
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, recordVideo: {dir, size: {width: 1280, height: 800}}});
  const p = await context.newPage();
  await p.goto('file://' + page + '?paused');
  const wait = ms => p.waitForTimeout(ms);
  const top = sel => p.evaluate(s => { const n = document.querySelector(s); const pane = document.getElementById('cc-thread'); if (n && pane) pane.scrollTop += n.getBoundingClientRect().top - 60; }, sel);
  const step = async (n, ms = 650, sel = '#cc-war') => { await p.evaluate(i => window.replay.show(i), n); await top(sel); await wait(ms); };
  // Battle: capacity question, scout markers, army over capacity, objection, unchanged "fix" rejected, entry moved.
  const battle = await p.evaluate(() => window.replay.runs[0].run.events.map(e => e.kind));
  for (let i = 1; i <= battle.length; i++) {
    const kind = battle[i - 1];
    if (kind === 'guardrail') { await p.evaluate(i => window.replay.show(i), i); await p.click('#cc-war [data-tab="guard"]'); await top('#cc-war'); await wait(1400); await p.click('#cc-war [data-tab="map"]'); continue; }
    await step(i, kind === 'question' ? 2600 : kind === 'objections' || kind === 'revision' ? 1500 : 700, kind === 'objections' || kind === 'blueprint' ? '#cc-war-map' : '#cc-war');
  }
  await top('#cc-war-objections'); await wait(2600);
  // Then the Teamwork tab: who objected, what changed, what code checked, who decided.
  await p.click('#cc-war [data-tab="team"]'); await top('#cc-war'); await wait(2200);
  await top('.cc-team-story'); await wait(2600);
  await p.evaluate(() => { document.getElementById('cc-thread').scrollTop += 330; }); await wait(2600);
  // Village: first plan, war-time override, scheduler moves, gap caught, fixed, final timeline with reasons.
  await p.evaluate(() => { window.replay.select(1); window.replay.pause(); });
  const village = await p.evaluate(() => window.replay.runs[1].run.events.map(e => e.kind));
  await p.click('#cc-war [data-tab="timeline"]');
  for (let i = 1; i <= village.length; i++) await step(i, ['override', 'revision', 'guardrail', 'schedule'].includes(village[i - 1]) ? 1500 : 700);
  await wait(3000);
  await context.close(); await browser.close();
  const video = fs.readdirSync(dir).find(f => f.endsWith('.webm'));
  const palette = path.join(dir, 'palette.png'), filters = 'fps=4,scale=880:-1:flags=lanczos';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(dir, video), '-vf', filters + ',palettegen=max_colors=64:stats_mode=diff', palette]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(dir, video), '-i', palette, '-lavfi', filters + '[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle', gif]);
  fs.rmSync(dir, {recursive: true, force: true});
  console.log('Wrote ' + path.relative(process.cwd(), gif) + ' (' + Math.round(fs.statSync(gif).size / 1024) + ' KB)');
})().catch(e => { console.error(e.message); process.exit(1); });
