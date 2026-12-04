'use strict';
// Clash of Clans AI War Room: specialised agents scout, plan, critique and verify battle and village decisions.
const { randomUUID } = require('node:crypto');
const { ask, splitSeat, nativeReasoning } = require('./providers');
const { num, list, text, BudgetError, StopError } = require('./war-util');
const { defaults, defaultRules, persona, roleTitle } = require('./war-prompts');
const { checkSchedule } = require('./war-guardrails');
const { packSchedule, scheduleMoves } = require('./war-scheduler');
const { warWindows, parseWarOverride } = require('./war-windows');

class WarRoom {
  constructor(council, services = {}) {
    this.ask = services.ask || ask;
    this.council = council;
    this.slots = new Map();
    this.db = council.db;
    this.controls = new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS war_memory(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS war_assets(run_id TEXT NOT NULL, idx INTEGER NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(run_id,idx));
      CREATE TABLE IF NOT EXISTS war_attacks(id INTEGER PRIMARY KEY, run_id TEXT, created INTEGER NOT NULL, base TEXT, plan TEXT, stars INTEGER, destruction INTEGER, notes TEXT);`);
  }
  // ---- memory ----
  memory() {
    const rows = Object.fromEntries(
      this.db
        .prepare('SELECT key,value FROM war_memory')
        .all()
        .map(r => [r.key, JSON.parse(r.value)])
    );
    const attacks = this.db
      .prepare('SELECT id,run_id,created,base,plan,stars,destruction,notes FROM war_attacks ORDER BY id DESC LIMIT 30')
      .all();
    return { profile: rows.profile || {}, rules: rows.rules || defaultRules, war: rows.war || {}, attacks };
  }
  remember(key, value) {
    if (!['profile', 'rules', 'war'].includes(key)) throw Error('Unknown memory section.');
    if (key === 'rules') {
      if (!Array.isArray(value)) throw Error('Rules must be a list.');
      value = value
        .slice(0, 40)
        .map((r, i) => ({
          id: text(r.id) || 'rule-' + i,
          kind: ['noHeroDuringWar', 'offenseFirst', 'noDoubleBooking', 'noIdle'].includes(r.kind) ? r.kind : 'text',
          text: text(r.text).slice(0, 300),
          enabled: r.enabled !== false
        }))
        .filter(r => r.text);
    }
    this.db
      .prepare('INSERT INTO war_memory(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(key, JSON.stringify(value));
    return this.memory();
  }
  outcome(runId, { stars, destruction, notes }) {
    const row = this.db.prepare('SELECT id FROM war_attacks WHERE run_id=?').get(runId);
    if (!row) throw Error('This run has no recorded attack plan.');
    this.db
      .prepare('UPDATE war_attacks SET stars=?, destruction=?, notes=? WHERE id=?')
      .run(num(stars, 0, 3, 0), num(destruction, 0, 100, 0), text(notes).slice(0, 1000), row.id);
    this.council.event(runId, 'outcome', {
      stars: num(stars, 0, 3, 0),
      destruction: num(destruction, 0, 100, 0),
      notes: text(notes).slice(0, 1000)
    });
    return this.memory();
  }
  asset(runId, idx) {
    return this.db.prepare('SELECT mime,data FROM war_assets WHERE run_id=? AND idx=?').get(runId, idx) || null;
  }

  // ---- concurrency: a global cap per run plus an instance cap per CLI account ----
  async acquire(key, cap) {
    const slot = this.slots.get(key) || this.slots.set(key, { active: 0, queue: [] }).get(key);
    if (slot.active >= cap) await new Promise(r => slot.queue.push(r));
    slot.active++;
    return () => {
      slot.active--;
      slot.queue.shift()?.();
    };
  }

  // ---- run control ----
  control(id) {
    const c = this.controls.get(id);
    if (!c) throw Error('This run is not active.');
    return c;
  }
  pause(id) {
    const c = this.control(id);
    if (!c.paused) {
      c.paused = true;
      c.gate = new Promise(r => (c.release = r));
      this.council.event(id, 'paused', {});
      this.council.state(id, 'paused');
    }
  }
  resume(id) {
    const c = this.control(id);
    if (c.paused) {
      c.paused = false;
      c.release();
      this.council.event(id, 'resumed', {});
      this.council.state(id, c.pending ? 'paused' : 'running');
    } else if (c.pending) throw Error("Answer the War Room's question to continue.");
  }
  stop(id) {
    const c = this.control(id);
    c.abort.abort(new StopError('Stopped by the player.'));
    if (c.paused) {
      c.paused = false;
      c.release();
    }
  }
  override(id, instruction) {
    const c = this.control(id),
      value = text(instruction).trim().slice(0, 1000);
    if (!value) throw Error('Write an instruction for the agents.');
    c.overrides.push(value);
    const war = c.kind === 'village' ? parseWarOverride(value) : null;
    if (war) c.war = war;
    this.council.event(id, 'override', { text: value, ...(war ? { war } : {}) });
  }
  async gate(c) {
    if (c.paused) await c.gate;
    c.abort.signal.throwIfAborted();
  }

  // ---- runs ----
  create(kind, request, attachments = {}, config = {}) {
    if (!['battle', 'village'].includes(kind)) throw Error('Unknown War Room mode.');
    request = text(request).trim();
    if (!request) throw Error('Describe what the War Room should decide.');
    const cfg = structuredClone({
      ...defaults,
      ...config,
      seats: { ...defaults.seats, ...config.seats },
      budget: { ...defaults.budget, ...config.budget }
    });
    cfg.critics = num(cfg.critics, 1, 4, 1);
    cfg.rounds = num(cfg.rounds, 1, 3, 2);
    cfg.parallel = num(cfg.parallel, 1, 8, 4);
    for (const role of ['scout', 'tactician', 'critic', 'economy', 'reviewer']) splitSeat(cfg.seats[role]);
    const images = list(attachments.images)
      .slice(0, 4)
      .filter(i => /^image\/(png|jpeg|webp)$/.test(i?.mime) && typeof i.data === 'string' && i.data.length < 12e6);
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,NULL)')
      .run(
        id,
        ':' + kind + ':',
        '',
        '',
        request,
        JSON.stringify({ ...cfg, kind, hostPid: process.pid, images: images.length }),
        'running'
      );
    images.forEach((img, i) =>
      this.db.prepare('INSERT INTO war_assets VALUES(?,?,?,?)').run(id, i, img.mime, img.data)
    );
    const ctl = {
      kind,
      started: Date.now(),
      abort: new AbortController(),
      paused: false,
      overrides: [],
      meter: { calls: 0, tokens: 0 }
    };
    this.controls.set(id, ctl);
    const input = {
      request,
      images,
      village: text(attachments.village).slice(0, 200000),
      player: attachments.player || null,
      notes: text(attachments.notes).slice(0, 4000)
    };
    const job = kind === 'battle' ? this.battle(id, cfg, input, ctl) : this.village(id, cfg, input, ctl);
    job
      .catch(error => {
        const stopped = error instanceof StopError || ctl.abort.signal.aborted;
        this.council.event(id, stopped ? 'stopped' : 'error', {
          message: stopped ? 'Stopped by the player.' : error.message,
          budget: error instanceof BudgetError
        });
        this.council.state(id, stopped ? 'stopped' : 'blocked');
      })
      .finally(() => this.controls.delete(id));
    return id;
  }

  async call(id, cfg, ctl, role, instruction, input, { images = [], memory } = {}) {
    await this.gate(ctl);
    const seatKey = role.startsWith('critic') ? (cfg.seats[role] ? role : 'critic') : role;
    const personaKey = role.startsWith('critic') ? 'critic' : role;
    const seat = cfg.seats[seatKey];
    const parsed = splitSeat(seat);
    const account = parsed.account ? list(cfg.accounts).find(a => a.id === parsed.account) : null;
    if (parsed.account && !account)
      throw Error(roleTitle[role] + ' uses an account that no longer exists. Pick another in War Room team.');
    const effort = cfg.effort?.[seatKey] || cfg.effort?.[personaKey] || null;
    if (ctl.meter.calls + 1 > cfg.budget.maxCalls)
      throw new BudgetError(
        'Call budget reached (' +
          cfg.budget.maxCalls +
          ' model calls). Raise the budget in War Room settings to continue.'
      );
    if (ctl.meter.tokens >= cfg.budget.maxTokens)
      throw new BudgetError(
        'Token budget reached (' +
          ctl.meter.tokens +
          ' of ' +
          cfg.budget.maxTokens +
          '). Raise the budget in War Room settings to continue.'
      );
    const reasoning =
      cfg.reasoning === 'high' || effort === 'high'
        ? await nativeReasoning(seat, ctl.abort.signal).catch(() => ({}))
        : {};
    const payload = {
      ...input,
      playerRules: memory.rules.filter(r => r.enabled).map(r => r.text),
      playerProfile: memory.profile
    };
    if (ctl.overrides.length) payload.commanderOverrides = ctl.overrides.slice();
    ctl.meter.calls++;
    const prompt =
      persona[personaKey] +
      ' ' +
      instruction +
      (ctl.overrides.length
        ? ' The player has issued commander overrides; they take priority over your own judgement unless they break a game rule.'
        : '');
    // Per-agent meter for the run summary: calls, tokens in and out, and time spent waiting on the model.
    const agentMeter = (ctl.meter.agents ||= {})[role] ||= { seat, calls: 0, input: 0, output: 0, ms: 0 };
    agentMeter.calls++;
    const once = async () => {
      const releaseRun = await this.acquire('run:' + id, cfg.parallel);
      const releaseAccount = await this.acquire(
        'account:' + (account?.id || parsed.provider),
        num(account?.maxInstances, 1, 8, account ? 2 : 8)
      );
      const started = Date.now();
      try {
        return await this.ask(seat, prompt, payload, p => this.council.keys(p), ctl.abort.signal, reasoning, {
          images,
          account,
          effort,
          role,
          onUsage: u => {
            ctl.meter.tokens += (u.input || 0) + (u.output || 0);
            agentMeter.input += u.input || 0;
            agentMeter.output += u.output || 0;
          }
        });
      } finally {
        agentMeter.ms += Date.now() - started;
        releaseAccount();
        releaseRun();
      }
    };
    let result;
    try {
      result = await once();
    } catch (error) {
      // Small models sometimes loop or emit broken JSON; one clean retry is cheap compared to a dead run.
      if (
        ctl.abort.signal.aborted ||
        !/invalid JSON|reason length|longer than 8 minutes|stopped streaming|failed \(exit|exited with code/i.test(
          error.message
        )
      )
        throw error;
      if (ctl.meter.calls + 1 > cfg.budget.maxCalls) throw error;
      ctl.meter.calls++;
      agentMeter.calls++;
      this.council.event(id, 'retry', { agent: role, message: error.message });
      result = await once();
    }
    await this.gate(ctl);
    return result;
  }
  emit(id, ctl, kind, data) {
    const elapsedMs = ctl.started ? Date.now() - ctl.started : undefined;
    this.council.event(id, kind, { ...data, meter: { ...ctl.meter, elapsedMs } });
  }

  pastAttacks(memory) {
    return memory.attacks
      .filter(a => a.stars != null)
      .slice(0, 8)
      .map(a => ({
        when: new Date(a.created).toISOString().slice(0, 10),
        base: a.base,
        strategy: JSON.parse(a.plan || '{}').strategy,
        stars: a.stars,
        destruction: a.destruction,
        notes: a.notes,
        failed: a.stars < 2
      }));
  }

  // The attacker's own capacity. The enemy base's Town Hall is never used: a TH12 attacking a TH15 still has TH12 camps.
  attackerLimits(memory, input) {
    const p = memory.profile || {};
    return {
      townHall: Number(p.townHall || p.player?.townHall || input.player?.townHall) || null,
      armyCapacity: Number(p.armyCapacity) || null,
      spellCapacity: Number(p.spellCapacity) || null
    };
  }

  // Pause the run until the player answers. Stop still works while waiting.
  async question(id, ctl, q) {
    const asked = new Promise((resolve, reject) => {
      ctl.pending = { ...q, resolve };
      ctl.abort.signal.addEventListener('abort', () => reject(ctl.abort.signal.reason), { once: true });
    });
    this.council.event(id, 'question', { agent: 'system', ...q });
    this.council.state(id, 'paused');
    return asked;
  }
  answer(id, values = {}) {
    const c = this.control(id);
    if (!c.pending) throw Error('No question is waiting for an answer.');
    const th = values.townHall == null || values.townHall === '' ? null : Number(values.townHall);
    const army = values.armyCapacity == null || values.armyCapacity === '' ? null : Number(values.armyCapacity);
    const spellsCap = values.spellCapacity == null || values.spellCapacity === '' ? null : Number(values.spellCapacity);
    if (th != null && !(Number.isInteger(th) && th >= 1 && th <= 18))
      throw Error('Town Hall must be a whole number from 1 to 18.');
    if (army != null && !(Number.isInteger(army) && army >= 20 && army <= 400))
      throw Error('Army camp capacity must be a whole number from 20 to 400.');
    if (spellsCap != null && !(Number.isInteger(spellsCap) && spellsCap >= 1 && spellsCap <= 20))
      throw Error('Spell capacity must be a whole number from 1 to 20.');
    if (!th && !army) throw Error('Enter your Town Hall level or your total army camp capacity.');
    const value = {
      ...(th ? { townHall: th } : {}),
      ...(army ? { armyCapacity: army } : {}),
      ...(spellsCap ? { spellCapacity: spellsCap } : {})
    };
    // Remember it so the next attack does not ask again.
    this.remember('profile', { ...this.memory().profile, ...value });
    const pending = c.pending;
    c.pending = null;
    this.council.event(id, 'answer', {
      agent: 'player',
      headline: [
        value.townHall ? 'Town Hall ' + value.townHall : '',
        value.armyCapacity ? 'camps hold ' + value.armyCapacity : '',
        value.spellCapacity ? 'spells hold ' + value.spellCapacity : ''
      ]
        .filter(Boolean)
        .join(' · '),
      value
    });
    if (!c.paused) this.council.state(id, 'running');
    pending.resolve(value);
    return value;
  }
}
// Battle and village flows live in their own files and run as WarRoom methods.
Object.assign(WarRoom.prototype, require('./war-battle'), require('./war-village'));

module.exports = {
  WarRoom,
  defaults,
  defaultRules,
  checkSchedule,
  packSchedule,
  scheduleMoves,
  parseWarOverride,
  warWindows,
  roleTitle
};
