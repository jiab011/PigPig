import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Exercise the actual settings form's mode switches and test handshake without
// sending secrets to a provider or requiring a browser/device permission.
const bundled = await build({
  entryPoints: [fileURLToPath(new URL('../app/model-settings.tsx', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react/jsx-runtime'],
  plugins: [{ name: 'settings-harness', setup(plugin) {
    plugin.onResolve({ filter: /^(react|lucide-react|sonner|@\/app\/audio-controls)$/ }, args => ({ path: args.path, namespace: 'settings-harness' }));
    plugin.onLoad({ filter: /.*/, namespace: 'settings-harness' }, args => ({ contents: args.path === 'react'
      ? 'export const useState=(...args)=>globalThis.__settingsHooks.useState(...args);'
      : args.path === 'sonner' ? 'export const toast={success:message=>globalThis.__settingsToasts.push(message),error:message=>globalThis.__settingsToasts.push(message)};'
        : args.path === '@/app/audio-controls' ? 'export default function AudioControls(){return null;}'
          : 'export const Check=()=>null,ExternalLink=()=>null,KeyRound=()=>null,Loader2=()=>null,MessageCircle=()=>null,Radio=()=>null,RefreshCw=()=>null,Send=()=>null,Trash2=()=>null,Unplug=()=>null;' }));
  } }],
});
const loaded = { exports: {} };
new Function('module', 'exports', 'require', bundled.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const ModelSettings = loaded.exports.default;
const originals = Object.fromEntries(['window', 'location', 'WebSocket', '__settingsHooks', '__settingsToasts'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const model = 'qwen-audio-3.1-asr-flash-streaming';
let actualModel = model;
class Socket extends EventTarget {
  static messages = [];
  constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
  send(raw) {
    const message = JSON.parse(raw);
    Socket.messages.push(message);
    if (message.type === 'init') {
      this.emit({ type: 'interview_pig.relay_ready', model: message.connection?.model || actualModel });
      this.emit({ type: 'session.created' });
    } else if (message.event?.type === 'session.update') this.emit({ type: 'session.updated' });
  }
  emit(message) { queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))); }
  close() {}
}
for (const [key, value] of Object.entries({ window: { setTimeout, clearTimeout }, location: { protocol: 'https:', host: 'test.example' }, WebSocket: Socket, __settingsToasts: [] })) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
const children = node => Array.isArray(node?.props?.children) ? node.props.children.flat(Infinity) : [node?.props?.children];
const textOf = node => typeof node === 'string' || typeof node === 'number' ? String(node) : children(node).map(child => child && textOf(child)).join('');
function nodes(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []), ...children(node).flatMap(child => nodes(child, predicate))];
}
class Harness {
  slots = [];
  changes = [];
  aiChanges = [];
  constructor(overrides = {}) {
    this.props = { config: null, onChange: value => { this.aiChanges.push(value); this.props.config = value; }, asr: null, serverReady: true, serverAsrMode: 'realtime',
      serverDefaults: { asr: { baseUrl: 'wss://test.example/api-ws/v1/inference', model } },
      onAsrChange: value => { this.changes.push(value); this.props.asr = value; }, ...overrides };
    this.render();
  }
  useState(initial) { const index = this.cursor++; this.slots[index] ||= { value: typeof initial === 'function' ? initial() : initial }; return [this.slots[index].value, value => { this.slots[index].value = typeof value === 'function' ? value(this.slots[index].value) : value; }]; }
  render() { this.cursor = 0; globalThis.__settingsHooks = this; this.tree = ModelSettings(this.props); }
  button(label) { const found = nodes(this.tree, node => node.type === 'button' && textOf(node).includes(label))[0]; assert.ok(found, `missing button: ${label}`); return found; }
  input(label) { const field = nodes(this.tree, node => node.type === 'label' && textOf(node).startsWith(label))[0]; assert.ok(field, `missing field: ${label}`); return nodes(field, node => node.type === 'input')[0]; }
  click(label) { const result = this.button(label).props.onClick(); this.render(); return result; }
}
try {
  const form = new Harness();
  assert.equal(form.input('语音模型').props.value, model);
  form.click('阿里云实时 ASR');
  assert.equal(form.input('语音模型').props.value, model, 'clicking the selected mode must preserve the project model');
  form.click('文件转写兼容服务');
  form.click('阿里云实时 ASR');
  assert.equal(form.input('语音模型').props.value, model, 'switching back restores project defaults, not the old hardcoded model');
  assert.equal(form.input('实时服务 WSS URL').props.value, 'wss://test.example/api-ws/v1/inference');
  form.input('语音模型').props.onChange({ target: { value: 'edited-but-no-key' } });
  form.render();
  await form.click('测试实时连接');
  form.render();
  assert.equal(Socket.messages.find(message => message.type === 'init').connection, undefined, 'no temporary key means the server chooses the model');
  assert.ok(textOf(form.tree).includes(`连接已验证 · 实际模型：${model}`), 'the verified model comes from the relay, not the editable form');
  assert.equal(form.changes.at(-1), null);

  const temporary = new Harness({ asr: { mode: 'realtime', baseUrl: 'wss://custom.example/api-ws/v1/inference', apiKey: 'test-only-key', model: 'custom-model' } });
  temporary.click('文件转写兼容服务');
  assert.equal(temporary.input('语音 API Key').props.value, '', 'switching providers must not reuse an unrelated temporary key');
  temporary.click('阿里云实时 ASR');
  assert.equal(temporary.input('语音模型').props.value, 'custom-model');
  assert.equal(temporary.input('语音 API Key').props.value, 'test-only-key');
  Socket.messages = [];
  await temporary.click('测试实时连接');
  temporary.render();
  assert.equal(Socket.messages[0].connection.model, 'custom-model');
  assert.ok(textOf(temporary.tree).includes('连接已验证 · 实际模型：custom-model'));
  temporary.click('恢复项目语音配置');
  assert.equal(temporary.input('语音模型').props.value, model, 'clearing an override restores the server model in the form');
  assert.equal(temporary.input('语音 API Key').props.value, '');
  assert.equal(temporary.changes.at(-1), null);

  actualModel = 'qwen3-asr-flash-realtime';
  await form.click('测试实时连接');
  form.render();
  assert.ok(textOf(form.tree).includes('连接已验证 · 实际模型：qwen3-asr-flash-realtime'), 'an unchanged server configuration is reported honestly, not presented as 3.1');

  const live = new Harness({ serverDefaults: {
    ai: { baseUrl: 'https://ai.example/v1', model: 'ai-live', apiKey: 'test-ai-key' },
    asr: { baseUrl: 'wss://speech.example/api-ws/v1/inference', model, apiKey: 'test-speech-key' },
  } });
  assert.equal(live.input('API Key').props.value, '', 'project keys never prefill the form, including legacy snapshots');
  assert.equal(live.input('API Key').props.type, 'password');
  assert.equal(live.input('语音 API Key').props.value, '');
  assert.equal(live.input('语音 API Key').props.type, 'password');
  const aiForm = nodes(live.tree, node => node.type === 'form' && node.props.className === 'form-stack')[0];
  aiForm.props.onSubmit({ preventDefault() {} });
  live.render();
  assert.equal(live.aiChanges.at(-1), null, 'blank AI key keeps using the project');
  live.click('应用语音配置');
  assert.equal(live.changes.at(-1), null, 'blank ASR key keeps using the project');
  live.props.serverDefaults = { ai: { baseUrl: 'https://new-ai.example/v1', model: 'updated-ai', apiKey: 'rotated-ai-key' }, asr: { baseUrl: 'wss://speech.example/api-ws/v1/inference', model: 'updated-asr', apiKey: 'rotated-speech-key' } };
  live.render();
  assert.equal(live.input('API Key').props.value, '', 'reading a newer snapshot keeps the project key blank');
  assert.equal(live.input('语音模型').props.value, 'updated-asr');
  live.input('语音模型').props.onChange({ target: { value: 'unsaved-draft' } });
  live.render();
  live.props.serverDefaults.asr = { ...live.props.serverDefaults.asr, model: 'newest-server', apiKey: 'newest-key' };
  live.render();
  assert.equal(live.input('语音模型').props.value, 'unsaved-draft', 'a manual refresh must preserve an in-progress draft');
  assert.ok(textOf(live.tree).includes('服务器当前模型：newest-server'), 'the server snapshot remains visible while editing');
  live.click('恢复项目语音配置');
  assert.equal(live.input('语音模型').props.value, 'newest-server');
  assert.equal(live.input('语音 API Key').props.value, '');
  live.input('模型名称').props.onChange({ target: { value: 'temporary-ai' } });
  live.render();
  live.input('API Key').props.onChange({ target: { value: 'user-entered-temporary-key' } });
  live.render();
  nodes(live.tree, node => node.type === 'form' && node.props.className === 'form-stack')[0].props.onSubmit({ preventDefault() {} });
  live.render();
  assert.equal(live.aiChanges.at(-1).model, 'temporary-ai', 'changing a field creates an explicit session override');
  live.props.serverDefaults.ai = { ...live.props.serverDefaults.ai, model: 'newest-project-ai' };
  live.render();
  assert.equal(live.input('模型名称').props.value, 'temporary-ai');
  live.click('恢复项目配置');
  assert.equal(live.input('模型名称').props.value, 'newest-project-ai');
  console.log('PASS: project defaults survive mode switches, override clearing restores defaults, no-key tests use the server, custom keys stay with their provider, and the verified model is read from the actual relay handshake.');
} finally {
  for (const [key, descriptor] of Object.entries(originals)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
}
