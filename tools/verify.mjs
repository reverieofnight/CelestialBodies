#!/usr/bin/env node
/**
 * 参数化无头回归脚本（零依赖，Node 22+）
 *
 *   node tools/verify.mjs                        默认跑 view=1,2,3,4 + flareextras 开关差分
 *   node tools/verify.mjs --view 2,3 --prop showfps=true
 *   node tools/verify.mjs --diff lensflare --wait 3000
 *   node tools/verify.mjs --shots --out .verify-shots   额外存参考截图
 *
 * 自启动静态服务器 + headless Chrome(CDP)，结束时全部清理。
 * 断言只回传数字（GL 错误数 / fatal / 亮度 / 非黑比例 / 差分像素数），
 * 帧缓冲在页面内按需抓取并比较，不落盘、不进上下文。
 *
 * 关键约束见 docs/ORIGINAL_NOTES.md §7：headless 表面截图会返回过期帧，
 * 必须 hook drawElements 并在绘制调用内同步 readPixels。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 参数 ---------------- */
const opt = {
  views: [1, 2, 3, 4], props: {}, diff: 'flareextras', wait: 3500, tap: true,
  shots: false, out: null, w: 1600, h: 900, chrome: null, port: 0, httpPort: 0,
};
const USAGE = `Usage: node tools/verify.mjs [--view 1,2,3,4] [--prop key=value]... [--diff key|--no-diff]
       [--no-tap] [--wait ms] [--shots --out DIR] [--size WxH] [--chrome PATH] [--port N] [--http N]`;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], next = () => argv[++i];
  if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
  else if (a === '--view') opt.views = next().split(',').map(Number).filter(Boolean);
  else if (a === '--prop') { const [k, v] = next().split('='); opt.props[k] = v; }
  else if (a === '--diff') opt.diff = next();
  else if (a === '--no-diff') opt.diff = null;
  else if (a === '--no-tap') opt.tap = false;
  else if (a === '--wait') opt.wait = Number(next());
  else if (a === '--shots') opt.shots = true;
  else if (a === '--out') opt.out = next();
  else if (a === '--chrome') opt.chrome = next();
  else if (a === '--port') opt.port = Number(next());
  else if (a === '--http') opt.httpPort = Number(next());
  else if (a === '--size') { const [w, h] = next().split('x').map(Number); opt.w = w; opt.h = h; }
  else throw new Error('unknown option: ' + a);
}
/* ---------------- 静态服务器 ---------------- */
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };
async function startServer(port) {
  const srv = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    if (p === '/') p = '/index.html';
    const fp = path.resolve(ROOT, '.' + p);
    if (!fp.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    fs.readFile(fp, (e, buf) => {
      if (e) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  await new Promise((r, j) => { srv.once('error', j); srv.listen(port, '127.0.0.1', r); });
  return { srv, port: srv.address().port };
}
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
function findChrome() {
  const list = [opt.chrome, process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  for (const p of list) if (fs.existsSync(p)) return p;
  throw new Error('Chrome not found, pass --chrome PATH');
}

/* ---------------- CDP ---------------- */
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id); }
    };
  }
  send(method, params = {}) {
    return new Promise((res) => {
      const i = ++this.id; this.pending.set(i, res);
      this.ws.send(JSON.stringify({ id: i, method, params }));
    });
  }
  async eval(expression, awaitPromise = false) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.result && r.result.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.result.exceptionDetails));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
}

