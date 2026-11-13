import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase } from './database.mjs';

const databaseKey = Symbol.for('pigpig.selfhost.database');
function database() {
  if (!globalThis[databaseKey]) {
    const filename = process.env.PIGPIG_DATABASE_PATH;
    if (!filename) throw new Error('PIGPIG_DATABASE_PATH must point to the private persistent database.');
    const db = openDatabase(filename);
    db.exec(readFileSync(resolve(process.env.PIGPIG_MIGRATIONS_DIR || 'migrations', '0001_initial.sql'), 'utf8'));
    globalThis[databaseKey] = db;
  }
  return globalThis[databaseKey];
}

const names = new Set([
  'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL',
  'ASR_API_KEY', 'ASR_BASE_URL', 'ASR_MODEL', 'ASR_REALTIME_API_KEY',
  'ASR_REALTIME_BASE_URL', 'ASR_REALTIME_MODEL',
]);
// Read secrets only at runtime, never from a build-time dotenv snapshot.
export const env = new Proxy({}, {
  get(_target, name) {
    if (name === 'DB') return database();
    return names.has(name) ? process.env[name] : undefined;
  },
});
