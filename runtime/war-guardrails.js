'use strict';
const { list, text } = require('./war-util');

// Deterministic guardrails. These cannot be talked around by a model.
function checkSchedule(schedule, rules, war, busy = [], tracks = []) {
  const violations = [];
  const enabled = kind => rules.some(r => r.enabled && r.kind === kind);
  const items = schedule.items;
  if (enabled('noHeroDuringWar') && war?.windows?.length) {
    for (const item of items) {
      if (item.category !== 'hero') continue;
      const end = item.startHours + item.durationHours;
      const clash = war.windows.find(w => item.startHours < w.end && end > w.start);
      if (clash)
        violations.push({
          rule: 'hero-war',
          item: item.id,
          text:
            item.target +
            ' would be upgrading during ' +
            clash.label +
            ' (hours ' +
            clash.start.toFixed(1) +
            '–' +
            clash.end.toFixed(1) +
            ' from now).'
        });
    }
  }
  if (enabled('noDoubleBooking')) {
    const byTrack = new Map();
    for (const item of items) {
      (byTrack.get(item.track) || byTrack.set(item.track, []).get(item.track)).push(item);
    }
    for (const [track, group] of byTrack) {
      group.sort((a, b) => a.startHours - b.startHours);
      for (let i = 1; i < group.length; i++) {
        const prev = group[i - 1],
          cur = group[i];
        if (cur.startHours < prev.startHours + prev.durationHours - 0.01)
          violations.push({
            rule: 'no-double-book',
            item: cur.id,
            text: track + ' is double-booked: ' + cur.target + ' starts before ' + prev.target + ' finishes.'
          });
      }
      const occupied = busy.find(b => b.track === track);
      if (occupied && group[0] && group[0].startHours < occupied.remainingHours - 0.01)
        violations.push({
          rule: 'no-double-book',
          item: group[0].id,
          text:
            track +
            ' is still busy for ' +
            occupied.remainingHours +
            'h but ' +
            group[0].target +
            ' starts at ' +
            group[0].startHours +
            'h.'
        });
    }
  }
  if (enabled('noIdle')) {
    // Builders and the Laboratory must never sit idle for more than 2 hours: before the first job or between any two jobs.
    // Two hours is the player rule's allowance: enough to notice a finished upgrade and start the next one,
    // while any longer gap is real builder time lost (an 11-hour hole between jobs is half a day of one builder).
    for (const track of tracks.filter(t => t.startsWith('builder') || t === 'lab')) {
      let cursor = busy.find(b => b.track === track)?.remainingHours || 0,
        prev = busy.find(b => b.track === track && b.remainingHours)?.target || null;
      const jobs = items.filter(i => i.track === track).sort((a, b) => a.startHours - b.startHours);
      if (!jobs.length) {
        violations.push({
          rule: 'no-idle',
          item: track,
          text: track + ' is free ' + (cursor ? 'after ' + cursor + 'h' : 'now') + ' but has nothing scheduled.'
        });
        continue;
      }
      for (const job of jobs) {
        if (job.startHours > cursor + 2)
          violations.push({
            rule: 'no-idle',
            item: track,
            text: prev
              ? track +
                ' sits idle for ' +
                Math.round((job.startHours - cursor) * 10) / 10 +
                'h, from hour ' +
                Math.round(cursor * 10) / 10 +
                ' (after ' +
                prev +
                ') to hour ' +
                job.startHours +
                ' (' +
                job.target +
                ').'
              : track +
                ' is free ' +
                (cursor ? 'after ' + cursor + 'h' : 'now') +
                ' but sits idle until hour ' +
                job.startHours +
                '.'
          });
        cursor = Math.max(cursor, job.startHours + job.durationHours);
        prev = job.target;
      }
    }
  }
  // Every proposed upgrade must be scheduled or deferred with a visible reason; nothing may silently disappear.
  if (Array.isArray(schedule.proposed)) {
    const accounted = new Set([
      ...items.map(i => i.id),
      ...list(schedule.deferred)
        .filter(d => text(d.reason))
        .map(d => d.id)
    ]);
    for (const id of schedule.proposed)
      if (!accounted.has(id))
        violations.push({
          rule: 'accounted',
          item: id,
          text: 'Proposed upgrade ' + id + ' was neither scheduled nor deferred with a reason.'
        });
  }
  if (enabled('offenseFirst')) {
    const firstOffense = Math.min(
      ...items.filter(i => ['offense', 'hero', 'lab', 'equipment'].includes(i.category)).map(i => i.startHours),
      Infinity
    );
    for (const item of items)
      if (item.category === 'defense' && item.startHours < firstOffense && firstOffense !== Infinity)
        violations.push({
          rule: 'offense-first',
          item: item.id,
          text: item.target + ' (defense) is scheduled before the first offense upgrade.'
        });
  }
  return violations;
}

module.exports = { checkSchedule };