/* ---------------- 注入到页面的 hook ---------------- */
const HOOK = `
window.__v = { err: [], frames: 0, capN: 0, rafN: 0, want: false, pixels: null, saved: null, w: 0, h: 0 };
(function () {
  // 包装原生 rAF：在 app 的 frame 跑完 render 后、合成发生前同步 readPixels。
  // 必须在原生 rAF 回调内读：定时器回调不在合成周期里，会读到白色/过期缓冲；
  // 延迟到下一 task 再读也会全黑（preserveDrawingBuffer=false）。
  // 切勿包装所有 GL 方法并逐次 getError()：那是同步 GPU 栅栏，会把渲染拖到停摆。
  const oraf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function (cb) {
    return oraf(function (t) {
      window.__v.rafN++;
      const r = cb(t);
      if (window.__v.want) {
        const c = document.querySelector('#gl');
        const g = c && c.getContext('webgl2');
        if (g) {
          const w = g.drawingBufferWidth, h = g.drawingBufferHeight;
          const px = new Uint8Array(w * h * 4);
          g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
          window.__v.pixels = px; window.__v.w = w; window.__v.h = h;
          window.__v.frames++; window.__v.capN++; window.__v.want = false;
        }
      }
      return r;
    });
  };
})();
// GL 错误标志会保留到被读取为止，用例末查一次即可，开销可忽略
window.__vGlCheck = function () {
  const c = document.querySelector('#gl');
  const g = c && c.getContext('webgl2');
  if (!g) return [-1];
  let e = g.getError();
  while (e && window.__v.err.length < 40) { window.__v.err.push({ e: e }); e = g.getError(); }
  return window.__v.err;
};
window.__vCap = function () { window.__v.want = true; };
window.__vStat = function () {
  const p = window.__v.pixels; if (!p) return null;
  const n = p.length / 4; let nb = 0, s = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < p.length; i += 4) {
    const l = (p[i] + p[i + 1] + p[i + 2]) / 3;
    s += l; if (l > 8) nb++; r += p[i]; g += p[i + 1]; b += p[i + 2];
  }
  return { n: n, nonBlack: +(nb / n).toFixed(4), avgL: +(s / n).toFixed(2),
           rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)], w: window.__v.w, h: window.__v.h };
};
window.__vPng = function () {
  const p = window.__v.pixels, w = window.__v.w, h = window.__v.h;
  if (!p || !w) return null;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((h - 1 - y) * w + x) * 4, d = (y * w + x) * 4;
    im.data[d] = p[s]; im.data[d+1] = p[s+1]; im.data[d+2] = p[s+2]; im.data[d+3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return cv.toDataURL('image/png').split(',')[1];
};
window.__vSave = function () { window.__v.saved = window.__v.pixels; return !!window.__v.saved; };
window.__vDiff = function () {
  const a = window.__v.saved, b = window.__v.pixels;
  if (!a || !b || a.length !== b.length) return -1;
  let d = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i+1] - b[i+1]) + Math.abs(a[i+2] - b[i+2]) > 24) d++;
  }
  return d;
};
window.__vErr = function () { return window.__v.err; };
window.__vResetErr = function () { window.__v.err.length = 0; };
`;

/* ---------------- 主流程 ---------------- */
let chrome = null, srv = null, profile = null, cdp = null;
const results = [];
const t0 = Date.now();
function pass(name, detail) { results.push({ ok: true, name }); console.log('PASS  ' + name + '  ' + detail); }
function fail(name, detail) { results.push({ ok: false, name }); console.log('FAIL  ' + name + '  ' + detail); }

async function waitFrame(cdp, from) {
  for (let i = 0; i < 100; i++) {
    const n = await cdp.eval('window.__v.frames');
    if (n > from) return n;
    await sleep(100);
  }
  const dbg = await cdp.eval('JSON.stringify({rafN:window.__v.rafN,frames:window.__v.frames,want:window.__v.want,capN:window.__v.capN,paused:(window.wallpaperPropertyListener&&window.wallpaperPropertyListener.setPaused?0:1)})');
  throw new Error('timeout waiting for captured frame ' + dbg);
}
async function waitReady(cdp) {
  for (let i = 0; i < 120; i++) {
    if (await cdp.eval("document.querySelector('#loading').classList.contains('done')")) return;
    await sleep(100);
  }
}
// 出生动画（star.eventState 1→0）期间画面会全白过曝，等它结束再抓帧才可信
async function waitSunReady(cdp) {
  for (let i = 0; i < 40; i++) {
    if ((await cdp.eval('window.celestialViewInfo && window.celestialViewInfo.sunEvent')) === 0) { await sleep(250); return; }
    await sleep(150);
  }
}
async function grab(cdp) {
  const from = await cdp.eval('window.__v.frames');
  await cdp.eval('window.__vCap()');
  await waitFrame(cdp, from);
  return await cdp.eval('JSON.stringify(window.__vStat())');
}
async function setProp(cdp, key, value) {
  let v;
  if (value === 'true' || value === true) v = 'true';
  else if (value === 'false' || value === false) v = 'false';
  else if (value !== '' && Number.isFinite(Number(value))) v = String(Number(value));
  else v = JSON.stringify(String(value));
  await cdp.eval(`window.wallpaperPropertyListener.applyUserProperties({${JSON.stringify(key)}:{value:${v}}})`);
}

