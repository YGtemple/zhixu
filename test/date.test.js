import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fmtDate, parseLocal, addDays, addMonthsClamped, startOfWeek,
  timeToMin, minToTime, isOverdue, diffDays, todayStr, isValidYmd
} from '../web/js/core/date.js';

test('fmtDate 输出本地 YYYY-MM-DD，非法输入返回空串', () => {
  assert.equal(fmtDate(new Date(2026, 0, 5)), '2026-01-05');
  assert.equal(fmtDate(null), '');
  assert.equal(fmtDate('bad'), '');
});

test('parseLocal 校验日期格式与合法性', () => {
  assert.equal(parseLocal('2026-02-29'), null); // 2026 非闰年
  assert.deepEqual(parseLocal('2024-02-29').getFullYear(), 2024);
  assert.equal(parseLocal('2026-13-01'), null);
  assert.equal(parseLocal('abc'), null);
});

test('isValidYmd 识别不存在的年月日', () => {
  assert.equal(isValidYmd(2026, 2, 30), false);
  assert.equal(isValidYmd(2026, 13, 1), false);
  assert.equal(isValidYmd(2026, 11, 29), true);
  assert.equal(isValidYmd(2024, 2, 29), true);
});

test('addMonthsClamped：月末钳制，1月31日 -> 2月最后一天', () => {
  const jan31 = new Date(2026, 0, 31);
  assert.equal(fmtDate(addMonthsClamped(jan31, 1)), '2026-02-28');
  assert.equal(fmtDate(addMonthsClamped(jan31, 2)), '2026-03-31');
  const leap = new Date(2024, 0, 31);
  assert.equal(fmtDate(addMonthsClamped(leap, 1)), '2024-02-29');
});

test('startOfWeek 周一起算', () => {
  // 2026-11-28 是周六
  const sat = new Date(2026, 10, 28);
  assert.equal(fmtDate(startOfWeek(sat, 1)), '2026-11-23');
});

test('时间互转与钳制', () => {
  assert.equal(timeToMin('09:30'), 570);
  assert.equal(timeToMin('', 540), 540);
  assert.equal(minToTime(570), '09:30');
  assert.equal(minToTime(1500), '23:45');
  assert.equal(minToTime(-10), '00:00');
});

test('isOverdue：已完成/无日期不算逾期；到期时间早于现在算逾期', () => {
  const now = new Date(2026, 10, 28, 12, 0);
  assert.equal(isOverdue({ status: 'done', date: '2026-11-27' }, now), false);
  assert.equal(isOverdue({ status: 'todo', date: '' }, now), false);
  assert.equal(isOverdue({ status: 'todo', date: '2026-11-27', time: '10:00' }, now), true);
  assert.equal(isOverdue({ status: 'todo', date: '2026-11-29', time: '10:00' }, now), false);
});

test('diffDays 按本地日历计算', () => {
  assert.equal(diffDays('2026-11-23', '2026-11-28'), 5);
  assert.ok(Number.isNaN(diffDays('bad', '2026-11-28')));
});

test('todayStr 与注入时间一致', () => {
  assert.equal(todayStr(new Date(2026, 10, 28)), '2026-11-28');
});
