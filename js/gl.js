/* WebGL2 辅助函数：着色器、VAO、与 min3d 等价的几何体、原版纹理加载 */
(function (global) {
  'use strict';

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) || 'unknown shader error';
      const lines = src.split('\n').map((l, i) => String(i + 1).padStart(3, ' ') + ': ' + l).join('\n');
      console.error('Shader compile failed:\n' + log + '\n' + lines);
      throw new Error('着色器编译失败: ' + log);
    }
    return sh;
  }

  function program(gl, vsSrc, fsSrc, name) {
    const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'unknown link error';
      throw new Error('着色器链接失败(' + (name || '') + '): ' + log);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    const u = {};
    const types = {};
    const samplers = new Set();
    const arrays = new Set();
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (!info) continue;
      const base = info.name.replace(/\[0\]$/, '');
      u[base] = gl.getUniformLocation(prog, info.name);
      u[info.name] = u[base];
      types[base] = info.type;
      if (info.type === gl.SAMPLER_2D) samplers.add(base);
      if (/\[0\]$/.test(info.name)) arrays.add(base);
    }
    return { prog, u, types, samplers, arrays, name: name || '' };
  }

  function setUniforms(gl, pr, vals) {
    for (const k in vals) {
      const loc = pr.u[k];
      if (loc === undefined || loc === null) continue;
      const v = vals[k];
      if (pr.samplers && pr.samplers.has(k)) { gl.uniform1i(loc, (v | 0)); continue; }
      if (v instanceof Int32Array) { gl.uniform1iv(loc, v); continue; }
      if (pr.arrays && pr.arrays.has(k) && !(v && v.length === 27)) { gl.uniform1fv(loc, v); continue; }
      if (typeof v === 'number') gl.uniform1f(loc, v);
      else if (typeof v === 'boolean') gl.uniform1f(loc, v ? 1 : 0);
      else if (v && v.length === 16) gl.uniformMatrix4fv(loc, false, v);
      else if (v && (v.length === 9 || v.length === 27)) gl.uniformMatrix3fv(loc, false, v);
      else if (v && v.length === 2) gl.uniform2fv(loc, v);
      else if (v && v.length === 3) {
        if (pr.types && (pr.types[k] === gl.FLOAT_VEC4 || pr.types[k] === gl.FLOAT_MAT3)) console.warn('uniform mismatch', k, pr.types[k], v.length);
        gl.uniform3fv(loc, v);
      }
      else if (v && v.length === 4) gl.uniform4fv(loc, v);
      else if (v && v.length > 4) {
        if (v instanceof Int32Array) gl.uniform1iv(loc, v);
        else if (v instanceof Float32Array || (Array.isArray(v) && typeof v[0] === 'number' && !Number.isInteger(v[0]))) gl.uniform1fv(loc, v);
        else gl.uniform1iv(loc, v);
      }
    }
  }

  /** attrs: [{loc, data, size, usage?, divisor?}] */
  function makeVAO(gl, attrs, index) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffers = [];
    for (const a of attrs) {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, a.data, a.usage || gl.STATIC_DRAW);
      gl.enableVertexAttribArray(a.loc);
      gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, 0, 0);
      if (a.divisor) gl.vertexAttribDivisor(a.loc, a.divisor);
      buffers.push(buf);
    }
    let indexBuf = null, count = 0, indexType = 0;
    if (index) {
      indexBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      count = index.length;
      indexType = (index instanceof Uint32Array) ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    }
    gl.bindVertexArray(null);
    return { vao, buffers, indexBuf, count, indexType };
  }

  function dynamicVAO(gl, attrs, index) {
    return makeVAO(gl, attrs.map((a) => Object.assign({ usage: gl.DYNAMIC_DRAW }, a)), index);
  }

  const rotX = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; };
  const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
  const rotZ = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; };
  const addQuad = (idx, a, b, c, d) => idx.push(a, c, b, a, d, c); // min3d Utils.addQuad

  /** min3d Sphere：row=0 在北极，v=0 对应图像顶行；顶点色按行随机（可逐列随机） */
  function createSphere(gl, radius, cols, rows, uScale, vScale, uTiles, vTiles, randColors, rng) {
    radius = radius === undefined ? 1 : radius;
    uScale = uScale === undefined ? 1 : uScale;
    vScale = vScale === undefined ? 1 : vScale;
    uTiles = uTiles || 0; vTiles = vTiles || 0;
    rng = rng || Math.random;
    const pos = [], nor = [], uv = [], col = [], idx = [];
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const rowDir = rotZ([0, 1, 0], v * Math.PI);
      let vv = v;
      if (vTiles) {
        vv = (r % vTiles) / vTiles;
        if (Math.floor(r / vTiles) % 2 === 0) vv = 1 - vv;
      }
      let cr = rng(), cg = rng(), cb = rng();
      const r0 = cr, g0 = cg, b0 = cb;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const dir = rotY(rowDir, u * Math.PI * 2);
        let uu = u;
        if (uTiles) {
          uu = (c % uTiles) / uTiles;
          if (Math.floor(c / uTiles) % 2 === 0) uu = 1 - uu;
        }
        if (randColors) {
          if (c !== cols - 1) {
            if (c > 0) { cr = rng(); cg = rng(); cb = rng(); }
          } else { cr = r0; cg = g0; cb = b0; }
        }
        pos.push(dir[0] * radius, dir[1] * radius, dir[2] * radius);
        nor.push(dir[0], dir[1], dir[2]);
        uv.push(uScale * uu, vScale * vv);
        col.push(cr, cg, cb, 1);
      }
    }
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c, b = a + 1, d = a + stride, cc = d + 1;
        addQuad(idx, a, b, cc, d);
      }
    }
    return makeVAO(gl, [
      { loc: 0, data: new Float32Array(pos), size: 3 },
      { loc: 1, data: new Float32Array(nor), size: 3 },
      { loc: 2, data: new Float32Array(uv), size: 2 },
      { loc: 3, data: new Float32Array(col), size: 4 },
    ], new Uint16Array(idx));
  }

  /** min3d Rectangle：位于 XY 平面，v=0 在上边（+y），uTiles/vTiles 分段 */
  function createRect(gl, w, h, uScale, vScale, uTiles, vTiles, color) {
    uScale = uScale === undefined ? 1 : uScale;
    vScale = vScale === undefined ? 1 : vScale;
    uTiles = uTiles || 1; vTiles = vTiles || 1;
    color = color || [1, 1, 1, 1];
    const pos = [], nor = [], uv = [], col = [], idx = [];
    for (let r = 0; r <= vTiles; r++) {
      for (let c = 0; c <= uTiles; c++) {
        pos.push(c * (w / uTiles) - w / 2, r * (h / vTiles) - h / 2, 0);
        nor.push(0, 0, 1);
        uv.push((c * uScale) / uTiles, (1 - r / vTiles) * vScale);
        col.push(color[0], color[1], color[2], color[3]);
      }
    }
    const stride = uTiles + 1;
    for (let r = 1; r <= vTiles; r++) {
      for (let c = 1; c <= uTiles; c++) {
        const v24 = r * stride + c, v27 = v24 - stride;
        addQuad(idx, v27 - 1, v27, v24, v24 - 1);
      }
    }
    return makeVAO(gl, [
      { loc: 0, data: new Float32Array(pos), size: 3 },
      { loc: 1, data: new Float32Array(nor), size: 3 },
      { loc: 2, data: new Float32Array(uv), size: 2 },
      { loc: 3, data: new Float32Array(col), size: 4 },
    ], new Uint16Array(idx));
  }

  /** min3d Ring：XY 平面带 8 倍频正弦起伏，随机 UV 分块与顶点色 */
  function createRing(gl, inner, outer, segments, uTiles, vTiles, randomizeUV, rng) {
    rng = rng || Math.random;
    const pos = [], nor = [], uv = [], col = [], idx = [];
    const half = 0.5 * (outer - inner);
    const jitter = randomizeUV && !(uTiles === 1 && vTiles === 1);
    for (let s = 1; s <= segments; s++) {
      const u0 = jitter ? uTiles * Math.floor(rng() / uTiles) : 0;
      const v0 = jitter ? vTiles * Math.floor(rng() / vTiles) : 0;
      const cr = rng(), cg = rng(), cb = rng();
      const a0 = (s / segments) * Math.PI * 2, a1 = ((s + 1) / segments) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const z0 = 0.3 * half * Math.sin(8 * a0), z1 = 0.3 * half * Math.sin(8 * a1);
      const base = pos.length / 3;
      const add = (x, y, z, u, v) => {
        pos.push(x, y, z); nor.push(0, 1, 0); uv.push(u, v); col.push(cr, cg, cb, 1);
      };
      add(c0 * outer, s0 * outer, z0, u0, v0);
      add(c0 * inner, s0 * inner, -z0, u0, v0 + vTiles);
      add(c1 * inner, s1 * inner, -z1, u0 + uTiles, v0 + vTiles);
      add(c1 * outer, s1 * outer, z1, u0 + uTiles, v0);
      addQuad(idx, base, base + 3, base + 2, base + 1);
    }
    return makeVAO(gl, [
      { loc: 0, data: new Float32Array(pos), size: 3 },
      { loc: 1, data: new Float32Array(nor), size: 3 },
      { loc: 2, data: new Float32Array(uv), size: 2 },
      { loc: 3, data: new Float32Array(col), size: 4 },
    ], new Uint16Array(idx));
  }

  /** min3d Shuttlecock：头部在原点、尾朝 −Z；末行张开到 tailRadius 且 z=−tailLength */
  function createShuttlecock(gl, headRadius, tailRadius, tailLength, rows, cols, uScale, vScale) {
    uScale = uScale === undefined ? 1 : uScale;
    vScale = vScale === undefined ? 1 : vScale;
    const pos = [], nor = [], uv = [], col = [], idx = [];
    for (let r = 0; r <= rows; r++) {
      const a = (r / rows) * Math.PI / 2;
      const axis = rotX([0, 0, 1], a);
      const uvY = r === rows ? 0.5 : 0.2 * (r / rows);
      for (let c = 0; c <= cols; c++) {
        const phi = (c / cols) * Math.PI * 2;
        const dir = rotZ(axis, phi);
        const rad = r === rows ? tailRadius : headRadius;
        pos.push(dir[0] * rad, dir[1] * rad, r === rows ? -tailLength : dir[2] * rad);
        nor.push(dir[0], dir[1], dir[2]);
        const uuv = rotZ([0, uvY, 0], phi);
        uv.push((uuv[0] + 0.5) * uScale, (uuv[1] + 0.5) * vScale);
        col.push(1, 1, 1, 1);
      }
    }
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c, b = a + 1, d = a + stride, cc = d + 1;
        addQuad(idx, a, b, cc, d);
      }
    }
    return makeVAO(gl, [
      { loc: 0, data: new Float32Array(pos), size: 3 },
      { loc: 1, data: new Float32Array(nor), size: 3 },
      { loc: 2, data: new Float32Array(uv), size: 2 },
      { loc: 3, data: new Float32Array(col), size: 4 },
    ], new Uint16Array(idx));
  }

  /** 按原版过滤方式加载贴图：MIN = mipmap ? NEAREST_MIPMAP_NEAREST : NEAREST，MAG = LINEAR */
  function loadImage(gl, url, mipmap) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      let retried = false;
      // file:// 等 opaque origin 下，assets 里的图片被视为跨域数据，
      // canvas 2D getImageData / WebGL texImage2D 会抛 SecurityError。
      // 此时自动改用 js/textures-data.js 内联的同源 data URI 重试一次。
      const retryWithData = async () => {
        if (retried) return false;
        const m = /([A-Za-z0-9_]+)\.(?:png|jpe?g)$/i.exec(url);
        if (!m) return false;
        retried = true;
        let src = (window.__CEL_TEX_DATA__ || {})[m[1]];
        if (!src && typeof window.__CEL_TEX_FALLBACK__ === 'function') {
          src = await window.__CEL_TEX_FALLBACK__(m[1]);
        }
        if (!src) return false;
        img.src = src; return true;
      };
      img.onload = async () => {
        // Android GLUtils.texImage2D 上传的是预乘 alpha 的 Bitmap，需在 WebGL 侧等价预乘
        const cv = document.createElement('canvas');
        cv.width = img.width; cv.height = img.height;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        let id;
        try {
          id = ctx.getImageData(0, 0, cv.width, cv.height);
        } catch (e) {
          if (await retryWithData()) return;
          reject(new Error('贴图像素读取失败(' + e.name + '): ' + url + ' —— 跨域预览需 js/textures-data.js'));
          return;
        }
        const d = id.data;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3] / 255;
          d[i] *= a; d[i + 1] *= a; d[i + 2] *= a;
        }
        ctx.putImageData(id, 0, 0);
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
        } catch (e) {
          if (await retryWithData()) return;
          reject(new Error('贴图上传失败(' + e.name + '): ' + url));
          return;
        }
        if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.bindTexture(gl.TEXTURE_2D, null);
        tex._w = img.width; tex._h = img.height;
        resolve(tex);
      };
      img.onerror = async () => {
        if (await retryWithData()) return;
        reject(new Error('贴图加载失败: ' + url));
      };
      img.src = url;
    });
  }

  global.GLU = {
    compile, program, setUniforms, makeVAO, dynamicVAO,
    createSphere, createRect, createRing, createShuttlecock, loadImage,
  };
})(window);
