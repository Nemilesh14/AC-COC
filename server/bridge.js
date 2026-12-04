// Browser side of the standalone app: stands in for Studio's Electron preload.
// The War Room UI calls window.acCouncilHost.postMessage(...) and listens for window messages, exactly as in Studio.
(() => {
  const token = document.querySelector('meta[name="ac-token"]').content;
  const post = (url, body) => fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-AC-Token': token}, body: JSON.stringify(body)})
    .then(r => r.ok ? null : r.text().then(t => window.postMessage({type: 'councilError', text: t || 'Request failed.'}, '*')))
    .catch(() => window.postMessage({type: 'councilError', text: 'Lost connection to the War Room server. Is it still running?'}, '*'));
  // Hold outgoing messages until the event stream is open and every page script has run, so no reply
  // (such as the first state) arrives before the War board is listening for it.
  let streamOpen = false, pageReady = document.readyState !== 'loading';
  const waiting = [];
  const ready = () => streamOpen && pageReady;
  const flush = () => { if (ready()) while (waiting.length) post(...waiting.shift()); };
  const send = (url, body) => ready() ? post(url, body) : waiting.push([url, body]);
  window.acCouncilHost = {
    postMessage: message => send('/api/message', message),
    reply: (id, value) => send('/api/reply', {id, value})
  };
  const events = new EventSource('/api/events?token=' + encodeURIComponent(token));
  events.onopen = () => { streamOpen = true; flush(); };
  events.onmessage = e => window.postMessage(JSON.parse(e.data), '*');
  // Studio's window opens on the council; the browser page does the same.
  window.addEventListener('DOMContentLoaded', () => {
    document.querySelector('main')?.classList.add('council-open');
    const council = document.getElementById('council'); if (council) council.hidden = false;
    pageReady = true; flush();
  });
})();
