import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { defaultServiceOrigin, normalizeServiceOrigin, normalizeConnection } from '../desktop/connection-settings.mjs';

// Run the actual main process with Electron/OS boundaries replaced. No real
// microphone, screen, cloud account, or installed Electron runtime is needed.
const entry = new URL('../desktop/main.mjs', import.meta.url);
const source = readFileSync(entry, 'utf8')
  .replace(/^import (\{[^\n]+\}) from 'electron';$/m, 'const $1 = electron;')
  .replace(/^import .* from 'node:os';$/m, '')
  .replace(/^import .* from 'node:url';$/m, '')
  .replace(/^import .* from 'node:fs';$/m, '')
  .replace(/^import .* from 'node:path';$/m, '')
  .replace(/^import .* from '\.\/input-controls.mjs';$/m, '')
  .replace(/^import .* from '\.\/connection-settings.mjs';$/m, '')
  .replaceAll('import.meta.url', JSON.stringify(entry.href));
const origin = defaultServiceOrigin;

async function boot({ platform = 'darwin', arch = 'arm64', version = '14.2', osRelease = '23.2.0' } = {}) {
  const state = { windows: [], sessions: new Map(), responses: [], osRequests: [], shortcuts: new Map(), errors: [], timers: new Map(), paths: {}, osAllowed: true, quit: false, dockIconVisible: true };
  const app = Object.assign(new EventEmitter(), {
    dock: platform === 'darwin' ? { hide() { state.dockIconVisible = false; }, async show() { state.dockIconVisible = true; } } : undefined,
    isPackaged: true, requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(), isReady: () => true,
    quit: () => { state.quit = true; },
    getPath: () => '/fixture-app-data',
    setPath: (name, path) => { state.paths[name] = path; },
    setName: name => { state.appName = name; },
  });
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.bounds = { x: options.x ?? 100, y: options.y ?? 120, width: options.width ?? 460, height: options.height ?? 490 };
      this.skipTaskbar = !!options.skipTaskbar;
      this.alwaysOnTopLevel = '';
      this.movedTop = 0;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: '' }, sent: [],
        getURL: () => this.webContents.mainFrame.url,
        isDestroyed: () => !!this.destroyed,
        setWindowOpenHandler() {},
        send: (...args) => this.webContents.sent.push(args),
      });
      state.windows.push(this);
    }
    async loadURL(url) { this.webContents.mainFrame.url = url; }
    isDestroyed() { return !!this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    setContentProtection(enabled) {
      if (this.protectionThrows) throw new Error('fixture native failure');
      if (!this.protectionIgnored) this.protected = enabled;
    }
    isContentProtected() { return !!this.protected; }
    setVisibleOnAllWorkspaces(visible, options) { this.allSpaces = visible && options.visibleOnFullScreen; }
    setAlwaysOnTop(flag, level = '') { this.alwaysOnTop = flag; this.alwaysOnTopLevel = level; }
    setSkipTaskbar(hidden) { this.skipTaskbar = hidden; }
    moveTop() { this.movedTop++; }
    getNativeWindowHandle() { const b = Buffer.alloc(8); b.writeBigInt64LE(987654n); return b; }
    showInactive() { this.protectedWhenShown = this.protected; this.shown = true; }
    show() { this.shown = true; }
    restore() {}
    focus() {}
    getBounds() { return { ...this.bounds }; }
    setBounds(next) { this.bounds = { ...this.bounds, ...next }; }
    setSize(width, height) { this.bounds = { ...this.bounds, width, height }; }
    setTitle(title) { this.title = title; }
  }
  const electron = {
    app, BrowserWindow: Window, ipcMain: Object.assign(new EventEmitter(), { handle(name, callback) { this.on(name, callback); } }),
    dialog: { showErrorBox: (...args) => state.errors.push(args), showMessageBox: async () => ({ response: state.responses.shift() ?? 0 }) },
    globalShortcut: {
      register: (key, handler) => { state.shortcuts.set(key, handler); return true; },
      unregister: key => state.shortcuts.delete(key), unregisterAll: () => state.shortcuts.clear(),
    },
    Menu: { buildFromTemplate: items => items, setApplicationMenu: menu => { state.menu = menu; } },
    desktopCapturer: { getSources: async () => [{ id: 'screen:1', name: 'Display 1' }] },
    screen: Object.assign(new EventEmitter(), {
      cursor: { x: 400, y: 400 },
      getCursorScreenPoint() { return { ...this.cursor }; },
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 }, workAreaSize: { width: 1920, height: 1040 } }),
    }), shell: {},
    systemPreferences: { askForMediaAccess: async kind => { state.osRequests.push(kind); return state.osAllowed; } },
    session: { fromPartition(name) {
      if (!state.sessions.has(name)) state.sessions.set(name, {
        webRequest: { onHeadersReceived() {} },
        setPermissionCheckHandler(handler) { this.check = handler; },
        setPermissionRequestHandler(handler) { this.request = handler; },
        setDisplayMediaRequestHandler(handler) { this.display = handler; },
        async setProxy(value) { this.proxy = value; },
        async closeAllConnections() { this.connectionsClosed = true; },
        async fetch() { return { ok: true, status: 200 }; },
      });
      return state.sessions.get(name);
    } },
  };
  class OverlayInputControls {
    constructor(options) { this.options = options; state.input = this; this.state = { available: platform === 'darwin' || platform === 'win32', permission: false, running: false, recording: false, binding: { kind: 'key', code: 40, modifiers: 12, label: '⌘⌥ K' }, globalScroll: true }; }
    setActive(active, bounds, windowHandle) { this.active = active; this.bounds = bounds; this.windowHandle = windowHandle; }
    setBounds(bounds) { this.bounds = bounds; }
    refresh() {}
    dispose() { this.active = false; }
    startRecording() { this.state.recording = true; }
    cancelRecording() { this.state.recording = false; }
    resetBinding() {}
    setGlobalScroll(value) { this.state.globalScroll = value; }
    requestPermission() { this.permissionRequested = true; }
  }
  runInNewContext(source, {
    electron, OverlayInputControls, defaultServiceOrigin, normalizeServiceOrigin, normalizeConnection,
    readConnectionSettings: () => ({ origin, mode: 'system' }),
    saveConnectionSettings: (_directory, value) => { state.savedConnection = value; return value; },
    probeDirect: async () => ({ reachable: true, ok: true, status: 200, message: 'fixture' }),
    AbortSignal, URL, fileURLToPath, join, mkdirSync() {}, release: () => osRelease,
    process: { platform, arch, argv: [], getSystemVersion: () => version },
    setTimeout: callback => { const id = state.timers.size + 1; state.timers.set(id, callback); return id; },
    clearTimeout: id => state.timers.delete(id),
  });
  await new Promise(resolve => setImmediate(resolve));
  return { ...state, state, app, ipc: electron.ipcMain, main: state.windows[0], workspace: state.sessions.get('persist:pig-workbench'), overlaySession: state.sessions.get('persist:pig-overlay') };
}

