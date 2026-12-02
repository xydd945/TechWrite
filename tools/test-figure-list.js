#!/usr/bin/env node
/* 图表清单（图目录 / 表目录）回归（v1.21.0 D2：纯函数 + 面板动作 + 真实文档口径）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-figure-list.js

   纯函数来自真实模块 ui/js/markdown.js；UI 函数用「从 ui/js/app.js 抽出真实函数体、
   在 jsdom 全局装上再调用」的方式测，跑的是随应用发布的同一段代码。
   真实文档口径用 docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md：103 个 figure
   （99 个图片/时序/电路/表格带题注 + 4 个无题注表格），渲染后由 markdown.js 分配图号。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM(
  '<!doctype html><html><body><div id="doc"></div>' +
  '<div id="figures-panel" class="side-panel"><div id="fig-list" class="fig-list"></div>' +
  '<div id="figures-empty" class="tree-empty"></div></div></body></html>',
  { url: 'https://techwriter.test/doc', runScripts: 'outside-only' }
);
const window = dom.window;
const document = window.document;
window.__toasts = [];
window.SF = {
  $$: function (selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  }
};
function load(rel) {
  window.eval(fs.readFileSync(path.join(root, rel), 'utf8'));
}
load('ui/vendor/marked.min.js');
load('ui/vendor/turndown.js');
load('ui/vendor/turndown-plugin-gfm.js');
load('ui/js/core.js');
load('ui/js/links.js');
load('ui/js/markdown.js');
const md = window.SF.markdown;
/* core.js 会装上真实 SF.toast（写 DOM），测试统一替换成收集器。 */
window.SF.toast = function (message) { window.__toasts.push(String(message)); };
window.__toasts.length = 0;

/* app.js 的运行期全局量：视图模式与两个渲染容器。 */
window.view = 'wysiwyg';
window.doc = document.getElementById('doc');
window.preview = document.createElement('div');

const appSource = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'ui/css/app.css'), 'utf8');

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
function sameValue(actual, expected, message) {
  const normalized = JSON.parse(JSON.stringify(actual === undefined ? null : actual));
  if (message) assert.deepStrictEqual(normalized, expected, message);
  else assert.deepStrictEqual(normalized, expected);
}
function fnText(source, name) {
  const idx = source.indexOf('function ' + name + '(');
  assert.ok(idx >= 0, 'app.js 中找不到 function ' + name);
  const start = source.indexOf('{', idx);
  assert.ok(start > 0, name + ' 没有函数体');
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(idx, i + 1);
    }
  }
  throw new Error('未闭合的函数：' + name);
}
function installFn(name) {
  window.eval(fnText(appSource, name));
  assert.strictEqual(typeof window[name], 'function', '真实函数体装载失败：' + name);
  return window[name];
}
/* app.js 顶部的两个别名：var $ = SF.$; var $$ = SF.$$; */
window.$$ = window.SF.$$;
/* 四个 D2 函数互相引用，必须全部装好再调用（对应 app.js 里的函数声明提升）。 */
installFn('collectFigureListItems');
installFn('renderFigureListActions');
installFn('copyFigureList');
installFn('insertFigureList');

/* ---------------- 纯函数：figureListMarkdown（D2-A1 / D2-A2） ---------------- */

const FIXTURE = [
  { kind: 'figure', number: '1-1', title: '握手时序', label: 'fig:hs' },
  { kind: 'figure', number: '1-2', title: '', label: 'fig:data' },
  { kind: 'figure', number: '2-1', title: '时钟树', label: '' },
  { kind: 'table', number: '1-1', title: '时钟引脚', label: 'fig:clk-pins' },
  { kind: 'table', number: '1-2', title: '', label: '' }
];
const FIXTURE_EXPECTED = [
  '## 图表清单',
  '',
  '### 图',
  '',
  '- 图 1-1 握手时序（/ref{fig:hs}）',
  '- 图 1-2（无题注）（/ref{fig:data}）',
  '- 图 2-1 时钟树',
  '',
  '### 表',
  '',
  '- 表 1-1 时钟引脚（/ref{fig:clk-pins}）',
  '- 表 1-2（无题注）',
  ''
].join('\n');

test('D2-A1 figureListMarkdown 夹具输出逐字符一致（末尾恰好一个换行）', function () {
  const out = md.figureListMarkdown(FIXTURE);
  assert.strictEqual(out, FIXTURE_EXPECTED);
  assert.strictEqual(out.slice(-2), '）\n');
  assert.ok(out.indexOf('\n\n\n') < 0, '条目之间不应出现空行');
  assert.strictEqual(out.split('## 图表清单').length - 1, 1);
});

