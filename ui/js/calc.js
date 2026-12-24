/* DigWriter — DigCalulator（整数 / 浮点 / 定点）。
 *
 * 整数：ui/js/fpga-calc.js（BigInt 表达式引擎）
 * 浮点：ui/js/float-bits.js（IEEE-754 精确编解码/字段）
 * 定点：ui/js/fixed-point.js（Qm.n 双向换算、舍入/饱和）
 * 本文件负责窗口、模式切换、键位与位网格；配色跟随应用主题。
 */
window.SF = window.SF || {};
window.SF.calc = (function () {
  'use strict';

  var modal = null;
  var handle = null;
  var fpgaPane = null;
  var fpgaExpr = null;
  var fpgaResultEl = null;
  var fpgaWidth = null;
  var fpgaSigned = null;
  var fpgaError = null;
  var fpgaBits = null;
  var fpgaKeys = null;
  var fpgaBases = null;
  var fpgaInited = false;

  var mode = 'int';
  var displayBase = 16;
  var lastFpga = null;
  var lastEvaluated = false;

  var floatFormat = null;
  var floatValue = null;
  var floatBitsInput = null;
  var floatDecEl = null;
  var floatHexEl = null;
  var floatKind = null;
  var floatGrid = null;
  var floatDetail = null;
  var floatError = null;
  var floatLast = null;
  var floatSource = 'value';
  var floatInited = false;

  var fixedM = null;
  var fixedN = null;
  var fixedSigned = null;
  var fixedQ = null;
  var fixedValue = null;
  var fixedRaw = null;
  var fixedDecEl = null;
  var fixedHexEl = null;
  var fixedGrid = null;
  var fixedLegend = null;
  var fixedLegendInt = null;
  var fixedLegendIntItem = null;
  var fixedLegendFrac = null;
  var fixedLegendFracItem = null;
  var fixedDetail = null;
  var fixedError = null;
  var fixedRounding = null;
  var fixedOverflow = null;
  var fixedLast = null;
  var fixedSource = 'value';
  var fixedInited = false;

  var drag = null;

  function byId(id) { return document.getElementById(id); }

  function ensure() {
    if (!modal) modal = byId('calc-modal');
    if (!handle) handle = byId('calc-drag-handle');
    if (!fpgaPane) fpgaPane = byId('fpga-pane');
    if (!fpgaExpr) fpgaExpr = byId('fpga-expr');
    if (!fpgaResultEl) fpgaResultEl = byId('fpga-result');
    if (!fpgaWidth) fpgaWidth = byId('fpga-width');
    if (!fpgaSigned) fpgaSigned = byId('fpga-signed');
    if (!fpgaError) fpgaError = byId('fpga-error');
    if (!fpgaBits) fpgaBits = byId('fpga-bits');
    if (!fpgaKeys) fpgaKeys = byId('fpga-keys');
    if (!fpgaBases) fpgaBases = byId('fpga-bases');

    if (!floatFormat) floatFormat = byId('float-format');
    if (!floatValue) floatValue = byId('float-value');
    if (!floatBitsInput) floatBitsInput = byId('float-bits-input');
    if (!floatDecEl) floatDecEl = byId('float-dec');
    if (!floatHexEl) floatHexEl = byId('float-hex');
    if (!floatKind) floatKind = byId('float-kind');
    if (!floatGrid) floatGrid = byId('float-grid');
    if (!floatDetail) floatDetail = byId('float-detail');
    if (!floatError) floatError = byId('float-error');

    if (!fixedM) fixedM = byId('fixed-m');
    if (!fixedN) fixedN = byId('fixed-n');
    if (!fixedSigned) fixedSigned = byId('fixed-signed');
    if (!fixedQ) fixedQ = byId('fixed-q');
    if (!fixedValue) fixedValue = byId('fixed-value');
    if (!fixedRaw) fixedRaw = byId('fixed-raw');
    if (!fixedDecEl) fixedDecEl = byId('fixed-dec');
    if (!fixedHexEl) fixedHexEl = byId('fixed-hex');
    if (!fixedGrid) fixedGrid = byId('fixed-grid');
    if (!fixedLegend) fixedLegend = byId('fixed-bit-legend');
    if (!fixedLegendInt) fixedLegendInt = byId('fixed-legend-int');
    if (!fixedLegendIntItem) fixedLegendIntItem = byId('fixed-legend-int-item');
    if (!fixedLegendFrac) fixedLegendFrac = byId('fixed-legend-frac');
    if (!fixedLegendFracItem) fixedLegendFracItem = byId('fixed-legend-frac-item');
    if (!fixedDetail) fixedDetail = byId('fixed-detail');
    if (!fixedError) fixedError = byId('fixed-error');
    if (!fixedRounding) fixedRounding = byId('fixed-rounding');
    if (!fixedOverflow) fixedOverflow = byId('fixed-overflow');
  }

  function isOpen() {
    ensure();
    return !!(modal && !modal.classList.contains('hidden'));
  }

  function copyText(text, okMessage) {
    if (!text) {
      if (window.SF && SF.toast) SF.toast('没有可复制的内容');
      return;
    }
    var fallback = function () {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(area);
      if (window.SF && SF.toast) SF.toast(okMessage || ('已复制：' + text));
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        if (window.SF && SF.toast) SF.toast(okMessage || ('已复制：' + text));
      }, fallback);
    } else {
      fallback();
    }
  }

  function padHex(value, bits) {
    var s = value.toString(16).toUpperCase();
    while (s.length < Math.ceil(bits / 4)) s = '0' + s;
    return s;
  }

  /* ---------------- 整数模式 ---------------- */
  function cpuWidth() { return fpgaWidth ? Number(fpgaWidth.value) : 64; }
  function isSigned() { return !!(fpgaSigned && fpgaSigned.checked); }
  function spaced(value) { return String(value == null ? '' : value).replace(/_/g, ' '); }

  function baseValue(result, base) {
    if (!result) return '0';
    if (base === 16) return result.hex;
    if (base === 10) return result.dec;
    if (base === 8) return result.oct;
    return result.bin;
  }

  function updateBaseRows() {
    if (!fpgaBases) return;
    Array.prototype.forEach.call(fpgaBases.querySelectorAll('.win-base'), function (btn) {
      btn.classList.toggle('active', Number(btn.getAttribute('data-base')) === displayBase);
    });
  }

  function updateKeyStates() {
    if (!fpgaKeys) return;
    Array.prototype.forEach.call(fpgaKeys.querySelectorAll('button[data-key]'), function (btn) {
      var key = btn.getAttribute('data-key');
      var disabled = false;
      if (/^[0-9]$/.test(key)) {
        var digit = Number(key);
        if (displayBase === 2 && digit > 1) disabled = true;
        else if (displayBase === 8 && digit > 7) disabled = true;
      } else if (/^[a-f]$/.test(key)) {
        disabled = displayBase !== 16;
      }
      btn.classList.toggle('disabled', disabled);
      btn.disabled = disabled;
    });
  }

  function setFpgaError(message) {
    if (!fpgaError) return;
    if (message) {
      fpgaError.textContent = message;
      fpgaError.classList.remove('hidden');
    } else {
      fpgaError.textContent = '';
      fpgaError.classList.add('hidden');
    }
  }

  function renderFpga(result) {
    if (!result) {
      if (fpgaResultEl) fpgaResultEl.textContent = '0';
      ['fpga-hex', 'fpga-dec', 'fpga-oct', 'fpga-bin'].forEach(function (id) {
        var el = byId(id);
        if (el) el.textContent = '0';
      });
      if (fpgaBits) fpgaBits.innerHTML = '';
      return;
    }
    if (fpgaResultEl) fpgaResultEl.textContent = spaced(baseValue(result, displayBase));
    var hexEl = byId('fpga-hex');
    var decEl = byId('fpga-dec');
    var octEl = byId('fpga-oct');
    var binEl = byId('fpga-bin');
    if (hexEl) hexEl.textContent = spaced(result.hex);
    if (decEl) decEl.textContent = result.dec;
    if (octEl) octEl.textContent = spaced(result.oct);
    if (binEl) binEl.textContent = spaced(result.bin);

    if (fpgaBits) {
      fpgaBits.innerHTML = '';
      for (var i = 63; i >= 0; i--) {
        var bit = document.createElement('button');
        bit.type = 'button';
        bit.className = 'win-bit';
        bit.textContent = '0';
        bit.title = 'bit ' + i;
        bit.setAttribute('data-bit', String(i));
        var enabled = i < result.width;
        var on = enabled && (result.value & (1n << BigInt(i))) !== 0n;
        if (!enabled) {
          bit.disabled = true;
        } else {
          bit.textContent = on ? '1' : '0';
          if (on) bit.classList.add('on');
        }
        fpgaBits.appendChild(bit);
      }
    }
    updateKeyStates();
  }

  function evaluateFpga(showError) {
    ensure();
    if (!fpgaExpr || !window.SF || !SF.fpgaCalc) return null;
    var expr = String(fpgaExpr.value || '').trim();
    if (!expr) {
      lastFpga = null;
      renderFpga(null);
      setFpgaError('');
      return null;
    }
    try {
      var result = SF.fpgaCalc.evaluate(expr, { width: cpuWidth(), signed: isSigned() });
      lastFpga = result;
      setFpgaError('');
      renderFpga(result);
      return result;
    } catch (err) {
      if (showError) setFpgaError(err && err.message ? err.message : String(err));
      return null;
    }
  }

  function appendDigit(ch) {
    if (!fpgaExpr) return;
    var value = fpgaExpr.value;
    if (lastEvaluated) { value = ''; lastEvaluated = false; }
    var prefix = displayBase === 16 ? '0x' : (displayBase === 8 ? '0o' : (displayBase === 2 ? '0b' : ''));
    var tail = value.split(/[\s()+\-*/%&|^~<>,]+/).pop() || '';
    if (!tail) value += prefix + ch;
    else value += ch;
    fpgaExpr.value = value;
    evaluateFpga(false);
    fpgaExpr.focus();
  }

  function appendOperator(op) {
    if (!fpgaExpr) return;
    lastEvaluated = false;
    var value = fpgaExpr.value.replace(/\s+$/, '');
    if (op === '~') value += (value && !/[\s(]$/.test(value) ? ' ' : '') + '~';
    else value += (value && !/[\s(]$/.test(value) ? ' ' : '') + op + ' ';
    fpgaExpr.value = value;
    evaluateFpga(false);
    fpgaExpr.focus();
  }

  function handleKey(key) {
    if (!fpgaExpr) return;
    if (key === '=') {
      evaluateFpga(true);
      lastEvaluated = !!lastFpga;
      return;
    }
    if (key === 'clear' || key === 'ce') {
      fpgaExpr.value = '';
      lastFpga = null;
      lastEvaluated = false;
      setFpgaError('');
      renderFpga(null);
      fpgaExpr.focus();
      return;
    }
    if (key === 'back') {
      if (lastEvaluated) { fpgaExpr.value = ''; lastEvaluated = false; }
      else fpgaExpr.value = fpgaExpr.value.slice(0, -1);
      evaluateFpga(false);
      fpgaExpr.focus();
      return;
    }
    if (key === 'neg') {
      var v = fpgaExpr.value;
      fpgaExpr.value = v.charAt(0) === '-' ? v.slice(1) : '-' + v;
      lastEvaluated = false;
      evaluateFpga(false);
      fpgaExpr.focus();
      return;
    }
    if (/^[0-9a-f]$/.test(key)) { appendDigit(key); return; }
    if (['+', '-', '*', '/', '%', '&', '|', '^', '~', '(', ')', '<<', '>>'].indexOf(key) >= 0) {
      appendOperator(key);
    }
  }

  function toggleFpgaBit(index) {
    var value = lastFpga ? lastFpga.value : 0n;
    var bit = 1n << BigInt(index);
    var next = (value & bit) ? (value & ~bit) : (value | bit);
    lastEvaluated = false;
    if (fpgaExpr) fpgaExpr.value = '0x' + next.toString(16).toUpperCase();
    evaluateFpga(true);
  }

  function setDisplayBase(base) {
    displayBase = base;
    updateBaseRows();
    updateKeyStates();
    renderFpga(lastFpga);
  }

  /* ---------------- 浮点模式 ---------------- */
  function setFloatError(message) {
    if (!floatError) return;
    if (message) {
      floatError.textContent = message;
      floatError.classList.remove('hidden');
    } else {
      floatError.textContent = '';
      floatError.classList.add('hidden');
    }
  }

  function renderDetail(el, rows) {
    if (!el) return;
    el.innerHTML = '';
    rows.forEach(function (row) {
      var div = document.createElement('div');
      var key = document.createElement('span');
      key.textContent = row[0];
      var val = document.createElement('code');
      val.textContent = row[1];
      div.appendChild(key);
      div.appendChild(val);
      el.appendChild(div);
    });
  }

  function errorLine(result) {
    if (!result || !result.errorText) return '—';
    return result.errorText + (result.errorUnit ? '（' + result.errorUnit + '）' : '');
  }

  function renderFloatGrid(result) {
    if (!floatGrid || !result) return;
    floatGrid.innerHTML = '';
    for (var i = result.totalBits - 1; i >= 0; i--) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'calc-bit';
      btn.setAttribute('data-bit', String(i));
      btn.title = 'bit ' + i;
      var on = (result.bits & (1n << BigInt(i))) !== 0n;
      btn.textContent = on ? '1' : '0';
      if (on) btn.classList.add('on');
      btn.addEventListener('click', function (event) {
        var idx = Number(event.currentTarget.getAttribute('data-bit'));
        var next = (result.bits & (1n << BigInt(idx))) ? (result.bits & ~(1n << BigInt(idx))) : (result.bits | (1n << BigInt(idx)));
        if (floatBitsInput) floatBitsInput.value = '0x' + padHex(next, result.totalBits);
        renderFloat('bits');
      });
      floatGrid.appendChild(btn);
    }
  }

  function renderFloat(source) {
    ensure();
    if (!window.SF || !SF.floatBits || !floatFormat) return;
    var fmt = floatFormat.value || 'f32';
    floatSource = source || floatSource;
    try {
      var result;
      if (floatSource === 'bits') {
        result = SF.floatBits.decodeBits(floatBitsInput.value, fmt);
        if (floatValue) floatValue.value = result.dec;
      } else {
        result = SF.floatBits.encode(floatValue.value, fmt);
        if (floatBitsInput) floatBitsInput.value = result.hex;
      }
      floatLast = result;
      setFloatError('');
      if (floatDecEl) floatDecEl.textContent = result.dec;
      if (floatHexEl) floatHexEl.textContent = result.hex + '  ·  ' + result.verilog;
      if (floatKind) floatKind.textContent = result.kind;
      renderDetail(floatDetail, [
        ['符号', result.signBit],
        ['阶码', result.expField + '（无偏 ' + result.exponent + '）'],
        ['尾数', '0x' + result.fracHex],
        ['类型', result.kind],
        ['位数', String(result.totalBits)],
        ['转换误差', errorLine(result)],
        ['Verilog', result.verilog]
      ]);
      renderFloatGrid(result);
    } catch (err) {
      setFloatError(err && err.message ? err.message : String(err));
    }
  }

  function initFloat() {
    ensure();
    if (floatInited) return;
    floatInited = true;
    if (floatValue) {
      floatValue.addEventListener('input', function () {
        floatSource = 'value';
        renderFloat('value');
      });
    }
    if (floatBitsInput) {
      floatBitsInput.addEventListener('input', function () {
        floatSource = 'bits';
        renderFloat('bits');
      });
    }
    if (floatFormat) floatFormat.addEventListener('change', function () { renderFloat(floatSource); });
    if (!floatValue.value) floatValue.value = '1.5';
    renderFloat('value');
  }

  /* ---------------- 定点模式 ---------------- */
  function fixedConfig() {
    var cfg = SF.fixedPoint.normalizeConfig(Number(fixedM.value), Number(fixedN.value), fixedSigned.checked);
    if (fixedQ) fixedQ.textContent = cfg.q || ('Q' + cfg.m + '.' + cfg.n);
    return cfg;
  }

  function setFixedError(message) {
    if (!fixedError) return;
    if (message) {
      fixedError.textContent = message;
      fixedError.classList.remove('hidden');
    } else {
      fixedError.textContent = '';
      fixedError.classList.add('hidden');
    }
  }

  function fixedBitLabel(result, i) {
    if (i < result.n) {
      return 'bit ' + i + '：小数位，权重 2^-' + (result.n - i);
    }
    if (result.signed && i === result.totalWidth - 1) {
      return 'bit ' + i + '：符号位（整数位）';
    }
    return 'bit ' + i + '：整数位，权重 2^' + (i - result.n);
  }

  function updateFixedLegend(result) {
    if (!fixedLegend) return;
    if (fixedLegendInt) {
      fixedLegendInt.textContent = '整数位 ' + result.m + (result.signed ? '（含符号位）' : '');
    }
    if (fixedLegendFrac) fixedLegendFrac.textContent = '小数位 ' + result.n;
    if (fixedLegendIntItem) fixedLegendIntItem.classList.toggle('hidden', result.m === 0);
    if (fixedLegendFracItem) fixedLegendFracItem.classList.toggle('hidden', result.n === 0);
  }

  function renderFixedGrid(result) {
    if (!fixedGrid || !result) return;
    fixedGrid.innerHTML = '';
    fixedGrid.setAttribute('data-int-bits', String(result.m));
    fixedGrid.setAttribute('data-frac-bits', String(result.n));
    fixedGrid.setAttribute(
      'aria-label',
      '定点原始位：高 ' + result.m + ' 位为整数位' + (result.signed ? '（含符号位）' : '') + '，低 ' + result.n + ' 位为小数位'
    );
    for (var i = result.totalWidth - 1; i >= 0; i--) {
      var isFrac = i < result.n;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'calc-bit ' + (isFrac ? 'bit-frac' : 'bit-int');
      btn.setAttribute('data-bit', String(i));
      btn.setAttribute('data-part', isFrac ? 'frac' : 'int');
      btn.title = fixedBitLabel(result, i);
      var on = (result.raw & (1n << BigInt(i))) !== 0n;
      btn.setAttribute('aria-label', btn.title + '，当前为 ' + (on ? '1' : '0'));
      btn.textContent = on ? '1' : '0';
      if (on) btn.classList.add('on');
      /* 小数部分的最高位（紧挨整数部分）加一条边界线，标出二进制小数点。 */
      if (isFrac && result.n > 0 && result.n < result.totalWidth && i === result.n - 1) {
        btn.classList.add('bit-boundary');
      }
      btn.addEventListener('click', function (event) {
        var idx = Number(event.currentTarget.getAttribute('data-bit'));
        var next = (result.raw & (1n << BigInt(idx))) ? (result.raw & ~(1n << BigInt(idx))) : (result.raw | (1n << BigInt(idx)));
        if (fixedRaw) fixedRaw.value = '0x' + padHex(next, result.totalWidth);
        fixedSource = 'raw';
        renderFixed('raw');
      });
      fixedGrid.appendChild(btn);
    }
    updateFixedLegend(result);
  }

  function renderFixed(source) {
    ensure();
    if (!window.SF || !SF.fixedPoint) return;
    fixedSource = source || fixedSource;
    try {
      var cfg = fixedConfig();
      if (fixedQ) fixedQ.textContent = 'Q' + cfg.m + '.' + cfg.n + ' · ' + cfg.total + ' 位';
      var result;
      if (fixedSource === 'raw') {
        result = SF.fixedPoint.decodeRaw(fixedRaw.value, cfg);
        if (fixedValue) fixedValue.value = result.value;
      } else {
        result = SF.fixedPoint.encode(fixedValue.value, cfg, {
          rounding: fixedRounding ? fixedRounding.value : 'half',
          overflow: fixedOverflow ? fixedOverflow.value : 'saturate'
        });
        if (fixedRaw) fixedRaw.value = result.rawHex;
      }
      fixedLast = result;
      setFixedError('');
      if (fixedDecEl) fixedDecEl.textContent = result.value;
      if (fixedHexEl) fixedHexEl.textContent = result.rawHex + '  ·  ' + result.verilog;
      renderDetail(fixedDetail, [
        ['Q 格式', result.q],
        ['总位宽', String(result.totalWidth)],
        ['分辨率', result.resolution],
        ['范围', '[' + result.min + ', ' + result.max + ']'],
        ['原始十进制', result.rawDec],
        ['位数解释', result.signed ? '有符号（补码）' : '无符号'],
        ['转换误差', errorLine(result)],
        ['Verilog', result.verilog]
      ]);
      if (result.note) setFixedError(result.note);
      renderFixedGrid(result);
    } catch (err) {
      setFixedError(err && err.message ? err.message : String(err));
    }
  }

  function initFixed() {
    ensure();
    if (fixedInited) return;
    fixedInited = true;
    if (fixedValue) {
      fixedValue.addEventListener('input', function () {
        fixedSource = 'value';
        renderFixed('value');
      });
    }
    if (fixedRaw) {
      fixedRaw.addEventListener('input', function () {
        fixedSource = 'raw';
        renderFixed('raw');
      });
    }
    [fixedM, fixedN, fixedSigned, fixedRounding, fixedOverflow].forEach(function (el) {
      if (el) el.addEventListener('change', function () { renderFixed(fixedSource); });
    });
    if (!fixedValue.value) fixedValue.value = '1.625';
    renderFixed('value');
  }

  /* ---------------- 模式与窗口 ---------------- */
  function setMode(next) {
    ensure();
    mode = next === 'float' || next === 'fixed' ? next : 'int';
    Array.prototype.forEach.call(document.querySelectorAll('#calc-modal .calc-mode'), function (btn) {
      var on = btn.getAttribute('data-calc-mode') === mode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('#calc-modal [data-calc-pane]'), function (pane) {
      pane.classList.toggle('hidden', pane.getAttribute('data-calc-pane') !== mode);
    });
    var copyBtn = byId('calc-copy');
    if (copyBtn) copyBtn.title = mode === 'float' ? '复制当前 HEX' : (mode === 'fixed' ? '复制原始值 HEX' : '复制当前结果');
    if (mode === 'float') { initFloat(); if (floatValue) floatValue.focus(); }
    else if (mode === 'fixed') { initFixed(); if (fixedValue) fixedValue.focus(); }
    else if (fpgaExpr) fpgaExpr.focus();
  }

  function initFpga() {
    ensure();
    if (fpgaInited) return;
    fpgaInited = true;
    if (fpgaExpr) {
      fpgaExpr.addEventListener('input', function () { lastEvaluated = false; evaluateFpga(false); });
      fpgaExpr.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); evaluateFpga(true); lastEvaluated = !!lastFpga; }
      });
    }
    if (fpgaKeys) {
      fpgaKeys.addEventListener('click', function (event) {
        var btn = event.target && event.target.closest ? event.target.closest('button[data-key]') : null;
        if (!btn || btn.disabled) return;
        handleKey(btn.getAttribute('data-key'));
      });
    }
    if (fpgaWidth) fpgaWidth.addEventListener('change', function () { evaluateFpga(true); });
    if (fpgaSigned) fpgaSigned.addEventListener('change', function () { evaluateFpga(true); });
    if (fpgaBases) {
      fpgaBases.addEventListener('click', function (event) {
        var btn = event.target && event.target.closest ? event.target.closest('.win-base') : null;
        if (!btn) return;
        setDisplayBase(Number(btn.getAttribute('data-base')));
      });
    }
    if (fpgaBits) {
      fpgaBits.addEventListener('click', function (event) {
        var btn = event.target && event.target.closest ? event.target.closest('.win-bit') : null;
        if (!btn || btn.disabled) return;
        toggleFpgaBit(Number(btn.getAttribute('data-bit')));
      });
    }
    updateBaseRows();
    updateKeyStates();
    if (fpgaExpr && !fpgaExpr.value) {
      fpgaExpr.value = '0xDEAD_BEEF & 0xFF';
      evaluateFpga(true);
    }
  }

  /* ---------- 窗口拖动 ---------- */
  function startDrag(event) {
    ensure();
    if (!modal || !handle) return;
    if (event.target.closest('button, input, select, a, .calc-actions, .calc-modes')) return;
    var rect = modal.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    modal.style.transform = 'none';
    modal.style.left = rect.left + 'px';
    modal.style.top = rect.top + 'px';
    modal.classList.add('dragging');
    try { handle.setPointerCapture(event.pointerId); } catch (e) {}
    event.preventDefault();
  }

  function moveDrag(event) {
    if (!drag || !modal) return;
    var rect = modal.getBoundingClientRect();
    var maxX = Math.max(0, window.innerWidth - rect.width - 6);
    var maxY = Math.max(0, window.innerHeight - rect.height - 6);
    var left = Math.min(maxX, Math.max(6, event.clientX - drag.dx));
    var top = Math.min(maxY, Math.max(6, event.clientY - drag.dy));
    modal.style.left = left + 'px';
    modal.style.top = top + 'px';
    event.preventDefault();
  }

  function endDrag() {
    if (!drag) return;
    drag = null;
    if (modal) modal.classList.remove('dragging');
  }

  function resetPosition() {
    if (!modal) return;
    modal.style.transform = '';
    modal.style.left = '';
    modal.style.top = '';
  }

  function open() {
    ensure();
    if (!modal) return;
    modal.classList.remove('hidden');
    initFpga();
    setMode(mode);
  }

  function close() {
    ensure();
    if (modal) modal.classList.add('hidden');
    endDrag();
  }

  function resultText() {
    if (mode === 'float') return floatLast ? floatLast.hex : '';
    if (mode === 'fixed') return fixedLast ? fixedLast.rawHex : '';
    return lastFpga ? spaced(baseValue(lastFpga, displayBase)) : '';
  }

  function copyResult() {
    if (mode === 'float') {
      if (!floatLast) { if (window.SF && SF.toast) SF.toast('还没有浮点结果'); return; }
      copyText(floatLast.hex, '已复制浮点 HEX：' + floatLast.hex);
      return;
    }
    if (mode === 'fixed') {
      if (!fixedLast) { if (window.SF && SF.toast) SF.toast('还没有定点结果'); return; }
      copyText(fixedLast.rawHex, '已复制原始值：' + fixedLast.rawHex);
      return;
    }
    if (!lastFpga) { if (window.SF && SF.toast) SF.toast('请先计算一个表达式'); return; }
    var labels = { 16: 'HEX', 10: 'DEC', 8: 'OCT', 2: 'BIN' };
    var value = spaced(baseValue(lastFpga, displayBase));
    copyText(value, '已复制 ' + labels[displayBase] + '：' + value);
  }

  function bind() {
    ensure();
    var openBtn = byId('btn-calc');
    if (openBtn) openBtn.addEventListener('click', open);
    var closeBtn = byId('calc-close');
    if (closeBtn) closeBtn.addEventListener('click', close);
    var copyBtn = byId('calc-copy');
    if (copyBtn) copyBtn.addEventListener('click', copyResult);
    if (modal) {
      modal.addEventListener('click', function (event) {
        if (event.target === modal) close();
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('#calc-modal .calc-mode'), function (btn) {
      btn.addEventListener('click', function () { setMode(btn.getAttribute('data-calc-mode')); });
    });
    if (handle) {
      handle.addEventListener('pointerdown', startDrag);
      handle.addEventListener('pointermove', moveDrag);
      handle.addEventListener('pointerup', endDrag);
      handle.addEventListener('pointercancel', endDrag);
      handle.addEventListener('dblclick', resetPosition);
    }
    document.addEventListener('keydown', function (event) {
      if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
      if (event.key !== 'Escape' || !isOpen()) return;
      event.stopPropagation();
      close();
    }, true);
    initFpga();
    initFloat();
    initFixed();
    setMode('int');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  return {
    open: open,
    close: close,
    isOpen: isOpen,
    setMode: setMode,
    resultText: resultText,
    copyResult: copyResult,
    evaluateFpga: evaluateFpga,
    resetPosition: resetPosition
  };
})();
