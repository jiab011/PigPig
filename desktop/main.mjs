import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, screen, session, shell } from 'electron';
import { release } from 'node:os';
import { fileURLToPath } from 'node:url';

const productionOrigin = 'https://interview-pig.961114216.workers.dev';
const origin = !app.isPackaged && process.argv.includes('--local') ? 'http://127.0.0.1:8787' : productionOrigin;
const overlayPath = '/desktop/overlay';
const overlayPartition = 'persist:pig-overlay';
const shortcut = 'Control+Alt+P';
const overlayMinimum = { width: 320, height: 320 };
const preload = fileURLToPath(new URL('./preload.cjs', import.meta.url));
const documentation = new Set([
  'https://api-docs.deepseek.com/',
  'https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process',
]);
let workbench = null;
let overlay = null;
let overlayReady = false;
let snapshot = null;
let protectedFromCapture = false;

function isPage(url, type) {
  try {
    const page = new URL(url);
    return page.origin === origin && (type === 'overlay'
      ? page.pathname === overlayPath
      : ['/', '/app', '/app/'].includes(page.pathname));
  } catch {
    return false;
  }
}

function isSender(event, type) {
  const contents = (type === 'overlay' ? overlay : workbench)?.webContents;
  return !!contents && event.sender === contents && event.senderFrame === contents.mainFrame
    && isPage(event.senderFrame.url, type);
}

function makeWindow(type, options, windowSession) {
  const win = new BrowserWindow({
    ...options,
    webPreferences: { preload, session: windowSession, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: type === 'overlay' },
  });
  const restrictNavigation = event => {
    if (!isPage(event.url, type)) event.preventDefault();
  };
  win.webContents.on('will-navigate', restrictNavigation);
  win.webContents.on('will-redirect', restrictNavigation);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (type === 'workbench' && documentation.has(url)) void shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  return win;
}

function readSnapshot(value) {
  if (!value || typeof value.sessionId !== 'string' || !value.sessionId || value.sessionId.length > 128
    || typeof value.latestQuestion !== 'string' || typeof value.pendingQuestion !== 'string'
    || typeof value.notice !== 'string' || typeof value.busy !== 'boolean'
    || !['小号', '标准', '大号'].includes(value.fontSize)) return null;

  const answer = value.answer;
  if (answer !== null && (!answer || typeof answer.id !== 'string' || typeof answer.question !== 'string' || typeof answer.text !== 'string')) return null;
  return {
    sessionId: value.sessionId,
    latestQuestion: value.latestQuestion.slice(0, 12000),
    pendingQuestion: value.pendingQuestion.slice(0, 12000),
    busy: value.busy,
    notice: value.notice.slice(0, 500),
    fontSize: value.fontSize,
    answer: answer && { id: answer.id.slice(0, 128), question: answer.question.slice(0, 12000), text: answer.text.slice(0, 100000) },
    transcription: readTranscription(value.transcription),
  };
}

function readTranscription(value) {
  if (!value || typeof value.active !== 'boolean' || typeof value.available !== 'boolean' || typeof value.pending !== 'boolean') return undefined;
  function readSource(source) {
    if (!source || !['idle', 'connecting', 'reconnecting', 'live', 'finalizing'].includes(source.state)
      || typeof source.status !== 'string' || typeof source.text !== 'string') return null;
    return { state: source.state, status: source.status.slice(0, 300), text: source.text.slice(-800) };
  }
  const system = readSource(value.system);
  const microphone = readSource(value.microphone);
  if (!system || !microphone) return undefined;
  return { active: value.active, available: value.available, pending: value.pending, system, microphone };
}

function publishOverlay() {
  if (overlayReady && overlay && snapshot) {
    overlay.webContents.send('pig:overlay:state', { ...snapshot, protectedFromCapture });
  }
}

function closeOverlay() {
  overlayReady = false;
  overlay?.destroy();
}

function clearRoom() {
  snapshot = null;
  protectedFromCapture = false;
  globalShortcut.unregister(shortcut);
  closeOverlay();
}

function notifyWorkbench(message) {
  workbench?.webContents.send('pig:room:notice', message);
}

