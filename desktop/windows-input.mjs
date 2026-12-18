import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const defaultWindowsQuickBinding = Object.freeze({ kind: 'key', code: 0x4b, modifiers: 6, label: 'Ctrl+Alt+K' });

const keyNames = {
  0x08: 'Backspace', 0x09: 'Tab', 0x0d: 'Enter', 0x13: 'Pause', 0x14: 'Caps Lock',
  0x1b: 'Esc', 0x20: 'Space', 0x21: 'Page Up', 0x22: 'Page Down', 0x23: 'End', 0x24: 'Home',
  0x25: '←', 0x26: '↑', 0x27: '→', 0x28: '↓', 0x2c: 'Print Screen', 0x2d: 'Insert', 0x2e: 'Delete',
  0x5b: '左 Win', 0x5c: '右 Win', 0x5d: '菜单键', 0x6a: '小键盘 *', 0x6b: '小键盘 +',
  0x6d: '小键盘 -', 0x6e: '小键盘 .', 0x6f: '小键盘 /', 0x90: 'Num Lock', 0x91: 'Scroll Lock',
  0xa0: '左 Shift', 0xa1: '右 Shift', 0xa2: '左 Ctrl', 0xa3: '右 Ctrl', 0xa4: '左 Alt', 0xa5: '右 Alt',
  0xa6: '浏览器后退', 0xa7: '浏览器前进', 0xad: '静音', 0xae: '音量 -', 0xaf: '音量 +',
  0xb0: '下一首', 0xb1: '上一首', 0xb2: '停止播放', 0xb3: '播放/暂停',
  0xba: ';', 0xbb: '=', 0xbc: ',', 0xbd: '-', 0xbe: '.', 0xbf: '/', 0xc0: '`',
  0xdb: '[', 0xdc: '\\', 0xdd: ']', 0xde: "'",
};
const mouseNames = ['鼠标左键', '鼠标右键', '鼠标中键', '鼠标侧键 1', '鼠标侧键 2'];

function keyName(code) {
  if (code >= 0x60 && code <= 0x69) return `小键盘 ${code - 0x60}`;
  if (code >= 0x70 && code <= 0x87) return `F${code - 0x6f}`;
  if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a)) return String.fromCharCode(code);
  return keyNames[code] ?? `键 ${code}`;
}

function labelBinding(kind, code, modifiers) {
  const prefix = ['Ctrl', 'Alt', 'Shift', 'Win'].filter((_, index) => modifiers & [2, 4, 1, 8][index]);
  return [...prefix, kind === 'mouse' ? mouseNames[code] : keyName(code)].join('+');
}

export function createWindowsInput() {
  const path = fileURLToPath(new URL('./native/windows-input.exe', import.meta.url)).replace(/([\\/]app\.asar)(?=[\\/])/, '$1.unpacked');
  if (!existsSync(path)) return null;

  let child = null, configuration = '', recording = false, recordingId = 0;
  return {
    hasPermission: () => true,
    requestPermission: () => true,
    configure({ active, globalScroll, binding, windowHandle, recording: nextRecording }) {
      if (nextRecording && !recording) recordingId++;
      recording = nextRecording;
      const next = `${recording ? recordingId : 0} ${active && globalScroll ? 1 : 0} ${binding.kind} ${binding.code} ${binding.modifiers} ${windowHandle ?? 0n}\n`;
      if (next === configuration) return;
      configuration = next;
      if (child?.stdin.writable) child.stdin.write(configuration);
    },
    start(receive) {
      if (child) return false;
      const process = spawn(path, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      child = process;
      const lines = createInterface({ input: process.stdout });
      lines.on('line', line => {
        if (child !== process) return;
        const [event, first, kind, rawCode, rawModifiers] = line.split(' ');
        if (event === 'ready') receive({ type: 'status', ready: first === '1' });
        else if (event === 'answer') receive({ type: 'answer' });
        else if (event === 'scroll') receive({ type: 'scroll', delta: Number(first) });
        else if (event === 'recorded' && recording && Number(first) === recordingId) {
          const code = Number(rawCode), modifiers = Number(rawModifiers);
          if (kind !== 'key' && (kind !== 'mouse' || !mouseNames[code])) return;
          receive({ type: 'recorded', binding: { kind, code, modifiers, label: labelBinding(kind, code, modifiers) } });
        }
      });
      const ended = () => {
        if (child !== process) return;
        child = null;
        lines.close();
        receive({ type: 'status', ready: false });
      };
      process.once('error', ended);
      process.once('close', ended);
      process.stdin.on('error', () => {});
      process.stdin.write(configuration);
      return true;
    },
    stop() {
      const previous = child;
      child = null;
      if (!previous) return;
      previous.stdin.end();
      setTimeout(() => { if (previous.exitCode === null) previous.kill(); }, 1000).unref();
    },
  };
}
