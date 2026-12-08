/* 字号设置（v1.29.5）：面板字号 / 寄存器字号。
 * - 面板字号：停靠面板正文（文件树、术语、参考等）的统一字号
 * - 寄存器字号：寄存器图形与表格
 * 通过 CSS 变量 --panel-font-size / --reg-font-size 生效，localStorage 持久化。 */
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
  /* 寄存器图缩放：在寄存器面板工具条注入 − / 100% / +，直接调 --reg-font-size */
  function bindRegZoom() {
    var panel = document.getElementById('registers-panel');
    if (!panel || panel.getAttribute('data-zoom-bound')) return;
    panel.setAttribute('data-zoom-bound', '1');
    var tools = panel.querySelector('.reg-tools');
    if (!tools) return;
    var box = document.createElement('span');
    box.className = 'reg-zoom';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '寄存器图缩放');
    box.innerHTML = '<button type="button" data-zoom="-1" title="缩小寄存器图">−</button>' +
      '<span class="reg-zoom-val"></span>' +
      '<button type="button" data-zoom="1" title="放大寄存器图">+</button>';
    var val = box.querySelector('.reg-zoom-val');
    function paint() {
      var reg = read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX);
      if (val) val.textContent = Math.round(reg / REG_DEFAULT * 100) + '%';
    }
    box.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-zoom]') : null;
      if (!btn) return;
      e.preventDefault();
      var cur = read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX);
      save(REG_KEY, clamp(cur + Number(btn.getAttribute('data-zoom')), REG_MIN, REG_MAX, REG_DEFAULT));
      apply();
      paint();
    });
    tools.appendChild(box);
    paint();
  }
  function watchRegZoom() {
    var panel = document.getElementById('registers-panel');
    if (!panel) return;
    if (window.MutationObserver) {
      new window.MutationObserver(bindRegZoom).observe(panel, { childList: true, subtree: true });
    }
    bindRegZoom();
  }

  document.addEventListener('DOMContentLoaded', function () { init(); watchRegZoom(); });
  if (document.readyState !== 'loading') init();

  window.SF.fontSize = {
    panel: function () { return read(PANEL_KEY, PANEL_DEFAULT, PANEL_MIN, PANEL_MAX); },
    reg: function () { return read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX); },
    apply: apply
  };
})();