test('D2-A2 空分组整节省略；两者皆空返回空字符串', function () {
  const onlyTables = md.figureListMarkdown([{ kind: 'table', number: '1-1', title: '时钟引脚', label: '' }]);
  assert.ok(onlyTables.indexOf('### 图') < 0, '只有表时不得出现「### 图」');
  assert.strictEqual(onlyTables, '## 图表清单\n\n### 表\n\n- 表 1-1 时钟引脚\n');
  const onlyFigures = md.figureListMarkdown([{ kind: 'figure', number: '1-1', title: '时钟树', label: '' }]);
  assert.ok(onlyFigures.indexOf('### 表') < 0, '只有图时不得出现「### 表」');
  assert.strictEqual(onlyFigures, '## 图表清单\n\n### 图\n\n- 图 1-1 时钟树\n');
  assert.strictEqual(md.figureListMarkdown([]), '');
  assert.strictEqual(md.figureListMarkdown([]).length, 0);
  assert.strictEqual(md.figureListMarkdown(null), '');
});

test('D2 条目模板：正文顺序即输出顺序、kind 缺省按图、空白题注按无题注', function () {
  const out = md.figureListMarkdown([
    { number: '3-2', title: '  包的图形表示法  ', label: 'fig:pkt' },
    { kind: 'table', number: '3-1', title: '', label: '' }
  ]);
  assert.strictEqual(out,
    '## 图表清单\n\n### 图\n\n- 图 3-2 包的图形表示法（/ref{fig:pkt}）\n\n### 表\n\n- 表 3-1（无题注）\n');
});

/* ---------------- 真实文档口径（D2-A3 / D2-A4） ---------------- */

const realDoc = fs.readFileSync(path.join(root, 'docs/example/SpaceFibre-ECSS-E-ST-50-11C-中文版.md'), 'utf8');
window.doc.innerHTML = md.render(realDoc);
md.figureRefMap(window.doc);

test('D2-A4 真实文档 DOM：figure.sf-fig = 103（table 4 / 其余 99），编号由渲染期写入', function () {
  assert.strictEqual(window.doc.querySelectorAll('figure.sf-fig').length, 103);
  assert.strictEqual(window.doc.querySelectorAll('figure.sf-fig[data-fig-kind="table"]').length, 4);
  assert.strictEqual(window.doc.querySelectorAll('figure.sf-fig:not([data-fig-kind="table"])').length, 99);
  assert.strictEqual(window.doc.querySelectorAll('.sf-fig-number').length, 99);
  assert.strictEqual(window.doc.querySelectorAll('figcaption .sf-fig-number').length, 99);
});

test('D2-A4 collectFigureListItems（真实函数体）产出 103 条，编号取自 .sf-fig-number', function () {
  const collect = window.collectFigureListItems;
  const items = collect();
  assert.strictEqual(items.length, 103);
  assert.strictEqual(items.filter(function (item) { return item.kind === 'table'; }).length, 4);
  assert.strictEqual(items.filter(function (item) { return !item.title; }).length, 4);
  assert.strictEqual(items.filter(function (item) { return item.label; }).length, 0);
  const firstTable = items.filter(function (item) { return item.kind === 'table'; })[0];
  assert.strictEqual(firstTable.title, '', '无题注表格的 title 必须为空字符串');
  assert.strictEqual(firstTable.number, '', '无题注表格没有图号节点，number 必须为空字符串');
  /* 99 个有图号的条目形如 1-1；4 个无题注表格没有图号（渲染期不写 .sf-fig-number）。 */
  assert.strictEqual(items.filter(function (item) { return /^\d+-\d+$/.test(item.number); }).length, 99);
  assert.strictEqual(items.filter(function (item) { return item.number === ''; }).length, 4);
  /* 编号与正文完全一致：逐条对照 DOM 里的 .sf-fig-number 文本。 */
  const domNumbers = Array.prototype.map.call(
    window.doc.querySelectorAll('figure.sf-fig .sf-fig-number'),
    function (el) { return String(el.textContent || '').replace(/^\s*[图表]\s+/, '').trim(); }
  );
  const itemNumbers = items.filter(function (item) { return item.number; })
    .map(function (item) { return item.number; });
  sameValue(itemNumbers, domNumbers);
});

test('D2-A3 真实文档清单：99 条「- 图 」+ 4 条「- 表 」，0 处 /ref{，4 条无题注', function () {
  const collect = window.collectFigureListItems;
  const text = md.figureListMarkdown(collect());
  const lines = text.split('\n');
  assert.strictEqual(lines.filter(function (l) { return l.indexOf('- 图 ') === 0; }).length, 99);
  assert.strictEqual(lines.filter(function (l) { return l.indexOf('- 表 ') === 0; }).length, 4);
  assert.strictEqual(text.split('/ref{').length - 1, 0);
  assert.strictEqual(text.split('（无题注）').length - 1, 4);
  assert.strictEqual(text.indexOf('## 图表清单'), 0);
  assert.ok(text.indexOf('### 图') > 0 && text.indexOf('### 表') > text.indexOf('### 图'));
});

