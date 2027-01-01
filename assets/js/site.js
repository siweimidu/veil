/* ==========================================================================
   VEIL · site.js
   交互：载入/置换/对比/导出 + 液态光标 + 磁吸 + 滚动揭示 + 轻量合成音
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- 状态 ---------------- */
  var state = {
    img: null,          // ImageBitmap 或 HTMLImageElement
    srcData: null,      // 原图 ImageData（未处理）
    curData: null,      // 当前画面 ImageData
    w: 0, h: 0,
    name: '',
    busy: false,
    compare: false,
    zoomed: false,
    transform: 'original', // original | mixed | inverted
    worker: null,
    reqId: 0,
    history: []         // 操作历史（最多 20 步）
  };

  var el = {
    stage: $('#stage'), cv: $('#cv'), cvOrig: $('#cv-orig'), stack: $('#canvas-stack'), wrap: $('#canvas-wrap'), curtain: $('#curtain'), empty: $('#empty'),
    compareLine: $('.compare-line'), fileChip: $('#file-chip'), zoomChip: $('#zoom-chip'),
    btnMix: $('#btn-mix'), btnUnmix: $('#btn-unmix'), btnInvert: $('#btn-invert'),
    btnReset: $('#btn-reset'), btnCompare: $('#btn-compare'), btnSave: $('#btn-save'),
    status: $('#status'), metaSize: $('#meta-size'), metaPixels: $('#meta-pixels'), metaMs: $('#meta-ms'),
    ringWrap: $('.ring-wrap'), ringProgress: $('#progress-ring'), ringStage: $('#ring-stage'),
    busy: $('#busy'), busyLabel: $('#busy-label'), dropVeil: $('#drop-veil'),
    samplesRow: $('#samples-row'), toast: $('#toast'), nav: $('.nav'), cursor: $('#cursor')
  };
  var ctx = el.cv.getContext('2d', { willReadFrequently: true });
  var RING_LEN = 2 * Math.PI * 52;

  /* ---------------- Toast ---------------- */
  var toastTimer = 0;
  function toast(msg, ok) {
    el.toast.innerHTML = '<svg><use href="' + (ok === false ? '#i-spark' : '#i-check') + '"/></svg><span>' + escapeHtml(msg) + '</span>';
    el.toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('is-on'); }, 2400);
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function setStatus(msg, cls) { el.status.textContent = msg; el.status.className = 'status' + (cls ? ' ' + cls : ''); }

  /* ---------------- 音效（WebAudio 合成，无外部文件） ---------------- */
  var audio = { ctx: null, enabled: true, gain: null };
  function ensureAudio() {
    if (!audio.enabled) return null;
    if (!audio.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audio.ctx = new AC();
      audio.gain = audio.ctx.createGain();
      audio.gain.gain.value = 0.11;
      audio.gain.connect(audio.ctx.destination);
    }
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
    return audio.ctx;
  }
  function blip(freq, dur, type, vol) {
    var ac = ensureAudio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 1.35, t + (dur || 0.12));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol == null ? 0.9 : vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
    o.connect(g); g.connect(audio.gain); o.start(t); o.stop(t + (dur || 0.12) + 0.02);
  }
  function sfx(kind) {
    if (!audio.enabled) return;
    if (kind === 'hover') blip(1180, 0.05, 'sine', 0.25);
    else if (kind === 'press') blip(520, 0.14, 'triangle', 0.7);
    else if (kind === 'success') { blip(660, 0.16, 'sine', 0.7); setTimeout(function () { blip(990, 0.26, 'sine', 0.6); }, 90); }
    else if (kind === 'error') blip(180, 0.26, 'sawtooth', 0.4);
    else if (kind === 'tick') blip(880, 0.04, 'square', 0.18);
  }
  var soundBtn = $('#sound-toggle');
  try { audio.enabled = localStorage.getItem('veil-sound') !== 'off'; } catch (e) {}
  soundBtn.setAttribute('aria-pressed', audio.enabled ? 'true' : 'false');
  soundBtn.addEventListener('click', function () {
    audio.enabled = !audio.enabled;
    soundBtn.setAttribute('aria-pressed', audio.enabled ? 'true' : 'false');
    try { localStorage.setItem('veil-sound', audio.enabled ? 'on' : 'off'); } catch (e) {}
    if (audio.enabled) { ensureAudio(); sfx('press'); }
    toast(audio.enabled ? '环境音效已开启' : '环境音效已关闭');
  });

  /* ---------------- Worker（失败则主线程兜底） ---------------- */
  function getWorker() {
    if (state.worker) return state.worker;
    if (state.workerBroken) return null;
    try {
      var w = new Worker('assets/js/cipher.worker.js');
      w.onmessage = onWorkerMessage;
      w.onerror = function () { state.workerBroken = true; state.worker = null; failoverToMain(); };
      state.worker = w;
    } catch (e) { state.workerBroken = true; state.worker = null; }
    return state.worker;
  }
  var pending = null;
  function onWorkerMessage(e) {
    var d = e.data || {};
    if (!pending || d.id !== pending.id) return;
    var cb = pending; pending = null;
    if (d.error) { // Worker 内部抛错：改走主线程，界面不会卡在忙碌态
      state.workerBroken = true; state.worker = null;
      cb.fallback();
      return;
    }
    cb.done(d.pixels, d.ms, d.legacy);
  }
  /* Worker 失效时，把当前挂起的任务在主线程重算 */
  function failoverToMain() {
    if (!pending) return;
    var cb = pending; pending = null;
    cb.fallback();
  }
  function runProcess(op, cb) {
    var sd = new Uint8ClampedArray(state.curData.data);
    var id = ++state.reqId;
    var finishMain = function () {
      setTimeout(function () {
        var t0 = performance.now();
        var res = window.VeilCipher.process(sd, state.w, state.h, op);
        cb(res.pixels, Math.max(0.1, performance.now() - t0), res.legacy);
      }, 30);
    };
    var w = getWorker();
    if (w) {
      pending = { id: id, done: cb, fallback: finishMain };
      try { w.postMessage({ id: id, sd: sd, w: state.w, h: state.h, op: op }, [sd.buffer]); return; } catch (err) { pending = null; }
    }
    finishMain();
  }

  /* ---------------- 画布渲染 ---------------- */
  var origCtx = el.cvOrig.getContext('2d');
  function paint(data) {
    var img = new ImageData(data, state.w, state.h);
    ctx.putImageData(img, 0, 0);
  }
  function paintOriginal() {
    origCtx.putImageData(state.srcData, 0, 0);
  }
  function setCompareSplit(ratio) {
    var r = Math.max(0, Math.min(1, ratio));
    el.cvOrig.style.clipPath = 'inset(0 ' + ((1 - r) * 100).toFixed(2) + '% 0 0)';
    el.compareLine.style.left = (r * 100).toFixed(2) + '%';
  }
  function updateMeta(ms) {
    el.metaSize.textContent = state.w + ' × ' + state.h;
    el.metaPixels.textContent = (state.w * state.h).toLocaleString('en-US');
    if (ms != null) el.metaMs.textContent = (ms < 1 ? '<1' : Math.round(ms)) + ' ms';
  }
  function setRing(stage, progress, busy) {
    el.ringStage.textContent = stage;
    if (busy) { el.ringWrap.classList.add('is-busy'); return; }
    el.ringWrap.classList.remove('is-busy');
    el.ringProgress.style.strokeDashoffset = String(RING_LEN * (1 - Math.max(0, Math.min(1, progress))));
  }

  /* ---------------- 载入图片 ---------------- */
  function loadFromBlob(blob, name) {
    if (!blob) return;
    if (blob.size > 60 * 1024 * 1024) { setStatus('这张图超过 60 MB，换个文件试试。', 'is-err'); sfx('error'); return; }
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      finishLoad(img, name || blob.name || '未命名图片');
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setStatus('这张图片解码失败，换一张试试。', 'is-err'); sfx('error');
    };
    img.src = url;
  }
  function loadFromSrc(src, name) {
    var img = new Image();
    img.onload = function () { finishLoad(img, name || '样张'); };
    img.onerror = function () { setStatus('样张加载失败。', 'is-err'); };
    img.src = src;
  }
  function finishLoad(img, name) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) { setStatus('读不到图片尺寸。', 'is-err'); return; }
    var MAX = 4096, scale = Math.min(1, MAX / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    el.cv.width = cw; el.cv.height = ch;
    ctx.clearRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, cw, ch);
    state.w = cw; state.h = ch; state.name = name;
    state.srcData = ctx.getImageData(0, 0, cw, ch);
    state.curData = new ImageData(new Uint8ClampedArray(state.srcData.data), cw, ch);
    el.cvOrig.width = cw; el.cvOrig.height = ch;
    paintOriginal();
    state.transform = 'original'; state.compare = false; state.history = [];
    el.btnCompare.setAttribute('aria-pressed', 'false');
    el.stack.classList.remove('is-compare', 'is-zoomed');
    el.wrap.classList.remove('is-zoomed');
    state.zoomed = false;
    el.stage.dataset.size = (cw > 900 || ch > 640) ? 'loaded' : 'small';
    el.fileChip.textContent = name;
    el.zoomChip.textContent = scale < 1 ? '已缩放 ' + Math.round(scale * 100) + '%' : '原始 1:1';
    updateMeta(null); el.metaMs.textContent = '—';
    setRing('就绪', 0, false);
    setStatus('已载入「' + name + '」，' + cw + '×' + ch + '。点「混淆」开始，或先看左下角提示。', '');
    $$('.sample').forEach(function (s) { s.classList.remove('is-active'); });
    var match = $$('.sample').map(function (s) { return s; }).filter(function (s) { return s.dataset.sample && name === s.dataset.sample; })[0];
    if (match) match.classList.add('is-active');
    sfx('success');
  }

  /* ---------------- 处理动画 ---------------- */
  function pulseCanvas(dir) {
    if (reduceMotion) return;
    el.curtain.classList.remove('sweep', 'reverse');
    void el.curtain.offsetWidth;
    el.curtain.classList.add('sweep');
    if (dir === 'back') el.curtain.classList.add('reverse');
    setTimeout(function () { el.curtain.classList.remove('sweep', 'reverse'); }, 1150);
  }
  function doOp(op) {
    if (!state.curData || state.busy) {
      if (!state.curData) { setStatus('先选一张图片，再动手。', 'is-err'); sfx('error'); shake(el.stage); }
      return;
    }
    if (op === 'invert' && state.transform === 'inverted') return;
    state.busy = true;
    el.busy.classList.add('is-on');
    el.busyLabel.textContent = op === 'mix' ? '重排像素中' : op === 'unmix' ? '还原像素中' : '逐通道反色中';
    setRing(op === 'mix' ? '混淆' : op === 'unmix' ? '还原' : '反色', 0.5, true);
    pulseCanvas(op === 'unmix' ? 'back' : 'fwd');
    sfx('press');

    // 对比模式先退出
    if (state.compare) toggleCompare(false);

    requestAnimationFrame(function () {
      runProcess(op, function (pixels, ms, legacy) {
        state.curData = new ImageData(pixels, state.w, state.h);
        paint(state.curData.data);
        if (op === 'mix') state.transform = 'mixed';
        else if (op === 'unmix') state.transform = 'original';
        else if (op === 'invert') state.transform = state.transform === 'mixed' ? 'mixed-inverted' : 'inverted';
        el.btnInvert.setAttribute('aria-pressed', state.transform === 'inverted' || state.transform === 'mixed-inverted' ? 'true' : 'false');
        state.busy = false;
        el.busy.classList.remove('is-on');
        updateMeta(ms);
        popCanvas();
        if (op === 'mix') {
          setRing('已混淆', 1, false);
          setStatus('已完成混淆 · ' + Math.round(ms) + ' ms。把这张图保存为 PNG 原图发出去，对方点「反混淆」即可还原。', 'is-ok');
        } else if (op === 'unmix') {
          setRing('已还原', 1, false);
          setStatus('已反混淆' + (legacy ? ' · 检测到旧版曲线，已自动择优' : '') + ' · ' + Math.round(ms) + ' ms。', 'is-ok');
        } else {
          setRing('已反色', 1, false);
          setStatus('已完成反色 · ' + Math.round(ms) + ' ms。再点一次可还原颜色。', 'is-ok');
        }
        sfx('success');
        toast(op === 'mix' ? '混淆完成' : op === 'unmix' ? '反混淆完成' : '反色完成');
      });
    });
  }
  function popCanvas() {
    if (reduceMotion) return;
    el.stack.style.transition = 'none';
    el.stack.style.transform = 'scale(.985)';
    void el.stack.offsetWidth;
    el.stack.style.transition = 'transform .7s cubic-bezier(.34,1.56,.64,1)';
    el.stack.style.transform = '';
  }
  function shake(node) {
    if (reduceMotion) return;
    node.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' }], { duration: 380, easing: 'ease-out' });
  }

  /* ---------------- 重置 / 对比 / 放大 ---------------- */
  function resetOriginal(silent) {
    if (!state.srcData || state.busy) return;
    if (state.compare) toggleCompare(false);
    state.curData = new ImageData(new Uint8ClampedArray(state.srcData.data), state.w, state.h);
    paint(state.curData.data);
    state.transform = 'original';
    el.btnInvert.setAttribute('aria-pressed', 'false');
    setRing('原图', 0, false);
    if (!silent) {
      setStatus('已还原为原图。', 'is-ok');
      sfx('press');
      pulseCanvas('back');
    }
  }
  function toggleCompare(force) {
    if (!state.curData) return;
    var on = typeof force === 'boolean' ? force : !state.compare;
    state.compare = on;
    el.btnCompare.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) {
      if (state.zoomed) toggleZoom(false);
      el.stack.classList.add('is-compare');
      paintOriginal();
      setCompareSplit(0.5);
      setStatus('对比模式：左半为原图，右半为当前结果。移动鼠标即可擦看。', '');
    } else {
      el.stack.classList.remove('is-compare');
      setStatus('已退出对比。', '');
    }
  }
  function toggleZoom(force) {
    if (!state.curData) return;
    var on = typeof force === 'boolean' ? force : !state.zoomed;
    state.zoomed = on;
    if (on && state.compare) toggleCompare(false);
    el.stack.classList.toggle('is-zoomed', on);
    el.wrap.classList.toggle('is-zoomed', on);
    el.zoomChip.textContent = on ? '1:1 原始像素 · 点击退出' : (el.cv.width > 900 || el.cv.height > 640 ? '适配窗口' : '原始 1:1');
  }

  /* ---------------- 导出 PNG ---------------- */
  function savePng() {
    if (!state.curData || state.busy) { setStatus('还没有可以保存的内容。', 'is-err'); shake(el.stage); return; }
    var out = document.createElement('canvas');
    out.width = state.w; out.height = state.h;
    out.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(state.curData.data), state.w, state.h), 0, 0);
    out.toBlob(function (blob) {
      if (!blob) { setStatus('导出失败，请重试。', 'is-err'); return; }
      var base = (state.name || 'veil').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-');
      var suffix = state.transform === 'mixed' ? '-veil' : state.transform === 'inverted' ? '-invert' : state.transform === 'mixed-inverted' ? '-veil-invert' : '';
      var file = new File([blob], base + suffix + '.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        navigator.share({ files: [file], title: 'VEIL 混淆图' }).then(function () {
          setStatus('已调起分享。', 'is-ok'); sfx('success');
        }).catch(function () { download(blob, file.name); });
        return;
      }
      download(blob, file.name);
    }, 'image/png');
  }
  function download(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    setStatus('已保存 ' + filename + '（' + state.w + '×' + state.h + '，无损 PNG）。发原图文件，对方还原最清晰。', 'is-ok');
    sfx('success'); toast('已保存 PNG 原图');
  }

  /* ---------------- 绑定按钮 ---------------- */
  el.btnMix.addEventListener('click', function () { doOp('mix'); });
  el.btnUnmix.addEventListener('click', function () { doOp('unmix'); });
  el.btnInvert.addEventListener('click', function () { doOp('invert'); });
  el.btnReset.addEventListener('click', function () { resetOriginal(); });
  el.btnCompare.addEventListener('click', function () { toggleCompare(); });
  el.btnSave.addEventListener('click', savePng);

  /* ---------------- 选择 / 拖拽 / 粘贴 ---------------- */
  var fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.hidden = true;
  document.body.appendChild(fileInput);
  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) loadFromBlob(fileInput.files[0], fileInput.files[0].name);
    fileInput.value = '';
  });
  $('#empty-pick').addEventListener('click', function () { fileInput.click(); });
  el.empty.addEventListener('click', function (e) { if (e.target === el.empty) fileInput.click(); });

  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) { if (hasFiles(e)) { e.preventDefault(); dragDepth++; el.dropVeil.classList.add('is-on'); } });
  window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', function () { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) el.dropVeil.classList.remove('is-on'); });
  window.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; el.dropVeil.classList.remove('is-on');
    var f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && /^image\//.test(f.type)) loadFromBlob(f, f.name);
  });
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1; }

  window.addEventListener('paste', function (e) {
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        var f = items[i].getAsFile();
        if (f) { loadFromBlob(f, '粘贴的图片'); toast('已粘贴图片'); break; }
      }
    }
  });

  /* ---------------- 样张 ---------------- */
  (function initSamples() {
    var list = window.VEIL_SAMPLES || [];
    list.forEach(function (s, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'sample'; b.dataset.sample = s.id;
      b.setAttribute('aria-label', '载入样张：' + s.title);
      b.innerHTML = '<img alt="" src="' + s.src + '"><span>' + escapeHtml(s.title) + '</span>';
      b.addEventListener('click', function () {
        $$('.sample').forEach(function (x) { x.classList.remove('is-active'); });
        b.classList.add('is-active');
        loadFromSrc(s.dataUrl, s.id);
      });
      el.samplesRow.appendChild(b);
    });
  })();

  /* ---------------- 画布点击：放大 / 对比擦看 ---------------- */
  el.cv.addEventListener('click', function (e) {
    if (!state.srcData) return;
    if (state.compare) return;
    toggleZoom();
  });
  el.cv.addEventListener('pointermove', function (e) {
    if (!state.compare || !state.srcData) return;
    var r = el.cv.getBoundingClientRect();
    setCompareSplit((e.clientX - r.left) / r.width);
  });

  /* ---------------- 键盘快捷键 ---------------- */
  window.addEventListener('keydown', function (e) {
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    var inStudio = isInView($('#studio'), 0.25);
    if (k === ' ' && inStudio) { e.preventDefault(); toggleCompare(); }
    else if (k === 'm' && inStudio) doOp('mix');
    else if (k === 'u' && inStudio) doOp('unmix');
    else if (k === 'i' && inStudio) doOp('invert');
    else if (k === 'r' && inStudio) resetOriginal();
    else if (k === 'escape' && state.zoomed) toggleZoom(false);
  });

  /* ---------------- 导航：滚动状态 + 激活胶囊 ---------------- */
  var navLinks = $$('.nav-links a[data-nav]');
  var pill = document.createElement('span'); pill.className = 'nav-pill';
  $('.nav-links').appendChild(pill);
  function movePill(link) {
    if (!link) { pill.style.opacity = '0'; return; }
    pill.style.opacity = '1';
    pill.style.width = link.offsetWidth + 'px';
    pill.style.transform = 'translateX(' + link.offsetLeft + 'px)';
  }
  navLinks.forEach(function (a) {
    a.addEventListener('mouseenter', function () { movePill(a); });
    a.addEventListener('mouseleave', function () { movePill($('.nav-links a.is-active')); });
    a.addEventListener('click', function () { movePill(a); });
  });
  var sections = ['studio', 'how', 'faq'].map(function (id) { return document.getElementById(id); });
  function onScroll() {
    el.nav.classList.toggle('scrolled', window.scrollY > 40);
    var y = window.scrollY + innerHeight * 0.35, cur = null;
    sections.forEach(function (s) { if (s && s.offsetTop <= y) cur = s.id; });
    navLinks.forEach(function (a) {
      var on = a.getAttribute('href') === '#' + cur;
      a.classList.toggle('is-active', on);
    });
    if (!navLinks.some(function (a) { return a.matches(':hover'); })) movePill($('.nav-links a.is-active'));
  }
  var ticking = false;
  window.addEventListener('scroll', function () {
    if (ticking) return; ticking = true;
    requestAnimationFrame(function () { ticking = false; onScroll(); });
  }, { passive: true });
  window.addEventListener('resize', function () { movePill($('.nav-links a.is-active')); });
  onScroll();

  /* ---------------- 滚动揭示 ---------------- */
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { threshold: 0.14, rootMargin: '0px 0px -6% 0px' });
    $$('.reveal').forEach(function (n) { io.observe(n); });
  } else { $$('.reveal').forEach(function (n) { n.classList.add('in'); }); }

  /* ---------------- Gilbert 曲线图（6×6 路径） ---------------- */
  (function drawGilbert() {
    var svg = $('#gilbert-svg'); if (!svg) return;
    var W = 6, H = 6, pad = 22, cell = (240 - pad * 2) / W;
    var coords = window.VeilCipher ? window.VeilCipher.gilbert(W, H, false) : [];
    var d = '';
    for (var i = 0; i < coords.length; i++) {
      var x = coords[i] % W, y = Math.floor(coords[i] / W);
      d += (i === 0 ? 'M' : 'L') + (pad + x * cell + cell / 2).toFixed(1) + ' ' + (pad + y * cell + cell / 2).toFixed(1) + ' ';
    }
    var ns = 'http://www.w3.org/2000/svg';
    var defs = document.createElementNS(ns, 'defs');
    defs.innerHTML = '<linearGradient id="gilGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbeed8"/><stop offset=".5" stop-color="#eec089"/><stop offset="1" stop-color="#b06a3a"/></linearGradient>';
    svg.appendChild(defs);
    for (var gy = 0; gy < H; gy++) for (var gx = 0; gx < W; gx++) {
      var c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', pad + gx * cell + cell / 2); c.setAttribute('cy', pad + gy * cell + cell / 2); c.setAttribute('r', 2.4);
      svg.appendChild(c);
    }
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    var len = 0; try { len = p.getTotalLength(); } catch (e) { len = 1400; }
    p.style.setProperty('--len', String(len));
    svg.appendChild(p);
    var dots = $$('circle', svg);
    var howMain = $('.how-main');
    var played = false;
    function play() {
      if (played) return; played = true;
      dots.forEach(function (c, i) { setTimeout(function () { c.classList.add('lit'); c.style.fill = '#eec089'; }, 80 + i * 62); });
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { es.forEach(function (en) { if (en.isIntersecting) play(); }); }, { threshold: 0.3 }).observe(howMain);
    } else play();
  })();

  /* ---------------- 原理示意：混淆效果小画布 ---------------- */
  (function drawSampleMix() {
    var c = $('#sample-mix-cv'); if (!c) return;
    var sample = (window.VEIL_SAMPLES || [])[1] || (window.VEIL_SAMPLES || [])[0];
    if (!sample) return;
    var img = new Image();
    img.onload = function () {
      var w = 300, h = 200;
      c.width = w; c.height = h;
      var x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, w, h);
      var d = x.getImageData(0, 0, w, h);
      var res = window.VeilCipher.process(new Uint8ClampedArray(d.data), w, h, 'mix');
      x.putImageData(new ImageData(res.pixels, w, h), 0, 0);
    };
    img.src = sample.dataUrl;
  })();

  /* ---------------- 自定义光标 + 磁吸 + 按钮音 ---------------- */
  (function initCursor() {
    if (reduceMotion || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    var cx = innerWidth / 2, cy = innerHeight / 2, rx = cx, ry = cy, dx = cx, dy = cy, raf = 0;
    var dot = $('.cursor-dot', el.cursor), ring = $('.cursor-ring', el.cursor);
    window.addEventListener('pointermove', function (e) {
      cx = e.clientX; cy = e.clientY;
      document.documentElement.classList.add('has-cursor');
      document.body.classList.add('has-cursor');
      if (!raf) raf = requestAnimationFrame(tick);
    });
    function tick() {
      rx += (cx - rx) * 0.16; ry += (cy - ry) * 0.16;
      dx += (cx - dx) * 0.62; dy += (cy - dy) * 0.62;
      dot.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px) translate(-50%,-50%)';
      ring.style.transform = 'translate(' + rx.toFixed(1) + 'px,' + ry.toFixed(1) + 'px) translate(-50%,-50%)';
      raf = (Math.abs(cx - rx) > 0.4 || Math.abs(cy - ry) > 0.4) ? requestAnimationFrame(tick) : 0;
    }
    document.addEventListener('pointerover', function (e) {
      var t = e.target.closest && e.target.closest('a,button,summary,.sample,#cv,details');
      el.cursor.classList.toggle('is-hover', !!t);
    });
    window.addEventListener('pointerdown', function () { el.cursor.classList.add('is-down'); });
    window.addEventListener('pointerup', function () { el.cursor.classList.remove('is-down'); });

    // 磁吸
    $$('[data-magnetic]').forEach(function (btn) {
      btn.addEventListener('pointermove', function (e) {
        var r = btn.getBoundingClientRect();
        var mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
        btn.style.transform = 'translate(' + (mx * 0.18).toFixed(1) + 'px,' + (my * 0.24).toFixed(1) + 'px)';
      });
      btn.addEventListener('pointerleave', function () { btn.style.transform = ''; });
    });
    // 按钮音
    $$('button,a[href="#studio"],summary').forEach(function (b) {
      b.addEventListener('pointerenter', function () { sfx('hover'); });
    });
  })();

  /* ---------------- 玻璃表面跟随光标的高光 ---------------- */
  $$('.glass').forEach(function (g) {
    g.addEventListener('pointermove', function (e) {
      var r = g.getBoundingClientRect();
      g.style.setProperty('--lx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
      g.style.setProperty('--ly', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
    });
  });

  /* ---------------- Aurora 流体背景（Canvas 2D 软球，60fps 轻量） ---------------- */
  (function initAurora() {
    var c = $('#aurora-canvas'), x = c.getContext('2d');
    var dpr = Math.min(devicePixelRatio || 1, 1.5), W = 0, H = 0;
    var blobs = [
      { x: .2, y: .3, r: .42, c: [226, 165, 95], sx: .00013, sy: .00011, ph: 0 },
      { x: .78, y: .22, r: .40, c: [176, 106, 58], sx: .00010, sy: .00016, ph: 2.1 },
      { x: .52, y: .82, r: .46, c: [92, 70, 128], sx: .00012, sy: .00009, ph: 4.2 },
      { x: .9, y: .72, r: .34, c: [232, 190, 120], sx: .00009, sy: .00013, ph: 1.3 }
    ];
    function size() { W = c.width = Math.round(innerWidth * dpr); H = c.height = Math.round(innerHeight * dpr); }
    size(); addEventListener('resize', size);
    function frame(t) {
      x.clearRect(0, 0, W, H);
      x.globalCompositeOperation = 'lighter';
      for (var i = 0; i < blobs.length; i++) {
        var b = blobs[i];
        var px = (b.x + Math.sin(t * b.sx + b.ph) * .16 + Math.cos(t * b.sx * .6 + b.ph) * .07) * W;
        var py = (b.y + Math.cos(t * b.sy + b.ph) * .14 + Math.sin(t * b.sy * .7) * .06) * H;
        var rad = b.r * Math.max(W, H) * (1 + Math.sin(t * 0.00021 + b.ph) * .12);
        var g = x.createRadialGradient(px, py, 0, px, py, rad);
        g.addColorStop(0, 'rgba(' + b.c[0] + ',' + b.c[1] + ',' + b.c[2] + ',.38)');
        g.addColorStop(.45, 'rgba(' + b.c[0] + ',' + b.c[1] + ',' + b.c[2] + ',.14)');
        g.addColorStop(1, 'rgba(' + b.c[0] + ',' + b.c[1] + ',' + b.c[2] + ',0)');
        x.fillStyle = g;
        x.beginPath(); x.arc(px, py, rad, 0, 6.2832); x.fill();
      }
      raf = requestAnimationFrame(frame);
    }
    var raf = 0;
    if (!reduceMotion) raf = requestAnimationFrame(frame);
    else { /* 静态一帧 */ x.globalCompositeOperation = 'lighter'; }
    // 页面不可见时停掉省电
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (raf) { cancelAnimationFrame(raf); raf = 0; } }
      else if (!raf && !reduceMotion) raf = requestAnimationFrame(frame);
    });
  })();

  /* ---------------- 工具 ---------------- */
  function isInView(node, ratio) {
    if (!node) return false;
    var r = node.getBoundingClientRect(), vh = innerHeight || 1;
    var visible = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    return visible > r.height * (ratio || 0.2);
  }

  /* ---------------- 初始提示 ---------------- */
  setRing('待机', 0, false);
  updateMeta(null);
  el.metaSize.textContent = '—'; el.metaPixels.textContent = '—'; el.metaMs.textContent = '—';

  // 暴露给测试
  window.__veil = { state: state, doOp: doOp, loadFromSrc: loadFromSrc, loadFromBlob: loadFromBlob, reset: resetOriginal };
})();
