#!/usr/bin/env node
/* 面板拖拽热路径性能回归（SpaceFibre 337KB / 99 图 / 141 表场景）。
 *
 * 覆盖：
 *   A. 静态接线：app.js 的 resize 降载调度（sash-dragging / window-resizing 期间只置
 *      dirty、结束或 120ms 空闲后一次收尾）、ResizeObserver 回调不再逐帧跑重活、
 *      滚动条/滚动 chrome 的 rAF 合并与忙时护栏；dock.js 的拖拽态标记与结束广播。
 *   B. 行为（jsdom + lib-ui-boot 真实启动 ui/）：用注入的假 rAF / 假计时器 + 假收尾函数
 *      计数验证「合帧只跑一次 / 忙时不跑 / 结束恰好一次 / 空闲兜底会重挂」；
 *      再对真实 app 实例断言 sash 拖拽与窗口拉伸两条链路的结束收尾次数。
 *
 * 用法（仓库根目录）：
 *   NODE_PATH=C:\Users\wymve\Desktop\dig-writer\.tools\node_modules node tools/test-resize-perf.js
 *
 * 说明：jsdom 没有真实 layout/paint，本测试只证明调度逻辑与接线正确，不能证明真机 60fps；
 * sash 手感、滚动条位置、sticky 标题、跳转偏移必须在 WebView2 真机复验。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'app.js'), 'utf8');
const DOCK_SRC = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'), 'utf8');

let passed = 0;
let failed = 0;
const queue = [];

function test(name, fn) {
  queue.push({ name, fn });
}

/* 取函数体：从 signature 后的第一个 { 起配平括号（只用于单层小函数，够用且直观）。 */
function fnBody(src, signature) {
  const at = src.indexOf(signature);
  assert.ok(at >= 0, '源码里找不到 ' + signature);
  const open = src.indexOf('{', at + signature.length);
  assert.ok(open >= 0, signature + ' 后没有函数体');
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src.charAt(i);
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  throw new Error('函数体未闭合：' + signature);
}

/* ============================ A. 静态接线 ============================ */
console.log('\n[静态] app.js / dock.js 拖拽热路径接线');

test('app.js 提供 createResizeDeferrer 调度器', function () {
  assert.ok(/function createResizeDeferrer\(options\)/.test(APP_SRC), '未找到 createResizeDeferrer');
  assert.ok(/request: request/.test(fnBody(APP_SRC, 'function createResizeDeferrer(options)')), '缺少 request()');
});

test('ResizeObserver 回调只置 dirty，不再逐帧跑重活', function () {
  const m = APP_SRC.match(/var layoutObserver = new ResizeObserver\(function \(\) \{([\s\S]*?)\}\);/);
  assert.ok(m, '未找到 layoutObserver');
  const body = m[1];
  assert.ok(body.indexOf('resizeDeferrer.request()') >= 0, 'layoutObserver 未调用 resizeDeferrer.request()');
  ['syncJumpOffset(', 'updateStickyHead(', 'outline.updateActive(', 'invalidateStickyPositions(', 'scheduleEditorScrollbar('].forEach(function (bad) {
    assert.ok(body.indexOf(bad) < 0, 'layoutObserver 仍在逐帧调用 ' + bad);
  });
});

test('scheduleEditorScrollbar 忙时不测量（护栏在 syncEditorScrollbar 之前）', function () {
  const body = fnBody(APP_SRC, 'function scheduleEditorScrollbar()');
  assert.ok(/if \(resizeBusy\(\)\) \{ resizeDeferrer\.request\(\); return; \}/.test(body),
    '缺少 resizeBusy 护栏');
  assert.ok(body.indexOf('resizeBusy()') < body.indexOf('syncEditorScrollbar()'),
    '护栏必须在 syncEditorScrollbar() 之前');
  assert.ok(/requestAnimationFrame/.test(body), '滚动条测量必须是 rAF 节流');
});

