/* 天体 · Celestial Bodies —— 对照原版 min3d 渲染管线与 CelestialController 重写的 WebGL2 壁纸 */
(function () {
  'use strict';

  const { STAR_COLORS, CLOUD_COLORS, buildSystem, speeds, sunTones, interpIntColor } = SOLAR;
  const V = V3, M = M4, U = window.U;
  const D2R = Math.PI / 180, TWO_PI = Math.PI * 2;

  /* =========================================================
   * 1. 配置与 DOM
   * ======================================================= */
  const DEFAULTS = {
    starColor: '0', starSize: 1.0, orbitalSpeed: 1.0, spinSpeed: 1.0, systemScale: 1.0, randomSystem: false,
    starDetail: true, flares: true, clouds: true, asteroids: true, comet: true, orbitRings: true, ringShadow: true,
    stars: true, nebula: true, lensFlare: true, flareExtras: true,
    autoViews: true, tapSupernova: true, dragRotate: true, wander: true,
    viewInterval: 10, transitionTime: 1.0,
    musicSource: 'off', vizPulse: true, vizWave: true,
    showGear: true, showFps: false, fpsLimit: 'auto',
  };
  const STORE_KEY = 'celestial-webgl-settings-v2';
  let config = Object.assign({}, DEFAULTS);
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    for (const k in DEFAULTS) if (k in saved) config[k] = saved[k];
  } catch (e) { /* 忽略损坏配置 */ }
  config.musicSource = 'off';
  let saveTimer = 0;
  function saveConfig() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign({}, config, { musicSource: 'off' }))); } catch (e) { /* 忽略 */ }
    }, 250);
  }

  /* ---- 帧率限制：接收 Wallpaper Engine「设置 → 性能 → FPS」 ----
   * WE 不会替网页壁纸限帧，只通过 applyGeneralProperties 传 properties.fps，
   * 需自行用 requestAnimationFrame + 时间阈值节流（官方 FPS Limiter 方案）。
   * 未收到 WE 设置时，WE 宿主下用官方建议的安全值 30；普通浏览器预览不限。 */
  let weGeneralFps = 30;
  let fpsLastT = 0, fpsThreshold = 0;
  function effectiveFpsLimit() {
    if (config.fpsLimit === 'auto') return WE.active ? U.clamp(weGeneralFps, 2, 240) : 0;
    const n = Number(config.fpsLimit);
    return n > 0 ? U.clamp(n, 2, 240) : 0;
  }
  function onFpsLimitChanged() { fpsLastT = 0; fpsThreshold = 0; }
  // 只读调试信息：可在 WE 开发者工具/探针中查看当前生效上限与节流统计
  let lastRenderedFps = 0, fpsRafCount = 0, fpsFrameCount = 0;
  window.celestialFpsInfo = {
    get limit() { return effectiveFpsLimit(); },
    get weFps() { return weGeneralFps; },
    get rendered() { return lastRenderedFps; },
    get raf() { return fpsRafCount; },
    get frames() { return fpsFrameCount; },
  };

  const $ = (s) => document.querySelector(s);
  const canvas = $('#gl');
  const elHint = $('#hint'), elGear = $('#gear'), elPanel = $('#panel'), elClose = $('#close');
  const elPanelBody = $('#panelBody'), elPanelBar = $('#panelBar'), elPanelThumb = $('#panelThumb');
  const elLoading = $('#loading'), elFatal = $('#fatal'), elToast = $('#toast'), elStats = $('#stats');
  const elFps = $('#fps'), elFpsVal = $('#fpsVal'), elFpsMs = $('#fpsMs'), elFpsLow = $('#fpsLow'), elFpsFoot = $('#fpsFoot'), elFpsGraph = $('#fpsGraph');
  const elRandom = $('#btnRandom'), elReset = $('#btnReset');
  const elMusic = $('#musicSource'), elFile = $('#audioFile'), elMusicNote = $('#musicNote');

  function toast(msg, ms) {
    elToast.textContent = msg;
    elToast.hidden = false;
    requestAnimationFrame(() => elToast.classList.add('show'));
    clearTimeout(toast._t);
    toast._t = setTimeout(() => {
      elToast.classList.remove('show');
      setTimeout(() => { elToast.hidden = true; }, 320);
    }, ms || 2200);
  }

  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance' });
  if (!gl) {
    elLoading.classList.add('done');
    elFatal.hidden = false;
    elFatal.innerHTML = '当前浏览器不支持 WebGL2，无法运行这个壁纸。<br>请使用新版 Chrome / Edge / Firefox / Safari 打开。';
    return;
  }
  const prog = GLU.program(gl, SH.HEADER + SH.V_MAIN, SH.HEADER + SH.F_MAIN, 'main');
  gl.useProgram(prog.prog);
  gl.uniform1i(prog.u.uTex, 0);
  gl.uniform1i(prog.u.uTex0, 0);
  gl.uniform1i(prog.u.uTex1, 1);
  gl.uniform1i(prog.u.uTex2, 2);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.clearColor(0, 0, 0, 1);

  /* =========================================================
   * 2. 纹理：严格按原版 loadTextures 的 mipmap 标志
   * ======================================================= */
  const TEX_LIST = [
    ['lensflares', 1], ['space', 1], ['space_mask', 1], ['asteroidbelt', 1],
    ['sun', 1], ['sun_shine', 1], ['sun_corona', 1],
    ['clouds', 1], ['clouds_heavy', 1],
    ['mercury', 1], ['venus', 1], ['earth', 1], ['earthlights', 1], ['moon', 1],
    ['mars', 1], ['jupiter', 1], ['saturn', 1], ['uranus', 1], ['neptune', 1], ['pluto', 1],
    ['particles', 0], ['atmosphere', 0], ['cloudmask', 0], ['ringshadow', 0],
    ['ringtexture', 0], ['saturn_ring', 0], ['uranus_ring', 0],
    ['nebula', 0], ['nebula2', 0], ['nebula3', 0],
  ];
  const T = {};
  const IMG_EXT = { earth: 'jpg', earthlights: 'jpg', mercury: 'jpg', venus: 'jpg', moon: 'jpg', mars: 'jpg', jupiter: 'jpg', saturn: 'jpg', uranus: 'jpg', neptune: 'jpg', pluto: 'jpg' };

  /* 部分预览宿主把页面放在 opaque origin（file://、srcdoc iframe、sandbox 等），
   * 此时 assets 图片是跨域数据，getImageData / texImage2D 会抛 SecurityError。
   * index.html 已同步引入 js/textures-data.js；这里再做一次动态注入兜底，
   * 兜底仅在宿主确实没加载该脚本时才发生。不能按 location.protocol 判断：
   * WorkBuddy 内置预览是 http://127.0.0.1:... 但页面仍是 opaque origin。 */
  let texDataPromise = 0;
  function ensureTexData() {
    if (window.__CEL_TEX_DATA__) return Promise.resolve(window.__CEL_TEX_DATA__);
    if (!texDataPromise) texDataPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'js/textures-data.js';
      s.onload = () => resolve(window.__CEL_TEX_DATA__ || null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
    return texDataPromise;
  }
  // 供 js/gl.js 在遇到跨域 SecurityError 时按贴图名取同源 data URI（共享同一注入 promise）
  window.__CEL_TEX_FALLBACK__ = async (name) => {
    const d = await ensureTexData();
    return (d && d[name]) || null;
  };
  async function loadAllTextures() {
    const data = await ensureTexData();
    await Promise.all(TEX_LIST.map(([name, mip]) =>
      GLU.loadImage(gl, (data && data[name]) || 'assets/' + name + '.' + (IMG_EXT[name] || 'png'), mip)
        .then((tex) => { T[name] = tex; })
    ));
  }

  /* =========================================================
   * 3. min3d 等价的场景图与渲染器
   * ======================================================= */
  function texEnv(pairs) {
    const e = { rgbOp: 0, rgbS0: 0, rgbS1: 1, rgbO0: 0, rgbO1: 0, aOp: 0, aS0: 0, aS1: 1 };
    const opMap = { 8448: 0, 260: 1, 7681: 2, 34023: 3 };
    const srcMap = { 34168: 0, 5890: 1, 34167: 2, 34166: 3 };
    const opndMap = { 768: 0, 769: 0, 770: 1, 771: 1 };
    for (const [pname, param] of pairs || []) {
      if (pname === 8704) {
        if (param === 34160) { /* COMBINE */ }
        else if (param === 8448 || param === 7681) { e.rgbOp = 0; e.rgbS0 = 0; e.rgbS1 = 1; e.aOp = 0; e.aS0 = 0; e.aS1 = 1; }
        else if (param === 260) { e.rgbOp = 1; e.rgbS0 = 0; e.rgbS1 = 1; e.aOp = 1; e.aS0 = 0; e.aS1 = 1; }
      } else if (pname === 34161 && opMap[param] !== undefined) e.rgbOp = opMap[param];
      else if (pname === 34162 && opMap[param] !== undefined) e.aOp = opMap[param];
      else if (pname === 34176 && srcMap[param] !== undefined) e.rgbS0 = srcMap[param];
      else if (pname === 34177 && srcMap[param] !== undefined) e.rgbS1 = srcMap[param];
      else if (pname === 34184 && srcMap[param] !== undefined) e.aS0 = srcMap[param];
      else if (pname === 34185 && srcMap[param] !== undefined) e.aS1 = srcMap[param];
      else if (pname === 34192 && opndMap[param] !== undefined) e.rgbO0 = opndMap[param];
      else if (pname === 34193 && opndMap[param] !== undefined) e.rgbO1 = opndMap[param];
    }
    return e;
  }
  function texVo(id, opts) {
    return Object.assign({
      id, visible: true, hasTransforms: false,
      scaleU: 1, scaleV: 1, offsetU: 0, offsetV: 0, rotation: 0,
      repeatU: true, repeatV: true, centered: false, env: texEnv(),
    }, opts || {});
  }

  function Obj(mesh, opts) {
    this.mesh = mesh || null;
    this.pos = [0, 0, 0];
    this.rot = [0, 0, 0];         // 度，与原版 rotation 一致
    this.scale = [1, 1, 1];
    this.children = [];
    this.parent = null;
    this.visible = true;
    this.inFrustum = true;
    this.color = [1, 1, 1, 1];    // defaultColor
    this.textures = [];
    this.blend = [770, 771];      // SRC_ALPHA, ONE_MINUS_SRC_ALPHA
    this.depthTest = true;
    this.writeDepth = true;
    this.ignoreDepth = false;
    this.doubleSided = false;
    this.flipped = false;
    this.faceCamera = false;
    this.normalsEnabled = true;
    this.normalScale = 1;         // 原版行星本体法线被缩放到 0.25
    this.hasNormals = !!mesh;
    this.hasVertexColors = !!mesh;
    this.vertexColorsEnabled = true;
    this.colorMaterialEnabled = false;
    this.ignoreTextures = false;
    this.texturesEnabled = true;
    this.justContainer = false;
    this.frustumCull = true;
    this.boundingRadius = 0;
    this.totallyDrawSelf = false;
    this.drawSelf = null;
    Object.assign(this, opts || {});
  }
  Obj.prototype.add = function (child) { child.parent = this; this.children.push(child); return child; };
  Obj.prototype.clear = function () { this.children.length = 0; };
  Obj.prototype.worldPos = function () {
    let x = this.pos[0], y = this.pos[1], z = this.pos[2], p = this.parent;
    while (p) { x += p.pos[0]; y += p.pos[1]; z += p.pos[2]; p = p.parent; }
    return [x, y, z];
  };

  const scene = new Obj(null);
  const cam = { pos: [0, 0, 0], target: [0, 0, 0], up: [0, 1, 0] };
  const camBasis = { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1], faceVec: [0, 0, 0] };
  let viewMat = M.identity(), projMat = M.identity(), vpMat = M.identity();
  let frustumPlanes = null;
  let sunDiff = [1, 1, 1], sunEventState = 0, sunAging = 0;
  const blueFill = [0x33 / 255, 0x7A / 255, 1.0];
  const ATTEN = 1 / 0.15;
  const identity = M.identity();

  function localMatrix(o) {
    if (!o.faceCamera) {
      return M.trs(o.pos, o.rot[0] * D2R, o.rot[1] * D2R, o.rot[2] * D2R, o.scale[0], o.scale[1], o.scale[2]);
    }
    const b = camBasis;
    const cr = Math.cos(o.rot[2] * D2R), sr = Math.sin(o.rot[2] * D2R);
    const m = M.identity();
    const sx = o.scale[0], sy = o.scale[1], sz = o.scale[2];
    for (let r = 0; r < 3; r++) {
      m[r] = (b.right[r] * cr + b.up[r] * sr) * sx;
      m[4 + r] = (-b.right[r] * sr + b.up[r] * cr) * sy;
      m[8 + r] = b.back[r] * sz;
    }
    m[12] = o.pos[0]; m[13] = o.pos[1]; m[14] = o.pos[2];
    return m;
  }

  function updateFrustumPlanes() {
    const m = vpMat;
    const planes = [
      [m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]],
      [m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]],
      [m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]],
      [m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]],
      [m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]],
      [m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]],
    ];
    for (const p of planes) {
      const l = Math.hypot(p[0], p[1], p[2]) || 1;
      p[0] /= l; p[1] /= l; p[2] /= l; p[3] /= l;
    }
    frustumPlanes = planes;
  }
  function inFrustum(o, mat) {
    if (!frustumPlanes || o.boundingRadius === 0) return true;
    const rad = o.boundingRadius * Math.max(Math.abs(o.scale[0]), Math.abs(o.scale[1]), Math.abs(o.scale[2]));
    for (const p of frustumPlanes) {
      const d = p[0] * mat[12] + p[1] * mat[13] + p[2] * mat[14] + p[3];
      if (d < -rad) return false;
    }
    return true;
  }

  const texOn = new Float32Array(3), uvMats = new Float32Array(27);
  const rgbOp = new Int32Array(3), rgbS0 = new Int32Array(3), rgbS1 = new Int32Array(3), rgbO0 = new Int32Array(3), rgbO1 = new Int32Array(3);
  const aOp = new Int32Array(3), aS0 = new Int32Array(3), aS1 = new Int32Array(3);
  const identityUv = new Float32Array(9);
  identityUv[0] = identityUv[4] = identityUv[8] = 1;
  // uUvMat 是 mat3[3] 的数组 uniform，自绘对象需传 27 个 float（3 个单位阵）
  const identityUv3 = new Float32Array(27);
  for (let i = 0; i < 3; i++) identityUv3.set(identityUv, i * 9);
  function setDefaultTexUniforms() {
    rgbOp.fill(0); rgbS0.fill(0); rgbS1.set([1, 1, 1]); rgbO0.fill(0); rgbO1.fill(0);
    aOp.fill(0); aS0.fill(0); aS1.set([1, 1, 1]);
  }
  function bindTexUniforms() {
    GLU.setUniforms(gl, prog, {
      uTexOn: texOn, uUvMat: uvMats,
      uRgbOp: rgbOp, uRgbS0: rgbS0, uRgbS1: rgbS1, uRgbOpnd0: rgbO0, uRgbOpnd1: rgbO1,
      uAlphaOp: aOp, uAlphaS0: aS0, uAlphaS1: aS1,
    });
  }

  function drawObj(o, parentMat, dt) {
    if (!o.visible) return;
    const mat = M.multiply(parentMat, localMatrix(o));
    o.inFrustum = inFrustum(o, mat);
    // 原版 min3d Renderer.drawObject：totallyDrawSelf 的对象走 else 分支直接 p14.draw(gl, scene)，
    // 不受 justContainer / 视锥裁剪限制（LensFlare / OrbitRings / ParticleManager 都是这类对象）
    if (o.totallyDrawSelf && o.drawSelf) {
      if (o.ignoreDepth) gl.disable(gl.DEPTH_TEST);
      else gl.enable(gl.DEPTH_TEST);
      gl.depthMask(!!o.writeDepth);
      gl.blendFunc(o.blend[0], o.blend[1]);
      if (o.doubleSided) gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);
      o.drawSelf(o, mat, dt);
      for (let i = 0; i < o.children.length; i++) drawObj(o.children[i], mat, dt);
      return;
    }
    if (!o.justContainer && (!o.frustumCull || o.inFrustum)) {
      if (o.ignoreDepth) gl.disable(gl.DEPTH_TEST);
      else gl.enable(gl.DEPTH_TEST);
      gl.depthMask(!!o.writeDepth);
      gl.blendFunc(o.blend[0], o.blend[1]);
      if (o.doubleSided) gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);
      gl.frontFace(o.flipped ? gl.CW : gl.CCW);

      const lighting = !!o.hasNormals && o.normalsEnabled;
      const useVertColor = !!o.hasVertexColors && o.vertexColorsEnabled;
      gl.useProgram(prog.prog);
      GLU.setUniforms(gl, prog, {
        uModel: mat, uViewProj: vpMat, uBaseColor: o.color,
        uUseVertColor: useVertColor ? 1 : 0, uLighting: lighting ? 1 : 0,
        uSunDiff: sunDiff, uBlueDiff: blueFill, uAtten: ATTEN, uNormalScale: o.normalScale, uLight1Pos: [1, 0, 0],
      });

      let maxU = 0;
      if (!o.texturesEnabled) texOn.fill(0);
      // 原版 ignoreTextures=true 时不修改纹理状态（沿用上一次绑定的纹理与 texEnv）
      else if (!o.ignoreTextures) {
        // 原版 drawObject_textures 会逐个单元解绑超出 textures.size() 的纹理，
        // 必须清掉上次对象残留的 texOn / texEnv / 纹理矩阵，否则会把别的贴图叠到当前天体上
        texOn.fill(0);
        setDefaultTexUniforms();
        for (let i = 0; i < 3; i++) uvMats.set(identityUv, i * 9);
        const n = Math.min(3, o.textures.length);
        for (let i = 0; i < n; i++) {
          const tv = o.textures[i];
          if (!tv || !tv.visible || !T[tv.id]) continue;
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, T[tv.id]);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, tv.repeatU ? gl.REPEAT : gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, tv.repeatV ? gl.REPEAT : gl.CLAMP_TO_EDGE);
          uvMats.set(SH.uvMatrix(tv), i * 9);
          rgbOp[i] = tv.env.rgbOp; rgbS0[i] = tv.env.rgbS0; rgbS1[i] = tv.env.rgbS1;
          rgbO0[i] = tv.env.rgbO0; rgbO1[i] = tv.env.rgbO1;
          aOp[i] = tv.env.aOp; aS0[i] = tv.env.aS0; aS1[i] = tv.env.aS1;
          texOn[i] = 1;
          maxU = i + 1;
        }
      }
      bindTexUniforms();
      if (o.totallyDrawSelf && o.drawSelf) o.drawSelf(o, mat, dt);
      else if (o.mesh) {
        gl.bindVertexArray(o.mesh.vao);
        gl.drawElements(gl.TRIANGLES, o.mesh.count, o.mesh.indexType, 0);
      }
    }
    for (let i = 0; i < o.children.length; i++) drawObj(o.children[i], mat, dt);
  }

  /* =========================================================
   * 4. 网格资源（与 min3d 默认 LOD=32 一致）
   * ======================================================= */
  const MESH = {};
  function buildMeshes() {
    MESH.planet = GLU.createSphere(gl, 1, 32, 16, 1, 1, 0, 0, false, U.rng(1234));
    MESH.starfield = GLU.createSphere(gl, 2, 16, 8, 10, 10, 0, 0, false, U.rng(2345));
    MESH.nebula = GLU.createSphere(gl, 1.5, 24, 12, 1, 1, 0, 0, true, U.rng(3456));
    MESH.sun = GLU.createSphere(gl, 1, 32, 16, 0.125, 0.25, 4, 4, false, U.rng(4567));
    MESH.rect1 = GLU.createRect(gl, 1, 1, 1, 1, 1, 1);
    MESH.shine = GLU.createRect(gl, 5.3, 5.3, 1, 1, 1, 1);
    MESH.corona = GLU.createRect(gl, 4, 4, 0.125, 0.25, 1, 1);
    MESH.flash = GLU.createRect(gl, 7, 7, 1, 1, 1, 1);
    MESH.comet = GLU.createShuttlecock(gl, 1, 8, 32, 8, 6, 1, 1);
  }

  /* =========================================================
   * 5. 场景构建
   * ======================================================= */
  let sys = null, sysSeed = 0, rng = U.rng(1);
  let starfield = null, nebula = null, planetContainer = null, planets = [], moons = [],
    sunObj = null, cometObj = null, asteroids = null, solarFlares = null, orbitRings = null, lensFlare = null, flashObj = null;
  let starScale = 1, sunScale = 15, nebTexId = 'nebula';

  function makePlanet(cfg) {
    const sz = cfg.size, tilt = cfg.tiltDeg || 0;
    const p = new Obj(null, { justContainer: true, color: [1, 1, 1, 1] });
    p.name = cfg.name; p.size = sz; p.orbitDist = cfg.orbit;
    p.spinK = cfg.spinK || 0; p.orbitK = cfg.orbitK || 0;
    p.orbitalAngle = cfg.angle0 || 0; p.rotationDeg = rng() * 360;
    p.pos = [cfg.orbit * Math.sin(p.orbitalAngle), 0, cfg.orbit * Math.cos(p.orbitalAngle)];
    p.parentPlanet = null; p.tint = cfg.tint || [1, 1, 1];

    const body = new Obj(MESH.planet, {
      color: cfg.tint ? cfg.tint.concat([1]) : [1, 1, 1, 1],
      colorMaterialEnabled: true, vertexColorsEnabled: !!cfg.vertexColors, normalScale: 0.25,
      rot: [tilt, 0, 0],
      scale: [sz, sz, sz],
      textures: [texVo(cfg.tex, { hasTransforms: true })],
    });
    if (cfg.tex === 'earth') {
      body.textures.push(texVo('earthlights', {
        hasTransforms: true,
        env: texEnv([[8704, 34160], [34161, 260], [34176, 34168], [34177, 5890], [34162, 8448], [34184, 34168], [34185, 5890]]),
      }));
    }
    p.add(body); p.body = body;

    if (config.clouds && cfg.clouds) {
      const cloud = new Obj(MESH.planet, {
        rot: [tilt, 0, 0], writeDepth: false,
        scale: [sz * 1.01, sz * 1.01, sz * 1.01],
        colorMaterialEnabled: true, vertexColorsEnabled: false,
        color: (cfg.cloudColor || [1, 1, 1]).concat([1]), blend: [770, 1],
      });
      if (cfg.heavy) cloud.textures.push(texVo('clouds_heavy', { hasTransforms: true }));
      else {
        cloud.textures.push(texVo('clouds', {
          hasTransforms: true,
          env: texEnv([[8704, 34160], [34161, 7681], [34176, 34167], [34162, 8448], [34184, 34167], [34185, 5890]]),
        }));
        cloud.textures.push(texVo('cloudmask', {
          hasTransforms: true,
          env: texEnv([[8704, 34160], [34161, 34023], [34176, 34168], [34177, 5890], [34162, 34023], [34184, 34168], [34185, 5890]]),
        }));
      }
      p.add(cloud); p.cloud = cloud;
    }
    const atmo = new Obj(MESH.rect1, {
      ignoreDepth: true, writeDepth: false, doubleSided: true, faceCamera: true,
      normalsEnabled: false, vertexColorsEnabled: false, colorMaterialEnabled: true,
      color: (cfg.cloudColor || [1, 1, 1]).concat([1]), blend: [770, 771],
      scale: [2.05 * sz, 2.05 * sz, 1],
      textures: [texVo('atmosphere', {
        env: texEnv([[8704, 34160], [34161, 7681], [34176, 34167], [34162, 8448], [34184, 34167], [34185, 5890]]),
      })],
    });
    p.add(atmo); p.atmo = atmo;

    let ring = null;
    if (cfg.ring) {
      const rr = cfg.ring.r;
      ring = new Obj(MESH.rect1, {
        colorMaterialEnabled: true, vertexColorsEnabled: false, normalsEnabled: false,
        doubleSided: true, writeDepth: false, blend: [1, 771],
        color: (cfg.ring.color || [1, 1, 1]).concat([1]),
        rot: [90 + tilt, 0, 0], scale: [rr * sz, rr * sz, 1],
        textures: [texVo(cfg.ring.tex)],
      });
      if (config.ringShadow) {
        ring.textures.push(texVo('ringshadow', {
          hasTransforms: true, centered: true, repeatU: false, repeatV: false,
          scaleU: rr / 2, scaleV: rr / 2,
          env: texEnv([[8704, 34160], [34161, 34023], [34176, 34168], [34177, 5890], [34192, 768], [34193, 768], [34162, 8448]]),
        }));
      }
      ring.boundingRadius = rr * 2 * sz;
      p.ring = ring;
    }
    p.boundingRadius = sz;
    p.atmo.pos = p.pos.slice();
    if (p.ring) p.ring.pos = p.pos.slice();
    return p;
  }

  function createStar() {
    const normalScale = starScale * 15;
    const star = new Obj(null, { justContainer: true });
    const col = sys.starTones[0];
    const shine = new Obj(MESH.shine, {
      scale: [normalScale, normalScale, normalScale],
      doubleSided: true, blend: [1, 771], writeDepth: false, faceCamera: true,
      normalsEnabled: false, vertexColorsEnabled: false, color: col.concat([1]),
      textures: [
        texVo('sun_shine', { hasTransforms: true, repeatU: false, repeatV: false }),
        texVo('sun_shine', { hasTransforms: true, repeatU: false, repeatV: false }),
      ],
    });
    const corona = new Obj(MESH.corona, {
      scale: [normalScale, normalScale, normalScale],
      doubleSided: true, blend: [1, 1], writeDepth: false, faceCamera: true,
      normalsEnabled: false, vertexColorsEnabled: false,
      textures: [
        texVo('sun_corona', { hasTransforms: true, repeatU: false, repeatV: false }),
        texVo('sun_corona', {
          hasTransforms: true, repeatU: false, repeatV: false, offsetU: 0.25,
          env: texEnv([[8704, 34160], [34161, 260], [34176, 34168], [34177, 5890]]),
        }),
      ],
    });
    const sun = new Obj(MESH.sun, {
      scale: [normalScale, normalScale, normalScale],
      normalsEnabled: false, vertexColorsEnabled: false, colorMaterialEnabled: true,
      color: col.concat([1]), blend: [774, 1],
      textures: [
        texVo('sun', { hasTransforms: true }),
        texVo('sun', {
          hasTransforms: true, offsetU: 0.75,
          env: texEnv([[8704, 34160], [34161, 260], [34176, 34168], [34177, 5890]]),
        }),
      ],
    });
    sun.boundingRadius = normalScale;
    star.add(shine); star.add(corona); star.add(sun);
    star.shine = shine; star.corona = corona; star.sun = sun;
    star.normalScale = normalScale;
    star.time = 0; star.eventState = 1; star.deathDT = 0; star.deathTime = 2; star.age = 0;
    star.sunColors = sys.starTones;
    star.colorShift = 0; star.timeColorShift = 0; star.pulseScale = 1;
    star.sunAnimFrame = 0; star.sunAnimFirst = false;

    const flash = new Obj(MESH.flash, {
      doubleSided: true, blend: [1, 1], writeDepth: false, ignoreDepth: true,
      faceCamera: true, normalsEnabled: false, vertexColorsEnabled: false,
      scale: [normalScale, normalScale, normalScale], visible: false,
      textures: [texVo('sun_shine', { hasTransforms: true, repeatU: false, repeatV: false })],
    });
    return { star, flash };
  }

  function createComet() {
    const c = new Obj(MESH.comet, {
      blend: [770, 1], doubleSided: true, writeDepth: false,
      normalsEnabled: false, vertexColorsEnabled: false, frustumCull: false,
      textures: [texVo('sun_shine'), texVo('sun_shine', { hasTransforms: true })],
    });
    c.boundingRadius = 1;
    c.cometData = Object.assign({ tripDT: 0, tailSpin: 0 }, sys.comet);
    return c;
  }

  /* ---------- OrbitRings（GL_LINES） ---------- */
  const ORBIT_SEG = 128;
  function createOrbitRings() {
    const o = new Obj(null, { totallyDrawSelf: true, justContainer: true, color: [0.53, 0.53, 1, 0], blend: [770, 1], visible: false });
    o.radii = []; o.kinks = []; o.wave = new Float32Array(ORBIT_SEG);
    o.baseX = new Float32Array(ORBIT_SEG); o.baseZ = new Float32Array(ORBIT_SEG);
    for (let i = 0; i < ORBIT_SEG; i++) {
      const a = (TWO_PI * i) / ORBIT_SEG;
      o.baseX[i] = Math.cos(a); o.baseZ[i] = Math.sin(a);
    }
    o.vertexData = new Float32Array(16 * 2 * ORBIT_SEG * 3);
    o.vao = GLU.dynamicVAO(gl, [{ loc: 0, data: o.vertexData, size: 3 }]);
    o.drawSelf = function (obj) {
      if (!obj.radii.length) return;
      const n = obj.radii.length, vd = obj.vertexData;
      let k = 0;
      for (let ri = 0; ri < n; ri++) {
        const rad = obj.radii[ri], kink = obj.kinks[ri] | 0;
        for (let i = 0; i < ORBIT_SEG; i++) {
          const ni = (i + 1) % ORBIT_SEG;
          vd[k++] = obj.baseX[i] * rad; vd[k++] = obj.wave[i]; vd[k++] = obj.baseZ[i] * rad;
          vd[k++] = obj.baseX[ni] * rad; vd[k++] = (i < kink - 1 || i > kink) ? obj.wave[ni] : 0; vd[k++] = obj.baseZ[ni] * rad;
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, obj.vao.buffers[0]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vd.subarray(0, k));
      gl.useProgram(prog.prog);
      GLU.setUniforms(gl, prog, { uModel: identity, uViewProj: vpMat, uBaseColor: obj.color, uUseVertColor: 0, uLighting: 0 });
      setDefaultTexUniforms(); texOn.fill(0); bindTexUniforms();
      gl.depthMask(false);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.lineWidth(1);
      gl.bindVertexArray(obj.vao.vao);
      gl.drawArrays(gl.LINES, 0, k / 3);
      gl.depthMask(true);
    };
    return o;
  }

  /* ---------- ParticleManager（原版太阳耀斑） ---------- */
  const PARTICLE_MAX = 100;
  function createParticleManager() {
    const uvTile = [];
    for (let i = 0; i < 4; i++) for (let q = 0; q < 4; q++) uvTile.push([(i + ((q === 2 || q === 3) ? 1 : 0)) / 4, (q === 1 || q === 2 ? 1 : 0)]);
    const o = new Obj(null, {
      totallyDrawSelf: true, justContainer: true,
      blend: [1, 1], writeDepth: false, doubleSided: true,
      color: sys.starTones[0].concat([1]), vertexColorsEnabled: false,
      textures: [texVo('particles')],
    });
    o.live = []; o.dead = [];
    for (let i = 0; i < PARTICLE_MAX; i++) o.dead.push({ position: [0, 0, 0], velocity: [0, 0, 0], radius: 0, life: 0, lifeTime: 0, attracted: false, type: 0 });
    o.attractorPos = [0, 0, 0];
    o.vData = new Float32Array(PARTICLE_MAX * 4 * 3);
    o.uvData = new Float32Array(PARTICLE_MAX * 4 * 2);
    o.cData = new Float32Array(PARTICLE_MAX * 4 * 4);
    const idx = [];
    for (let i = 0; i < PARTICLE_MAX; i++) { const b = i * 4; idx.push(b, b + 2, b + 1, b, b + 3, b + 2); }
    o.vao = GLU.dynamicVAO(gl, [
      { loc: 0, data: o.vData, size: 3 },
      { loc: 2, data: o.uvData, size: 2 },
      { loc: 3, data: o.cData, size: 4 },
    ], new Uint16Array(idx));
    o.spawn = function () {
      if (!o.dead.length) return null;
      const p = o.dead.pop(); o.live.push(p); return p;
    };
    o.drawSelf = function (obj, mat, dt) {
      const view = V.norm(V.sub(cam.pos, cam.target));
      const right = V.norm(V.cross(camBasis.up, view));
      const up = V.norm(V.cross(view, right));
      const vc = obj.color;
      let k = 0, uk = 0, ck = 0;
      for (let i = obj.live.length - 1; i >= 0; i--) {
        const p = obj.live[i];
        if (!p.attracted && p.radius > 0.1) p.radius -= dt;
        if (p.attracted) {
          const d = V.sub(obj.attractorPos, p.position), l = V.len(d) || 1;
          p.velocity = V.add(p.velocity, V.mul(d, 2 / l));
        }
        p.position = V.add(p.position, V.mul(p.velocity, dt));
        p.life -= dt;
        if (p.life <= 0) { obj.live.splice(i, 1); obj.dead.push(p); continue; }
        const sh = V.mul(right, p.radius), sv = V.mul(up, p.radius);
        const corners = [
          V.add(V.add(p.position, sh), sv), V.add(V.sub(p.position, sv), sh),
          V.sub(V.sub(p.position, sh), sv), V.add(V.sub(p.position, sh), sv),
        ];
        // uvTile 是 16 项扁平表：4 种贴图 × 4 个角点，须按 type*4+q 取角点 UV
        for (let q = 0; q < 4; q++) {
          o.vData[k++] = corners[q][0]; o.vData[k++] = corners[q][1]; o.vData[k++] = corners[q][2];
          const uv = uvTile[p.type * 4 + q];
          o.uvData[uk++] = uv[0]; o.uvData[uk++] = uv[1];
          o.cData[ck++] = vc[0]; o.cData[ck++] = vc[1]; o.cData[ck++] = vc[2]; o.cData[ck++] = vc[3];
        }
      }
      const n = obj.live.length * 4;
      if (!n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, obj.vao.buffers[0]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.vData.subarray(0, n * 3));
      gl.bindBuffer(gl.ARRAY_BUFFER, obj.vao.buffers[1]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.uvData.subarray(0, n * 2));
      gl.bindBuffer(gl.ARRAY_BUFFER, obj.vao.buffers[2]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.cData.subarray(0, n * 4));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.particles);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.useProgram(prog.prog);
      setDefaultTexUniforms(); texOn.set([1, 0, 0]);
      GLU.setUniforms(gl, prog, {
        uModel: identity, uViewProj: vpMat, uBaseColor: [1, 1, 1, 1], uUseVertColor: 1, uLighting: 0,
        uTexOn: texOn, uUvMat: identityUv3,
        uRgbOp: rgbOp, uRgbS0: rgbS0, uRgbS1: rgbS1, uRgbOpnd0: rgbO0, uRgbOpnd1: rgbO1,
        uAlphaOp: aOp, uAlphaS0: aS0, uAlphaS1: aS1,
      });
      gl.bindVertexArray(obj.vao.vao);
      gl.drawElements(gl.TRIANGLES, (n / 4) * 6, gl.UNSIGNED_SHORT, 0);
    };
    return o;
  }

  /* ---------- LensFlare（32 片 × 光源）—— 对照原版 LensFlare.java ----------
   * 原版按「相机到光源距离」做远近自适应：
   *   d < 150        强度 0：近处只剩恒星本体的表面细节 + shine / corona
   *   150 ≤ d < 300  Expo.easeOut 淡入：鬼影、星芒、彩虹环逐渐出现
   *   d ≥ 300        强度 = 1 + (d-300)/300：越远越亮，恒星成为一个亮光源 + 一串鬼影
   * 32 片：0/1 蓝色变形宽条纹、2 大光晕（永远保留 0.75 亮度）、3 星爆、
   * 4~7 锐利星芒臂、8 彩虹环、9~31 沿光轴散布的彩色鬼影。 */
  const UV_COORDS = [
    [[0, 0], [0, 0.5], [0.25, 0.5], [0.25, 0]],
    [[0.25, 0], [0.25, 0.5], [0.5, 0.5], [0.5, 0]],
    [[0.5, 0], [0.5, 0.5], [0.75, 0.5], [0.75, 0]],
    [[0.75, 0], [0.75, 0.5], [1, 0.5], [1, 0]],
    [[0, 0.5], [0, 1], [0.25, 1], [0.25, 0.5]],
    [[0.25, 0.5], [0.25, 1], [0.5, 1], [0.5, 0.5]],
  ];
  function createLensFlare(sources) {
    const o = new Obj(null, {
      totallyDrawSelf: true, justContainer: true,
      blend: [770, 1], writeDepth: false, ignoreDepth: true,
      doubleSided: true, vertexColorsEnabled: true,
      textures: [texVo('lensflares')],
    });
    o.sources = sources; o.lightStates = sources.map(() => true);
    o.intensities = sources.map((_, i) => (i === 0 ? 0.8 : 0.6));
    o.radii = new Float32Array(32); o.lengths = new Float32Array(32);
    o.time = 0; o.pulse = 1;
    // 原版 4 个独立开关，网页版合并为「光晕星芒与彩虹光环」
    o.useStreak = o.useStarBurst = o.useSharp = o.useRainbow = true;
    // 原版 colorNoise 尺寸 = (光源数 × 32 片 × 4 顶点) × 4 分量
    const noise = new Float32Array(sources.length * 32 * 4 * 4);
    for (let i = 0; i < noise.length; i += 4) {
      noise[i] = 0.3 + Math.random() * 0.7;
      noise[i + 1] = 0.3 + Math.random() * 0.7;
      noise[i + 2] = 0.3 + Math.random() * 0.7;
      noise[i + 3] = 0.2 + Math.random() * 0.2;
    }
    o.colors = new Float32Array(sources.length * 32 * 4 * 4);
    o.uvs = new Float32Array(sources.length * 32 * 4 * 2);
    o.vData = new Float32Array(sources.length * 32 * 4 * 3);
    const idx = new Uint16Array(sources.length * 32 * 6);
    for (let f = 0; f < sources.length * 32; f++) {
      const b = f * 4; idx.set([b, b + 2, b + 1, b, b + 3, b + 2], f * 6);
    }
    o.vao = GLU.dynamicVAO(gl, [
      { loc: 0, data: o.vData, size: 3 },
      { loc: 2, data: o.uvs, size: 2 },
      { loc: 3, data: o.colors, size: 4 },
    ], idx);

    /* 原版 resetLensCharacteristics() 只在 LensFlare 构造函数里调用一次：
     * 32 片鬼影的随机长度 / 半径 / 图集分块一经生成终生不变，切视角、切开关、
     * 行星遮挡都不会让整串鬼影重新洗牌。此前网页版每次 applyOptions 都调 resetLens
     * 重算随机值，导致切一次「光晕星芒与彩虹光环」或重建星系后鬼影位置整串跳动，
     * 看起来就像光学特效「位置歪了」。这里把每个槽位的规格一次生成并缓存，
     * applyOptions 只按开关挑选槽位，不再重新随机。 */
    o.lensSpecs = new Array(32);
    const fixedSpec = (r, l, ui) => ({ r, l, ui });
    o.lensFixed = {
      core: fixedSpec(50, 0, 1),
      streak0: fixedSpec(200, 0, 0), streak1: fixedSpec(200, 0, 0),
      burst: fixedSpec(80, 0, 4), sharp: fixedSpec(200, 0, 1), rainbow: fixedSpec(80, 0.25, 5),
    };
    for (let k = 0; k < 32; k++) {
      let l = ((0.25 * ((k % 4) / 4) + (0.2 * k) / 4) * 2.3) - 0.4;
      l += l <= 0 ? -0.1 : 0.1;
      o.lensSpecs[k] = { r: (0.5 + Math.random() * 0.5) * (k % 2 ? 25 : 5), l, ui: Math.floor(Math.random() * 4) };
    }
    function specFor(k) {
      if (k === 2) return o.lensFixed.core;
      if (o.useStreak && (k === 0 || k === 1)) return k === 0 ? o.lensFixed.streak0 : o.lensFixed.streak1;
      if (o.useStarBurst && k === 3) return o.lensFixed.burst;
      if (o.useSharp && k >= 4 && k <= 7) return o.lensFixed.sharp;
      if (o.useRainbow && k === 8) return o.lensFixed.rainbow;
      return o.lensSpecs[k];
    }

    // 开关变化时只重建图集 UV / 半径长度 / 顶点色（不必重建整个星系，也不重算随机特性）
    o.applyOptions = function () {
      const on = !!config.flareExtras;
      o.useStreak = on; o.useStarBurst = on; o.useSharp = on; o.useRainbow = on;
      let fi = 0;
      for (let s = 0; s < o.sources.length; s++) {
        for (let k = 0; k < 32; k++) {
          const sp = specFor(k);
          o.radii[k] = sp.r; o.lengths[k] = sp.l;
          const uvs = UV_COORDS[sp.ui];
          for (let q = 0; q < 4; q++) { o.uvs[fi * 8 + q * 2] = uvs[q][0]; o.uvs[fi * 8 + q * 2 + 1] = uvs[q][1]; }
          fi++;
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, o.vao.buffers[1]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.uvs);
      o.updateColors();
    };
    o.updateColors = function () {
      let w = 0; // colors 写入下标：每片 4 顶点 × 4 分量
      for (let s = 0; s < o.sources.length; s++) {
        const c = o.sources[s].color;
        for (let k = 0; k < 32; k++) {
          const n = k * 4; // 原版 colorNoise 下标按光源重置
          let r = noise[n] * c[0], g = noise[n + 1] * c[1], b = noise[n + 2] * c[2], a = noise[n + 3];
          if (o.useStreak && k === 0) { r = 0.5; g = 0.5; b = 1; a = 0.9; }
          else if (o.useStreak && k === 1) { r = 0.5; g = 0.5; b = 1; a = 0.5; }
          else if (k === 2 || (o.useStarBurst && k === 3) || (o.useSharp && k >= 4 && k <= 7)) { r = g = b = 1; a = 0.6; }
          else if (o.useRainbow && k === 8) { r = c[0]; g = c[1]; b = c[2]; a = 0.6; }
          for (let q = 0; q < 4; q++) {
            o.colors[w] = r; o.colors[w + 1] = g; o.colors[w + 2] = b; o.colors[w + 3] = a;
            w += 4;
          }
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, o.vao.buffers[2]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.colors);
    };
    o.update = function (dt) { o.time += dt; o.pulse = 0.97 + Math.sin(15 * o.time) * (0.03 * Math.sin(25 * o.time)); };
    o.drawSelf = function (obj) {
      const view = V.norm(V.sub(cam.pos, cam.target));
      let vertical = cam.up.slice();
      let horizontal = V.cross(vertical, view);
      vertical = V.cross(view, horizontal);
      horizontal = V.norm(horizontal); vertical = V.norm(vertical);
      for (let s = 0; s < obj.sources.length; s++) {
        const src = obj.sources[s];
        // UV / 顶点色按 (s*32+k) 固定槽位布局，顶点必须写入同一槽位。
        // 光源被遮挡或在视锥外时写成零面积四边形，而不是跳过（否则第二光源会误用第一光源的贴图与颜色）。
        if (!src.visible || !src.inFrustum || !obj.lightStates[s]) {
          obj.vData.fill(0, s * 384, (s + 1) * 384);
          continue;
        }
        const lp = src.worldPos();
        const dist0 = V.len(V.sub(lp, cam.pos));
        const dir = V.norm(V.sub(cam.target, cam.pos));
        const flareVec = V.sub(V.add(cam.pos, V.mul(dir, dist0)), lp);
        // 距离自适应：近处强度 0，150~300 淡入，300 以后随距离线性增强
        let intensity = 0;
        if (dist0 >= 300) intensity = dist0;
        else if (dist0 >= 150) intensity = U.expoOut((dist0 - 150) / 150, 0, 1);
        for (let k = 0; k < 32; k++) {
          const sharp = obj.useSharp && k >= 4 && k <= 7;
          const streak = obj.useStreak && k < 2;
          const r0 = obj.radii[k] * obj.intensities[s];
          let r1;
          if (!sharp) {
            let v50 = intensity;
            if (v50 > 1) v50 = 1 + (intensity - 300) / 300;
            if (k === 2) r1 = r0 * (0.75 + 0.25 * v50);              // 核心光晕始终在
            else if (obj.useStarBurst && k === 3) r1 = r0 * v50 * obj.pulse;
            else r1 = r0 * v50;
          } else {
            const v51 = intensity > 1 ? (intensity - 300) / 300 : 0;
            r1 = obj.pulse * obj.pulse * r0 * v51;
          }
          let sv, sh;
          if (!sharp) {
            const r2 = streak ? r1 * obj.pulse * obj.pulse : r1 * obj.pulse;
            sv = V.mul(vertical, r2 * (streak ? (k === 0 ? 0.1 : 0.01) : 1));
            sh = V.mul(horizontal, r2);
          } else {
            if (k !== 7) { sv = V.mul(vertical, r1 * 0.02); sh = V.mul(horizontal, r1); }
            else { sv = V.mul(vertical, r1); sh = V.mul(horizontal, r1 * 0.02); }
            if (k === 5) { sv = V.axisRot(sv, view, Math.PI / 4); sh = V.axisRot(sh, view, Math.PI / 4); }
            else if (k === 6) { sv = V.axisRot(sv, view, -Math.PI / 4); sh = V.axisRot(sh, view, -Math.PI / 4); }
          }
          const center = V.add(lp, V.mul(flareVec, obj.lengths[k]));
          const c = [
            V.add(V.add(center, sh), sv), V.add(V.sub(center, sv), sh),
            V.sub(V.sub(center, sh), sv), V.add(V.sub(center, sh), sv),
          ];
          const base = (s * 32 + k) * 4;
          for (let q = 0; q < 4; q++) {
            obj.vData[(base + q) * 3] = c[q][0];
            obj.vData[(base + q) * 3 + 1] = c[q][1];
            obj.vData[(base + q) * 3 + 2] = c[q][2];
          }
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, obj.vao.buffers[0]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, obj.vData);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.lensflares);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.useProgram(prog.prog);
      setDefaultTexUniforms(); texOn.set([1, 0, 0]);
      GLU.setUniforms(gl, prog, {
        uModel: identity, uViewProj: vpMat, uBaseColor: [1, 1, 1, 1], uUseVertColor: 1, uLighting: 0,
        uTexOn: texOn, uUvMat: identityUv3,
        uRgbOp: rgbOp, uRgbS0: rgbS0, uRgbS1: rgbS1, uRgbOpnd0: rgbO0, uRgbOpnd1: rgbO1,
        uAlphaOp: aOp, uAlphaS0: aS0, uAlphaS1: aS1,
      });
      gl.bindVertexArray(obj.vao.vao);
      gl.drawElements(gl.TRIANGLES, obj.sources.length * 32 * 6, gl.UNSIGNED_SHORT, 0);
    };
    o.applyOptions();
    return o;
  }

  function setupScene() {
    scene.clear();
    rng = U.rng((sysSeed ^ 0x5bf03635) >>> 0);
    starScale = sys.berths.starScale;
    sunScale = starScale * 15;

    if (config.stars) {
      starfield = new Obj(MESH.starfield, {
        flipped: true, normalsEnabled: false, vertexColorsEnabled: false,
        writeDepth: false, ignoreDepth: true, rot: [60, rng() * 180, 0],
        textures: [
          texVo('space'),
          texVo('space_mask', {
            hasTransforms: true, scaleU: 0.1, scaleV: 0.1,
            env: texEnv([[8704, 34160], [34161, 34023], [34162, 8448]]),
          }),
        ],
      });
      scene.add(starfield);
    } else starfield = null;

    if (config.nebula) {
      const useVertColor = rng() < 0.5;
      nebula = new Obj(MESH.nebula, {
        flipped: true, normalsEnabled: false, writeDepth: false, ignoreDepth: true,
        blend: [770, 1], rot: [0, 20 + rng() * 100, 0],
        vertexColorsEnabled: useVertColor,
        color: useVertColor ? [1, 1, 1, 1] : CLOUD_COLORS[Math.floor(rng() * CLOUD_COLORS.length)].concat([1]),
        textures: [texVo(nebTexId, { hasTransforms: true, scaleU: 3, scaleV: 3, offsetV: -1.25, repeatU: false, repeatV: false })],
      });
      scene.add(nebula);
    } else nebula = null;

    planetContainer = new Obj(null, { justContainer: true });
    scene.add(planetContainer);
    planets = sys.planets.map((p) => {
      const pl = makePlanet(p); planetContainer.add(pl); return pl;
    });
    for (let i = planets.length - 1; i >= 0; i--) if (planets[i].ring) scene.add(planets[i].ring);

    moons = sys.moons.map((m) => {
      const mo = makePlanet(m);
      mo.parentPlanet = planets[m.parentIdx];
      scene.add(mo);
      return mo;
    });

    const st = createStar();
    sunObj = st.star; flashObj = st.flash;
    if (location.search.indexOf('noflash=1') >= 0) {
      sunObj.eventState = 0; sunObj.deathDT = sunObj.deathTime = sunObj.age = 0;
      sunObj.v3 = sunScale; flashObj.visible = false;
    }
    scene.add(sunObj);

    cometObj = config.comet ? createComet() : null;
    if (cometObj) scene.add(cometObj);

    if (config.asteroids && sys.belt) {
      const b = sys.belt;
      asteroids = new Obj(null, { justContainer: true });
      asteroids.boundingRadius = b.base;
      for (let i = 0; i < b.count; i++) {
        const inner = b.base + (16 * i) / 5;
        asteroids.add(new Obj(GLU.createRing(gl, inner, inner + 16, b.segments, 0.5, 0.5, true, rng), {
          blend: [1, 771], writeDepth: false, normalsEnabled: false, vertexColorsEnabled: false,
          doubleSided: true, rot: [90, 0, rng() * 360],
          textures: i === 0 ? [texVo('asteroidbelt')] : [], ignoreTextures: i !== 0,
        }));
      }
      scene.add(asteroids);
    } else asteroids = null;

    if (config.flares) {
      solarFlares = createParticleManager();
      solarFlareTime = solarFlareDT = 3; flareHappening = false;
      scene.add(solarFlares);
    } else solarFlares = null;

    if (config.orbitRings) {
      orbitRings = createOrbitRings();
      for (const p of planets) orbitRings.radii.push(p.orbitDist);
      scene.add(orbitRings);
    } else orbitRings = null;

    if (config.lensFlare) {
      lensFlare = createLensFlare([sunObj.sun].concat(cometObj ? [cometObj] : []));
      scene.add(lensFlare);
    } else lensFlare = null;

    scene.add(flashObj);
    sunDiff = sys.starTones[0].slice();
    tourCoolDownDT = 4; cameraTransitioning = false; transitionDT = -1;
  }

  /* =========================================================
   * 6. 模拟更新
   * ======================================================= */
  let simTime = 0;
  let solarFlareTime = 3, solarFlareDT = 3, flareHappening = false;
  let flareSpawnPos = [0, 0, 0], flareVelAxis = [0, 0, 1], flareVelDir = [0, 1, 0], flareVelAngle = 0, flareVelOmega = 2;
  let tourCoolDownDT = 4, transitionDT = -1, cameraTransitioning = false;
  let screenOffset = 0.5, viewAngleOffset = 0, viewElevationOffset = 0, viewZoom = 1;
  let nova = { active: false, t0: 0, regenerated: false };

  function triggerSupernova() {
    if (nova.active || !sunObj) return;
    nova.active = true; nova.t0 = performance.now(); nova.regenerated = false;
    toast('超新星爆发 · 星系重生', 2000);
  }
  function expoIn(t, start, change) { return t <= 0 ? start : start + change * Math.pow(2, 10 * (t - 1)); }
  function expoOut(t, start, change) { return t >= 1 ? start + change : start + change * (-Math.pow(2, -10 * t) + 1); }
  function wiggleFlashColor(t) {
    const v0 = Math.floor(100 * t), v2 = 255 - v0;
    flashObj.color = [(v2 + Math.random() * v0) / 255, (v2 + Math.random() * v0) / 255, (v2 + Math.random() * v0) / 255, 1];
  }

  function updateStar(dt, bass) {
    const st = sunObj;
    const musicOn = musicLive() && config.vizPulse;
    let pulseScale = 1;
    st.timeColorShift -= dt;
    if (st.eventState === 0) {
      if (!musicOn) { sunDiff = [1, 1, 1]; pulseScale = 1; }
      else {
        const b = U.clamp(bass, 0, 1);
        pulseScale = 1 + 0.4 * b;
        if (b > 0.75 && st.timeColorShift <= 0) { st.colorShift++; st.timeColorShift = 1; }
        const col = interpIntColor(STAR_COLORS[st.colorShift % 8], STAR_COLORS[(st.colorShift + 1) % 8], b);
        st.sunColors = sunTones(col);
        sunDiff = st.sunColors[0].slice();
      }
      const v4 = interpIntColor(st.sunColors[0], st.sunColors[1], 0.6 + 0.6 * bass);
      st.shine.color = v4.concat([1]); st.sun.color = v4.concat([1]);
      st.v3 = st.normalScale * pulseScale;
    } else {
      st.deathDT += dt;
      st.age = st.deathDT >= st.deathTime ? 1 : st.deathDT / st.deathTime;
      if (st.eventState === 1) {
        if (st.age >= 1) {
          st.deathTime = st.deathDT = 0; st.eventState = 0;
          st.v3 = starScale * 15; flashObj.visible = false;
        } else {
          st.v3 = expoIn(st.age, 5 * starScale, -5 * starScale) * 15;
          wiggleFlashColor(1 - st.age);
          flashObj.visible = true; flashObj.color = [1, 1, 1, 1];
        }
      } else {
        if (st.age >= 0.6) {
          const v00 = (st.age - 0.6) / 0.4, t = Math.min(v00, 1);
          const v4 = interpIntColor([0xDD / 255, 0x11 / 255, 0x11 / 255], [0xDD / 255, 0xDA / 255, 0xFF / 255], t);
          st.v3 = expoIn(Math.min(3 * v00, 1), starScale, 20 * starScale) * 15;
          wiggleFlashColor(1 - v00); flashObj.visible = true;
          st.shine.color = st.sun.color = v4.concat([1]);
        } else {
          const v01 = st.age / 0.6;
          st.v3 = expoOut(v01 * v01, starScale, 2 * starScale) * 15;
          const v4 = interpIntColor(st.sunColors[2], [0xDD / 255, 0x11 / 255, 0x11 / 255], Math.min(v01 * 2, 1));
          st.shine.color = st.sun.color = v4.concat([1]);
          flashObj.visible = false;
        }
      }
    }
    const sc = [st.v3, st.v3, st.v3];
    st.sun.scale = sc; st.shine.scale = sc; st.corona.scale = sc;
    // 「恒星表面纹理」：关掉后只剩纯色日面 + shine/corona，近景细节消失、变成亮光源
    st.sun.textures[0].visible = st.sun.textures[1].visible = !!config.starDetail;
    st.sun.boundingRadius = st.v3;
    flashObj.scale = sc; flashObj.pos = [0, 0, 0];
    st.time += dt;
    st.sun.rot[1] = 20 * st.time;
    st.shine.textures[0].rotation = 12 * st.time;
    st.shine.textures[1].rotation = -24 * st.time;
    st.sunAnimFrame -= dt;
    if (st.sunAnimFrame < 0) {
      st.sunAnimFrame = 0.05;
      st.sunAnimFirst = !st.sunAnimFirst;
      const target = st.sunAnimFirst ? st.sun.textures[0] : st.sun.textures[1];
      target.offsetU += 0.125;
      if (target.offsetU >= 1) { target.offsetU = 0; target.offsetV = (0.25 + target.offsetV) % 1; }
      const ct = st.corona.textures[st.sunAnimFirst ? 0 : 1];
      ct.offsetU += 0.125;
      if (ct.offsetU >= 1) { ct.offsetU = 0; ct.offsetV = (0.25 + ct.offsetV) % 1; }
    }
    solarFlares.color = st.sunColors[0].concat([1]);
    sunEventState = st.eventState; sunAging = st.age;
  }

  /* ---------- 天体遮挡（原版 CelestialController.raySphere / updateScene） ---------- */
  function raySphere(camPos, dir, center, radius) {
    const oc = V.sub(camPos, center);
    const a = V.dot(dir, dir);
    if (Math.abs(a) < 0.1) return false;
    const b = 2 * V.dot(dir, oc);
    const c = V.dot(oc, oc) - radius * radius;
    return b * b - 4 * a * c >= 0;
  }
  /** 行星挡住太阳/彗星时，原版会把对应光源的整串鬼影关掉，避免特效穿过行星 */
  function updateLensFlareOcclusion() {
    if (!lensFlare || !planets.length || !sunObj) return;
    const lf = lensFlare;
    lf.lightStates.fill(true);
    const sunPos = sunObj.sun.worldPos();
    const camToSun = V.sub(sunPos, cam.pos);
    const sunD2 = V.dot(camToSun, camToSun);
    const cometVec = cometObj ? V.sub(cometObj.worldPos(), cam.pos) : null;
    const cometD2 = cometVec ? V.dot(cometVec, cometVec) : 0;
    for (const p of planets) {
      if (!p.inFrustum) continue;
      const toPlanet = V.sub(cam.pos, p.pos);
      const pd2 = V.dot(toPlanet, toPlanet);
      if (pd2 >= sunD2 || !raySphere(cam.pos, camToSun, p.pos, p.boundingRadius)) {
        if (cometVec && pd2 < cometD2 && raySphere(cam.pos, cometVec, p.pos, p.boundingRadius)) {
          lf.lightStates[1] = false; break;
        }
      } else { lf.lightStates[0] = false; break; }
    }
    if (cometVec) {
      const toSun = V.sub(cam.pos, sunPos);
      if (V.dot(toSun, toSun) < cometD2 && raySphere(cam.pos, cometVec, sunPos, sunObj.sun.boundingRadius)) lf.lightStates[1] = false;
    }
  }

  function updateComet(dt) {
    if (!cometObj) return;
    const c = cometObj.cometData;
    c.tailSpin = (c.tailSpin + 30 * dt) % 360;
    cometObj.textures[0].rotation = (2 * c.tailSpin) % 360;
    cometObj.textures[1].rotation = (-c.tailSpin) % 360;
    c.tripDT = (c.tripDT + dt) % c.tripTime;
    const phi = (TWO_PI * c.tripDT) / c.tripTime;
    const x = c.pathCX + c.pathA * Math.cos(phi), y = c.pathB * Math.sin(phi);
    cometObj.pos = [x, y, 0];
    const r2 = x * x + y * y;
    cometObj.scale = [1, 1, r2 >= c.pathA * c.pathA ? 0.1 + (0.9 * c.pathA * c.pathA) / r2 : 1];
    cometObj.rot = [90, -57.295769 * Math.atan2(x, y), 0];
  }

  function updateSolarFlares(dt) {
    if (!solarFlares) return;
    solarFlareDT -= dt;
    if (solarFlareDT < 0) {
      flareHappening = !flareHappening;
      if (!flareHappening) { solarFlareTime = solarFlareDT = 1 + Math.random(); }
      else {
        solarFlareTime = solarFlareDT = 1 + Math.random() * 2;
        const r = 0.9 * sunObj.sun.boundingRadius;
        const v25 = (Math.random() * 2) * r - r, v21 = Math.asin(v25 / r), a = U.gauss(rng) * TWO_PI;
        flareSpawnPos = [Math.cos(v21) * r * Math.cos(a), Math.cos(v21) * r * Math.sin(a), v25];
        flareVelAxis = V.norm(flareSpawnPos);
        flareVelDir = V.rotX(flareVelAxis, Math.PI / 8 + Math.random() * Math.PI / 4);
        flareVelAngle = Math.random() * TWO_PI;
        flareVelOmega = 2 + 2 * Math.random();
        const aa = [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5];
        solarFlares.attractorPos = V.rotZ(V.rotY(V.rotX(flareSpawnPos, aa[0]), aa[1]), aa[2]);
      }
    }
    if (flareHappening) {
      const v12 = 1 - solarFlareDT / solarFlareTime, fv = 20 * v12;
      for (let i = 0; i < 3; i++) {
        const p = solarFlares.spawn();
        if (!p) break;
        p.position = flareSpawnPos.slice();
        p.lifeTime = p.life = 2.5;
        p.radius = 0.4 + Math.cos(Math.PI / 2 * v12) * (2 + Math.random());
        flareVelAngle += flareVelOmega * dt;
        p.velocity = V.mul(V.axisRot(flareVelDir, flareVelAxis, flareVelAngle), fv + Math.random() * 5);
        p.attracted = !(fv <= 5 || Math.random() <= 0.3);
        p.type = Math.floor(Math.random() * 4);
      }
    }
    solarFlares.visible = (sunEventState === 0) || (sunAging < 0.2);
  }

  function updatePlanets(dt) {
    const sp = speeds(config);
    for (const p of planets) {
      p.rotationDeg = (p.rotationDeg + p.spinK * sp.baseSpinSpeed * 365 * dt) % 360;
      p.orbitalAngle = (p.orbitalAngle + p.orbitK * sp.baseOrbitalSpeed * dt) % TWO_PI;
      p.pos = [p.orbitDist * Math.sin(p.orbitalAngle), 0, p.orbitDist * Math.cos(p.orbitalAngle)];
      p.atmo.pos = p.pos.slice();
      if (p.ring) p.ring.pos = p.pos.slice();
      const uOff = ((-0.017453 * p.rotationDeg * p.size) % 1 + 1) % 1;
      p.body.textures[0].offsetU = uOff;
      if (p.cloud) p.cloud.textures.forEach((tv, i) => { tv.offsetU = (1.1 * (i + 1) * uOff) % 1; });
      const d2 = (p.pos[0] - cam.pos[0]) ** 2 + (p.pos[1] - cam.pos[1]) ** 2 + (p.pos[2] - cam.pos[2]) ** 2;
      const ratio = (d2 + p.size * p.size) / 1184645120;
      let a = 255;
      if (ratio >= 0.5) a = Math.floor(255 * (1 - 2 * (ratio - 0.5)));
      if (ratio >= 1) a = 0;
      p.atmo.color[3] = Math.max(0, a) / 255;
      if (p.ring && p.ring.textures.length > 1) {
        const rtv = p.ring.textures[1];
        const sx = Math.sin(p.ring.rot[0] * D2R), cx = Math.cos(p.ring.rot[0] * D2R);
        const nn = [0, -sx, cx];
        const sa = p.orbitalAngle + Math.PI / 2;
        const saVec = [Math.cos(sa), 0, -Math.sin(sa)];
        const sub = V.sub(saVec, V.mul(nn, V.dot(saVec, nn)));
        rtv.scaleV = (2 * rtv.scaleU) * Math.max(1 - V.len(sub), 0.1);
        if (Math.abs(p.ring.rot[0]) >= 60 && Math.abs(p.ring.rot[0]) <= 120) p.ring.rot[2] = -57.295769 * p.orbitalAngle;
        else p.ring.rot[2] = 57.295769 * Math.atan2(sub[0], sub[1]);
        if (p.ring.textures.length > 2) p.ring.textures[2].visible = p.size > 0;
      }
      p.distToCam = d2;
    }
    planetContainer.children.sort((a, b) => b.distToCam - a.distToCam);

    for (const m of moons) {
      m.rotationDeg = (m.rotationDeg + m.spinK * sp.baseSpinSpeed * 365 * dt) % 360;
      m.orbitalAngle = (m.orbitalAngle + m.orbitK * sp.baseOrbitalSpeed * dt) % TWO_PI;
      const par = m.parentPlanet;
      m.pos = [par.pos[0] + m.orbitDist * Math.sin(m.orbitalAngle), par.pos[1], par.pos[2] + m.orbitDist * Math.cos(m.orbitalAngle)];
      const v11 = 40 * Math.asin(par.size / par.orbitDist);
      const d3 = (TWO_PI + Math.atan2(m.pos[0], m.pos[2])) % TWO_PI;
      const d4 = Math.abs(((par.orbitalAngle + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - d3);
      const ang = Math.min(d4, TWO_PI - d4);
      const eclipse = ang < v11 ? Math.sin((Math.PI / 2) * (1 - ang / v11)) : 0;
      const tint = interpIntColor(Math.round(m.tint[0] * 255), 0, eclipse);
      m.body.color = [tint[0] / 255, tint[1] / 255, tint[2] / 255, 1];
      m.body.textures[0].offsetU = ((-0.017453 * m.rotationDeg * m.size) % 1 + 1) % 1;
      const mDist = (m.pos[0] - cam.pos[0]) ** 2 + (m.pos[1] - cam.pos[1]) ** 2 + (m.pos[2] - cam.pos[2]) ** 2;
      m.body.visible = par.body.visible && mDist < 1184645120;
      m.atmo.visible = false;
    }
  }

  function updateOrbitRings(dt, bass) {
    if (asteroids) {
      const sp = speeds(config);
      // 原版 asteroidSpinSpeed 是跨帧持久字段：无音乐时重置为 baseOrbitalSpeed，
      // 音乐可视化时向 goal 逐帧逼近（减速系数 0.01 / 加速系数 0.6），不能每帧从基速重算
      let spin = asteroids.spin ?? sp.baseOrbitalSpeed;
      if (musicLive()) {
        if (config.vizPulse) asteroids.children.forEach((c) => { c.color = sunObj.sunColors[0].slice(); });
        if (config.vizWave) {
          const goal = sp.baseOrbitalSpeed * 100 * bass * bass;
          spin += (goal - spin) * (goal < spin ? 0.01 : 0.6);
        }
      } else {
        spin = sp.baseOrbitalSpeed;
        asteroids.children.forEach((c) => { c.color = [1, 1, 1, 1]; });
      }
      asteroids.spin = spin;
    }
    if (!orbitRings) return;
    const v22 = cameraView >= 0 || cameraView === -3;
    const v15 = lastView >= 0 || lastView === -3;
    let v7 = 255;
    if (!v22) {
      if (v15 && !cameraTransitioning) v7 = 255 * (transitionDT > 0 ? transitionDT / config.transitionTime : 1);
    } else v7 = (!cameraTransitioning || v15) ? 0 : 255 * (1 - transitionDT / config.transitionTime);
    v7 = U.clamp(v7, 0, 255);
    orbitRings.visible = v7 > 1;
    const alpha = Math.floor((0.125 + 0.25 * Math.abs(bass)) * v7) / 255;
    const rc = (musicLive() && config.vizWave) ? sunObj.sunColors[0] : [0.53, 0.53, 1];
    orbitRings.color = [rc[0], rc[1], rc[2], alpha];
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      orbitRings.kinks[i] = Math.floor(ORBIT_SEG - ORBIT_SEG * (((TWO_PI + p.orbitalAngle - Math.PI / 2) % TWO_PI + TWO_PI) % TWO_PI) / TWO_PI);
    }
    if (musicLive() && config.vizWave) {
      for (let i = 0; i < ORBIT_SEG; i++) orbitRings.wave[i] = 16 * audio.wave[Math.floor((i * 32) / ORBIT_SEG)];
    } else orbitRings.wave.fill(0);
  }

  /* ---------- 相机视角（对照 setCameraVectors） ---------- */
  // 原版 cameraView 编码：-8..-1 为 8 个全局视角，>=0 为对应行星随行。
  // randomCameraView() 从 planets.length+8 个里随机抽取，故自动浏览不应是固定顺序循环。
  const VIEWS = [
    { id: 'system', label: '星系全景', code: -2 },
    { id: 'angled', label: '斜角俯瞰', code: -5 },
    { id: 'tilted', label: '倾斜俯瞰', code: -6 },
    { id: 'top', label: '俯视星系', code: -4 },
    { id: 'side', label: '侧向环视', code: -3 },
    { id: 'sweep', label: '深空漫游', code: -7 },
    { id: 'comet', label: '彗星伴飞', code: -8 },
    { id: 'oblique', label: '斜角环视', code: -1 },
  ];
  let cameraView = -2, lastView = -2, view = { index: 0, lastSwitch: 0, rideIdx: -1 }, trans = null;
  // 只读调试信息：WE 开发者工具 / 回归探针可查看当前视角与自动浏览状态
  window.celestialViewInfo = {
    get code() { return cameraView; },
    get index() { return view.index; },
    get transitioning() { return !!trans; },
    get transitionDur() { return trans ? trans.dur : 0; },
    get viewInterval() { return config.viewInterval; },
    get cooldown() { return tourCoolDownDT; },
    get planetViews() { return planets.length; },
    get codeCount() { return viewCodeList().length; },
    get sunEvent() { return sunObj ? sunObj.eventState : -1; },
  };
  function rotYV(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; }
  function rotXV(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; }
  function rotZUp(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; }

  function setCameraVectors(code, out) {
    const v9 = 2 * (screenOffset - 0.5);
    const camAngle = 0.3 * v9 * Math.PI;
    const camHeight = starScale * (20 + 15 * v9);
    const camDistance = starScale * (-(120 + 30 * v9));
    let eye, target = [0, 0, 0], up = [0, 1, 0];
    switch (code) {
      case -2: eye = rotYV([0, camHeight, camDistance], camAngle); break;
      case -3:
        eye = rotYV([0, 0, starScale * 150 * (1 + 0.5 * screenOffset)], 0.02 * simTime * TWO_PI);
        up = [1, 0, 0]; break;
      case -4: eye = [0, -1.5 * camDistance, 0]; up = [1, 0, 0]; break; // 原版 -1.5*cameraDistance
      case -5:
        eye = rotYV([0, 5 * camHeight, 2 * camDistance], camAngle + Math.PI / 4);
        target = [0, 0, 100]; break;
      case -6:
        eye = rotYV([0, 5 * camHeight, 2 * camDistance], camAngle + Math.PI / 4);
        target = [0, 0, 100]; up = rotZUp([0, 1, 0], Math.PI / 4); break;
      case -7:
        eye = rotXV(rotYV([0, 5 * camHeight, 2 * camDistance], 0.02 * simTime * TWO_PI), Math.sin(0.02 * simTime) * Math.PI / 4);
        target = [0, 0, 2 * starScale * 15]; break;
      case -8: {
        if (!cometObj) return setCameraVectors(-7, out);
        const cp = cometObj.pos, v6 = 0.3 * 32;
        const off = [(6 + 5 * screenOffset) * v6, (1 + 2 * screenOffset) * v6, 0];
        const ro = rotXV(rotYV(off, -simTime * 0.15708), Math.sin(0.02 * simTime) * Math.PI / 4);
        eye = [cp[0] + ro[0], cp[1] + ro[1], cp[2] + ro[2]];
        target = cp.slice(); break;
      }
      case -1: // 原版 -1 落 setCameraVectors 的 default 分支（与 -5 同族的斜角俯瞰）
        eye = rotYV([0, 5 * camHeight, 2 * camDistance], camAngle + Math.PI / 4);
        target = [0, 0, 100]; break;
      default: {
        // 原版 p15 >= 0：planets[p15] 的随行视角，每颗行星各占一个 cameraView 码
        const p = code >= 0 ? planets[code % planets.length] : null;
        if (!p) { eye = rotYV([0, camHeight, camDistance], camAngle); break; }
        const away = V.norm(p.pos), side = rotYV(V.mul(away, -1), 0.62 + viewAngleOffset);
        const el = U.clamp(0.26 + viewElevationOffset, -0.6, 1.1), dist = (p.size * 4.6 + 2) * viewZoom;
        eye = V.add(p.pos, V.add(V.mul(side, Math.cos(el) * dist), [0, Math.sin(el) * dist, 0]));
        target = p.pos.slice();
        break;
      }
    }
    // 行星随行视角自带 viewZoom / viewAngleOffset，只有全局视角才追加交互偏移
    if (viewAngleOffset && code < 0) eye = V.add(target, rotYV(V.sub(eye, target), viewAngleOffset));
    if (viewZoom !== 1 && code < 0) eye = V.add(target, V.mul(V.sub(eye, target), viewZoom));
    if (config.wander && code !== -8) {
      const d = V.len(V.sub(eye, target)), amp = U.clamp(d / 45, 0, 1) * 3.5 * starScale;
      eye = V.add(eye, [Math.sin(simTime * 0.13) * amp, Math.sin(simTime * 0.09) * amp * 0.6, Math.cos(simTime * 0.11) * amp]);
    }
    out.eye = eye; out.target = target; out.up = up;
  }

  function slerpDir(a, b, t) {
    a = V.norm(a); b = V.norm(b);
    const d = U.clamp(V.dot(a, b), -1, 1);
    if (d > 0.9995) return V.norm(V.lerp(a, b, t));
    const th = Math.acos(d), s = Math.sin(th);
    const ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
    return [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
  }
  function blendCam(a, b, t) {
    const target = V.lerp(a.target, b.target, t);
    const da = V.sub(a.eye, a.target), db = V.sub(b.eye, b.target);
    const ra = V.len(da), rb = V.len(db);
    return { eye: V.add(target, V.mul(slerpDir(da, db, t), ra + (rb - ra) * t)), target, up: V.norm(V.lerp(a.up, b.up, t)) };
  }
  // 原版 cameraView 码空间：[-8..-1] 全局视角 + [0..planets.length-1] 每颗行星随行
  // （randomCameraView = nextInt(planets.length + 8) - 8；switchCamera -48/-49 在此区间 ±1 循环）
  function enabledCode(c) {
    if (c < -8 || c >= planets.length) return false;
    return !(c === -8 && !config.comet); // disabledView(-8)：彗星关闭时排除彗星伴飞
  }
  function viewCodeList() {
    const a = [];
    for (let c = -8; c < planets.length; c++) if (enabledCode(c)) a.push(c);
    return a;
  }
  function viewLabel(code) {
    const v = VIEWS.find((x) => x.code === code);
    return v ? v.label : '行星随行 · ' + (code + 1);
  }
  function gotoCode(code, silent, dur) {
    const from = { eye: cam.pos.slice(), target: cam.target.slice(), up: cam.up.slice() };
    lastView = cameraView;
    view.index = VIEWS.findIndex((v) => v.code === code); // 行星视角为 -1
    view.lastSwitch = performance.now();
    cameraView = code;
    if (code >= 0) view.rideIdx = code % planets.length;
    const d = dur == null ? config.transitionTime : dur;
    if (d > 0.05) { trans = { t0: performance.now(), dur: d, from }; cameraTransitioning = true; transitionDT = 0; }
    else { trans = null; cameraTransitioning = false; }
    if (!silent) toast('视角 · ' + viewLabel(code), 1500);
  }
  function gotoView(idx, silent, dur) { gotoCode(VIEWS[idx].code, silent, dur); }
  function nextView(step, auto) {
    if (nova.active) return;
    if (!auto) {
      // 原版 tap → switchCamera(-48/-49)：在完整码空间上 ±1（含逐个行星），用 preferredTransitionTime
      tourCoolDownDT = 3; // 原版 1077936128 = 3.0
      stepView(step || 1);
      return;
    }
    // 原版 startNextTourTransition()：随机选一个与当前不同的视角，过渡 10 + random*5 秒
    const pool = viewCodeList().filter((c) => c !== cameraView);
    if (!pool.length) return;
    gotoCode(pool[Math.floor(Math.random() * pool.length)], true, 10 + Math.random() * 5);
  }
  function stepView(dir) {
    if (!planets.length) return;
    let c = cameraView;
    for (let n = 0; n < 16; n++) {
      c += dir > 0 ? 1 : -1;
      if (c > planets.length - 1) c = -8;       // 原版 -48 回绕
      if (c < -8) c = planets.length - 1;      // 原版 -49 回绕
      if (enabledCode(c)) { gotoCode(c, false); return; }
    }
  }
  function updateCamera(now) {
    screenOffset = 0.5;
    const raw = { eye: [0, 0, 0], target: [0, 0, 0], up: [0, 1, 0] };
    setCameraVectors(cameraView, raw);
    let out = raw;
    if (trans) {
      const k = (now - trans.t0) / (trans.dur * 1000);
      out = blendCam(trans.from, raw, U.cubicIO(U.clamp(k, 0, 1), 0, 1, 1));
      // 原版 transitionDT 从 -4 重新开始累加，停留计时从过渡结束后起算
      if (k >= 1) { trans = null; cameraTransitioning = false; transitionDT = -1; view.lastSwitch = now; }
      else transitionDT = k * config.transitionTime;
    }
    cam.pos = out.eye.slice(); cam.target = out.target.slice(); cam.up = out.up.slice();
  }

  /* =========================================================
   * 7. 音频与 Wallpaper Engine 集成
   * ======================================================= */
  const audio = { mode: 'off', ctx: null, analyser: null, stream: null, el: null, freq: null, timeData: null, bass: 0, treble: 0, wave: new Float32Array(32) };
  const WE_SIM = /[?&]wesim=1/.test(location.search);
  if (WE_SIM && typeof window.wallpaperRegisterAudioListener !== 'function') {
    window.wallpaperRegisterAudioListener = function (cb) { window.__weAudioCb = cb; };
  }
  const WE = { active: typeof window.wallpaperRegisterAudioListener === 'function', sim: WE_SIM, paused: false, hasAudio: false, lastTime: 0, L: new Float32Array(64), R: new Float32Array(64), peak: 0.08, bass: 0, treble: 0, wave: new Float32Array(32) };
  let weSimLast = 0;
  function weSimTick(now) {
    if (now - weSimLast < 33) return;
    weSimLast = now;
    const cb = window.__weAudioCb;
    if (typeof cb !== 'function') return;
    const t = now / 1000, bps = 112 / 60, beat = (t * bps) % 1, kick = Math.exp(-beat * 6.5);
    const arr = WE._simArr || (WE._simArr = new Float32Array(128));
    for (let i = 0; i < 64; i++) {
      let l = 0.02 + 0.03 * Math.sin(t * 5 + i * 1.7) ** 2 + kick * 1.5 * Math.exp(-i * 0.42)
        + 0.5 * Math.abs(Math.sin(t * 3.1 + i * 0.4)) * Math.exp(-Math.abs(i - 16) * 0.13)
        + kick * 0.9 * Math.exp(-Math.abs(i - 42) * 0.14) * Math.abs(Math.sin(t * 11 + i));
      arr[i] = Math.max(0, l) + 0.04;
      arr[64 + i] = Math.max(0, l * (0.8 + 0.3 * Math.sin(t * 1.3 + i * 0.05))) + 0.04;
    }
    cb(arr);
  }
  function weAudioListener(audioArray) {
    if (!audioArray || !audioArray.length) return;
    const half = audioArray.length >> 1;
    for (let i = 0; i < 64; i++) {
      const bi = Math.min(half - 1, Math.floor((i * half) / 64));
      const l = Number(audioArray[bi]), r = Number(audioArray[Math.min(audioArray.length - 1, half + bi)]);
      WE.L[i] = (l > 0 && isFinite(l)) ? Math.min(l, 8) : 0;
      WE.R[i] = (r > 0 && isFinite(r)) ? Math.min(r, 8) : 0;
    }
    WE.hasAudio = true; WE.lastTime = performance.now();
  }
  if (WE.active) { try { window.wallpaperRegisterAudioListener(weAudioListener); } catch (e) { WE.active = false; } }

  const WE_PROPS = {
    starcolor: { key: 'starColor', map: (v) => String(U.clamp(parseInt(v, 10) || 0, 0, 7)) },
    starsize: { key: 'starSize', map: (v) => U.clamp(Number(v) / 100, 0.7, 1.7) },
    orbitalspeed: { key: 'orbitalSpeed', map: (v) => U.clamp(Number(v) / 100, 0, 3) },
    spinspeed: { key: 'spinSpeed', map: (v) => U.clamp(Number(v) / 100, 0, 3) },
    systemscale: { key: 'systemScale', map: (v) => U.clamp(Number(v) / 100, 0.75, 1.4) },
    viewinterval: { key: 'viewInterval', map: (v) => U.clamp(Number(v), 6, 90) },
    transition: { key: 'transitionTime', map: (v) => U.clamp(Number(v) / 10, 0.3, 6) },
    random: { key: 'randomSystem', bool: true },
    starsurface: { key: 'starDetail', bool: true },
    flares: { key: 'flares', bool: true },
    clouds: { key: 'clouds', bool: true },
    asteroids: { key: 'asteroids', bool: true },
    comet: { key: 'comet', bool: true },
    orbitrings: { key: 'orbitRings', bool: true },
    ringshadow: { key: 'ringShadow', bool: true },
    starfield: { key: 'stars', bool: true },
    nebula: { key: 'nebula', bool: true },
    lensflare: { key: 'lensFlare', bool: true },
    flareextras: { key: 'flareExtras', bool: true },
    autoviews: { key: 'autoViews', bool: true },
    tapsupernova: { key: 'tapSupernova', bool: true },
    dragrotate: { key: 'dragRotate', bool: true },
    wander: { key: 'wander', bool: true },
    vizpulse: { key: 'vizPulse', bool: true },
    vizwave: { key: 'vizWave', bool: true },
    showgear: { key: 'showGear', bool: true },
    showfps: { key: 'showFps', bool: true },
    fpslimit: { key: 'fpsLimit', map: (v) => (v === 'auto' || v === '' ? 'auto' : U.clamp(Math.round(Number(v) || 0), 0, 240)) },
  };

  function applyGearVisibility() {
    document.body.classList.toggle('no-gear', !config.showGear);
    document.body.classList.toggle('gear-on', !!config.showGear);
    if (config.showGear) document.body.classList.remove('gear-force');
  }
  function syncUIKey(key) {
    const el = document.querySelector('[data-key="' + key + '"]');
    if (!el) return;
    if (el.type === 'checkbox') el.checked = !!config[key];
    else { el.value = config[key]; if (el.type === 'range') syncRange(el); }
  }
  let wePausedHandler = null, pendingWEProps = null;
  window.wallpaperPropertyListener = {
    applyUserProperties(props) {
      if (!props) return;
      if (!sys) { pendingWEProps = Object.assign(pendingWEProps || {}, props); return; }
      let rebuild = false;
      for (const name in props) {
        const def = WE_PROPS[name];
        if (!def) continue;
        const raw = props[name] ? props[name].value : undefined;
        if (raw === undefined || raw === null) continue;
        const val = def.bool ? (raw === true || raw === 'true' || raw === 1 || raw === '1') : def.map(raw);
        if (def.key === 'randomSystem' && config.randomSystem !== val) rebuild = true;
        config[def.key] = val;
        syncUIKey(def.key);
        if (def.key === 'showGear') applyGearVisibility();
        if (def.key === 'showFps') applyFpsVisibility();
        if (def.key === 'fpsLimit') onFpsLimitChanged();
        if (def.key === 'flareExtras' && lensFlare) lensFlare.applyOptions();
      }
      saveConfig();
      if (rebuild) { nova.active = false; rebuildSystem(config.randomSystem); }
    },
    applyGeneralProperties(props) {
      if (!props || props.fps === undefined || props.fps === null) return;
      const v = Number(props.fps);
      if (isFinite(v) && v > 0) { weGeneralFps = U.clamp(Math.round(v), 2, 240); onFpsLimitChanged(); }
    },
    setPaused(paused) { WE.paused = !!paused; if (wePausedHandler) wePausedHandler(WE.paused); },
  };

  function stopMusic() {
    try {
      if (audio.stream) audio.stream.getTracks().forEach((t) => t.stop());
      if (audio.el) { audio.el.pause(); audio.el.removeAttribute('src'); audio.el.load(); }
      if (audio.ctx) audio.ctx.close();
    } catch (e) {}
    audio.ctx = null; audio.analyser = null; audio.stream = null; audio.el = null;
    audio.freq = null; audio.timeData = null; audio.mode = 'off';
    audio.bass = 0; audio.treble = 0; audio.wave.fill(0);
    elMusicNote.textContent = '内置节拍演示可直接体验律动效果；麦克风需在 localhost 或 https 下使用。';
  }
  function attachAnalyser(ctx, src) {
    const an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.78;
    src.connect(an);
    audio.ctx = ctx; audio.analyser = an;
    audio.freq = new Uint8Array(an.frequencyBinCount); audio.timeData = new Float32Array(an.fftSize);
  }
  async function setMusicSource(name) {
    stopMusic(); config.musicSource = name;
    if (name === 'demo') { audio.mode = 'demo'; elMusicNote.textContent = '正在播放内置合成节拍（112 BPM）。'; return; }
    if (name === 'file') { elFile.value = ''; elFile.click(); return; }
    if (name === 'mic') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('不支持麦克风'); elMusic.value = 'off'; config.musicSource = 'off'; return; }
      try {
        const st = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        attachAnalyser(ctx, ctx.createMediaStreamSource(st));
        audio.stream = st; audio.mode = 'mic';
      } catch (err) { toast('无法访问麦克风'); elMusic.value = 'off'; config.musicSource = 'off'; }
    }
  }
  function onAudioFilePicked() {
    const f = elFile.files && elFile.files[0];
    if (!f) { elMusic.value = 'off'; config.musicSource = 'off'; return; }
    try {
      const el = new Audio(URL.createObjectURL(f)); el.loop = true;
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaElementSource(el);
      attachAnalyser(ctx, src); src.connect(ctx.destination);
      el.play().catch(() => {});
      audio.el = el; audio.mode = 'file'; elMusicNote.textContent = '正在播放：' + f.name + '（循环）。';
    } catch (e) { toast('无法播放该音频文件'); elMusic.value = 'off'; config.musicSource = 'off'; }
  }
  function updateAudio(nowSec) {
    let bassT = 0, trebleT = 0;
    const wt = audio._wt || (audio._wt = new Float32Array(32));
    const fresh = WE.active && WE.hasAudio && (performance.now() - WE.lastTime < 700);
    if (fresh) {
      let pk = 0.01;
      for (let i = 0; i < 64; i++) { if (WE.L[i] > pk) pk = WE.L[i]; if (WE.R[i] > pk) pk = WE.R[i]; }
      WE.peak = Math.max(pk, WE.peak * 0.994, 0.06);
      const inv = 1 / WE.peak;
      let bs = 0, ts = 0;
      for (let i = 0; i < 6; i++) bs += (WE.L[i] + WE.R[i]) * 0.5;
      for (let i = 24; i < 64; i++) ts += (WE.L[i] + WE.R[i]) * 0.5;
      bassT = U.clamp(Math.pow(bs / 6 * inv, 1.1), 0, 1);
      trebleT = U.clamp(Math.pow(ts / 40 * inv, 1.05), 0, 1);
      for (let i = 0; i < 32; i++) {
        const a = (WE.L[i * 2] + WE.R[i * 2] + WE.L[i * 2 + 1] + WE.R[i * 2 + 1]) * 0.25 * inv;
        wt[i] = U.clamp((a - 0.42) * 1.9, -1, 1) * (0.35 + 0.65 * Math.min(1, Math.max(bassT, trebleT) * 1.2));
      }
    } else if (audio.mode === 'demo') {
      const bps = 112 / 60, beat = (nowSec * bps) % 1, bar = Math.floor(nowSec * bps) % 8, kick = Math.exp(-beat * 6.5);
      const offbeat = Math.exp(-(((nowSec * bps * 2) % 1)) * 9) * 0.35;
      bassT = U.clamp(kick * (bar % 2 === 0 ? 1 : 0.72) * 0.85 + 0.08 + (bar === 3 ? offbeat : 0), 0, 1);
      trebleT = U.clamp(Math.exp(-(((nowSec * bps * 4) % 1)) * 10) * (0.35 + 0.45 * Math.abs(Math.sin(nowSec * 1.7))), 0, 1);
      for (let i = 0; i < 32; i++) wt[i] = bassT * Math.sin(i * 0.46 + nowSec * 5.2) * 0.8 + trebleT * Math.sin(i * 1.31 - nowSec * 3.1) * 0.55;
    } else if (audio.analyser && audio.mode !== 'off') {
      const an = audio.analyser; an.getByteFrequencyData(audio.freq); an.getFloatTimeDomainData(audio.timeData);
      let s = 0, h = 0;
      for (let i = 1; i <= 9; i++) s += audio.freq[i];
      for (let i = 48; i <= 140; i++) h += audio.freq[i];
      bassT = Math.pow(s / (9 * 255), 1.25); trebleT = Math.pow(h / (93 * 255), 1.1);
      for (let i = 0; i < 32; i++) wt[i] = audio.timeData[Math.floor(i * 32)] * 1.3;
    } else wt.fill(0);
    audio.bass += (bassT - audio.bass) * 0.3;
    audio.treble += (trebleT - audio.treble) * 0.3;
    for (let i = 0; i < 32; i++) audio.wave[i] += (wt[i] - audio.wave[i]) * 0.4;
  }
  function musicLive() { return WE.active || audio.mode !== 'off'; }

  /* =========================================================
   * 8. 渲染主流程
   * ======================================================= */
  let W = 1, H = 1, renderScale = 1;
  function resize(force) {
    const cssW = Math.max(1, window.innerWidth), cssH = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5) * renderScale;
    let w = Math.max(2, Math.round(cssW * dpr)), h = Math.max(2, Math.round(cssH * dpr));
    const MAXDIM = 2560;
    if (Math.max(w, h) > MAXDIM) { const k = MAXDIM / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
    if (!force && w === W && h === H) return;
    W = w; H = h; canvas.width = W; canvas.height = H;
  }
  function drawSetup() {
    const aspect = W / H, v7 = 0.5;
    let l = -aspect * v7, r = aspect * v7, b = -v7, t = v7;
    if (aspect > 1) { l /= aspect; r /= aspect; b /= aspect; t /= aspect; }
    const near = 1, far = 5000;
    projMat = new Float32Array([
      2 * near / (r - l), 0, 0, 0,
      0, 2 * near / (t - b), 0, 0,
      (r + l) / (r - l), (t + b) / (t - b), -(far + near) / (far - near), -1,
      0, 0, -2 * far * near / (far - near), 0,
    ]);
    viewMat = M.lookAt(cam.pos, cam.target, cam.up);
    vpMat = M.multiply(projMat, viewMat);
    updateFrustumPlanes();
    const view = V.norm(V.sub(cam.pos, cam.target));
    let vertical = cam.up.slice();
    let horizontal = V.cross(vertical, view);
    vertical = V.cross(view, horizontal);
    horizontal = V.norm(horizontal); vertical = V.norm(vertical);
    camBasis.right = horizontal; camBasis.up = vertical; camBasis.back = view;
    camBasis.faceVec = [V.dot(horizontal, cam.pos), V.dot(vertical, cam.pos), V.dot(view, cam.pos)];
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  }
  function postDrawSetup() {
    const sunVP = M.project(vpMat, [0, 0, 0]);
    for (const p of planets) {
      const pVP = M.project(vpMat, p.pos);
      p.atmo.rot[2] = (sunVP[2] >= 1 ? 1 : -1) * 57.295769 * Math.atan2(sunVP[0] - pVP[0], sunVP[1] - pVP[1]);
    }
  }
  function drawScene(dt) {
    if (asteroids) {
      for (let i = 0; i < asteroids.children.length; i++) {
        // 原版 CelestialController.updateScene：rotation().z -= asteroidSpinSpeed * (7-i) * dt
        // rotation 单位是度，原版没有做弧度→度转换，baseOrbitalSpeed(0.08) 直接当度/秒用，
        // 因此小行星带极慢（内圈约 0.56°/s，一圈约 10.7 分钟）。切勿再乘 R2D，会快 57 倍。
        asteroids.children[i].rot[2] = (asteroids.children[i].rot[2] - (asteroids.spin || 0) * (7 - i) * dt) % 360;
      }
    }
    drawObj(scene, identity, dt);
  }
  function render(dt) {
    if (starfield) starfield.pos = cam.pos.slice();
    if (nebula) nebula.pos = cam.pos.slice();
    drawSetup();
    postDrawSetup();
    drawScene(dt);
  }

  /* =========================================================
   * 9. 构建 / 重建星系
   * ======================================================= */
  function rebuildSystem(random) {
    const fixed = /[?&]seed=(\d+)/.exec(location.search);
    sysSeed = fixed ? (parseInt(fixed[1], 10) | 0) : (Math.random() * 0x7fffffff) | 0;
    const r = U.rng(sysSeed);
    const starIdx = U.clamp(parseInt(config.starColor, 10) || 0, 0, 7);
    sys = buildSystem(Object.assign({}, config, { starColor: String(starIdx) }), r);
    nebTexId = sys.nebulaIdx === 0 ? 'nebula' : (sys.nebulaIdx === 1 ? 'nebula2' : 'nebula3');
    setupScene();
    updateCamera(performance.now());
  }

  /* =========================================================
   * 10. 交互
   * ======================================================= */
  const ptr = { down: false, id: -1, lastX: 0, lastY: 0, moved: 0, t0: 0 };
  function sunScreenPos() {
    const sp = M.project(vpMat, [0, 0, 0]);
    const x = (sp[0] * 0.5 + 0.5) * window.innerWidth;
    const y = (1 - (sp[1] * 0.5 + 0.5)) * window.innerHeight;
    const pixR = (sunScale / Math.max(0.1, V.len(cam.pos))) / Math.tan(53.13 * Math.PI / 360) * (window.innerHeight * 0.5);
    return { x, y, r: pixR, front: sp[3] > 0.1 };
  }
  function handleTap(cx, cy) {
    const w = window.innerWidth, h = window.innerHeight;
    if (config.tapSupernova && sunObj) {
      if (sunObj.eventState !== 0) return; // 原版太阳事件进行中：本次点击不切视角
      const s = sunScreenPos();
      const hitR = Math.max(s.r * 1.25, Math.min(w, h) * 0.07);
      // 原版判定为屏幕中心 ±0.1 归一化区域；另外保留"点太阳本体"这一直观命中
      const centerHit = Math.abs(cx / w - 0.5) < 0.1 && Math.abs(cy / h - 0.5) < 0.1;
      if (centerHit || (s.front && Math.hypot(cx - s.x, cy - s.y) < hitR)) {
        triggerSupernova();
        tourCoolDownDT = 10;                              // 原版 1092616192 = 10.0
        if (cameraView !== -1) gotoCode(-1, true, 2);    // switchCamera(-1, lastView, 2.0)
        return;
      }
    }
    if (nova.active) return;
    // 原版横屏按左右半屏、竖屏按上下半屏（方向相反）决定 -48 前进 / -49 后退
    const forward = w >= h ? cx > w / 2 : cy < h / 2;
    nextView(forward ? 1 : -1);
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    ptr.down = true; ptr.id = e.pointerId;
    ptr.lastX = e.clientX; ptr.lastY = e.clientY;
    ptr.moved = 0; ptr.t0 = performance.now();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    pokeUI();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!ptr.down || e.pointerId !== ptr.id) { pokeUI(); return; }
    const dx = e.clientX - ptr.lastX, dy = e.clientY - ptr.lastY;
    ptr.lastX = e.clientX; ptr.lastY = e.clientY;
    ptr.moved += Math.abs(dx) + Math.abs(dy);
    if (config.dragRotate && !trans) {
      viewAngleOffset -= dx * 0.0052;
      viewElevationOffset = U.clamp(viewElevationOffset + dy * 0.0042, -1.25, 1.25);
    }
  });
  function endPointer(e) {
    if (!ptr.down || e.pointerId !== ptr.id) return;
    ptr.down = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    if (ptr.moved < 9 && performance.now() - ptr.t0 < 480) handleTap(e.clientX, e.clientY);
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); viewZoom = U.clamp(viewZoom * Math.exp(e.deltaY * 0.0011), 0.42, 2.8); pokeUI(); }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); nextView(1); }
    else if (k === 's' || k === 'S') triggerSupernova();
    else if (k === 'h' || k === 'H') toggleUI();
    else if (k === 'p' || k === 'P') toggleFps();
    else if (k === 'f' || k === 'F') toggleFullscreen();
    else if (k >= '1' && k <= '8') gotoView(parseInt(k, 10) - 1);
    else if (k === 'Escape' && elPanel.classList.contains('open')) setPanel(false);
  });
  function toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen && document.exitFullscreen().catch(() => {});
  }
  let uiHidden = false;
  function toggleUI() {
    uiHidden = !uiHidden;
    document.body.classList.toggle('hud-off', uiHidden);
    if (uiHidden) { setPanel(false); elGear.classList.add('hidden'); elHint.classList.remove('show'); document.body.classList.remove('gear-force'); bodyIdle(true); }
    else { if (!config.showGear) document.body.classList.add('gear-force'); bodyIdle(false); pokeUI(); }
  }
  let idleTimer = 0;
  function bodyIdle(on) { document.body.classList.toggle('idle', !!on && !elPanel.classList.contains('open')); }
  function pokeUI() {
    if (uiHidden) return;
    elGear.classList.remove('hidden'); bodyIdle(false);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!elPanel.classList.contains('open') && !ptr.down) {
        bodyIdle(true); elGear.classList.add('hidden');
        if (!config.showGear) document.body.classList.remove('gear-force');
      }
    }, 4200);
  }
  window.addEventListener('pointermove', pokeUI, { passive: true });
  window.addEventListener('pointerdown', pokeUI, { passive: true });

  /* =========================================================
   * 11. 设置面板
   * ======================================================= */
  let barDrag = null, panDrag = null, dragClickGuard = false;
  function updatePanelScrollbar() {
    if (!elPanelBody || !elPanelBar || !elPanelThumb) return;
    const max = elPanelBody.scrollHeight - elPanelBody.clientHeight;
    if (max <= 1) { elPanelBar.classList.remove('show'); return; }
    elPanelBar.classList.add('show');
    const trackH = elPanelBar.clientHeight;
    if (trackH <= 0) return;
    const thumbH = Math.min(trackH, Math.max(28, trackH * elPanelBody.clientHeight / elPanelBody.scrollHeight));
    elPanelThumb.style.height = thumbH + 'px';
    elPanelThumb.style.transform = 'translateY(' + ((elPanelBody.scrollTop / max) * (trackH - thumbH)).toFixed(1) + 'px)';
  }
  if (elPanelBody && elPanelBar && elPanelThumb) {
    elPanelBar.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const tr = elPanelBar.getBoundingClientRect(), th = elPanelThumb.getBoundingClientRect();
      const span = tr.height - th.height, max = elPanelBody.scrollHeight - elPanelBody.clientHeight;
      if (span <= 0 || max <= 0) return;
      e.preventDefault(); e.stopPropagation();
      if (e.clientY < th.top || e.clientY > th.bottom) elPanelBody.scrollTop = (U.clamp(e.clientY - tr.top - th.height / 2, 0, span) / span) * max;
      barDrag = { id: e.pointerId, startY: e.clientY, startScroll: elPanelBody.scrollTop, span, max };
      elPanelBar.classList.add('dragging'); updatePanelScrollbar();
    });
    window.addEventListener('pointermove', (e) => {
      if (!barDrag || e.pointerId !== barDrag.id) return;
      elPanelBody.scrollTop = U.clamp(barDrag.startScroll + (e.clientY - barDrag.startY) / barDrag.span * barDrag.max, 0, barDrag.max);
      updatePanelScrollbar();
    }, { passive: true });
    elPanelBody.addEventListener('pointerdown', (e) => {
      if (barDrag || panDrag || e.pointerType !== 'mouse' || e.button !== 0) return;
      if (e.target.closest && e.target.closest('input, select, button, textarea, a')) return;
      if (elPanelBody.scrollHeight - elPanelBody.clientHeight <= 1) return;
      dragClickGuard = false;
      panDrag = { id: e.pointerId, startY: e.clientY, startScroll: elPanelBody.scrollTop, moved: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (!panDrag || e.pointerId !== panDrag.id) return;
      const dy = e.clientY - panDrag.startY;
      if (!panDrag.moved) { if (Math.abs(dy) < 4) return; panDrag.moved = true; elPanelBody.classList.add('dragging'); }
      elPanelBody.scrollTop = U.clamp(panDrag.startScroll - dy, 0, elPanelBody.scrollHeight - elPanelBody.clientHeight);
      updatePanelScrollbar();
    }, { passive: true });
    function endPanelDrag(e) {
      if (barDrag && e.pointerId === barDrag.id) { barDrag = null; elPanelBar.classList.remove('dragging'); updatePanelScrollbar(); }
      if (panDrag && e.pointerId === panDrag.id) { if (panDrag.moved) dragClickGuard = true; panDrag = null; elPanelBody.classList.remove('dragging'); }
    }
    window.addEventListener('pointerup', endPanelDrag);
    window.addEventListener('pointercancel', endPanelDrag);
    elPanelBody.addEventListener('click', (e) => { if (!dragClickGuard) return; dragClickGuard = false; e.preventDefault(); e.stopPropagation(); }, true);
    elPanelBody.addEventListener('scroll', updatePanelScrollbar, { passive: true });
    window.addEventListener('resize', updatePanelScrollbar);
    if (typeof ResizeObserver === 'function') new ResizeObserver(updatePanelScrollbar).observe(elPanelBody);
  }
  function setPanel(open) {
    elPanel.classList.toggle('open', open);
    elPanel.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) { bodyIdle(false); elGear.classList.remove('hidden'); requestAnimationFrame(updatePanelScrollbar); }
    else {
      if (!config.showGear) document.body.classList.remove('gear-force');
      barDrag = panDrag = null; dragClickGuard = false;
      elPanelBar.classList.remove('dragging'); elPanelBody.classList.remove('dragging');
    }
    pokeUI();
  }
  elGear.addEventListener('click', () => setPanel(!elPanel.classList.contains('open')));
  elClose.addEventListener('click', () => setPanel(false));

  const FMT = {
    starSize: (v) => v.toFixed(2) + '×', orbitalSpeed: (v) => v.toFixed(2) + '×',
    spinSpeed: (v) => v.toFixed(2) + '×', systemScale: (v) => v.toFixed(2) + '×',
    viewInterval: (v) => v.toFixed(0) + 's', transitionTime: (v) => v.toFixed(1) + 's',
  };
  function syncRange(input) {
    const key = input.dataset.key, v = parseFloat(input.value);
    const out = input.parentElement.querySelector('output');
    if (out) out.textContent = FMT[key] ? FMT[key](v) : v;
    input.style.setProperty('--p', (((v - input.min) / (input.max - input.min)) * 100).toFixed(1) + '%');
  }
  function bindUI() {
    document.querySelectorAll('[data-key]').forEach((el) => {
      const key = el.dataset.key;
      if (el.type === 'checkbox') {
        el.checked = !!config[key];
        el.addEventListener('change', () => {
          config[key] = el.checked; saveConfig();
          if (key === 'showGear') { applyGearVisibility(); toast(config.showGear ? '已显示设置按钮' : '已隐藏设置按钮（按 H 可临时唤出）', 1800); }
          else if (key === 'showFps') { applyFpsVisibility(); toast(config.showFps ? '已显示 FPS 悬浮窗' : '已隐藏 FPS 悬浮窗', 1600); }
          else if (key === 'flareExtras') { if (lensFlare) lensFlare.applyOptions(); }
          else if (key === 'randomSystem') { nova.active = false; rebuildSystem(config.randomSystem); toast(config.randomSystem ? '已切换为随机太阳系' : '已恢复标准太阳系', 1600); }
          else if (['stars', 'nebula', 'comet', 'asteroids', 'orbitRings', 'flares', 'lensFlare', 'clouds', 'ringShadow'].includes(key)) rebuildSystem(config.randomSystem);
        });
      } else if (el.tagName === 'SELECT') {
        el.value = config[key];
        el.addEventListener('change', () => {
          config[key] = el.value; saveConfig();
          if (key === 'fpsLimit') onFpsLimitChanged();
          if (key === 'starColor' && sys) {
            const col = STAR_COLORS[U.clamp(parseInt(el.value, 10) || 0, 0, 7)];
            sys.starTones = sunTones(col);
            sunObj.sunColors = sys.starTones;
            sunObj.sun.color = col.concat([1]); sunObj.shine.color = col.concat([1]);
            solarFlares.color = col.concat([1]); sunDiff = col.slice();
            if (lensFlare) lensFlare.updateColors();
          }
        });
      } else if (el.type === 'range') {
        el.value = config[key]; syncRange(el);
        el.addEventListener('input', () => {
          config[key] = parseFloat(el.value); syncRange(el); saveConfig();
          if (key === 'starSize') rebuildSystem(config.randomSystem);
        });
      }
    });
    elMusic.value = 'off';
    elMusic.addEventListener('change', () => setMusicSource(elMusic.value));
    elFile.addEventListener('change', onAudioFilePicked);
    elRandom.addEventListener('click', () => { nova.active = false; rebuildSystem(true); toast('已生成新的随机星系', 1600); });
    elReset.addEventListener('click', () => { try { localStorage.removeItem(STORE_KEY); } catch (e) {} location.reload(); });
    updatePanelScrollbar();
  }

  /* =========================================================
   * 12. 主循环
   * ======================================================= */
  let started = false, lastT = 0, rafId = 0, frameCount = 0, slowAcc = 0, fastAcc = 0, fpsAcc = 0, fpsFrames = 0, statTimer = 0;

  /* ---- FPS 悬浮窗统计（用真实帧间隔，不受模拟 dt 的 0.1s 截断影响） ---- */
  const FG_W = 148, FG_H = 38;
  const fgCtx = elFpsGraph ? elFpsGraph.getContext('2d') : null;
  if (fgCtx) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    elFpsGraph.width = Math.round(FG_W * dpr); elFpsGraph.height = Math.round(FG_H * dpr);
    fgCtx.scale(dpr, dpr);
  }
  const fpsHistory = [];
  const frameMsRing = new Float32Array(180);
  let frameMsCount = 0, frameMsPos = 0;

  function applyFpsVisibility() {
    if (!elFps) return;
    elFps.hidden = !config.showFps;
    elFps.setAttribute('aria-hidden', config.showFps ? 'false' : 'true');
    if (config.showFps) { fpsHistory.length = 0; drawFpsGraph(0); }
  }
  function toggleFps() {
    config.showFps = !config.showFps;
    applyFpsVisibility(); syncUIKey('showFps'); saveConfig();
    toast(config.showFps ? '已显示 FPS（按 P 隐藏）' : '已隐藏 FPS（按 P 显示）', 1600);
  }
  function fpsColor(fps) { return fps >= 55 ? '#7ee0a8' : fps >= 30 ? '#ffc76b' : '#ff7b72'; }
  function drawFpsGraph(cur) {
    if (!fgCtx) return;
    const c = fgCtx, n = fpsHistory.length;
    c.clearRect(0, 0, FG_W, FG_H);
    c.fillStyle = 'rgba(255,255,255,0.03)'; c.fillRect(0, 0, FG_W, FG_H);
    // 纵轴自适应：低帧率也能看清波动，高刷屏不会顶到边界
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, fpsHistory[i]);
    const cap = U.clamp(Math.ceil(peak * 1.2 / 10) * 10, 20, 165);
    if (cap >= 60) {
      const y60 = Math.round(FG_H - (60 / cap) * FG_H) + 0.5;
      c.setLineDash([3, 3]); c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,0.2)';
      c.beginPath(); c.moveTo(0, y60); c.lineTo(FG_W, y60); c.stroke(); c.setLineDash([]);
    }
    if (n < 2) return;
    const col = fpsColor(cur || fpsHistory[n - 1]);
    // 最新样本固定在最右侧，历史向左滚动
    const pt = (i) => [FG_W - (n - 1 - i) / (72 - 1) * FG_W, FG_H - U.clamp(fpsHistory[i] / cap, 0, 1) * FG_H];
    c.beginPath(); c.moveTo(pt(0)[0], FG_H);
    for (let i = 0; i < n; i++) { const p = pt(i); c.lineTo(p[0], p[1]); }
    c.lineTo(pt(n - 1)[0], FG_H); c.closePath();
    c.fillStyle = cur >= 55 ? 'rgba(126,224,168,0.16)' : cur >= 30 ? 'rgba(255,199,107,0.16)' : 'rgba(255,123,114,0.16)';
    c.fill();
    c.beginPath();
    for (let i = 0; i < n; i++) { const p = pt(i); if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); }
    c.strokeStyle = col; c.lineWidth = 1.5; c.lineJoin = 'round'; c.stroke();
    const last = pt(n - 1);
    c.beginPath(); c.arc(last[0], last[1], 2.2, 0, TWO_PI); c.fillStyle = col; c.fill();
  }
  function updateFpsStats(fps) {
    if (!isFinite(fps) || fps <= 0) return;
    lastRenderedFps = fps;
    const ms = 1000 / fps;
    let low = 0;
    if (frameMsCount > 20) {
      const arr = Array.prototype.slice.call(frameMsRing, 0, frameMsCount);
      arr.sort((a, b) => a - b);
      low = 1000 / Math.max(arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.99))], 0.1);
    }
    const lim = effectiveFpsLimit();
    if (started) elStats.textContent = '实时 ' + fps.toFixed(0) + ' FPS · ' + ms.toFixed(1) + ' ms/帧 · 1% Low ' +
      (low ? low.toFixed(0) : '--') + ' FPS · 渲染 ' + W + '×' + H + ' · 缩放 ' + (renderScale * 100).toFixed(0) + '% · ' +
      (lim ? '上限 ' + lim + ' FPS' : '不限帧');
    if (!config.showFps || !elFps) return;
    elFps.className = 'fps' + (fps >= 55 ? '' : fps >= 30 ? ' mid' : ' bad');
    elFpsVal.textContent = fps.toFixed(0);
    elFpsMs.textContent = ms.toFixed(1) + ' ms';
    elFpsLow.textContent = '1% Low ' + (low ? low.toFixed(0) : '--');
    elFpsFoot.textContent = W + '×' + H + ' · ' + (renderScale * 100).toFixed(0) + '% · ' + (lim ? '限 ' + lim + ' FPS' : '不限');
    fpsHistory.push(fps);
    if (fpsHistory.length > 72) fpsHistory.shift();
    drawFpsGraph(fps);
  }

  /* 渲染循环调度：Chromium 在窗口被判定为无需合成时会停止下发 rAF
   * （内嵌预览实测约 33 帧后停发，visibilityState 仍为 visible，WE 也不会调 setPaused），
   * 只依赖 rAF 会让动画在 1~2 秒后整个冻结。看门狗检测到帧回调停摆就切到 setTimeout
   * 驱动并保持；试探 rAF 后切回会造成反复 400ms 空档，实测更卡，故只在壁纸真正
   * 暂停/恢复时才重置回 rAF。CSS 动画保活实测无效。 */
  let lastFrameAt = 0, fallbackTimer = 0, usingFallback = false;
  const STALL_MS = 1200, FALLBACK_MS = 16;

  function scheduleFrame() {
    if (WE.paused) return;
    if (usingFallback) fallbackTimer = setTimeout(() => { fallbackTimer = 0; frame(performance.now()); }, FALLBACK_MS);
    else rafId = requestAnimationFrame(frame);
  }
  function startLoop() {
    if (WE.paused || rafId || fallbackTimer) return;
    lastT = 0;
    scheduleFrame();
  }
  function stopLoop() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = 0; }
  }
  wePausedHandler = function (paused) {
    if (paused) stopLoop();
    else { usingFallback = false; startLoop(); } // 壁纸重新可见时给 rAF 一次机会
  };

  function watchDog() {
    if (WE.paused || !started || usingFallback) return;
    if (performance.now() - lastFrameAt < STALL_MS) return;
    usingFallback = true;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    scheduleFrame();
  }
  setInterval(watchDog, 200);

  function frame(now) {
    rafId = 0; fallbackTimer = 0;
    lastFrameAt = performance.now();
    if (WE.paused) return;
    // 单帧异常绝不能杀死渲染循环：finally 无条件续帧，异常本身仍会正常上报 console。
    // 历史上粒子 UV 越界就是靠"frame 抛异常 → 没排下一帧"表现为壁纸运行 2 秒后画面冻结。
    try { frameBody(now); } finally { scheduleFrame(); }
  }

  function frameBody(now) {
    // FPS 限制：每个 rAF 帧累加真实耗时，未达到 1/fps 间隔就只续帧、不更新不绘制
    fpsRafCount++;
    const limit = effectiveFpsLimit();
    if (limit > 0) {
      const t = now / 1000, interval = 1 / limit;
      const step = fpsLastT ? Math.min(t - fpsLastT, 1) : interval;
      fpsLastT = t;
      fpsThreshold += step;
      // 必须严格比较：留容差会让取模后仍接近 interval，导致连续放行超出上限
      if (fpsThreshold < interval) { return; }
      fpsThreshold %= interval; // 只保留余量，避免卡顿后堆积补帧
    } else { fpsLastT = 0; fpsThreshold = 0; }
    fpsFrameCount++;

    const rawDt = lastT ? (now - lastT) / 1000 : 0.016;
    lastT = now;
    // 限帧时放宽模拟步长截断，保证低上限下动画仍按真实时间推进
    let dt = Math.min(rawDt, limit > 0 ? Math.max(0.1, 1.5 / limit) : 0.1);
    if (dt <= 0) dt = 0.016;
    if (WE.sim) weSimTick(now);
    simTime += dt;
    if (tourCoolDownDT > 0) tourCoolDownDT = Math.max(0, tourCoolDownDT - dt);
    updateAudio(now / 1000);

    if (nova.active) {
      if (performance.now() - nova.t0 > 2400 && !nova.regenerated) { nova.regenerated = true; rebuildSystem(config.randomSystem); }
      if (performance.now() - nova.t0 > 3000) { nova.active = false; sunObj.eventState = 0; sunObj.v3 = starScale * 15; flashObj.visible = false; }
    } else if (config.autoViews && !trans && tourCoolDownDT <= 0 && now - view.lastSwitch > config.viewInterval * 1000) nextView(1, true);

    if (starScale !== sys.berths.starScale) { rebuildSystem(config.randomSystem); return; }
    updatePlanets(dt);
    updateCamera(now);
    updateSolarFlares(dt);
    updateStar(dt, audio.bass);
    updateComet(dt);
    updateOrbitRings(dt, audio.bass);
    if (lensFlare) { updateLensFlareOcclusion(); lensFlare.update(dt); lensFlare.updateColors(); }
    render(dt);

    const statDt = Math.min(rawDt, 1);
    fpsAcc += statDt; fpsFrames++; statTimer += statDt;
    frameMsRing[frameMsPos] = Math.min(statDt * 1000, 1000);
    frameMsPos = (frameMsPos + 1) % frameMsRing.length;
    if (frameMsCount < frameMsRing.length) frameMsCount++;
    if (statTimer > 0.25) {
      updateFpsStats(fpsFrames / fpsAcc);
      fpsAcc = 0; fpsFrames = 0; statTimer = 0;
    }
    if (started) {
      frameCount++;
      // 限帧时 dt 由节流决定，不代表 GPU 吃力，禁用自适应分辨率避免误降到 60%
      if (limit <= 0 && frameCount > 40) {
        if (dt > 1 / 38) { slowAcc += dt; fastAcc = 0; } else if (dt < 1 / 55) { fastAcc += dt; slowAcc = 0; }
        if (slowAcc > 2.2 && renderScale > 0.6) { renderScale = Math.max(0.6, renderScale - 0.15); slowAcc = 0; frameCount = 0; resize(true); }
        else if (fastAcc > 6 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.1); fastAcc = 0; frameCount = 0; resize(true); }
      }
    }
    if (!started) {
      started = true;
      elLoading.classList.add('done');
      setTimeout(() => { elLoading.style.display = 'none'; }, 1000);
      elHint.classList.add('show');
      setTimeout(() => elHint.classList.remove('show'), WE.active ? 7000 : 9000);
      view.lastSwitch = now; pokeUI();
    }
  }

  async function init() {
    if (/[?&]trans=0/.test(location.search)) config.transitionTime = 0.01;
    if (/[?&]noclouds=1/.test(location.search)) config.clouds = false;
    buildMeshes();
    resize(true);
    await loadAllTextures();
    bindUI();
    rebuildSystem(config.randomSystem);

    if (WE.active) {
      document.body.classList.add('we-host');
      config.showGear = false; syncUIKey('showGear');
      elHint.innerHTML = '<b>拖动</b> 旋转 · <b>点击左右半屏</b> 依次浏览视角与行星 · <b>点击中心</b> 超新星 · 壁纸选项请在 <b>Wallpaper Engine 设置面板</b> 中调整';
      const weNote = $('#weNote'); if (weNote) weNote.hidden = false;
    }
    applyGearVisibility();
    applyFpsVisibility();
    updatePanelScrollbar();

    let params = null;
    try { params = new URLSearchParams(location.search); } catch (e) {}
    if (params) {
      if (params.get('random') === '1') rebuildSystem(true);
      if (params.has('ride')) gotoCode(U.clamp(parseInt(params.get('ride'), 10) || 0, 0, planets.length - 1), true);
      if (params.has('view')) gotoView(U.clamp((parseInt(params.get('view'), 10) || 1) - 1, 0, VIEWS.length - 1), true);
      if (params.get('panel') === '1') setTimeout(() => setPanel(true), 60);
      if (params.get('nova') === '1') setTimeout(() => triggerSupernova(), 1200);
      // ?fps=1/0 或 ?showfps=1/0 控制悬浮窗；?fps=N / ?limit=N 设置帧率上限（调试用）
      const fpsArg = params.get('fps'), showArg = params.get('showfps');
      if (showArg === '1' || fpsArg === '1' || fpsArg === 'on') { config.showFps = true; syncUIKey('showFps'); applyFpsVisibility(); }
      else if (showArg === '0' || fpsArg === '0' || fpsArg === 'off') { config.showFps = false; syncUIKey('showFps'); applyFpsVisibility(); }
      if (fpsArg && Number(fpsArg) >= 2) { config.fpsLimit = U.clamp(Number(fpsArg), 2, 240); syncUIKey('fpsLimit'); onFpsLimitChanged(); }
      // ?wefps=N 模拟 WE 通过 applyGeneralProperties 上报帧率（配合 ?wesim=1 可无宿主验证）
      if (params.has('wefps')) {
        const n = Number(params.get('wefps'));
        if (isFinite(n) && n > 0) window.wallpaperPropertyListener.applyGeneralProperties({ fps: n });
      }
      if (params.has('limit')) {
        const v = params.get('limit');
        config.fpsLimit = v === 'auto' ? 'auto' : (v === '0' ? 0 : U.clamp(Number(v) || 0, 2, 240));
        syncUIKey('fpsLimit'); onFpsLimitChanged();
      }
      if (params.get('hud') === '0') { elHint.style.display = 'none'; const g = $('#gear'); if (g) g.style.display = 'none'; }
    }
    view.lastSwitch = performance.now();
    if (pendingWEProps) { const p = pendingWEProps; pendingWEProps = null; window.wallpaperPropertyListener.applyUserProperties(p); }
    startLoop();
  }

  window.addEventListener('resize', () => resize(false));
  window.addEventListener('error', (e) => {
    if (started) return;
    elLoading.classList.add('done'); elFatal.hidden = false;
    const loc = e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : '';
    elFatal.textContent = '初始化失败：' +
      (e.message === 'Script error.' ? '脚本错误信息被浏览器屏蔽（多为 file:// 跨域预览限制）' + loc : (e.message || e.error || '未知错误'));
  });
  init().catch((err) => {
    console.error(err);
    elLoading.classList.add('done'); elFatal.hidden = false;
    elFatal.textContent = '初始化失败：' + (err && err.message ? err.message : err);
  });
})();
