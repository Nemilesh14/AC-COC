'use strict';
// Clash of Clans data helpers: official API lookups and in-game village export summaries.

// Only IDs we are confident about are named. Others are reported by data ID so agents do not guess.
const NAMES = {
  1000000: 'Army Camp', 1000001: 'Town Hall', 1000002: 'Elixir Collector', 1000003: 'Elixir Storage',
  1000004: 'Gold Mine', 1000005: 'Gold Storage', 1000006: 'Barracks', 1000007: 'Laboratory',
  1000008: 'Cannon', 1000009: 'Archer Tower', 1000010: 'Wall', 1000011: 'Wizard Tower',
  1000012: 'Air Defense', 1000013: 'Mortar', 1000014: 'Clan Castle', 1000015: "Builder's Hut",
  1000019: 'Hidden Tesla', 1000020: 'Spell Factory', 1000021: 'X-Bow', 1000023: 'Dark Elixir Drill',
  1000024: 'Dark Elixir Storage', 1000026: 'Dark Barracks', 1000027: 'Inferno Tower', 1000028: 'Air Sweeper',
  1000029: 'Dark Spell Factory', 1000031: 'Eagle Artillery', 1000032: 'Bomb Tower',
  28000000: 'Barbarian King', 28000001: 'Archer Queen', 28000002: 'Grand Warden', 28000004: 'Royal Champion'
};
const HOME_SECTIONS = ['buildings', 'traps', 'heroes', 'units', 'siege_machines', 'spells', 'pets', 'equipment', 'guardians', 'helpers'];

function label(item) {
  return NAMES[item.data] || ('id ' + item.data);
}

// Accepts the in-game "village data" JSON export or free text. Returns a compact, model-friendly summary.
function summarizeVillage(text, now = Date.now()) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return { format: 'text', notes: raw.slice(0, 8000) }; }
  if (!data || typeof data !== 'object') return { format: 'text', notes: raw.slice(0, 8000) };
  const summary = { format: 'export', tag: data.tag, upgrading: [], levels: {}, counts: {} };
  if (Number.isFinite(data.timestamp)) {
    const ms = data.timestamp > 1e12 ? data.timestamp : data.timestamp * 1000;
    summary.exportedHoursAgo = Math.max(0, Math.round((now - ms) / 36e5 * 10) / 10);
  }
  for (const section of HOME_SECTIONS) {
    const list = Array.isArray(data[section]) ? data[section] : [];
    if (!list.length) continue;
    summary.counts[section] = list.reduce((n, item) => n + (Number(item.cnt) || 1), 0);
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const name = label(item);
      if (item.lvl != null && (section !== 'buildings' || NAMES[item.data])) {
        (summary.levels[section] ||= {})[name] = Math.max(summary.levels[section]?.[name] || 0, item.lvl);
      }
      if (Number(item.timer) > 0) {
        summary.upgrading.push({ section, name, level: item.lvl, remainingHours: Math.round(item.timer / 360) / 10 });
      }
    }
  }
  if (summary.levels.buildings?.['Town Hall']) summary.townHall = summary.levels.buildings['Town Hall'];
  summary.builderHuts = data.buildings?.filter(b => b.data === 1000015).reduce((n, b) => n + (Number(b.cnt) || 1), 0) || undefined;
  return summary;
}

function normalTag(tag) {
  const clean = String(tag || '').trim().toUpperCase().replace(/^#/, '');
  if (!/^[0289PYLQGRJCUV]{3,12}$/.test(clean)) throw Error('Enter a valid player or clan tag, for example #2PP.');
  return clean;
}

// Official Clash of Clans API (developer.clashofclans.com). Tokens are bound to the caller's IP address.
const API = 'https://api.clashofclans.com/v1';
async function api(pathname, token, signal) {
  if (!token) throw Error('Add a Clash of Clans API token first: Council settings → Coding models & API keys → Manage API keys → coc (or COC_API_TOKEN in .env).');
  const res = await fetch(API + pathname, {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    signal: signal || AbortSignal.timeout(15000)
  });
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    if (body.reason === 'accessDenied' && /war ?log/i.test(body.message || '') || body.reason === 'privateWarLog') throw Object.assign(Error('This clan\'s war log is private. Make it public in clan settings so the War Room can read the current war.'), { code: 'privateWarLog' });
    throw Error('Clash of Clans API refused the token. Check that it is registered for this IP address.');
  }
  if (res.status === 404) throw Object.assign(Error('Not found on the Clash of Clans API.'), { code: 'notFound' });
  if (res.status === 429) throw Error('Clash of Clans API rate limit reached. Wait a minute and try again.');
  if (res.status === 503) throw Error('Clash of Clans API is in maintenance. Try again later.');
  if (!res.ok) throw Error('Clash of Clans API returned HTTP ' + res.status + '.');
  return res.json();
}
const tagPath = tag => '%23' + normalTag(tag);

