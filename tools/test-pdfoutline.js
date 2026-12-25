#!/usr/bin/env node
/* PDF 书签大纲回归（纯 Node，不需要 jsdom）。
   覆盖：扁平书签 → 树、深度跳级挂载、bk 推导、active「最近已到达」、
        normalize 清洗、load 的 unavailable/error 退化、上下文接管与让位。
   用法：node tools/test-pdfoutline.js */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const cases = [];
let passed = 0;
/* 用例排队后按序执行：load 的两条是异步断言，必须等 Promise 落地再计数。 */
function ok(name, fn) { cases.push({ name: name, fn: fn }); }
function json(value) { return JSON.stringify(value); }

/* ---- 最小 DOM 替身：只满足大纲渲染与空态同步真正用到的接口 ---- */
function FakeEl(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    style: {},
    attrs: {},
    textContent: '',
    innerHTML: '',
    scrollTop: 0,
    parentNode: null,
    _classes: {},
    classList: {
      add: function (c) { el._classes[c] = true; },
      remove: function (c) { delete el._classes[c]; },
      contains: function (c) { return !!el._classes[c]; },
      toggle: function (c) { if (el._classes[c]) delete el._classes[c]; else el._classes[c] = true; }
    },
    setAttribute: function (k, v) { el.attrs[k] = String(v); },
    getAttribute: function (k) { return el.attrs[k] == null ? null : el.attrs[k]; },
    removeAttribute: function (k) { delete el.attrs[k]; },
    addEventListener: function () {},
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    closest: function () { return null; },
    getBoundingClientRect: function () { return { top: 0, bottom: 0, height: 0 }; }
  };
  return el;
}

const nav = FakeEl('nav');
nav.parentNode = { querySelector: function () { return null; } };
const emptyEl = FakeEl('div');
emptyEl.textContent = '当前文档没有标题';

/* ---- 在 vm 里加载两个前端模块（顺序与 index.html 一致） ---- */
const sandbox = { window: { SF: {} }, console: console, Promise: Promise, JSON: JSON };
vm.createContext(sandbox);
sandbox.window.SF.escapeHtml = function (s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
};
sandbox.window.SF.$$ = function () { return []; };
sandbox.window.SF.api = {};
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/outline.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/pdfoutline.js'), 'utf8'), sandbox);

const SF = sandbox.window.SF;
const PO = SF.pdfOutline;

console.log('PDF 书签大纲');

/* ---- 1. 扁平 → 树 ---- */
ok('扁平书签按 depth 建树，bk 按兄弟序号推导', function () {
  const tree = PO.buildTree([
    { title: 'Chapter 1', depth: 0, page: 1 },
    { title: 'Section 1.1', depth: 1, page: 2 },
    { title: 'Sub 1.1.1', depth: 2, page: 3 },
    { title: 'Chapter 2', depth: 0, page: 9 }
  ]);
  assert.strictEqual(tree.length, 2, '应有两个根节点');
  assert.strictEqual(tree[0].bk, '1');
  assert.strictEqual(tree[0].children.length, 1);
  assert.strictEqual(tree[0].children[0].bk, '1.1');
  assert.strictEqual(tree[0].children[0].children[0].bk, '1.1.1');
  assert.strictEqual(tree[1].bk, '2');
  assert.strictEqual(tree[1].children.length, 0);
  assert.strictEqual(PO.flatten(tree).length, 4);
  assert.strictEqual(PO.levelOf(tree[0].children[0]), 2, 'bookmark depth 1 → lvl2');
});

ok('深度跳级（父级缺失）挂到最近的更浅祖先，不丢节点', function () {
  const tree = PO.buildTree([
    { title: 'Top', depth: 0, page: 1 },
    { title: 'Jumped', depth: 3, page: 4 }
  ]);
  assert.strictEqual(tree.length, 1);
  assert.strictEqual(tree[0].children.length, 1);
  const jumped = tree[0].children[0];
  assert.strictEqual(jumped.depth, 3);
  assert.strictEqual(jumped.text, 'Jumped');
});

