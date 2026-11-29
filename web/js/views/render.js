/**
 * 视图渲染：今日 / 待办列表 / 看板 / 周 / 日 / 日历 / 统计。
 * 渲染只读 store 状态；所有写操作经 store action 派发。
 */

import { SCENE_PROFILES, LIST_PAGE_SIZE } from '../core/constants.js';
import { paginate } from '../core/paging.js';
import {
  todayStr, isOverdue, compareDate, startOfWeek, addDays, fmtDate, parseLocal
} from '../core/date.js';
import { filterTasks, sortTasks, computeStats, completionTrend } from '../logic/tasks.js';
import { expandOccurrences, weekDays, occursOn } from '../logic/recurrence.js';
import { escapeHtml } from '../core/escape.js';
import { $, $$, taskCardHtml, emptyState } from './dom.js';

function sortByDue(a, b) {
  return compareDate(a.date, b.date) || a.title.localeCompare(b.title, 'zh-Hans-CN');
}

/**
 * 分页渲染卡片列表：首屏只放第一页，「加载更多」在已有条目上累积追加下一批。
 * opts: loaded / search / compact / moreAttr / moreAria / emptyTitle / emptyMsg。
 */
function renderPaged(container, tasks, opts = {}) {
  const { loaded = LIST_PAGE_SIZE, search = '', compact = false,
    moreAttr = 'more', moreValue = '1', moreAria = '加载更多', emptyTitle = '', emptyMsg = '' } = opts;
  if (!tasks.length) {
    container.replaceChildren(emptyState({ title: emptyTitle, msg: emptyMsg }));
    return;
  }
  const { slice, remain, pages, visible } = paginate(tasks, loaded);
  container.innerHTML = slice.map((t) => taskCardHtml(t, { search, compact })).join('');
  if (remain > 0) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn btn-ghost wide';
    more.dataset[moreAttr] = moreValue;
    more.setAttribute('aria-label', moreAria);
    more.textContent = '加载更多（已载 ' + visible + ' 条，剩余 ' + remain + ' 条 / 共 ' + tasks.length + ' 条）';
    container.appendChild(more);
  } else if (tasks.length > LIST_PAGE_SIZE) {
    const all = document.createElement('div');
    all.className = 'empty-msg';
    all.textContent = '已加载全部 ' + tasks.length + ' 条（共 ' + pages + ' 页）';
    container.appendChild(all);
  }
}

/* ---------- 今日 ---------- */

export function renderToday(store, refs, opts = {}) {
  const state = store.getState();
  const today = todayStr();
  const now = new Date();
  const todays = state.tasks.filter((t) => t.date === today && t.status !== 'done');
  const over = state.tasks.filter((t) => isOverdue(t, now));

  refs.todayHello.textContent = '📌 今日 ' + today;
  refs.todayHint.textContent = todays.length
    ? '今天有 ' + todays.length + ' 项未完成' + (over.length ? '，另有 ' + over.length + ' 项已逾期' : '')
    : '今天没有安排，享受从容的一天。';

  renderPaged(refs.todayList, todays.sort(sortByDue), {
    loaded: opts.todayLoaded, search: state.ui.search, moreAttr: 'todayMore',
    moreAria: '加载今日更多任务', emptyTitle: '今天暂无待办', emptyMsg: '从上方快速录入一条任务吧'
  });
  refs.todayCount.textContent = todays.length;

  if (over.length) {
    refs.overdueCard.hidden = false;
    refs.overdueCount.textContent = over.length;
    renderPaged(refs.overdueList, over.sort(sortByDue), {
      loaded: opts.overdueLoaded, search: state.ui.search, moreAttr: 'overdueMore',
      moreAria: '加载逾期更多任务'
    });
  } else {
    refs.overdueCard.hidden = true;
  }
}

/* ---------- 待办列表 ---------- */

export function renderList(store, loaded = LIST_PAGE_SIZE) {
  const state = store.getState();
  const filtered = filterTasks(state.tasks, state.ui.filter, state.ui.search);
  const sorted = sortTasks(filtered, state.ui.sort);
  const list = $('#taskList');
  renderPaged(list, sorted, {
    loaded, search: state.ui.search, moreAttr: 'more', moreAria: '加载更多待办',
    emptyTitle: state.ui.search ? '没有匹配的任务' : '暂无任务',
    emptyMsg: state.ui.search ? '换个关键词或清除筛选试试' : '新建一条任务开始规划'
  });
  const badge = $('#navBadgeTodo');
  if (badge) badge.textContent = state.tasks.filter((t) => t.status !== 'done').length;
}

