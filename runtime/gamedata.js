'use strict';
// Home-village army rules used to reject impossible attack plans. Unit housing values follow the live game.
// Capacity is checked exactly against the ATTACKER's camps: the player's own camp and spell capacity when known,
// otherwise the maximum for the attacker's Town Hall (an upper bound, so under-upgraded camps can still overflow).
const troops = {
  'barbarian':1,'archer':1,'giant':5,'goblin':1,'wall breaker':2,'balloon':5,'wizard':4,'healer':14,'dragon':20,'p.e.k.k.a':25,
  'baby dragon':10,'miner':6,'electro dragon':30,'yeti':18,'dragon rider':25,'electro titan':32,'root rider':20,'thrower':16,
  'minion':2,'hog rider':5,'valkyrie':8,'golem':30,'witch':12,'lava hound':30,'bowler':6,'ice golem':15,'headhunter':6,
  'apprentice warden':20,'druid':16,'furnace':18,
  'super barbarian':5,'super archer':12,'super giant':10,'sneaky goblin':3,'super wall breaker':8,'rocket balloon':8,
  'super wizard':10,'super dragon':40,'inferno dragon':15,'super minion':12,'super valkyrie':20,'super witch':40,
  'ice hound':40,'super bowler':30,'super miner':24,'super hog rider':12
};
const spells = {
  'lightning':1,'healing':2,'heal':2,'rage':2,'jump':2,'freeze':1,'clone':3,'invisibility':1,'recall':2,'revive':2,'overgrowth':2,
  'poison':1,'earthquake':1,'haste':1,'skeleton':1,'bat':1
};
const sieges = new Set(['wall wrecker','battle blimp','stone slammer','siege barracks','log launcher','flame flinger','battle drill','troop launcher']);
const heroes = {'barbarian king':7,'archer queen':8,'minion prince':9,'grand warden':11,'royal champion':13};
const aliases = {'pekka':'p.e.k.k.a','hog':'hog rider','hogs':'hog rider','hog riders':'hog rider','loon':'balloon','loons':'balloon','edrag':'electro dragon',
  'e-drag':'electro dragon','lalo':'lava hound','king':'barbarian king','queen':'archer queen','warden':'grand warden','rc':'royal champion','champion':'royal champion',
  'eq':'earthquake','heals':'healing','healing spell':'healing','wb':'wall breaker'};
const armyCap = {1:20,2:30,3:70,4:80,5:135,6:150,7:200,8:200,9:220,10:240,11:260,12:280,13:300,14:300,15:320,16:320,17:340,18:340};
const spellCap = {5:2,6:4,7:6,8:7,9:9,10:11,11:11,12:11,13:11,14:11,15:11,16:11,17:11,18:11};

function key(name) {
  let n = String(name || '').toLowerCase().replace(/\s+spells?$/, '').replace(/[_]/g, ' ').replace(/\s+/g, ' ').trim();
  if (aliases[n]) return aliases[n];
  if (n.endsWith('s') && !troops[n] && !spells[n] && (troops[n.slice(0, -1)] || spells[n.slice(0, -1)] || heroes[n.slice(0, -1)])) n = n.slice(0, -1);
  return aliases[n] || n;
}

// limits: a Town Hall number, or {townHall, armyCapacity, spellCapacity} describing the attacker.
function resolveLimits(limits) {
  const l = typeof limits === 'object' && limits ? limits : {townHall: limits};
  const th = Number(l.townHall) || null;
  const ownArmy = Number(l.armyCapacity) > 0 ? Math.round(Number(l.armyCapacity)) : null;
  const ownSpells = Number(l.spellCapacity) > 0 ? Math.round(Number(l.spellCapacity)) : null;
  const housing = ownArmy ?? (th ? armyCap[th] ?? null : null);
  const spellSpace = ownSpells ?? (th ? spellCap[th] ?? null : null);
  return {townHall: th, housing, spellSpace,
    source: ownArmy ? 'player camps' : housing ? 'Town Hall ' + th + ' maximum' : null,
    spellSource: ownSpells ? 'player spell factories' : spellSpace ? 'Town Hall ' + th + ' maximum' : null};
}

