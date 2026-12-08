#!/usr/bin/env node
/* 终端布局/滚动条回归（静态）：停靠双层滚动、resize 后滚动条同步、标签切换重排、字号缩放范围。
 * 运行：node tools/test-terminal-layout.js */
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

function functionBody(name) {
  const start = terminal.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '未找到函数 ' + name);
  const next = terminal.indexOf('\n  function ', start + 10);
  return terminal.slice(start, next > 0 ? next : terminal.length);
}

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

console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
process.exit(failed ? 1 : 0);
