#!/usr/bin/env node
/* 内置程序员计算器（Windows 风格 UI + BigInt 引擎）回归。
   用法：node tools/test-calc.js（需要 jsdom） */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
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

(async function main() {
  test('主界面已接入程序员计算器（不再有旧科学计算器）', function () {
    const appHtml = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
    ['id="btn-calc"', 'id="calc-modal"', 'id="calc-drag-handle"', 'id="fpga-pane"',
      'id="fpga-expr"', 'id="fpga-result"', 'id="fpga-keys"', 'js/fpga-calc.js', 'js/calc.js'].forEach(function (needle) {
      if (appHtml.indexOf(needle) < 0) throw new Error('ui/index.html 缺少 ' + needle);
    });
    if (appHtml.indexOf('vendor/scicalc') >= 0 || appHtml.indexOf('id="calc-frame"') >= 0) {
      throw new Error('旧科学计算器引用仍在 index.html');
    }
    if (fs.existsSync(path.join(root, 'ui/vendor/scicalc'))) throw new Error('旧 scicalc 目录仍在');
  });

  const dom = new JSDOM('<!doctype html><html><body>' +
    '<button id="btn-calc"></button>' +
    '<div id="calc-modal" class="hidden">' +
    '<div id="calc-drag-handle"><button id="calc-copy"></button><button id="calc-close"></button></div>' +
    '<div id="fpga-pane">' +
    '<input id="fpga-expr">' +
    '<select id="fpga-width"><option value="8">8</option><option value="64" selected>64</option></select>' +
    '<input type="checkbox" id="fpga-signed">' +
    '<div id="fpga-result"></div><code id="fpga-hex"></code><code id="fpga-dec"></code>' +
    '<code id="fpga-oct"></code><code id="fpga-bin"></code>' +
    '<div id="fpga-bases"><button class="win-base" data-base="10"></button><button class="win-base" data-base="16"></button></div>' +
    '<div id="fpga-error" class="hidden"></div>' +
    '<div id="fpga-bits"></div>' +
    '<div id="fpga-keys"><button data-key="=">=</button><button data-key="clear">C</button></div>' +
    '</div></div></body></html>', { runScripts: 'outside-only', url: 'https://local.test/' });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', resolve);
  });
  dom.window.SF = {};
  dom.window.eval(fs.readFileSync(path.join(root, 'ui/js/fpga-calc.js'), 'utf8'));
  dom.window.eval(fs.readFileSync(path.join(root, 'ui/js/calc.js'), 'utf8'));
  const doc = dom.window.document;

  test('打开、默认表达式、进制行、位网格', function () {
    doc.getElementById('btn-calc').click();
    if (doc.getElementById('calc-modal').classList.contains('hidden')) throw new Error('未打开');
    const result = doc.getElementById('fpga-result').textContent;
    if (result.indexOf('00EF') < 0) throw new Error('默认结果异常：' + result);
    if (doc.getElementById('fpga-dec').textContent !== '239') throw new Error('DEC 行不是 239');
    if (doc.getElementById('fpga-bits').querySelectorAll('.win-bit').length !== 64) {
      throw new Error('位网格不是 64 位');
    }
  });

  test('切进制、实时计算、除零报错', function () {
    doc.querySelector('[data-base="10"]').click();
    if (doc.getElementById('fpga-result').textContent !== '239') throw new Error('切 DEC 后不是 239');

    doc.getElementById('fpga-expr').value = '1 << 12';
    doc.getElementById('fpga-expr').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    if (doc.getElementById('fpga-dec').textContent !== '4096') throw new Error('1<<12 结果不是 4096');

    doc.getElementById('fpga-expr').value = '1 / 0';
    doc.getElementById('fpga-expr').dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    doc.querySelector('#fpga-keys button[data-key="="]').click();
    const err = doc.getElementById('fpga-error');
    if (err.classList.contains('hidden') || err.textContent.indexOf('除以零') < 0) {
      throw new Error('除零未报错：' + err.textContent);
    }
  });

  test('标题栏拖动', function () {
    const modal = doc.getElementById('calc-modal');
    const handle = doc.getElementById('calc-drag-handle');
    handle.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 }));
    handle.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 160, clientY: 140 }));
    handle.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
    if (modal.style.transform !== 'none') throw new Error('拖动后仍使用 translate 居中');
    if (!modal.style.left || !modal.style.top) throw new Error('拖动未写入 left/top');
  });

  dom.window.close();
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
})().catch((err) => {
  console.error('测试异常：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
