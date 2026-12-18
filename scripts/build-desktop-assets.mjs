import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const headerVersion = '24.22.1'; // Node-API 8 is ABI-stable across the supported Electron runtime.

export async function buildDesktopAssets(platform = process.platform, arch = process.arch) {
  const ui = join(root, 'desktop/ui');
  await mkdir(ui, { recursive: true });
  await build({
    absWorkingDir: root, entryPoints: { overlay: 'desktop/renderer/overlay-entry.tsx', connection: 'desktop/renderer/connection-entry.tsx' }, outdir: ui,
    bundle: true, minify: true, platform: 'browser', target: 'chrome140', jsx: 'automatic',
    // Forge's nested tooling can contain a different React copy. Renderers
    // and React DOM must share the application's React hook dispatcher.
    alias: { react: join(root, 'node_modules/react'), 'react-dom': join(root, 'node_modules/react-dom') },
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning',
  });
  await writeFile(join(ui, 'overlay.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>PigPig · 悬浮窗</title><link rel="stylesheet" href="overlay.css"></head><body><div id="root"></div><script src="overlay.js" defer></script></body></html>`);
  await writeFile(join(ui, 'connection.html'), (await readFile(join(ui, 'overlay.html'), 'utf8')).replaceAll('overlay.css', 'connection.css').replaceAll('overlay.js', 'connection.js').replace('PigPig · 悬浮窗', 'PigPig · 连接设置'));
  if (platform === 'win32') {
    const winRoot = process.env.SystemRoot || 'C:\\Windows';
    const candidates = [
      join(winRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
      join(winRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
    ];
    let compiler = '';
    for (const candidate of candidates) {
      try { await access(candidate); compiler = candidate; break; } catch {}
    }
    if (!compiler) throw new Error('Unable to locate .NET Framework csc.exe to build desktop/native/windows-input.exe');
    const output = join(root, 'desktop/native/windows-input.exe');
    await execute(compiler, [
      '/nologo', '/optimize+', '/target:exe', `/platform:${arch === 'x64' ? 'x64' : 'anycpu'}`,
      `/out:${output}`, join(root, 'desktop/native/windows-input.cs'),
    ], { timeout: 120000 });
    return;
  }
  if (platform !== 'darwin') return;
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Unsupported native macOS architecture');
  const cache = join(root, '.codex/tooling/node-headers');
  const include = join(cache, 'node-v' + headerVersion, 'include/node');
  try { await access(join(include, 'node_api.h')); }
  catch {
    await mkdir(cache, { recursive: true });
    const filename = 'node-v' + headerVersion + '-headers.tar.gz';
    const archive = join(cache, filename), sums = join(cache, 'SHASUMS256.txt');
    const proxy = [];
    // curl on macOS does not automatically read its system proxy preferences.
    try {
      const settings = (await execute('/usr/sbin/scutil', ['--proxy'])).stdout;
      const host = settings.match(/HTTPSProxy : ([^\s]+)/)?.[1], port = settings.match(/HTTPSPort : (\d+)/)?.[1];
      if (/HTTPSEnable : 1/.test(settings) && host && port) proxy.push('--proxy', 'http://' + host + ':' + port);
    } catch {}
    for (const [name, destination] of [[filename, archive], ['SHASUMS256.txt', sums]]) {
      await execute('/usr/bin/curl', [...proxy, '-fLsS', '--retry', '2', '--max-time', '90', '-o', destination, 'https://nodejs.org/download/release/v' + headerVersion + '/' + name], { timeout: 200000 });
    }
    const expected = (await readFile(sums, 'utf8')).split('\n').find(line => line.trim().endsWith(filename))?.split(/\s+/)[0];
    if (!expected || createHash('sha256').update(await readFile(archive)).digest('hex') !== expected) throw new Error('Official Node headers checksum mismatch');
    await execute('/usr/bin/tar', ['-xzf', archive, '-C', cache]);
  }
  const output = join(root, 'desktop/native/mac-input.node');
  await execute('/usr/bin/xcrun', ['clang++', '-std=c++20', '-fobjc-arc', '-bundle', '-undefined', 'dynamic_lookup',
    '-mmacosx-version-min=14.2', '-arch', arch === 'x64' ? 'x86_64' : 'arm64', '-DNAPI_VERSION=8', '-I', include,
    '-framework', 'AppKit', '-framework', 'ApplicationServices', join(root, 'desktop/native/mac-input.mm'), '-o', output], { timeout: 120000 });
  await execute('/usr/bin/codesign', ['--force', '--sign', '-', output]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await buildDesktopAssets(process.argv[2] || process.platform, process.argv[3] || process.arch);
  console.log('PASS: local overlay bundle and native global controls prepared.');
}
