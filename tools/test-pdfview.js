#!/usr/bin/env node
/* PDF 查看器回归（jsdom + 假 MuPDF 引擎适配层，不读真实 PDF）：
       覆盖：页内链接注解层（命名目标 / 显式目标 / FitH / Fit / 外链回调 / 键盘 Enter / 密集链接页）、
        Ctrl+滚轮缩放（只缩放 PDF 自身、以鼠标为锚点、非 Ctrl 不拦截、无限缩放）、
        缩放流畅度（旧位图拉伸过渡 + 停止后重建 + 位图上限）、
        跳转回撤（按钮 / Alt+← / 缩放与滚动恢复 / 栈深 100）、
        巨型 PDF 下拖拽面板/拉伸窗口时的尺寸变化合帧（不逐帧重排全部页壳）、
        页壳虚拟化（1200 页只挂载视口附近少量页壳，总高度与定位由几何缓存给出）、
        缩放双缓冲与位图缓存、销毁后解绑。
   用法：node tools/test-pdfview.js（需要 jsdom） */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const VIEW_JS = path.join(root, 'ui/js/pdfview.js');
const ENGINE_JS = path.join(root, 'ui/js/pdfmupdf.js');
const INDEX_HTML = path.join(root, 'ui/index.html');
const VIEW_CSS = path.join(root, 'ui/css/pdfview.css');
const APP_JS = path.join(root, 'ui/js/app.js');

const PAGE_W = 600;
const PAGE_H = 800;
const MARGIN = 8;        /* .pdfv-page 的 margin-bottom */
const PAD = 8;           /* .pdfv-pages 的 padding-bottom */
const CLIENT_W = 800;
const CLIENT_H = 600;

const cases = [];
let passed = 0;
let failed = 0;
function check(name, fn) { cases.push({ name: name, fn: fn }); }

function makeViewport(scale, w, h) {
  const pw = w || PAGE_W;
  const ph = h || PAGE_H;
  return {
    width: pw * scale,
    height: ph * scale,
    scale: scale,
    convertToViewportPoint: function (x, y) { return [x * scale, (ph - y) * scale]; },
    convertToViewportRectangle: function (rect) {
      var a = this.convertToViewportPoint(rect[0], rect[1]);
      var b = this.convertToViewportPoint(rect[2], rect[3]);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    }
  };
}

