#!/usr/bin/env node
/* 表格 ⇄ CSV / TSV 回归（v1.21.0 D1：RFC 4180 序列化 + 剪贴板入口接线）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-csv-table.js

   纯函数来自真实模块 ui/js/markdown.js（不重写逻辑）；UI 函数用
   「从 ui/js/app.js 抽出真实函数体、在 jsdom 全局装上再调用」的方式测，
   因此断言跑的是随应用发布的同一段代码，而不是测试里另写一份。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body><div id="doc"></div></body></html>', {
  url: 'https://techwriter.test/doc',
  runScripts: 'outside-only'
});
const window = dom.window;
const document = window.document;
window.__toasts = [];
window.SF = {
  $$: function (selector, scope) {
    return Array.prototype.slice.call((scope || document).querySelectorAll(selector));
  },
  toast: function (message) { window.__toasts.push(String(message)); }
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
/* jsdom 里的 core.js 会装上真实 SF.toast（写 DOM），测试统一替换成收集器。 */
window.SF.toast = function (message) { window.__toasts.push(String(message)); };
window.__toasts.length = 0;

const md = window.SF.markdown;
const appSource = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');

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

/* 从源文件里取出一整个函数声明（按花括号配平），用于在 jsdom 里装上真实函数体。 */
function fnText(source, name) {
  const head = 'function ' + name + '(';
  const idx = source.indexOf(head);
  assert.ok(idx >= 0, 'app.js 中找不到 ' + head);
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
/* jsdom 与 Node 属于不同 realm，数组/对象原型不同；先 JSON 归一化再做严格比较。 */
function sameValue(actual, expected, message) {
  const normalized = JSON.parse(JSON.stringify(actual === undefined ? null : actual));
  if (message) assert.deepStrictEqual(normalized, expected, message);
  else assert.deepStrictEqual(normalized, expected);
}
function installFn(name) {
  window.eval(fnText(appSource, name));
  assert.strictEqual(typeof window[name], 'function', '真实函数体装载失败：' + name);
  return window[name];
}

/* ---------------- 纯函数：tableToCsv（D1-A1 / D1-A2） ---------------- */

test('D1-A1 tableToCsv 基础：逗号分隔 + 每个 CRLF 行尾（逐字符）', function () {
  const csv = md.tableToCsv([['信号', '方向'], ['ref_clk', '输入']]);
  assert.strictEqual(csv, '信号,方向\r\nref_clk,输入\r\n');
});

test('D1-A2 tableToCsv 转义：逗号/双引号/换行同时命中（逐字符）', function () {
  const csv = md.tableToCsv([['a,b', 'c"d'], ['e\nf', 'g']]);
  assert.strictEqual(csv, '"a,b","c""d"\r\n"e\nf",g\r\n');
});

test('D1 tableToCsv 边角：空单元格、仅回车、纯引号', function () {
  assert.strictEqual(md.tableToCsv([['', '']]), ',\r\n');
  assert.strictEqual(md.tableToCsv([['a\rb']]), '"a\rb"\r\n');
  assert.strictEqual(md.tableToCsv([['""']]), '""""""\r\n');
  assert.strictEqual(md.tableToCsv([]), '');
});

/* ---------------- 纯函数：csvToTable（D1-A3 / A4 / A5） ---------------- */

test('D1-A3 往返：tableToCsv → csvToTable 深度相等', function () {
  const cases = [
    [[',', '"'], ['\n', 'x']],
    [['信号', '方向', '电平'], ['ref_clk', '输入', '1.8V']],
    [['a"b', 'c,d'], ['e\nf', '']]
  ];
  cases.forEach(function (rows) {
    const parsed = md.csvToTable(md.tableToCsv(rows));
    assert.strictEqual(parsed.ok, true, '往返失败：' + JSON.stringify(parsed));
    sameValue(parsed.rows, rows);
  });
  /* 口径说明：单元格内的 CRLF 统一归一化成 LF（读取时先做行尾归一），再次序列化仍是带引号字段。 */
  const crlf = md.csvToTable(md.tableToCsv([['e\r\nf']]));
  sameValue(crlf.rows, [['e\nf']]);
  assert.strictEqual(md.tableToCsv(crlf.rows), '"e\nf"\r\n');
});

test('D1-A4 TSV：首行含 TAB 且无逗号按 TAB；列数不一致报错含行号列数', function () {
  sameValue(md.csvToTable('a\tb\r\n1\t2'), { ok: true, rows: [['a', 'b'], ['1', '2']] });
  sameValue(md.csvToTable('a,b\r\n1'), {
    ok: false,
    error: '列数不一致：第 2 行 1 列，首行 2 列'
  });
  /* options.delimiter 可强制指定（首行同时含 TAB 与逗号时按逗号也正确）。 */
  sameValue(md.csvToTable('a;b\r\n1;2', { delimiter: ';' }), {
    ok: true, rows: [['a', 'b'], ['1', '2']]
  });
  sameValue(md.csvToTable('a,b\tc'), { ok: true, rows: [['a', 'b\tc']] });
});

test('D1-A5 未闭合引号与空输入：错误文案逐字符', function () {
  sameValue(md.csvToTable('a,"b'), { ok: false, error: '第 1 行引号未闭合' });
  sameValue(md.csvToTable('a,b\r\nc,"d'), { ok: false, error: '第 2 行引号未闭合' });
  sameValue(md.csvToTable(''), { ok: false, error: '没有可解析的内容' });
  sameValue(md.csvToTable('  \r\n\t '), { ok: false, error: '没有可解析的内容' });
});

test('D1 csvToTable 边角：CRLF/LF/末行无换行、引号内逗号与换行、"" 转义', function () {
  sameValue(md.csvToTable('a,b\n1,2').rows, [['a', 'b'], ['1', '2']]);
  sameValue(md.csvToTable('a,b\r\n1,2').rows, [['a', 'b'], ['1', '2']]);
  sameValue(md.csvToTable('a,b\r\n1,2\r\n').rows, [['a', 'b'], ['1', '2']]);
  sameValue(md.csvToTable('"a,b",c').rows, [['a,b', 'c']]);
  sameValue(md.csvToTable('"a\nb",c').rows, [['a\nb', 'c']]);
  sameValue(md.csvToTable('"a""b",c').rows, [['a"b', 'c']]);
  /* 引号内的物理换行会让后续行号继续累加：第 3 行才出现列数不一致。 */
  const err = md.csvToTable('"a\nb",c\r\n1');
  assert.strictEqual(err.ok, false);
  assert.strictEqual(err.error, '列数不一致：第 3 行 1 列，首行 2 列');
});

/* ---------------- 纯函数：rowsToTable（D1-A6） ---------------- */

test('D1-A6 rowsToTable：| 转义、<br> 原样、对齐行、末尾恰好一个换行', function () {
  const table = md.rowsToTable([['a|b', 'c'], ['d', '<br>']]);
  assert.strictEqual(table, '| a\\|b | c |\n| --- | --- |\n| d | <br> |\n');
  assert.strictEqual(table.slice(-2), '|\n');
  assert.strictEqual(md.rowsToTable([['单列']]), '| 单列 |\n| --- |\n');
  assert.strictEqual(md.rowsToTable([]), '');
  /* 单元格内换行 → <br>，不产生第二行表格行。 */
  assert.strictEqual(md.rowsToTable([['x\ny', 'z']]), '| x<br>y | z |\n| --- | --- |\n');
});

/* ---------------- UI：复制为 CSV（真实 copyTableCsv 函数体） ---------------- */

test('D1 copyTableCsv：thead/tbody 顺序、textContent 取值、<br> → 换行、竖线不二次转义', function () {
  const copyTableCsv = installFn('copyTableCsv');
  let copied = null;
  window.copyText = function (text, message) { copied = { text: text, message: message }; };
  document.getElementById('doc').innerHTML =
    '<table>' +
    '<thead><tr><th>信号</th><th>说明</th></tr></thead>' +
    '<tbody>' +
    '<tr><td>a,b</td><td>行1<br>行2</td></tr>' +
    '<tr><td>c"d</td><td>e|f</td></tr>' +
    '</tbody></table>';
  copyTableCsv(document.querySelector('#doc table'));
  assert.ok(copied, '没有调用 copyText');
  assert.strictEqual(copied.text, '信号,说明\r\n"a,b","行1\n行2"\r\n"c""d",e|f\r\n');
  assert.strictEqual(copied.message, '已复制 CSV（3 行 × 2 列）');

  document.getElementById('doc').innerHTML = '<table><tbody></tbody></table>';
  window.__toasts.length = 0;
  copied = null;
  copyTableCsv(document.querySelector('#doc table'));
  assert.strictEqual(copied, null, '空表不应调用 copyText');
  sameValue(window.__toasts, ['这张表没有可复制的内容']);
});

/* ---------------- UI：从 CSV 粘贴为新表（真实 pasteTableFromCsv 函数体） ---------------- */

test('D1 pasteTableFromCsv：成功时插入 Markdown 表格并提示行列数', function () {
  const pasteTableFromCsv = installFn('pasteTableFromCsv');
  let inserted = null;
  window.insertMarkdownAtEnd = function (block) { inserted = block; };
  window.ctxReadClipboard = function (callback) { callback('信号,方向\r\nref_clk,输入\r\n'); };
  window.__toasts.length = 0;
  pasteTableFromCsv();
  assert.strictEqual(inserted, '| 信号 | 方向 |\n| --- | --- |\n| ref_clk | 输入 |\n');
  sameValue(window.__toasts, ['已插入 2×2 表格']);
  /* 插入的是可直接渲染的 Markdown 表格：表头 + 对齐行 + 数据行 + 恰好一个换行。 */
  assert.strictEqual(inserted.split('\n').length, 4);
  assert.strictEqual(inserted.split('\n')[1], '| --- | --- |');
});

test('D1 pasteTableFromCsv：解析失败时只提示、不改正文', function () {
  const pasteTableFromCsv = installFn('pasteTableFromCsv');
  let inserted = null;
  window.insertMarkdownAtEnd = function (block) { inserted = block; };
  window.__toasts.length = 0;
  window.ctxReadClipboard = function (callback) { callback('a,b\r\n1'); };
  pasteTableFromCsv();
  assert.strictEqual(inserted, null, '解析失败不得写入正文');
  sameValue(window.__toasts, ['列数不一致：第 2 行 1 列，首行 2 列']);

  window.__toasts.length = 0;
  window.ctxReadClipboard = function (callback) { callback('a,"b'); };
  pasteTableFromCsv();
  assert.strictEqual(inserted, null);
  sameValue(window.__toasts, ['第 1 行引号未闭合']);
});

/* ---------------- 静态断言：菜单接线与既有出口复用（D1-A7 / D1-A8） ---------------- */

test('D1-A7 静态：ctxTableGroups 内两项新增排在「添加题注…」之前', function () {
  const body = fnText(appSource, 'ctxTableGroups');
  const copyAt = body.indexOf('复制为 CSV');
  const pasteAt = body.indexOf('从 CSV 粘贴为新表');
  const captionAt = body.indexOf('添加题注…');
  assert.ok(copyAt > 0 && pasteAt > 0 && captionAt > 0, '菜单文案缺失');
  assert.ok(copyAt < pasteAt, '「复制为 CSV」应在「从 CSV 粘贴为新表」之前');
  assert.ok(pasteAt < captionAt, '两项新增应排在「添加题注…」之前');
  assert.strictEqual((body.match(/ctxItem\(/g) || []).length, 9, '表格分组应是 3 项 CSV/题注 + 6 项结构编辑');
  assert.ok(/icon: '⧉'/.test(body) && /icon: '⇩'/.test(body), '图标应为 ⧉ / ⇩');
});

test('D1-A8 静态：复用 copyText / ctxReadClipboard / insertMarkdownAtEnd，且不碰 navigator.clipboard', function () {
  const copyBody = fnText(appSource, 'copyTableCsv');
  const pasteBody = fnText(appSource, 'pasteTableFromCsv');
  assert.strictEqual((copyBody.match(/copyText\(/g) || []).length, 1);
  assert.strictEqual((pasteBody.match(/ctxReadClipboard\(/g) || []).length, 1);
  assert.strictEqual((pasteBody.match(/insertMarkdownAtEnd\(/g) || []).length, 1);
  assert.ok(copyBody.indexOf('navigator.clipboard') < 0, '不得自写剪贴板分支（复制）');
  assert.ok(pasteBody.indexOf('navigator.clipboard') < 0, '不得自写剪贴板分支（粘贴）');
  assert.ok(copyBody.indexOf('SF.markdown.tableToCsv(') > 0, '复制必须走 tableToCsv');
  assert.ok(pasteBody.indexOf('SF.markdown.csvToTable(') > 0, '粘贴必须走 csvToTable');
  assert.ok(pasteBody.indexOf('SF.markdown.rowsToTable(') > 0, '粘贴必须走 rowsToTable');
  /* 取值口径：textContent + <br> → \n（不对 \| 二次反转义）。 */
  assert.ok(copyBody.indexOf("querySelectorAll('br')") > 0, '缺少 <br> 处理');
  assert.ok(copyBody.indexOf('textContent') > 0, '缺少 textContent 取值');
  assert.ok(copyBody.indexOf('replace(/\\\\|/') < 0, '不得对竖线二次反转义');
  /* 不引入内联事件处理器。 */
  assert.ok(!/on(click|change|input)\s*=/.test(copyBody + pasteBody), '不得使用内联事件处理器');
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
