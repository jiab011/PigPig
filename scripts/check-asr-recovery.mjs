import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const output = new URL('../work/asr-recovery-check.cjs', import.meta.url);
await mkdir(new URL('../work/', import.meta.url), { recursive: true });
await build({ entryPoints: [fileURLToPath(new URL('../lib/realtime-asr-client.ts', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', outfile: fileURLToPath(output) });
const { RealtimeAsrClient, retryableAsrError } = createRequire(import.meta.url)(fileURLToPath(output));
const original = { setTimeout, clearTimeout, setInterval, clearInterval, WebSocket: globalThis.WebSocket, now: Date.now };
let now = 0;
let nextTimer = 1;
const timers = new Map();
globalThis.setTimeout = (fn, delay = 0) => { const id = nextTimer++; timers.set(id, { fn, at: now + delay }); return id; };
globalThis.setInterval = (fn, delay) => { const id = nextTimer++; timers.set(id, { fn, at: now + delay, interval: delay }); return id; };
globalThis.clearTimeout = globalThis.clearInterval = id => timers.delete(id);
Date.now = () => now;
function tick(ms) {
  const end = now + ms;
  while (true) {
    const next = [...timers].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    const [id, task] = next;
    now = task.at;
    if (task.interval) task.at += task.interval;
    else timers.delete(id);
    task.fn();
  }
  now = end;
}

class FakeSocket {
  static instances = [];
  readyState = 0;
  bufferedAmount = 0;
  sent = [];
  autoPong = true;
  throwOnSend = false;
  constructor(url) { this.url = url; FakeSocket.instances.push(this); }
  open() { this.readyState = 1; this.onopen?.({}); }
  message(event) { this.onmessage?.({ data: JSON.stringify(event) }); }
  send(raw) {
    if (this.throwOnSend) throw Error('network gone');
    const data = JSON.parse(raw);
    this.sent.push(data);
    if (data.type === 'ping' && this.autoPong) this.message({ type: 'interview_pig.pong' });
  }
  close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
  handshake() {
    this.open();
    this.message({ type: 'session.created' });
    this.message({ type: 'interview_pig.relay_ready' });
    this.message({ type: 'session.updated' });
  }
  audio() { return this.sent.filter(item => item.event?.type === 'input_audio_buffer.append').map(item => item.event.audio); }
}
globalThis.WebSocket = FakeSocket;
function fixture() {
  const result = { ready: 0, attempts: [], events: [], errors: [], finished: 0, active: true };
  const client = new RealtimeAsrClient({ url: 'wss://test.example/api/asr/realtime', connection: null, active: () => result.active,
    onReady: () => result.ready++, onReconnecting: attempt => result.attempts.push(attempt), onEvent: event => result.events.push(event), onError: message => result.errors.push(message), onFinished: () => result.finished++ });
  client.start();
  return { client, result, socket: FakeSocket.instances.at(-1) };
}

try {
  assert.equal(retryableAsrError({ error: { code: 'session_expired', message: 'Service expired' } }), true);
  assert.equal(retryableAsrError({ code: 'InvalidApiKey', message: 'Unauthorized' }), false);
  assert.equal(retryableAsrError({ error: { code: 'InvalidParameter' } }), false);
  assert.equal(retryableAsrError({ retryable: false, message: '暂不可用' }), false);
  assert.equal(retryableAsrError({ code: 'QuotaExceeded', message: 'quota' }), false);

  const first = fixture();
  first.client.sendAudio('before-ready');
  assert.deepEqual(first.socket.audio(), [], 'audio must wait for the provider handshake');
  first.socket.handshake();
  first.socket.message({ type: 'session.created' });
  assert.equal(first.socket.sent.filter(item => item.event?.type === 'session.update').length, 1);
  tick(100);
  assert.deepEqual(first.socket.audio(), ['before-ready']);
  first.socket.message({ type: 'conversation.item.input_audio_transcription.completed', transcript: '断线前一句' });
  // Repeated expiration over two hours must not consume the retry budget forever.
  for (let cycle = 0; cycle < 8; cycle++) {
    tick(15 * 60_000);
    const old = FakeSocket.instances.at(-1);
    const staleClose = old.onclose;
    const staleMessage = old.onmessage;
    old.message({ type: 'error', error: { code: 'session_expired', message: '服务已失效' } });
    first.client.sendAudio(`during-renewal-${cycle}`);
    assert.equal(first.result.errors.length, 0);
    assert.equal(first.result.attempts.at(-1), 1, 'healthy long sessions reset the outage retry budget');
    tick(500);
    const next = FakeSocket.instances.at(-1);
    assert.notEqual(next, old, 'expiration creates a fresh WebSocket');
    next.handshake();
    staleClose?.({ code: 1006 });
    staleMessage?.({ data: JSON.stringify({ type: 'error', message: 'old failure', retryable: false }) });
    tick(100);
    assert.deepEqual(next.audio(), [`during-renewal-${cycle}`], 'only unsent audio is replayed on the new connection');
    next.message({ type: 'conversation.item.input_audio_transcription.completed', transcript: `续接第${cycle + 1}句` });
  }
  assert.equal(first.result.ready, 9);
  assert.equal(first.result.events.filter(event => event.transcript).length, 9);
  assert.deepEqual(first.result.errors, []);
  first.client.finish();
  const finalSocket = FakeSocket.instances.at(-1);
  finalSocket.message({ type: 'conversation.item.input_audio_transcription.completed', transcript: '最后一句' });
  finalSocket.message({ type: 'session.finished' });
  assert.equal(first.result.events.at(-1).transcript, '最后一句', 'manual stop still delivers final provider results');
  assert.equal(first.result.finished, 1);
  const finishedCount = FakeSocket.instances.length;
  tick(60_000);
  assert.equal(FakeSocket.instances.length, finishedCount, 'manual stop cannot restart the socket');

  const stopped = fixture();
  stopped.socket.handshake();
  stopped.socket.drop();
  stopped.client.finish();
  const stoppedCount = FakeSocket.instances.length;
  tick(60_000);
  assert.equal(FakeSocket.instances.length, stoppedCount, 'stop during reconnect cancels the pending retry');
  assert.equal(stopped.result.finished, 1);

  const paused = fixture();
  paused.socket.handshake();
  paused.socket.drop();
  paused.result.active = false;
  const pausedCount = FakeSocket.instances.length;
  tick(60_000);
  assert.equal(FakeSocket.instances.length, pausedCount, 'paused or unmounted capture cannot reconnect');
  paused.client.stop();

  const auth = fixture();
  auth.socket.open();
  auth.socket.message({ type: 'interview_pig.relay_error', message: '密钥无效', retryable: false });
  const authCount = FakeSocket.instances.length;
  tick(60_000);
  assert.equal(auth.result.errors.length, 1);
  assert.equal(FakeSocket.instances.length, authCount, 'permanent authentication errors do not loop');

  const initialTimeout = fixture();
  tick(20_000);
  assert.deepEqual(initialTimeout.result.attempts, [1]);
  tick(500);
  FakeSocket.instances.at(-1).handshake();
  assert.equal(initialTimeout.result.ready, 1, 'initial connection timeouts recover');
  initialTimeout.client.stop();

  const heartbeat = fixture();
  heartbeat.socket.handshake();
  heartbeat.socket.autoPong = false;
  tick(60_000);
  assert.deepEqual(heartbeat.result.attempts, [1], 'silent stale sockets are detected by missing relay pong');
  tick(500);
  FakeSocket.instances.at(-1).handshake();
  assert.equal(heartbeat.result.ready, 2);
  heartbeat.client.stop();

  const bounded = fixture();
  bounded.socket.handshake();
  bounded.socket.drop();
  for (let frame = 0; frame < 100; frame++) bounded.client.sendAudio(`frame-${frame}`);
  tick(500);
  const recovered = FakeSocket.instances.at(-1);
  recovered.handshake();
  tick(2500);
  assert.equal(recovered.audio().length, 50, 'long outages have bounded audio memory');
  assert.equal(recovered.audio()[0], 'frame-50', 'retain the most recent unsent audio');
  bounded.client.stop();

  const finishingQueue = fixture();
  finishingQueue.client.sendAudio('last-buffered-frame');
  finishingQueue.socket.handshake();
  finishingQueue.client.finish();
  assert.equal(finishingQueue.socket.sent.some(item => item.event?.type === 'session.finish'), false, 'finish must wait for pending audio');
  tick(100);
  assert.deepEqual(finishingQueue.socket.audio(), ['last-buffered-frame']);
  assert.equal(finishingQueue.socket.sent.at(-1).event.type, 'session.finish', 'audio precedes session.finish');
  finishingQueue.socket.message({ type: 'session.finished' });
  assert.equal(finishingQueue.result.finished, 1);

  const backpressure = fixture();
  backpressure.socket.handshake();
  backpressure.socket.bufferedAmount = 200_000;
  backpressure.client.sendAudio('backpressured-last-frame');
  backpressure.client.finish();
  tick(200);
  assert.deepEqual(backpressure.socket.audio(), []);
  backpressure.socket.bufferedAmount = 0;
  tick(100);
  assert.deepEqual(backpressure.socket.audio(), ['backpressured-last-frame']);
  assert.equal(backpressure.socket.sent.at(-1).event.type, 'session.finish');
  tick(9500);
  assert.equal(backpressure.result.finished, 1, 'finalization deadline always releases a hung service');

  const sendFailure = fixture();
  sendFailure.socket.handshake();
  sendFailure.socket.throwOnSend = true;
  sendFailure.client.sendAudio('retry-unsent-frame');
  assert.deepEqual(sendFailure.result.attempts, [1]);
  tick(500);
  const resumed = FakeSocket.instances.at(-1);
  resumed.handshake();
  tick(100);
  assert.deepEqual(resumed.audio(), ['retry-unsent-frame']);
  sendFailure.client.stop();

  const budget = fixture();
  for (const delay of [500, 1000, 2000, 4000, 8000, 8000]) {
    FakeSocket.instances.at(-1).drop();
    tick(delay);
  }
  FakeSocket.instances.at(-1).drop();
  assert.equal(budget.result.errors.length, 1, 'a persistent outage ends with one actionable error');
  const budgetCount = FakeSocket.instances.length;
  tick(60_000);
  assert.equal(FakeSocket.instances.length, budgetCount);
  assert.equal(timers.size, 0, 'all sockets and timers are disposed');
  console.log('PASS: two-hour session renewal, reconnect without device capture, buffered unsent audio, stale socket isolation, heartbeats, timeouts, permanent errors, bounded retries, final transcript and stop/pause cleanup.');
} finally {
  Object.assign(globalThis, { setTimeout: original.setTimeout, clearTimeout: original.clearTimeout, setInterval: original.setInterval, clearInterval: original.clearInterval, WebSocket: original.WebSocket });
  Date.now = original.now;
}
