#!/usr/bin/env node
/* 划词高亮 × content-visibility 护栏（v1.31.1；v1.32.1 修“点一下就往下滚”）
 * 背景：v1.31.0 给 article 内 figure/table/pre/regmap/公式块加了 content-visibility:auto。
 * 这些块被跳过布局时只有 contain-intrinsic-size 的占位高度，选区跨越/靠近文末时浏览器按
 * 占位几何绘制选区高亮，出现“高亮框错位/越界”；块被强制渲染的瞬间还会滚动跳变。
 * v1.31.1 的修法（pointerdown 就挂 body.doc-selecting）本身引入了新问题：普通单击也会
 * 强制全量布局，且 CSS 里 contain-intrinsic-size:none 清掉记忆尺寸，于是每点一次页面
 * 就往下跳一段。v1.32.1 改为：
 *   1) 只有拖选（移动 > 4px）或键盘产生非空选区时才挂 .doc-selecting，单击不挂；
 *   2) 切换时以按下处元素为锚点做 rect 补偿，保持鼠标下内容不动；
 *   3) CSS 只转 content-visibility:visible，保留 contain-intrinsic-size 记忆尺寸。
 *
 * 用法（仓库根目录）：
 *   NODE_PATH=C:\Users\wymve\Desktop\tech-writer\.tools\node_modules node tools/test-selection-cv.js
 * 说明：jsdom 无 layout/paint，只证明接线与状态切换正确；高亮几何/滚动补偿必须 WebView2 真机复验。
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

test('app.js：普通单击不切 content-visibility，只有拖选/非空选区才挂起', function () {
  const body = fnBody(APP_SRC, 'function bindSelectionCv()');
  assert.ok(body.indexOf("addEventListener('selectionchange'") >= 0, '缺少 selectionchange');
  assert.ok(body.indexOf("addEventListener('pointerdown'") >= 0, '缺少 pointerdown 记录起点');
  assert.ok(body.indexOf("addEventListener('pointermove'") >= 0, '缺少 pointermove 拖选判定');
  assert.ok(body.indexOf('selectDrag = { x: event.clientX, y: event.clientY') >= 0, 'pointerdown 只记录起点');
  assert.ok(body.indexOf('drag.enabled = true') >= 0, 'pointermove 才标记拖选');
  assert.ok(body.indexOf('Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 4') >= 0,
    '缺少 4px 拖动阈值（单击不触发）');
  assert.ok(body.indexOf('setSelectionCv(true, drag.el)') >= 0, '拖选应带锚点挂起');
  assert.ok(body.indexOf('if (selectionInDoc())') >= 0, '缺少选区判定');
  /* 反例：pointerdown 监听器里不允许直接 setSelectionCv(true)（旧实现正是这样跳屏） */
  const down = body.slice(body.indexOf("addEventListener('pointerdown'"),
    body.indexOf("addEventListener('pointermove'"));
  assert.ok(down.indexOf('setSelectionCv(true)') < 0, 'pointerdown 不允许直接挂起全量布局');
  assert.ok(body.indexOf('selectCvTimer = window.setTimeout') >= 0, '缺少延迟恢复（避免双击/连选抖动）');
  assert.ok(body.indexOf("closest('a[href],button,input,textarea,select,option,[contenteditable=\"false\"]')") >= 0,
    '点击交互控件时不应触发全量布局');
});

test('app.js：切换时按锚点 rect 补偿，不是无脑写回 scrollTop', function () {
  const setBody = fnBody(APP_SRC, 'function setSelectionCv(on, anchor)');
  assert.ok(setBody.indexOf("classList.toggle('doc-selecting'") >= 0, '未切换 doc-selecting');
  assert.ok(setBody.indexOf('void doc.offsetHeight') >= 0, '未强制 reflow');
  assert.ok(setBody.indexOf('getBoundingClientRect') >= 0, '缺少锚点矩形测量');
  assert.ok(setBody.indexOf('anchorEl.getBoundingClientRect().top - rectBefore.top') >= 0,
    '缺少锚点位移计算（delta = after.top - before.top）');
  assert.ok(setBody.indexOf('docScrollToValue(root, Math.max(0, target))') >= 0, '未按补偿后的位置滚动');
  assert.ok(setBody.indexOf('selectCvAnchor') >= 0, '恢复时没有复用上次锚点');
  /* 关闭方向也要补偿：不能像旧实现那样 `if (!selectCvOn) return;` 提前返回 */
  const offEarly = /classList\.toggle\('doc-selecting', selectCvOn\);\s*if \(!selectCvOn\) return;/.test(setBody);
  assert.ok(!offEarly, '切回 auto 后提前 return 会导致反向跳屏');
});

test('doc-theme.css：doc-selecting 只转 visible，保留 contain-intrinsic-size 记忆尺寸', function () {
  /* 从选择器本体开始切（不能从 'body.doc-selecting' 开始：上面说明注释里也有这个词）。 */
  const at = CSS_SRC.indexOf('body.doc-selecting article#doc figure');
  assert.ok(at >= 0, '缺少 body.doc-selecting 规则');
  /* 去掉注释再断言：说明文字里会提到 contain-intrinsic-size（解释为什么不能清空）。 */
  const rule = CSS_SRC.slice(at, CSS_SRC.indexOf('/* 打印', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  ['figure', 'table:not(.regmap-fields)', 'pre', '.regmap', '.sf-math'].forEach(function (sel) {
    assert.ok(rule.indexOf(sel) >= 0, '缺少选择器 ' + sel);
  });
  assert.ok(/content-visibility:\s*visible/.test(rule), '未回退 content-visibility:visible');
  assert.ok(!/contain-intrinsic-size/.test(rule), '不允许清空 contain-intrinsic-size（会导致每次点击都跳）');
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
    const doc = win.document.getElementById('doc') || win.document.querySelector('article');
    const target = win.document.createElement('p');
    target.textContent = '单击测试段落';
    (doc || body).appendChild(target);

    function fire(type, init) {
      const event = new win.MouseEvent(type, Object.assign({ bubbles: true, cancelable: true }, init));
      target.dispatchEvent(event);
    }

    test('pointerdown 单击不挂 doc-selecting（不跳屏）', function () {
      api.set(false);
      fire('pointerdown', { button: 0, clientX: 10, clientY: 10, buttons: 1 });
      fire('pointerup', { button: 0, clientX: 10, clientY: 10, buttons: 0 });
      assert.strictEqual(api.active(), false, '普通单击不应挂起 content-visibility');
      assert.ok(!body.classList.contains('doc-selecting'), '单击后不应有 doc-selecting');
    });

    test('pointerdown + 移动超过阈值才挂 doc-selecting（拖选）', function () {
      api.set(false);
      fire('pointerdown', { button: 0, clientX: 10, clientY: 10, buttons: 1 });
      fire('pointermove', { button: 0, clientX: 24, clientY: 12, buttons: 1 });
      assert.strictEqual(api.active(), true, '拖选应挂起 content-visibility');
      assert.ok(body.classList.contains('doc-selecting'), '拖选后应有 doc-selecting');
      api.set(false);
    });

    test('set(true)/set(false) 幂等（不重复触发布局/补偿）', function () {
      api.set(true);
      assert.ok(body.classList.contains('doc-selecting'), '未加 doc-selecting');
      assert.strictEqual(api.active(), true);
      api.set(true);
      assert.strictEqual(api.active(), true);
      api.set(false);
      assert.ok(!body.classList.contains('doc-selecting'), '未移除 doc-selecting');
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
