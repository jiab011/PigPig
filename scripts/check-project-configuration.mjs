import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const env = {};
globalThis.__projectConfigEnv = env;
const bundled = await build({
  stdin: { resolveDir: root, loader: 'ts', contents: `export { GET } from './app/api/configuration/route'; export { useProjectConfiguration } from './hooks/use-project-configuration';` },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  plugins: [{ name: 'isolated-configuration', setup(plugin) {
    plugin.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'env', namespace: 'configuration-harness' }));
    plugin.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'configuration-harness' }));
    plugin.onResolve({ filter: /^\.\/auth$/ }, args => args.importer.replaceAll('\\', '/').endsWith('/lib/server.ts') ? { path: 'auth', namespace: 'configuration-harness' } : null);
    plugin.onLoad({ filter: /.*/, namespace: 'configuration-harness' }, args => ({ resolveDir: root, contents: args.path === 'env'
      ? 'export const env=globalThis.__projectConfigEnv;'
      : args.path === 'react' ? 'export const useRef=(...a)=>globalThis.__projectHooks.useRef(...a); export const useState=(...a)=>globalThis.__projectHooks.useState(...a); export const useEffect=(...a)=>globalThis.__projectHooks.useEffect(...a);'
        : `import { HttpError } from '@/lib/server'; export async function requireIdentity(request){if(request.headers.get('Cookie')!=='fixture-session')throw new HttpError('请先登录',401);return 'fixture-owner';}` }));
  } }],
});
const loaded = { exports: {} };
new Function('module', 'exports', 'require', bundled.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const { GET, useProjectConfiguration } = loaded.exports;
function ConfigurationProbe({ active }) { return useProjectConfiguration(active); }
const keys = ['AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'ASR_API_KEY', 'ASR_BASE_URL', 'ASR_MODEL', 'ASR_REALTIME_API_KEY', 'ASR_REALTIME_BASE_URL', 'ASR_REALTIME_MODEL'];
const processValues = Object.fromEntries(keys.map(key => [key, process.env[key]]));
for (const key of keys) delete process.env[key];
const resetEnv = values => { for (const key of Object.keys(env)) delete env[key]; Object.assign(env, values); };
const request = () => GET(new Request('https://fixture.example/api/configuration', { headers: { Cookie: 'fixture-session' } }));
const original = { fetch, setTimeout, clearTimeout, setInterval, clearInterval, now: Date.now };
const globals = Object.fromEntries(['window', 'document', '__projectHooks'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
let now = 1000;
let id = 1;
const timers = new Map();
const allHarnesses = [];

try {
  resetEnv({ AI_API_KEY: 'fixture-ai', AI_BASE_URL: 'https://ai.example/v1', AI_MODEL: 'model-one', ASR_API_KEY: 'fixture-asr', ASR_BASE_URL: 'wss://asr.example/inference', ASR_MODEL: 'qwen-audio-3.1-asr-flash-streaming', ADMIN_PASSWORD: 'unrelated-admin-password', CLOUDFLARE_API_TOKEN: 'unrelated-deployment-token' });
  const rejected = await GET(new Request('https://fixture.example/api/configuration'));
  assert.equal(rejected.status, 401);
  assert.equal((await rejected.text()).includes('fixture-'), false, 'configuration is never exposed before login');
  const response = await request();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /private.*no-store/);
  assert.equal(response.headers.get('Vary'), 'Cookie');
  let snapshot = await response.json();
  assert.equal(snapshot.defaults.ai.apiKey, undefined);
  assert.equal(snapshot.defaults.asr.apiKey, undefined);
  assert.equal(JSON.stringify(snapshot).includes('fixture-ai'), false, 'project keys are never returned, even after login');
  assert.equal(JSON.stringify(snapshot).includes('fixture-asr'), false);
  assert.equal(snapshot.defaults.asr.model, 'qwen-audio-3.1-asr-flash-streaming');
  assert.equal(snapshot.asrMode, 'realtime');
  assert.equal(JSON.stringify(snapshot).includes('unrelated'), false, 'only AI/ASR values belong in this endpoint');
  Object.assign(env, { ASR_REALTIME_API_KEY: 'explicit-realtime-key', ASR_REALTIME_BASE_URL: 'wss://explicit.example/inference', ASR_REALTIME_MODEL: 'explicit-realtime-model' });
  snapshot = await (await request()).json();
  assert.equal(JSON.stringify(snapshot).includes('explicit-realtime-key'), false);
  assert.equal(snapshot.defaults.asr.model, 'explicit-realtime-model');
  resetEnv({ AI_API_KEY: 'fixture-ai', AI_BASE_URL: 'https://ai.example/v1', AI_MODEL: 'model-one', ASR_API_KEY: 'file-key', ASR_BASE_URL: 'https://file.example/v1', ASR_MODEL: 'file-model' });
  snapshot = await (await request()).json();
  assert.equal(snapshot.asrMode, 'transcription');
  assert.deepEqual(snapshot.defaults.asr, { baseUrl: 'https://file.example/v1', model: 'file-model' });
  resetEnv({});
  snapshot = await (await request()).json();
  assert.equal(snapshot.aiReady, false);
  assert.equal(snapshot.asrReady, false);
  assert.equal(snapshot.asrMode, null);
  assert.equal(snapshot.defaults.asr, undefined);

  globalThis.setTimeout = (fn, delay = 0) => { const timerId = id++; timers.set(timerId, { fn, at: now + delay }); return timerId; };
  globalThis.setInterval = (fn, delay) => { const timerId = id++; timers.set(timerId, { fn, at: now + delay, interval: delay }); return timerId; };
  globalThis.clearTimeout = globalThis.clearInterval = timerId => timers.delete(timerId);
  Date.now = () => now;
  const browser = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  Object.defineProperty(globalThis, 'window', { value: browser, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
  const tick = milliseconds => {
    const end = now + milliseconds;
    while (true) {
      const next = [...timers].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [timerId, task] = next;
      now = task.at;
      if (task.interval) task.at += task.interval; else timers.delete(timerId);
      task.fn();
    }
    now = end;
  };
  let calls = 0;
  let nextResponse;
  let failure = false;
  let signal;
  let current = { aiReady: true, asrReady: true, asrMode: 'realtime', defaults: { ai: { baseUrl: 'https://ai.example/v1', model: 'one' } } };
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(url, '/api/configuration');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'same-origin');
    signal = options.signal;
    if (nextResponse) return nextResponse;
    if (failure) throw Error('temporary network outage');
    return { ok: true, json: async () => structuredClone(current) };
  };
  const equalDeps = (a, b) => a && b && a.length === b.length && a.every((item, index) => Object.is(item, b[index]));
  class Harness {
    slots = [];
    active = true;
    constructor() { allHarnesses.push(this); this.render(); }
    useRef(value) { const index = this.cursor++; return this.slots[index] ||= { current: value }; }
    useState(initial) { const index = this.cursor++; this.slots[index] ||= { value: typeof initial === 'function' ? initial() : initial }; return [this.slots[index].value, value => { this.slots[index].value = typeof value === 'function' ? value(this.slots[index].value) : value; }]; }
    useEffect(effect, deps) { const index = this.cursor++; const previous = this.slots[index]; if (!previous || !equalDeps(previous.deps, deps)) this.effects.push(() => { previous?.cleanup?.(); this.slots[index] = { deps, cleanup: effect() }; }); }
    render() { this.cursor = 0; this.effects = []; globalThis.__projectHooks = this; this.value = ConfigurationProbe({ active: this.active }); for (const effect of this.effects) effect(); }
    async settle() { for (let step = 0; step < 10; step++) await Promise.resolve(); this.render(); }
    close() { for (const slot of this.slots) slot?.cleanup?.(); }
  }
  const form = new Harness();
  await form.settle();
  assert.equal(calls, 1, 'opening settings immediately reads configuration');
  assert.equal(form.value.configuration.defaults.ai.model, 'one');
  current = { ...current, defaults: { ai: { ...current.defaults.ai, model: 'two' } } };
  tick(60_000); await form.settle();
  assert.equal(calls, 1, 'leaving settings open never starts periodic polling');
  assert.equal(form.value.configuration.defaults.ai.model, 'one');
  document.visibilityState = 'hidden';
  tick(5000); await form.settle();
  assert.equal(calls, 1, 'background tabs do not poll');
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange')); await form.settle();
  browser.dispatchEvent(new Event('focus'));
  browser.dispatchEvent(new Event('online')); await form.settle();
  assert.equal(calls, 1, 'tab, focus and network events do not trigger automatic refreshes');
  form.active = false; form.render();
  form.active = true; form.render(); await form.settle();
  assert.equal(calls, 2, 'reopening settings reads the latest configuration once');
  assert.equal(form.value.configuration.defaults.ai.model, 'two');
  failure = true;
  await form.value.refresh(); await form.settle();
  assert.match(form.value.error, /temporary network outage/);
  assert.equal(form.value.configuration.defaults.ai.model, 'two', 'network failures retain the last known configuration');
  const failedCalls = calls;
  tick(60_000); await form.settle();
  assert.equal(calls, failedCalls, 'failed reads do not start an automatic retry loop');
  failure = false;
  await form.value.refresh(); await form.settle();
  assert.equal(form.value.error, '');
  let resolvePending;
  nextResponse = new Promise(resolve => { resolvePending = resolve; });
  void form.value.refresh(); await form.settle();
  const before = calls;
  tick(5000); browser.dispatchEvent(new Event('focus')); await form.value.refresh(); await form.settle();
  assert.equal(calls, before, 'repeated refresh clicks cannot overlap an in-flight request');
  form.active = false; form.render();
  assert.equal(signal.aborted, true, 'leaving settings aborts its pending request');
  resolvePending({ ok: true, json: async () => ({ ...current, defaults: { ai: { ...current.defaults.ai, model: 'stale-response' } } }) });
  await form.settle();
  assert.equal(form.value.configuration.defaults.ai.model, 'two', 'late responses cannot overwrite the snapshot after leaving');
  const countAfterClose = calls;
  tick(20_000); browser.dispatchEvent(new Event('focus')); await form.settle();
  assert.equal(calls, countAfterClose);
  assert.equal(timers.size, 0, 'request timeouts are cleaned up');
  console.log('PASS: no project key disclosure, effective model precedence, private no-store responses, one read per settings open, no polling or focus refresh, manual retry and request cleanup.');
} finally {
  for (const harness of allHarnesses) harness.close();
  Object.assign(globalThis, { fetch: original.fetch, setTimeout: original.setTimeout, clearTimeout: original.clearTimeout, setInterval: original.setInterval, clearInterval: original.clearInterval });
  Date.now = original.now;
  for (const [key, value] of Object.entries(processValues)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  for (const [key, descriptor] of Object.entries(globals)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  delete globalThis.__projectConfigEnv;
}
