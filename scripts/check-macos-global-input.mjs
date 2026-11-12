import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { OverlayInputControls } from '../desktop/input-controls.mjs';

// Manual native-input check with an isolated profile and synthetic answer.
// Open the printed loopback URL in Chrome, press Command+Option+K, scroll
// the Chrome page, then click Complete. No AI, audio, interview data, or
// ordinary keystrokes are sent to a service or saved by this fixture.
const directory = mkdtempSync(join(tmpdir(), 'pig-global-input-'));
app.setPath('userData', directory);
app.setName('PigPig Global Input Check');
let window, controls, server, answers = 0, scrollEvents = 0;
const snapshot = {
  sessionId:'global-input-fixture',latestQuestion:'全局控制测试：保持浏览器在前台，按 ⌘⌥K 并滚动浏览器页面。',pendingQuestion:'',busy:false,notice:'',fontSize:'标准',
  protectedFromCapture:false,captureProtectionAvailable:false,
  answer:{id:'fixture',question:'',text:'### 简要回答\n只使用本机测试内容。\n\n### 详细回答\n'+Array.from({length:90},(_,i)=>'测试回答第 '+(i+1)+' 行，用于检查悬浮窗滚动。').join('\n\n')},
};
const timeout = setTimeout(()=>app.exit(2),5*60_000);
app.on('will-quit',()=>{clearTimeout(timeout);controls?.dispose();server?.close();rmSync(directory,{recursive:true,force:true});});
const page = `<!doctype html><meta charset="utf-8"><title>PigPig 全局控制检查</title>
<style>body{font:20px system-ui;max-width:780px;margin:80px 40px;background:#fafafa;color:#15233b}#badge{position:fixed;top:0;left:0;right:0;background:#15233b;color:#ffe17a;padding:16px}button{position:fixed;left:40px;bottom:20px;font:inherit;padding:12px}#result{position:fixed;left:40px;bottom:75px;background:#fafafa}</style>
<div id="badge">浏览器滚动位置：0</div><h1>PigPig 全局控制检查</h1><p>保持此页在前台，按 ⌘⌥K，然后滚动此页。</p>
<button id="finish">完成检查</button><pre id="result"></pre>
<script>for(let i=1;i<=100;i++){let p=document.createElement('p');p.textContent='浏览器对照内容第 '+i+' 行。鼠标在这里滚动时，两个窗口应一起滚动。';document.body.append(p);}
addEventListener('scroll',()=>{document.querySelector('#badge').textContent='浏览器滚动位置：'+Math.round(scrollY);});
document.querySelector('#finish').onclick=async()=>{const r=await fetch('/finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({browserScroll:scrollY})});const value=await r.json();document.querySelector('#result').textContent=value.message;};</script>`;
async function run(){
  await app.whenReady();
  const area=screen.getPrimaryDisplay().workArea;
  window=new BrowserWindow({title:'PigPig 全局控制测试',x:area.x+area.width-480,y:area.y+100,width:460,height:490,alwaysOnTop:true,frame:false,show:false,
    webPreferences:{preload:fileURLToPath(new URL('../desktop/preload.cjs',import.meta.url)),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,additionalArguments:['--pigpig-overlay']}});
  const publish=()=>{if(window&&!window.isDestroyed())window.webContents.send('pig:overlay:state',{...snapshot,inputControls:controls?.state});};
  controls=new OverlayInputControls({directory,onChange:publish,onAnswer:()=>{answers++;snapshot.notice='全局快答已触发 '+answers+' 次';publish();},onScroll:delta=>{scrollEvents++;window.webContents.send('pig:overlay:scroll',delta);}});
  ipcMain.on('pig:overlay:ready',()=>{controls.setActive(true,window.getBounds());publish();window.showInactive();});
  const ready=once(ipcMain,'pig:overlay:ready');
  await window.loadFile(fileURLToPath(new URL('../desktop/ui/overlay.html',import.meta.url)));
  await ready;
  assert.equal(controls.state.permission,true,'This manual test requires existing Input Monitoring access; no permission prompt was requested.');
  server=createServer(async(request,response)=>{
    if(request.method==='GET'&&request.url==='/'){response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});response.end(page);return;}
    const send=(code,value)=>{response.writeHead(code,{'Content-Type':'application/json'});response.end(JSON.stringify(value));};
    if(request.method!=='POST'||request.url!=='/finish'||request.headers.origin!=='http://'+request.headers.host)return send(403,{message:'Local test only'});
    try{
      let body='';for await(const chunk of request){body+=chunk;if(body.length>1000)throw Error('Payload too large');}
      const value=JSON.parse(body);
      const overlayScroll=await window.webContents.executeJavaScript("document.querySelector('.desktop-overlay-body').scrollTop");
      const result={answers,scrollEvents,overlayScroll,browserScroll:value.browserScroll,running:controls.state.running};
      console.log(JSON.stringify(result));
      assert.ok(result.answers>0,'没有收到全局快答，请按 ⌘⌥K 后重试。');
      assert.ok(result.overlayScroll>0,'悬浮窗尚未滚动。');assert.ok(result.browserScroll>0,'浏览器尚未滚动。');assert.equal(result.running,true);
      console.log('PASS: native global quick-answer and passive wheel scroll both the local overlay and the foreground browser.');
      send(200,{message:'通过：全局快答已触发，浏览器和悬浮窗均已滚动。'});
      controls.setActive(false);setTimeout(()=>{window.destroy();app.quit();},600);
    }catch(error){send(400,{message:error.message});}
  });
  server.listen(0,'127.0.0.1',()=>console.log('OPEN http://127.0.0.1:'+server.address().port+'/'));
}
void run().catch(error=>{console.error(error);app.exit(1);});
