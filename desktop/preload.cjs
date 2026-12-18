// Sandboxed Electron preloads use CommonJS and can only require approved modules.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');
const captureProtectionAvailable = ['darwin', 'win32'].includes(process.platform);
const captureProtectionTitle = '切换当前悬浮窗的捕获保护';
const localOverlay = location.protocol === 'file:' && process.argv.includes('--pigpig-overlay');
const localConnection = location.protocol === 'file:' && process.argv.includes('--pigpig-connection');
let protectionState = null;
let updateProtectionControl = () => {};

function applyPigPigBranding() {
  // Hosted pages can update separately. Only touch dedicated brand labels,
  // preserving React nodes and all interview/user-supplied text.
  const update = () => {
    const title = document.title.replace(/面试猪|Interview Pig/g, 'PigPig');
    if (title !== document.title) document.title = title;
    for (const label of document.querySelectorAll('.auth-eyebrow, .brand > span:last-child, .desktop-overlay-title > span, .desktop-overlay-empty')) {
      for (const node of label.childNodes) {
        if (node.nodeType !== 3 || !/面试猪|Interview Pig/.test(node.nodeValue)) continue;
        node.nodeValue = node.nodeValue.replace(/面试猪|Interview Pig/g, 'PigPig');
      }
    }
  };
  update();
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  window.addEventListener('unload', () => observer.disconnect(), { once: true });
}

function syncMacCaptureControl() {
  // The hosted overlay updates independently of the desktop client. Preserve
  // React's text/SVG nodes while displaying the actual native protection flag.
  const style = document.createElement('style');
  style.textContent = `
    .desktop-overlay-actions button[data-pig-capture-native] { font-size: 0 !important; }
    .desktop-overlay-actions button[data-pig-capture-native]::after { content: attr(data-pig-capture-label); font-size: 13px; line-height: 1.5; }
  `;
  document.head.append(style);
  const update = () => {
    const available = protectionState?.captureProtectionAvailable === true;
    const enabled = available && protectionState.protectedFromCapture === true;
    const label = !protectionState ? '读取保护状态…' : !available ? '捕获保护不可用' : enabled ? '悬浮窗保护已开启' : '开启悬浮窗保护';
    for (const button of document.querySelectorAll('.desktop-overlay-actions button')) {
      if (!button.hasAttribute('data-pig-capture-control') && !button.hasAttribute('data-pig-capture-native') && !/捕获保护|悬浮窗保护|Mac\s*未受保护/.test(button.textContent)) continue;
      if (button.disabled === available) button.disabled = !available;
      button.setAttribute('data-pig-capture-native', 'true');
      button.setAttribute('data-pig-capture-label', label);
      button.setAttribute('aria-label', label);
      if (available) {
        if (button.getAttribute('aria-pressed') !== String(enabled)) button.setAttribute('aria-pressed', String(enabled));
      } else if (button.hasAttribute('aria-pressed')) button.removeAttribute('aria-pressed');
      if (button.title !== captureProtectionTitle) button.title = captureProtectionTitle;
    }
  };
  updateProtectionControl = update;
  update();
  const observer = new MutationObserver(update);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-pressed', 'title'] });
  window.addEventListener('unload', () => observer.disconnect(), { once: true });
}

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

if (process.isMainFrame) {
  if (!localOverlay && ['/', '/app', '/app/', '/desktop/overlay'].includes(location.pathname)) {
    window.addEventListener('DOMContentLoaded', applyPigPigBranding, { once: true });
  }
  if (localOverlay || location.pathname === '/desktop/overlay') {
    if (!localOverlay && process.platform === 'darwin') {
      ipcRenderer.on('pig:overlay:state', (_event, state) => {
        protectionState = state;
        updateProtectionControl();
      });
      window.addEventListener('DOMContentLoaded', syncMacCaptureControl, { once: true });
    }
    contextBridge.exposeInMainWorld('pigOverlay', {
      captureProtectionAvailable,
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
      resizeDrag: process.platform === 'win32' ? phase => ipcRenderer.send('pig:overlay:resize-drag', phase) : undefined,
      setProtection: enabled => ipcRenderer.send('pig:overlay:protect', enabled),
      startHotkeyRecording: () => ipcRenderer.send('pig:overlay:input', 'record'),
      cancelHotkeyRecording: () => ipcRenderer.send('pig:overlay:input', 'cancel'),
      resetQuickShortcut: () => ipcRenderer.send('pig:overlay:input', 'reset'),
      setGlobalScroll: enabled => ipcRenderer.send('pig:overlay:input', 'scroll', enabled),
      requestInputAccess: () => ipcRenderer.send('pig:overlay:input', 'permission'),
      openInputSettings: () => ipcRenderer.send('pig:overlay:input', 'settings'),
    });
    let delta = 0, frame = 0;
    ipcRenderer.on('pig:overlay:scroll', (_event, amount) => {
      if (!Number.isFinite(amount)) return;
      delta += Math.max(-1600, Math.min(1600, amount));
      if (!frame) frame = requestAnimationFrame(() => {
        const body = document.querySelector('.desktop-overlay-body');
        if (body) body.scrollTop += delta;
        delta = 0; frame = 0;
      });
    });
  } else if (localConnection) {
    contextBridge.exposeInMainWorld('pigConnection', {
      read: () => ipcRenderer.invoke('pig:connection:read'),
      test: origin => ipcRenderer.invoke('pig:connection:test', origin),
      save: value => ipcRenderer.invoke('pig:connection:save', value),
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
