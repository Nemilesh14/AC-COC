'use strict';
// Agent personas, output schemas and default team settings for the War Room.
const defaults = {
  seats: {
    scout: 'ollama/qwen3-vl:4b-instruct',
    tactician: 'ollama/qwen3:4b-instruct',
    critic: 'ollama/gemma4:e2b',
    economy: 'ollama/qwen3:4b-instruct',
    reviewer: 'ollama/qwen3:4b-instruct'
  },
  critics: 1,
  reviewer: true,
  rounds: 2,
  reasoning: 'standard',
  parallel: 4,
  effort: {},
  accounts: [],
  budget: { maxCalls: 24, maxTokens: 150000 }
};
const defaultRules = [
  {
    id: 'hero-war',
    kind: 'noHeroDuringWar',
    text: 'No hero upgrades that leave a hero down during war or Clan War League.',
    enabled: true
  },
  { id: 'offense-first', kind: 'offenseFirst', text: 'Prioritise offense upgrades over defenses.', enabled: false },
  {
    id: 'no-idle',
    kind: 'noIdle',
    text: 'Keep every free builder and the Laboratory working; nothing sits idle for more than 2 hours.',
    enabled: true
  },
  {
    id: 'no-double-book',
    kind: 'noDoubleBooking',
    text: 'Never schedule two upgrades on the same builder, lab or pet house at once.',
    enabled: true
  }
];
const persona = {
  scout:
    'You are the Scout Agent of a Clash of Clans War Room. You read base screenshots and village data precisely. Report only what you can see or what the data states; mark anything uncertain. Coordinates are percentages of the image: x from the left edge, y from the top edge, both 0-100.',
  tactician:
    'You are the Battle Tactician Agent of a Clash of Clans War Room. You design attacks the player can actually execute with their real troop, spell and hero levels. Never repeat a strategy that memory shows failed on a similar base. Coordinates are image percentages (0-100).',
  critic:
    'You are the Critic Agent of a Clash of Clans War Room. Your job is to find what will go wrong: trap zones (giant bombs, seeking air mines, springs), Clan Castle troops, pathing and funnel failures, spell timing errors, hero ability timing, and violations of the player rules. Do not rubber-stamp. Approve only if the plan is sound.',
  economy:
    'You are the Upgrade and Economy Agent of a Clash of Clans War Room. You schedule builders, the Laboratory, Pet House, Blacksmith, Hero upgrades, magic items and loot so nothing sits idle, while strictly obeying the war schedule and player rules. Times are hours from now.',
  reviewer:
    'You are the Chief Reviewer of a Clash of Clans War Room. You verify the final proposal against the evidence, the critiques, the player rules, memory of past results and the cost budget. You approve only verified recommendations and write the plain-English briefing for the player.'
};
const roleTitle = {
  scout: 'Scout',
  tactician: 'Battle Tactician',
  critic: 'Critic',
  critic2: 'Critic 2',
  critic3: 'Critic 3',
  critic4: 'Critic 4',
  economy: 'Upgrade & Economy',
  reviewer: 'Chief Reviewer'
};

const battleSchema =
  '{strategy:string, army:[{unit:string,count:number}], heroes:[{hero:string,ability:string}], spells:[{spell:string,count:number,x:number,y:number,timing:string}], entry:{x:number,y:number,direction:string}, funnel:[{x:number,y:number,note:string}], steps:[{time:string,call:string}], expectedStars:number, risks:[string]}';
const scheduleSchema =
  '{summary:string, items:[{id:string, worker:"builder"|"lab"|"pet"|"blacksmith", target:string, category:"hero"|"offense"|"defense"|"resource"|"wall"|"lab"|"equipment"|"other", durationHours:number, cost:string, reason:string}], magicItems:[{item:string,use:string,reason:string}], lootPlan:string}. List items in priority order (most important first). Do not include upgrades that are already in progress. The War Room scheduler assigns start times and builders automatically, keeping heroes out of war windows and every builder and the lab busy, so list enough upgrades to keep every free worker busy for 14 days';

module.exports = { defaults, defaultRules, persona, roleTitle, battleSchema, scheduleSchema };
