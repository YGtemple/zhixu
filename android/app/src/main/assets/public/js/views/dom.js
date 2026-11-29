/**
 * 视图 DOM 辅助：查询、转义后的 HTML 构造、空状态。
 * 所有插入 innerHTML 的用户文本必须经 escapeHtml 处理。
 */

import { escapeHtml, highlight, markdownLite } from '../core/escape.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** 空状态块：图标、标题、说明、可选行动按钮。 */
export function emptyState({ icon = 'i-zap', title, msg, actionLabel, onAction }) {
  const wrap = h('div', { class: 'empty-state' });
  wrap.append(h('svg', { class: 'ico ico-empty', 'aria-hidden': 'true' }, []));
  wrap.querySelector('svg').innerHTML = '<use href="#' + icon + '"/>';
  if (title) wrap.append(h('div', { class: 'empty-title', text: title }));
  if (msg) wrap.append(h('div', { class: 'empty-msg', text: msg }));
  if (actionLabel && onAction) {
    wrap.append(h('button', { class: 'btn btn-primary btn-sm', text: actionLabel, onclick: onAction }));
  }
  return wrap;
}

export function taskCardHtml(t, { search = '', compact = false } = {}) {
  const priClass = 'pri-' + t.priority;
  const tags = (t.tags || []).map((x) => '<span class="tag">' + escapeHtml(x) + '</span>').join('');
  const subs = (t.subtasks || []).map((s, i) =>
    '<label class="sub"><input type="checkbox" data-sub="' + i + '" ' + (s.done ? 'checked' : '') + ' aria-label="子任务：' + escapeHtml(s.text) + '"><span class="' + (s.done ? 'done' : '') + '">' + escapeHtml(s.text) + '</span></label>'
  ).join('');
  const noteHtml = t.note ? '<div class="task-note">' + markdownLite(t.note) + '</div>' : '';
  const title = highlight(t.title, search);
  return '' +
    '<article class="task-card ' + priClass + '" data-id="' + escapeHtml(t.id) + '" tabindex="0" role="group" aria-label="' + escapeHtml(t.title) + '">' +
      '<div class="task-main">' +
        '<button class="status-dot" data-act="toggle" aria-label="标记完成" title="标记完成" aria-pressed="' + (t.status === 'done') + '">' +
          '<span class="dot-' + t.status + '"></span>' +
        '</button>' +
        '<div class="task-body">' +
          '<div class="task-title">' + title + '</div>' +
          '<div class="task-meta">' +
            (t.date ? '<span class="meta-date">📅 ' + escapeHtml(t.date) + (t.time ? ' ' + escapeHtml(t.time) : '') + '</span>' : '') +
            '<span class="meta-pri pri-' + t.priority + '">' + escapeHtml({ high: '高', med: '中', low: '低' }[t.priority]) + '</span>' +
            '<span class="meta-cat">' + escapeHtml(t.category) + '</span>' +
            tags +
          '</div>' +
          (subs ? '<div class="sub-list">' + subs + '</div>' : '') +
          noteHtml +
        '</div>' +
        '<div class="task-actions">' +
          '<button class="btn btn-ghost btn-sm" data-act="edit" aria-label="编辑任务">编辑</button>' +
          '<button class="btn btn-ghost btn-sm btn-danger" data-act="del" aria-label="删除任务">删除</button>' +
        '</div>' +
      '</div>' +
    '</article>';
}
