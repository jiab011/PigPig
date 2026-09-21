import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const deployment = JSON.parse(await readFile(path.join(root, 'cloudflare.deploy.json'), 'utf8'));
const configPath = path.join(root, 'dist', 'server', 'wrangler.json');
const config = JSON.parse(await readFile(configPath, 'utf8'));

if (!/^[a-z0-9-]{1,63}$/.test(deployment.workerName)) throw new Error('Invalid Cloudflare Worker name.');
if (!/^[0-9a-f-]{36}$/i.test(deployment.databaseId)) throw new Error('Invalid Cloudflare D1 database ID.');

config.name = deployment.workerName;
config.topLevelName = deployment.workerName;
config.d1_databases = [{
  binding: 'DB',
  database_name: deployment.databaseName,
  database_id: deployment.databaseId,
  migrations_dir: '../../migrations',
}];
delete config.migrations_dir;

await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Prepared ${deployment.workerName} for Cloudflare deployment.`);
