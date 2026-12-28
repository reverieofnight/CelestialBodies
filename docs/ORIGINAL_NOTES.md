# 原版算法索引（CelestialBodies v3.7.7）

> 用途：把 `.orig` 反编译源码（121 个 Java / 622KB / 14,891 行）的**结论**固化在这里。
> 改渲染前先读本文件；只有需要核对原始语句时才 `Grep` 定位到 `.orig/src/...` 的小窗口去读，
> 不要整文件读 Java，也不要整文件读 `js/app.js`（97KB / 1,976 行）。
> 配套回归脚本：`node tools/verify.mjs`（零依赖，Node 22+；约 23 秒）。
> 默认跑 view=1/2/3/4 健康检查 + `flareextras` 开关 A/B 差分，只输出 PASS/FAIL 与数字。
> 常用：`--view 2,3`、`--prop showfps=false`、`--diff lensflare`、`--no-diff`、
> `--shots --out DIR`（导出真实帧缓冲 PNG）、`--wait ms`、`--size WxH`、`--chrome PATH`。
> 断言：无 GL 错误、无 fatal、loading 完成、非黑像素 >5%、平均亮度 2~235（排除全黑与初始化过曝白屏）；
> 差分要求 off 状态差异 >0.2% 像素。`backDiff` 仅作参考（动画/相机漂移使其不归零，不用于断言）。

## 1. `.orig` 是什么 / 不是什么

- 当前 `.orig/` 只保留**反编译基线**：`.orig/src/**/*.java` 121 个（反编译 Java，约 0.6 MB）+ 二进制 AXML 的 `AndroidManifest.xml`，合计 122 个文件 / 873 KB。
- 来源：用 **androguard** 反编译根目录 `CelestialBodies_LiveWallpaper_v3.7.7.apk`（当时产生的 `androguard.log` / `androguard.db` 已删）。
- 已清理的副产物（2026-12-28 建仓前）：`.orig/res/`（与 `assets/` 逐字节相同的 30 个文件）、`.orig/src/**/*.ag`（1,185 个 androguard 每方法 IR/CFG）、`.orig/view/`（贴图预览导出，非工程文件）、APK 解包杂物（`classes.dex`、`resources.arsc`、`lib/`、`META-INF/`）。需要时可由根目录 APK 重新解包/反编译。
- **不是可构建工程**：无 `build.gradle`/`gradlew`/文本 Manifest/R 映射；老 `armeabi` 原生库 + 内嵌 min3d，现代 SDK 也编不动。保持原样当只读基线即可。

### 常量位模式解码（重要）
反编译器把 float 常量的 **IEEE754 位模式当 int 打印**，直接读会误判。解码：
```python
import struct
f = lambda u: struct.unpack('<f', struct.pack('<I', u))[0]   # 32 位
g = lambda hi: f(hi << 16)                                    # const/high16 的高 16 位
```
例：`1086918619 -> 6.283185 (2π)`，`3207922817 -> -0.7071`，
`17302 (0x4396) -> 300.0`，`17174 (0x4316) -> 150.0`。

## 2. 关键常量（已解码）

| 常量 | 值 | 出处 / 网页位置 |
|---|---|---|
| `BASE_STAR_SIZE` | 16752 | `Star.java` |
| `NUM_FLARES` | 32 | `LensFlare.java`; `app.js:630` UV_COORDS 前注释 |
| `LENS_KILL_DISTANCE` | **150** | `0x43160000` high16；`app.js:750-751` |
| `LENS_DIM_DISTANCE` | **300** | `0x43960000` high16；`app.js:750-751` |
| `COS_45_DEG` / `SIN_45_DEG` | 0.7071 | `LensFlare.java` |
| `COS_135_DEG` | -0.7071 | `LensFlare.java` |
| `TWO_PI` | 6.283185 | `LensFlare.java` |
| 光源强度 `[sun, comet]` | **0.8, 0.6** | `CelestialController.java`; `app.js:646` |
| `ATTEN` | 1/0.15 = 6.667 | 两盏 POSITIONAL 光衰减；`app.js:198` |
| 环境光 | 0.2 | `shaders.js` |
| FOV / near / far | 短边 **53.13°** / 1 / 5000 | `app.js:1559`; `CelestialController` |
| `GL_SUBTRACT` | 34023 | `app.js` texEnv |

## 3. 类名 → 网页函数映射

