/**
 * 通知 id 注册表：reminderKey → 稳定整数映射。
 *
 * 背景：早先版本对字符串键做 31 进制哈希取模，不同键存在理论碰撞面；
 * 本模块在会话内维护「键 ↔ 整数」一对一映射：
 * - 同一键反复取到同一整数（改期后重新调度复用旧 id，插件侧更新而非叠加）；
 * - 不同键分配互异整数；
 * - 取消 / 删除 / 置完成后释放该键，整数可回收给后续新键。
 *
 * 第六轮补充：
 * - 映射可序列化为快照落本地桶，启动时恢复；重启后仍能对上一次会话已调度的通知 id，
 *   配合插件侧 pending 通知对账，撤销过期 / 重复的旧调度。
 * - `reconcileReminders` 为纯函数：活跃键集合 vs 插件侧已调度 id，产出待撤销清单。
 * 第七轮补充：`planReleases` 为对账后的释放决策纯函数，取消失败的键保留映射待重试。
 *
 * 纯模块，无 DOM / 插件依赖，便于单测。
 */

/**
 * @param {{mapping?: Record<string, number>, counter?: number}} [saved] 启动时恢复的快照
 */
export function createReminderRegistry(saved) {
  const keyToId = new Map();
  const usedIds = new Set();
  const freed = [];
  let counter = 1;

  if (saved && typeof saved.counter === 'number' && saved.counter >= 1) counter = Math.floor(saved.counter);
  if (saved && saved.mapping && typeof saved.mapping === 'object') {
    for (const [key, id] of Object.entries(saved.mapping)) {
      if (key != null && Number.isInteger(id) && id >= 1 && !usedIds.has(id)) {
        keyToId.set(key, id);
        usedIds.add(id);
        if (id >= counter) counter = id + 1;
      }
    }
  }

  /** 返回键对应的稳定整数；不存在则优先复用回收整数，否则分配下一个递增整数。 */
  function idFor(key) {
    if (key == null) throw new Error('reminder key required');
    if (keyToId.has(key)) return keyToId.get(key);
    const id = freed.length ? freed.pop() : counter++;
    keyToId.set(key, id);
    usedIds.add(id);
    return id;
  }

  /** 释放键及其整数映射；整数进入空闲池，供后续新键复用。 */
  function release(key) {
    const id = keyToId.get(key);
    if (id != null) {
      keyToId.delete(key);
      usedIds.delete(id);
      freed.push(id);
    }
  }

  /** 当前映射快照（调试 / 断言用）。 */
  function mapping() {
    return Object.fromEntries(keyToId);
  }

  /** 序列化快照：映射 + 计数器，供落本地桶后下次启动恢复。 */
  function snapshot() {
    return { mapping: Object.fromEntries(keyToId), counter };
  }

  return { idFor, release, mapping, snapshot };
}

/**
 * 对账纯函数：把注册表映射、当前活跃提醒键集合、插件侧已调度通知 id 列表对齐。
 *
 * @param {ReturnType<typeof createReminderRegistry>} registry 注册表实例
 * @param {string[]} activeKeys 当前仍需调度的提醒键（未完成、有提醒、未来到期）
 * @param {Array<number>} scheduledIds 插件侧当前 pending 的通知 id（getPendingNotifications）
 * @returns {{active: Record<string, number>, toCancel: number[]}}
 *   active：活跃键 → 稳定 id；toCancel：不在活跃集合内、应撤销的过期 / 重复 id（去重保序）。
 */
export function reconcileReminders(registry, activeKeys, scheduledIds) {
  const active = new Map();
  for (const key of activeKeys || []) {
    active.set(key, registry.idFor(key));
  }
  const activeIds = new Set([...active.values()].filter((id) => id != null));
  const seen = new Set();
  const toCancel = [];
  for (const id of scheduledIds || []) {
    if (id == null || !Number.isInteger(id)) continue;
    if (!activeIds.has(id) && !seen.has(id)) {
      seen.add(id);
      toCancel.push(id);
    }
  }
  return { active: Object.fromEntries(active), toCancel };
}

/**
 * 对账后的释放决策（纯函数）：
 * - 活跃键一律保留；
 * - 非活跃键中，取消成功（不在 failedIds）的释放回收整数；
 * - 取消失败（failedIds）的键保留映射与整数，留待下次同步重试，避免复用 id 撞上旧调度。
 * @returns {{release: string[], retain: string[]}}
 */
export function planReleases(registry, activeKeys, failedIds) {
  const active = new Set(activeKeys || []);
  const failedList = Array.isArray(failedIds) ? failedIds : [...(failedIds || [])];
  const failed = new Set(failedList.filter((id) => id != null));
  const release = [];
  const retain = [];
  for (const [key, id] of Object.entries(registry.mapping())) {
    if (active.has(key)) continue;
    (failed.has(id) ? retain : release).push(key);
  }
  return { release, retain };
}
