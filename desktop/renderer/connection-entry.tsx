import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import './base.css';
import './connection.css';

type Connection = { origin: string; mode: 'auto' | 'system' | 'direct' };
type Probe = { reachable: boolean; ok: boolean; message: string; status?: number };
declare global { interface Window { pigConnection?: {
  read: () => Promise<Connection>;
  test: (origin: string) => Promise<{ direct?: Probe; system?: Probe; error?: string }>;
  save: (value: Connection) => Promise<{ ok: boolean; message?: string }>;
} } }

function ConnectionSettings() {
  const [value, setValue] = useState<Connection>({ origin: '', mode: 'auto' });
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ direct?: Probe; system?: Probe; error?: string } | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => { void window.pigConnection?.read().then(saved => { setValue(saved); setReady(true); }).catch(() => setMessage('无法读取连接配置，请重新打开此窗口。')); }, []);
  async function test() {
    setBusy(true); setMessage(''); setResult(null);
    try { setResult(await window.pigConnection!.test(value.origin)); } catch { setMessage('连接检查未能完成，请重试。'); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setMessage('');
    try { const response = await window.pigConnection!.save(value); if (!response.ok) setMessage(response.message || '保存失败，请重试。'); }
    catch { setMessage('保存失败，请重试。'); }
    finally { setBusy(false); }
  }
  return <main className="connection-page">
    <span className="connection-brand">PigPig</span><h1>服务连接</h1>
    <p>配置工作台使用的服务地址，并检查直连与系统代理的连接情况。</p>
    <label>服务地址<input type="url" placeholder="https://你的服务域名" value={value.origin} disabled={!ready || busy} onChange={event => { setValue({ ...value, origin: event.target.value }); setResult(null); }} /></label>
    <label>连接方式<select value={value.mode} disabled={!ready || busy} onChange={event => setValue({ ...value, mode: event.target.value as Connection['mode'] })}>
      <option value="auto">自动：优先直连，失败后使用系统代理</option>
      <option value="direct">直连：不使用系统 HTTP 代理</option>
      <option value="system">使用系统代理</option>
    </select></label>
    <div className="connection-actions"><button disabled={!ready || busy} onClick={() => void test()}>{busy ? '处理中…' : '检查连接'}</button><button className="primary" disabled={!ready || busy} onClick={() => void save()}>保存并重新连接</button></div>
    {result && <section className="connection-results" aria-live="polite">
      {result.error ? <p role="alert">{result.error}</p> : <><p>直连：{result.direct?.message}</p><p>系统代理：{result.system?.message}</p>
        {!result.direct?.reachable && result.system?.ok && <p>当前地址需要通过代理访问。要在国内直接使用，需要配置一个国内可访问、且属于这套服务的 HTTPS 地址。</p>}
      </>}
    </section>}
    {message && <p role="alert">{message}</p>}
    <small>只调整 PigPig 的连接。更换服务地址后，需要在新地址重新登录；请使用你信任的服务。重新连接会暂停当前音频采集。</small>
  </main>;
}
createRoot(document.getElementById('root')!).render(<ConnectionSettings />);
