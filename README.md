# 天体 · Celestial Bodies (WebGL)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![WebGL2](https://img.shields.io/badge/WebGL-2-orange)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

纯前端、零依赖的 **WebGL2 太阳系动态壁纸**。无需构建、无需安装，双击 `index.html` 即可在浏览器中运行，也可直接作为 [Wallpaper Engine](https://www.wallpaperengine.io/) 的网页壁纸使用。

**在线体验**：<https://reverieofnight.github.io/CelestialBodies/>（由 GitHub Pages 自动部署）

![预览](preview.jpg)

> **移植说明**：本项目是 Android 动态壁纸 *Celestial Bodies*（v3.7.7，包名 `com.gentlemandroid.android.CelestialBodies`）的**非官方 WebGL2 移植 / 重制版**——基于原版的渲染管线、算法参数与贴图素材在 Web 端重新实现，与原开发者无关，也未获其授权或认可，仅供学习与研究。版权说明见文末「许可证与版权声明」。

## 特性

- **太阳系**：恒星（双层日面、耀斑、超新星重生）、各大行星与月球、云层、大气、行星环与环影、小行星带、彗星
- **深空与光学**：星空、星云、粒子、32 片镜头光晕（鬼影、星芒、彩虹环，带遮挡检测与距离自适应淡入/淡出）
- **视角**：8 个全局视角 + 每颗行星的随行视角；拖动旋转、滚轮缩放；自动导览随机切换并带缓慢过渡
- **交互**：点击左右半屏（竖屏为上下半屏）依次浏览视角与行星；点击太阳或屏幕中心触发超新星；镜头缓慢漫游
- **音乐可视化**：Wallpaper Engine 下自动接入系统音频（低音 → 恒星脉动/变色，高频 → 耀斑增强，频谱 → 轨道波形）；浏览器下支持内置节拍演示、麦克风、本地音频文件
- **设置面板**：恒星颜色/大小、公转/自转速度、星系尺度、随机太阳系、各项特效开关、视角与帧率设置，配置自动保存到 `localStorage`
- **性能**：帧率上限跟随 Wallpaper Engine 性能设置（默认安全上限 30 FPS），渲染卡顿时自动降低内部分辨率；可选 FPS 悬浮窗（帧率、帧耗时、1% Low、帧率曲线）
- **开箱即用**：`file://` 直接打开也能运行（贴图内联为 data URI 兜底）；`project.json` 提供 28 项 Wallpaper Engine 可调属性

## 快速开始

### 浏览器

直接双击 `index.html`，或起一个本地静态服务器：

```bash
npx serve .
# 或
python -m http.server 8080
```

麦克风可视化需要在 `localhost` 或 HTTPS 下使用。

### Wallpaper Engine（可选）

1. 将整个项目目录复制到 `wallpaper_engine/projects/myprojects/celestialbodies/`（或在 Wallpaper Engine 的壁纸编辑器中新建网页壁纸并放入这些文件）。
2. 在 Wallpaper Engine 中选择「天体 · Celestial Bodies」。
3. 所有选项都可在 Wallpaper Engine 右侧属性面板中调整，修改即时生效。

## 操作方式

| 操作 | 效果 |
|---|---|
| 拖动 | 旋转视角 |
| 滚轮 | 缩放 |
| 点击左 / 右半屏（竖屏为上 / 下半屏） | 上一个 / 下一个视角（含行星随行视角） |
| 点击太阳或屏幕中心 | 触发超新星 |
| `空格` | 切换视角 |
| `S` | 触发超新星 |
| `1`–`8` | 直接跳转到 8 个全局视角 |
| `H` | 隐藏 / 显示全部界面 |
| `P` | 显示 / 隐藏 FPS 悬浮窗 |
| `F` | 全屏 |
| `Esc` | 关闭设置面板 |

## URL 调试参数

| 参数 | 说明 |
|---|---|
| `?view=1..8` | 启动时跳转到指定全局视角 |
| `?ride=N` | 启动时进入第 N 颗行星的随行视角（从 0 开始） |
| `?random=1` | 启动时生成随机太阳系 |
| `?panel=1` | 自动打开设置面板 |
| `?nova=1` | 启动 1.2 秒后自动触发超新星 |
| `?showfps=1` / `?showfps=0` | 打开 / 关闭 FPS 悬浮窗 |
| `?fps=1` / `?fps=0` | 同上；`?fps=N` 同时把帧率上限设为 N |
| `?limit=N` / `?limit=auto` / `?limit=0` | 设置帧率上限（`0` 为不限制） |
| `?wefps=N` | 模拟 Wallpaper Engine 上报帧率（配合 `?limit=auto` 验证限帧） |
| `?hud=0` | 隐藏提示与设置按钮 |

## 目录结构

```text
.
├── index.html               # 页面骨架、设置面板、加载/错误提示
├── css/style.css            # 界面样式
├── js/
│   ├── math.js              # 轻量向量 / 矩阵库
│   ├── gl.js                # WebGL2 辅助：着色器、VAO、几何体、贴图加载
│   ├── shaders.js           # 与原版 min3d 固定管线等价的着色器
│   ├── system.js            # 恒星色表、行星参数与轨道生成算法
│   ├── textures-data.js     # 贴图内联数据（由 tools/gen-texdata.mjs 生成）
│   └── app.js               # 主体：渲染、相机、交互、音频可视化、WE 接口
├── assets/                  # 贴图素材（行星、太阳、星云、镜头光晕等）
├── project.json             # Wallpaper Engine 工程与属性定义
├── preview.jpg              # 预览图
├── LICENSE                  # MIT 许可证
├── THIRD_PARTY_NOTICES.md   # 第三方素材与版权声明
├── tools/
│   ├── gen-texdata.mjs      # 重新生成 js/textures-data.js
│   └── verify.mjs           # 无头浏览器回归测试
└── docs/ORIGINAL_NOTES.md   # 原版算法对照、常量解码、移植笔记与已知陷阱
```

## 开发与测试

需要 Node.js 22+（仅用于工具脚本，运行壁纸本身不需要 Node）。

```bash
# 修改 assets/ 贴图后，重新生成内联贴图数据
node tools/gen-texdata.mjs

# 无头浏览器回归测试：自动起静态服务器 + headless Chrome，检查 GL 错误、渲染亮度、开关差分、点击序列
node tools/verify.mjs
node tools/verify.mjs --view 2,3 --prop showfps=true --diff lensflare
node tools/verify.mjs --no-diff --no-tap --wait 3000
node tools/verify.mjs --shots --out .verify-shots
```

`verify.mjs` 默认从常见路径查找 Chrome，也可用 `--chrome <路径>` 或环境变量 `CHROME_PATH` 指定。完整的算法对照、常量与踩坑记录见 [`docs/ORIGINAL_NOTES.md`](docs/ORIGINAL_NOTES.md)。

## 技术要点

- 纯静态：HTML + CSS + 原生 JavaScript（IIFE，无模块打包、无第三方依赖）
- WebGL2 单画布；纹理单元组合、顶点光照与纹理矩阵对齐原版 min3d 固定管线语义
- 贴图在普通环境下走 `assets/` 相对路径；在 `file://`、沙盒 iframe 等受限来源下自动改用 `js/textures-data.js` 中的 data URI，避免 canvas 跨域污染
- FPS 悬浮窗与自适应分辨率均在单帧回调内完成，不引入额外定时器

## 许可证与版权声明

- 本仓库中**自行编写的源代码与文档**以 [MIT License](LICENSE) 开源；第三方素材与原始算法的权利归属详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 本项目是个人学习 / 研究性质的非官方 WebGL2 移植 / 重制，移植来源为 Android 动态壁纸 *Celestial Bodies*（v3.7.7，包名 `com.gentlemandroid.android.CelestialBodies`），与原开发者无关，也未获其授权或认可。
- `assets/` 中的贴图素材提取自原版 APK（v3.7.7），`js/system.js` 中的参数与生成算法、`docs/ORIGINAL_NOTES.md` 中的对照笔记均参考了原版实现。**上述素材与原始算法/美术资源的著作权归原作者所有，不随本仓库的 MIT 许可证授权**，请勿用于商业用途。
- 如原作者认为本仓库侵犯了您的权益，请通过 Issue 联系，我会及时处理（删除相关内容或下架仓库）。

## English

An unofficial, dependency-free **WebGL2 web port** of the Android live wallpaper *Celestial Bodies* (v3.7.7, package `com.gentlemandroid.android.CelestialBodies`), written in vanilla JavaScript. Just open `index.html` in a browser, or drop the folder into [Wallpaper Engine](https://www.wallpaperengine.io/) as a web wallpaper (`project.json` exposes 28 customizable properties, including system-audio visualization). Features procedural sun and flares, textured planets with clouds / atmospheres / rings / ring shadows, an asteroid belt, a comet, nebulae, a 32-sprite lens flare, supernova rebirth, automatic camera tours, click-to-browse planet views, and an FPS overlay. Code is MIT-licensed; textures and the original algorithm parameters are derived from the original Android app *Celestial Bodies* and remain the property of their respective author — for study and personal use only.
