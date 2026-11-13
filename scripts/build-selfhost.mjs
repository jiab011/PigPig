import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const result = spawnSync(process.execPath, ['node_modules/vinext/dist/cli.js', 'build', '--precompress'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, PIGPIG_RUNTIME: 'node' },
});
if (result.status !== 0) process.exit(result.status || 1);
const standalone = resolve(root, 'dist/standalone');
await mkdir(resolve(standalone, 'selfhost'), { recursive: true });
await cp(resolve(root, 'selfhost/server.mjs'), resolve(standalone, 'selfhost/server.mjs'));
await cp(resolve(root, 'migrations'), resolve(standalone, 'migrations'), { recursive: true });
// ws is only used by this entry, so it is outside vinext's route dependency trace.
await cp(resolve(root, 'node_modules/ws'), resolve(standalone, 'node_modules/ws'), { recursive: true });
await build({
  entryPoints: [resolve(root, 'selfhost/application.ts')],
  outfile: resolve(standalone, 'selfhost/application.mjs'), bundle: true,
  // Include the upgrade handler's dependencies too: they are outside the
  // framework's route trace and must not resolve from the source checkout.
  platform: 'node', target: 'node24', format: 'esm',
  alias: { 'cloudflare:workers': resolve(root, 'selfhost/bindings.mjs') },
});
const manifest = { name: 'pigpig-selfhost', private: true, type: 'module', engines: { node: '>=24' }, scripts: { start: 'node selfhost/server.mjs' } };
await writeFile(resolve(standalone, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
// Avoid shipping a misleading default entry without the realtime upgrade path.
await writeFile(resolve(standalone, 'server.js'), "import './selfhost/server.mjs';\n");
await writeFile(resolve(standalone, 'BUILD.json'), JSON.stringify({
  runtime: 'node', sourceVersion: JSON.parse(await readFile(resolve(root, 'desktop/package.json'))).version,
  database: 'SQLite', buildTime: new Date().toISOString(),
}, null, 2) + '\n');
console.log('Portable runtime ready: dist/standalone (no environment files or database included).');
