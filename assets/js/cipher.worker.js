/* VEIL 像素置换 Worker：加载 cipher.js 后按消息驱动 */
importScripts('cipher.js');
self.onmessage = function (e) {
  var d = e.data || {};
  if (!(d.sd instanceof Uint8ClampedArray)) return;
  try {
    var t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var res = self.VeilCipher.process(d.sd, d.w, d.h, d.op, d.block);
    var t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    self.postMessage({ id: d.id, pixels: res.pixels, legacy: res.legacy, block: res.block || 0, ms: Math.max(0.1, t1 - t0) }, [res.pixels.buffer]);
  } catch (err) {
    self.postMessage({ id: d.id, error: String(err && err.message || err) });
  }
};
