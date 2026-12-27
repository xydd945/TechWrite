#!/usr/bin/env node
/* 划词/点击不得改变布局（v1.32.3）
 * 现象：点击或拖选正文时，表格/图片位置上下移动一段，松开后恢复。
 * 原因：selection 期间临时把 content-visibility 切 visible，占位高度→真实高度，元素在文档流里位移；
 *       scrollTop 锚点补偿只能稳住视口，稳不住元素绝对位置。
 * 新契约：选择过程完全不碰 content-visibility / 不写滚动；离屏降载保持原样。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'doc-theme.css'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (err) { failed += 1; console.error('  FAIL ' + name + '\n       ' + err.message); }
}

test('app.js：不再有 selection 期切换 content-visibility 的任何代码', function () {
  assert.ok(APP.indexOf('doc-selecting') < 0, 'app.js 仍引用 doc-selecting');
  assert.ok(APP.indexOf('setSelectionCv') < 0, 'app.js 仍有 setSelectionCv');
  assert.ok(APP.indexOf('selectionCv:') < 0, 'app.js 仍暴露 selectionCv 动作');
});

test('app.js：不再有 pointerdown/move 驱动的选择布局切换', function () {
  assert.ok(APP.indexOf('selectCvOn') < 0, '仍有 selectCvOn 状态');
});

test('doc-theme.css：无 doc-selecting 规则，离屏降载保留', function () {
  assert.ok(CSS.indexOf('doc-selecting') < 0, 'CSS 仍有 doc-selecting');
  assert.ok(/content-visibility:\s*auto/.test(CSS), '缺少 content-visibility:auto');
  assert.ok(/contain-intrinsic-size:\s*auto/.test(CSS), '缺少 contain-intrinsic-size 记忆尺寸');
});

test('sash 固定编辑器视口，保留文档、选区和滚动容器', function () {
  const begin=APP.slice(APP.indexOf('function beginSashFreeze('),APP.indexOf('function endSashFreeze('));
  const end=APP.slice(APP.indexOf('function endSashFreeze('),APP.indexOf("document.addEventListener('sf:sash-drag-start', beginSashFreeze)"));
  assert.match(begin,/\.dock-host-editor > \.dock-pane-body/);
  assert.match(begin,/pane\.getBoundingClientRect/);
  for(const size of ['width','height']){
    assert.ok(begin.includes('pane.style.'+size+'=rect.'+size));
    assert.ok(end.includes('pane.style.'+size+'='+size));
  }
  assert.doesNotMatch(begin,/hidden|\.remove\(|innerHTML/);
  assert.doesNotMatch(CSS,/sash-dragging article \*/);
});

(async function main() {
  const boot = require('./lib-ui-boot');
  const app = boot({ dock: true });
  const win = app.window;
  const ready = await app.waitFor(function () { return !!win.document.getElementById('doc'); }, 8000);
  test('启动后正文存在，点击/拖选不改变 body 类与滚动位置', function () {
    assert.ok(ready, '正文未在 8s 内就绪');
    const doc = win.document.getElementById('doc');
    const body = win.document.body;
    const before = body.className;
    function fire(type, x) {
      const ev = new win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 20, button: 0, buttons: 1 });
      doc.dispatchEvent(ev);
    }
    fire('pointerdown', 10);
    fire('pointermove', 60);
    fire('mouseup', 60);
    assert.strictEqual(body.className, before, '点击/拖选改变了 body 类（会触发布局切换）');
    assert.strictEqual(win.scrollY || 0, 0, '选择过程不应写滚动位置');
  });
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})().catch(function (err) {
  console.error('运行失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
