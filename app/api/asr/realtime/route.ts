import { realtimeAsrConnectionSchema, realtimeAsrUrl } from '@/lib/asr';
import {
  failure,
  HttpError,
  identity,
  mutationGuard,
  realtimeAsrConfiguration,
} from '@/lib/server';
import { z } from 'zod';
import { decodePcm, taskEvent, taskRequest } from '@/lib/asr-protocol';

const relayMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }),
  z.object({
    type: z.literal('init'),
    connection: realtimeAsrConnectionSchema.optional(),
  }),
  z.object({
    type: z.literal('event'),
    event: z
      .object({ type: z.string().min(1).max(160) })
      .passthrough(),
  }),
]);

type WorkerSocket = WebSocket;

function send(socket: WorkerSocket, value: Record<string, unknown>) {
  if (socket.readyState !== 1) return;
  socket.send(JSON.stringify(value));
}

function close(socket: WorkerSocket | null, code = 1000, reason = 'Closed') {
  if (socket?.readyState === 1 || socket?.readyState === 0) {
    try {
      socket.close(code, reason);
    } catch {
      // The peer may have closed between the state check and close call.
    }
  }
}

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

    let upstream: WorkerSocket | null = null;
    let initialized = false;
    let initializing = false;
    let closed = false;
    let taskProtocol = false;
    let taskStarted = false;
    let taskRequested = false;
    let model = '';
    const taskId = crypto.randomUUID();

    const sendError = (message: string, retryable = true) =>
      send(server, { type: 'interview_pig.relay_error', message, retryable });

    const stop = (code = 1000, reason = 'Closed') => {
      if (closed) return;
      closed = true;
      close(upstream, code, reason);
      close(server, code, reason);
    };

    const connect = async (connection?: z.infer<typeof realtimeAsrConnectionSchema>) => {
      const config = connection
        ? {
            key: connection.apiKey,
            base: connection.baseUrl,
            model: connection.model,
          }
        : realtimeAsrConfiguration();
      if (!config.key) {
        throw new HttpError('请先在偏好设置中填写阿里云实时语音 API Key。', 503);
      }

      let url: URL;
      try {
        url = new URL(realtimeAsrUrl(config.base));
      } catch {
        throw new HttpError('实时语音服务地址不正确，请检查 WSS URL。');
      }
      taskProtocol = /\/inference\/?$/.test(url.pathname);
      model = config.model;
      if (!taskProtocol) url.searchParams.set('model', config.model);
      const response = await fetch(url.toString().replace(/^wss:/, 'https:'), {
        headers: {
          Upgrade: 'websocket',
          Authorization: `Bearer ${config.key}`,
          'OpenAI-Beta': 'realtime=v1',
        },
        // Workers supports manual redirect handling; non-2xx responses are rejected below.
        redirect: 'manual',
      });
      if (!response.webSocket) {
        const message =
          response.status === 401 || response.status === 403
            ? '阿里云实时语音密钥无效，或没有该模型的调用权限。'
            : `阿里云实时语音服务连接失败（${response.status}）。请检查 URL、模型和额度。`;
        throw new HttpError(message, 502);
      }

      if (closed) { response.webSocket.accept(); close(response.webSocket); return; }

      upstream = response.webSocket;
      upstream.accept({ allowHalfOpen: true });
      upstream.addEventListener('message', (event) => {
        if (closed || server.readyState !== 1) return;
        const text = typeof event.data === 'string' ? event.data : event.data instanceof ArrayBuffer ? new TextDecoder().decode(event.data) : '';
        if (!taskProtocol) { if (text) server.send(text); return; }
        try {
          const mapped = taskEvent(JSON.parse(text));
          if (mapped?.type === 'session.updated') taskStarted = true;
          if (mapped) send(server, mapped);
        } catch { sendError('语音服务返回了无法识别的数据。'); }
      });
      upstream.addEventListener('error', () => {
        if (!closed) { sendError('阿里云实时语音连接中断，正在尝试重新连接。'); stop(1011, 'Upstream error'); }
      });
      upstream.addEventListener('close', () => {
        if (!closed) stop(1011, 'Upstream closed');
      });
      initialized = true;
      send(server, { type: 'interview_pig.relay_ready', model: config.model });
      if (taskProtocol) send(server, { type: 'session.created' });
    };

    const receive = async (data: unknown) => {
      try {
        if (typeof data !== 'string' || data.length > 96_000) {
          throw new HttpError('实时音频消息格式不正确。');
        }
        const parsed = relayMessage.safeParse(JSON.parse(data));
        if (!parsed.success) throw new HttpError('实时音频消息格式不正确。');

        if (parsed.data.type === 'ping') {
          if (initialized && upstream?.readyState === 1) send(server, { type: 'interview_pig.pong' });
          return;
        }

        if (parsed.data.type === 'init') {
          if (initialized || initializing) {
            throw new HttpError('实时转写已经初始化。');
          }
          initializing = true;
          try {
            await connect(parsed.data.connection);
          } finally {
            initializing = false;
          }
          return;
        }

        if (!initialized || !upstream || upstream.readyState !== 1) {
          throw new HttpError('实时转写正在连接，请稍候。');
        }
        if (taskProtocol) {
          const event = parsed.data.event;
          if (event.type === 'session.update' && !taskRequested) { taskRequested = true; upstream.send(JSON.stringify(taskRequest(taskId, model, 'run-task'))); }
          else if (event.type === 'input_audio_buffer.append' && taskStarted) upstream.send(decodePcm(event.audio));
          else if (event.type === 'session.finish') { if (taskRequested) upstream.send(JSON.stringify(taskRequest(taskId, model, 'finish-task'))); else stop(); }
        } else upstream.send(JSON.stringify(parsed.data.event));
      } catch (error) {
        const message = error instanceof HttpError ? error.message : '实时转写服务暂时不可用，正在尝试重新连接。';
        const retryable = !(error instanceof HttpError) || /正在连接|服务连接失败（(?:429|5\d\d)）/.test(message);
        sendError(message, retryable);
        if (!initialized && !initializing) stop(1011, 'Initialization failed');
      }
    };

    server.addEventListener('message', (event) => {
      void receive(event.data);
    });
    server.addEventListener('error', () => stop(1011, 'Client error'));
    server.addEventListener('close', () => stop(1000, 'Client closed'));

    return new Response(null, { status: 101, webSocket: client });
  } catch (error) {
    return failure(error);
  }
}
