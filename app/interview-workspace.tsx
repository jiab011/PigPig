"use client";

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, Bot, Camera, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, Copy, Download, FileText, Loader2, Mic, Pause, PiggyBank, Pin, Play, Send, ShieldCheck, Smartphone, Sparkles, Square, Upload, UserRound, X, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { AnswerContent } from '@/components/answer-content';
import { DesktopDownloadLink, desktopDownloadDescription } from '@/components/desktop-download';
import { useDesktopBridge } from '@/hooks/use-desktop-bridge';
import type { AudioCapturePreview, DesktopOverlaySnapshot } from '@/lib/desktop-overlay';
import AudioControls, { type AudioControlsHandle } from './audio-controls';
import InterviewSettings from './interview-settings';
import { matchesVoiceTrigger, type InterviewPreferences } from '@/lib/interview-preferences';
import type { Connection } from '@/lib/connection';
import type { AsrConnection, AsrMode } from '@/lib/asr';
import { TranscriptDelivery } from '@/lib/transcript';
import type { Document, InterviewMethod, Message, Session, Transcript } from '@/lib/types';

type Attachment = { id: string; data: string; name: string };
type Props = {
  visible: boolean;
  session: Session;
  documents: Document[];
  connection: Connection | null;
  asrConnection: AsrConnection | null;
  asrMode: AsrMode | null;
  aiReady: boolean;
  serverModel?: string;
  preferences: InterviewPreferences;
  onPreferences: (value: InterviewPreferences) => void;
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<boolean>;
  onStatus: (next: Session['status']) => Promise<boolean>;
  onExit: () => void;
  onModelSettings: () => void;
  onExport: (session: Session) => void;
};

const mockQuestions = ['请结合应聘岗位，做一个两分钟的自我介绍。', '介绍一个最有挑战的项目，你的职责是什么？', '遇到团队意见不一致时，你会如何处理？', '请介绍一次失败的经历，以及你从中学到了什么。', '你为什么想应聘这个岗位？'];
const screenshotQuestion = '请以图片中的题目为准，分析并给出答案。';
const formatTime = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
const speakerName = { me: '我', interviewer: '面试官', phone: '手机端面试对话', manual: '手动输入' };
const fontScale = {
  小号: { answer: '14px', transcript: '13px', content: '12px', meta: '10px' },
  标准: { answer: '17px', transcript: '15px', content: '14px', meta: '12px' },
  大号: { answer: '22px', transcript: '19px', content: '17px', meta: '14px' },
} as const;

export function latestVoiceQuestion(transcripts: Transcript[], method: InterviewMethod = 'computer') {
  const speaker = method === 'phone' ? 'phone' : 'interviewer';
  return [...transcripts].reverse().find(item => item.speaker === speaker)?.text || '';
}

const idleCapture: AudioCapturePreview = { state: 'idle', status: '尚未收音', text: '' };

