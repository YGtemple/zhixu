/**
 * 日期与时间纯函数工具。
 * 全部基于本地时区（用户所在日历），不做 UTC 换算；返回字符串统一 YYYY-MM-DD。
 * 该模块不引用 DOM / localStorage，可直接在 Node 测试中复用。
 */

export const pad = (n) => String(n).padStart(2, '0');

/** Date -> YYYY-MM-DD（本地时区）；非法输入返回 ''。 */
export function fmtDate(d) {
  if (!d || isNaN(new Date(d).getTime())) return '';
  const x = new Date(d);
  return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
}

export function todayStr(now = new Date()) {
  return fmtDate(now);
}

/** 校验公历年月日真实存在（不依赖 Date roll-over 推断）。 */
export function isValidYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return !isNaN(dt) && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** 解析 'YYYY-MM-DD' 为本地零点 Date；格式非法或日期不存在返回 null。 */
export function parseLocal(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!isValidYmd(y, m, d)) return null;
  return new Date(y, m - 1, d);
}

/** 日期 + 'HH:MM' -> Date；日期非法返回 null。time 缺省取 23:59。 */
export function parseDateTime(date, time) {
  const d = parseLocal(date);
  if (!d) return null;
  const [h, m] = (time || '23:59').split(':').map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h || 0, m || 0, 0, 0);
}

export function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  return x;
}

/**
 * 月份加法并钳制到目标月最后一天（月末边界修复）。
 * 例：1 月 31 日 + 1 个月 -> 2 月 28/29 日，而不是溢出到 3 月。
 */
export function addMonthsClamped(d, n) {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = Math.min(d.getDate(), lastDay);
  return new Date(target.getFullYear(), target.getMonth(), day);
}

/** 周一起算的本周零点；weekStart 0=周日 1=周一。 */
export function startOfWeek(d = new Date(), weekStart = 1) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const offset = (x.getDay() - weekStart + 7) % 7;
  x.setDate(x.getDate() - offset);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** 'HH:MM' -> 分钟数；非法/空值回落 fallback。 */
export function timeToMin(time, fallback = 9 * 60) {
  if (!time) return fallback;
  const [h, m] = String(time).split(':').map(Number);
  if (isNaN(h)) return fallback;
  return (h || 0) * 60 + (isNaN(m) ? 0 : m);
}

/** 分钟 -> 'HH:MM'，钳制在 00:00–23:45。 */
export function minToTime(min) {
  const clamped = Math.max(0, Math.min(23 * 60 + 45, Math.round(min)));
  return pad(Math.floor(clamped / 60)) + ':' + pad(clamped % 60);
}

/** 日期字符串比较：a < b -> -1，相等 0，a > b -> 1；空值排在最前。 */
export function compareDate(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 两个日期字符串相差的整天数（b - a，本地日历）。非法返回 NaN。 */
export function diffDays(a, b) {
  const da = parseLocal(a);
  const db = parseLocal(b);
  if (!da || !db) return NaN;
  return Math.round((db - da) / 86400000);
}

/** 是否逾期：已完成或无日期不算逾期；否则截止时间早于 now。 */
export function isOverdue(task, now = new Date()) {
  if (!task || task.status === 'done' || !task.date) return false;
  const due = parseDateTime(task.date, task.time);
  return due !== null && due.getTime() < now.getTime();
}

/** 返回某天的星期名（中文）。 */
export function weekdayLabel(dateStr) {
  const d = parseLocal(dateStr);
  if (!d) return '';
  return '日一二三四五六'[d.getDay()];
}