ok('空标题条目被丢弃，页码非法归零', function () {
  const tree = PO.buildTree([
    { title: '  ', depth: 0, page: 1 },
    { title: 'Real', depth: 0, page: 'x' }
  ]);
  assert.strictEqual(tree.length, 1);
  assert.strictEqual(tree[0].page, 0);
});

/* ---- 2. active：最近已到达 ---- */
ok('当前页取「页码 ≤ 当前页」的最后一条书签', function () {
  const tree = PO.buildTree([
    { title: 'A', depth: 0, page: 1 },
    { title: 'B', depth: 1, page: 5 },
    { title: 'C', depth: 1, page: 9 },
    { title: 'D', depth: 0, page: 20 }
  ]);
  const flat = PO.flatten(tree);
  assert.strictEqual(PO.activeForPage(flat, 1), 0);
  assert.strictEqual(PO.activeForPage(flat, 6), 1, '落在 B 之后、C 之前 → B');
  assert.strictEqual(PO.activeForPage(flat, 9), 2);
  assert.strictEqual(PO.activeForPage(flat, 100), 3);
  assert.strictEqual(PO.activeForPage(flat, 0), -1);
});

ok('页 0 书签不参与 active 计算，但仍在树上', function () {
  const tree = PO.buildTree([
    { title: 'NoPage', depth: 0, page: 0 },
    { title: 'Real', depth: 0, page: 3 }
  ]);
  const flat = PO.flatten(tree);
  assert.strictEqual(flat.length, 2);
  assert.strictEqual(PO.activeForPage(flat, 2), -1);
  assert.strictEqual(PO.activeForPage(flat, 3), 1);
});

/* ---- 3. normalize ---- */
ok('normalize 过滤空标题、裁剪深度、净化 bk', function () {
  const res = PO.normalize({
    pages: 518,
    items: [
      { title: '  Chapter   1  ', depth: 0, page: 1, bk: '1', dest: [0, { name: 'XYZ', left: 40, top: 700, zoom: 0 }] },
      { title: '', depth: 1, page: 2 },
      { title: 'Bad bk', depth: 99, page: '0', bk: 'x1.2y' }
    ]
  });
  assert.strictEqual(res.state, 'ok');
  assert.strictEqual(res.pages, 518);
  assert.strictEqual(res.items.length, 2);
  assert.strictEqual(res.items[0].title, 'Chapter 1');
  assert.strictEqual(res.items[1].depth, 32, '深度上限 32');
  assert.strictEqual(res.items[1].page, 0);
  assert.strictEqual(res.items[1].bk, '1.2');
  assert.deepStrictEqual(res.items[0].dest, [0, { name: 'XYZ', left: 40, top: 700, zoom: 0 }],
    '精确跳转目标 dest 应原样保留，供书签点击定位到页内坐标');
  const normalizedTree = PO.buildTree(res.items);
  assert.deepStrictEqual(normalizedTree[0].dest, res.items[0].dest,
    'buildTree 节点应携带 dest');
});

/* ---- 4. load 退化 ---- */
ok('后端命令缺失 → unavailable（不抛异常）', function () {
  const api = sandbox.window.SF.api;
  delete api.pdfOutline;
  return PO.load('C:/docs/a.pdf').then(function (res) {
    assert.strictEqual(res.state, 'unavailable');
    assert.strictEqual(res.items.length, 0);
  });
});

ok('查看器已解析 outline 时（无后端命令）就地取书签', function () {
  sandbox.window.SF.api.pdfOutline = undefined;
  const viewer = {
    getOutline: function () {
      return Promise.resolve([
        { title: 'Ch 1', depth: 0, page: 1 },
        { title: 'S 1.1', depth: 1, page: 4 }
      ]);
    }
  };
  return PO.load('C:/docs/a.pdf', viewer).then(function (res) {
    assert.strictEqual(res.state, 'ok');
    assert.strictEqual(res.items.length, 2);
    assert.strictEqual(res.items[1].page, 4);
    assert.strictEqual(res.items[1].depth, 1);
  });
});

