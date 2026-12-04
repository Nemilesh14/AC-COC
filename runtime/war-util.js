'use strict';
// Small helpers shared by the War Room modules: clamping, safe text and plan/schedule normalisation.
class BudgetError extends Error {}
class StopError extends Error {}

function num(v, lo, hi, d) {
  v = Number(v);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function clampPoint(p) {
  return p && typeof p === 'object' ? { ...p, x: num(p.x, 0, 100, 50), y: num(p.y, 0, 100, 50) } : p;
}
function list(v) {
  return Array.isArray(v) ? v : [];
}
function text(v) {
  return typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
}

function normalizePlan(p) {
  p = p && typeof p === 'object' ? p : {};
  return {
    ...p,
    strategy: text(p.strategy),
    army: list(p.army),
    heroes: list(p.heroes),
    spells: list(p.spells).map(clampPoint),
    entry: p.entry ? clampPoint(p.entry) : null,
    funnel: list(p.funnel).map(clampPoint),
    steps: list(p.steps),
    risks: list(p.risks).map(text)
  };
}
function normalizeSchedule(s) {
  s = s && typeof s === 'object' ? s : {};
  return {
    ...s,
    summary: text(s.summary),
    lootPlan: text(s.lootPlan),
    magicItems: list(s.magicItems),
    items: list(s.items)
      .filter(i => i && typeof i === 'object')
      .map((i, n) => ({
        ...i,
        id: text(i.id) || 'u' + (n + 1),
        track: text(i.track) || 'builder1',
        worker: text(i.worker),
        target: text(i.target),
        category: text(i.category) || 'other',
        startHours: num(i.startHours, 0, 24 * 90, 0),
        durationHours: num(i.durationHours, 0, 24 * 60, 1)
      }))
  };
}

module.exports = { BudgetError, StopError, num, clampPoint, list, text, normalizePlan, normalizeSchedule };
