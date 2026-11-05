"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Grip, Loader2, Pin, Shield, SlidersHorizontal, X, Zap } from 'lucide-react';
import { AnswerContent } from '@/components/answer-content';
import { splitDesktopAnswer, type AudioCapturePreview, type DesktopOverlayState } from '@/lib/desktop-overlay';
import './overlay.css';

const appearanceKey = 'pig-overlay-appearance';
const defaults = { background: 0, text: 100 };
const resizeKeys: Record<string, [number, number] | undefined> = {
  ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24],
};
type Appearance = typeof defaults;

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(appearanceKey);
    if (!saved) return defaults;
    const [background, text] = saved.split(',').map(Number);
    if (background >= 0 && background <= 100 && text >= 25 && text <= 100) return { background, text };
  } catch {}
  return defaults;
}

function CaptureLine({ label, source }: { label: string; source: AudioCapturePreview }) {
  const preview = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (preview.current) preview.current.scrollLeft = preview.current.scrollWidth;
  }, [source.text]);

  return <div className="desktop-overlay-capture-line" title={source.text ? source.status + ' · ' + source.text : source.status}>
    <span>{label}</span>
    <span className="desktop-overlay-capture-status">{source.status}</span>
    {source.text && <span className="desktop-overlay-capture-text" ref={preview}>{source.text}</span>}
  </div>;
}

export default function DesktopOverlay() {
  const [state, setState] = useState<DesktopOverlayState | null>(null);
  const [appearance, setAppearance] = useState(defaults);
  const resizeStart = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  useEffect(() => window.pigOverlay?.onState(setState), []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAppearance(readAppearance()));
    return () => cancelAnimationFrame(frame);
  }, []);
  const parts = state?.answer && splitDesktopAnswer(state.answer.text);
  const transcription = state?.transcription;
  const canSwitchTranscription = state && !!window.pigOverlay?.setTranscription;
  const canResize = state && !!window.pigOverlay?.resize;
  const style = { '--overlay-background-opacity': appearance.background / 100, '--overlay-text-opacity': appearance.text / 100 } as CSSProperties;

  function updateAppearance(next: Appearance) {
    setAppearance(next);
    try { localStorage.setItem(appearanceKey, next.background + ',' + next.text); } catch {}
  }

  function beginResize(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStart.current = { x: event.screenX, y: event.screenY, width: window.innerWidth, height: window.innerHeight };
  }

  function resize(event: PointerEvent<HTMLButtonElement>) {
    const start = resizeStart.current;
    if (start) window.pigOverlay?.resize?.(start.width + event.screenX - start.x, start.height + event.screenY - start.y);
  }

  return <main className="desktop-overlay" data-font-size={state?.fontSize} style={style}>
    <header className="desktop-overlay-header">
      <div className="desktop-overlay-topline">
        <div className="desktop-overlay-title"><Pin size={15} /><span>面试猪 · 悬浮窗</span></div>
        <div className="desktop-overlay-header-actions">
          {state && transcription && canSwitchTranscription && <button type="button" className="desktop-overlay-switch" role="switch"
            aria-checked={transcription.active} aria-label="实时转写" disabled={transcription.pending || (!transcription.available && !transcription.active)}
            title={transcription.available ? '开启或停止两路音频转写' : '请先在工作台配置语音服务'}
            onClick={() => window.pigOverlay?.setTranscription?.(state.sessionId, !transcription.active)}>
            <span>实时转写</span><span className="desktop-overlay-switch-track" aria-hidden="true" />
          </button>}
          {state && <details className="desktop-overlay-appearance" onKeyDown={event => {
            if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
          }}>
            <summary aria-label="调节透明度" title="调节透明度"><SlidersHorizontal size={17} /></summary>
            <div className="desktop-overlay-appearance-panel">
              <label>背景不透明度 <output>{appearance.background}%</output>
                <input type="range" min="0" max="100" value={appearance.background} aria-label="背景不透明度" onChange={event => updateAppearance({ ...appearance, background: Number(event.target.value) })} />
              </label>
              <label>文字不透明度 <output>{appearance.text}%</output>
                <input type="range" min="25" max="100" value={appearance.text} aria-label="文字不透明度" onChange={event => updateAppearance({ ...appearance, text: Number(event.target.value) })} />
              </label>
              <button type="button" onClick={() => updateAppearance(defaults)}>恢复默认</button>
            </div>
          </details>}
          <button type="button" aria-label="关闭悬浮窗" onClick={() => window.pigOverlay?.close()}><X size={17} /></button>
        </div>
      </div>
      {transcription && <section className="desktop-overlay-live" aria-label="实时转写预览">
        <CaptureLine label="面试官" source={transcription.system} />
        <CaptureLine label="我" source={transcription.microphone} />
      </section>}
    </header>
    <div className="desktop-overlay-body">
      {state ? <>
        <section className="desktop-overlay-question" aria-label="最新面试官问题">
          <span>最新面试官问题</span>
          <p>{state.latestQuestion || '等待系统音频转写…'}</p>
        </section>
        {state.busy && <p className="desktop-overlay-status" role="status"><Loader2 size={16} className="spin" /> 正在整理回答{state.pendingQuestion && ' · ' + state.pendingQuestion}</p>}
        {state.notice && <p className="desktop-overlay-status" role="status">{state.notice}</p>}
        {state.answer && parts ? <article key={state.answer.id} className="desktop-overlay-answer">
          <span>回答对应的问题</span>
          <h2>{state.answer.question}</h2>
          <span className="desktop-overlay-spoken">可以直接这样说</span>
          <AnswerContent text={parts.preview} />
          {parts.details && <details><summary>查看详细回答</summary><AnswerContent text={parts.details} /></details>}
        </article> : !state.busy && <p className="desktop-overlay-empty">有转写后点击「快答」，口语回答会显示在这里。</p>}
      </> : <p className="desktop-overlay-empty">请从面试猪 Windows 客户端的电脑面试页打开悬浮窗。</p>}
    </div>
    {state && <footer className="desktop-overlay-actions">
      <button type="button" aria-pressed={state.protectedFromCapture} title="由 Windows 请求捕获保护，效果取决于共享或录屏方式" onClick={() => window.pigOverlay?.setProtection(!state.protectedFromCapture)}>
        <Shield size={15} />{state.protectedFromCapture ? '捕获保护已开启' : '开启捕获保护'}
      </button>
      <button type="button" disabled={state.busy} onClick={() => window.pigOverlay?.quickAnswer(state.sessionId)}><Zap size={16} />快答</button>
      {canResize && <button className="desktop-overlay-resize" type="button" aria-label="调整悬浮窗大小" title="拖动或按方向键调整窗口大小"
        onPointerDown={beginResize} onPointerMove={resize} onLostPointerCapture={() => { resizeStart.current = null; }}
        onKeyDown={event => {
          const movement = resizeKeys[event.key];
          if (!movement) return;
          event.preventDefault();
          window.pigOverlay?.resize?.(window.innerWidth + movement[0], window.innerHeight + movement[1]);
        }}><Grip size={15} /></button>}
    </footer>}
  </main>;
}
