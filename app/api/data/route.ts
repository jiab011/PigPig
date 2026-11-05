import { languages } from '@/lib/languages';
import { z } from 'zod';
import { transcriptSchema } from '@/lib/transcript';
import type { TrashRecord } from '@/lib/types';
import { realtimeAsrConfiguration,asrServerState,configuration,database,failure,findSession,HttpError,identity,mutationGuard,readData } from '@/lib/server';
const id=z.string().uuid();
const recordTarget=z.object({kind:z.enum(['sessions','documents']),id});
const message=z.object({id,question:z.string().min(1).max(12000),answer:z.string().max(50000),source:z.string().max(200),time:z.string().datetime()});
const session=z.object({id,title:z.string().min(1).max(220),role:z.string().min(1).max(100),company:z.string().max(100),jobDescription:z.string().max(30000).optional(),language:z.string().refine(v=>languages.some(([label])=>label===v)),codingLanguage:z.string().max(40).optional(),mode:z.enum(['interview','mock','written']),interviewMethod:z.enum(['computer','phone']).optional(),resumeId:z.union([id,z.literal('')]),knowledgeIds:z.array(id).max(30),createdAt:z.string().datetime(),duration:z.number().int().min(0).max(999999),status:z.enum(['ready','active','complete']),messages:z.array(message).max(300),transcripts:z.array(transcriptSchema).max(1000).optional()});
const document=z.object({id,name:z.string().min(1).max(100),content:z.string().min(1).max(100000),kind:z.enum(['resume','knowledge']),updatedAt:z.string().datetime(),tags:z.string().max(500)});
export async function GET(request:Request){
 try {
  const owner=await identity(request);
  const headers={'Cache-Control':'no-store'};
  if(new URL(request.url).searchParams.get('trash')==='1'){
   const {results}=await database().prepare(`
    SELECT id, kind, updated AS deletedAt,
      json_extract(payload, CASE kind WHEN 'sessions' THEN '$.title' ELSE '$.name' END) AS name,
      json_extract(payload, CASE kind WHEN 'sessions' THEN '$.mode' ELSE '$.kind' END) AS type
    FROM records
    WHERE owner = ? AND deleted = 1 AND kind IN ('sessions', 'documents')
    ORDER BY updated DESC
   `).bind(owner).all<TrashRecord>();
   return Response.json({records:results},{headers});
  }
  const asr=asrServerState(),ai=configuration(),speech=realtimeAsrConfiguration();
  return Response.json({data:await readData(owner),aiReady:!!ai.key,asrReady:asr.ready,asrMode:asr.mode,defaults:{ai:{baseUrl:ai.base,model:ai.model},...(asr.mode==='realtime'?{asr:{baseUrl:speech.base,model:speech.model}}:{})}},{headers});
 } catch(e){return failure(e)}
}
export async function POST(request:Request){try{
 mutationGuard(request);const owner=await identity(request);
 const body=z.object({kind:z.enum(['sessions','documents']),record:z.unknown(),expectedUpdatedAt:z.string().datetime().optional()}).safeParse(await request.json());
 if(!body.success)throw new HttpError('参数不正确。');
 const parsed=(body.data.kind==='sessions'?session:document).safeParse(body.data.record);
 if(!parsed.success)throw new HttpError('内容不完整或超出长度限制，请检查输入。');
 const payload=JSON.stringify(parsed.data);if(payload.length>900000)throw new HttpError('记录过长，请拆分。',413);
 const {kind,expectedUpdatedAt}=body.data,db=database(),updated=new Date().toISOString();
 if(expectedUpdatedAt&&kind!=='documents')throw new HttpError('仅文档支持编辑。');
 const result=expectedUpdatedAt
  ? await db.prepare("UPDATE records SET payload = ?, updated = ? WHERE owner = ? AND kind = 'documents' AND id = ? AND deleted = 0 AND json_extract(payload, '$.updatedAt') = ?")
   .bind(payload,updated,owner,parsed.data.id,expectedUpdatedAt).run()
  : await db.prepare("INSERT INTO records (owner, kind, id, payload, updated, deleted) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(owner, kind, id) DO UPDATE SET payload = excluded.payload, updated = excluded.updated WHERE records.deleted = 0 AND records.kind = 'documents'")
   .bind(owner,kind,parsed.data.id,payload,updated).run();
 if(!result.meta.changes)throw new HttpError(expectedUpdatedAt?'文档已被修改或删除。请刷新页面后再编辑。':'记录已存在或已被删除，请刷新后重试。',409);
 return Response.json({ok:true});
 }catch(e){return failure(e)}}