const eventFor = window => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
const details = { isMainFrame: true, requestingUrl: origin + '/', mediaTypes: ['audio'] };
const requestMicrophone = (client, override = {}) => new Promise(resolve => {
  client.workspace.request(client.main.webContents, 'media', resolve, { ...details, ...override });
});
const capture = (client, override = {}) => new Promise(resolve => {
  client.workspace.display({ frame: client.main.webContents.mainFrame, securityOrigin: origin, userGesture: true, videoRequested: true, audioRequested: true, ...override }, resolve);
});

const mac = await boot();
assert.equal(mac.state.quit, false);
assert.equal(mac.main.webContents.getURL(), origin);
assert.equal(mac.state.appName, 'PigPig');
assert.equal(mac.state.paths.userData, join('/fixture-app-data', 'Interview Pig'));
assert.equal(mac.state.paths.sessionData, mac.state.paths.userData, 'renaming must preserve the existing browser partitions');
let titlePrevented = false;
mac.main.webContents.emit('page-title-updated', { preventDefault() { titlePrevented = true; } });
assert.equal(titlePrevented, true);
assert.equal(mac.main.title, 'PigPig');
assert.ok(mac.menu.some(item => item.role === 'editMenu'), 'Mac editing shortcuts need a native menu');
assert.equal(mac.main.options.webPreferences.sandbox, true);
assert.equal(mac.main.options.webPreferences.contextIsolation, true);
assert.equal(mac.main.options.webPreferences.nodeIntegration, false);
assert.equal(mac.workspace.proxy.mode, 'system');
assert.equal(mac.workspace.connectionsClosed, true);
assert.equal(await mac.ipc.listeners('pig:connection:test')[0](eventFor(mac.main), 'https://untrusted.example'), null);

