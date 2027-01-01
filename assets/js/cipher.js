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

  /* op: 'mix' | 'unmix' | 'invert'；返回 { pixels, legacy } */
  function process(sd, w, h, op) {
    if (op === 'invert') return { pixels: invert(sd), legacy: false };
    var best = applyMap(sd, w, h, op, false);
    if (op !== 'unmix') return { pixels: best, legacy: false };
    var alt = applyMap(sd, w, h, op, true);
    if (score(alt, w, h) < score(best, w, h)) return { pixels: alt, legacy: true };
    return { pixels: best, legacy: false };
  }

  var api = { gilbert: gilbert, offset: offset, permuteMap: permuteMap, applyMap: applyMap, score: score, invert: invert, process: process };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VeilCipher = api;
})(typeof self !== 'undefined' ? self : globalThis);