| 原版 | 网页 |
|---|---|
| `CelestialController.java` (162KB) | `setupScene` 812、`updateCamera` 1266、`frame` 1845、`rebuildSystem` 1540 |
| `LensFlare.java` (45KB) | `createLensFlare` 638、`drawObj` 早分支 270 |
| `Star.java` (22KB) | `createStar` 439、`updateStar` 929 |
| `Planet.java` (12KB) | `makePlanet` 358、`updatePlanets` 1086 |
| `Comet.java` | `createComet` 494、`updateComet` 1035 |
| `OrbitRings.java` | `createOrbitRings` 507 |
| `ParticleManager.java` | `createParticleManager` 547 |
| `easing/Expo.java` | `U.expoOut`（`app.js:923` 同名实现） |
| `min3d/core/Renderer.java` (35KB) | `drawObj` 264；`totallyDrawSelf` 走 else 分支直接 `p14.draw()` |
| `min3d/core/Object3d.java` | `Obj` 150、`localMatrix` 201 |
| min3d 固定管线 | `js/shaders.js` + `js/gl.js` |

**管线等价**：3 个纹理单元 `uTexOn[3]` / `uUvMat[3]`（mat3 数组）；`GL_COMBINE` 的 MODULATE/ADD/REPLACE/SUBTRACT 由 `uRgbOp/uRgbS0/uRgbS1/uRgbOpnd0/uRgbOpnd1/uAlphaOp/uAlphaS0/uAlphaS1` 等价实现；预乘 alpha 贴图；MIN=NEAREST_MIPMAP_NEAREST、MAG=LINEAR；`uNormalScale` 对应原版行星法线缩放 0.25（未开 GL_NORMALIZE）。
`uUvMat` 是 `mat3[3]` → `GLU.setUniforms` 只有 `length===27` 才走 `uniformMatrix3fv`；自绘对象必须传 `identityUv3`（27 floats），普通对象用 `uvMats`（27）/ `identityUv`（9）复位。

## 4. 镜头光晕完整规格（本次补齐重点）

### 距离自适应（`drawSelf` 748-766）
```
d < 150            intensity = 0                     近处只有恒星本体表面细节 + shine/corona
150 <= d < 300     Expo.easeOut((d-150)/150, 0, 1)  鬼影/星芒/彩虹环淡入
d >= 300           v50 = 1 + (d-300)/300            越远越亮，成为亮光源
```
`pulse = 0.97 + sin(15t) * (0.03 * sin(25t))`（`app.js:733`）。

### 32 片索引与 UV 图集（`assets/lensflares.png`，6 分区）
```
UV_COORDS: 0 SMALL_GLOW | 1 BIG_GLOW | 2 HALO | 3 OCTO | 4 STARBURST | 5 RAINBOW
k=0,1  变形宽条纹 (streak, uv=0, 蓝 0.5/0.5/1, alpha 0.9/0.5)
k=2    核心大光晕 (uv=1, 白 alpha 0.6, 永远保留 0.75 亮度)
k=3    星爆       (uv=4, 白 alpha 0.6)
k=4..7 锐利星芒臂 (uv=1, 白 alpha 0.6, k=5/6 绕视线旋转 ±45°, k=7 竖臂)
k=8    彩虹环     (uv=5, 光源色 alpha 0.6, length=0.25)
k=9..31 沿光轴散布的随机彩色鬼影 (uv 随机取前 4 块)
```
`radii`：`[0]=100`（streak 开启时 200）、`[1]=200`、`[2]=50`、`[3]=80`、`[4..7]=200`、`[8]=80`；其余 `(0.5+rand*0.5)*(i%2?25:5)`。
`lengths`：`[8]=0.25`；其余 `((0.25*((i%4)/4)+0.2*i/4)*2.3)-0.4` 再 ±0.1。
鬼影中心 `center = lp + flareVec * lengths[k]`，`flareVec` 由相机到光源距离沿视线反推。
随机色 `colorNoise`：每片 4 顶点同源色，`0.3~1.0` 乘光源色，alpha `0.2~0.4`。

### 开关（`applyOptions` 673）
网页 `config.flareExtras` 合并原版 4 个独立开关：
`useStreak` / `useStarBurst` / `useSharp` / `useRainbow`。
改开关时**只重建** UV、`radii/lengths`、顶点色并 `bufferSubData`，不重建星系（WE 属性 `flareextras` 与面板 `[data-key=flareExtras]` 均即时生效）。

