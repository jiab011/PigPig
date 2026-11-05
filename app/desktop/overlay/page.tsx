"use client";

import { useEffect, useState } from 'react';
import { Loader2, Pin, Shield, X, Zap } from 'lucide-react';
import { AnswerContent } from '@/components/answer-content';
import { splitDesktopAnswer, type DesktopOverlayState } from '@/lib/desktop-overlay';
import './overlay.css';

export default function DesktopOverlay() {
  const [state, setState] = useState<DesktopOverlayState | null>(null);
  useEffect(() => window.pigOverlay?.onState(setState), []);
  const parts = state?.answer && splitDesktopAnswer(state.answer.text);

  return <main className="desktop-overlay" data-font-size={state?.fontSize}>
    <header className="desktop-overlay-header">
      <span><Pin size={15} /> 面试猪 · 悬浮窗</span>
      <button type="button" aria-label="关闭悬浮窗" onClick={() => window.pigOverlay?.close()}><X size={17} /></button>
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
      <button type="button" className="primary" disabled={state.busy} onClick={() => window.pigOverlay?.quickAnswer(state.sessionId)}><Zap size={16} />快答</button>
    </footer>}
  </main>;
}