async function fetchPlayer(tag, token, signal) {
  const p = await api('/players/' + tagPath(tag), token, signal).catch(e => { if (e.code === 'notFound') throw Error('Player not found.'); throw e; });
  const home = list => (list || []).filter(x => x.village === 'home').map(x => ({ name: x.name, level: x.level, maxLevel: x.maxLevel }));
  return {
    name: p.name, tag: p.tag, townHall: p.townHallLevel, townHallWeapon: p.townHallWeaponLevel,
    expLevel: p.expLevel, trophies: p.trophies, warStars: p.warStars, warPreference: p.warPreference,
    clanTag: p.clan?.tag || null, clanName: p.clan?.name || null,
    heroes: home(p.heroes), troops: home(p.troops), spells: home(p.spells),
    equipment: (p.heroEquipment || []).map(x => ({ name: x.name, level: x.level, maxLevel: x.maxLevel }))
  };
}

// API times look like 20261204T120000.000Z.
function cocTime(value) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(?:\.\d+)?Z$/.exec(String(value || ''));
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

// The clan's live war: a regular war, or today's Clan War League war when the clan is in a league.
async function fetchCurrentWar(clanTag, token, signal) {
  const tag = '#' + normalTag(clanTag);
  let war = null, privateLog = null;
  try { war = await api('/clans/' + tagPath(tag) + '/currentwar', token, signal); }
  catch (e) { if (e.code !== 'privateWarLog') throw e; privateLog = e; }
  if (war && war.state && war.state !== 'notInWar') return { ...war, isCwl: false, ourTag: tag };
  let group = null;
  try { group = await api('/clans/' + tagPath(tag) + '/currentwar/leaguegroup', token, signal); }
  catch (e) { if (e.code !== 'notFound') throw e; }
  if (group && ['preparation', 'inWar'].includes(group.state)) {
    const rounds = (group.rounds || []).map(r => (r.warTags || []).filter(t => t && t !== '#0'));
    // Newest round first: stop at the war being fought now (a later round may already be in preparation).
    const ours = [];
    search: for (let index = rounds.length - 1; index >= 0; index--) for (const warTag of rounds[index]) {
      const w = await api('/clanwarleagues/wars/' + tagPath(warTag), token, signal);
      if (w.clan?.tag !== tag && w.opponent?.tag !== tag) continue;
      ours.push({ ...w, round: index + 1 });
      if (w.state !== 'preparation') break search;
      break;
    }
    const live = ours.find(w => w.state === 'inWar') || ours.find(w => w.state === 'preparation');
    if (live) return { ...live, isCwl: true, ourTag: tag, attacksPerMember: 1, leagueRounds: rounds.length, roundsLeft: rounds.length - live.round };
  }
  if (privateLog) throw privateLog;
  return { state: 'notInWar', isCwl: false, ourTag: tag };
}

// Compact, model-friendly war state, always from our clan's side.
function summarizeWar(raw, now = Date.now()) {
  if (!raw || raw.state === 'notInWar') return { state: 'notInWar' };
  let clan = raw.clan, opponent = raw.opponent;
  if (raw.ourTag && opponent?.tag === raw.ourTag) [clan, opponent] = [opponent, clan];
  const perMember = raw.attacksPerMember || (raw.isCwl ? 1 : 2);
  const side = c => ({ tag: c?.tag, name: c?.name, stars: c?.stars || 0, destruction: Math.round((c?.destructionPercentage || 0) * 10) / 10, attacksUsed: c?.attacks || 0,
    members: (c?.members || []).map(m => ({ tag: m.tag, name: m.name, townHall: m.townhallLevel, position: m.mapPosition,
      attacksLeft: Math.max(0, perMember - (m.attacks || []).length),
      attacks: (m.attacks || []).map(a => ({ defender: a.defenderTag, stars: a.stars, destruction: a.destructionPercentage })),
      starsGiven: m.bestOpponentAttack?.stars ?? 0, destructionGiven: m.bestOpponentAttack?.destructionPercentage ?? 0 }))
      .sort((a, b) => a.position - b.position) });
  const start = cocTime(raw.startTime), end = cocTime(raw.endTime), prep = cocTime(raw.preparationStartTime);
  const ours = side(clan), theirs = side(opponent);
  const hours = t => Number.isFinite(t) ? Math.round((t - now) / 36e5 * 10) / 10 : null;
  return {
    state: raw.state, cwl: !!raw.isCwl, round: raw.round || null, roundsLeft: raw.roundsLeft ?? null, teamSize: raw.teamSize, attacksPerMember: perMember,
    preparationStart: Number.isFinite(prep) ? new Date(prep).toISOString() : null,
    startTime: Number.isFinite(start) ? new Date(start).toISOString() : null, endTime: Number.isFinite(end) ? new Date(end).toISOString() : null,
    hoursToStart: hours(start), hoursLeft: hours(end),
    score: { us: ours.stars, them: theirs.stars, usDestruction: ours.destruction, themDestruction: theirs.destruction },
    clan: ours, opponent: theirs,
    openTargets: theirs.members.filter(m => m.starsGiven < 3).map(m => ({ position: m.position, name: m.name, townHall: m.townHall, starsTaken: m.starsGiven, starsAvailable: 3 - m.starsGiven })),
    attackersLeft: ours.members.filter(m => m.attacksLeft > 0).map(m => ({ position: m.position, name: m.name, townHall: m.townHall, attacksLeft: m.attacksLeft }))
  };
}

