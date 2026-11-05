// Sandboxed Electron preloads use CommonJS and can only require approved modules.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

if (process.isMainFrame) {
  if (location.pathname === '/desktop/overlay') {
    contextBridge.exposeInMainWorld('pigOverlay', {
      onState: callback => {
        const unsubscribe = subscribe('pig:overlay:state', callback);
        ipcRenderer.send('pig:overlay:ready');
        return unsubscribe;
      },
      quickAnswer: sessionId => ipcRenderer.send('pig:overlay:answer', sessionId),
      setTranscription: (sessionId, enabled) => {
        if (navigator.userActivation.isActive) ipcRenderer.send('pig:overlay:transcription', sessionId, enabled);
      },
      close: () => ipcRenderer.send('pig:overlay:close'),
      resize: (width, height) => ipcRenderer.send('pig:overlay:resize', width, height),
      setProtection: enabled => ipcRenderer.send('pig:overlay:protect', enabled),
    });
  } else if (['/', '/app', '/app/'].includes(location.pathname)) {
    contextBridge.exposeInMainWorld('pigDesktop', {
      publish: snapshot => ipcRenderer.send('pig:room:publish', snapshot),
      clear: sessionId => ipcRenderer.send('pig:room:clear', sessionId),
      toggle: () => ipcRenderer.invoke('pig:room:toggle'),
      onQuickAnswer: callback => subscribe('pig:room:answer', callback),
      onNotice: callback => subscribe('pig:room:notice', callback),
    });
  }
}
