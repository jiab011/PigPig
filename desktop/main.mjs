import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, screen, session, shell, systemPreferences } from 'electron';
import { release } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { OverlayInputControls } from './input-controls.mjs';
import { defaultServiceOrigin, normalizeServiceOrigin, normalizeConnection, readConnectionSettings, saveConnectionSettings, probeDirect } from './connection-settings.mjs';

// Keep the original profile and partition locations when renaming the app.
// The bundle identifier also remains stable for existing installations.
const profileDirectory = join(app.getPath('appData'), 'Interview Pig');
mkdirSync(profileDirectory, { recursive: true });
app.setPath('userData', profileDirectory);
app.setPath('sessionData', profileDirectory);
app.setName('PigPig');

let connection = readConnectionSettings(profileDirectory);
let origin = !app.isPackaged && process.argv.includes('--local') ? 'http://127.0.0.1:8787' : connection.origin;
const localOverlayURL = new URL('./ui/overlay.html', import.meta.url).href;
const localConnectionURL = new URL('./ui/connection.html', import.meta.url).href;
const overlayPartition = 'persist:pig-overlay';
const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const shortcuts = isMac ? ['Command+Alt+P', 'Control+Alt+P'] : ['Control+Alt+P'];
const overlayMinimum = { width: 320, height: 320 };
const preload = fileURLToPath(new URL('./preload.cjs', import.meta.url));
const documentation = new Set([
  'https://github.com/jiab011/PigPig/releases/latest',
  'https://api-docs.deepseek.com/',
  'https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process',
]);
let workbench = null;
let overlay = null;
let overlayReady = false;
let overlayResizeStart = null;
let snapshot = null;
let protectedFromCapture = false;
let protectionError = '';
let inputControls = null;
let lastQuickAnswerAt = 0;
let connectionWindow = null;
let connectionGeneration = 0;

function isPage(url, type) {
  try {
    const page = new URL(url);
    if (type === 'overlay') return page.href === localOverlayURL;
    if (type === 'connection') return page.href === localConnectionURL;
    return page.origin === origin && ['/', '/app', '/app/'].includes(page.pathname);
  } catch {
    return false;
  }
}

function isSender(event, type) {
  const contents = (type === 'overlay' ? overlay : type === 'connection' ? connectionWindow : workbench)?.webContents;
  return !!contents && event.sender === contents && event.senderFrame === contents.mainFrame
    && isPage(event.senderFrame.url, type);
}