function toggleOverlay() {
  if (!workbench || !snapshot) return false;
  if (overlay) {
    closeOverlay();
    return true;
  }
  const win = makeWindow('overlay', {
    title: '面试猪 · 悬浮窗', width: 460, height: 490, minWidth: overlayMinimum.width, minHeight: overlayMinimum.height,
    frame: false, alwaysOnTop: true, skipTaskbar: true, show: false,
    transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
  }, session.fromPartition(overlayPartition));
  overlay = win;
  win.setContentProtection(protectedFromCapture);
  const readyTimeout = setTimeout(() => {
    if (overlay !== win || overlayReady) return;
    closeOverlay();
    notifyWorkbench('悬浮窗加载超时，请检查网络后重试。');
  }, 12000);
  win.on('closed', () => {
    clearTimeout(readyTimeout);
    if (overlay === win) {
      overlay = null;
      overlayReady = false;
    }
  });
  win.webContents.on('render-process-gone', () => {
    if (overlay === win) closeOverlay();
  });
  void win.loadURL(origin + overlayPath).catch(() => {
    if (overlay !== win) return;
    closeOverlay();
    notifyWorkbench('无法加载悬浮窗，请检查网络后重试。');
  });
  return true;
}

function registerBridge() {
  ipcMain.on('pig:room:publish', (event, value) => {
    if (!isSender(event, 'workbench')) return;
    const next = readSnapshot(value);
    if (!next) return;
    if (snapshot?.sessionId !== next.sessionId) {
      clearRoom();
      if (!globalShortcut.register(shortcut, toggleOverlay)) notifyWorkbench('Ctrl + Alt + P 已被占用，可点击「悬浮窗」。');
    }
    snapshot = next;
    publishOverlay();
  });
  ipcMain.on('pig:room:clear', (event, id) => {
    if (isSender(event, 'workbench') && snapshot?.sessionId === id) clearRoom();
  });
  ipcMain.handle('pig:room:toggle', event => isSender(event, 'workbench') && toggleOverlay());
  ipcMain.on('pig:overlay:ready', event => {
    if (!isSender(event, 'overlay') || !snapshot) return;
    overlayReady = true;
    publishOverlay();
    overlay.showInactive();
  });
  ipcMain.on('pig:overlay:answer', (event, id) => {
    if (isSender(event, 'overlay') && snapshot?.sessionId === id && !snapshot.busy) {
      workbench.webContents.send('pig:room:answer', id);
    }
  });
  ipcMain.on('pig:overlay:transcription', (event, id, enabled) => {
    if (!isSender(event, 'overlay') || typeof enabled !== 'boolean' || snapshot?.sessionId !== id) return;
    const capture = snapshot.transcription;
    if (!capture || capture.pending || capture.active === enabled || (enabled && !capture.available)) return;
    if (enabled && workbench.isMinimized()) workbench.restore();
    const detail = JSON.stringify({ sessionId: id, enabled });
    // The overlay's click needs to activate getDisplayMedia in the workbench.
    // The normal native source and microphone permission prompts still apply.
    void workbench.webContents.executeJavaScript('window.dispatchEvent(new CustomEvent("pig:room:transcription", { detail: ' + detail + ' }))', enabled)
      .catch(() => notifyWorkbench('无法切换实时转写，请在工作台重试。'));
  });
  ipcMain.on('pig:overlay:close', event => {
    if (isSender(event, 'overlay')) closeOverlay();
  });
  ipcMain.on('pig:overlay:resize', (event, width, height) => {
    if (!isSender(event, 'overlay') || !Number.isFinite(width) || !Number.isFinite(height)) return;
    const { workAreaSize } = screen.getDisplayMatching(overlay.getBounds());
    const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
    overlay.setSize(clamp(width, overlayMinimum.width, workAreaSize.width), clamp(height, overlayMinimum.height, workAreaSize.height));
  });
  ipcMain.on('pig:overlay:protect', (event, enabled) => {
    if (!isSender(event, 'overlay') || typeof enabled !== 'boolean') return;
    overlay.setContentProtection(enabled);
    protectedFromCapture = overlay.isContentProtected();
    publishOverlay();
  });
}

