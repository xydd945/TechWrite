/* 字号与字体设置（v1.32.3：滑块改下拉框，新增界面字体/菜单栏/面板标题/整体界面字号）：
 * - 面板字号：停靠面板正文（文件树、术语、参考等）的统一字号
 * - 寄存器字号：寄存器图形与表格；设置里的下拉框 + 寄存器面板上的 Ctrl+滚轮
 * - 字体样式：界面字体族（菜单栏/面板标题/整体界面共用）
 * - 菜单栏字号、面板标题字号、整体界面字号：分别落到独立的 CSS 变量
 * 全部走 CSS 变量 + localStorage 持久化；设置对话框打开时重新同步。 */
window.SF = window.SF || {};

(function () {
  'use strict';

  var PANEL_KEY = 'sf-desk-panel-font';
  var REG_KEY = 'sf-desk-reg-font';
  var FAMILY_KEY = 'sf-desk-ui-font-family';
  var MENUBAR_KEY = 'sf-desk-menubar-font';
  var TITLE_KEY = 'sf-desk-panel-title-font';
  var UI_KEY = 'sf-desk-ui-font';

  var PANEL_DEFAULT = 13, REG_DEFAULT = 12;
  var MENUBAR_DEFAULT = 13, TITLE_DEFAULT = 12, UI_DEFAULT = 13;
  var GAP_KEY = 'sf-desk-dock-gap';
  var GAP_DEFAULT = 3, GAP_MIN = 0, GAP_MAX = 12;
  var DOC_FONT_KEY = 'sf-desk-doc-font';
  var DOC_FONTS = {
    theme: '',
    'dejavu-sans': '"DejaVu Sans","Segoe UI",sans-serif',
    'dejavu-serif': '"DejaVu Serif",Georgia,"Times New Roman",serif',
    'dejavu-mono': '"DejaVu Sans Mono",Consolas,monospace',
    ubuntu: '"Ubuntu","Segoe UI",sans-serif'
  };
  function readDocFont() {
    var v = (window.SF && SF.settings) ? SF.settings.get(DOC_FONT_KEY, 'theme') : 'theme';
    return DOC_FONTS.hasOwnProperty(v) ? v : 'theme';
  }
  var PANEL_MIN = 11, PANEL_MAX = 18;
  var REG_MIN = 10, REG_MAX = 18;
  var UI_MIN = 11, UI_MAX = 18;

  /* 字体族白名单：值 → CSS font-family stack。system 用系统 UI 字体，跟随后备链。 */
  var FAMILIES = {
    system: 'system-ui,-apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif',
    yahei: '"Microsoft YaHei","PingFang SC","Hiragino Sans GB",sans-serif',
    source: '"Source Han Sans SC","Noto Sans SC","Microsoft YaHei",sans-serif',
    serif: 'var(--font-serif)',
    mono: '"Cascadia Mono",Consolas,"Courier New",monospace'
  };

  function clamp(n, lo, hi, dflt) {
    n = parseInt(n, 10);
    if (!isFinite(n)) return dflt;
    return Math.max(lo, Math.min(hi, n));
  }
  function read(key, dflt, lo, hi) {
    try {
      var v = (window.SF && SF.settings) ? SF.settings.get(key, null) : localStorage.getItem(key);
      return clamp(v, lo, hi, dflt);
    } catch (e) { return dflt; }
  }
  function readFamily() {
    try {
      var v = (window.SF && SF.settings) ? SF.settings.get(FAMILY_KEY, null) : localStorage.getItem(FAMILY_KEY);
      return FAMILIES[v] ? v : 'system';
    } catch (e) { return 'system'; }
  }
  function save(key, value) {
    if (window.SF && SF.settings) { SF.settings.set(key, value); return; }
    try { localStorage.setItem(key, String(value)); } catch (e) { /* ignore */ }
  }

  function fill(select, lo, hi, value, suffix) {
    if (!select || select.getAttribute('data-filled')) { if (select) select.value = String(value); return; }
    select.setAttribute('data-filled', '1');
    for (var n = lo; n <= hi; n += 1) {
      var opt = document.createElement('option');
      opt.value = String(n);
      opt.textContent = n + (suffix || ' px');
      select.appendChild(opt);
    }
    select.value = String(value);
  }

  function apply() {
    var panel = read(PANEL_KEY, PANEL_DEFAULT, PANEL_MIN, PANEL_MAX);
    var reg = read(REG_KEY, REG_DEFAULT, REG_MIN, REG_MAX);
    var menubar = read(MENUBAR_KEY, MENUBAR_DEFAULT, UI_MIN, UI_MAX);
    var title = read(TITLE_KEY, TITLE_DEFAULT, UI_MIN, UI_MAX);
    var ui = read(UI_KEY, UI_DEFAULT, UI_MIN, UI_MAX);
    var family = readFamily();
    var root = document.documentElement;

    root.style.setProperty('--panel-font-size', panel + 'px');
    /* 面板内固定 px 的字号统一乘这个比例（编辑区/渲染视图/终端不受影响） */
    root.style.setProperty('--panel-scale', (panel / PANEL_DEFAULT).toFixed(3));
    root.style.setProperty('--reg-font-size', reg + 'px');
    root.style.setProperty('--reg-scale', (reg / REG_DEFAULT).toFixed(3));
    root.style.setProperty('--ui-font-family', FAMILIES[family]);
    root.style.setProperty('--ui-menubar-font-size', menubar + 'px');
    root.style.setProperty('--panel-title-font-size', title + 'px');
    root.style.setProperty('--ui-font-size', ui + 'px');
    var gap = read(GAP_KEY, GAP_DEFAULT, GAP_MIN, GAP_MAX);
    root.style.setProperty('--dock-gap', gap + 'px');
    var docFont = readDocFont();
    if (DOC_FONTS[docFont]) root.style.setProperty('--doc-font-family', DOC_FONTS[docFont]);
    else root.style.removeProperty('--doc-font-family');
    var docFontIn = document.getElementById('settings-doc-font');
    if (docFontIn) docFontIn.value = docFont;

    var famIn = document.getElementById('settings-ui-font-family');
    if (famIn) famIn.value = family;
    fill(document.getElementById('settings-panel-font'), PANEL_MIN, PANEL_MAX, panel);
    fill(document.getElementById('settings-reg-font'), REG_MIN, REG_MAX, reg);
    fill(document.getElementById('settings-menubar-font'), UI_MIN, UI_MAX, menubar);
    fill(document.getElementById('settings-panel-title-font'), UI_MIN, UI_MAX, title);
    fill(document.getElementById('settings-ui-font'), UI_MIN, UI_MAX, ui);
    fill(document.getElementById('settings-dock-gap'), GAP_MIN, GAP_MAX, gap);
    var pVal = document.getElementById('settings-panel-font-val');
    var rVal = document.getElementById('settings-reg-font-val');
    if (pVal) pVal.textContent = panel + ' px';
    if (rVal) rVal.textContent = reg + ' px';
  }

  function bindOne(id, key, lo, hi, dflt) {
    var el = document.getElementById(id);
    if (!el || el.getAttribute('data-bound')) return;
    el.setAttribute('data-bound', '1');
    el.addEventListener('change', function () {
      save(key, clamp(el.value, lo, hi, dflt));
      apply();
    });
  }
  function bind() {
    bindOne('settings-panel-font', PANEL_KEY, PANEL_MIN, PANEL_MAX, PANEL_DEFAULT);
    bindOne('settings-reg-font', REG_KEY, REG_MIN, REG_MAX, REG_DEFAULT);
    bindOne('settings-menubar-font', MENUBAR_KEY, UI_MIN, UI_MAX, MENUBAR_DEFAULT);
    bindOne('settings-panel-title-font', TITLE_KEY, UI_MIN, UI_MAX, TITLE_DEFAULT);
    bindOne('settings-ui-font', UI_KEY, UI_MIN, UI_MAX, UI_DEFAULT);
    bindOne('settings-dock-gap', GAP_KEY, GAP_MIN, GAP_MAX, GAP_DEFAULT);
    var docFontEl = document.getElementById('settings-doc-font');
    if (docFontEl && !docFontEl.getAttribute('data-bound')) {
      docFontEl.setAttribute('data-bound', '1');
      docFontEl.addEventListener('change', function () {
        save(DOC_FONT_KEY, DOC_FONTS.hasOwnProperty(docFontEl.value) ? docFontEl.value : 'theme');
        apply();
      });
    }
    var fam = document.getElementById('settings-ui-font-family');
    if (fam && !fam.getAttribute('data-bound')) {
      fam.setAttribute('data-bound', '1');
      fam.addEventListener('change', function () {
        save(FAMILY_KEY, FAMILIES[fam.value] ? fam.value : 'system');
        apply();
      });
    }
  }
  function init() {
    apply();
    bind();
    /* 设置面板每次打开都会重置其它控件的值，这里在打开时再同步一次 */
    var dlg = document.getElementById('settings-editor');
    if (dlg && window.MutationObserver) {
      new window.MutationObserver(function () {
        if (!dlg.classList.contains('hidden')) { bind(); apply(); }
      }).observe(dlg, { attributes: true, attributeFilter: ['class'] });
    }
  }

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
