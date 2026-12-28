/* 太阳系数据：严格对照原版 Celestial Bodies 的常量与生成算法（CelestialController.generateOurSolarSystem / generateRandomSolarSystem / Planet / Star）
 * - 恒星色表、行星颜色/大小比/轴倾角/自转公转比、轨道间距（berth）与卫星数据均取自原版
 * - 行星本体使用原版真实贴图，tint 只作用于云层/大气/星环/随机星系中的着色
 */
(function (global) {
  'use strict';

  const TWO_PI = Math.PI * 2;

  const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
  const hexArr = (arr) => arr.map(hex);

  // 原版 Star.STAR_COLORS[8]
  const STAR_HEX = [16760426, 13027070, 16604654, 16773961, 16742263, 6128636, 6159453, 6159591];
  const STAR_COLORS = hexArr(STAR_HEX);
  const PLANET_COLORS = hexArr([0xE800F1, 0x44AF69, 0xD44354, 0xFFF160, 0x76AFBA, 0xE65540, 0x8DFF1F, 0xA7167C, 0x754100]);
  const MOON_COLORS = hexArr([0xFFFFFF, 0xF4E87C, 0x84572D, 0x857C6B, 0x917F67]);
  const CLOUD_COLORS = hexArr([0xE0C7B3, 0x6B4C36, 0x50FDFF, 0xBE542C, 0xEEE8DF, 0x99A4C2, 0xB0D5C3, 0xCCCFD4, 0x9A9B96, 0x44FFFF, 0xFF44FF, 0xFFFF44, 0x4444FF, 0xFF4444, 0x44FF44, 0x444444]);

  const AXIAL_TILTS = [0, 177.4, 23.44, 25.19, 3.13, 26.73, 97.77, 28.32, 119.61];
  const PLANET_DAY_RATIOS = [0.017, -0.0041, 1, 1, 2.38, 2.27, -1.39, 1.49, -0.16];
  const PLANET_YEAR_RATIOS = [4.1477, 1.6244, 1, 0.5328, 0.0843, 0.0339, 0.0119, 0.0061, 0.004];
  const PLANET_SCALES = [0.35, 1, 1, 0.5, 8, 4, 4, 4, 0.2];
  const PLANET_TEX = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
  const RANDOM_TEX = ['moon', 'mercury', 'venus', 'mars', 'saturn', 'uranus', 'neptune', 'pluto'];
  const MOON_SCALES = [0.273, 0.287, 0.245, 0.413, 0.378];
  const MOON_DAY_RATIOS = [27.3, 1.77, 3.5, 7.13, 16.7];

  /* ---------- 颜色工具 ---------- */
  function rgbToHsv(c) {
    const r = c[0], g = c[1], b = c[2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) {
      if (r === mx) h = ((g - b) / d) % 6;
      else if (g === mx) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, mx === 0 ? 0 : d / mx, mx];
  }
  function hsvToRgb(hsv) {
    const h = ((hsv[0] % 360) + 360) % 360, s = hsv[1], v = hsv[2];
    const i = Math.floor(h / 60), f = h / 60 - i;
    const p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    let r, g, b;
    switch (i % 6) {
      case 0: r = v; g = t; b = p; break;
      case 1: r = q; g = v; b = p; break;
      case 2: r = p; g = v; b = t; break;
      case 3: r = p; g = q; b = v; break;
      case 4: r = t; g = p; b = v; break;
      default: r = v; g = p; b = q;
    }
    return [r, g, b];
  }
  /** 原版 Star.setSunColors：返回 [原色, S×0.75, S×0.5625 且 V=1] */
  function sunTones(base) {
    const hsv = rgbToHsv(base);
    const mid = hsvToRgb([hsv[0], hsv[1] * 0.75, hsv[2]]);
    const hi = hsvToRgb([hsv[0], hsv[1] * 0.75 * 0.75, 1.0]);
    return [base.slice(), mid, hi];
  }
  function lerpRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  /** 原版 Star.interpolateColor：整数通道截断插值 */
  function interpIntColor(a, b, t) {
    t = Math.max(0, Math.min(1, t));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  /* ---------- 运行时速度（原版 readPrefs：默认滑杆 20 → vo=vs=0.2） ---------- */
  function speeds(cfg) {
    const vo = 0.2 * cfg.orbitalSpeed, vs = 0.2 * cfg.spinSpeed;
    return {
      baseOrbitalSpeed: vo > 0.05 ? 2 * vo * vo : 0,
      baseSpinSpeed: vs > 0.05 ? 0.05 * vs * vs : 0,
    };
  }

  /* ---------- 轨道间距（原版 readPrefs：v0_0 = scale/1000 = 0.1×systemScale） ---------- */
  function berths(cfg) {
    const u = 0.1 * cfg.systemScale;
    return {
      min: 9.0 * u * 5.0 + 5.0,          // minOrbitalBerth = 45*u + 5
      max: 10.0 + 9.0 * u * 10.0,        // maxOrbitalBerth = 10 + 90*u
      starScale: cfg.starSize,                   // 原版 (preferredStarSize+20)/100，默认 80 → 1.0
      beltSegments: Math.floor(32.0 * u) + 32,
    };
  }

  /* ---------- 标准太阳系（generateOurSolarSystem） ---------- */
  function buildSolar(cfg, rng) {
    const B = berths(cfg);
    const planets = [];
    const moons = [];
    const orbitList = [];
    let d = 3 * B.starScale * 15 + B.min;
    let beltBase = 0;

    for (let i = 0; i < 9; i++) {
      let ringTex = null, ringR = 0;
      if (i === 4 && cfg.asteroids) {
        d += 16.0;
        beltBase = d;
        d += 48.0 + B.min;
      }
      if (i === 5) { ringR = 4.5; d += 4.5; ringTex = 'saturn_ring'; }
      if (i === 6) { ringR = 4.0; d += 4.0; ringTex = 'uranus_ring'; }

      const scale = PLANET_SCALES[i];
      let effScale = scale;
      if (ringTex) effScale = 0.5 * ringR * scale;
      d += effScale;
      const orbit = d;
      const scatter = cfg.scatterPlanets || i < 4;

      planets.push({
        index: i,
        name: 'p' + i,
        tex: PLANET_TEX[i],
        tint: [1, 1, 1],
        size: scale,
        orbit,
        spinK: PLANET_DAY_RATIOS[i],
        orbitK: PLANET_YEAR_RATIOS[i],
        tiltDeg: AXIAL_TILTS[i],
        angle0: scatter ? TWO_PI * rng() : (Math.PI / 2 * rng() - Math.PI / 4),
        clouds: (i === 1 || i === 2), // 原版：金星(v14=1,v16=1) 与地球(v14=1) 有云层
        heavy: (i === 1),             // 金星使用 clouds_heavy
        cloudColor: CLOUD_COLORS[i],
        lands: true,                 // 行星本体着色（原版默认色白色）
        lights: (i === 2),           // 地球夜灯
        ring: ringTex ? { tex: ringTex, r: ringR, color: [1, 1, 1] } : null,
        swirl: !!(cfg.swirlGasGiants && (i === 4 || i === 5 || i === 6 || i === 7)),
        parentIdx: -1,
      });
      orbitList.push(orbit);

      if (i !== 8) d += (B.min + effScale) + rng() * (B.max - B.min);
    }

    // 卫星：地球 1 颗 + 木星 4 颗（MOON_SCALES / MOON_DAY_RATIOS）
    for (let m = 0; m < 5; m++) {
      const parentIdx = m === 0 ? 2 : 4;
      const orbitDist = m === 0
        ? 2 * PLANET_SCALES[2] + MOON_SCALES[0]
        : 2 * PLANET_SCALES[4] + (m - 1) * (m - 1) * 1.2;
      moons.push({
        name: 'm' + m, tex: 'moon', tint: MOON_COLORS[m],
        size: MOON_SCALES[m], orbitDist, parentIdx,
        spinK: 0.037, orbitK: 365.0 / MOON_DAY_RATIOS[m],
        tiltDeg: 0, angle0: rng() * TWO_PI,
        clouds: false, heavy: false, cloudColor: [1, 1, 1], lands: false, lights: false, ring: null, swirl: false,
        isMoon: true,
      });
    }

    return {
      planets, moons, orbitList,
      belt: beltBase ? { base: beltBase, width: 16.0, count: 5, thickness: 48.0, segments: B.beltSegments } : null,
      comet: cometPath(cfg, d, B, rng),
      starBase: 0,
      berths: B,
    };
  }

  /* ---------- 随机太阳系（generateRandomSolarSystem） ---------- */
  function buildRandom(cfg, rng) {
    const B = berths(cfg);
    const n = 6 + Math.floor(rng() * 3);
    const planets = [], moons = [], orbitList = [];
    let d = 3 * B.starScale * 15 + B.min;
    let unit = 0.3;
    let beltPlaced = false;
    let beltBase = 0;
    let cloudCount = 0;
    const beltAt = Math.floor(0.4 * n);

    for (let i = 0; i < n; i++) {
      const tex = RANDOM_TEX[Math.floor(rng() * RANDOM_TEX.length)];
      const tint = PLANET_COLORS[Math.floor(rng() * PLANET_COLORS.length)];
      const scale = unit * (3.5 + rng() * 1.5);
      let ring = null, effScale = scale;
      if (beltPlaced && rng() < 0.4) {
        const rr = 4.0 + rng() * 2.0;
        const rtex = rng() < 0.5 ? 'uranus_ring' : 'saturn_ring';
        effScale = 0.5 * rr * scale;
        ring = { tex: rtex, r: rr, color: cfg.randomRingColors ? CLOUD_COLORS[Math.floor(rng() * CLOUD_COLORS.length)] : [1, 1, 1] };
      }
      d += effScale;
      if (!beltPlaced && cfg.asteroids && i >= beltAt) {
        beltPlaced = true;
        unit = 1.0;
        d += 16.0;
        beltBase = d;
        d += 48.0 + B.min;
        d += 4.0;
      }
      const orbit = d;
      const spinK = 365 * (1.5 - 0.5 * rng());
      const orbitK = 4.0 * Math.sqrt(1 / orbit);
      const tiltDeg = 90 * rng();
      let hasClouds = false;
      if (cloudCount < 2 && rng() < 0.5) { hasClouds = true; cloudCount++; }
      const scatter = cfg.scatterPlanets || !beltPlaced;
      const clouds = hasClouds;
      const heavy = rng() < 0.5;
      const cloudColor = PLANET_COLORS[Math.floor(rng() * PLANET_COLORS.length)];
      const swirl = !!(cfg.swirlGasGiants && (tex === 'jupiter' || tex === 'saturn' || tex === 'uranus' || tex === 'neptune'));
      const angle0 = scatter ? TWO_PI * rng() : (Math.PI / 2 * rng() - Math.PI / 4);
      // 卫星数量：无环的行星按 30% 概率带 1~3 颗，总数不超过 6
      planets.push({
        index: i, name: 'p' + i, tex, tint, size: scale, orbit,
        spinK, orbitK, tiltDeg, angle0,
        clouds, heavy, cloudColor, lands: true, lights: false, ring, swirl, parentIdx: -1,
      });
      orbitList.push(orbit);
      if (i !== n - 1) d += (B.min + effScale) + rng() * (B.max - B.min);
    }

    /* 卫星（生成在行星之后，与原版顺序一致） */
    let moonTotal = 0;
    const parentMoons = planets.map((p) => {
      if (rng() >= 0.7 || p.ring) return 0;
      return 1 + Math.floor(rng() * 3);
    });
    for (let pi = 0; pi < planets.length && moonTotal < 6; pi++) {
      const cnt = parentMoons[pi];
      if (cnt < 1) continue;
      const p = planets[pi];
      const v5_0 = 0.2 * p.size;
      const v9_1 = 2.0 + rng();
      let v27 = (1.2 + rng() * 0.8) * (p.size + v5_0);
      for (let m = 0; m < cnt && moonTotal < 6; m++) {
        v27 += (m * 2) * v5_0;
        const v44 = (cnt - m) / cnt;
        const sizeFactor = m === 0 ? 0.3 : (1 - v44) * (0.5 + rng() * 0.5);
        const orbitK = ((rng() * 0.5 + v44) * v9_1);
        moons.push({
          name: 'm' + pi, tex: 'moon', tint: [1, 1, 1],
          size: v5_0 * sizeFactor, orbitDist: v27, parentIdx: pi,
          spinFixed: 30.0, orbitK,
          tiltDeg: rng() * 90,
          angle0: (m * (TWO_PI / cnt)),
          clouds: false, heavy: false, cloudColor: [1, 1, 1], lands: false, lights: false, ring: null, swirl: false,
          isMoon: true,
        });
        moonTotal++;
      }
    }

    return {
      planets, moons, orbitList,
      belt: beltBase ? { base: beltBase, width: 16.0, count: 5, thickness: 48.0, segments: B.beltSegments } : null,
      comet: cometPath(cfg, d, B, rng),
      starBase: Math.floor(rng() * 8),
      berths: B,
    };
  }

  /** 彗星椭圆路径（原版 Comet.setupPath）：中心 (pathCX, 0)，x = CX + A cos φ，y = B sin φ */
  function cometPath(cfg, maxOrbit, B, rng) {
    const p10 = -(1.5 * B.starScale * 15 + B.min);
    const p11 = 2 * maxOrbit;
    const pathA = p11 - p10;
    const pathB = pathA * (0.2 + 0.2 * rng());
    return { pathA, pathB, pathCX: p10 + p11, tripTime: 15 + rng() * 5 };
  }

  /** 构造整套星系（配置 + 随机种子） */
  function buildSystem(cfg, rng) {
    const sys = cfg.randomSystem ? buildRandom(cfg, rng) : buildSolar(cfg, rng);

    // 恒星颜色（原版 preferredSunColor：-2 自动；标准太阳系为 0 号色）
    let idx;
    if (cfg.starColor === 'auto' || cfg.starColor === undefined) {
      idx = cfg.randomSystem ? sys.starBase : 0;
    } else {
      idx = Math.max(0, Math.min(7, parseInt(cfg.starColor, 10) || 0));
    }
    sys.starColorIdx = idx;
    sys.starTones = sunTones(STAR_COLORS[idx]);

    // 星云：3 选 1，随机旋转/翻转/染色（原版 nebula 天空球）
    sys.nebulaIdx = rng() < 0.3 ? 0 : (rng() < 0.5 ? 1 : 2);
    sys.nebulaRot = (30 + rng() * 100) * Math.PI / 180;
    sys.nebulaFlip = rng() < 0.5;
    sys.nebulaTint = rng() < 0.5 ? [1, 1, 1] : lerpRgb([1, 1, 1], CLOUD_COLORS[Math.floor(rng() * CLOUD_COLORS.length)], 0.5);
    sys.rng = rng;
    return sys;
  }

  global.SOLAR = {
    STAR_HEX, STAR_COLORS, PLANET_COLORS, MOON_COLORS, CLOUD_COLORS,
    AXIAL_TILTS, PLANET_DAY_RATIOS, PLANET_YEAR_RATIOS, PLANET_SCALES, MOON_SCALES, MOON_DAY_RATIOS,
    sunTones, lerpRgb, interpIntColor, speeds, buildSystem, buildSolar, buildRandom,
  };
})(window);
