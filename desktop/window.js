(() => {
  const get = id => document.getElementById('cc-' + id);
  const action = name => window.acCouncilHost.postMessage({ type: 'action', action: name });
  // Live war coaching is its own mode now (desktop/live.js); Studio has no appearance settings.
  get('pref-appearance').remove();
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
