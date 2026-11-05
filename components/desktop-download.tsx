import { Download } from 'lucide-react';

const desktopDownload = 'https://github.com/ASTPoseidon/interview-pig/releases/latest';

export function DesktopDownloadLink({ className }: { className?: string }) {
  return <a className={className || 'desktop-download-link'} href={desktopDownload} target="_blank" rel="noopener noreferrer">
    <Download size={15} />下载 Windows 客户端
  </a>;
}

export function DesktopDownloadNotice() {
  return <aside className="desktop-download-notice">
    <div><strong>电脑面试想用悬浮窗？</strong><p>下载 Windows 客户端，登录同一账号后，在电脑面试页点击「悬浮窗」。下载需登录有仓库权限的 GitHub 账号。</p></div>
    <DesktopDownloadLink className="secondary desktop-download-link" />
  </aside>;
}