export default function InterviewWorkspace(props: Props) {
  const { visible, session, documents, connection, asrConnection, asrMode, aiReady, serverModel, preferences, onPreferences, onUpdate, onStatus, onExit, onModelSettings, onExport } = props;
  const [input, setInput] = useState('');
  const [images, setImages] = useState<Attachment[]>([]);
  const [transcripts, setTranscripts] = useState<Transcript[]>(session.transcripts || []);
  const [unsavedTranscripts, setUnsavedTranscripts] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState(session.messages.at(-1)?.id || '');
  const [busy, setBusy] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState('');
  const [answerNotice, setAnswerNotice] = useState('');
  const [unsavedAnswer, setUnsavedAnswer] = useState<Message | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [imageAutoPaused, setImageAutoPaused] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [desktopSystem, setDesktopSystem] = useState(idleCapture);
  const [desktopMic, setDesktopMic] = useState(idleCapture);
  const [countdown, setCountdown] = useState(0);
  const [mobileTranscriptSize, setMobileTranscriptSize] = useState(34);
  const systemAudio = useRef<AudioControlsHandle>(null);
  const microphoneAudio = useRef<AudioControlsHandle>(null);
  const transcriptBody = useRef<HTMLDivElement>(null);
  const roomColumns = useRef<HTMLDivElement>(null);
  const mobileTranscriptSizeRef = useRef(34);
  const latest = useRef(props);
  const transcriptRef = useRef(transcripts);
  const imageRef = useRef(images);
  const inputRef = useRef(input);
  const pendingVoiceIds = useRef(new Set<string>());
  const busyRef = useRef(false);
  const preparingAnswer = useRef(false);
  const changingStatus = useRef(false);
  const setTranscriptionRef = useRef<(enabled: boolean) => void>(() => {});
  const alive = useRef(true);
  const request = useRef<AbortController | null>(null);
  const automaticTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTrigger = useRef(0);
  const transcriptDelivery = useRef(new TranscriptDelivery());
  const askRef = useRef<(question?: string, fromTranscript?: boolean, voiceIds?: string[]) => Promise<void>>(async () => {});
  useEffect(() => {
    latest.current = props;
    imageRef.current = images;
    inputRef.current = input;
  }, [props, images, input]);
  const running = session.status === 'active';
  const complete = session.status === 'complete';
  const phoneInterview = session.mode === 'interview' && session.interviewMethod === 'phone';
  const mock = session.mode === 'mock';
  const desktop = useDesktopBridge();
  const desktopSessionId = visible && session.mode === 'interview' && !phoneInterview && !complete ? session.id : '';
  const desktopQuestion = desktop && desktopSessionId ? latestVoiceQuestion(transcripts) : '';
  const messages = unsavedAnswer ? [...session.messages.filter(m => m.id !== unsavedAnswer.id), unsavedAnswer] : session.messages;
  const selectedIndex = Math.max(0, messages.findIndex(m => m.id === selectedId));
  const selected = messages.find(m => m.id === selectedId) || messages.at(-1);
  const activeIndex = selected ? messages.findIndex(m => m.id === selected.id) : selectedIndex;
  const resume = documents.find(d => d.id === session.resumeId);
  const model = connection?.model || (aiReady ? serverModel || '服务端已配置模型' : '练习示例');
  const selectedFontScale = fontScale[preferences.fontSize];
  const fontStyle = {
    '--answer-font-size': selectedFontScale.answer,
    '--transcript-font-size': selectedFontScale.transcript,
    '--room-content-font-size': selectedFontScale.content,
    '--room-meta-font-size': selectedFontScale.meta,
  } as CSSProperties;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; request.current?.abort(); if (automaticTimer.current) clearTimeout(automaticTimer.current); };
  }, []);
  useEffect(() => {
    const saved = Number(window.localStorage.getItem('pig-mobile-transcript-size'));
    if (Number.isFinite(saved) && saved >= 22 && saved <= 55) applyMobileSplit(saved, true);
  }, []);
  useEffect(() => { transcriptBody.current?.scrollTo({ top: transcriptBody.current.scrollHeight, behavior: 'instant' }); }, [transcripts.length]);
  useEffect(() => { if ((!running || !visible) && automaticTimer.current) clearTimeout(automaticTimer.current); }, [running, visible]);
  useEffect(() => {
    if (!desktop || !desktopSessionId) return;
    const unsubscribeAnswer = desktop.onQuickAnswer(id => { if (id === desktopSessionId) void askRef.current(undefined, true); });
    const unsubscribeNotice = desktop.onNotice(message => toast.info(message));
    const onTranscription = (event: Event) => {
      const request = (event as CustomEvent<{ sessionId: string; enabled: boolean }>).detail;
      if (request?.sessionId === desktopSessionId && typeof request.enabled === 'boolean') setTranscriptionRef.current(request.enabled);
    };
    window.addEventListener('pig:room:transcription', onTranscription);
    return () => {
      unsubscribeAnswer();
      unsubscribeNotice();
      window.removeEventListener('pig:room:transcription', onTranscription);
      desktop.clear(desktopSessionId);
    };
  }, [desktop, desktopSessionId]);
  useEffect(() => {
    if (!desktop || !desktopSessionId) return;
    const snapshot: DesktopOverlaySnapshot = {
      sessionId: desktopSessionId,
      latestQuestion: desktopQuestion,
      pendingQuestion: busy ? pendingQuestion : '',
      busy: busy || statusBusy,
      notice: answerNotice,
      fontSize: preferences.fontSize,
      answer: selected ? { id: selected.id, question: selected.question, text: selected.answer } : null,
      transcription: {
        active: running && [desktopSystem, desktopMic].some(source => source.state !== 'idle' && source.state !== 'finalizing'),
        available: !!asrMode,
        pending: statusBusy || desktopSystem.state === 'finalizing' || desktopMic.state === 'finalizing',
        system: desktopSystem,
        microphone: desktopMic,
      },
    };
    desktop.publish(snapshot);
  }, [desktop, desktopSessionId, desktopQuestion, pendingQuestion, busy, statusBusy, answerNotice, preferences.fontSize, selected, running, asrMode, desktopSystem, desktopMic]);
  useEffect(() => {
    if (!images.length || !preferences.screenshotAuto || imageAutoPaused || capturing || uploading || busy || complete || !visible) {
      const reset = setTimeout(() => setCountdown(0), 0);
      return () => clearTimeout(reset);
    }
    const reset = setTimeout(() => setCountdown(3), 0);
    const clock = setInterval(() => setCountdown(value => Math.max(0, value - 1)), 1000);
    const timer = setTimeout(() => { if (imageRef.current.length) void askRef.current(); }, 3000);
    return () => { clearTimeout(reset); clearInterval(clock); clearTimeout(timer); };
  }, [images, preferences.screenshotAuto, imageAutoPaused, capturing, uploading, busy, complete, visible]);

  function applyMobileSplit(value: number, commit = false) {
    const next = Math.min(55, Math.max(22, value));
    mobileTranscriptSizeRef.current = next;
    roomColumns.current?.style.setProperty('--mobile-transcript-size', `${next}%`);
    if (commit) {
      setMobileTranscriptSize(next);
      window.localStorage.setItem('pig-mobile-transcript-size', String(next));
    }
  }

  function resizeMobileSplit(clientY: number) {
    const bounds = roomColumns.current?.getBoundingClientRect();
    if (!bounds?.height) return;
    applyMobileSplit(((clientY - bounds.top) / bounds.height) * 100);
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!latest.current.visible) return;
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        void askRef.current();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast.success('已复制'); } catch { toast.error('复制失败，请手动选择文本'); }
  }

  async function persistTranscript(item: Transcript) {
    const ok = await latest.current.onUpdate(session.id, { action: 'transcript', transcript: item });
    if (alive.current) setUnsavedTranscripts(ids => ok ? ids.filter(id => id !== item.id) : [...new Set([...ids, item.id])]);
  }

  function replaceTranscript(item: Transcript) {
    const exists = transcriptRef.current.some(transcript => transcript.id === item.id);
    transcriptRef.current = exists
      ? transcriptRef.current.map(transcript => transcript.id === item.id ? item : transcript)
      : [...transcriptRef.current, item];
    if (alive.current) setTranscripts(transcriptRef.current);
  }

  function appendTranscript(text: string, speaker: Transcript['speaker']) {
    const item: Transcript = { id: crypto.randomUUID(), text: text.slice(0, 12000), speaker, time: new Date().toISOString() };
    replaceTranscript(item);
    void persistTranscript(item);
    return item;
  }

  function pendingVoice() {
    const items = transcriptRef.current.filter(item => pendingVoiceIds.current.has(item.id));
    return { question: items.map(item => item.text).join(' ').slice(-12000), ids: items.map(item => item.id) };
  }

  function scheduleAutomaticAnswer() {
    const current = latest.current;
    if (!current.visible || current.session.status !== 'active' || !current.preferences.autoAnswer || current.session.mode === 'mock') return;
    if (automaticTimer.current) clearTimeout(automaticTimer.current);
    automaticTimer.current = setTimeout(() => {
      const next = latest.current;
      if (!next.visible || next.session.status !== 'active' || !next.preferences.autoAnswer || busyRef.current || changingStatus.current) return;
      const pending = pendingVoice();
      if (pending.question) void askRef.current(pending.question, true, pending.ids);
    }, 1300);
  }

  function handleFinalTranscript({ id, text, speaker }: Transcript) {
    const current = latest.current;
    if (!alive.current || !current.visible) return;
    if (speaker === 'interviewer' || speaker === 'phone') {
      if (speaker === 'phone') pendingVoiceIds.current.clear();
      pendingVoiceIds.current.add(id);
      scheduleAutomaticAnswer();
    } else if (current.session.mode === 'mock') {
      setInput(value => `${value}${value ? ' ' : ''}${text}`);
    } else if (current.session.status === 'active' && current.preferences.voiceTrigger && !changingStatus.current && matchesVoiceTrigger(text, current.preferences.keywords) && Date.now() - lastTrigger.current > 4000) {
      const pending = pendingVoice();
      const question = pending.question || latestVoiceQuestion(transcriptRef.current, current.session.interviewMethod);
      if (question && !busyRef.current) { lastTrigger.current = Date.now(); void askRef.current(question, true, pending.ids); }
      else if (!question) toast.info('已识别触发词，但尚未捕获面试官问题，请确认系统音频正在识别。');
    }
  }

  async function refineTranscript(item: Transcript) {
    let finalItem: Transcript;
    try {
      const current = latest.current;
      const response = await fetch('/api/transcript/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
          sessionId: session.id,
          text: item.text,
          speaker: item.speaker,
          recent: transcriptRef.current.filter(transcript => transcript.id !== item.id && transcript.correction !== 'pending').slice(-12),
          connection: current.connection || undefined,
        }),
      });
      const result = await response.json() as { text?: string; changed?: boolean; fallback?: boolean; reason?: string; error?: string };
      if (!response.ok || !result.text) throw Error(result.error || 'AI 纠错暂不可用');
      const corrected = result.text.trim().slice(0, 12000) || item.text;
      const changed = Boolean(result.changed && corrected !== item.text);
      finalItem = {
        ...item,
        text: changed ? corrected : item.text,
        originalText: changed ? item.text : undefined,
        correction: result.fallback ? 'failed' : changed ? 'corrected' : 'unchanged',
        correctionNote: result.fallback ? (result.reason || 'AI 纠错暂不可用，已保留原始识别') : changed ? (result.reason || '已结合面试上下文修正识别文本') : 'AI 已复核，未发现需要修改的内容',
      };
    } catch {
      finalItem = { ...item, originalText: undefined, correction: 'failed', correctionNote: 'AI 纠错暂不可用，已保留原始识别' };
    }
    replaceTranscript(finalItem);
    return finalItem;
  }

  function receiveTranscript(value: string, speaker: 'me' | 'interviewer' | 'phone') {
    const current = latest.current;
    const text = value.trim();
    if (!alive.current || !current.visible || !text || current.session.status !== 'active') return;
    if (!current.aiReady) {
      transcriptDelivery.current.enqueue(appendTranscript(text, speaker), handleFinalTranscript);
      return;
    }
    const item: Transcript = {
      id: crypto.randomUUID(),
      text: text.slice(0, 12000),
      speaker,
      time: new Date().toISOString(),
      originalText: text.slice(0, 12000),
      correction: 'pending',
      correctionNote: 'AI 正在快速复核，原始识别仍可直接快答',
    };
    replaceTranscript(item);
    const fallback: Transcript = { ...item, originalText: undefined, correction: 'failed', correctionNote: 'AI 纠错尚未完成，已保留原始识别' };
    const stored = persistTranscript(fallback);
    const correction = refineTranscript(item);
    transcriptDelivery.current.enqueue(item, handleFinalTranscript, correction);
    void correction.then(async finalItem => {
      await stored;
      await persistTranscript(finalItem);
    });
  }

  async function ask(question?: string, fromTranscript = false, voiceIds?: string[]) {
    const current = latest.current;
    if (busyRef.current || preparingAnswer.current || !current.visible || current.session.status === 'complete' || (!fromTranscript && (capturing || uploading))) return;
    if (unsavedAnswer) {
      const message = '请回工作台重试保存上一条回答，再继续提问。';
      setAnswerNotice(message);
      toast.error(message);
      return;
    }
    setAnswerNotice('');
    const attached = !fromTranscript && current.session.mode !== 'mock' ? [...imageRef.current] : [];
    const hasTypedQuestion = Boolean(inputRef.current.trim());
    if (question === undefined && !hasTypedQuestion && !attached.length && current.session.mode !== 'mock') {
      preparingAnswer.current = true;
      try {
        const audio = current.session.interviewMethod === 'phone' ? microphoneAudio : systemAudio;
        audio.current?.flush();
        await transcriptDelivery.current.ready();
      } finally { preparingAnswer.current = false; }
      if (!alive.current || busyRef.current || !latest.current.visible || latest.current.session.status === 'complete') return;
    }
    const pending = pendingVoice();
    const recentVoiceQuestion = latestVoiceQuestion(transcriptRef.current, current.session.interviewMethod);
    const capturedQuestion = current.session.interviewMethod === 'phone' ? recentVoiceQuestion : pending.question || recentVoiceQuestion;
    const submitted = (question ?? (inputRef.current.trim() || (attached.length ? screenshotQuestion : current.session.mode !== 'mock' ? capturedQuestion : ''))).trim();
    const consumedIds = voiceIds ?? (question === undefined && !hasTypedQuestion && !attached.length ? pending.ids : []);
    if (!submitted) {
      const message = current.session.mode === 'interview'
        ? current.session.interviewMethod === 'phone'
          ? '尚未识别到面试声音，请确认手机麦克风已开启。'
          : '尚未识别到面试官问题，请确认系统音频已开启。'
        : current.session.mode === 'mock'
          ? '请先说出或输入你的回答。'
          : '请先输入题目或上传题目截图。';
      setAnswerNotice(message);
      toast.info(message);
      return;
    }
    if (automaticTimer.current) clearTimeout(automaticTimer.current);
    if (attached.length) setImageAutoPaused(true);
    const prompt = current.session.mode === 'mock' ? `面试官问题：${mockQuestions[current.session.messages.length % mockQuestions.length]}\n\n我的回答：${submitted}` : submitted;
    if (!fromTranscript && (hasTypedQuestion || (question !== undefined && !attached.length))) appendTranscript(submitted, 'manual');
    busyRef.current = true;
    setBusy(true);
    setPendingQuestion(prompt);
    const controller = new AbortController();
    request.current = controller;
    let generated: Message | null = null;
    let saved = false;
    try {
      const response = await fetch('/api/answer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ question: prompt, sessionId: session.id, action: current.session.mode === 'mock' ? 'feedback' : 'answer', images: attached.map(image => image.data), connection: current.connection || undefined, preferences: current.preferences, transcripts: transcriptRef.current.slice(-24) }),
      });
      const result = await response.json() as { answer?: string; source?: string; error?: string };
      if (!response.ok || !result.answer) throw Error(result.error || '回答生成失败，请重试');
      generated = { id: crypto.randomUUID(), question: prompt, answer: result.answer, source: result.source || 'AI', time: new Date().toISOString() };
      saved = await current.onUpdate(session.id, { action: 'message', message: generated });
      if (!alive.current) return;
      setUnsavedAnswer(saved ? null : generated);
      if (!saved) setAnswerNotice('回答已生成，请回工作台重试保存。');
      setSelectedId(generated.id);
      if (hasTypedQuestion && !fromTranscript) setInput(value => value.trim() === submitted ? '' : value);
      if (attached.length) {
        imageRef.current = imageRef.current.filter(image => !attached.some(old => old.id === image.id));
        setImages(imageRef.current);
      }
      for (const id of consumedIds) pendingVoiceIds.current.delete(id);
    } catch (error) {
      if (alive.current && !controller.signal.aborted) {
        const message = error instanceof Error ? error.message : '生成失败，输入与截图已保留';
        setAnswerNotice(message);
        toast.error(message);
      }
    } finally {
      busyRef.current = false;
      if (alive.current) {
        setBusy(false);
        if (!generated) setCountdown(0);
        if (saved && pendingVoiceIds.current.size) scheduleAutomaticAnswer();
      }
    }
  }
  // Keep global shortcuts and capture callbacks attached while their behavior follows the latest render.
  useEffect(() => { askRef.current = ask; });

  async function toggleDesktopOverlay() {
    if (!desktop) return;
    try {
      if (!await desktop.toggle()) toast.info('请在电脑面试工作台中打开悬浮窗。');
    } catch { toast.error('打开悬浮窗失败，请重试。'); }
  }

  function addImage(data: string, name: string) {
    const previous = latest.current.preferences.multiScreenshot ? imageRef.current : [];
    if (previous.length >= 4) { toast.error('一道题最多添加 4 张截图'); return; }
    if (data.length + previous.reduce((sum, image) => sum + image.data.length, 0) > 7_000_000) { toast.error('截图总大小过大，请选择更小的图片'); return; }
    const next = [...previous, { id: crypto.randomUUID(), data, name }];
    imageRef.current = next;
    setAnswerNotice('');
    setImageAutoPaused(false);
    setImages(next);
  }

  async function uploadImages(files: FileList | null) {
    if (!files) return;
    setUploading(true);
    try {
      const selected = Array.from(files);
      const limit = preferences.multiScreenshot ? 4 - imageRef.current.length : 1;
      if (limit <= 0) { toast.info('一道题最多添加 4 张图片。'); return; }
      if (selected.length > limit) toast.info(`本次最多添加 ${limit} 张图片。`);
      for (const file of selected.slice(0, limit)) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) { toast.error('请选择 5MB 以内的 PNG、JPG 或 WebP 图片'); continue; }
        const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); }).catch(() => '');
        if (data && alive.current) addImage(data, file.name);
      }
    } finally {
      if (alive.current) setUploading(false);
    }
  }

  function removeImage(id: string) {
    imageRef.current = imageRef.current.filter(image => image.id !== id);
    setImages(imageRef.current);
    setAnswerNotice('');
  }

  async function screenshot() {
    if (!navigator.mediaDevices?.getDisplayMedia) { toast.error('当前浏览器不支持屏幕截图，请上传图片'); return; }
    setCapturing(true);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream; video.muted = true;
      await video.play();
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1800 / video.videoWidth);
      canvas.width = video.videoWidth * scale; canvas.height = video.videoHeight * scale;
      const context = canvas.getContext('2d');
      if (!context || !canvas.width) throw Error('无法获取截图');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (alive.current) addImage(canvas.toDataURL('image/jpeg', 0.85), `屏幕截图 ${imageRef.current.length + 1}`);
    } catch (error) { if (alive.current) toast.error(['NotAllowedError', 'AbortError'].includes((error as DOMException).name) ? '已取消截图' : '截图失败，请改为上传图片'); }
    finally { stream?.getTracks().forEach(track => track.stop()); if (alive.current) setCapturing(false); }
  }

  async function changeStatus(next: Session['status']) {
    if (changingStatus.current) return false;
    changingStatus.current = true;
    setStatusBusy(true);
    try {
      if (next !== 'active') {
        systemAudio.current?.flush();
        microphoneAudio.current?.flush();
      }
      // Request display capture directly in the click gesture, before awaiting I/O.
      const activation = onStatus(next);
      if (next === 'active' && asrMode) {
        if (session.mode !== 'mock' && !phoneInterview) await systemAudio.current?.start(activation);
        await microphoneAudio.current?.start(activation);
      } else if (next === 'active') toast.info(session.mode === 'interview' ? '面试已开始；尚未配置语音服务，语音转写暂不可用。' : '练习已开始；尚未配置语音服务，可继续使用文字输入。');
      return await activation;
    } finally {
      changingStatus.current = false;
      if (alive.current) setStatusBusy(false);
    }
  }

  async function leaveWorkspace(navigate: () => void) {
    if (busyRef.current || preparingAnswer.current) {
      toast.info('请等待当前回答完成。');
      return;
    }
    if (changingStatus.current || (running && !await changeStatus('ready'))) return;
    navigate();
  }

  async function setDesktopTranscription(enabled: boolean) {
    if (!desktopSessionId || changingStatus.current) return;
    if (!enabled) {
      systemAudio.current?.stop();
      microphoneAudio.current?.stop();
      return;
    }
    if (!asrMode) return;
    if (!running) {
      await changeStatus('active');
      return;
    }
    changingStatus.current = true;
    setStatusBusy(true);
    try {
      const activation = Promise.resolve(true);
      await systemAudio.current?.start(activation);
      if (alive.current && latest.current.visible && latest.current.session.status === 'active') {
        await microphoneAudio.current?.start(activation);
      }
    } finally {
      changingStatus.current = false;
      if (alive.current) setStatusBusy(false);
    }
  }
  useEffect(() => { setTranscriptionRef.current = enabled => void setDesktopTranscription(enabled); });

  return <div className="interview-room" data-font-size={preferences.fontSize} style={fontStyle}>
    <header className="room-header"><div className="room-title"><button className="icon-button" aria-label="返回面试列表" onClick={() => void leaveWorkspace(onExit)}><ArrowLeft size={20} /></button><h1>{session.title}</h1><ClipboardList size={17} className="muted" /></div><div className="room-header-actions"><span className={`room-timer ${running ? 'running' : ''}`}><i />{formatTime(session.duration)}</span>{desktop && desktopSessionId && <button type="button" className="secondary" title="显示或关闭悬浮窗 · Ctrl + Alt + P" onClick={() => void toggleDesktopOverlay()}><Pin size={16} />悬浮窗</button>}<InterviewSettings value={preferences} onChange={onPreferences} model={model} aiReady={aiReady} mode={mock ? 'mock' : phoneInterview ? 'phone' : session.mode === 'written' ? 'written' : 'computer'} onModelSettings={() => void leaveWorkspace(onModelSettings)} /><button className="primary" disabled={statusBusy || busy} onClick={() => changeStatus(running ? 'ready' : 'active')}>{statusBusy ? <Loader2 size={16} className="spin" /> : running ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}{mock ? running ? '暂停练习' : '开始练习' : running ? '暂停面试' : complete ? '继续面试' : '开始面试'}</button>{running && <button className="icon-button" title="结束面试" aria-label="结束面试" disabled={busy || statusBusy} onClick={() => changeStatus('complete')}><Square size={17} /></button>}</div></header>
    {!desktop && desktopSessionId && <div className="room-desktop-download"><span>{desktopDownloadDescription}</span><DesktopDownloadLink /></div>}
    <div ref={roomColumns} className="room-columns" style={{ '--mobile-transcript-size': `${mobileTranscriptSize}%` } as CSSProperties}>
      <section className="room-transcript" aria-label="实时语音与对话"><div className="room-strip transcript-strip"><ShieldCheck size={14} /><span>{phoneInterview ? aiReady ? '手机面试 · AI 会纠错并理解手机麦克风中的对话' : '手机面试 · PigPig运行在手机，仅使用手机麦克风' : aiReady ? 'AI 会智能纠错并结合上下文理解真实意图，原始识别可随时核对' : '系统音频是面试官，麦克风是我'}</span></div>
        <div className={`room-audio-sources ${phoneInterview ? 'phone-only' : ''}`}>{!phoneInterview && <AudioControls ref={systemAudio} sessionId={`${session.id}-system`} enabled={running && visible} captureAllowed={false} ready={!!asrMode} sentencePauseMs={preferences.sentencePauseMs} mode={asrMode} connection={asrConnection} onTranscript={text => receiveTranscript(text, 'interviewer')} onCapturePreview={desktop && desktopSessionId ? setDesktopSystem : undefined} onImage={() => {}} showScreenshot={false} captureLabel="系统音频 · 面试官" />}<AudioControls ref={microphoneAudio} sessionId={`${session.id}-mic`} enabled={running && visible} captureAllowed={false} ready={!!asrMode} sentencePauseMs={preferences.sentencePauseMs} mode={asrMode} connection={asrConnection} onTranscript={text => receiveTranscript(text, phoneInterview ? 'phone' : 'me')} onCapturePreview={desktop && desktopSessionId ? setDesktopMic : undefined} onImage={() => {}} showScreenshot={false} captureSource="microphone" captureLabel={phoneInterview ? '手机麦克风 · 面试对话' : '麦克风 · 我'} /></div>
        {!running && !complete && !transcripts.length && !session.messages.length && <div className={`room-capture-hint ${phoneInterview ? 'phone-hint' : ''}`}>{phoneInterview ? <><Smartphone size={14} />请在手机浏览器中使用本页面。点击“开始面试”后允许手机麦克风；通话时建议开启扬声器或免提，快答会读取最近一条转写。</> : mock ? '点击“开始练习”后可使用麦克风，也可直接输入回答。' : '点击“开始面试”后，分别开启系统音频和麦克风。'}</div>}
        <div className="room-transcript-scroll" ref={transcriptBody} aria-label="对话记录" role="log" aria-live="polite">
          {session.mode === 'mock' && !complete && <div className="mock-prompt"><span><Mic size={16} />第 {session.messages.length + 1} 题</span><h3>{mockQuestions[session.messages.length % mockQuestions.length]}</h3><p>先输入或说出你的回答，再点「获取反馈」。提交后进入下一道预设题。</p></div>}
          {(!transcripts.length ? session.messages.map(message => <article key={message.id} className="transcript-item manual"><div className="transcript-item-header"><UserRound size={19} /><span>问题</span><button onClick={() => setSelectedId(message.id)}>查看回答</button><button onClick={() => copy(message.question)}>复制</button></div><button className="transcript-bubble legacy-question" onClick={() => setSelectedId(message.id)}>{message.question}</button></article>) : transcripts.map(item => <article key={item.id} className={`transcript-item ${item.speaker}`}><div className="transcript-item-header"><span className="speaker-avatar">{item.speaker === 'me' ? <PiggyBank size={17} /> : item.speaker === 'interviewer' ? <UserRound size={17} /> : item.speaker === 'phone' ? <Smartphone size={16} /> : <PencilIcon />}</span><span>{speakerName[item.speaker]}</span><time>{new Date(item.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time>{item.correction && <span className={`transcript-correction ${item.correction}`} title={item.correctionNote}>{item.correction === 'pending' ? <Loader2 size={11} className="spin" /> : item.correction === 'corrected' || item.correction === 'unchanged' ? <Sparkles size={11} /> : <ShieldCheck size={11} />}{item.correction === 'pending' ? 'AI 理解中' : item.correction === 'corrected' ? 'AI 已纠错' : item.correction === 'unchanged' ? 'AI 已复核' : '保留原文'}</span>}<button onClick={() => copy(item.text)}>复制</button>{!mock && <button disabled={busy || complete} onClick={() => void ask(item.text, true, [item.id])}>快答</button>}</div><div className={`transcript-bubble ${item.correction === 'pending' ? 'is-correcting' : ''}`}>{item.text}</div>{item.originalText && item.originalText !== item.text && <details className="transcript-original"><summary>查看原始识别</summary><p>{item.originalText}</p>{item.correctionNote && <small>{item.correctionNote}</small>}</details>}{unsavedTranscripts.includes(item.id) && <button className="save-retry" onClick={() => void persistTranscript(item)}>此条尚未保存，点击重试</button>}</article>))}
          {!transcripts.length && !session.messages.length && session.mode !== 'mock' && <div className="room-empty transcript-placeholder">{phoneInterview ? <Smartphone size={32} /> : <Mic size={32} />}<h2>{phoneInterview ? '等待手机面试声音' : session.mode === 'interview' ? '准备好，开始交流' : '输入或上传题目'}</h2><p>{phoneInterview ? '在手机浏览器中允许麦克风；通话时建议开启扬声器或免提，识别后点击快答。' : session.mode === 'interview' ? '开启系统音频转写，快答会读取最近识别到的面试官问题。' : '在下方输入题目，或使用截图和图片上传识别题目。'}</p>{session.mode !== 'interview' && <div className="room-suggestions">{['请做一个简单的自我介绍', '介绍一个最有挑战的项目', '你的优势是什么？'].map(question => <button key={question} onClick={() => setInput(question)}>{question}<ChevronRight size={14} /></button>)}</div>}</div>}
        </div>
        {session.mode !== 'interview' && <form className="room-composer" onSubmit={event => { event.preventDefault(); void ask(); }}><label htmlFor="room-input" className="sr-only">{session.mode === 'mock' ? '输入你的回答' : '输入笔试题目'}</label><textarea id="room-input" disabled={complete} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(); } }} placeholder={session.mode === 'mock' ? '在这里输入你的回答，回车发送' : '在这里输入笔试题目，回车发送'} /><div className="room-composer-footer"><span>Shift + Enter 换行</span><button type="submit" className="icon-button" aria-label={mock ? '获取模拟反馈' : '发送题目'} disabled={busy || complete || (!input.trim() && !images.length)}><Send size={17} /></button></div></form>}
      </section>
      <div
        className="room-mobile-divider"
        role="separator"
        aria-label="调整实时对话与回答区域的高度"
        aria-orientation="horizontal"
        aria-valuemin={22}
        aria-valuemax={55}
        aria-valuenow={Math.round(mobileTranscriptSize)}
        tabIndex={0}
        title="上下拖动调整区域高度，双击恢复默认"
        onDoubleClick={() => applyMobileSplit(34, true)}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'Home' && event.key !== 'End') return;
          event.preventDefault();
          const next = event.key === 'Home' ? 22 : event.key === 'End' ? 55 : mobileTranscriptSizeRef.current + (event.key === 'ArrowUp' ? -4 : 4);
          applyMobileSplit(next, true);
        }}
        onPointerDown={event => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          resizeMobileSplit(event.clientY);
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) resizeMobileSplit(event.clientY);
        }}
        onPointerUp={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          applyMobileSplit(mobileTranscriptSizeRef.current, true);
        }}
        onPointerCancel={() => applyMobileSplit(mobileTranscriptSizeRef.current, true)}
      ><span aria-hidden="true" /></div>
      <section className="room-answer" aria-label="回答建议"><div className="room-strip answer-strip"><ShieldCheck size={14} /><span>{aiReady ? 'AI 生成回答，仅供参考，请仔细甄别' : '练习示例模式 · 配置模型后生成真实 AI 回答'}</span></div>
        <div className="room-answer-scroll" aria-live="polite">
          {complete && <div className="room-complete"><CheckCircle2 size={17} />面试已结束，记录已保存。<button onClick={() => onExport(session)}>导出记录</button></div>}
          {busy ? <article className="answer-sheet"><h2>{pendingQuestion}</h2><div className="answer-loading"><Loader2 size={23} className="spin" /><div><strong>正在整理回答…</strong><p>结合岗位、简历、知识库和最近对话</p></div></div></article> : selected ? <article className="answer-sheet"><h2>{selected.question}</h2><AnswerContent text={selected.answer} /><footer className="answer-sheet-footer"><span>{selected.source}</span><button className="text-button" onClick={() => copy(selected.answer)}><Copy size={14} />复制回答</button>{unsavedAnswer?.id === selected.id && <button className="save-retry" onClick={async () => { if (await onUpdate(session.id, { action: 'message', message: unsavedAnswer })) setUnsavedAnswer(null); }}>回答尚未保存 · 重试</button>}</footer></article> : <div className="room-empty answer-placeholder"><span className="room-ai-icon"><Bot size={38} /></span><h2>{mock ? '等你完成这道练习题' : '你的面试搭档，已就位'}</h2><p>{mock ? (aiReady ? '提交你的回答后，在这里查看口语改写和具体反馈。' : '提交后会显示固定的自查清单。连接 AI 模型后可获得针对你的反馈。') : <>选择左侧的问题，或点击下方“快答”。<br />简要回答和详细思路会出现在这里。</>}</p><div className="room-context"><span><FileText size={14} />{resume?.name || '未关联简历'}</span><span><ClipboardList size={14} />{session.role}</span>{session.jobDescription?.trim() && <span><ClipboardList size={14} />已关联职位 JD</span>}<span><Bot size={14} />{model}</span></div></div>}
        </div>
        {images.length > 0 && <div className="room-attachments">{images.map(image => <div className="room-attachment" key={image.id}><img src={image.data} alt={image.name} /><span>{image.name}</span><button className="icon-button" disabled={busy} aria-label={`移除${image.name}`} onClick={() => removeImage(image.id)}><X size={14} /></button></div>)}{countdown > 0 && <span className="screenshot-countdown">{countdown} 秒后自动提交图片<button onClick={() => { setImageAutoPaused(true); setCountdown(0); }}>取消本次</button></span>}<p className="room-photo-status" role="status">{answerNotice || (aiReady ? '图片已添加，点击「发送图片答题」。' : '图片已添加，需要配置支持图片输入的 AI 模型。 ')}</p></div>}
        <footer className="room-answer-toolbar"><div className="answer-pagination"><button className="icon-button" aria-label="上一条回答" disabled={busy || activeIndex <= 0} onClick={() => setSelectedId(messages[activeIndex - 1].id)}><ChevronLeft size={19} /></button><span>{messages.length ? activeIndex + 1 : 0} / {messages.length}</span><button className="icon-button" aria-label="下一条回答" disabled={busy || activeIndex >= messages.length - 1} onClick={() => setSelectedId(messages[activeIndex + 1].id)}><ChevronRight size={19} /></button></div><div className="room-answer-actions">{!mock && <><button className="secondary" disabled={complete || busy || capturing || uploading} onClick={() => void screenshot()}>{capturing ? <Loader2 size={16} className="spin" /> : <Camera size={16} />}截屏答题</button><label className={`secondary upload-answer ${busy || complete || capturing || uploading ? 'disabled' : ''}`} title="拍照或上传图片">{uploading ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}<span>上传</span><input aria-label="拍照或上传图片" type="file" accept="image/png,image/jpeg,image/webp" multiple={preferences.multiScreenshot} disabled={busy || complete || capturing || uploading} onChange={event => { void uploadImages(event.target.files); event.target.value = ''; }} /></label></>}<button className="primary quick-answer-main" disabled={busy || complete || capturing || uploading || (mock && !input.trim())} onClick={() => void ask()}>{busy ? <Loader2 size={17} className="spin" /> : <Zap size={17} />}{mock ? '获取反馈' : images.length ? '发送图片答题' : '快答'} <kbd>Ctrl + Enter</kbd></button></div><button className="icon-button room-export" aria-label="导出面试记录" onClick={() => onExport(session)}><Download size={17} /></button></footer>
      </section>
    </div>
  </div>;
}

function PencilIcon() { return <FileText size={17} />; }
