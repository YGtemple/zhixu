/**
 * 应用状态容器：持有 state、提供动作（action）与订阅。
 * 视图与 AI 模块只通过 store 读写状态，不直接触碰 localStorage。
 */

import { loadState, persistBucket, persistState, defaultApiConfig } from './persistence.js';
import { sanitizeTask, mergeTasks, createId } from '../logic/tasks.js';
import { todayStr } from '../core/date.js';

export function createStore(adapter) {
  const { state, meta } = loadState(adapter);
  const listeners = new Set();
  const saveErrors = [];

  function notify() {
    for (const l of listeners) {
      try { l(state); } catch (e) { saveErrors.push(String(e && e.message || e)); }
    }
  }

  function save(bucket) {
    const r = persistBucket(adapter, bucket, state);
    if (r && r.error) saveErrors.push(r.error);
    notify();
  }

  function findTask(id) {
    return state.tasks.find((t) => t.id === id);
  }

  const actions = {
    getState: () => state,
    getMeta: () => meta,
    getSaveErrors: () => saveErrors.slice(),
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },

    addTask(partial) {
      const task = sanitizeTask({ ...partial, id: partial.id || createId() });
      if (!task) return null;
      state.tasks.unshift(task);
      save('tasks');
      return task;
    },

    updateTask(id, patch) {
      const t = findTask(id);
      if (!t) return false;
      const merged = sanitizeTask({ ...t, ...patch, id: t.id });
      if (!merged) return false;
      const idx = state.tasks.findIndex((x) => x.id === id);
      state.tasks[idx] = merged;
      save('tasks');
      return true;
    },

    removeTask(id) {
      const before = state.tasks.length;
      state.tasks = state.tasks.filter((t) => t.id !== id);
      if (state.tasks.length !== before) save('tasks');
    },

    setStatus(id, status) {
      const t = findTask(id);
      if (!t) return;
      t.status = status;
      t.doneAt = status === 'done' ? Date.now() : null;
      save('tasks');
    },

    toggleSubtask(taskId, index) {
      const t = findTask(taskId);
      if (!t || !t.subtasks[index]) return;
      t.subtasks[index].done = !t.subtasks[index].done;
      save('tasks');
    },

    /** 合并导入任务；返回合并统计。导入番茄记录累计今日分钟数与次数，而非只存数组。 */
    mergeIncoming(incomingTasks, pomoRecords) {
      const clean = incomingTasks.map((t) => sanitizeTask(t)).filter(Boolean);
      const merged = mergeTasks(state.tasks, clean);
      state.tasks = merged.tasks;
      if (Array.isArray(pomoRecords)) {
        const today = todayStr();
        state.pomo.records = (state.pomo.records || []).concat(pomoRecords);
        state.pomo.count = (state.pomo.count || 0) + pomoRecords.length;
        state.pomo.todayMins = (state.pomo.todayMins || 0) +
          pomoRecords.filter((r) => r && r.date === today).reduce((s, r) => s + (+r.mins || 0), 0);
        save('pomo');
      }
      save('tasks');
      return { added: merged.added, skipped: merged.skipped, total: state.tasks.length };
    },

    /** 应用自然语言编辑计划（来自 logic/nlp.planNaturalEdit）；返回命中摘要或 null。 */
    applyNaturalEdit(plan) {
      if (!plan) return null;
      if (plan.kind === 'batch-status') {
        let n = 0;
        for (const id of plan.ids) {
          const t = findTask(id);
          if (t && t.status !== 'done') { t.status = plan.status; t.doneAt = null; n += 1; }
        }
        save('tasks');
        return { kind: plan.kind, count: n };
      }
      if (plan.kind === 'move') {
        const patch = {};
        if (plan.date) patch.date = plan.date;
        if (plan.time) patch.time = plan.time;
        const ok = this.updateTask(plan.id, patch);
        return ok ? { kind: plan.kind, id: plan.id } : null;
      }
      return null;
    },

    replaceAll(tasks) {
      state.tasks = tasks;
      save('tasks');
    },

    setUi(patch) {
      Object.assign(state.ui, patch);
      save('ui');
    },

    updateApi(patch) {
      Object.assign(state.api, patch);
      save('api');
    },

    clearApi() {
      state.api = defaultApiConfig();
      save('api');
    },

    recordPomo(record) {
      state.pomo.records.push(record);
      state.pomo.count = (state.pomo.count || 0) + 1;
      // 跨日补记（导入/回放）只计入当日分钟数：记录日期不是今天时不累加 todayMins，
      // 也不覆盖当日日期戳——dateStamp 标记 todayMins 归属的自然日。
      if (record.date === todayStr()) {
        state.pomo.todayMins = (state.pomo.todayMins || 0) + (record.mins || 0);
        state.pomo.dateStamp = record.date;
      }
      save('pomo');
    },

    clearAll() {
      state.tasks = [];
      state.pomo = { records: [], todayMins: 0, count: 0, dateStamp: '' };
      save('tasks');
      save('pomo');
    },

    persistAll() {
      const r = persistState(adapter, state);
      for (const [, v] of Object.entries(r)) {
        if (v && v.error) saveErrors.push(v.error);
      }
    }
  };

  return actions;
}
