"use client";

import { useState } from 'react';
import { Check, ExternalLink, KeyRound, Loader2, MessageCircle, Radio, RefreshCw, Send, Trash2, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import AudioControls from '@/app/audio-controls';
import {
  realtimeAsrUrl,
  transcriptionAsrUrl,
  type AsrConnection,
  type AsrMode,
} from '@/lib/asr';
import { connectionUrl, type Connection } from '@/lib/connection';
import type { ServerDefaults, ServiceDefaults } from '@/lib/project-configuration';

export type { ServerDefaults } from '@/lib/project-configuration';
type AsrDraft = Connection & { mode: AsrMode };

type Props = {
  serverDefaults?: ServerDefaults;
  asr: AsrConnection | null;
  config: Connection | null;
  onAsrChange: (connection: AsrConnection | null) => void;
  onChange: (connection: Connection | null) => void;
  serverAsrMode?: AsrMode | null;
  serverReady: boolean;
  configurationSync?: { syncing: boolean; syncedAt: number; error: string; refresh: () => Promise<void> };
};

type TestMessage = {
  content: string;
  role: 'assistant' | 'user';
};

function sameService(fields: Connection, project?: ServiceDefaults) {
  return Boolean(project && project.apiKey !== undefined && fields.apiKey.trim() === project.apiKey && fields.model.trim() === project.model && fields.baseUrl.trim().replace(/\/$/, '') === project.baseUrl.trim().replace(/\/$/, ''));
}

export default function ModelSettings({
  config,
  onChange,
  asr,
  onAsrChange,
  serverReady,
  serverAsrMode,
  serverDefaults = {},
  configurationSync,
}: Props) {
  // Unedited fields follow the latest project snapshot. Drafts are separate so
  // background synchronization cannot erase typing or the running test session.
  const [aiDraft, setAiDraft] = useState<Connection | null>(null);
  const aiSource = config || serverDefaults.ai;
  const aiFields = aiDraft || { baseUrl: aiSource?.baseUrl || 'https://api.deepseek.com', apiKey: aiSource?.apiKey || '', model: aiSource?.model || 'deepseek-flash' };
  const { baseUrl: url, apiKey: key, model } = aiFields;
  const setUrl = (baseUrl: string) => setAiDraft({ ...aiFields, baseUrl });
  const setKey = (apiKey: string) => setAiDraft({ ...aiFields, apiKey });
  const setModel = (value: string) => setAiDraft({ ...aiFields, model: value });
  const [testing, setTesting] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<TestMessage[]>([]);
  const [chatTesting, setChatTesting] = useState(false);
  const [asrSelection, setAsrSelection] = useState<AsrMode | null>(null);
  const [asrDraft, setAsrDraft] = useState<AsrDraft | null>(null);
  const asrMode = asrSelection || asr?.mode || serverAsrMode || 'realtime';
  const asrSource = asr?.mode === asrMode ? asr : serverAsrMode === asrMode ? serverDefaults.asr : undefined;
  const asrFields = asrDraft || { mode: asrMode, baseUrl: asrSource?.baseUrl || (asrMode === 'realtime' ? 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime' : 'https://api.openai.com/v1'), apiKey: asrSource?.apiKey || '', model: asrSource?.model || (asrMode === 'realtime' ? 'qwen3-asr-flash-realtime' : 'whisper-1') };
  const { baseUrl: asrUrl, apiKey: asrKey, model: asrModel } = asrFields;
  const setAsrUrl = (baseUrl: string) => setAsrDraft({ ...asrFields, baseUrl });
  const setAsrKey = (apiKey: string) => setAsrDraft({ ...asrFields, apiKey });
  const setAsrModel = (value: string) => setAsrDraft({ ...asrFields, model: value });
  const [asrTesting, setAsrTesting] = useState(false);
  const [testedAsrModel, setTestedAsrModel] = useState('');
  const [asrTestTranscripts, setAsrTestTranscripts] = useState<string[]>([]);

  function value(): Connection | null {
    if (!key.trim() && serverReady) return null;
    if (!key.trim() || !model.trim()) throw Error('请填写 API Key 和模型名称');
    const connection = { baseUrl: connectionUrl(url), apiKey: key.trim(), model: model.trim() };
    return serverReady && sameService(connection, serverDefaults.ai) ? null : connection;
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    try {
      onChange(value());
      setAiDraft(null);
      toast.success('已应用到当前会话，可以开始提问');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function test() {
    setTesting(true);
    const submittedDraft = aiDraft;
    try {
      const connection = value();
      const response = await fetch('/api/connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection: connection || undefined }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw Error(data.error);
      onChange(connection);
      setAiDraft(current => current === submittedDraft ? null : current);
      toast.success('连接测试成功，已应用配置');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setTesting(false);
    }
  }

  async function sendChatTest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = chatInput.trim();
    if (!message || chatTesting) return;

    let connection: Connection | null;
    try {
      connection = value();
    } catch (error) {
      toast.error((error as Error).message);
      return;
    }

    const history = chatMessages.slice(-6);
    const userMessage: TestMessage = { role: 'user', content: message };
    setChatMessages((items) => [...items, userMessage].slice(-8));
    setChatInput('');
    setChatTesting(true);
    try {
      const response = await fetch('/api/connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connection: connection || undefined, history, message }),
      });
      const data = (await response.json()) as { answer?: string; error?: string };
      if (!response.ok) throw Error(data.error || '模型测试失败。');
      if (!data.answer?.trim()) throw Error('模型没有返回测试回答。');
      const assistantMessage: TestMessage = { role: 'assistant', content: data.answer.trim() };
      setChatMessages((items) => [...items, assistantMessage].slice(-8));
      onChange(connection);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setChatTesting(false);
    }
  }

  function switchAsrMode(next: AsrMode) {
    if (next === asrMode) return;
    setAsrSelection(next);
    setAsrDraft(null);
    setTestedAsrModel('');
  }

  function clearAsrOverride() {
    onAsrChange(null);
    setAsrDraft(null);
    setAsrSelection(null);
    setTestedAsrModel('');
    setAsrTestTranscripts([]);
    toast.success('已清除临时语音配置，恢复使用项目配置');
  }

  function asrValue(): AsrConnection | null {
    if (!asrKey.trim() && serverAsrMode === asrMode) return null;
    if (!asrKey.trim() || !asrModel.trim()) throw Error('请填写语音 API Key 和模型名称');
    if (serverAsrMode === asrMode && sameService(asrFields, serverDefaults.asr)) return null;
    if (asrMode === 'realtime') {
      return {
        mode: 'realtime',
        baseUrl: realtimeAsrUrl(asrUrl),
        apiKey: asrKey.trim(),
        model: asrModel.trim(),
      };
    }
    return {
      mode: 'transcription',
      baseUrl: transcriptionAsrUrl(asrUrl),
      apiKey: asrKey.trim(),
      model: asrModel.trim(),
    };
  }

  function applyAsr() {
    try {
      const connection = asrValue();
      onAsrChange(connection);
      setAsrDraft(null);
      setTestedAsrModel('');
      setAsrTestTranscripts([]);
      toast.success(asrMode === 'realtime' ? '阿里云实时转写已应用' : '文件转写服务已应用');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function testRealtimeAsr() {
    setAsrTesting(true);
    setTestedAsrModel('');
    const submittedDraft = asrDraft;
    try {
      const connection = asrValue();
      if ((connection?.mode || serverAsrMode) !== 'realtime') {
        throw Error('文件转写模式会在首次共享音频时验证。');
      }
      let verifiedModel = '';
      await new Promise<void>((resolve, reject) => {
        const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const socket = new WebSocket(`${scheme}//${location.host}/api/asr/realtime`);
        let settled = false;
        let relayReady = false;
        let sessionReady = false;
        let updateSent = false;
        const configure = () => {
          if (!relayReady || !sessionReady || updateSent) return;
          updateSent = true;
          socket.send(JSON.stringify({type:'event',event:{type:'session.update',event_id:crypto.randomUUID(),session:{modalities:['text'],input_audio_format:'pcm',sample_rate:16000,turn_detection:{type:'server_vad',threshold:0,silence_duration_ms:400}}}}));
        };
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          socket.close();
          if (error) reject(error);
          else resolve();
        };
        const timeout = window.setTimeout(
          () => finish(new Error('实时 ASR 连接超时，请检查网络或服务地址。')),
          15_000,
        );
        socket.addEventListener('open', () => {
          socket.send(JSON.stringify({ type: 'init', connection: connection || undefined }));
        });
        socket.addEventListener('message', (event) => {
          try {
            const message = JSON.parse(String(event.data)) as { type?: string; message?: string; model?: string };
            if (message.type === 'interview_pig.relay_ready') { verifiedModel = message.model || ''; relayReady = true; configure(); }
            if (message.type === 'session.created') { sessionReady = true; configure(); }
            if (message.type === 'session.updated') finish();
            if (message.type === 'error') finish(new Error('语音服务拒绝了初始化请求，请检查模型配置。'));
            if (message.type === 'interview_pig.relay_error') {
              finish(new Error(message.message || '实时 ASR 连接失败。'));
            }
          } catch {
            finish(new Error('实时 ASR 返回了无法识别的数据。'));
          }
        });
        socket.addEventListener('error', () => {
          finish(new Error('实时 ASR 网络连接失败，请检查本地服务是否正在运行。'));
        });
        socket.addEventListener('close', () => {
          if (!settled) finish(new Error('实时 ASR 连接已关闭，请检查密钥、模型和权限。'));
        });
      });
      onAsrChange(connection);
      setAsrDraft(current => current === submittedDraft ? null : current);
      setAsrTestTranscripts([]);
      setTestedAsrModel(verifiedModel);
      toast.success(verifiedModel ? `实时 ASR 连接成功，实际模型：${verifiedModel}` : '阿里云实时 ASR 连接测试成功，已应用配置');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setAsrTesting(false);
    }
  }

  return (
    <section className="panel settings-panel">
      {configurationSync && <div className="project-configuration-sync" role="status"><span>{configurationSync.error ? `同步失败：${configurationSync.error}` : configurationSync.syncing ? '正在同步后端配置…' : configurationSync.syncedAt ? `已同步 ${new Date(configurationSync.syncedAt).toLocaleTimeString('zh-CN')} · 每 5 秒自动更新` : '正在读取后端配置…'}</span><button type="button" className="text-button" disabled={configurationSync.syncing} onClick={() => void configurationSync.refresh()}><RefreshCw size={14} className={configurationSync.syncing ? 'spin' : ''} />立即同步</button></div>}
      <div className="model-heading">
        <h2><KeyRound size={20} />DeepSeek / 自定义模型</h2>
        <span className="pill">{config ? '本次会话已配置' : serverReady ? '使用项目配置 · 无需填写 Key' : '待配置'}</span>
      </div>
      <p>{serverReady ? '下方明文显示后端当前配置。修改并应用后仅覆盖本次会话，恢复项目配置后继续自动同步。' : '填写你的模型服务地址和密钥。使用 OpenAI 兼容的 Chat Completions 接口。'}</p>
      {aiDraft && <p className="model-hint">有正在编辑的草稿，自动同步会保留这些内容。</p>}
      <form className="form-stack" onSubmit={save}>
        <label>服务 URL<input type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://api.deepseek.com" spellCheck={false} /></label>
        <div className="form-two">
          <label>API Key<input type="text" required={!serverReady} value={key} onChange={(event) => setKey(event.target.value)} placeholder="项目 Key 会自动同步，也可填写临时 Key" autoComplete="off" spellCheck={false} /></label>
          <label>模型名称<input required value={model} onChange={(event) => setModel(event.target.value)} placeholder="deepseek-flash" spellCheck={false} /></label>
        </div>
        <div className="dialog-note">项目配置在登录后明文显示，自动同步不会覆盖未应用的草稿。全局修改请在 Cloudflare 部署；网页中的修改只应用于本次会话。</div>
        <div className="model-actions">
          <button className="primary" type="submit"><Check size={16} />应用到本次会话</button>
          <button className="secondary" type="button" onClick={test} disabled={testing || (!key.trim() && !serverReady)}>{testing ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />}测试连接</button>
          {(config || aiDraft) && <button className="text-button" type="button" onClick={() => { onChange(null); setAiDraft(null); toast.success('已恢复项目配置'); }}><Unplug size={15} />恢复项目配置</button>}
        </div>
        <small className="model-hint">测试连接会向所填服务发送一条简短测试消息，可能消耗少量额度。</small>
      </form>
      <section className="connection-live-test" aria-labelledby="model-live-test-title">
        <div className="connection-live-test-heading">
          <div>
            <h3 id="model-live-test-title"><MessageCircle size={17} />模型实时试聊</h3>
            <p>使用项目配置或当前自定义配置试聊，确认回答是否正常。</p>
          </div>
          {chatMessages.length > 0 && <button className="text-button" type="button" onClick={() => setChatMessages([])}><Trash2 size={14} />清空</button>}
        </div>
        <div className="connection-live-test-log" aria-live="polite">
          {chatMessages.length ? chatMessages.map((item, index) => <p className={`connection-test-message ${item.role}`} key={`${item.role}-${index}-${item.content.slice(0, 24)}`}><span>{item.role === 'user' ? '你' : '模型'}</span>{item.content}</p>) : <p className="connection-live-test-empty">例如：请用两句话说明什么是闭包。</p>}
          {chatTesting && <p className="connection-test-message assistant pending"><span>模型</span><Loader2 size={14} className="spin" />正在生成测试回答…</p>}
        </div>
        <form className="connection-live-test-form" onSubmit={sendChatTest}>
          <label className="sr-only" htmlFor="model-live-test-input">输入测试消息</label>
          <textarea id="model-live-test-input" value={chatInput} onChange={(event) => setChatInput(event.target.value)} maxLength={1_200} rows={2} placeholder="输入一条测试消息…" disabled={chatTesting} />
          <button className="secondary" type="submit" disabled={chatTesting || !chatInput.trim() || (!key.trim() && !serverReady) || !model.trim()}>{chatTesting ? <Loader2 size={16} className="spin" /> : <Send size={16} />}发送</button>
        </form>
      </section>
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
          {asrDraft && <p className="model-hint">有正在编辑的语音草稿，自动同步会保留这些内容。</p>}
          <label>{asrMode === 'realtime' ? '实时服务 WSS URL' : '语音服务 HTTPS URL'}<input type="url" value={asrUrl} onChange={(event) => setAsrUrl(event.target.value)} placeholder={asrMode === 'realtime' ? 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime' : 'https://api.example.com/v1'} autoComplete="off" spellCheck={false} /></label>
          <div className="form-two">
            <label>语音 API Key<input type="text" value={asrKey} onChange={(event) => setAsrKey(event.target.value)} placeholder="项目语音 Key 会自动同步，也可填写临时 Key" autoComplete="off" spellCheck={false} /></label>
            <label>语音模型<input value={asrModel} onChange={(event) => setAsrModel(event.target.value)} placeholder={asrMode === 'realtime' ? 'qwen3-asr-flash-realtime' : 'whisper-1'} spellCheck={false} /></label>
          </div>
          <div className="dialog-note">语音 URL、模型和 Key 跟随后端配置自动更新。手动编辑后点击应用，只覆盖本次会话；恢复项目配置可重新跟随后端。</div>
          <div className="model-actions">
            <button type="button" className="secondary" onClick={applyAsr}>应用语音配置</button>
            {asrMode === 'realtime' && <button type="button" className="secondary" onClick={testRealtimeAsr} disabled={asrTesting || (!asrKey.trim() && serverAsrMode !== 'realtime') || !asrModel.trim()}>{asrTesting ? <Loader2 size={16} className="spin" /> : <Radio size={16} />}测试实时连接</button>}
            {(asr || asrDraft || asrSelection) && <button type="button" className="text-button" onClick={clearAsrOverride}><Unplug size={15} />恢复项目语音配置</button>}
            {!asr && serverAsrMode && <span className="asr-server-note">当前使用项目{serverAsrMode === 'realtime' ? '实时' : '文件'}转写{serverDefaults.asr?.model ? ` · ${serverDefaults.asr.model}` : ''}</span>}
          </div>
          {serverDefaults.asr?.model && <p className="model-hint">服务器当前模型：{serverDefaults.asr.model}。{asr ? `本次面试使用临时模型：${asr.model}。` : '本次面试使用项目配置。'}在 Cloudflare 修改并部署后，本页会自动同步。</p>}
          {testedAsrModel && <p className="asr-server-note" role="status">连接已验证 · 实际模型：{testedAsrModel}</p>}
          <small className="model-hint">{asrMode === 'realtime' ? '“测试实时连接”不会上传音频，只验证 WSS 地址、密钥、模型权限和转发链路。' : '文件转写模式会在首次共享音频时验证。'} 阿里云控制台若提供带工作空间 ID 的 WSS 地址，可直接粘贴；URL 中不要附加模型或密钥。</small>
          {asrMode === 'realtime' && <section className="asr-live-test" aria-labelledby="asr-live-test-title">
            <div className="asr-live-test-heading">
              <div>
                <h3 id="asr-live-test-title"><Radio size={17} />麦克风实时转写</h3>
                <p>只用于验证语音识别效果，测试结果不会写入面试记录。</p>
              </div>
              {asrTestTranscripts.length > 0 && <button className="text-button" type="button" onClick={() => setAsrTestTranscripts([])}><Trash2 size={14} />清空文本</button>}
            </div>
            {(asr?.mode === 'realtime' || (!asr && serverAsrMode === 'realtime')) ? <>
              <AudioControls captureAllowed={false} captureSource="microphone" compact connection={asr} enabled mode="realtime" onImage={() => {}} onTranscript={(text) => setAsrTestTranscripts((items) => [...items, text].slice(-5))} ready sessionId="settings-asr-microphone-test" showScreenshot={false} />
              <div className="asr-live-test-log" aria-live="polite">{asrTestTranscripts.length ? asrTestTranscripts.map((text, index) => <p key={`${index}-${text.slice(0, 24)}`}><span>识别结果</span>{text}</p>) : <p className="asr-live-test-empty">点击“开始麦克风测试”，允许浏览器访问麦克风后说一句话。</p>}</div>
            </> : <p className="asr-live-test-empty">先点击“应用语音配置”或“测试实时连接”，再使用麦克风进行真实转写测试。</p>}
          </section>}
        </div>
        <a className="text-button model-doc-link" href="https://help.aliyun.com/zh/model-studio/qwen-asr-realtime-interaction-process" target="_blank" rel="noreferrer">阿里云实时 ASR 接口文档<ExternalLink size={13} /></a>
      </details>
    </section>
  );
}
