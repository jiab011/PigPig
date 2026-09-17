import { z } from 'zod';

const credential = z.string().min(1).max(4096);
const model = z.string().min(1).max(120);
const serviceUrl = z.string().max(2048);

export const transcriptionAsrConnectionSchema = z.object({
  mode: z.literal('transcription'),
  baseUrl: serviceUrl,
  apiKey: credential,
  model,
});

export const realtimeAsrConnectionSchema = z.object({
  mode: z.literal('realtime'),
  baseUrl: serviceUrl,
  apiKey: credential,
  model,
});

export const asrConnectionSchema = z.discriminatedUnion('mode', [
  transcriptionAsrConnectionSchema,
  realtimeAsrConnectionSchema,
]);

export type AsrConnection = z.infer<typeof asrConnectionSchema>;
export type AsrMode = AsrConnection['mode'];
export type RealtimeAsrConnection = z.infer<typeof realtimeAsrConnectionSchema>;

function normalizePublicServiceUrl(value: string, protocol: 'https:' | 'wss:') {
  const url = new URL(value.trim());
  if (
    url.protocol !== protocol ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      protocol === 'wss:'
        ? '请输入不含账号、查询参数的 WSS 实时服务地址。'
        : '请输入不含账号、查询参数的 HTTPS 服务地址。',
    );
  }
  const host = url.hostname.toLowerCase();
  if (
    !host.includes('.') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'localhost' ||
    host.endsWith('.localhost')
  ) {
    throw new Error('请使用公网模型服务域名。');
  }
  return url.toString().replace(/\/$/, '');
}

export function transcriptionAsrUrl(value: string) {
  return normalizePublicServiceUrl(value, 'https:').replace(
    /\/audio\/transcriptions$/,
    '',
  );
}

export function realtimeAsrUrl(value: string) {
  return normalizePublicServiceUrl(value, 'wss:');
}
