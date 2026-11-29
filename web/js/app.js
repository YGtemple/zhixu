/**
 * 应用引导层：组装适配器、状态仓库、AI 客户端与视图，绑定交互。
 * 本文件只做编排；业务规则在 logic/*，状态在 state/*，渲染在 views/*。
 */

import { createStorageAdapter, persistBucket } from './state/persistence.js';
import { createStore } from './state/store.js';
import { createAiClient } from './ai/client.js';
import { SCENE_PROFILES, AI_PRESETS, PRIORITY, STORAGE, LIST_PAGE_SIZE } from './core/constants.js';
import { todayStr, parseDateTime, fmtDate } from './core/date.js';
import { parseTasks, planNaturalEdit } from './logic/nlp.js';
import {
  parseBackupJSON, csvToTasks, tasksToCSV, tasksToICS, tasksToMarkdown, buildBackup
} from './logic/io.js';
import { sanitizeTask } from './logic/tasks.js';
import { escapeHtml } from './core/escape.js';
import { demoTasks, demoPomo, scenePack, SCENE_PACK_KEYS, dedupePack } from './core/seed.js';
import { endAtFor, remainSeconds } from './core/focus.js';
import { createReminderRegistry } from './core/reminder-ids.js';
import { createReminderReconciler } from './core/reminder-reconciler.js';
import { runtime, requestNotifyPermission, notify, listScheduled, cancelNotification, saveFile, share, secureSet, secureGet, secureRemove } from './core/bridge.js';
import { renderPane } from './views/render.js';
import { $, $$ } from './views/dom.js';
import { toast, openModal, closeModal, confirmDlg, initConfirm, applyTheme, cycleTheme } from './views/ui.js';

/* ---------- 组装 ---------- */

const adapter = createStorageAdapter();
const store = createStore(adapter);
const state = store.getState();

const ai = createAiClient({
  getConfig: () => state.api,
  bumpQuota: () => {
    state.api.usedToday = (state.api.usedToday || 0) + 1;
    state.api.usedSession = (state.api.usedSession || 0) + 1;
    persistBucket(adapter, 'api', state);
  }
});

const refs = {
  todayHello: $('#todayHello'), todayHint: $('#todayHint'), todayList: $('#todayList'),
  todayCount: $('#todayCount'), overdueCard: $('#overdueCard'), overdueList: $('#overdueList'),
  overdueCount: $('#overdueCount'), todayPlanWrap: $('#todayPlanWrap'), todayPlan: $('#todayPlan'),
  weekTitle: $('#weekTitle'), weekWrap: $('#weekWrap'),
  daySummary: $('#daySummary'), dayView: $('#dayView'),
  calMonthLabel: $('#calMonthLabel'), calGrid: $('#calGrid')
};

/** 机密在原生安全区中的存储键；Web 端无安全区，不走此通道。 */
const SECURE_KEY = 'zhixu.apiKey';

const weekAnchor = new Date();
let dayAnchor = todayStr();
// 各视图已渲染条数（首屏一页；「加载更多」在已有条目上累积追加下一批）；
// 筛选 / 搜索 / 排序变化时全部回到第一页。
let listLoaded = LIST_PAGE_SIZE;
// 看板三列各自独立的已加载条数，互不牵连。
let kanbanLoaded = { todo: LIST_PAGE_SIZE, doing: LIST_PAGE_SIZE, done: LIST_PAGE_SIZE };
let todayLoaded = LIST_PAGE_SIZE;
let overdueLoaded = LIST_PAGE_SIZE;
let calMonth = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();

/** 筛选 / 搜索 / 排序等条件变化后，所有分页视图回到第一页。 */
function resetPaging() {
  listLoaded = LIST_PAGE_SIZE;
  kanbanLoaded = { todo: LIST_PAGE_SIZE, doing: LIST_PAGE_SIZE, done: LIST_PAGE_SIZE };
  todayLoaded = LIST_PAGE_SIZE;
  overdueLoaded = LIST_PAGE_SIZE;
}

/** 各面板可卸载的列表 / 网格容器：离开面板时清空节点，把非激活视图 DOM 压到有界范围。 */
const PANE_CONTAINERS = {
  today: ['#todayList', '#overdueList'],
  todo: ['#taskList'],
  kanban: ['[data-list]'],
  week: ['#weekWrap'],
  day: ['#dayView'],
  calendar: ['#calGrid'],
  focus: ['#focusTaskSel', '#focusRecords'],
  stat: ['#sceneList', '#chartLine', '#heatmap', '#chartCat']
};

/** 清空指定面板的动态容器（保留面板骨架与标题计数）。 */
function clearPane(tab) {
  for (const sel of PANE_CONTAINERS[tab] || []) {
    $$(sel).forEach((el) => el.replaceChildren());
  }
}

/* ---------- 视图刷新（只渲染当前激活面板，非激活面板容器保持清空） ---------- */

function activeTab() { return state.ui.tab || 'today'; }

function renderActivePane() {
  const tab = activeTab();
  renderPane(store, { ...refs, weekAnchor, dayAnchor, calMonth }, tab,
    { listLoaded, kanbanLoaded, todayLoaded, overdueLoaded });
  if (tab === 'focus') renderFocus();
}

function refresh() {
  renderActivePane();
  updateAiBadge();
  syncNativeReminders();
}

/** 非列表操作导致的重渲染（周/日/日历切换等），已加载条数保持不变。 */
function rerender() {
  renderActivePane();
}

/* ---------- 标签页 ---------- */