/* ---------------- 面板动作区（D2 交互） ---------------- */

test('D2 面板动作区：独立一行、两个按钮、计数写进 title、重复渲染不重复插行', function () {
  const render = installFn('renderFigureListActions');
  const items = window.collectFigureListItems();
  render(items);
  const panel = document.getElementById('figures-panel');
  const rows = panel.querySelectorAll('.figures-actions');
  assert.strictEqual(rows.length, 1, '动作区必须只有一行');
  assert.strictEqual(rows[0].parentNode, panel, '动作区应挂在图表面板内');
  assert.strictEqual(panel.lastElementChild, rows[0], '动作区应在既有列表之后（面板末位）');
  const buttons = rows[0].querySelectorAll('button');
  assert.strictEqual(buttons.length, 2);
  sameValue(Array.prototype.map.call(buttons, function (b) { return b.textContent; }), ['复制清单', '插入到文末']);
  assert.strictEqual(buttons[0].type, 'button', '必须是 real button（键盘可操作）');
  assert.strictEqual(buttons[0].disabled, false);
  assert.strictEqual(buttons[1].disabled, false);
  assert.strictEqual(buttons[0].title, '共 103 条图表');
  assert.strictEqual(rows[0].getAttribute('data-sf-fig-count'), '103');
  sameValue(Array.prototype.map.call(buttons, function (b) { return b.getAttribute('data-sf-action'); }),
    ['figures.copy-list', 'figures.insert-list']);
  /* 再渲染一次：复用同一行、按钮不翻倍（面板刷新很频繁）。 */
  render(items);
  assert.strictEqual(panel.querySelectorAll('.figures-actions').length, 1);
  assert.strictEqual(panel.querySelectorAll('.figures-actions button').length, 2);
});

test('D2 空文档：两个按钮 disabled 且提示「当前文档没有图表」', function () {
  const render = installFn('renderFigureListActions');
  const copy = window.copyFigureList;
  const insert = window.insertFigureList;
  const realDoc = window.doc;
  window.doc = document.createElement('div');
  render(window.collectFigureListItems());
  const buttons = document.querySelectorAll('.figures-actions button');
  assert.strictEqual([].filter.call(buttons, function (b) { return b.disabled; }).length, 2);
  assert.strictEqual(buttons[0].title, '当前文档没有图表');
  /* 无图表时动作不落盘：复制/插入都只提示。 */
  let copied = null;
  let inserted = null;
  window.copyText = function (text) { copied = text; };
  window.insertMarkdownAtEnd = function (block) { inserted = block; };
  window.__toasts.length = 0;
  copy();
  insert();
  assert.strictEqual(copied, null);
  assert.strictEqual(inserted, null);
  sameValue(window.__toasts, ['当前文档没有图表', '当前文档没有图表']);
  window.doc = realDoc;
});

test('D2 源码视图：两个按钮 disabled，title 提示切到渲染视图（不提供第二套编号）', function () {
  const render = installFn('renderFigureListActions');
  window.view = 'source';
  render(window.collectFigureListItems());
  const buttons = document.querySelectorAll('.figures-actions button');
  assert.strictEqual([].filter.call(buttons, function (b) { return b.disabled; }).length, 2);
  assert.strictEqual(buttons[0].title, '切到渲染视图后生成图表清单');
  assert.strictEqual(buttons[1].title, '切到渲染视图后生成图表清单');
  /* 源码视图下 collectFigureListItems 返回空数组（没有渲染 DOM，就没有图号）。 */
  sameValue(window.collectFigureListItems(), []);
  window.view = 'wysiwyg';
  window.preview.innerHTML = md.render(realDoc);
  md.figureRefMap(window.preview);
  window.view = 'split';
  assert.strictEqual(window.collectFigureListItems().length, 103, '并排视图应取 #preview 的渲染结果');
  window.view = 'wysiwyg';
});

