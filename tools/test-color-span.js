#!/usr/bin/env node
/* 悬浮工具条颜色：DOM → Markdown 序列化回归（v1.24.0）。
   用法：$env:NODE_PATH='<repo>\.tools\node_modules'; node tools/test-color-span.js */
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
function load(rel) { window.eval(fs.readFileSync(path.join(root, rel), 'utf8')); }
['ui/vendor/marked.min.js', 'ui/vendor/turndown.js', 'ui/vendor/turndown-plugin-gfm.js',
 'ui/js/core.js', 'ui/js/links.js', 'ui/js/markdown.js'].forEach(load);
window.SF.toast = function () {};

let passed = 0;
function check(name, fn) { fn(); passed++; console.log('[ok] ' + name); }

function toMd(html) {
  const wrap = document.getElementById('doc');
  wrap.innerHTML = html;
  return window.SF.markdown.toMarkdown(wrap, { notes: [] });
}

check('前景色 span 保留为内联 HTML', function () {
  const md = toMd('<p><span style="color: rgb(192, 57, 43)">重要</span>结论</p>');
  assert.ok(/<span style="color: rgb\(192, 57, 43\)">重要<\/span>/.test(md), md);
});

check('背景色 span 保留为内联 HTML', function () {
  const md = toMd('<p><span style="background-color: rgb(255, 240, 179)">待确认</span></p>');
  assert.ok(/<span style="background-color: rgb\(255, 240, 179\)">待确认<\/span>/.test(md), md);
});

check('同时带前景与背景时两者都写回', function () {
  const md = toMd('<p><span style="color: rgb(0, 128, 0); background-color: rgb(255, 255, 0)">双色</span></p>');
  assert.ok(/color: rgb\(0, 128, 0\)/.test(md), md);
  assert.ok(/background-color: rgb\(255, 255, 0\)/.test(md), md);
});

check('无颜色 span 不被转成 HTML（不污染普通文本）', function () {
  const md = toMd('<p><span class="x">普通</span></p>');
  assert.ok(!/<span/.test(md), md);
  assert.ok(/普通/.test(md));
});

check('颜色与加粗可叠加（bold 在 span 内或外都能往返）', function () {
  const md = toMd('<p><span style="color: rgb(10, 20, 30)"><strong>加粗</strong></span></p>');
  assert.ok(/\*\*加粗\*\*/.test(md), md);
  assert.ok(/<span style="color: rgb\(10, 20, 30\)">/.test(md), md);
});

console.log('\n全部 ' + passed + ' 项检查通过');
