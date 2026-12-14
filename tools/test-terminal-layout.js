#!/usr/bin/env node
/* 终端布局 / 滚动条 / VS Code 式重排回归（静态断言 + jsdom 行为断言）：
 *   - 超宽行按新列宽折行（代码不关折行）、scrollback 不丢、不访问 xterm 私有字段；
 *   - resize / 拖拽面板后：贴底保持贴底（最后一行贴可视区底部）、用户上翻则保持视口并夹回合法范围；
 *   - Ctrl+滚轮字号缩放（9–22）后按新字宽重算列数，实例高度对齐 rows×cellHeight，切标签重新 fit。
 * 运行：NODE_PATH=<repo>/.tools/node_modules node tools/test-terminal-layout.js
 * 说明：jsdom 无布局引擎，动态用例用「假 xterm 公共 API + 注入的字体/容器度量」跑真实
 *       ui/js/terminal.js；真机（WebView2）像素级折行效果仍需目视，见任务回报的剩余风险。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const terminal = read('ui/js/terminal.js');
const appCss = read('ui/css/app.css');
const indexHtml = read('ui/index.html');

let passed = 0;
let failed = 0;
let skipped = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + ((err && err.message) || String(err)));
  }
}

async function atest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + ((err && err.message) || String(err)));
  }
}

function functionBody(name) {
  const start = terminal.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '未找到函数 ' + name);
  const next = terminal.indexOf('\n  function ', start + 10);
  return terminal.slice(start, next > 0 ? next : terminal.length);
}

/* ------------------------------ 既有断言 ------------------------------ */

