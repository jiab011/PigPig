"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Loader2, LockKeyhole, LogOut, PiggyBank, ShieldCheck } from 'lucide-react';
import { DesktopDownloadLink, desktopDownloadDescription } from '@/components/desktop-download';
import { useDesktopBridge } from '@/hooks/use-desktop-bridge';

type User = { username: string; passwordChanged: boolean };
const AccountContext = createContext<{ user: User; signedOut: () => void } | null>(null);

export default function AuthGate({ children }: { children: ReactNode }) {
  const desktop = useDesktopBridge();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const response = await fetch('/api/auth', { cache: 'no-store' });
        const result = await response.json() as User & { error?: string };
        if (!alive) return;
        if (response.ok) { setUser(result); setError(''); }
        else if (response.status === 401) setUser(null);
        else setError(result.error || '登录服务暂时无法连接，请刷新重试');
      } catch { if (alive) setError('无法连接本地服务，请检查项目是否启动'); }
      finally { if (alive) setLoading(false); }
    };
    void check();
    const focus = () => void check();
    window.addEventListener('focus', focus);
    return () => { alive = false; window.removeEventListener('focus', focus); };
  }, []);
  async function signIn(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const result = await response.json() as User & { error?: string };
      if (!response.ok) throw Error(result.error || '登录失败');
      setPassword(''); setUser(result);
    } catch (error) { setError(error instanceof Error ? error.message : '登录失败'); }
    finally { setBusy(false); }
  }
  if (loading) return <div className="auth-screen"><Loader2 className="spin" aria-label="正在检查登录" /></div>;
  if (user) return <AccountContext.Provider value={{ user, signedOut: () => setUser(null) }}>{children}</AccountContext.Provider>;
  return <main className="auth-screen"><section className="auth-card">
    <span className="auth-logo"><PiggyBank size={36} /></span><span className="auth-eyebrow">PigPig · 你的面试准备伙伴</span>
    <h1>欢迎回到工作空间</h1><p>登录后继续你的面试，简历与记录都在这里。</p>
    <form onSubmit={signIn} className="form-stack">
      <label>用户名<input required autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} maxLength={64} /></label>
      <label>密码<input required autoComplete="current-password" type="password" value={password} onChange={e => setPassword(e.target.value)} maxLength={256} placeholder="请输入登录密码" /></label>
      {error && <p role="alert" className="auth-error">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? <Loader2 size={17} className="spin" /> : <LockKeyhole size={17} />}登录工作空间</button>
    </form><div className="auth-footnote"><ShieldCheck size={15} />首次使用账号 admin、密码 admin，登录后可在设置中修改。</div>
    {!desktop && <div className="auth-desktop-download"><span>{desktopDownloadDescription}</span><DesktopDownloadLink /></div>}
  </section></main>;
}

export function AccountSettings() {
  const account = useContext(AccountContext);
  const [username, setUsername] = useState(account?.user.username || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!account) return null;
  async function update(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (newPassword !== confirm) { setError('两次输入的新密码不一致。'); return; }
    setBusy(true);
    try {
      const response = await fetch('/api/auth', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, currentPassword, newPassword }) });
      const result = await response.json() as User & { error?: string };
      if (!response.ok) throw Error(result.error || '修改失败');
      account!.signedOut();
    } catch (error) { setError(error instanceof Error ? error.message : '修改失败'); }
    finally { setBusy(false); }
  }
  async function signOut() {
    setBusy(true); setError('');
    try { const response = await fetch('/api/auth', { method: 'DELETE' }); if (!response.ok) throw Error('退出失败，请重试'); account!.signedOut(); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel settings-panel account-settings"><h2><LockKeyhole size={20} />账号与密码</h2>
    <p>当前登录：{account.user.username}。{account.user.passwordChanged ? '修改后需重新登录，面试记录会保留。' : '当前使用初始账号，请在这里设置自己的密码。'}</p>
    <form className="form-stack" onSubmit={update}>
      <div className="form-two"><label>用户名<input required autoComplete="username" value={username} maxLength={64} onChange={e => setUsername(e.target.value)} /></label><label>当前密码<input required type="password" autoComplete="current-password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} /></label></div>
      <div className="form-two"><label>新密码<input required minLength={6} maxLength={256} type="password" autoComplete="new-password" placeholder="至少 6 位" value={newPassword} onChange={e => setNewPassword(e.target.value)} /></label><label>确认新密码<input required type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} /></label></div>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="model-actions"><button className="primary" disabled={busy}>保存账号并重新登录</button><button className="secondary" type="button" disabled={busy} onClick={signOut}><LogOut size={16} />退出登录</button></div>
    </form>
  </section>;
}
