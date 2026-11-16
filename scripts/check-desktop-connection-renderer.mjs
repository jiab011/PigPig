import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';

const temporary = process.env.PIGPIG_CHECK_PROFILE || mkdtempSync(join(tmpdir(), 'pig-local-connection-'));
app.setPath('userData', temporary);
const timeout = setTimeout(() => app.exit(2), 20000);
app.on('will-quit', () => { clearTimeout(timeout); rmSync(temporary, { recursive: true, force: true }); });
async function run() {
  let window;
  try {
    await app.whenReady();
    let saved = null;
    ipcMain.handle('pig:connection:read', () => ({ origin: 'https://example.com', mode: 'auto' }));
    ipcMain.handle('pig:connection:test', (_event, origin) => {
      assert.equal(origin, 'https://example.com');
      return { direct: { reachable: false, ok: false, message: '直连超时' }, system: { reachable: true, ok: true, message: '系统代理可访问' } };
    });
    ipcMain.handle('pig:connection:save', (_event, value) => { saved = value; return { ok: true }; });
    window = new BrowserWindow({ show: false, webPreferences: {
      preload: fileURLToPath(new URL('../desktop/preload.cjs', import.meta.url)), contextIsolation: true, sandbox: true, nodeIntegration: false,
      additionalArguments: ['--pigpig-connection'], backgroundThrottling: false,
    } });
    const errors = [], requests = [];
    window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
    window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => { requests.push(details.url); callback({ cancel: true }); });
    await window.loadFile(fileURLToPath(new URL('../desktop/ui/connection.html', import.meta.url)));
    const evaluate = code => window.webContents.executeJavaScript(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve((() => { ${code} })()))))`);
    await window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{
      const deadline=Date.now()+3000;
      function ready(){if(document.querySelector('input')?.value==='https://example.com'&&!document.querySelector('button')?.disabled)return resolve(true);
        if(Date.now()>deadline)return reject(new Error('Connection settings did not receive the saved configuration'));
        requestAnimationFrame(ready);}
      ready();
    })`);
    const initial = await evaluate("return { text: document.body.innerText, origin: document.querySelector('input')?.value, disabled: document.querySelector('button')?.disabled, overlayBridge: typeof window.pigOverlay, connectionBridge: typeof window.pigConnection };");
    assert.deepEqual(errors, []); assert.match(initial.text, /服务连接/); assert.equal(initial.origin, 'https://example.com'); assert.equal(initial.disabled, false);
    assert.equal(initial.overlayBridge, 'undefined'); assert.equal(initial.connectionBridge, 'object');
    await evaluate("document.querySelector('button').click(); return true");
    assert.match(await evaluate("return document.body.innerText"), /直连超时/);
    assert.match(await evaluate("return document.body.innerText"), /系统代理可访问/);
    await evaluate("document.querySelector('button.primary').click(); return true");
    await evaluate('return true');
    assert.deepEqual(saved, { origin: 'https://example.com', mode: 'auto' });
    assert.deepEqual(requests, []);
    console.log('PASS: local connection renderer, shared React runtime, isolated bridge, diagnostic result, save IPC, and no renderer network access.');
    if (process.platform === 'win32') app.exit(0);
    else { window.destroy(); app.quit(); }
  } catch (error) { console.error(error); window?.destroy(); app.exit(1); }
}
void run();
