'use strict';
const { num, list, text } = require('./war-util');
const { roleTitle } = require('./war-prompts');

// ---- objection ledger: every high-severity objection must end verified-fixed or dismissed with accepted evidence ----
const planAreas = {
  entry: ['entry'],
  funnel: ['funnel'],
  spells: ['spells'],
  army: ['army'],
  heroes: ['heroes'],
  timing: ['steps', 'spells', 'heroes'],
  other: ['army', 'heroes', 'spells', 'entry', 'funnel', 'steps']
};
function areaOf(issue) {
  const a = text(issue?.area).toLowerCase().trim();
  if (planAreas[a]) return a;
  const t = (text(issue?.issue) + ' ' + text(issue?.fix)).toLowerCase();
  if (/\b(entry|enter|entering|deploy(ment)? (side|point)|approach|attack from|side)\b/.test(t)) return 'entry';
  if (/\b(funnel|pathing|path)\b/.test(t)) return 'funnel';
  if (/\b(spells?|heal(ing|s)?|rage|freeze|jump|poison|earthquake|invisibility|invis|overgrowth|recall)\b/.test(t))
    return 'spells';
  if (/\b(hero|heroes|queen|king|warden|champion|prince|ability)\b/.test(t)) return 'heroes';
  if (/\b(army|troops?|housing|units?|composition)\b/.test(t)) return 'army';
  if (/\b(timing|delay|early|late|callouts?)\b/.test(t)) return 'timing';
  return 'other';
}
function snapshot(plan, fields) {
  return JSON.stringify(fields.map(f => plan?.[f] ?? null));
}
function changedIn(base, plan, area) {
  return snapshot(base, planAreas[area]) !== snapshot(plan, planAreas[area]);
}
const settled = o => o.status === 'fixed' || o.status === 'dismissed';
function publicObjection(o) {
  const { baseline, ...rest } = o;
  return { ...rest, before: o.area === 'entry' ? baseline?.entry || null : null };
}

class Ledger {
  constructor() {
    this.items = [];
  }
  // Record new high-severity objections against the plan they were raised on.
  raise(role, round, critique, plan) {
    for (const i of list(critique.issues)) {
      if (i?.severity !== 'high') continue;
      const area = areaOf(i),
        issue = text(i.issue).trim();
      if (!issue) continue;
      const norm = issue.toLowerCase().replace(/\W+/g, ' ').slice(0, 60);
      const dup = this.items.find(
        o => o.by === role && o.area === area && o.issue.toLowerCase().replace(/\W+/g, ' ').slice(0, 60) === norm
      );
      if (dup) {
        if (dup.status !== 'open') {
          dup.status = 'open';
          dup.note = 'Raised again by ' + (roleTitle[role] || role) + ' in round ' + round + '.';
        }
        continue;
      }
      this.items.push({
        id: 'O' + (this.items.length + 1),
        by: role,
        round,
        severity: 'high',
        area,
        issue,
        fix: text(i.fix),
        x: i.x == null ? null : num(i.x, 0, 100, 50),
        y: i.y == null ? null : num(i.y, 0, 100, 50),
        status: 'open',
        note: '',
        resolution: null,
        baseline: JSON.parse(JSON.stringify(plan))
      });
    }
  }
  // Critics confirm or reject earlier resolutions of their own objections.
  followUp(role, critique, round) {
    for (const f of list(critique.followUp)) {
      const o = this.items.find(x => x.id === text(f?.objection).trim().toUpperCase());
      if (!o || o.by !== role || o.status === 'open') continue;
      if (f.resolved === true) {
        if (o.status === 'disputed') {
          o.status = 'dismissed';
          o.resolution = { ...o.resolution, acceptedBy: roleTitle[role] || role, round };
        }
      } else if (f.resolved === false) {
        o.status = 'open';
        o.note =
          (roleTitle[role] || role) +
          ' rejected the resolution in round ' +
          round +
          ': ' +
          (text(f.note) || 'not resolved') +
          '.';
      }
    }
  }
  // The Tactician answers each open objection; code verifies claimed fixes against the plan the objection was raised on.
  answer(resolutions, plan, round) {
    for (const o of this.items) {
      if (o.status !== 'open') continue;
      const r = list(resolutions).find(x => text(x?.objection).trim().toUpperCase() === o.id);
      if (!r) {
        o.note = 'The Tactician did not answer this objection in round ' + round + '.';
        continue;
      }
      const action = text(r.action).toLowerCase();
      if (action === 'fixed') {
        if (changedIn(o.baseline, plan, o.area)) {
          o.status = 'fixed';
          o.note = '';
          o.resolution = {
            action: 'fixed',
            change: text(r.change),
            verified: 'The ' + o.area + ' changed from the plan the objection was raised on.',
            round
          };
        } else
          o.note =
            'Claimed fixed in round ' +
            round +
            ', but the ' +
            o.area +
            ' is unchanged from the plan the objection was raised on.';
      } else if (action === 'dismissed') {
        const evidence = text(r.evidence).trim();
        if (evidence.length < 15) o.note = 'Dismissed in round ' + round + ' without evidence.';
        else {
          o.status = 'disputed';
          o.note = '';
          o.resolution = { action: 'dismissed', evidence, round };
        }
      } else o.note = 'Unclear answer in round ' + round + '; use "fixed" or "dismissed".';
    }
  }
  // The Chief Reviewer rules on dismissals no critic has accepted yet.
  rule(rulings) {
    for (const r of list(rulings)) {
      const o = this.items.find(x => x.id === text(r?.objection).trim().toUpperCase());
      if (!o || o.status !== 'disputed') continue;
      if (r.accept === true) {
        o.status = 'dismissed';
        o.resolution = { ...o.resolution, acceptedBy: 'Chief Reviewer', note: text(r.note) };
      } else {
        o.status = 'open';
        o.note = 'Chief Reviewer rejected the dismissal: ' + (text(r.note) || 'evidence not convincing') + '.';
      }
    }
  }
  // A later revision must not quietly undo a verified fix.
  recheck(plan) {
    for (const o of this.items)
      if (o.status === 'fixed' && !changedIn(o.baseline, plan, o.area)) {
        o.status = 'open';
        o.note = 'A later revision put the ' + o.area + ' back the way it was when the objection was raised.';
      }
  }
  unresolved() {
    return this.items.filter(o => !settled(o));
  }
  view() {
    return this.items.map(o => ({
      id: o.id,
      by: o.by,
      area: o.area,
      issue: o.issue,
      fix: o.fix,
      status: o.status,
      note: o.note,
      resolution: o.resolution
    }));
  }
  public() {
    return this.items.map(publicObjection);
  }
  summary() {
    return this.unresolved()
      .map(
        o => o.id + ' (' + (roleTitle[o.by] || o.by) + ', ' + o.area + '): ' + o.issue + (o.note ? ' — ' + o.note : '')
      )
      .join(' ');
  }
}

module.exports = { Ledger, areaOf, planAreas };
