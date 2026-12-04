'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const coc = require('../runtime/coc');
const {warWindows} = require('../runtime/warroom');

const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '.000Z');
function mockFetch(t, routes) {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const pathname = decodeURIComponent(new URL(url).pathname.replace('/v1', ''));
    seen.push({pathname, auth: init.headers.Authorization});
    const route = routes[pathname];
    if (!route) return new Response('{}', {status: 404});
    const [status, body] = typeof route === 'function' ? route() : route;
    return new Response(JSON.stringify(body), {status});
  });
  return seen;
}
const now = Date.now();
const war = (ours = '#8QU2', state = 'inWar') => ({state, teamSize: 1, attacksPerMember: 2, preparationStartTime: stamp(now - 30 * 36e5), startTime: stamp(now - 6 * 36e5), endTime: stamp(now + 18 * 36e5),
  clan: {tag: '#9YY0', name: 'Them', stars: 2, destructionPercentage: 40, attacks: 1, members: [{tag: '#T1', name: 'T', townhallLevel: 15, mapPosition: 1, attacks: [{defenderTag: '#O1', stars: 2, destructionPercentage: 70}], bestOpponentAttack: {stars: 3, destructionPercentage: 100}}]},
  opponent: {tag: ours, name: 'Us', stars: 3, destructionPercentage: 100, attacks: 1, members: [{tag: '#O1', name: 'Me', townhallLevel: 15, mapPosition: 1, attacks: [{defenderTag: '#T1', stars: 3, destructionPercentage: 100}], bestOpponentAttack: {stars: 2}}]}});

test('current war: read from our side, with real start and end times', async t => {
  const seen = mockFetch(t, {'/clans/#8QU2/currentwar': [200, war()]});
  const s = coc.summarizeWar(await coc.fetchCurrentWar('#8qu2', 'TOKEN'));
  assert.equal(seen[0].auth, 'Bearer TOKEN');
  assert.equal(s.clan.name, 'Us', 'sides swapped so clan is always ours');
  assert.deepEqual(s.score, {us: 3, them: 2, usDestruction: 100, themDestruction: 40});
  assert.equal(s.clan.members[0].attacksLeft, 1);
  assert.equal(s.openTargets.length, 0);
  assert.ok(Math.abs(s.hoursLeft - 18) < 0.2);
  const schedule = coc.warSchedule(s);
  assert.equal(schedule.source, 'coc-api');
  const w = warWindows(schedule).windows[0];
  assert.equal(w.start, 0, 'war already running');
  assert.ok(Math.abs(w.end - 18) < 0.2, 'window ends at the API end time, not a guessed two days');
});

test('Clan War League: finds today\'s league war when the clan is not in a regular war', async t => {
  const seen = mockFetch(t, {
    '/clans/#8QU2/currentwar': [200, {state: 'notInWar'}],
    '/clans/#8QU2/currentwar/leaguegroup': [200, {state: 'inWar', rounds: [{warTags: ['#2Q0P', '#2Q0R']}, {warTags: ['#2Q0U', '#2Q0V']}, {warTags: ['#0']}]}],
    '/clanwarleagues/wars/#2Q0U': [200, {...war('#L0Q8'), clan: {...war().clan, tag: '#CV22'}}],
    '/clanwarleagues/wars/#2Q0V': [200, war('#8QU2')]
  });
  const raw = await coc.fetchCurrentWar('#8QU2', 'T');
  assert.equal(raw.isCwl, true);assert.equal(raw.round, 2);
  const s = coc.summarizeWar(raw);
  assert.equal(s.attacksPerMember, 1);assert.equal(s.cwl, true);
  assert.ok(!seen.some(r => r.pathname.endsWith('#2Q0P')), 'stops at the live round instead of fetching every war');
  assert.equal(coc.warSchedule(s).cwl, true);
});

test('private war log and bad tokens give actionable errors', async t => {
  mockFetch(t, {'/clans/#8QU2/currentwar': [403, {reason: 'accessDenied', message: 'Access denied, clan war log is private.'}]});
  await assert.rejects(coc.fetchCurrentWar('#8QU2', 'T'), /war log is private/);
  t.mock.restoreAll();
  mockFetch(t, {'/players/#2PP': [403, {reason: 'accessDenied', message: 'Invalid authorization'}]});
  await assert.rejects(coc.fetchPlayer('#2PP', 'T'), /registered for this IP/);
  await assert.rejects(coc.fetchCurrentWar('#8QU2', ''), /Add a Clash of Clans API token/);
});

