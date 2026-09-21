import { database, HttpError, initialAdminConfiguration } from './server';

const COOKIE = 'pig_session';
const LIFETIME = 7 * 24 * 60 * 60;
type Account = { username: string; salt: string; hash: string; version: number; changed: number };
let initialized: Promise<void> | undefined;
const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
async function digest(value: string) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))); }
async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
}
function equal(a: string, b: string) { let diff = a.length ^ b.length; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return diff === 0; }
async function initialize() {
  const db = database();
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS pig_account (id INTEGER PRIMARY KEY CHECK(id = 1), username TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, changed INTEGER NOT NULL DEFAULT 0)'),
    db.prepare('CREATE TABLE IF NOT EXISTS pig_sessions (token TEXT PRIMARY KEY, version INTEGER NOT NULL, expires INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS pig_login_attempts (id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL)'),
  ]);
  if (!await db.prepare('SELECT id FROM pig_account WHERE id = 1').first()) {
    const initial = initialAdminConfiguration();
    const salt = random();
    await db.prepare('INSERT OR IGNORE INTO pig_account (id, username, salt, hash) VALUES (1, ?, ?, ?)').bind(initial.username.slice(0, 64), salt, await passwordHash(initial.password, salt)).run();
  }
}
async function account() {
  initialized ??= initialize().catch(error => { initialized = undefined; throw error; });
  await initialized;
  return (await database().prepare('SELECT username, salt, hash, version, changed FROM pig_account WHERE id = 1').first<Account>())!;
}
function token(request: Request) { return request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || ''; }
export function sessionCookie(request: Request, value: string, maxAge = LIFETIME) {
  return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
export async function authenticatedAccount(request: Request) {
  const value = token(request);
  if (!/^[a-f0-9]{64}$/.test(value)) throw new HttpError('请先登录后再使用工作空间。', 401);
  const user = await account();
  const session = await database().prepare('SELECT version FROM pig_sessions WHERE token = ? AND expires > ?').bind(await digest(value), Date.now()).first<{ version: number }>();
  if (!session || session.version !== user.version) throw new HttpError('登录已过期，请重新登录。', 401);
  return user;
}
export async function requireIdentity(request: Request) {
  await authenticatedAccount(request);
  // Keep the original local workspace stable when the account is renamed.
  return 'local-owner';
}
export async function login(request: Request, username: string, password: string) {
  const user = await account();
  const db = database();
  const now = Date.now();
  const ip = await digest(request.headers.get('cf-connecting-ip') || 'local');
  await db.batch([
    db.prepare('DELETE FROM pig_login_attempts WHERE expires <= ?').bind(now),
    db.prepare('DELETE FROM pig_sessions WHERE expires <= ?').bind(now),
    db.prepare('INSERT INTO pig_login_attempts (id, attempts, expires) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET attempts = attempts + 1').bind(ip, now + 600000),
  ]);
  const attempt = await db.prepare('SELECT attempts FROM pig_login_attempts WHERE id = ?').bind(ip).first<{ attempts: number }>();
  if ((attempt?.attempts || 0) > 10) throw new HttpError('登录尝试过多，请在 10 分钟后重试。', 429);
  const hash = await passwordHash(password, user.salt);
  if (!equal(hash, user.hash) || username !== user.username) throw new HttpError('用户名或密码不正确。', 401);
  const value = random();
  await db.batch([
    db.prepare('DELETE FROM pig_login_attempts WHERE id = ?').bind(ip),
    db.prepare('INSERT INTO pig_sessions (token, version, expires) VALUES (?, ?, ?)').bind(await digest(value), user.version, now + LIFETIME * 1000),
  ]);
  return { value, username: user.username, passwordChanged: !!user.changed };
}
export async function logout(request: Request) {
  if (token(request)) { await account(); await database().prepare('DELETE FROM pig_sessions WHERE token = ?').bind(await digest(token(request))).run(); }
}
export async function changeAccount(request: Request, username: string, currentPassword: string, newPassword: string) {
  const user = await authenticatedAccount(request);
  if (!equal(await passwordHash(currentPassword, user.salt), user.hash)) throw new HttpError('当前密码不正确。');
  const salt = random();
  const result = await database().prepare('UPDATE pig_account SET username = ?, salt = ?, hash = ?, version = version + 1, changed = 1 WHERE id = 1 AND version = ?').bind(username, salt, await passwordHash(newPassword, salt), user.version).run();
  if (!result.meta.changes) throw new HttpError('账号已更新，请重新登录。', 409);
  await database().prepare('DELETE FROM pig_sessions WHERE version <= ?').bind(user.version).run();
}
