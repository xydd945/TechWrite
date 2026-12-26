#!/usr/bin/env node
/* 工程计算器回归。整数 / 浮点 / 定点三种模式和面板事件。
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
    ['id="btn-calc"', 'id="calc-modal"', 'class="calc-head"', 'data-calc-mode="int"',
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
    '<div class="calc-head">' +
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
    '<div id="fixed-grid"></div>' +
    '<div id="fixed-bit-legend">' +
    '<span class="calc-bit-legend-item" id="fixed-legend-int-item"><span class="calc-bit-swatch bit-int"></span><span id="fixed-legend-int"></span></span>' +
    '<span class="calc-bit-legend-item" id="fixed-legend-frac-item"><span class="calc-bit-swatch bit-frac"></span><span id="fixed-legend-frac"></span></span>' +
    '</div><div id="fixed-detail"></div>' +
    '<select id="fixed-rounding"><option value="half" selected>half</option></select>' +
    '<select id="fixed-overflow"><option value="saturate" selected>sat</option></select>' +
    '<div id="fixed-error" class="hidden"></div>' +
    '</div></div></body></html>', { runScripts: 'outside-only', url: 'https://local.test/' });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', resolve);
  });
  let shown = false;
  dom.window.SF = {dock:{
    revealPanel(id) {
      if(id !== 'calc') throw Error(id);
      shown = true;
      doc.getElementById('calc-modal').classList.remove('hidden');
      return true;
    },
    closePanel(id) {
      if(id !== 'calc') throw Error(id);
      shown = false;
    },
    isPanelVisible(id) { return id === 'calc' && shown; }
  }};
  ['fpga-calc.js', 'decimal-error.js', 'float-bits.js', 'fixed-point.js', 'calc.js'].forEach(function (f) {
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
    val.value = '0.1';
    val.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const floatDetail = doc.getElementById('float-detail').textContent;
    if (floatDetail.indexOf('转换误差') < 0) throw new Error('浮点明细缺少转换误差行');
    if (floatDetail.indexOf('+1.49012e-9') < 0) throw new Error('浮点转换误差数值错误：' + floatDetail);
    if (floatDetail.indexOf('ULP') < 0) throw new Error('浮点转换误差缺少 ULP');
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
    const grid = doc.getElementById('fixed-grid');
    if (grid.querySelectorAll('.calc-bit').length !== 16) throw new Error('定点位网格不是 16 位');
    const intBits = grid.querySelectorAll('.calc-bit.bit-int');
    const fracBits = grid.querySelectorAll('.calc-bit.bit-frac');
    if (intBits.length !== 8 || fracBits.length !== 8) {
      throw new Error('Q8.8 整数/小数分组错误：int=' + intBits.length + ' frac=' + fracBits.length);
    }
    if (grid.children[0].getAttribute('data-part') !== 'int' || grid.children[7].getAttribute('data-part') !== 'int') {
      throw new Error('高 8 位应为整数位');
    }
    if (grid.children[8].getAttribute('data-part') !== 'frac' || grid.children[15].getAttribute('data-part') !== 'frac') {
      throw new Error('低 8 位应为小数位');
    }
    if (!grid.children[8].classList.contains('bit-boundary')) throw new Error('小数部分首位缺少二进制小数点边界');
    if (grid.children[7].classList.contains('bit-boundary')) throw new Error('整数部分不应有小数点边界');
    if (doc.getElementById('fixed-legend-int').textContent.indexOf('整数位 8') < 0) throw new Error('整数位图例未更新');
    if (doc.getElementById('fixed-legend-frac').textContent.indexOf('小数位 8') < 0) throw new Error('小数位图例未更新');
    const fixedVal = doc.getElementById('fixed-value');
    fixedVal.value = '0.1';
    fixedVal.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const fixedDetail = doc.getElementById('fixed-detail').textContent;
    if (fixedDetail.indexOf('转换误差') < 0) throw new Error('定点明细缺少转换误差行');
    if (fixedDetail.indexOf('+0.0015625') < 0) throw new Error('定点转换误差数值错误：' + fixedDetail);
    if (fixedDetail.indexOf('LSB') < 0) throw new Error('定点转换误差缺少 LSB');
  });

  test('定点位网格：Q 配置改变时整数/小数分组与图例同步（Q8.0 / Q4.8）', function () {
    const grid = doc.getElementById('fixed-grid');
    const m = doc.getElementById('fixed-m');
    const n = doc.getElementById('fixed-n');
    const signed = doc.getElementById('fixed-signed');
    n.value = '0';
    n.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    if (grid.querySelectorAll('.calc-bit.bit-int').length !== 8) throw new Error('Q8.0 应全部为整数位（8 位）');
    if (grid.querySelectorAll('.calc-bit.bit-frac').length !== 0) throw new Error('Q8.0 不应有小数位');
    if (grid.querySelectorAll('.calc-bit.bit-boundary').length !== 0) throw new Error('Q8.0 不应有小数点边界');
    if (!doc.getElementById('fixed-legend-frac-item').classList.contains('hidden')) throw new Error('Q8.0 小数位图例应隐藏');

    m.value = '4';
    n.value = '8';
    signed.checked = false;
    signed.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    if (grid.querySelectorAll('.calc-bit.bit-int').length !== 4) throw new Error('Q4.8 整数位应为 4');
    if (grid.querySelectorAll('.calc-bit.bit-frac').length !== 8) throw new Error('Q4.8 小数位应为 8');
    if (grid.children[0].getAttribute('data-bit') !== '11') throw new Error('Q4.8 位网格应以 bit11 起始');
    if (doc.getElementById('fixed-legend-int').textContent !== '整数位 4') throw new Error('无符号图例不应含符号提示');
    if (doc.getElementById('fixed-legend-frac-item').classList.contains('hidden')) throw new Error('Q4.8 小数位图例应显示');

    m.value = '0';
    n.value = '8';
    signed.checked = false;
    signed.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    if (grid.querySelectorAll('.calc-bit.bit-int').length !== 0) throw new Error('Q0.8 不应有整数位');
    if (grid.querySelectorAll('.calc-bit.bit-frac').length !== 8) throw new Error('Q0.8 应全部为小数位');
    if (grid.querySelectorAll('.calc-bit.bit-boundary').length !== 0) throw new Error('Q0.8 不应有小数点边界');
    if (!doc.getElementById('fixed-legend-int-item').classList.contains('hidden')) throw new Error('Q0.8 整数位图例应隐藏');

    m.value = '8';
    n.value = '8';
    signed.checked = true;
    signed.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });

  test('面板负责显隐，输入和模式在重开后保留，外部 Esc 不影响计算器', function () {
    const el = doc.getElementById('fixed-value');
    const original = el.value;
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    if (!shown) throw Error('误处理面板外 Esc');
    el.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    if (shown) throw Error('Esc 未关闭计算器');
    doc.getElementById('btn-calc').click();
    if (!shown || el.value !== original) throw Error('原始输入没有恢复');
    doc.getElementById('calc-close').click();
    if (shown) throw Error('关闭按钮失效');
    doc.getElementById('btn-calc').click();
    if (!shown) throw Error('重开失败');
  });

test('计算器铺满面板，键盘和结果区域保留可用尺寸', function () {
    const css = fs.readFileSync(path.join(root, 'ui/css/app.css'), 'utf8');
    [
      '.dock-host-calc .dock-pane-body',
    '.dock-host-calc .dock-pane-body{display:flex;flex-direction:column',
      'position:static;inset:auto;transform:none',
      'flex:1 1 auto;min-height:0;width:100%;max-width:none;height:auto;max-height:none',
      '.dock-host-calc .dock-pane-body > #calc-modal .calc-body',
      '#calc-modal .win-display{flex:1 1 auto',
      '#calc-modal .win-keys{flex:0 0 auto'
    ].forEach(function (needle) {
      if (css.indexOf(needle) < 0) throw new Error('ui/css/app.css 缺少计算器铺满规则：' + needle);
    });
    if (css.indexOf('#calc-modal.calc-modal.hidden{display:none}') < 0) throw new Error('计算器 hidden 规则丢失');
  });

  dom.window.close();
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  if (failed) process.exitCode = 1;
})().catch((err) => {
  console.error('测试异常：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
