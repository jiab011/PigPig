// Each real Electron check gets an isolated profile and a bounded lifetime.
// Clean profiles from Node after Electron exits: Windows can retain file locks
// while the browser's will-quit event is still running.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

assert.equal(process.platform, 'win32', 'Run these checks on Windows');
const desktopRequire = createRequire(new URL('../desktop/package.json', import.meta.url));
const electron = desktopRequire('electron');
const temporary = mkdtempSync(join(tmpdir(), 'pig-windows-renderers-'));
try {
  for (const name of ['check-desktop-preload.mjs', 'check-desktop-connection-renderer.mjs', 'check-desktop-overlay-renderer.mjs']) {
    const profile = mkdtempSync(join(temporary, 'profile-'));
    const env = { ...process.env, PIGPIG_CHECK_PROFILE: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = spawnSync(electron, [fileURLToPath(new URL(name, import.meta.url))], {
      env, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024,
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    assert.ifError(result.error);
    assert.equal(result.status, 0, name + ' failed or did not exit');
    assert.match(result.stdout, /PASS:/, name + ' exited before completing its assertions');
  }
  console.log('PASS: all real Windows Electron renderer checks completed and exited.');
} finally {
  rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
