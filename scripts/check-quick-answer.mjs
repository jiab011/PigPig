// Exercise the real workspace with ASR correction, model completion and
// persistence held independently. No microphone, hosted API or user data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = readFileSync(new URL('../app/interview-workspace.tsx', import.meta.url), 'utf8');
const icons = source.match(/import \{ ([^}]+) \} from 'lucide-react'/)[1];
const bundled = await build({
  entryPoints: [fileURLToPath(new URL('../app/interview-workspace.tsx', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react/jsx-runtime'],
  plugins: [{ name: 'workspace-controls', setup(plugin) {
    plugin.onResolve({ filter: /^(react|lucide-react|sonner|@\/components\/answer-content|@\/components\/desktop-download|@\/hooks\/use-desktop-bridge|\.\/audio-controls|\.\/interview-settings)$/ }, args => ({ path: args.path, namespace: 'workspace-harness' }));
    plugin.onLoad({ filter: /.*/, namespace: 'workspace-harness' }, ({ path }) => ({ contents:
      path === 'react' ? 'export const useRef=(...a)=>globalThis.__quickHarness.useRef(...a);export const useState=(...a)=>globalThis.__quickHarness.useState(...a);export const useEffect=(...a)=>globalThis.__quickHarness.useEffect(...a);'
      : path === 'lucide-react' ? 'export const ' + icons.split(',').map(name => name.trim() + '=()=>null').join(',') + ';'
      : path === 'sonner' ? 'export const toast={info(){},error(message){globalThis.__quickHarness.errors.push(message)},success(){}};'
      : path.includes('use-desktop-bridge') ? 'export const useDesktopBridge=()=>globalThis.__quickHarness.desktop;'
      : path.includes('answer-content') ? 'export const AnswerContent=()=>null;'
      : path.includes('desktop-download') ? 'export const DesktopDownloadLink=()=>null;export const desktopDownloadDescription="下载客户端";'
      : path === './audio-controls' ? 'export default function AudioControls(props){globalThis.__quickHarness.audio(props);return null;} AudioControls.isAudioFixture=true;'
      : 'export default ()=>null;',
    }));
  } }],
});
const loaded = { exports: {} };
new Function('module', 'exports', 'require', bundled.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const Workspace = loaded.exports.default;
const equalDeps = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const correction = deferred(), saving = deferred();
const oldMicrophone = { id: crypto.randomUUID(), speaker: 'me', text: '候选人旧发言不应参与快答', time: new Date().toISOString() };

class Harness {
  slots = []; sources = []; controls = new Map(); starts = []; errors = []; answerRequests = []; saves = [];
  desktop = {
    onQuickAnswer: callback => { this.quick = callback; return () => {}; },
    onNotice: () => () => {}, clear() {},
    publish: value => { this.snapshot = value; },
  };
  props = {
    visible: true, session: { id: crypto.randomUUID(), title: 'local-check', role: '工程师', company: '', language: '中文',
      mode: 'interview', interviewMethod: 'computer', status: 'ready', duration: 0, createdAt: new Date().toISOString(), resumeId: '', knowledgeIds: [], messages: [], transcripts: [oldMicrophone] },
    documents: [], connection: null, asrConnection: null, asrMode: 'realtime', aiReady: true,
    preferences: { fontSize: '标准', autoAnswer: false, voiceTrigger: true, sentencePauseMs: 1400 },
    onPreferences() {}, onExit() {}, onModelSettings() {}, onExport() {},
    onStatus: async status => { this.props.session = { ...this.props.session, status }; this.render(); return true; },
    onUpdate: async (_id, patch) => {
      if (patch.action !== 'message') return true;
      this.saves.push(patch.message);
      await saving.promise;
      this.props.session = { ...this.props.session, messages: [...this.props.session.messages, patch.message] };
      return true;
    },
  };
  useRef(value) { const index = this.cursor++; return this.slots[index] ||= { current: value }; }
  useState(value) {
    const index = this.cursor++;
    const slot = this.slots[index] ||= { value: typeof value === 'function' ? value() : value };
    return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
  }
  useEffect(effect, deps) {
    const index = this.cursor++, previous = this.slots[index];
    if (!previous || !equalDeps(previous.deps, deps)) this.effects.push(() => {
      previous?.cleanup?.(); this.slots[index] = { deps, cleanup: effect() };
    });
  }
  audio(props) {
    const source = props.captureSource || 'display'; this.sources.push(source);
    let handle = this.controls.get(source);
    if (!handle) {
      handle = { start: async activation => { this.starts.push(source); return await activation; }, stop() {}, flush: () => {
        if (this.partial) { const text = this.partial; this.partial = ''; handle.props.onTranscript(text); return true; }
        return false;
      } };
      this.controls.set(source, handle);
    }
    handle.props = props; props.ref.current = handle;
  }
  nodes(node) {
    if (!node || typeof node !== 'object') return [];
    return [node, ...[node.props?.children].flat(Infinity).flatMap(child => this.nodes(child))];
  }
  render() {
    globalThis.__quickHarness = this; this.cursor = 0; this.effects = []; this.sources = [];
    this.tree = Workspace(this.props);
    for (const node of this.nodes(this.tree)) if (node.type?.isAudioFixture) node.type(node.props);
    for (const effect of this.effects) effect();
  }
  dispose() { for (const slot of this.slots) slot?.cleanup?.(); }
}

const savedFetch = globalThis.fetch, savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const browser = Object.assign(new EventTarget(), { localStorage: { getItem: () => null, setItem() {} } });
Object.defineProperty(globalThis, 'window', { value: browser, configurable: true });
const harness = new Harness();
let model;
const encode = value => new TextEncoder().encode(JSON.stringify(value) + '\n');
globalThis.fetch = async (url, options) => {
  if (url === '/api/transcript/refine') return correction.promise;
  assert.equal(url, '/api/answer');
  harness.answerRequests.push(JSON.parse(options.body));
  return new Response(new ReadableStream({ start(controller) { model = controller; } }), { headers: { 'Content-Type': 'application/x-ndjson' } });
};
async function until(predicate, message) {
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => setImmediate(resolve)); harness.render();
    if (predicate()) return;
  }
  assert.fail(message);
}
try {
  harness.render();
  assert.deepEqual(harness.sources, ['display'], 'computer interviews do not mount a microphone control');
  const start = harness.nodes(harness.tree).find(node => node.type === 'button' && node.props.children?.some?.(child => child === '开始面试'));
  assert.ok(start);
  await start.props.onClick();
  assert.deepEqual(harness.starts, ['display'], 'starting an interview must not request microphone capture');
  harness.render();
  harness.partial = '请介绍你的项目';
  harness.quick(harness.props.session.id);
  await until(() => harness.answerRequests.length === 1, 'Quick answer waited for a stalled correction');
  const submitted = harness.answerRequests[0];
  assert.equal(submitted.question, '请介绍你的项目', 'flush makes the current partial question available immediately');
  assert.equal(submitted.stream, true);
  assert.equal(submitted.transcripts.some(item => item.speaker === 'me'), false);
  model.enqueue(encode({ type: 'start', source: 'AI · synthetic' }));
  model.enqueue(encode({ type: 'delta', text: '## 简要回答\n口语第一段' }));
  await until(() => harness.snapshot.answer?.text.includes('口语第一段'), 'The overlay did not receive the partial answer');
  assert.equal(harness.snapshot.busy, true); assert.equal(harness.saves.length, 0);
  model.enqueue(encode({ type: 'delta', text: '\n## 详细回答\n详细段' }));
  model.enqueue(encode({ type: 'done' })); model.close();
  await until(() => harness.saves.length === 1, 'Finished answer was not sent for persistence');
  assert.match(harness.snapshot.answer.text, /详细段/, 'full text is visible while saving remains blocked');
  saving.resolve();
  await until(() => !harness.snapshot.busy, 'Save completion did not release the quick-answer button');
  correction.resolve(Response.json({ text: '请介绍一下你的项目。', changed: true }));
  await until(() => harness.snapshot.latestQuestion === '请介绍一下你的项目。', 'Background correction did not update its transcript');
  assert.equal(harness.answerRequests.length, 1, 'late correction cannot trigger a duplicate answer');
  assert.equal(submitted.question, '请介绍你的项目', 'a submitted question remains fixed during late corrections');
  assert.deepEqual(harness.errors, []);
  console.log('PASS: interviewer-only capture, immediate partial-question quick answer during stalled correction, incremental overlay updates, display before save, and no duplicate after late correction.');
} finally {
  harness.dispose(); globalThis.fetch = savedFetch;
  delete globalThis.__quickHarness;
  if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow); else delete globalThis.window;
}
