'use strict';
// End-to-end tests: the standalone app (npm start) in a real browser.
// The test loads two fixture runs (test/fixtures/runs) into a throwaway data folder, so no API key,
// Ollama or Studio is needed. Run with: npm run test:e2e
const test = require('node:test'), assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {chromium} = require('playwright');

const root = path.join(__dirname, '..');
let server, browser, base, dataDir;

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'war-e2e-'));
  await loadFixtures(dataDir);
  const port = 41000 + Math.floor(Math.random() * 2000);
  base = 'http://127.0.0.1:' + port + '/';
  server = spawn(process.execPath, [path.join(root, 'server', 'index.js'), '--no-open', '--port', String(port), '--data', dataDir], {stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', GOOGLE_API_KEY: '', COC_API_TOKEN: ''}});
  let log = '';
  server.stdout.on('data', d => { log += d; });
  server.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/is running at/.test(log); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(log, /is running at/, log);
  browser = await chromium.launch();
});
test.after(async () => {
  await browser?.close();
  server?.kill();
  fs.rmSync(dataDir, {recursive: true, force: true});
});

// Replays the fixture runs through the real engine into the app's database and opens on the Battle run.
async function loadFixtures(dir) {
  const {Council} = require('../runtime/council');
  const {replayRecording} = require('../runtime/recorder');
  const storage = path.join(dir, 'council');
  fs.mkdirSync(storage, {recursive: true});
  const council = new Council(storage, () => null);
  let battle;
  for (const name of ['battle.json', 'village.json']) {
    const rec = JSON.parse(fs.readFileSync(path.join(root, 'test', 'fixtures', 'runs', name), 'utf8'));
    const run = await replayRecording(council, rec, {delay: 0, keepMemory: true});
    if (rec.kind === 'battle') battle = run.id;
  }
  council.db.close();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({'workspace:council.selection': {repo: null, scope: ':battle:', id: battle}}));
}

async function open() {
  const page = await browser.newPage({viewport: {width: 1400, height: 950}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.waitForSelector('#cc-war:not([hidden])');
  return {page, errors};
}

test('opens on the Battle run with the Teamwork story first', async () => {
  const {page, errors} = await open();
  assert.match(await page.locator('#cc-thread-title').textContent(), /^War base #3/);
  assert.equal(await page.locator('#cc-war [data-tab="team"]').getAttribute('aria-selected'), 'true');
  const team = page.locator('#cc-war-team');
  await team.locator('.cc-team-story li').first().waitFor();
  const text = await team.textContent();
  assert.doesNotMatch(text, /[Ss]cripted/);
  assert.match(text, /Approved by the Chief Reviewer/);
  assert.match(text, /Army check failed: Army needs 310 housing space but your camps hold 300/);
  assert.match(text, /O1 still open.*entry is unchanged/);
  assert.match(text, /O1 fixed and verified/);
  assert.equal(await team.locator('.cc-team-stats > div').filter({hasText: 'Objections'}).locator('strong').textContent(), '1');
  assert.equal(await team.locator('.cc-team-agents tbody tr').count(), 4);
  assert.deepEqual(errors, []);
  await page.close();
});

test('blueprint map draws defenses, the moved entry and the fixed objection; layers toggle', async () => {
  const {page, errors} = await open();
  await page.click('#cc-war [data-tab="map"]');
  const svg = page.locator('#cc-war-svg');
  assert.ok(await svg.locator('circle.cc-war-def').count() >= 12, 'defense markers');
  assert.equal(await svg.locator('line.cc-war-entry').count(), 1, 'new entry');
  assert.equal(await svg.locator('line.cc-war-entry-old').count(), 1, 'old entry, dashed');
  assert.equal(await svg.locator('circle.cc-war-objection.is-fixed').count(), 1);
  assert.match(await page.locator('#cc-war-objections').textContent(), /O1.*fixed.*Entry moved from top-left to bottom-right/s);
  await page.locator('#cc-war-layers label', {hasText: 'Objections'}).locator('input').uncheck();
  assert.equal(await svg.locator('circle.cc-war-objection').count(), 0, 'objection layer hidden');
  assert.deepEqual(errors, []);
  await page.close();
});

test('live debate and briefing show every round of the Battle run', async () => {
  const {page, errors} = await open();
  const rounds = await page.locator('#cc-round option').allTextContents();
  assert.ok(rounds.length >= 4, 'several debate rounds: ' + rounds.join(','));
  await page.selectOption('#cc-round', {index: 1});
  assert.match(await page.locator('#cc-turns').textContent(), /Critic/);
  await page.click('#cc-war [data-tab="briefing"]');
  const briefing = await page.locator('#cc-war-briefing').textContent();
  assert.match(briefing, /Verified by the Chief Reviewer/);
  assert.match(briefing, /22 × Hog Rider/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Village run: timeline lanes, what moved and why, and account levels from the API data', async () => {
  const {page, errors} = await open();
  await page.locator('#cc-chats button', {hasText: 'My lab is idle'}).click();
  await page.waitForFunction(() => /My lab is idle/.test(document.getElementById('cc-thread-title').textContent));
  assert.match(await page.locator('#cc-war-team').textContent(), /Commander override: War search started: war starts in 10 hours/);
  await page.click('#cc-war [data-tab="timeline"]');
  const timeline = page.locator('#cc-war-timeline');
  assert.deepEqual(await timeline.locator('.cc-tl-name').allTextContents(), ['Builder 1', 'Builder 2', 'Laboratory', 'Pet House', 'Blacksmith']);
  const moves = await timeline.locator('.cc-tl-moves').textContent();
  assert.match(moves, /Archer Queen 91.*Builder 1 at hour 3 → Builder 1 at hour 58/s);
  assert.match(moves, /Starts after clan war ends at hour 58/);
  assert.match(await timeline.locator('.cc-lvl').textContent(), /Archer Queen.*90\/105/s);
  assert.deepEqual(errors, []);
  await page.close();
});

test('a new Battle with no keys and no Ollama asks for capacity, then stops with a clear message', async () => {
  const {page, errors} = await open();
  await page.click('#cc-rail-battle');
  await page.waitForFunction(() => document.getElementById('council').dataset.scope === 'battle');
  await page.click('#cc-new');
  await page.fill('#cc-input', 'TH14 ring base, plan a hog attack');
  await page.click('#cc-start');
  await page.waitForSelector('#cc-war-question:not([hidden])');
  assert.match(await page.locator('#cc-war-question-head').textContent(), /Town Hall level or army camp capacity/);
  await page.fill('#cc-war-question-fields input[name="townHall"]', '14');
  await page.click('#cc-war-question button');
  await page.waitForFunction(() => document.getElementById('cc-war-state').textContent === 'blocked', null, {timeout: 20000});
  assert.match(await page.locator('#cc-war-team').textContent(), /Ollama is not running at 127\.0\.0\.1:11434/);
  assert.deepEqual(errors, []);
  await page.close();
});
