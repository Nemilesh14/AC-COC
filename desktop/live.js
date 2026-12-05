// Live war mode: a full-page board for live coaching from the Clash of Clans API (or the USB screen).
// Everything shown from the API or the coach is written with textContent.
(() => {
  const council = document.getElementById('council');
  if (!council) return;
  const get = id => document.getElementById('cc-' + id);
  const send = (action, values = {}) => window.acCouncilHost.postMessage({type: 'usbLive', action, ...values});
  const svgNS = 'http://www.w3.org/2000/svg';
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
  const icon = (id, cls) => { const s = document.createElementNS(svgNS, 'svg'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls); const u = document.createElementNS(svgNS, 'use'); u.setAttribute('href', '#cc-i-' + id); s.append(u); return s; };
  const stars = (n, cls = '') => { const box = el('span', null, 'lw-starrow ' + cls); box.setAttribute('aria-label', n + ' of 3 stars'); for (let i = 0; i < 3; i++) box.append(icon('star', i < n ? 'on' : 'off')); return box; };
  const hours = h => h == null ? '' : h >= 1 ? (Math.round(h * 10) / 10) + ' h' : Math.max(0, Math.round(h * 60)) + ' min';

  // ---------- markup (static; filled with textContent later) ----------
  const board = document.createElement('section');
  board.id = 'live-board'; board.className = 'lw'; board.hidden = true; board.setAttribute('aria-label', 'Live war');
  board.innerHTML = `
    <header class="lw-head">
      <div class="lw-title"><svg aria-hidden="true"><use href="#cc-i-crest"/></svg><h2>Live war</h2><span id="live-pill" class="lw-pill">Off</span></div>
      <form id="live-setup" class="lw-setup">
        <label>Source<select id="live-source"><option value="api">Clash of Clans API</option><option value="usb">USB phone screen</option></select></label>
        <label>Coach<select id="live-coach">
          <option value="team" selected>War Room team (Tactician + Critics)</option>
          <option value="tactician">War Room Tactician only</option>
          <option value="codex-cli/default">Codex CLI</option><option value="claude-cli/default">Claude Code CLI</option><option value="gemini-cli/default">Gemini CLI</option>
          <option value="openai/gpt-4o-mini">OpenAI API</option><option value="google/gemini-2.5-flash">Gemini API</option><option value="anthropic/claude-haiku-4-5">Anthropic API</option>
        </select></label>
        <label id="live-clan-field">Clan<input id="live-clan" placeholder="#CLANTAG" spellcheck="false" maxlength="16"></label>
        <label>Refresh<select id="live-every"></select></label>
        <button id="live-start" class="lw-go">Start</button><button type="button" id="live-stop" class="lw-stop" hidden>Stop</button>
      </form>
    </header>
    <p id="live-status" class="lw-status" role="status"></p>
    <div class="lw-grid">
      <div class="lw-col">
        <section class="lw-card lw-score" id="live-score" aria-label="Score"></section>
        <section class="lw-card lw-lineups" aria-label="War map"><div class="lw-card-head"><h3>War map</h3><div class="lw-key"><span class="k-open">Open</span><span class="k-part">1–2★</span><span class="k-done">3★</span><span class="k-plan">In the plan</span></div></div><div id="live-lineups"></div></section>
      </div>
      <div class="lw-col">
        <section class="lw-card lw-call" aria-label="Coach call"><div id="live-call"></div>
          <form id="live-ask" class="lw-ask"><input id="live-question" maxlength="600" placeholder="Ask the coach… e.g. who should clean up #3?" aria-label="Ask the coach" disabled><button id="live-ask-go" disabled>Ask</button></form>
        </section>
        <section class="lw-card lw-history" aria-label="Earlier calls"><h3>Earlier calls</h3><ol id="live-history"></ol></section>
      </div>
    </div>`;
  document.querySelector('#council .cc-main').append(board);
  const $ = id => document.getElementById('live-' + id);

  // ---------- entering and leaving the mode ----------
  const rail = el('button', null, 'cc-nav-row'); rail.id = 'cc-rail-live'; rail.title = 'Live war';
  rail.append(icon('flag'), el('span', 'Live war'), el('span', null, 'lw-dot'));
  get('rail-village').after(rail);
  const shortcut = el('button', null, 'cc-war-only cc-usb-launch'); shortcut.title = 'Live war';
  shortcut.append(icon('flag'), el('span', 'Live war'));
  get('open').before(shortcut);
  let on = false, active = false;
  function apply() {
    council.classList.toggle('cc-live-on', on);
    board.hidden = !on;
    if (!on) return;
    for (const id of ['rail-battle', 'rail-village', 'rail-home']) get(id).removeAttribute('aria-current');
    rail.setAttribute('aria-current', 'page');
    get('thread-title').textContent = 'Live war';
    get('header-project').textContent = 'War Room';
  }
  function enter() {
    on = true;
    if (!$('clan').value) $('clan').value = window.ccWar?.profile?.()?.clanTag || '';
    apply();
  }
  function leave() { if (!on) return; on = false; rail.removeAttribute('aria-current'); apply(); }
  rail.onclick = enter; shortcut.onclick = enter;
  // Any other navigation leaves the mode; coaching keeps running in the background (the rail shows a dot).
  document.addEventListener('click', e => { if (on && e.target.closest('#cc-rail-battle,#cc-rail-village,#cc-rail-home,#cc-new,#cc-chats,#cc-project-runs,#cc-matches')) leave(); }, true);
  window.addEventListener('message', ({data: m}) => { if (m?.type === 'councilState' && on) apply(); });

  // ---------- setup ----------
  const every = {api: [[30, '30 s'], [60, '1 min'], [120, '2 min']], usb: [[3, '3 s'], [5, '5 s'], [10, '10 s']]};
  function syncSource() {
    const src = $('source').value;
    $('every').replaceChildren(...every[src].map(([v, t]) => new Option(t, v, false, v === (src === 'api' ? 60 : 5))));
    $('clan-field').hidden = src !== 'api';
  }
  $('source').onchange = syncSource; syncSource();
  $('setup').onsubmit = e => {
    e.preventDefault();
    history = []; renderHistory(); lastCall = null; renderCall();
    send('start', {seat: $('coach').value, seconds: Number($('every').value), source: $('source').value, clanTag: $('clan').value.trim(), briefing: window.ccWar?.liveBriefing?.()});
  };
  $('stop').onclick = () => send('stop');
  $('ask').onsubmit = e => { e.preventDefault(); const q = $('question').value.trim(); if (q) { send('ask', {question: q}); $('question').value = ''; } };

  // ---------- score ----------
  function bar(value, max, cls) { const b = el('div', null, 'lw-bar ' + cls); const f = el('span'); f.style.width = Math.min(100, max ? value / max * 100 : 0) + '%'; b.append(f); return b; }
  function renderScore(b) {
    const box = $('score'); box.replaceChildren();
    if (!b) { box.append(el('p', 'Start coaching to load your clan\'s current war from the Clash of Clans API.', 'lw-empty')); return; }
    if (b.state === 'notInWar') { box.append(el('p', 'Your clan is not in a war right now. The board fills in as soon as a war or league war starts.', 'lw-empty')); return; }
    const m = b.math || {};
    const phase = b.state === 'preparation' ? 'Preparation · starts in ' + hours(b.hoursToStart) : b.state === 'inWar' ? 'Battle day · ' + hours(b.hoursLeft) + ' left' : 'War ended';
    const top = el('div', null, 'lw-phase'); top.append(el('span', (b.cwl ? 'Clan War League' + (b.round ? ' · round ' + b.round : '') : 'Clan war') + ' · ' + b.teamSize + 'v' + b.teamSize), el('strong', phase));
    const team = (side, cls) => { const t = el('div', null, 'lw-team ' + cls); const s = el('div', null, 'lw-big'); s.append(el('span', String(side.stars)), icon('star')); t.append(el('span', side.name, 'lw-name'), s, el('span', side.destruction + '% destruction', 'lw-pct')); return t; };
    const teams = el('div', null, 'lw-teams'); teams.append(team(b.clan, 'us'), el('span', 'vs', 'lw-vs'), team(b.opponent, 'them'));
    const bars = el('div', null, 'lw-bars');
    bars.append(el('span', 'Stars', 'lw-bar-label'), bar(b.clan.stars, m.maxStars, 'us'), bar(b.opponent.stars, m.maxStars, 'them'),
      el('span', 'Destruction', 'lw-bar-label'), bar(b.clan.destruction, 100, 'us'), bar(b.opponent.destruction, 100, 'them'));
    const verdict = el('div', null, 'lw-verdict ' + (m.lead > 0 ? 'good' : m.verdict === 'Cannot win on stars' ? 'bad' : m.lead < 0 ? 'warn' : ''));
    verdict.append(el('strong', m.verdict || ''), el('span', m.lead <= 0 && b.state !== 'warEnded' ? 'You need ' + m.needed + ' more star' + (m.needed === 1 ? '' : 's') + ' to lead.' : ''));
    const facts = el('dl', null, 'lw-facts');
    for (const [k, v] of [['Your attacks left', m.ourAttacksLeft], ['Their attacks left', m.theirAttacksLeft], ['Stars still open', m.ourOpenStars + ' on ' + m.openBases + (m.openBases === 1 ? ' base' : ' bases')], ['Your best case', m.ourBest + ' – ' + m.them]]) { const d = el('div'); d.append(el('dt', k), el('dd', String(v))); facts.append(d); }
    box.append(top, teams, bars, verdict, facts);
  }

  // ---------- war map ----------
  let lastBoard = null, lastCall = null, history = [], team = null;
  function renderLineups(b) {
    const box = $('lineups'); box.replaceChildren();
    if (!b?.clan) { box.append(el('p', 'Both lineups appear here, base by base.', 'lw-empty')); return; }
    const plan = lastCall?.plan || [];
    const hitting = new Map(plan.map(p => [p.target, p])), going = new Map(plan.map(p => [p.attacker, p]));
    const n = Math.max(b.clan.members.length, b.opponent.members.length);
    const head = el('div', null, 'lw-row lw-row-head'); head.append(el('span', b.clan.name), el('span', '#'), el('span', b.opponent.name)); box.append(head);
    for (let i = 0; i < n; i++) {
      const ours = b.clan.members[i], theirs = b.opponent.members[i];
      const row = el('div', null, 'lw-row');
      const left = el('div', null, 'lw-tile us' + (ours && going.has(ours.position) ? ' planned' : ''));
      if (ours) {
        const dots = el('span', null, 'lw-attacks'); dots.setAttribute('aria-label', ours.attacksLeft + ' attacks left');
        for (let k = 0; k < (b.attacksPerMember || 2); k++) dots.append(el('i', null, k < ours.attacksLeft ? 'left' : 'used'));
        left.append(el('span', 'TH' + ours.townHall, 'lw-th'), el('span', ours.name, 'lw-who'), dots);
        if (going.has(ours.position)) left.append(el('span', '→ #' + going.get(ours.position).target, 'lw-tag'));
      }
      const right = el('div', null, 'lw-tile them s' + (theirs ? theirs.starsGiven : 0) + (theirs && hitting.has(theirs.position) ? ' planned' : ''));
      if (theirs) {
        right.append(el('span', 'TH' + theirs.townHall, 'lw-th'), el('span', theirs.name, 'lw-who'), stars(theirs.starsGiven));
        if (theirs.starsGiven && theirs.starsGiven < 3 && !hitting.has(theirs.position)) right.append(el('span', Math.round(theirs.destructionGiven) + '%', 'lw-pctsmall'));
        if (hitting.has(theirs.position)) right.append(el('span', '← #' + hitting.get(theirs.position).attacker, 'lw-tag'));
      }
      row.append(left, el('span', String(i + 1), 'lw-pos'), right);
      box.append(row);
    }
  }

  // ---------- coach call ----------
  function renderCall() {
    const box = $('call'); box.replaceChildren();
    const c = lastCall;
    if (!c) {
      box.append(el('h3', 'Coach'), el('p', 'The coach\'s call appears here: one instruction, then who hits whom.', 'lw-empty'));
      if (team?.length) { const p = el('p', null, 'lw-empty'); p.textContent = 'Team: ' + team.map(m => m.title + ' (' + modelName(m.seat) + ')').join(' · '); box.append(p); }
      return;
    }
    const head = el('div', null, 'lw-call-head');
    head.append(el('span', c.urgency === 'now' ? 'Do now' : c.urgency === 'later' ? 'Later' : 'Next', 'lw-urgency ' + c.urgency), el('span', new Date(c.at || Date.now()).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}), 'lw-time'));
    box.append(head);
    if (c.question) box.append(el('p', 'You asked: ' + c.question, 'lw-q'));
    box.append(el('p', c.headline, 'lw-headline'));
    if (c.why) box.append(el('p', c.why, 'lw-why'));
    if (c.debate?.length > 1) box.append(renderDebate(c));
    if (c.frame) { const img = el('img', null, 'lw-frame'); img.alt = 'Latest phone frame'; img.src = 'data:' + c.frame.mime + ';base64,' + c.frame.data; box.append(img); }
    if (c.plan?.length) {
      const table = el('table', null, 'lw-plan'); const thead = el('thead'); const hr = el('tr');
      for (const t of ['Attacker', '', 'Target', 'Match-up', 'Aim', 'Why']) hr.append(el('th', t)); thead.append(hr);
      const tbody = el('tbody');
      for (const p of c.plan) {
        const tr = el('tr');
        const who = el('td'); who.append(el('strong', '#' + p.attacker + ' '), el('span', p.attackerName), el('small', ' TH' + p.attackerTh));
        const tgt = el('td'); tgt.append(el('strong', '#' + p.target + ' '), el('span', p.targetName), el('small', ' TH' + p.targetTh), stars(p.starsTaken, 'sm'));
        tr.append(who, el('td', '→', 'lw-arrow'), tgt, el('td', p.matchup, 'lw-edge ' + p.edge), el('td', p.goal || (p.starsOpen + '★ open'), 'lw-goal'), el('td', p.why, 'lw-rowwhy'));
        tbody.append(tr);
      }
      table.append(thead, tbody); box.append(table);
    }
    if (c.warnings?.length) {
      const d = el('details', null, 'lw-removed'); d.append(el('summary', c.warnings.length + ' suggestion' + (c.warnings.length === 1 ? '' : 's') + ' removed by rule checks'));
      const ul = el('ul'); c.warnings.forEach(w => ul.append(el('li', w))); d.append(ul); box.append(d);
    }
  }
  // The team behind the call: which model played each role, who approved or objected and why, and the revision.
  const cliNames = {codex: 'Codex', claude: 'Claude Code', gemini: 'Gemini CLI'};
  function modelName(seat) {
    const [provider, rest = ''] = String(seat || '').replace(/#.*$/, '').split(/\/(.*)/);
    const cli = /^(\w+)-cli$/.exec(provider);
    if (cli) return (cliNames[cli[1]] || cli[1]) + (rest && rest !== 'default' ? ' · ' + rest : '');
    return rest + (provider === 'ollama' ? ' (local)' : '');
  }
  function renderDebate(c) {
    const wrap = el('div', null, 'lw-crew');
    const head = el('div', null, 'lw-crew-head');
    head.append(el('span', 'Team', 'lw-crew-label'));
    if (c.consensus) head.append(el('span', c.consensus, 'lw-consensus ' + (/^Every|^Revised/.test(c.consensus) ? 'ok' : 'warn')));
    wrap.append(head);
    const ol = el('ol', null, 'lw-debate');
    for (const d of c.debate) {
      const li = el('li', null, 'v-' + d.verdict);
      const mark = {proposed: '●', approved: '✓', objected: '✗', revised: '↻', error: '!'}[d.verdict] || '•';
      const who = el('span', null, 'lw-who-agent'); who.append(el('strong', d.title), el('small', modelName(d.seat)));
      const verdict = {proposed: 'Proposed', approved: 'Approved', objected: 'Objected', revised: 'Revised', error: 'Could not answer'}[d.verdict] || d.verdict;
      const body = el('span', null, 'lw-said'); body.append(el('b', verdict + ': '), document.createTextNode(d.text || ''));
      li.append(el('span', mark, 'lw-mark'), who, body, el('span', d.ms ? (d.ms / 1000).toFixed(1) + ' s' : '', 'lw-time'));
      ol.append(li);
    }
    wrap.append(ol);
    return wrap;
  }
  function renderHistory() {
    $('history').replaceChildren(...history.slice(1, 11).map(h => { const li = el('li'); li.append(el('span', new Date(h.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}), 'lw-time'), el('span', h.headline)); return li; }));
    if (history.length < 2) $('history').append(el('li', 'Nothing yet.', 'lw-empty'));
  }

  // ---------- updates from the coaching loop ----------
  window.addEventListener('message', ({data: m}) => {
    if (m?.type !== 'usbLive') return;
    active = !!m.active;
    rail.classList.toggle('live', active);
    $('pill').textContent = active ? 'Live' : 'Off'; $('pill').classList.toggle('on', active);
    $('start').hidden = active; $('stop').hidden = !active;
    for (const id of ['source', 'coach', 'clan', 'every']) $(id).disabled = active;
    $('question').disabled = $('ask-go').disabled = !active;
    $('status').textContent = m.message || (m.elapsed ? 'Updated ' + new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) + ' · coach answered in ' + (m.elapsed / 1000).toFixed(1) + ' s' : '');
    if (m.board) lastBoard = m.board;
    if (m.team) { team = m.team; if (!lastCall) renderCall(); }
    if (m.headline || m.call) { lastCall = {...m, headline: m.headline || m.call}; history.unshift(lastCall); history = history.slice(0, 12); renderHistory(); renderCall(); }
    renderScore(lastBoard); renderLineups(lastBoard);
    if (!active && m.message && !on) rail.title = 'Live war · ' + m.message;
  });
  renderScore(null); renderLineups(null); renderCall(); renderHistory();
  window.ccLive = {enter, leave};
})();