### 光源与遮挡
- 注册：`createLensFlare([sunObj.sun, cometObj])`（`app.js:897-900`），对齐 `CelestialController` 的 `sun.getBody()` + `comet.getModel()`。
- `raySphere(camPos, dir, center, radius)`（1001）判别式 `b²-4ac>=0`；`updateLensFlareOcclusion()`（1010）每帧由 `frame` 1884 调用，行星挡住太阳/彗星时把 `lightStates[s]` 置 false，整串鬼影消失。

### 为什么之前"不像原版"
`drawObj` 原先把 `o.drawSelf` 包在 `!justContainer` 里，而 `LensFlare`/`ParticleManager`/`OrbitRings` 都是 `totallyDrawSelf:true, justContainer:true` → **整套自绘光晕从未绘制**。修复方式是在 `drawObj` 开头加 `totallyDrawSelf && drawSelf` 早分支（270-280），对齐 min3d `Renderer.drawObject` 的 else 分支。

## 5. 恒星远近表现

- `Star.java` 结构：`sun`（双层日面贴图 + 帧动画）、`shine`（5.3×5.3 billboard, blend 1/771）、`corona`、`flash`，颜色由 `STAR_COLORS[8]` HSV 派生，超新星事件。
- `updateStar` 978：`st.sun.textures[0/1].visible = !!config.starDetail` —— 关掉后只剩纯色日面 + shine/corona，近景细节消失、变成亮光源。对应 WE 属性 `starsurface` / 面板 `[data-key=starDetail]`。
- 日面纹理 `sun.png` / `sun_shine.png` / `sun_corona.png`，光晕图集 `assets/lensflares.png`。

## 6. 相机 / 视角 / 调试参数

`VIEWS`（1173，1-based URL `?view=N`）：1 星系全景(-2) / 2 斜角俯瞰(-5) / 3 俯视星系(-4) / 4 侧向环视(-3) / 5 深空漫游(-7) / 6 彗星伴飞(-8) / 7 行星随行(-1)。
远景验证用 **view=2/3/4**（能看到亮光源 + 条纹 + 彩虹环 + 鬼影），近景验证用默认或 ride。

URL 参数（`app.js:1935-1959`）：`view=N` `ride=N` `random=1` `panel=1` `nova=1` `seed=N` `wesim=1` `wefps=N` `limit=N` `fps=N|1|0` `showfps=1|0` `trans=0` `noclouds=1` `hud=0` `blank=1`（空白页，用于清 localStorage）。

WE 属性（`WE_PROPS` 1319，与 `project.json` 一一对应，共 28 项）：
`starcolor starsize orbitalspeed spinspeed systemscale viewinterval transition random starsurface flares clouds asteroids comet orbitrings ringshadow starfield nebula lensflare flareextras autoviews tapsupernova dragrotate wander vizpulse vizwave showgear showfps fpslimit`。
面板 `[data-key]` 用的是 `config` 的 camelCase 键（如 `starDetail`、`flareExtras`）。

## 7. 已知陷阱（省得重复踩）

1. **headless Chrome 的 `Page.captureScreenshot({fromSurface:true})` 返回过期合成帧**，A/B 截图会"没变化"；`fromSurface:false` 全黑。可信做法：包装原生 `requestAnimationFrame`，在 app 的 `frame` 回调跑完 `render` 后、合成之前**同步** `readPixels`（默认帧缓冲 `preserveDrawingBuffer=false`，延迟到下一 task 读会全黑；定时器回调不在合成周期里，会读到白缓冲）。
   回归脚本用 `window.__v.want` **按需抓帧**（每次仅一次 readPixels），避免每帧读拖慢渲染导致 `dt` 变大、画面失真；也切勿包装所有 GL 方法逐次 `getError()`（同步 GPU 栅栏，实测把渲染拖到停摆、耗时从 23s 涨到 103s）。
   **「headless 约 34 帧后停止发 rAF」是误判，已更正**：真正原因是粒子 UV 越界异常使 `frame()` 没排下一帧（详见第 10 条），渲染循环整条死掉，看起来才像 rAF 停发；修复后 rAF 连续 8 秒持续增长到 59 帧。`Page.startScreencast` 仍能稳定请求合成帧（回归保留）；`Emulation.setFocusEmulationEnabled` / `setWebLifecycleState` / `setIdleOverride` / 输入事件 / `HeadlessExperimental.beginFrame` / CSS 无限动画保活对"停发"实测均无效——因为那本来就不是节流问题。差分另开一次导航并快速连续抓帧（不长时间 sleep）。
   等待不足会抓到初始化过曝白屏（avgL≈255），故断言设亮度上界。
