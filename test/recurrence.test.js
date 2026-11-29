import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextOccurrenceAfter, expandOccurrences, occursOn, ruleWeekdays } from '../web/js/logic/recurrence.js';

test('daily：锚点次日', () => {
  const t = { date: '2026-11-28', repeat: 'daily' };
  assert.equal(nextOccurrenceAfter(t, '2026-11-28'), '2026-11-29');
});

test('weekly：间隔 7 天', () => {
  const t = { date: '2026-11-23', repeat: 'weekly' }; // 周一
  assert.equal(nextOccurrenceAfter(t, '2026-11-23'), '2026-11-30');
});

test('monthly：月末钳制，1月31日 -> 2月28日', () => {
  const t = { date: '2026-01-31', repeat: 'monthly' };
  assert.equal(nextOccurrenceAfter(t, '2026-01-31'), '2026-02-28');
  assert.equal(nextOccurrenceAfter(t, '2026-02-28'), '2026-03-31');
});

test('yearly：闰年 2/29 -> 平年 2/28', () => {
  const t = { date: '2024-02-29', repeat: 'yearly' };
  assert.equal(nextOccurrenceAfter(t, '2024-02-29'), '2025-02-28');
});

test('ruleWeekdays 解析中文星期并去重排序', () => {
  assert.deepEqual(ruleWeekdays('周一 周三 周一'), [1, 3]);
  assert.deepEqual(ruleWeekdays('星期日'), [0]);
  assert.deepEqual(ruleWeekdays(''), []);
});

test('自定义星期：周日锚点后的周一、周三', () => {
  const t = { date: '2026-11-22', repeat: 'weekly', repeatCustom: '周一 周三' };
  assert.equal(nextOccurrenceAfter(t, '2026-11-22'), '2026-11-23');
  const range = expandOccurrences(t, '2026-11-23', '2026-11-30');
  assert.deepEqual(range, ['2026-11-23', '2026-11-25', '2026-11-30']);
});

test('expandOccurrences 区间展开 daily 并排序', () => {
  const t = { date: '2026-11-23', repeat: 'daily' };
  const range = expandOccurrences(t, '2026-11-24', '2026-11-26');
  assert.deepEqual(range, ['2026-11-24', '2026-11-25', '2026-11-26']);
});

test('monthly 跨 2 月展开保留月末钳制', () => {
  const t = { date: '2026-01-31', repeat: 'monthly' };
  const range = expandOccurrences(t, '2026-02-01', '2026-03-31');
  assert.deepEqual(range, ['2026-02-28', '2026-03-31']);
});

test('none / 无日期：不产生出现日期', () => {
  assert.deepEqual(expandOccurrences({ date: '2026-11-28', repeat: 'none' }, '2026-11-28', '2026-12-31'), []);
  assert.deepEqual(expandOccurrences({ date: '', repeat: 'daily' }, '2026-11-28', '2026-12-31'), []);
});

test('occursOn 识别锚点与周期出现日', () => {
  const t = { date: '2026-11-23', repeat: 'weekly' };
  assert.equal(occursOn(t, '2026-11-23'), true);
  assert.equal(occursOn(t, '2026-11-30'), true);
  assert.equal(occursOn(t, '2026-11-24'), false);
});

test('展开数量受 limit 保护，不无限递归', () => {
  const t = { date: '2026-01-01', repeat: 'daily' };
  const range = expandOccurrences(t, '2026-01-01', '2027-12-31', { limit: 30 });
  assert.ok(range.length <= 30);
});
