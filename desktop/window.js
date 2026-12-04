(() => {
  const get = id => document.getElementById('cc-' + id);
  const action = name => window.acCouncilHost.postMessage({ type: 'action', action: name });
  const usb = id => document.getElementById('usb-' + id);
  const liveAction = (action, values = {}) => window.acCouncilHost.postMessage({type:'usbLive', action, ...values});
  const liveButton = document.createElement('button');
  liveButton.className = 'cc-war-only cc-usb-launch';
  liveButton.setAttribute('aria-haspopup', 'dialog');
  liveButton.setAttribute('aria-controls', 'cc-settings-dialog');
  liveButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 18V4m-3 3 3-3 3 3M7 10v3l5 3m5-7v3l-5 3"/><circle cx="12" cy="20" r="2"/><circle cx="7" cy="9" r="1"/><rect x="16" y="6" width="2" height="2"/></svg><span>Live war</span>';
  get('pref-appearance').replaceWith(get('pref-usb'));
  get('open').before(liveButton);
  liveButton.onclick = () => window.ccWar.openSettings('usb');
  let coachingRequested = false;
  function stopCoaching() {
    if (coachingRequested) liveAction('stop');
    coachingRequested = false;
  }
  get('settings-dialog').addEventListener('close', stopCoaching);
  get('pref-usb').addEventListener('toggle', () => {
    if (!get('pref-usb').open) stopCoaching();
  });
  const intervals = {api: [[30, '30 seconds'], [60, '1 minute'], [120, '2 minutes']], usb: [[3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds']]};
  const hints = {
    api: 'Reads your clan\'s current war (including Clan War League) from the official Clash of Clans API and calls who should hit which base. Needs a coc token under Provider API keys, registered for this PC\'s IP address.',
    usb: 'Optional: sends your phone screen to the coach for in-raid calls. Connect an Android phone and authorize USB debugging.'
  };
  function syncSource() {
    const source = usb('source').value;
    usb('seconds').replaceChildren(...intervals[source].map(([v, t]) => new Option(t, v, false, v === (source === 'api' ? 60 : 5))));
    usb('hint').textContent = hints[source];
    usb('clan-label').hidden = source !== 'api';
    if (source === 'api' && !usb('clan').value) usb('clan').value = window.ccWar?.profile?.()?.clanTag || '';
  }
  usb('source').onchange = syncSource;
  get('pref-usb').addEventListener('toggle', () => { if (get('pref-usb').open) syncSource(); });
  syncSource();
  usb('start').onclick = () => {
    coachingRequested = true;
    usb('history').replaceChildren();
    usb('war').hidden = true;
    liveAction('start', {seat: usb('model').value, seconds: Number(usb('seconds').value), source: usb('source').value,
      clanTag: usb('clan').value.trim(), briefing: window.ccWar?.liveBriefing()});
  };
  usb('stop').onclick = stopCoaching;
  usb('question').onsubmit = event => {
    event.preventDefault();
    if (usb('text').value.trim()) liveAction('ask', {question:usb('text').value});
    usb('text').value = '';
  };
  window.addEventListener('message', ({data:m}) => {
    if (m?.type !== 'usbLive') return;
    coachingRequested = !!m.active;
    for (const id of ['model','seconds','start','source','clan']) usb(id).disabled = m.active;
    for (const id of ['stop','text','ask']) usb(id).disabled = !m.active;
    usb('status').textContent = m.message || 'Coaching · latest reply in ' + (m.elapsed / 1000).toFixed(1) + ' s';
    if (m.war) {
      const w = m.war;
      usb('war').hidden = false;
      usb('war').textContent = (w.cwl ? 'CWL' : 'War') + ' vs ' + (w.opponent || 'opponent') + ' · ' + w.score.us + '–' + w.score.them + ' stars · ' +
        (w.state === 'preparation' ? 'starts in ' + w.hoursToStart + ' h' : w.hoursLeft + ' h left') + ' · ' + w.attacksLeft + ' attacks left · ' + w.openTargets + ' bases not three-starred';
    }
    if (m.call) {
      const row = document.createElement('li');
      row.textContent = (m.question ? 'You asked “' + m.question + '” · ' : '') + '[' + m.urgency + '] ' + m.call + ' — ' + m.why;
      if (m.assignments?.length || m.warnings?.length) {
        const list = document.createElement('ul');
        for (const a of m.assignments || []) { const li = document.createElement('li'); li.textContent = '#' + a.attacker + ' ' + a.attackerName + ' → enemy #' + a.target + ' ' + a.targetName + (a.why ? ' — ' + a.why : ''); list.append(li); }
        for (const w of m.warnings || []) { const li = document.createElement('li'); li.textContent = 'Removed by rule check: ' + w; list.append(li); }
        row.append(list);
      }
      usb('history').prepend(row);
      if (usb('history').children.length > 12) usb('history').lastElementChild.remove();
    }
  });
  const routes = {
    commands: () => get('settings').click(),
    explorer: () => action('explorer'),
    terminal: () => action('terminal'),
    openFolder: () => action('openFolder'),
    manageTrust: () => action('manageTrust'),
    git: () => window.ccReview.open()
  };
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (button) routes[button.dataset.action]?.();
  });
  get('open').onclick = () => action('explorer');
  document.addEventListener('keydown', event => {
    if (!event.ctrlKey || event.altKey || event.shiftKey || document.querySelector('dialog[open]')) return;
    const shortcut = { o: () => action('openFolder'), k: () => get('find').click(), ',': () => get('settings').click() }[event.key];
    if (shortcut) { event.preventDefault(); shortcut(); }
  });
  get('switch-home').textContent = 'Open project folder';
  get('switch-home').onclick = () => { get('switcher').hidePopover(); action('openFolder'); };
  get('home-link').onclick = () => action('openFolder');
  get('home-link').title = 'Open project folder';
  get('home-link').setAttribute('aria-label', 'Open project folder');
  const dialog = get('desktop-dialog');
  const form = dialog.querySelector('form');
  const fields = get('desktop-fields');
  let request, readValue;
  dialog.addEventListener('close', () => {
    if (request) window.acCouncilHost.reply(request, dialog.returnValue === 'accept' ? readValue() : undefined);
    request = null;
    fields.replaceChildren();
  });
  window.addEventListener('message', ({data:m}) => {
    if (!['desktopPrompt','desktopReport'].includes(m.type)) return;
    request = m.id;
    dialog.returnValue = '';
    const report = m.type === 'desktopReport';
    get('desktop-heading').textContent = m.title || 'Decision report';
    get('desktop-error').textContent = m.error || '';
    form.querySelector('[value=accept]').hidden = report;
    fields.replaceChildren();
    if (report) {
      const pre = document.createElement('pre');
      pre.textContent = m.content;
      fields.append(pre);
    } else if (m.kind === 'pick') {
      const select = document.createElement('select');
      select.multiple = !!m.canPickMany;
      for (const name of m.items) select.add(new Option(name,name));
      fields.append(select);
      readValue = () => select.multiple ? Array.from(select.selectedOptions,o => o.value) : select.value;
    } else {
      const input = document.createElement('input');
      input.type = m.password ? 'password' : 'text';
      input.value = m.value || '';
      fields.append(input);
      readValue = () => input.value;
    }
    fields.firstElementChild.setAttribute('aria-labelledby', 'cc-desktop-heading');
    dialog.showModal();
    fields.firstElementChild.focus();
  });
})();
