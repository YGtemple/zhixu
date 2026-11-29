/**
 * 从 web/assets/icon.svg 生成 PWA PNG 图标：
 *  - icon-192.png / icon-512.png：any 用途，按原 SVG 等比栅格化；
 *  - icon-maskable-192.png / icon-maskable-512.png：满幅深色背景，前景缩进安全区（62%）。
 * 依赖 sharp：优先工程内 devDependencies（npm install 后即可复现）；
 * 离线 / 未安装时回退全局预装 sharp（/opt/vm/preinstall/npm-global）。
 * 用法：npm run gen-icons  或  node scripts/gen-icons.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let sharp;
try {
  sharp = require('sharp');
} catch {
  sharp = require('/opt/vm/preinstall/npm-global/lib/node_modules/sharp');
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'web', 'assets');
const svg = fs.readFileSync(path.join(ASSETS, 'icon.svg'));

async function anyIcon(size) {
  await sharp(svg).resize(size, size, { fit: 'contain', background: '#0F1222' })
    .png().toFile(path.join(ASSETS, `icon-${size}.png`));
}

async function maskableIcon(size) {
  const fg = Math.round(size * 0.62);
  const mark = await sharp(svg).resize(fg, fg, { fit: 'contain', background: { r: 15, g: 18, b: 34, alpha: 0 } }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: '#0F1222' } })
    .composite([{ input: mark, gravity: 'center' }])
    .png().toFile(path.join(ASSETS, `icon-maskable-${size}.png`));
}

await anyIcon(192);
await anyIcon(512);
await maskableIcon(192);
await maskableIcon(512);
console.log('图标已生成：icon-192/512.png、icon-maskable-192/512.png');