function harness(options) {
  options = options || {};
  const numPages = options.numPages || 3;
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
    url: 'https://local.test/',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  const win = dom.window;
  win.SF = {};
  win.HTMLCanvasElement.prototype.getContext = function () { return {}; };

  /* jsdom 没有布局：按真实浏览器的 CSS 变量算页壳几何：
     height = --pdfv-base-h * --pdfv-scale（变量来自 .pdfv-pages 与页壳内联样式）。 */
  function pageMetrics(el) {
    if (!(el && el.classList && el.classList.contains('pdfv-page'))) return { width: 0, height: 0 };
    var parent = el.parentNode;
    var scale = parent && parent.style ? parseFloat(parent.style.getPropertyValue('--pdfv-scale')) : NaN;
    if (!isFinite(scale)) scale = 1;
    var bw = parseFloat(el.style.getPropertyValue('--pdfv-base-w'));
    var bh = parseFloat(el.style.getPropertyValue('--pdfv-base-h'));
    if (!isFinite(bw)) bw = PAGE_W;
    if (!isFinite(bh)) bh = PAGE_H;
    return { width: bw * scale, height: bh * scale };
  }
  Object.defineProperty(win.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: function () {
      return pageMetrics(this).height;
    }
  });
  Object.defineProperty(win.HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get: function () {
      if (!(this.classList && this.classList.contains('pdfv-page'))) return 0;
      var px = parseFloat(this.style.top);
      return isFinite(px) ? px : 0;
    }
  });
  Object.defineProperty(win.HTMLElement.prototype, 'offsetLeft', {
    configurable: true,
    get: function () { return 0; }
  });

  const openedUrls = [];
  const renderCalls = [];
  const renderParams = [];
  const pendingRenders = [];
  const annotations = {
    1: [
      { subtype: 'Link', rect: [50, 700, 200, 720], dest: 'chapter2' },
      { subtype: 'Link', rect: [50, 650, 200, 670], url: 'https://example.com/spec.pdf' },
      { subtype: 'Link', rect: [50, 600, 200, 620], dest: [{ num: 3, gen: 0 }, 'XYZ', 0, 500] },
      /* 危险协议应被丢弃：javascript: 的 url，以及只有 unsafeUrl 的 file: 链接 */
      { subtype: 'Link', rect: [50, 550, 200, 570], url: 'javascript:alert(1)', unsafeUrl: 'javascript:alert(1)' },
      { subtype: 'Link', rect: [50, 500, 200, 520], unsafeUrl: 'file:///C:/Windows/System32/calc.exe' },
      { subtype: 'Widget', rect: [0, 0, 10, 10], fieldName: 'x' }
    ],
    2: [
      { subtype: 'Link', rect: [10, 10, 60, 30], dest: [{ num: 1, gen: 0 }, 'FitH', 600] }
    ],
    3: [
      { subtype: 'Link', rect: [10, 760, 60, 780], dest: [{ num: 1, gen: 0 }, 'Fit'] }
    ]
  };
  const destinations = {
    chapter2: [{ num: 2, gen: 0 }, { name: 'XYZ', left: 40, top: 700, zoom: 0 }]
  };

  const pageNumbers = [];
  for (let n = 1; n <= numPages; n += 1) pageNumbers.push(n);
  const pageSizes = options.pageSizes || {};
  const pages = pageNumbers.map(function (n) {
    const size = pageSizes[n] || { width: PAGE_W, height: PAGE_H };
    return {
      getViewport: function (opts) { return makeViewport((opts && opts.scale) || 1, size.width, size.height); },
      getAnnotations: function () { return Promise.resolve((options.annotations && options.annotations[n]) || annotations[n] || []); },
      render: function (params) {
        renderCalls.push(n);
        if (params) renderParams.push(params);
        if (options.deferRender) {
          return {
            promise: new Promise(function (resolve) { pendingRenders.push(resolve); }),
            cancel: function () {}
          };
        }
        return { promise: Promise.resolve(), cancel: function () {} };
      },
      getTextContent: function () {
        var items = (options.textByPage && options.textByPage[n]) || [];
        return Promise.resolve({ items: items, styles: {} });
      }
    };
  });
  const fakeDoc = {
    numPages: numPages,
    getPage: function (n) { return Promise.resolve(pages[n - 1]); },
    getDestination: function (name) { return Promise.resolve(destinations[name] || null); },
    getPageIndex: function (ref) { return Promise.resolve((ref && ref.num ? ref.num : 1) - 1); },
    getOutline: function () { return Promise.resolve([]); }
  };
  if (!options.noPageSizes) {
    fakeDoc.getPageSizes = function () {
      return Promise.resolve(pageNumbers.map(function (n) {
        var s = pageSizes[n] || { width: PAGE_W, height: PAGE_H };
        return { width: s.width, height: s.height };
      }));
    };
  }
  const engine = {
    open: function () {
      return { promise: Promise.resolve(fakeDoc), destroy: function () {} };
    }
  };
  win.SF.pdfMuPdf = engine;
  win.eval(fs.readFileSync(path.join(root, 'ui/js/pdf-labels.js'), 'utf8'));
  win.eval(fs.readFileSync(VIEW_JS, 'utf8'));

  const inst = win.SF.pdf.create(win.document.getElementById('host'), {
    url: 'https://local.test/sample.pdf',
    title: 'sample.pdf',
    onOpenUrl: function (url) { openedUrls.push(url); }
  });
  const scroller = inst.el.querySelector('.pdfv-scroll');

  /* 给 scroller 装上可控滚动条几何（在文档异步加载完之前同步完成）。 */
  var top = 0;
  var left = 0;
  var clientW = CLIENT_W;
  function maxTop() { return Math.max(0, scroller.scrollHeight - CLIENT_H); }
  function pagesElRef() { return scroller.querySelector('.pdfv-pages'); }
  function currentScale() {
    var el = pagesElRef();
    var s = el && el.style ? parseFloat(el.style.getPropertyValue('--pdfv-scale')) : NaN;
    return isFinite(s) && s > 0 ? s : 1;
  }
  function maxLeft() {
    var w = clientW;
    var els = scroller.querySelectorAll('.pdfv-page');
    for (var i = 0; i < els.length; i += 1) {
      var m = pageMetrics(els[i]);
      if (m.width > w) w = m.width;
    }
    if (els.length === 0) w = Math.max(w, PAGE_W * currentScale());
    return Math.max(0, w - clientW);
  }
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, get: function () { return clientW; } });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: function () { return CLIENT_H; } });
  Object.defineProperty(scroller, 'scrollWidth', {
    configurable: true,
    get: function () {
      return maxLeft() + clientW;
    }
  });
  Object.defineProperty(scroller, 'scrollHeight', {
    configurable: true,
    get: function () {
      /* 页壳虚拟化后页壳只在视口附近挂载，总高度由 .pdfv-pages 的 style.height（几何缓存）给出。 */
      var el = pagesElRef();
      var h = el && el.style ? parseFloat(el.style.height) : NaN;
      return isFinite(h) && h > 0 ? h : PAD;
    }
  });
  Object.defineProperty(scroller, 'scrollTop', {
    configurable: true,
    get: function () { return top; },
    set: function (v) { top = Math.min(maxTop(), Math.max(0, Number(v) || 0)); }
  });
  Object.defineProperty(scroller, 'scrollLeft', {
    configurable: true,
    get: function () { return left; },
    set: function (v) { left = Math.min(maxLeft(), Math.max(0, Number(v) || 0)); }
  });
  scroller.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: clientW, bottom: CLIENT_H, width: clientW, height: CLIENT_H };
  };

  /* 假 ResizeObserver：记录回调与观察目标，测试里可手动触发。 */
  const resizeObservers = [];
  win.ResizeObserver = function (cb) {
    const entry = {
      cb: cb,
      targets: [],
      observe: function (t) { this.targets.push(t); },
      unobserve: function () {},
      disconnect: function () { this.targets = []; }
    };
    resizeObservers.push(entry);
    return entry;
  };

  async function settle() {
    for (var i = 0; i < 6; i += 1) await new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  function fireWheel(target, init) {
    var ev = new win.WheelEvent('wheel', Object.assign({
      bubbles: true, cancelable: true, deltaY: 0, ctrlKey: false, clientX: 0, clientY: 0
    }, init || {}));
    target.dispatchEvent(ev);
    return ev;
  }

  function fireClick(el) {
    return el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  return {
    win: win, doc: win.document, inst: inst, scroller: scroller, openedUrls: openedUrls,
    renderCalls: renderCalls, renderParams: renderParams,
    pendingRenders: pendingRenders,
    resolveRenders: function (count) {
      for (var i = 0; i < count && pendingRenders.length; i += 1) pendingRenders.shift()();
    },
    resizeObservers: resizeObservers,
    setClientWidth: function (v) { clientW = v; },
    settle: settle, fireWheel: fireWheel, fireClick: fireClick
  };
}

function pageEl(h, n) { return h.doc.querySelector('.pdfv-page[data-page="' + n + '"]'); }
function zoomText(h) { return h.doc.querySelector('.pdfv-zoom').textContent; }
function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

/* ---- 1. 静态接线 ---- */
check('静态接线：pdfview.css 链接层样式、app.js 外链回调', async function () {
  const css = fs.readFileSync(VIEW_CSS, 'utf8');
  assert.ok(/\.pdf-viewer\s+\.pdfv-links\s*\{[^}]*z-index:\s*3/.test(css), 'pdfv-links 应叠在文本层（z-index 2）之上');
  assert.ok(/\.pdf-viewer\s+\.pdfv-links\s*\{[^}]*pointer-events:\s*none/.test(css));
  assert.ok(/\.pdf-viewer\s+\.pdfv-link\s*\{[^}]*pointer-events:\s*auto/.test(css));
  assert.ok(/\.pdfv-pages\s*\{[^}]*--pdfv-scale/.test(css), '页壳缩放比例应通过 CSS 变量下发');
  assert.ok(/\.pdfv-page\s*\{[^}]*width:\s*calc\(var\(--pdfv-base-w[^)]*\)\s*\*\s*var\(--pdfv-scale/.test(css),
    '页壳宽度应由 CSS calc(base * scale) 计算');
  assert.ok(/\.pdfv-canvas\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/.test(css),
    'canvas 应铺满页壳，缩放时随页壳自动拉伸');
  const view = fs.readFileSync(VIEW_JS, 'utf8');
  assert.ok(view.indexOf('new IntersectionObserver') < 0, '不再用 IntersectionObserver 观察全部页壳');
  const indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');
  assert.ok(indexHtml.indexOf('js/pdfmupdf.js') >= 0, 'index.html 应引入 MuPDF 适配层');
  assert.ok(indexHtml.indexOf('vendor/pdfjs/pdf.min.js') < 0, 'index.html 不应再加载 pdf.js');
  const engine = fs.readFileSync(ENGINE_JS, 'utf8');
  assert.ok(engine.indexOf("vendor/mupdf/mupdf.js") >= 0, '适配层应动态加载本地 vendor/mupdf/mupdf.js');
  assert.ok(engine.indexOf('pdfMuPdf') >= 0, '适配层应暴露 SF.pdfMuPdf');
  const app = fs.readFileSync(APP_JS, 'utf8');
  assert.ok(app.indexOf('onOpenUrl: openExternalUrl') >= 0, 'app.js 应把外链交给 openExternalUrl');
});

/* ---- 2. 页内链接 ---- */
check('页内链接：命名目标 / 显式目标 / 外链回调 / FitH / Fit / Enter', async function () {
  const h = harness();
  await h.settle();

  assert.strictEqual(h.inst.getPage(), 1);
  assert.strictEqual(zoomText(h), '133%', '初始应适应宽度 798/600 = 1.33');
  assert.ok(h.doc.querySelectorAll('.pdfv-page').length <= 2, '页壳虚拟化：只挂载视口附近页壳');
  const p1 = pageEl(h, 1);
  const links = p1.querySelectorAll('.pdfv-link');
  assert.strictEqual(links.length, 3, '第 1 页应铺出 3 个链接热区（Widget 与危险协议被跳过）');
  assert.ok(p1.querySelector('.pdfv-links'), '链接层应挂在页壳里');
  assert.strictEqual(links[0].getAttribute('title'), '跳转到目标位置');
  assert.strictEqual(links[1].getAttribute('data-url'), 'https://example.com/spec.pdf');
  assert.ok(Math.abs(parseFloat(links[0].style.left) - 50 * 1.33) < 0.01);
  assert.ok(Math.abs(parseFloat(links[0].style.top) - (PAGE_H - 720) * 1.33) < 0.01);
  assert.ok(Math.abs(parseFloat(links[0].style.width) - 150 * 1.33) < 0.01);

  /* 先放大到 153%：适配宽度时页宽 798 < 视口 800，没有横向滚动空间，
     无法验证 left 目标；放大后页宽 918（可横向滚动 118px），才测得到水平定位。 */
  h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 0, clientY: 0 });
  await h.settle();
  assert.strictEqual(zoomText(h), '153%');
  const scale = 1.53;
  const pageH = Math.ceil(PAGE_H * scale);
  const zoomed = pageEl(h, 1).querySelectorAll('.pdfv-link');
  assert.strictEqual(zoomed.length, 3, '缩放后链接层仍应可用（旧层先拉伸，停止后再重建）');

  /* 2.1 命名目标 'chapter2' → 第 2 页 (top=700, left=40)
     跳转后应聚焦放大到适应宽度的 1.5 倍（(800-2)/600*1.5 = 1.995），
     并把目标落点放到视口中央（靠左/靠上边缘时夹到可滚动范围）。 */
  assert.strictEqual(h.fireClick(zoomed[0]), false, '内部链接点击应 preventDefault');
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 2);
  assert.strictEqual(h.doc.querySelector('.pdfv-page-input').value, '2');
  const focusScale = Math.round((CLIENT_W - 2) / PAGE_W * 1.5 * 1e6) / 1e6;
  assert.ok(Math.abs(h.inst.getScale() - focusScale) < 0.002,
    '跳转后应聚焦放大到约 199.5%，实际 ' + h.inst.getScale());
  assert.strictEqual(zoomText(h), '200%');
  const focusPageH = Math.ceil(PAGE_H * focusScale);
  const pageTop2 = focusPageH + MARGIN;
  const expectTop2 = Math.round(pageTop2 + (PAGE_H - 700) * focusScale - CLIENT_H / 2);
  assert.ok(Math.abs(h.scroller.scrollTop - expectTop2) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectTop2);
  const landedY = pageTop2 + (PAGE_H - 700) * focusScale - h.scroller.scrollTop;
  assert.ok(Math.abs(landedY - CLIENT_H / 2) <= 1.5, '目标落点应位于视口垂直中央，实际 y=' + landedY);
  assert.strictEqual(h.scroller.scrollLeft, 0, '靠左边缘的落点应夹在 0');

  /* 2.2 外链：交给 onOpenUrl，不改变页码 */
  const ext = zoomed[1];
  assert.strictEqual(h.fireClick(ext), false);
  assert.deepStrictEqual(h.openedUrls, ['https://example.com/spec.pdf']);
  h.scroller.scrollTop = 0;
  h.scroller.scrollLeft = 0;

  /* 2.3 显式目标（Ref 对象 + 旧式数组）→ 第 3 页 (top=500) */
  assert.strictEqual(h.fireClick(zoomed[2]), false);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 3);
  assert.strictEqual(h.doc.querySelector('.pdfv-page-input').value, '3');
  const expectTop3 = Math.round(2 * (focusPageH + MARGIN) + (PAGE_H - 500) * focusScale - CLIENT_H / 2);
  assert.ok(Math.abs(h.scroller.scrollTop - expectTop3) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectTop3);

  /* 2.4 第 2 页的 FitH 链接 → 回第 1 页，停在 top=600 处 */
  const fitH = pageEl(h, 2).querySelector('.pdfv-link');
  assert.ok(fitH, '第 2 页链接层应已渲染');
  assert.strictEqual(h.fireClick(fitH), false);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 1);
  const expectFitH = Math.round((PAGE_H - 600) * focusScale - CLIENT_H / 2);
  assert.ok(Math.abs(h.scroller.scrollTop - expectFitH) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectFitH);

  /* 2.5 第 3 页的 Fit 链接 → 第 1 页顶部 */
  h.inst.goToPage(3);
  await h.settle();
  const fit = pageEl(h, 3).querySelector('.pdfv-link');
  assert.ok(fit, '跳到第 3 页后其链接层应渲染');
  assert.strictEqual(h.fireClick(fit), false);
  await h.settle();
  assert.strictEqual(h.scroller.scrollTop, 0);
  assert.strictEqual(h.inst.getPage(), 1);

  /* 2.6 键盘 Enter 激活外链 */
  const enter = new h.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  assert.strictEqual(ext.dispatchEvent(enter), false);
  assert.deepStrictEqual(h.openedUrls, ['https://example.com/spec.pdf', 'https://example.com/spec.pdf']);
  h.inst.destroy();
});

