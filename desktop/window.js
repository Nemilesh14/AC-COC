(() => {
  const get = id => document.getElementById('cc-' + id);
  const action = name => window.acCouncilHost.postMessage({ type: 'action', action: name });
  const usb = id => document.getElementById('usb-' + id);
  const liveAction = (action, values = {}) => window.acCouncilHost.postMessage({type:'usbLive', action, ...values});
  const liveButton = document.createElement('button');
  liveButton.className = 'cc-war-only cc-usb-launch';
  liveButton.setAttribute('aria-haspopup', 'dialog');
  liveButton.setAttribute('aria-controls', 'cc-settings-dialog');
  liveButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 18V4m-3 3 3-3 3 3M7 10v3l5 3m5-7v3l-5 3"/><circle cx="12" cy="20" r="2"/><circle cx="7" cy="9" r="1"/><rect x="16" y="6" width="2" height="2"/></svg><span>Live USB</span>';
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
  usb('start').onclick = () => {
    coachingRequested = true;
    usb('history').replaceChildren();
    liveAction('start', {seat:usb('model').value.trim(), seconds:Number(usb('seconds').value), briefing:window.ccWar?.liveBriefing()});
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
    for (const id of ['model','seconds','start']) usb(id).disabled = m.active;
    for (const id of ['stop','text','ask']) usb(id).disabled = !m.active;
    usb('status').textContent = m.message || 'Coaching · latest reply in ' + (m.elapsed / 1000).toFixed(1) + ' s';
    if (m.call) {
      const row = document.createElement('li');
      row.textContent = (m.question ? 'You asked “' + m.question + '” · ' : '') + '[' + m.urgency + '] ' + m.call + ' — ' + m.why;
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
