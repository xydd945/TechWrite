/* 停靠面板图片背景：离线 SVG 低可视度纹理预设 + 自定义本地图片。
   配置保存在 localStorage('sf-desk-panel-bg')，只影响面板底色层，不修改文档。 */
(function () {
  'use strict';
  if (!window.SF) window.SF = {};

  var KEY = 'sf-desk-panel-bg';
  var HOST_SEL = '.dock-host.dock-pane';
  var DEFAULTS = { scope: 'all', preset: '', image: '', opacity: 0.14 };
  var OPACITY_MIN = 0.04;
  var OPACITY_MAX = 0.5;

  var PRESETS = [
    { id: 'grid', name: '细网格', hint: '坐标纸般的细线网格', file: 'assets/panel-patterns/grid.svg', thumbSize: '40px 40px' },
    { id: 'dots', name: '微点阵', hint: '低干扰的细密点阵', file: 'assets/panel-patterns/dots.svg', thumbSize: '16px 16px' },
    { id: 'diagonal', name: '斜线', hint: '斜向细线纹理', file: 'assets/panel-patterns/diagonal.svg', thumbSize: '18px 18px' },
    { id: 'crosshatch', name: '交叉网', hint: '工程草图式的交叉细线', file: 'assets/panel-patterns/crosshatch.svg', thumbSize: '24px 24px' },
    { id: 'waves', name: '波纹', hint: '柔和的水波曲线', file: 'assets/panel-patterns/waves.svg', thumbSize: '70px 42px' },
    { id: 'hex', name: '蜂窝', hint: '轻量六边形网格', file: 'assets/panel-patterns/hex.svg', thumbSize: '36px 41.57px' },
    { id: 'carbon', name: '碳纤', hint: '碳纤维编织纹理', file: 'assets/panel-patterns/carbon.svg', thumbSize: '28px 28px' },
    { id: 'plus', name: '校准十字', hint: '坐标校准十字标记', file: 'assets/panel-patterns/plus.svg', thumbSize: '28px 28px' },
    { id: 'rings', name: '同心环', hint: '等距同心圆环', file: 'assets/panel-patterns/rings.svg', thumbSize: '44px 44px' },
    { id: 'brick', name: '砖纹', hint: '错缝排列的轻砖纹', file: 'assets/panel-patterns/brick.svg', thumbSize: '44px 22px' }
  ];

  var PANEL_NAMES = {
    files: '文件', outline: '大纲', figures: '图表', annot: '标注', terms: '术语',
    registers: '寄存器', annex: '附录', refs: '参考', editor: '编辑区', terminal: '终端',
    remote: '远程', agent: 'AI 助手', calc: 'DigCalulator', ziro: 'ZiroEDA', hdl: 'HDL View',
    kb: '图谱', git: 'Git'
  };

  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) return PRESETS[i];
    }
    return null;
  }

  function cleanImage(value) {
    var s = String(value == null ? '' : value).trim();
    if (!s || /[\r\n]/.test(s)) return '';
    if (/^(javascript|vbscript|file):/i.test(s)) return '';
    return s;
  }

  function normalize(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var scope = (typeof src.scope === 'string' && /^[A-Za-z0-9_-]+$/.test(src.scope)) ? src.scope : 'all';
    var preset = typeof src.preset === 'string' ? src.preset : '';
    if (preset && !presetById(preset)) preset = '';
    var image = cleanImage(src.image);
    if (preset) image = '';
    else if (image) preset = '';
    var op = Number(src.opacity);
    if (!isFinite(op)) op = DEFAULTS.opacity;
    if (op > 1) op = op / 100;
    if (op < OPACITY_MIN) op = OPACITY_MIN;
    if (op > OPACITY_MAX) op = OPACITY_MAX;
    op = Math.round(op * 100) / 100;
    return { scope: scope, preset: preset, image: image, opacity: op };
  }

  function clone(cfg) { return normalize({ scope: cfg.scope, preset: cfg.preset, image: cfg.image, opacity: cfg.opacity }); }

  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      return normalize(raw ? JSON.parse(raw) : null);
    } catch (e) {
      return clone(DEFAULTS);
    }
  }

  var saved = load();
  var draft = clone(saved);
  var settingsOpen = false;

  function cssUrl(value) {
    return 'url("' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '') + '")';
  }

  function resolveImageUrl(value) {
    var s = cleanImage(value);
    if (!s) return '';
    if (/^(?:https?:|data:|asset:)/i.test(s)) return s;
    try {
      if (window.SF && SF.api && typeof SF.api.convertFileSrc === 'function') {
        var converted = SF.api.convertFileSrc(s);
        if (converted) return String(converted);
      }
    } catch (e) {}
    return s;
  }

  function clearHost(host) {
    host.classList.remove('sf-panel-bg');
    host.removeAttribute('data-sf-bg-kind');
    host.removeAttribute('data-sf-preset');
    host.style.removeProperty('--sf-panel-bg-image');
    host.style.removeProperty('--sf-panel-bg-size');
    host.style.removeProperty('--sf-panel-bg-repeat');
    host.style.removeProperty('--sf-panel-bg-opacity');
  }

  function applyConfig(cfg) {
    var c = normalize(cfg);
    var hosts = document.querySelectorAll(HOST_SEL);
    for (var i = 0; i < hosts.length; i++) clearHost(hosts[i]);
    var kind = c.preset ? 'preset' : (c.image ? 'image' : '');
    if (!kind) return;
    var imageUrl = kind === 'image' ? resolveImageUrl(c.image) : '';
    if (kind === 'image' && !imageUrl) return;
    for (var j = 0; j < hosts.length; j++) {
      var host = hosts[j];
      var id = host.getAttribute('data-panel-id') || '';
      if (c.scope !== 'all' && c.scope !== id) continue;
      host.classList.add('sf-panel-bg');
      host.setAttribute('data-sf-bg-kind', kind);
      if (kind === 'preset') {
        host.setAttribute('data-sf-preset', c.preset);
      } else {
        host.style.setProperty('--sf-panel-bg-image', cssUrl(imageUrl));
        host.style.setProperty('--sf-panel-bg-size', 'cover');
        host.style.setProperty('--sf-panel-bg-repeat', 'no-repeat');
      }
      host.style.setProperty('--sf-panel-bg-opacity', String(c.opacity));
    }
  }

  function toast(message) {
    try { if (window.SF && typeof SF.toast === 'function') SF.toast(message); } catch (e) {}
  }

  function buildGallery() {
    var box = document.getElementById('panel-bg-presets');
    if (!box) return;
    box.textContent = '';
    function addButton(id, name, hint, file, thumbSize) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'panel-bg-preset';
      btn.setAttribute('data-preset', id);
      btn.title = hint ? (name + ' — ' + hint) : name;
      btn.setAttribute('aria-pressed', 'false');
      var thumb = document.createElement('span');
      thumb.className = 'panel-bg-thumb';
      if (file) {
        /* --sf-thumb 由 panel-bg.css 里的 ::after 使用，相对于 /css/ 解析 */
        thumb.style.setProperty('--sf-thumb', cssUrl('../' + file));
        if (thumbSize) thumb.style.setProperty('--sf-thumb-size', thumbSize);
      } else {
        thumb.classList.add('panel-bg-thumb-none');
        thumb.textContent = '无';
      }
      var cap = document.createElement('span');
      cap.className = 'panel-bg-preset-name';
      cap.textContent = name;
      btn.appendChild(thumb);
      btn.appendChild(cap);
      box.appendChild(btn);
    }
    addButton('', '无背景', '不设置面板纹理', '', '');
    for (var i = 0; i < PRESETS.length; i++) {
      var p = PRESETS[i];
      addButton(p.id, p.name, p.hint, p.file, p.thumbSize);
    }
    box.setAttribute('data-built', '1');
  }

  function panelNameList() {
    var out = [];
    var seen = {};
    try {
      if (window.SF && SF.dock && typeof SF.dock.abilityList === 'function') {
        var list = SF.dock.abilityList() || [];
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          if (!item || !item.id || seen[item.id]) continue;
          seen[item.id] = 1;
          out.push({ id: item.id, title: item.title || PANEL_NAMES[item.id] || item.id });
        }
      }
    } catch (e) {}
    if (!out.length) {
      for (var k in PANEL_NAMES) {
        if (Object.prototype.hasOwnProperty.call(PANEL_NAMES, k)) out.push({ id: k, title: PANEL_NAMES[k] });
      }
    }
    return out;
  }

  function fillScopes() {
    var sel = document.getElementById('panel-bg-scope');
    if (!sel) return;
    var cur = draft.scope || 'all';
    sel.textContent = '';
    var all = document.createElement('option');
    all.value = 'all';
    all.textContent = '全部面板';
    sel.appendChild(all);
    var list = panelNameList();
    var found = cur === 'all';
    for (var i = 0; i < list.length; i++) {
      var opt = document.createElement('option');
      opt.value = list[i].id;
      opt.textContent = list[i].title;
      sel.appendChild(opt);
      if (list[i].id === cur) found = true;
    }
    if (!found) {
      var extra = document.createElement('option');
      extra.value = cur;
      extra.textContent = cur;
      sel.appendChild(extra);
    }
    sel.value = cur;
  }

  function refreshControls() {
    buildGallery();
    fillScopes();
    var sel = document.getElementById('panel-bg-scope');
    if (sel) sel.value = draft.scope || 'all';
    var pct = Math.round((draft.opacity || DEFAULTS.opacity) * 100);
    var op = document.getElementById('panel-bg-opacity');
    if (op) op.value = String(pct);
    var opv = document.getElementById('panel-bg-opacity-val');
    if (opv) opv.textContent = pct + '%';
    var input = document.getElementById('panel-bg-image-path');
    if (input) input.value = draft.image || '';
    var box = document.getElementById('panel-bg-presets');
    if (box) {
      var btns = box.querySelectorAll('button[data-preset]');
      for (var i = 0; i < btns.length; i++) {
        var active = (btns[i].getAttribute('data-preset') || '') === (draft.preset || '');
        if (active) btns[i].classList.add('active'); else btns[i].classList.remove('active');
        btns[i].setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }
  }

  function bindControls() {
    var box = document.getElementById('panel-bg-presets');
    if (box && !box.getAttribute('data-bound')) {
      box.setAttribute('data-bound', '1');
      box.addEventListener('click', function (ev) {
        var el = ev.target;
        while (el && el !== box) {
          if (el.getAttribute && el.hasAttribute('data-preset')) {
            SF.panelBg.setPreset(el.getAttribute('data-preset') || '');
            return;
          }
          el = el.parentNode;
        }
      });
    }
    var scope = document.getElementById('panel-bg-scope');
    if (scope && !scope.getAttribute('data-bound')) {
      scope.setAttribute('data-bound', '1');
      scope.addEventListener('change', function () { SF.panelBg.setScope(scope.value); });
    }
    var op = document.getElementById('panel-bg-opacity');
    if (op && !op.getAttribute('data-bound')) {
      op.setAttribute('data-bound', '1');
      op.addEventListener('input', function () { SF.panelBg.setOpacity(op.value); });
    }
    var pick = document.getElementById('panel-bg-image-pick');
    if (pick && !pick.getAttribute('data-bound')) {
      pick.setAttribute('data-bound', '1');
      pick.addEventListener('click', function () { SF.panelBg.pickImage(); });
    }
    var applyBtn = document.getElementById('panel-bg-image-apply');
    if (applyBtn && !applyBtn.getAttribute('data-bound')) {
      applyBtn.setAttribute('data-bound', '1');
      applyBtn.addEventListener('click', function () {
        var input = document.getElementById('panel-bg-image-path');
        SF.panelBg.setImage(input ? input.value : '');
      });
    }
    var clearBtn = document.getElementById('panel-bg-clear');
    if (clearBtn && !clearBtn.getAttribute('data-bound')) {
      clearBtn.setAttribute('data-bound', '1');
      clearBtn.addEventListener('click', function () { SF.panelBg.clearBg(); });
    }
  }

  function syncSettings() {
    bindControls();
    buildGallery();
    draft = clone(saved);
    settingsOpen = true;
    applyConfig(draft);
    refreshControls();
    return clone(draft);
  }

  function saveFromSettings() {
    var next = normalize(draft);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch (e) {
      toast('保存面板背景失败：本地存储不可用');
      return false;
    }
    saved = next;
    draft = clone(saved);
    applyConfig(saved);
    return true;
  }

  function cancelDraft() {
    settingsOpen = false;
    draft = clone(saved);
    applyConfig(saved);
    refreshControls();
    return clone(saved);
  }

  function refresh() {
    bindControls();
    applyConfig(settingsOpen ? draft : saved);
    if (settingsOpen) refreshControls();
  }

  function setScope(value) {
    var v = typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value) ? value : 'all';
    draft.scope = v;
    applyConfig(draft);
    refreshControls();
  }

  function setPreset(id) {
    if (id && !presetById(id)) return false;
    draft.preset = id || '';
    if (draft.preset) draft.image = '';
    applyConfig(draft);
    refreshControls();
    return true;
  }

  function setImage(path) {
    var s = cleanImage(path);
    if (!s) { toast('请填写图片路径，或点击「选择图片…」'); return false; }
    draft.image = s;
    draft.preset = '';
    applyConfig(draft);
    refreshControls();
    return true;
  }

  function setOpacity(value) {
    var n = Number(value);
    if (!isFinite(n)) return;
    draft.opacity = normalize({ opacity: n }).opacity;
    applyConfig(draft);
    var pct = Math.round(draft.opacity * 100);
    var op = document.getElementById('panel-bg-opacity');
    if (op) op.value = String(pct);
    var opv = document.getElementById('panel-bg-opacity-val');
    if (opv) opv.textContent = pct + '%';
  }

  function clearBg() {
    draft.preset = '';
    draft.image = '';
    applyConfig(draft);
    refreshControls();
  }

  function pickImage() {
    if (window.SF && SF.api && typeof SF.api.pickImage === 'function') {
      try {
        return Promise.resolve(SF.api.pickImage()).then(function (path) {
          if (!path) return;
          var input = document.getElementById('panel-bg-image-path');
          if (input) input.value = path;
          setImage(path);
        }).catch(function () { toast('选择图片失败'); });
      } catch (e) {
        toast('选择图片失败');
        return null;
      }
    }
    toast('当前环境不支持选择图片，请直接填写图片路径');
    return null;
  }

  function installObservers() {
    var pending = false;
    function schedule() {
      if (pending) return;
      pending = true;
      var raf = window.requestAnimationFrame || function (fn) { return window.setTimeout(fn, 16); };
      raf(function () {
        pending = false;
        applyConfig(settingsOpen ? draft : saved);
      });
    }
    document.addEventListener('sf:dock-panel-shown', schedule);
    document.addEventListener('sf:panels-changed', function () {
      if (settingsOpen) refreshControls(); else applyConfig(saved);
      schedule();
    });
    if (window.MutationObserver) {
      try {
        var observer = new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var added = mutations[i].addedNodes;
            if (!added || !added.length) continue;
            for (var j = 0; j < added.length; j++) {
              var node = added[j];
              if (node.nodeType !== 1) continue;
              if ((node.classList && node.classList.contains('dock-host') && node.classList.contains('dock-pane')) ||
                  (node.querySelector && node.querySelector('.dock-host.dock-pane'))) {
                schedule();
                return;
              }
            }
          }
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
      } catch (e) {}
    }
  }

  function init() {
    bindControls();
    buildGallery();
    applyConfig(settingsOpen ? draft : saved);
    if (settingsOpen) refreshControls();
    installObservers();
  }

  SF.panelBg = {
    KEY: KEY,
    DEFAULTS: DEFAULTS,
    PRESETS: PRESETS,
    OPACITY_MIN: OPACITY_MIN,
    OPACITY_MAX: OPACITY_MAX,
    normalize: normalize,
    clone: clone,
    applyConfig: applyConfig,
    refresh: refresh,
    syncSettings: syncSettings,
    saveFromSettings: saveFromSettings,
    cancelDraft: cancelDraft,
    refreshControls: refreshControls,
    setScope: setScope,
    setPreset: setPreset,
    setImage: setImage,
    setOpacity: setOpacity,
    clearBg: clearBg,
    pickImage: pickImage,
    getSaved: function () { return clone(saved); },
    getDraft: function () { return clone(draft); },
    isSettingsOpen: function () { return settingsOpen; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
