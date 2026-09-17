"use client";

import { useState } from 'react';
import { Check, ExternalLink, KeyRound, Loader2, Radio, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import {
  realtimeAsrUrl,
  transcriptionAsrUrl,
  type AsrConnection,
  type AsrMode,
} from '@/lib/asr';
import { connectionUrl, type Connection } from '@/lib/connection';

type Props = {
  asr: AsrConnection | null;
  config: Connection | null;
  onAsrChange: (connection: AsrConnection | null) => void;
  onChange: (connection: Connection | null) => void;
  serverAsrMode?: AsrMode | null;
  serverReady: boolean;
};

export default function ModelSettings({
  config,
  onChange,
  asr,
  onAsrChange,
  serverReady,
  serverAsrMode,
}: Props) {
  const [url, setUrl] = useState(config?.baseUrl || 'https://api.deepseek.com');
  const [key, setKey] = useState(config?.apiKey || '');
  const [model, setModel] = useState(config?.model || 'deepseek-flash');
  const [testing, setTesting] = useState(false);
  const [asrMode, setAsrMode] = useState<AsrMode>(asr?.mode || 'realtime');
  const [asrUrl, setAsrUrl] = useState(
    asr?.baseUrl || 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime',
  );
  const [asrKey, setAsrKey] = useState(asr?.apiKey || '');
  const [asrModel, setAsrModel] = useState(
    asr?.model || 'qwen3-asr-flash-realtime',
  );

  function value(): Connection {
    if (!key.trim() || !model.trim()) throw Error('请填写 API Key 和模型名称');
    return { baseUrl: connectionUrl(url), apiKey: key.trim(), model: model.trim() };
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    try {
      onChange(value());
      toast.success('已应用到当前会话，可以开始提问');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function test() {
    setTesting(true);
    try {
      const connection = value();
      const response = await fetch('/api/connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw Error(data.error);
      onChange(connection);
      toast.success('连接测试成功，已应用配置');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setTesting(false);
    }
  }

  function switchAsrMode(next: AsrMode) {
    setAsrMode(next);
    if (next === 'realtime') {
      setAsrUrl(asr?.mode === 'realtime' ? asr.baseUrl : 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime');
      setAsrModel(asr?.mode === 'realtime' ? asr.model : 'qwen3-asr-flash-realtime');
    } else {
      setAsrUrl(asr?.mode === 'transcription' ? asr.baseUrl : 'https://api.openai.com/v1');
      setAsrModel(asr?.mode === 'transcription' ? asr.model : 'whisper-1');
    }
  }

  function applyAsr() {
    try {
      if (!asrKey.trim() || !asrModel.trim()) throw Error('请填写语音 API Key 和模型名称');
      if (asrMode === 'realtime') {
        onAsrChange({
          mode: 'realtime',
          baseUrl: realtimeAsrUrl(asrUrl),
          apiKey: asrKey.trim(),
          model: asrModel.trim(),
        });
      } else {
        onAsrChange({
          mode: 'transcription',
          baseUrl: transcriptionAsrUrl(asrUrl),
          apiKey: asrKey.trim(),
          model: asrModel.trim(),
        });
      }
      toast.success(asrMode === 'realtime' ? '阿里云实时转写已应用' : '文件转写服务已应用');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <section className="panel settings-panel">
      <div className="model-heading">
        <h2><KeyRound size={20} />DeepSeek / 自定义模型</h2>
        <span className="pill">{config ? '本次会话已配置' : serverReady ? '使用服务器配置' : '待配置'}</span>
      </div>
      <p>填写你的模型服务地址和密钥。使用 OpenAI 兼容的 Chat Completions 接口。</p>
      <form className="form-stack" onSubmit={save}>
        <label>服务 URL<input type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://api.deepseek.com" spellCheck={false} /></label>
        <div className="form-two">
          <label>API Key<input type="password" required value={key} onChange={(event) => setKey(event.target.value)} placeholder="粘贴你的 API Key" autoComplete="off" spellCheck={false} /></label>
          <label>模型名称<input required value={model} onChange={(event) => setModel(event.target.value)} placeholder="deepseek-flash" spellCheck={false} /></label>
        </div>
        <div className="dialog-note">密钥仅在当前页面内存中保留，刷新或关闭页面后清除。提问时，相关问题和已关联资料会发送到你填写的服务地址。</div>
        <div className="model-actions">
          <button className="primary" type="submit"><Check size={16} />应用配置</button>
          <button className="secondary" type="button" onClick={test} disabled={testing || !key.trim()}>{testing ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />}测试连接</button>
          {config && <button className="text-button" type="button" onClick={() => { onChange(null); setKey(''); toast.success('会话密钥已清除'); }}><Unplug size={15} />清除</button>}
        </div>
        <small className="model-hint">测试连接会向所填服务发送一条简短测试消息，可能消耗少量额度。</small>
      </form>
      <a className="text-button model-doc-link" href="https://api-docs.deepseek.com/" target="_blank" rel="noreferrer">DeepSeek 官方接口文档<ExternalLink size={13} /></a>

      <details className="asr-settings" open>
        <summary>系统音频转写（可选）</summary>
        <p>实时模式会把共享的系统音频持续发送到阿里云，服务端语音活动检测会回传临时结果和完整句子。共享时选择“整个屏幕”，并勾选“共享系统音频”。</p>
        <div className="asr-mode-choice" role="radiogroup" aria-label="系统音频转写模式">
          <button type="button" role="radio" aria-checked={asrMode === 'realtime'} className={asrMode === 'realtime' ? 'selected' : ''} onClick={() => switchAsrMode('realtime')}>
            <Radio size={16} /><span><strong>阿里云实时 ASR</strong><small>WebSocket 流式识别，适合面试现场</small></span>
          </button>
          <button type="button" role="radio" aria-checked={asrMode === 'transcription'} className={asrMode === 'transcription' ? 'selected' : ''} onClick={() => switchAsrMode('transcription')}>
            <span><strong>文件转写兼容服务</strong><small>每约 8 秒上传一段音频，适合非实时接口</small></span>
          </button>
        </div>
        <div className="form-stack">
          <label>{asrMode === 'realtime' ? '实时服务 WSS URL' : '语音服务 HTTPS URL'}<input type="url" value={asrUrl} onChange={(event) => setAsrUrl(event.target.value)} placeholder={asrMode === 'realtime' ? 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime' : 'https://api.example.com/v1'} autoComplete="off" spellCheck={false} /></label>
          <div className="form-two">
            <label>语音 API Key<input type="password" value={asrKey} onChange={(event) => setAsrKey(event.target.value)} placeholder="粘贴语音服务 API Key" autoComplete="off" spellCheck={false} /></label>
            <label>语音模型<input value={asrModel} onChange={(event) => setAsrModel(event.target.value)} placeholder={asrMode === 'realtime' ? 'qwen3-asr-flash-realtime' : 'whisper-1'} spellCheck={false} /></label>
          </div>
          <div className="dialog-note">语音密钥同样只保留在当前页面内存。实时模式会经由面试猪的同源连接转发，浏览器不会直接把密钥发到阿里云。</div>
          <div className="model-actions">
            <button type="button" className="secondary" onClick={applyAsr}>应用语音配置</button>
            {asr && <button type="button" className="text-button" onClick={() => { onAsrChange(null); setAsrKey(''); toast.success('语音密钥已清除'); }}><Unplug size={15} />清除语音密钥</button>}
            {!asr && serverAsrMode && <span className="asr-server-note">服务器已配置{serverAsrMode === 'realtime' ? '实时' : '文件'}转写</span>}
          </div>
          <small className="model-hint">阿里云控制台若提供带工作空间 ID 的 WSS 地址，可直接粘贴；URL 中不要附加模型或密钥。</small>
        </div>
        <a className="text-button model-doc-link" href="https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process" target="_blank" rel="noreferrer">阿里云实时 ASR 接口文档<ExternalLink size={13} /></a>
      </details>
    </section>
  );
}
