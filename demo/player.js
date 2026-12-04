// Plays replayed War Room runs into the real UI by posting the same councilState messages Studio sends.
(() => {
  const runs = window.REPLAY, $ = id => document.getElementById(id);
  let current = 0, shown = 0, playing = true, timer;
  const post = data => window.postMessage(data, '*');
  window.replayHost = m => {
    if (m.type !== 'council') return;
    if (m.action === 'warMemory') post({type: 'warMemory', memory: runs[current].memory});
  };
  function state(r, events, done) {
    const last = events.at(-1);
    const st = done ? r.run.state : last?.kind === 'question' ? 'paused' : 'running';
    const run = {...r.run, state: st, events};
    post({type: 'councilState', scope: r.scope, repo: null, branch: '', testAccess: 'sandbox', config: {seats: {}}, warConfig: null,
      runs: runs.map((x, i) => ({id: x.run.id, request: x.run.request, state: i === current ? st : x.run.state, pinned: 0})).filter(x => x), otherRuns: [], run});
  }
  function show(n) {
    const r = runs[current];
    shown = Math.max(0, Math.min(n, r.run.events.length));
    state(r, r.run.events.slice(0, shown), shown === r.run.events.length);
    $('replay-pos').value = 'Event ' + shown + ' of ' + r.run.events.length + (shown ? ' · ' + r.run.events[shown - 1].kind : '');
    // Follow the action: questions and objections on the map, schedules on the timeline, the end on the briefing.
    const e = r.run.events[shown - 1];
    const tab = name => document.querySelector('#cc-war [data-tab="' + name + '"]')?.click();
    if (e && r.scope === ':battle:') tab(['blueprint', 'decision'].includes(e.kind) ? 'map' : e.kind === 'guardrail' && e.data.violations?.length ? 'guard' : 'map');
    if (e && r.scope === ':village:' && document.querySelector('#cc-war [data-tab="team"][aria-selected="true"]') == null) tab('timeline');
    window.dispatchEvent(new CustomEvent('replay-step', {detail: {run: current, shown, kind: e?.kind}}));
  }
  function tick() {
    clearTimeout(timer);
    if (!playing) return;
    if (shown < runs[current].run.events.length) { show(shown + 1); timer = setTimeout(tick, window.REPLAY_DELAY || 900); }
  }
  function select(i) {
    current = i; $('replay-run').value = String(i);
    const r = runs[i];
    $('replay-note').hidden = !r.scripted;
    $('replay-note').textContent = r.scripted ? 'Scripted demo: agent outputs were written by hand; the engine, guardrails and scheduler are the real code.' : '';
    post({type: 'warMemory', memory: r.memory});
    show(0); tick();
  }
  runs.forEach((r, i) => $('replay-run').add(new Option(r.label, String(i))));
  $('replay-run').onchange = () => select(Number($('replay-run').value));
  $('replay-play').onclick = () => { playing = !playing; $('replay-play').textContent = playing ? 'Pause' : 'Play'; tick(); };
  $('replay-step').onclick = () => { playing = false; $('replay-play').textContent = 'Play'; show(shown + 1); };
  $('replay-end').onclick = () => { playing = false; $('replay-play').textContent = 'Play'; show(runs[current].run.events.length); };
  window.replay = {select, show, get shown() { return shown; }, get runs() { return runs; }, pause() { playing = false; clearTimeout(timer); }};
  const start = Number(new URLSearchParams(location.search).get('run') || 0);
  if (new URLSearchParams(location.search).has('paused')) playing = false;
  select(start);
})();
