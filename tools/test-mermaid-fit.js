#!/usr/bin/env node
/* Mermaid 随渲染窗放大的尺寸上限回归（ui/js/mermaid.js 的 fitCap）。
   用法：node tools/test-mermaid-fit.js（无需 jsdom） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const sandbox = { window: {}, document: { documentElement: { getAttribute: function () { return 'paper'; } } } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/mermaid.js'), 'utf8'), sandbox);
const fitCap = sandbox.window.SF.mermaid.fitCap;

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

test('普通图允许放大到自然宽度 2 倍', function () {
  assert.equal(fitCap(400, 300, 620), 800);
});

test('宽图同样按 2 倍上限', function () {
  assert.equal(fitCap(2000, 300, 620), 4000);
});

test('很高的图受视口高度约束（不超过 620px 高）', function () {
  assert.ok(Math.abs(fitCap(800, 1200, 620) - 413.333) < 0.01);
});

test('极窄高图不被强制拉宽', function () {
  assert.ok(Math.abs(fitCap(100, 1000, 620) - 62) < 0.01);
});

test('没有高度上限时只受 2 倍约束', function () {
  assert.equal(fitCap(400, 300, 0), 800);
});

test('缺少自然尺寸返回 0（调用方跳过）', function () {
  assert.equal(fitCap(0, 100, 620), 0);
  assert.equal(fitCap(100, 0, 620), 0);
});

/* jsdom 集成：refitAll 会实际改写 SVG 的行内宽度，并跟随编辑区缩放。 */
try {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body>' +
    '<figure class="sf-mermaid"><svg data-sf-mermaid-w="400" data-sf-mermaid-h="300"></svg></figure>' +
    '</body></html>', { runScripts: 'outside-only' });
  dom.window.getComputedStyle = function () {
    return { getPropertyValue: function () { return '1.5'; } };
  };
  dom.window.eval(fs.readFileSync(path.join(root, 'ui/js/mermaid.js'), 'utf8'));
  dom.window.SF.mermaid.refitAll(dom.window.document);
  const svg = dom.window.document.querySelector('svg');
  test('jsdom：编辑区缩放 1.5 时宽度上限同步放大', function () {
    assert.equal(svg.style.width, 'min(100%, 1200px)');
    assert.equal(svg.style.height, 'auto');
  });
} catch (err) {
  console.log('  skip jsdom 集成（未安装 jsdom）：' + (err && err.message ? err.message : err));
}

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
