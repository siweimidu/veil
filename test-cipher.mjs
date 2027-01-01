/*
 * 等价性测试：把原站 tool39.cc/mix 内联脚本里的 gilbert 与置换逻辑原样抽出来
 * （test/fixtures/ref-script2.js），与 assets/js/cipher.js 在多种尺寸/非对称图形上逐字节对照；
 * 并验 mix→unmix 闭环、旧版曲线兼容、invert 对合。
 * 运行：node test-cipher.mjs
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const cipher = require(join(here, 'assets', 'js', 'cipher.js'));

// —— 原站基准：从 fixture 提取 gilbert 源码 ——
const refSrc = readFileSync(join(here, 'test', 'fixtures', 'ref-script2.js'), 'utf8');
const m = refSrc.match(/function gilbert\(w,h,legacy\)\{[\s\S]*?\n\}/);
if (!m) throw new Error('未能从 fixture 提取 gilbert');
const refGilbert = new Function(`${m[0]}; return gilbert;`)();

function refProcess(sd, w, h, op) {
  if (op === 'invert') {
    const o = new Uint8ClampedArray(sd.length);
    for (let i = 0; i < sd.length; i += 4) { o[i] = 255 - sd[i]; o[i + 1] = 255 - sd[i + 1]; o[i + 2] = 255 - sd[i + 2]; o[i + 3] = sd[i + 3]; }
    return o;
  }
  const N = w * h, off = Math.round(N * (Math.sqrt(5) - 1) / 2);
  const permute = function (legacy) {
    const coords = refGilbert(w, h, legacy), res = new Uint8ClampedArray(sd.length);
    for (let i = 0; i < N; i++) {
      const from = op === 'mix' ? coords[i] : coords[(i + off) % N];
      const to = op === 'mix' ? coords[(i + off) % N] : coords[i];
      const si = from * 4, di = to * 4;
      res[di] = sd[si]; res[di + 1] = sd[si + 1]; res[di + 2] = sd[si + 2]; res[di + 3] = sd[si + 3];
    }
    return res;
  };
  let best = permute(false);
  if (op === 'unmix') {
    const alt = permute(true);
    const score = function (d) {
      let s = 0, c = 0; const step = Math.max(1, Math.floor(N / 200000));
      for (let p = 0; p < N - w; p += step) {
        if ((p + 1) % w === 0) continue;
        const a = p * 4, b = (p + 1) * 4;
        s += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]); c++;
      }
      return c ? s / c : 0;
    };
    if (score(alt) < score(best)) best = alt;
  }
  return best;
}

function lcg(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

function makeImage(w, h) {
  const rnd = lcg(0xC0FFEE ^ (w * 7919) ^ (h * 104729));
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    // 平滑渐变 + 少量噪声，接近真实照片，能触发 unmix 的旧曲线择优分支
    d[i] = 120 + 100 * Math.sin((x + y * 2) / 17) + rnd() * 6;
    d[i + 1] = 90 + 90 * Math.cos((x * 3 - y) / 23) + rnd() * 6;
    d[i + 2] = 60 + 120 * Math.sin((x - y) / 31) + rnd() * 6;
    d[i + 3] = 255;
  }
  return d;
}

const sizes = [[1, 1], [1, 7], [7, 1], [2, 3], [3, 2], [16, 16], [17, 9], [9, 17], [63, 64], [64, 63],
  [100, 1], [1, 100], [128, 96], [97, 131], [256, 256], [321, 240], [500, 333]];
let checks = 0, fails = 0, legacyRecovered = 0;
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

for (const [w, h] of sizes) {
  const src = makeImage(w, h);
  // gilbert 坐标逐项一致
  for (const legacy of [false, true]) {
    const a = cipher.gilbert(w, h, legacy), b = refGilbert(w, h, legacy);
    checks++; if (!eq(a, b)) { fails++; console.log('FAIL gilbert', w, h, legacy); }
  }
  for (const op of ['mix', 'unmix', 'invert']) {
    const a = cipher.process(src, w, h, op).pixels, b = refProcess(src, w, h, op);
    checks++; if (!eq(a, b)) { fails++; console.log('FAIL process', w, h, op); }
  }
  // 闭环：mix → unmix 还原原图
  const mixed = cipher.process(src, w, h, 'mix').pixels;
  const back = cipher.process(mixed, w, h, 'unmix').pixels;
  checks++; if (!eq(src, back)) { fails++; console.log('FAIL roundtrip', w, h); }
  // 旧版曲线生成的混淆图：cipher 的 unmix 结果必须与原站完全一致（两者共用同一套平滑度择优）
  const legacyMix = (() => {
    const N = w * h, off = cipher.offset(N), coords = cipher.gilbert(w, h, true), out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < N; i++) { const from = coords[i], to = coords[(i + off) % N]; for (let k = 0; k < 4; k++) out[to * 4 + k] = src[from * 4 + k]; }
    return out;
  })();
  const legacyBack = cipher.process(legacyMix, w, h, 'unmix').pixels;
  const legacyRef = refProcess(legacyMix, w, h, 'unmix');
  checks++; if (!eq(legacyBack, legacyRef)) { fails++; console.log('FAIL legacy parity', w, h); }
  legacyRecovered += eq(src, legacyBack) ? 1 : 0;
  // invert 对合
  const inv = cipher.process(src, w, h, 'invert').pixels;
  const inv2 = cipher.process(inv, w, h, 'invert').pixels;
  checks++; if (!eq(src, inv2)) { fails++; console.log('FAIL invert involution', w, h); }
}

// 抗压缩块模式：无压缩闭环逐字节一致 + 还原自动识别块大小（含非整块对齐尺寸）
for (const [w, h] of [[640, 480], [913, 607], [300, 200]]) {
  const src = makeImage(w, h);
  for (const b of [8, 16, 32]) {
    const mixed = cipher.process(src, w, h, 'mix', b);
    checks++; if (mixed.block !== b || mixed.pixels.length !== src.length) { fails++; console.log('FAIL block mix meta', w, h, b); }
    const back = cipher.process(mixed.pixels, w, h, 'unmix', 'auto');
    checks++; if (back.block !== b || !eq(src, back.pixels)) { fails++; console.log('FAIL block auto roundtrip', w, h, b, 'got', back.block); }
  }
  // 像素级默认路径保持 1:1 且 auto 识别为 0
  const pm = cipher.process(src, w, h, 'mix').pixels;
  const pu = cipher.process(pm, w, h, 'unmix', 'auto');
  checks++; if (pu.block !== 0 || !eq(src, pu.pixels)) { fails++; console.log('FAIL pixel auto roundtrip', w, h); }
}

// 性能基线：1280x853（约 109 万像素）
const W = 1280, H = 853, big = makeImage(W, H);
for (const op of ['mix', 'unmix']) {
  const t0 = performance.now(); const r = cipher.process(big, W, H, op); const dt = performance.now() - t0;
  console.log(`perf ${op} ${W}x${H}: ${dt.toFixed(1)} ms, legacy=${r.legacy}`);
}

console.log(`checks=${checks} fails=${fails} legacyRecovered=${legacyRecovered}/${sizes.length}`);
if (fails) process.exit(1);
