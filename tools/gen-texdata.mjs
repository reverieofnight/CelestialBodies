#!/usr/bin/env node
/**
 * 生成 js/textures-data.js：把 assets/ 下的贴图内联成 data URI。
 *
 * 目的：WorkBuddy 内置预览以 file:// 打开 index.html 时，Chrome 把每个
 * file:// 图片视为跨域资源，canvas 2D 的 getImageData 与 WebGL texImage2D
 * 都会抛 SecurityError（错误信息还被浏览器屏蔽成 "Script error."）。
 * data: URI 与页面同源，可绕过该限制；仅在 file:// 预览时按需注入，
 * Wallpaper Engine / http(s) 环境完全不加载这个文件。
 *
 * 用法：node tools/gen-texdata.mjs     （贴图变更后重新生成）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const listBlock = /const TEX_LIST = \[([\s\S]*?)\];/.exec(app);
const extBlock = /const IMG_EXT = \{([^}]*)\}/.exec(app);
if (!listBlock || !extBlock) throw new Error('无法从 js/app.js 解析 TEX_LIST / IMG_EXT');
const names = [...listBlock[1].matchAll(/\['([A-Za-z0-9_]+)'/g)].map((m) => m[1]);
const EXT = Object.fromEntries([...extBlock[1].matchAll(/([A-Za-z0-9_]+):\s*'([A-Za-z0-9_]+)'/g)].map((m) => [m[1], m[2]]));
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

const out = {};
let total = 0;
for (const name of names) {
  const ext = EXT[name] || 'png';
  const fp = path.join(ROOT, 'assets', `${name}.${ext}`);
  if (!fs.existsSync(fp)) throw new Error('缺少贴图: ' + fp);
  const b64 = fs.readFileSync(fp).toString('base64');
  out[name] = `data:${MIME[ext]};base64,${b64}`;
  total += b64.length;
}
const dest = path.join(ROOT, 'js/textures-data.js');
fs.writeFileSync(dest,
  '/* 自动生成，勿手改。由 tools/gen-texdata.mjs 从 assets/ 生成；仅 file:// 预览按需加载。 */\n' +
  'window.__CEL_TEX_DATA__ = ' + JSON.stringify(out) + ';\n');
console.log(`gen-texdata: ${names.length} 张贴图 -> js/textures-data.js  ${(total / 1024 / 1024).toFixed(2)} MiB base64`);
