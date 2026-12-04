'use strict';
// Battle mode: Scout -> Tactician -> Critics <-> revisions -> Chief Reviewer (or consensus) -> attack blueprint.
const { clampPoint, list, text, normalizePlan } = require('./war-util');
const { roleTitle, battleSchema } = require('./war-prompts');
const { validateArmy, fitArmy, resolveLimits, troops: troopHousing } = require('./gamedata');
const { Ledger } = require('./war-ledger');

// Methods mixed into WarRoom (see warroom.js); `this` is the WarRoom.
module.exports = {
  async battle(id, cfg, input, ctl) {
    let memory = this.memory();
    const critics = ['critic', 'critic2', 'critic3', 'critic4'].slice(0, cfg.critics);
    const history = this.pastAttacks(memory);
    let attacker = this.attackerLimits(memory, input);
    if (!resolveLimits(attacker).housing) {
      // Ask before any model call: an army cannot be marked legal without the attacker's capacity.
      await this.question(id, ctl, {
        field: 'armyCapacity',
        headline: 'What is your Town Hall level or army camp capacity?',
        message:
          "The War Room needs your own camp capacity to check the army. The enemy base's Town Hall cannot be used, because you may be attacking up or down. Enter your Town Hall, or your exact camp and spell capacity from the army screen.",
        fields: [
          { key: 'townHall', label: 'Your Town Hall' },
          { key: 'armyCapacity', label: 'Army camp capacity' },
          { key: 'spellCapacity', label: 'Spell capacity' }
        ]
      });
      memory = this.memory();
      attacker = this.attackerLimits(memory, input);
    }
    const scout = await this.call(
      id,
      cfg,
      ctl,
      'scout',
      'Map the enemy base. Return {townHall:number|null, summary:string, defenses:[{type:string,x:number,y:number,level:number|null,threat:"high"|"medium"|"low"}], clanCastle:{x:number,y:number,radius:number}|null, compartments:string, weaknesses:[string], uncertainty:string}. Include every Scattershot, Inferno Tower, Eagle Artillery, Air Defense, X-Bow, Monolith and the Town Hall you can see.',
      { request: input.request, notes: input.notes, hasScreenshot: input.images.length > 0 },
      { images: input.images, memory }
    );
    scout.defenses = list(scout.defenses).map(clampPoint);
    if (scout.clanCastle) scout.clanCastle = clampPoint(scout.clanCastle);
    this.emit(id, ctl, 'scout', {
      agent: 'scout',
      round: 1,
      headline: text(scout.summary) || 'Base mapped.',
      value: scout
    });

    const ask1 = (role, instr, data, images) => this.call(id, cfg, ctl, role, instr, data, { images, memory });
    const lim = resolveLimits(attacker),
      th = lim.townHall;
    const limits = {
      townHall: th,
      armyHousing: lim.housing,
      spellHousing: lim.spellSpace,
      capacitySource: lim.source,
      enemyTownHall: Number(scout.townHall) || null,
      housingPerTroop: troopHousing
    };
    const armyRules =
      "Use only real troop and spell names. The army must fit the attacker's own housing in armyLimits exactly (sum of count x housing per troop must not exceed armyHousing; spell space must not exceed spellHousing). The enemy Town Hall does not change your capacity. Heroes go in heroes, never in army, and each hero appears once.";
    const ledger = new Ledger();
    const resolveRule =
      'Answer every objection in openObjections whose status is "open" in resolutions: action "fixed" only if you changed the plan to address it (code compares the plan with the one the objection was raised on and rejects unchanged fixes), or "dismissed" with concrete evidence from the scout report, past attacks or player rules.';
    const reviseSchema = battleSchema.replace(
      /\}$/,
      ', response:string, resolutions:[{objection:string, action:"fixed"|"dismissed", change:string, evidence:string}]}'
    );
    let check;
    const audit = round => {
      check = validateArmy(plan, attacker);
      this.emit(id, ctl, 'guardrail', {
        round,
        violations: check.problems,
        army: {
          housing: check.housing,
          capacity: check.capacity,
          spellSpace: check.spellSpace,
          spellCapacity: check.spellCapacity,
          townHall: th,
          source: check.source,
          enemyTownHall: limits.enemyTownHall
        }
      });
    };
    const showLedger = round => {
      if (ledger.items.length)
        this.emit(id, ctl, 'objections', {
          round,
          items: ledger.public(),
          unresolved: ledger.unresolved().map(o => o.id)
        });
    };
    const revise = async (instr, data, round, headline) => {
      const revised = await ask1('tactician', instr, data, input.images);
      const { resolutions, response } = revised || {};
      plan = normalizePlan(revised);
      delete plan.resolutions;
      delete plan.response;
      ledger.answer(resolutions, plan, round);
      ledger.recheck(plan);
      this.emit(id, ctl, 'revision', {
        agent: 'tactician',
        round,
        headline: text(response) || headline || plan.strategy,
        value: plan,
        resolutions: list(resolutions)
      });
      audit(round);
      showLedger(round);
    };
    let plan = normalizePlan(
      await ask1(
        'tactician',
        'Propose the attack. Return ' +
          battleSchema +
          '. ' +
          armyRules +
          ' Spell and funnel coordinates must sit on the image. Steps are timed raid callouts from deployment to the end.',
        {
          request: input.request,
          notes: input.notes,
          scout,
          pastAttacks: history,
          player: input.player,
          armyLimits: limits
        },
        input.images
      )
    );
    this.emit(id, ctl, 'proposal', { agent: 'tactician', round: 1, headline: plan.strategy, value: plan });
    audit(1);

    let critiques = [],
      approved = false,
      round = 0;
    const allTraps = [];
    for (round = 1; round <= cfg.rounds; round++) {
      critiques = await Promise.all(
        critics.map(async role => {
          const c = await ask1(
            role,
            'Critique the attack plan. Return {approve:boolean, issues:[{severity:"high"|"medium"|"low",area:"entry"|"funnel"|"spells"|"army"|"heroes"|"timing"|"other",issue:string,fix:string,x:number|null,y:number|null}], trapZones:[{x:number,y:number,r:number,note:string}], followUp:[{objection:string,resolved:boolean,note:string}]}. Check trap zones, Clan Castle lure, funnel and pathing, spell timing, hero ability timing, army levels and player rules. For each of your own objections in openObjections that is fixed or disputed, say in followUp whether it is really resolved. Do not repeat objections that are already listed.',
            {
              request: input.request,
              scout,
              plan,
              pastAttacks: history,
              armyLimits: limits,
              armyViolations: check.problems,
              openObjections: ledger.view().filter(o => o.by === role)
            },
            input.images
          );
          c.issues = list(c.issues).map(i => (i && i.x != null ? clampPoint(i) : i));
          c.trapZones = list(c.trapZones).map(clampPoint);
          allTraps.push(...c.trapZones);
          const top = c.issues.find(i => i?.severity === 'high') || c.issues[0];
          this.emit(id, ctl, 'critique', {
            agent: role,
            round: round + 1,
            headline: c.approve
              ? 'Approves the plan.' + (top ? ' Note: ' + text(top.issue) : '')
              : text(top?.issue) || 'Requests changes.',
            value: c
          });
          return { role, c };
        })
      );
      for (const { role, c } of critiques) {
        ledger.followUp(role, c, round + 1);
        ledger.raise(role, round + 1, c, plan);
      }
      critiques = critiques.map(x => x.c);
      showLedger(round + 1);
      approved =
        !check.problems.length &&
        !ledger.unresolved().length &&
        critiques.every(c => c.approve === true && !list(c.issues).some(i => i?.severity === 'high'));
      if (approved) break;
      await revise(
        'Revise the attack to resolve the critiques and every army violation. Return ' +
          reviseSchema +
          '. ' +
          armyRules +
          ' ' +
          resolveRule +
          ' In response, summarise which objections you fixed and which you dismissed.',
        {
          request: input.request,
          scout,
          plan,
          critiques,
          openObjections: ledger.view(),
          pastAttacks: history,
          armyLimits: limits,
          armyViolations: check.problems
        },
        round + 1
      );
    }
    if (check.problems.length) {
      await revise(
        'Automated checks rejected your army. Fix every violation and keep the rest of the plan. Return ' +
          reviseSchema +
          '. ' +
          armyRules,
        {
          request: input.request,
          scout,
          plan,
          openObjections: ledger.view(),
          armyLimits: limits,
          armyViolations: check.problems
        },
        round + 1,
        'Fixed army to pass automated checks.'
      );
      if (check.problems.length) {
        if (check.problems.some(p => p.rule === 'army-capacity'))
          throw Error('Guardrails blocked the attack: ' + check.problems.map(p => p.text).join(' '));
        const fixed = fitArmy(plan, attacker);
        plan = normalizePlan(fixed.plan);
        ledger.recheck(plan);
        this.emit(id, ctl, 'guardrail', { round: round + 1, autoFixed: fixed.notes, violations: [], army: null });
        audit(round + 1);
        if (check.problems.length)
          throw Error('Guardrails blocked the attack: ' + check.problems.map(p => p.text).join(' '));
      }
    }
    const trapZones = allTraps
      .filter((z, i) => allTraps.findIndex(o => Math.hypot(o.x - z.x, o.y - z.y) < 3) === i)
      .slice(0, 24);
    let verdict;
    if (cfg.reviewer) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        verdict = await ask1(
          'reviewer',
          'Verify the final attack. Return {approved:boolean, briefing:string, ruleChecks:[{rule:string,ok:boolean,note:string}], callouts:[{time:string,call:string}], concerns:[string], objectionRulings:[{objection:string,accept:boolean,note:string}]}. The briefing is plain English for the player, under 150 words. Every high-severity objection must be fixed or dismissed with evidence; rule on each "disputed" objection in objectionRulings.',
          {
            request: input.request,
            scout,
            plan,
            critiques,
            objections: ledger.view(),
            pastAttacks: history,
            budgetUsed: ctl.meter,
            armyCheck: check,
            armyLimits: limits
          },
          input.images
        );
        ledger.rule(verdict.objectionRulings);
        const open = ledger.unresolved();
        if (verdict.approved === true && open.length) {
          // Code overrules an approval that leaves a serious objection unanswered.
          verdict = {
            ...verdict,
            approved: false,
            overruled: true,
            concerns: [
              ...list(verdict.concerns),
              ...open.map(
                o =>
                  'Unresolved objection ' +
                  o.id +
                  ' from ' +
                  (roleTitle[o.by] || o.by) +
                  ': ' +
                  o.issue +
                  (o.note ? ' (' + o.note + ')' : '')
              )
            ]
          };
        }
        this.emit(id, ctl, 'verdict', {
          agent: 'reviewer',
          round: round + 2,
          headline:
            (verdict.overruled
              ? 'Approval overruled: ' + open.length + ' objection(s) unresolved. '
              : verdict.approved
                ? 'Approved. '
                : 'Rejected. ') +
            text(verdict.overruled ? open[0].issue : verdict.briefing || list(verdict.concerns)[0]),
          value: verdict
        });
        showLedger(round + 2);
        if (verdict.approved === true || attempt === 2) break;
        await revise(
          'The Chief Reviewer rejected the plan. Fix the concerns. Return ' +
            reviseSchema +
            '. ' +
            armyRules +
            ' ' +
            resolveRule,
          {
            request: input.request,
            scout,
            plan,
            concerns: verdict.concerns,
            ruleChecks: verdict.ruleChecks,
            openObjections: ledger.view(),
            armyLimits: limits
          },
          round + 2
        );
        if (check.problems.length && !check.problems.some(p => p.rule === 'army-capacity')) {
          const fixed = fitArmy(plan, attacker);
          plan = normalizePlan(fixed.plan);
          ledger.recheck(plan);
          this.emit(id, ctl, 'guardrail', { round: round + 2, autoFixed: fixed.notes, violations: [], army: null });
          audit(round + 2);
        }
        if (check.problems.length)
          throw Error('Guardrails blocked the revised attack: ' + check.problems.map(p => p.text).join(' '));
      }
      if (ledger.unresolved().length)
        throw Error('Unresolved high-severity objections blocked the attack: ' + ledger.summary());
      if (verdict.approved !== true)
        throw Error('The Chief Reviewer did not approve the attack: ' + list(verdict.concerns).map(text).join('; '));
    } else {
      if (!approved)
        throw Error(
          'No consensus: the critics still object after ' +
            cfg.rounds +
            ' rounds. Minority report: ' +
            (ledger.unresolved().length
              ? ledger.summary()
              : critiques
                  .flatMap(c => list(c.issues))
                  .map(i => text(i?.issue))
                  .filter(Boolean)
                  .slice(0, 4)
                  .join('; '))
        );
      const brief = await ask1(
        'tactician',
        'Every critic approved. Write the player briefing. Return {briefing:string, callouts:[{time:string,call:string}]}. Under 150 words.',
        { request: input.request, plan },
        []
      );
      verdict = {
        approved: true,
        briefing: text(brief.briefing),
        callouts: list(brief.callouts),
        ruleChecks: [],
        consensus: critics.length + 1
      };
    }
    const blueprint = {
      plan,
      armyCheck: check,
      attacker: { townHall: th, armyCapacity: lim.housing, spellCapacity: lim.spellSpace, source: lim.source },
      objections: ledger.public(),
      defenses: scout.defenses,
      clanCastle: scout.clanCastle || null,
      trapZones,
      briefing: text(verdict.briefing),
      ruleChecks: list(verdict.ruleChecks),
      callouts: list(verdict.callouts).length ? list(verdict.callouts) : plan.steps,
      townHall: scout.townHall ?? null
    };
    this.emit(id, ctl, 'blueprint', blueprint);
    this.db
      .prepare('INSERT INTO war_attacks(run_id,created,base,plan) VALUES(?,?,?,?)')
      .run(
        id,
        Date.now(),
        text(scout.summary).slice(0, 400) + (scout.townHall ? ' (TH' + scout.townHall + ')' : ''),
        JSON.stringify(plan)
      );
    this.council.event(id, 'decision', {
      decision: blueprint.briefing || plan.strategy,
      rubric: {},
      mode: cfg.reviewer ? 'reviewed' : 'consensus'
    });
    this.council.state(id, 'complete');
  },

  async callout(id, frame, note) {
    const run = this.council.read(id);
    const blueprint = run.events.findLast(e => e.kind === 'blueprint')?.data;
    if (!blueprint) throw Error('Plan the attack before asking for live callouts.');
    const cfg = run.config,
      memory = this.memory();
    const ctl = { abort: new AbortController(), paused: false, overrides: [], meter: { calls: 0, tokens: 0 } };
    const images = frame?.data && /^image\/(png|jpeg|webp)$/.test(frame.mime) ? [frame] : [];
    const c = await this.call(
      id,
      { ...cfg, budget: { maxCalls: 1, maxTokens: 1e9 } },
      ctl,
      'tactician',
      'This is a live raid frame. Give the single most important next action now. Return {call:string, x:number|null, y:number|null, urgency:"now"|"soon"|"later", why:string}. Keep call under 15 words.',
      { plan: blueprint.plan, callouts: blueprint.callouts, note: text(note) },
      { images, memory }
    );
    if (c.x != null) Object.assign(c, clampPoint(c));
    this.council.event(id, 'callout', { agent: 'tactician', headline: text(c.call), value: c, meter: ctl.meter });
    if (images.length) {
      const idx = (this.db.prepare('SELECT MAX(idx) m FROM war_assets WHERE run_id=?').get(id).m ?? -1) + 1;
      this.db.prepare('INSERT INTO war_assets VALUES(?,?,?,?)').run(id, idx, frame.mime, frame.data);
    }
    return c;
  }
};
