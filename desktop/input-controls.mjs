import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createWindowsInput, defaultWindowsQuickBinding } from './windows-input.mjs';

export const defaultQuickBinding = Object.freeze({ kind: 'key', code: 40, modifiers: 12, label: '⌘⌥ K' });
export function validBinding(value) {
  return !!value && ['key', 'mouse', 'media'].includes(value.kind) && Number.isInteger(value.code) && value.code >= 0 && value.code <= 255
    && (value.kind !== 'mouse' || value.code <= 31) && Number.isInteger(value.modifiers) && value.modifiers >= 0 && value.modifiers <= 31
    && typeof value.label === 'string' && value.label.length > 0 && value.label.length <= 80 && !/[\r\n\x00-\x1f]/.test(value.label);
}

export class OverlayInputControls {
  constructor({ directory, onChange, onAnswer, onScroll, native, platform = process.platform }) {
    const windows = platform === 'win32';
    const legacyPath = join(directory, 'overlay-controls.json');
    this.path = windows ? join(directory, 'overlay-controls-windows.json') : legacyPath;
    this.defaultBinding = windows ? defaultWindowsQuickBinding : defaultQuickBinding;
    this.onChange = onChange; this.onAnswer = onAnswer; this.onScroll = onScroll;
    this.binding = { ...this.defaultBinding }; this.globalScroll = true;
    this.active = false; this.recording = false; this.running = false; this.starting = false; this.permission = false;
    this.bounds = { x: 0, y: 0, width: 0, height: 0 }; this.timer = null; this.generation = 0;
    for (const path of windows ? [this.path, legacyPath] : [this.path]) {
      try {
        const content = readFileSync(path, 'utf8');
        if (content.length > 4096) continue;
        const saved = JSON.parse(content);
        if (path === this.path && validBinding(saved.binding)) this.binding = saved.binding;
        if (typeof saved.globalScroll === 'boolean') this.globalScroll = saved.globalScroll;
        break;
      } catch {}
    }
    try {
      this.native = native ?? (windows ? createWindowsInput() : platform === 'darwin' ? createRequire(import.meta.url)('./native/mac-input.node') : null);
    }
    catch { this.native = null; }
  }
  get state() {
    return { available: !!this.native, permission: this.permission, running: this.running, recording: this.recording, binding: this.binding, globalScroll: this.globalScroll };
  }
  save() {
    try {
      writeFileSync(this.path + '.tmp', JSON.stringify({ binding: this.binding, globalScroll: this.globalScroll }), { mode: 0o600 });
      renameSync(this.path + '.tmp', this.path);
    } catch { /* A read-only profile must not disable controls for this session. */ }
  }
  configure() { this.native?.configure({ active: this.active, recording: this.recording, globalScroll: this.globalScroll, binding: this.binding, bounds: this.bounds, windowHandle: this.windowHandle }); }
  refresh() {
    this.permission = !!this.native?.hasPermission();
    this.configure();
    if (this.active && this.permission && !this.running && !this.starting) {
      const generation = this.generation;
      this.starting = true;
      if (!this.native.start(event => { if (generation === this.generation && this.active) this.receive(event); })) this.starting = false;
    }
    if (!this.active && (this.running || this.starting)) this.stop();
    this.onChange();
  }
  setActive(active, bounds = this.bounds, windowHandle = this.windowHandle) {
    this.active = active; this.bounds = bounds; this.windowHandle = active ? windowHandle : undefined;
    if (!active) { this.recording = false; clearTimeout(this.timer); }
    this.refresh();
  }
  setBounds(bounds) { this.bounds = bounds; this.configure(); }
  receive(event) {
    if (event.type === 'status') {
      this.starting = false; this.running = event.ready === true;
      if (!this.running && this.recording) this.cancelRecording();
      else this.onChange();
    } else if (event.type === 'recorded' && this.recording && validBinding(event.binding)) {
      clearTimeout(this.timer); this.recording = false; this.binding = event.binding; this.configure(); this.save(); this.onChange();
    } else if (event.type === 'answer' && !this.recording && this.running) this.onAnswer();
    else if (event.type === 'scroll' && this.globalScroll && this.running && Number.isFinite(event.delta)) this.onScroll(Math.max(-1600, Math.min(1600, event.delta)));
  }
  requestPermission() { this.native?.requestPermission(); this.refresh(); }
  startRecording() {
    this.refresh();
    if (!this.permission || !this.active || !this.running) return;
    clearTimeout(this.timer); this.recording = true; this.configure(); this.onChange();
    this.timer = setTimeout(() => this.cancelRecording(), 30000);
  }
  cancelRecording() { clearTimeout(this.timer); this.recording = false; this.configure(); this.onChange(); }
  resetBinding() { this.cancelRecording(); this.binding = { ...this.defaultBinding }; this.configure(); this.save(); this.onChange(); }
  setGlobalScroll(enabled) { this.globalScroll = enabled; this.save(); this.refresh(); }
  stop() { this.generation++; this.native?.stop(); this.running = false; this.starting = false; }
  dispose() { clearTimeout(this.timer); this.active = false; this.recording = false; this.stop(); }
}
