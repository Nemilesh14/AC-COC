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
  if (!/^[0289PYLQGRJCUV]{3,12}$/.test(clean)) throw Error('Enter a valid player tag, for example #2PP.');
  return clean;
}

async function fetchPlayer(tag, token, signal) {
  if (!token) throw Error('Add a Clash of Clans API token in War Room memory first.');
  const res = await fetch('https://api.clashofclans.com/v1/players/%23' + normalTag(tag), {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    signal: signal || AbortSignal.timeout(15000)
  });
  if (res.status === 403) throw Error('Clash of Clans API refused the token. Check that it is registered for this IP address.');
  if (res.status === 404) throw Error('Player not found.');
  if (!res.ok) throw Error('Clash of Clans API returned HTTP ' + res.status + '.');
  const p = await res.json();
  const home = list => (list || []).filter(x => x.village === 'home').map(x => ({ name: x.name, level: x.level, maxLevel: x.maxLevel }));
  return {
    name: p.name, tag: p.tag, townHall: p.townHallLevel, townHallWeapon: p.townHallWeaponLevel,
    expLevel: p.expLevel, trophies: p.trophies, warStars: p.warStars, warPreference: p.warPreference,
    heroes: home(p.heroes), troops: home(p.troops), spells: home(p.spells),
    equipment: (p.heroEquipment || []).map(x => ({ name: x.name, level: x.level, maxLevel: x.maxLevel }))
  };
}

module.exports = { summarizeVillage, fetchPlayer, normalTag, NAMES };