2. **`GL_INVALID_OPERATION 1282`**：自绘对象给 `uUvMat` 传 9 floats 会错走 `uniform1fv`。必须 `identityUv3`（27 floats）。
3. `GLU.setUniforms`（`gl.js:49`）：`pr.arrays.has(k)` 且非 27 长 → `uniform1fv`；9 或 27 → `uniformMatrix3fv`。
4. **纹理状态残留**：非 `ignoreTextures` 对象绘制前必须 `texOn.fill(0)` + `setDefaultTexUniforms()` + 3 个 uvMat 复位，否则上一对象的贴图会叠到当前天体（曾出现白/灰漩涡）。`ignoreTextures` 对象要**保留**上次状态（原版小行星带依赖它）。
5. `starfield` 半径 2 / `nebula` 半径 1.5（near=1 时半径 1 会被裁掉）。
6. 帧率节流必须**严格** `< interval` 比较，加容差会连续放行；限帧时禁用自适应分辨率，否则 `dt` 变大误降到 60%。
7. `starScale` 重建分支要续 `rafId`，否则主循环停止。
8. WE 宿主不传滚轮/右键/中键/触摸/键盘事件，面板滚动需自绘滚动条。
9. `const/high16` 高 16 位立即数是上面常量位模式的来源；`.ag` IR 文件已于建仓前清理，可用反编译 Java 或根目录 APK 的 `classes.dex` 复核。
10. **单帧异常会杀死整个渲染循环**（用户报"运行 2 秒左右画面就暂停"的根因）。`createParticleManager` 的 `uvTile` 是 16 项扁平表（4 贴图 × 4 角点，生成式 `(i,q)` → `[u,v]`），绘制时却写成 `uvTile[p.type]` 当成"4 个角点的数组"，`p.type` 只取 0~3，q=2 时 `uvs[2]` 为 undefined → `TypeError: Cannot read properties of undefined (reading '0')`（`app.js:597`）。粒子首次生成约在 33 帧（真实 16~30fps ≈ 1~2 秒），异常让 `frame` 结尾的续帧语句没执行 → 永久冻结，且 `visibilityState` 仍 visible、无 fatal、WE 未调 `setPaused`，极易误判为浏览器 rAF 节流。正确索引 `uvTile[p.type * 4 + q]`。
    防护：`frame` 拆成 wrapper + `frameBody`，`try { frameBody(now); } finally { scheduleFrame(); }` 保证任何单帧异常都续帧（异常仍上报 console）；再加 `watchDog`（`STALL_MS=1200` 无帧则切 `setTimeout` 16ms 驱动）兜底真正的 rAF 停发。`STALL_MS` 不可过小：软渲染 + screencast 单帧间隔可能 >400ms，实测 400ms 会误切 fallback，使回归 hook 等不到 rAF 回调而超时（4/5）；改 1200ms 后 5/5。

11. **小行星带转速极慢是原版行为，别"修"快**（`CelestialController.updateScene` 约 2112 行）：`v9.rotation().z -= asteroidSpinSpeed * ((5-i)+2) * dt`。`rotation` 单位是度（min3d 用 `glRotatef`，新版 `rot*D2R`），原版**没有**弧度→度转换，直接把 `baseOrbitalSpeed`（默认 0.08 rad/s）当度/秒用 → 内圈 `0.08*7=0.56°/s`（一圈 10.7 分钟）、外圈 `0.08*3=0.24°/s`（25 分钟）。新壁纸 `drawScene` 曾误乘 `R2D`，快 57.3 倍（内圈 11.2 秒一圈）。
    `asteroidSpinSpeed` 是跨帧持久字段：无音乐时重置为 `baseOrbitalSpeed`；音乐可视化时 `goal = baseOrbitalSpeed * 100 * bass²`（`1120403456`=100.0），按 `goal<spin ? 0.01 : 0.6`（`1008981770`=0.01、`1058642330`=0.6）逐帧逼近，不能每帧从基速重算。`dt` 来源 `v13 = (now-timeLast)*0.001`（`981668463`=0.001），`% 360`（`1135869952`=360.0）。

