import { env } from 'cloudflare:workers';
import type { AppData, Session, Document } from './types';
export class HttpError extends Error { constructor(message: string, public status = 400) { super(message); } }
export function identity(request: Request) {
 const id=request.headers.get('oai-authenticated-user-id');
 if(id&&request.headers.get('oai-authenticated-user-email'))return id;
 const url=new URL(request.url);
 if(process.env.NODE_ENV !== 'production' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return 'local-owner';
 throw new HttpError('请先登录后再使用工作空间。',401);
}
export function database(){if(!env.DB)throw new HttpError('数据服务暂未就绪，请稍后重试。',503);return env.DB}
export function mutationGuard(request: Request){const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)throw new HttpError('不允许跨站请求。',403)}
export function failure(e:unknown){if(e instanceof HttpError)return Response.json({error:e.message},{status:e.status});console.error('workspace operation failed',e instanceof Error?e.message:'unknown');return Response.json({error:'服务暂时不可用，请稍后重试。'},{status:503})}
export async function readData(owner:string):Promise<AppData>{const result=await database().prepare('SELECT kind, payload FROM records WHERE owner = ? AND deleted = 0 ORDER BY updated DESC').bind(owner).all<{kind:string;payload:string}>();const data:AppData={sessions:[],documents:[]};for(const row of result.results){if(row.kind==='sessions')data.sessions.push(JSON.parse(row.payload));if(row.kind==='documents')data.documents.push(JSON.parse(row.payload))}return data}
export async function readRecord(owner:string,kind:string,id:string){const row=await database().prepare('SELECT payload FROM records WHERE owner = ? AND kind = ? AND id = ? AND deleted = 0').bind(owner,kind,id).first<{payload:string}>();if(!row)throw new HttpError('记录不存在或已移至回收站。',404);return JSON.parse(row.payload) as Session|Document}
export function configuration(){const e=env as unknown as Record<string,string|undefined>;return {key:e.AI_API_KEY||process.env.AI_API_KEY,base:e.AI_BASE_URL||process.env.AI_BASE_URL||'https://api.openai.com/v1',model:e.AI_MODEL||process.env.AI_MODEL||'gpt-4.1-mini'}}
export function realtimeAsrConfiguration(){const e=env as unknown as Record<string,string|undefined>;return {key:e.ASR_REALTIME_API_KEY||process.env.ASR_REALTIME_API_KEY,base:e.ASR_REALTIME_BASE_URL||process.env.ASR_REALTIME_BASE_URL||'wss://dashscope.aliyuncs.com/api-ws/v1/realtime',model:e.ASR_REALTIME_MODEL||process.env.ASR_REALTIME_MODEL||'qwen3-asr-flash-realtime'}}
export function asrServerState(){const e=env as unknown as Record<string,string|undefined>,realtime=realtimeAsrConfiguration();if(realtime.key)return {ready:true,mode:'realtime' as const};if(e.ASR_API_KEY||process.env.ASR_API_KEY)return {ready:true,mode:'transcription' as const};return {ready:false,mode:null}}
