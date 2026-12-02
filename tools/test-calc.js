#!/usr/bin/env node
/* 内置程序员计算器回归：整数 / 浮点 / 定点三种模式 + 窗口拖动。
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
  test('主界面接线（三种模式，无旧科学计算器）', function () {
    const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
    ['id="btn-calc"', 'id="calc-modal"', 'id="calc-drag-handle"', 'data-calc-mode="int"',
      'data-calc-mode="float"', 'data-calc-mode="fixed"', 'id="fpga-pane"', 'id="float-pane"',
      'id="fixed-pane"', 'id="float-value"', 'id="fixed-m"', 'id="fixed-n"',
      'js/fpga-calc.js', 'js/float-bits.js', 'js/fixed-point.js', 'js/calc.js'].forEach(function (needle) {
      if (html.indexOf(needle) < 0) throw new Error('ui/index.html 缺少 ' + needle);
    });
    if (html.indexOf('vendor/scicalc') >= 0) throw new Error('旧科学计算器引用仍在');
  });

  const dom = new JSDOM('<!doctype html><html><body>' +
    '<button id="btn-calc"></button>' +
    '<div id="calc-modal" class="hidden">' +
    '<div id="calc-drag-handle">' +
    '<button class="calc-mode" data-calc-mode="int"></button>' +
    '<button class="calc-mode" data-calc-mode="float"></button>' +
    '<button class="calc-mode" data-calc-mode="fixed"></button>' +
    '<button id="calc-copy"></button><button id="calc-close"></button></div>' +
    '<div id="fpga-pane" data-calc-pane="int">' +
    '<input id="fpga-expr"><select id="fpga-width"><option value="64" selected>64</option></select>' +
    '<input type="checkbox" id="fpga-signed">' +
    '<div id="fpga-result"></div><code id="fpga-hex"></code><code id="fpga-dec"></code>' +
    '<code id="fpga-oct"></code><code id="fpga-bin"></code>' +
    '<div id="fpga-bases"><button class="win-base" data-base="10"></button><button class="win-base" data-base="16"></button></div>' +
    '<div id="fpga-error" class="hidden"></div><div id="fpga-bits"></div>' +
    '<div id="fpga-keys"><button data-key="=">=</button></div>' +
    '</div>' +
    '<div id="float-pane" data-calc-pane="float" class="hidden">' +
    '<select id="float-format"><option value="f16">16</option><option value="f32" selected>32</option><option value="f64">64</option></select>' +
    '<input id="float-value"><input id="float-bits-input">' +
    '<div id="float-dec"></div><div id="float-hex"></div><span id="float-kind"></span>' +
    '<div id="float-grid"></div><div id="float-detail"></div><div id="float-error" class="hidden"></div>' +
    '</div>' +
    '<div id="fixed-pane" data-calc-pane="fixed" class="hidden">' +
    '<input id="fixed-m" type="number" value="8"><input id="fixed-n" type="number" value="8">' +
    '<input id="fixed-signed" type="checkbox" checked><span id="fixed-q"></span>' +
    '<input id="fixed-value"><input id="fixed-raw">' +
    '<div id="fixed-dec"></div><div id="fixed-hex"></div>' +
    '<div id="fixed-grid"></div><div id="fixed-detail"></div>' +
    '<select id="fixed-rounding"><option value="half" selected>half</option></select>' +
    '<select id="fixed-overflow"><option value="saturate" selected>sat</option></select>' +
    '<div id="fixed-error" class="hidden"></div>' +
    '</div></div></body></html>', { runScripts: 'outside-only', url: 'https://local.test/' });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', resolve);
  });
  dom.window.SF = {};
  ['fpga-calc.js', 'float-bits.js', 'fixed-point.js', 'calc.js'].forEach(function (f) {
    dom.window.eval(fs.readFileSync(path.join(root, 'ui/js', f), 'utf8'));
  });
  const doc = dom.window.document;

  test('整数模式：默认表达式、进制行、位网格', function () {
    doc.getElementById('btn-calc').click();
    if (doc.getElementById('calc-modal').classList.contains('hidden')) throw new Error('未打开');
    if (doc.getElementById('fpga-result').textContent.indexOf('00EF') < 0) throw new Error('默认整数结果异常');
    if (doc.getElementById('fpga-dec').textContent !== '239') throw new Error('DEC 行不是 239');
    if (doc.getElementById('fpga-bits').querySelectorAll('.win-bit').length !== 64) throw new Error('整数位网格不是 64 位');
  });

  test('浮点模式：1.5 → 0x3FC00000，位网格 32 位', function () {
    doc.querySelector('[data-calc-mode="float"]').click();
    if (!doc.getElementById('fpga-pane').classList.contains('hidden')) throw new Error('整数面板未隐藏');
    const val = doc.getElementById('float-value');
    val.value = '1.5';
    val.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    if (doc.getElementById('float-bits-input').value !== '0x3FC00000') {
      throw new Error('浮点位模式错误：' + doc.getElementById('float-bits-input').value);
    }
    if (doc.getElementById('float-grid').querySelectorAll('.calc-bit').length !== 32) throw new Error('浮点位网格不是 32 位');
    if (doc.getElementById('float-hex').textContent.indexOf('3FC00000') < 0) throw new Error('浮点 HEX 未显示');
  });

  test('浮点位模式反向：0x3DCCCCCD → 0.1 附近', function () {
    const bits = doc.getElementById('float-bits-input');
    bits.value = '0x3DCCCCCD';
    bits.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const dec = doc.getElementById('float-dec').textContent;
    if (!/^0\.100000/.test(dec)) throw new Error('浮点反解错误：' + dec);
  });

  test('定点模式：Q8.8 1.625 → 0x01A0，原始值反向', function () {
    doc.querySelector('[data-calc-mode="fixed"]').click();
    const val = doc.getElementById('fixed-value');
    val.value = '1.625';
    val.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    if (doc.getElementById('fixed-raw').value !== '0x01A0') {
      throw new Error('定点原始值错误：' + doc.getElementById('fixed-raw').value);
    }
    if (doc.getElementById('fixed-q').textContent.indexOf('Q8.8') < 0) throw new Error('Q 记法未显示');
    const raw = doc.getElementById('fixed-raw');
    raw.value = '0xFE60';
    raw.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    if (doc.getElementById('fixed-dec').textContent !== '-1.625') {
      throw new Error('定点反解错误：' + doc.getElementById('fixed-dec').textContent);
    }
    if (doc.getElementById('fixed-grid').querySelectorAll('.calc-bit').length !== 16) throw new Error('定点位网格不是 16 位');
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
