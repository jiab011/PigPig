import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Exercise the real component and network client without requesting a physical
// microphone, installing a DOM package, or calling a paid speech service.
const bundled = await build({
  entryPoints: [fileURLToPath(new URL('../app/audio-controls.tsx', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react/jsx-runtime'],
  plugins: [{ name: 'capture-browser-harness', setup(plugin) {
    plugin.onResolve({ filter: /^(react|lucide-react|sonner)$/ }, args => ({ path: args.path, namespace: 'capture-harness' }));
    plugin.onLoad({ filter: /.*/, namespace: 'capture-harness' }, args => ({ contents: args.path === 'react'
      ? 'export const useRef=(...a)=>globalThis.__captureHooks.useRef(...a); export const useState=(...a)=>globalThis.__captureHooks.useState(...a); export const useEffect=(...a)=>globalThis.__captureHooks.useEffect(...a); export const useImperativeHandle=(...a)=>globalThis.__captureHooks.useImperativeHandle(...a);'
      : args.path === 'sonner'
        ? 'export const toast={error:message=>globalThis.__captureToasts.push(message),success(){}};'
        : 'export const Camera=()=>null,CircleDot=()=>null,Loader2=()=>null,Mic=()=>null,Monitor=()=>null,Square=()=>null;' }));
  } }],
});
const loaded = { exports: {} };
new Function('module', 'exports', 'require', bundled.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const AudioControls = loaded.exports.default;

const originals = Object.fromEntries(['window', 'document', 'navigator', 'MediaStream', 'AudioContext', 'AudioWorkletNode', 'WebSocket', '__captureHooks', '__captureToasts'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const originalTimers = { setTimeout, clearTimeout, setInterval, clearInterval, now: Date.now };
let now = 0;
let timerId = 1;
const timers = new Map();
globalThis.setTimeout = (fn, delay = 0) => { const id = timerId++; timers.set(id, { fn, at: now + delay }); return id; };
globalThis.setInterval = (fn, delay) => { const id = timerId++; timers.set(id, { fn, at: now + delay, interval: delay }); return id; };
globalThis.clearTimeout = globalThis.clearInterval = id => timers.delete(id);
Date.now = () => now;
function tick(ms) {
  const end = now + ms;
  let count = 0;
  while (true) {
    const next = [...timers].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    assert.ok(count++ < 100_000, 'timers must not spin forever');
    const [id, task] = next;
    now = task.at;
    if (task.interval) task.at += task.interval;
    else timers.delete(id);
    task.fn();
  }
  now = end;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const equalDeps = (before, after) => before && after && before.length === after.length && before.every((item, index) => Object.is(item, after[index]));

class HooksHarness {
  slots = [];
  ref = { current: null };
  transcripts = [];
  previews = [];
  disposed = false;
  constructor() {
    this.props = { ref: this.ref, enabled: true, ready: true, mode: 'realtime', connection: null, captureAllowed: true,
      captureSource: 'microphone', sessionId: crypto.randomUUID(), showScreenshot: false, sentencePauseMs: 1400,
      onImage() {}, onTranscript: text => this.transcripts.push(text), onCapturePreview: preview => this.previews.push(preview) };
    this.render();
  }
  useRef(value) { const index = this.cursor++; return this.slots[index] ||= { current: value }; }
  useState(value) {
    const index = this.cursor++;
    const state = this.slots[index] ||= { value: typeof value === 'function' ? value() : value };
    return [state.value, next => { state.value = typeof next === 'function' ? next(state.value) : next; }];
  }
  useEffect(effect, deps) {
    const index = this.cursor++;
    const previous = this.slots[index];
    if (!previous || !equalDeps(previous.deps, deps)) this.effects.push(() => {
      previous?.cleanup?.();
      this.slots[index] = { deps, cleanup: effect() };
    });
  }
  useImperativeHandle(ref, factory) { this.cursor++; if (ref) ref.current = factory(); }
  render() {
    if (this.disposed) return;
    this.cursor = 0;
    this.effects = [];
    globalThis.__captureHooks = this;
    this.tree = AudioControls(this.props);
    for (const effect of this.effects) effect();
  }
  start() { return this.ref.current.start(Promise.resolve(true)); }
  stop() {
    const visit = node => {
      if (!node || typeof node !== 'object') return null;
      if (node.type === 'button') return node;
      const children = node.props?.children;
      for (const child of Array.isArray(children) ? children.flat(Infinity) : [children]) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    const button = visit(this.tree);
    assert.ok(button, 'capture toggle must be rendered');
    button.props.onClick();
    this.render();
  }
  unmount() {
    if (this.disposed) return;
    this.disposed = true;
    for (const slot of this.slots) slot?.cleanup?.();
  }
}
async function settle(harness) {
  for (let step = 0; step < 10; step++) { await Promise.resolve(); harness.render(); }
}

class FakeTrack extends EventTarget {
  kind = 'audio'; readyState = 'live'; stopCalls = 0;
  stop() { this.stopCalls++; this.readyState = 'ended'; }
}
class FakeStream {
  constructor(tracks = [new FakeTrack()]) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio'); }
}
class FakeNode {
  connectCalls = 0; disconnectCalls = 0;
  connect() { this.connectCalls++; }
  disconnect() { this.disconnectCalls++; }
}
let nextModule = null;
class FakeContext {
  static all = [];
  state = 'running'; sampleRate = 48000; closeCalls = 0; sourceCalls = 0;
  destination = new FakeNode();
  constructor() {
    FakeContext.all.push(this);
    const pending = nextModule;
    nextModule = null;
    this.audioWorklet = { addModule: () => pending?.promise || Promise.resolve() };
  }
  createMediaStreamSource() { this.sourceCalls++; return new FakeNode(); }
  createGain() { return Object.assign(new FakeNode(), { gain: { value: 1 } }); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  close() { this.closeCalls++; this.state = 'closed'; return Promise.resolve(); }
}
class FakeWorklet extends FakeNode {
  static all = [];
  port = { onmessage: null, close() {} };
  constructor(context) { super(); this.context = context; FakeWorklet.all.push(this); }
}
class FakeSocket {
  static all = [];
  readyState = 0; bufferedAmount = 0; sent = [];
  constructor() { FakeSocket.all.push(this); }
  send(raw) { const event = JSON.parse(raw); this.sent.push(event); if (event.type === 'ping') this.message({ type: 'interview_pig.pong' }); }
  close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
  message(event) { this.onmessage?.({ data: JSON.stringify(event) }); }
  handshake() {
    this.readyState = 1; this.onopen?.({});
    this.message({ type: 'session.created' });
    this.message({ type: 'interview_pig.relay_ready' });
    this.message({ type: 'session.updated' });
  }
  expire() { this.message({ type: 'error', error: { code: 'session_expired', message: '服务已失效' } }); }
}
const permissionQueue = [];
let captureCalls = 0;
const browser = new EventTarget();
const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const window = Object.assign(browser, { AudioContext: FakeContext, AudioWorkletNode: FakeWorklet, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
for (const [key, value] of Object.entries({ window, document, navigator: { mediaDevices: { getUserMedia() { captureCalls++; return permissionQueue.shift() || Promise.resolve(new FakeStream()); } } }, MediaStream: FakeStream, AudioContext: FakeContext, AudioWorkletNode: FakeWorklet, WebSocket: FakeSocket, __captureToasts: [], location: { protocol: 'https:', host: 'test.example' } })) {
  if (!(key in originals)) originals[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
}
const mounted = [];
const mount = () => { const harness = new HooksHarness(); mounted.push(harness); return harness; };
const latestSocket = () => FakeSocket.all.at(-1);

try {
  const stable = mount();
  const stream = new FakeStream();
  permissionQueue.push(Promise.resolve(stream));
  const callsBefore = captureCalls;
  assert.equal(await stable.start(), true);
  stable.render();
  latestSocket().handshake();
  await settle(stable);
  const audioContext = FakeContext.all.at(-1);
  const contextCount = FakeContext.all.length;
  assert.equal(audioContext.sourceCalls, 1);
  latestSocket().message({ type: 'conversation.item.input_audio_transcription.text', text: '请介绍你', stash: '' });
  stable.render();
  assert.deepEqual(stable.previews.at(-1), { state: 'live', text: '请介绍你', status: '识别中' });
  assert.deepEqual(stable.transcripts, [], 'the live preview precedes committed transcripts');
  for (let outage = 0; outage < 2; outage++) {
    tick(15 * 60_000);
    const old = latestSocket();
    old.expire();
    stable.render();
    assert.equal(stream.getAudioTracks()[0].stopCalls, 0, 'session expiration must keep microphone permission and capture alive');
    assert.equal(audioContext.closeCalls, 0, 'session expiration must retain the existing AudioContext');
    tick(500);
    const next = latestSocket();
    assert.notEqual(next, old);
    if (outage === 0) {
      tick(3000);
      assert.deepEqual(stable.transcripts, [], 'reconnecting must pause sentence submission until the question can continue');
    }
    next.handshake();
    await settle(stable);
    assert.equal(captureCalls, callsBefore + 1, 'renewal must never call getUserMedia again');
    assert.equal(FakeContext.all.length, contextCount, 'renewal must not rebuild the audio graph');
    if (outage === 0) {
      next.message({ type: 'conversation.item.input_audio_transcription.text', text: '最有挑战的项目', stash: '' });
      next.message({ type: 'conversation.item.input_audio_transcription.completed', transcript: '最有挑战的项目。', item_id: 'after-renewal' });
      tick(1400);
      stable.render();
      assert.deepEqual(stable.transcripts, ['请介绍你最有挑战的项目。'], 'partial text before renewal must be joined to the resumed question');
    }
  }
  stable.ref.current.stop();
  stable.render();
  assert.equal(stable.previews.at(-1).state, 'finalizing');
  latestSocket().message({ type: 'session.finished' });
  await settle(stable);
  assert.equal(stable.previews.at(-1).state, 'idle');
  assert.equal(stable.previews.at(-1).text, '');
  assert.equal(stream.getAudioTracks()[0].stopCalls, 1);
  assert.equal(audioContext.closeCalls, 1);
  const socketCountAfterStop = FakeSocket.all.length;
  tick(60_000);
  assert.equal(FakeSocket.all.length, socketCountAfterStop, 'manual stop must cancel every future renewal');
  stable.unmount();

  const cancelled = mount();
  const permission = deferred();
  permissionQueue.push(permission.promise);
  const pendingStart = cancelled.start();
  cancelled.render();
  cancelled.stop();
  const replacementStream = new FakeStream();
  permissionQueue.push(Promise.resolve(replacementStream));
  assert.equal(await cancelled.start(), true);
  cancelled.render();
  latestSocket().handshake();
  await settle(cancelled);
  const replacementContext = FakeContext.all.at(-1);
  const lateStream = new FakeStream();
  const socketCountBeforePermission = FakeSocket.all.length;
  permission.resolve(lateStream);
  assert.equal(await pendingStart, false);
  await settle(cancelled);
  assert.equal(lateStream.getAudioTracks()[0].stopCalls, 1, 'cancelled pending permission must release the eventual stream');
  assert.equal(FakeSocket.all.length, socketCountBeforePermission, 'late permission cannot reopen a cancelled capture');
  assert.equal(replacementStream.getAudioTracks()[0].stopCalls, 0, 'a stale permission resolution must not stop the replacement stream');
  assert.equal(replacementContext.closeCalls, 0, 'a stale permission resolution must not close the replacement audio graph');
  cancelled.unmount();

  const restarted = mount();
  const oldPermission = deferred();
  permissionQueue.push(oldPermission.promise);
  const oldStart = restarted.start();
  restarted.render();
  restarted.stop();
  const freshStream = new FakeStream();
  permissionQueue.push(Promise.resolve(freshStream));
  assert.equal(await restarted.start(), true);
  restarted.render();
  latestSocket().handshake();
  await settle(restarted);
  const freshContext = FakeContext.all.at(-1);
  oldPermission.reject(Object.assign(new Error('old permission cancelled'), { name: 'NotAllowedError' }));
  assert.equal(await oldStart, false);
  await settle(restarted);
  assert.equal(freshStream.getAudioTracks()[0].stopCalls, 0, 'a stale permission rejection must not stop the newer stream');
  assert.equal(freshContext.closeCalls, 0, 'a stale permission rejection must not close the newer graph');
  restarted.unmount();

  const initializing = mount();
  const pendingModule = deferred();
  nextModule = pendingModule;
  assert.equal(await initializing.start(), true);
  initializing.render();
  latestSocket().handshake();
  const abandonedContext = FakeContext.all.at(-1);
  initializing.stop();
  latestSocket().message({ type: 'session.finished' });
  pendingModule.resolve();
  await settle(initializing);
  assert.equal(abandonedContext.sourceCalls, 0, 'late AudioWorklet initialization cannot attach nodes after stop');
  assert.equal(abandonedContext.closeCalls, 1, 'pending audio graph must be disposed exactly once');
  initializing.unmount();
  assert.deepEqual(globalThis.__captureToasts, [], 'successful automatic recovery and stale callbacks must not show errors');
  assert.equal(timers.size, 0, 'component unmount must dispose reconnect, finalization, sentence, and heartbeat timers');
  console.log('PASS: real AudioControls retains microphone and audio graph across two expirations, preserves partial questions, rejects stale permissions, cancels pending graph initialization, and cleans up on stop/unmount.');
} finally {
  for (const harness of mounted) harness.unmount();
  Object.assign(globalThis, { setTimeout: originalTimers.setTimeout, clearTimeout: originalTimers.clearTimeout, setInterval: originalTimers.setInterval, clearInterval: originalTimers.clearInterval });
  Date.now = originalTimers.now;
  for (const [key, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}