12. **自动浏览（tour）是随机慢巡游，不是顺序循环**（`CelestialController`）：`cameraView` 编码 `-8..-1` 为 8 个全局视角、`>=0` 为行星随行索引；`randomCameraView()` 从 `planets.length+8` 个里随机抽（`nextInt(planets.length+8)-8`）并用 `disabledView` 过滤。
    - `startNextTourTransition()`：do...while 排除当前视角、`viewTrackSun = random.nextBoolean()`、`startCameraTransition(10 + random*5)` → **过渡 10~15 秒**（`1092616192`=10.0、`1084227584`=5.0），相机几乎一直在缓慢移动；新壁纸曾用 2.6 秒瞬切，观感完全不同。
    - 触发（`updateScene` 1817）：`cameraTouring && transitionDT >= transitionTime && tourCoolDownDT <= 0`；过渡结束后 `transitionDT = -4`（`1082130432`=4.0）、`transitionTime = preferredTourTime`（`-5/-7` 固定 10 秒），停留计时从过渡**结束**起算。`preferredTourTime = 20*preference_tour_time/100`（默认 50 → 10 秒），`preferredTransitionTime = 20*preference_transition_time/100`（默认 10 → 2 秒，仅手动切换用）。`tourCoolDownDT` 手动交互后置 10 秒或 3 秒（`1077936128`）。手动 `switchCamera(-48/-49)` 才是顺序 ±1、`-50` 随机。
    - 相机常量核对（`v9 = 2*(screenOffset-0.5)`）：`cameraHeight = starScale*(20+15*v9)`、`cameraDistance = -starScale*(120+30*v9)`、`cameraAngle = 0.3*v9*π`（`1101004800`=20、`1097859072`=15、`1123024896`=120、`1106247680`=30、`1050253722`=0.3、`1078530011`=π）。`-2` `eye=[0,cameraHeight,cameraDistance]` rotateY(cameraAngle)；`-3` `eye=[0,0,starScale*150*(1+0.5*screenOffset)]` rotateY(`0.02*time*2π`)（`1125515264`=150、`1017370378`=0.02）；`-4` 俯视 `eye=[0,-1.5*cameraDistance,0]`、`up=[1,0,0]`（**新壁纸曾误用 3×，已改 1.5×**）；`-5/-6` `eye=[0,5*cameraHeight,2*cameraDistance]` rotateY(cameraAngle+π/4)、target z=100，`-6` 另把 up 旋转 π/4（`1061752795`=π/4）；`-7` 再 rotateX(sin(0.02*time)*π/4)、target z=`2*starScale*15`；`-8` 彗星伴飞（无彗星降级 -7）；`-1` 原版无 case，落 default 即等同 -5。
    - 未移植：`viewTrackSun` 随机布尔（`setCameraVectors` 的 p16）会影响 -8 等视角；`wanderingEye` 原版是旋转 target 向量（`0.1*sin(0.6*time)` 等），新壁纸是给 eye 加 sin 扰动。

13. **镜头光晕的轴不会歪，但鬼影串会「整串跳位」**（用户报"有的时候光学特效位置歪了"）：
    - ` flareVec = (cam.pos + norm(target-pos)*dist0) - lightPos`，终点恒在视轴上；透视投影把 3D 直线映为 2D 直线，且视轴点恒投影到 NDC(0,0)，因此 32 片鬼影中心**严格共线且过屏幕中心**，与视角/过渡/交互无关。CDP 探针 hook `bufferSubData` + `uniformMatrix4fv` 抓真实顶点与 vpMat 实测：`view=2/4` 的轴垂直残差 `0.00000`、拟合斜率与「太阳→中心」斜率完全一致（0.8783 / 0.8763），`flare[0]` 世界中心 `[0,0,0]` 与太阳投影重合。`vertical/horizontal` 与 `M.lookAt` 同源（cross(up,z)、cross(z,x)），条纹/星芒臂也不会倾斜。所以「歪」不是投影或轴计算错误。
    - 真正会造成"偶尔看着不对"的两处差异：① 原版 `resetLensCharacteristics()` **只在构造函数调用一次**（`LensFlare.java:215`），鬼影的随机 `lengths/radii/UV` 一经生成终生不变；网页版曾把 `resetLens()` 挂在 `applyOptions()` 里，每切一次「光晕星芒与彩虹光环」或重建星系就整串重新洗牌。② `drawSelf` 原先用紧凑计数 `f` 写 `vData`，而 `uvs/colors` 按 `(s*32+k)` **固定槽位**布局；当某光源被 `inFrustum`/`lightStates` 跳过（彗星出视锥、行星遮挡），后续光源的顶点会错位到前一个光源的槽位，误用其贴图与颜色。
    - 修法：构造时一次生成 `o.lensSpecs[k]`（32 个槽位的随机 r/l/ui）与 `o.lensFixed`（core/streak/burst/sharp/rainbow 固定规格），`specFor(k)` 只按开关挑槽位，`applyOptions` 不再重新随机；`drawSelf` 顶点按 `(s*32+k)*4` 固定槽位写，非活动光源槽位 `vData.fill(0)` 成零面积四边形，恒绘制 `sources.length*32*6` 个索引。
    - 实证：切 `flareextras` off/on 后 `k>=9` 固定槽位最大位移 `0.556`（相机微动噪声），`k<9` 开关槽位 `55.749`，切回最大差 `1.064`；回归 `5/5 PASS`，`diff flareextras` 从整串洗牌时的 3.92% 降到 0.96%（只剩开关相关槽位）。

