#!/usr/bin/env node
/* 内置科学计算器（ui/vendor/scicalc）离线与基本运算回归。
   用法：node tools/test-calc.js（需要 jsdom） */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const vendorDir = path.join(root, 'ui/vendor/scicalc');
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
async function loadDom() {
  const dom = await JSDOM.fromFile(path.join(vendorDir, 'index.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    /* jsdom 没有实现 innerText，计算器用 innerText 写结果；映射到 textContent 后再测。 */
    beforeParse(window) {
      Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
        configurable: true,
        get() { return this.textContent; },
        set(value) { this.textContent = value; }
      });
    }
  });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', resolve);
  });
  return dom;
}
function press(dom, id) {
  const el = dom.window.document.getElementById(id);
  if (!el) throw new Error('缺少按钮 #' + id);
  el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
}
function result(dom) {
  const el = dom.window.document.getElementById('output-result');
  return el ? String(el.textContent || '').trim() : '';
}

(async function main() {
  const html = fs.readFileSync(path.join(vendorDir, 'index.html'), 'utf8');
  test('无外部网络引用', function () {
    const refs = (html.match(/https?:\/\/[^"'\s)]+/g) || []);
    if (refs.length) throw new Error('发现外部引用：' + refs.join(', '));
    const css = fs.readFileSync(path.join(vendorDir, 'style.css'), 'utf8');
    const cssRefs = (css.match(/https?:\/\/[^"')\s]+/g) || []);
    if (cssRefs.length) throw new Error('style.css 含外部引用：' + cssRefs.join(', '));
  });

  const d1 = await loadDom();
  test('2 + 3 = 5', function () {
    press(d1, 'btn-two');
    press(d1, 'btn-plus');
    press(d1, 'btn-three');
    press(d1, 'btn-equals');
    if (result(d1) !== '5') throw new Error('结果为 ' + JSON.stringify(result(d1)));
  });
  d1.window.close();

  const d2 = await loadDom();
  test('7 × 8 = 56', function () {
    press(d2, 'btn-seven');
    press(d2, 'btn-times');
    press(d2, 'btn-eight');
    press(d2, 'btn-equals');
    if (result(d2) !== '56') throw new Error('结果为 ' + JSON.stringify(result(d2)));
  });
  d2.window.close();

  test('主界面已接入按钮/模态框/脚本', function () {
    const appHtml = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
    ['id="btn-calc"', 'id="calc-modal"', 'data-src="vendor/scicalc/index.html"', 'js/calc.js'].forEach(function (needle) {
      if (appHtml.indexOf(needle) < 0) throw new Error('ui/index.html 缺少 ' + needle);
    });
  });

  const d3 = new JSDOM('<!doctype html><html><body>' +
    '<button id="btn-calc"></button>' +
    '<div id="calc-modal" class="hidden"><button id="calc-close"></button>' +
    '<button id="calc-copy"></button><iframe id="calc-frame" data-src="vendor/scicalc/index.html"></iframe></div>' +
    '</body></html>', { runScripts: 'outside-only', url: 'https://local.test/' });
  await new Promise((resolve) => {
    if (d3.window.document.readyState === 'complete') resolve();
    else d3.window.addEventListener('load', resolve);
  });
  d3.window.eval(fs.readFileSync(path.join(root, 'ui/js/calc.js'), 'utf8'));
  test('打开/关闭模态框', function () {
    const doc = d3.window.document;
    doc.getElementById('btn-calc').click();
    if (doc.getElementById('calc-modal').classList.contains('hidden')) throw new Error('打开后仍是隐藏');
    if (doc.getElementById('calc-frame').getAttribute('src') !== 'vendor/scicalc/index.html') {
      throw new Error('iframe 未按需加载：' + doc.getElementById('calc-frame').getAttribute('src'));
    }
    doc.getElementById('calc-close').click();
    if (!doc.getElementById('calc-modal').classList.contains('hidden')) throw new Error('关闭后仍可见');
  });
  d3.window.close();

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
})().catch((err) => {
  console.error('测试异常：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
