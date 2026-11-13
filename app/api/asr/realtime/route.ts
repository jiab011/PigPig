import { attachRealtimeRelay } from '@/lib/asr-relay';
import { failure, HttpError, identity, mutationGuard } from '@/lib/server';

export async function GET(request: Request) {
  try {
    mutationGuard(request);
    await identity(request);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      throw new HttpError('实时转写连接需要 WebSocket 升级请求。', 426);
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept({ allowHalfOpen: true });
    attachRealtimeRelay(server, async (url, key) => {
      const response = await fetch(url.replace(/^wss:/, 'https:'), {
        headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'OpenAI-Beta': 'realtime=v1' },
        redirect: 'manual',
      });
      if (!response.webSocket) {
        throw new HttpError(response.status === 401 || response.status === 403
          ? '阿里云实时语音密钥无效，或没有该模型的调用权限。'
          : `阿里云实时语音服务连接失败（${response.status}）。请检查 URL、模型和额度。`, 502);
      }
      response.webSocket.accept({ allowHalfOpen: true });
      return response.webSocket;
    });
    return new Response(null, { status: 101, webSocket: client });
  } catch (error) { return failure(error); }
}
