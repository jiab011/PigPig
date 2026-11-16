import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';

// Run with Electron, not Node. Use isolated local fixtures and fresh app data;
// never touch a real interview, request audio, or contact the hosted service.
const temporary = process.env.PIGPIG_CHECK_PROFILE || mkdtempSync(join(tmpdir(), 'pig-preload-check-'));
app.setPath('userData', temporary);
const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>面试猪 · AI 面试工作台</title></head><body>
<div class="auth-eyebrow">面试猪 · 你的面试准备伙伴</div>
<main class="desktop-overlay"><div class="desktop-overlay-title"><span>面试猪 · 悬浮窗</span></div>
<div class="desktop-overlay-body"><p id="notice"></p><p id="transcript">面试猪是这条用户原话的一部分</p></div>
<footer class="desktop-overlay-actions"><button id="protect" aria-pressed="false" title="Windows 捕获保护">
<svg width="15" height="15"></svg>开启捕获保护</button><button id="answer">快答</button></footer></main>
<script>
let latestState;
window.pigOverlay?.onState(state => { latestState = state; document.querySelector('#notice').textContent = state.notice; });
document.querySelector('#protect').addEventListener('click', () => window.pigOverlay?.setProtection(!latestState.protectedFromCapture));
</script></body></html>`;
const server = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(fixture);
});
server.listen(0, '127.0.0.1');
const listening = once(server, 'listening');
let window;
let stage = 'app readiness';
const timeout = setTimeout(() => {
  console.error('FAIL: preload renderer check timed out during ' + stage);
  app.exit(1);
}, 20_000);
app.on('will-quit', () => { clearTimeout(timeout); server.close(); rmSync(temporary, { recursive: true, force: true }); });

function readProtectionControl() {
  return window.webContents.executeJavaScript(`new Promise(resolve => setTimeout(() => {
    const button = document.querySelector('#protect');
    resolve({
      available: window.pigOverlay?.captureProtectionAvailable,
      disabled: button.disabled,
      pressed: button.getAttribute('aria-pressed'),
      label: button.getAttribute('aria-label'),
      title: button.title,
      fontSize: getComputedStyle(button).fontSize,
      displayedLabel: getComputedStyle(button, '::after').content,
      preservedNodes: button.textContent.includes('捕获保护') && !!button.querySelector('svg'),
      answerDisabled: document.querySelector('#answer').disabled,
    });
  }, 0))`);
}

async function checkPreload() {
  try {
    await Promise.all([app.whenReady(), listening]);
    const origin = 'http://127.0.0.1:' + server.address().port;
    window = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: fileURLToPath(new URL('../desktop/preload.cjs', import.meta.url)),
        contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
      },
    });
    stage = 'overlay loading';
    await window.loadURL(origin + '/desktop/overlay');
    stage = 'legacy button';
    const pending = await readProtectionControl();
    if (process.platform === 'darwin') {
      assert.equal(pending.disabled, true, 'wait for native state before allowing protection changes');
      assert.match(pending.displayedLabel, /读取保护状态/);
    }
    window.webContents.send('pig:overlay:state', { protectedFromCapture: false, captureProtectionAvailable: true, notice: '' });
    const first = await readProtectionControl();
    const brand = await window.webContents.executeJavaScript(`({
      title: document.title,
      label: document.querySelector('.desktop-overlay-title span').textContent,
      userText: document.querySelector('#transcript').textContent,
    })`);
    assert.equal(brand.title, 'PigPig · AI 面试工作台');
    assert.equal(brand.label, 'PigPig · 悬浮窗');
    assert.equal(brand.userText, '面试猪是这条用户原话的一部分', 'branding must never rewrite interview text');
    assert.equal(first.available, ['darwin', 'win32'].includes(process.platform));
    assert.equal(first.answerDisabled, false, 'quick answers must remain available');
    if (process.platform === 'darwin') {
      assert.equal(first.disabled, false);
      assert.equal(first.pressed, 'false');
      assert.equal(first.label, '开启悬浮窗保护');
      assert.equal(first.title, '切换当前悬浮窗的捕获保护');
      assert.equal(first.fontSize, '0px', 'the misleading legacy label must not be displayed');
      assert.match(first.displayedLabel, /开启悬浮窗保护/);
      assert.equal(first.preservedNodes, true, 'React text and SVG nodes must remain intact');
      const enabledRequest = once(ipcMain, 'pig:overlay:protect');
      await window.webContents.executeJavaScript("document.querySelector('#protect').click()");
      assert.equal((await enabledRequest)[1], true, 'the legacy button must still forward its click');
      window.webContents.send('pig:overlay:state', { protectedFromCapture: true, captureProtectionAvailable: true, notice: '' });
      const enabled = await readProtectionControl();
      assert.equal(enabled.pressed, 'true');
      assert.match(enabled.displayedLabel, /悬浮窗保护已开启/);
      const disabledRequest = once(ipcMain, 'pig:overlay:protect');
      await window.webContents.executeJavaScript("document.querySelector('#protect').click()");
      assert.equal((await disabledRequest)[1], false);
      window.webContents.send('pig:overlay:state', { protectedFromCapture: false, captureProtectionAvailable: true, notice: '' });
      await readProtectionControl();

      // Exercise the legacy cloud page resetting attributes and replacing the
      // entire footer control during React updates, including a stale true flag.
      stage = 'React updates';
      await window.webContents.executeJavaScript(`(() => {
        const previous = document.querySelector('#protect');
        const replacement = document.createElement('button');
        replacement.id = 'protect';
        replacement.setAttribute('aria-pressed', 'true');
        replacement.disabled = true;
        replacement.innerHTML = '<svg width="15" height="15"></svg>Mac 未受保护';
        previous.replaceWith(replacement);
      })()`);
      const replaced = await readProtectionControl();
      assert.equal(replaced.disabled, false);
      assert.equal(replaced.pressed, 'false');
      assert.match(replaced.displayedLabel, /开启悬浮窗保护/);
      await window.webContents.executeJavaScript("document.querySelector('#protect').disabled = true");
      assert.equal((await readProtectionControl()).disabled, false);
      window.webContents.send('pig:overlay:state', { protectedFromCapture: false, captureProtectionAvailable: false, notice: 'unavailable' });
      const unavailable = await readProtectionControl();
      assert.equal(unavailable.disabled, true);
      assert.equal(unavailable.pressed, null);
      assert.match(unavailable.displayedLabel, /捕获保护不可用/);
    } else {
      assert.equal(first.disabled, false);
      assert.equal(first.label, null);
    }

    stage = 'IPC';
    const forwarded = once(ipcMain, 'pig:overlay:answer');
    await window.webContents.executeJavaScript("window.pigOverlay.quickAnswer('isolated-smoke-session')");
    assert.equal((await forwarded)[1], 'isolated-smoke-session');
    stage = 'workspace route';
    await window.loadURL(origin + '/app');
    const workspace = await window.webContents.executeJavaScript(`({
      overlayBridgeAbsent: !window.pigOverlay,
      desktopBridgePresent: !!window.pigDesktop,
      unchangedButton: !document.querySelector('#protect').disabled,
    })`);
    assert.equal(workspace.overlayBridgeAbsent, true);
    assert.equal(workspace.desktopBridgePresent, true);
    assert.equal(workspace.unchangedButton, true, 'the compatibility fix must be scoped to the overlay route');
    console.log('PASS: real sandboxed Electron preload, native Mac protection state, enable/disable clicks, React updates, quick-answer IPC, and route isolation.');
    if (process.platform === 'win32') app.exit(0); // The parent cleans up after process exit.
    else { window.destroy(); app.quit(); }
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}

// Finish evaluating the entry module so Electron can emit its ready event.
void checkPreload();
