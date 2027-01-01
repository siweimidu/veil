/*
 * VEIL Cipher — 像素置换核心
 * 与原站 tool39.cc/mix 的 gilbert 曲线遍历 + 黄金分割位移完全兼容：
 *   - mix      : out[coords[(i+off)%N]] = src[coords[i]]
 *   - unmix    : out[coords[i]]         = src[coords[(i+off)%N]]，并对旧版曲线做平滑度打分择优
 *   - invert   : 逐通道反色（alpha 不变）
 * 纯数组运算，不依赖 DOM；主线程与 Worker 共用同一份文件。
 */
(function (root) {
  'use strict';

  function gilbert(w, h, legacy) {
    var N = w * h, coords = new Int32Array(N), idx = 0;
    function gen(x, y, ax, ay, bx, by) {
      var ww = Math.abs(ax + ay), hh = Math.abs(bx + by);
      var dax = Math.sign(ax), day = Math.sign(ay), dbx = Math.sign(bx), dby = Math.sign(by);
      var i;
      if (hh === 1) { for (i = 0; i < ww; i++) { coords[idx++] = y * w + x; x += dax; y += day; } return; }
      if (ww === 1) { for (i = 0; i < hh; i++) { coords[idx++] = y * w + x; x += dbx; y += dby; } return; }
      var ax2 = Math.floor(ax / 2), ay2 = Math.floor(ay / 2), bx2 = Math.floor(bx / 2), by2 = Math.floor(by / 2);
      var w2 = Math.abs(ax2 + ay2), h2 = Math.abs(bx2 + by2);
      if (2 * ww > 3 * hh) {
        if (w2 % 2 === 1 && ww > 2) { ax2 += dax; ay2 += day; }
        gen(x, y, ax2, ay2, bx, by); gen(x + ax2, y + ay2, ax - ax2, ay - ay2, bx, by);
      } else {
        if (h2 % 2 === 1 && hh > 2) { bx2 += dbx; by2 += dby; }
        if (legacy && w2 % 2 === 1 && ww > 2) { ax2 += dax; ay2 += day; }
        gen(x, y, bx2, by2, ax2, ay2);
        gen(x + bx2, y + by2, ax, ay, bx - bx2, by - by2);
        gen(x + (ax - dax) + (bx2 - dbx), y + (ay - day) + (by2 - dby), -bx2, -by2, -(ax - ax2), -(ay - ay2));
      }
    }
    if (w >= h) gen(0, 0, w, 0, 0, h); else gen(0, 0, 0, h, w, 0);
    return coords;
  }

  function offset(N) { return Math.round(N * (Math.sqrt(5) - 1) / 2); }

  /* 返回置换表 map：dst 像素线性下标 -> src 像素线性下标 */
  function permuteMap(w, h, op, legacy) {
    var N = w * h, coords = gilbert(w, h, legacy), off = offset(N), map = new Int32Array(N), i;
    if (op === 'mix') {
      for (i = 0; i < N; i++) map[coords[(i + off) % N]] = coords[i];
    } else {
      for (i = 0; i < N; i++) map[coords[i]] = coords[(i + off) % N];
    }
    return map;
  }

  function applyMap(sd, w, h, op, legacy) {
    var N = w * h, o = sd.slice(), map = permuteMap(w, h, op, legacy), i, si, di;
    for (i = 0; i < N; i++) {
      si = map[i] * 4; di = i * 4;
      o[di] = sd[si]; o[di + 1] = sd[si + 1]; o[di + 2] = sd[si + 2]; o[di + 3] = sd[si + 3];
    }
    return o;
  }

  /* 相邻像素平均色差：越小越平滑，越像自然原图 */
  function score(d, w, h) {
    var N = w * h, s = 0, c = 0, step = Math.max(1, Math.floor(N / 200000)), p, a, b;
    for (p = 0; p < N - w; p += step) {
      if ((p + 1) % w === 0) continue;
      a = p * 4; b = (p + 1) * 4;
      s += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]); c++;
    }
    return c ? s / c : 0;
  }

  function invert(sd) {
    var o = new Uint8ClampedArray(sd.length), i;
    for (i = 0; i < sd.length; i += 4) { o[i] = 255 - sd[i]; o[i + 1] = 255 - sd[i + 1]; o[i + 2] = 255 - sd[i + 2]; o[i + 3] = sd[i + 3]; }
    return o;
  }

  /* 块置换：b×b 像素整块搬运，块内像素不动，右/下不足一块的边缘窄条原位保留。
     输出尺寸严格等于输入尺寸；块映射仍是同一双射，因此无压缩时 mix→unmix 逐字节还原。 */
  function applyBlockMap(sd, w, h, b, op, legacy) {
    var bw = Math.floor(w / b), bh = Math.floor(h / b), M = bw * bh;
    if (M < 4) return applyMap(sd, w, h, op, legacy);
    var o = sd.slice(), coords = gilbert(bw, bh, legacy), off = offset(M), i, k;
    var map = new Int32Array(M);
    if (op === 'mix') { for (i = 0; i < M; i++) map[coords[(i + off) % M]] = coords[i]; }
    else { for (i = 0; i < M; i++) map[coords[i]] = coords[(i + off) % M]; }
    var rowBytes = b * 4;
    for (i = 0; i < M; i++) {
      var s = map[i], sx = (s % bw) * b, sy = ((s / bw) | 0) * b;
      var dx = (i % bw) * b, dy = ((i / bw) | 0) * b;
      for (k = 0; k < b; k++) {
        var s0 = ((sy + k) * w + sx) * 4, d0 = ((dy + k) * w + dx) * 4;
        o.set(sd.subarray(s0, s0 + rowBytes), d0);
      }
    }
    return o;
  }

  /* op: 'mix' | 'unmix' | 'invert'；第 5 参 block：1/省略=像素级（原行为不变），8/16/32=指定块大小，'auto'=还原时自动识别 */
  /* 水平+垂直双轴平滑度，固定采样网格（所有候选用同一批像素点，避免步长跳采样偏差） */
  function score2d(d, w, h) {
    var sx = Math.max(1, Math.floor(w / 420)), sy = Math.max(1, Math.floor(h / 420)), s = 0, c = 0, x, y, a, b, u;
    for (y = 0; y < h - 1; y += sy) {
      for (x = 0; x < w - 1; x += sx) {
        a = (y * w + x) * 4; b = a + 4; u = a + w * 4;
        s += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2])
           + Math.abs(d[a] - d[u]) + Math.abs(d[a + 1] - d[u + 1]) + Math.abs(d[a + 2] - d[u + 2]);
        c += 6;
      }
    }
    return c ? s / c : 0;
  }

  var AUTO_BLOCKS = [8, 16, 32];
  function process(sd, w, h, op, block) {
    if (op === 'invert') return { pixels: invert(sd), legacy: false, block: 0 };
    if (block === 'auto' && op === 'unmix') {
      var best = null, bestScore = Infinity, i, px, sc;
      function consider(pixels, legacy, b) {
        var s = score2d(pixels, w, h);
        if (s < bestScore) { bestScore = s; best = { pixels: pixels, legacy: legacy, block: b, score: s }; }
      }
      consider(applyMap(sd, w, h, op, false), false, 0);
      consider(applyMap(sd, w, h, op, true), true, 0);
      for (i = 0; i < AUTO_BLOCKS.length; i++) {
        var b = AUTO_BLOCKS[i];
        if (w >= b * 2 && h >= b * 2) consider(applyBlockMap(sd, w, h, b, op, false), false, b);
      }
      return best;
    }
    if (op === 'mix' && typeof block === 'number' && block >= 4) {
      return { pixels: applyBlockMap(sd, w, h, block, op, false), legacy: false, block: block };
    }
    if (op === 'unmix' && typeof block === 'number' && block >= 4) {
      return { pixels: applyBlockMap(sd, w, h, block, op, false), legacy: false, block: block };
    }
    var best = applyMap(sd, w, h, op, false);
    if (op !== 'unmix') return { pixels: best, legacy: false, block: 0 };
    var alt = applyMap(sd, w, h, op, true);
    if (score(alt, w, h) < score(best, w, h)) return { pixels: alt, legacy: true, block: 0 };
    return { pixels: best, legacy: false, block: 0 };
  }

  var api = { gilbert: gilbert, offset: offset, permuteMap: permuteMap, applyMap: applyMap, applyBlockMap: applyBlockMap, score: score, invert: invert, process: process, AUTO_BLOCKS: AUTO_BLOCKS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VeilCipher = api;
})(typeof self !== 'undefined' ? self : globalThis);
