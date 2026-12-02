#!/usr/bin/env node
/* PDF 标签查看器保活回归（纯 DOM，需 jsdom）。
   用法：node tools/test-viewer-persist.js */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body><div id="viewer-body"></div></body></html>', {
  runScripts: 'outside-only',
  url: 'https://local.test/'
});
const win = dom.window;
win.eval(fs.readFileSync(path.join(root, 'ui/js/viewer-persist.js'), 'utf8'));
const persist = win.SF.viewerPersist;
const doc = win.document;
const container = doc.getElementById('viewer-body');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.message ? err.message : err));
  }
}

function makeTab(name) {
  return { path: name };
}
function build(tab) {
  const layer = doc.createElement('div');
  const frame = doc.createElement('iframe');
  frame.className = 'pdf-frame';
  frame.dataset.file = tab.path;
  layer.appendChild(frame);
  tab.frame = frame;
  return layer;
}

const tabA = makeTab('a.pdf');
const tabB = makeTab('b.pdf');
let layerA = null;
let layerB = null;

test('首次显示创建查看器层并挂到容器', function () {
  layerA = persist.show(container, tabA, function () { return build(tabA); });
  assert.ok(layerA, '应返回查看器层');
  assert.strictEqual(layerA.parentNode, container);
  assert.equal(layerA.querySelectorAll('iframe').length, 1);
  assert.equal(tabA.viewerLayer, layerA);
  assert.ok(!layerA.classList.contains('hidden'));
});

test('切到另一个 PDF：旧层隐藏但 iframe 不销毁', function () {
  tabA.frame.__page = 5; /* 模拟内嵌阅读器内部状态 */
  layerB = persist.show(container, tabB, function () { return build(tabB); });
  assert.ok(layerA.classList.contains('hidden'), 'A 层应隐藏');
  assert.ok(!layerB.classList.contains('hidden'), 'B 层应显示');
  assert.ok(tabA.frame.isConnected, 'A 的 iframe 必须仍在 DOM 中');
  assert.equal(tabA.frame.__page, 5, 'A 的内部状态不应丢失');
});

test('切回原 PDF：复用同一层与同一 iframe，不重新创建', function () {
  const again = persist.show(container, tabA, function () {
    throw new Error('不应重新创建 A 的查看器');
  });
  assert.strictEqual(again, layerA, '应复用 A 的层');
  assert.strictEqual(again.querySelector('iframe'), tabA.frame, '应复用 A 的 iframe');
  assert.equal(tabA.frame.__page, 5);
  assert.ok(!again.classList.contains('hidden'));
  assert.ok(layerB.classList.contains('hidden'));
});

test('hideAll 只保留 PDF 层，图片/占位等一次性内容被移除', function () {
  const transient = doc.createElement('div');
  transient.className = 'image-stage';
  container.appendChild(transient);
  persist.hideAll(container);
  assert.ok(!transient.isConnected, '一次性内容应移除');
  assert.equal(container.querySelectorAll('.viewer-pdf-layer').length, 2, '两个 PDF 层都应保留');
  assert.ok(container.querySelectorAll('.viewer-pdf-layer.hidden').length === 2, 'PDF 层应全部隐藏');
});

test('关闭标签后移除查看器层并清空引用', function () {
  persist.drop(tabA);
  assert.ok(!layerA.isConnected, 'A 的层应移除');
  assert.equal(tabA.viewerLayer, null);
  const rebuilt = persist.show(container, tabA, function () { return build(tabA); });
  assert.notStrictEqual(rebuilt, layerA, '重新打开应创建新层');
  assert.equal(rebuilt.querySelector('iframe').dataset.file, 'a.pdf');
});

test('层被外部移出容器后，再次显示会重建而不是复用孤儿节点', function () {
  container.removeChild(layerB);
  const fresh = persist.show(container, tabB, function () { return build(tabB); });
  assert.notStrictEqual(fresh, layerB, '孤儿层不应复用');
  assert.strictEqual(fresh.parentNode, container);
});

test('接线：index.html 加载模块，app.js 使用保活/清理接口', function () {
  const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
  if (html.indexOf('js/viewer-persist.js') < 0) throw new Error('index.html 未加载 viewer-persist.js');
  ['SF.viewerPersist.show(viewerBody, tab', 'SF.viewerPersist.hideAll(viewerBody)', 'SF.viewerPersist.drop(tab)'].forEach(function (needle) {
    if (app.indexOf(needle) < 0) throw new Error('app.js 缺少 ' + needle);
  });
});

dom.window.close();
console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
