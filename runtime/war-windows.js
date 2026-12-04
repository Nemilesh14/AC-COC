'use strict';
// War windows: when a war or Clan War League keeps heroes busy, from memory, the Clash of Clans API or an override.
const { num } = require('./war-util');

function warWindows(war, now = Date.now()) {
  const windows = [];
  if (war?.nextWar) {
    const t = Date.parse(war.nextWar);
    if (Number.isFinite(t)) {
      const days = war.cwl ? 7 : num(war.days, 1, 7, 2);
      // Times from the Clash of Clans API carry an exact end; hand-entered schedules use a length in days.
      const until = Date.parse(war.endTime || '');
      const start = Math.max(0, (t - now) / 36e5),
        end = Number.isFinite(until) && until > t ? (until - now) / 36e5 : (t - now) / 36e5 + days * 24;
      if (end > 0)
        windows.push({ label: war.cwl ? 'Clan War League' : 'clan war', start, end, source: war.source || 'memory' });
    }
  }
  return { ...war, windows };
}

// A commander override such as "war starts in 6 hours" or "CWL begins in 2 days" moves the war window for this run.
function parseWarOverride(value, now = Date.now()) {
  const t = String(value || '');
  const m = t.match(/\b(?:war|cwl|clan war league)\b[^.;]*?\bin\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|d|days?)\b/i);
  if (!m) return null;
  const hours = Number(m[1]) * (/^d/i.test(m[2]) ? 24 : 1);
  if (!(hours >= 0 && hours <= 24 * 30)) return null;
  const cwl = /\b(cwl|clan war league)\b/i.test(t);
  return { nextWar: new Date(now + hours * 36e5).toISOString(), cwl, days: cwl ? 7 : 2, source: 'override' };
}

module.exports = { warWindows, parseWarOverride };