assert.equal(await requestMicrophone(mac, { requestingUrl: 'https://other.example/' }), false);
assert.equal(await requestMicrophone(mac, { isMainFrame: false }), false);
assert.equal(await requestMicrophone(mac, { mediaTypes: ['video'] }), false);
assert.equal(mac.osRequests.length, 0, 'untrusted frames and camera requests cannot request OS access');
mac.responses.push(1);
assert.equal(await requestMicrophone(mac), false);
assert.equal(mac.osRequests.length, 0, 'cancelling the app prompt cannot open an OS permission prompt');
mac.state.osAllowed = false;
assert.equal(await requestMicrophone(mac), false, 'OS denial must reach Chromium');
mac.state.osAllowed = true;
assert.equal(await requestMicrophone(mac), true);
assert.deepEqual(mac.osRequests, ['microphone', 'microphone']);
assert.equal(mac.workspace.check(mac.main.webContents, 'media', origin, { ...details, mediaType: 'audio' }), true);
assert.equal(mac.overlaySession.check(), false);

assert.equal(await capture(mac, { userGesture: false }), null);
assert.equal(await capture(mac, { securityOrigin: 'https://other.example' }), null);
assert.equal(await capture(mac, { frame: { url: origin } }), null);
mac.responses.push(1);
assert.equal(await capture(mac), null, 'cancelling the source picker must deny capture');
const streams = await capture(mac);
assert.equal(streams.video.id, 'screen:1');
assert.equal(streams.audio, 'loopback');

