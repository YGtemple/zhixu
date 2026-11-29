/**
 * HTML 转义与高亮。所有用户可控文本插入 innerHTML 前必须经过 escapeHtml。
 */

const ESCAPE_MAP = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
};

export function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESCAPE_MAP[c]);
}

/** 搜索关键词高亮：先整体转义，再对已转义安全文本包裹 <mark>。 */
export function highlight(text, query) {
  const safe = escapeHtml(text);
  if (!query) return safe;
  const q = escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(q, 'gi'), (m) => '<mark>' + m + '</mark>');
}

/** 校验链接地址：仅允许 http/https，拒绝引号、尖括号、反引号及已转义实体进入 href。非法返回 null。 */
export function safeUrl(u) {
  if (u == null) return null;
  const s = String(u);
  if (!/^https?:\/\//.test(s)) return null;
  if (/["'<>`]|&quot;|&#39;|&lt;|&gt;|&#x27;/.test(s)) return null;
  return s;
}

/** 轻量 Markdown：先转义，再白名单处理链接与无序列表，杜绝原始 HTML 注入。 */
export function markdownLite(s) {
  const esc = escapeHtml(s);
  return esc
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, text, url) => {
      const safe = safeUrl(url);
      return safe
        ? '<a href="' + safe + '" target="_blank" rel="noopener noreferrer">' + text + '</a>'
        : text;
    })
    .replace(/(?:^|\n)- ([^\n]+)/g, '<ul><li>$1</li></ul>')
    .replace(/\n/g, '<br>');
}