try {
  const httpSrv = await startServer(opt.httpPort);
  srv = httpSrv.srv;
  const port = opt.port || await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cbverify-'));
  chrome = spawn(findChrome(), [
    '--headless=new', '--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
    `--remote-debugging-port=${port}`, `--window-size=${opt.w},${opt.h}`, `--user-data-dir=${profile}`,
    '--disable-gpu-sandbox',
    // headless 会在数秒后节流/停掉 rAF；以下参数保证渲染循环持续
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    'about:blank',
  ], { stdio: 'ignore' });

  let list = null;
  for (let i = 0; i < 80; i++) {
    try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.length) break; } catch {}
    await sleep(100);
  }
  if (!list || !list.length) throw new Error('CDP not ready');
  const page = list.find((t) => t.type === 'page') || list[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  cdp = new CDP(ws);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: opt.w, height: opt.h, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Emulation.setIdleOverride', { isUserActive: true, isScreenUnlocked: true });
  // headless 会因"页面无焦点/后台"停止发 rAF（实测约 34 帧后停），以下两项保证循环持续
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await cdp.send('Page.bringToFront');
  // 持续请求合成帧，阻止 headless 在约 34 帧后停止发 rAF
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 20, everyNthFrame: 1 });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
  const base = `http://127.0.0.1:${httpSrv.port}/index.html`;
  console.log(`[verify] root=${ROOT}  server=${httpSrv.port}  cdp=${port}  chrome=${chrome.pid}`);

  // 首次导航到空白页清 localStorage（避免历史面板配置污染回归）
  await cdp.send('Page.navigate', { url: base + '?blank=1' });
  await sleep(600);
  await cdp.eval('localStorage.clear()');

  if (opt.shots && opt.out) fs.mkdirSync(opt.out, { recursive: true });
  const diffView = opt.diff ? (opt.views.includes(2) ? 2 : opt.views[0]) : null;

  for (const view of opt.views) {
    await cdp.send('Page.navigate', { url: `${base}?view=${view}` });
    await waitReady(cdp);
    // 固定视角，避免 10s 自动轮换干扰断言与 A/B 差分
    await cdp.eval("window.wallpaperPropertyListener.applyUserProperties({autoviews:{value:false}})");
    await sleep(opt.wait);
    await waitSunReady(cdp);
    for (const [k, v] of Object.entries(opt.props)) await setProp(cdp, k, v);
    if (Object.keys(opt.props).length) await sleep(600);
    const fatal = await cdp.eval("document.querySelector('#fatal').hidden ? null : document.querySelector('#fatal').textContent");
    const done = await cdp.eval("document.querySelector('#loading').classList.contains('done')");
    await cdp.eval('window.__vGlCheck()');
    const errs = await cdp.eval('window.__v.err');
    const statRaw = await grab(cdp);
    const s = statRaw ? JSON.parse(statRaw) : null;
    const detail = `glErr=${errs.length} fatal=${fatal || '-'} loading=${done} ` +
      (s ? `nonBlack=${s.nonBlack} avgL=${s.avgL} rgb=${s.rgb.join('/')} ${s.w}x${s.h}` : 'frame=null');
    // avgL 上界用于排除"初始化未稳的全白过曝帧"（实测约 255），下界排除黑屏
    const ok = !fatal && done && errs.length === 0 && s && s.nonBlack > 0.05 && s.avgL > 2 && s.avgL < 235;
    (ok ? pass : fail)(`view=${view}`, detail);
    if (errs.length) console.log('       errors: ' + JSON.stringify(errs.slice(0, 6)));
    if (opt.shots && opt.out) {
      // 用页面内帧缓冲导出，避免 headless 表面截图返回过期合成帧（见 ORIGINAL_NOTES §7.1）
      const png = await cdp.eval('window.__vPng()');
      if (png) fs.writeFileSync(path.join(opt.out, `view${view}.png`), Buffer.from(png, 'base64'));
    }
  }

  // 开关差分：单独导航以重置 headless 的 rAF 帧预算（约 34 帧），
  // 然后快速连续抓帧，不做长时间 sleep（每次 grab 本身就会等一帧重绘）。
  if (opt.diff) {
    const key = opt.diff;
    await cdp.send('Page.navigate', { url: `${base}?view=${diffView}` });
    await waitReady(cdp);
    await cdp.eval("window.wallpaperPropertyListener.applyUserProperties({autoviews:{value:false}})");
    await sleep(800);
    await waitSunReady(cdp);
    await cdp.eval('window.__vResetErr()');
    const a = await grab(cdp);
    await cdp.eval('window.__vSave()');
    await setProp(cdp, key, false);
    const b = await grab(cdp);
    const d1 = await cdp.eval('window.__vDiff()');
    await setProp(cdp, key, true);
    await grab(cdp);
    const d2 = await cdp.eval('window.__vDiff()');
    const st = a ? JSON.parse(a) : null;
    const n = st ? st.n : 1;
    await cdp.eval('window.__vGlCheck()');
    const diffErrs = await cdp.eval('window.__v.err');
    const detail = `offDiff=${d1} (${(d1/n*100).toFixed(2)}%) backDiff=${d2} (${(d2/n*100).toFixed(2)}%) glErr=${diffErrs.length}`;
    (d1 > n * 0.002 && diffErrs.length === 0 ? pass : fail)(`diff ${key} on/off`, detail);
    if (!a || !b) console.log('       warning: frame capture failed for diff');
  }

  // 点击序列断言：原版 cameraView 码空间 [-8..-1] + [0..planets.length-1] 上 ±1 循环，
  // 半屏点击应依次浏览 8 个全局视角与每颗行星随行（--no-tap 可关闭）
  if (opt.tap) {
    await cdp.eval("window.wallpaperPropertyListener.applyUserProperties({autoviews:{value:false}})");
    await waitSunReady(cdp);
    const r = await cdp.eval(`(async () => {
      const info = window.celestialViewInfo;
      const tap = (x, y) => {
        const c = document.querySelector('canvas');
        const o = { pointerId: 1, pointerType: 'mouse', button: 0, bubbles: true, clientX: x, clientY: y };
        c.dispatchEvent(new PointerEvent('pointerdown', o));
        c.dispatchEvent(new PointerEvent('pointerup', o));
      };
      const n = info.codeCount, planets = info.planetViews, start = info.code;
      const comet = !!document.querySelector('[data-key="comet"]') && document.querySelector('[data-key="comet"]').checked;
      const seq = [], back = [];
      for (let k = 0; k < n + 1; k++) { tap(${Math.floor(opt.w * 0.9)}, ${Math.floor(opt.h * 0.88)}); await new Promise((r) => setTimeout(r, 60)); seq.push(info.code); }
      for (let k = 0; k < 3; k++) { tap(${Math.floor(opt.w * 0.1)}, ${Math.floor(opt.h * 0.88)}); await new Promise((r) => setTimeout(r, 60)); back.push(info.code); }
      return JSON.stringify({ n, planets, start, comet, seq, back });
    })()`, true);
    const t = JSON.parse(r || '{}');
    const step = (c, d) => {
      let x = c + d;
      if (x > t.planets - 1) x = -8;
      if (x < -8) x = t.planets - 1;
      if (x === -8 && !t.comet) x += d; // disabledView(-8)：彗星关闭时跳过
      return x;
    };
    let cur = t.start, ok = true;
    for (const c of (t.seq || [])) { if (c !== step(cur, 1)) ok = false; cur = c; }
    for (const c of (t.back || [])) { if (c !== step(cur, -1)) ok = false; cur = c; }
    const want = t.planets + (t.comet ? 8 : 7);
    (t.n === want && (t.seq || []).length === t.n + 1 && ok ? pass : fail)(
      'tap sequence', `codes=${t.n}/${want} planets=${t.planets} start=${t.start} forward=${(t.seq || []).join(',')} back=${(t.back || []).join(',')}`);
  }
} catch (e) {
  fail('harness', e.message);
} finally {
  try { if (cdp) await cdp.send('Page.stopScreencast'); } catch {}
  try { if (cdp) cdp.ws.close(); } catch {}
  try { if (chrome) chrome.kill('SIGKILL'); } catch {}
  try { if (srv) srv.close(); } catch {}
  await sleep(300);
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  const ok = results.filter((r) => r.ok).length;
  console.log(`SUMMARY  ${ok}/${results.length} passed  |  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(ok === results.length ? 0 : 1);
}