/* ---- 3. Ctrl+滚轮缩放 ---- */
check('Ctrl+滚轮：缩放 PDF 自身、锚点保持、不冒泡到全局 wheel', async function () {
  const h = harness();
  await h.settle();
  const p1 = pageEl(h, 1);
  const before = zoomText(h);
  assert.strictEqual(before, '133%');

  let windowSaw = 0;
  h.win.addEventListener('wheel', function () { windowSaw += 1; });

  /* 3.1 不带 Ctrl：不拦截、不缩放、正常冒泡（供页面滚动） */
  let ev = h.fireWheel(p1, { deltaY: -100, clientX: 400, clientY: 300 });
  assert.strictEqual(ev.defaultPrevented, false);
  assert.strictEqual(windowSaw, 1);
  assert.strictEqual(zoomText(h), '133%');

  /* 3.2 Ctrl+滚轮向上：放大 1.33 → 1.53，且全局监听收不到 */
  ev = h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(ev.defaultPrevented, true, 'Ctrl+滚轮应被 PDF 查看器接管');
  assert.strictEqual(windowSaw, 1, 'stopPropagation 后 window 的缩放监听不应触发');
  assert.strictEqual(zoomText(h), '153%');
  const scale153 = h.inst.getScale();
  assert.ok(Math.abs(scale153 - 1.53) < 0.002, '应放大到约 153%，实际 ' + scale153);
  assert.strictEqual(h.doc.querySelector('.pdfv-pages').style.getPropertyValue('--pdfv-scale'), String(scale153));
  assert.ok(Math.abs(pageEl(h, 1).offsetHeight - PAGE_H * scale153) <= 1, '页壳高度应随缩放变量变化');
  assert.strictEqual(pageEl(h, 1).style.width, '', '页壳不应写内联宽高');

  /* 锚点：鼠标落在 (400, 300)，缩放后该点仍指向同一内容（允许 1px 取整） */
  const anchorY = 300;
  const anchorX = 400;
  const expectY = Math.round(anchorY * (1.53 / 1.33) - anchorY);
  const expectX = Math.round(anchorX * (1.53 / 1.33) - anchorX);
  assert.ok(Math.abs(h.scroller.scrollTop - expectY) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectY);
  assert.ok(Math.abs(h.scroller.scrollLeft - expectX) <= 1, 'scrollLeft=' + h.scroller.scrollLeft + ' 期望 ' + expectX);

  /* 3.3 不再有 400% / 25% 硬限制：可以越过这两个边界继续缩放 */
  for (let i = 0; i < 40; i += 1) h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(parseFloat(zoomText(h)) > 400, '应能放大到 400% 以上，实际 ' + zoomText(h));
  assert.ok(h.inst.getScale() > 4, '缩放比例应大于 4');
  for (let i = 0; i < 80; i += 1) h.fireWheel(p1, { deltaY: 100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(parseFloat(zoomText(h)) < 25, '应能缩小到 25% 以下，实际 ' + zoomText(h));
  assert.ok(h.inst.getScale() < 0.25, '缩放比例应小于 0.25');
  assert.strictEqual(windowSaw, 1, '整个（Ctrl+）滚轮过程中 window 监听都不应触发');

  /* 3.4 缩小后依然能放大回到可见比例 */
  for (let i = 0; i < 40; i += 1) h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(parseFloat(zoomText(h)) > 100, '缩小后仍可放大回到正常比例，实际 ' + zoomText(h));

  h.inst.destroy();
});

/* ---- 4. 跳转回撤（按钮 + Alt+←） ---- */
check('跳转回撤：按钮/Alt+← 恢复页码、缩放与滚动，同页不重复入栈', async function () {
  const h = harness();
  await h.settle();
  const rootEl = h.inst.el;
  const backBtn = h.doc.querySelector('.pdfv-back');
  assert.ok(backBtn, '工具栏应提供回退按钮');
  assert.strictEqual(backBtn.disabled, true, '初始无历史时回退按钮应禁用');
  assert.strictEqual(h.inst.canGoBack(), false);
  assert.strictEqual(h.inst.getHistoryDepth(), 0);

  /* 4.1 先造一个非默认视图：滚到页 1 内并放大到 153% */
  h.scroller.scrollTop = 250;
  h.fireWheel(pageEl(h, 1), { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(zoomText(h), '153%');
  const beforeTop = h.scroller.scrollTop;
  const beforeLeft = h.scroller.scrollLeft;
  const beforeScale = h.inst.getScale();

  /* 4.2 点击页内链接跳到第 2 页：跳转前视图入栈 */
  const link = pageEl(h, 1).querySelectorAll('.pdfv-link')[0];
  assert.strictEqual(h.fireClick(link), false);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 2);
  assert.strictEqual(h.inst.getHistoryDepth(), 1);
  assert.strictEqual(h.inst.canGoBack(), true);
  assert.strictEqual(backBtn.disabled, false);
  assert.ok(/1/.test(backBtn.title), '按钮 title 应显示可回退步数，实际 ' + backBtn.title);
  const afterJumpScale = h.inst.getScale();
  assert.ok(Math.abs(afterJumpScale - 1.995) < 0.002, '跳转后应聚焦放大到约 199.5%，实际 ' + afterJumpScale);

  /* 4.3 跳转后再缩放到别的比例，回退要恢复到跳转前的比例 */
  h.fireWheel(pageEl(h, 2), { deltaY: 100, ctrlKey: true, clientX: 0, clientY: 0 });
  assert.ok(h.inst.getScale() < afterJumpScale);

  /* 4.4 点击回退按钮 */
  h.fireClick(backBtn);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 1);
  assert.strictEqual(h.doc.querySelector('.pdfv-page-input').value, '1');
  assert.strictEqual(h.inst.getScale(), beforeScale, '回退应恢复跳转前的缩放比例');
  assert.strictEqual(zoomText(h), '153%');
  assert.ok(Math.abs(h.scroller.scrollTop - beforeTop) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + beforeTop);
  assert.ok(Math.abs(h.scroller.scrollLeft - beforeLeft) <= 1, 'scrollLeft=' + h.scroller.scrollLeft + ' 期望 ' + beforeLeft);
  assert.strictEqual(h.inst.getHistoryDepth(), 0);
  assert.strictEqual(backBtn.disabled, true);

  /* 4.5 空栈时 Alt+← 不拦截（交还窗口/默认行为） */
  let altSaw = 0;
  h.win.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowLeft' && ev.altKey) altSaw += 1;
  });
  let ev = new h.win.KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
  assert.strictEqual(rootEl.dispatchEvent(ev), true, '空栈时 Alt+← 不应被拦截');
  assert.strictEqual(altSaw, 1);

  /* 4.6 再跳一次 → Alt+← 回退；有历史时事件应被吞掉，不冒泡到 window */
  h.fireClick(pageEl(h, 1).querySelectorAll('.pdfv-link')[0]);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 2);
  assert.strictEqual(h.inst.getHistoryDepth(), 1);
  altSaw = 0;
  ev = new h.win.KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true });
  assert.strictEqual(pageEl(h, 2).dispatchEvent(ev), false, '有历史时 Alt+← 应被 PDF 查看器接管');
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 1);
  assert.strictEqual(altSaw, 0, '接管后的 Alt+← 不应再冒泡到 window');
  assert.strictEqual(h.inst.getHistoryDepth(), 0);

  /* 4.7 同一页不移动时不应重复入栈 */
  h.inst.goToPage(2);
  await h.settle();
  assert.strictEqual(h.inst.getHistoryDepth(), 1);
  h.inst.goToPage(2);
  await h.settle();
  assert.strictEqual(h.inst.getHistoryDepth(), 1, '同一页不移动时不应重复入栈');

  h.inst.destroy();
});

check('跳转回撤：栈深保留 100 步，超出后丢弃最旧记录', async function () {
  const h = harness();
  await h.settle();
  assert.strictEqual(h.inst.getHistoryDepth(), 0);
  for (let i = 0; i < 150; i += 1) {
    h.inst.goToPage(i % 2 === 0 ? 1 : 3);
  }
  await h.settle();
  assert.strictEqual(h.inst.getHistoryDepth(), 100, '历史栈应保留最近 100 步，实际 ' + h.inst.getHistoryDepth());
  assert.strictEqual(h.inst.canGoBack(), true);
  let steps = 0;
  while (h.inst.canGoBack()) {
    assert.strictEqual(h.inst.goBack(), true);
    steps += 1;
    if (steps > 100) break;
  }
  assert.strictEqual(steps, 100, '应能连续回退 100 步，实际 ' + steps);
  assert.strictEqual(h.inst.getHistoryDepth(), 0);
  assert.strictEqual(h.inst.goBack(), false, '空栈回退应返回 false');
  h.inst.destroy();
});

