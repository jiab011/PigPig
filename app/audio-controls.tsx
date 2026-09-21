"use client";

import type { AsrConnection, AsrMode, RealtimeAsrConnection } from '@/lib/asr';
import { TranscriptAccumulator } from '@/lib/transcript';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Camera, CircleDot, Loader2, Mic, Monitor, Square } from 'lucide-react';
import { toast } from 'sonner';

type AudioState = 'idle' | 'connecting' | 'live' | 'finalizing';
export type AudioControlsHandle = { start: (activation: Promise<boolean>) => Promise<boolean>; flush: () => boolean };

function eventId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
}

function pcm16Base64(samples: Int16Array) {
  const bytes = new Uint8Array(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    bytes[index * 2] = value & 0xff;
    bytes[index * 2 + 1] = (value >> 8) & 0xff;
  }
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x4000) {
    text += String.fromCharCode(...bytes.subarray(index, index + 0x4000));
  }
  return btoa(text);
}

class PcmChunker {
  private queued = new Float32Array(0);
  private position = 0;
  private readonly ratio: number;

  constructor(sourceRate: number, private readonly targetRate = 16_000) {
    this.ratio = sourceRate / targetRate;
  }

  push(input: Float32Array) {
    const merged = new Float32Array(this.queued.length + input.length);
    merged.set(this.queued);
    merged.set(input, this.queued.length);
    this.queued = merged;

    const values: number[] = [];
    while (this.position + 1 < this.queued.length) {
      const before = Math.floor(this.position);
      const progress = this.position - before;
      const sample =
        this.queued[before] * (1 - progress) + this.queued[before + 1] * progress;
      values.push(Math.max(-1, Math.min(1, sample)));
      this.position += this.ratio;
    }
    const consumed = Math.min(Math.floor(this.position), this.queued.length);
    if (consumed > 0) {
      this.queued = this.queued.slice(consumed);
      this.position -= consumed;
    }
    return values;
  }
}

const workletSource = `
class InterviewPigMonoProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channels = inputs[0];
    if (!channels || !channels.length || !channels[0]) return true;
    const result = new Float32Array(channels[0].length);
    for (let sample = 0; sample < result.length; sample += 1) {
      let total = 0;
      for (let channel = 0; channel < channels.length; channel += 1) {
        total += channels[channel][sample] || 0;
      }
      result[sample] = total / channels.length;
    }
    this.port.postMessage(result.buffer, [result.buffer]);
    return true;
  }
}
registerProcessor('interview-pig-mono-pcm', InterviewPigMonoProcessor);
`;

type Props = {
  ref?: Ref<AudioControlsHandle>;
  captureLabel?: string;
  captureSource?: 'display' | 'microphone';
  captureAllowed: boolean;
  compact?: boolean;
  connection: AsrConnection | null;
  enabled: boolean;
  mode?: AsrMode | null;
  onImage: (image: string) => void;
  onTranscript: (text: string) => void;
  ready: boolean;
  sentencePauseMs?: number;
  sessionId: string;
  showScreenshot?: boolean;
};