test('拖动分隔条 / 面板标签期间不排 fit，松手后补一次（WebView2 黑屏回归）', function () {
  assert.ok(/function layoutDragging\(\)/.test(terminal), '缺 layoutDragging 判定');
  assert.ok(/sash-dragging/.test(terminal) && /dock-dragging/.test(terminal), '拖动类名未覆盖');
  assert.ok(/if \(layoutDragging\(\)\) \{ state\.fitPending = true; return; \}/.test(terminal),
    'scheduleFit 未在拖动中短路（会每帧 fit，触发合成器崩溃）');
  assert.ok(/addEventListener\('pointerup'/.test(terminal), '缺 pointerup 兜底补 fit');
  assert.ok(/sf:sash-drag-end/.test(terminal), '缺松手后的 sash 补 fit');
});

test('resize 后按原位置同步滚动条（贴底保持贴底，否则回到原行）', function () {
  const body = functionBody('fitEntry');
  assert.ok(/buf\.viewportY\s*>=\s*buf\.baseY/.test(body), '未判断是否贴底');
  assert.ok(/scrollToBottom\(\)/.test(body), '贴底时未重新 scrollToBottom');
  assert.ok(/scrollToLine\(keepY\)/.test(body), '非贴底时未回到原 viewportY');
  assert.ok(/refresh\(0, rows - 1\)/.test(body), 'resize 后未 refresh 可视区');
  assert.ok(body.indexOf('resize(') < body.indexOf('scrollToBottom') &&
    body.indexOf('resize(') < body.indexOf('scrollToLine'), '同步必须在 resize 之后');
});

test('标签切换（从 display:none 变可见）会触发重排', function () {
  const body = functionBody('activate');
  assert.ok(/scheduleFit\(\)/.test(body), 'activate 未调度 fit');
});

test('停靠视图禁用外层滚动，避免出现第二条滚动条', function () {
  assert.ok(/\.dock-root \.dv-split-view-container \.dv-view-container > \.dv-view\{overflow:hidden\}/.test(appCss),
    '缺少 .dv-view overflow:hidden');
});

test('终端滚轮回滚不冒泡到停靠视图', function () {
  assert.ok(/#terminal-panel \.terminal-instance \.xterm-viewport\{overscroll-behavior:contain\}/.test(appCss),
    '缺少 xterm viewport overscroll-behavior:contain');
});

test('终端字号缩放范围 9–22 且可持久化', function () {
  assert.ok(/FONT_MIN\s*=\s*9,\s*FONT_MAX\s*=\s*22/.test(terminal), '字号范围不是 9–22');
  assert.ok(/localStorage\.setItem\(FONT_KEY/.test(terminal), '字号未持久化');
  assert.ok(/xterm\/xterm\.css/.test(indexHtml), 'index.html 未引用 xterm.css');
});

/* ---------------------------- 新增静态断言 ---------------------------- */

test('字符单元按条目当前字号/行高测量（缩放后列数才能跟着变）', function () {
  const cell = functionBody('measureCell');
  assert.ok(/function measureCell\(host, fontSize, lineHeight\)/.test(cell),
    'measureCell 未接收字号/行高（仍会按固定 13px 量字宽）');
  assert.ok(/probe\.style\.fontSize\s*=\s*size\s*\+/.test(cell), '探针字号未取传入值');
  assert.ok(/probe\.style\.lineHeight\s*=\s*\(\s*size\s*\*\s*line\s*\)\s*\+/.test(cell), '探针行高未按 字号×lineHeight');
  const fit = functionBody('fitEntry');
  assert.ok(/options\.fontSize/.test(fit), 'fitEntry 未读取条目的实际字号');
  assert.ok(/measureCell\(host,\s*font/.test(fit), 'fitEntry 未把条目字号传给 measureCell');
});

test('量不到布局时直接跳过：不把 pty 改小、不重置用户视口', function () {
  const fit = functionBody('fitEntry');
  assert.ok(/width\s*<=\s*0\s*\|\|\s*height\s*<=\s*0/.test(fit), '缺少「无布局则跳过」判断');
  assert.ok(fit.indexOf('width <= 0 || height <= 0') < fit.indexOf('resize('), '跳过必须发生在 resize 之前');
});

test('实例高度对齐 rows×cellHeight（避免 viewport 高于缓冲导致滚动条/光标错位）', function () {
  const align = functionBody('alignViewportHeight');
  assert.ok(/Math\.round\(rows \* cell\.height\)/.test(align), '高度不是 rows×cellHeight');
  assert.ok(/entry\.el\.style\.height\s*=\s*css/.test(align), '未设置实例高度');
  assert.ok(/target > availH/.test(align), '未限制「只缩不放」');
  const fit = functionBody('fitEntry');
  assert.ok(/alignViewportHeight\(entry, rows, cell, availH\)/.test(fit), 'fitEntry 未调用高度对齐');
  assert.ok(fit.indexOf('alignViewportHeight(') < fit.indexOf('resize('),
    '高度对齐必须在 resize 之前（否则 xterm 先按旧高度算一帧滚动条）');
});

test('终端容器内边距从计算样式读取（不再硬编码 12/8）', function () {
  const pad = functionBody('hostPadding');
  assert.ok(/getComputedStyle\(host\)/.test(pad), '未读取容器计算样式');
  assert.ok(/paddingTop/.test(pad) && /paddingLeft/.test(pad), '未读取四边 padding');
  const fit = functionBody('fitEntry');
  assert.ok(/availW\s*=\s*width\s*-\s*pad\.left\s*-\s*pad\.right/.test(fit), '可用宽度未减去容器 padding');
  assert.ok(/availH\s*=\s*height\s*-\s*pad\.top\s*-\s*pad\.bottom/.test(fit), '可用高度未减去容器 padding');
  assert.ok(!/width\s*-\s*12\b/.test(fit), '仍在硬编码 12px 横向内边距');
  assert.ok(!/height\s*-\s*8\b/.test(fit), '仍在硬编码 8px 纵向内边距');
});

test('折行恒开且 scrollback 不丢（resize/缩字只重排，不重建实例）', function () {
  assert.ok(!/\bwrap\s*:/.test(terminal), 'terminal.js 设置了 wrap 选项（本 vendor 版 xterm 无此开关，也不应关闭折行）');
  assert.ok(/scrollback:\s*5000/.test(functionBody('createTermView')), 'createTermView 未保留 scrollback:5000');
  const fit = functionBody('fitEntry');
  assert.ok(!/scrollback/.test(fit), 'fitEntry 不应改动 scrollback');
  assert.ok(!/new window\.Terminal|\.dispose\(/.test(fit), 'fitEntry 不应重建/销毁实例');
});

test('字号缩放只改 options.fontSize 后再重排（顺序与实例复用）', function () {
  const body = functionBody('setTermFont');
  assert.ok(/item\.term\.options\.fontSize\s*=\s*n/.test(body), '未通过公共 options.fontSize 缩放');
  assert.ok(body.indexOf('options.fontSize') < body.indexOf('scheduleFit()'),
    '必须先改字号再重排（否则按旧字号算列数）');
  assert.ok(!/new window\.Terminal|\.dispose\(/.test(body), '字号缩放不应重建实例（会丢 scrollback）');
  assert.ok(/Math\.max\(FONT_MIN, Math\.min\(FONT_MAX/.test(body), '未夹在 9–22');
});

test('只使用 xterm 公共 API，不访问私有字段', function () {
  assert.strictEqual(terminal.indexOf('_core'), -1, '出现 _core 私有字段访问');
});

test('主路径使用官方 FitAddon / Unicode11 / WebGL（无插件时才走兜底）', function () {
  const create = functionBody('createTermView');
  assert.ok(/new window\.FitAddon\.FitAddon\(\)/.test(create), '未加载官方 FitAddon');
  assert.ok(/entry\.term\.loadAddon\(entry\.fit\)/.test(create), 'FitAddon 未挂到终端');
  assert.ok(/new window\.Unicode11Addon\.Unicode11Addon\(\)/.test(create), '未加载 Unicode11Addon');
  assert.ok(/rebuildWebgl\(entry\)/.test(create), 'createTermView 未初始化 WebGL');
  assert.ok(/new window\.WebglAddon\.WebglAddon\(\)/.test(functionBody('rebuildWebgl')), '未加载 WebglAddon');
  const fit = functionBody('fitEntry');
  assert.ok(/entry\.fit\.fit\(\)/.test(fit), 'fitEntry 主路径未调用 FitAddon.fit');
  assert.ok(/addon-fit\.js/.test(indexHtml) && /addon-unicode11\.js/.test(indexHtml) &&
    /addon-webgl\.js/.test(indexHtml), 'index.html 未按顺序引入三个官方插件');
});

/* ---------------------------- jsdom 行为断言 ---------------------------- */

let JSDOM = null;
try { JSDOM = require('jsdom').JSDOM; } catch (err) { JSDOM = null; }

const mockTerms = [];

/* 只实现 terminal.js 用到的 xterm 公共 API；buffer.active 用可改的 viewportY/baseY 模拟重排。 */
class MockTerminal {
  constructor(options) {
    this.options = Object.assign({}, options || {});
    this.cols = this.options.cols || 80;
    this.rows = this.options.rows || 24;
    this.buffer = { active: { viewportY: 0, baseY: 0 } };
    this.calls = { resize: [], scrollToBottom: 0, scrollToLine: [], refresh: 0, write: [] };
    this.element = null;
    this._resizeHandlers = [];
    this._dataHandlers = [];
    this._afterResize = null;
    mockTerms.push(this);
  }
  open(el) { this.element = el; el.classList.add('xterm'); }
  write(data) { this.calls.write.push(data); }
  onData(handler) { this._dataHandlers.push(handler); return { dispose() {} }; }
  onResize(handler) { this._resizeHandlers.push(handler); return { dispose() {} }; }
  resize(cols, rows) {
    this.calls.resize.push([cols, rows]);
    this.cols = cols;
    this.rows = rows;
    if (this._afterResize) {
      const hook = this._afterResize;
      this._afterResize = null;
      hook();
    }
    this._resizeHandlers.forEach((handler) => handler({ cols: cols, rows: rows }));
  }
  scrollToBottom() {
    this.calls.scrollToBottom += 1;
    this.buffer.active.viewportY = this.buffer.active.baseY;
  }
  scrollToLine(line) {
    this.calls.scrollToLine.push(line);
    this.buffer.active.viewportY = line;
  }
  refresh() { this.calls.refresh += 1; }
  focus() {}
  dispose() { this.disposed = true; }
}

async function runDynamic(makeDom) {
  const dom = makeDom(read('ui/index.html'));
  const win = dom.window;
  const doc = win.document;

  /* jsdom 没有排版：给测量探针一套确定的字体度量（等宽 0.6em/字，行高 = 字号×lineHeight）。 */
  win.Element.prototype.getBoundingClientRect = function () {
    const size = parseFloat(this.style && this.style.fontSize) || 0;
    const line = parseFloat(this.style && this.style.lineHeight) || 0;
    if (this.tagName === 'SPAN' && size > 0) {
      return { width: size * 0.6 * 10, height: line || size * 1.2, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 };
    }
    return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 };
  };

  win.SF = {
    escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    },
    toast() {},
    api: {
      async localTermOpen(cols, rows) {
        return { termId: 'lt' + (mockTerms.length + 1), pid: 100 + mockTerms.length, cols: cols, rows: rows };
      },
      async localTermWrite() { return {}; },
      async localTermResize() { return {}; },
      async localTermClose() { return {}; },
      async remoteTermOpen() { return { termId: 'rt1' }; },
      async remoteTermWrite() { return {}; },
      async remoteTermResize() { return {}; },
      async remoteTermClose() { return {}; }
    }
  };
  win.Terminal = MockTerminal;
  win.eval(terminal);
  doc.dispatchEvent(new win.Event('DOMContentLoaded'));
  await flush();

  const host = doc.getElementById('terminal-body');
  const panel = doc.getElementById('terminal-panel');
  assert.ok(host, 'index.html 缺少 #terminal-body');
  assert.ok(panel, 'index.html 缺少 #terminal-panel');
  /* 与 ui/css/app.css 的 .terminal-body{padding:4px 6px} 一致；jsdom 不会加载外部样式表。 */
  host.style.padding = '4px 6px';

  const HOST_W = 812;   /* clientWidth（含 padding 12 → 内容 800） */
  const HOST_H = 408;   /* clientHeight（含 padding 8 → 内容 400） */
  function setHostSize(width, height) {
    Object.defineProperty(host, 'clientWidth', { configurable: true, get() { return width; } });
    Object.defineProperty(host, 'clientHeight', { configurable: true, get() { return height; } });
  }
  function fireWheel(target, deltaY) {
    let event;
    try {
      event = new win.WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: deltaY });
    } catch (err) {
      event = new win.Event('wheel', { bubbles: true, cancelable: true });
      event.ctrlKey = true;
      event.deltaY = deltaY;
    }
    target.dispatchEvent(event);
    return event;
  }
  async function fitNow() {
    win.dispatchEvent(new win.Event('resize'));
    await flush();
    await sleep(90);
  }
  setHostSize(HOST_W, HOST_H);

  await win.SF.terminal.openLocal('powershell');
  await flush();
  const term1 = mockTerms[0];
  assert.ok(term1, '未创建第一个终端实例');

  await atest('D1 首次 fit 按容器宽度算列：列数填满但不能超宽（不会横向裁切）', function () {
    const first = term1.calls.resize[0];
    assert.ok(first, '首次 fit 未调用 resize');
    const cellW = 13 * 0.6;   /* 与注入的探针度量一致（fontSize 13） */
    const cellH = 13 * 1.2;
    const cols = first[0];
    const rows = first[1];
    assert.ok(cols * cellW <= HOST_W, '列宽总和超出容器（会横向裁切/横向滚动）：' + cols + '×' + cellW);
    assert.ok(HOST_W - cols * cellW < 12 + cellW, '列数没有填满容器宽度（剩余超过一格）：cols=' + cols);
    assert.ok(rows * cellH <= HOST_H, '行高总和超出容器：' + rows + '×' + cellH);
    assert.ok(HOST_H - rows * cellH < 8 + cellH, '行数没有填满容器高度（剩余超过一行）：rows=' + rows);
    assert.ok(term1.calls.scrollToBottom >= 1, '首屏（贴底）未 scrollToBottom');
    assert.strictEqual(term1.calls.scrollToLine.length, 0, '首屏不应 scrollToLine');
  });

  await atest('D2 内容超出且贴底：fit 后最后一行贴可视区底部（scrollToBottom，不跳行）', async function () {
    term1.buffer.active = { viewportY: 40, baseY: 40 };
    const bottomBefore = term1.calls.scrollToBottom;
    const lineBefore = term1.calls.scrollToLine.length;
    await fitNow();
    assert.ok(term1.calls.scrollToBottom > bottomBefore, '贴底时 fit 未重新 scrollToBottom（会留下底部空白）');
    assert.strictEqual(term1.calls.scrollToLine.length, lineBefore, '贴底时不应 scrollToLine');
    assert.strictEqual(term1.buffer.active.viewportY, term1.buffer.active.baseY, '贴底后 viewportY 未回到 baseY');
  });

  await atest('D3 用户主动上翻：保持视口；折行后缓冲变短则夹到新 baseY', async function () {
    term1.buffer.active = { viewportY: 10, baseY: 40 };
    await fitNow();
    assert.strictEqual(term1.calls.scrollToLine[term1.calls.scrollToLine.length - 1], 10,
      '上翻状态未保持原 viewportY');

    term1.buffer.active = { viewportY: 30, baseY: 40 };
    term1._afterResize = function () { term1.buffer.active.baseY = 20; };
    await fitNow();
    assert.strictEqual(term1.calls.scrollToLine[term1.calls.scrollToLine.length - 1], 20,
      '折行后 viewportY 超出 baseY 时未夹回合法范围');
  });

  await atest('D4 Ctrl+滚轮放大字号：字号、列数/行数、实例高度同步重算且仍贴底', async function () {
    term1.buffer.active = { viewportY: 40, baseY: 40 };
    const before = term1.calls.resize[term1.calls.resize.length - 1];
    const bottomBefore = term1.calls.scrollToBottom;
    fireWheel(panel, -1);
    assert.strictEqual(term1.options.fontSize, 14, 'Ctrl+滚轮未放大字号');
    assert.strictEqual(win.localStorage.getItem('sf-desk-term-font'), '14', '字号未持久化');
    await flush();
    await sleep(90);
    const after = term1.calls.resize[term1.calls.resize.length - 1];
    assert.ok(after[0] < before[0], '字号变大后列数未减少（仍按旧字宽排布）：' + before[0] + ' → ' + after[0]);
    assert.ok(after[1] < before[1], '字号变大后行数未减少：' + before[1] + ' → ' + after[1]);
    assert.ok(term1.calls.scrollToBottom > bottomBefore, '字号放大后未保持贴底');
    const instance = doc.querySelectorAll('.terminal-instance')[0];
    const cellH = 14 * 1.2;
    assert.strictEqual(instance.style.height, Math.round(term1.rows * cellH) + 'px',
      '实例高度未对齐 rows×cellHeight（viewport 会高于缓冲内容）');
  });

  await atest('D5 切标签重新 fit：两个实例都被重新排布', async function () {
    await win.SF.terminal.openLocal('cmd');
    await flush();
    const term2 = mockTerms[1];
    assert.ok(term2, '未创建第二个终端实例');
    const r1 = term1.calls.refresh;
    const r2 = term2.calls.refresh;
    const rs1 = term1.calls.resize.length;
    const rs2 = term2.calls.resize.length;
    const tab = doc.querySelector('.terminal-tab[data-uid="term-1"]');
    assert.ok(tab, '未渲染第一个终端标签');
    tab.click();
    await flush();
    await sleep(90);
    assert.ok(term1.calls.refresh > r1, '切回原标签后未重排（refresh）');
    assert.ok(term2.calls.refresh > r2, '隐藏的标签页未重排（切回时会用旧行列数）');
    assert.ok(term1.calls.resize.length > rs1, '切回原标签后未 resize');
    assert.ok(term2.calls.resize.length > rs2, '隐藏标签页未 resize');
  });

  await atest('D7 量不到布局（面板隐藏）时不 resize、不重置视口', async function () {
    setHostSize(0, 0);
    term1.buffer.active = { viewportY: 12, baseY: 40 };
    const rs1 = term1.calls.resize.length;
    const rs2 = mockTerms[1].calls.resize.length;
    await fitNow();
    assert.strictEqual(term1.calls.resize.length, rs1, '无布局时仍 resize（会把 pty 改成 80×24）');
    assert.strictEqual(mockTerms[1].calls.resize.length, rs2, '无布局时仍 resize 第二个实例');
    assert.strictEqual(term1.buffer.active.viewportY, 12, '无布局时重置了用户视口');
    setHostSize(HOST_W, HOST_H);
    await fitNow();
  });

  await atest('D6 字号缩放范围夹在 9–22（连续缩放不越界）', async function () {
    for (let i = 0; i < 30; i += 1) fireWheel(panel, -1);
    assert.strictEqual(term1.options.fontSize, 22, '放大未夹在 22');
    for (let i = 0; i < 40; i += 1) fireWheel(panel, 1);
    assert.strictEqual(term1.options.fontSize, 9, '缩小未夹在 9');
    assert.strictEqual(win.localStorage.getItem('sf-desk-term-font'), '9', '字号未持久化（缩小）');
    await sleep(90);
    const instance = doc.querySelectorAll('.terminal-instance')[0];
    assert.strictEqual(instance.style.height, Math.round(term1.rows * (9 * 1.2)) + 'px',
      '缩到最小字号后实例高度未按新行高对齐');
    /* 收尾：恢复到默认字号，避免影响后续用例/人工排查。 */
    for (let i = 0; i < 4; i += 1) fireWheel(panel, -1);
    await sleep(90);
  });
}

function flush(times) {
  const n = times || 6;
  let p = Promise.resolve();
  for (let i = 0; i < n; i += 1) p = p.then(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return p;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

(async function main() {
  if (!JSDOM) {
    skipped += 1;
    console.log('  skip jsdom 未安装（设 NODE_PATH 指向 .tools/node_modules 后运行动态用例）');
  } else {
    await runDynamic((html) => new JSDOM(html, { runScripts: 'outside-only', url: 'https://local.test/' }));
  }
  console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed + (skipped ? ' SKIP=' + skipped : ''));
  process.exit(failed ? 1 : 0);
})();
