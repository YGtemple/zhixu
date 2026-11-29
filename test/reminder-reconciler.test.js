import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReminderRegistry } from '../web/js/core/reminder-ids.js';
import { createReminderReconciler } from '../web/js/core/reminder-reconciler.js';
import { createBridge } from '../web/js/core/bridge.js';
import { persistBucket, persistState, defaultApiConfig } from '../web/js/state/persistence.js';
import { STORAGE } from '../web/js/core/constants.js';

/** 记录调用、可注入异常 / 失败通道的假 bridge；pending 清单随成功取消动态移除。 */
function fakeBridge({ scheduled, pending = [], failIds = new Set(), throwIds = new Set() } = {}) {
  const pendingSet = new Set(pending);
  const calls = { list: 0, cancel: [] };
  return {
    calls,
    async listScheduled() {
      calls.list++;
      if (scheduled instanceof Error) throw scheduled;
      if (scheduled) return scheduled;
      return { channel: 'native', ids: [...pendingSet] };
    },
    async cancelNotification(id) {
      calls.cancel.push(id);
      if (throwIds.has(id)) throw new Error('cancel boom');
      if (failIds.has(id)) return { channel: 'none' }; // 失败：保留在 pending，下次重试
      pendingSet.delete(id);
      return { channel: 'native' };
    }
  };
}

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

test('对账：listScheduled 抛错 → aborted，不释放任何映射、不调用取消', async () => {
  const registry = createReminderRegistry();
  registry.idFor('r_a'); registry.idFor('r_b');
  const bridge = fakeBridge({ scheduled: new Error('pending read boom') });
  const reconciler = createReminderReconciler({ bridge, registry, adapter: memAdapter(), registryKey: STORAGE.REMINDERS });

  const out = await reconciler.reconcile(['r_b']);
  assert.equal(out.aborted, true);
  assert.deepEqual(out.released, []);
  assert.deepEqual(new Set(out.retained), new Set(['r_a', 'r_b']));
  assert.deepEqual(bridge.calls.cancel, []);
  assert.deepEqual(Object.keys(registry.mapping()).sort(), ['r_a', 'r_b']);
});

test('对账：listScheduled 返回 failed 标记 → aborted，保持注册表现状', async () => {
  const registry = createReminderRegistry();
  registry.idFor('r_a'); registry.idFor('r_b');
  const bridge = fakeBridge({ scheduled: { channel: 'native', ids: [], failed: true } });
  const reconciler = createReminderReconciler({ bridge, registry, adapter: memAdapter(), registryKey: STORAGE.REMINDERS });

  const out = await reconciler.reconcile(['r_b']);
  assert.equal(out.aborted, true);
  assert.deepEqual(out.released, []);
  assert.deepEqual(new Set(out.retained), new Set(['r_a', 'r_b']));
  assert.deepEqual(bridge.calls.cancel, []);
});

test('对账：取消回落 none 视为失败，非活跃键保留映射与整数', async () => {
  const registry = createReminderRegistry();
  const idA = registry.idFor('r_a'); const idB = registry.idFor('r_b');
  const bridge = fakeBridge({
    pending: [idA, idB],
    failIds: new Set([idA])
  });
  const adapter = memAdapter();
  const reconciler = createReminderReconciler({ bridge, registry, adapter, registryKey: STORAGE.REMINDERS });

  const out = await reconciler.reconcile(['r_b']);
  assert.equal(out.aborted, false);
  assert.deepEqual(out.released, []);
  assert.deepEqual(new Set(out.retained), new Set(['r_a', 'r_b']));
  assert.deepEqual(bridge.calls.cancel, [idA]);
  // 失败保留的映射仍落快照，供下次启动恢复。
  const snap = JSON.parse(adapter.getItem(STORAGE.REMINDERS));
  assert.deepEqual(snap.mapping.r_a, idA);
  assert.deepEqual(snap.mapping.r_b, idB);
});

test('对账：取消抛错视为失败，键保留待重试', async () => {
  const registry = createReminderRegistry();
  const idA = registry.idFor('r_a');
  const bridge = fakeBridge({
    pending: [idA],
    throwIds: new Set([idA])
  });
  const reconciler = createReminderReconciler({ bridge, registry, adapter: memAdapter(), registryKey: STORAGE.REMINDERS });

  const out = await reconciler.reconcile([]);
  assert.equal(out.aborted, false);
  assert.deepEqual(out.released, []);
  assert.ok(out.retained.includes('r_a'));
});

