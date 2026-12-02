/* TechWriter — Windows 风格程序员计算器。
 *
 * 计算核心在 ui/js/fpga-calc.js（BigInt 表达式引擎）；本文件只负责窗口、
 * 键盘、进制行、位网格与拖动。配色全部使用应用主题变量，随纸白/暖褐/夜读切换。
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
  var displayBase = 16;
  var lastFpga = null;
  var lastEvaluated = false;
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

  function setError(message) {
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
      setError('');
      return null;
    }
    try {
      var result = SF.fpgaCalc.evaluate(expr, { width: cpuWidth(), signed: isSigned() });
      lastFpga = result;
      setError('');
      renderFpga(result);
      return result;
    } catch (err) {
      if (showError) setError(err && err.message ? err.message : String(err));
      return null;
    }
  }

  /* 按当前显示进制补前缀，再追加一个数字/字母。 */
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
    if (op === '~') {
      value += (value && !/[\s(]$/.test(value) ? ' ' : '') + '~';
    } else {
      value += (value && !/[\s(]$/.test(value) ? ' ' : '') + op + ' ';
    }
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
      setError('');
      renderFpga(null);
      fpgaExpr.focus();
      return;
    }
    if (key === 'back') {
      if (lastEvaluated) {
        fpgaExpr.value = '';
        lastEvaluated = false;
      } else {
        fpgaExpr.value = fpgaExpr.value.slice(0, -1);
      }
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
    if (/^[0-9a-f]$/.test(key)) {
      appendDigit(key);
      return;
    }
    if (['+', '-', '*', '/', '%', '&', '|', '^', '~', '(', ')', '<<', '>>'].indexOf(key) >= 0) {
      appendOperator(key);
    }
  }

  function toggleBit(index) {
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

  function initFpga() {
    ensure();
    if (fpgaInited) return;
    fpgaInited = true;
    if (fpgaExpr) {
      fpgaExpr.addEventListener('input', function () {
        lastEvaluated = false;
        evaluateFpga(false);
      });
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
        toggleBit(Number(btn.getAttribute('data-bit')));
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
    if (event.target.closest('button, input, select, a, .calc-actions')) return;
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
    if (fpgaExpr) fpgaExpr.focus();
  }

  function close() {
    ensure();
    if (modal) modal.classList.add('hidden');
    endDrag();
  }

  function resultText() {
    return lastFpga ? spaced(baseValue(lastFpga, displayBase)) : '';
  }

  function copyResult() {
    if (!lastFpga) {
      if (window.SF && SF.toast) SF.toast('请先计算一个表达式');
      return;
    }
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
    if (handle) {
      handle.addEventListener('pointerdown', startDrag);
      handle.addEventListener('pointermove', moveDrag);
      handle.addEventListener('pointerup', endDrag);
      handle.addEventListener('pointercancel', endDrag);
      handle.addEventListener('dblclick', resetPosition);
    }
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || !isOpen()) return;
      event.stopPropagation();
      close();
    }, true);
    initFpga();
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
    resultText: resultText,
    copyResult: copyResult,
    evaluateFpga: evaluateFpga,
    resetPosition: resetPosition
  };
})();