/* ---- 5. 无限缩放与流畅度 ---- */
check('无限缩放：可越过 400%/25%，极端缩放位图受面积与边长上限保护', async function () {
  const h = harness();
  await h.settle();
  const p1 = pageEl(h, 1);
  assert.strictEqual(zoomText(h), '133%');

  for (let i = 0; i < 40; i += 1) h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(parseFloat(zoomText(h)) > 400, '应能放大到 400% 以上，实际 ' + zoomText(h));
  assert.ok(h.inst.getScale() > 4, '缩放比例应大于 4，实际 ' + h.inst.getScale());

  /* 高 DPR + 极端缩放：停止后重建的 canvas 也不能突破显存上限 */
  Object.defineProperty(h.win, 'devicePixelRatio', { configurable: true, value: 2 });
  await wait(220);
  await h.settle();
  const canvas = pageEl(h, 1).querySelector('canvas.pdfv-canvas');
  assert.ok(canvas, '缩放停止后应重建清晰位图');
  assert.ok(canvas.width <= 4096 && canvas.height <= 4096,
    'canvas 单边应 ≤4096，实际 ' + canvas.width + 'x' + canvas.height);
  assert.ok(canvas.width * canvas.height <= 12 * 1024 * 1024 + 4096,
    'canvas 面积应受 12MiB 限制，实际 ' + canvas.width * canvas.height);

  for (let i = 0; i < 80; i += 1) h.fireWheel(pageEl(h, 1), { deltaY: 100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(parseFloat(zoomText(h)) < 25, '应能缩小到 25% 以下，实际 ' + zoomText(h));
  assert.ok(h.inst.getScale() < 0.25, '缩放比例应小于 0.25，实际 ' + h.inst.getScale());

  for (let i = 0; i < 40; i += 1) h.fireWheel(pageEl(h, 1), { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(parseFloat(zoomText(h)) > 100, '缩小后仍可放大回到正常比例，实际 ' + zoomText(h));
  h.inst.destroy();
});

check('缩放流畅度：滚轮期间复用旧位图不重渲染，停止后按最终比例重建', async function () {
  const h = harness();
  await h.settle();
  const p1 = pageEl(h, 1);
  const beforeCalls = h.renderCalls.length;
  assert.strictEqual(beforeCalls, 2, '初始应只渲染前两页，实际 ' + beforeCalls);
  const oldCanvas = p1.querySelector('canvas.pdfv-canvas');
  assert.ok(oldCanvas, '初始应有第 1 页位图');

  h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(pageEl(h, 1).querySelector('canvas.pdfv-canvas'), oldCanvas,
    '缩放瞬间应保留旧位图，不应销毁造成白屏');
  assert.strictEqual(h.doc.querySelector('.pdfv-pages').style.getPropertyValue('--pdfv-scale'),
    String(h.inst.getScale()), '缩放比例应通过 .pdfv-pages 的 CSS 变量下发');
  assert.strictEqual(oldCanvas.style.width, '', 'canvas 尺寸交给 CSS 100%，不逐页写内联宽高');
  assert.ok(Math.abs(pageEl(h, 1).offsetHeight - PAGE_H * h.inst.getScale()) < 0.001, '页壳应立即按新比例排版');
  const textLayer = p1.querySelector('.textLayer');
  assert.ok(textLayer, '文本层应存在');
  const tm = /scale\(([^)]+)\)/.exec(textLayer.style.transform || '');
  assert.ok(tm && Math.abs(parseFloat(tm[1]) - 1.15) < 1e-6, '文本层应做同步 transform 拉伸，实际 ' + textLayer.style.transform);

  for (let i = 0; i < 8; i += 1) h.fireWheel(p1, { deltaY: -30, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(h.renderCalls.length, beforeCalls, '连续缩放期间不应触发整页重渲染');
  assert.strictEqual(pageEl(h, 1).querySelector('canvas.pdfv-canvas'), oldCanvas, '连续缩放期间旧位图保持复用');

  await wait(220);
  await h.settle();
  const newCanvas = pageEl(h, 1).querySelector('canvas.pdfv-canvas');
  assert.ok(newCanvas && newCanvas !== oldCanvas, '停止缩放后应重建清晰位图');
  assert.ok(h.renderCalls.length > beforeCalls, '停止缩放后应重新调用 page.render');
  assert.strictEqual(h.inst.getScale() > 1.53, true);
  assert.strictEqual(newCanvas.width, Math.floor(PAGE_W * h.inst.getScale()), '重建位图应按最终比例绘制');
  assert.strictEqual(newCanvas.style.width, '', 'canvas 仍由 CSS 铺满页壳');
  assert.ok(Math.abs(pageEl(h, 1).offsetHeight - PAGE_H * h.inst.getScale()) < 0.001);
  h.inst.destroy();
});

/* ---- 6. 巨型 PDF 的尺寸变化合帧 ---- */
check('巨型 PDF：拖面板/拉伸窗口期间不逐帧重排，松手后一次适应宽度，滚到远处只渲染可视页', async function () {
  const h = harness({ numPages: 1200 });
  await h.settle();
  const pagesEl = h.doc.querySelector('.pdfv-pages');
  const shells = h.doc.querySelectorAll('.pdfv-page');
  assert.ok(shells.length > 0 && shells.length <= 4,
    '页壳虚拟化：1200 页只挂载视口附近少量页壳，实际挂载 ' + shells.length);
  assert.ok(parseFloat(pagesEl.style.height) >= 1200 * (PAGE_H * 1.33 + MARGIN),
    '总滚动高度仍应覆盖全部 1200 页，实际 ' + pagesEl.style.height);
  assert.strictEqual(pagesEl.style.getPropertyValue('--pdfv-scale'), '1.33');
  for (let i = 0; i < shells.length; i += 1) {
    assert.ok(!shells[i].style.width && !shells[i].style.height, '页壳不应逐个写内联宽高');
  }

  /* 6.1 拖分隔条：ResizeObserver 与 window resize 连续触发多帧，只记脏不重排 */
  const ro = h.resizeObservers[0];
  assert.ok(ro && ro.targets.indexOf(h.scroller) >= 0, '应对 scroller 安装 ResizeObserver');
  h.doc.body.classList.add('sash-dragging');
  h.setClientWidth(1000);
  for (let i = 0; i < 20; i += 1) {
    ro.cb([{ target: h.scroller }]);
    h.win.dispatchEvent(new h.win.Event('resize'));
  }
  await wait(60);
  assert.strictEqual(h.inst.getScale(), 1.33, '拖拽中不应改变缩放比例');
  assert.strictEqual(pagesEl.style.getPropertyValue('--pdfv-scale'), '1.33');
  await wait(200);
  assert.strictEqual(h.inst.getScale(), 1.33, '一直按住拖拽时重试也不应提前应用');

  /* 6.2 松手：sf:sash-drag-end 后一次适应宽度 */
  h.doc.body.classList.remove('sash-dragging');
  h.doc.dispatchEvent(new h.win.Event('sf:sash-drag-end'));
  await wait(60);
  await h.settle();
  assert.ok(Math.abs(h.inst.getScale() - 998 / 600) < 0.002, '松手后应适应新宽度，实际 ' + h.inst.getScale());
  assert.strictEqual(pagesEl.style.getPropertyValue('--pdfv-scale'), String(h.inst.getScale()));

  /* 6.3 拖窗口（window-resizing）：拖拽中只记脏，松手空闲后定时重试自动适应 */
  const scaleAfterSash = h.inst.getScale();
  h.doc.body.classList.add('window-resizing');
  h.setClientWidth(900);
  h.win.dispatchEvent(new h.win.Event('resize'));
  await wait(60);
  assert.strictEqual(h.inst.getScale(), scaleAfterSash, '拖窗口期间不应改变缩放比例');
  h.doc.body.classList.remove('window-resizing');
  await wait(260);
  await h.settle();
  assert.ok(Math.abs(h.inst.getScale() - 898 / 600) < 0.002, '空闲后应自动适应新宽度，实际 ' + h.inst.getScale());

  /* 6.5 面板标签拖拽（dock-dragging / editor-pane-dragging）：同 6.3，拖拽中只记脏，空闲后自动适应 */
  const scaleAfterWin = h.inst.getScale();
  h.doc.body.classList.add('dock-dragging');
  h.setClientWidth(820);
  for (let i = 0; i < 12; i += 1) {
    ro.cb([{ target: h.scroller }]);
    h.win.dispatchEvent(new h.win.Event('resize'));
  }
  await wait(60);
  assert.strictEqual(h.inst.getScale(), scaleAfterWin, 'dock-dragging 拖拽中不应改变缩放比例');
  h.doc.body.classList.remove('dock-dragging');
  await wait(260);
  await h.settle();
  assert.ok(Math.abs(h.inst.getScale() - 818 / 600) < 0.002, 'dock-dragging 松手后应自动适应，实际 ' + h.inst.getScale());

  const scaleAfterDock = h.inst.getScale();
  h.doc.body.classList.add('editor-pane-dragging');
  h.setClientWidth(760);
  ro.cb([{ target: h.scroller }]);
  h.win.dispatchEvent(new h.win.Event('resize'));
  await wait(60);
  assert.strictEqual(h.inst.getScale(), scaleAfterDock, 'editor-pane-dragging 拖拽中不应改变缩放比例');
  h.doc.body.classList.remove('editor-pane-dragging');
  await wait(260);
  await h.settle();
  assert.ok(Math.abs(h.inst.getScale() - 758 / 600) < 0.002, 'editor-pane-dragging 松手后应自动适应，实际 ' + h.inst.getScale());

  /* 6.4 滚到第 800 页：只渲染可视页，不遍历 1200 页 */
  const callsBefore = h.renderCalls.length;
  h.inst.goToPage(800);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 800);
  const callsDelta = h.renderCalls.length - callsBefore;
  assert.ok(callsDelta > 0 && callsDelta <= 5, '滚到远处只应渲染可视前后几页，实际新增 ' + callsDelta + ' 次');

  h.inst.destroy();
});

/* ---- 7. 销毁 ---- */
check('销毁后解绑 wheel 监听，不再响应 Ctrl+滚轮', async function () {
  const h = harness();
  await h.settle();
  const zoomEl = h.doc.querySelector('.pdfv-zoom');
  assert.strictEqual(zoomEl.textContent, '133%');
  h.inst.destroy();
  assert.strictEqual(h.inst.el.parentNode, null);
  const ev = h.fireWheel(h.scroller, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(ev.defaultPrevented, false);
  assert.strictEqual(zoomEl.textContent, '133%');
});

/* ---- 8. 重构后的双缓冲与位图缓存 ---- */
check('缩放双缓冲：新位图就绪前旧位图一直显示，完成后原子替换（不白屏）', async function () {
  const h = harness({ deferRender: true });
  await h.settle();
  assert.strictEqual(h.pendingRenders.length, 2, '初始应同时开始渲染前两页');
  h.resolveRenders(2);
  await h.settle();
  const p1 = pageEl(h, 1);
  const oldCanvas = p1.querySelector('canvas.pdfv-canvas');
  assert.ok(oldCanvas, '初始应挂载第 1 页位图');

  h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(p1.querySelector('canvas.pdfv-canvas'), oldCanvas, '缩放时旧位图不应被移除');
  await wait(220);
  await h.settle();
  assert.ok(h.pendingRenders.length > 0, '停止缩放后应发起新位图渲染');
  assert.strictEqual(pageEl(h, 1).querySelector('canvas.pdfv-canvas'), oldCanvas,
    '新位图未就绪前旧位图必须保持在 DOM 中（不白屏）');
  assert.strictEqual(pageEl(h, 1).querySelectorAll('canvas.pdfv-canvas').length, 1,
    '双缓冲期间页内只应挂一张 canvas');

  h.resolveRenders(h.pendingRenders.length);
  await h.settle();
  const newCanvas = pageEl(h, 1).querySelector('canvas.pdfv-canvas');
  assert.ok(newCanvas && newCanvas !== oldCanvas, '新位图就绪后应替换旧位图');
  assert.strictEqual(oldCanvas.parentNode, null, '旧 canvas 应被移除');
  assert.strictEqual(pageEl(h, 1).querySelectorAll('canvas.pdfv-canvas').length, 1);
  h.inst.destroy();
});

check('短页导航保持明确选择，滚动后恢复按位置识别页码', async function () {
  const h=harness({numPages:4,pageSizes:{
    3:{width:300,height:100},4:{width:300,height:80}
  }});
  try {
    await h.settle();
    async function scroll() {
      h.scroller.dispatchEvent(new h.win.Event('scroll'));
      await new Promise(resolve=>h.win.requestAnimationFrame(resolve));
      return h.inst.getPage();
    }
    h.inst.goToPage(4);
    assert.strictEqual(await scroll(),4);
    assert.strictEqual(h.inst.snapshot().page,3);
    const end=h.scroller.scrollTop;
    h.inst.goToPage(3);
    assert.strictEqual(h.scroller.scrollTop,end);
    assert.strictEqual(await scroll(),3);
    assert.ok(h.inst.goBack());
    assert.strictEqual(await scroll(),4);
    h.scroller.scrollTop=0;
    assert.strictEqual(await scroll(),1);
    h.scroller.scrollTop=end;
    assert.strictEqual(await scroll(),4);
    h.inst.goToPage(3);
    assert.strictEqual(await scroll(),3);
  } finally {
    h.inst.destroy();
    h.win.close();
  }
});

check('远距离跳转与位图缓存上限：几何缓存定位、目标页优先渲染、窗口外位图释放', async function () {
  const h = harness({ numPages: 40 });
  await h.settle();
  assert.ok(pageEl(h, 1).querySelector('canvas.pdfv-canvas'), '初始第 1 页应有位图');
  const callsBefore = h.renderCalls.length;

  h.inst.goToPage(30);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 30);
  const expectedTop = 29 * (PAGE_H * h.inst.getScale() + MARGIN) - 8; /* goToPage 顶部留 8px 呼吸区 */
  assert.ok(Math.abs(h.scroller.scrollTop - expectedTop) < 0.001,
    '跳转应直接用几何缓存定位到第 30 页顶部，实际 ' + h.scroller.scrollTop + ' 期望 ' + expectedTop);
  assert.ok(pageEl(h, 30).querySelector('canvas.pdfv-canvas'), '目标页应被渲染');
  const firstNow = pageEl(h, 1);
  assert.ok(!firstNow || !firstNow.querySelector('canvas.pdfv-canvas'), '离开窗口的远处旧页位图应释放');
  assert.ok(!firstNow, '离开视口窗口的页壳应被卸载');
  const canvases = h.doc.querySelectorAll('canvas.pdfv-canvas').length;
  assert.ok(canvases <= 4, '应只保留目标页附近位图，实际 ' + canvases);
  assert.ok(h.renderCalls.length - callsBefore <= 4, '跳转只应渲染目标页附近，实际新增 ' + (h.renderCalls.length - callsBefore) + ' 次');
  h.inst.destroy();
});

check('搜索远跳：卸载页的命中自动挂载页壳、滚动定位并高亮', async function () {
  const items = [{ str: 'needle found here', hasEOL: true, fontSize: 12, left: 50, top: 300, width: 100, height: 20 }];
  const h = harness({ numPages: 200, textByPage: { 150: items } });
  await h.settle();
  let res = { count: 0 };
  for (let i = 0; i < 120 && !res.count; i += 1) {
    res = h.inst.search('needle');
    if (!res.count) await wait(20);
  }
  assert.strictEqual(res.count, 1, '应找到 1 个命中（文本预取完成后）');
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 150, '应定位到第 150 页');
  const target = pageEl(h, 150);
  assert.ok(target, '目标页壳应被挂载进 DOM');
  assert.ok(target.querySelector('.pdf-hit'), '命中应被高亮');
  const targetTop = 149 * (PAGE_H * h.inst.getScale() + MARGIN) + 300 * h.inst.getScale() - 120;
  assert.ok(Math.abs(h.scroller.scrollTop - targetTop) < 2,
    '应滚到命中行附近：scrollTop=' + h.scroller.scrollTop + ' 期望 ' + targetTop);
  h.inst.destroy();
});

check('放大后搜索命中横向定位：按行内字符比例把命中带进视野', async function () {
  const lineText = 'prefix prefix needle tail';
  const items = [{ str: lineText, hasEOL: true, fontSize: 12, left: 50, top: 300, width: 300, height: 20 }];
  const h = harness({ numPages: 200, textByPage: { 150: items } });
  await h.settle();
  h.fireWheel(pageEl(h, 1), { deltaY: -100, ctrlKey: true, clientX: 0, clientY: 0 });
  await h.settle();
  const scale = h.inst.getScale();
  assert.strictEqual(zoomText(h), '153%', '应先放大到 153%');
  assert.ok(scale > 1.5, '缩放比例应大于 1.5');
  let res = { count: 0 };
  for (let i = 0; i < 120 && !res.count; i += 1) {
    res = h.inst.search('needle');
    if (!res.count) await wait(20);
  }
  assert.strictEqual(res.count, 1, '应找到 1 个命中');
  await h.settle();
  const frac = lineText.indexOf('needle') / lineText.length;
  const leftBase = 50 + frac * 300;
  const expected = Math.min(600 * scale - 800, Math.max(0, leftBase * scale - 120));
  assert.ok(expected > 0, '前置：153% 下页宽超出视口');
  assert.ok(Math.abs(h.scroller.scrollLeft - expected) < 2,
    '放大后应横向滚动到命中附近：scrollLeft=' + h.scroller.scrollLeft + ' 期望 ' + expected);
  h.inst.destroy();
});

/* ---- 瓦片渲染（高倍缩放清晰度）---- */
check('高倍缩放瓦片：整页超上限时底座降分辨率，视口附近按块渲染且每块受尺寸/面积上限保护', async function () {
  const h = harness();
  await h.settle();
  const p1 = () => pageEl(h, 1);
  for (let i = 0; i < 40; i += 1) h.fireWheel(p1(), { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.ok(h.inst.getScale() > 4);
  await wait(240);
  await h.settle();
  await wait(100);
  await h.settle();
  await wait(20);
  await h.settle();

  const base = p1().querySelector('canvas.pdfv-canvas');
  assert.ok(base, '应有底座位图');
  assert.ok(base.width * base.height <= 3 * 1024 * 1024 + 4096,
    '高倍下底座应限制在 3MP 以内，实际 ' + base.width + 'x' + base.height);
  const tilesLayer = p1().querySelector('.pdfv-tiles');
  assert.ok(tilesLayer, '高倍下应创建瓦片层');
  const tileCanvases = tilesLayer.querySelectorAll('canvas.pdfv-tile');
  assert.ok(tileCanvases.length > 0, '应为视口附近渲染瓦片');
  const scale = h.inst.getScale();
  const tiles = h.renderParams.filter(function (p) { return p && p.region; });
  assert.ok(tiles.length > 0, '瓦片应通过 page.render 的 region 参数只画局部');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  tiles.forEach(function (p) {
    const r = p.region;
    assert.ok(r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.width <= PAGE_W + 1e-3 && r.y + r.height <= PAGE_H + 1e-3,
      '瓦片区域应在页面范围内：' + JSON.stringify(r));
    assert.ok(r.width <= 512 / scale + 1e-3 && r.height <= 512 / scale + 1e-3, '单块瓦片不超过 512 CSS 像素');
    minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width); maxY = Math.max(maxY, r.y + r.height);
  });
  const viewTop = h.scroller.scrollTop;
  const viewLeft = h.scroller.scrollLeft;
  const pageLeft = 0;
  const wantX0 = Math.max(0, (viewLeft - pageLeft - 256) / scale);
  const wantY0 = Math.max(0, (viewTop - 256) / scale);
  const wantX1 = Math.min(PAGE_W, (viewLeft - pageLeft + 800 + 256) / scale);
  const wantY1 = Math.min(PAGE_H, (viewTop + 600 + 256) / scale);
  assert.ok(minX <= wantX0 + 1e-3 && maxX >= wantX1 - 1e-3, '瓦片横向应覆盖视口 + overscan 区域');
  assert.ok(minY <= wantY0 + 1e-3 && maxY >= wantY1 - 1e-3, '瓦片纵向应覆盖视口 + overscan 区域');
  for (let i = 0; i < tileCanvases.length; i += 1) {
    const c = tileCanvases[i];
    assert.ok(c.width <= 2048 && c.height <= 2048, '单块瓦片单边 ≤2048，实际 ' + c.width + 'x' + c.height);
    assert.ok(c.width * c.height <= 4 * 1024 * 1024 + 4096, '单块瓦片面积 ≤4MP');
    assert.ok(/%$/.test(c.style.left) && /%$/.test(c.style.top) && /%$/.test(c.style.width) && /%$/.test(c.style.height),
      '瓦片用百分比定位铺在页壳内');
  }
  assert.ok(tileCanvases.length <= 60, '只应为视口附近瓦片建 canvas，实际 ' + tileCanvases.length);
  h.inst.destroy();
});

check('拖拽面板/分隔条期间暂停页面渲染与瓦片补清，松手后自动恢复', async function () {
  const h = harness();
  await h.settle();
  assert.strictEqual(h.renderCalls.length, 2);

  /* 拖拽中缩放：缩放进队被暂停，不下发 page.render */
  h.doc.body.classList.add('dock-dragging');
  for (let i = 0; i < 12; i += 1) h.fireWheel(pageEl(h, 1), { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  await wait(220);
  await h.settle();
  assert.strictEqual(h.renderCalls.length, 2, '拖拽中不应发起页面重渲染，实际 ' + h.renderCalls.length);
  for (let i = 0; i < 4; i += 1) h.fireWheel(pageEl(h, 1), { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  await wait(60);
  await h.settle();
  assert.strictEqual(h.renderCalls.length, 2, '拖拽中继续缩放也不渲染');
  h.doc.body.classList.remove('dock-dragging');
  h.doc.dispatchEvent(new h.win.Event('sf:sash-drag-end'));
  await wait(260);
  await h.settle();
  await wait(100);
  await h.settle();
  assert.ok(h.renderCalls.length > 2, '松手后应恢复页面渲染');

  /* 高倍瓦片已出现后再次进入拖拽：滚动/重排不应补新瓦片 */
  await wait(80);
  await h.settle();
  const tilesBefore = h.renderParams.filter(function (p) { return p && p.region; }).length;
  assert.ok(tilesBefore > 0, '松手后高倍瓦片应补出');
  h.doc.body.classList.add('sash-dragging');
  const callsBefore = h.renderCalls.length;
  h.scroller.dispatchEvent(new h.win.Event('scroll'));
  await wait(260);
  await h.settle();
  assert.strictEqual(h.renderCalls.length, callsBefore, '拖拽中滚动不应补渲染瓦片');
  h.doc.body.classList.remove('sash-dragging');
  h.doc.dispatchEvent(new h.win.Event('sf:sash-drag-end'));
  await wait(200);
  await h.settle();
  const tilesAfter = h.renderParams.filter(function (p) { return p && p.region; }).length;
  assert.ok(tilesAfter >= tilesBefore, '松手后瓦片补清可继续');
  h.inst.destroy();
});

/* ---- 16. 密集链接页 ---- */
check('密集链接页（单页 >200 个跳转注解）：不逐条建锚点，命中测试 / hover 浮层 / 跳转仍可用', async function () {
  const css = fs.readFileSync(VIEW_CSS, 'utf8');
  assert.ok(/\.pdf-viewer\s+\.pdfv-link-hover\s*\{[^}]*pointer-events:\s*none/.test(css),
    '密集链接层的 hover 浮层不应挡住鼠标');

  const dense = [];
  for (var i = 0; i < 250; i += 1) {
    var col = i % 10;
    var row = Math.floor(i / 10);
    dense.push({
      subtype: 'Link',
      rect: [50 + col * 40, 700 - row * 25, 80 + col * 40, 712 - row * 25],
      dest: i === 5 ? 'chapter2' : [{ num: 2, gen: 0 }, 'XYZ', 0, 500]
    });
  }
  dense.push({ subtype: 'Link', rect: [50, 100, 200, 120], url: 'https://example.com/dense' });
  const h = harness({ annotations: { 1: dense } });
  await h.settle();

  const p1 = pageEl(h, 1);
  assert.strictEqual(p1.querySelectorAll('.pdfv-link').length, 0, '密集页不应创建成百上千个锚点');
  const layer = p1.querySelector('.pdfv-links');
  assert.ok(layer && layer.classList.contains('pdfv-links-dense'), '密集页应使用轻量链接层');
  const hover = layer.querySelector('.pdfv-link-hover');
  assert.ok(hover, '密集页应有单个 hover 浮层');

  /* 视口比例 1.33：第 6 条（col=5）的 rect [250,700,280,712] → 视口坐标 left 332.5 / top 117.04。
     jsdom 无布局，页壳 getBoundingClientRect 为 0 → 命中测试按渲染视口坐标直接比对。 */
  p1.dispatchEvent(new h.win.MouseEvent('mousemove', {
    bubbles: true, clientX: 340, clientY: 125
  }));
  assert.strictEqual(hover.style.display, 'block', '悬停到链接上应显示 hover 浮层');
  assert.ok(Math.abs(parseFloat(hover.style.left) - 250 * 1.33) < 0.01);
  assert.ok(Math.abs(parseFloat(hover.style.top) - (PAGE_H - 712) * 1.33) < 0.01);

  const clickEv = new h.win.MouseEvent('click', {
    bubbles: true, cancelable: true, clientX: 340, clientY: 125
  });
  assert.strictEqual(p1.dispatchEvent(clickEv), false, '密集页内部链接点击应 preventDefault');
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 2, '命中第 6 条链接应跳到 chapter2 第 2 页');

  h.inst.goToPage(1);
  h.scroller.scrollTop = 0;
  await h.settle();
  const p1b = pageEl(h, 1);
  /* 外部链接 rect [50,100,200,120] → 视口坐标按当前聚焦倍率换算（jsdom 无布局，直接用渲染坐标命中） */
  const denseScale = h.inst.getScale();
  const extEv = new h.win.MouseEvent('click', {
    bubbles: true, cancelable: true, clientX: 125 * denseScale, clientY: (PAGE_H - 110) * denseScale
  });
  assert.strictEqual(p1b.dispatchEvent(extEv), false, '密集页外链点击应 preventDefault');
  assert.deepStrictEqual(h.openedUrls, ['https://example.com/dense']);

  /* 未命中任何链接的点击应照常冒泡，不拦截 */
  const missEv = new h.win.MouseEvent('click', {
    bubbles: true, cancelable: true, clientX: 700, clientY: 1000
  });
  assert.strictEqual(p1b.dispatchEvent(missEv), true, '未命中链接的点击不应被拦截');

  h.inst.destroy();
});

/* ---- 17. 跳转目标高亮框 ---- */
check('跳转目标高亮框：命中标题行并框选，滚动/滚轮/按下/回退后立即消失', async function () {
  const css = fs.readFileSync(VIEW_CSS, 'utf8');
  assert.ok(/\.pdf-viewer\s+\.pdfv-jump-frame\s*\{[^}]*pointer-events:\s*none/.test(css),
    '高亮框不应拦截点击');
  assert.ok(/\.pdf-viewer\s+\.pdfv-jump-frame\s*\{[^}]*z-index:\s*6/.test(css),
    '高亮框应叠在文本层与链接层之上');

  const h = harness({
    numPages: 3,
    textByPage: {
      2: [
        { str: 'Chapter 2', hasEOL: true, fontSize: 21, left: 92, top: 96, width: 84, height: 21 },
        { str: 'Body text far below', hasEOL: true, fontSize: 14, left: 92, top: 320, width: 120, height: 14 }
      ]
    }
  });
  await h.settle();
  const link = pageEl(h, 1).querySelector('.pdfv-link');
  assert.strictEqual(h.fireClick(link), false);
  await h.settle();

  const focusScale = Math.round((CLIENT_W - 2) / PAGE_W * 1.5 * 1e6) / 1e6;
  let frame = h.doc.querySelector('.pdfv-jump-frame');
  assert.ok(frame, '跳转后应出现目标高亮框');
  assert.strictEqual(frame.parentNode.className, 'pdfv-pages', '高亮框应直接挂在页壳容器上');
  assert.strictEqual(frame.getAttribute('data-page'), '2');
  assert.strictEqual(frame.getAttribute('aria-hidden'), 'true');
  const focusPageH = Math.ceil(PAGE_H * focusScale);
  const pageTop2 = focusPageH + MARGIN;
  assert.ok(Math.abs(parseFloat(frame.style.left) - Math.round(92 * focusScale - 10)) <= 1,
    '框左边应贴合标题行 left=' + frame.style.left);
  assert.ok(Math.abs(parseFloat(frame.style.top) - Math.round(pageTop2 + 96 * focusScale - 8)) <= 1,
    '框上边应贴合标题行 top=' + frame.style.top);
  assert.ok(Math.abs(parseFloat(frame.style.width) - Math.round(84 * focusScale + 20)) <= 1,
    '框宽应包住整行标题 text，实际 ' + frame.style.width);
  assert.ok(Math.abs(parseFloat(frame.style.height) - Math.round(21 * focusScale + 16)) <= 1,
    '框高应贴合字号行高，实际 ' + frame.style.height);

  /* 真实应用里缩放后 ResizeObserver 可能触发一次同尺寸回调，不应误杀高亮框 */
  const ro = h.resizeObservers[h.resizeObservers.length - 1];
  ro.cb();
  await h.settle();
  assert.ok(h.doc.querySelector('.pdfv-jump-frame'), '尺寸未变的布局回调不应移除高亮框');

  /* 面板/窗口尺寸真正变化后高亮框立即消失 */
  h.setClientWidth(760);
  ro.cb();
  await h.settle();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null, '尺寸变化后高亮框应消失');
  h.setClientWidth(800);

  /* 滚动后立即消失 */
  h.scroller.scrollTop += 40;
  h.scroller.dispatchEvent(new h.win.Event('scroll'));
  await h.settle();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null, '滚动后高亮框应消失');

  /* 再次跳转后，非 Ctrl 的普通滚轮也应视为用户移动并收起高亮 */
  await h.inst.goToDestination([{ num: 2, gen: 0 }, { name: 'XYZ', left: 40, top: 700, zoom: 0 }]);
  await h.settle();
  assert.ok(h.doc.querySelector('.pdfv-jump-frame'), '再次跳转应重新出现高亮框');
  h.fireWheel(pageEl(h, 2), { deltaY: 30 });
  await h.settle();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null, '滚轮移动后高亮框应消失');

  /* 按下鼠标（选择文本/点击）也立即消失 */
  await h.inst.goToDestination([{ num: 2, gen: 0 }, { name: 'XYZ', left: 40, top: 700, zoom: 0 }]);
  await h.settle();
  assert.ok(h.doc.querySelector('.pdfv-jump-frame'));
  h.scroller.dispatchEvent(new h.win.Event('pointerdown', { bubbles: true }));
  await h.settle();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null, '指针按下后高亮框应消失');

  /* 回退历史也会收起高亮、还原缩放与位置 */
  await h.inst.goToDestination([{ num: 2, gen: 0 }, { name: 'XYZ', left: 40, top: 700, zoom: 0 }]);
  await h.settle();
  assert.ok(h.doc.querySelector('.pdfv-jump-frame'));
  assert.strictEqual(h.inst.goBack(), true);
  await h.settle();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null, '跳转回退后高亮框应消失');

  /* 没有文本层的页（例如扫描页）用目标点附近的兜底框，不报错 */
  await h.inst.goToDestination([{ num: 3, gen: 0 }, 'Fit']);
  await h.settle();
  const fallback = h.doc.querySelector('.pdfv-jump-frame');
  assert.ok(fallback, '无文字页也应显示兜底高亮框');
  assert.strictEqual(fallback.getAttribute('data-page'), '3');
  assert.ok(parseFloat(fallback.style.width) >= 24 && parseFloat(fallback.style.height) >= 20);

  /* 换页 / 销毁后不残留 */
  h.inst.goToPage(1);
  await h.settle();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null, '换页后高亮框应消失');
  h.inst.destroy();
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null);
});

