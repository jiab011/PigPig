import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const base=process.env.TEST_BASE_URL||'http://localhost:5173';
const owner=`smoke-${randomUUID()}`;
const headers={'Connection':'close','oai-authenticated-user-id':owner,'oai-authenticated-user-email':'test@example.invalid'};
async function request(path,method='GET',body,extra={}){const r=await fetch(base+path,{signal:AbortSignal.timeout(45000),method,headers:{...headers,...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...extra},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});if(r.status===403){void r.body?.cancel();return{status:403,data:{error:'Forbidden'}}}const text=await r.text();let data;try{data=JSON.parse(text)}catch{data={error:text}}return {status:r.status,data};}
const session={id:randomUUID(),title:`SMOKE ${owner}`,role:'前端工程师',company:'测试',language:'中文',mode:'mock',resumeId:'',knowledgeIds:[],createdAt:new Date().toISOString(),duration:0,status:'ready',messages:[]};
let r=await request('/api/data');assert.equal(r.status,200);assert.equal(r.data.data.sessions.length,0);
r=await request('/api/data','POST',{kind:'sessions',record:session});assert.equal(r.status,200);
r=await request('/api/answer','POST',{question:'面试官问题：请介绍自己。\n我的回答：我是一名前端工程师。',sessionId:session.id,action:'feedback'});assert.equal(r.status,200);assert.ok(r.data.answer.length>100);assert.match(r.data.source,/练习示例/);
const message={id:randomUUID(),question:'测试问题',answer:r.data.answer,source:r.data.source,time:new Date().toISOString()};
r=await request('/api/data','PATCH',{action:'message',id:session.id,message});assert.equal(r.status,200);
await Promise.all([request('/api/data','PATCH',{action:'timer',id:session.id,duration:30}),request('/api/data','PATCH',{action:'timer',id:session.id,duration:15})]);
r=await request('/api/data');assert.equal(r.data.data.sessions[0].messages.length,1);assert.equal(r.data.data.sessions[0].duration,30);
r=await request('/api/data','PATCH',{action:'message',id:session.id,message});assert.equal(r.status,409);
r=await request('/api/data','POST',undefined,{Origin:'https://untrusted.invalid'});assert.equal(r.status,403);
r=await request('/api/data','GET',undefined,{'oai-authenticated-user-id':`${owner}-other`});assert.equal(r.data.data.sessions.length,0);
for(const ext of ['txt','pdf','docx']){const bytes=await readFile(new URL(`../work/fixture.${ext}`,import.meta.url));const form=new FormData();form.set('file',new Blob([bytes]),`fixture.${ext}`);r=await request('/api/import','POST',form);assert.equal(r.status,200,`${ext}: ${JSON.stringify(r.data)}`);assert.match(r.data.text,/Interview/);}
r=await request('/api/data','DELETE',{kind:'sessions',id:session.id});assert.equal(r.status,200);
r=await request('/api/data','PATCH',{action:'message',id:session.id,message:{...message,id:randomUUID()}});assert.equal(r.status,409);
r=await request('/api/data');assert.equal(r.data.data.sessions.length,0);
r=await request('/api/data','PATCH',{action:'restore'});assert.equal(r.status,200);
r=await request('/api/data');assert.equal(r.data.data.sessions.length,1);assert.equal(r.data.data.sessions[0].messages.length,1);
await request('/api/data','DELETE',{kind:'sessions',id:session.id});
console.log('PASS: session persistence, practice answer, atomic append, monotonic timer, duplicate guard, owner isolation, CSRF, TXT/PDF/DOCX import, deletion safety and restore.');