// War Room memory schedule built from the live war, so the hero rule uses Supercell's real start and end times.
function warSchedule(summary) {
  if (!summary?.startTime || !['preparation', 'inWar'].includes(summary.state)) return null;
  const extra = summary.cwl && summary.roundsLeft ? summary.roundsLeft * 24 * 36e5 : 0;
  const endTime = new Date(Date.parse(summary.endTime) + extra).toISOString();
  return { nextWar: summary.startTime, endTime, cwl: summary.cwl, days: Math.max(1, Math.round((Date.parse(endTime) - Date.parse(summary.startTime)) / 864e5)),
    source: 'coc-api', state: summary.state, opponent: summary.opponent?.name || null, fetched: new Date().toISOString() };
}

// Code checks the coach's target calls against the live war, like the army validator checks armies.
function checkAssignments(assignments, summary) {
  const problems = [], used = new Map();
  for (const a of Array.isArray(assignments) ? assignments : []) {
    const attacker = summary.clan?.members.find(m => m.position === Number(a?.attacker));
    const target = summary.opponent?.members.find(m => m.position === Number(a?.target));
    if (!attacker) { problems.push('Attacker #' + a?.attacker + ' is not in your war lineup.'); continue; }
    if (!target) { problems.push('Target #' + a?.target + ' is not in the enemy lineup.'); continue; }
    const n = (used.get(attacker.position) || 0) + 1; used.set(attacker.position, n);
    if (n > attacker.attacksLeft) problems.push(attacker.name + ' (#' + attacker.position + ') has ' + attacker.attacksLeft + ' attack(s) left.');
    if (target.starsGiven >= 3) problems.push('#' + target.position + ' ' + target.name + ' is already three-starred.');
  }
  return problems;
}

// Win math for the live board: what is still possible for each side, from the API data alone.
function warMath(summary) {
  if (!summary?.clan) return null;
  const open = list => list.reduce((n, m) => n + (3 - Math.min(3, m.starsGiven || 0)), 0);
  const attacks = side => side.members.reduce((n, m) => n + m.attacksLeft, 0);
  const us = summary.score.us, them = summary.score.them;
  const ourOpen = open(summary.opponent.members), theirOpen = open(summary.clan.members);
  const ourAttacks = attacks(summary.clan), theirAttacks = attacks(summary.opponent);
  const ourBest = us + Math.min(ourOpen, ourAttacks * 3), theirBest = them + Math.min(theirOpen, theirAttacks * 3);
  const maxStars = (summary.teamSize || summary.clan.members.length) * 3;
  const lead = us - them;
  const verdict = summary.state === 'warEnded' ? (lead > 0 ? 'Won' : lead < 0 ? 'Lost' : 'Tied on stars')
    : ourBest < them ? 'Cannot win on stars'
    : lead > 0 ? 'Ahead by ' + lead : lead < 0 ? 'Behind by ' + -lead : 'Level on stars';
  return { us, them, maxStars, lead, ourOpenStars: ourOpen, openBases: summary.opponent.members.filter(m => m.starsGiven < 3).length,
    ourAttacksLeft: ourAttacks, theirAttacksLeft: theirAttacks, ourBest, theirBest, verdict,
    needed: Math.max(0, them - us + 1) };
}

