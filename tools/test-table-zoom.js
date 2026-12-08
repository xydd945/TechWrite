#!/usr/bin/env node
/* 正文表格缩放回归（静态）：Ctrl+滚轮只缩表格、比例持久化、滚动/重绘不会把比例恢复成 100%。
 * 运行：node tools/test-table-zoom.js */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');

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
    console.error('       ' + ((err && err.message) || String(err)));
  }
}

function block(startMarker, endMarker) {
  const start = app.indexOf(startMarker);
  assert.ok(start >= 0, '未找到 ' + startMarker);
  const end = app.indexOf(endMarker, start + startMarker.length);
  return app.slice(start, end > 0 ? end : start + 4000);
}

test('Ctrl+滚轮悬停正文表格时只缩放该表并阻止默认缩放', function () {
  const body = block('window.addEventListener(\'wheel\'', 'var tableZoomTimer');
  assert.ok(/closest\('#doc table'\)/.test(body), '未识别 #doc 内的表格');
  assert.ok(/event\.preventDefault\(\)/.test(body), '未阻止默认缩放');
  assert.ok(/setTableZoom\(table/.test(body), '未调用 setTableZoom');
});

test('表格缩放按「文档 + 表序」持久化，并有会话内兜底', function () {
  assert.ok(/techwriter\.table-zoom:/.test(app), '缺少持久化 key');
  assert.ok(/var tableZoomMemo = \{\};/.test(app), '缺少 tableZoomMemo 会话兜底');
  const body = block('function readTableZoomMap()', 'function writeTableZoomMap');
  assert.ok(/tableZoomMemo\[key\]/.test(body), '读取时未合并会话兜底');
  const writeBody = block('function writeTableZoomMap', 'function tableIndexOf');
  assert.ok(writeBody.indexOf('tableZoomMemo[') < writeBody.indexOf('write('), '写入前未先记入会话兜底');
});

test('滚动/重绘引起的 applyTableZooms 不会把已有放大比例抹掉', function () {
  const body = block('function applyTableZooms()', 'function setTableZoom');
  assert.ok(body.indexOf("removeProperty('zoom')") < 0, 'applyTableZooms 仍在移除 zoom（滚动重绘会恢复 100%）');
  assert.ok(/if \(scale\) table\.style\.zoom/.test(body), '未应用记录的缩放比例');
});

test('比例调回 100% 时才移除 zoom 并删除记录', function () {
  const body = block('function setTableZoom', 'window.addEventListener(\'wheel\'');
  assert.ok(/next === 1/.test(body), '未处理复位到 100% 的分支');
  assert.ok(/removeProperty\('zoom'\)/.test(body), '复位时未移除 zoom');
  assert.ok(/delete map\[index\]/.test(body), '复位时未删除持久化记录');
});

console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
process.exit(failed ? 1 : 0);
