/**
 * 本地优先持久化层。
 *
 * - 存储适配器抽象：默认浏览器 localStorage；后续可换原生键值存储适配器，
 *   接口只需 getItem/setItem/removeItem 三个方法。注意：普通键值存储不等于 Keystore 加密。
 * - 每个存储桶独立 try/catch：单个桶损坏不会拖垮整个应用，坏数据回落默认值。
 * - 带 schema 版本号；首次启动若发现 v3 旧键，执行一次性迁移后写入 v4。
 */

import { STORAGE, SCHEMA_VERSION } from '../core/constants.js';
import { sanitizeTasks } from '../logic/tasks.js';

export function defaultApiConfig() {
  return {
    url: '', key: '', model: '',
    temperature: 0.4, maxTokens: 2048, stream: true,
    dailyLimit: 100, sessionLimit: 30, usedToday: 0, usedSession: 0, dateStamp: '',
    // rememberKey 只表示「原生壳内是否把机密交给 SecureStore 安全区保管」；
    // 任何通道下配置桶都不写明文 key，见 publicApiConfig 与 SECURITY.md。
    rememberKey: false
  };
}

/**
 * 落盘前的 API 配置视图（统一出口，强制去密钥）：
 * 无论是否勾选记住，配置桶持久化视图都删除 `key` 字段。
 * - 原生记住：机密只进 SecureStore（AndroidKeyStore 包裹的 AES-GCM 沙箱），配置桶不写明文副本；
 * - Web / PWA：机密只留页面会话内存，不进 localStorage / 备份 / 日志。
 * 剔除是默认且唯一的持久化口径，无开关参数。
 */
export function publicApiConfig(api) {
  if (!api) return defaultApiConfig();
  const rest = { ...api };
  delete rest.key;
  return rest;
}

export function defaultUi() {
  return {
    theme: 'auto', tab: 'today',
    filter: { stat: '', pri: '', cat: '', scene: '' },
    sort: 'due', search: '', aiMode: 'nlp',
    chartColors: { work: '#4F8BFF', study: '#7C5CFF', life: '#00D2FF' },
    scene: ''
  };
}

export function defaultPomo() {
  return { records: [], todayMins: 0, count: 0, dateStamp: '' };
}

/** localStorage 适配器；环境不可用时退回内存适配器，保证应用仍可打开。 */
export function createStorageAdapter() {
  if (typeof localStorage !== 'undefined') {
    return {
      type: 'localStorage',
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => { localStorage.setItem(k, v); },
      removeItem: (k) => localStorage.removeItem(k)
    };
  }
  const mem = new Map();
  return {
    type: 'memory',
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, v); },
    removeItem: (k) => { mem.delete(k); }
  };
}