function makeWindow(type, options, windowSession) {
  const win = new BrowserWindow({
    ...options,
    webPreferences: { preload, session: windowSession, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
      additionalArguments: type === 'overlay' ? ['--pigpig-overlay'] : type === 'connection' ? ['--pigpig-connection'] : [] },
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
  win.webContents.on('page-title-updated', event => {
    event.preventDefault();
    if (!win.isDestroyed()) win.setTitle(options.title);
  });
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
    // This is the native exclusion flag, not proof of what a remote meeting
    // participant receives. Capture applications can override/ignore it.
    overlay.webContents.send('pig:overlay:state', {
      ...snapshot,
      protectedFromCapture,
      captureProtectionAvailable: true,
      inputControls: inputControls?.state,
      notice: [protectionError, snapshot.notice].filter(Boolean).join('\n'),
    });
  }
}

function applyOverlayProtection(win, enabled) {
  let failed = false;
  try {
    // On macOS Electron sets NSWindow.sharingType = NSWindowSharingNone.
    // Apply to the floating window only, including before its first display.
    win.setContentProtection(enabled);
  } catch {
    failed = true;
  }
  try {
    protectedFromCapture = win.isContentProtected();
  } catch {
    protectedFromCapture = false;
    failed = true;
  }
  protectionError = failed || protectedFromCapture !== enabled
    ? `系统未能${enabled ? '开启' : '关闭'}悬浮窗保护，请重新打开悬浮窗重试。` : '';
}

function closeOverlay() {
  overlayReady = false;
  inputControls?.setActive(false);
  if (isMac) void app.dock?.show().catch(() => {});
  overlay?.destroy();
}

function clearRoom() {
  snapshot = null;
  protectedFromCapture = false;
  protectionError = '';
  lastQuickAnswerAt = 0;
  for (const shortcut of shortcuts) globalShortcut.unregister(shortcut);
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
  return openOverlay();
}

function toggleOverlayFromShortcut() {
  const controls = inputControls?.state;
  if (isWindows && overlayReady && controls?.running) {
    const { kind, code, modifiers } = controls.binding;
    // Ctrl+Alt+P is also a possible Windows quick-answer binding.
    if (controls.recording || (kind === 'key' && code === 0x50 && modifiers === 6)) return;
  }
  toggleOverlay();
}

function setWorkbenchTaskbarHidden(hidden) {
  for (const win of [workbench, connectionWindow]) {
    if (win && !win.isDestroyed()) win.setSkipTaskbar(hidden);
  }
}

function fitWindowsOverlay(win, width, height, resize = false) {
  const current = win.getBounds();
  const area = screen.getDisplayMatching(current).workArea;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
  const minWidth = Math.min(overlayMinimum.width, area.width);
  const minHeight = Math.min(overlayMinimum.height, area.height);
  const right = area.x + area.width, bottom = area.y + area.height;
  const x = clamp(current.x, area.x, right - minWidth);
  const y = clamp(current.y, area.y, bottom - minHeight);
  width = clamp(width ?? current.width, minWidth, resize ? right - x : area.width);
  height = clamp(height ?? current.height, minHeight, resize ? bottom - y : area.height);
  const next = { x: Math.min(x, right - width), y: Math.min(y, bottom - height), width, height };
  if (Object.keys(next).some(key => next[key] !== current[key])) win.setBounds(next);
}

function openOverlay(bounds) {
  const win = makeWindow('overlay', {
    title: 'PigPig · 悬浮窗', width: 460, height: 490, minWidth: overlayMinimum.width, minHeight: overlayMinimum.height,
    ...bounds,
    ...(isWindows ? { minWidth: 1, minHeight: 1, maximizable: false, minimizable: false } : {}),
    frame: false, alwaysOnTop: true, skipTaskbar: true, show: false,
    transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
  }, session.fromPartition(overlayPartition));
  overlay = win;
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (isWindows) {
    win.setAlwaysOnTop(true, 'pop-up-menu');
    fitWindowsOverlay(win);
    win.on('moved', () => fitWindowsOverlay(win));
  }
  applyOverlayProtection(win, protectedFromCapture);
  const readyTimeout = setTimeout(() => {
    if (overlay !== win || overlayReady) return;
    closeOverlay();
    notifyWorkbench('悬浮窗未能载入，请重新打开应用。');
  }, 12000);
  win.on('closed', () => {
    clearTimeout(readyTimeout);
    if (overlay === win) {
      overlay = null;
      overlayReady = false;
      overlayResizeStart = null;
      inputControls?.setActive(false);
      if (isMac) void app.dock?.show().catch(() => {});
      if (isWindows) setWorkbenchTaskbarHidden(false);
    }
  });
  win.on('move', () => { if (overlay === win) inputControls?.setBounds(win.getBounds()); });
  win.on('resize', () => { if (overlay === win) inputControls?.setBounds(win.getBounds()); });
  win.on('focus', () => inputControls?.refresh());
  win.webContents.on('render-process-gone', () => {
    if (overlay === win) closeOverlay();
  });
  void win.loadURL(localOverlayURL).catch(() => {
    if (overlay !== win) return;
    closeOverlay();
    notifyWorkbench('无法打开本机悬浮窗，请重新打开或安装应用。');
  });
  return true;
}

function requestQuickAnswer(id) {
  if (!workbench || snapshot?.sessionId !== id || snapshot.busy || Date.now() - lastQuickAnswerAt < 650) return;
  lastQuickAnswerAt = Date.now();
  workbench.webContents.send('pig:room:answer', id);
}

function openConnectionSettings() {
  if (connectionWindow && !connectionWindow.isDestroyed()) { connectionWindow.show(); connectionWindow.focus(); return; }
  const settingsSession = session.fromPartition('pig-connection-settings');
  settingsSession.setPermissionCheckHandler(() => false);
  settingsSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  settingsSession.setDisplayMediaRequestHandler((_request, callback) => callback(null));
  connectionWindow = makeWindow('connection', {
    title: 'PigPig · 连接设置', width: 680, height: 620, minWidth: 500, minHeight: 450, backgroundColor: '#101521',
    skipTaskbar: isWindows && overlayReady,
  }, settingsSession);
  connectionWindow.on('closed', () => { connectionWindow = null; });
  void connectionWindow.loadURL(localConnectionURL).catch(() => notifyWorkbench('无法打开连接设置，请重新打开应用。'));
}

async function checkSystemConnection(url) {
  try {
    const checker = session.fromPartition('pig-network-diagnostics');
    await checker.setProxy({ mode: 'system' });
    const response = await checker.fetch(url, { method: 'HEAD', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7000) });
    return { reachable: true, ok: response.ok, status: response.status, message: response.ok ? '可通过系统网络配置访问' : '服务返回错误 HTTP ' + response.status };
  } catch { return { reachable: false, ok: false, message: '系统代理连接失败或超时' }; }
}

