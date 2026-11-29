/**
 * 任务数据清洗、校验、合并、筛选、排序与统计（纯逻辑，无 DOM）。
 * 所有进入存储的数据都必须先经 sanitizeTask 校验，防止脏数据导致渲染崩溃。
 */

import { PRIORITY_ORDER, STATUS } from '../core/constants.js';
import { isOverdue, todayStr, compareDate, timeToMin } from '../core/date.js';

export function createId() {
  return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

const VALID_STATUS = Object.keys(STATUS);
const VALID_PRIORITY = ['high', 'med', 'low'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;

function validDate(v) {
  return typeof v === 'string' && DATE_RE.test(v) && !isNaN(new Date(v + 'T00:00:00').getTime());
}

function validTime(v) {
  return typeof v === 'string' && TIME_RE.test(v);
}

/**
 * 清洗单条原始记录。返回合法任务对象；title 为空等不可恢复问题返回 null。
 */
export function sanitizeTask(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim().slice(0, 200);
  if (!title) return null;

  const subtasks = Array.isArray(raw.subtasks)
    ? raw.subtasks
      .map((s) => ({ text: String(s && s.text || '').slice(0, 100), done: !!(s && s.done) }))
      .filter((s) => s.text)
    : [];
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((x) => String(x).slice(0, 30)).filter(Boolean)
    : [];

  return {
    id: raw.id ? String(raw.id) : (fallbackId || createId()),
    title,
    date: validDate(raw.date) ? raw.date : '',
    time: validTime(raw.time) ? raw.time : '',
    status: VALID_STATUS.includes(raw.status) ? raw.status : 'todo',
    priority: VALID_PRIORITY.includes(raw.priority) ? raw.priority : 'med',
    category: String(raw.category || '工作').slice(0, 40),
    scene: String(raw.scene || ''),
    duration: Number.isFinite(+raw.duration) && +raw.duration > 0 ? Math.min(1440, Math.round(+raw.duration)) : 45,
    reminder: Number.isFinite(+raw.reminder) ? Math.max(0, Math.round(+raw.reminder)) : 0,
    repeat: ['daily', 'weekly', 'monthly', 'yearly', 'none'].includes(raw.repeat) ? raw.repeat : 'none',
    repeatCustom: String(raw.repeatCustom || ''),
    subtasks,
    tags,
    note: String(raw.note || '').slice(0, 4000),
    pomos: Number.isFinite(+raw.pomos) ? Math.max(0, Math.round(+raw.pomos)) : 0,
    created: Number.isFinite(+raw.created) ? +raw.created : Date.now(),
    doneAt: Number.isFinite(+raw.doneAt) ? +raw.doneAt : null,
    parentRepeatId: String(raw.parentRepeatId || '')
  };
}

/** 批量清洗；非法条目被剔除并计数。 */
export function sanitizeTasks(raw) {
  if (!Array.isArray(raw)) return { tasks: [], dropped: 0 };
  let dropped = 0;
  const tasks = [];
  for (const item of raw) {
    const t = sanitizeTask(item);
    if (t) tasks.push(t);
    else dropped += 1;
  }
  return { tasks, dropped };
}

/**
 * 按 ID 去重合并：已有 ID 不覆盖；返回 {tasks, added, skipped}。
 * 保留 incoming 中不冲突的条目，existing 顺序在前。
 */
export function mergeTasks(existing, incoming) {
  const ids = new Set(existing.map((t) => t.id));
  const added = [];
  let skipped = 0;
  for (const t of incoming) {
    if (ids.has(t.id)) { skipped += 1; continue; }
    ids.add(t.id);
    added.push(t);
  }
  return { tasks: [...existing, ...added], added: added.length, skipped };
}

export function filterTasks(tasks, filter = {}, search = '') {
  const q = String(search || '').toLowerCase().trim();
  return tasks.filter((t) => {
    if (filter.status && t.status !== filter.status) return false;
    if (filter.priority && t.priority !== filter.priority) return false;
    if (filter.category && t.category !== filter.category) return false;
    if (filter.scene && t.scene !== filter.scene) return false;
    if (q) {
      const hay = [t.title, t.note, (t.tags || []).join(' '), t.category].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

const SORTERS = {
  due: (a, b) => compareDate(a.date, b.date) || timeToMin(a.time, 9999) - timeToMin(b.time, 9999) || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority],
  priority: (a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || compareDate(a.date, b.date),
  created: (a, b) => b.created - a.created,
  title: (a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN')
};

export function sortTasks(tasks, sort = 'due') {
  const sorter = SORTERS[sort] || SORTERS.due;
  return tasks.slice().sort(sorter);
}

/** 聚合统计；now 可注入便于测试。 */
export function computeStats(tasks, pomo = {}, now = new Date()) {
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === 'done').length;
  const doing = tasks.filter((t) => t.status === 'doing').length;
  const overdue = tasks.filter((t) => isOverdue(t, now)).length;
  const byCategory = {};
  const byScene = {};
  for (const t of tasks) {
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
    byScene[t.scene || '默认'] = (byScene[t.scene || '默认'] || 0) + 1;
  }
  const records = Array.isArray(pomo.records) ? pomo.records : [];
  const focusMinutes = records.reduce((s, r) => s + (Number(r.mins) || 0), 0);
  const today = todayStr(now);
  const todayFocus = records.filter((r) => r.date === today).reduce((s, r) => s + (Number(r.mins) || 0), 0);
  return {
    total, done, doing, overdue,
    completionRate: total ? Math.round((done / total) * 100) : 0,
    byCategory, byScene,
    focusMinutes, todayFocus,
    pomoCount: tasks.reduce((s, t) => s + (Number(t.pomos) || 0), 0)
  };
}

/** 近 14 天每日完成数趋势，返回 [{date, count}]。 */
export function completionTrend(tasks, now = new Date()) {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const ds = todayStr(d);
    days.push({ date: ds, count: 0 });
  }
  const index = Object.fromEntries(days.map((x, i) => [x.date, i]));
  for (const t of tasks) {
    if (t.status !== 'done' || !t.doneAt) continue;
    const ds = todayStr(new Date(t.doneAt));
    if (index[ds] !== undefined) days[index[ds]].count += 1;
  }
  return days;
}
