import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginate } from '../web/js/core/paging.js';

test('首屏渲染第一页（100 条），剩余条数与总数正确', () => {
  const tasks = Array.from({ length: 1000 }, (_, i) => ({ id: 't' + i }));
  const r = paginate(tasks, 100);
  assert.equal(r.visible, 100);
  assert.equal(r.slice.length, 100);
  assert.equal(r.remain, 900);
  assert.equal(r.count, 1000);
  assert.equal(r.pages, 10);
  assert.equal(r.hasMore, true);
});

test('加载更多在已有条目上累积追加：loaded=200 时切片含前 200 条', () => {
  const tasks = Array.from({ length: 500 }, (_, i) => ({ id: 't' + i }));
  const r = paginate(tasks, 200);
  assert.equal(r.visible, 200);
  assert.equal(r.slice[0].id, 't0');
  assert.equal(r.slice[199].id, 't199');
  assert.equal(r.remain, 300);
});

test('列表不足一页时全部渲染，无剩余', () => {
  const tasks = Array.from({ length: 37 }, (_, i) => ({ id: 't' + i }));
  const r = paginate(tasks, 100);
  assert.equal(r.visible, 37);
  assert.equal(r.slice.length, 37);
  assert.equal(r.remain, 0);
  assert.equal(r.hasMore, false);
});

test('加载超过总数时截断到总数，remain 不为负', () => {
  const tasks = Array.from({ length: 120 }, (_, i) => ({ id: 't' + i }));
  const r = paginate(tasks, 500);
  assert.equal(r.visible, 120);
  assert.equal(r.remain, 0);
  assert.equal(r.hasMore, false);
});

test('空列表返回空切片与零计数', () => {
  const r = paginate([], 100);
  assert.deepEqual(r.slice, []);
  assert.equal(r.count, 0);
  assert.equal(r.remain, 0);
  assert.equal(r.pages, 1);
});

test('loaded 小于一页时按一页兜底，不出现空首屏', () => {
  const tasks = Array.from({ length: 300 }, (_, i) => ({ id: 't' + i }));
  const r = paginate(tasks, 0, 100);
  assert.equal(r.visible, 100);
  assert.equal(r.hasMore, true);
});
