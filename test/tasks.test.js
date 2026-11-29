import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeTask, sanitizeTasks, mergeTasks, filterTasks, sortTasks,
  computeStats, completionTrend, createId
} from '../web/js/logic/tasks.js';

test('sanitizeTask 补全默认值并裁剪字段', () => {
  const t = sanitizeTask({ title: '写报告', date: '2026-11-29', time: '10:00', tags: ['a'] });
  assert.equal(t.status, 'todo');
  assert.equal(t.priority, 'med');
  assert.equal(t.duration, 45);
  assert.ok(t.id);
});

test('sanitizeTask 拒绝空标题与非法日期/状态', () => {
  assert.equal(sanitizeTask({ title: '   ' }), null);
  assert.equal(sanitizeTask(null), null);
  const t = sanitizeTask({ title: 'x', date: '2026-13-99', status: 'ghost', priority: 'xxx' });
  assert.equal(t.date, '');
  assert.equal(t.status, 'todo');
  assert.equal(t.priority, 'med');
});

test('sanitizeTasks 统计被剔除的脏条目', () => {
  const { tasks, dropped } = sanitizeTasks([{ title: 'a' }, null, { note: 'no title' }, { title: 'b', subtasks: [{ text: '子' }] }]);
  assert.equal(tasks.length, 2);
  assert.equal(dropped, 2);
  assert.deepEqual(tasks[1].subtasks, [{ text: '子', done: false }]);
});

test('mergeTasks 按 ID 去重，不覆盖已有条目', () => {
  const existing = [{ id: '1', title: '旧' }];
  const incoming = [{ id: '1', title: '新' }, { id: '2', title: '第二条' }];
  const r = mergeTasks(existing, incoming);
  assert.equal(r.added, 1);
  assert.equal(r.skipped, 1);
  assert.equal(r.tasks[0].title, '旧');
  assert.equal(r.tasks[1].title, '第二条');
});

test('filterTasks 状态/优先级/分类/搜索组合过滤', () => {
  const tasks = [
    { id: '1', title: '买牛奶', status: 'todo', priority: 'low', category: '生活', tags: [], note: '' },
    { id: '2', title: '写周报', status: 'doing', priority: 'high', category: '工作', tags: ['周报'], note: '' },
    { id: '3', title: '复习', status: 'done', priority: 'med', category: '学习', tags: [], note: '' }
  ];
  assert.equal(filterTasks(tasks, { status: 'todo' }).length, 1);
  assert.equal(filterTasks(tasks, { priority: 'high' }).length, 1);
  assert.equal(filterTasks(tasks, {}, '周报')[0].id, '2');
  assert.equal(filterTasks(tasks, { category: '生活' }, '牛奶')[0].id, '1');
});

test('sortTasks 按截止时间、优先级、创建时间排序', () => {
  const tasks = [
    { id: '1', title: 'b', date: '2026-11-30', time: '', priority: 'low', created: 2 },
    { id: '2', title: 'a', date: '2026-11-29', time: '', priority: 'high', created: 1 }
  ];
  assert.equal(sortTasks(tasks, 'due')[0].id, '2');
  assert.equal(sortTasks(tasks, 'priority')[0].id, '2');
  assert.equal(sortTasks(tasks, 'created')[0].id, '1');
});

test('computeStats 聚合完成率、逾期、专注时长', () => {
  const now = new Date(2026, 10, 28, 12, 0);
  const tasks = [
    { id: '1', title: 'a', status: 'done', priority: 'med', category: '工作', scene: '', date: '', pomos: 1, doneAt: now.getTime() },
    { id: '2', title: 'b', status: 'todo', priority: 'high', category: '工作', scene: 'dev', date: '2026-11-27', pomos: 0 },
    { id: '3', title: 'c', status: 'todo', priority: 'low', category: '学习', scene: '', date: '', pomos: 0 }
  ];
  const stats = computeStats(tasks, { records: [{ date: '2026-11-28', mins: 25 }] }, now);
  assert.equal(stats.total, 3);
  assert.equal(stats.done, 1);
  assert.equal(stats.completionRate, 33);
  assert.equal(stats.overdue, 1);
  assert.equal(stats.focusMinutes, 25);
  assert.equal(stats.pomoCount, 1);
  assert.equal(stats.byScene.dev, 1);
});

test('completionTrend 返回近 14 天且统计完成数', () => {
  const now = new Date(2026, 10, 28);
  const today = '2026-11-28';
  const tasks = [{ status: 'done', doneAt: now.getTime(), title: 'x' }];
  const trend = completionTrend(tasks, now);
  assert.equal(trend.length, 14);
  assert.equal(trend.find((x) => x.date === today).count, 1);
});

test('createId 唯一且带前缀', () => {
  const a = createId(), b = createId();
  assert.notEqual(a, b);
  assert.ok(a.startsWith('t'));
});
