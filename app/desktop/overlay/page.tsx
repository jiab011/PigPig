"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Grip, Loader2, Minus, Plus, Shield, SlidersHorizontal, X, Zap } from 'lucide-react';
import { AnswerContent } from '@/components/answer-content';
import { splitDesktopAnswer, type AudioCapturePreview, type DesktopOverlayState } from '@/lib/desktop-overlay';
import './overlay.css';

const appearanceKey = 'pig-overlay-appearance';
const defaults = { background: 0, text: 100, font: 20 };
const resizeKeys: Record<string, [number, number] | undefined> = {
  ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24],
};
type Appearance = typeof defaults;

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(appearanceKey);
    if (!saved) return defaults;
    const [background, text, font] = saved.split(',').map(Number);
    if (background >= 0 && background <= 100 && text >= 1 && text <= 100) return { background, text, font: font >= 12 && font <= 40 ? font : defaults.font };
  } catch {}
  return defaults;
}

function CaptureLine({ label, source }: { label: string; source: AudioCapturePreview }) {
  const preview = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (preview.current) preview.current.scrollTop = preview.current.scrollHeight;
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
  const detailText = parts?.details.replace(/^\s*#{1,3}\s+(?:详细回答|detailed answer)\s*(?:\r?\n|$)/i, '').trim();
  const transcription = state?.transcription;
  const canResize = state && !!window.pigOverlay?.resize;
  const captureProtectionAvailable = !!state && (state.captureProtectionAvailable
    ?? window.pigOverlay?.captureProtectionAvailable ?? !navigator.userAgent.includes('Mac'));
  const controls = state?.inputControls;
  const style = { '--overlay-background-opacity': appearance.background / 100, '--overlay-text-opacity': appearance.text / 100, '--answer-font-size': appearance.font + 'px' } as CSSProperties;

  function updateAppearance(next: Appearance) {
    setAppearance(next);
    try { localStorage.setItem(appearanceKey, [next.background, next.text, next.font].join(',')); } catch {}
  }

  function beginResize(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (window.pigOverlay?.resizeDrag) {
      window.pigOverlay.resizeDrag('start');
      return;
    }
    resizeStart.current = { x: event.screenX, y: event.screenY, width: window.innerWidth, height: window.innerHeight };
  }

  function resize(event: PointerEvent<HTMLButtonElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (window.pigOverlay?.resizeDrag) {
      window.pigOverlay.resizeDrag('move');
      return;
    }
    const start = resizeStart.current;
    if (start) window.pigOverlay?.resize?.(start.width + event.screenX - start.x, start.height + event.screenY - start.y);
  }

  function endResize() {
    resizeStart.current = null;
    window.pigOverlay?.resizeDrag?.('end');
  }

  return <main className="desktop-overlay" data-font-size={state?.fontSize} style={style}>
    <header className="desktop-overlay-header">
      <div className="desktop-overlay-topline">
        <div className="desktop-overlay-header-actions">
          <div className="desktop-overlay-font-controls" aria-label="悬浮窗独立字号">
            <button type="button" aria-label="减小悬浮窗字号" disabled={appearance.font <= 12} onClick={() => updateAppearance({ ...appearance, font: appearance.font - 1 })}><Minus size={15} /></button>
            <output>{appearance.font}px</output>
            <button type="button" aria-label="增大悬浮窗字号" disabled={appearance.font >= 40} onClick={() => updateAppearance({ ...appearance, font: appearance.font + 1 })}><Plus size={15} /></button>
          </div>
          {state && <details className="desktop-overlay-appearance" onKeyDown={event => {
            if (event.key === 'Escape' && !controls?.recording) { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
          }}>
            <summary aria-label="悬浮窗设置" title="透明度与全局快捷键"><SlidersHorizontal size={17} /></summary>
            <div className="desktop-overlay-appearance-panel">
              <label>背景不透明度 <output>{appearance.background}%</output>
                <input type="range" min="0" max="100" value={appearance.background} aria-label="背景不透明度" onChange={event => updateAppearance({ ...appearance, background: Number(event.target.value) })} />
              </label>
              <label>文字不透明度 <output>{appearance.text}%</output>
                <input type="range" min="1" max="100" value={appearance.text} aria-label="文字不透明度" onChange={event => updateAppearance({ ...appearance, text: Number(event.target.value) })} />
              </label>
              <button type="button" onClick={() => updateAppearance(defaults)}>恢复默认</button>
              {controls && <section className="desktop-overlay-input-settings" aria-label="全局控制">
                <span>快答快捷键</span>
                <button type="button" className="desktop-overlay-record" aria-pressed={controls.recording}
                  disabled={!controls.available || !controls.permission || !controls.running}
                  onClick={() => window.pigOverlay?.startHotkeyRecording?.()}>
                  {controls.recording ? '请按键或点击鼠标按钮…' : controls.binding.label + ' · 点击修改'}
                </button>
                {controls.recording && <button type="button" onPointerDown={() => window.pigOverlay?.cancelHotkeyRecording?.()} onClick={() => window.pigOverlay?.cancelHotkeyRecording?.()}>取消录入</button>}
                <small>支持键盘、组合键、鼠标左/右/中键与侧键，保留原按键操作。</small>
                <button type="button" onClick={() => window.pigOverlay?.resetQuickShortcut?.()}>恢复快答快捷键</button>
                <label className="desktop-overlay-global-scroll"><input type="checkbox" checked={controls.globalScroll}
                  onChange={event => window.pigOverlay?.setGlobalScroll?.(event.target.checked)} />全局滚轮</label>
                <small>鼠标在其他窗口上时，悬浮窗也随滚轮滚动。</small>
                {!controls.available && <p className="desktop-overlay-input-hint">此客户端暂不支持全局控制。</p>}
                {controls.available && !controls.permission && <><p className="desktop-overlay-input-hint">允许“输入监控”后，全局快捷键和滚轮才会生效。</p>
                  <button type="button" onClick={() => window.pigOverlay?.requestInputAccess?.()}>允许全局控制</button>
                  <button type="button" onClick={() => window.pigOverlay?.openInputSettings?.()}>打开输入监控设置</button></>}
                {controls.permission && <small role="status">{controls.running ? '全局控制已启用' : '全局控制尚未启动，可重新打开悬浮窗重试。'}</small>}
              </section>}
            </div>
          </details>}
          <button type="button" className="desktop-overlay-close" aria-label="关闭悬浮窗" onClick={() => window.pigOverlay?.close()}><X size={17} /></button>
        </div>
      </div>
      {transcription && <section className="desktop-overlay-live" aria-label="实时转写预览">
        <CaptureLine label="面试官" source={transcription.system} />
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
          <span className="desktop-overlay-section-label">简略回答</span>
          <AnswerContent text={parts.preview} />
          {detailText && <section className="desktop-overlay-details" aria-label="详细回答"><span className="desktop-overlay-section-label">详细回答</span><AnswerContent text={detailText} /></section>}
        </article> : !state.busy && <p className="desktop-overlay-empty">有转写后点击「快答」，口语回答会显示在这里。</p>}
      </> : <p className="desktop-overlay-empty">请从PigPig桌面客户端的电脑面试页打开悬浮窗。</p>}
    </div>
    {state && <footer className="desktop-overlay-actions">
      <button type="button" data-pig-capture-control disabled={!captureProtectionAvailable}
        aria-pressed={captureProtectionAvailable ? state.protectedFromCapture : undefined}
        title={captureProtectionAvailable ? '切换当前悬浮窗的捕获保护' : '当前客户端无法启用悬浮窗捕获保护。'}
        onClick={() => window.pigOverlay?.setProtection(!state.protectedFromCapture)}>
        <Shield size={15} />{!captureProtectionAvailable ? '捕获保护不可用' : state.protectedFromCapture ? '悬浮窗保护已开启' : '开启悬浮窗保护'}
      </button>
      <button type="button" disabled={state.busy} onClick={() => window.pigOverlay?.quickAnswer(state.sessionId)}><Zap size={16} />快答</button>
      {canResize && <button className="desktop-overlay-resize" type="button" aria-label="调整悬浮窗大小" title="拖动或按方向键调整窗口大小"
        onPointerDown={beginResize} onPointerMove={resize} onLostPointerCapture={endResize}
        onKeyDown={event => {
          const movement = resizeKeys[event.key];
          if (!movement) return;
          event.preventDefault();
          window.pigOverlay?.resize?.(window.innerWidth + movement[0], window.innerHeight + movement[1]);
        }}><Grip size={15} /></button>}
    </footer>}
  </main>;
}
