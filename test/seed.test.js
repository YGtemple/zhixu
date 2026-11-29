import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scenePack, SCENE_PACK_KEYS, dedupePack } from '../web/js/core/seed.js';

const NOW = new Date(2026, 10, 29, 10, 0);

test('scenePack 四包均返回条目，字段具备默认值', () => {
  for (const key of SCENE_PACK_KEYS) {
    const items = scenePack(key, NOW);
    assert.ok(items.length >= 4, key + ' 条目数');
    for (const t of items) {
      assert.ok(t.title);
      assert.equal(t.status, 'todo');
      assert.ok(t.duration > 0);
      assert.ok(Array.isArray(t.tags));
    }
  }
  assert.equal(SCENE_PACK_KEYS.length, 4);
});

test('dedupePack：标题+日期+时间相同视为重复，跳过副本', () => {
  const existing = [{ title: '写周报', date: '2026-11-29', time: '10:00' }];
  const items = [
    { title: '写周报', date: '2026-11-29', time: '10:00' },
    { title: '写周报', date: '2026-11-30', time: '10:00' },
    { title: '新任务', date: '', time: '' }
  ];
  const { added, skipped } = dedupePack(existing, items);
  assert.equal(skipped, 1);
  assert.deepEqual(added.map((t) => t.title), ['写周报', '新任务']);
});

test('dedupePack：包内自重复也会被第二次出现去重', () => {
  const items = [
    { title: 'A', date: '2026-11-29', time: '' },
    { title: 'A', date: '2026-11-29', time: '' }
  ];
  const { added, skipped } = dedupePack([], items);
  assert.equal(added.length, 1);
  assert.equal(skipped, 1);
});
