/**
 * CDP 端到端：真实 Chromium 内验证关键路径。
 *
 * - 自包含：脚本内启动 web/ 静态服务（PORT，默认 8123），不依赖外部 serve。
 * - 门禁语义：CDP 调试端口（9222）不可达时判定为 SKIP（退出码 2），
 *   供 CI 在无浏览器环境下跳过；浏览器在线时退出码 0=全绿，1=有用例失败。
 * - 结果 JSON 写入 OUT（默认 artifacts/logs/cdp-round8.json）。
 * 不写 GitHub、不修改业务源码。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const PORT = Number(process.env.PORT || 8123);
const OUT = process.env.OUT || path.join(ROOT, 'artifacts', 'logs', 'cdp-round8.json');
const DL = '/tmp/zhixu-e2e-downloads';
const BASE = 'http://localhost:' + PORT + '/';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
  '.ics': 'text/calendar', '.md': 'text/markdown; charset=utf-8'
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

const RESULTS = [];
const errors = [];
let msgId = 0;

function record(name, pass, detail = '') {
  RESULTS.push({ name, pass: !!pass, detail: String(detail) });
  console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : ''));
}

async function getJson(p) {
  const res = await fetch('http://localhost:9222' + p);
  if (!res.ok) throw new Error('CDP HTTP ' + res.status);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1. 静态服务
  const server = await startServer();

  // 2. CDP 可达性；不可达 → SKIP
  let targets;
  try {
    targets = await getJson('/json/list');
  } catch {
    const summary = { skipped: true, reason: 'CDP 9222 不可达，E2E 跳过（非失败）', results: [], errors: [] };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
    console.log('SKIP | CDP 9222 不可达，E2E 跳过');
    server.close();
    process.exit(2);
  }

  const page = targets.find((t) => t.type === 'page');
  if (!page) { console.log('SKIP | 无可用页面目标'); server.close(); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') {
      errors.push('exceptionThrown: ' + JSON.stringify(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      errors.push('log: ' + m.params.entry.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
    }
  });
  await new Promise((r) => ws.addEventListener('open', r));

  function send(method, params = {}) {
    const id = ++msgId;
    return new Promise((resolve) => { pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  }
  async function ev(expr, awaitPromise = true) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
    if (r.result?.exceptionDetails) {
      return { __evalError: r.result.exceptionDetails.text + ' ' + (r.result.exceptionDetails.exception?.description || '') };
    }
    return r.result?.result?.value;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  fs.rmSync(DL, { recursive: true, force: true });
  fs.mkdirSync(DL, { recursive: true });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });

  // 干净起步：注销旧 SW、清空缓存与存储，并拦截 beforeunload 回写，避免上一轮残留状态/旧缓存干扰。
  await send('Page.navigate', { url: BASE });
  await sleep(1000);
  await ev(`(async () => {
    if ('serviceWorker' in navigator) {
      const rs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(rs.map((r) => r.unregister()));
    }
    if (window.caches) {
      const ks = await caches.keys();
      await Promise.all(ks.map((k) => caches.delete(k)));
    }
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem = () => {};
  })()`, true);
  await send('Page.navigate', { url: BASE });
  await sleep(1200);

  const welcomeShown = await ev('document.querySelector("#welcome")?.classList.contains("show")');
  record('首屏欢迎层显示', welcomeShown === true, `welcome=${welcomeShown}`);
  await ev('document.querySelector("#welcomeStart").click()');
  await sleep(300);

  // 3. 新建任务：备注 + 子任务 + 周期
  await ev('document.querySelector("#newTask").click()');
  await sleep(200);
  await ev(`(() => {
    const f=document.querySelector("#taskForm");
    f.querySelector("#fTitle").value="备注演示任务";
    f.querySelector("#fDate").value="2026-12-01";
    f.querySelector("#fTime").value="10:30";
    f.querySelector("#fPriority").value="high";
    f.querySelector("#fRepeat").value="weekly";
    f.querySelector("#fNote").value="明天带书 <img src=x onerror=alert(1)>";
    f.querySelector("#fSubtasks").value="子任务一\\n子任务二";
  })()`);
  await ev('document.querySelector("#fSave").click()');
  await sleep(300);
  await ev('document.querySelector(\'.nav-item[data-tab="todo"]\').click()');
  await sleep(150);

  const noteHtml = await ev('[...document.querySelectorAll(".task-note")].map(e=>e.innerHTML).join("|")');
  record('备注在卡片中展示且 HTML 转义',
    /明天带书/.test(noteHtml || '') && /&lt;img/.test(noteHtml || '') && !/<img[\s>]/.test(noteHtml || ''),
    noteHtml);

  const subCount = await ev('document.querySelectorAll("#taskList .sub-list input[type=checkbox]").length');
  record('子任务勾选框渲染', Number(subCount) === 2, `subs=${subCount}`);

  // 勾选第一个子任务并保持
  await ev(`(() => {
    const cb=document.querySelector("#taskList .sub-list input[type=checkbox]");
    cb.checked=true;
    cb.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await sleep(300);
  const subChecked = await ev('document.querySelector("#taskList .sub-list input[type=checkbox]")?.checked');
  record('子任务勾选可交互并保持', subChecked === true, `checked=${subChecked}`);

  // 4. CSV 导出：核对表头、重复列、子任务完成态前缀 [x]
  await ev('document.querySelector("#exportCSV").click()');
  await sleep(500);
  const filesAfter = fs.readdirSync(DL).filter((f) => f.endsWith('.csv'));
  const newest = filesAfter.map((f) => ({ f, t: fs.statSync(path.join(DL, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0]?.f;
  let csvContent = '';
  if (newest) csvContent = fs.readFileSync(path.join(DL, newest), 'utf8');
  record('CSV 导出文件生成', !!newest, newest || '无文件');
  record('CSV 表头含重复与子任务列', /重复/.test(csvContent) && /子任务/.test(csvContent), csvContent.split('\n')[0] || '');
  record('CSV 子任务完成态以 [x] 前缀往返', /\[x\] 子任务一/.test(csvContent) && /\[ \] 子任务二/.test(csvContent), '');

  // 5. 场景模板：四包；二次载入不去重副本
  const packOpts = await ev('[...document.querySelectorAll("#scenePackSel option")].map(o=>o.value)');
  record('场景模板下拉已填充四包', Array.isArray(packOpts) && packOpts.length === 4, JSON.stringify(packOpts));
  await ev('document.querySelector(\'.nav-item[data-tab="todo"]\').click()');
  await sleep(100);
  const beforePack = await ev('document.querySelectorAll("#taskList .task-card").length');
  await ev('document.querySelector("#loadScenePack").click()');
  await sleep(300);
  const afterPack1 = await ev('document.querySelectorAll("#taskList .task-card").length');
  record('载入身份模板追加任务', Number(afterPack1) > Number(beforePack), `before=${beforePack} after=${afterPack1}`);
  await ev('document.querySelector("#loadScenePack").click()');
  await sleep(300);
  const afterPack2 = await ev('document.querySelectorAll("#taskList .task-card").length');
  record('重复载入模板按标题+日期去重，不产生副本', Number(afterPack2) === Number(afterPack1), `first=${afterPack1} second=${afterPack2}`);

  // 6. 通知文案
  const notifyLabel = await ev('document.querySelector("#notifyLabel")?.textContent');
  record('通知权限按钮有状态文案', /通知[·:]/.test(notifyLabel || ''), notifyLabel);

  // 7. 冲突入口
  const conflictBtn = await ev('!!document.querySelector(\'[data-mode="conflict"]\')');
  record('冲突检查模式入口存在', conflictBtn === true);

  // 8. lastBackup 落盘
  const backupBefore = await ev('localStorage.getItem("zhixu_lastBackup")');
  await ev('document.querySelector("#exportJSON").click()');
  await sleep(400);
  const backupAfter = await ev('localStorage.getItem("zhixu_lastBackup")');
  record('导出 JSON 后写入 lastBackup', !!backupAfter && backupBefore === null, `before=${backupBefore} after=${backupAfter}`);

  // 9. NL 批量置进行中
  await ev(`(() => { const i=document.querySelector("#quickInput"); i.value="把高优先级任务标记为进行中"; document.querySelector("#quickAdd").click(); })()`);
  await sleep(300);
  await ev('document.querySelector(\'.nav-item[data-tab="todo"]\').click()');
  await sleep(100);
  const dotStates = await ev('[...document.querySelectorAll("#taskList .task-card .status-dot span")].map(s=>s.className)');
  record('自然语言批量置进行中', JSON.stringify(dotStates).includes('dot-doing'), JSON.stringify(dotStates));

  // 10. NL 改期不误命中：同日期两条，说法无标题关键词 → 都不改期
  await ev(`(() => {
    const f=document.querySelector("#taskForm");
  })()`);
  await ev(`(() => {
    const add=(title,date)=>{
      const i=document.querySelector("#quickInput");
      i.value=title+"，"+date;
      document.querySelector("#quickAdd").click();
    };
    add("任务甲","2026-12-02");
    add("任务乙","2026-12-02");
  })()`);
  await sleep(400);
  await ev('document.querySelector(\'.nav-item[data-tab="todo"]\').click()');
  await sleep(100);
  const datedBefore = await ev(`[...document.querySelectorAll("#taskList .task-card")].filter(c=>/任务甲|任务乙/.test(c.querySelector(".task-title").textContent)).map(c=>c.querySelector(".task-title").textContent+"@"+(c.querySelector(".meta-date")?.textContent||""))`);
  await ev(`(() => { const i=document.querySelector("#quickInput"); i.value="把任务改到明天下午3点"; document.querySelector("#quickAdd").click(); })()`);
  await sleep(300);
  const datedAfter = await ev(`[...document.querySelectorAll("#taskList .task-card")].filter(c=>/任务甲|任务乙/.test(c.querySelector(".task-title").textContent)).map(c=>c.querySelector(".task-title").textContent+"@"+(c.querySelector(".meta-date")?.textContent||""))`);
  record('NL 改期无标题关键词时不误改同日期任务', JSON.stringify(datedBefore) === JSON.stringify(datedAfter), `before=${JSON.stringify(datedBefore)} after=${JSON.stringify(datedAfter)}`);

  // 11. 损坏 JSON 导入报错
  await ev(`(() => {
    const f=new File(['{broken json'],'bad.json',{type:'application/json'});
    const dt=new DataTransfer(); dt.items.add(f);
    const input=document.querySelector("#importFile"); input.files=dt.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`, true);
  await sleep(500);
  const toastErr = await ev('[...document.querySelectorAll(".toast")].map(t=>t.textContent).join(" | ")');
  record('损坏备份导入给出错误提示', /导入失败/.test(toastErr || ''), toastErr);

  // 12. API 密钥不落本机存储（Web：即使勾选记住也只留会话内存，配置桶剔除明文）
  await ev('document.querySelector("#openApi").click()');
  await sleep(200);
  const rememberDisabled = await ev('document.querySelector("#apRemember")?.disabled === true');
  await ev(`(() => {
    document.querySelector("#apUrl").value="https://example.test/v1/chat";
    document.querySelector("#apKey").value="sk-secret-1234567890";
    document.querySelector("#apRemember").checked=true; // Web 下勾选框禁用，勾选不生效
  })()`);
  await ev('document.querySelector("#apSave").click()');
  await sleep(300);
  const rawApi = await ev('localStorage.getItem("zhixu_api_v4")');
  let apiPersistedKey = null;
  try { apiPersistedKey = JSON.parse(rawApi || '{}').key; } catch { apiPersistedKey = 'parse-error'; }
  record('Web 端密钥不写入本机存储（勾选记住也不落明文桶）', apiPersistedKey === undefined || apiPersistedKey === '', `key=${apiPersistedKey}`);
  record('Web 端记住勾选框禁用（仅会话内存保留）', rememberDisabled === true, `disabled=${rememberDisabled}`);

  // 12b. Web 通道：如实标注会话内存口径，不伪称 Keystore 加密；无原生 SecureStore 插件
  await ev('document.querySelector("#openApi").click()');
  await sleep(200);
  const rememberLabel = await ev('document.querySelector("#apRememberLabel")?.textContent || ""');
  const securityHint = await ev('document.querySelector("#apSecurityHint")?.textContent || ""');
  record('Web 端标注密钥仅会话内存、不写入本机存储，不伪称 Keystore 加密',
    /会话内存|本次会话/.test(rememberLabel) && /会话内存|不写入/.test(securityHint),
    `label=${rememberLabel}`);
  const hasSecurePlugin = await ev('!!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SecureStore)');
  record('浏览器环境无 SecureStore 原生插件', hasSecurePlugin === false, `secureStore=${hasSecurePlugin}`);

  // 12c. 历史明文 v4 桶：载入即清空配置桶内明文 key；退出全量落盘（beforeunload→persistAll）与重载后桶内仍无 key
  await ev(`(() => {
    localStorage.setItem("zhixu_api_v4", JSON.stringify({ url: "https://legacy-v4.test", key: "legacy-v4-secret", rememberKey: true }));
  })()`);
  await send('Page.navigate', { url: BASE });
  await sleep(1200);
  const rawLoaded = await ev('localStorage.getItem("zhixu_api_v4")');
  let loadedKey = null;
  try { loadedKey = JSON.parse(rawLoaded || '{}').key; } catch { loadedKey = 'parse-error'; }
  record('载入时清空 v4 配置桶内历史明文 key', loadedKey === undefined || loadedKey === '', `key=${loadedKey}`);
  await send('Page.navigate', { url: BASE });
  await sleep(1200);
  const rawAfterUnload = await ev('localStorage.getItem("zhixu_api_v4")');
  let afterUnloadKey = null;
  try { afterUnloadKey = JSON.parse(rawAfterUnload || '{}').key; } catch { afterUnloadKey = 'parse-error'; }
  record('退出落盘与重载后配置桶仍无明文 key', afterUnloadKey === undefined || afterUnloadKey === '', `key=${afterUnloadKey}`);

  // 13. 分享按钮与 Web 回落运行时标识
  const shareBtn = await ev('!!document.querySelector("#shareBtn")');
  record('分享入口存在', shareBtn === true);
  const runtimeNative = await ev('!!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())');
  record('浏览器环境识别为 Web 回落（非原生壳）', runtimeNative === false, `native=${runtimeNative}`);

  // 14. 响应式无横向溢出
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  const overflow390 = await ev('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  record('390px 宽度无横向溢出', Number(overflow390) <= 1, `overflow=${overflow390}`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  // 15. v4 存储桶
  const lsKeys = await ev('Object.keys(localStorage)');
  record('v4 存储桶已写入', Array.isArray(lsKeys) && lsKeys.some((k) => k.startsWith('zhixu_tasks_v4')), JSON.stringify(lsKeys));

  // 16. 可访问性结构：可见按钮具备可访问名称；卡片可聚焦；状态点带 aria-pressed
  const a11y = await ev(`(() => {
    const btns=[...document.querySelectorAll("button")].filter(b=>b.offsetParent!==null);
    const noName=btns.filter(b=>!(b.getAttribute("aria-label")||b.textContent.trim()));
    const card=document.querySelector(".task-card");
    const dot=document.querySelector(".status-dot");
    return {
      buttons: btns.length,
      noName: noName.length,
      cardTabindex: card ? card.getAttribute("tabindex") : null,
      dotPressed: dot ? dot.getAttribute("aria-pressed") : null
    };
  })()`);
  record('可见按钮均有文本或 aria-label', Number(a11y?.noName) === 0, `noName=${a11y?.noName}/${a11y?.buttons}`);
  record('任务卡片可键盘聚焦且状态点带 aria-pressed', a11y?.cardTabindex === '0' && a11y?.dotPressed != null, JSON.stringify(a11y));

  // 16b. 大清单分页：150 条种子下今日 / 待办 / 看板首屏卡片均 ≤100，且存在「加载更多」
  await ev(`(() => {
    localStorage.clear(); sessionStorage.clear();
    const d = new Date();
    const today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const tasks = Array.from({length: 150}, (_, i) => ({
      id: 'p' + i, title: '分页压测任务 ' + i, date: today, time: '10:00',
      status: i % 3 === 0 ? 'done' : 'todo', priority: ['high','med','low'][i % 3],
      category: '工作', scene: '', duration: 25, tags: [], subtasks: [], note: ''
    }));
    localStorage.setItem('zhixu_tasks_v4', JSON.stringify(tasks));
    localStorage.setItem = () => {};
  })()`);
  await send('Page.navigate', { url: BASE });
  await sleep(1200);
  // 懒卸载：初始仅今日面板渲染；切换到待办 / 看板后各自首屏 ≤100；切回今日后离开的面板容器已清空。
  const pageCounts = await ev(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};
    out.today = document.querySelectorAll('#todayList .task-card').length;
    out.todoInitially = document.querySelectorAll('#taskList .task-card').length;
    document.querySelector('.nav-item[data-tab="todo"]').click();
    await wait(80);
    out.todo = document.querySelectorAll('#taskList .task-card').length;
    out.moreTodo = !!document.querySelector('#taskList [data-more]');
    out.kanbanInitially = document.querySelectorAll('[data-list] .task-card').length;
    document.querySelector('.nav-item[data-tab="kanban"]').click();
    await wait(80);
    out.kanban = [...document.querySelectorAll('[data-list]')].map(l => l.querySelectorAll('.task-card').length);
    document.querySelector('.nav-item[data-tab="today"]').click();
    await wait(80);
    out.todoAfterLeave = document.querySelectorAll('#taskList .task-card').length;
    out.kanbanAfterLeave = document.querySelectorAll('[data-list] .task-card').length;
    return out;
  })()`);
  const moreAny = pageCounts.moreTodo === true;
  record('大清单各视图首屏卡片 ≤100，非激活面板离开后节点清空',
    pageCounts.today <= 100 && pageCounts.todo <= 100 && pageCounts.kanban.every((c) => c <= 100) &&
    pageCounts.todoAfterLeave === 0 && pageCounts.kanbanAfterLeave === 0 && moreAny === true,
    JSON.stringify(pageCounts) + ' more=' + moreAny);

  // 17. 干净浏览器 v3→v4 迁移：清空后写入旧版 v3 桶，重载验证迁移
  await ev(`(() => {
    localStorage.clear(); sessionStorage.clear();
    localStorage.setItem("zhixu_tasks_v3", JSON.stringify([{ title: '旧版迁移任务', status: 'todo' }]));
    localStorage.setItem("zhixu_api_v3", JSON.stringify({ url: 'https://legacy.test', key: 'legacy' }));
    localStorage.setItem("zhixu_ui_v3", JSON.stringify({ theme: 'dark' }));
    localStorage.setItem("zhixu_pomo_v3", JSON.stringify({ records: [], todayMins: 0, count: 0 }));
    localStorage.setItem("zhixu_welcome_v3", JSON.stringify({ shown: 1 }));
    // 拦截 beforeunload 回写：避免当前内存状态把 v4 桶提前写回，保证迁移复核在干净存储上进行。
    localStorage.setItem = () => {};
  })()`);
  await send('Page.navigate', { url: BASE });
  await sleep(1200);
  await ev('document.querySelector(\'.nav-item[data-tab="todo"]\').click()');
  await sleep(150);
  const migratedTitle = await ev('[...document.querySelectorAll(".task-title")].map(e=>e.textContent).join("|")');
  const v4Written = await ev('!!localStorage.getItem("zhixu_tasks_v4")');
  record('干净环境 v3→v4 迁移读取旧任务', /旧版迁移任务/.test(migratedTitle || ''), migratedTitle);
  record('迁移后写入 v4 桶', v4Written === true);
  const legacyKeys = await ev(`({
    api: localStorage.getItem('zhixu_api_v3'),
    tasks: localStorage.getItem('zhixu_tasks_v3'),
    ui: localStorage.getItem('zhixu_ui_v3'),
    pomo: localStorage.getItem('zhixu_pomo_v3'),
    welc: localStorage.getItem('zhixu_welcome_v3')
  })`);
  record('迁移落盘成功后旧 v3 非敏感桶与 API 明文桶一并清理',
    legacyKeys.api === null && legacyKeys.tasks === null && legacyKeys.ui === null &&
    legacyKeys.pomo === null && legacyKeys.welc === null,
    JSON.stringify(legacyKeys));

  // 18. PWA：SW 受控 + 断网重载外壳
  const swCtrl = await ev('!!navigator.serviceWorker.controller');
  record('Service Worker 已受控', swCtrl === true, `controller=${swCtrl}`);
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Page.navigate', { url: BASE });
  await sleep(1000);
  const offlineShell = await ev('document.querySelector("#todayHello")?.textContent || document.body.textContent.slice(0,40)');
  record('断网重载外壳仍渲染', !!offlineShell, offlineShell);
  await send('Network.emulateNetworkConditions', { offline: false, latency: 30, downloadThroughput: 10_000_000, uploadThroughput: 10_000_000 });

  await sleep(300);
  const summary = {
    total: RESULTS.length,
    passed: RESULTS.filter((r) => r.pass).length,
    failed: RESULTS.length - RESULTS.filter((r) => r.pass).length,
    errors,
    results: RESULTS
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log('\n=== 汇总 ===', summary.passed + '/' + summary.total, 'errors=', JSON.stringify(errors));
  ws.close();
  server.close();
  process.exit(summary.failed === 0 && errors.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('E2E 异常:', e);
  process.exit(1);
});
