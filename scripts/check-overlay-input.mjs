import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultQuickBinding, OverlayInputControls, validBinding } from '../desktop/input-controls.mjs';
import { defaultWindowsQuickBinding } from '../desktop/windows-input.mjs';

const temporary = mkdtempSync(join(tmpdir(), 'pig-input-test-'));
let allowed = false, eventCallback, starts = 0, stops = 0, answers = 0, permissionRequests = 0;
const scrolls = [], configurations = [];
const native = {
  // Old native modules exposed this; activating an overlay must never call it.
  setPresentation() { throw new Error('Global Dock/menu presentation must remain unchanged'); },
  hasPermission: () => allowed,
  requestPermission: () => { permissionRequests++; },
  start: callback => { starts++; eventCallback = callback; return true; },
  stop: () => { stops++; },
  configure: value => configurations.push(value),
};
const make = (platform = 'darwin') => new OverlayInputControls({ directory: temporary, native, platform, onChange() {}, onAnswer: () => { answers++; }, onScroll: value => scrolls.push(value) });
try {
  const controls = make();
  assert.deepEqual(controls.state.binding, defaultQuickBinding);
  controls.setActive(true, { x: 15, y: 25, width: 460, height: 490 });
  assert.equal(starts, 0, 'no global listener without permission');
  controls.startRecording();
  assert.equal(controls.state.recording, false);
  assert.equal(permissionRequests, 0, 'recording must not implicitly open a permission prompt');
  controls.requestPermission();
  assert.equal(permissionRequests, 1);
  allowed = true;
  controls.refresh();
  assert.equal(starts, 1);
  eventCallback({ type: 'status', ready: true });
  assert.equal(controls.state.running, true);
  controls.startRecording();
  eventCallback({ type: 'answer' });
  assert.equal(answers, 0, 'recording a binding must not answer a question');
  const mouse = { kind: 'mouse', code: 3, modifiers: 0, label: '鼠标侧键 1' };
  eventCallback({ type: 'recorded', binding: mouse });
  assert.deepEqual(controls.state.binding, mouse);
  assert.equal(controls.state.recording, false);
  assert.deepEqual(JSON.parse(readFileSync(join(temporary, 'overlay-controls.json'), 'utf8')).binding, mouse);
  eventCallback({ type: 'answer' });
  assert.equal(answers, 1);
  eventCallback({ type: 'scroll', delta: 80 });
  eventCallback({ type: 'scroll', delta: Infinity });
  eventCallback({ type: 'scroll', delta: 99999 });
  assert.deepEqual(scrolls, [80, 1600]);
  controls.setGlobalScroll(false);
  eventCallback({ type: 'scroll', delta: 20 });
  assert.deepEqual(scrolls, [80, 1600]);
  controls.startRecording();
  eventCallback({ type: 'recorded', binding: { ...mouse, code: 90 } });
  assert.equal(controls.state.recording, true, 'malformed native events must not persist a binding');
  controls.cancelRecording();
  const oldCallback = eventCallback;
  controls.setActive(false);
  assert.equal(controls.state.running, false);
  oldCallback({ type: 'answer' });
  assert.equal(answers, 1, 'events queued before closing must not activate after closing');
  assert.ok(stops > 0);
  const restored = make();
  assert.deepEqual(restored.state.binding, mouse);
  assert.equal(restored.state.globalScroll, false);
  restored.resetBinding();
  assert.deepEqual(restored.state.binding, defaultQuickBinding);
  controls.dispose(); restored.dispose();
  for (const value of [null, {}, { ...mouse, kind: 'command' }, { ...mouse, label: '\n' }, { ...mouse, code: -1 }, { ...mouse, modifiers: 32 }]) assert.equal(validBinding(value), false);
  writeFileSync(join(temporary, 'overlay-controls.json'), '{bad json');
  const damaged = make(); assert.deepEqual(damaged.state.binding, defaultQuickBinding); damaged.dispose();
  assert.equal(configurations.at(-1).active, false);

  // Windows platform uses its own binding file, default Ctrl+Alt+K, and passes windowHandle.
  const winControls = make('win32');
  assert.deepEqual(winControls.state.binding, defaultWindowsQuickBinding);
  winControls.setActive(true, { x: 10, y: 20, width: 460, height: 490 }, 123456n);
  assert.equal(configurations.at(-1).windowHandle, 123456n);
  eventCallback({ type: 'status', ready: true });
  winControls.startRecording();
  eventCallback({ type: 'recorded', binding: mouse });
  assert.deepEqual(JSON.parse(readFileSync(join(temporary, 'overlay-controls-windows.json'), 'utf8')).binding, mouse);
  winControls.resetBinding();
  assert.deepEqual(winControls.state.binding, defaultWindowsQuickBinding);
  winControls.dispose();
  console.log('PASS: global input permission gate, recording, mouse bindings, persistence, malformed events, scrolling, Windows controls, and listener lifecycle.');
} finally { rmSync(temporary, { recursive: true, force: true }); }