const snapshot = { sessionId: 'test-session', latestQuestion: '问题', pendingQuestion: '', notice: '', busy: false, fontSize: '标准', answer: null };
mac.ipc.emit('pig:room:publish', eventFor(mac.main), snapshot);
assert.ok(mac.shortcuts.has('Command+Alt+P'));
assert.ok(mac.shortcuts.has('Control+Alt+P'));
mac.shortcuts.get('Command+Alt+P')();
const overlay = mac.windows.at(-1);
assert.equal(overlay.allSpaces, true);
assert.match(overlay.webContents.getURL(), /^file:.*\/ui\/overlay\.html$/);
assert.equal(overlay.options.webPreferences.additionalArguments[0], '--pigpig-overlay');
mac.ipc.emit('pig:overlay:ready', eventFor(overlay));
assert.equal(overlay.shown, true);
assert.equal(mac.state.dockIconVisible, false, 'opening hides only the PigPig Dock icon');
assert.equal(overlay.webContents.sent.at(-1)[1].captureProtectionAvailable, true);
assert.equal(overlay.webContents.sent.at(-1)[1].protectedFromCapture, false);
assert.equal(overlay.protectedWhenShown, false, 'initialize the native flag before showing the window');
mac.ipc.emit('pig:overlay:protect', eventFor(mac.main), true);
mac.ipc.emit('pig:overlay:protect', { ...eventFor(overlay), senderFrame: { url: origin + '/desktop/overlay' } }, true);
mac.ipc.emit('pig:overlay:protect', eventFor(overlay), 'true');
assert.equal(overlay.protected, false, 'only a boolean from the actual overlay main frame can toggle protection');
mac.ipc.emit('pig:overlay:protect', eventFor(overlay), true);
const latest = overlay.webContents.sent.at(-1)[1];
assert.equal(latest.protectedFromCapture, true);
assert.equal(latest.notice, '', 'capture caveats must not occupy the floating answer area');
assert.equal(overlay.protected, true, 'Mac clicks must actually set the native window exclusion flag');
assert.equal(mac.main.protected, undefined, 'the protection button must not affect the workbench');
assert.equal(mac.state.dockIconVisible, false, 'capture protection preserves PigPig icon visibility');
mac.ipc.emit('pig:room:publish', eventFor(mac.main), { ...snapshot, notice: '转写正在恢复', captureProtectionAvailable: false, protectedFromCapture: false });
const updated = overlay.webContents.sent.at(-1)[1];
assert.equal(updated.captureProtectionAvailable, true, 'web snapshots cannot override native capabilities');
assert.equal(updated.protectedFromCapture, true);
assert.match(updated.notice, /转写正在恢复/, 'protection updates must retain transcription notices');
assert.equal(mac.state.input.active, true);
mac.ipc.emit('pig:overlay:input', eventFor(mac.main), 'permission');
assert.equal(mac.state.input.permissionRequested, undefined, 'the workbench cannot grant input access through the overlay channel');
mac.ipc.emit('pig:overlay:input', eventFor(overlay), 'record');
assert.equal(mac.state.input.state.recording, true);
mac.ipc.emit('pig:overlay:input', eventFor(overlay), 'cancel');
assert.equal(mac.state.input.state.recording, false);
mac.ipc.emit('pig:overlay:input', eventFor(overlay), 'scroll', false);
assert.equal(mac.state.input.state.globalScroll, false);
mac.ipc.emit('pig:overlay:input', eventFor(overlay), 'scroll', 'true');
assert.equal(mac.state.input.state.globalScroll, false);
mac.state.input.options.onScroll(144);
assert.equal(overlay.webContents.sent.at(-1)[0], 'pig:overlay:scroll');
assert.equal(overlay.webContents.sent.at(-1)[1], 144);
mac.ipc.emit('pig:overlay:protect', eventFor(overlay), false);
assert.equal(overlay.protected, false);
assert.equal(overlay.webContents.sent.at(-1)[1].protectedFromCapture, false);
assert.doesNotMatch(overlay.webContents.sent.at(-1)[1].notice, /仅保护悬浮窗/);
overlay.protectionThrows = true;
mac.ipc.emit('pig:overlay:protect', eventFor(overlay), true);
assert.equal(overlay.webContents.sent.at(-1)[1].protectedFromCapture, false);
assert.match(overlay.webContents.sent.at(-1)[1].notice, /系统未能开启/);
overlay.protectionThrows = false;
overlay.protectionIgnored = true;
mac.ipc.emit('pig:overlay:protect', eventFor(overlay), true);
assert.equal(overlay.webContents.sent.at(-1)[1].protectedFromCapture, false, 'a silent native failure must not be reported as enabled');
assert.match(overlay.webContents.sent.at(-1)[1].notice, /系统未能开启/);
overlay.protectionIgnored = false;
mac.ipc.emit('pig:overlay:protect', eventFor(overlay), true);
assert.doesNotMatch(overlay.webContents.sent.at(-1)[1].notice, /系统未能开启/);
mac.ipc.emit('pig:overlay:close', eventFor(overlay));
assert.equal(mac.state.dockIconVisible, true, 'closing the overlay restores the PigPig Dock icon');
assert.equal(mac.state.input.active, false, 'closing the overlay stops the global input scope');
mac.shortcuts.get('Command+Alt+P')();
const reopened = mac.windows.at(-1);
assert.equal(reopened.protected, true, 'reopening must reapply protection before the window is visible');
mac.ipc.emit('pig:overlay:ready', eventFor(reopened));
assert.equal(reopened.protectedWhenShown, true);
mac.main.destroy();
assert.equal(overlay.destroyed, true);
assert.equal(reopened.destroyed, true);
assert.equal(mac.shortcuts.size, 0);
assert.equal(mac.state.quit, false, 'closing the Mac window keeps the Dock app available');
mac.app.emit('activate');
await new Promise(resolve => setImmediate(resolve));
assert.equal(mac.windows.at(-1).webContents.getURL(), origin, 'Dock activation reopens the workbench');

