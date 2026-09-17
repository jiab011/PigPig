import { languages } from '@/lib/languages';
import { z } from 'zod';
import { asrServerState,configuration,database,failure,HttpError,identity,mutationGuard,readData,readRecord } from '@/lib/server';
const id=z.string().uuid();
const message=z.object({id,question:z.string().min(1).max(12000),answer:z.string().max(50000),source:z.string().max(200),time:z.string().datetime()});
const session=z.object({id,title:z.string().min(1).max(220),role:z.string().min(1).max(100),company:z.string().max(100),language:z.string().refine(v=>languages.some(([label])=>label===v)),mode:z.enum(['interview','mock','written']),resumeId:z.union([id,z.literal('')]),knowledgeIds:z.array(id).max(30),createdAt:z.string().datetime(),duration:z.number().int().min(0).max(999999),status:z.enum(['ready','active','complete']),messages:z.array(message).max(300)});
const document=z.object({id,name:z.string().min(1).max(100),content:z.string().min(1).max(100000),kind:z.enum(['resume','knowledge']),updatedAt:z.string().datetime(),tags:z.string().max(500)});
export async function GET(request:Request){try{const asr=asrServerState();return Response.json({data:await readData(identity(request)),aiReady:!!configuration().key,asrReady:asr.ready,asrMode:asr.mode},{headers:{'Cache-Control':'no-store'}})}catch(e){return failure(e)}}
export async function POST(request:Request){try{
 mutationGuard(request);const owner=identity(request);
 const body=z.object({kind:z.enum(['sessions','documents']),record:z.unknown()}).safeParse(await request.json());
 if(!body.success)throw new HttpError('参数不正确。');
 const parsed=(body.data.kind==='sessions'?session:document).safeParse(body.data.record);
 if(!parsed.success)throw new HttpError('内容不完整或超出长度限制，请检查输入。');
 const payload=JSON.stringify(parsed.data);if(payload.length>900000)throw new HttpError('记录过长，请拆分。',413);
 const result=await database().prepare('INSERT INTO records (owner, kind, id, payload, updated, deleted) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(owner, kind, id) DO UPDATE SET payload = excluded.payload, updated = excluded.updated WHERE records.deleted = 0 AND records.kind = ?').bind(owner,body.data.kind,parsed.data.id,payload,new Date().toISOString(),'documents').run();
 if(!result.meta.changes)throw new HttpError('记录已存在或已被删除，请刷新后重试。',409);
 return Response.json({ok:true});
 }catch(e){return failure(e)}}
export async function DELETE(request:Request){try{
 mutationGuard(request);const owner=identity(request),parsed=z.object({kind:z.enum(['sessions','documents']),id}).safeParse(await request.json());
 if(!parsed.success)throw new HttpError('参数不正确。');
 await database().prepare('UPDATE records SET deleted = 1, updated = ? WHERE owner = ? AND kind = ? AND id = ?').bind(new Date().toISOString(),owner,parsed.data.kind,parsed.data.id).run();return Response.json({ok:true});
 }catch(e){return failure(e)}}
export async function PATCH(request:Request){try{
 mutationGuard(request);const owner=identity(request);
 const parsed=z.discriminatedUnion('action',[
 z.object({action:z.literal('restore')}),
 z.object({action:z.literal('timer'),id,duration:z.number().int().min(0).max(999999)}),
 z.object({action:z.literal('status'),id,status:z.enum(['ready','active','complete']),duration:z.number().int().min(0).max(999999)}),
 z.object({action:z.literal('message'),id,message}),
 ]).safeParse(await request.json());
 if(!parsed.success)throw new HttpError('更新参数不正确。');
 const b=parsed.data,db=database();
 if(b.action==='restore'){await db.prepare('UPDATE records SET deleted = 0 WHERE owner = ? AND deleted = 1').bind(owner).run();return Response.json({ok:true})}
 let result;
 if(b.action==='timer')result=await db.prepare("UPDATE records SET payload = json_set(payload, '$.duration', max(json_extract(payload, '$.duration'), ?)) WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0").bind(b.duration,owner,b.id).run();
 if(b.action==='status')result=await db.prepare("UPDATE records SET payload = json_set(payload, '$.status', ?, '$.duration', max(json_extract(payload, '$.duration'), ?)), updated = ? WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0").bind(b.status,b.duration,new Date().toISOString(),owner,b.id).run();
 if(b.action==='message')result=await db.prepare("UPDATE records SET payload = json_insert(payload, '$.messages[#]', json(?)), updated = ? WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0 AND json_array_length(payload, '$.messages') < 300 AND NOT EXISTS (SELECT 1 FROM json_each(payload, '$.messages') WHERE json_extract(value, '$.id') = ?)").bind(JSON.stringify(b.message),new Date().toISOString(),owner,b.id,b.message.id).run();
 if(!result?.meta.changes)throw new HttpError('记录已被删除或无法更新，请刷新后重试。',409);
 return Response.json({ok:true,record:await readRecord(owner,'sessions',b.id)});
 }catch(e){return failure(e)}}