test('player lookup returns the clan tag for war sync', async t => {
  mockFetch(t, {'/players/#2PP': [200, {name: 'Me', tag: '#2PP', townHallLevel: 15, clan: {tag: '#8QU2', name: 'Us'}, heroes: [{name: 'Archer Queen', level: 90, maxLevel: 105, village: 'home'}]}]});
  const p = await coc.fetchPlayer('#2pp', 'T');
  assert.equal(p.clanTag, '#8QU2');assert.equal(p.townHall, 15);assert.equal(p.heroes[0].name, 'Archer Queen');
});

test('win math and plan rows for the live board', () => {
  const t = d => stamp(Date.now() + d * 36e5);
  const m = (tag, th, pos, attacks, best) => ({tag, name: 'N' + pos, townhallLevel: th, mapPosition: pos, attacks: Array.from({length: attacks}, () => ({defenderTag: '#X', stars: 2, destructionPercentage: 60})), bestOpponentAttack: best == null ? undefined : {stars: best, destructionPercentage: 70}});
  const s = coc.summarizeWar({state: 'inWar', teamSize: 3, attacksPerMember: 2, startTime: t(-1), endTime: t(20), ourTag: '#8QU2',
    clan: {tag: '#8QU2', name: 'Us', stars: 4, destructionPercentage: 50, attacks: 3, members: [m('#A', 9, 1, 2, 3), m('#B', 8, 2, 1, 1), m('#C', 7, 3, 0, 0)]},
    opponent: {tag: '#9YY0', name: 'Them', stars: 7, destructionPercentage: 70, attacks: 4, members: [m('#D', 9, 1, 2, 3), m('#E', 7, 2, 2, 1), m('#F', 7, 3, 0, 0)]}});
  const math = coc.warMath(s);
  assert.equal(math.ourOpenStars, 5); assert.equal(math.openBases, 2);
  assert.equal(math.ourAttacksLeft, 3); assert.equal(math.ourBest, 9);
  assert.equal(math.verdict, 'Behind by 3'); assert.equal(math.needed, 4);
  const {rows, removed} = coc.enrichPlan([{attacker: 2, target: 2, goal: '3 stars', why: 'TH8 on TH7'}, {attacker: 3, target: 3}, {attacker: 3, target: 2}, {attacker: 3, target: 2}, {attacker: 1, target: 3}, {attacker: 2, target: 1}], s);
  assert.deepEqual(rows.map(r => [r.attacker, r.target, r.matchup]), [[2, 2, '+1 TH'], [3, 3, 'mirror'], [3, 2, 'mirror']]);
  assert.equal(rows[0].starsOpen, 2);
  assert.equal(removed.length, 3, removed.join(' | '));
  assert.match(removed.join(' '), /has 2 attack\(s\) left|has 0 attack/);
});

test('account levels from the player API, and the maxed-upgrade rule', () => {
  const h = (name, level, maxLevel) => ({name, level, maxLevel});
  const a = coc.accountProfile({name: 'Me', tag: '#2PP', townHall: 15, heroes: [h('Archer Queen', 90, 105), h('Barbarian King', 85, 100)],
    troops: [h('Hog Rider', 12, 13), h('Unicorn', 7, 10), h('Super Barbarian', 1, 1), h('Miner', 10, 10)], spells: [h('Lightning Spell', 11, 11), h('Rage Spell', 5, 6)],
    equipment: [h('Eternal Tome', 14, 18)]});
  assert.deepEqual(a.heroes.map(x => x.name), ['Barbarian King', 'Archer Queen']);
  assert.deepEqual(a.pets.map(x => x.name), ['Unicorn']);
  assert.deepEqual(a.lab.map(x => x.name).sort(), ['Hog Rider', 'Rage Spell']);
  assert.equal(a.labMaxed, 2);
  const v = coc.maxedViolations([{id: 'l', target: 'Lightning Spell 12'}, {id: 'm', target: 'Miner'}, {id: 'h', target: 'Hog Rider 13'}, {id: 'q', target: 'Archer Queen 106'}, {id: 'w', target: 'Walls x10'}], a);
  assert.deepEqual(v.map(x => x.item), ['l', 'm', 'q']);
  assert.match(v[2].text, /above the maximum level 105/);
  assert.equal(coc.accountProfile(null), null);
});
