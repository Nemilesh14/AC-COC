const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('acCouncilHost', {
  postMessage: message => ipcRenderer.send('council:action', message),
  reply: (id, value) => ipcRenderer.send('council:reply', id, value)
});
ipcRenderer.on('council:event', (_, message) => window.postMessage(message, '*'));