test('D2 复制清单：走 copyText 且提示条数；插入走 insertMarkdownAtEnd（含一条撤销记录）', function () {
  const copy = installFn('copyFigureList');
  const insert = installFn('insertFigureList');
  let copied = null;
  let copiedMessage = '';
  let inserted = null;
  window.copyText = function (text, message) { copied = text; copiedMessage = message; };
  window.insertMarkdownAtEnd = function (block) { inserted = block; };
  window.__toasts.length = 0;

  copy();
  const expected = md.figureListMarkdown(window.collectFigureListItems());
  assert.strictEqual(copied, expected);
  assert.strictEqual(copiedMessage, '已复制图表清单（103 条）');

  insert();
  assert.strictEqual(inserted, expected, '插入内容必须与复制内容完全一致');
  assert.strictEqual(inserted.indexOf('## 图表清单\n\n'), 0);
  assert.strictEqual(inserted.slice(-1), '\n');
  sameValue(window.__toasts, ['已插入图表清单（103 条）']);
});

/* ---------------- 静态断言：接线、样式作用域、零回归（D2-A5 / A6 / A7） ---------------- */

test('D2-A5 静态：五个标识齐全、renderFiguresPanel 内恰好调用一次、复用既有出口', function () {
  ['figures-actions', '复制清单', '插入到文末', 'figures.copy-list', 'figures.insert-list']
    .forEach(function (key) {
      assert.ok(appSource.indexOf(key) >= 0, 'app.js 缺少标识：' + key);
    });
  const panelBody = fnText(appSource, 'renderFiguresPanel');
  assert.strictEqual((panelBody.match(/renderFigureListActions\(/g) || []).length, 1,
    'renderFiguresPanel 内应恰好调用一次 renderFigureListActions');
  const copyBody = fnText(appSource, 'copyFigureList');
  const insertBody = fnText(appSource, 'insertFigureList');
  assert.strictEqual((copyBody.match(/copyText\(/g) || []).length, 1);
  assert.strictEqual((insertBody.match(/insertMarkdownAtEnd\(/g) || []).length, 1);
  assert.ok((copyBody + insertBody).indexOf('navigator.clipboard') < 0, '不得自写剪贴板分支');
  assert.ok((copyBody + insertBody).indexOf('figureListMarkdown(') > 0, '必须走 figureListMarkdown');
  assert.ok(!/on(click|change|input)\s*=/.test(copyBody + insertBody + panelBody), '不得使用内联事件处理器');
  /* 右键菜单「图表面板」分组同组新增两项（id 写死）。 */
  const ctxBody = fnText(appSource, 'ctxFigureGroups');
  assert.ok(ctxBody.indexOf("id: 'figures.copy-list'") > 0);
  assert.ok(ctxBody.indexOf("id: 'figures.insert-list'") > 0);
  assert.ok(ctxBody.indexOf('复制清单') > 0 && ctxBody.indexOf('插入到文末') > 0);
  assert.ok(ctxBody.indexOf('插入题注…') > 0 && ctxBody.indexOf('刷新图表列表') > 0, '既有项必须保留');
});

test('D2-A6 静态：不复算编号（app.js 无 chapterKey），源码视图禁用与提示文案存在', function () {
  assert.strictEqual((appSource.match(/chapterKey/g) || []).length, 0, 'app.js 不得出现第二套图号算法');
  const collectBody = fnText(appSource, 'collectFigureListItems');
  assert.ok(collectBody.indexOf(".sf-fig-number") > 0, '编号必须从渲染 DOM 读取');
  assert.ok(collectBody.indexOf('data-sf-fig-label') > 0, '标签必须从渲染 DOM 读取');
  const renderBody = fnText(appSource, 'renderFigureListActions');
  assert.ok(renderBody.indexOf('disabled') > 0);
  assert.ok(renderBody.indexOf('切到渲染视图后生成图表清单') > 0);
  assert.ok(renderBody.indexOf('当前文档没有图表') > 0);
  assert.ok(renderBody.indexOf('button.type = ') > 0, '按钮必须是 type=button');
});

test('D2-A7 样式作用域：新增规则选择器全部以 .figures-actions 开头，未改 .fig-tabs', function () {
  const ruleLines = cssSource.split(/\r?\n/).filter(function (line) {
    return line.indexOf('.figures-actions') >= 0;
  });
  assert.ok(ruleLines.length >= 4, '缺少 .figures-actions 规则');
  ruleLines.forEach(function (line) {
    const selector = line.split('{')[0].trim();
    assert.ok(selector.indexOf('.figures-actions') === 0,
      '选择器必须以 .figures-actions 开头：' + selector);
  });
  assert.strictEqual((cssSource.match(/\.fig-tabs\{/g) || []).length, 1, '.fig-tabs 既有规则不得变动');
  assert.strictEqual((cssSource.match(/\.fig-item-actions button\{/g) || []).length, 1);
  assert.ok(cssSource.indexOf('--paper-2') > 0 && cssSource.indexOf('--accent-bg') > 0,
    '颜色必须走主题变量（三套主题共用）');
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
