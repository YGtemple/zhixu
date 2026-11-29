/**
 * 静态冒烟门禁（不依赖 CDP / 浏览器，任何环境必跑）。
 *
 * 用途：在无浏览器/无设备的 CI 环境下，仍执行一组可静态判定的最小断言，
 * 与 CDP 可达时的 E2E/性能门禁口径一致：必跑项失败即退出 1，不因为跳过节检而放行。
 *
 * 断言：
 *  1. PWA 外壳必需文件存在（index.html / manifest / sw.js / 图标）。
 *  2. manifest 可解析，含 192/512 any 与 maskable 图标。
 *  3. index.html 引用的 manifest、模块脚本、SW 路径都能落到真实文件。
 *  4. web/js 下每个 JS 文件通过 Node 语法检查（ESM）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');

const failures = [];
function check(name, ok, detail = '') {
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : ''));
  if (!ok) failures.push(name);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

// 1. 必需文件
const required = ['index.html', 'manifest.webmanifest', 'sw.js', 'assets/icon.svg',
  'assets/icon-192.png', 'assets/icon-512.png', 'assets/icon-maskable-192.png', 'assets/icon-maskable-512.png'];
for (const rel of required) {
  check('必需文件存在: ' + rel, fs.existsSync(path.join(WEB, rel)));
}

// 2. manifest 校验
let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(WEB, 'manifest.webmanifest'), 'utf8'));
} catch (e) { check('manifest 可解析', false, e.message); }
if (manifest) {
  const sizes = (manifest.icons || []).map((i) => i.sizes);
  check('manifest 含 192 图标', sizes.includes('192x192'), JSON.stringify(sizes));
  check('manifest 含 512 图标', sizes.includes('512x512'), JSON.stringify(sizes));
  check('manifest 含 maskable 图标', (manifest.icons || []).some((i) => (i.purpose || '').includes('maskable')));
}

// 3. index.html 引用落地
const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const manifestRef = html.match(/<link rel="manifest" href="([^"]+)"/);
check('index.html 引用 manifest', !!manifestRef);
if (manifestRef) {
  const p = path.join(WEB, manifestRef[1].replace(/^\.\//, ''));
  check('manifest 引用文件存在', fs.existsSync(p), manifestRef[1]);
}
const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
check('index.html 至少一个模块脚本', scripts.length >= 1, scripts.join(','));
for (const src of scripts) {
  const p = path.join(WEB, src.replace(/^\.\//, ''));
  check('模块脚本存在: ' + src, fs.existsSync(p));
}
const appJs = fs.readFileSync(path.join(WEB, 'js', 'app.js'), 'utf8');
check('应用注册 Service Worker', /navigator\.serviceWorker\.register/.test(appJs));

// 4. JS 语法检查
const jsFiles = walk(path.join(WEB, 'js')).filter((f) => f.endsWith('.js'));
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  check('语法检查: ' + path.relative(WEB, f), r.status === 0, r.stderr?.trim().slice(0, 120) || '');
}

console.log('\n=== 冒烟汇总 ===');
if (failures.length) {
  console.log('失败项: ' + failures.join(', '));
  process.exit(1);
}
console.log('静态冒烟全部通过（' + jsFiles.length + ' 个 JS 文件）');