function registerBridge() {
  ipcMain.handle('pig:connection:read', event => isSender(event, 'connection') ? { ...connection, defaultOrigin: defaultServiceOrigin } : null);
  ipcMain.handle('pig:connection:test', async (event, value) => {
    if (!isSender(event, 'connection')) return null;
    try {
      const url = normalizeServiceOrigin(value);
      const [direct, system] = await Promise.all([probeDirect(url), checkSystemConnection(url)]);
      return { direct, system };
    } catch (error) { return { error: error.message }; }
  });
  ipcMain.handle('pig:connection:save', async (event, value) => {
    if (!isSender(event, 'connection')) return { ok: false };
    try {
      const next = normalizeConnection(value);
      connection = saveConnectionSettings(profileDirectory, next);
      origin = connection.origin;
      clearRoom();
      const workspaceSession = session.fromPartition('persist:pig-workbench');
      configurePagePolicy(workspaceSession, 'workbench');
      configureCapture(workspaceSession);
      void connectWorkbench();
      const settingsWindow = connectionWindow;
      setTimeout(() => { if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.close(); }, 100);
      return { ok: true };
    } catch { return { ok: false, message: '保存失败，请检查 HTTPS 服务地址和连接方式。' }; }
  });
  ipcMain.on('pig:room:publish', (event, value) => {
    if (!isSender(event, 'workbench')) return;
    const next = readSnapshot(value);
    if (!next) return;
    if (snapshot?.sessionId !== next.sessionId) {
      clearRoom();
      const registered = shortcuts.map(shortcut => globalShortcut.register(shortcut, toggleOverlayFromShortcut));
      if (!registered.some(Boolean)) notifyWorkbench('悬浮窗快捷键已被占用，可点击「悬浮窗」。');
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
    applyOverlayProtection(overlay, protectedFromCapture);
    overlayReady = true;
    const windowHandle = isWindows ? overlay.getNativeWindowHandle().readBigInt64LE() : undefined;
    inputControls?.setActive(true, overlay.getBounds(), windowHandle);
    // Hide only PigPig's icon; leave the system Dock and menu bar alone.
    if (isMac) app.dock?.hide();
    if (isWindows) setWorkbenchTaskbarHidden(true);
    publishOverlay();
    overlay.showInactive();
    if (isWindows) overlay.moveTop();
  });
  ipcMain.on('pig:overlay:answer', (event, id) => {
    if (isSender(event, 'overlay')) requestQuickAnswer(id);
  });
  ipcMain.on('pig:overlay:input', (event, action, value) => {
    if (!isSender(event, 'overlay') || !inputControls) return;
    if (action === 'record') inputControls.startRecording();
    else if (action === 'cancel') inputControls.cancelRecording();
    else if (action === 'reset') inputControls.resetBinding();
    else if (action === 'scroll' && typeof value === 'boolean') inputControls.setGlobalScroll(value);
    else if (action === 'permission') inputControls.requestPermission();
    else if (action === 'settings' && isMac) void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent').catch(() => {});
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
    if (isWindows) {
      fitWindowsOverlay(overlay, width, height, true);
      return;
    }
    const { workAreaSize } = screen.getDisplayMatching(overlay.getBounds());
    const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
    overlay.setSize(clamp(width, overlayMinimum.width, workAreaSize.width), clamp(height, overlayMinimum.height, workAreaSize.height));
  });
  ipcMain.on('pig:overlay:resize-drag', (event, phase) => {
    if (!isWindows || !isSender(event, 'overlay')) return;
    if (phase === 'start') {
      overlayResizeStart = { cursor: screen.getCursorScreenPoint(), bounds: overlay.getBounds() };
    } else if (phase === 'move' && overlayResizeStart) {
      const { cursor, bounds } = overlayResizeStart;
      const point = screen.getCursorScreenPoint();
      fitWindowsOverlay(overlay, bounds.width + point.x - cursor.x, bounds.height + point.y - cursor.y, true);
    } else if (phase === 'end') overlayResizeStart = null;
  });
  ipcMain.on('pig:overlay:protect', (event, enabled) => {
    if (!isSender(event, 'overlay') || typeof enabled !== 'boolean') return;
    applyOverlayProtection(overlay, enabled);
    if (isMac && !enabled && protectedFromCapture && protectionError) {
      // In some live macOS sessions an existing NSWindow retains sharingNone
      // after the disable request. A fresh window starts with sharingReadOnly.
      // Keep its geometry and the same web partition; never relabel a failed
      // native request as successful. The replacement is checked before show.
      const bounds = overlay.getBounds();
      closeOverlay();
      protectedFromCapture = false;
      openOverlay(bounds);
      return;
    }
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
      title: '麦克风权限', type: 'question', message: '允许PigPig使用麦克风进行语音转写？',
      detail: '麦克风是独立的「我」音源。可在工作台随时停止。',
      buttons: ['允许', '取消'], defaultId: 0, cancelId: 1,
    }).then(async ({ response }) => {
      const valid = () => !contents.isDestroyed() && isWorkbench(contents, true, contents.getURL());
      microphoneAllowed = response === 0 && valid()
        && (!isMac || await systemPreferences.askForMediaAccess('microphone')) && valid();
      if (isMac && response === 0 && !microphoneAllowed && valid()) {
        notifyWorkbench('请在「系统设置 → 隐私与安全性 → 麦克风」中允许PigPig，然后重新打开客户端。');
      }
      callback(microphoneAllowed);
    }).catch(() => callback(false));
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
        message: request.audioRequested ? '选择屏幕以开启系统音频' : '请选择要截图的屏幕',
        detail: request.audioRequested
          ? (isMac ? '使用 Mac 系统输出做语音转写。请允许 macOS 的屏幕与系统音频录制请求，麦克风另行授权。' : '使用 Windows 系统输出做语音转写，麦克风另行授权。')
          : '确认后截取一张图片。',
        buttons: [...displays.map(source => source.name), '取消'],
        defaultId: 0, cancelId: displays.length,
      });
      const video = displays[response];
      if (!video || !valid()) return respond(null);
      return respond(request.audioRequested ? { video, audio: 'loopback' } : { video });
    } catch {
      if (isMac && valid()) notifyWorkbench('无法读取屏幕。请在「系统设置 → 隐私与安全性 → 屏幕与系统音频录制」中允许PigPig，然后重新打开客户端。');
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

function createWorkbench() {
  const workspaceSession = session.fromPartition('persist:pig-workbench');
  workbench = makeWindow('workbench', { title: 'PigPig', width: 1260, height: 850, minWidth: 640, minHeight: 540, backgroundColor: '#070b17' }, workspaceSession);
  const main = workbench;
  main.webContents.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument) clearRoom();
  });
  main.webContents.on('render-process-gone', clearRoom);
  main.on('closed', () => {
    workbench = null;
    clearRoom();
    if (!isMac) app.quit();
  });
  void connectWorkbench(main);
}