function validateArmy(plan, limits) {
  const lim = resolveLimits(limits), th = lim.townHall, problems = [];
  let housing = 0, spellSpace = 0;
  for (const entry of plan.army || []) {
    const name = key(entry?.unit), count = Number(entry?.count) || 0;
    if (heroes[name]) { problems.push({rule: 'army', text: entry.unit + ' is a hero. List heroes under heroes, not army.'}); continue; }
    if (sieges.has(name)) continue;
    if (spells[name]) { problems.push({rule: 'army', text: entry.unit + ' is a spell. List it under spells.'}); continue; }
    if (!troops[name]) { problems.push({rule: 'army', text: 'Unknown troop "' + entry.unit + '". Use real Clash of Clans troop names.'}); continue; }
    if (!Number.isInteger(count) || count < 1) { problems.push({rule: 'army', text: entry.unit + ' needs a whole-number count of at least 1.'}); continue; }
    housing += troops[name] * count;
  }
  for (const entry of plan.spells || []) {
    const name = key(entry?.spell), count = Number(entry?.count) || 1;
    if (!spells[name]) { problems.push({rule: 'army', text: 'Unknown spell "' + entry.spell + '". Use real spells such as Rage, Healing, Freeze, Jump, Earthquake, Invisibility.'}); continue; }
    spellSpace += spells[name] * count;
  }
  const seen = new Set();
  for (const entry of plan.heroes || []) {
    const name = key(entry?.hero);
    if (!heroes[name]) { problems.push({rule: 'army', text: '"' + entry.hero + '" is not a home-village hero.'}); continue; }
    if (seen.has(name)) problems.push({rule: 'army', text: entry.hero + ' is listed twice; each hero can be deployed once.'});
    seen.add(name);
    if (th && th < heroes[name]) problems.push({rule: 'army', text: entry.hero + ' unlocks at Town Hall ' + heroes[name] + '; your Town Hall is ' + th + '.'});
  }
  // Exact: one housing space over is an illegal army.
  if (lim.housing && housing > lim.housing) problems.push({rule: 'army', text: 'Army needs ' + housing + ' housing space but your camps hold ' + lim.housing + ' (' + lim.source + ').'});
  if (lim.spellSpace && spellSpace > lim.spellSpace) problems.push({rule: 'army', text: 'Spells need ' + spellSpace + ' space but your spell factories hold ' + lim.spellSpace + ' (' + lim.spellSource + ').'});
  if (!lim.housing) problems.push({rule: 'army-capacity', text: 'Your army camp capacity is unknown, so the army cannot be verified. Set your Town Hall or camp capacity.'});
  return {problems, housing, spellSpace, capacity: lim.housing, spellCapacity: lim.spellSpace, townHall: th, source: lim.source, spellSource: lim.spellSource};
}

// Last-resort repair: keep the agents' choices but make the army legal.
function fitArmy(plan, limits) {
  const lim = resolveLimits(limits), th = lim.townHall, notes = [];
  const heroList = [...(plan.heroes || [])], seen = new Set(heroList.map(h => key(h?.hero)));
  let army = [];
  for (const entry of plan.army || []) {
    const name = key(entry?.unit);
    if (heroes[name]) { if (!seen.has(name)) { heroList.push({hero: entry.unit, ability: 'Use ability when it is taking heavy damage'}); seen.add(name); } notes.push('Moved ' + entry.unit + ' to heroes.'); continue; }
    if (sieges.has(name)) { army.push(entry); continue; }
    if (!troops[name]) { notes.push('Removed unknown troop ' + entry.unit + '.'); continue; }
    army.push({...entry, count: Math.max(1, Math.round(Number(entry.count) || 1))});
  }
  const cleanHeroes = heroList.filter((h, i) => { const n = key(h?.hero); return heroes[n] && (!th || th >= heroes[n]) && heroList.findIndex(o => key(o?.hero) === n) === i; });
  if (cleanHeroes.length !== heroList.length) notes.push('Removed invalid or duplicate heroes.');
  const cap = lim.housing;
  const housing = () => army.reduce((n, e) => n + (troops[key(e.unit)] || 0) * e.count, 0);
  if (cap && housing() > cap) {
    const before = housing(), factor = cap / before;
    army = army.map(e => troops[key(e.unit)] ? {...e, count: Math.max(1, Math.floor(e.count * factor))} : e);
    while (housing() > cap) {
      const biggest = army.filter(e => troops[key(e.unit)] && e.count > 1).sort((a, b) => troops[key(b.unit)] * b.count - troops[key(a.unit)] * a.count)[0];
      if (!biggest) { army.pop(); continue; }
      biggest.count--;
    }
    notes.push('Scaled army from ' + before + ' to ' + housing() + ' housing to fit your camps (' + cap + ', ' + lim.source + ').');
  }
  let spellList = (plan.spells || []).filter(e => { if (spells[key(e?.spell)]) return true; notes.push('Removed unknown spell ' + e?.spell + '.'); return false; });
  const scap = lim.spellSpace;
  const spellSpace = () => spellList.reduce((n, e) => n + spells[key(e.spell)] * (Number(e.count) || 1), 0);
  if (scap) while (spellSpace() > scap && spellList.length) {
    const last = spellList[spellList.length - 1];
    if ((Number(last.count) || 1) > 1) spellList[spellList.length - 1] = {...last, count: (Number(last.count) || 1) - 1};
    else spellList = spellList.slice(0, -1);
    if (!notes.includes('Trimmed spells to fit spell capacity.')) notes.push('Trimmed spells to fit spell capacity.');
  }
  return {plan: {...plan, army, heroes: cleanHeroes, spells: spellList}, notes};
}

module.exports = {validateArmy, fitArmy, resolveLimits, troops, spells, heroes, armyCap, spellCap};
