// Run after selfhost:build. Uses private, disposable SQLite files only.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { openDatabase } from '../selfhost/database.mjs';

const temporary = await mkdtemp(join(tmpdir(), 'pigpig-selfhost-check-'));
const root = resolve(import.meta.dirname, '..');
// Copy outside the checkout so missing runtime packages cannot accidentally
// resolve from the developer's ancestor node_modules directory.
const runtime = join(temporary, 'runtime');
let child;
try {
  await cp(resolve(root, 'dist/standalone'), runtime, { recursive: true });
  const db = openDatabase(join(temporary, 'adapter.sqlite'));
  db.exec('CREATE TABLE test (id INTEGER PRIMARY KEY, value TEXT UNIQUE)');
  await db.prepare('INSERT INTO test VALUES (?,?)').bind(1, 'first').run();
  await assert.rejects(db.batch([
    db.prepare('INSERT INTO test VALUES (?,?)').bind(2, 'second'),
    db.prepare('INSERT INTO test VALUES (?,?)').bind(3, 'first'),
  ]));
  assert.equal((await db.prepare('SELECT count(*) AS n FROM test').first()).n, 1);
  await db.batch([
    db.prepare('UPDATE test SET value=? WHERE id=?').bind('updated', 1),
    db.prepare('INSERT INTO test VALUES (?,?)').bind(2, 'second'),
  ]);
  assert.equal((await db.prepare('SELECT * FROM test').all()).results.length, 2);
  db.close();

  child = spawn(process.execPath, ['selfhost/server.mjs'], {
    cwd: runtime,
    // Deliberately omit inherited API keys and dotenv files.
    env: {
      PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE || '',
      PIGPIG_ORIGIN: 'http://127.0.0.1:18789', PORT: '18789',
      PIGPIG_DATABASE_PATH: join(temporary, 'app.sqlite'),
      PIGPIG_MIGRATIONS_DIR: join(runtime, 'migrations'),
      ADMIN_USERNAME: 'test-admin', ADMIN_PASSWORD: 'test-password-long-enough',
    }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  const base = 'http://127.0.0.1:18789';
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(log);
    try { if ((await fetch(base + '/api/auth')).status === 401) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, log);
  const login = await fetch(base + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password-long-enough' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const wsUrl = base.replace('http:', 'ws:') + '/api/asr/realtime';
  async function rejected(origin, withCookie) {
    return new Promise((resolve, reject) => {
      const client = new WebSocket(wsUrl, { headers: { Origin: origin, ...(withCookie ? { Cookie: cookie } : {}) } });
      client.on('error', () => {});
      client.once('open', () => { client.terminate(); reject(new Error('Unauthorized upgrade accepted')); });
      client.once('unexpected-response', (_request, response) => {
        response.resume(); client.terminate(); resolve(response.statusCode);
      });
    });
  }
  assert.equal(await rejected('https://untrusted.invalid', true), 403);
  assert.equal(await rejected(base, false), 401);
  const client = new WebSocket(wsUrl, { headers: { Origin: base, Cookie: cookie } });
  await once(client, 'open');
  const message = once(client, 'message');
  client.send(JSON.stringify({ type: 'init' }));
  const [bytes] = await message;
  const event = JSON.parse(bytes.toString());
  assert.equal(event.type, 'interview_pig.relay_error');
  assert.equal(event.retryable, false);
  assert.match(event.message, /API Key/);
  client.terminate();
  const config = await (await fetch(base + '/api/configuration', { headers: { Cookie: cookie } })).json();
  assert.ok(!JSON.stringify(config).includes('apiKey'));
  assert.ok((await readFile(join(runtime, 'BUILD.json'), 'utf8')).includes('SQLite'));
  console.log('PASS: SQLite bindings and transactional rollback, isolated runtime startup, login, WebSocket origin/auth checks, authenticated upgrade, missing-key handling and no credential exposure.');
} finally {
  if (child && child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  await rm(temporary, { recursive: true, force: true });
}
