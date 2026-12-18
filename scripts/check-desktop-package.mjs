// Inspect the actual distributable, independently of the build configuration.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultServiceOrigin } from '../desktop/connection-settings.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = resolve(process.argv[2]);
const platform = process.argv[3];
assert.equal(platform, 'win32');
const desktopRequire = createRequire(new URL('../desktop/package.json', import.meta.url));
const asar = await import(pathToFileURL(desktopRequire.resolve('@electron/asar')).href);
const archive = join(directory, 'resources/app.asar');
const files = asar.listPackage(archive).map(file => file.replace(/^[/\\]/, '').replaceAll('\\', '/'));
const allowed = new Set([
  'main.mjs', 'package.json', 'preload.cjs', 'input-controls.mjs', 'windows-input.mjs', 'connection-settings.mjs',
  'ui', 'ui/overlay.html', 'ui/overlay.js', 'ui/overlay.css',
  'ui/connection.html', 'ui/connection.js', 'ui/connection.css',
  'native', 'native/windows-input.exe',
]);
for (const file of files) {
  assert.ok(allowed.has(file), 'Unexpected packaged file: ' + file);
}
for (const file of allowed) assert.ok(files.includes(file), 'Missing packaged file: ' + file);
for (const file of ['main.mjs', 'preload.cjs', 'input-controls.mjs', 'windows-input.mjs', 'connection-settings.mjs']) {
  assert.equal(asar.extractFile(archive, file).toString(), readFileSync(join(root, 'desktop', file), 'utf8'));
}
const unpackedHelper = readFileSync(join(directory, 'resources/app.asar.unpacked/native/windows-input.exe'));
assert.equal(unpackedHelper.toString('ascii', 0, 2), 'MZ', 'windows-input.exe must be unpacked as a PE executable');
const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString());
assert.equal(manifest.productName, 'PigPig');
assert.equal(manifest.version, JSON.parse(readFileSync(join(root, 'desktop/package.json'))).version);
assert.equal(defaultServiceOrigin, 'https://39.106.168.163');
const executable = readFileSync(join(directory, 'PigPig.exe'));
assert.equal(executable.toString('ascii', 0, 2), 'MZ');
const pe = executable.readUInt32LE(0x3c);
assert.equal(executable.toString('ascii', pe, pe + 4), 'PE\0\0');
assert.equal(executable.readUInt16LE(pe + 4), 0x8664, 'The Windows executable must be x64');
assert.equal(executable.readUInt16LE(pe + 24), 0x20b, 'The executable must use PE32+');
console.log('PASS: real x64 PE executable, complete allowlisted runtime, exact source match, no private state files, and independent HTTPS server default.');