check('信号标签保留周边连线，细节跳转和用户主动放大保持原倍率', async function () {
  const h=harness({numPages:2,pageSizes:{2:{width:3000,height:2000}}});
  try {
    await h.settle();
    const dest=[1,{name:'FitR',left:1200,top:1500,width:60,height:8}];
    assert.ok(await h.inst.goToDestination(dest,{schematicLabel:true}));
    await h.settle();
    assert.strictEqual(h.inst.getScale(),3);
    const focus=h.doc.querySelector('[data-jump-frame]');
    assert.ok(focus && +focus.dataset.page===2);
    assert.ok(parseFloat(focus.style.width)<CLIENT_W*.45);
    assert.ok(await h.inst.goToDestination(dest));
    await h.settle();
    assert.strictEqual(h.inst.getScale(),8);
    assert.ok(await h.inst.goToDestination(dest,{schematicLabel:true}));
    assert.strictEqual(h.inst.getScale(),8);
  } finally {h.inst.destroy();h.win.close();}
});

check('精确框不会改变普通跳转的阅读距离，迟到的定位也不会覆盖新目标', async function () {
  const size={width:1200,height:850};
  const h=harness({numPages:2,pageSizes:{1:size,2:size}});
  try {
    await h.settle();
    const page=await h.inst.getDocument().getPage(2);
    const initial=h.inst.getScale();
    const dest=[1,{name:'FitR',left:400,top:550,width:72,height:24}];
    const opts={schematicLabel:true,labelText:'ADC_CLK'};
    page.getLabelTarget=async()=>({left:404,top:303,width:68,height:12});
    assert.ok(await h.inst.goToDestination(dest,opts));
    await h.settle();
    const scale=h.inst.getScale(),frame=h.doc.querySelector('[data-jump-frame]');
    assert.ok(Math.abs(scale-Math.max(initial,1))<.001,'按原始行高选择普通跳转倍率');
    assert.equal(parseFloat(frame.style.height),Math.round(12*scale+6));
    let done;
    page.getLabelTarget=()=>new Promise(resolve=>{done=resolve;});
    const delayed=h.inst.goToDestination(dest,opts);
    await h.settle();
    assert.equal(typeof done,'function');
    const next=[0,{name:'FitR',left:40,top:800,width:17,height:9}];
    assert.ok(await h.inst.goToDestination(next,{...opts,ocr:true}));
    done({left:404,top:303,width:68,height:12});
    assert.equal(await delayed,false);
    await h.settle();
    assert.equal(h.doc.querySelector('[data-jump-frame]').dataset.page,'1');
    assert.equal(h.inst.getPage(),1);
  } finally {h.inst.destroy();h.win.close();}
});

