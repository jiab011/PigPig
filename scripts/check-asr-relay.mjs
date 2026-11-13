// Protocol checks run against fake sockets; no model calls or microphone input.
import assert from 'node:assert/strict';
import { attachRealtimeRelay } from '../dist/standalone/selfhost/application.mjs';

class Socket extends EventTarget {
  readyState = 1;
  sent = [];
  send(data) { this.sent.push(data); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.dispatchEvent(new Event('close')); }
  receive(value) { this.dispatchEvent(new MessageEvent('message', { data: typeof value === 'string' ? value : JSON.stringify(value) })); }
  events() { return this.sent.filter(value => typeof value === 'string').map(value => JSON.parse(value)); }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
process.env.ASR_REALTIME_API_KEY = 'synthetic-test-key';
process.env.ASR_REALTIME_BASE_URL = 'wss://speech.example/api-ws/v1/realtime';
process.env.ASR_REALTIME_MODEL = 'qwen3-asr-flash-realtime';

const client = new Socket(), provider = new Socket();
let connection;
attachRealtimeRelay(client, async (url, key) => { connection = { url, key }; return provider; });
client.receive({ type: 'init' });
await tick();
assert.equal(new URL(connection.url).searchParams.get('model'), 'qwen3-asr-flash-realtime');
assert.equal(connection.key, 'synthetic-test-key');
assert.equal(client.events()[0].type, 'interview_pig.relay_ready');
provider.receive({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'synthetic transcription' });
assert.equal(client.events().at(-1).transcript, 'synthetic transcription');
client.receive({ type: 'event', event: { type: 'session.update', session: { input_audio_format: 'pcm16' } } });
assert.equal(provider.events().at(-1).type, 'session.update');
client.receive({ type: 'ping' });
assert.equal(client.events().at(-1).type, 'interview_pig.pong');
client.close();
assert.equal(provider.readyState, 3);

const taskClient = new Socket(), taskProvider = new Socket();
attachRealtimeRelay(taskClient, async (url, key) => {
  assert.equal(url, 'wss://speech.example/api-ws/v1/inference');
  assert.equal(key, 'temporary-override-key');
  return taskProvider;
});
taskClient.receive({ type: 'init', connection: { mode: 'realtime', baseUrl: 'wss://speech.example/api-ws/v1/inference', apiKey: 'temporary-override-key', model: 'paraformer-realtime-v2' } });
await tick();
assert.equal(process.env.ASR_REALTIME_API_KEY, 'synthetic-test-key', 'temporary overrides do not replace project secrets');
assert.equal(taskClient.events().at(-1).type, 'session.created');
taskClient.receive({ type: 'event', event: { type: 'session.update' } });
assert.equal(taskProvider.events().at(-1).header.action, 'run-task');
taskProvider.receive({ header: { event: 'task-started' }, payload: {} });
taskClient.receive({ type: 'event', event: { type: 'input_audio_buffer.append', audio: 'AAEC' } });
assert.deepEqual(Array.from(taskProvider.sent.at(-1)), [0, 1, 2]);
taskProvider.receive({ header: { event: 'result-generated', task_id: 'test-task' }, payload: { output: { sentence: { text: 'test words', sentence_end: true, begin_time: 0, end_time: 100 } } } });
assert.equal(taskClient.events().at(-1).transcript, 'test words');
taskClient.receive({ type: 'event', event: { type: 'session.finish' } });
assert.equal(taskProvider.events().at(-1).header.action, 'finish-task');
taskClient.close();

const earlyClient = new Socket(), lateProvider = new Socket();
let resolveProvider;
attachRealtimeRelay(earlyClient, () => new Promise(resolve => { resolveProvider = resolve; }));
earlyClient.receive({ type: 'init' });
earlyClient.close();
resolveProvider(lateProvider);
await tick();
assert.equal(lateProvider.readyState, 3, 'provider opened after client cancellation is closed');
assert.equal(earlyClient.sent.length, 0);

const invalidClient = new Socket();
attachRealtimeRelay(invalidClient, async () => { throw Error('must not connect'); });
invalidClient.receive('x'.repeat(96001));
assert.equal(invalidClient.events()[0].type, 'interview_pig.relay_error');
assert.equal(invalidClient.readyState, 3);
console.log('PASS: realtime and task protocols, default and temporary credentials, transcript/event relay, heartbeat, PCM decoding, finish, cancellation race and malformed payload rejection.');
