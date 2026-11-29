/**
 * 静态审计（无需浏览器、无需网络）：
 * 1. 产物清单与体积；2. 硬编码密钥/凭据扫描；3. ES 模块引用解析；
 * 4. HTML 本地资源引用存在性；5. 离线优先：不引用外部 CDN 脚本/样式。
 * 退出码：0 全部通过；1 存在阻断问题。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');

const problems = [];
const warnings = [];

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/* 1. 体积清单 */
const files = walk(WEB);
let totalBytes = 0;
const inventory = [];
for (const f of files) {
  const bytes = fs.statSync(f).size;
  totalBytes += bytes;
  inventory.push({ file: path.relative(WEB, f), bytes });
}
inventory.sort((a, b) => b.bytes - a.bytes);

/* 2. 密钥扫描 */
const SECRET_PATTERNS = [
  { re: /sk-[A-Za-z0-9]{16,}/g, name: 'OpenAI 风格密钥' },
  { re: /Bearer\s+[A-Za-z0-9._-]{20,}/g, name: '硬编码 Bearer 凭据' },
  { re: /(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9._-]{12,}["']/gi, name: '内联凭据赋值' },
  { re: /-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----/g, name: '私钥块' }
];
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  for (const { re, name } of SECRET_PATTERNS) {
    const m = text.match(re);
    if (m) problems.push(`${path.relative(ROOT, f)} 命中 ${name}: ${m[0].slice(0, 24)}…`);
  }
}

/* 3. ES 模块引用解析 */
const importRe = /(?:import|export)\s+(?:[^'"]+from\s+)?['"](\.[^'"]+)['"]/g;
for (const f of files.filter((x) => x.endsWith('.js'))) {
  const text = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = importRe.exec(text))) {
    const spec = m[1];
    const resolved = path.resolve(path.dirname(f), spec);
    if (!fs.existsSync(resolved)) {
      problems.push(`${path.relative(ROOT, f)} 引用模块不存在: ${spec}`);
    }
  }
}

/* 4. HTML 本地资源引用 */
const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const refRe = /(?:src|href)="([^"]+)"/g;
let rm;
while ((rm = refRe.exec(html))) {
  const ref = rm[1];
  if (ref.startsWith('http') || ref.startsWith('#') || ref.startsWith('mailto:')) continue;
  const local = path.join(WEB, ref.replace(/^\.\//, ''));
  if (!fs.existsSync(local)) problems.push(`index.html 引用缺失资源: ${ref}`);
}

/* 5. 离线优先：不得依赖外部 CDN */
const cdnRe = /<script[^>]+src="https?:|<link[^>]+href="https?:/g;
if (cdnRe.test(html)) problems.push('index.html 引用了外部 CDN 资源，违背离线优先');

/* 6. 基本结构检查 */
for (const required of ['index.html', 'manifest.webmanifest', 'sw.js', 'js/app.js']) {
  if (!fs.existsSync(path.join(WEB, required))) problems.push('缺少关键文件: ' + required);
}

/* 输出 */
console.log('=== 智序 Web 静态审计 ===');
console.log('文件数:', files.length, ' 总体积:', (totalBytes / 1024).toFixed(1) + ' KB');
console.log('\n体积排行:');
for (const item of inventory.slice(0, 12)) {
  console.log('  ' + item.bytes.toString().padStart(8) + ' B  ' + item.file);
}
console.log('\n警告: ' + (warnings.length ? warnings.join('\n  ') : '无'));
if (problems.length) {
  console.log('\n阻断问题:');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
}
console.log('\n✓ 审计通过：无硬编码密钥，模块与资源引用完整，无外部 CDN 依赖。');