/* ---- 18. 大尺寸原理图 PDF 的跳转定位 ---- */
check('大尺寸原理图 PDF：FitR 按目标矩形放大并居中框选，巨幅页 Fit 不缩到 100% 以下，FitV 横向定位', async function () {
  const h = harness({
    numPages: 2,
    pageSizes: {
      1: { width: PAGE_W, height: PAGE_H },
      2: { width: 3000, height: 2000 }
    }
  });
  await h.settle();

  /* 原理图第 2 页 3000×2000：链接指向 FitR 目标矩形（PDF 用户空间，左下原点）：
     left=1200, bottom=1300, right=1500, top=1500 → 显示坐标 (1200, 500) 300×200 */
  const dest = [{ num: 2, gen: 0 }, { name: 'FitR', left: 1200, top: 1500, width: 300, height: 200 }];
  assert.strictEqual(await h.inst.goToDestination(dest), true);
  await h.settle();

  const rectFit = Math.min(CLIENT_W * 0.8 / 300, CLIENT_H * 0.8 / 200);
  assert.ok(Math.abs(h.inst.getScale() - rectFit) < 0.002,
    'FitR 目标应放大到矩形适配比例，实际 ' + h.inst.getScale());
  assert.strictEqual(zoomText(h), Math.round(rectFit * 100) + '%');

  /* 目标矩形中心 (1350, 显示 y=600) 应落在视口正中央 */
  const landedY = h.inst.getPage() === 2 && pageEl(h, 2)
    ? h.scroller.scrollTop
    : 0;
  const pageTop2 = parseFloat(pageEl(h, 2).style.top);
  const landedTargetY = pageTop2 + 600 * rectFit - landedY;
  const landedTargetX = 1350 * rectFit - h.scroller.scrollLeft;
  assert.ok(Math.abs(landedTargetY - CLIENT_H / 2) <= 2,
    'FitR 目标矩形中心应垂直居中，落点偏移 ' + (landedTargetY - CLIENT_H / 2).toFixed(1) + 'px');
  assert.ok(Math.abs(landedTargetX - CLIENT_W / 2) <= 2,
    'FitR 目标矩形中心应水平居中，落点偏移 ' + (landedTargetX - CLIENT_W / 2).toFixed(1) + 'px');

  /* 高亮框应按 FitR 矩形而不是文本行兜底框来绘制 */
  const frame = h.doc.querySelector('.pdfv-jump-frame');
  assert.ok(frame, 'FitR 跳转后应显示矩形高亮框');
  assert.ok(Math.abs(parseFloat(frame.style.width) - (300 * rectFit + 20)) <= 2,
    'FitR 高亮框宽度应覆盖目标矩形，实际 ' + frame.style.width + ' / ' + (300 * rectFit + 20));
  assert.ok(Math.abs(parseFloat(frame.style.height) - (200 * rectFit + 16)) <= 2,
    'FitR 高亮框高度应覆盖目标矩形，实际 ' + frame.style.height + ' / ' + (200 * rectFit + 16));
  assert.ok(Math.abs(parseFloat(frame.style.left) - (1200 * rectFit - 10)) <= 2,
    'FitR 高亮框左边应对齐目标矩形，实际 ' + frame.style.left);
  assert.ok(Math.abs(parseFloat(frame.style.top) - (pageTop2 + 500 * rectFit - 8)) <= 2,
    'FitR 高亮框上边应对齐目标矩形，实际 ' + frame.style.top);

  /* FitV：只按 left 做横向居中，纵向回到页顶（且当前已有更大缩放时不缩回） */
  assert.strictEqual(await h.inst.goToDestination([{ num: 2, gen: 0 }, { name: 'FitV', left: 450 }]), true);
  await h.settle();
  const expectedLeft = Math.round(450 * h.inst.getScale() - CLIENT_W / 2);
  assert.ok(Math.abs(h.scroller.scrollLeft - expectedLeft) <= 2,
    'FitV 应把 left 坐标放到视口水平中央，实际 ' + h.scroller.scrollLeft + ' 期望 ' + expectedLeft);

  /* 巨幅稿在低缩放（如 <100%）下点 Fit 跳转：聚焦缩放至少 100%，避免整页缩成看不清的小图 */
  const h2 = harness({
    numPages: 2,
    pageSizes: {
      1: { width: PAGE_W, height: PAGE_H },
      2: { width: 3000, height: 2000 }
    }
  });
  await h2.settle();
  h2.fireWheel(pageEl(h2, 1), { deltaY: 500, ctrlKey: true, clientX: 400, clientY: 300 });
  await h2.settle();
  assert.ok(h2.inst.getScale() < 1, '先缩到 100% 以下以验证下限，实际 ' + h2.inst.getScale());
  assert.strictEqual(await h2.inst.goToDestination([{ num: 2, gen: 0 }, { name: 'Fit' }]), true);
  await h2.settle();
  assert.ok(Math.abs(h2.inst.getScale() - 1) < 0.002,
    '巨幅页跳转应至少放大到 100%，实际 ' + h2.inst.getScale());
  assert.strictEqual(zoomText(h2), '100%');
  h2.inst.destroy();

  h.inst.destroy();
});

