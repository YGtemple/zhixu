import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadState, persistBucket, persistState, publicApiConfig, defaultApiConfig } from '../web/js/state/persistence.js';
import { createBridge } from '../web/js/core/bridge.js';
import { STORAGE } from '../web/js/core/constants.js';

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

test('publicApiConfig：任何记住口径下都剔除明文 key，其余配置保留', () => {
  const a = { ...defaultApiConfig(), url: 'https://x.test', key: 'secret-123', rememberKey: false };
  assert.equal(publicApiConfig(a).key, undefined);
  assert.equal(publicApiConfig(a).url, 'https://x.test');
  const b = { ...a, rememberKey: true };
  // 原生记住状态也不把明文写进配置桶；机密只进 SecureStore，Web 只留会话内存。
  assert.equal(publicApiConfig(b).key, undefined);
  assert.equal(publicApiConfig(b).rememberKey, true);
  assert.equal(publicApiConfig(b).url, 'https://x.test');
});

test('默认不记住密钥：api 桶落盘不含 key，重载后状态中 key 为空', () => {
  const adapter = memAdapter();
  const { state } = loadState(adapter);
  state.api.url = 'https://x.test';
  state.api.key = 'secret-123';
  state.api.rememberKey = false;
  persistBucket(adapter, 'api', state);

  const raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.url, 'https://x.test');

  const reloaded = loadState(adapter);
  assert.equal(reloaded.state.api.key, '');
  assert.equal(reloaded.state.api.url, 'https://x.test');
});

test('原生记住口径：内存保留 key，配置桶不写明文副本；重载不从桶回读明文', () => {
  const adapter = memAdapter();
  const { state } = loadState(adapter);
  state.api.url = 'https://x.test';
  state.api.key = 'secret-456';
  state.api.rememberKey = true;
  persistBucket(adapter, 'api', state);

  const raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.rememberKey, true);
  assert.equal(raw.url, 'https://x.test');
  // 内存状态仍持有会话内使用的密钥（SecureStore 还原由 bridge 通道负责）。
  assert.equal(state.api.key, 'secret-456');

  const reloaded = loadState(adapter);
  assert.equal(reloaded.state.api.key, '');
  assert.equal(reloaded.state.api.url, 'https://x.test');
});

test('配额递增回调落盘 api 桶：计数持久化，明文 key 不进桶（漏网路径回归）', () => {
  const adapter = memAdapter();
  const { state } = loadState(adapter);
  state.api.url = 'https://x.test';
  state.api.key = 'plain-secret-42';
  state.api.rememberKey = true;
  // 模拟 bumpQuota：只改配额计数后再写 api 桶，不经显式 strip 标记。
  state.api.usedToday = 3;
  state.api.usedSession = 2;
  persistBucket(adapter, 'api', state);

  const raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.usedToday, 3);
  assert.equal(raw.usedSession, 2);
  assert.equal(raw.url, 'https://x.test');
});

test('退出时 persistAll 全量落盘：api 桶同样无明文 key（beforeunload 路径回归）', () => {
  const adapter = memAdapter();
  const { state } = loadState(adapter);
  state.api.url = 'https://x.test';
  state.api.key = 'plain-secret-42';
  state.api.rememberKey = true;
  state.api.usedToday = 1;
  persistState(adapter, state);

  const raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.usedToday, 1);
  assert.equal(raw.rememberKey, true);
});

test('v3 迁移：任务/UI/番茄/欢迎旧桶在 v4 落盘成功后安全清理；旧 v3 api 明文桶迁移后即移除', () => {
  const adapter = memAdapter();
  adapter.setItem(STORAGE.LEGACY.TASKS, JSON.stringify([{ title: '旧任务', id: 't1' }]));
  adapter.setItem(STORAGE.LEGACY.API, JSON.stringify({ url: 'https://legacy.test', key: 'legacy-secret', rememberKey: false }));
  adapter.setItem(STORAGE.LEGACY.UI, JSON.stringify({ theme: 'dark' }));
  adapter.setItem(STORAGE.LEGACY.POMO, JSON.stringify({ records: [], todayMins: 0, count: 0 }));
  adapter.setItem(STORAGE.LEGACY.WELC, JSON.stringify({ shown: 1 }));
  const { state, meta } = loadState(adapter);
  assert.equal(meta.migrated, true);
  assert.equal(state.tasks[0].title, '旧任务');
  assert.equal(state.api.url, 'https://legacy.test');
  // 明文 API 桶（可能残留旧密钥）迁移读出后即清理；其余旧桶在对应 v4 桶落盘成功后一并清理。
  assert.equal(adapter.getItem(STORAGE.LEGACY.API), null);
  assert.equal(adapter.getItem(STORAGE.LEGACY.TASKS), null);
  assert.equal(adapter.getItem(STORAGE.LEGACY.UI), null);
  assert.equal(adapter.getItem(STORAGE.LEGACY.POMO), null);
  assert.equal(adapter.getItem(STORAGE.LEGACY.WELC), null);
});

test('旧版桶残留密钥但未勾选记住：载入时剔除，不留在状态中', () => {
  const adapter = memAdapter();
  adapter.setItem(STORAGE.API, JSON.stringify({ url: 'https://old.test', key: 'legacy-key' }));
  const { state } = loadState(adapter);
  assert.equal(state.api.key, '');
  assert.equal(state.api.url, 'https://old.test');
});

test('原生记住回环：安全区写入后，单桶与全量落盘都不落地明文，且安全区仍可取回机密', async () => {
  // 模拟原生壳：SecureStore 插件以内存 Map 保管机密（真机回环未验，此处仅桩层口径）。
  const storeMap = new Map();
  const plugins = {
    SecureStore: {
      async set({ key, value }) { storeMap.set(key, value); },
      async get({ key }) { return { value: storeMap.has(key) ? storeMap.get(key) : null }; },
      async remove({ key }) { storeMap.delete(key); }
    }
  };
  const bridge = createBridge({ cap: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: plugins } });

  const SECURE_KEY = 'zhixu.apiKey';
  const adapter = memAdapter();
  const { state } = loadState(adapter);
  state.api.url = 'https://native.test';
  state.api.rememberKey = true;
  state.api.key = 'secret-777';

  // 原生记住：机密先进安全区；随后无论单桶写还是全量写，配置桶都不带明文。
  const setRes = await bridge.secureSet(SECURE_KEY, state.api.key);
  assert.equal(setRes.persisted, true);
  persistBucket(adapter, 'api', state);
  state.api.usedToday = 4;
  persistState(adapter, state);

  const raw = JSON.parse(adapter.getItem(STORAGE.API));
  assert.equal(raw.key, undefined);
  assert.equal(raw.rememberKey, true);
  assert.equal(raw.usedToday, 4);

  // 配置桶无明文副本后，机密仍由安全区独立保管，可原样取回。
  const restored = await bridge.secureGet(SECURE_KEY);
  assert.equal(restored.value, 'secret-777');
  assert.equal(storeMap.size, 1);
});
