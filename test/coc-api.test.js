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