14. **点击屏幕是「在完整码空间上 ±1」，半屏决定方向；行星视角必须各占一个码**（用户报"原版点击会依次浏览各个行星，我们这版不太一样"）。
    - 原版 `onCommand("android.wallpaper.tap", x, y)`（约 1077 行）：`tapExplodeStar`（默认开）且 `sun.eventState == 0` 且 `|x/w-0.5|<0.1 && |y/h-0.5|<0.1`（`1056964608`=0.5、`1036831949`=0.1）→ `sun.blowUp(3.0)`、`tourCoolDownDT=10.0`；若 `cameraView != -1` 再 `switchCamera(-1, lastView, 2.0)`（切到 -1 全局视角、2 秒过渡）；`v1=1` 使本次点击**不切视角**。太阳事件进行中（`eventState != 0`）也直接 `v1=1`。
    - 否则若 `tapChangeView`（默认开）：`tourCoolDownDT=3.0`；`tapRandomView` 默认关，故按**半屏方向**：横屏 `x > w/2` → `-48`（前进），反之 `-49`（后退）；竖屏用 `y`，且 `y >= h/2` 为后退（方向相反）。`tapRandomView` 开时走 `-50` 随机视角。均用 `preferredTransitionTime`（默认 2 秒）。
    - `switchCamera(-48/-49)` 在 `[-8, planets.length-1]` 上 ±1 循环：`-48` 越过 `planets.length-1` 回 `-8`，`-49` 低于 `-8` 回 `planets.length-1`；`disabledView` 过滤（`-8` 需彗星存在，即 `disabledViews & 256`；行星视角需 `disabledViews & 64` 未置位）。`setCameraVectors(p15)` 中 `p15 >= 0` → `planets[p15].position()/getSize()` 的随行视角。
    - **网页版此前的错误**：注释（`app.js` §相机视角）已写对码空间，实现却把"行星随行"压成**单个 `-1` 槽位** + 固定轮换表 `RIDE_ORDER=[5,4,6,7,3,8,2,1]`，`VIEWS` 只有 8 项且点击一律 `nextView(1)`。结果要点 7 次才进一次随行、再 7 次才换下一颗行星，完全不是"依次浏览各行星"；自动浏览候选池也只有 8 个 VIEWS，缺 `planets.length` 个行星视角。
    - 修法：`VIEWS` 恢复 8 个全局码 `-8..-1`（`-1` 改「斜角环视」，落原版 `setCameraVectors` 的 default 即等同 -5）；`setCameraVectors` 的 `default` 分支支持 `code>=0` → `planets[code % planets.length]` 随行，且只有全局码（`code<0`）才追加 `viewAngleOffset`/`viewZoom`；新增 `enabledCode`/`viewCodeList`/`gotoCode`/`stepView`，`stepView` 严格复刻 -48/-49 回绕与 `disabledView(-8)`（彗星关闭时跳过）；自动浏览候选池改为 `viewCodeList()`；`gotoView` 退化为 `gotoCode(VIEWS[idx].code)` 包装；手动冷却 `3.0` 秒。
    - 点击判定：中心 ±0.1 **或**太阳本体命中 → 超新星（保留网页版直观交互），`tourCoolDownDT=10` + `gotoCode(-1, true, 2)`；否则横屏左右 / 竖屏上下半屏 → `nextView(±1)`。键盘 `1`–`8` 直达 8 个全局视角。
    - 实证（CDP 合成 PointerEvent 探针，9 颗行星 → 17 个码）：`start=-5` 连点右半屏得 `-4,-3,-2,-1,0,1,2,3,4,5,6,7,8,-8,-7,-6,-5,-4`，左半屏回退 `-5,-6,-7`；中心点击触发超新星并切 -1、cooldown 10、过渡 2 秒。已固化为 `tools/verify.mjs` 的 `tap sequence` 默认断言。
    - **出生动画会吞掉点击**：`star.eventState` 初始为 1（出生动画），约数秒后变 0；原版此时点击不切视角，网页版照搬了这个判定。回归脚本新增 `waitSunReady()` 等 `celestialViewInfo.sunEvent === 0` 再抓帧/点击，否则会抓到 avgL≈255 的初始化过曝白屏或误判点击无效。

