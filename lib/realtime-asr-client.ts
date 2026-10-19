import type { RealtimeAsrConnection } from './asr';

type RealtimeEvent = Record<string, unknown>;
type Options = {
  url: string;
  connection: RealtimeAsrConnection | null;
  active: () => boolean;
  onReady: () => void;
  onReconnecting: (attempt: number) => void;
  onEvent: (event: RealtimeEvent) => void;
  onError: (message: string) => void;
  onFinished: () => void;
};

// Authentication/configuration errors need user action. Expiration and transport
// failures only require a fresh ASR session, not a new device permission request.
export function retryableAsrError(event: RealtimeEvent) {
  if (typeof event.retryable === 'boolean') return event.retryable;
  const detail = event.error as { code?: string; message?: string } | undefined;
  const text = `${event.code || detail?.code || ''} ${event.message || detail?.message || ''}`;
  if (/session.?expired|session.?timeout|会话.{0,8}(过期|失效)|session.{0,20}(limit|duration)|maximum.{0,20}duration/i.test(text)) return true;
  return !/invalid.?api.?key|invalid.?parameter|invalid.?model|unauthori[sz]ed|forbidden|authentication|permission|quota|insufficient|arrears|欠费|额度|余额|密钥|权限|参数|模型不存在|登录.{0,6}(过期|失效)/i.test(text);
}