function switchTab(tab) {
  const prev = activeTab();
  if (prev !== tab) clearPane(prev);
  state.ui.tab = tab;
  persistBucket(adapter, 'ui', state);
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.tab === tab));
  $$('.tab').forEach((el) => el.classList.toggle('active', el.dataset.tab === tab));
  $$('.pane').forEach((el) => el.classList.toggle('active', el.id === 'pane-' + tab));
  renderActivePane();
}

/* ---------- 任务表单 ---------- */

let editingId = null;

function openTaskModal(task) {
  editingId = task ? task.id : null;
  const f = $('#taskForm');
  f.reset();
  if (task) {
    $('#fTitle').value = task.title;
    $('#fDate').value = task.date;
    $('#fTime').value = task.time;
    $('#fStatus').value = task.status;
    $('#fPriority').value = task.priority;
    $('#fCategory').value = task.category;
    $('#fScene').value = task.scene || '';
    $('#fDuration').value = task.duration;
    $('#fReminder').value = task.reminder;
    $('#fRepeat').value = task.repeat;
    $('#fRepeatCustom').value = task.repeatCustom;
    $('#fTags').value = (task.tags || []).join('|');
    $('#fNote').value = task.note || '';
    $('#fSubtasks').value = (task.subtasks || []).map((s) => s.text).join('\n');
  }
  $('#taskModalTitle').textContent = task ? '编辑任务' : '新建任务';
  openModal('taskModal');
}

async function saveTaskForm() {
  const subtasks = $('#fSubtasks').value.split('\n').map((s) => s.trim()).filter(Boolean)
    .map((text) => ({ text, done: false }));
  const patch = {
    title: $('#fTitle').value.trim(),
    date: $('#fDate').value,
    time: $('#fTime').value,
    status: $('#fStatus').value,
    priority: $('#fPriority').value,
    category: $('#fCategory').value,
    scene: $('#fScene').value,
    duration: parseInt($('#fDuration').value, 10) || 45,
    reminder: parseInt($('#fReminder').value, 10) || 0,
    repeat: $('#fRepeat').value,
    repeatCustom: $('#fRepeatCustom').value.trim(),
    tags: $('#fTags').value.split('|').map((s) => s.trim()).filter(Boolean),
    note: $('#fNote').value.trim(),
    subtasks
  };
  if (!patch.title) { toast('标题不能为空', 'warn'); return; }
  if (editingId) {
    const oldTask = state.tasks.find((t) => t.id === editingId);
    // 改期 / 改提醒 / 编辑保存：先撤销旧调度，refresh 按新字段重新同步。
    await cancelReminder(oldTask);
    store.updateTask(editingId, patch);
  } else store.addTask(patch);
  closeModal('taskModal');
  refresh();
  toast(editingId ? '已更新任务' : '已加入待办', 'ok');
}

function bindCardActions() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const id = card.dataset.id;
    const task = state.tasks.find((t) => t.id === id);
    if (!task) return;
    const act = btn.dataset.act;
    if (act === 'toggle') {
      const next = task.status === 'done' ? 'todo' : 'done';
      if (next === 'done') cancelReminder(task); // 置完成：先撤销旧定时提醒
      store.setStatus(id, next);
      refresh();
    } else if (act === 'edit') {
      openTaskModal(task);
    } else if (act === 'del') {
      confirmDlg('确定删除「' + task.title + '」？此操作不可恢复。', () => {
        cancelReminder(task); // 删除：先撤销旧提醒调度与去重键
        store.removeTask(id);
        refresh();
        toast('已删除', 'ok');
      }, { title: '删除任务' });
    }
  });

  // 子任务勾选：change 事件，避免与卡片点击/键盘冲突
  document.addEventListener('change', (e) => {
    const sub = e.target.closest('[data-sub]');
    if (!sub) return;
    const card = e.target.closest('[data-id]');
    if (!card) return;
    store.toggleSubtask(card.dataset.id, Number(sub.dataset.sub));
    refresh();
  });

  // 卡片键盘可达：Enter / Space 激活编辑（焦点在控件内时不拦截）
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('button,input,select,textarea,label,a')) return;
    const card = e.target.closest('.task-card');
    if (!card) return;
    const task = state.tasks.find((t) => t.id === card.dataset.id);
    if (!task) return;
    e.preventDefault();
    openTaskModal(task);
  });
}

/* ---------- 快速自然语言录入 ---------- */

async function tryNaturalEdit(text) {
  const plan = planNaturalEdit(state.tasks, text, new Date());
  if (!plan) return false;
  // 改期 / 批量置完成前，先撤销受影响任务的旧提醒调度。
  if (plan.kind === 'move') {
    const target = state.tasks.find((t) => t.id === plan.id);
    if (target) await cancelReminder(target);
  } else if (plan.kind === 'batch-status' && plan.status === 'done') {
    for (const id of plan.ids) {
      const t = state.tasks.find((x) => x.id === id);
      if (t) await cancelReminder(t);
    }
  }
  const r = store.applyNaturalEdit(plan);
  if (!r) return false;
  refresh();
  if (plan.kind === 'batch-status') toast('已把 ' + r.count + ' 个高优任务标记为进行中', 'ok');
  else toast('已按说法调整任务', 'ok');
  return true;
}

async function quickAdd() {
  const text = $('#quickInput').value.trim();
  if (!text) { toast('先输入一句话', 'warn'); return; }
  if (await tryNaturalEdit(text)) { $('#quickInput').value = ''; return; }
  const candidates = parseTasks(text, new Date());
  if (!candidates.length) { toast('没有识别出任务，试试「明天下午3点交周报」', 'warn'); return; }
  candidates.forEach((c) => store.addTask(c));
  $('#quickInput').value = '';
  refresh();
  toast('已加入 ' + candidates.length + ' 条任务', 'ok');
}

/* ---------- 通知权限（原生 Local Notifications / Web Notification 回落） ---------- */

