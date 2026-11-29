/**
 * 周期任务推算（纯函数，无 DOM、无状态）。
 *
 * 设计原则：
 * - 周期任务只保存一条规则与锚点日期，出现日期按需展开，不物化整排实例。
 * - 月末边界：1 月 31 日的月重复，2 月落到最后一天，3 月恢复 31 日；不逐级链式钳制。
 * - 周末/月末等边界在单元测试中固定回归（test/recurrence.test.js）。
 */

import {
  fmtDate, parseLocal, addDays, compareDate
} from '../core/date.js';

const WEEKDAY_MAP = {
  '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6,
  '周日': 0, '星期日': 0, '星期天': 0, '周一': 1, '星期二': 2, '周三': 3,
  '星期四': 4, '周五': 5, '星期六': 6
};

/** 解析 repeatCustom 中的星期关键字，返回 0(周日)-6(周六) 去重升序数组。 */
export function ruleWeekdays(repeatCustom) {
  if (!repeatCustom) return [];
  const found = new Set();
  for (const key of Object.keys(WEEKDAY_MAP)) {
    if (repeatCustom.includes(key)) found.add(WEEKDAY_MAP[key]);
  }
  return Array.from(found).sort((a, b) => a - b);
}

/** 第 n 个月的同日；月末钳制（只在目标月不足时回落，次月恢复锚点日）。 */
function monthlyNth(anchor, n) {
  const target = new Date(anchor.getFullYear(), anchor.getMonth() + n, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = Math.min(anchor.getDate(), lastDay);
  return new Date(target.getFullYear(), target.getMonth(), day);
}

/** 第 n 年的同日；2/29 在平年回落 2/28。 */
function yearlyNth(anchor, n) {
  const y = new Date(anchor.getFullYear() + n, anchor.getMonth(), anchor.getDate());
  if (y.getDate() !== anchor.getDate()) y.setDate(0);
  return y;
}

/** 按规则取锚点之后第 n 次出现（n 从 1 开始）；无规则返回 null。 */
function ruleNth(anchor, task, n) {
  switch (task.repeat) {
    case 'daily': return addDays(anchor, n);
    case 'weekly': return addDays(anchor, 7 * n);
    case 'monthly': return monthlyNth(anchor, n);
    case 'yearly': return yearlyNth(anchor, n);
    default: return null;
  }
}

/** 自定义星期：anchor 之后下一个落在目标星期上的日期。 */
function nextCustomWeekday(anchor, weekdays) {
  if (!weekdays.length) return '';
  for (let i = 1; i <= 14; i++) {
    const x = addDays(anchor, i);
    if (weekdays.includes(x.getDay())) return fmtDate(x);
  }
  return '';
}

/**
 * 推算 task 锚点之后、严格晚于 afterStr 的下一次出现日期。
 * @returns {string} YYYY-MM-DD；无后续返回 ''。
 */
export function nextOccurrenceAfter(task, afterStr) {
  const anchor = parseLocal(task.date);
  if (!anchor || !task.repeat || task.repeat === 'none') return '';
  const after = afterStr ? parseLocal(afterStr) : new Date(0);
  const afterLabel = after ? fmtDate(after) : '';
  const weekdays = ruleWeekdays(task.repeatCustom);

  if (task.repeat === 'weekly' && weekdays.length) {
    let cur = anchor;
    for (let i = 0; i < 52; i++) {
      const next = nextCustomWeekday(cur, weekdays);
      if (!next) return '';
      if (!afterLabel || compareDate(next, afterLabel) > 0) return next;
      cur = parseLocal(next);
    }
    return '';
  }

  for (let n = 1; n <= 400; n++) {
    const next = ruleNth(anchor, task, n);
    if (!next) return '';
    const label = fmtDate(next);
    if (!afterLabel || compareDate(label, afterLabel) > 0) return label;
  }
  return '';
}

/**
 * 展开 [startStr, endStr] 区间内的所有出现日期（含两端）。
 * @param {object} task 任务（需含 date/repeat/repeatCustom）
 * @param {string} startStr 区间起点 YYYY-MM-DD
 * @param {string} endStr 区间终点 YYYY-MM-DD
 * @param {object} opts {limit=62} 安全上限，避免异常规则导致无限展开
 * @returns {string[]} 排序后的日期字符串数组
 */
export function expandOccurrences(task, startStr, endStr, opts = {}) {
  const limit = opts.limit || 62;
  const anchor = parseLocal(task.date);
  if (!anchor || !task.repeat || task.repeat === 'none') return [];
  if (compareDate(startStr, endStr) > 0) return [];

  const out = [];
  const weekdays = ruleWeekdays(task.repeatCustom);

  if (task.repeat === 'weekly' && weekdays.length) {
    let cur = anchor;
    let next = nextCustomWeekday(anchor, weekdays);
    while (next && out.length < limit) {
      if (compareDate(next, endStr) > 0) break;
      if (compareDate(next, startStr) >= 0) out.push(next);
      cur = parseLocal(next);
      next = nextCustomWeekday(cur, weekdays);
    }
    return out.sort(compareDate);
  }

  const anchorLabel = fmtDate(anchor);
  if (compareDate(anchorLabel, startStr) >= 0 && compareDate(anchorLabel, endStr) <= 0) {
    out.push(anchorLabel);
  }
  for (let n = 1; out.length < limit; n++) {
    const next = ruleNth(anchor, task, n);
    if (!next) break;
    const label = fmtDate(next);
    if (compareDate(label, endStr) > 0) break;
    if (compareDate(label, startStr) >= 0) out.push(label);
  }
  return out.sort(compareDate);
}

/** 供视图判断：某日期是否有该周期任务的一次出现。 */
export function occursOn(task, dateStr) {
  const anchor = parseLocal(task.date);
  if (!anchor) return false;
  if (fmtDate(anchor) === dateStr) return true;
  if (!task.repeat || task.repeat === 'none') return false;
  return expandOccurrences(task, dateStr, dateStr).includes(dateStr);
}

/** 周视图辅助：返回周一起的 7 天日期字符串。 */
export function weekDays(anchor = new Date(), weekStart = 1) {
  const x = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  const offset = (x.getDay() - weekStart + 7) % 7;
  x.setDate(x.getDate() - offset);
  return Array.from({ length: 7 }, (_, i) => fmtDate(addDays(x, i)));
}