export default function AudioControls({
  ref,
  ready,
  mode,
  onTranscript,
  onImage,
  sessionId,
  enabled,
  captureAllowed,
  connection,
  captureSource = 'display',
  compact = false,
  showScreenshot = true,
  captureLabel,
  sentencePauseMs = 1400,
}: Props) {
  const [state, setState] = useState<AudioState>('idle');
  const [processing, setProcessing] = useState(false);
  const [preview, setPreview] = useState('');
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState('');
  const [level, setLevel] = useState(0);
  const generation = useRef(0);
  const levelTime = useRef(0);
  const connectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useImperativeHandle(ref, () => ({
    start: activation => stateRef.current === 'idle' ? startAudio(activation) : Promise.resolve(false),
    flush: () => commitSentence(),
  }));
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const recorderTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFiles = useRef(Promise.resolve());
  const stopped = useRef(true);
  const callback = useRef(onTranscript);
  const stateRef = useRef<AudioState>('idle');
  const captureRealtime = useRef(false);
  const socket = useRef<WebSocket | null>(null);
  const context = useRef<AudioContext | null>(null);
  const source = useRef<MediaStreamAudioSourceNode | null>(null);
  const processor = useRef<AudioWorkletNode | null>(null);
  const mute = useRef<GainNode | null>(null);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedItems = useRef(new Set<string>());
  const relayReady = useRef(false);
  const sessionCreated = useRef(false);
  const sessionUpdateSent = useRef(false);
  const pcmBuffer = useRef<number[]>([]);
  const sentence = useRef(new TranscriptAccumulator());
  const sentencePartial = useRef('');
  const sentenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentencePause = useRef(sentencePauseMs);
  const resolvedMode = mode ?? connection?.mode ?? null;
  const enabledRef = useRef(enabled);
  const mountedRef = useRef(true);

  useEffect(() => { enabledRef.current = enabled; }, [enabled]);
  useEffect(() => { sentencePause.current = sentencePauseMs; }, [sentencePauseMs]);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  useEffect(() => {
    callback.current = onTranscript;
  }, [onTranscript]);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  function clearRecorderTimer() {
    if (recorderTimer.current) clearTimeout(recorderTimer.current);
    recorderTimer.current = null;
  }

  function releaseDisplayStream() {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }

  function releaseAudioGraph() {
    try {
      source.current?.disconnect();
      processor.current?.disconnect();
      mute.current?.disconnect();
    } catch {
      // Disconnecting a completed media graph is harmless.
    }
    source.current = null;
    processor.current = null;
    mute.current = null;
    const audioContext = context.current;
    context.current = null;
    if (audioContext && audioContext.state !== 'closed') void audioContext.close();
  }

  function clearRealtimeSocket() {
    if (finishTimer.current) clearTimeout(finishTimer.current);
    finishTimer.current = null;
    const current = socket.current;
    socket.current = null;
    if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) current.close(1000, 'Finished');
  }

  function clearSentenceTimer() {
    if (sentenceTimer.current) clearTimeout(sentenceTimer.current);
    sentenceTimer.current = null;
  }

  function clearSentence() {
    clearSentenceTimer();
    sentence.current.clear();
    sentencePartial.current = '';
    setBuffering(false);
    setPreview('');
  }

  function commitSentence() {
    clearSentenceTimer();
    const text = sentence.current.take(sentencePartial.current);
    sentencePartial.current = '';
    setBuffering(false);
    setPreview('');
    if (text) callback.current(text);
    return Boolean(text);
  }

  function scheduleSentenceCommit(delay = sentencePause.current) {
    clearSentenceTimer();
    sentenceTimer.current = setTimeout(commitSentence, Math.max(300, Math.min(3000, delay)));
  }

  function showPartialSentence(text: string) {
    sentencePartial.current = text;
    setPreview(sentence.current.preview(text));
    if (sentence.current.pending) scheduleSentenceCommit();
  }

  function queueSentence(text: string, serverWaitedForSilence = true) {
    sentencePartial.current = '';
    setPreview(sentence.current.add(text));
    setBuffering(true);
    // The realtime service already waited about 400 ms of silence before completing this fragment.
    scheduleSentenceCommit(sentencePause.current - (serverWaitedForSilence ? 400 : 0));
  }

  function resetRealtime() {
    if (connectTimer.current) clearTimeout(connectTimer.current);
    connectTimer.current = null;
    captureRealtime.current = false;
    releaseAudioGraph();
    releaseDisplayStream();
    clearRealtimeSocket();
    relayReady.current = false;
    sessionCreated.current = false;
    sessionUpdateSent.current = false;
    pcmBuffer.current = [];
    clearSentence();
    setState('idle');
    stateRef.current = 'idle';
    setLevel(0);
  }

  function stopFileCapture() {
    stopped.current = true;
    clearRecorderTimer();
    if (recorder.current?.state === 'recording') recorder.current.stop();
    recorder.current = null;
    releaseDisplayStream();
    setState('idle');
    setProcessing(false);
  }

  function stopEverything() {
    generation.current += 1;
    stopped.current = true;
    stopFileCapture();
    resetRealtime();
  }

  function reportError(message: string) { setError(message); toast.error(message); }

  // Browser capture owns external resources and must be disposed when the active session changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => stopEverything(), [sessionId]);
  // The session can end while a display-capture permission remains active.
  useEffect(() => {
    if (enabled) return;
    const timer = window.setTimeout(() => stopEverything(), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  async function transcribe(blob: Blob, asr: Extract<AsrConnection, { mode: 'transcription' }> | null) {
    if (blob.size < 1200 || stopped.current) return;
    setProcessing(true);
    try {
      const form = new FormData();
      if (asr) form.set('connection', JSON.stringify({ baseUrl: asr.baseUrl, apiKey: asr.apiKey, model: asr.model }));
      form.set('audio', blob, blob.type.includes('mp4') ? 'audio.mp4' : 'audio.webm');
      const response = await fetch('/api/transcribe', { method: 'POST', body: form });
      const result = (await response.json()) as { text?: string; error?: string };
      if (!response.ok) throw Error(result.error);
      if (result.text && !stopped.current) queueSentence(result.text, false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '共享音频识别失败');
      stopFileCapture();
    } finally {
      setProcessing(false);
    }
  }

  function startFileCapture(displayStream: MediaStream, asr: Extract<AsrConnection, { mode: 'transcription' }> | null) {
    const audio = new MediaStream(displayStream.getAudioTracks());
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((value) => MediaRecorder.isTypeSupported(value));
    const segment = () => {
      if (stopped.current) return;
      const next = new MediaRecorder(audio, type ? { mimeType: type } : undefined);
      recorder.current = next;
      const chunks: BlobPart[] = [];
      next.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      next.onstop = () => {
        const blob = new Blob(chunks, { type: next.mimeType });
        if (!stopped.current) {
          pendingFiles.current = pendingFiles.current.then(() => transcribe(blob, asr));
          segment();
        }
      };
      next.start();
      recorderTimer.current = setTimeout(() => {
        if (next.state === 'recording') next.stop();
      }, 8_000);
    };
    segment();
  }

  function sendRealtimeEvent(event: Record<string, unknown>) {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(JSON.stringify({ type: 'event', event: { event_id: eventId(), ...event } }));
    return true;
  }

  function sendSessionUpdate() {
    if (!relayReady.current || !sessionCreated.current || sessionUpdateSent.current) return;
    sessionUpdateSent.current = true;
    sendRealtimeEvent({
      type: 'session.update',
      session: {
        modalities: ['text'],
        input_audio_format: 'pcm',
        sample_rate: 16_000,
        turn_detection: { type: 'server_vad', threshold: 0, silence_duration_ms: 400 },
      },
    });
  }

  function sendPcm(samples: Int16Array) {
    if (!captureRealtime.current) return;
    sendRealtimeEvent({ type: 'input_audio_buffer.append', audio: pcm16Base64(samples) });
  }

  function flushPcm() {
    if (!pcmBuffer.current.length) return;
    const pcm = new Int16Array(1600);
    for (let index = 0; index < pcmBuffer.current.length; index += 1) {
      pcm[index] = Math.round(Math.max(-1, Math.min(1, pcmBuffer.current[index])) * 0x7fff);
    }
    pcmBuffer.current = [];
    sendPcm(pcm);
  }

  async function beginPcmCapture(displayStream: MediaStream) {
    if (!captureRealtime.current || !displayStream.getAudioTracks().length) return;
    if (!window.AudioContext || !window.AudioWorkletNode) {
      throw Error('当前浏览器不支持实时音频处理，请使用新版 Edge 或 Chrome。');
    }
    const audioContext = new AudioContext();
    context.current = audioContext;
    const moduleUrl = URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' }));
    try {
      await audioContext.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
    if (!captureRealtime.current) return;
    const streamSource = audioContext.createMediaStreamSource(new MediaStream(displayStream.getAudioTracks()));
    const worklet = new AudioWorkletNode(audioContext, 'interview-pig-mono-pcm');
    const silentOutput = audioContext.createGain();
    silentOutput.gain.value = 0;
    const chunker = new PcmChunker(audioContext.sampleRate);
    worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (!captureRealtime.current) return;
      const samples = new Float32Array(event.data);
      if (performance.now() - levelTime.current > 150) {
        levelTime.current = performance.now();
        setLevel(Math.min(100, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 400));
      }
      pcmBuffer.current.push(...chunker.push(samples));
      while (pcmBuffer.current.length >= 1600) {
        const pcm = new Int16Array(1600);
        for (let index = 0; index < pcm.length; index += 1) {
          pcm[index] = Math.round(Math.max(-1, Math.min(1, pcmBuffer.current[index])) * 0x7fff);
        }
        pcmBuffer.current = pcmBuffer.current.slice(1600);
        sendPcm(pcm);
      }
    };
    streamSource.connect(worklet);
    worklet.connect(silentOutput);
    silentOutput.connect(audioContext.destination);
    source.current = streamSource;
    processor.current = worklet;
    mute.current = silentOutput;
    await audioContext.resume();
    setState('live');
  }

  function finishRealtime() {
    if (stateRef.current === 'idle' || stateRef.current === 'finalizing') return;
    flushPcm();
    captureRealtime.current = false;
    releaseAudioGraph();
    releaseDisplayStream();
    setState('finalizing');
    if (!sendRealtimeEvent({ type: 'session.finish' })) {
      commitSentence();
      resetRealtime();
      return;
    }
    finishTimer.current = setTimeout(() => { commitSentence(); resetRealtime(); }, 6_500);
  }

  function handleRealtimeEvent(raw: unknown, displayStream: MediaStream) {
    if (!raw || typeof raw !== 'object') return;
    const event = raw as Record<string, unknown>;
    if (event.type === 'error' || event.type === 'conversation.item.input_audio_transcription.failed') {
      const detail = event.error as { message?: string } | undefined;
      commitSentence();
      reportError(detail?.message || '语音模型拒绝了识别请求，请检查模型和接口配置。');
      resetRealtime(); return;
    }
    if (event.type === 'interview_pig.relay_ready') {
      relayReady.current = true;
      sendSessionUpdate();
      return;
    }
    if (event.type === 'interview_pig.relay_error') {
      commitSentence();
      reportError(typeof event.message === 'string' ? event.message : '实时转写连接失败。');
      resetRealtime();
      return;
    }
    if (event.type === 'session.created') {
      sessionCreated.current = true;
      sendSessionUpdate();
      return;
    }
    if (event.type === 'session.updated') {
      if (connectTimer.current) clearTimeout(connectTimer.current);
      connectTimer.current = null;
      if (context.current || !captureRealtime.current) return;
      void beginPcmCapture(displayStream).catch((error) => {
        toast.error(error instanceof Error ? error.message : '无法启动实时音频处理。');
        resetRealtime();
      });
      return;
    }
    if (event.type === 'conversation.item.input_audio_transcription.text') {
      const text = `${typeof event.text === 'string' ? event.text : ''}${typeof event.stash === 'string' ? event.stash : ''}`.trim();
      if (text) showPartialSentence(text);
      return;
    }
    if (event.type === 'conversation.item.input_audio_transcription.completed') {
      const transcript = typeof event.transcript === 'string' ? event.transcript.trim() : '';
      const item = typeof event.item_id === 'string' ? event.item_id : transcript;
      if (transcript && item && !completedItems.current.has(item)) {
        completedItems.current.add(item);
        queueSentence(transcript);
      }
      return;
    }
    if (event.type === 'session.finished') { commitSentence(); resetRealtime(); }
  }

  function startRealtime(displayStream: MediaStream, asr: RealtimeAsrConnection | null) {
    captureRealtime.current = true;
    completedItems.current.clear();
    clearSentence();
    relayReady.current = false;
    sessionCreated.current = false;
    sessionUpdateSent.current = false;
    pcmBuffer.current = [];
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const relay = new WebSocket(`${scheme}//${location.host}/api/asr/realtime`);
    socket.current = relay;
    connectTimer.current = setTimeout(() => {
      reportError('实时语音连接超时，请检查服务地址、模型、Key 和网络。');
      resetRealtime();
    }, 20000);
    relay.onopen = () => {
      relay.send(JSON.stringify({ type: 'init', connection: asr || undefined }));
    };
    relay.onmessage = (message) => {
      try {
        handleRealtimeEvent(JSON.parse(String(message.data)), displayStream);
      } catch {
        commitSentence();
        toast.error('实时转写返回了无法识别的数据。');
        resetRealtime();
      }
    };
    relay.onerror = () => {
      if (stateRef.current !== 'idle') reportError('实时转写网络连接失败，请重新开始收音。');
    };
    relay.onclose = () => {
      if (socket.current === relay && stateRef.current !== 'idle') {
        if (stateRef.current !== 'finalizing') reportError('实时转写连接已关闭，请重新开始收音。');
        commitSentence();
        resetRealtime();
      }
    };
  }

  async function startAudio(activation?: Promise<boolean>): Promise<boolean> {
    if (stateRef.current !== 'idle') {
      if (resolvedMode === 'realtime') finishRealtime();
      else { commitSentence(); stopFileCapture(); }
      return false;
    }
    if (!ready || !resolvedMode) {
      reportError('请先在模型与语音设置中配置语音转写服务。');
      return false;
    }
    const captureGeneration = ++generation.current;
    setError('');
    stateRef.current = 'connecting';
    setState('connecting');
    try {
      const inputStream = captureSource === 'microphone'
        ? await navigator.mediaDevices.getUserMedia({
            audio: {
              autoGainControl: true,
              echoCancellation: true,
              noiseSuppression: true,
            },
          })
        : await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true,
            systemAudio: 'include',
            surfaceSwitching: 'include',
          } as DisplayMediaStreamOptions);
      const allowed = activation ? await activation : enabledRef.current;
      if (!mountedRef.current || !allowed || captureGeneration !== generation.current) {
        inputStream.getTracks().forEach(track => track.stop());
        if (captureGeneration === generation.current) resetRealtime();
        return false;
      }
      if (!inputStream.getAudioTracks().length) {
        inputStream.getTracks().forEach((track) => track.stop());
        reportError(captureSource === 'microphone' ? '没有检测到可用麦克风。' : '没有共享音频。请选择有音频的标签页或整个屏幕，并勾选“共享音频”。');
        resetRealtime();
        return false;
      }
      stream.current = inputStream;
      for (const track of inputStream.getTracks()) {
        track.addEventListener('ended', () => {
          if (resolvedMode === 'realtime') finishRealtime();
          else stopFileCapture();
        });
      }
      if (resolvedMode === 'realtime') {
        stopped.current = false;
        setState('connecting');
        startRealtime(inputStream, connection?.mode === 'realtime' ? connection : null);
      } else {
        stopped.current = false;
        setState('live');
        startFileCapture(inputStream, connection?.mode === 'transcription' ? connection : null);
      }
      return true;
    } catch (error) {
      stopEverything();
      const cancelled = (error as DOMException).name === 'NotAllowedError';
      reportError(cancelled ? (captureSource === 'microphone' ? '麦克风未获授权，点击上方按钮可重试。' : '未开启系统音频共享，点击上方按钮可重试。') : captureSource === 'microphone' ? '无法启动麦克风，请检查设备及浏览器权限。' : '无法共享系统音频，请使用新版 Edge / Chrome，并选择共享音频。');
      return false;
    }
  }

  async function screenshot() {
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      try {
        const video = document.createElement('video');
        video.srcObject = displayStream;
        video.muted = true;
        await video.play();
        await new Promise<void>((resolve) => {
          if (video.readyState >= 2) resolve();
          else video.onloadeddata = () => resolve();
        });
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1600 / video.videoWidth);
        canvas.width = video.videoWidth * scale;
        canvas.height = video.videoHeight * scale;
        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) throw Error();
        canvasContext.drawImage(video, 0, 0, canvas.width, canvas.height);
        onImage(canvas.toDataURL('image/jpeg', 0.85));
        toast.success('截图已就绪，输入问题后发送');
      } finally {
        displayStream.getTracks().forEach((track) => track.stop());
      }
    } catch {
      toast.error('未获取截图。可以改为上传图片。');
    }
  }

  const isRealtime = resolvedMode === 'realtime';
  const isMicrophone = captureSource === 'microphone';
  const isActive = state !== 'idle';
  const status =
    state === 'connecting'
      ? '正在连接实时转写'
      : state === 'live'
        ? isRealtime
          ? '实时识别中'
          : processing
            ? '正在提交音频片段'
            : '正在识别音频'
        : state === 'finalizing'
          ? '正在收尾最后一句'
          : ready && resolvedMode
            ? isRealtime
              ? '服务已配置 · 尚未收音'
              : '音频转写已就绪'
            : '尚未配置语音转写';

  return (
    <div className={`audio-tools ${compact ? 'audio-tools-compact' : ''}`}>
      <div className="audio-tool-actions">
        <button
          aria-pressed={isActive}
          disabled={!enabled || state === 'finalizing'}
          onClick={() => void startAudio()}
          className={isActive ? 'active' : ''}
          title={captureLabel || (isMicrophone ? '使用麦克风测试实时转写' : isRealtime ? '共享系统音频并实时转写' : '共享系统音频')}
        >
          {state === 'connecting' || processing ? <Loader2 size={15} className="spin" /> : isActive ? <Square size={14} /> : isMicrophone ? <Mic size={15} /> : <Monitor size={15} />}
          {captureLabel ? `${isActive ? '停止' : ''}${captureLabel}` : state === 'finalizing' ? '正在收尾' : isActive ? isMicrophone ? '停止麦克风测试' : '停止共享音频' : isMicrophone ? '开始麦克风测试' : '浏览器音频'}
        </button>
        {showScreenshot && captureSource === 'display' && <button disabled={!enabled || !captureAllowed} onClick={screenshot} title="截取当前屏幕题目">
          <Camera size={15} />截图
        </button>}
      </div>
      {state === 'live' && isRealtime && <div className="audio-level"><meter aria-label={`${captureLabel || '音频'}输入音量`} min={0} max={100} value={level} /><span>{level > 2 ? '检测到音频' : '正在监听 · 暂无声音'}</span></div>}
      {error && <p className="audio-inline-error" role="alert">{error}</p>}
      <div className={`audio-asr-status ${state}`} role="status">
        <CircleDot size={13} />{status}
      </div>
      {preview && <p className="audio-preview"><span>{buffering ? '等待成句' : '识别中'}</span>{preview}</p>}
    </div>
  );
}