const windows = await boot({ platform: 'win32', arch: 'x64', version: '10.0.19045', osRelease: '10.0.19045' });
assert.equal(windows.state.quit, false);
assert.equal(windows.menu, null);
assert.equal(await requestMicrophone(windows), true);
assert.equal(windows.osRequests.length, 0, 'Windows must not call a macOS-only API');
windows.ipc.emit('pig:room:publish', eventFor(windows.main), snapshot);
windows.shortcuts.get('Control+Alt+P')();
const windowsOverlay = windows.windows.at(-1);
windows.ipc.emit('pig:overlay:ready', eventFor(windowsOverlay));
assert.equal(windowsOverlay.webContents.sent.at(-1)[1].captureProtectionAvailable, true);
assert.equal(windows.main.skipTaskbar, true, 'opening the Windows overlay hides the workbench taskbar icon');
assert.equal(windowsOverlay.alwaysOnTopLevel, 'pop-up-menu');
assert.equal(windowsOverlay.movedTop, 1);
assert.equal(windows.state.input.windowHandle, 987654n);
windows.ipc.emit('pig:overlay:resize', eventFor(windowsOverlay), 340, 350);
assert.equal(windowsOverlay.getBounds().width, 340, 'Windows overlay can shrink via resize');
assert.equal(windowsOverlay.getBounds().height, 350);
windows.ipc.emit('pig:overlay:protect', eventFor(windowsOverlay), true);
assert.equal(windowsOverlay.protected, true);
assert.equal(windowsOverlay.webContents.sent.at(-1)[1].protectedFromCapture, true);
windows.ipc.emit('pig:overlay:close', eventFor(windowsOverlay));
assert.equal(windows.main.skipTaskbar, false, 'closing the Windows overlay restores the workbench taskbar icon');
windows.main.destroy();
assert.equal(windows.state.quit, true);

const retained = await boot();
retained.ipc.emit('pig:room:publish', eventFor(retained.main), snapshot);
retained.shortcuts.get('Command+Alt+P')();
const stickyWindow = retained.windows.at(-1);
retained.ipc.emit('pig:overlay:ready', eventFor(stickyWindow));
retained.ipc.emit('pig:overlay:protect', eventFor(stickyWindow), true);
stickyWindow.protectionIgnored = true;
retained.ipc.emit('pig:overlay:protect', eventFor(stickyWindow), false);
const replacement = retained.windows.at(-1);
assert.notEqual(replacement, stickyWindow);
assert.equal(stickyWindow.destroyed, true);
assert.equal(replacement.protected, false, 'a retained macOS exclusion must be removed using a fresh window');
assert.equal(replacement.options.x, 100);
assert.equal(replacement.options.y, 120);
assert.equal(replacement.options.width, stickyWindow.options.width);
assert.equal(replacement.options.height, stickyWindow.options.height);
retained.ipc.emit('pig:overlay:ready', eventFor(replacement));
assert.equal(replacement.protectedWhenShown, false);
assert.equal(replacement.webContents.sent.at(-1)[1].protectedFromCapture, false);
assert.doesNotMatch(replacement.webContents.sent.at(-1)[1].notice, /系统未能关闭/);
assert.equal(retained.main.protected, undefined);
retained.main.destroy();

for (const options of [
  { version: '14.1' },
  { platform: 'win32', arch: 'x64', version: '10.0.18363', osRelease: '10.0.18363' },
  { platform: 'linux', arch: 'x64', version: '27.0' },
]) {
  const unsupported = await boot(options);
  assert.equal(unsupported.state.quit, true);
  assert.equal(unsupported.windows.length, 0);
  assert.equal(unsupported.errors.length, 1);
}
const intel = await boot({ arch: 'x64', version: '15.0' });
assert.equal(intel.state.quit, false);
console.log('PASS: macOS/Windows startup, OS permission grant/denial, trusted capture, overlay shortcuts, capture-protection reporting, and Dock lifecycle.');