test('scheduleChromeUpdate（滚动 chrome）忙时不更新', function () {
  const body = fnBody(APP_SRC, 'function scheduleChromeUpdate()');
  assert.ok(body.indexOf('resizeBusy()') >= 0, '缺少 resizeBusy 护栏');
  assert.ok(body.indexOf('resizeBusy()') < body.indexOf('outline.updateActive()'),
    '护栏必须在 outline.updateActive() 之前');
});

test('dock.js 的 sf:sash-drag-end 被 app.js 接到一次收尾上', function () {
  assert.ok(/document\.addEventListener\('sf:sash-drag-end', function \(\) \{\s*resizeDeferrer\.request\(\);/.test(APP_SRC),
    'app.js 未监听 sf:sash-drag-end');
});

test('窗口连续拉伸：打 window-resizing 标记、120ms 空闲后移除并收尾', function () {
  const body = fnBody(APP_SRC, 'function noteWindowResize()');
  assert.ok(/classList\.add\('window-resizing'\)/.test(body), '未添加 window-resizing');
  assert.ok(/classList\.remove\('window-resizing'\)/.test(body), '未移除 window-resizing');
  assert.ok(/resizeDeferrer\.request\(\)/.test(body), '空闲后未请求收尾');
  assert.ok(/120\)/.test(body), '空闲阈值应为 120ms');
});

test('resize 收尾只走一次全量（syncJumpOffset/updateStickyHead/outline.updateActive/滚动条）', function () {
  const body = fnBody(APP_SRC, 'function runResizeCatchUp()');
  ['invalidateStickyPositions()', 'updateStickyHead()', 'outline.updateActive()', 'syncJumpOffset()', 'scheduleEditorScrollbar()'].forEach(function (need) {
    assert.ok(body.indexOf(need) >= 0, '收尾缺少 ' + need);
  });
  assert.ok(/resizeCatchUps \+= 1/.test(body), '收尾未计数（测试钩子）');
});

test('SF.appActions.resizePerf 暴露工厂与收尾计数', function () {
  assert.ok(/resizePerf: \{/.test(APP_SRC), '未导出 resizePerf');
  assert.ok(/createDeferrer: createResizeDeferrer/.test(APP_SRC), '未暴露 createDeferrer');
  assert.ok(/stats: function \(\) \{ return \{ catchUps: resizeCatchUps/.test(APP_SRC), '未暴露 stats');
});

test('dock.js：开始加 body.sash-dragging 并广播 start，结束移除并广播 end', function () {
  const begin = fnBody(DOCK_SRC, 'function beginSashDrag(event)');
  assert.ok(/classList\.add\('sash-dragging'\)/.test(begin), 'beginSashDrag 未加 sash-dragging');
  assert.ok(begin.indexOf("dispatchSashEvent('sf:sash-drag-start')") > begin.indexOf("classList.add('sash-dragging')"),
    'start 事件应在标记之后广播');
  const end = fnBody(DOCK_SRC, 'function endSashDrag()');
  assert.ok(/classList\.remove\('sash-dragging'\)/.test(end), 'endSashDrag 未移除 sash-dragging');
  assert.ok(end.indexOf("dispatchSashEvent('sf:sash-drag-end')") > end.indexOf("classList.remove('sash-dragging')"),
    'end 事件应在移除标记之后广播');
});

test('dock.js：8s 兜底恢复路径同样走 endSashDrag（标记与事件不会残留）', function () {
  const begin = fnBody(DOCK_SRC, 'function beginSashDrag(event)');
  const timeout = fnBody(DOCK_SRC, 'function armSashTimeout()');
  assert.ok(begin.includes('armSashTimeout()') && /pointermove', armSashTimeout/.test(DOCK_SRC), '按下及连续拖动必须刷新兜底时间');
  assert.ok(/endSashDrag\(\)/.test(timeout) && timeout.includes('8000'), '兜底定时器未调用 endSashDrag');
});

/* ============================ B. 行为（真实 ui/ + jsdom） ============================ */
let app = null;
async function getApp() {
  if (app) return app;
  console.log('\n[行为] deferrer：拖拽中不跑重活 / 结束恰好一次 / rAF 合并');
  app = boot({ dock: true });
  const win = app.window;
  const ok = await app.waitFor(function () {
    return win.SF && win.SF.appActions && win.SF.appActions.resizePerf && win.SF.dock && win.SF.dock.isActive();
  }, 20000);
  assert.ok(ok, '应用启动超时（SF.appActions.resizePerf / dock 未就绪）');
  await app.sleep(300);
  return app;
}

/* 假环境：手动驱动 rAF 与 setTimeout，便于精确断言「跑了几次」。 */
function fakeEnv() {
  const frames = [];
  const timers = [];
  let seq = 0;
  return {
    frames: frames,
    timers: timers,
    requestFrame: function (fn) { frames.push(fn); return frames.length; },
    setTimeout: function (fn, ms) { seq += 1; timers.push({ id: seq, fn: fn, ms: ms, cleared: false }); return seq; },
    clearTimeout: function (id) {
      const hit = timers.filter(function (t) { return t.id === id; })[0];
      if (hit) hit.cleared = true;
    },
    runFrame: function () { frames.splice(0).forEach(function (fn) { fn(); }); },
    runTimers: function () {
      const due = timers.filter(function (t) { return !t.cleared; });
      timers.length = 0;
      due.forEach(function (t) { t.fn(); });
    },
    pendingTimers: function () { return timers.filter(function (t) { return !t.cleared; }).length; }
  };
}

test('rAF 合并：同一帧多次 request 只跑一次收尾', async function () {
  const rp = (await getApp()).window.SF.appActions.resizePerf;
  const env = fakeEnv();
  let runs = 0;
  const d = rp.createDeferrer({
    isBusy: function () { return false; },
    run: function () { runs += 1; },
    requestFrame: env.requestFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    idleMs: 20
  });
  d.request(); d.request(); d.request();
  assert.strictEqual(env.frames.length, 1, '3 次 request 应只排 1 个 rAF');
  env.runFrame();
  assert.strictEqual(runs, 1, '一帧应只跑一次收尾');
  assert.strictEqual(d.isDirty(), false);
  assert.strictEqual(d.pending(), false);
});

test('拖拽中：rAF 触发也不跑，只挂 120ms 空闲兜底', async function () {
  const rp = (await getApp()).window.SF.appActions.resizePerf;
  const env = fakeEnv();
  let busy = true;
  let runs = 0;
  const d = rp.createDeferrer({
    isBusy: function () { return busy; },
    run: function () { runs += 1; },
    requestFrame: env.requestFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    idleMs: 120
  });
  d.request();
  env.runFrame();
  assert.strictEqual(runs, 0, '拖拽中不应跑收尾');
  assert.strictEqual(env.pendingTimers(), 1, '应挂 1 个空闲兜底计时器');
  d.request(); env.runFrame();
  assert.strictEqual(env.pendingTimers(), 1, '空闲兜底只挂一个，不重复');
  busy = false;
  d.flushNow();                       /* 模拟 sf:sash-drag-end */
  assert.strictEqual(runs, 1, '结束后应恰好一次收尾');
  env.runTimers();                    /* 兜底计时器应已被清掉 */
  assert.strictEqual(runs, 1, '收尾后不应再有第二次');
});

test('事件早到（仍在拖拽）时 flushNow 继续 defer，解除后一帧收尾', async function () {
  const rp = (await getApp()).window.SF.appActions.resizePerf;
  const env = fakeEnv();
  let busy = true;
  let runs = 0;
  const d = rp.createDeferrer({
    isBusy: function () { return busy; },
    run: function () { runs += 1; },
    requestFrame: env.requestFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout
  });
  d.request(); env.runFrame();
  d.flushNow();
  assert.strictEqual(runs, 0, '仍忙时不应跑收尾');
  busy = false;
  env.runFrame();
  assert.strictEqual(runs, 1, '解除拖拽后一帧内收尾一次');
});

test('空闲兜底在仍忙时会重挂，直到解除后收尾一次', async function () {
  const rp = (await getApp()).window.SF.appActions.resizePerf;
  const env = fakeEnv();
  let busy = true;
  let runs = 0;
  const d = rp.createDeferrer({
    isBusy: function () { return busy; },
    run: function () { runs += 1; },
    requestFrame: env.requestFrame,
    setTimeout: env.setTimeout,
    clearTimeout: env.clearTimeout,
    idleMs: 120
  });
  d.request(); env.runFrame();
  assert.strictEqual(runs, 0);
  env.runTimers();                    /* 仍忙 → 重挂 */
  assert.strictEqual(runs, 0);
  assert.strictEqual(env.pendingTimers(), 1, '应重新挂上兜底计时器');
  busy = false;
  env.runTimers();
  assert.strictEqual(runs, 1, '解除后兜底收尾一次');
});

test('isBusy 跟随 body.sash-dragging / body.window-resizing', async function () {
  const win = (await getApp()).window;
  const rp = win.SF.appActions.resizePerf;
  const body = win.document.body;
  body.classList.remove('sash-dragging');
  body.classList.remove('window-resizing');
  assert.strictEqual(rp.isBusy(), false, '初始不应为忙');
  body.classList.add('sash-dragging');
  assert.strictEqual(rp.isBusy(), true, 'sash-dragging 应视为忙');
  body.classList.remove('sash-dragging');
  body.classList.add('window-resizing');
  assert.strictEqual(rp.isBusy(), true, 'window-resizing 应视为忙');
  body.classList.remove('window-resizing');
});

test('真实 dock sash：按下打标记，拖拽中尺寸变化不跑收尾，松手后恰好一次', async function () {
  const a = await getApp();
  const win = a.window;
  const doc = win.document;
  const rp = win.SF.appActions.resizePerf;
  const sash = doc.querySelector('.dv-sash');
  if (!sash) {
    console.log('       [skip] 当前 jsdom 布局没有 .dv-sash（该断言只在有停靠分隔条时生效）');
    return;
  }
  await a.sleep(300);
  const before = rp.stats().catchUps;
  sash.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  assert.ok(doc.body.classList.contains('sash-dragging'), '按下 sash 后应加 body.sash-dragging');
  /* 拖拽期间的尺寸变化（真实环境来自 ResizeObserver；jsdom 里用 resize 事件等价触发） */
  win.dispatchEvent(new win.Event('resize'));
  await a.sleep(60);
  assert.strictEqual(rp.stats().catchUps - before, 0, '拖拽中不应执行收尾重活');
  win.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));
  assert.ok(!doc.body.classList.contains('sash-dragging'), '松手后应移除 body.sash-dragging');
  await a.sleep(300);
  assert.strictEqual(rp.stats().catchUps - before, 1, '松手后应恰好一次收尾（含窗口拉伸兜底合入）');
  assert.ok(!doc.body.classList.contains('window-resizing'), '窗口标记应已清除');
});

test('窗口连续拉伸：拉伸中不跑收尾，120ms 空闲后标记移除并恰好一次', async function () {
  const a = await getApp();
  const win = a.window;
  const doc = win.document;
  const rp = win.SF.appActions.resizePerf;
  await a.sleep(300);
  const before = rp.stats().catchUps;
  win.dispatchEvent(new win.Event('resize'));
  win.dispatchEvent(new win.Event('resize'));
  await a.sleep(40);
  assert.ok(doc.body.classList.contains('window-resizing'), '连续拉伸中应打 window-resizing');
  assert.strictEqual(rp.stats().catchUps - before, 0, '拉伸中不应执行收尾');
  await a.sleep(350);
  assert.ok(!doc.body.classList.contains('window-resizing'), '空闲后应移除 window-resizing');
  assert.strictEqual(rp.stats().catchUps - before, 1, '拉伸结束应恰好一次收尾');
});

(async function main() {
  for (const item of queue) {
    try {
      await item.fn();
      passed += 1;
      console.log('  ok   ' + item.name);
    } catch (err) {
      failed += 1;
      console.error('  FAIL ' + item.name);
      console.error('       ' + (err && err.message ? err.message : String(err)));
    }
  }
  if (app) {
    if (Array.isArray(app.errors) && app.errors.length) {
      console.log('       [note] jsdom 报告 ' + app.errors.length + ' 条运行期消息（首条：' + app.errors[0] + '）');
    }
    try { app.window.close(); } catch (err) { /* ignore */ }
  }
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
})();