/** Owns only the network session. The caller retains its MediaStream/AudioContext. */
export class RealtimeAsrClient {
  private socket: WebSocket | null = null;
  private stopped = true;
  private finishing = false;
  private finishSent = false;
  private ready = false;
  private relayReady = false;
  private sessionCreated = false;
  private updateSent = false;
  private attempts = 0;
  private readyAt = 0;
  private lastPong = 0;
  private frames: string[] = [];
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  private finishTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: Options) {}

  start() {
    this.stop();
    this.stopped = false;
    this.finishing = false;
    this.finishSent = false;
    this.attempts = 0;
    this.open();
  }

  stop() {
    this.stopped = true;
    this.finishing = false;
    this.finishSent = false;
    this.disconnect();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.finishTimer) clearTimeout(this.finishTimer);
    this.retryTimer = this.finishTimer = null;
    this.frames = [];
  }

  sendAudio(audio: string) {
    if (this.stopped || this.finishing || !this.options.active()) return;
    // 100 ms PCM frames: retain at most five seconds during short outages.
    // Never replay audio that was already sent to an earlier session.
    if (!this.frames.length && this.ready && (this.socket?.bufferedAmount || 0) < 128_000 && this.sendEvent({ type: 'input_audio_buffer.append', audio })) return;
    this.frames.push(audio);
    if (this.frames.length > 50) this.frames.shift();
    this.drain();
  }

  finish() {
    if (this.stopped || this.finishing) return;
    this.finishing = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (!this.ready) { this.complete(); return; }
    // Allow queued PCM (including the final partial frame) to reach the service
    // before asking it to finalize. The deadline also bounds backpressure waits.
    this.finishTimer = setTimeout(() => this.complete(), 9500);
    if (this.frames.length) this.drain();
    else this.sendFinish();
  }

  resume() {
    if (this.stopped || this.finishing || !this.options.active()) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.open();
    } else if (this.ready && Date.now() - this.lastPong > 45_000) {
      this.recover('实时语音连接暂时中断');
    }
  }

  private disconnect() {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.drainTimer) clearTimeout(this.drainTimer);
    this.connectTimer = this.heartbeatTimer = this.drainTimer = null;
    this.ready = false;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    try { if (socket.readyState < 2) socket.close(1000, 'Session replaced'); } catch { /* Already closed. */ }
  }

  private open() {
    if (this.stopped || this.finishing) return;
    if (!this.options.active()) { this.stop(); return; }
    this.disconnect();
    this.relayReady = this.sessionCreated = this.updateSent = false;
    let socket: WebSocket;
    try { socket = new WebSocket(this.options.url); } catch { this.recover('无法连接实时语音服务'); return; }
    this.socket = socket;
    const current = () => this.socket === socket && !this.stopped;
    this.connectTimer = setTimeout(() => { if (current()) this.recover('实时语音连接超时'); }, 20_000);
    socket.onopen = () => { if (current()) this.send({ type: 'init', connection: this.options.connection || undefined }); };
    socket.onmessage = message => {
      if (!current()) return;
      if (!this.finishing && !this.options.active()) { this.stop(); return; }
      try { this.receive(JSON.parse(String(message.data))); } catch { this.recover('实时语音服务返回了无法识别的数据'); }
    };
    socket.onerror = () => { if (current()) this.recover('实时语音网络连接中断'); };
    socket.onclose = () => {
      if (!current()) return;
      if (this.finishing) this.complete();
      else this.recover('实时语音连接已关闭');
    };
  }

  private send(value: RealtimeEvent) {
    if (this.socket?.readyState !== 1) return false;
    try { this.socket.send(JSON.stringify(value)); return true; }
    catch { if (!this.finishing) this.recover('实时音频发送中断'); return false; }
  }

  private sendEvent(event: RealtimeEvent) {
    return this.send({ type: 'event', event: { event_id: crypto.randomUUID(), ...event } });
  }

  private receive(raw: unknown) {
    if (!raw || typeof raw !== 'object') return;
    const event = raw as RealtimeEvent;
    if (event.type === 'interview_pig.pong') { this.lastPong = Date.now(); return; }
    if (event.type === 'error' || event.type === 'interview_pig.relay_error' || event.type === 'conversation.item.input_audio_transcription.failed') {
      const detail = event.error as { message?: string } | undefined;
      const message = typeof event.message === 'string' ? event.message : detail?.message || '实时语音服务暂不可用';
      if (this.finishing) { this.complete(); return; }
      if (retryableAsrError(event)) this.recover(message);
      else this.fail(message);
      return;
    }
    if (event.type === 'interview_pig.relay_ready') this.relayReady = true;
    if (event.type === 'session.created') this.sessionCreated = true;
    if (this.relayReady && this.sessionCreated && !this.updateSent && !this.finishing) {
      this.updateSent = true;
      this.sendEvent({ type: 'session.update', session: {
        modalities: ['text'], input_audio_format: 'pcm', sample_rate: 16_000,
        turn_detection: { type: 'server_vad', threshold: 0, silence_duration_ms: 400 },
      } });
    }
    if (event.type === 'session.updated' && !this.finishing) {
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      this.ready = true;
      this.readyAt = this.lastPong = Date.now();
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        if (Date.now() - this.lastPong > 45_000) this.recover('实时语音连接心跳超时');
        else this.send({ type: 'ping' });
      }, 15_000);
      this.options.onReady();
      this.drain();
    }
    if (event.type === 'session.finished') {
      if (this.finishing) this.complete();
      else this.recover('语音服务会话已结束');
      return;
    }
    this.options.onEvent(event);
  }

  private drain() {
    if (this.drainTimer || !this.ready || this.stopped || this.finishSent || !this.frames.length) return;
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      // Small bursts catch up after reconnect without flooding the relay.
      for (let count = 0; count < 2 && this.ready && this.frames.length && (this.socket?.bufferedAmount || 0) < 128_000; count++) {
        if (!this.sendEvent({ type: 'input_audio_buffer.append', audio: this.frames[0] })) break;
        this.frames.shift();
      }
      if (this.frames.length) this.drain();
      else if (this.finishing) this.sendFinish();
    }, 100);
  }

  private sendFinish() {
    if (this.finishSent || this.stopped) return;
    this.finishSent = true;
    if (!this.sendEvent({ type: 'session.finish' })) this.complete();
  }

  private recover(message: string) {
    if (this.stopped || this.finishing || this.retryTimer) return;
    if (!this.options.active()) { this.stop(); return; }
    if (this.ready && Date.now() - this.readyAt >= 30_000) this.attempts = 0;
    this.disconnect();
    if (++this.attempts > 6) { this.fail(`${message}。自动重连多次未成功，请检查网络或语音配置后重新开启收音。`); return; }
    this.options.onReconnecting(this.attempts);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, Math.min(500 * 2 ** (this.attempts - 1), 8000));
  }

  private fail(message: string) { this.stop(); this.options.onError(message); }
  private complete() { this.stop(); this.options.onFinished(); }
}
