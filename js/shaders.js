/* 与 Celestial Bodies 原版 min3d 固定管线等价的着色器
 * - 顶点级光照：GL_LIGHT_MODEL_AMBIENT(0.2) + 两盏 POSITIONAL 光（衰减常数 0.15 → ×6.667），
 *   颜色在光照阶段钳位到 [0,1] 后再与纹理组合
 * - 最多 3 个纹理单元，完整支持 GL_COMBINE / GL_MODULATE / GL_ADD / GL_REPLACE / GL_SUBTRACT
 *   以及各通道 SRC0/SRC1、SRC_COLOR/SRC_ALPHA 操作数与纹理矩阵
 */
(function (global) {
  'use strict';

  const HEADER = '#version 300 es\nprecision highp float;\nprecision highp int;\n';

  const V_MAIN = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in vec4 aColor;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform vec4 uBaseColor;
uniform float uUseVertColor;
uniform float uLighting;
uniform vec3 uSunDiff;
uniform vec3 uBlueDiff;
uniform float uAtten;
uniform float uNormalScale;
uniform vec3 uLight1Pos;

out vec2 vUv;
out vec4 vColor;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  gl_Position = uViewProj * wp;
  vUv = aUv;
  vec4 base = mix(uBaseColor, aColor, uUseVertColor);
  if (uLighting > 0.5) {
    // 原版 planetModel.vertices().clone(size, 0.25, ...) 把法线缩放到 0.25 且未开 GL_NORMALIZE，
    // 因此漫反射项只有 0.25×cos；云层/大气法线保持 1.0
    vec3 N = normalize(mat3(uModel) * aNormal) * uNormalScale;
    vec3 L0 = normalize(-wp.xyz);
    vec3 L1 = normalize(uLight1Pos - wp.xyz);
    vec3 diff = max(dot(N, L0), 0.0) * uSunDiff + max(dot(N, L1), 0.0) * uBlueDiff;
    vColor = vec4(clamp(base.rgb * 0.2 + base.rgb * diff * uAtten, 0.0, 1.0), base.a);
  } else {
    vColor = base;
  }
}
`;

  const F_MAIN = `
in vec2 vUv;
in vec4 vColor;
out vec4 fragColor;

uniform sampler2D uTex0, uTex1, uTex2;
uniform float uTexOn[3];
uniform mat3 uUvMat[3];

// 源: 0=PREVIOUS, 1=TEXTURE, 2=PRIMARY_COLOR
// 操作: 0=MODULATE, 1=ADD, 2=REPLACE(s0), 3=SUBTRACT(s0-s1)
// RGB 操作数: 0=rgb, 1=alpha 作为 rgb
uniform int uRgbOp[3];
uniform int uRgbS0[3];
uniform int uRgbS1[3];
uniform int uRgbOpnd0[3];
uniform int uRgbOpnd1[3];
uniform int uAlphaOp[3];
uniform int uAlphaS0[3];
uniform int uAlphaS1[3];

vec4 getSrc(int s, vec4 prev, vec4 tex, vec4 primary, bool alphaChannel, bool useAlphaAsRgb) {
  vec4 c = s == 1 ? tex : (s == 2 ? primary : prev);
  if (!alphaChannel && useAlphaAsRgb) return vec4(c.a, c.a, c.a, 1.0);
  return c;
}

float combine(float a, float b, int op) {
  if (op == 1) return a + b;
  if (op == 2) return a;
  if (op == 3) return a - b;
  return a * b;
}

void main() {
  vec4 prev = vColor;
  vec4 primary = vColor;
  for (int i = 0; i < 3; i++) {
    if (uTexOn[i] < 0.5) continue;
    vec2 uv = (uUvMat[i] * vec3(vUv, 1.0)).xy;
    vec4 tex;
    if (i == 0) tex = texture(uTex0, uv);
    else if (i == 1) tex = texture(uTex1, uv);
    else tex = texture(uTex2, uv);
    vec4 s0 = getSrc(uRgbS0[i], prev, tex, primary, false, uRgbOpnd0[i] == 1);
    vec4 s1 = getSrc(uRgbS1[i], prev, tex, primary, false, uRgbOpnd1[i] == 1);
    float a0 = getSrc(uAlphaS0[i], prev, tex, primary, true, false).a;
    float a1 = getSrc(uAlphaS1[i], prev, tex, primary, true, false).a;
    vec3 rgb = clamp(vec3(
      combine(s0.r, s1.r, uRgbOp[i]),
      combine(s0.g, s1.g, uRgbOp[i]),
      combine(s0.b, s1.b, uRgbOp[i])
    ), 0.0, 1.0);
    float a = clamp(combine(a0, a1, uAlphaOp[i]), 0.0, 1.0);
    prev = vec4(rgb, a);
  }
  fragColor = prev;
}
`;

  // 纹理矩阵：与 Renderer.drawObject_textures 完全一致（列向量右乘）
  // 含 rotation 时先绕 (0.5,0.5) 旋转，再按 centered 与否叠加 offset+scale
  function uvMatrix(t) {
    const mul = (m0, m1) => { // M0 * M1（m1 先作用于顶点）
      return [
        m0[0] * m1[0] + m0[2] * m1[1],
        m0[1] * m1[0] + m0[3] * m1[1],
        m0[0] * m1[2] + m0[2] * m1[3],
        m0[1] * m1[2] + m0[3] * m1[3],
        m0[0] * m1[4] + m0[2] * m1[5] + m0[4],
        m0[1] * m1[4] + m0[3] * m1[5] + m0[5],
      ];
    };
    const T = (x, y) => [1, 0, 0, 1, x, y];
    const S = (sx, sy) => [sx, 0, 0, sy, 0, 0];
    const R = (deg) => {
      const r = deg * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
      return [cs, sn, -sn, cs, 0, 0];
    };
    let m = [1, 0, 0, 1, 0, 0];
    if (t.rotation) m = mul(mul(T(0.5, 0.5), R(t.rotation)), T(-0.5, -0.5));
    if (t.scaleU === 1 && t.scaleV === 1) {
      m = mul(m, T(t.offsetU || 0, t.offsetV || 0));
    } else {
      const ou = t.centered ? 0.5 * (1 - t.scaleU) : (t.offsetU || 0);
      const ov = t.centered ? 0.5 * (1 - t.scaleV) : (t.offsetV || 0);
      m = mul(m, mul(T(ou, ov), S(t.scaleU, t.scaleV)));
    }
    // 列主序 mat3
    return new Float32Array([m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]);
  }

  global.SH = {
    HEADER, V_MAIN, F_MAIN, uvMatrix,
    MODULATE: 8448, ADD: 260, REPLACE: 7681, SUBTRACT: 34023,
    PREVIOUS: 34168, TEXTURE: 5890, PRIMARY: 34167,
    SRC_COLOR: 768, SRC_ALPHA: 771,
    OP_MODULATE: 0, OP_ADD: 1, OP_REPLACE: 2, OP_SUBTRACT: 3,
  };
})(window);
