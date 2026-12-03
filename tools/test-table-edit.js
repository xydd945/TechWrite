#!/usr/bin/env node
/* 表格结构编辑回归（插入/删除行与列）。
   用法：
     $env:NODE_PATH='<repo>\.tools\node_modules'; node tools/test-table-edit.js
   被测代码是随应用发布的 ui/js/table-edit.js（不重写逻辑）；
   最后一条用真实 markdown.js 把改完的 DOM 序列化回 Markdown，确认能落盘。 */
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
window.SF = window.SF || {};

function load(rel) {
  window.eval(fs.readFileSync(path.join(root, rel), 'utf8'));
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('[ok] ' + name);
}

load('ui/js/table-edit.js');
const te = window.SF.tableEdit;
if (!te) throw new Error('ui/js/table-edit.js 未挂载 SF.tableEdit');

function makeTable(html) {
  document.getElementById('doc').innerHTML = html;
  return document.querySelector('#doc table');
}
function grid(table) {
  return Array.from(table.rows, function (tr) {
    return Array.from(tr.children, function (cell) {
      return String(cell.tagName).toLowerCase() + ':' + (cell.textContent || '').trim();
    });
  });
}

const BASIC = '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>' +
  '<tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>';

check('locate 定位行/列/表头', function () {
  const table = makeTable(BASIC);
  const info = te.locate(table.rows[1].cells[1]);
  assert.strictEqual(info.rowIndex, 1);
  assert.strictEqual(info.colIndex, 1);
  assert.strictEqual(info.headerRow, false);
  assert.strictEqual(te.locate(document.getElementById('doc')), null);
  assert.strictEqual(te.locate(table.rows[0].cells[0]).headerRow, true);
});

check('插入行（下方）', function () {
  const table = makeTable(BASIC);
  const r = te.insertRow(table, 1, true);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.message, '已在下方插入一行');
  assert.strictEqual(table.rows.length, 4);
  assert.deepStrictEqual(grid(table)[2], ['td:', 'td:']);
  assert.deepStrictEqual(grid(table)[1], ['td:1', 'td:2']);
});

check('插入行（上方）', function () {
  const table = makeTable(BASIC);
  te.insertRow(table, 2, false);
  assert.strictEqual(table.rows.length, 4);
  assert.deepStrictEqual(grid(table)[2], ['td:', 'td:']);
  assert.deepStrictEqual(grid(table)[3], ['td:3', 'td:4']);
});

check('表头行上方不插行（落在第一条数据行位置）', function () {
  const table = makeTable(BASIC);
  te.insertRow(table, 0, false);
  assert.strictEqual(grid(table)[0][0], 'th:A');
  assert.deepStrictEqual(grid(table)[1], ['td:', 'td:']);
});

check('删除行', function () {
  const table = makeTable(BASIC);
  assert.strictEqual(te.deleteRow(table, 1).ok, true);
  assert.strictEqual(table.rows.length, 2);
  assert.deepStrictEqual(grid(table)[1], ['td:3', 'td:4']);
});

check('表头行不能删除', function () {
  const table = makeTable(BASIC);
  const r = te.deleteRow(table, 0);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, '表头行不能删除');
  assert.strictEqual(table.rows.length, 3);
});

check('至少保留一行数据', function () {
  const table = makeTable('<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>');
  assert.strictEqual(te.canDeleteRow(table, 1).ok, false);
  assert.strictEqual(te.deleteRow(table, 1).reason, '至少保留一行数据');
});

check('插入列（右侧）：表头补 th、数据行补 td', function () {
  const table = makeTable(BASIC);
  const r = te.insertColumn(table, 0, true);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.message, '已在右侧插入一列');
  assert.strictEqual(te.columnCount(table), 3);
  assert.deepStrictEqual(grid(table)[0], ['th:A', 'th:', 'th:B']);
  assert.deepStrictEqual(grid(table)[1], ['td:1', 'td:', 'td:2']);
});

check('插入列（左侧）', function () {
  const table = makeTable(BASIC);
  te.insertColumn(table, 1, false);
  assert.deepStrictEqual(grid(table)[0], ['th:A', 'th:', 'th:B']);
});

check('删除列', function () {
  const table = makeTable(BASIC);
  assert.strictEqual(te.deleteColumn(table, 0).ok, true);
  assert.strictEqual(te.columnCount(table), 1);
  assert.deepStrictEqual(grid(table)[0], ['th:B']);
  assert.deepStrictEqual(grid(table)[1], ['td:2']);
});

check('至少保留一列', function () {
  const table = makeTable('<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>');
  assert.strictEqual(te.canDeleteColumn(table, 0).ok, false);
  assert.strictEqual(te.deleteColumn(table, 0).reason, '至少保留一列');
});

/* 端到端：改完的 DOM 用真实 markdown.js 序列化，确认新行/列会进正文。 */
load('ui/vendor/marked.min.js');
load('ui/vendor/turndown.js');
load('ui/vendor/turndown-plugin-gfm.js');
load('ui/js/core.js');
load('ui/js/links.js');
load('ui/js/markdown.js');
window.SF.toast = function () {};

check('改完的表格能序列化回 Markdown', function () {
  const table = makeTable(BASIC);
  te.insertRow(table, 1, true);
  te.insertColumn(table, 0, true);
  const wrap = document.getElementById('doc');
  const md = window.SF.markdown.toMarkdown(wrap, { notes: [] });
  const lines = md.split('\n').filter(function (line) { return line.indexOf('|') === 0; });
  assert.strictEqual(lines.length, 5, '表头 + 分隔行 + 3 条数据行；实际：\n' + md);
  assert.strictEqual((lines[0].match(/\|/g) || []).length, 4, '3 列 = 4 个竖线');
});

console.log('\n全部 ' + passed + ' 项检查通过');
