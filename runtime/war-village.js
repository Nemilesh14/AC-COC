'use strict';
// Village mode: Scout -> Economy -> code scheduler and rule checks -> Critics <-> revisions -> Chief Reviewer -> timeline.
const { num, list, text, normalizeSchedule } = require('./war-util');
const { scheduleSchema } = require('./war-prompts');
const { summarizeVillage, accountProfile, maxedViolations } = require('./coc');
const { packSchedule, scheduleMoves, unlocks } = require('./war-scheduler');
const { checkSchedule } = require('./war-guardrails');
const { warWindows } = require('./war-windows');

// Methods mixed into WarRoom (see warroom.js); `this` is the WarRoom.
module.exports = {
  async village(id, cfg, input, ctl) {
    const memory = this.memory(),
      critics = ['critic', 'critic2', 'critic3', 'critic4'].slice(0, cfg.critics);
    let war = warWindows(memory.war);
    const village = summarizeVillage(input.village);
    // The Clash of Clans API gives every hero, troop, spell, pet and equipment level, but no buildings, builders or timers.
    const account = accountProfile(input.player);
    if (account) this.emit(id, ctl, 'account', { agent: 'system', source: 'Clash of Clans API', ...account });
    const ask1 = (role, instr, data, images = []) => this.call(id, cfg, ctl, role, instr, data, { images, memory });
    const state = await ask1(
      'scout',
      'Read the village state. Return {townHall:number|null, summary:string, builders:{total:number, busy:[{track:"builder1".."builderN", target:string, remainingHours:number}]}, lab:{busy:boolean,target:string,remainingHours:number}, petHouse:{exists:boolean,busy:boolean,target:string,remainingHours:number}, heroes:[{name:string,level:number,upgrading:boolean,remainingHours:number}], resources:{gold:number|null,elixir:number|null,darkElixir:number|null}, idle:[string], uncertainty:string}. Use the export summary, player API data, screenshots and notes. Do not invent levels.',
      { request: input.request, village, account, notes: input.notes },
      input.images
    );
    this.emit(id, ctl, 'scout', {
      agent: 'scout',
      round: 1,
      headline: text(state.summary) || 'Village read.',
      value: state
    });
    const busy = [
      ...list(state.builders?.busy).map(b => ({
        track: text(b.track),
        target: text(b.target),
        remainingHours: num(b.remainingHours, 0, 24 * 60, 0)
      })),
      ...(state.lab?.busy
        ? [
            {
              track: 'lab',
              target: text(state.lab.target),
              remainingHours: num(state.lab.remainingHours, 0, 24 * 60, 0)
            }
          ]
        : []),
      ...(state.petHouse?.busy
        ? [
            {
              track: 'pet',
              target: text(state.petHouse.target),
              remainingHours: num(state.petHouse.remainingHours, 0, 24 * 60, 0)
            }
          ]
        : [])
    ];
    const builderCount = num(state.builders?.total, 1, 7, 0) || busy.filter(b => b.track.startsWith('builder')).length;
    const townHall =
      Number(state.townHall || village?.townHall || memory.profile?.townHall || input.player?.townHall) || null;
    // Pet House and Blacksmith get their own lanes when the village has them (or when the Town Hall is unknown).
    const has = w => (w === 'pet' && state.petHouse?.exists === true) || !townHall || townHall >= unlocks[w].th;
    const tracks = [
      ...Array.from({ length: builderCount }, (_, i) => 'builder' + (i + 1)),
      'lab',
      ...['pet', 'blacksmith'].filter(has)
    ];
    const context = {
      request: input.request,
      villageState: state,
      tracks,
      village,
      account,
      notes: input.notes,
      warSchedule: war,
      nowIso: new Date().toISOString(),
      busyTracks: busy
    };
    const pack = proposal => packSchedule(proposal, tracks, busy, war, memory.rules, { townHall });
    let proposal, schedule, violations;
    const plan = (raw, agent, round, headline, extra = {}) => {
      const before = schedule;
      proposal = normalizeSchedule(raw);
      schedule = pack(proposal);
      violations = [
        ...checkSchedule(schedule, memory.rules, war, busy, tracks),
        ...maxedViolations(schedule.items, account)
      ];
      const moves = scheduleMoves(before, schedule);
      this.emit(id, ctl, before ? 'revision' : 'proposal', {
        agent,
        round,
        headline: headline || schedule.summary,
        value: schedule,
        moves,
        ...extra
      });
      this.emit(id, ctl, 'guardrail', { violations, windows: war.windows, deferred: schedule.deferred });
    };
    // A war-time override changes the war window; code re-places the same upgrades immediately, no model call needed.
    const followWar = round => {
      if (!ctl.war) return;
      const next = ctl.war;
      ctl.war = null;
      war = warWindows(next);
      context.warSchedule = war;
      plan(
        proposal,
        'scheduler',
        round,
        'War window moved by commander override. Re-placed ' + schedule.items.length + ' upgrades.',
        { override: next }
      );
    };
    plan(
      await ask1(
        'economy',
        'Propose a prioritised upgrade plan for the next 14 days. Return ' +
          scheduleSchema +
          '.' +
          (account
            ? ' account holds every hero, lab troop and spell, pet and equipment level with its maximum from the Clash of Clans API: only propose lab, hero, pet and equipment upgrades for items below their maximum, name them exactly as in account, and favour the heroes and units the player needs for war. Code rejects upgrades for items already at maximum.'
            : ''),
        context
      ),
      'economy',
      1
    );
    followWar(1);
    let critiques = [],
      approved = false,
      round;
    for (round = 1; round <= cfg.rounds; round++) {
      critiques = await Promise.all(
        critics.map(async role => {
          const c = await ask1(
            role,
            'Critique the upgrade schedule. Return {approve:boolean, issues:[{severity:"high"|"medium"|"low",item:string,issue:string,fix:string}]}. Check idle builders or lab, hero availability for war, resource and storage caps, loot efficiency, magic item use and player rules. Automated rule violations are listed in guardrailViolations; any violation is a high-severity issue. Upgrades the scheduler could not place are in schedule.deferred with the reason.',
            { ...context, schedule, guardrailViolations: violations }
          );
          const top = list(c.issues).find(i => i?.severity === 'high') || list(c.issues)[0];
          this.emit(id, ctl, 'critique', {
            agent: role,
            round: round + 1,
            headline: c.approve
              ? 'Approves the schedule.' + (top ? ' Note: ' + text(top.issue) : '')
              : text(top?.issue) || 'Requests changes.',
            value: c
          });
          return c;
        })
      );
      followWar(round + 1);
      approved =
        !violations.length &&
        critiques.every(c => c.approve === true && !list(c.issues).some(i => i?.severity === 'high'));
      if (approved) break;
      const revised = await ask1(
        'economy',
        'Revise the upgrade plan to resolve every critique and every guardrail violation (add upgrades for idle workers, reorder priorities). Return ' +
          scheduleSchema.replace(/\}$/, ', response:string}') +
          '.',
        { ...context, schedule, critiques, guardrailViolations: violations }
      );
      plan(revised, 'economy', round + 1, text(revised.response));
      followWar(round + 1);
    }
    if (violations.length) {
      const fixed = await ask1(
        'economy',
        'Automated checks rejected the schedule. Fix every violation in guardrailViolations and keep the rest. Return ' +
          scheduleSchema.replace(/\}$/, ', response:string}') +
          '.',
        { ...context, schedule, guardrailViolations: violations }
      );
      plan(fixed, 'economy', round + 1, text(fixed.response) || 'Fixed schedule to pass automated checks.');
      followWar(round + 1);
      if (violations.length) throw Error('Guardrails blocked the schedule: ' + violations.map(v => v.text).join(' '));
    }
    let verdict;
    if (cfg.reviewer) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        verdict = await ask1(
          'reviewer',
          'Verify the final upgrade schedule. Return {approved:boolean, briefing:string, ruleChecks:[{rule:string,ok:boolean,note:string}], concerns:[string]}. The briefing is plain English for the player, under 150 words, starting with what to do right now. Mention any deferred upgrade and why.',
          { ...context, schedule, critiques, guardrailViolations: violations, budgetUsed: ctl.meter }
        );
        followWar(round + 1 + attempt);
        if (verdict.approved === true && violations.length)
          verdict = {
            ...verdict,
            approved: false,
            overruled: true,
            concerns: [...list(verdict.concerns), ...violations.map(v => v.text)]
          };
        this.emit(id, ctl, 'verdict', {
          agent: 'reviewer',
          round: round + 1 + attempt,
          headline:
            (verdict.overruled
              ? 'Approval overruled by rule checks. '
              : verdict.approved
                ? 'Approved. '
                : 'Rejected. ') + text(verdict.briefing || list(verdict.concerns)[0]),
          value: verdict
        });
        if (verdict.approved === true || attempt === 2) break;
        const revised = await ask1(
          'economy',
          'The Chief Reviewer rejected the schedule. Resolve every concern. Return ' +
            scheduleSchema.replace(/\}$/, ', response:string}') +
            '.',
          { ...context, schedule, concerns: verdict.concerns, reviewerBriefing: verdict.briefing }
        );
        plan(revised, 'economy', round + 1 + attempt, text(revised.response));
        followWar(round + 1 + attempt);
        if (violations.length)
          throw Error('Guardrails blocked the revised schedule: ' + violations.map(v => v.text).join(' '));
      }
      if (verdict.approved !== true)
        throw Error('The Chief Reviewer did not approve the schedule: ' + list(verdict.concerns).map(text).join('; '));
    } else {
      if (!approved) throw Error('No consensus on the schedule after ' + cfg.rounds + ' rounds.');
      const brief = await ask1(
        'economy',
        'Every critic approved. Write the player briefing. Return {briefing:string}. Under 150 words, starting with what to do right now.',
        { schedule }
      );
      verdict = { approved: true, briefing: text(brief.briefing), ruleChecks: [] };
    }
    const first = this.council.read(id).events.find(e => e.kind === 'proposal')?.data.value;
    this.emit(id, ctl, 'schedule', {
      ...schedule,
      windows: war.windows,
      violations,
      briefing: text(verdict.briefing),
      ruleChecks: list(verdict.ruleChecks),
      busy,
      moves: scheduleMoves(first, schedule)
    });
    this.council.event(id, 'decision', {
      decision: text(verdict.briefing) || schedule.summary,
      rubric: {},
      mode: cfg.reviewer ? 'reviewed' : 'consensus'
    });
    this.council.state(id, 'complete');
  }
};