ok('后端解析失败 → error 且带原因', function () {
  sandbox.window.SF.api.pdfOutline = function () { return Promise.reject(new Error('encrypted')); };sandbox.window.SF.api.pdfOutline = function () { return Promise.reject(new Error('encrypted')); };
  return PO.load('C:/docs/a.pdf').then(function (res) {
    assert.strictEqual(res.state, 'error');
    assert.ok(/encrypted/.test(res.error));
  });
});

/* ---- 5. 上下文接管与让位 ---- */
const ctx = PO.create({ nav: nav, emptyEl: emptyEl, onActivate: function () {} });

ok('setItems 渲染 data-bk 节点并接管面板属性', function () {
  ctx.setItems([
    { title: 'Chapter 1', depth: 0, page: 1, bk: '1' },
    { title: 'Section 1.1', depth: 1, page: 6, bk: '1.1' }
  ], { page: 1 });
  assert.strictEqual(nav.getAttribute('data-outline-ctx'), 'pdf');
  assert.ok(nav.innerHTML.indexOf('data-bk="1"') >= 0, '应输出 data-bk 身份属性');
  assert.ok(nav.innerHTML.indexOf('data-bk="1.1"') >= 0);
  assert.ok(nav.innerHTML.indexOf('outline-no') < 0, '书签不输出编号列');
  assert.strictEqual(emptyEl.style.display, 'none');
});

ok('setActivePage 点亮最近书签；页码往前退不误判', function () {
  ctx.setActivePage(7);
  assert.strictEqual(ctx.getActive(), '1.1');
  ctx.setActivePage(3);
  assert.strictEqual(ctx.getActive(), '1');
});

ok('空态文案：loading / 无书签 / 不可用', function () {
  ctx.loading();
  assert.strictEqual(emptyEl.textContent, '正在读取书签…');
  ctx.setItems([], null);
  assert.strictEqual(emptyEl.textContent, '此 PDF 没有书签');
  assert.strictEqual(emptyEl.style.display, 'block');
  ctx.fail('unavailable');
  assert.strictEqual(emptyEl.textContent, '书签解析未接入');
  assert.strictEqual(ctx.getState(), 'unavailable');
});

ok('detach 让位：移除上下文属性并还原 Markdown 空态文案', function () {
  ctx.detach();
  assert.strictEqual(nav.getAttribute('data-outline-ctx'), null);
  assert.strictEqual(emptyEl.textContent, '当前文档没有标题');
});

/* ---- 6. 超多书签窗口化渲染（大纲面板伸缩/拖动时的卡顿修复） ---- */
function FakeHost() {
  const host = {
    listeners: {},
    clientHeight: 400,
    scrollTop: 0,
    addEventListener: function (type, fn) {
      (host.listeners[type] = host.listeners[type] || []).push(fn);
    },
    querySelector: function () { return null; },
    getBoundingClientRect: function () { return { top: 0, bottom: 400, height: 400 }; }
  };
  return host;
}

ok('超多书签窗口化：只渲染视口附近的行，并用占位撑出滚动高度', function () {
  const host = FakeHost();
  const nav2 = FakeEl('nav');
  nav2.parentNode = host;
  nav2.getBoundingClientRect = function () { return { top: -host.scrollTop, bottom: -host.scrollTop + 96000, height: 96000 }; };
  const items = [];
  for (let i = 1; i <= 1000; i += 1) {
    items.push({ title: 'Bookmark ' + i, depth: 0, page: i, bk: String(i) });
  }
  const ctx2 = PO.create({ nav: nav2, emptyEl: null, onActivate: function () {} });
  ctx2.setItems(items, { page: 1 });
  assert.ok(nav2.classList.contains('toc-virtual'), '超阈值应进入窗口化模式');
  const anchors = (nav2.innerHTML.match(/<a class="lvl\d[^"]*" data-bk="/g) || []).length;
  assert.ok(anchors > 0 && anchors <= 60, '视口窗口内行数应受控，实际 ' + anchors);
  assert.ok(nav2.innerHTML.indexOf('toc-vpad') >= 0, '应有占位撑出完整滚动高度');
  assert.ok(nav2.innerHTML.indexOf('data-bk="1"') >= 0, '视口起点行应渲染');
  assert.ok(nav2.innerHTML.indexOf('data-bk="1000"') < 0, '视口外的行不应渲染');
});

