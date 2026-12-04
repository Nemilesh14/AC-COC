(() => {
  const get = id => document.getElementById('cc-' + id);
  const send = (action, value) => window.acCouncilHost.postMessage({type: 'council', action, value});
  const phaseRounds = {proposal: 1, critique: 2, revision: 3};
  const phaseNames = ['Independent proposals', 'Peer challenges', 'Revised proposals'];
  const roleTitles = {scout:'Scout', tactician:'Battle Tactician', critic:'Critic', critic2:'Critic 2', critic3:'Critic 3',
    economy:'Upgrade & Economy', reviewer:'Chief Reviewer', consensus:'Team consensus'};
  const scopeNames = {':discussion:':'discussion', ':battle:':'battle', ':village:':'village'};
  const turnKinds = new Set(['decision','scout','verdict','callout']);
  const eventNames = {
    guardrail: 'Guardrail check', paused: 'Paused by player', resumed: 'Resumed', override: 'Commander override',
    stopped: 'Stopped', outcome: 'Attack result saved', blueprint: 'Attack blueprint', schedule: 'Upgrade schedule',
    reasoning: 'Reasoning settings', task: 'Task assignment', patch: 'Code change',
    tests: 'Sandbox test', review: 'Code review', integration: 'Integrated revision',
    applied: 'Applied revision', error: 'Run stopped', resumed: 'Run resumed'
  };
  let activeId, consumed = 0, latestRound = 0, following = true;
  let turns = [];

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content != null) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function readable(value) {
    if (value === null || typeof value !== 'object') return String(value);
    if (Array.isArray(value)) return value.map(readable).join('\n');
    return Object.entries(value).map(([key, item]) =>
      key.replace(/([a-z])([A-Z])/g, '$1 $2') + ' — ' + readable(item)
    ).join('\n\n');
  }

  function modelName(model) {
    const id = model.slice(model.indexOf('/') + 1);
    return id.split(':')[0]
      .replace(/^qwen/i, 'Qwen')
      .replace(/^gemma-?(?=\d)/i, 'Gemma ')
      .replace(/^claude(?=-|$)/i, 'Claude')
      .replace(/^gemini(?=-|$)/i, 'Gemini')
      .replace(/^gpt(?=-|$)/i, 'GPT');
  }

  function speakerName(role, seats) {
    if (role === 'judge') return 'Judge';
    if (roleTitles[role]) {
      const seat = seats[role] || (role.startsWith('critic') ? seats.critic : null);
      return seat ? roleTitles[role] + ' · ' + modelName(seat) : roleTitles[role];
    }
    const seatLabel = 'Agent ' + role.toUpperCase();
    if (!seats[role]) return seatLabel;
    const label = modelName(seats[role]);
    const collision = Object.entries(seats).some(([other, id]) =>
      other !== role && other !== 'judge' && modelName(id) === label);
    return collision ? label + ' · ' + seatLabel : label;
  }

  function excerpt(input) {
    const text = String(input ?? '').replace(/\s+/g, ' ').trim();
    const first = text.match(/^.+?[.!?](?=\s|$)/u)?.[0] || text;
    if (first.length <= 235) return first;
    return first.slice(0, 234).replace(/\s+\S*$/, '').trimEnd() + '…';
  }

  function turnText(kind, data) {
    if (data.headline) return excerpt(data.headline);
    if (kind === 'decision') {
      const verdict = excerpt(data.decision);
      if (verdict.length < 45 && data.rubric?.correctness) {
        return verdict.replace(/([^.?!])$/, '$1.') + ' ' + excerpt(data.rubric.correctness);
      }
      return verdict;
    }
    const fields = data.value || {};
    const lead = {proposal: fields.approach, critique: fields.objection, revision: fields.revisedProposal};
    return excerpt(lead[kind] || fields.response || fields.evidence || readable(fields));
  }

  function renderTurn({event, seats}) {
    const {kind, data} = event;
    const role = kind === 'decision' ? (data.mode === 'consensus' ? 'consensus' : data.mode ? 'reviewer' : 'judge') : data.agent;
    const turn = element('details', null, 'council-turn');
    turn.dataset.role = role;
    const summary = element('summary');
    const speaker = element('span', speakerName(role, seats), 'council-speaker');
    speaker.title = seats[role] || speaker.textContent;
    summary.append(speaker, element('p', turnText(kind, data)));
    summary.title = 'Show or hide the full contribution';
    turn.append(summary, element('pre', readable(data.value || data)));
    return turn;
  }

  function showRound(round) {
    get('round').value = String(round);
    const pane = get('turns');
    pane.replaceChildren(...turns.filter(turn => turn.round === round).map(renderTurn));
    pane.scrollTop = 0;
  }

  get('round').onchange = () => {
    const chosen = Number(get('round').value);
    following = chosen === latestRound;
    showRound(chosen);
  };

  function appendTurn(event, seats) {
    const round = event.data?.round || phaseRounds[event.kind] || latestRound || 1;
    const previous = latestRound;
    while (latestRound < round) {
      latestRound++;
      const option = new Option('Round ' + latestRound, String(latestRound));
      option.title = phaseNames[latestRound - 1] || 'Verification';
      get('round').add(option);
    }
    const turn = {round, event, seats};
    turns.push(turn);
    get('round').hidden = false;
    get('waiting').hidden = true;
    if (following && previous !== latestRound) {
      showRound(latestRound);
    } else if (round === Number(get('round').value)) {
      const pane = get('turns');
      const nearEnd = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 24;
      pane.append(renderTurn(turn));
      if (nearEnd) pane.scrollTop = pane.scrollHeight;
    }
  }

  function appendExecution({kind, data}, seats) {
    const item = element('details');
    const role = data.reviewer || data.author || data.owner;
    const heading = [eventNames[kind] || kind];
    if (role) heading.push(speakerName(role, seats));
    if (kind === 'review') heading.push(data.approved ? 'Approved' : 'Changes requested');
    if (kind === 'tests') heading.push(data.passed ? 'Passed' : 'Failed');
    const summary = element('summary', heading.join(' · '));
    if (kind === 'integration' && typeof data.output === 'string') {
      const pass = data.output.match(/^# pass (\d+)\s*$/m);
      const fail = data.output.match(/^# fail (\d+)\s*$/m);
      if (pass && fail) {
        summary.append(element('span', pass[1] + ' passed · ' + fail[1] + ' failed', 'council-test-count'));
      }
    }
    const {meter, ...shown} = data;
    item.append(summary, element('pre', readable(shown.value || shown)));
    item.open = kind === 'error';
    get('events').prepend(item);
  }

  function reset(id) {
    activeId = id;
    consumed = 0;
    latestRound = 0;
    following = true;
    turns = [];
    for (const name of ['round', 'turns', 'events']) get(name).replaceChildren();
    get('round').hidden = true;
    get('waiting').hidden = false;
  }

  const council = document.getElementById('council');
  const main = council.closest('main');
  const homeLink = document.querySelector('a[href="#council"]');
  const compact = matchMedia('(max-width: 700px)');
  const input = get('input');
  const projectLabel = get('project').querySelector('span');
  let history = [];
  let historyKey = '';
  let repo = null;
  let hasWorkspace = false;
  let scope = 'discussion';
  let starting = false;
  let previousState;
  let navigation = [];
  let position = -1;

  function show(on) {
    if (!on) window.ccReview?.close();
    council.hidden = !on;
    main.classList.toggle('council-open', on);
    homeLink?.setAttribute('aria-expanded', String(on));
    window.acCouncilHost.postMessage({type:'councilView', open:on});
    if (on) input.focus({preventScroll:true});
    else homeLink?.focus();
  }

  function setSidebar(open) {
    if (open && compact.matches) window.ccReview?.close();
    council.dataset.sidebar = open ? 'open' : 'closed';
    get('expand').setAttribute('aria-expanded', String(open));
    get('scrim').hidden = !(open && compact.matches);
    get('thread').closest('.cc-main').inert = open && compact.matches;
  }

  const resizer = get('resizer');
  function resizeSidebar(value) {
    const width = Math.round(Math.min(520, Math.max(240, value)));
    council.style.setProperty('--cc-preferred-width', width + 'px');
    resizer.setAttribute('aria-valuenow', String(width));
  }
  function saveWidth() {
    try { localStorage.setItem('ac-council.sidebar-width', resizer.getAttribute('aria-valuenow')); } catch {}
  }
  try {
    const saved = Number(localStorage.getItem('ac-council.sidebar-width'));
    if (saved >= 240 && saved <= 520) resizeSidebar(saved);
  } catch {}
  resizer.onpointerdown = event => { if (event.button === 0) resizer.setPointerCapture(event.pointerId); };
  resizer.onpointermove = event => {
    if (resizer.hasPointerCapture(event.pointerId)) resizeSidebar(event.clientX - council.getBoundingClientRect().left);
  };
  resizer.onlostpointercapture = saveWidth;
  resizer.onkeydown = event => {
    const value = Number(resizer.getAttribute('aria-valuenow'));
    const widths = {ArrowLeft:value-10, ArrowRight:value+10, Home:240, End:520};
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resizeSidebar(widths[event.key]);
    saveWidth();
  };

  function updateSend() {
    get('start').disabled = starting || !input.value.trim();
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
  }

  function setMode(next) {
    get('status').textContent = '';
    send('scope', next);
    if (compact.matches) setSidebar(false);
    input.focus();
  }

  function requestProject() {
    window.acCouncilHost.postMessage({type:'action', action:'openFolder'});
  }

  function selectRun(run) {
    get('search-dialog').close();
    get('status').textContent = '';
    if (compact.matches) setSidebar(false);
    send('select', {id:run.id, scope:run.scope});
  }

  function moveInHistory(step) {
    const destination = navigation[position + step];
    if (!destination) return;
    position += step;
    if (destination.id) selectRun(destination);
    else setMode(destination.scope);
  }

  function historyButton(run) {
    const button = element('button', run.request, 'cc-history-row');
    button.title = run.request;
    button.dataset.run = run.id;
    if (run.id === activeId) button.setAttribute('aria-current', 'page');
    button.onclick = () => selectRun(run);
    return button;
  }

  function renderSearch() {
    const query = get('query').value.toLocaleLowerCase().trim();
    const matches = history.filter(run => run.request.toLocaleLowerCase().includes(query));
    get('matches').replaceChildren(...matches.map(historyButton));
    if (!matches.length) get('matches').append(element('p', query ? 'No matching tasks' : 'No saved tasks yet', 'cc-empty'));
  }

  function renderHistory(m) {
    const current = m.runs.map(run => ({...run,scope}));
    const other = (m.otherRuns || []).map(run => ({...run,scope:scopeNames[run.repo] || 'project'}));
    const rows = current.concat(other);
    const key = JSON.stringify([activeId, rows.map(run => [run.id, run.scope, run.request])]);
    if (key === historyKey) return;
    historyKey = key;
    history = rows;
    get('unscoped-heading').hidden = !rows.length;
    get('chats').replaceChildren(...rows.map(historyButton));
    get('project-runs').replaceChildren(...rows.filter(run => run.scope === 'project').map(historyButton));
    if (get('search-dialog').open) renderSearch();
  }

  function renderSeats(seats) {
    const panel = get('seats');
    const key = JSON.stringify(seats);
    if (panel.dataset.key === key) return;
    panel.dataset.key = key;
    panel.replaceChildren(...Object.entries(seats).flatMap(([role, model]) => [
      element('dt', role === 'judge' ? 'Judge' : 'Agent ' + role.toUpperCase()), element('dd', model)
    ]));
    get('team-button').querySelector('span').textContent =
      Object.values(seats).every(model => model.startsWith('ollama/')) ? 'Local council' : 'Council models';
    get('team-button').title = Object.entries(seats).map(([role, model]) => role + ' · ' + model).join('\n');
  }

  function updateState(m) {
    const run = m.run;
    repo = m.repo;
    scope = scopeNames[m.scope] || 'project';
    council.dataset.scope = scope;
    const name = repo?.split(/[\\/]/).filter(Boolean).at(-1);
    projectLabel.textContent = name || 'Open project';
    get('project').title = repo || 'Open project folder';
    get('mode').querySelector('option[value="project"]').disabled = !repo;
    get('mode').value = scope;
    get('mode-label').textContent = {project:'Local project', discussion:'Council debate', battle:'War Room · Battle', village:'War Room · Village'}[scope];
    get('header-project').textContent = scope === 'battle' || scope === 'village' ? 'War Room' : name || 'AI Council';
    const branch = m.run?.branch || m.branch;
    get('branch').hidden = !repo || !branch;
    get('branch').querySelector('span').textContent = branch || '';
    window.ccReview?.state(m);
    const changed = activeId !== run?.id;
    const current = navigation[position];
    if (!current || current.id !== run?.id || current.scope !== scope) {
      navigation.splice(++position, navigation.length, {id:run?.id, scope});
    }
    get('previous').disabled = position < 1;
    get('next').disabled = position + 1 >= navigation.length;
    if (changed) {
      reset(run?.id);
      get('log-disclosure').open = false;
      get('status').textContent = '';
    }
    renderSeats(m.config.seats);
    renderHistory(m);
    get('thread').hidden = !run;
    council.classList.toggle('cc-in-thread', !!run);
    get('thread-title').textContent = run?.request || 'New task';
    input.placeholder = {battle: 'Attach an enemy base screenshot and describe the war target…', village: 'What should the village do next? Attach the data export…'}[scope]
      || (run ? 'Start a new council task' : (repo ? 'Describe a task for this project' : 'Describe a task'));
    if (scope === 'battle' || scope === 'village') {
      get('greeting').textContent = scope === 'battle' ? 'Which base are we attacking?' : 'How should the village progress?';
    } else if (name && scope === 'project') {
      const project = element('button', name, 'cc-inline-project');
      project.title = 'Open project folder';
      project.onclick = requestProject;
      get('greeting').replaceChildren('What should we build in ', project, '?');
    } else {
      get('greeting').textContent = 'What should we build?';
    }
    if (!run) return;
    const transcript = get('thread');
    const atBottom = transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 32;
    get('request').textContent = run.request;
    get('apply').hidden = run.state !== 'ready';
    get('run-state').textContent = run.state;
    if (run.state === 'blocked' && (changed || previousState !== 'blocked')) get('log-disclosure').open = true;
    previousState = run.state;
    const seats = run.config?.seats || {};
    for (const event of run.events.slice(consumed)) {
      if (phaseRounds[event.kind] || turnKinds.has(event.kind)) appendTurn(event, seats);
      else appendExecution(event, seats);
      consumed++;
    }
    get('log-disclosure').hidden = !get('events').childElementCount;
    if (!turns.length) {
      get('waiting').textContent = run.state === 'running' ? 'Waiting for the first proposal…' : 'No contributions recorded.';
    }
    if (changed) transcript.scrollTop = 0;
    else if (atBottom) transcript.scrollTop = transcript.scrollHeight;
  }

  if (homeLink) {
    homeLink.setAttribute('aria-controls', 'council');
    homeLink.onclick = event => { event.preventDefault(); show(true); };
  }
  get('home-link').onclick = () => show(false);
  const projectList = get('project-list');
  const projectToggle = get('project-list-toggle');
  function discloseProjects(open) {
    projectList.hidden = !open;
    projectToggle.setAttribute('aria-expanded', String(open));
  }
  try { discloseProjects(localStorage.getItem('ac-council.projects-open') !== 'false'); } catch {}
  projectToggle.onclick = () => {
    discloseProjects(projectList.hidden);
    try { localStorage.setItem('ac-council.projects-open', String(!projectList.hidden)); } catch {}
  };
  get('switch').onclick = () => {
    const box=get('switch').getBoundingClientRect();
    get('switcher').style.left=box.left+'px';
    get('switcher').style.top=box.bottom+4+'px';
  };
  get('switch-code').onclick = () => { get('switcher').hidePopover(); input.focus(); };
  get('switch-home').onclick = () => { get('switcher').hidePopover(); show(false); };
  get('rail-home').onclick = () => { window.ccReview?.close(); if(compact.matches)setSidebar(false); input.focus(); };
  get('rail-history').onclick = () => get('find').click();
  get('rail-battle').onclick = () => { input.value = ''; updateSend(); setMode('battle'); };
  get('rail-village').onclick = () => { input.value = ''; updateSend(); setMode('village'); };
  get('rail-review').onclick = () => { if(compact.matches)setSidebar(false); get('review-toggle').click(); };
  get('open').onclick = () => (repo || hasWorkspace)
    ? window.acCouncilHost.postMessage({type:'action',action:'explorer'}) : requestProject();
  get('permissions').onclick = () => send('sandbox');
  get('review-toggle').onclick = () => {
    if (document.body.classList.contains('cc-review-open')) window.ccReview?.close();
    else window.ccReview?.open();
  };
  get('previous').onclick = () => moveInHistory(-1);
  get('next').onclick = () => moveInHistory(1);
  get('collapse').onclick = () => { setSidebar(false); get('expand').focus(); };
  get('expand').onclick = () => { setSidebar(true); get('collapse').focus(); };
  get('scrim').onclick = () => { setSidebar(false); get('expand').focus(); };
  get('sidebar').onkeydown = event => {
    if (event.key === 'Escape' && compact.matches) { setSidebar(false); get('expand').focus(); }
  };
  compact.addEventListener('change', () => setSidebar(!compact.matches));
  setSidebar(!compact.matches);
  get('project').onclick = () => repo ? setMode('project') : requestProject();
  get('new').onclick = () => { input.value = ''; updateSend(); setMode(scope); };
  get('mode').onchange = () => setMode(get('mode').value);
  get('settings').onclick = () => get('settings-dialog').showModal();
  get('find').onclick = () => {
    get('query').value = '';
    renderSearch();
    get('search-dialog').showModal();
    get('query').focus();
  };
  get('query').oninput = renderSearch;
  for (const button of council.querySelectorAll('[data-dismiss]')) button.onclick = () => button.closest('dialog').close();
  const menu = get('tools');
  get('more').onclick = () => {
    const anchor = get('more').getBoundingClientRect();
    menu.style.left = Math.min(anchor.left, window.innerWidth - 226) + 'px';
    menu.style.top = (anchor.top > 120 ? anchor.top - 88 : anchor.bottom + 6) + 'px';
  };
  menu.onclick = () => menu.hidePopover();
  for (const action of ['configure','credentials','sandbox','apply','report','test']) {
    get(action).onclick = () => {
      get('settings-dialog').close();
      if (action === 'test') get('status').textContent = 'Checking judge connection…';
      send(action);
    };
  }
  get('team-button').onclick = get('pick-models').onclick = () => send('configure');
  input.addEventListener('input', updateSend);
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!get('start').disabled) get('form').requestSubmit();
    }
  };
  get('form').onsubmit = event => {
    event.preventDefault();
    if (get('start').disabled) return;
    starting = true;
    updateSend();
    get('status').textContent = 'Preparing request…';
    send('start', (scope === 'battle' || scope === 'village') && window.ccWar
      ? {request: input.value, attachments: window.ccWar.attachments()} : input.value);
  };
  window.addEventListener('message', ({data:m}) => {
    if (m.type === 'state') {
      hasWorkspace = Boolean(m.folders?.length);
      get('trust').hidden = m.workspaceTrusted !== false;
    }
    if (m.type === 'openCouncil') show(true);
    if (m.type === 'councilState') updateState(m);
    if (m.type === 'councilError' || m.type === 'councilInfo') get('status').textContent = m.text;
    if (m.type === 'councilStarted' && input.value.trim() === m.request) input.value = '';
    if (m.type === 'councilStartFinished') {
      starting = false;
      if (get('status').textContent === 'Preparing request…') get('status').textContent = '';
      updateSend();
    }
  });
  show(true);
  get('trust').onclick = () => get('settings-dialog').close();
  updateSend();
  send('ready');
})();
