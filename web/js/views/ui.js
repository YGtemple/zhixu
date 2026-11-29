/**
 * 通用 UI 组件：Toast、模态框（焦点陷阱、Esc 关闭、焦点归还）、确认框、主题切换。
 */

import { escapeHtml } from '../core/escape.js';
import { $ } from './dom.js';

const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
let confirmCallback = null;
let lastFocused = null;

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function focusables(modal) {
  return Array.from(modal.querySelectorAll(FOCUSABLE)).filter((el) => !el.disabled && el.offsetParent !== null);
}

export function toast(msg, type = 'info', ttl = 3000) {
  const wrap = $('#toastWrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.setAttribute('role', 'status');
  el.innerHTML = '<div>' + escapeHtml(msg) + '</div>';
  wrap.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.parentNode && el.remove(), 300);
  }, ttl);
}

export function openModal(id) {
  const el = $('#' + id);
  if (!el) return;
  lastFocused = document.activeElement;
  el.classList.add('show');
  document.body.classList.add('modal-open');
  setTimeout(() => {
    const f = focusables(el)[0];
    if (f) f.focus();
  }, 80);
}

export function closeModal(id) {
  const el = $('#' + id);
  if (!el) return;
  el.classList.remove('show');
  document.body.classList.remove('modal-open');
  if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
}

export function confirmDlg(msg, onOk, { title = '请确认', type = 'destructive', okLabel = '确认' } = {}) {
  confirmCallback = onOk;
  $('#cfTitle').textContent = title;
  $('#cfMsg').textContent = msg;
  const okBtn = $('#cfOk');
  okBtn.textContent = okLabel;
  okBtn.className = 'btn ' + (type === 'destructive' ? 'btn-destructive' : 'btn-primary-blue');
  openModal('confirmModal');
}

export function initConfirm() {
  $('#cfOk').addEventListener('click', () => {
    if (confirmCallback) { const cb = confirmCallback; confirmCallback = null; cb(); }
    closeModal('confirmModal');
  });
  $('#cfCancel').addEventListener('click', () => { confirmCallback = null; closeModal('confirmModal'); });
  $('#confirmModal').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#cfOk').click(); }
  });

  // 全局模态框键盘：Esc 关闭最上层弹窗；Tab 在弹窗内循环焦点
  document.addEventListener('keydown', (e) => {
    const open = $$('.modal.show');
    if (!open.length) return;
    const modal = open[open.length - 1];
    if (e.key === 'Escape') {
      e.preventDefault();
      if (modal.id === 'confirmModal') { confirmCallback = null; }
      closeModal(modal.id);
      return;
    }
    if (e.key !== 'Tab') return;
    const f = focusables(modal);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  });

  // 点击遮罩关闭非破坏性弹窗
  $$('.modal').forEach((m) => m.addEventListener('mousedown', (e) => {
    if (e.target === m) closeModal(m.id);
  }));
}

export function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'auto' || !theme) root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  const btn = $('#themeBtn');
  if (btn) btn.querySelector('span').textContent = theme === 'auto' ? '跟随系统' : theme === 'dark' ? '深色' : '浅色';
}

export function cycleTheme(current) {
  return current === 'auto' ? 'dark' : current === 'dark' ? 'light' : 'auto';
}
