/* 字号设置（v1.29.5，v1.31.0 调整）：
 * - 面板字号：停靠面板正文（文件树、术语、参考等）的统一字号
 * - 寄存器字号：寄存器图形与表格；设置里的滑块 + 寄存器面板上的 Ctrl+滚轮（VS Code 口径）
 * 通过 CSS 变量 --panel-font-size / --reg-font-size 生效，localStorage 持久化。
 * 寄存器面板不再注入缩放按钮：app.js 的滚轮区域路由在确认 SF.fontSize.setReg
 * 存在后调用它；不存在时保持原生滚动（feature-detect 兼容）。 */
window.SF = window.SF || {};

(function () {
  'use strict';

  var PANEL_KEY = 'sf-desk-panel-font';
  var REG_KEY = 'sf-desk-reg-font';
  var PANEL_DEFAULT = 13;
  var REG_DEFAULT = 12;
  var PANEL_MIN = 11, PANEL_MAX = 18;
  var REG_MIN = 10, REG_MAX = 18;

  function clamp(n, lo, hi, dflt) {
    n = parseInt(n, 10);
    if (!isFinite(n)) return dflt;
    return Math.max(lo, Math.min(hi, n));
  }
  function read(key, dflt, lo, hi) {
    try { return clamp(localStorage.getItem(key), lo, hi, dflt); } catch (e) { return dflt; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, String(value)); } catch (e) { /* ignore */ }
  }
  function apply() {
    var panel = read(PANEL_KEY, PANEL_DEFAULT, PANEL_MIN, PANEL_MAX);
    var reg = read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX);
    document.documentElement.style.setProperty('--panel-font-size', panel + 'px');
    /* 面板内固定 px 的字号统一乘这个比例（编辑区/渲染视图/终端不受影响） */
    document.documentElement.style.setProperty('--panel-scale', (panel / PANEL_DEFAULT).toFixed(3));
    document.documentElement.style.setProperty('--reg-font-size', reg + 'px');
    /* 寄存器内容（面板列表/表格/位域图文字）跟随寄存器字号，不跟面板字号 */
    document.documentElement.style.setProperty('--reg-scale', (reg / REG_DEFAULT).toFixed(3));
    var pIn = document.getElementById('settings-panel-font');
    var rIn = document.getElementById('settings-reg-font');
    var pVal = document.getElementById('settings-panel-font-val');
    var rVal = document.getElementById('settings-reg-font-val');
    if (pIn) pIn.value = String(panel);
    if (rIn) rIn.value = String(reg);
    if (pVal) pVal.textContent = panel + ' px';
    if (rVal) rVal.textContent = reg + ' px';
  }
  function bind() {
    var pIn = document.getElementById('settings-panel-font');
    var rIn = document.getElementById('settings-reg-font');
    if (pIn && !pIn.getAttribute('data-bound')) {
      pIn.setAttribute('data-bound', '1');
      pIn.addEventListener('input', function () {
        save(PANEL_KEY, clamp(pIn.value, PANEL_MIN, PANEL_MAX, PANEL_DEFAULT));
        apply();
      });
    }
    if (rIn && !rIn.getAttribute('data-bound')) {
      rIn.setAttribute('data-bound', '1');
      rIn.addEventListener('input', function () {
        save(REG_KEY, clamp(rIn.value, REG_MIN, REG_MAX, REG_DEFAULT));
        apply();
      });
    }
  }
  function init() {
    apply();
    bind();
    /* 设置面板每次打开都会重置其它控件的值，这里在打开时再同步一次字号滑块 */
    var dlg = document.getElementById('settings-editor');
    if (dlg && window.MutationObserver) {
      new window.MutationObserver(function () {
        if (!dlg.classList.contains('hidden')) { bind(); apply(); }
      }).observe(dlg, { attributes: true, attributeFilter: ['class'] });
    }
  }
  /* 寄存器面板不再注入 − / 100% / + 按钮（v1.31.0）：
     字号只由设置里的滑块与面板上的 Ctrl+滚轮改变，滚轮由 app.js 的区域路由调用 setReg。 */
  function setReg(value) {
    var next = clamp(value, REG_MIN, REG_MAX, REG_DEFAULT);
    save(REG_KEY, next);
    apply();
    return next;
  }
  function bumpReg(delta) {
    var step = Number(delta);
    if (!isFinite(step)) step = 0;
    return setReg(read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX) + step);
  }

  document.addEventListener('DOMContentLoaded', function () { init(); });
  if (document.readyState !== 'loading') init();

  window.SF.fontSize = {
    panel: function () { return read(PANEL_KEY, PANEL_DEFAULT, PANEL_MIN, PANEL_MAX); },
    reg: function () { return read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX); },
    setReg: setReg,
    bumpReg: bumpReg,
    apply: apply
  };
})();
