import { Download } from 'lucide-react';

const desktopDownload = 'https://github.com/ASTPoseidon/interview-pig/releases/latest';
export const desktopDownloadDescription = '使用客户端可以在电脑面试时启用「悬浮窗」功能开启神隐';

export function DesktopDownloadLink() {
  return <a className="desktop-download-link" href={desktopDownload} target="_blank" rel="noopener noreferrer">
    <Download size={15} />下载客户端
  </a>;
}

export function DesktopDownloadNotice() {
  return <aside className="desktop-download-notice">
    <p>{desktopDownloadDescription}</p>
    <DesktopDownloadLink />
  </aside>;
}
