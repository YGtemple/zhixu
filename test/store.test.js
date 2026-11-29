import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadState } from '../web/js/state/persistence.js';
import { createStore } from '../web/js/state/store.js';
import { STORAGE } from '../web/js/core/constants.js';
import { todayStr } from '../web/js/core/date.js';

function memAdapter() {
  const m = new Map();
  return {
    type: 'memory',
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    _map: m
  };
}

test('首次载入使用默认值，不抛异常', () => {
  const adapter = memAdapter();
  const { state, meta } = loadState(adapter);
  assert.deepEqual(state.tasks, []);
  assert.equal(state.api.url, '');
  assert.equal(meta.storageType, 'memory');
});

test('状态持久化后可重新载入，字段往返一致', () => {
  const adapter = memAdapter();
  const store = createStore(adapter);
  store.addTask({ title: '往返任务', date: '2026-11-29', priority: 'high' });
  store.setUi({ theme: 'dark' });

  const reloaded = createStore(memAdapterFrom(adapter));
  assert.equal(reloaded.getState().tasks.length, 1);
  assert.equal(reloaded.getState().tasks[0].title, '往返任务');
  assert.equal(reloaded.getState().ui.theme, 'dark');
});

function memAdapterFrom(src) {
  const m = new Map(src._map);
  return { type: 'memory', getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
}

test('损坏的存储桶回落默认值，不拖垮应用', () => {
  const adapter = memAdapter();
  adapter.setItem(STORAGE.TASKS, '{broken json');
  adapter.setItem(STORAGE.POMO, '[{"oops"');
  const { state } = loadState(adapter);
  assert.deepEqual(state.tasks, []);
  assert.deepEqual(state.pomo.records, []);
});

test('从 v3 旧键一次性迁移到 v4', () => {
  const adapter = memAdapter();
  adapter.setItem('zhixu_tasks_v3', JSON.stringify([{ title: '旧任务', status: 'todo' }]));
  adapter.setItem('zhixu_api_v3', JSON.stringify({ url: 'https://example.com', key: 'legacy' }));
  const { state, meta } = loadState(adapter);
  assert.equal(meta.migrated, true);
  assert.equal(state.tasks[0].title, '旧任务');
  assert.equal(state.api.url, 'https://example.com');
  // v4 已写入
  assert.ok(adapter.getItem(STORAGE.TASKS));
});

test('addTask 清洗输入；updateTask 合并；setStatus 记录 doneAt', () => {
  const store = createStore(memAdapter());
  const t = store.addTask({ title: '  任务  ', date: 'bad-date', priority: 'xxx' });
  assert.equal(t.date, '');
  assert.equal(t.priority, 'med');
  store.updateTask(t.id, { title: '改名', priority: 'high' });
  assert.equal(store.getState().tasks[0].title, '改名');
  store.setStatus(t.id, 'done');
  assert.equal(store.getState().tasks[0].doneAt != null, true);
});

test('mergeIncoming 按 ID 去重并返回统计', () => {
  const store = createStore(memAdapter());
  store.addTask({ id: 'dup', title: '已有' });
  const r = store.mergeIncoming([
    { id: 'dup', title: '重复' },
    { id: 'new', title: '新增' }
  ], [{ date: '2026-11-28', mins: 25 }]);
  assert.equal(r.added, 1);
  assert.equal(r.skipped, 1);
  assert.equal(store.getState().pomo.records.length, 1);
});

test('mergeIncoming 番茄跨日边界：仅今日记录计入 todayMins，昨日记录只存档', () => {
  const mem = memAdapter();
  const store = createStore(mem);
  const today = todayStr();
  const yesterday = '2026-11-28';
  store.mergeIncoming([], [
    { date: today, mins: 25 },
    { date: today, mins: 20 },
    { date: yesterday, mins: 45 }
  ]);
  assert.equal(store.getState().pomo.todayMins, 45);
  assert.equal(store.getState().pomo.count, 3);
  assert.equal(store.getState().pomo.records.length, 3);
});

test('recordPomo 累计今日分钟；跨日补记不计入 todayMins；clearAll 清空任务与记录', () => {
  const store = createStore(memAdapter());
  store.addTask({ title: 'x' });
  const today = todayStr();
  store.recordPomo({ date: today, mins: 25 });
  store.recordPomo({ date: today, mins: 25 });
  assert.equal(store.getState().pomo.todayMins, 50);
  // 跨日补记：只存档，不累加今日分钟
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const yStr = yesterday.getFullYear() + '-' + String(yesterday.getMonth() + 1).padStart(2, '0') + '-' + String(yesterday.getDate()).padStart(2, '0');
  store.recordPomo({ date: yStr, mins: 40 });
  assert.equal(store.getState().pomo.todayMins, 50);
  // 跨日补记不得覆盖当日日期戳
  assert.equal(store.getState().pomo.dateStamp, today);
  assert.equal(store.getState().pomo.count, 3);
  store.clearAll();
  assert.equal(store.getState().tasks.length, 0);
  assert.equal(store.getState().pomo.records.length, 0);
});

test('mergeIncoming 导入番茄记录累计今日次数与分钟，历史日期只入数组', () => {
  const store = createStore(memAdapter());
  const today = todayStr();
  store.mergeIncoming([], [
    { date: today, mins: 25 },
    { date: today, mins: 20 },
    { date: '2000-01-01', mins: 30 }
  ]);
  const pomo = store.getState().pomo;
  assert.equal(pomo.records.length, 3);
  assert.equal(pomo.count, 3);
  assert.equal(pomo.todayMins, 45);
});

test('updateApi 与 persistAll 写 api 桶都不落地明文 key，内存密钥保留', () => {
  const adapter = memAdapter();
  const store = createStore(adapter);
  store.updateApi({ url: 'https://x.test', key: 'secret-9', rememberKey: true, model: 'm' });

  let raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.url, 'https://x.test');
  assert.equal(raw.model, 'm');
  assert.equal(store.getState().api.key, 'secret-9');

  store.getState().api.usedToday = 5;
  store.persistAll();
  raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.usedToday, 5);
});

test('applyNaturalEdit：批量置进行中；移动改期；无效计划返回 null', () => {
  const store = createStore(memAdapter());
  const hi = store.addTask({ title: '紧急修复', priority: 'high', status: 'todo' });
  const med = store.addTask({ title: '普通事项', priority: 'med', status: 'todo' });

  const batch = store.applyNaturalEdit({ kind: 'batch-status', ids: [hi.id], status: 'doing', count: 1 });
  assert.equal(batch.count, 1);
  assert.equal(store.getState().tasks.find((t) => t.id === hi.id).status, 'doing');

  const move = store.applyNaturalEdit({ kind: 'move', id: med.id, date: '2026-12-01', time: '14:00' });
  assert.equal(move.id, med.id);
  assert.equal(store.getState().tasks.find((t) => t.id === med.id).date, '2026-12-01');

  assert.equal(store.applyNaturalEdit({ kind: 'move', id: 'no-such', date: '2026-12-01' }), null);
  assert.equal(store.applyNaturalEdit(null), null);
});