ok('超多书签窗口化：setActivePage 自动把远端目标行滚入窗口并点亮', function () {
  const host = FakeHost();
  const nav2 = FakeEl('nav');
  nav2.parentNode = host;
  nav2.getBoundingClientRect = function () { return { top: -host.scrollTop, bottom: -host.scrollTop + 96000, height: 96000 }; };
  const items = [];
  for (let i = 1; i <= 1000; i += 1) {
    items.push({ title: 'Bookmark ' + i, depth: 0, page: i, bk: String(i) });
  }
  const ctx2 = PO.create({ nav: nav2, emptyEl: null, onActivate: function () {} });
  ctx2.setItems(items, { page: 1 });
  ctx2.setActivePage(900);
  assert.strictEqual(ctx2.getActive(), '900');
  assert.ok(host.scrollTop > 20000, '滚动容器应滚到目标书签附近，实际 ' + host.scrollTop);
  assert.ok(/<a class="lvl1 active" data-bk="900"/.test(nav2.innerHTML), '目标书签应处于窗口内且带 active');
  assert.ok(nav2.innerHTML.indexOf('data-bk="1"') < 0, '滚走后顶部行应被移出 DOM');
});

ok('超多书签窗口化：整树折叠/展开与跨折叠跳转一致', function () {
  const host = FakeHost();
  const nav2 = FakeEl('nav');
  nav2.parentNode = host;
  nav2.getBoundingClientRect = function () { return { top: -host.scrollTop, bottom: -host.scrollTop + 19200, height: 19200 }; };
  const items = [];
  for (let i = 1; i <= 300; i += 1) {
    items.push({ title: 'Chapter ' + i, depth: 0, page: i * 2 - 1, bk: String(i) });
    items.push({ title: 'Section ' + i + '.1', depth: 1, page: i * 2, bk: i + '.1' });
  }
  const ctx2 = PO.create({ nav: nav2, emptyEl: null, onActivate: function () {} });
  ctx2.setItems(items, { page: 1 });
  assert.ok(nav2.classList.contains('toc-virtual'));
  assert.ok(nav2.innerHTML.indexOf('data-bk="1.1"') >= 0, '默认展开时子项可见');
  ctx2.collapseAll();
  assert.ok(nav2.innerHTML.indexOf('data-bk="1.1"') < 0, '折叠后子项应从窗口移除');
  assert.ok(nav2.innerHTML.indexOf('data-bk="1"') >= 0, '父项应保留');
  assert.ok(nav2.innerHTML.indexOf('collapsed') >= 0, '父项应带 collapsed 状态');
  ctx2.setActivePage(42);
  assert.ok(/<a class="lvl2 active" data-bk="21\.1"/.test(nav2.innerHTML), '跳转到被折叠的子项应自动展开祖先并点亮');
  ctx2.expandAll();
  /* 此时滚动位置在书签 21 附近，窗口内应重新出现相邻子项。 */
  assert.ok(nav2.innerHTML.indexOf('data-bk="4.1"') >= 0, 'expandAll 后子项恢复到可见窗口');
});

/* ---- 收尾 ---- */
(async function run() {
  for (var i = 0; i < cases.length; i++) {
    await cases[i].fn();
    passed += 1;
    console.log('  \u2713 ' + cases[i].name);
  }
  console.log('\n全部通过：' + passed + ' 项');
})().catch(function (err) {
  console.error('\n失败：' + ((err && err.message) || err));
  process.exit(1);
});