test('对账：取消成功才释放非活跃键，活跃键一律保留', async () => {
  const registry = createReminderRegistry();
  const idA = registry.idFor('r_a'); const idB = registry.idFor('r_b');
  const bridge = fakeBridge({ pending: [idA, idB] });
  const adapter = memAdapter();
  const reconciler = createReminderReconciler({ bridge, registry, adapter, registryKey: STORAGE.REMINDERS });

  const out = await reconciler.reconcile(['r_b']);
  assert.equal(out.aborted, false);
  assert.deepEqual(out.released, ['r_a']);
  assert.deepEqual(out.retained, ['r_b']);
  assert.deepEqual(bridge.calls.cancel, [idA]);
  const snap = JSON.parse(adapter.getItem(STORAGE.REMINDERS));
  assert.equal(snap.mapping.r_a, undefined);
  assert.equal(snap.mapping.r_b, idB);
});

test('对账：重复调用同一活跃集合与 pending 清单，结果一致且不重复取消', async () => {
  const registry = createReminderRegistry();
  const idA = registry.idFor('r_a'); const idB = registry.idFor('r_b');
  const bridge = fakeBridge({ pending: [idA, idB] });
  const reconciler = createReminderReconciler({ bridge, registry, adapter: memAdapter(), registryKey: STORAGE.REMINDERS });

  const first = await reconciler.reconcile(['r_b']);
  const second = await reconciler.reconcile(['r_b']);
  assert.deepEqual(first.released, ['r_a']);
  assert.equal(second.aborted, false);
  assert.deepEqual(second.released, []);
  assert.deepEqual(second.retained, ['r_b']);
  // 第一轮已撤销 r_a；第二轮待撤销清单为空，不再调用 cancel。
  assert.deepEqual(bridge.calls.cancel, [idA]);
});

test('cancelOne：成功释放映射；失败保留映射与整数', async () => {
  const registry = createReminderRegistry();

  const okReconciler = createReminderReconciler({ bridge: fakeBridge(), registry });
  const ok = await okReconciler.cancelOne('r_x');
  assert.equal(ok.released, true);
  assert.deepEqual(registry.mapping(), {});

  const yId = registry.idFor('r_y');
  const failReconciler = createReminderReconciler({ bridge: fakeBridge({ failIds: new Set([yId]) }), registry });
  const failed = await failReconciler.cancelOne('r_y');
  assert.equal(failed.released, false);
  assert.ok(registry.mapping().r_y != null);
});

test('原生 remember 流程：配额递增与全量落盘后桶内无明文，安全区仍可取回机密', async () => {
  const storeMap = new Map();
  const plugins = {
    SecureStore: {
      async set({ key, value }) { storeMap.set(key, value); },
      async get({ key }) { return { value: storeMap.has(key) ? storeMap.get(key) : null }; },
      async remove({ key }) { storeMap.delete(key); }
    }
  };
  const bridge = createBridge({ cap: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: plugins } });
  const adapter = memAdapter();

  const SECURE_KEY = 'zhixu.apiKey';
  const state = {
    api: { ...defaultApiConfig(), url: 'https://native.test', rememberKey: true, key: 'secret-777' }
  };

  // 原生记住：机密先进安全区；随后模拟配额递增回调写单桶。
  const setRes = await bridge.secureSet(SECURE_KEY, state.api.key);
  assert.equal(setRes.persisted, true);
  state.api.usedToday = 1;
  persistBucket(adapter, 'api', state);

  // 退出时全量落盘（persistState）：桶内仍不带明文。
  state.api.usedSession = 1;
  persistState(adapter, state);

  const raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.rememberKey, true);
  assert.equal(raw.usedToday, 1);
  assert.equal(raw.usedSession, 1);

  // 配置桶无明文副本后，机密仍由安全区独立保管，可原样取回。
  const restored = await bridge.secureGet(SECURE_KEY);
  assert.equal(restored.value, 'secret-777');
});