// Turns the coach's plan into rows the board can show: who hits whom, Town Hall match-up, stars still on the base.
function enrichPlan(plan, summary) {
  const rows = [], removed = [], used = new Map();
  for (const p of (Array.isArray(plan) ? plan : []).slice(0, 20)) {
    const a = summary.clan?.members.find(m => m.position === Number(p?.attacker));
    const t = summary.opponent?.members.find(m => m.position === Number(p?.target));
    const problem = checkAssignments([p], summary)[0] || (a && (used.get(a.position) || 0) >= a.attacksLeft ? a.name + ' (#' + a.position + ') has ' + a.attacksLeft + ' attack(s) left.' : null);
    if (problem) { removed.push(problem); continue; }
    used.set(a.position, (used.get(a.position) || 0) + 1);
    const diff = (a.townHall || 0) - (t.townHall || 0);
    rows.push({ attacker: a.position, attackerName: a.name, attackerTh: a.townHall, target: t.position, targetName: t.name, targetTh: t.townHall,
      matchup: diff > 0 ? '+' + diff + ' TH' : diff < 0 ? diff + ' TH' : 'mirror', edge: diff > 0 ? 'up' : diff < 0 ? 'down' : 'even',
      starsTaken: t.starsGiven, starsOpen: 3 - t.starsGiven, goal: String(p.goal || '').slice(0, 20), why: String(p.why || '').slice(0, 120) });
  }
  return { rows, removed };
}

// What the Clash of Clans API says about the player's own account, for Village planning.
// maxLevel is the API's maximum for that item; it never includes buildings, builders, timers or resources.
const HERO_ORDER = ['Barbarian King', 'Archer Queen', 'Minion Prince', 'Grand Warden', 'Royal Champion'];
function accountProfile(player) {
  if (!player || !Array.isArray(player.heroes)) return null;
  const row = x => ({ name: x.name, level: x.level, maxLevel: x.maxLevel, left: Math.max(0, (x.maxLevel || 0) - (x.level || 0)), pct: x.maxLevel ? Math.round(x.level / x.maxLevel * 100) : 0 });
  const isPet = n => /^(L\.A\.S\.S\.I|Electro Owl|Mighty Yak|Unicorn|Frosty|Diggy|Poison Lizard|Phoenix|Spirit Fox|Angry Jelly|Sneezy)$/i.test(n);
  const troops = (player.troops || []).filter(t => !/^Super /i.test(t.name));
  return {
    townHall: player.townHall, name: player.name, tag: player.tag,
    heroes: (player.heroes || []).map(row).sort((a, b) => HERO_ORDER.indexOf(a.name) - HERO_ORDER.indexOf(b.name)),
    pets: troops.filter(t => isPet(t.name)).map(row),
    lab: [...troops.filter(t => !isPet(t.name)), ...(player.spells || [])].map(row).filter(x => x.left > 0).sort((a, b) => a.pct - b.pct),
    labMaxed: [...troops.filter(t => !isPet(t.name)), ...(player.spells || [])].filter(x => x.level >= x.maxLevel).length,
    maxed: [...troops, ...(player.spells || []), ...(player.equipment || []), ...(player.heroes || [])].filter(x => x.level >= x.maxLevel).map(x => x.name),
    equipment: (player.equipment || []).map(row).sort((a, b) => b.level - a.level).slice(0, 12)
  };
}

// Code check: no upgrade for something the API says is already at its maximum level.
function maxedViolations(items, account) {
  if (!account) return [];
  const all = [...account.heroes, ...account.pets, ...account.equipment, ...(account.lab || [])];
  const known = new Map(all.map(x => [x.name.toLowerCase(), x]));
  for (const name of account.maxed || []) if (!known.has(name.toLowerCase())) known.set(name.toLowerCase(), { name, level: 1, maxLevel: 1, maxedOnly: true });
  const out = [];
  for (const item of items || []) {
    const base = String(item.target || '').replace(/\s*(lv\.?|level)?\s*\d+(\s*(→|->|to)\s*\d+)?\s*$/i, '').trim().toLowerCase();
    const entry = known.get(base);
    if (!entry) continue;
    const wanted = Number((String(item.target).match(/(\d+)\s*$/) || [])[1]);
    if (entry.level >= entry.maxLevel) out.push({ rule: 'maxed', item: item.id, text: entry.name + ' is already at its maximum level' + (entry.maxedOnly ? '' : ' (' + entry.level + '/' + entry.maxLevel + ')') + ' according to the Clash of Clans API.' });
    else if (wanted && wanted > entry.maxLevel) out.push({ rule: 'maxed', item: item.id, text: item.target + ' is above the maximum level ' + entry.maxLevel + ' reported by the Clash of Clans API.' });
  }
  return out;
}

module.exports = { summarizeVillage, fetchPlayer, fetchCurrentWar, summarizeWar, warSchedule, checkAssignments, warMath, enrichPlan, accountProfile, maxedViolations, cocTime, normalTag, NAMES };
