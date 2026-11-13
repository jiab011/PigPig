import { join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { identity, mutationGuard, failure, HttpError, attachRealtimeRelay } from './application.mjs';

const origin = new URL(process.env.PIGPIG_ORIGIN || 'http://127.0.0.1:3000');
if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
    (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname)))) {
  throw new Error('PIGPIG_ORIGIN must be an HTTPS origin, or loopback HTTP for initial checks.');
}
if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD ||
    (process.env.PIGPIG_TEST_MODE !== '1' && process.env.ADMIN_PASSWORD.length < 16)) {
  throw new Error('Set a private administrator username and a password of at least 16 characters.');
}
process.env.NODE_ENV = 'production';
process.env.VINEXT_TRUST_PROXY = '1';
process.env.VINEXT_TRUSTED_HOSTS = origin.host;
const { startProdServer } = await import('vinext/server/prod-server');
const { server, port } = await startProdServer({
  host: '127.0.0.1', port: Number(process.env.PORT || 3000),
  outDir: join(import.meta.dirname, '../dist'),
});

// Only loopback is bound. The supplied nginx config overwrites the proxy
// headers; arbitrary remote headers never become the application's identity.
server.prependListener('request', request => {
  request.headers.host = origin.host;
  request.headers['x-forwarded-host'] = origin.host;
  request.headers['x-forwarded-proto'] = origin.protocol.slice(0, -1);
  request.headers['cf-connecting-ip'] = request.headers['x-real-ip'] || request.socket.remoteAddress || 'local';
});

function openUpstream(url, key) {
  return new Promise((resolve, reject) => {
    const upstream = new WebSocket(url, {
      headers: { Authorization: `Bearer ${key}`, 'OpenAI-Beta': 'realtime=v1' },
      followRedirects: false, handshakeTimeout: 15000, maxPayload: 1024 * 1024,
    });
    const fail = message => { upstream.terminate(); reject(new HttpError(message, 502)); };
    upstream.once('open', () => resolve(upstream));
    upstream.on('error', () => fail('阿里云实时语音服务连接中断，请检查网络和服务配置。'));
    upstream.once('unexpected-response', (_request, response) => {
      const status = response.statusCode;
      response.resume();
      fail(status === 401 || status === 403
        ? '阿里云实时语音密钥无效，或没有该模型的调用权限。'
        : `阿里云实时语音服务连接失败（${status}）。请检查 URL、模型和额度。`);
    });
  });
}

const sockets = new WebSocketServer({ noServer: true, maxPayload: 96000, perMessageDeflate: false });
server.on('upgrade', async (incoming, socket, head) => {
  socket.on('error', () => {});
  const timeout = setTimeout(() => socket.destroy(), 10000);
  try {
    const request = new Request(new URL(incoming.url || '/', origin), { headers: incoming.headers });
    if (new URL(request.url).pathname !== '/api/asr/realtime') throw new HttpError('Not found', 404);
    if (request.headers.get('origin') !== origin.origin) throw new HttpError('不允许跨站请求。', 403);
    mutationGuard(request);
    await identity(request);
    if (socket.destroyed) return;
    sockets.handleUpgrade(incoming, socket, head, client => {
      attachRealtimeRelay(client, openUpstream);
    });
  } catch (error) {
    if (socket.destroyed) return;
    const response = failure(error);
    const body = await response.text();
    socket.end(`HTTP/1.1 ${response.status} Error\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  } finally { clearTimeout(timeout); }
});

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const client of sockets.clients) client.close(1001, 'Server restarting');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
console.log(`PigPig self-hosted server ready on 127.0.0.1:${port}`);