/* ---------- 看板 ---------- */

export function renderKanban(store, opts = {}) {
  const state = store.getState();
  // 三列各自独立的已加载条数：一列追加不影响另外两列的分页位置。
  const loadedMap = opts.kanbanLoaded || {};
  const cols = { todo: [], doing: [], done: [] };
  for (const t of state.tasks) cols[t.status] && cols[t.status].push(t);
  for (const col of Object.keys(cols)) {
    const list = $(`[data-list="${col}"]`);
    if (!list) continue;
    const all = cols[col];
    const colLoaded = Number.isInteger(loadedMap[col]) ? loadedMap[col] : LIST_PAGE_SIZE;
    renderPaged(list, all, {
      loaded: colLoaded, compact: true, moreAttr: 'kanbanMore', moreValue: col,
      moreAria: '加载看板「' + col + '」更多'
    });
    const count = $(`#kc-${col}`);
    if (count) count.textContent = all.length;
  }
}

/* ---------- 周视图 ---------- */

/** 周视图单日列可见条目上限：超出部分以「+N 更多」收敛，避免同一天堆积大量节点。 */
const WEEK_DAY_CAP = 24;

export function renderWeek(store, refs) {
  const state = store.getState();
  const anchor = refs.weekAnchor || new Date();
  const days = weekDays(anchor);
  refs.weekTitle.textContent = '周视图 · ' + days[0] + ' ~ ' + days[6];
  const wrap = refs.weekWrap;
  wrap.innerHTML = days.map((ds) => {
    const dayTasks = state.tasks.filter((t) => occursOn(t, ds));
    const shown = dayTasks.slice(0, WEEK_DAY_CAP);
    const cell = shown.map((t) =>
      '<div class="mini-task" data-id="' + escapeHtml(t.id) + '">' +
      '<span class="meta-pri pri-' + t.priority + '"></span>' +
      escapeHtml(t.title) + (t.time ? ' ' + escapeHtml(t.time) : '') + '</div>').join('');
    const overflow = dayTasks.length > WEEK_DAY_CAP
      ? '<div class="mini-empty">+' + (dayTasks.length - WEEK_DAY_CAP) + ' 更多（切换日视图查看）</div>' : '';
    const weekend = ['0', '6'].includes(parseLocal(ds).getDay().toString());
    return '<div class="week-col' + (weekend ? ' weekend' : '') + '">' +
      '<div class="week-col-head">' + escapeHtml(ds.slice(5)) + '</div>' +
      (cell || '<div class="mini-empty">—</div>') + overflow + '</div>';
  }).join('');
}

/* ---------- 日视图 ---------- */

export function renderDay(store, refs) {
  const state = store.getState();
  const ds = refs.dayAnchor || todayStr();
  const dayTasks = state.tasks.filter((t) => occursOn(t, ds))
    .sort((a, b) => (a.time || '23:59').localeCompare(b.time || '23:59'));
  refs.daySummary.textContent = ds + ' 共 ' + dayTasks.length + ' 项';
  const wrap = refs.dayView;
  if (!dayTasks.length) {
    wrap.replaceChildren(emptyState({ title: '这一天没有安排', msg: '切换其他日期或新建任务' }));
    return;
  }
  const shown = dayTasks.slice(0, LIST_PAGE_SIZE);
  const overflow = dayTasks.length > LIST_PAGE_SIZE
    ? '<div class="empty-msg">仅显示前 ' + LIST_PAGE_SIZE + ' 条，其余 ' + (dayTasks.length - LIST_PAGE_SIZE) + ' 条请筛选或搜索查看</div>' : '';
  wrap.innerHTML = shown.map((t) =>
    '<div class="day-row" data-id="' + escapeHtml(t.id) + '">' +
    '<div class="day-time">' + escapeHtml(t.time || '全天') + '</div>' +
    '<div class="day-body"><b>' + escapeHtml(t.title) + '</b><div class="meta-cat">' + escapeHtml(t.category) + '</div></div>' +
    '</div>').join('') + overflow;
}

/* ---------- 日历 ---------- */

