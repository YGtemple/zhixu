/**
 * 提醒对账编排器（可注入 harness）。
 *
 * 把「取消单条 / 启动对账」的状态流转从 app.js 编排闭包中抽出：
 * - 编排本身只依赖注入的 bridge（`listScheduled` / `cancelNotification`）、
 *   提醒注册表与存储适配器，无 DOM / 全局插件耦合；
 * - 单元测试可注入假 bridge、注册表与内存适配器，直连断言编排层状态流转：
 *   pending 读取异常早退不释放、取消失败保留映射、取消成功才释放、重复调用幂等。
 *
 * 规则与编排层现行口径一致：
 * - 插件 pending 列表读取抛错或返回 `failed: true`：保持注册表现状，不撤销、不释放；
 * - 逐条撤销非活跃调度；回落 `none` 或抛错视为取消失败，键与整数保留待下次重试；
 * - 仅取消成功的非活跃键释放回收整数；活跃键一律保留。
 */

import { reconcileReminders, planReleases } from './reminder-ids.js';

/**
 * @param {object} deps
 * @param {{listScheduled:function():Promise<object>, cancelNotification:function(number):Promise<object>}} deps.bridge
 *   桥接实例（或测试注入的假 bridge）
 * @param {ReturnType<typeof import('./reminder-ids.js').createReminderRegistry>} deps.registry 提醒注册表
 * @param {object} [deps.adapter] 存储适配器；提供则写注册表快照，不提供则仅内存态
 * @param {string} [deps.registryKey] 注册表快照桶键
 */
export function createReminderReconciler({ bridge, registry, adapter, registryKey } = {}) {
  if (!bridge) throw new Error('createReminderReconciler: bridge required');
  if (!registry) throw new Error('createReminderReconciler: registry required');

  /** 把当前注册表快照写回适配器；写失败仅保留内存映射，不阻塞调度。 */
  function persist() {
    if (!adapter || !registryKey) return;
    try { adapter.setItem(registryKey, JSON.stringify(registry.snapshot())); }
    catch { /* 快照写失败：内存映射保留 */ }
  }

  /** 当前注册表内保留的键（断言 / 调试用）。 */
  function retainedKeys() { return Object.keys(registry.mapping()); }

  /**
   * 取消单条提醒：取消成功才释放整数映射并落快照；失败（回落 `none` / 抛错）保留映射待重试。
   * @param {string} key 提醒键
   * @returns {Promise<{released:boolean, id:number, key:string}>}
   */
  async function cancelOne(key) {
    const id = registry.idFor(key);
    let released = true;
    try {
      const r = await bridge.cancelNotification(id);
      released = !r || r.channel !== 'none';
    } catch { released = false; }
    if (released) { registry.release(key); persist(); }
    return { released, id, key };
  }

  /**
   * 启动对账。
   * @param {string[]} [activeKeys] 当前仍需调度的提醒键（由调用方从任务状态算出后注入）
   * @returns {Promise<{aborted:boolean, released:string[], retained:string[]}>}
   *   `aborted=true` 表示 pending 读取异常，注册表现状保持；`released` 为本轮释放的键；
   *   `retained` 为对账后仍保留在注册表中的键。
   */
  async function reconcile(activeKeys = []) {
    let scheduled;
    try {
      scheduled = await bridge.listScheduled();
    } catch {
      // 插件 pending 列表读取异常：空清单不能当作「无待发通知」的依据，保持现状。
      return { aborted: true, released: [], retained: retainedKeys() };
    }
    if (!scheduled || scheduled.failed) {
      return { aborted: true, released: [], retained: retainedKeys() };
    }

    const { toCancel } = reconcileReminders(registry, activeKeys, scheduled.ids);
    const failedIds = new Set();
    for (const id of toCancel) {
      let ok = true;
      try {
        const r = await bridge.cancelNotification(id);
        if (!r || r.channel === 'none') ok = false;
      } catch { ok = false; }
      if (!ok) failedIds.add(id);
    }

    const { release } = planReleases(registry, activeKeys, failedIds);
    for (const key of release) registry.release(key);
    persist();
    return { aborted: false, released: [...release], retained: retainedKeys() };
  }

  return { cancelOne, reconcile, persist, registry, retainedKeys };
}