function configureCapture(workspaceSession) {
  let microphoneAllowed = false;
  let choosingDisplay = false;
  const isWorkbench = (contents, mainFrame, url) => !!workbench && contents === workbench.webContents
    && mainFrame && isPage(url, 'workbench');

  workspaceSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (!isWorkbench(contents, details.isMainFrame, details.requestingUrl || requestingOrigin)) return false;
    return permission === 'display-capture' || permission === 'clipboard-sanitized-write'
      || (permission === 'media' && details.mediaType === 'audio' && microphoneAllowed);
  });
  workspaceSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isWorkbench(contents, details.isMainFrame, details.requestingUrl)) return callback(false);
    if (permission === 'display-capture' || permission === 'clipboard-sanitized-write') return callback(true);
    if (permission !== 'media' || details.mediaTypes?.join() !== 'audio') return callback(false);
    if (microphoneAllowed) return callback(true);
    void dialog.showMessageBox(workbench, {
      title: '麦克风权限', type: 'question', message: '允许面试猪使用麦克风进行语音转写？',
      detail: '麦克风是独立的「我」音源。可在工作台随时停止。',
      buttons: ['允许', '取消'], defaultId: 0, cancelId: 1,
    }).then(({ response }) => {
      microphoneAllowed = response === 0 && !contents.isDestroyed() && isWorkbench(contents, true, contents.getURL());
      callback(microphoneAllowed);
    }, () => callback(false));
  });
  workspaceSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const sourceWindow = workbench;
    const valid = () => !!sourceWindow && sourceWindow === workbench && !sourceWindow.isDestroyed()
      && request.frame === sourceWindow.webContents.mainFrame && isPage(request.frame?.url, 'workbench');
    const respond = streams => {
      try { callback(streams); } catch { /* Electron cancels requests from destroyed frames. */ }
    };
    if (!valid() || !isPage(request.securityOrigin, 'workbench') || !request.userGesture || !request.videoRequested || choosingDisplay) return respond(null);
    choosingDisplay = true;
    try {
      const displays = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      if (!displays.length || !valid()) return respond(null);
      const { response } = await dialog.showMessageBox(sourceWindow, {
        type: 'question',
        title: request.audioRequested ? '选择系统音频来源' : '选择截图屏幕',
        message: request.audioRequested ? '选择屏幕以开启 Windows 系统音频' : '请选择要截图的屏幕',
        detail: request.audioRequested ? '使用 Windows 系统输出做语音转写，麦克风另行授权。' : '确认后截取一张图片。',
        buttons: [...displays.map(source => source.name), '取消'],
        defaultId: 0, cancelId: displays.length,
      });
      const video = displays[response];
      if (!video || !valid()) return respond(null);
      return respond(request.audioRequested ? { video, audio: 'loopback' } : { video });
    } catch {
      return respond(null);
    } finally {
      choosingDisplay = false;
    }
  });
}

function configurePagePolicy(windowSession, type) {
  const workspace = type === 'workbench';
  const websocket = origin.replace(/^http/, 'ws');
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'" + (workspace ? ' blob:' : ''),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'" + (workspace ? ' ' + websocket : ''),
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  windowSession.webRequest.onHeadersReceived({ urls: [origin + '/*'] }, (details, callback) => {
    if (details.resourceType !== 'mainFrame' || !isPage(details.url, type)) return callback({});
    const headers = details.responseHeaders || {};
    const name = Object.keys(headers).find(header => header.toLowerCase() === 'content-security-policy') || 'Content-Security-Policy';
    callback({ responseHeaders: { ...headers, [name]: [...(headers[name] || []), policy] } });
  });
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => globalShortcut.unregisterAll());

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    workbench?.restore();
    workbench?.focus();
  });
  void app.whenReady().then(() => {
    if (process.platform !== 'win32' || process.arch !== 'x64' || Number(release().split('.')[2]) < 19041) {
      dialog.showErrorBox('面试猪', '此版本需要 Windows 10 2004 或更新的 x64 系统。');
      app.quit();
      return;
    }
    Menu.setApplicationMenu(null);
    const workspaceSession = session.fromPartition('persist:pig-workbench');
    const overlaySession = session.fromPartition(overlayPartition);
    configurePagePolicy(workspaceSession, 'workbench');
    configurePagePolicy(overlaySession, 'overlay');
    overlaySession.setPermissionCheckHandler(() => false);
    overlaySession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    overlaySession.setDisplayMediaRequestHandler((_request, callback) => callback(null));
    configureCapture(workspaceSession);
    registerBridge();
    workbench = makeWindow('workbench', { title: '面试猪', width: 1260, height: 850, minWidth: 640, minHeight: 540, backgroundColor: '#070b17' }, workspaceSession);
    const main = workbench;
    main.webContents.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
      if (isMainFrame && !isSameDocument) clearRoom();
    });
    main.webContents.on('render-process-gone', clearRoom);
    main.on('closed', () => {
      workbench = null;
      clearRoom();
      app.quit();
    });
    async function openWorkbench() {
      try {
        await main.loadURL(origin);
      } catch (error) {
        if (main.isDestroyed() || error.code === 'ERR_ABORTED') return;
        const { response } = await dialog.showMessageBox(main, {
          type: 'error', title: '面试猪', message: '工作台暂时无法打开',
          detail: origin + '\n请检查网络后重新连接。',
          buttons: ['重试', '退出'], defaultId: 0, cancelId: 1,
        });
        if (main.isDestroyed()) return;
        if (response === 0) void openWorkbench();
        else main.close();
      }
    }
    void openWorkbench();
  });
}
