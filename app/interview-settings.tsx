"use client";

import { useState } from 'react';
import { ALargeSmall, AudioLines, Bot, Camera, ChevronDown, ExternalLink, Languages, Mic, PencilLine, Settings, X } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { defaultKeywords, type InterviewPreferences } from '@/lib/interview-preferences';

type Props = {
  value: InterviewPreferences;
  onChange: (value: InterviewPreferences) => void;
  model: string;
  aiReady?: boolean;
  mode?: 'computer' | 'phone' | 'mock' | 'written';
  onModelSettings: () => void;
  inline?: boolean;
};

const sentencePauseOptions = [
  { value: 800, label: '灵敏', hint: '0.8 秒' },
  { value: 1400, label: '标准', hint: '1.4 秒' },
  { value: 2200, label: '稳健', hint: '2.2 秒' },
] as const;

export default function InterviewSettings({ value, onChange, model, aiReady, mode, onModelSettings, inline }: Props) {
  const [open, setOpen] = useState(false);
  const [editingKeywords, setEditingKeywords] = useState(false);
  const [keywordText, setKeywordText] = useState('');
  const voiceTriggerAvailable = mode !== 'phone' && mode !== 'mock';
  const update = <K extends keyof InterviewPreferences>(key: K, next: InterviewPreferences[K]) => onChange({ ...value, [key]: next });
  const toggle = (key: 'voiceTrigger' | 'translateQuestion' | 'translateAnswer' | 'followQuestion' | 'screenshotAuto' | 'multiScreenshot' | 'autoAnswer' | 'brief', title: string, description: string, Icon: typeof Mic) => (
    <div className="interview-setting-row">
      <Icon size={19} aria-hidden="true" />
      <div><strong>{title}</strong><p>{description}</p></div>
      <Switch checked={value[key]} onCheckedChange={checked => update(key, checked)} aria-label={title} />
    </div>
  );
  const content = <>
    <div className="settings-popover-title"><strong>面试设置</strong><span>自动保存到此设备</span>{!inline && <button className="icon-button" aria-label="关闭面试设置" onClick={() => setOpen(false)}><X size={17} /></button>}</div>
    <div className="interview-setting-row"><ALargeSmall size={19} /><div><strong>面试内容字号</strong><p>当前：{value.fontSize}，立即应用于问题、转写和答案</p></div><select aria-label="字号" value={value.fontSize} onChange={e => update('fontSize', e.target.value as InterviewPreferences['fontSize'])}>{['小号', '标准', '大号'].map(option => <option key={option}>{option}</option>)}</select></div>
    <details className="setting-details sentence-pause-details"><summary><AudioLines size={19} /><div><strong>分句停顿</strong><p>当前：{(value.sentencePauseMs / 1000).toFixed(1)} 秒，期间继续说话会自动合并</p></div><ChevronDown size={17} /></summary><div className="setting-inset sentence-pause-setting"><div className="sentence-pause-options" role="group" aria-label="分句停顿时间">{sentencePauseOptions.map(option=><button type="button" key={option.value} className={value.sentencePauseMs===option.value?'selected':''} aria-pressed={value.sentencePauseMs===option.value} onClick={()=>update('sentencePauseMs',option.value)}><strong>{option.label}</strong><span>{option.hint}</span></button>)}</div><p>说话中出现短暂停顿时继续等待并合并；停顿达到所选时间后，才作为一条完整消息提交。问题仍被拆开时请选择“稳健”。</p></div></details>
    <details className="setting-details"><summary><Bot size={19} /><div><strong>答题 AI 模型</strong><p>当前：{model}</p></div><ChevronDown size={17} /></summary><div className="setting-inset"><label>当前使用的模型<select value="current" aria-label="答题 AI 模型" onChange={e => { if(e.target.value === "configure") { setOpen(false); onModelSettings(); } }}><option value="current">{model}</option><option value="configure">配置其他模型…</option></select></label><button className="text-button" onClick={() => { setOpen(false); onModelSettings(); }}>配置 DeepSeek / 自定义模型 <ExternalLink size={14} /></button></div></details>
    {mode !== 'mock' && <div className="setting-section">
      {voiceTriggerAvailable && toggle('voiceTrigger', '语音触发答题', '麦克风识别到你的关键词后，回答最近的面试官问题', Mic)}
      {voiceTriggerAvailable && value.voiceTrigger && <div className="setting-inset keyword-editor"><div className="keyword-heading"><span>触发关键词</span><button className="text-button" onClick={() => { setKeywordText(value.keywords.join('\n')); setEditingKeywords(!editingKeywords); }}><PencilLine size={15} />自定义</button></div>
        {editingKeywords ? <><label htmlFor="trigger-keywords">每行一个，最多 30 个</label><textarea id="trigger-keywords" rows={6} maxLength={1800} value={keywordText} onChange={e => setKeywordText(e.target.value)} /><div className="keyword-edit-actions"><button className="secondary" onClick={() => { update('keywords', [...defaultKeywords]); setEditingKeywords(false); }}>恢复默认</button><button className="primary" onClick={() => { update('keywords', [...new Set(keywordText.split('\n').map(s => s.trim().slice(0, 60)).filter(Boolean))].slice(0, 30)); setEditingKeywords(false); }}>保存关键词</button></div></> : <><p>中文关键词</p><div className="keyword-chips">{value.keywords.filter(k => /[\u4e00-\u9fff]/.test(k)).map(k => <span key={k}>{k}</span>)}</div><p>英文 / 其他关键词</p><div className="keyword-chips">{value.keywords.filter(k => !/[\u4e00-\u9fff]/.test(k)).map(k => <span key={k}>{k}</span>)}</div>{!value.keywords.length && <p>尚未设置关键词，请点击“自定义”添加。</p>}</>}
      </div>}
      {toggle('autoAnswer', mode === 'phone' ? '通话成句后自动答题' : '面试官说完自动答题', mode === 'phone' ? '手机用同一麦克风收音，双方发言都可能触发' : '完整问题成句后约 1.3 秒生成回答', Mic)}
    </div>}
    {aiReady === false && <p className="setting-model-note">翻译和回答偏好会在配置 AI 模型后应用。当前可查看固定练习示例。</p>}
    <div className="setting-section">
      {toggle('translateQuestion', '问题翻译', '在生成的回答中附上问题翻译', Languages)}
      {value.translateQuestion && <label className="setting-inline-label"><span>问题目标语言</span><select aria-label="问题翻译目标语言" value={value.questionTranslationLanguage} onChange={e => update('questionTranslationLanguage', e.target.value as InterviewPreferences['questionTranslationLanguage'])}>{['中文', 'English', '日本語'].map(s => <option key={s}>{s}</option>)}</select></label>}
      {toggle('translateAnswer', '答案翻译', '在答案后附上指定语言的翻译', Languages)}
      {value.translateAnswer && <label className="setting-inline-label"><span>答案目标语言</span><select aria-label="答案翻译目标语言" value={value.answerTranslationLanguage} onChange={e => update('answerTranslationLanguage', e.target.value as InterviewPreferences['answerTranslationLanguage'])}>{['中文', 'English', '日本語'].map(s => <option key={s}>{s}</option>)}</select></label>}
      {toggle('followQuestion', '答案语言跟随问题', '自动匹配问题使用的语言', Languages)}
    </div>
    <details className="setting-details"><summary><PencilLine size={19} /><div><strong>答题偏好</strong><p>设置简要回答、回答长度和回答风格</p></div><ChevronDown size={17} /></summary><div className="setting-inset">{toggle('brief', '显示简要回答', '先给出可以直接表达的核心回答', Bot)}<label>回答长度<select aria-label="回答长度" value={value.answerLength} onChange={e => update('answerLength', e.target.value as InterviewPreferences['answerLength'])}>{['精简', '标准', '详细'].map(s => <option key={s}>{s}</option>)}</select></label><label>回答风格<select aria-label="回答风格" value={value.answerStyle} onChange={e => update('answerStyle', e.target.value as InterviewPreferences['answerStyle'])}>{['自然口语', '条理清晰', 'STAR 结构'].map(s => <option key={s}>{s}</option>)}</select></label></div></details>
    {mode !== 'mock' && <>
      <div className="setting-section">{toggle('screenshotAuto', '截屏自动答题', '截图或上传完成 3 秒后提交这批图片', Camera)}{toggle('multiScreenshot', '多图截屏答题', '开启后可追加图片，每题最多 4 张', Camera)}</div>
      <details className="setting-details"><summary><Camera size={19} /><div><strong>截屏答题偏好</strong><p>自定义截图或上传图片的回答要求</p></div><ChevronDown size={17} /></summary><div className="setting-inset"><label>回答要求<textarea aria-label="截屏答题偏好" rows={4} maxLength={1000} value={value.screenshotPreference} onChange={e => update('screenshotPreference', e.target.value)} /></label><p>图片答题需要支持图片输入的模型。</p></div></details>
    </>}
  </>;
  if (inline) return <section className="panel inline-interview-settings">{content}</section>;
  return <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><button className="secondary workspace-settings-button"><Settings size={16} />设置</button></PopoverTrigger><PopoverContent align="end" sideOffset={8} className="interview-settings-popover" aria-label="面试设置">{content}</PopoverContent></Popover>;
}