async function connectWorkbench(main = workbench) {
  if (!main || main.isDestroyed()) return;
  const generation = ++connectionGeneration, url = origin;
  const valid = () => !main.isDestroyed() && generation === connectionGeneration && url === origin;
  try {
    const workspaceSession = session.fromPartition('persist:pig-workbench');
    let mode = connection.mode;
    if (url.startsWith('http://127.0.0.1:')) mode = 'direct';
    else if (mode === 'auto') mode = (await probeDirect(url, 3500)).reachable ? 'direct' : 'system';
    if (!valid()) return;
    await workspaceSession.setProxy({ mode });
    await workspaceSession.closeAllConnections();
    if (valid()) await main.loadURL(url);
  } catch (error) {
    if (!valid() || error.code === 'ERR_ABORTED') return;
    const { response } = await dialog.showMessageBox(main, {
      type: 'error', title: 'PigPig', message: '工作台暂时无法连接', detail: url + '\n可以检查服务地址、直连与系统代理状态。',
      buttons: ['重试', '连接设置', '退出'], defaultId: 0, cancelId: 2,
    });
    if (!valid()) return;
    if (response === 0) void connectWorkbench(main);
    else if (response === 1) openConnectionSettings();
    else app.quit();
  }
}

app.on('window-all-closed', () => { if (!isMac) app.quit(); });
app.on('will-quit', () => { inputControls?.dispose(); globalShortcut.unregisterAll(); });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!workbench && app.isReady()) createWorkbench();
    workbench?.restore();
    workbench?.focus();
  });
  void app.whenReady().then(() => {
    const [macMajor, macMinor] = process.getSystemVersion().split('.').map(Number);
    const supportedMac = isMac && ['arm64', 'x64'].includes(process.arch) && (macMajor > 14 || (macMajor === 14 && macMinor >= 2));
    const supportedWindows = isWindows && process.arch === 'x64' && Number(release().split('.')[2]) >= 19041;
    if (!supportedMac && !supportedWindows) {
      dialog.showErrorBox('PigPig', '需要 macOS 14.2 或更新系统（Apple Silicon / Intel），或 Windows 10 2004 或更新的 x64 系统。');
      app.quit();
      return;
    }
    Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { label: '显示', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
      { label: '面试', submenu: [{ label: '显示或关闭悬浮窗（⌘⌥P / ⌃⌥P）', click: toggleOverlay }] },
      { label: '连接', submenu: [{ label: '服务连接设置…', click: openConnectionSettings }, { label: '重新连接工作台', click: () => { void connectWorkbench(); } }] },
      { role: 'windowMenu' },
    ]) : null);
    const workspaceSession = session.fromPartition('persist:pig-workbench');
    const overlaySession = session.fromPartition(overlayPartition);
    inputControls = new OverlayInputControls({
      directory: profileDirectory, onChange: publishOverlay,
      onAnswer: () => { if (overlayReady && snapshot) requestQuickAnswer(snapshot.sessionId); },
      onScroll: delta => { if (overlayReady && overlay) overlay.webContents.send('pig:overlay:scroll', delta); },
    });
    configurePagePolicy(workspaceSession, 'workbench');
    overlaySession.setPermissionCheckHandler(() => false);
    overlaySession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    overlaySession.setDisplayMediaRequestHandler((_request, callback) => callback(null));
    configureCapture(workspaceSession);
    registerBridge();
    if (isWindows) {
      const refitOverlay = () => { if (overlay) fitWindowsOverlay(overlay); };
      screen.on('display-removed', refitOverlay);
      screen.on('display-metrics-changed', refitOverlay);
    }
    createWorkbench();
    app.on('activate', () => {
      if (!workbench) createWorkbench();
      else workbench.show();
    });
  }).catch(error => {
    dialog.showErrorBox('PigPig', '客户端启动失败：' + error.message);
    app.quit();
  });
}
