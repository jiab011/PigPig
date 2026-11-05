import { env } from 'cloudflare:workers';
import type { AppData, Session, Document } from './types';
import { requireIdentity } from './auth';
export class HttpError extends Error { constructor(message: string, public status = 400) { super(message); } }
export const identity = requireIdentity;
export function database(){if(!env.DB)throw new HttpError('数据服务暂未就绪，请稍后重试。',503);return env.DB}
export function mutationGuard(request: Request){const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)throw new HttpError('不允许跨站请求。',403)}
export function failure(e:unknown){if(e instanceof HttpError)return Response.json({error:e.message},{status:e.status});console.error('workspace operation failed',e instanceof Error?e.message:'unknown');return Response.json({error:'服务暂时不可用，请稍后重试。'},{status:503})}
export async function readData(owner:string):Promise<AppData>{const result=await database().prepare('SELECT kind, payload FROM records WHERE owner = ? AND deleted = 0 ORDER BY updated DESC').bind(owner).all<{kind:string;payload:string}>();const data:AppData={sessions:[],documents:[]};for(const row of result.results){if(row.kind==='sessions')data.sessions.push(JSON.parse(row.payload));if(row.kind==='documents')data.documents.push(JSON.parse(row.payload))}return data}
export async function findSession(owner: string, id: string): Promise<Session | null> {
 const row = await database().prepare("SELECT payload FROM records WHERE owner = ? AND kind = 'sessions' AND id = ? AND deleted = 0")
  .bind(owner, id).first<{ payload: string }>();
 return row ? JSON.parse(row.payload) as Session : null;
}
export async function readLinkedDocuments(owner: string, session: Session): Promise<Document[]> {
 const ids = [...new Set([session.resumeId, ...session.knowledgeIds].filter(Boolean))];
 if (!ids.length) return [];
 const placeholders = ids.map(() => '?').join(', ');
 const { results } = await database().prepare(`
  SELECT payload FROM records WHERE owner = ? AND kind = 'documents' AND deleted = 0
  AND id IN (${placeholders}) ORDER BY updated DESC
 `).bind(owner, ...ids).all<{ payload: string }>();
 return results.map(row => JSON.parse(row.payload) as Document);
}
export function configuration(){const e=env as unknown as Record<string,string|undefined>;return {key:e.AI_API_KEY||process.env.AI_API_KEY,base:e.AI_BASE_URL||process.env.AI_BASE_URL||'https://api.openai.com/v1',model:e.AI_MODEL||process.env.AI_MODEL||'gpt-4.1-mini'}}
export function initialAdminConfiguration(){const e=env as unknown as Record<string,string|undefined>;return {username:e.ADMIN_USERNAME||process.env.ADMIN_USERNAME||'admin',password:e.ADMIN_PASSWORD||process.env.ADMIN_PASSWORD||'admin'}}
export function transcriptionAsrConfiguration(){const e=env as unknown as Record<string,string|undefined>,ai=configuration();return {key:e.ASR_API_KEY||process.env.ASR_API_KEY||ai.key,base:e.ASR_BASE_URL||process.env.ASR_BASE_URL||ai.base,model:e.ASR_MODEL||process.env.ASR_MODEL||'whisper-1'}}
export function realtimeAsrConfiguration(){
 const e=env as unknown as Record<string,string|undefined>;
 const get=(key:string)=>e[key]||process.env[key];
 const legacy=/^wss:/i.test(get('ASR_BASE_URL')||'');
 const explicit=!!get('ASR_REALTIME_API_KEY');
 return {key:get('ASR_REALTIME_API_KEY')||(legacy?get('ASR_API_KEY'):undefined),base:explicit?(get('ASR_REALTIME_BASE_URL')||'wss://dashscope.aliyuncs.com/api-ws/v1/realtime'):(legacy?get('ASR_BASE_URL')!:get('ASR_REALTIME_BASE_URL')||'wss://dashscope.aliyuncs.com/api-ws/v1/realtime'),model:explicit?(get('ASR_REALTIME_MODEL')||'qwen3-asr-flash-realtime'):(legacy?get('ASR_MODEL')||'qwen3-asr-flash-realtime':get('ASR_REALTIME_MODEL')||'qwen3-asr-flash-realtime')};
}
export function asrServerState(){const e=env as unknown as Record<string,string|undefined>,realtime=realtimeAsrConfiguration();if(realtime.key)return {ready:true,mode:'realtime' as const};if(e.ASR_API_KEY||process.env.ASR_API_KEY)return {ready:true,mode:'transcription' as const};return {ready:false,mode:null}}
