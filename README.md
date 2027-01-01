# VEIL · 像素混淆器

> 把画面，藏进雾里。

一套纯前端的图片混淆工具：选一张图片，点一下——像素沿 **Gilbert 空间填充曲线** 重新排布，再做一次黄金比例步长的循环平移，画面立刻变成一团肉眼不可辨的色块；再点「反混淆」，原样归还。

**在线地址：**

- 独立站点 · GitHub Pages：<https://siweimidu.github.io/veil/>
- 个人主页子路径：<https://siweimidu.github.io/mix/>

## 功能

| 功能 | 说明 |
|---|---|
| 混淆 `mix` | `out[coords[(i+off)%N]] = src[coords[i]]`，`off = round(N×(√5−1)/2)` |
| 反混淆 `unmix` | 逆向置换；同时对旧版曲线做相邻像素平滑度打分择优 |
| 反色 `invert` | 逐通道 `255 − v`，alpha 不变；再点一次还原颜色 |
| 还原 | 一键回到载入时的原始像素 |
| 对比 | 双 canvas 叠加擦看：左原图 / 右当前，移动鼠标即擦，不改像素数据 |
| 保存 PNG | 按原始像素尺寸无损导出，文件名自动带 `-veil` / `-invert` 后缀 |
| 首屏演示 | 拖动分割线，直接对比「原图 / 混淆后」，松手后自动左右轻摆 |
| 内置样张 | 三张本地样张以 data URL 内嵌，`file://` 直接打开也能用 |

载入方式：点击选择 / 拖拽到页面 / `Ctrl`·`⌘ + V` 粘贴。快捷键：`M` 混淆、`U` 反混淆、`I` 反色、`R` 还原、`空格` 对比、`Esc` 退出放大。

## 算法

```js
// assets/js/cipher.js
gilbert(w, h, legacy)          // 空间填充曲线：N 个像素的遍历顺序 coords[]
offset(N) = Math.round(N * (Math.sqrt(5) - 1) / 2)
// mix   : dst[coords[(i + off) % N]] = src[coords[i]]
// unmix : dst[coords[i]]             = src[coords[(i + off) % N]]
```

- `off` 与 `N` 互质，置换是双射，混淆与反混淆互为逆运算。
- 像素置换放在 Web Worker（`assets/js/cipher.worker.js`）里执行，不阻塞界面；Worker 不可用或内部报错时自动退回主线程。
- 算法与原站 `tool39.cc/mix` 逐字节兼容：`test-cipher.mjs` 用 17 种尺寸（含 1×1、100×1、500×333 等非对称尺寸）对照原站实现，`mix / unmix / invert` 输出完全一致。

自测：

```bash
node test-cipher.mjs
# checks=136 fails=0
```

## 设计 · Claude 亮色风格

视觉规范取自 Claude Design System（`colors_and_type.css` + `components.css`）：

- **底色**：暖纸 `#faf9f5`，正文 `#3d3929`，标题 `#141413`，唯一强调色陶土 `#c96442`（`brand-500`）。
- **字体**：Newsreader（编辑感展示衬线，正体 + 斜体）、Lora（阅读衬线）、Poppins（紧凑 UI）、Geist Mono（代码与标签）；中文用 Noto Serif SC / Noto Sans SC 可变字体按页面用字裁剪。全部以 data URI 内嵌在 `assets/css/fonts.css`，离线可用。
- **液态玻璃**（亮色）：奶白磨砂 `backdrop-filter: blur(24px) saturate(1.35)` + 内高光边 + 随指针移动的径向高光（`--lx / --ly`）+ 暖色柔影。
- **背景**：四团低饱和柔光斑（陶土 / 杏 / 鼠尾草绿）缓慢漂移，叠加极淡纸纹颗粒。
- **动效**：标题按字遮罩升字（逐字 62ms 错峰）、滚动揭示、导航滑动胶囊、磁吸按钮、按压回弹、扫光幕布、结果弹性 pop、Gilbert 曲线描边 + 逐格点亮 + 光点巡游、FAQ 弹簧开合、数字滚动、首屏自动摆动的擦看滑块。
- **音效**：WebAudio 现场合成的轻量提示音，可一键关闭并记忆到 `localStorage`。
- **降级**：`prefers-reduced-motion` 下关闭位移与动画；触屏设备不启用自定义光标与磁吸。

## 目录

```
.
├── index.html
├── assets/
│   ├── css/style.css        页面样式（Claude 亮色 + 玻璃 + 动效）
│   ├── css/fonts.css        字体 data URI（tools/make-fonts.py 生成）
│   ├── js/cipher.js         像素置换核心（主线程 / Worker 共用）
│   ├── js/cipher.worker.js  Worker 包装
│   ├── js/site.js           首屏演示 / 工作台 / 动效 / 音效
│   ├── js/samples.js        内置样张（data URL）
│   ├── img/                 样张原图
│   └── favicon.svg
├── test-cipher.mjs          与原站算法的等价性测试（fixture 见 test/fixtures）
└── .github/workflows/deploy.yml
```

## 隐私

图片只在浏览器内存里处理，页面没有任何上传接口。混淆不是密码学加密：知道算法的人都能还原，适合“防一眼看穿”，不适合存放机密。

## 致谢

算法兼容原站 [tool39.cc/mix](https://tool39.cc/mix)。页面视觉、动效与交互为全新重写。
