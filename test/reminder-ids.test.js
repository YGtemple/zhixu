import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReminderRegistry, reconcileReminders, planReleases } from '../web/js/core/reminder-ids.js';

test('同一键反复取到同一整数 id（重新调度复用，不叠加新通知）', () => {
  const reg = createReminderRegistry();
  const a = reg.idFor('r_t1_10');
  const b = reg.idFor('r_t1_10');
  assert.equal(a, b);
});

test('不同键分配互异整数，千键规模无碰撞', () => {
  const reg = createReminderRegistry();
  const ids = new Set();
  for (let i = 0; i < 1000; i += 1) {
    ids.add(reg.idFor('r_t' + i + '_' + (i % 5)));
  }
  assert.equal(ids.size, 1000);
});

test('释放键后整数可回收；新键不与仍占用的键冲突', () => {
  const reg = createReminderRegistry();
  const a = reg.idFor('r_t1_10');
  const b = reg.idFor('r_t2_15');
  reg.release('r_t1_10');
  const c = reg.idFor('r_t3_20');
  assert.notEqual(c, b);
  // 释放的 a 被回收复用
  reg.release('r_t2_15');
  const d = reg.idFor('r_t4_5');
  assert.ok([a, b].includes(d));
});

test('mapping 反映当前键值对；释放后从映射移除', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10');
  assert.deepEqual(reg.mapping(), { 'r_t1_10': 1 });
  reg.release('r_t1_10');
  assert.deepEqual(reg.mapping(), {});
});

test('空键抛错，不分配非法 id', () => {
  const reg = createReminderRegistry();
  assert.throws(() => reg.idFor(null));
});

test('快照序列化后可重建：映射与计数器恢复，重启后同键复用同一整数', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10');
  reg.idFor('r_t2_15');
  const snap = reg.snapshot();
  assert.deepEqual(snap.mapping, { 'r_t1_10': 1, 'r_t2_15': 2 });
  assert.equal(snap.counter, 3);

  const restored = createReminderRegistry(snap);
  assert.equal(restored.idFor('r_t1_10'), 1);
  assert.equal(restored.idFor('r_t2_15'), 2);
  // 计数器续接，不与已占用 id 冲突
  assert.equal(restored.idFor('r_t3_5'), 3);
});

test('快照损坏/缺字段时回落空注册表，不抛错', () => {
  const reg = createReminderRegistry({ mapping: { bad: 'x' }, counter: -2 });
  assert.deepEqual(reg.mapping(), {});
  assert.equal(reg.idFor('r_t1_10'), 1);
});

test('对账：活跃键对应 id 保留，过期/重复的已调度 id 进入待撤销清单并去重', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10'); // id 1 活跃
  reg.idFor('r_t2_15'); // id 2 已失效（任务删除/完成）
  reg.idFor('r_t3_5');  // id 3 未在插件侧调度
  const res = reconcileReminders(reg, ['r_t1_10'], [1, 2, 2, 99]);
  assert.deepEqual(res.active, { 'r_t1_10': 1 });
  assert.deepEqual(res.toCancel, [2, 99]);
});

test('对账：插件侧无 pending 通知时待撤销清单为空', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10');
  const res = reconcileReminders(reg, ['r_t1_10'], []);
  assert.deepEqual(res.toCancel, []);
});

test('对账幂等：重复调用同一活跃集合与 pending 清单，待撤销结果一致', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10');
  reg.idFor('r_t2_15');
  const r1 = reconcileReminders(reg, ['r_t1_10'], [2, 2, 99]);
  const r2 = reconcileReminders(reg, ['r_t1_10'], [2, 2, 99]);
  assert.deepEqual(r1.toCancel, r2.toCancel);
  assert.deepEqual(r1.active, r2.active);
});

test('planReleases：取消成功的非活跃键释放；取消失败的 id 保留映射；活跃键不动', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10'); // id 1 活跃
  reg.idFor('r_t2_15'); // id 2 取消成功 → 释放
  reg.idFor('r_t3_5');  // id 3 取消失败 → 保留
  const { release, retain } = planReleases(reg, ['r_t1_10'], [3]);
  assert.deepEqual(release, ['r_t2_15']);
  assert.deepEqual(retain, ['r_t3_5']);
  for (const k of release) reg.release(k);
  assert.deepEqual(reg.mapping(), { 'r_t1_10': 1, 'r_t3_5': 3 });
});

test('planReleases：空失败集合时释放全部非活跃键；空活跃集合时无键被保留', () => {
  const reg = createReminderRegistry();
  reg.idFor('r_t1_10');
  reg.idFor('r_t2_15');
  const all = planReleases(reg, [], []);
  assert.deepEqual(all.retain, []);
  assert.deepEqual(all.release.sort(), ['r_t1_10', 'r_t2_15']);
});