/* ---- 19. 混合尺寸页面：未渲染前跳转按各页真实尺寸计算；整页 FitR 不显示整页高亮 ---- */
check('混合尺寸 PDF：未渲染目标页即跳转仍按真实尺寸居中，整页 FitR 不高亮整页', async function () {
  const h = harness({
    numPages: 3,
    deferRender: true,
    pageSizes: {
      1: { width: PAGE_W, height: PAGE_H },
      2: { width: 3000, height: 2000 },
      3: { width: 1200, height: 900 }
    }
  });
  await h.settle();

  /* 第 2 页是 3000×2000 的巨幅原理图，尚未完成渲染（render promise 挂起）：
     页壳尺寸在首屏排版时就必须是它自己的尺寸，而不是第一页的 600×800。 */
  assert.strictEqual(pageEl(h, 2).style.getPropertyValue('--pdfv-base-w'), '3000px',
    '未渲染目标页壳宽度应为 3000px');
  assert.strictEqual(pageEl(h, 2).style.getPropertyValue('--pdfv-base-h'), '2000px',
    '未渲染目标页壳高度应为 2000px');

  /* 目标矩形：PDF 用户空间 left=1200, bottom=1300, right=1500, top=1500
     → 显示坐标 (1200, 500) 300×200 */
  const dest = [{ num: 2, gen: 0 }, { name: 'FitR', left: 1200, top: 1500, width: 300, height: 200 }];
  assert.strictEqual(await h.inst.goToDestination(dest), true);
  await h.settle();

  const scale = h.inst.getScale();
  const rectFit = Math.min(CLIENT_W * 0.8 / 300, CLIENT_H * 0.8 / 200);
  assert.ok(Math.abs(scale - rectFit) < 0.002, '缩放应为矩形适配比例，实际 ' + scale);
  const pageTop2 = parseFloat(pageEl(h, 2).style.top);
  const landedX = 1350 * scale - h.scroller.scrollLeft;
  const landedY = pageTop2 + 600 * scale - h.scroller.scrollTop;
  assert.ok(Math.abs(landedX - CLIENT_W / 2) <= 2,
    '目标中心应水平居中，实际偏移 ' + (landedX - CLIENT_W / 2).toFixed(1) + 'px');
  assert.ok(Math.abs(landedY - CLIENT_H / 2) <= 2,
    '目标中心应垂直居中，实际偏移 ' + (landedY - CLIENT_H / 2).toFixed(1) + 'px');
  const frame = h.doc.querySelector('.pdfv-jump-frame');
  assert.ok(frame, '目标矩形跳转应显示高亮框');
  assert.ok(Math.abs(parseFloat(frame.style.width) - (300 * scale + 20)) <= 2,
    '高亮框宽度应按 300pt 目标矩形计算，实际 ' + frame.style.width);
  assert.ok(Math.abs(parseFloat(frame.style.left) - (1200 * scale - 10)) <= 2,
    '高亮框左边应按 1200pt 目标坐标计算，实际 ' + frame.style.left);

  /* 整页 FitR（覆盖 3000×2000 整页）：只定位居中，不再画覆盖整页的高亮框 */
  assert.strictEqual(await h.inst.goToDestination(
    [{ num: 2, gen: 0 }, { name: 'FitR', left: 0, top: 2000, width: 3000, height: 2000 }]
  ), true);
  await h.settle();
  const wholeScale = h.inst.getScale();
  assert.ok(wholeScale >= 1 - 0.002, '整页 FitR 聚焦缩放不应低于 100%，实际 ' + wholeScale);
  assert.strictEqual(h.doc.querySelector('.pdfv-jump-frame'), null,
    '整页 FitR 不应画出覆盖整页的高亮框');
  const pageTop2b = parseFloat(pageEl(h, 2).style.top);
  const centerX = 1500 * wholeScale - h.scroller.scrollLeft;
  const centerY = pageTop2b + 1000 * wholeScale - h.scroller.scrollTop;
  assert.ok(Math.abs(centerX - CLIENT_W / 2) <= 2,
    '整页目标中心应水平居中，实际偏移 ' + (centerX - CLIENT_W / 2).toFixed(1) + 'px');
  assert.ok(Math.abs(centerY - CLIENT_H / 2) <= 2,
    '整页目标中心应垂直居中，实际偏移 ' + (centerY - CLIENT_H / 2).toFixed(1) + 'px');

  /* 适应宽度按当前巨幅页的 3000pt 宽度计算，而不是第一页的 600pt */
  h.doc.querySelector('.pdfv-fit').dispatchEvent(new h.win.Event('click', { bubbles: true }));
  await h.settle();
  const fitScale = (CLIENT_W - 2) / 3000;
  assert.ok(Math.abs(h.inst.getScale() - fitScale) < 0.003,
    '适应宽度应按当前页宽度计算，实际 ' + h.inst.getScale() + ' 期望 ' + fitScale);

  h.inst.destroy();
});

