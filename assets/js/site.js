/* ==========================================================================
   VEIL · site.js（Claude 亮色版）
   首屏擦看演示 / 工作台 / 对比 / 导出 / 动效 / 淡雅合成音
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hasFinePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

  /* ---------------- 状态 ---------------- */
  var state = {
    srcData: null, curData: null, w: 0, h: 0, name: '',
    busy: false, compare: false, zoomed: false,
    transform: 'original', worker: null, workerBroken: false,
    reqId: 0, mode: 'pixel', bsize: 16, lastBlock: 0
  };

  var el = {
    stage: $('#stage'), cv: $('#cv'), cvOrig: $('#cv-orig'), stack: $('#canvas-stack'), wrap: $('#canvas-wrap'),
    curtain: $('#curtain'), empty: $('#empty'), compareLine: $('.compare-line'),
    fileChip: $('#file-chip'), zoomChip: $('#zoom-chip'),
    btnMix: $('#btn-mix'), btnUnmix: $('#btn-unmix'), btnInvert: $('#btn-invert'),
    btnReset: $('#btn-reset'), btnCompare: $('#btn-compare'), btnSave: $('#btn-save'), btnSaveJpg: $('#btn-save-jpg'),
    modeTip: $('#mode-tip'), blockRow: $('#block-row'),
    status: $('#status'), metaSize: $('#meta-size'), metaPixels: $('#meta-pixels'), metaMs: $('#meta-ms'),
    stateDot: $('#state-dot'), stateLabel: $('#ring-stage'), stateBar: $('#state-bar'),
    busy: $('#busy'), busyLabel: $('#busy-label'), dropVeil: $('#drop-veil'),
    samplesRow: $('#samples-row'), toast: $('#toast'), nav: $('.nav'), cursor: $('#cursor')
  };
  var ctx = el.cv.getContext('2d', { willReadFrequently: true });
  var origCtx = el.cvOrig.getContext('2d');

  /* ---------------- 小工具 ---------------- */
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  var toastTimer = 0;
  function toast(msg) {
    el.toast.innerHTML = '<svg><use href="#i-check"/></svg><span>' + escapeHtml(msg) + '</span>';
    el.toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('is-on'); }, 2300);
  }
  function setStatus(msg, cls) { el.status.textContent = msg; el.status.className = 'status' + (cls ? ' ' + cls : ''); }
  function setState(label, progress, dot) {
    el.stateLabel.textContent = label;
    el.stateBar.style.width = Math.round(Math.max(0, Math.min(1, progress)) * 100) + '%';
    el.stateDot.className = 'state-dot' + (dot ? ' ' + dot : '');
  }
  function pop(node, from) {
    if (reduceMotion || !node.animate) return;
    node.animate([{ transform: 'scale(' + (from || 0.97) + ')' }, { transform: 'scale(1.012)', offset: 0.55 }, { transform: 'scale(1)' }], { duration: 620, easing: 'cubic-bezier(.34,1.56,.64,1)' });
  }
  function shake(node) {
    if (reduceMotion || !node.animate) return;
    node.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(0)' }], { duration: 360, easing: 'ease-out' });
  }

  /* ---------------- 音效（WebAudio，现场合成） ---------------- */
  var audio = { ctx: null, enabled: true, gain: null };
  function ensureAudio() {
    if (!audio.enabled) return null;
    if (!audio.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audio.ctx = new AC();
      audio.gain = audio.ctx.createGain();
      audio.gain.gain.value = 0.075;
      audio.gain.connect(audio.ctx.destination);
    }
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
    return audio.ctx;
  }
  function blip(freq, dur, type, vol) {
    var ac = ensureAudio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 1.3, t + (dur || 0.12));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol == null ? 0.8 : vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
    o.connect(g); g.connect(audio.gain); o.start(t); o.stop(t + (dur || 0.12) + 0.02);
  }
  function sfx(kind) {
    if (!audio.enabled) return;
    if (kind === 'hover') blip(1240, 0.045, 'sine', 0.2);
    else if (kind === 'press') blip(470, 0.13, 'triangle', 0.6);
    else if (kind === 'success') { blip(620, 0.15, 'sine', 0.6); setTimeout(function () { blip(930, 0.24, 'sine', 0.5); }, 85); }
    else if (kind === 'error') blip(170, 0.24, 'sawtooth', 0.35);
  }
  var soundBtn = $('#sound-toggle');
  try { audio.enabled = localStorage.getItem('veil-sound') !== 'off'; } catch (e) {}
  soundBtn.setAttribute('aria-pressed', audio.enabled ? 'true' : 'false');
  soundBtn.addEventListener('click', function () {
    audio.enabled = !audio.enabled;
    soundBtn.setAttribute('aria-pressed', audio.enabled ? 'true' : 'false');
    try { localStorage.setItem('veil-sound', audio.enabled ? 'on' : 'off'); } catch (e) {}
    if (audio.enabled) { ensureAudio(); sfx('press'); }
    toast(audio.enabled ? '界面音效已开启' : '界面音效已关闭');
  });

  /* ---------------- GitHub Star 数（缓存 1 小时，失败静默隐藏数字） ---------------- */
  (function loadStars() {
    var box = document.getElementById('gh-star-count');
    var num = document.getElementById('gh-star-num');
    var link = document.getElementById('gh-star');
    if (!box || !num || !link || !window.fetch) return;
    var KEY = 'veil-gh-stars';
    function show(n) {
      var label = n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
      num.textContent = label;
      box.hidden = false;
      link.title = '在 GitHub 上给 siweimidu/veil 点 Star（当前 ' + n.toLocaleString('en-US') + ' 星）';
    }
    try {
      var cached = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (cached && typeof cached.n === 'number' && Date.now() - cached.t < 3600000) { show(cached.n); return; }
    } catch (e) {}
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 6000) : null;
    fetch('https://api.github.com/repos/siweimidu/veil', ctrl ? { signal: ctrl.signal, headers: { 'Accept': 'application/vnd.github+json' } } : {})
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (timer) clearTimeout(timer);
        if (!d || typeof d.stargazers_count !== 'number') return;
        show(d.stargazers_count);
        try { localStorage.setItem(KEY, JSON.stringify({ n: d.stargazers_count, t: Date.now() })); } catch (e) {}
      })
      .catch(function () { if (timer) clearTimeout(timer); });
  })();

  /* ---------------- Worker（失败自动退回主线程） ---------------- */
  var pending = null;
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
  function onWorkerMessage(e) {
    var d = e.data || {};
    if (!pending || d.id !== pending.id) return;
    var cb = pending; pending = null;
    if (d.error) { state.workerBroken = true; state.worker = null; cb.fallback(); return; }
    cb.done(d.pixels, d.ms, d.legacy, d.block || 0);
  }
  function failoverToMain() {
    if (!pending) return;
    var cb = pending; pending = null;
    cb.fallback();
  }
  function runProcess(op, cb) {
    var sd = new Uint8ClampedArray(state.curData.data);
    var blockArg = op === 'mix' ? (state.mode === 'block' ? state.bsize : 1) : op === 'unmix' ? 'auto' : 0;
    var id = ++state.reqId;
    var finishMain = function () {
      setTimeout(function () {
        var t0 = performance.now();
        var res = window.VeilCipher.process(sd, state.w, state.h, op, blockArg);
        cb(res.pixels, Math.max(0.1, performance.now() - t0), res.legacy, res.block || 0);
      }, 30);
    };
    var w = getWorker();
    if (w) {
      pending = { id: id, done: cb, fallback: finishMain };
      try { w.postMessage({ id: id, sd: sd, w: state.w, h: state.h, op: op, block: blockArg }, [sd.buffer]); return; } catch (err) { pending = null; }
    }
    finishMain();
  }

  /* ======================================================================
     首屏：可拖动「原图 / 混淆」擦看演示
     ====================================================================== */
  (function initHeroDemo() {
    var cv = $('#demo-cv'), origCv = $('#demo-orig'), stage = $('#demo-stage'), handle = $('#demo-handle');
    if (!cv || !stage) return;
    var sample = (window.VEIL_SAMPLES || [])[1] || (window.VEIL_SAMPLES || [])[0];
    if (!sample) return;
    var W = 900, H = 600, ready = false;
    var st = { split: 0.5, target: 0.5, dragging: false, lastUp: -2000, visible: true, t0: performance.now() };

    function apply() {
      var p = Math.max(0, Math.min(1, st.split));
      origCv.style.clipPath = 'inset(0 ' + ((1 - p) * 100).toFixed(2) + '% 0 0)';
      handle.style.left = (p * 100).toFixed(2) + '%';
      handle.setAttribute('aria-valuenow', Math.round(p * 100));
    }
    function draw() {
      var img = new Image();
      img.onload = function () {
        var t = document.createElement('canvas'); t.width = W; t.height = H;
        var tx = t.getContext('2d', { willReadFrequently: true });
        tx.drawImage(img, 0, 0, W, H);
        var d = tx.getImageData(0, 0, W, H);
        cv.getContext('2d').putImageData(d, 0, 0);
        origCv.getContext('2d').drawImage(t, 0, 0);
        // 混淆结果（主线程一次，仅 54 万像素）
        var res = window.VeilCipher.process(new Uint8ClampedArray(d.data), W, H, 'mix');
        cv.getContext('2d').putImageData(new ImageData(res.pixels, W, H), 0, 0);
        ready = true; apply(); loop();
      };
      img.src = sample.dataUrl;
    }
    function ratio(e) {
      var r = stage.getBoundingClientRect();
      return Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width));
    }
    function down(e) {
      if (!ready) return;
      st.dragging = true; stage.classList.add('is-dragging');
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      st.target = ratio(e); e.preventDefault();
    }
    function move(e) { if (st.dragging) st.target = ratio(e); }
    function up() {
      if (!st.dragging) return;
      st.dragging = false; st.lastUp = performance.now(); stage.classList.remove('is-dragging');
    }
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    handle.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { st.target = Math.max(0.02, st.target - 0.06); e.preventDefault(); }
      if (e.key === 'ArrowRight') { st.target = Math.min(0.98, st.target + 0.06); e.preventDefault(); }
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { es.forEach(function (en) { st.visible = en.isIntersecting; if (en.isIntersecting) loop(); }); }, { threshold: 0.05 }).observe(stage);
    }
    var raf = 0;
    function loop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (!st.visible) return;
      var now = performance.now();
      if (!st.dragging && now - st.lastUp > 1500) {
        // 自适应左右轻摆
        var tt = (now - st.t0) / 1000;
        st.target = 0.5 + Math.sin(tt * 0.62) * 0.24;
      }
      if (!reduceMotion) st.split += (st.target - st.split) * 0.12;
      else st.split = st.target;
      apply();
      if (!reduceMotion) raf = requestAnimationFrame(loop);
      else raf = 0;
    }
    draw();
  })();

  /* ======================================================================
     原理区：Gilbert 曲线动画（路径描边 + 逐格点亮 + 光点巡游）
     ====================================================================== */
  (function initGilbert() {
    var svg = $('#gilbert-svg'); if (!svg) return;
    var W = 6, H = 6, pad = 26, size = 240, cell = (size - pad * 2) / W;
    var coords = window.VeilCipher ? window.VeilCipher.gilbert(W, H, false) : [];
    var ns = 'http://www.w3.org/2000/svg';
    var defs = document.createElementNS(ns, 'defs');
    defs.innerHTML = '<linearGradient id="gilGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c96442"/><stop offset=".55" stop-color="#d6866a"/><stop offset="1" stop-color="#e0a892"/></linearGradient>';
    svg.appendChild(defs);
    var dots = [], d = '';
    for (var i = 0; i < coords.length; i++) {
      var x = coords[i] % W, y = Math.floor(coords[i] / W);
      var cx = pad + x * cell + cell / 2, cy = pad + y * cell + cell / 2;
      d += (i === 0 ? 'M' : 'L') + cx.toFixed(1) + ' ' + cy.toFixed(1) + ' ';
      var c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', cx.toFixed(1)); c.setAttribute('cy', cy.toFixed(1)); c.setAttribute('r', '2.8'); c.setAttribute('class', 'g-dot');
      svg.appendChild(c); dots.push(c);
    }
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d); p.setAttribute('class', 'g-path');
    var len = 0; try { len = p.getTotalLength(); } catch (e) { len = 1400; }
    p.style.setProperty('--len', String(len));
    svg.appendChild(p);
    var runner = document.createElementNS(ns, 'circle');
    runner.setAttribute('r', '4'); runner.setAttribute('class', 'g-runner'); runner.style.opacity = '0';
    svg.appendChild(runner);

    var played = false, raf = 0, start = 0, visible = false;
    function lightDots() {
      if (played) return; played = true;
      dots.forEach(function (c, idx) {
        setTimeout(function () { c.classList.add('lit'); }, 120 + idx * 74);
      });
      start = performance.now();
    }
    function loop(now) {
      if (visible) {
        var t = ((now - start) / 1000) % 6;
        var u = Math.min(1, t / 4.2);
        var e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        var pt = p.getPointAtLength(len * e);
        runner.setAttribute('cx', pt.x); runner.setAttribute('cy', pt.y);
        runner.style.opacity = played ? '1' : '0';
      }
      raf = requestAnimationFrame(loop);
    }
    var card = svg.closest('.curve-card');
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) {
        es.forEach(function (en) { visible = en.isIntersecting; if (en.isIntersecting) lightDots(); });
      }, { threshold: 0.3 }).observe(card);
    } else { visible = true; lightDots(); }
    if (!reduceMotion) { start = performance.now(); raf = requestAnimationFrame(loop); }
  })();

  /* ======================================================================
     原理区：原图 → 混淆 → 还原 三段旅程（真实跑一遍算法）
     ====================================================================== */
  (function initJourney() {
    var a = $('#journey-mixed'), b = $('#journey-back'); if (!a || !b) return;
    var sample = (window.VEIL_SAMPLES || [])[1] || (window.VEIL_SAMPLES || [])[0]; if (!sample) return;
    var img = new Image();
    img.onload = function () {
      var W = 450, H = 300;
      var t = document.createElement('canvas'); t.width = W; t.height = H;
      var tx = t.getContext('2d', { willReadFrequently: true });
      tx.drawImage(img, 0, 0, W, H);
      var d = tx.getImageData(0, 0, W, H);
      var mixed = window.VeilCipher.process(new Uint8ClampedArray(d.data), W, H, 'mix');
      var back = window.VeilCipher.process(mixed.pixels, W, H, 'unmix');
      a.getContext('2d').putImageData(new ImageData(mixed.pixels, W, H), 0, 0);
      b.getContext('2d').putImageData(new ImageData(back.pixels, W, H), 0, 0);
    };
    img.src = sample.dataUrl;
  })();

  /* ======================================================================
     工作台画布
     ====================================================================== */
  function paint(data) { ctx.putImageData(new ImageData(data, state.w, state.h), 0, 0); }
  function paintOriginal() { origCtx.putImageData(state.srcData, 0, 0); }
  function setCompareSplit(ratio) {
    var r = Math.max(0, Math.min(1, ratio));
    el.cvOrig.style.clipPath = 'inset(0 ' + ((1 - r) * 100).toFixed(2) + '% 0 0)';
    el.compareLine.style.left = (r * 100).toFixed(2) + '%';
  }
  function updateMeta(ms) {
    el.metaSize.textContent = state.w + '×' + state.h;
    el.metaPixels.textContent = state.w * state.h >= 100000 ? (state.w * state.h).toLocaleString('en-US') : String(state.w * state.h);
    if (ms != null) el.metaMs.textContent = (ms < 1 ? '<1' : Math.round(ms)) + ' ms';
  }

  function loadFromBlob(blob, name) {
    if (!blob) return;
    if (blob.size > 60 * 1024 * 1024) { setStatus('这张图超过 60 MB，换个小一点的文件试试。', 'is-err'); sfx('error'); return; }
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () { URL.revokeObjectURL(url); finishLoad(img, name || blob.name || '未命名图片'); };
    img.onerror = function () { URL.revokeObjectURL(url); setStatus('这张图片解码失败，换一张试试。', 'is-err'); sfx('error'); };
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
    state.transform = 'original'; state.compare = false;
    el.btnCompare.setAttribute('aria-pressed', 'false');
    el.btnInvert.setAttribute('aria-pressed', 'false');
    el.stack.classList.remove('is-compare', 'is-zoomed');
    el.wrap.classList.remove('is-zoomed');
    state.zoomed = false;
    el.stage.dataset.size = (cw > 900 || ch > 640) ? 'loaded' : 'small';
    el.fileChip.textContent = name;
    el.zoomChip.textContent = scale < 1 ? '已缩放 ' + Math.round(scale * 100) + '%' : (cw > 900 || ch > 640 ? '适配窗口' : '原始 1:1');
    updateMeta(null); el.metaMs.textContent = '—';
    setState('就绪', 0.34, 'is-ready');
    setStatus('已载入「' + name + '」，' + cw + ' × ' + ch + '。点「混淆」开始，或者先点「对比」看看差别。', '');
    $$('.sample').forEach(function (s) { s.classList.toggle('is-active', s.dataset.sample === name); });
    pop(el.stack, 0.96);
    sfx('success');
  }

  function pulseCurtain(dir) {
    if (reduceMotion) return;
    el.curtain.classList.remove('sweep', 'reverse');
    void el.curtain.offsetWidth;
    el.curtain.classList.add('sweep');
    if (dir === 'back') el.curtain.classList.add('reverse');
    setTimeout(function () { el.curtain.classList.remove('sweep', 'reverse'); }, 1100);
  }

  function doOp(op) {
    if (!state.curData || state.busy) {
      if (!state.curData) { setStatus('先选一张图片，再动手。', 'is-err'); sfx('error'); shake(el.stage); }
      return;
    }
    if (op === 'invert' && (state.transform === 'inverted')) {
      // 再点一次反色 = 还原颜色（不依赖历史）
      op = 'invert';
    }
    state.busy = true;
    el.busy.classList.add('is-on');
    el.busyLabel.textContent = op === 'mix' ? (state.mode === 'block' ? '按 ' + state.bsize + 'px 块重排中…' : '重排像素中…') : op === 'unmix' ? '自动识别并还原中…' : '逐通道反色中…';
    setState(op === 'mix' ? '混淆中' : op === 'unmix' ? '还原中' : '反色中', 0.62, 'is-busy');
    pulseCurtain(op === 'unmix' ? 'back' : 'fwd');
    sfx('press');
    if (state.compare) toggleCompare(false);

    requestAnimationFrame(function () {
      runProcess(op, function (pixels, ms, legacy, usedBlock) {
        state.curData = new ImageData(pixels, state.w, state.h);
        paint(state.curData.data);
        if (op === 'mix') { state.transform = 'mixed'; state.lastBlock = usedBlock || 0; }
        else if (op === 'unmix') { state.transform = 'original'; state.lastBlock = usedBlock || 0; }
        else if (op === 'invert') {
          state.transform = (state.transform === 'inverted') ? 'original' : (state.transform === 'mixed-inverted' ? 'mixed' : (state.transform === 'mixed' ? 'mixed-inverted' : 'inverted'));
        }
        el.btnInvert.setAttribute('aria-pressed', (state.transform === 'inverted' || state.transform === 'mixed-inverted') ? 'true' : 'false');
        state.busy = false;
        el.busy.classList.remove('is-on');
        updateMeta(ms);
        pop(el.stack, 0.975);
        if (op === 'mix') {
          setState('已混淆', 0.82, 'is-mixed');
          setStatus(usedBlock
            ? '已按 ' + usedBlock + ' px 抗压缩块混淆 · ' + Math.round(ms) + ' ms。点「另存 JPG」或保存 PNG 发到推特，下载回来直接点「反混淆」即可自动还原。'
            : '已完成像素级混淆 · ' + Math.round(ms) + ' ms。保存 PNG 以原文件直传可 1:1 还原；要发推特 / X 请先切到「抗压缩」模式再混淆。', 'is-ok');
        } else if (op === 'unmix') {
          setState('已还原', 0.34, 'is-ready');
          var how = usedBlock ? '已自动识别 ' + usedBlock + ' px 抗压缩块并还原（经平台压缩后可能有轻微色偏）' : legacy ? '已自动识别旧版像素曲线并还原' : '已自动按像素级曲线还原';
          setStatus(how + ' · ' + Math.round(ms) + ' ms。', 'is-ok');
        } else {
          setState('已反色', 0.82, 'is-mixed');
          setStatus('已完成反色 · ' + Math.round(ms) + ' ms。再点一次可还原颜色。', 'is-ok');
        }
        sfx('success');
        toast(op === 'mix' ? '混淆完成' : op === 'unmix' ? '反混淆完成' : '反色完成');
      });
    });
  }

  function resetOriginal(silent) {
    if (!state.srcData || state.busy) return;
    if (state.compare) toggleCompare(false);
    state.curData = new ImageData(new Uint8ClampedArray(state.srcData.data), state.w, state.h);
    paint(state.curData.data);
    state.transform = 'original';
    el.btnInvert.setAttribute('aria-pressed', 'false');
    if (!silent) {
      setState('原图', 0.34, 'is-ready');
      setStatus('已还原为原图。', 'is-ok');
      sfx('press'); pulseCurtain('back'); pop(el.stack, 0.975);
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
      sfx('press');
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

  function saveBlobWithName(blob, filename, isJpg) {
    var base = filename;
    var file = new File([blob], base, { type: isJpg ? 'image/jpeg' : 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      navigator.share({ files: [file], title: 'VEIL 混淆图' }).then(function () { setStatus('已调起分享。', 'is-ok'); sfx('success'); }).catch(function () { download(blob, base, isJpg); });
      return;
    }
    download(blob, base, isJpg);
  }
  function fileBase(suffix) {
    return (state.name || 'veil').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-') + suffix;
  }
  function savePng() {
    if (!state.curData || state.busy) { setStatus('还没有可以保存的内容。', 'is-err'); shake(el.stage); return; }
    var out = document.createElement('canvas');
    out.width = state.w; out.height = state.h;
    out.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(state.curData.data), state.w, state.h), 0, 0);
    out.toBlob(function (blob) {
      if (!blob) { setStatus('导出失败，请重试。', 'is-err'); return; }
      var suffix = state.transform === 'mixed' ? '-veil' : state.transform === 'inverted' ? '-invert' : state.transform === 'mixed-inverted' ? '-veil-invert' : '';
      saveBlobWithName(blob, fileBase(suffix) + '.png', false);
    }, 'image/png');
  }
  function saveJpg() {
    if (!state.curData || state.busy) { setStatus('还没有可以保存的内容。', 'is-err'); shake(el.stage); return; }
    var out = document.createElement('canvas');
    out.width = state.w; out.height = state.h;
    var octx = out.getContext('2d');
    octx.fillStyle = '#ffffff'; octx.fillRect(0, 0, state.w, state.h);
    var tmp = document.createElement('canvas'); tmp.width = state.w; tmp.height = state.h;
    tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(state.curData.data), state.w, state.h), 0, 0);
    octx.drawImage(tmp, 0, 0);
    out.toBlob(function (blob) {
      if (!blob) { setStatus('导出 JPG 失败，请重试。', 'is-err'); return; }
      var suffix = state.transform === 'mixed' ? '-veil' : state.transform === 'inverted' ? '-invert' : state.transform === 'mixed-inverted' ? '-veil-invert' : '';
      saveBlobWithName(blob, fileBase(suffix) + '.jpg', true);
    }, 'image/jpeg', 0.95);
  }
  function download(blob, filename, isJpg) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    var kb = Math.max(1, Math.round(blob.size / 1024));
    if (isJpg) setStatus(state.lastBlock
      ? '已保存 ' + filename + '（' + kb + ' KB，体积约为无损 PNG 的 1/5–1/10）。发推特后下载回来点「反混淆」即可自动识别 ' + state.lastBlock + ' px 块还原。'
      : '已保存 ' + filename + '（' + kb + ' KB）。注意当前是像素级混淆，JPG 压缩会带来轻微色差；发推特建议先切「抗压缩」再混淆。', state.lastBlock ? 'is-ok' : '');
    else setStatus('已保存 ' + filename + '（' + kb + ' KB，无损 PNG）。像素级混淆请以原文件形式发送；抗压缩模式可直接发平台。', 'is-ok');
    sfx('success'); toast(isJpg ? '已保存 JPG（' + kb + ' KB）' : '已保存无损 PNG');
  }

  /* ---------------- 绑定 ---------------- */
  el.btnMix.addEventListener('click', function () { doOp('mix'); });
  el.btnUnmix.addEventListener('click', function () { doOp('unmix'); });
  el.btnInvert.addEventListener('click', function () { doOp('invert'); });
  el.btnReset.addEventListener('click', function () { resetOriginal(); });
  el.btnCompare.addEventListener('click', function () { toggleCompare(); });
  el.btnSave.addEventListener('click', savePng);
  if (el.btnSaveJpg) el.btnSaveJpg.addEventListener('click', saveJpg);

  /* ---------------- 混淆模式切换（像素级 / 抗压缩块） ---------------- */
  function syncModeTip() {
    if (!el.modeTip) return;
    el.modeTip.textContent = state.mode === 'block'
      ? '整块搬运、块内像素不动，扛得住推特 JPEG 压缩。还原无需选模式，点「反混淆」会自动识别块大小。'
      : '逐像素重排，还原分毫不差。须保存 PNG 以原文件直传；经推特等平台转码会花屏，发平台请切「抗压缩」。';
    if (el.blockRow) el.blockRow.hidden = state.mode !== 'block';
    $$('.mode-opt').forEach(function (b) {
      var on = b.dataset.mode === state.mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $$('[data-bsize]').forEach(function (b) {
      b.classList.toggle('is-on', Number(b.dataset.bsize) === state.bsize);
    });
  }
  try {
    var savedMode = JSON.parse(localStorage.getItem('veil-mix-mode') || 'null');
    if (savedMode && (savedMode.mode === 'block' || savedMode.mode === 'pixel')) state.mode = savedMode.mode;
    if (savedMode && [8, 16, 32].indexOf(Number(savedMode.bsize)) !== -1) state.bsize = Number(savedMode.bsize);
  } catch (e) {}
  function saveModePref() { try { localStorage.setItem('veil-mix-mode', JSON.stringify({ mode: state.mode, bsize: state.bsize })); } catch (e) {} }
  $$('.mode-opt').forEach(function (b) {
    b.addEventListener('click', function () { state.mode = b.dataset.mode; syncModeTip(); saveModePref(); sfx('hover'); });
  });
  $$('[data-bsize]').forEach(function (b) {
    b.addEventListener('click', function () { state.bsize = Number(b.dataset.bsize) || 16; syncModeTip(); saveModePref(); sfx('hover'); });
  });
  syncModeTip();

  var fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.hidden = true;
  document.body.appendChild(fileInput);
  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) loadFromBlob(fileInput.files[0], fileInput.files[0].name);
    fileInput.value = '';
  });
  $('#empty-pick').addEventListener('click', function (e) { e.stopPropagation(); fileInput.click(); });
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
    list.forEach(function (s) {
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

  /* ---------------- 画布交互 ---------------- */
  el.cv.addEventListener('click', function () {
    if (!state.srcData || state.compare) return;
    toggleZoom();
  });
  el.cv.addEventListener('pointermove', function (e) {
    if (!state.compare || !state.srcData) return;
    var r = el.cv.getBoundingClientRect();
    setCompareSplit((e.clientX - r.left) / r.width);
  });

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

  /* ---------------- 导航 ---------------- */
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
    navLinks.forEach(function (a) { a.classList.toggle('is-active', a.getAttribute('href') === '#' + cur); });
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
    }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
    $$('.reveal').forEach(function (n) { io.observe(n); });
  } else { $$('.reveal').forEach(function (n) { n.classList.add('in'); }); }

  /* ---------------- 数字滚动（hero facts） ---------------- */
  (function initCounters() {
    var nodes = $$('[data-count]'); if (!nodes.length) return;
    var done = false;
    function run() {
      if (done) return; done = true;
      nodes.forEach(function (n) {
        var target = Number(n.dataset.count) || 0, suffix = n.dataset.suffix || '';
        if (target === 0 || reduceMotion) { n.textContent = target + suffix; return; }
        var t0 = performance.now(), dur = 1500;
        (function step(now) {
          var u = Math.min(1, (now - t0) / dur);
          var e = 1 - Math.pow(1 - u, 4);
          n.textContent = Math.round(target * e) + suffix;
          if (u < 1) requestAnimationFrame(step);
        })(t0);
      });
    }
    setTimeout(run, 900);
  })();

  /* ---------------- FAQ 平滑开合（弹簧感） ---------------- */
  $$('.faq-item').forEach(function (item) {
    var sum = $('summary', item), body = $('.faq-body', item);
    if (!sum || !body) return;
    function closeIt() {
      var h = body.getBoundingClientRect().height;
      if (reduceMotion || !body.animate) { item.open = false; return; }
      var a = body.animate([{ height: h + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)' });
      a.onfinish = function () { item.open = false; };
    }
    sum.addEventListener('click', function (e) {
      e.preventDefault();
      if (item.open) { closeIt(); return; }
      $$('.faq-item[open]').forEach(function (other) { if (other !== item) { var osum = $('summary', other); if (osum) osum.click(); } });
      item.open = true;
      if (!reduceMotion && body.animate) {
        var h = body.scrollHeight;
        body.animate([{ height: '0px', opacity: 0 }, { height: h + 'px', opacity: 1 }], { duration: 460, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    });
  });

  /* ---------------- 光标 / 磁吸 / 音效 ---------------- */
  (function initPointer() {
    if (reduceMotion || !hasFinePointer) return;
    var cx = innerWidth / 2, cy = innerHeight / 2, rx = cx, ry = cy, dx = cx, dy = cy, raf = 0;
    var dot = $('.cursor-dot', el.cursor), ring = $('.cursor-ring', el.cursor);
    window.addEventListener('pointermove', function (e) {
      cx = e.clientX; cy = e.clientY;
      document.documentElement.classList.add('has-cursor');
      if (!raf) raf = requestAnimationFrame(tick);
    });
    function tick() {
      rx += (cx - rx) * 0.15; ry += (cy - ry) * 0.15;
      dx += (cx - dx) * 0.62; dy += (cy - dy) * 0.62;
      dot.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px) translate(-50%,-50%)';
      ring.style.transform = 'translate(' + rx.toFixed(1) + 'px,' + ry.toFixed(1) + 'px) translate(-50%,-50%)';
      raf = (Math.abs(cx - rx) > 0.4 || Math.abs(cy - ry) > 0.4) ? requestAnimationFrame(tick) : 0;
    }
    document.addEventListener('pointerover', function (e) {
      var t = e.target.closest && e.target.closest('a,button,summary,.sample,#cv,.demo-stage,details');
      el.cursor.classList.toggle('is-hover', !!t);
    });
    window.addEventListener('pointerdown', function () { el.cursor.classList.add('is-down'); });
    window.addEventListener('pointerup', function () { el.cursor.classList.remove('is-down'); });

    $$('[data-magnetic]').forEach(function (btn) {
      btn.addEventListener('pointermove', function (e) {
        var r = btn.getBoundingClientRect();
        var mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
        btn.style.transform = 'translate(' + (mx * 0.16).toFixed(1) + 'px,' + (my * 0.22).toFixed(1) + 'px)';
      });
      btn.addEventListener('pointerleave', function () { btn.style.transform = ''; });
    });
    $$('button, a[href="#studio"], summary').forEach(function (b) {
      b.addEventListener('pointerenter', function () { sfx('hover'); });
    });
  })();

  /* ---------------- 玻璃高光跟随指针 ---------------- */
  $$('.glass').forEach(function (g) {
    if (!hasFinePointer) return;
    g.addEventListener('pointermove', function (e) {
      var r = g.getBoundingClientRect();
      g.style.setProperty('--lx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
      g.style.setProperty('--ly', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
    });
  });

  function isInView(node, ratio) {
    if (!node) return false;
    var r = node.getBoundingClientRect(), vh = innerHeight || 1;
    var visible = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    return visible > r.height * (ratio || 0.2);
  }

  /* ---------------- 初始 ---------------- */
  setState('待机', 0, '');
  setStatus('还没有载入图片。选一张，或者从上面的样张开始。', '');
  window.__veil = { state: state, doOp: doOp, loadFromSrc: loadFromSrc, loadFromBlob: loadFromBlob, reset: resetOriginal };
})();
