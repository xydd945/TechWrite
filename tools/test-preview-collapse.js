#!/usr/bin/env node
/* 渲染视图标题层级折叠回归（纯 DOM，需 jsdom）。
   用法：node tools/test-preview-collapse.js */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body><article id="preview">' +
  '<p>intro</p>' +
  '<h1 id="a">A</h1><p>a1</p>' +
  '<h2 id="b">B</h2><p>b1</p>' +
  '<h3 id="b1">B1</h3><p>b1x</p>' +
  '<h2 id="c">C</h2><p>c1</p>' +
  '<h1 id="d">D</h1><p>d1</p>' +
  '</article></body></html>', { runScripts: 'outside-only', url: 'https://local.test/' });
const win = dom.window;
win.SF = {};
win.eval(fs.readFileSync(path.join(root, 'ui/js/preview-collapse.js'), 'utf8'));
const collapse = win.SF.previewCollapse;
const preview = win.document.getElementById('preview');
const collapsed = new Set();

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (err) { failed += 1; console.error('  FAIL ' + name); console.error('       ' + (err && err.message ? err.message : err)); }
}

const sections = collapse.enhance(preview, { collapsed: collapsed, keyPrefix: 'doc.md' });

test('按标题层级生成嵌套 section', function () {
  assert.equal(sections.length, 5);
  const top = Array.from(preview.querySelectorAll(':scope > .sf-collapse'));
  assert.equal(top.length, 2); // A、D
  assert.equal(top[0].getAttribute('data-level'), '1');
  assert.equal(top[1].getAttribute('data-level'), '1');
  const a = top[0];
  const b = a.querySelector(':scope > .sf-collapse-body > .sf-collapse[data-level="2"]');
  assert.ok(b, 'B 应该是 A 的子 section');
  const b1 = b.querySelector('.sf-collapse-body .sf-collapse[data-level="3"]');
  assert.ok(b1, 'B1 应该是 B 的子 section');
  assert.ok(b.textContent.indexOf('b1') >= 0);
  assert.ok(b1.textContent.indexOf('b1x') >= 0);
});

test('折叠只隐藏 body，标题与切换按钮保留', function () {
  const b = preview.querySelector('#b').closest('.sf-collapse');
  const btn = b.querySelector('.sf-collapse-toggle');
  btn.click();
  assert.ok(b.classList.contains('sf-collapsed'));
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(btn.textContent, '▸');
  assert.ok(b.querySelector(':scope > h2'), '标题必须留在 body 外');
  assert.ok(b.querySelector(':scope > .sf-collapse-body'), '内容在 body 内');
});

test('全部折叠 / 全部展开', function () {
  const n = collapse.foldAll(preview, { collapsed: collapsed });
  assert.equal(n, 5);
  assert.equal(preview.querySelectorAll('.sf-collapse.sf-collapsed').length, 5);
  assert.equal(collapsed.size, 5);
  collapse.unfoldAll(preview, { collapsed: collapsed });
  assert.equal(preview.querySelectorAll('.sf-collapse.sf-collapsed').length, 0);
  assert.equal(collapsed.size, 0);
});

test('重新渲染后按 key 恢复折叠状态', function () {
  const b = preview.querySelector('#b').closest('.sf-collapse');
  const key = b.getAttribute('data-sf-collapse-key');
  collapse.toggle(b, true, { collapsed: collapsed });
  assert.ok(collapsed.has(key));
  // 模拟重新渲染：替换内容后重新 enhance
  preview.innerHTML = '<h1 id="a">A</h1><p>a1</p><h2 id="b">B</h2><p>b1</p>';
  const again = collapse.enhance(preview, { collapsed: collapsed, keyPrefix: 'doc.md' });
  assert.equal(again.length, 2);
  const b2 = preview.querySelector('#b').closest('.sf-collapse');
  assert.ok(b2.classList.contains('sf-collapsed'), '同 key 的节应恢复折叠');
});

test('重复 enhance 不重复包裹', function () {
  const before = preview.querySelectorAll('.sf-collapse').length;
  collapse.enhance(preview, { collapsed: collapsed, keyPrefix: 'doc.md' });
  assert.equal(preview.querySelectorAll('.sf-collapse').length, before);
});

test('接线：app.js 菜单与 index.html 脚本', function () {
  const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
  ['全部折叠', '全部展开', 'preview.fold-all', 'doc.fold-all', 'SF.previewCollapse.enhance', 'SF.previewCollapse.enhance(doc'].forEach(function (s) {
    if (app.indexOf(s) < 0) throw new Error('app.js 缺少 ' + s);
  });
  if (html.indexOf('js/preview-collapse.js') < 0) throw new Error('index.html 未加载 preview-collapse.js');
});

dom.window.close();
console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
