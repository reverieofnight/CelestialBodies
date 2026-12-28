/* 轻量数学库：vec3 用普通数组，mat4 用列主序 Float32Array */
(function (global) {
  'use strict';

  const V = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    norm: (a) => {
      const l = Math.hypot(a[0], a[1], a[2]) || 1;
      return [a[0] / l, a[1] / l, a[2] / l];
    },
    lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
    dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
    rotX: (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; },
    rotY: (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; },
    rotZ: (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; },
    /** Rodrigues：v 绕单位轴 axis 旋转 a 弧度 */
    axisRot: (v, axis, a) => {
      const c = Math.cos(a), s = Math.sin(a), d = V.dot(axis, v);
      const cr = V.cross(axis, v);
      return [
        axis[0] * d + (v[0] - axis[0] * d) * c + cr[0] * s,
        axis[1] * d + (v[1] - axis[1] * d) * c + cr[1] * s,
        axis[2] * d + (v[2] - axis[2] * d) * c + cr[2] * s,
      ];
    },
  };

  const M = {
    identity() {
      return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    },
    perspective(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2);
      const nf = 1 / (near - far);
      const out = new Float32Array(16);
      out[0] = f / aspect;
      out[5] = f;
      out[10] = (far + near) * nf;
      out[11] = -1;
      out[14] = 2 * far * near * nf;
      return out;
    },
    lookAt(eye, target, up) {
      let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
      let l = Math.hypot(zx, zy, zz) || 1;
      zx /= l; zy /= l; zz /= l;
      let xx = up[1] * zz - up[2] * zy;
      let xy = up[2] * zx - up[0] * zz;
      let xz = up[0] * zy - up[1] * zx;
      l = Math.hypot(xx, xy, xz);
      if (l < 1e-6) { xx = 1; xy = 0; xz = 0; l = 1; }
      xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy;
      const yy = zz * xx - zx * xz;
      const yz = zx * xy - zy * xx;
      const out = new Float32Array(16);
      out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
      out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
      out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
      out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
      out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
      out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
      out[15] = 1;
      return out;
    },
    multiply(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
          o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
      }
      return o;
    },
    /** 原版 min3d 顺序：T(pos) * Rx(rx) * Ry(ry) * Rz(rz) * S(sx,sy,sz)，角度为弧度 */
    trs(pos, rx, ry, rz, sx, sy, sz) {
      if (sy === undefined) { sy = sx; sz = sx; }
      const cx = Math.cos(rx), snx = Math.sin(rx);
      const cy = Math.cos(ry), sny = Math.sin(ry);
      const cz = Math.cos(rz), snz = Math.sin(rz);
      // R = Rx * Ry * Rz
      const r00 = cy * cz, r01 = -cy * snz, r02 = sny;
      const r10 = cx * snz + snx * sny * cz, r11 = cx * cz - snx * sny * snz, r12 = -snx * cy;
      const r20 = snx * snz - cx * sny * cz, r21 = snx * cz + cx * sny * snz, r22 = cx * cy;
      const o = new Float32Array(16);
      o[0] = r00 * sx; o[1] = r10 * sx; o[2] = r20 * sx; o[3] = 0;
      o[4] = r01 * sy; o[5] = r11 * sy; o[6] = r21 * sy; o[7] = 0;
      o[8] = r02 * sz; o[9] = r12 * sz; o[10] = r22 * sz; o[11] = 0;
      o[12] = pos[0]; o[13] = pos[1]; o[14] = pos[2]; o[15] = 1;
      return o;
    },
    /** 世界坐标 -> NDC，返回 [x, y, z, w] */
    project(m, p) {
      const x = p[0], y = p[1], z = p[2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      const iw = Math.abs(w) > 1e-9 ? 1 / w : 0;
      return [
        (m[0] * x + m[4] * y + m[8] * z + m[12]) * iw,
        (m[1] * x + m[5] * y + m[9] * z + m[13]) * iw,
        (m[2] * x + m[6] * y + m[10] * z + m[14]) * iw,
        w,
      ];
    },
  };

  const U = {
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
    lerp: (a, b, t) => a + (b - a) * t,
    smoothstep: (a, b, x) => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    },
    easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    /** 原版 easing/Cubic.easeInOut(t, start, change, duration) */
    cubicIO: (t, start, change, dur) => {
      t = Math.max(0, Math.min(t, dur)) / dur * 2;
      if (t < 1) return change / 2 * t * t * t + start;
      t -= 2;
      return change / 2 * (t * t * t + 2) + start;
    },
    /** 原版 easing/Expo.easeIn / easeOut（t 范围 0..1） */
    expoIn: (t, start, change) => (t <= 0 ? start : start + change * Math.pow(2, 10 * (t - 1))),
    expoOut: (t, start, change) => (t >= 1 ? start + change : start + change * (-Math.pow(2, -10 * t) + 1)),
    /** 可复现的伪随机数发生器（xorshift32） */
    rng(seed) {
      let s = (seed >>> 0) || 0x9e3779b9;
      return function () {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5; s >>>= 0;
        return s / 4294967296;
      };
    },
    /** 高斯近似（Box-Muller） */
    gauss(rng) {
      const u = Math.max(rng(), 1e-9), v = rng();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * v);
    },
  };

  global.V3 = V;
  global.M4 = M;
  global.U = U;
})(window);
