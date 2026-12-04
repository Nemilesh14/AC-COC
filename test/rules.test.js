'use strict';
// Tests for README promises: critics disagreeing, consensus with a minority report, cost caps,
// commander overrides and the scheduler never double-booking a builder.
const test = require('node:test'), assert = require('node:assert/strict');
const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
const {Council} = require('../runtime/council');
const {WarRoom, packSchedule, checkSchedule, warWindows} = require('../runtime/warroom');

function setup(script, {usage = {input: 100, output: 50}, profile = {townHall: 15}} = {}) {
  const council = new Council(fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')), () => null);
  const calls = [];
  const war = new WarRoom(council, {ask: async (seat, instr, input, keys, signal, reasoning, opts) => {
    calls.push({instr, input, role: opts.role});
    opts.onUsage?.(usage);
    await new Promise(r => setTimeout(r, 2));
    signal?.throwIfAborted();
    return script(instr, input, opts.role, calls.length);
  }});
  if (profile) war.remember('profile', profile);
  return {council, war, calls};
}
async function finish(council, id) {
  for (let i = 0; i < 500; i++) { const r = council.read(id); if (!['running', 'paused'].includes(r.state)) return r; await new Promise(r => setTimeout(r, 10)); }
  throw Error('run did not finish');
}
const plan = {strategy: 'Hybrid', army: [{unit: 'Hog Rider', count: 20}], heroes: [], spells: [{spell: 'Heal', count: 3, x: 40, y: 60}], entry: {x: 10, y: 20, direction: 'top-left'}, funnel: [], steps: [], expectedStars: 3, risks: []};
const objection = {approve: false, issues: [{severity: 'high', area: 'entry', issue: 'Top-left entry runs into the double Inferno', fix: 'Enter bottom'}]};

test('critics disagree: one approves, one objects, and the plan only passes once both agree', async () => {
  let rounds = 0;
  const {council, war, calls} = setup((instr, input, role) => {
    if (instr.includes('Map the enemy')) return {townHall: 15, summary: 'b', defenses: []};
    if (instr.includes('Critique')) {
      if (role === 'critic') return {approve: true, issues: []};
      return ++rounds === 1 ? objection : {approve: true, issues: [], followUp: [{objection: 'O1', resolved: true}]};
    }
    if (instr.includes('Revise')) return {...plan, entry: {x: 50, y: 92, direction: 'bottom'}, resolutions: [{objection: 'O1', action: 'fixed', change: 'Bottom entry'}]};
    if (instr.includes('Verify')) return {approved: true, briefing: 'ok'};
    return plan;
  });
  const run = await finish(council, war.create('battle', 'x', {}, {critics: 2}));
  assert.equal(run.state, 'complete', JSON.stringify(run.events.at(-1)));
  const first = run.events.filter(e => e.kind === 'critique' && e.data.round === 2).map(e => [e.data.agent, e.data.value.approve]).sort();
  assert.deepEqual(first, [['critic', true], ['critic2', false]], 'the two critics disagreed in round one');
  assert.ok(calls.some(c => c.instr.includes('Revise')), 'disagreement forced a revision');
  const o = run.events.find(e => e.kind === 'blueprint').data.objections[0];
  assert.equal(o.by, 'critic2'); assert.equal(o.status, 'fixed');
  assert.equal(run.events.filter(e => e.kind === 'critique').length, 4, 'both critics reviewed twice');
});

test('no-judge consensus that never agrees ends with a minority report naming the open objection', async () => {
  const {council, war, calls} = setup((instr, input, role) => {
    if (instr.includes('Map the enemy')) return {summary: 'b', defenses: []};
    if (instr.includes('Critique')) return role === 'critic' ? {approve: true, issues: []} : objection;
    return plan; // the Tactician never changes the entry
  });
  const run = await finish(council, war.create('battle', 'x', {}, {reviewer: false, critics: 2, rounds: 2}));
  assert.equal(run.state, 'blocked');
  const message = run.events.at(-1).data.message;
  assert.match(message, /^No consensus: the critics still object after 2 rounds\. Minority report: /);
  assert.match(message, /O1 \(Critic 2, entry\): Top-left entry runs into the double Inferno/);
  assert.ok(!run.events.some(e => e.kind === 'blueprint'), 'nothing published');
  assert.ok(!calls.some(c => c.role === 'reviewer'), 'no judge was called');
});

test('the token cap stops the run cleanly before the next call', async () => {
  const {council, war, calls} = setup(instr => instr.includes('Map the enemy') ? {summary: 'b', defenses: []} : instr.includes('Critique') ? {approve: true, issues: []} : plan, {usage: {input: 900, output: 300}});
  const run = await finish(council, war.create('battle', 'x', {}, {budget: {maxCalls: 50, maxTokens: 2000}}));
  assert.equal(run.state, 'blocked');
  const last = run.events.at(-1);
  assert.equal(last.kind, 'error'); assert.equal(last.data.budget, true);
  assert.match(last.data.message, /Token budget reached \(2400 of 2000\)/);
  assert.equal(calls.length, 2, 'stopped after the call that crossed the cap');
  assert.ok(!run.events.some(e => e.kind === 'blueprint' || e.kind === 'decision'));
  await new Promise(r => setTimeout(r, 50));
  assert.equal(calls.length, 2, 'no calls after stopping');
});

test('the call cap stops a village run cleanly too', async () => {
  const {council, war, calls} = setup(instr => instr.includes('Read the village') ? {townHall: 15, builders: {total: 1, busy: []}, lab: {busy: false}} : {summary: 's', items: []});
  const run = await finish(council, war.create('village', 'plan', {}, {budget: {maxCalls: 3, maxTokens: 1e9}}));
  assert.equal(run.state, 'blocked');
  assert.match(run.events.at(-1).data.message, /Call budget reached \(3 model calls\)/);
  assert.equal(calls.length, 3);
});

test('a war-time override moves the war window in Village, and only adds an instruction in Battle', async () => {
  let id;
  const items = [{id: 'q', worker: 'builder', target: 'Archer Queen 91', category: 'hero', durationHours: 48}, {id: 'w', worker: 'builder', target: 'Walls', category: 'wall', durationHours: 60}, {id: 'h', worker: 'lab', target: 'Hog Rider', category: 'lab', durationHours: 200}];
  const {council, war} = setup((instr, input, role, n) => {
    if (instr.includes('Read the village')) return {townHall: 15, builders: {total: 1, busy: []}, lab: {busy: false}};
    if (instr.includes('Critique')) { if (!war.controls.get(id).overrides.length) war.override(id, 'War starts in 5 hours'); return {approve: true, issues: []}; }
    if (instr.includes('Propose a prioritised') || instr.includes('Revise') || instr.includes('Automated')) return {summary: 's', items: instr.includes('Propose') ? items : [items[1], items[0], items[2]]};
    if (instr.includes('Verify')) return {approved: true, briefing: 'ok'};
    return {};
  }, {profile: {townHall: 15}});
  id = war.create('village', 'plan', {}, {});
  const run = await finish(council, id);
  assert.equal(run.state, 'complete', JSON.stringify(run.events.at(-1)));
  const windows = run.events.filter(e => e.kind === 'guardrail').map(e => e.data.windows[0]?.start ?? null);
  assert.equal(windows[0], null, 'no war before the override');
  assert.ok(windows.at(-1) > 4.9 && windows.at(-1) < 5.1, 'war window starts in about 5 hours after the override');
  const queen = run.events.find(e => e.kind === 'schedule').data.items.find(i => i.id === 'q');
  assert.ok(queen.startHours >= 52.9, 'Queen waits for the 2-day war to end');
  // Battle: same text is just an instruction for the agents.
  let bid;
  const b = setup(instr => { if (instr.includes('Map the enemy') && bid) war2.override(bid, 'War starts in 5 hours'); return instr.includes('Map') ? {summary: 'b'} : instr.includes('Critique') ? {approve: true, issues: []} : instr.includes('Verify') ? {approved: true, briefing: 'ok'} : plan; });
  const war2 = b.war;
  bid = war2.create('battle', 'x', {}, {});
  const brun = await finish(b.council, bid);
  const o = brun.events.find(e => e.kind === 'override');
  assert.equal(o.data.text, 'War starts in 5 hours'); assert.equal(o.data.war, undefined);
  assert.ok(b.calls.at(-1).input.commanderOverrides.includes('War starts in 5 hours'));
});

test('the scheduler never double-books a builder, lab or pet lane (400 random villages)', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const rules = [{kind: 'noHeroDuringWar', enabled: true}, {kind: 'noDoubleBooking', enabled: true}];
  for (let n = 0; n < 400; n++) {
    const builders = 1 + Math.floor(rnd() * 6);
    const tracks = [...Array.from({length: builders}, (_, i) => 'builder' + (i + 1)), 'lab', 'pet'];
    const busy = tracks.filter(() => rnd() < 0.4).map(t => ({track: t, target: 'Busy ' + t, remainingHours: Math.round(rnd() * 60)}));
    const war = warWindows(rnd() < 0.6 ? {nextWar: new Date(Date.now() + rnd() * 72 * 36e5).toISOString(), days: 1 + Math.floor(rnd() * 2)} : {});
    const items = Array.from({length: 1 + Math.floor(rnd() * 14)}, (_, i) => ({id: 'u' + i, target: 'Upgrade ' + i,
      category: pick(['hero', 'offense', 'defense', 'wall', 'lab', 'other']), worker: pick(['builder', 'builder', 'builder', 'lab', 'pet']), durationHours: Math.round(rnd() * 120 * 10) / 10}));
    const out = packSchedule({items}, tracks, busy, war, rules);
    assert.deepEqual(checkSchedule(out, rules, war, busy, tracks).filter(v => v.rule === 'no-double-book'), [], 'case ' + n);
    for (const track of tracks) {
      const jobs = out.items.filter(i => i.track === track).sort((a, b) => a.startHours - b.startHours);
      const freeAt = busy.find(b => b.track === track)?.remainingHours || 0;
      if (jobs[0]) assert.ok(jobs[0].startHours >= freeAt - 0.05, 'case ' + n + ': ' + track + ' starts before it is free');
      for (let i = 1; i < jobs.length; i++) assert.ok(jobs[i].startHours >= jobs[i - 1].startHours + jobs[i - 1].durationHours - 0.051, 'case ' + n + ': overlap on ' + track);
    }
    assert.equal(out.items.length + out.deferred.length, items.length, 'case ' + n + ': every upgrade placed or deferred');
    for (const h of out.items.filter(i => i.category === 'hero'))
      assert.ok(!war.windows.some(w => h.startHours < w.end - 0.05 && h.startHours + h.durationHours > w.start + 0.05), 'case ' + n + ': hero during war');
  }
});
