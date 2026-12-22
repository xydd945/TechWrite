#!/usr/bin/env node
/* PDF 查看器回归（jsdom + 假 pdfjsLib，不读真实 PDF）：
   覆盖：页内链接注解层（命名目标 / 显式目标 / FitH / Fit / 外链回调 / 键盘 Enter）、
        Ctrl+滚轮缩放（只缩放 PDF 自身、以鼠标为锚点、非 Ctrl 不拦截、上下限）、
        销毁后解绑。
   用法：node tools/test-pdfview.js（需要 jsdom） */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const VIEW_JS = path.join(root, 'ui/js/pdfview.js');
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

function makeViewport(scale) {
  return {
    width: PAGE_W * scale,
    height: PAGE_H * scale,
    scale: scale,
    convertToViewportPoint: function (x, y) { return [x * scale, (PAGE_H - y) * scale]; },
    convertToViewportRectangle: function (rect) {
      var a = this.convertToViewportPoint(rect[0], rect[1]);
      var b = this.convertToViewportPoint(rect[2], rect[3]);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    }
  };
}

function harness() {
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
    url: 'https://local.test/',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  const win = dom.window;
  win.SF = {};
  win.HTMLCanvasElement.prototype.getContext = function () { return {}; };

  /* jsdom 没有布局：给 .pdfv-page 一个和真实浏览器一致的几何（高度/页顶）。 */
  Object.defineProperty(win.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: function () {
      if (this.classList && this.classList.contains('pdfv-page')) return parseFloat(this.style.height) || 0;
      return 0;
    }
  });
  Object.defineProperty(win.HTMLElement.prototype, 'offsetTop', {
    configurable: true,
    get: function () {
      if (!(this.classList && this.classList.contains('pdfv-page'))) return 0;
      var parent = this.parentNode;
      var top = 0;
      for (var i = 0; i < parent.children.length; i += 1) {
        var child = parent.children[i];
        if (child === this) return top;
        top += (parseFloat(child.style.height) || 0) + MARGIN;
      }
      return 0;
    }
  });
  Object.defineProperty(win.HTMLElement.prototype, 'offsetLeft', {
    configurable: true,
    get: function () { return 0; }
  });

  const openedUrls = [];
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

  const pages = [1, 2, 3].map(function (n) {
    return {
      getViewport: function (opts) { return makeViewport((opts && opts.scale) || 1); },
      getAnnotations: function () { return Promise.resolve(annotations[n] || []); },
      render: function () { return { promise: Promise.resolve(), cancel: function () {} }; },
      getTextContent: function () { return Promise.resolve({ items: [], styles: {} }); }
    };
  });
  const fakeDoc = {
    numPages: 3,
    getPage: function (n) { return Promise.resolve(pages[n - 1]); },
    getDestination: function (name) { return Promise.resolve(destinations[name] || null); },
    getPageIndex: function (ref) { return Promise.resolve((ref && ref.num ? ref.num : 1) - 1); },
    getOutline: function () { return Promise.resolve([]); }
  };
  const lib = {
    GlobalWorkerOptions: { workerSrc: '' },
    getDocument: function () { return { promise: Promise.resolve(fakeDoc), destroy: function () {} }; },
    renderTextLayer: function () { return { promise: Promise.resolve(), cancel: function () {} }; }
  };
  win.pdfjsLib = lib;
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
  function maxTop() { return Math.max(0, scroller.scrollHeight - CLIENT_H); }
  function maxLeft() { return Math.max(0, scroller.scrollWidth - CLIENT_W); }
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, get: function () { return CLIENT_W; } });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: function () { return CLIENT_H; } });
  Object.defineProperty(scroller, 'scrollWidth', {
    configurable: true,
    get: function () {
      var w = CLIENT_W;
      var els = scroller.querySelectorAll('.pdfv-page');
      for (var i = 0; i < els.length; i += 1) w = Math.max(w, parseFloat(els[i].style.width) || 0);
      return w;
    }
  });
  Object.defineProperty(scroller, 'scrollHeight', {
    configurable: true,
    get: function () {
      var h = PAD;
      var els = scroller.querySelectorAll('.pdfv-page');
      for (var i = 0; i < els.length; i += 1) h += (parseFloat(els[i].style.height) || 0) + MARGIN;
      return h;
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
    return { left: 0, top: 0, right: CLIENT_W, bottom: CLIENT_H, width: CLIENT_W, height: CLIENT_H };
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
    settle: settle, fireWheel: fireWheel, fireClick: fireClick
  };
}

function pageEl(h, n) { return h.doc.querySelector('.pdfv-page[data-page="' + n + '"]'); }
function zoomText(h) { return h.doc.querySelector('.pdfv-zoom').textContent; }

/* ---- 1. 静态接线 ---- */
check('静态接线：pdfview.css 链接层样式、app.js 外链回调', async function () {
  const css = fs.readFileSync(VIEW_CSS, 'utf8');
  assert.ok(/\.pdf-viewer\s+\.pdfv-links\s*\{[^}]*z-index:\s*3/.test(css), 'pdfv-links 应叠在文本层（z-index 2）之上');
  assert.ok(/\.pdf-viewer\s+\.pdfv-links\s*\{[^}]*pointer-events:\s*none/.test(css));
  assert.ok(/\.pdf-viewer\s+\.pdfv-link\s*\{[^}]*pointer-events:\s*auto/.test(css));
  const app = fs.readFileSync(APP_JS, 'utf8');
  assert.ok(app.indexOf('onOpenUrl: openExternalUrl') >= 0, 'app.js 应把外链交给 openExternalUrl');
});

/* ---- 2. 页内链接 ---- */
check('页内链接：命名目标 / 显式目标 / 外链回调 / FitH / Fit / Enter', async function () {
  const h = harness();
  await h.settle();

  assert.strictEqual(h.inst.getPage(), 1);
  assert.strictEqual(zoomText(h), '133%', '初始应适应宽度 798/600 = 1.33');
  assert.strictEqual(h.doc.querySelectorAll('.pdfv-page').length, 3);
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
  assert.strictEqual(zoomed.length, 3, '缩放后链接层应重建');

  /* 2.1 命名目标 'chapter2' → 第 2 页 (top=700, left=40) */
  assert.strictEqual(h.fireClick(zoomed[0]), false, '内部链接点击应 preventDefault');
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 2);
  assert.strictEqual(h.doc.querySelector('.pdfv-page-input').value, '2');
  const expectTop2 = Math.round((pageH + MARGIN) + (PAGE_H - 700) * scale - 12);
  assert.ok(Math.abs(h.scroller.scrollTop - expectTop2) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectTop2);
  const expectLeft = Math.round(40 * scale - 12);
  assert.ok(Math.abs(h.scroller.scrollLeft - expectLeft) <= 1, 'scrollLeft=' + h.scroller.scrollLeft + ' 期望 ' + expectLeft);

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
  const expectTop3 = Math.round(2 * (pageH + MARGIN) + (PAGE_H - 500) * scale - 12);
  assert.ok(Math.abs(h.scroller.scrollTop - expectTop3) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectTop3);

  /* 2.4 第 2 页的 FitH 链接 → 回第 1 页，停在 top=600 处 */
  const fitH = pageEl(h, 2).querySelector('.pdfv-link');
  assert.ok(fitH, '第 2 页链接层应已渲染');
  assert.strictEqual(h.fireClick(fitH), false);
  await h.settle();
  assert.strictEqual(h.inst.getPage(), 1);
  const expectFitH = Math.round((PAGE_H - 600) * scale - 12);
  assert.ok(Math.abs(h.scroller.scrollTop - expectFitH) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectFitH);

  /* 2.5 第 3 页的 Fit 链接 → 第 1 页顶部 */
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
  assert.strictEqual(parseFloat(pageEl(h, 1).style.height), Math.ceil(PAGE_H * 1.53));

  /* 锚点：鼠标落在 (400, 300)，缩放后该点仍指向同一内容（允许 1px 取整） */
  const anchorY = 300;
  const anchorX = 400;
  const expectY = Math.round(anchorY * (1.53 / 1.33) - anchorY);
  const expectX = Math.round(anchorX * (1.53 / 1.33) - anchorX);
  assert.ok(Math.abs(h.scroller.scrollTop - expectY) <= 1, 'scrollTop=' + h.scroller.scrollTop + ' 期望 ' + expectY);
  assert.ok(Math.abs(h.scroller.scrollLeft - expectX) <= 1, 'scrollLeft=' + h.scroller.scrollLeft + ' 期望 ' + expectX);

  /* 3.3 上限 400% / 下限 25% */
  for (let i = 0; i < 40; i += 1) h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(zoomText(h), '400%');
  for (let i = 0; i < 80; i += 1) h.fireWheel(p1, { deltaY: 100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(zoomText(h), '25%');
  assert.strictEqual(windowSaw, 1, '整个（Ctrl+）滚轮过程中 window 监听都不应触发');

  /* 3.4 缩小后依然能回到可见的 133% */
  for (let i = 0; i < 20; i += 1) h.fireWheel(p1, { deltaY: -100, ctrlKey: true, clientX: 400, clientY: 300 });
  assert.strictEqual(zoomText(h), '400%');

  h.inst.destroy();
});

/* ---- 4. 销毁 ---- */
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
