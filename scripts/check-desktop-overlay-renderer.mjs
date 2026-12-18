import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';

const temporary = process.env.PIGPIG_CHECK_PROFILE || mkdtempSync(join(tmpdir(), 'pig-local-overlay-'));
app.setPath('userData', temporary);
const timeout = setTimeout(() => app.exit(2), 20000);
app.on('will-quit', () => { clearTimeout(timeout); rmSync(temporary, { recursive: true, force: true }); });
const snapshot = {
  sessionId: 'local-fixture', latestQuestion: '最新问题标记', pendingQuestion: '', busy: false, notice: '', fontSize: '标准',
  protectedFromCapture: false, captureProtectionAvailable: true,
  answer: { id: 'fixture', question: '不要显示的重复问题', text: '### 简要回答\n这是口语回答。\n\n### 详细回答\n这是详细内容。\n' + '详细内容用于验证滚动区域。\n'.repeat(70) + '\n### 补充思路\n不要显示的补充内容。' },
  inputControls: { available: true, permission: true, running: true, recording: false, binding: { kind: 'mouse', code: 3, modifiers: 0, label: '鼠标侧键 1' }, globalScroll: true },
  transcription: { active: true, available: true, pending: true, system: { state: 'live', status: '等待成句', text: '基于任务的我喜爱问题研究那些是错误的，选择一个解决方案并完整展开说明一下，这段故意超长的实时转写用于验证悬浮窗会自动换行且绝不撑破网格把右下角缩放按钮挤出屏幕之外' }, microphone: { state: 'live', status: '识别中', text: '候选人文字不应出现' } },
};
async function run() {
  let window;
  try {
    await app.whenReady();
    window = new BrowserWindow({ show: false, width: 460, height: 490, transparent: true, webPreferences: {
      preload: fileURLToPath(new URL('../desktop/preload.cjs', import.meta.url)), contextIsolation: true, sandbox: true, nodeIntegration: false,
      additionalArguments: ['--pigpig-overlay'], backgroundThrottling: false,
    } });
    const networkRequests = [];
    window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => { networkRequests.push(details.url); callback({ cancel: true }); });
    const ready = once(ipcMain, 'pig:overlay:ready');
    await window.loadFile(fileURLToPath(new URL('../desktop/ui/overlay.html', import.meta.url)));
    await ready;
    window.webContents.send('pig:overlay:state', snapshot);
    const evaluate = code => window.webContents.executeJavaScript(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve((() => { ${code} })()))))`);
    const result = await evaluate(`return {
      text: document.body.innerText,
      repeated: document.body.innerText.includes('不要显示的重复问题'),
      collapsed: !!document.querySelector('.desktop-overlay-answer details'),
      detailHeight: document.querySelector('.desktop-overlay-details').getBoundingClientRect().height,
      previewColor: getComputedStyle(document.querySelector('.desktop-overlay-answer .formatted-answer')).color,
      detailColor: getComputedStyle(document.querySelector('.desktop-overlay-details .formatted-answer')).color,
      labelStyles: [...document.querySelectorAll('.desktop-overlay-section-label')].map(node => ({ text: node.textContent, color: getComputedStyle(node).color, size: getComputedStyle(node).fontSize })),
      topbarText: document.querySelector('.desktop-overlay-topline').innerText,
      transcriptionSwitch: !!document.querySelector('.desktop-overlay-topline [role="switch"]'),
      detailHeadings: [...document.querySelectorAll('.desktop-overlay-details h3')].map(node => node.textContent),
      scrollHeight: document.querySelector('.desktop-overlay-body').scrollHeight,
      recordingBridge: typeof window.pigOverlay.startHotkeyRecording,
      captureLabels: [...document.querySelectorAll('.desktop-overlay-capture-line > span:first-child')].map(node => node.textContent),
      scrollbarDisplay: getComputedStyle(document.querySelector('.desktop-overlay-body'), '::-webkit-scrollbar').display,
      scrollbarWidth: getComputedStyle(document.querySelector('.desktop-overlay-body')).scrollbarWidth,
      viewportOverflow: getComputedStyle(document.documentElement).overflow,
      scrollbarGutter: document.querySelector('.desktop-overlay-body').offsetWidth - document.querySelector('.desktop-overlay-body').clientWidth,
      captureWraps: (() => { const el = document.querySelector('.desktop-overlay-capture-text'); return !!el && el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().height > 24; })(),
      rootFitsViewport: document.querySelector('.desktop-overlay').scrollWidth <= window.innerWidth + 1,
      resizeFitsViewport: document.querySelector('.desktop-overlay-resize').getBoundingClientRect().right <= window.innerWidth + 1,
    };`);
    assert.match(result.text, /最新面试官问题/); assert.match(result.text, /最新问题标记/); assert.match(result.text, /简略回答/);
    assert.equal(result.captureWraps, true, 'long live transcript must wrap onto multiple lines inside the overlay');
    assert.equal(result.rootFitsViewport, true, 'long live transcript must not blow out the overlay grid width');
    assert.equal(result.resizeFitsViewport, true, 'bottom-right resize button must remain inside viewport');
    assert.doesNotMatch(result.text, /回答对应的问题|腾讯会议共享效果|仅保护悬浮窗|可以直接这样说|补充思路|不要显示的补充内容/);
    assert.equal(result.repeated, false); assert.equal(result.collapsed, false); assert.ok(result.detailHeight > 100);
    assert.equal(result.previewColor, 'rgb(255, 255, 255)'); assert.equal(result.detailColor, 'rgb(255, 255, 255)');
    assert.deepEqual(result.labelStyles, ['简略回答', '详细回答'].map(text => ({ text, color: 'rgb(255, 225, 122)', size: '12px' })));
    assert.doesNotMatch(result.topbarText, /PigPig|实时转写/); assert.equal(result.transcriptionSwitch, false);
    assert.ok(!result.detailHeadings.includes('详细回答'), 'the detailed-answer label must not be repeated as a large heading');
    assert.equal(result.recordingBridge, 'function'); assert.deepEqual(networkRequests, []);
    assert.deepEqual(result.captureLabels, ['面试官']);
    assert.doesNotMatch(result.text, /候选人文字不应出现/);
    assert.equal(result.scrollbarDisplay, 'none'); assert.equal(result.scrollbarWidth, 'none');
    assert.equal(result.viewportOverflow, 'hidden'); assert.equal(result.scrollbarGutter, 0);
    window.webContents.send('pig:overlay:scroll', 150);
    assert.ok(Math.abs(await evaluate("return document.querySelector('.desktop-overlay-body').scrollTop") - 150) <= 1);
    window.webContents.send('pig:overlay:scroll', -50);
    assert.ok(Math.abs(await evaluate("return document.querySelector('.desktop-overlay-body').scrollTop") - 100) <= 1);
    await evaluate("document.querySelector('.desktop-overlay-appearance > summary').click(); return true");
    const recording = once(ipcMain, 'pig:overlay:input');
    await evaluate("document.querySelector('.desktop-overlay-record').click(); return true");
    assert.equal((await recording)[1], 'record');
    window.webContents.send('pig:overlay:state', { ...snapshot, inputControls: { ...snapshot.inputControls, recording: true } });
    assert.match(await evaluate("return document.querySelector('.desktop-overlay-record').textContent"), /请按键/);
    const faded = await evaluate(`const range = document.querySelector('input[aria-label="文字不透明度"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, '40');
      range.dispatchEvent(new Event('input', { bubbles: true }));
      return true;`);
    assert.equal(faded, true);
    const opacity = await evaluate(`return ['.desktop-overlay-body','.desktop-overlay-font-controls','.desktop-overlay-appearance > summary','.desktop-overlay-close'].map(selector => getComputedStyle(document.querySelector(selector)).opacity);`);
    assert.deepEqual(opacity, ['0.4', '0.4', '0.4', '0.4']);
    assert.equal(await evaluate("return document.querySelector('input[aria-label=\"文字不透明度\"]').min"), '1');
    await evaluate(`const range = document.querySelector('input[aria-label="文字不透明度"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, '1');
      range.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
    assert.deepEqual(await evaluate(`return ['.desktop-overlay-body','.desktop-overlay-font-controls','.desktop-overlay-actions'].map(selector => getComputedStyle(document.querySelector(selector)).opacity);`), ['0.01','0.01','0.01']);
    const reloaded = once(ipcMain, 'pig:overlay:ready');
    window.webContents.reload(); await reloaded;
    window.webContents.send('pig:overlay:state', snapshot);
    assert.equal(await evaluate("return getComputedStyle(document.querySelector('.desktop-overlay-body')).opacity"), '0.01', '1% opacity survives reopening');
    console.log('PASS: local React overlay, no network, small yellow labels, white expanded answers, minimal header with matching opacity, native scroll, and shortcut settings IPC.');
    if (process.platform === 'win32') app.exit(0);
    else { window.destroy(); app.quit(); }
  } catch (error) { console.error(error); window?.destroy(); app.exit(1); }
}
void run();
