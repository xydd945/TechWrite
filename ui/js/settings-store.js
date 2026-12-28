window.SF = window.SF || {};

(function () {
  'use strict';

  /* 统一设置存储（v1.32.6）：所有界面设置写进一个 JSON（localStorage `sf-desk-settings`），
     不再散落成十几个键。旧键首次加载时自动迁入；读写接口保持简单：
       SF.settings.get(key, fallback) / set(key, value) / all() / apply() */
  var KEY = 'sf-desk-settings';
  var DEFAULTS = {
    'sf-desk-panel-font': 13,
    'sf-desk-reg-font': 12,
    'sf-desk-ui-font-family': 'system',
    'sf-desk-menubar-font': 13,
    'sf-desk-panel-title-font': 12,
    'sf-desk-ui-font': 13,
    /* 渲染字体：theme = 跟随主题；其余为内置 Linux 字体族 */
    'sf-desk-doc-font': 'theme',
    /* X Server 自定义后端（空 = 内置 VcXsrv） */
    'sf-desk-xserver-cmd': '',
    'sf-desk-xserver-args': '',
    'sf-desk-xserver-profile': {},
    'sf-desk-xserver-autostart': false,
    /* 面板间隔：像素（单边内边距）。历史为 6px（面板间 12px），v1.32.6 默认减半为 3px。 */
    'sf-desk-dock-gap': 3,
    /* v1.42.0 D.1-B：底部状态栏性能 HUD 开关（on/off）。复用本 JSON，不另开 localStorage 键。 */
    'sf-desk-perf-hud': 'off'
  };

  function parse(raw) {
    try {
      var obj = JSON.parse(raw || '{}');
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (e) { return {}; }
  }

  var data = parse((function () {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  })());

  /* 旧键迁移：只在 JSON 里还没有该键时读取一次，不覆盖用户已保存的新值 */
  Object.keys(DEFAULTS).forEach(function (key) {
    if (data[key] !== undefined) return;
    try {
      var legacy = localStorage.getItem(key);
      if (legacy !== null && legacy !== '') data[key] = legacy;
    } catch (e) { /* ignore */ }
  });

  /* 缺省值落盘：get(key) 不传 fallback 时也能拿到默认，而不是 undefined */
  Object.keys(DEFAULTS).forEach(function (key) {
    if (data[key] === undefined) data[key] = DEFAULTS[key];
  });

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
  }
  save();

  function get(key, fallback) {
    var v = data[key];
    return v === undefined ? fallback : v;
  }
  function set(key, value) {
    data[key] = value;
    save();
  }
  function all() {
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) { out[k] = get(k, DEFAULTS[k]); });
    Object.keys(data).forEach(function (k) { out[k] = data[k]; });
    return out;
  }
  function gap() {
    var g = parseInt(get('sf-desk-dock-gap', 3), 10);
    if (!isFinite(g) || g < 0) g = 3;
    if (g > 12) g = 12;
    return g;
  }
  function apply() {
    document.documentElement.style.setProperty('--dock-gap', gap() + 'px');
  }

  apply();
  window.SF.settings = {
    KEY: KEY,
    DEFAULTS: DEFAULTS,
    get: get,
    set: set,
    all: all,
    gap: gap,
    apply: apply
  };
})();