/* ---- 20. 大尺寸原理图的书签视窗与位号几何 ---- */
check('原理图元件书签按位号定位，页中和贴边均只框选文字', async function () {
  const PAGE2_W = 842;
  const PAGE2_H = 595;
  const c1 = { str: 'C1', hasEOL: false, fontSize: 3.3531, left: 332.7487, top: 54.9339, width: 3.8323, height: 3.3531 };
  const u2 = { str: 'U2', hasEOL: false, fontSize: 3.3531, left: 321.96, top: 173.25, width: 4.08, height: 3.3531 };
  const h = harness({
    numPages: 2,
    pageSizes: {
      1: { width: PAGE_W, height: PAGE_H },
      2: { width: PAGE2_W, height: PAGE2_H }
    },
    textByPage: { 2: [c1, u2] }
  });
  await h.settle();

  /* Altium Smart PDF：C1 在左上角，FitR 视窗被夹到页边（显示坐标 left=77, top=0, 515×331） */
  const c1Dest = [{ num: 2, gen: 0 }, { name: 'FitR', left: 77, top: PAGE2_H, width: 515, height: 331 }];
  assert.strictEqual(await h.inst.goToDestination(c1Dest, { title: 'C1' }), true);
  await h.settle();

  const c1cx = c1.left + c1.width / 2;
  const c1cy = c1.top + c1.height / 2;
  const centerNeed = Math.max(
    CLIENT_W / (2 * c1cx),
    CLIENT_W / (2 * (PAGE2_W - c1cx)),
    CLIENT_H / (2 * c1cy),
    CLIENT_H / (2 * (PAGE2_H - c1cy))
  );
  const focusScale = Math.min(6, Math.max(1, centerNeed + 0.01));
  assert.ok(Math.abs(h.inst.getScale() - focusScale) < 0.002,
    '贴边元件书签应放大到刚好把位号置中的倍率，实际 ' + h.inst.getScale() + ' 期望 ' + focusScale);
  assert.strictEqual(zoomText(h), Math.round(focusScale * 100) + '%', '缩放读数应与聚焦倍率一致');

  const pageTop2 = parseFloat(pageEl(h, 2).style.top);
  const landedX = c1cx * focusScale - h.scroller.scrollLeft;
  const landedY = pageTop2 + c1cy * focusScale - h.scroller.scrollTop;
  assert.ok(Math.abs(landedX - CLIENT_W / 2) <= 2,
    'C1 位号中心应水平居中，偏移 ' + (landedX - CLIENT_W / 2).toFixed(1) + 'px');
  assert.ok(Math.abs(landedY - CLIENT_H / 2) <= 2,
    'C1 位号中心应垂直居中，偏移 ' + (landedY - CLIENT_H / 2).toFixed(1) + 'px');

  const c1Frame = h.doc.querySelector('.pdfv-jump-frame');
  assert.ok(c1Frame, '贴边元件书签应显示位号高亮框');
  function tight(frame, item, scale, title) {
    assert.equal(frame.dataset.target,'label');
    const actual=['left','top','width','height'].map(k=>parseFloat(frame.style[k]));
    const want=[item.left*scale-3,pageTop2+item.top*scale-3,item.width*scale+6,item.height*scale+6];
    actual.forEach((v,i)=>assert.ok(Math.abs(v-want[i])<=1.5,title+' 文字框错位 '+actual+' vs '+want));
  }
  tight(c1Frame,c1,focusScale,'C1');

  const u2Dest = [{ num: 2, gen: 0 }, { name: 'FitR', left: 120, top: PAGE2_H - 71, width: 529, height: 422 }];
  assert.strictEqual(await h.inst.goToDestination(u2Dest, { title: 'U2' }), true);
  await h.settle();
  const u2LandedX = (u2.left+u2.width/2) * focusScale - h.scroller.scrollLeft;
  const u2LandedY = pageTop2 + (u2.top+u2.height/2) * focusScale - h.scroller.scrollTop;
  assert.ok(Math.abs(u2LandedX-CLIENT_W/2)<=2 && Math.abs(u2LandedY-CLIENT_H/2)<=2,'页中书签应按位号中心居中');
  tight(h.doc.querySelector('.pdfv-jump-frame'),u2,focusScale,'U2');

  const positional=[{num:2,gen:0},{name:'FitR'},120,102,649,524];
  assert.ok(await h.inst.goToDestination(positional,{title:'U2'}));
  await h.settle();
  tight(h.doc.querySelector('.pdfv-jump-frame'),u2,focusScale,'位置数组 U2');

  assert.ok(await h.inst.goToDestination(u2Dest,{title:'U20'}));
  await h.settle();
  assert.equal(h.doc.querySelector('.pdfv-jump-frame'),null,'没有准确匹配时不要框住整个视窗');
  const elsewhere=[{num:2,gen:0},{name:'FitR',left:441,top:440,width:203,height:205}];
  assert.ok(await h.inst.goToDestination(elsewhere,{title:'U2'}));
  await h.settle();
  assert.equal(h.doc.querySelector('.pdfv-jump-frame'),null,'相同位号在目标区外不应误选');

  /* 长标题即使贴边也不当作元件位号，仍按矩形中心定位 */
  await h.inst.goToDestination(c1Dest, { title: 'Introduction' });
  await h.settle();
  const titleLandedX = (77 + 515 / 2) * focusScale - h.scroller.scrollLeft;
  const titleLandedY = pageTop2 + (0 + 331 / 2) * focusScale - h.scroller.scrollTop;
  assert.ok(Math.abs(titleLandedX - CLIENT_W / 2) <= 2 && Math.abs(titleLandedY - CLIENT_H / 2) <= 2,
    '非位号标题的 FitR 应按矩形中心定位');

  h.inst.destroy();
});

check('PDF 几何未就绪时只处理最后一个跳转请求', async function () {
  const h=harness();
  h.inst.goToPage(2);
  h.inst.goToPage(3);
  assert.ok(await h.inst.ready);
  await h.settle();
  assert.strictEqual(h.inst.getPage(),3);
  assert.strictEqual(h.inst.snapshot().page,2);
  h.inst.destroy();
});

check('窄页到远端宽页时先挂载目标页，再对齐右侧高亮并恢复返回位置', async function () {
  const h=harness({numPages:10,pageSizes:{9:{width:1900,height:850}}});
  try {
    await h.inst.ready;await h.settle();
    assert.ok(!pageEl(h,9));
    const hit=async(index,x)=>{
      assert.ok(await h.inst.goToDestination([index,{name:'FitR',left:x,top:420,width:30,height:12}],{schematicLabel:true}));
      await h.settle();
      const frame=h.doc.querySelector('.pdfv-jump-frame');
      const start=parseFloat(frame.style.left)-h.scroller.scrollLeft;
      assert.equal(+frame.dataset.page,index+1);
      assert.ok(start>=0 && start+parseFloat(frame.style.width)<=CLIENT_W,'高亮完整可见 '+start);
      return h.scroller.scrollLeft;
    };
    const far=await hit(8,1820);
    assert.ok(far>PAGE_W*h.inst.getScale(),'超出原窄页宽度');
    await hit(1,490);
    assert.equal(h.inst.goBack(),true);
    await h.settle();
    assert.equal(h.inst.getPage(),9);
    assert.ok(Math.abs(h.scroller.scrollLeft-far)<2);
    assert.ok(h.inst.stats().mounted<=5);
  } finally {h.inst.destroy();}
});

/* ---- 收尾 ---- */
(async function run() {
  console.log('PDF 查看器（滚动缩放 / 页内链接）');
  for (const c of cases) {
    try {
      await c.fn();
      passed += 1;
      console.log('  ok   ' + c.name);
    } catch (err) {
      failed += 1;
      console.error('  FAIL ' + c.name);
      console.error('       ' + ((err && err.stack) || err));
    }
  }
  console.log('\nPASS=' + passed + ' FAIL=' + failed);
  if (failed) process.exit(1);
})();