function readJSON(adapter, key, fallback) {
  try {
    const raw = adapter.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJSON(adapter, key, value) {
  try {
    adapter.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return { error: e && e.message ? e.message : String(e) };
  }
}

/**
 * 从 v3 旧键迁移。读出任务 / API / UI / 番茄 / 欢迎旧桶；旧桶清理在 v4 落盘成功后进行
 * （见 cleanupLegacy），避免迁移写出失败时误删唯一旧副本。
 */
function migrateLegacy(adapter) {
  const legacyTasks = readJSON(adapter, STORAGE.LEGACY.TASKS, null);
  if (legacyTasks == null) return null;
  const { tasks } = sanitizeTasks(legacyTasks);
  const legacyApi = readJSON(adapter, STORAGE.LEGACY.API, defaultApiConfig());
  return {
    tasks,
    api: legacyApi,
    ui: readJSON(adapter, STORAGE.LEGACY.UI, defaultUi()),
    pomo: readJSON(adapter, STORAGE.LEGACY.POMO, defaultPomo()),
    welc: readJSON(adapter, STORAGE.LEGACY.WELC, null)
  };
}

/**
 * v4 落盘成功后清理旧 v3 桶：
 * - API 旧桶属明文敏感配置，无论 v4 写入结果如何都在迁移读出后移除；
 * - 任务 / UI / 番茄 / 欢迎旧桶仅在对应 v4 桶写入成功后移除，写入失败时保留旧副本兜底。
 * 清理失败不阻塞启动，只静默保留旧桶。
 */
function cleanupLegacy(adapter, results) {
  const remove = (key) => { try { adapter.removeItem(key); } catch { /* 保留旧桶兜底 */ } };
  remove(STORAGE.LEGACY.API);
  const ok = (r) => r === true;
  if (ok(results && results.tasks)) remove(STORAGE.LEGACY.TASKS);
  if (ok(results && results.ui)) remove(STORAGE.LEGACY.UI);
  if (ok(results && results.pomo)) remove(STORAGE.LEGACY.POMO);
  if (ok(results && results.welc)) remove(STORAGE.LEGACY.WELC);
}

/** 载入完整状态。损坏/缺失的桶回落默认值，并返回诊断信息供日志使用。 */
export function loadState(adapter) {
  const meta = readJSON(adapter, STORAGE.META, null);
  let migrated = false;

  let tasks = readJSON(adapter, STORAGE.TASKS, null);
  let api = readJSON(adapter, STORAGE.API, null);
  let ui = readJSON(adapter, STORAGE.UI, null);
  let pomo = readJSON(adapter, STORAGE.POMO, null);
  let welc = readJSON(adapter, STORAGE.WELC, null);

  if (tasks == null && api == null && ui == null && pomo == null) {
    const legacy = migrateLegacy(adapter);
    if (legacy) {
      tasks = legacy.tasks; api = legacy.api; ui = legacy.ui; pomo = legacy.pomo; welc = legacy.welc;
      migrated = true;
    }
  }

  const { tasks: cleanTasks, dropped } = sanitizeTasks(tasks);

  const mergedApi = { ...defaultApiConfig(), ...(api || {}) };
  // 配置桶在任何通道下都不保留明文 key；桶内若残留历史明文（旧版本），载入即清空，
  // 原生记住状态下的机密由启动后 secureGet 从安全区还原，不从普通配置桶回读。
  mergedApi.key = '';

  const state = {
    tasks: cleanTasks,
    api: mergedApi,
    ui: { ...defaultUi(), ...(ui || {}), filter: { ...defaultUi().filter, ...((ui || {}).filter || {}) } },
    pomo: { ...defaultPomo(), ...(pomo || {}) },
    welc: welc || null,
    schemaVersion: SCHEMA_VERSION
  };

  const results = persistState(adapter, state);
  if (migrated) cleanupLegacy(adapter, results);
  return { state, meta: { migrated, dropped, storageType: adapter.type } };
}

/** 分桶持久化；返回每桶写入结果，便于上层提示“存储失败”。 */
export function persistState(adapter, state) {
  const results = {};
  results.tasks = writeJSON(adapter, STORAGE.TASKS, state.tasks);
  results.api = writeJSON(adapter, STORAGE.API, publicApiConfig(state.api));
  results.ui = writeJSON(adapter, STORAGE.UI, state.ui);
  results.pomo = writeJSON(adapter, STORAGE.POMO, state.pomo);
  results.welc = writeJSON(adapter, STORAGE.WELC, state.welc);
  writeJSON(adapter, STORAGE.META, { schemaVersion: SCHEMA_VERSION, savedAt: Date.now() });
  return results;
}

/** 仅持久化单个桶（避免每次输入都重写全量）。api 桶经统一出口强制剔除明文密钥。 */
export function persistBucket(adapter, bucket, state) {
  const keyMap = { tasks: STORAGE.TASKS, api: STORAGE.API, ui: STORAGE.UI, pomo: STORAGE.POMO, welc: STORAGE.WELC };
  const key = keyMap[bucket];
  if (!key) return false;
  const value = bucket === 'api' ? publicApiConfig(state.api) : state[bucket];
  return writeJSON(adapter, key, value);
}
