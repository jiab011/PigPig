import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, screen, systemPreferences } from 'electron';

// Run manually with Electron on a Mac with screen-recording access. This shows
// three small test windows for a few seconds and uses a separate, native
// ScreenCaptureKit process. No real interview, audio or cloud service is used.
const temporary = mkdtempSync(join(tmpdir(), 'pig-native-capture-check-'));
app.setPath('userData', temporary);
app.setName('PigPig Capture Check');
const execute = promisify(execFile);
const windows = new Set();
const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
const events = new Set();
let frames = [];
let nativeError = '';
let helper;
const timeout = setTimeout(() => { helper?.kill(); app.exit(2); }, 90_000);
app.on('will-quit', () => { clearTimeout(timeout); helper?.kill(); rmSync(temporary, { recursive: true, force: true }); });

function verify(counts, visible, label) {
  assert.ok(counts.green > 5000, label + ': the ordinary control must remain visible');
  if (visible) assert.ok(counts.magenta > 5000, label + ': the unprotected target must be visible');
  else {
    assert.equal(counts.magenta, 0, label + ': the protected target must be absent');
    assert.ok(counts.background > 22000, label + ': show the backdrop behind the target, not a black replacement rectangle');
  }
}

async function run() {
  try {
    await app.whenReady();
    assert.equal(process.platform, 'darwin', 'this manual check requires macOS');
    assert.equal(systemPreferences.getMediaAccessStatus('screen'), 'granted', 'screen-recording access is required; no capture was attempted');
    const binary = join(temporary, 'capture-check');
    await execute('/usr/bin/xcrun', ['swiftc', '-parse-as-library', fileURLToPath(new URL('./check-macos-capture.swift', import.meta.url)), '-o', binary, '-framework', 'ScreenCaptureKit'], { timeout: 60_000 });
    const display = screen.getPrimaryDisplay();
    const x = display.workArea.x + 80, y = display.workArea.y + 120;
    async function box(colour, offset, width = 144, protectedFromCapture = false) {
      const win = new BrowserWindow({
        x: x + offset, y, width, height: 144, frame: false, alwaysOnTop: true,
        skipTaskbar: true, show: false, transparent: true, backgroundColor: colour,
        hasShadow: false, resizable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      windows.add(win);
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      win.setContentProtection(protectedFromCapture);
      await win.loadURL('data:text/html,' + encodeURIComponent(`<!doctype html><style>
        html,body{margin:0;width:100%;height:100%;background:${colour}}
        i{position:absolute;bottom:0;width:1px;height:1px;background:#fff;animation:tick .5s infinite alternate linear}
        @keyframes tick{to{transform:translateX(100px)}}
      </style><i></i>`));
      win.showInactive();
      return win;
    }
    // Cover the capture rectangle with our neutral backdrop so no unrelated
    // desktop content is exposed when the target is excluded from capture.
    const backdrop = await box('#2255aa', 0, 324);
    // A distinct lower level prevents the backing window from covering the
    // two controls when macOS recomposes the transparent window group.
    backdrop.setAlwaysOnTop(true, 'floating', -1);
    let target = await box('#ff00ff', 0);
    await box('#00ff00', 180);
    const argumentsForCapture = [String(display.id), String(x - display.bounds.x), String(y - display.bounds.y), '324', '144'];
    console.log(JSON.stringify({ macOS: process.getSystemVersion(), electron: process.versions.electron, captureExclusions: [] }));
    // Finish one-shot helper processes before starting the persistent helper;
    // do not mix independent lifetimes of the same native executable.
    async function snapshot(label, visible) {
      await settle(600);
      const counts = JSON.parse((await execute(binary, ['snapshot', ...argumentsForCapture], { timeout: 8000 })).stdout);
      console.log(JSON.stringify({ label, screenshot: counts }));
      verify(counts, visible, label + ' SCScreenshotManager');
    }
    await snapshot('snapshot unprotected baseline', true);
    target.setContentProtection(true);
    await snapshot('snapshot protection enabled', false);
    target.setContentProtection(false);
    await snapshot('snapshot protection disabled', true);
    helper = spawn(binary, ['stream', ...argumentsForCapture]);
    helper.on('error', error => { nativeError = error.message; });
    helper.stderr.on('data', bytes => { nativeError += String(bytes); });
    createInterface({ input: helper.stdout }).on('line', line => {
      try {
        const value = JSON.parse(line);
        if (value.event) events.add(value.event);
        else if (value.error) nativeError += value.error;
        else frames.push(value);
      } catch { nativeError += 'Invalid native helper output'; }
    });
    async function waitFor(event) {
      for (let i = 0; i < 60 && !events.has(event) && !nativeError; i++) await settle(50);
      assert.equal(nativeError, '');
      assert.ok(events.has(event), 'native capture event timed out: ' + event);
    }
    await waitFor('started');
    async function phase(label, visible) {
      // Allow outstanding compositions/frames to drain before measuring.
      await settle(600);
      frames = [];
      await settle(450);
      assert.equal(nativeError, '');
      const latest = frames.slice(-3);
      assert.ok(latest.length >= 2, label + ': need multiple complete stream frames');
      console.log(JSON.stringify({ label, stream: latest }));
      for (const frame of latest) verify(frame, visible, label + ' SCStream');
    }
    await phase('unprotected baseline', true);
    target.setContentProtection(true);
    assert.equal(target.isContentProtected(), true);
    await phase('enable during existing capture', false);
    helper.stdin.write('refresh\n');
    await waitFor('filter-refreshed');
    await phase('after capture filter refresh', false);
    target.destroy();
    windows.delete(target);
    target = await box('#ff00ff', 0, 144, true);
    await phase('recreated window protected before display', false);
    target.setContentProtection(false);
    await phase('disable during existing capture', true);
    console.log('PASS: protected window absent from native ScreenCaptureKit snapshots and an ongoing stream, including filter refresh and window recreation; ordinary control remains visible. Tencent Meeting receiver verification is separate.');
    for (const win of windows) win.destroy();
    helper.kill();
    app.quit();
  } catch (error) {
    console.error(error);
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    helper?.kill();
    rmSync(temporary, { recursive: true, force: true });
    app.exit(1);
  }
}

void run();