export async function DELETE(request:Request){try{
 mutationGuard(request);const owner=await identity(request),parsed=recordTarget.safeParse(await request.json());
 if(!parsed.success)throw new HttpError('参数不正确。');
 await database().prepare('UPDATE records SET deleted = 1, updated = ? WHERE owner = ? AND kind = ? AND id = ? AND deleted = 0').bind(new Date().toISOString(),owner,parsed.data.kind,parsed.data.id).run();return Response.json({ok:true});
 }catch(e){return failure(e)}}
export async function PATCH(request:Request){try{
 mutationGuard(request);const owner=await identity(request);
 const parsed=z.discriminatedUnion('action',[
 z.object({action:z.literal('restore')}),
 recordTarget.extend({action:z.literal('restore-record')}),
 recordTarget.extend({action:z.literal('purge-record')}),
 z.object({action:z.literal('timer'),id,duration:z.number().int().min(0).max(999999)}),
 z.object({action:z.literal('status'),id,status:z.enum(['ready','active','complete']),duration:z.number().int().min(0).max(999999)}),
 z.object({action:z.literal('message'),id,message}),
 z.object({action:z.literal('transcript'),id,transcript:transcriptSchema}),
 ]).safeParse(await request.json());
 if(!parsed.success)throw new HttpError('更新参数不正确。');
 const b=parsed.data,db=database();
 if(b.action==='restore'){await db.prepare('UPDATE records SET deleted = 0 WHERE owner = ? AND deleted = 1').bind(owner).run();return Response.json({ok:true})}
 if(b.action==='restore-record'||b.action==='purge-record'){
  const sql=b.action==='restore-record'
   ? 'UPDATE records SET deleted = 0 WHERE owner = ? AND kind = ? AND id = ? AND deleted = 1'
   : 'DELETE FROM records WHERE owner = ? AND kind = ? AND id = ? AND deleted = 1';
  const result=await db.prepare(sql).bind(owner,b.kind,b.id).run();
  if(!result.meta.changes)throw new HttpError('该记录已不在回收站，请刷新列表。',404);
  return Response.json({ok:true});
 }
 let result;
 if(b.action==='timer')result=await db.prepare("UPDATE records SET payload = json_set(payload, '$.duration', max(json_extract(payload, '$.duration'), ?)) WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0").bind(b.duration,owner,b.id).run();
 if(b.action==='status')result=await db.prepare("UPDATE records SET payload = json_set(payload, '$.status', ?, '$.duration', max(json_extract(payload, '$.duration'), ?)), updated = ? WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0").bind(b.status,b.duration,new Date().toISOString(),owner,b.id).run();
 if(b.action==='message')result=await db.prepare("UPDATE records SET payload = json_insert(payload, '$.messages[#]', json(?)), updated = ? WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0 AND json_array_length(payload, '$.messages') < 300 AND NOT EXISTS (SELECT 1 FROM json_each(payload, '$.messages') WHERE json_extract(value, '$.id') = ?)").bind(JSON.stringify(b.message),new Date().toISOString(),owner,b.id,b.message.id).run();
 if(b.action==='transcript')result=await db.prepare("UPDATE records SET payload = json_insert(json_set(payload, '$.transcripts', json(coalesce(json_extract(payload, '$.transcripts'), '[]'))), '$.transcripts[#]', json(?)), updated = ? WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0 AND coalesce(json_array_length(payload, '$.transcripts'), 0) < 1000 AND NOT EXISTS (SELECT 1 FROM json_each(payload, '$.transcripts') WHERE json_extract(value, '$.id') = ?)").bind(JSON.stringify(b.transcript),new Date().toISOString(),owner,b.id,b.transcript.id).run();
 if(b.action==='transcript'&&!result?.meta.changes)result=await db.prepare("UPDATE records SET payload = json_set(payload, (SELECT '$.transcripts[' || key || ']' FROM json_each(payload, '$.transcripts') WHERE json_extract(value, '$.id') = ? LIMIT 1), json(?)), updated = ? WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0 AND EXISTS (SELECT 1 FROM json_each(payload, '$.transcripts') WHERE json_extract(value, '$.id') = ?)").bind(b.transcript.id,JSON.stringify(b.transcript),new Date().toISOString(),owner,b.id,b.transcript.id).run();
 const conflict = () => new HttpError('记录已被删除或无法更新，请刷新后重试。',409);
 if(!result?.meta.changes&&b.action!=='message')throw conflict();
 const record=await findSession(owner,b.id);
 if(!result?.meta.changes&&b.action==='message'){
  const saved=record?.messages.find(item=>item.id===b.message.id);
  const {question,answer,source,time}=b.message;
  if(!saved||saved.question!==question||saved.answer!==answer||saved.source!==source||saved.time!==time)throw conflict();
 }
 if(!record)throw new HttpError('记录不存在或已移至回收站。',404);
 return Response.json({ok:true,record});
 }catch(e){return failure(e)}}
