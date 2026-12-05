'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {liveCoach} = require('../runtime/usb-live.cjs');

test('USB coach reads frames automatically, prioritizes questions, resumes and cancels on stop', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const calls = [], events = [];
  let frames = 0;
  const coach = liveCoach({
    keyFor: () => 'test', post: event => events.push(event),
    capture: async () => ({mime:'image/jpeg', data:String(++frames)}),
    modelAsk: (seat, instruction, input, keys, signal, limits, options) =>
      new Promise(resolve => calls.push({input, signal, resolve, options}))
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const settings = {seat:'openai/test', seconds:5, briefing:'Enter from the east.'};
  assert.throws(() => coach.start({...settings, seat:'ollama/test'}), /hosted/);
  coach.start(settings);
  await flush();
  assert.equal(calls[0].input.briefing, settings.briefing);
  t.mock.timers.tick(10000);
  assert.equal(frames, 1);
  coach.question('Should I use my last Freeze now?');
  await flush();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].options.images[0].data, '2');
  calls[0].resolve({call:'Stale action'});
  calls[1].resolve({urgency:'soon', call:'Hold the Freeze until your Balloons enter the Air Defense’s range.', why:'The Balloons are still outside its range.'});
  await flush();
  const replies = events.filter(e => e.call);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].question, 'Should I use my last Freeze now?');
  assert.equal(replies[0].urgency, 'soon');
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(calls[2].input.question, '');
  assert.equal(calls[2].input.previousCall, replies[0].call);
  coach.stop();
  assert.equal(calls[2].signal.aborted, true);
  calls[2].resolve({call:'Late reply'});
  await flush();
  t.mock.timers.tick(10000);
  assert.equal(frames, 3);
  assert.equal(events.at(-1).active, false);
});

test('missing hosted key stops before reading the screen', async () => {
  const events = [];
  const coach = liveCoach({keyFor: () => null, capture: () => assert.fail('unexpected capture'), post: e => events.push(e)});
  coach.start({seat:'google/test', seconds:3});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.at(-1).active, false);
  assert.match(events.at(-1).message, /API key/);
});

test('a signed-in CLI coach (Codex) needs no API key and runs on its account', async () => {
  const events = [], calls = [];
  const account = {id: 'pc-codex-cli', cli: 'codex-cli', label: 'This PC login'};
  const coach = liveCoach({
    keyFor: () => null, post: e => events.push(e),
    capture: async () => ({mime: 'image/jpeg', data: 'AAAA'}),
    resolveSeat: seat => seat === 'tactician' ? {seat: 'codex-cli/default#pc-codex-cli', account} : {seat},
    modelAsk: async (seat, instr, input, keys, signal, limits, options) => { calls.push({seat, options}); return {urgency: 'now', call: 'Drop the Queen at the bottom corner.', why: 'Clear path.'}; }
  });
  coach.start({seat: 'tactician', seconds: 5});
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  coach.stop();
  assert.equal(calls[0].seat, 'codex-cli/default#pc-codex-cli');
  assert.equal(calls[0].options.account, account);
  assert.equal(calls[0].options.images[0].data, 'AAAA');
  assert.ok(events.some(e => e.call), JSON.stringify(events));
  assert.ok(!events.some(e => /API key/.test(e.message || '')));
});

test('a CLI that is not signed in says so instead of asking for an API key', () => {
  const coach = liveCoach({keyFor: () => null, post: () => {}, capture: () => {},
    resolveSeat: () => { throw Error('Codex (This PC login) is not signed in. Open War Room team → Accounts and choose Sign in.'); }});
  assert.throws(() => coach.start({seat: 'codex-cli/default', seconds: 5}), /not signed in/);
});