let notifyPerm = (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported';

function notifyStateLabel() {
  if (notifyPerm === 'unsupported') return '通知：不支持';
  const channel = runtime.native ? '原生' : '网页';
  return '通知·' + channel + '：' + (notifyPerm === 'granted' ? '已授权' : notifyPerm === 'denied' ? '被拒绝' : '未授权');
}

function refreshNotifyLabel() {
  const el = $('#notifyLabel');
  if (el) el.textContent = notifyStateLabel();
}

async function requestNotify() {
  const r = await requestNotifyPermission();
  notifyPerm = r.permission;
  refreshNotifyLabel();
  if (r.permission === 'granted') toast(r.channel === 'native' ? '原生通知已开启' : '通知已开启', 'ok');
  else if (r.permission === 'denied') toast('通知被拒绝，可在系统/浏览器站点设置中重新开启', 'warn');
  else toast('通知未授权', 'warn');
}

/* ---------- 身份场景模板 ---------- */

function fillScenePackSelects() {
  const opts = SCENE_PACK_KEYS.map((k) => {
    const p = SCENE_PROFILES.find((s) => s.key === k);
    return '<option value="' + k + '">' + escapeHtml(p ? p.icon + ' ' + p.name : k) + '</option>';
  }).join('');
  const sel = $('#scenePackSel');
  if (sel) sel.innerHTML = opts;
  const w = $('#welcomeSceneSel');
  if (w) w.innerHTML = '<option value="">不使用模板</option>' + opts;
}

function loadScenePack(key) {
  const items = scenePack(key, new Date());
  if (!items.length) { toast('该身份暂无模板', 'warn'); return; }
  const { added, skipped } = dedupePack(state.tasks, items);
  if (!added.length) { toast('该模板已载入过，没有新任务', 'info'); return; }
  added.forEach((t) => store.addTask(t));
  refresh();
  toast(skipped ? '已载入 ' + added.length + ' 条，跳过重复 ' + skipped + ' 条' : '已载入 ' + added.length + ' 条模板任务', 'ok');
}

/* ---------- AI 面板 ---------- */

let aiCards = [];

function updateAiBadge() {
  const badge = $('#aiBadge');
  const banner = $('#aiBanner');
  if (!badge) return;
  if (!state.api.url || !state.api.key) {
    badge.className = 'ai-badge'; badge.textContent = '未配置 · 离线可用';
    if (banner) banner.classList.add('show');
  } else if (state.api.dailyLimit > 0 && (state.api.usedToday || 0) >= state.api.dailyLimit) {
    badge.className = 'ai-badge warn'; badge.textContent = '今日已用尽';
    if (banner) banner.classList.remove('show');
  } else {
    badge.className = 'ai-badge ok';
    badge.textContent = '就绪 · ' + (state.api.usedToday || 0) + '/' + (state.api.dailyLimit || '∞');
    if (banner) banner.classList.remove('show');
  }
}

function renderAiCards(candidates, label) {
  aiCards = candidates;
  const wrap = $('#aiActions');
  wrap.innerHTML = '<div class="ai-label">' + label + '</div>' + candidates.map((t, i) =>
    '<div class="ai-card"><div><b>' + escapeHtml(t.title) + '</b>' +
    '<div class="meta">' + (t.date ? escapeHtml(t.date) : '') + (t.time ? ' ' + escapeHtml(t.time) : '') + ' · ' +
    escapeHtml(PRIORITY[t.priority] || '中') + ' · ' + escapeHtml(t.category || '工作') + '</div></div>' +
    '<button class="btn btn-primary btn-sm" data-ai="' + i + '">应用</button></div>'
  ).join('') + (candidates.length > 1 ? '<button class="btn btn-primary btn-sm wide" id="aiApplyAll">全部应用 (' + candidates.length + ')</button>' : '');
}

function applyAiCard(i) {
  const t = aiCards[i];
  if (!t) return;
  store.addTask(t);
  refresh();
  toast('已加入待办', 'ok');
}

async function aiSubmit() {
  const text = $('#aiInput').value.trim();
  if (!text) { toast('请输入内容', 'warn'); return; }
  const mode = state.ui.aiMode || 'nlp';
  const out = $('#aiOut');
  const send = $('#aiSend');
  if (await tryNaturalEdit(text)) { $('#aiInput').value = ''; return; }
  send.disabled = true;
  out.textContent = '处理中…';
  $('#aiActions').innerHTML = '';

  const fallbackLocal = (reason) => {
    const tasks = parseTasks(text, new Date());
    if (!tasks.length) { out.textContent = reason + '；离线规则也未识别出任务，请换种说法。'; return; }
    renderAiCards(tasks, '离线规则兜底（' + reason + '）');
    out.innerHTML = '<b>已离线识别 ' + tasks.length + ' 条任务</b>，来源为本地规则，未调用模型。';
  };

  try {
    if (mode === 'nlp' || mode === 'batch') {
      if (!ai.isConfigured()) { fallbackLocal('未配置 API'); return; }
      const sys = '你是任务解析助手。从用户中文输入识别任务，返回严格 JSON：{"tasks":[{"title":"","date":"YYYY-MM-DD或空","time":"HH:MM或空","priority":"high|med|low","category":"工作|学习|生活","scene":"","tags":[]}]}。今天是 ' + todayStr() + '。除 JSON 外不要输出其他文字。';
      const result = await ai.chat([{ role: 'system', content: sys }, { role: 'user', content: text }], { json: true });
      const parsed = ai.extractJSON(result);
      const tasks = parsed && Array.isArray(parsed.tasks) ? parsed.tasks : [];
      if (!tasks.length) { fallbackLocal('模型返回无法解析'); return; }
      renderAiCards(tasks, 'AI 解析结果（已配置接口）');
      out.innerHTML = '<b>共识别 ' + tasks.length + ' 条任务</b>，请核对后再应用。';
    } else {
      if (!ai.isConfigured()) {
        out.textContent = '此能力需要配置 API 接口；当前为离线模式，仅自然语言建任务可用本地规则兜底。';
        return;
      }
      const undone = state.tasks.filter((t) => t.status !== 'done').slice(0, 40);
      const ctx = JSON.stringify(undone.map((t) => ({ title: t.title, date: t.date, time: t.time, priority: t.priority, category: t.category })));
      const sysMap = {
        advise: '你是时间管理助手，结合任务清单给出 4-6 条可执行建议，中文分点。',
        conflict: '你是日程冲突检查助手，找出时间相近或冲突的任务并给建议，中文分点。',
        break: '把目标拆为 5-7 步可执行子任务，每步带预估时长，中文分点。',
        review: '结合已完成与未完成任务，输出亮点/改进/明日建议三段，中文分点。'
      };
      const reply = await ai.chat([{ role: 'system', content: (sysMap[mode] || '你是效率助手') + '\n\n当前任务 JSON：' + ctx + '\n今天是 ' + todayStr() + '。' }, { role: 'user', content: text }]);
      out.textContent = reply;
    }
  } catch (err) {
    const code = err.code || '';
    if (code === 'NO_CONFIG') fallbackLocal('未配置 API');
    else if (mode === 'nlp' || mode === 'batch') fallbackLocal('AI 调用失败：' + err.message);
    else out.textContent = '⚠️ ' + err.message;
  } finally {
    send.disabled = false;
  }
}

/* ---------- 导入 / 导出 ---------- */

/** 最近一次成功落盘的导出文件（仅原生通道带 uri；Web 回落为浏览器下载，无本机 uri）。 */
let lastExport = null;

/** 导出文件：原生走 Filesystem 写入本机目录并保留 uri 供分享；Web 走 Blob 下载。 */
async function exportFile(name, content, type) {
  const r = await saveFile({ name, content, mime: type });
  lastExport = r.channel === 'native' && r.uri ? { channel: 'native', uri: r.uri, name } : null;
  toast(r.channel === 'native' ? '已保存到本机文件：' + name : '已导出 ' + name, 'ok');
  return r;
}

function exportJSON() {
  const backup = buildBackup(state.tasks, state.pomo);
  exportFile('zhixu-backup-' + todayStr() + '.json', JSON.stringify(backup, null, 2), 'application/json')
    .then(() => {
      // 记录最近一次成功导出备份的时间（仅本机时间戳，不携带任何业务数据）。
      try { adapter.setItem(STORAGE.LAST_BACKUP, String(Date.now())); } catch { /* 存储失败不阻塞导出 */ }
    });
}

function exportCSV() { return exportFile('zhixu-' + todayStr() + '.csv', tasksToCSV(state.tasks), 'text/csv;charset=utf-8'); }
function exportICS() { return exportFile('zhixu-' + todayStr() + '.ics', tasksToICS(state.tasks), 'text/calendar'); }
function exportMarkdown() { return exportFile('zhixu-' + todayStr() + '.md', tasksToMarkdown(state.tasks), 'text/markdown;charset=utf-8'); }

/**
 * 分享当前未完成清单。
 * - 原生：有最近导出文件时经 Share 的 files 外发文件 uri（FileProvider 授权），附清单文本；
 *   无文件时仅分享文本。
 * - Web：navigator.share 只传文本（浏览器 Web Share 多数环境不接受文件）；都不可用如实提示。
 */
async function shareSummary() {
  const open = state.tasks.filter((t) => t.status !== 'done');
  const lines = ['智序 · 待办清单 ' + todayStr()];
  open.slice(0, 20).forEach((t) => lines.push('- ' + t.title + (t.date ? '（' + t.date + (t.time ? ' ' + t.time : '') + '）' : '')));
  if (!open.length) lines.push('（暂无未完成任务）');
  const payload = { title: '智序清单', text: lines.join('\n') };
  if (lastExport && lastExport.uri) payload.fileUri = lastExport.uri;
  const r = await share(payload);
  if (r.channel === 'none') toast('当前环境不支持系统分享，可先导出文件', 'warn');
}

async function handleImport(file) {
  if (!file) return;
  try {
    const text = await file.text();
    let incoming = [];
    let pomoRecords = null;
    if (/\.csv$/i.test(file.name)) {
      const { tasks, errors } = csvToTasks(text);
      if (!tasks.length) throw new Error(errors[0] || 'CSV 未解析到有效任务');
      incoming = tasks;
    } else {
      const parsed = parseBackupJSON(text);
      if (!parsed.ok) throw new Error(parsed.errors[0]);
      incoming = parsed.tasks;
      if (parsed.pomo && Array.isArray(parsed.pomo.records)) pomoRecords = parsed.pomo.records;
    }
    const clean = incoming.map((t) => sanitizeTask(t)).filter(Boolean);
    if (!clean.length) throw new Error('未解析到有效任务');
    confirmDlg('即将导入 ' + clean.length + ' 条任务，按 ID 去重后合并到当前 ' + state.tasks.length + ' 条（不会清空现有数据）。继续？', () => {
      const r = store.mergeIncoming(clean, pomoRecords);
      refresh();
      toast('导入完成：新增 ' + r.added + ' 条，跳过重复 ' + r.skipped + ' 条', 'ok');
    }, { title: '导入数据', type: 'primary', okLabel: '导入' });
  } catch (err) {
    toast('导入失败：' + err.message, 'err', 5000);
  }
}

/* ---------- API 面板 ---------- */

/** 原生启动时从安全区还原密钥；Web 无安全区，不做任何读取回退。 */
async function restoreSecureKey() {
  if (!runtime.native || !state.api.rememberKey || state.api.key) return;
  const r = await secureGet(SECURE_KEY);
  if (r.value) {
    state.api.key = r.value;
    persistBucket(adapter, 'api', state);
  }
}

function renderApiPanel() {
  $('#apUrl').value = state.api.url || '';
  $('#apKey').value = state.api.key || '';
  const rememberBox = $('#apRemember');
  if (rememberBox) {
    // Web / PWA 没有安全区：不提供「记住」选项，密钥只留本次会话内存，勾选框禁用。
    rememberBox.disabled = !runtime.native;
    rememberBox.checked = !!state.api.rememberKey && runtime.native;
  }
  // 按运行通道如实标注保存方式：原生走 Keystore 安全区；Web 仅会话内存，不落普通桶。
  const label = $('#apRememberLabel');
  if (label) {
    label.textContent = runtime.native
      ? ' 在本机加密保存（Keystore 安全区；关闭则仅本次会话保留内存中的 Key）'
      : ' 浏览器环境：密钥仅保留在本次会话内存，不写入本机存储（刷新后需重新填写）';
  }
  const hint = $('#apSecurityHint');
  if (hint) {
    hint.innerHTML = runtime.native
      ? '勾选后密钥由本机 SecureStore 插件经 AndroidKeyStore 生成的 AES-GCM 密钥加密后保存；配置桶不写明文副本。仍不承诺 StrongBox 硬件级保护，未配置时本地规则兜底。'
      : '当前为浏览器 / PWA 环境，没有 Keystore 安全区封装，也不把密钥写入浏览器沙箱：密钥只留在页面会话内存中，不进入 localStorage、备份文件或日志；刷新或关闭页面后需重新填写。未配置时建任务可走本地规则兜底。';
  }
  $('#apModel').value = state.api.model || '';
  $('#apTemp').value = state.api.temperature || 0.4;
  $('#apMax').value = state.api.maxTokens || 2048;
  $('#apStream').value = state.api.stream ? '1' : '0';
  $('#apDaily').value = state.api.dailyLimit || 100;
  $('#apSess').value = state.api.sessionLimit || 30;
  $('#quotaUsed').textContent = state.api.usedToday || 0;
  $('#quotaTotal').textContent = state.api.dailyLimit || 0;
  const pct = state.api.dailyLimit ? Math.min(100, ((state.api.usedToday || 0) / state.api.dailyLimit) * 100) : 0;
  $('#quotaBar').style.width = pct + '%';
  $('#presetGrid').innerHTML = AI_PRESETS.map((p, i) =>
    '<button class="preset" data-preset="' + i + '">' + escapeHtml(p.n) + '</button>').join('');
}

async function saveApi() {
  const url = $('#apUrl').value.trim();
  const key = $('#apKey').value.trim();
  if (!url) { toast('请填写接口地址', 'warn'); return; }
  if (!key) { toast('请填写 API Key', 'warn'); return; }
  // Web / PWA 无安全区：无论勾选与否，密钥都只留会话内存，配置桶强制剔除明文。
  const nativeRemember = runtime.native && $('#apRemember').checked;
  store.updateApi({
    url, key, model: $('#apModel').value.trim(),
    temperature: parseFloat($('#apTemp').value) || 0.4,
    maxTokens: parseInt($('#apMax').value, 10) || 2048,
    stream: $('#apStream').value === '1',
    dailyLimit: parseInt($('#apDaily').value, 10) || 0,
    sessionLimit: parseInt($('#apSess').value, 10) || 0,
    rememberKey: nativeRemember,
    dateStamp: todayStr()
  });
  if (nativeRemember) {
    // 原生：密钥进 Keystore 安全区；配置桶剔除明文副本。
    await secureSet(SECURE_KEY, key);
    persistBucket(adapter, 'api', state);
  } else {
    await secureRemove(SECURE_KEY);
    persistBucket(adapter, 'api', state);
  }
  closeModal('apiModal');
  updateAiBadge();
  const msg = !runtime.native
    ? 'API 配置已保存；浏览器环境密钥仅本次会话内存保留，不写入本机存储，刷新后需重新填写'
    : nativeRemember ? 'API 配置已保存，密钥存入本机安全区（Keystore 加密）'
    : '配置已保存；密钥仅本次会话保留，刷新后需重新填写';
  toast(msg, 'ok');
}

async function testApi() {
  const url = $('#apUrl').value.trim();
  const key = $('#apKey').value.trim();
  const model = $('#apModel').value.trim();
  if (!url || !key) { toast('请先填写 URL 和 Key', 'warn'); return; }
  toast('测试中…', 'info');
  const r = await ai.testConnection({ url, key, model });
  if (r.ok) toast('✅ ' + r.message, 'ok');
  else toast('❌ ' + r.message, 'err', 5000);
}

/* ---------- 番茄钟 ---------- */

const focus = { running: false, taskId: '', total: 25 * 60, remain: 25 * 60, timer: null, endAt: 0 };

function renderFocus() {
  const min = Math.floor(focus.remain / 60);
  const sec = focus.remain % 60;
  $('#focusTime').textContent = String(min).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  const sel = $('#focusTaskSel');
  const open = state.tasks.filter((t) => t.status !== 'done').slice(0, 200);
  sel.innerHTML = '<option value="">选择一个任务（可选）</option>' + open.map((t) =>
    '<option value="' + escapeHtml(t.id) + '"' + (t.id === focus.taskId ? ' selected' : '') + '>' + escapeHtml(t.title) + '</option>').join('');
  $('#focusToday').textContent = state.pomo.todayMins || 0;
  $('#focusCount').textContent = state.pomo.count || 0;
  const streak = computeStreak(state.pomo.records);
  $('#focusStreak').textContent = streak;
  $('#focusRecords').innerHTML = (state.pomo.records || []).slice(-8).reverse().map((r) =>
    '<div class="pomo-row">' + escapeHtml(r.date) + ' · ' + r.mins + ' 分钟</div>').join('') || '<div class="empty-msg">暂无记录</div>';
}

function computeStreak(records) {
  const days = new Set(records.map((r) => r.date));
  let streak = 0;
  const d = new Date();
  if (!days.has(todayStr(d))) d.setDate(d.getDate() - 1);
  while (days.has(fmtDate(d))) { streak += 1; d.setDate(d.getDate() - 1); }
  return streak;
}

function focusToggle() {
  if (focus.running) {
    clearInterval(focus.timer);
    focus.running = false;
    focus.endAt = 0;
    $('#focusStartBtn').textContent = '继续';
    return;
  }
  const len = parseInt($('#focusLen').value, 10) || 25;
  if (!focus.running && focus.remain === focus.total) focus.total = focus.remain = len * 60;
  focus.taskId = $('#focusTaskSel').value;
  focus.running = true;
  focus.endAt = endAtFor(focus.remain);
  $('#focusStartBtn').textContent = '暂停';
  focus.timer = setInterval(() => {
    // 以绝对结束时间戳重算剩余：后台节流/丢拍后回前台自动校正，不累积漂移。
    focus.remain = remainSeconds(focus.endAt);
    if (focus.remain <= 0) { completeFocus(); return; }
    if (activeTab() === 'focus') renderFocus();
  }, 1000);
  if (activeTab() === 'focus') renderFocus();
}

function completeFocus() {
  clearInterval(focus.timer);
  focus.running = false;
  focus.endAt = 0;
  const mins = Math.round(focus.total / 60);
  store.recordPomo({ date: todayStr(), mins, at: Date.now() });
  if (focus.taskId) {
    const t = state.tasks.find((x) => x.id === focus.taskId);
    if (t) store.updateTask(t.id, { pomos: (t.pomos || 0) + 1 });
  }
  focus.remain = focus.total;
  toast('🍅 专注完成 ' + mins + ' 分钟', 'ok');
  refresh();
  if (activeTab() === 'focus') renderFocus();
}

/* ---------- 提醒（原生 Local Notifications 定时调度 / Web 页面内即时通知） ---------- */

/**
 * 提醒键注册表：键 ↔ 稳定整数 id 一对一映射，避免哈希碰撞；取消后释放整数。
 * 映射快照持久化到本地桶，重启后恢复，以便与插件侧 pending 通知对账。
 */
function loadRegistry() {
  let saved = null;
  try {
    const raw = adapter.getItem(STORAGE.REMINDERS);
    if (raw) saved = JSON.parse(raw);
  } catch { saved = null; }
  return createReminderRegistry(saved);
}
const reminderRegistry = loadRegistry();

/** 把当前注册表快照写回本地桶；写失败不阻塞提醒调度。 */
function saveRegistry() {
  try { adapter.setItem(STORAGE.REMINDERS, JSON.stringify(reminderRegistry.snapshot())); }
  catch { /* 持久化失败仅保留内存映射 */ }
}

// 可注入编排器：取消 / 对账的状态流转集中在 reminder-reconciler，
// app 层只注入 bridge、注册表与适配器，便于单元 harness 直连断言编排层行为。
const reconciler = createReminderReconciler({
  bridge: { listScheduled, cancelNotification },
  registry: reminderRegistry,
  adapter,
  registryKey: STORAGE.REMINDERS
});

function reminderKey(t) { return 'r_' + t.id + '_' + t.reminder; }

/** 取任务提醒对应的稳定整数通知 id（同一键复用，不同键互异）。 */
function reminderNumericId(t) {
  return reminderRegistry.idFor(reminderKey(t));
}

/** 当前仍需调度的提醒键集合（未完成、有提醒、未来到期）。 */
function activeReminderKeys() {
  const now = Date.now();
  const keys = [];
  for (const t of state.tasks) {
    if (t.status === 'done' || !t.date || !t.reminder) continue;
    const due = parseDateTime(t.date, t.time || '09:00');
    if (!due) continue;
    const at = due.getTime() - t.reminder * 60 * 1000;
    if (at <= now) continue;
    keys.push(reminderKey(t));
  }
  return keys;
}

/**
 * 取消一条任务的旧提醒：原生按 id 撤销待发调度，Web 回落清理 sessionStorage 去重键，
 * 并释放注册表中的整数映射。删除 / 置完成 / 改期 / 改提醒时先调用本函数，再由 refresh 重新同步。
 */
async function cancelReminder(task) {
  if (!task || !task.reminder) return;
  const key = reminderKey(task);
  try { sessionStorage.removeItem(key); } catch { /* 无 sessionStorage 时忽略 */ }
  await reconciler.cancelOne(key);
}

/**
 * 启动对账：与插件侧 pending 通知对齐——撤销不属于当前活跃提醒键的过期 / 重复调度，
 * 释放注册表中已失效的键，再把恢复后的映射快照落桶。Web 通道无后台调度，跳过。
 */
async function reconcileNativeReminders() {
  if (!runtime.native) return;
  let activeKeys = [];
  try { activeKeys = activeReminderKeys(); }
  catch { return; }
  await reconciler.reconcile(activeKeys);
}

/** 原生壳内：按截止时间提前定时调度本地通知；Web 环境无后台通知能力，跳过。 */
async function syncNativeReminders() {
  if (!runtime.native) return;
  const now = Date.now();
  for (const t of state.tasks) {
    if (t.status === 'done' || !t.date || !t.reminder) continue;
    const due = parseDateTime(t.date, t.time || '09:00');
    if (!due) continue;
    const at = due.getTime() - t.reminder * 60 * 1000;
    if (at <= now) continue;
    await notify({
      id: reminderNumericId(t), title: '⏰ ' + t.title,
      body: '还有约 ' + t.reminder + ' 分钟到期', scheduleAt: at
    });
  }
  saveRegistry();
}

function reminderTick() {
  const now = Date.now();
  for (const t of state.tasks) {
    if (t.status === 'done' || !t.date || !t.reminder) continue;
    const due = parseDateTime(t.date, t.time || '09:00');
    if (!due) continue;
    const diff = due.getTime() - now;
    const win = t.reminder * 60 * 1000;
    if (diff > 0 && diff <= win && diff > win - 60 * 1000) {
      const key = reminderKey(t);
      if (sessionStorage.getItem(key)) continue;
      sessionStorage.setItem(key, '1');
      notify({ id: reminderNumericId(t), title: '⏰ ' + t.title, body: '还有约 ' + t.reminder + ' 分钟到期' });
    }
  }
}

/* ---------- 事件绑定 ---------- */

function bindEvents() {
  $$('.nav-item[data-tab], .tab[data-tab]').forEach((el) => {
    const activate = () => switchTab(el.dataset.tab);
    el.addEventListener('click', activate);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  });

  $('#notifyBtn').addEventListener('click', requestNotify);

  $('#loadScenePack').addEventListener('click', () => loadScenePack($('#scenePackSel').value));
  $('#welcomePack').addEventListener('click', () => {
    const v = $('#welcomeSceneSel').value;
    if (v) loadScenePack(v);
    dismissWelcome(false);
  });

  $('#quickAdd').addEventListener('click', quickAdd);
  $('#quickInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') quickAdd(); });

  $('#searchInput').addEventListener('input', (e) => {
    state.ui.search = e.target.value;
    persistBucket(adapter, 'ui', state);
    resetPaging(); // 搜索条件变化回到第一页
    rerender();
  });

  $('#sortSel').addEventListener('change', (e) => {
    state.ui.sort = e.target.value;
    persistBucket(adapter, 'ui', state);
    resetPaging();
    rerender();
  });

  $('#segStatus').addEventListener('click', segHandler('stat'));
  $('#segPri').addEventListener('click', segHandler('pri'));
  $('#segCat').addEventListener('click', segHandler('cat'));

  $('#newTask').addEventListener('click', () => openTaskModal(null));
  $('#fSave').addEventListener('click', saveTaskForm);
  $('#fCancel').addEventListener('click', () => closeModal('taskModal'));

  $('#aiSend').addEventListener('click', aiSubmit);
  $$('.mode-btn').forEach((b) => b.addEventListener('click', () => {
    $$('.mode-btn').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    state.ui.aiMode = b.dataset.mode;
    persistBucket(adapter, 'ui', state);
  }));
  $('#aiActions').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai]');
    if (btn) { applyAiCard(Number(btn.dataset.ai)); return; }
    if (e.target.id === 'aiApplyAll') { aiCards.forEach(applyAiCard); toast('已批量加入', 'ok'); }
  });

  $('#importFile').addEventListener('change', (e) => handleImport(e.target.files[0]));
  $('#importFileBtn').addEventListener('click', () => $('#importFile').click());
  $('#exportJSON').addEventListener('click', exportJSON);
  $('#exportCSV').addEventListener('click', exportCSV);
  $('#exportICS').addEventListener('click', exportICS);
  $('#exportMarkdown').addEventListener('click', exportMarkdown);
  $('#shareBtn').addEventListener('click', shareSummary);

  // 列表分页：点击「加载更多」在已有条目上累积追加下一批
  $('#taskList').addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) { listLoaded += LIST_PAGE_SIZE; refresh(); }
  });

  // 今日 / 逾期分页：各自独立累积追加
  $('#todayList').addEventListener('click', (e) => {
    if (e.target.closest('[data-today-more]')) { todayLoaded += LIST_PAGE_SIZE; refresh(); }
  });
  $('#overdueList').addEventListener('click', (e) => {
    if (e.target.closest('[data-overdue-more]')) { overdueLoaded += LIST_PAGE_SIZE; refresh(); }
  });

  // 看板分页：三列各自独立计数，点击某列「加载更多」只追加该列下一批
  $$('[data-list]').forEach((list) => {
    list.addEventListener('click', (e) => {
      const more = e.target.closest('[data-kanban-more]');
      if (!more) return;
      const col = more.dataset.kanbanMore;
      kanbanLoaded[col] = (Number.isInteger(kanbanLoaded[col]) ? kanbanLoaded[col] : LIST_PAGE_SIZE) + LIST_PAGE_SIZE;
      refresh();
    });
  });

  $('#openApi').addEventListener('click', () => { renderApiPanel(); openModal('apiModal'); });
  $('#apSave').addEventListener('click', saveApi);
  $('#apTest').addEventListener('click', testApi);
  $('#apClear').addEventListener('click', () => confirmDlg('确认清除本机 API 配置？', async () => {
    await secureRemove(SECURE_KEY);
    store.clearApi(); renderApiPanel(); updateAiBadge(); toast('已清除', 'ok');
  }, { title: '清除配置' }));
  $('#presetGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn) return;
    const p = AI_PRESETS[Number(btn.dataset.preset)];
    $('#apUrl').value = p.url; $('#apModel').value = p.model;
    toast('已填入「' + p.n + '」预设，请补 Key', 'info');
  });

  $('#themeBtn').addEventListener('click', () => {
    const next = cycleTheme(state.ui.theme);
    store.setUi({ theme: next });
    applyTheme(next);
  });

  $('#focusStartBtn').addEventListener('click', focusToggle);
  $('#focusLen').addEventListener('change', () => {
    if (!focus.running) { focus.total = focus.remain = (parseInt($('#focusLen').value, 10) || 25) * 60; if (activeTab() === 'focus') renderFocus(); }
  });
  $('#focusTaskSel').addEventListener('change', (e) => { focus.taskId = e.target.value; });

  $('#weekPrev').addEventListener('click', () => { weekAnchor.setDate(weekAnchor.getDate() - 7); rerender(); });
  $('#weekNext').addEventListener('click', () => { weekAnchor.setDate(weekAnchor.getDate() + 7); rerender(); });
  $('#dayPrev').addEventListener('click', () => { const d = new Date(dayAnchor); d.setDate(d.getDate() - 1); dayAnchor = fmtDate(d); $('#dayPicker').value = dayAnchor; renderDayPane(); });
  $('#dayNext').addEventListener('click', () => { const d = new Date(dayAnchor); d.setDate(d.getDate() + 1); dayAnchor = fmtDate(d); $('#dayPicker').value = dayAnchor; renderDayPane(); });
  $('#dayPicker').addEventListener('change', (e) => { dayAnchor = e.target.value || todayStr(); renderDayPane(); });
  $('#calPrev').addEventListener('click', shiftMonth(-1));
  $('#calNext').addEventListener('click', shiftMonth(1));

  $('#loadDemo').addEventListener('click', () => {
    demoTasks().forEach((t) => store.addTask(t));
    Object.assign(state.pomo, demoPomo());
    persistBucket(adapter, 'pomo', state);
    refresh();
    toast('已载入演示数据', 'ok');
  });

  $('#welcomeStart').addEventListener('click', () => dismissWelcome(false));
  $('#welcomeDemo').addEventListener('click', () => dismissWelcome(true));

  $$('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));

  // 页面回前台时按绝对时间戳校正番茄剩余（后台节流可能丢拍）。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !focus.running) return;
    focus.remain = remainSeconds(focus.endAt);
    if (focus.remain <= 0) completeFocus(); else if (activeTab() === 'focus') renderFocus();
  });

  window.addEventListener('beforeunload', () => store.persistAll());
  window.addEventListener('error', (e) => toast('运行异常：' + (e.message || '未知'), 'err', 4000));
  window.addEventListener('unhandledrejection', (e) => toast('异步错误：' + ((e.reason && e.reason.message) || e.reason || '未知'), 'err', 4000));
}