export function renderCalendar(store, refs) {
  const state = store.getState();
  const month = refs.calMonth || (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = startOfWeek(first);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const ds = fmtDate(d);
    const inMonth = d.getMonth() === m - 1;
    const dayTasks = state.tasks.filter((t) => occursOn(t, ds));
    const dots = dayTasks.slice(0, 3).map((t) => '<span class="cal-dot pri-' + t.priority + '"></span>').join('');
    cells.push('<div class="cal-cell' + (inMonth ? '' : ' out') + (ds === todayStr() ? ' today' : '') + '" data-date="' + ds + '">' +
      '<span class="cal-day">' + d.getDate() + '</span><div class="cal-dots">' + dots + '</div></div>');
  }
  refs.calGrid.innerHTML = cells.join('');
  refs.calMonthLabel.textContent = y + ' 年 ' + m + ' 月';
}

/* ---------- 统计 ---------- */

export function renderStats(store) {
  const state = store.getState();
  const stats = computeStats(state.tasks, state.pomo);
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('#stTotal', stats.total);
  set('#stDone', stats.done);
  set('#stRate', '完成率 ' + stats.completionRate + '%');
  set('#stOver', stats.overdue);
  set('#stFocus', stats.focusMinutes);
  set('#stPomo', '番茄 ' + stats.pomoCount + ' 个');

  renderTrend(state.tasks);
  renderHeatmap(state.tasks);
  renderCategoryChart(state.tasks);
  renderSceneList(stats.byScene);
}

function renderSceneList(byScene) {
  const wrap = $('#sceneList');
  if (!wrap) return;
  const entries = Object.entries(byScene);
  if (!entries.length) { wrap.innerHTML = '<div class="empty-msg">暂无数据</div>'; return; }
  wrap.innerHTML = entries.map(([key, n]) => {
    const p = SCENE_PROFILES.find((s) => s.key === key);
    const name = p ? p.icon + ' ' + p.name : (key || '默认');
    return '<div class="scene-row"><span>' + escapeHtml(name) + '</span><span class="scene-count">' + n + '</span></div>';
  }).join('');
}

function renderTrend(tasks) {
  const svg = $('#chartLine');
  if (!svg) return;
  const trend = completionTrend(tasks);
  const max = Math.max(1, ...trend.map((x) => x.count));
  const W = 600, H = 160, pad = 10;
  const pts = trend.map((x, i) => {
    const px = pad + (i / 13) * (W - pad * 2);
    const py = H - pad - (x.count / max) * (H - pad * 2);
    return [px, py, x];
  });
  const path = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  svg.innerHTML = pts.map((p) =>
    '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4" fill="var(--c1)" title="' +
    escapeHtml(p[2].date + ' 完成 ' + p[2].count) + '"></circle>').join('') +
    '<path d="' + path + '" fill="none" stroke="var(--c1)" stroke-width="2" aria-label="近 14 天完成趋势"/>';
}

function renderHeatmap(tasks) {
  const wrap = $('#heatmap');
  if (!wrap) return;
  const trend = completionTrend(tasks);
  wrap.innerHTML = trend.map((x) => {
    const level = x.count === 0 ? 0 : x.count <= 2 ? 1 : x.count <= 5 ? 2 : 3;
    return '<div class="heat-cell l' + level + '" title="' + escapeHtml(x.date + ' 完成 ' + x.count) + '"></div>';
  }).join('');
}

function renderCategoryChart(tasks) {
  const svg = $('#chartCat');
  if (!svg) return;
  const stats = computeStats(tasks);
  const entries = Object.entries(stats.byCategory);
  const total = Math.max(1, tasks.length);
  let y = 10;
  svg.innerHTML = entries.map(([cat, n]) => {
    const w = (n / total) * 160;
    const row = '<text x="0" y="' + (y + 10) + '" font-size="11">' + escapeHtml(cat) + '</text>' +
      '<rect x="60" y="' + y + '" width="' + w.toFixed(0) + '" height="12" rx="3" fill="var(--c1)"/>';
    y += 28;
    return row;
  }).join('') || '<text x="0" y="20" font-size="11">暂无数据</text>';
}

/* ---------- 单面板入口（懒卸载：只渲染当前激活面板，非激活面板容器已清空） ---------- */

export function renderPane(store, refs, tab, opts = {}) {
  switch (tab) {
    case 'today': return renderToday(store, refs, opts);
    case 'todo': return renderList(store, opts.listLoaded);
    case 'kanban': return renderKanban(store, opts);
    case 'week': return renderWeek(store, refs);
    case 'day': return renderDay(store, refs);
    case 'calendar': return renderCalendar(store, refs);
    case 'stat': return renderStats(store);
    default: return null;
  }
}
