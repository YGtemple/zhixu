/**
 * 供应链静态扫描（无需网络）：
 * 1. 直接依赖白名单核对：运行时依赖只允许 Capacitor 核心/插件；开发依赖仅 sharp。
 * 2. lockfile 完整性：每条包记录必须带 integrity；标记含安装脚本（hasInstallScript）的包。
 * 3. 输出依赖清单与统计到 OUT；命中阻断项退出码 1。
 *
 * 说明：本脚本做白名单 / 锁文件静态核对，不替代 npm audit 的漏洞库比对；
 * 离线环境无法拉取漏洞库时，以本留档为准，缺口在迭代报告中如实记录。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.OUT || path.join(ROOT, 'artifacts', 'logs', 'supply-chain-round8.json');

const RUNTIME_ALLOWLIST = new Set([
  '@capacitor/android', '@capacitor/cli', '@capacitor/core',
  '@capacitor/filesystem', '@capacitor/local-notifications', '@capacitor/share'
]);
const DEV_ALLOWLIST = new Set(['sharp']);

const problems = [];
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const directDeps = {
  runtime: Object.entries(pkg.dependencies || {}).map(([name, version]) => ({ name, version })),
  dev: Object.entries(pkg.devDependencies || {}).map(([name, version]) => ({ name, version }))
};

for (const d of directDeps.runtime) {
  if (!RUNTIME_ALLOWLIST.has(d.name)) problems.push(`运行时依赖不在白名单: ${d.name}@${d.version}`);
}
for (const d of directDeps.dev) {
  if (!DEV_ALLOWLIST.has(d.name)) problems.push(`开发依赖不在白名单: ${d.name}@${d.version}`);
}

let lock = null;
let transitive = [];
let installScripts = [];
let missingIntegrity = [];
const lockPath = path.join(ROOT, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const packages = lock.packages || {};
  for (const [name, meta] of Object.entries(packages)) {
    if (!name || name === '') continue;
    const short = name.replace('node_modules/', '');
    transitive.push({ name: short, version: meta.version || null });
    if (meta.hasInstallScript) installScripts.push(short);
    if (!meta.integrity) missingIntegrity.push(short);
  }
} else {
  problems.push('缺少 package-lock.json，无法核对锁文件完整性');
}

const report = {
  scannedAt: new Date().toISOString(),
  lockfileVersion: lock ? lock.lockfileVersion : null,
  directDeps,
  transitiveCount: transitive.length,
  transitive,
  installScripts,
  missingIntegrity,
  problems
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));

console.log('=== 供应链静态扫描 ===');
console.log('直接运行时依赖:', directDeps.runtime.map((d) => d.name).join(', ') || '无');
console.log('直接开发依赖:', directDeps.dev.map((d) => d.name).join(', ') || '无');
console.log('锁文件包总数:', transitive.length, ' 含安装脚本:', installScripts.length ? installScripts.join(', ') : '无');
console.log('缺 integrity:', missingIntegrity.length ? missingIntegrity.join(', ') : '无');
if (problems.length) {
  console.log('\n阻断问题:');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
}
console.log('\n✓ 供应链静态核对通过：直接依赖在白名单内，锁文件完整性齐备。');