function segHandler(key) {
  return (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const wrap = e.currentTarget;
    wrap.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    state.ui.filter[key] = b.dataset[key === 'stat' ? 'stat' : key === 'pri' ? 'pri' : 'cat'];
    persistBucket(adapter, 'ui', state);
    resetPaging(); // 筛选变化回到第一页
    rerender();
  };
}

function shiftMonth(n) {
  return () => {
    const [y, m] = calMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    calMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    rerender();
  };
}

function renderDayPane() { rerender(); }

function dismissWelcome(loadDemo) {
  $('#welcome').classList.remove('show');
  state.welc = { shown: 1, at: Date.now() };
  persistBucket(adapter, 'welc', state);
  if (loadDemo) $('#loadDemo').click();
}

/* ---------- 启动 ---------- */

async function init() {
  applyTheme(state.ui.theme);
  initConfirm();
  bindEvents();
  bindCardActions();
  await restoreSecureKey();

  // Web / PWA：旧版本可能残留 rememberKey 标记与明文副本；Web 不持久化密钥，
  // 载入即收敛为会话内存口径，配置桶剔除明文。
  if (!runtime.native) {
    if (state.api.rememberKey) state.api.rememberKey = false;
    persistBucket(adapter, 'api', state);
  }

  // 还原筛选按钮态
  $$('#segStatus button').forEach((b) => b.classList.toggle('on', b.dataset.stat === state.ui.filter.stat));
  $$('#segPri button').forEach((b) => b.classList.toggle('on', b.dataset.pri === state.ui.filter.pri));
  $$('#segCat button').forEach((b) => b.classList.toggle('on', b.dataset.cat === state.ui.filter.cat));
  $('#sortSel').value = state.ui.sort || 'due';
  $('#searchInput').value = state.ui.search || '';
  $('#dayPicker').value = dayAnchor;

  // 场景下拉
  $('#fScene').innerHTML = '<option value="">不限</option>' + SCENE_PROFILES.map((p) =>
    '<option value="' + p.key + '">' + p.icon + ' ' + p.name + '</option>').join('');
  fillScenePackSelects();
  refreshNotifyLabel();

  // 启动对账：撤销上一次会话遗留、已不属于当前任务的原生待发通知，再按当前任务同步调度。
  await reconcileNativeReminders();
  switchTab(state.ui.tab || 'today');
  refresh();

  // 欢迎页（首次且无任务）
  if (!state.welc && state.tasks.length === 0) {
    $('#welcome').classList.add('show');
  }

  // 备份提醒：超过 7 天未备份
  const lastBackup = Number(adapter.getItem(STORAGE.LAST_BACKUP) || 0);
  if (lastBackup && (Date.now() - lastBackup) / 86400000 >= 7) {
    toast('已 7 天未备份数据，建议导出 JSON 备份', 'warn', 6000);
  }

  setInterval(reminderTick, 60 * 1000);
  setTimeout(reminderTick, 5000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* 离线缓存不可用时静默降级 */ });
  }
}

document.addEventListener('DOMContentLoaded', () => { init(); });