15. **WorkBuddy 内置预览以 `file://` 打开 `index.html`，贴图会被判为跨域数据**（用户报"预览失败"，面板显示「初始化失败: Script error.」）。
    - Chrome 对 `file://` 使用 opaque origin：`<img src="assets/sun.png">` 能 `onload`，但 `drawImage` 后 `getImageData` 抛 `SecurityError: The canvas has been tainted by cross-origin data`（`js/gl.js` 预乘 alpha 处）；直接改用 `UNPACK_PREMULTIPLY_ALPHA_WEBGL` + `texImage2D(..., img)` 也不行，实测抛 `The image element contains cross-origin data, and may not be loaded.`。异常发生在异步 `img.onload` 回调里，`window.onerror` 只能拿到被浏览器屏蔽后的 `"Script error."`（因脚本本身也是 file:// 跨域），所以屏幕上那句提示看不出根因。
    - 初版修法（`location.protocol === 'file:'` 才注入内联数据）**不够**：见第 16 条。最终方案：`tools/gen-texdata.mjs` 把 30 张贴图内联成 `js/textures-data.js`（`window.__CEL_TEX_DATA__`，约 2.4 MiB base64）；`index.html` 同步引入该脚本，`app.js` 的 `ensureTexData()` 不再判断协议、只做动态注入兜底，`loadAllTextures()` 无条件优先用同源 `data:` URI；`gl.js` 的 `loadImage` 另加一次 `SecurityError`/加载失败自动改用内联数据重试（经 `window.__CEL_TEX_FALLBACK__(name)` 共享注入 promise），并把 reject 信息写具体。`window.onerror` 对 `"Script error."` 改为显示「脚本错误信息被浏览器屏蔽（多为 file:// 跨域预览限制）(文件:行)」。
    - WE / http(s) 环境完全不加载这 2.4MB 文件，仍走 `assets/` 相对路径，性能零影响。**贴图变更后需重跑 `node tools/gen-texdata.mjs`**，并同步 `js/textures-data.js` 到 WE 目录。
    - 验证：file:// 复现脚本抓到 30 次 `getImageData` SecurityError；修复后 `fatal=null`、`loadingDone=true`、异常事件为空、中心 64×64 `readPixels` 有有效亮度、`gl.getError()=0`；http 回归仍 6/6 PASS。

16. **判断"是否 opaque origin"不能用 `location.protocol`**（用户第二次反馈「还是报错，不过外部浏览器能正常运行」）。
    - 内置预览面板实际地址是 `http://127.0.0.1:10623/static-html/<hash>/index.html`，服务器**实时读取工作区文件**（`curl` 逐一确认 `index.html`/`js/gl.js`/`js/app.js`/`js/textures-data.js`/`assets/space.png`/`css/style.css` 全部 200）。所以不是文件缺失或缓存，而是页面处在 opaque origin（srcdoc / sandbox iframe 之类）：经典 `<script>` 与 `<img>` 能加载，但 `getImageData` 仍判为跨域污染；此时 `location.protocol === 'http:'`，初版 `ensureTexData()` 直接返回 `null`，于是走 `assets/` 路径并抛 `贴图像素读取失败(SecurityError): assets/space.png`，`retryWithData()` 也因全局从未注入而无效。
    - 修法：`index.html` 在 `js/math.js` 之前同步引入 `js/textures-data.js`，保证 `window.__CEL_TEX_DATA__` 在 `app.js` 执行前就位；`ensureTexData()` 删掉协议判断（仅保留动态注入兜底），`loadAllTextures()` 无条件优先用 `data:` URI；`gl.js` 的 `retryWithData` 改为 async，可通过 `window.__CEL_TEX_FALLBACK__(name)` 触发同一份注入 promise 后重试。
    - 关键性质：**`data:` URI 图片在 `origin === 'null'` 的页面里不污染 canvas**（CDP 探针在 `data:text/html` 页实测 `getImageData` 返回 OK），因此内联方案对 file:// / srcdoc / sandbox / 普通 http 全部成立。注意 headless Chrome 的 Private Network Access 会阻止 `data:` 页加载 loopback 资源（`The request client is not a secure context and the resource is in more-private address space 'loopback'`），所以别用裸 `data:` 页 + `<base>` 去模拟内置预览，会误判为"脚本 404"。
    - 验证：直接导航内置预览 URL → `hasTexData=true`(30)、`fatal=null`、`loadingDone=true`、中心亮度 233、`glErr=0`、零异常事件；`file://` 直接导航同样通过（亮度 232.9、零异常）；`node tools/verify.mjs` 6/6 PASS（33.7s）。

