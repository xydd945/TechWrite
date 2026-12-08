#!/usr/bin/env node
/* 划词高亮 × content-visibility 护栏（v1.31.1）
 * 背景：v1.31.0 给 article 内 figure/table/pre/regmap/公式块加了 content-visibility:auto。
 * 这些块被跳过布局时只有 contain-intrinsic-size 的占位高度，选区跨越/靠近文末时浏览器按占位几何
 * 绘制选区高亮，出现“高亮框错位/越界”；块被强制渲染的瞬间还会滚动跳变。
 * 修复：正文出现非空选区时给 body 加 .doc-selecting（CSS 临时 visible），清空后恢复；
 * 加类瞬间写回滚动位置避免跳动。
 *
 * 用法（仓库根目录）：
 *   NODE_PATH=C:\Users\wymve\Desktop\tech-writer\.tools\node_modules node tools/test-selection-cv.js
 * 说明：jsdom 无 layout/paint，只证明接线与状态切换正确；高亮几何必须 WebView2 真机复验。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'app.js'), 'utf8');
const CSS_SRC = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'doc-theme.css'), 'utf8');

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
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}

function fnBody(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return '';
  let i = src.indexOf('{', at);
  let depth = 0;
  for (let j = i; j < src.length; j += 1) {
    if (src[j] === '{') depth += 1;
    else if (src[j] === '}') {
      depth -= 1;
      if (!depth) return src.slice(i, j + 1);
    }
  }
  return src.slice(i);
}

/* ------------------------------ 静态 ------------------------------ */
test('app.js：bindUI 调用 bindSelectionCv（只注册一次）', function () {
  assert.ok(/function bindSelectionCv\(\)/.test(APP_SRC), '缺少 bindSelectionCv');
  assert.ok(/bindEditorScrollbar\(\);\s*\n\s*bindSelectionCv\(\);/.test(APP_SRC), 'bindUI 未在 bindEditorScrollbar 后调用');
  assert.ok(/if \(bindSelectionCv\.bound\) return;/.test(APP_SRC), '缺少只注册一次守卫');
});

test('app.js：选区进入/离开正文时切换 body.doc-selecting', function () {
  const body = fnBody(APP_SRC, 'function bindSelectionCv()');
  assert.ok(body.indexOf("addEventListener('selectionchange'") >= 0, '缺少 selectionchange');
  assert.ok(body.indexOf("addEventListener('pointerdown'") >= 0, '缺少 pointerdown 预挂起');
  assert.ok(body.indexOf('if (selectionInDoc())') >= 0, '缺少选区判定');
  assert.ok(body.indexOf('setSelectionCv(true)') >= 0, '未挂起');
  assert.ok(body.indexOf('selectCvTimer = window.setTimeout') >= 0, '缺少延迟恢复（避免双击/连选抖动）');
  assert.ok(body.indexOf("closest('a[href],button,input,textarea,select,option,[contenteditable=\"false\"]')") >= 0,
    '点击交互控件时不应触发全量布局');
  const setBody = fnBody(APP_SRC, 'function setSelectionCv(on)');
  assert.ok(setBody.indexOf("classList.toggle('doc-selecting'") >= 0, '未切换 doc-selecting');
  assert.ok(setBody.indexOf('void doc.offsetHeight') >= 0, '未强制 reflow');
  assert.ok(setBody.indexOf('docScrollToValue(root, before)') >= 0, '未写回滚动位置');
});

test('doc-theme.css：doc-selecting 下所有离屏块回退 visible', function () {
  const at = CSS_SRC.indexOf('body.doc-selecting');
  assert.ok(at >= 0, '缺少 body.doc-selecting 规则');
  const rule = CSS_SRC.slice(at, CSS_SRC.indexOf('/* 打印', at));
  ['figure', 'table:not(.regmap-fields)', 'pre', '.regmap', '.sf-math'].forEach(function (sel) {
    assert.ok(rule.indexOf(sel) >= 0, '缺少选择器 ' + sel);
  });
  assert.ok(/content-visibility:\s*visible/.test(rule), '未回退 content-visibility:visible');
  assert.ok(/contain-intrinsic-size:\s*none/.test(rule), '未清空占位尺寸');
});

/* ------------------------------ 行为（真实 ui/ + jsdom） ------------------------------ */
(async function main() {
  const app = boot({ dock: true });
  const win = app.window;
  const ready = await app.waitFor(function () {
    return win.SF && win.SF.appActions && win.SF.appActions.selectionCv;
  }, 8000);
  test('启动后 SF.appActions.selectionCv 可用', function () {
    assert.ok(ready, 'selectionCv 未在 8s 内就绪');
  });

  if (ready) {
    const api = win.SF.appActions.selectionCv;
    const body = win.document.body;

    test('set(true) → body.doc-selecting + active()', function () {
      api.set(true);
      assert.ok(body.classList.contains('doc-selecting'), '未加 doc-selecting');
      assert.strictEqual(api.active(), true);
    });

    test('set(false) → 移除 doc-selecting + active()', function () {
      api.set(false);
      assert.ok(!body.classList.contains('doc-selecting'), '未移除 doc-selecting');
      assert.strictEqual(api.active(), false);
    });

    test('重复 set 幂等（不重复触发滚动恢复）', function () {
      api.set(true);
      api.set(true);
      assert.strictEqual(api.active(), true);
      api.set(false);
      api.set(false);
      assert.strictEqual(api.active(), false);
    });
  }

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
  win.close ? win.close() : null;
})().catch(function (err) {
  console.error('测试异常：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
