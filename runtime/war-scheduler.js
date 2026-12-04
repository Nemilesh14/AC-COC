'use strict';
// Deterministic scheduler: agents choose what and in which order; code chooses when and where.
// Every proposed upgrade comes back either placed (with why it starts when it does) or in deferred with a reason.
const unlocks = {
  pet: { th: 14, name: 'Pet House' },
  blacksmith: { th: 8, name: 'Blacksmith' },
  lab: { th: 3, name: 'Laboratory' }
};
const laneName = t =>
  t
    .replace(/^builder(\d+)$/, 'Builder $1')
    .replace(/^lab$/, 'Laboratory')
    .replace(/^pet$/, 'Pet House')
    .replace(/^blacksmith$/, 'Blacksmith');
function workerOf(item) {
  if (['lab', 'pet', 'blacksmith', 'builder'].includes(item.worker)) return item.worker;
  if (item.category === 'lab') return 'lab';
  if (item.category === 'equipment') return 'blacksmith';
  return 'builder';
}
function packSchedule(schedule, tracks, busy, war, rules, { townHall = null } = {}) {
  const heroRule = rules.some(r => r.enabled && r.kind === 'noHeroDuringWar');
  const free = new Map(tracks.map(t => [t, busy.find(b => b.track === t)?.remainingHours || 0]));
  const lastJob = new Map(
    tracks.map(t => {
      const b = busy.find(x => x.track === t);
      return [t, b?.remainingHours ? b.target || 'current upgrade' : null];
    })
  );
  const inProgress = busy.map(b => String(b.target || '').toLowerCase()).filter(Boolean);
  const windows = [...(war?.windows || [])].sort((a, b) => a.start - b.start);
  const items = [],
    deferred = [],
    held = [],
    heldBy = new Map();
  const place = (item, force) => {
    const name = item.target.toLowerCase();
    if (name && inProgress.some(t => t && (t.includes(name) || name.includes(t)))) {
      deferred.push({ ...item, reason: 'Already upgrading in the village.' });
      return true;
    }
    const worker = workerOf(item);
    const candidates = tracks.filter(t => (worker === 'builder' ? t.startsWith('builder') : t === worker));
    if (!candidates.length) {
      const u = unlocks[worker];
      deferred.push({
        ...item,
        worker,
        reason:
          u && townHall && townHall < u.th
            ? 'No ' + u.name + ' yet: it unlocks at Town Hall ' + u.th + ' (you are Town Hall ' + townHall + ').'
            : 'No ' + (u?.name || worker) + ' lane in this village.'
      });
      return true;
    }
    let best = null,
      earliest = Infinity;
    for (const track of candidates) {
      let start = free.get(track),
        clash = null;
      earliest = Math.min(earliest, start);
      if (heroRule && item.category === 'hero') {
        for (const w of windows)
          if (start < w.end && start + item.durationHours > w.start) {
            start = w.end;
            clash = w;
          }
      }
      if (!best || start < best.start) best = { track, start, clash };
    }
    // A hero held back by war would leave its builder idle; let other work go first.
    // Same 2-hour allowance as the idle rule: a hero that would wait longer than that for a war to end
    // goes to the back of the queue so other upgrades fill the builder first.
    if (!force && best.start > earliest + 2) {
      heldBy.set(item, best.clash);
      return false;
    }
    const prev = lastJob.get(best.track),
      clash = best.clash || heldBy.get(item);
    const lane =
      best.start <= 0.05
        ? laneName(best.track) + ' is free now.'
        : laneName(best.track) +
          ' is free at hour ' +
          Math.round(best.start * 10) / 10 +
          (prev ? ' after ' + prev : '') +
          '.';
    const r1 = h => Math.round(h * 10) / 10,
      end = best.start + item.durationHours;
    const after =
      heroRule && item.category === 'hero' ? [...windows].reverse().find(w => w.end <= best.start + 0.05) : null;
    const before = heroRule && item.category === 'hero' ? windows.find(w => w.start >= end - 0.05) : null;
    const why = clash
      ? 'Held until ' +
        clash.label +
        ' ends at hour ' +
        r1(clash.end) +
        ' so the hero is ready for war.' +
        (best.clash ? '' : ' ' + lane)
      : after
        ? 'Starts after ' + after.label + ' ends at hour ' + r1(after.end) + ', so the hero fights in it. ' + lane
        : before
          ? 'Finishes at hour ' +
            r1(end) +
            ', before ' +
            before.label +
            ' starts at hour ' +
            r1(before.start) +
            '. ' +
            lane
          : lane;
    free.set(best.track, best.start + item.durationHours);
    lastJob.set(best.track, item.target);
    items.push({ ...item, worker, track: best.track, startHours: Math.round(best.start * 10) / 10, why });
    return true;
  };
  for (const item of schedule.items) if (!place(item, false)) held.push(item);
  for (const item of held) place(item, true);
  return { ...schedule, items, deferred, proposed: schedule.items.map(i => i.id) };
}

// What moved between two schedules, and why (for the timeline and the debate log).
function scheduleMoves(prev, next) {
  if (!prev) return [];
  const moves = [];
  const key = i => i.target.toLowerCase();
  for (const item of next.items) {
    const old = prev.items.find(o => key(o) === key(item));
    if (!old) {
      const was = (prev.deferred || []).find(o => key(o) === key(item));
      moves.push({
        target: item.target,
        from: was ? 'deferred' : 'not planned',
        to: laneName(item.track) + ' at hour ' + item.startHours,
        why: item.why
      });
      continue;
    }
    // Half an hour of drift is rounding, not a move worth reporting.
    if (old.track !== item.track || Math.abs(old.startHours - item.startHours) >= 0.5)
      moves.push({
        target: item.target,
        from: laneName(old.track) + ' at hour ' + old.startHours,
        to: laneName(item.track) + ' at hour ' + item.startHours,
        why: item.why
      });
  }
  for (const d of next.deferred || [])
    if (prev.items.some(o => key(o) === key(d)))
      moves.push({ target: d.target, from: 'scheduled', to: 'deferred', why: d.reason });
  return moves;
}

module.exports = { packSchedule, scheduleMoves, unlocks, laneName, workerOf };
