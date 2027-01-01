# VEIL · 像素混淆器

> 一念隐去，一念复现。

这是一套纯前端的图片混淆工具：把一张图片的像素沿 **Gilbert 空间填充曲线** 重新排布，再做一次黄金比例步长的循环平移，画面立刻变成一团肉眼不可辨的色块；再点「反混淆」即可逐像素还原。

**在线地址：**

- 独立站点 · GitHub Pages：<https://siweimidu.github.io/veil/>
- 个人主页子路径：<https://siweimidu.github.io/mix/>

## 功能

| 功能 | 说明 |
|---|---|
| 混淆 `mix` | `out[coords[(i+off)%N]] = src[coords[i]]`，`off = round(N×(√5−1)/2)` |
| 反混淆 `unmix` | 逆向置换；同时对旧版曲线做相邻像素平滑度打分择优 |
| 反色 `invert` | 逐通道 `255 − v`，alpha 不变；再点一次还原 |
| 还原原图 | 一键回到载入时的原始像素 |
| 对比 | 双 canvas 叠加擦看，左原图 / 右当前，不修改像素数据 |
| 保存 PNG | 按原始像素尺寸无损导出，文件名自动带 `-veil` / `-invert` 后缀 |
| 内置样张 | 三张本地样张，以 data URL 内嵌，`file://` 直接打开也能用 |

载入方式：点击选择 / 拖拽到页面 / `Ctrl`·`⌘ + V` 粘贴。键盘快捷键：`M` 混淆、`U` 反混淆、`I` 反色、`R` 还原、`空格` 对比、`Esc` 退出放大。

## 算法

```js
// assets/js/cipher.js
gilbert(w, h, legacy)          // 空间填充曲线，得到 N 个像素的遍历顺序 coords[]
offset(N) = Math.round(N * (Math.sqrt(5) - 1) / 2)
// mix   : dst[coords[(i + off) % N]] = src[coords[i]]
// unmix : dst[coords[i]]             = src[coords[(i + off) % N]]
```

-  `off` 与 `N` 互质，置换是双射，混淆与反混淆互为逆运算。
- 像素置换放在 Web Worker（`assets/js/cipher.worker.js`）里执行，不阻塞界面；Worker 不可用时自动退回主线程。
- 算法与原站 `tool39.cc/mix` 逐字节兼容：`test-cipher.mjs` 用 17 种尺寸（含 1×1、100×1、500×333 等非对称尺寸）对照了原站实现，`mix / unmix / invert` 输出完全一致。

自测：

```bash
node test-cipher.mjs
# checks=136 fails=0
```

## 目录

```
.
├── index.html
├── assets/
│   ├── css/style.css        液态玻璃视觉 + 全部动效关键帧
│   ├── css/fonts.css        五份字体以 data URI 内嵌（离线可用）
│   ├── js/cipher.js         像素置换核心（主线程 / Worker 共用）
│   ├── js/cipher.worker.js  Worker 包装
│   ├── js/site.js           交互、光标、磁吸、揭示、WebAudio 音效
│   ├── js/samples.js        内置样张（data URL）
│   ├── img/                 样张原图
│   └── favicon.svg
├── test-cipher.mjs          与原站算法的等价性测试
└── .github/workflows/deploy.yml
```

## 设计

- **液态玻璃**：`backdrop-filter: blur(26px) saturate(165%)` + 内阴影高光 + 跟随指针的径向高光（`--lx / --ly`）。
- **动效**：首屏逐行遮罩升字、极光流体 Canvas 背景、滚动揭示、导航滑动胶囊、磁吸按钮、弹性回弹、扫光幕布、自定义光标、Gilbert 曲线路径描边 + 光点逐格点亮。
- **音效**：WebAudio 现场合成，无外部音频文件，可一键关闭并记忆到 `localStorage`。
- **降级**：`prefers-reduced-motion` 下关闭全部位移与动画。

## 隐私

图片只在浏览器内存里处理，页面没有任何上传接口。混淆不是密码学加密：知道算法的人都能还原，适合"防一眼看穿"，不适合存放机密。

## 致谢

算法兼容原站 [tool39.cc/mix](https://tool39.cc/mix)。页面视觉、动效与交互为全新重写。
