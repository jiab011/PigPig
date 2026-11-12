import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow, screen } from 'electron';

// Manual Chrome check. Open the printed loopback URL and select the entire
// primary display in Chrome's normal picker. No audio, peers, screenshots,
// desktop images, or interview data are stored or transmitted. Canvas reads
// only the synthetic rectangle covered by these three fixture windows.
const temporary = mkdtempSync(join(tmpdir(), 'pig-chrome-capture-'));
app.setPath('userData', temporary);
app.setName('PigPig Chrome Capture Check');
const windows = [];
const results = [];
let target, rectangle, display, server;
const timeout = setTimeout(() => app.exit(2), 10 * 60_000);
app.on('will-quit', () => {
  clearTimeout(timeout); server?.close();
  rmSync(temporary, { recursive: true, force: true });
});

const page = `<!doctype html><meta charset="utf-8"><title>PigPig 浏览器共享检查</title>
<style>body{font:18px system-ui;background:#101521;color:#eef2fa;padding:38px;max-width:820px;margin:auto}button{font:inherit;padding:12px 24px;background:#ffe17a;border:0;border-radius:8px}pre{white-space:pre-wrap;font:16px system-ui}small{color:#adb8cc}</style>
<h1>PigPig · Chrome 整屏共享检查</h1><p>请在共享选择框选择“整个屏幕”中的主屏幕。</p>
<p>此检查只在本机统计三个测试色块；不录音，不连接会议，不上传屏幕。</p>
<button id="start">开始本机共享检查</button><pre id="status">等待开始。</pre><small>完成后共享会自动停止。</small>
<script>
const status = document.querySelector('#status');
async function post(path, value) {
  const r = await fetch(path, { method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value) });
  const body = await r.json(); if(!r.ok) throw Error(body.error); return body;
}
document.querySelector('#start').onclick = async () => {
  let stream;
  document.querySelector('#start').disabled = true;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'monitor',width:{ideal:3840},height:{ideal:2160},frameRate:{ideal:10}},audio:false});
    const settings = stream.getVideoTracks()[0].getSettings();
    if(settings.displaySurface !== 'monitor') throw Error('请选择整个屏幕，而不是窗口或标签页。');
    const video = document.createElement('video'); video.muted = true; video.srcObject = stream; await video.play();
    const canvas = document.createElement('canvas'); canvas.width=324;canvas.height=144;
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    for(const stage of ['baseline','protected','protected-continuous','disabled']) {
      status.textContent += '\\n正在检查：' + stage;
      const rect = await post('/stage',{stage});
      await new Promise(r=>setTimeout(r,800));
      const frames=[];
      for(let i=0;i<3;i++) {
        await new Promise(r=>setTimeout(r,180));
        const rx=video.videoWidth/rect.screenWidth, ry=video.videoHeight/rect.screenHeight;
        ctx.drawImage(video,rect.x*rx,rect.y*ry,324*rx,144*ry,0,0,324,144);
        const pixels=ctx.getImageData(0,0,324,144).data;
        const count={magenta:0,green:0,background:0};
        for(let p=0;p<pixels.length;p+=4){const r=pixels[p],g=pixels[p+1],b=pixels[p+2];
          if(r>210&&g<45&&b>210)count.magenta++;
          if(r<45&&g>210&&b<45)count.green++;
          if(r>15&&r<65&&g>60&&g<110&&b>140&&b<195)count.background++;
        }
        frames.push(count);
      }
      await post('/measure',{stage,frames,settings:{displaySurface:settings.displaySurface,width:settings.width,height:settings.height}});
    }
    stream.getTracks().forEach(t=>t.stop());
    await post('/finish',{});
    status.textContent += '\\n通过：开启保护时测试悬浮窗未出现在 Chrome 整屏共享画面中；普通窗口仍可见。共享已停止。';
  } catch(error) {
    stream?.getTracks().forEach(t=>t.stop());
    status.textContent += '\\n检查未通过：' + error.message + '。共享已停止。';
    await post('/failure',{error:error.message}).catch(()=>{});
    document.querySelector('#start').disabled=false;
  }
};
</script>`;

async function run() {
  await app.whenReady();
  display = screen.getPrimaryDisplay();
  const x = display.workArea.x + 80, y = display.workArea.y + 120;
  rectangle = {x:x-display.bounds.x,y:y-display.bounds.y,screenWidth:display.bounds.width,screenHeight:display.bounds.height};
  async function box(colour, offset, width=144) {
    const win = new BrowserWindow({x:x+offset,y,width,height:144,frame:false,alwaysOnTop:true,skipTaskbar:true,show:false,
      transparent:true,backgroundColor:colour,hasShadow:false,resizable:false,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    windows.push(win); win.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true});
    await win.loadURL('data:text/html,'+encodeURIComponent('<style>html,body{margin:0;width:100%;height:100%;background:'+colour+'}</style>'));
    win.showInactive(); return win;
  }
  const background = await box('#2255aa',0,324); background.setAlwaysOnTop(true,'floating',-1);
  target = await box('#ff00ff',0); await box('#00ff00',180);
  server = createServer(async (request,response) => {
    const json = (code,value) => {response.writeHead(code,{'Content-Type':'application/json'});response.end(JSON.stringify(value));};
    if(request.method==='GET' && request.url==='/') {response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});response.end(page);return;}
    if(request.method!=='POST'||request.headers.origin!=='http://'+request.headers.host||request.headers['content-type']!=='application/json')return json(403,{error:'Local test only'});
    try {
      let body='';for await(const chunk of request){body+=chunk;if(body.length>4096)throw Error('Payload too large');}
      const value=JSON.parse(body);
      if(request.url==='/stage') {
        assert.ok(['baseline','protected','protected-continuous','disabled'].includes(value.stage));
        target.setContentProtection(value.stage.startsWith('protected'));
        return json(200,rectangle);
      }
      if(request.url==='/measure') {
        const visible=['baseline','disabled'].includes(value.stage);
        assert.equal(value.frames.length,3);
        for(const counts of value.frames){
          assert.ok(counts.green>5000,'ordinary control must remain visible');
          if(visible)assert.ok(counts.magenta>5000,'unprotected target must be visible');
          else {assert.equal(counts.magenta,0,'protected target remains visible');assert.ok(counts.background>22000,'must show backdrop, not a black replacement');}
        }
        results.push(value);console.log(JSON.stringify(value));return json(200,{ok:true});
      }
      if(request.url==='/finish') {
        assert.equal(results.length,4);
        writeFileSync(join(process.cwd(),'outputs/pigpig-chrome-capture-results.json'),JSON.stringify({macOS:process.getSystemVersion(),electron:process.versions.electron,results},null,2));
        json(200,{ok:true}); console.log('PASS: live Chrome getDisplayMedia whole-monitor capture, protection enabled/disabled during the ongoing stream.');
        for(const win of windows)win.destroy();setTimeout(()=>app.quit(),1000);return;
      }
      if(request.url==='/failure') {console.error('Chrome capture check:',String(value.error).slice(0,200));return json(200,{ok:true});}
      json(404,{error:'Unknown route'});
    } catch(error){json(400,{error:error.message});}
  });
  server.listen(0,'127.0.0.1',()=>console.log('OPEN http://127.0.0.1:'+server.address().port+'/'));
}
void run().catch(error=>{console.error(error);app.exit(1);});
