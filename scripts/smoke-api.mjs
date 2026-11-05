import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const base=process.env.TEST_BASE_URL||'http://localhost:5173';
const owner=`smoke-${randomUUID()}`;
let cookie='';
const headers={'Connection':'close'};
async function request(path,method='GET',body,extra={}){const r=await fetch(base+path,{signal:AbortSignal.timeout(45000),method,headers:{...headers,...(cookie?{Cookie:cookie}:{}),...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...extra},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});if(r.status===403){void r.body?.cancel();return{status:403,data:{error:'Forbidden'}}}const text=await r.text();let data;try{data=JSON.parse(text)}catch{data={error:text}}return {status:r.status,data,cookie:r.headers.get('set-cookie')};}
const session={id:randomUUID(),title:`SMOKE ${owner}`,role:'前端工程师',company:'测试',language:'中文',mode:'mock',resumeId:'',knowledgeIds:[],createdAt:new Date().toISOString(),duration:0,status:'ready',messages:[]};
let r=await request('/api/auth','POST',{username:process.env.SMOKE_USERNAME||'admin',password:process.env.SMOKE_PASSWORD||'admin'});assert.equal(r.status,200,JSON.stringify(r.data));cookie=r.cookie.split(';')[0];
r=await request('/api/data');assert.equal(r.status,200);assert.equal(r.data.data.sessions.length,0);
r=await request('/api/data','POST',{kind:'sessions',record:session});assert.equal(r.status,200);
const transcripts=['me','interviewer'].map(speaker=>({id:randomUUID(),speaker,text:speaker==='me'?'我想一想':'请介绍你的项目',time:new Date().toISOString()}));
const appends=await Promise.all(transcripts.map(transcript=>request('/api/data','PATCH',{action:'transcript',id:session.id,transcript})));
assert.ok(appends.every(result=>result.status===200),'concurrent source-specific transcripts append to legacy sessions');
r=await request('/api/data','PATCH',{action:'transcript',id:session.id,transcript:transcripts[0]});assert.equal(r.status,200,'transcript retries are idempotent');
const corrected={...transcripts[1],text:'请介绍一下 React 的虚拟 DOM',originalText:transcripts[1].text,correction:'corrected',correctionNote:'修正技术术语'};
r=await request('/api/data','PATCH',{action:'transcript',id:session.id,transcript:corrected});assert.equal(r.status,200,'AI correction updates the original transcript atomically');
r=await request('/api/data');assert.equal(r.data.data.sessions[0].transcripts.length,2);assert.deepEqual(r.data.data.sessions[0].transcripts.map(t=>t.speaker).sort(),['interviewer','me']);assert.equal(r.data.data.sessions[0].transcripts.find(t=>t.id===corrected.id).text,corrected.text);
r=await request('/api/answer','POST',{question:'面试官问题：请介绍自己。\n我的回答：我是一名前端工程师。',sessionId:session.id,action:'feedback'});assert.equal(r.status,200);assert.ok(r.data.answer.length>100);assert.match(r.data.source,/练习示例|AI ·/);
const message={id:randomUUID(),question:'测试问题',answer:r.data.answer,source:r.data.source,time:new Date().toISOString()};
r=await request('/api/data','PATCH',{action:'message',id:session.id,message});assert.equal(r.status,200);
await Promise.all([request('/api/data','PATCH',{action:'timer',id:session.id,duration:30}),request('/api/data','PATCH',{action:'timer',id:session.id,duration:15})]);
r=await request('/api/data');assert.equal(r.data.data.sessions[0].messages.length,1);assert.equal(r.data.data.sessions[0].duration,30);
r=await request('/api/data','PATCH',{action:'message',id:session.id,message});assert.equal(r.status,409);
r=await request('/api/data','POST',undefined,{Origin:'https://untrusted.invalid'});assert.equal(r.status,403);
const authenticatedCookie=cookie;cookie='';r=await request('/api/data','GET',undefined,{'oai-authenticated-user-id':`${owner}-spoof`});assert.equal(r.status,401,'identity headers cannot replace a login cookie');cookie=authenticatedCookie;
for(const ext of ['txt','pdf','docx']){const bytes=await readFile(new URL(`../work/fixture.${ext}`,import.meta.url));const form=new FormData();form.set('file',new Blob([bytes]),`fixture.${ext}`);r=await request('/api/import','POST',form);assert.equal(r.status,200,`${ext}: ${JSON.stringify(r.data)}`);assert.match(r.data.text,/Interview/);}
r=await request('/api/data','DELETE',{kind:'sessions',id:session.id});assert.equal(r.status,200);
r=await request('/api/data','PATCH',{action:'message',id:session.id,message:{...message,id:randomUUID()}});assert.equal(r.status,409);
r=await request('/api/data');assert.equal(r.data.data.sessions.length,0);
const knowledge = {id:randomUUID(),kind:'knowledge',name:'回收站资料',content:'不会出现在回收站列表的正文',updatedAt:new Date().toISOString(),tags:''};
r=await request('/api/data','POST',{kind:'documents',record:knowledge});assert.equal(r.status,200);
r=await request('/api/data','PATCH',{action:'purge-record',kind:'documents',id:knowledge.id});assert.equal(r.status,404,'active records cannot be permanently deleted');
r=await request('/api/data','DELETE',{kind:'documents',id:knowledge.id});assert.equal(r.status,200);
r=await request('/api/data?trash=1');assert.equal(r.status,200);
assert.deepEqual(r.data.records.map(({id,kind,name,type})=>({id,kind,name,type})),[
 {id:knowledge.id,kind:'documents',name:knowledge.name,type:'knowledge'},
 {id:session.id,kind:'sessions',name:session.title,type:'mock'},
]);
assert.ok(r.data.records.every(record=>record.deletedAt&&!('content' in record)&&!('payload' in record)));
cookie='';r=await request('/api/data?trash=1');assert.equal(r.status,401);cookie=authenticatedCookie;
r=await request('/api/data','PATCH',{action:'restore-record',kind:'sessions',id:session.id});assert.equal(r.status,200);
r=await request('/api/data');assert.equal(r.data.data.sessions.length,1);assert.equal(r.data.data.sessions[0].messages.length,1);
assert.equal(r.data.data.documents.length,0,'selective restore leaves other records in the trash');
r=await request('/api/data','PATCH',{action:'purge-record',kind:'documents',id:knowledge.id});assert.equal(r.status,200);
r=await request('/api/data','PATCH',{action:'restore-record',kind:'documents',id:knowledge.id});assert.equal(r.status,404);
r=await request('/api/data?trash=1');assert.deepEqual(r.data.records,[]);
await request('/api/data','DELETE',{kind:'sessions',id:session.id});
await request('/api/data','PATCH',{action:'purge-record',kind:'sessions',id:session.id});
await request('/api/auth','DELETE');
console.log('PASS: authenticated session persistence, legacy transcript migration, concurrent speaker transcripts, idempotent retries, practice answer, atomic append, monotonic timer, duplicate guard, spoofed identity rejection, CSRF, TXT/PDF/DOCX import, and trash listing, selective restore and permanent deletion.');
