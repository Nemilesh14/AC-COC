// Installed as the handler for the desktop workbench's _acCouncil.window command.
function setCouncilWindow(accessor, enabled) {
  const previous = document.querySelector('.monaco-workbench > .ac-council-window');
  if (!enabled) {
    previous?.classList.remove('ac-council-window');
    return;
  }
  for (const frame of document.querySelectorAll('.webview-overlay-content > iframe.webview')) {
    const url = new URL(frame.src);
    if (url.searchParams.get('extensionId') !== 'ac-council.ac-workspace') continue;
    const overlay = frame.parentElement;
    const root = overlay.parentElement;
    if (previous !== root) previous?.classList.remove('ac-council-window');
    root.classList.add('ac-council-window');
    return;
  }
}
