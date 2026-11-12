import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';

export const defaultServiceOrigin = 'https://interview-pig.961114216.workers.dev';
export function normalizeServiceOrigin(value) {
  if (typeof value !== 'string' || value.length > 500) throw new Error('请输入有效的 HTTPS 服务地址。');
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('请输入有效的 HTTPS 服务地址。'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !['/', '/app', '/app/'].includes(url.pathname)) throw new Error('服务地址需要使用 HTTPS，并且不能包含账号、参数或额外路径。');
  return url.origin;
}
export function normalizeConnection(value) {
  if (!value || !['auto', 'system', 'direct'].includes(value.mode)) throw new Error('请选择有效的连接方式。');
  return { origin: normalizeServiceOrigin(value.origin), mode: value.mode };
}
export function readConnectionSettings(directory) {
  try {
    const content = readFileSync(join(directory, 'service-connection.json'), 'utf8');
    if (content.length <= 2048) return normalizeConnection(JSON.parse(content));
  } catch {}
  return { origin: defaultServiceOrigin, mode: 'auto' };
}
export function saveConnectionSettings(directory, value) {
  const settings = normalizeConnection(value);
  const path = join(directory, 'service-connection.json');
  writeFileSync(path + '.tmp', JSON.stringify(settings), { mode: 0o600 }); renameSync(path + '.tmp', path);
  return settings;
}
export function probeDirect(origin, timeout = 5000) {
  return new Promise(resolve => {
    let done = false;
    const finish = value => { if (!done) { done = true; clearTimeout(timer); resolve(value); } };
    // Explicit Node HTTPS requests do not use the browser/system HTTP proxy.
    // TLS certificates are always validated, including for custom domains.
    const req = request(origin, { method: 'HEAD', agent: false }, response => {
      const status = response.statusCode || 0; response.resume();
      finish({ reachable: true, ok: status >= 200 && status < 400, status, message: status >= 400 ? '服务返回错误 HTTP ' + status : '可直连访问' });
    });
    const timer = setTimeout(() => { req.destroy(); finish({ reachable: false, ok: false, message: '直连超时' }); }, timeout);
    req.on('error', error => finish({ reachable: false, ok: false, message: ({ ENOTFOUND: '无法解析服务地址', ECONNRESET: '直连连接被重置', ECONNREFUSED: '服务拒绝连接', CERT_HAS_EXPIRED: '服务证书已过期', ERR_TLS_CERT_ALTNAME_INVALID: '服务证书与地址不匹配' })[error.code] || '直连连接失败' }));
    req.end();
  });
}
