/**
 * 性能基线（CDP 真实 Chromium）：不同任务规模下的首屏就绪与重渲染耗时。
 *
 * 口径：
 * - 不使用固定 sleep 污染首屏计时：导航后在页面内轮询直到列表/空态渲染完成，
 *   loadMs 为导航到就绪的真实耗时（3s 超时兜底）。
 * - 移除失效的 heapKB 列：performance.memory 为非标准接口，不同 Chrome 版本取值
 *   恒为常量，不能反映真实堆占用；堆问题以重渲染耗时与首屏 DOM 规模间接观察。
 * - 列表与看板分页：每页 LIST_PAGE_SIZE 条，首屏只渲染第一页；cardCount 为首屏列表卡片数，
 *   kanbanCards 为看板三列各自首屏卡片数，均不得超过分页上限。
 * - 重渲染采样 3 次，记录中位数 / 最大值 / 样本；longtask 观测长任务条数与最大时长。
 * - 备份压力：测量整量 JSON 备份序列化耗时与体积（KB），仅记录不设失败阈值。
 * - 阈值：超限即判失败（退出码 1），结果写入 OUT；CDP 不可达退出码 2（SKIP）。
 * 不模拟虚拟滚动；结果只作为本环境基线，不代表低端机实测。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const PORT = Number(process.env.PORT || 8124);
const OUT = process.env.OUT || path.join(ROOT, 'artifacts', 'logs', 'perf-round8.json');
const BASE = 'http://localhost:' + PORT + '/';
const SIZES = [100, 500, 1000];

// 回归阈值（毫秒）：首屏就绪上限按规模分档；重渲染上限按规模分档。
const LOAD_MAX = 1500;
const RERENDER_MAX = { 100: 100, 500: 180, 1000: 300 };
const PAGE_SIZE = 100;
const SAMPLES = 3;
// 长任务（>50ms 阻塞主线程）上限按规模分档；仅作本环境基线门禁，不代表低端机预算。
const LONGTASK_MAX_MS = { 100: 200, 500: 300, 1000: 500 };

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent(req.url.split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const file = path.join(WEB, urlPath);
      if (!file.startsWith(WEB) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); res.end('Not Found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(PORT, () => resolve(server));
  });
}

async function main() {
  const server = await startServer();
  let targets;
  try {
    const res = await fetch('http://localhost:9222/json/list');
    targets = await res.json();
  } catch {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify({ skipped: true, reason: 'CDP 9222 不可达，性能基线跳过（非失败）' }, null, 2));
    console.log('SKIP | CDP 9222 不可达，性能基线跳过');
    server.close(); process.exit(2);
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  let msgId = 0;
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  await new Promise((r) => ws.addEventListener('open', r));
  function send(method, params = {}) {
    const id = ++msgId;
    return new Promise((resolve) => { pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  }
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.result?.value;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  // 干净起步：注销旧 SW、清空 Cache Storage，避免离线缓存拖入上一轮旧模块。
  await send('Page.navigate', { url: BASE });
  await ev(`(async () => {
    if ('serviceWorker' in navigator) {
      const rs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(rs.map((r) => r.unregister()));
    }
    if (window.caches) {
      const ks = await caches.keys();
      await Promise.all(ks.map((k) => caches.delete(k)));
    }
  })()`);

  const results = [];
  const breaches = [];
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  for (const n of SIZES) {
    await ev(`(() => {
      localStorage.clear(); sessionStorage.clear();
      const tasks = Array.from({length: ${n}}, (_, i) => ({
        id: 't' + i, title: '性能基线任务 ' + i, date: '${today}', time: '10:00',
        status: i % 3 === 0 ? 'done' : 'todo', priority: ['high','med','low'][i % 3],
        category: ['工作','学习','生活'][i % 3], scene: '', duration: 25, tags: [], subtasks: [], note: ''
      }));
      localStorage.setItem('zhixu_tasks_v4', JSON.stringify(tasks));
      localStorage.setItem = () => {}; // 拦截 reload 前的内存回写，保护种子数据
    })()`);

    // 导航后页面内轮询就绪：任一激活面板的列表卡片或空态出现即计时结束；不依赖固定 sleep。
    await send('Page.navigate', { url: BASE });
    const loadMs = await ev(`new Promise((res) => {
      const t0 = performance.now();
      const iv = setInterval(() => {
        const ready = document.querySelectorAll('#todayList .task-card, #todayList .empty-msg, #taskList .task-card, #taskList .empty-msg').length > 0;
        if (ready || performance.now() - t0 > 3000) {
          clearInterval(iv);
          res(Math.round((performance.now() - t0) * 100) / 100);
        }
      }, 20);
    })`);

    // 跨面板扫描：依次切换到各视图，按容器分别记录首屏卡片 / 节点数；
    // 懒卸载后非激活面板容器应已清空；今日与逾期为两个独立容器（同一任务可同时出现在两处），
    // 门禁按容器口径，不按全局卡片数重复计数。
    const paneScan = await ev(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const scan = {};
      const tabs = ['today', 'todo', 'kanban', 'week', 'day', 'calendar', 'focus', 'stat'];
      for (const t of tabs) {
        const nav = document.querySelector('.nav-item[data-tab="' + t + '"]') || document.querySelector('.tab[data-tab="' + t + '"]');
        if (nav) nav.click();
        await wait(60);
        scan[t] = {
          todayList: document.querySelectorAll('#todayList .task-card').length,
          overdueList: document.querySelectorAll('#overdueList .task-card').length,
          taskList: document.querySelectorAll('#taskList .task-card').length,
          kanban: Object.fromEntries([...document.querySelectorAll('[data-list]')].map((l) => [l.dataset.list, l.querySelectorAll('.task-card').length])),
          week: document.querySelectorAll('.mini-task').length,
          day: document.querySelectorAll('.day-row').length,
          cal: document.querySelectorAll('.cal-cell').length,
          focus: document.querySelectorAll('.pomo-row').length,
          scene: document.querySelectorAll('.scene-row').length,
          cards: document.querySelectorAll('.task-card').length
        };
      }
      // 回到待办列表，供后续重渲染采样
      document.querySelector('.nav-item[data-tab="todo"]').click();
      await wait(60);
      scan.globalAfterTodo = { cards: document.querySelectorAll('.task-card').length };
      return scan;
    })()`);

    const cardCount = paneScan.todo.taskList;
    const moreVisible = await ev('!!document.querySelector("#taskList [data-more]")');
    const todayCards = paneScan.today.todayList;
    const overdueCards = paneScan.today.overdueList;
    const kanbanCards = paneScan.kanban.kanban || { todo: 0, doing: 0, done: 0 };

    // 长任务观测：重渲染前后收集 longtask 条目（PerformanceObserver，无该接口时为空）。
    await ev(`(() => {
      window.__lt = [];
      if ('PerformanceObserver' in window) {
        const po = new PerformanceObserver((list) => {
          list.getEntries().forEach((e) => window.__lt.push(Math.round(e.duration * 100) / 100));
        });
        po.observe({ entryTypes: ['longtask'] });
        window.__po = po;
      }
    })()`);

    // 重渲染采样 SAMPLES 次：每次触发搜索输入事件（走完整 renderAll 链路），取中位数。
    const rerenderSamples = [];
    for (let k = 0; k < SAMPLES; k += 1) {
      const ms = await ev(`(() => {
        const t = performance.now();
        const input = document.querySelector("#searchInput");
        input.value = "任务";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return Math.round((performance.now() - t) * 100) / 100;
      })()`);
      rerenderSamples.push(ms);
    }
    const rerender = Math.round(median(rerenderSamples) * 100) / 100;
    const longtask = await ev(`(() => {
      const list = window.__lt || [];
      return { count: list.length, maxMs: list.length ? Math.max(...list) : 0 };
    })()`);

    // 备份压力：整量任务 JSON 序列化 / 反序列化耗时与体积（KB），仅记录。
    const backup = await ev(`(() => {
      const raw = localStorage.getItem('zhixu_tasks_v4') || '[]';
      const p0 = performance.now();
      const parsed = JSON.parse(raw);
      const parseMs = Math.round((performance.now() - p0) * 100) / 100;
      const t = performance.now();
      const json = JSON.stringify({ tasks: parsed, exportedAt: Date.now(), app: 'zhixu' });
      const buildMs = Math.round((performance.now() - t) * 100) / 100;
      return { buildMs, parseMs, sizeKB: Math.round(json.length / 1024 * 10) / 10 };
    })()`);

    const loadOk = loadMs <= LOAD_MAX;
    const rerenderMax = RERENDER_MAX[n] ?? RERENDER_MAX[1000];
    const rerenderOk = rerender <= rerenderMax;
    const pageOk = cardCount <= PAGE_SIZE;
    const todayOk = todayCards <= PAGE_SIZE && overdueCards <= PAGE_SIZE;
    const kanbanOk = Object.values(kanbanCards).every((c) => c <= PAGE_SIZE);
    // 列表类容器（今日 / 逾期 / 待办 / 看板各列）按分页上限门禁；周 / 日 / 日历节点仅观测，
    // 周按单日列 24 条、日视图按页 100 条收敛，日历固定 42 格。
    const paneOk = ['today', 'todo', 'kanban'].every((p) => {
      const v = paneScan[p];
      return v.todayList <= PAGE_SIZE && v.overdueList <= PAGE_SIZE && v.taskList <= PAGE_SIZE &&
        Object.values(v.kanban).every((c) => c <= PAGE_SIZE);
    });
    const globalOk = paneScan.globalAfterTodo.cards <= PAGE_SIZE;
    const longtaskMax = LONGTASK_MAX_MS[n] ?? LONGTASK_MAX_MS[1000];
    const longtaskOk = longtask.maxMs <= longtaskMax;
    if (!loadOk) breaches.push(`n=${n} loadMs=${loadMs} > ${LOAD_MAX}`);
    if (!rerenderOk) breaches.push(`n=${n} rerenderMs=${rerender} (median of ${SAMPLES}) > ${rerenderMax}`);
    if (!pageOk) breaches.push(`n=${n} 列表首屏卡片 ${cardCount} 超过分页上限 ${PAGE_SIZE}`);
    if (!todayOk) breaches.push(`n=${n} 今日/逾期首屏卡片 today=${todayCards} overdue=${overdueCards} 超过分页上限 ${PAGE_SIZE}`);
    if (!kanbanOk) breaches.push(`n=${n} 看板首屏卡片 ${JSON.stringify(kanbanCards)} 超过分页上限 ${PAGE_SIZE}`);
    if (!paneOk) breaches.push(`n=${n} 非激活面板节点未收敛: ${JSON.stringify(paneScan)}`);
    if (!globalOk) breaches.push(`n=${n} 全局卡片 ${paneScan.globalAfterTodo.cards} 超过分页上限 ${PAGE_SIZE}`);
    if (!longtaskOk) breaches.push(`n=${n} 长任务最大 ${longtask.maxMs}ms > ${longtaskMax}`);

    results.push({
      n, cardCount, todayCards, overdueCards, kanbanCards, moreVisible, loadMs,
      rerenderMs: rerender, rerenderSamples,
      longtask, backup, paneScan,
      thresholds: { loadMax: LOAD_MAX, rerenderMax, pageSize: PAGE_SIZE, longtaskMaxMs: longtaskMax, samples: SAMPLES }
    });
    console.log(`PERF | n=${n} list=${cardCount} today=${todayCards} overdue=${overdueCards} ` +
      `kanban=${JSON.stringify(kanbanCards)} load=${loadMs}ms ` +
      `rerender(median)=${rerender}ms samples=[${rerenderSamples.join(',')}] longtask=${longtask.count}/${longtask.maxMs}ms ` +
      `backup=${backup.sizeKB}KB/${backup.buildMs}ms/parse=${backup.parseMs}ms ` +
      `panes=${JSON.stringify(Object.fromEntries(Object.entries(paneScan).map(([k,v])=>[k,v.cards])))}` + (breaches.length ? ' BREACH' : ''));
  }

  // 大备份压测：合成 3000 条任务的完整备份，测量序列化耗时与体积（仅记录，不设失败阈值）。
  const stressBackup = await ev(`(() => {
    const big = Array.from({length: 3000}, (_, i) => ({
      id: 's' + i, title: '压测任务 ' + i, date: '${today}', time: '10:00',
      status: i % 3 === 0 ? 'done' : 'todo', priority: ['high','med','low'][i % 3],
      category: ['工作','学习','生活'][i % 3], scene: '', duration: 25, tags: [], subtasks: [], note: ''
    }));
    const t = performance.now();
    const json = JSON.stringify({ tasks: big, exportedAt: Date.now(), app: 'zhixu' });
    const buildMs = Math.round((performance.now() - t) * 100) / 100;
    const p0 = performance.now();
    JSON.parse(json);
    const parseMs = Math.round((performance.now() - p0) * 100) / 100;
    return { tasks: big.length, buildMs, parseMs, sizeKB: Math.round(json.length / 1024 * 10) / 10 };
  })()`);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    env: 'Chromium CDP, 本环境基线；无低端机实测',
    thresholds: { loadMax: LOAD_MAX, rerenderMax: RERENDER_MAX, pageSize: PAGE_SIZE, longtaskMaxMs: LONGTASK_MAX_MS },
    stressBackup, breaches, results
  }, null, 2));
  ws.close();
  server.close();
  if (breaches.length) {
    console.log('PERF 阈值未通过: ' + breaches.join('；'));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => { console.error('PERF 异常:', e); process.exit(1); });