## 8. 改动交付清单（本次）

`js/app.js`：`drawObj` 早分支、`createLensFlare` 重写、`raySphere`/`updateLensFlareOcclusion`、`updateStar` 的 `starDetail`、`applyOptions` 与 WE/面板联动、`identityUv3` 两处调用点、删除调试辅助。
后续修复「运行 2 秒画面暂停」：粒子 UV 索引 `uvTile[p.type * 4 + q]`、`frame`/`frameBody` + `try/finally` 续帧、调度器 `scheduleFrame`/`startLoop`/`stopLoop` + `watchDog` 兜底。
后续保真「原版小行星带转得很慢」：`drawScene` 去掉 `* R2D`，`asteroids.spin` 改为跨帧持久并按原版系数逼近 goal。
后续保真「自动浏览与视角」：`VIEWS` 补 -6、`-4` 俯视高度改 1.5×；`nextView` 自动分支改为随机候选 + 10~15 秒过渡、ride 随机行星，手动分支顺序 ±1 并置 10 秒冷却；`gotoView` 支持过渡时长覆盖；`updateCamera` 过渡结束重置 `view.lastSwitch`，主循环加 `!trans` / `tourCoolDownDT` 判定与递减；新增只读 `window.celestialViewInfo` 调试出口。
后续排查「光学特效位置歪了」：`createLensFlare` 增加 `lensSpecs`/`lensFixed`/`specFor`，`applyOptions` 不再调用 `resetLens` 重算随机；`drawSelf` 顶点改固定槽位 `(s*32+k)*4`、非活动光源填零面积、恒 64 片绘制。
后续保真「点击依次浏览各行星」：删除 `RIDE_ORDER`，`VIEWS` 第 8 项由 `-1 行星随行` 改回 `-1 斜角环视`；`setCameraVectors` 支持 `code>=0` 行星随行；新增 `enabledCode`/`viewCodeList`/`viewLabel`/`gotoCode`/`stepView`，`gotoView` 改为包装，`nextView` 手动分支用 `stepView` + 3 秒冷却、自动分支候选池覆盖行星；`handleTap` 按半屏方向 ±1、中心 ±0.1 触发超新星并切 -1；`?ride=N` 直接 `gotoCode`；`celestialViewInfo` 增加 `planetViews`/`codeCount`/`sunEvent`。`index.html` 提示文案与快捷键 `1`–`8` 同步更新。
`tools/verify.mjs`：默认套件增加 `tap sequence` 断言（6/6 PASS，约 33s），新增 `waitSunReady()` 等出生动画结束，`--no-tap` 可关闭。
后续修复「预览失败 / Script error.」：`js/gl.js` 的 `loadImage` 加内联数据重试与具体报错；`js/app.js` 新增 `ensureTexData()` 与 `window.__CEL_TEX_FALLBACK__`，`window.onerror` 对 `Script error.` 显示可诊断文案；新增 `tools/gen-texdata.mjs` 与 `js/textures-data.js`。
二次修复「内置预览仍报错、外部浏览器正常」：`index.html` 在最前同步引入 `js/textures-data.js`；`ensureTexData()` 去掉 `location.protocol` 判断、`loadAllTextures()` 无条件优先内联数据；`gl.js` 的 `retryWithData` 改 async 支持 `__CEL_TEX_FALLBACK__(name)` 共享注入 promise。四个文件 `index.html`、`js/app.js`、`js/gl.js`、`js/textures-data.js` 均已同步到 `D:/SteamLibrary/steamapps/common/wallpaper_engine/projects/myprojects/celestialbodies/`（md5 一致）。
