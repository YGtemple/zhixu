/**
 * 统一 CI 门禁（本地可复现，无需 GitHub）：
 *  1. 必跑：静态冒烟（无 CDP 也执行）+ Node 单元测试 + 静态审计；任一失败即退出 1。
 *  2. 附加：CDP 9222 可达时跑 E2E 与性能基线；不可达标记 SKIP 并写入跳过原因，
 *     不计失败，但必跑的冒烟断言仍须通过，门禁口径一致。
 * 用法：node scripts/ci.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function run(label, cmd, args) {
  console.log('\n=== ' + label + ' ===');
  const r = spawnSync(cmd, [].concat(args), { cwd: ROOT, stdio: 'inherit', shell: true });
  return r.status === 0;
}

async function cdpAvailable() {
  try {
    const res = await fetch('http://localhost:9222/json/version', { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch { return false; }
}

const failures = [];

if (!run('静态冒烟 smoke（无 CDP 必跑）', process.execPath, ['scripts/smoke.mjs'])) failures.push('smoke');
if (!run('单元测试 node:test', process.execPath, ['test/*.test.js'])) failures.push('unit');
if (!run('静态审计 audit', process.execPath, ['scripts/audit.js'])) failures.push('audit');
if (!run('供应链静态扫描 supply-chain', process.execPath, ['scripts/supply-chain.mjs'])) failures.push('supply-chain');

const hasCdp = await cdpAvailable();
if (hasCdp) {
  if (!run('CDP 端到端 e2e', process.execPath, ['scripts/e2e.mjs'])) failures.push('e2e');
  if (!run('性能基线 perf', process.execPath, ['scripts/perf.mjs'])) failures.push('perf');
} else {
  console.log('\n=== 附加门禁 ===\nSKIP | CDP 9222 不可达：E2E 与性能基线跳过（非失败）；静态冒烟与单测仍为必跑门禁。');
  // 记录 SKIP 原因与最近一次通过基线：动态发现 artifacts/logs 下最新 round 产物，
  // 不再硬编码某一轮文件名，避免旧轮次基线被误引用。
  const logsDir = path.join(ROOT, 'artifacts', 'logs');
  const latestBaseline = (prefix) => {
    if (!fs.existsSync(logsDir)) return null;
    const re = new RegExp('^' + prefix + '-round(\\d+)\\.json$');
    const files = fs.readdirSync(logsDir)
      .filter((f) => re.test(f))
      .sort((a, b) => Number(a.match(re)[1]) - Number(b.match(re)[1]));
    const last = files[files.length - 1];
    if (!last) return null;
    try { return { file: last, data: JSON.parse(fs.readFileSync(path.join(logsDir, last), 'utf8')) }; }
    catch { return null; }
  };
  const baseline = {};
  for (const prefix of ['cdp', 'perf']) {
    const hit = latestBaseline(prefix);
    if (hit) baseline[prefix] = hit;
  }
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, 'ci-skip.json'), JSON.stringify({
    skipped: true,
    reason: 'CDP 9222 不可达：E2E 与性能基线跳过；必跑门禁为静态冒烟 + 单元测试 + 静态审计',
    at: new Date().toISOString(),
    lastKnownBaseline: baseline
  }, null, 2));
}

console.log('\n=== CI 汇总 ===');
if (failures.length) {
  console.log('失败项: ' + failures.join(', '));
  process.exit(1);
}
console.log('全部必跑门禁通过' + (hasCdp ? '，附加门禁已执行' : '，附加门禁跳过'));