// ---- live war from the Clash of Clans API ----
const {summarizeWar} = require('../runtime/coc');
function liveWar(enemyStars = [3, 1, 0], ourAttacks = [2, 1, 0]) {
  const t = d => new Date(Date.now() + d * 36e5).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '.000Z');
  const member = (tag, name, th, pos, attacks, best) => ({tag, name, townhallLevel: th, mapPosition: pos,
    attacks: Array.from({length: attacks}, () => ({defenderTag: '#E', stars: 2, destructionPercentage: 80})), bestOpponentAttack: best == null ? undefined : {stars: best, destructionPercentage: 90}});
  return summarizeWar({state: 'inWar', teamSize: 3, attacksPerMember: 2, startTime: t(-10), endTime: t(14), ourTag: '#8QU2',
    clan: {tag: '#8QU2', name: 'Us', stars: 4, destructionPercentage: 60, attacks: 3, members: ourAttacks.map((a, i) => member('#U' + i, 'Ally' + (i + 1), 15 - i, i + 1, a))},
    opponent: {tag: '#9YY0', name: 'Them', stars: 3, destructionPercentage: 50, attacks: 2, members: enemyStars.map((s, i) => member('#E' + i, 'Enemy' + (i + 1), 15 - i, i + 1, 0, s))}});
}

test('API live coach: war state in, rule-checked target calls out, quiet when nothing changed', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const events = [], calls = [];
  let war = liveWar();
  const coach = liveCoach({keyFor: () => 'k', post: e => events.push(e), capture: () => assert.fail('no screen capture in API mode'),
    fetchWar: async tag => { assert.equal(tag, '#8QU2'); return war; },
    modelAsk: async (seat, instr, input) => { calls.push(input); return {urgency: 'now', call: 'Ally2 cleans up #2, Ally3 takes #3', why: 'Open stars',
      assignments: [{attacker: 2, target: 2, why: 'cleanup'}, {attacker: 3, target: 3, why: 'mirror'}, {attacker: 1, target: 3, why: 'no attacks left'}, {attacker: 3, target: 1, why: 'already 3-starred'}]}; }});
  const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r)); };
  assert.throws(() => coach.start({seat: 'openai/x', seconds: 5, source: 'api', clanTag: '#8QU2'}), /interval/);
  assert.throws(() => coach.start({seat: 'openai/x', seconds: 60, source: 'api'}), /clan tag/);
  coach.start({seat: 'openai/x', seconds: 60, source: 'api', clanTag: '#8QU2'});
  await flush();
  assert.equal(calls[0].war.state, 'inWar');
  assert.deepEqual(calls[0].war.openTargets.map(o => o.position), [2, 3]);
  const reply = events.find(e => e.call);
  assert.deepEqual(reply.assignments.map(a => [a.attacker, a.target]), [[2, 2], [3, 3]]);
  assert.equal(reply.warnings.length, 2);
  assert.match(reply.warnings.join(' '), /has 0 attack\(s\) left/);
  assert.match(reply.warnings.join(' '), /already three-starred/);
  assert.equal(reply.war.attacksLeft, 3);
  // Same war a minute later: no model call.
  t.mock.timers.tick(60000); await flush();
  assert.equal(calls.length, 1);
  assert.match(events.at(-1).message, /No new attacks/);
  // A new attack lands: the coach is asked again.
  war = liveWar([3, 3, 0], [2, 2, 0]);
  t.mock.timers.tick(60000); await flush();
  assert.equal(calls.length, 2);
  coach.stop();
});

// ---- Live war as a team: the Tactician proposes, each Critic checks on its own model, one revision on objection ----
function teamCoach({critic, critic2, revise} = {}) {
  const events = [], calls = [];
  const war = liveWar([3, 1, 0], [2, 1, 0]);
  const coach = liveCoach({
    keyFor: p => p === 'openai' ? 'k' : null, post: e => events.push(e), capture: () => assert.fail('API mode'),
    fetchWar: async () => war,
    resolveSeat: seat => seat.startsWith('codex-cli') ? {seat: seat + '#pc-codex-cli', account: {id: 'pc-codex-cli'}} : {seat},
    teamSettings: () => ({critics: 2, seats: {tactician: 'codex-cli/default', critic: 'claude-cli/opus', critic2: 'openai/gpt-5'}}),
    modelAsk: async (seat, instr, input, keys, signal, limits, opts) => {
      calls.push({seat, role: opts.role, instr, input, account: opts.account});
      if (opts.role === 'coach' && input.critiques) return revise || {urgency: 'now', headline: 'Ally3 takes the open #3 instead', why: 'Critic was right', response: 'Swapped #2 to #3', plan: [{attacker: 3, target: 3, goal: '3 stars', why: 'mirror'}]};
      if (opts.role === 'coach') return {urgency: 'now', headline: 'Clean up #2', why: 'Open stars', plan: [{attacker: 2, target: 2, goal: '3 stars', why: 'cleanup'}]};
      if (opts.role === 'critic') return critic ? critic() : {approve: false, issues: [{severity: 'high', attacker: 2, issue: '#3 is untouched; take the open base first', fix: 'Send Ally3 to #3'}]};
      return critic2 ? critic2() : {approve: true, issues: []};
    }
  });
  return {coach, events, calls};
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };

test('Live war team: each agent runs on its own model, a Critic objection makes the Tactician revise', async () => {
  const {coach, events, calls} = teamCoach();
  coach.start({seat: 'team', seconds: 60, source: 'api', clanTag: '#8QU2'});
  await settle(); coach.stop();
  assert.deepEqual(calls.map(c => [c.role, c.seat]), [
    ['coach', 'codex-cli/default#pc-codex-cli'], ['critic', 'claude-cli/opus'], ['critic2', 'openai/gpt-5'], ['coach', 'codex-cli/default#pc-codex-cli']]);
  assert.equal(calls[0].account.id, 'pc-codex-cli');
  assert.equal(calls[1].input.proposal.plan[0].target, 2, 'critics see the code-checked plan');
  assert.match(calls[3].instr, /teammates objected/); assert.equal(calls[3].input.critiques[0].critic, 'Critic');
  const reply = events.find(e => e.headline);
  assert.equal(reply.headline, 'Ally3 takes the open #3 instead');
  assert.deepEqual(reply.plan.map(r => [r.attacker, r.target]), [[3, 3]], 'the revised plan is code-checked again');
  assert.deepEqual(reply.debate.map(d => [d.title, d.verdict]), [['Tactician', 'proposed'], ['Critic', 'objected'], ['Critic 2', 'approved'], ['Tactician', 'revised']]);
  assert.equal(reply.consensus, 'Revised after 1 objection');
  assert.deepEqual(events[0].team.map(m => m.seat), ['codex-cli/default#pc-codex-cli', 'claude-cli/opus', 'openai/gpt-5']);
});

test('Live war team: when every Critic approves there is no revision; a failing Critic is reported, not fatal', async () => {
  const agreed = teamCoach({critic: () => ({approve: true, issues: []})});
  agreed.coach.start({seat: 'team', seconds: 60, source: 'api', clanTag: '#8QU2'});
  await settle(); agreed.coach.stop();
  assert.equal(agreed.calls.length, 3);
  assert.equal(agreed.events.find(e => e.headline).consensus, 'Every critic agreed');
  const broken = teamCoach({critic: () => { throw Error('Claude Code (This PC login) is not signed in.'); }});
  broken.coach.start({seat: 'team', seconds: 60, source: 'api', clanTag: '#8QU2'});
  await settle(); broken.coach.stop();
  const reply = broken.events.find(e => e.headline);
  assert.equal(reply.headline, 'Clean up #2');
  assert.equal(reply.debate.find(d => d.title === 'Critic').verdict, 'error');
  assert.equal(reply.consensus, 'Approved by 1 of 2 critics (1 could not answer)');
});

test('Live war team: a missing key for any member stops before reading the war', async () => {
  const events = [];
  const coach = liveCoach({keyFor: () => null, post: e => events.push(e), fetchWar: async () => assert.fail('no fetch before keys'), capture: () => {},
    teamSettings: () => ({critics: 1, seats: {tactician: 'codex-cli/default', critic: 'anthropic/claude-sonnet-4-5'}})});
  coach.start({seat: 'team', seconds: 60, source: 'api', clanTag: '#8QU2'});
  await settle();
  assert.match(events.at(-1).message, /Critic: save your anthropic API key first/);
  assert.equal(events.at(-1).active, false);
});
