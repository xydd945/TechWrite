/* 停靠工作区背景板：
   - 一张背景图片 / 矢量纹理铺满整个工作区底板（#dock-root::before），跨面板连续，不再逐面板裁切。
   - 每个停靠面板可单独调节透明度（面板表面 paper 色用 color-mix 透出背景板）。
   - 预设包含 20 套低可视度矢量纹理 + 1 张高分辨率芯片版图底图，支持虚化（blur）。
   配置保存在 localStorage('sf-desk-panel-bg')，图片本身不复制进工作区。 */
(function () {
  'use strict';
  if (!window.SF) window.SF = {};

  var KEY = 'sf-desk-panel-bg';
  var ROOT_SEL = '#dock-root';
  var HOST_SEL = '.dock-host.dock-pane';
  var DEFAULTS = { preset: '', image: '', opacity: 0.5, blur: 6, panelTransparency: 0.2, panels: {} };
  var OPACITY_MIN = 0.04;
  var OPACITY_MAX = 0.85;
  var BLUR_MIN = 0;
  var BLUR_MAX = 40;
  var PANEL_T_MIN = 0;
  var PANEL_T_MAX = 1;

  /* kind: 'pattern' = 随主题着色 / 平铺矢量纹理；'photo' = 彩色位图预设（cover 铺满，支持虚化） */
  var PRESETS = [
    { id: 'fpga-die', name: '芯片版图', hint: '彩色 FPGA 晶圆 / 版图高分辨率底图（可调虚化）', kind: 'photo', file: 'assets/panel-bg/fpga-die.jpg' },
    { id: 'grid', name: '细网格', hint: '坐标纸般的细线网格', kind: 'pattern', file: 'assets/panel-patterns/grid.svg', thumbSize: '40px 40px' },
    { id: 'dots', name: '微点阵', hint: '低干扰的细密点阵', kind: 'pattern', file: 'assets/panel-patterns/dots.svg', thumbSize: '16px 16px' },
    { id: 'diagonal', name: '斜线', hint: '斜向细线纹理', kind: 'pattern', file: 'assets/panel-patterns/diagonal.svg', thumbSize: '18px 18px' },
    { id: 'crosshatch', name: '交叉网', hint: '工程草图式的交叉细线', kind: 'pattern', file: 'assets/panel-patterns/crosshatch.svg', thumbSize: '24px 24px' },
    { id: 'waves', name: '波纹', hint: '柔和的水波曲线', kind: 'pattern', file: 'assets/panel-patterns/waves.svg', thumbSize: '70px 42px' },
    { id: 'hex', name: '蜂窝', hint: '轻量六边形网格', kind: 'pattern', file: 'assets/panel-patterns/hex.svg', thumbSize: '36px 41.57px' },
    { id: 'carbon', name: '碳纤', hint: '碳纤维编织纹理', kind: 'pattern', file: 'assets/panel-patterns/carbon.svg', thumbSize: '28px 28px' },
    { id: 'plus', name: '校准十字', hint: '坐标校准十字标记', kind: 'pattern', file: 'assets/panel-patterns/plus.svg', thumbSize: '28px 28px' },
    { id: 'rings', name: '同心环', hint: '等距同心圆环', kind: 'pattern', file: 'assets/panel-patterns/rings.svg', thumbSize: '44px 44px' },
    { id: 'brick', name: '砖纹', hint: '错缝排列的轻砖纹', kind: 'pattern', file: 'assets/panel-patterns/brick.svg', thumbSize: '44px 22px' },
    { id: 'graph', name: '坐标纸', hint: '粗细双级工程坐标纸', kind: 'pattern', file: 'assets/panel-patterns/graph.svg', thumbSize: '36px 36px' },
    { id: 'squarewave', name: '方波', hint: '数字逻辑方波与节点', kind: 'pattern', file: 'assets/panel-patterns/squarewave.svg', thumbSize: '56px 28px' },
    { id: 'sine', name: '正弦波', hint: '模拟正弦信号曲线', kind: 'pattern', file: 'assets/panel-patterns/sine.svg', thumbSize: '56px 28px' },
    { id: 'pcb', name: 'PCB 走线', hint: '45° 印制走线与过孔', kind: 'pattern', file: 'assets/panel-patterns/pcb.svg', thumbSize: '52px 52px' },
    { id: 'pads', name: '焊盘阵列', hint: 'BGA / 焊盘圆点阵列', kind: 'pattern', file: 'assets/panel-patterns/pads.svg', thumbSize: '40px 40px' },
    { id: 'tri', name: '三角网格', hint: '等距三角剖分网格', kind: 'pattern', file: 'assets/panel-patterns/tri.svg', thumbSize: '40px 34.6px' },
    { id: 'diamond', name: '菱形格', hint: '相交对角线菱形格', kind: 'pattern', file: 'assets/panel-patterns/diamond.svg', thumbSize: '32px 32px' },
    { id: 'ruler', name: '刻度尺', hint: '带刻度的工程标尺线', kind: 'pattern', file: 'assets/panel-patterns/ruler.svg', thumbSize: '44px 44px' },
    { id: 'weave', name: '斜编', hint: '人字斜编纹理', kind: 'pattern', file: 'assets/panel-patterns/weave.svg', thumbSize: '22px 22px' },
    { id: 'plaid', name: '格纹', hint: '宽窄相间的格纹', kind: 'pattern', file: 'assets/panel-patterns/plaid.svg', thumbSize: '36px 36px' }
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

  function clamp01(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    if (!isFinite(n)) return null;
    if (n > 1) n = n / 100;
    if (n < 0) n = 0;
    if (n > 1) n = 1;
    return Math.round(n * 100) / 100;
  }

  function normalizePanels(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (var k in raw) {
      if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      if (!/^[A-Za-z0-9_-]+$/.test(k)) continue;
      var v = clamp01(raw[k]);
      if (v === null) continue;
      out[k] = v;
    }
    return out;
  }

  function normalize(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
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
    var blur = Number(src.blur);
    if (!isFinite(blur)) blur = DEFAULTS.blur;
    if (blur < BLUR_MIN) blur = BLUR_MIN;
    if (blur > BLUR_MAX) blur = BLUR_MAX;
    blur = Math.round(blur);
    var panelT = clamp01(src.panelTransparency);
    if (panelT === null) panelT = DEFAULTS.panelTransparency;
    return {
      preset: preset,
      image: image,
      opacity: op,
      blur: blur,
      panelTransparency: panelT,
      panels: normalizePanels(src.panels)
    };
  }

  function clone(cfg) {
    var c = cfg || {};
    return normalize({
      preset: c.preset, image: c.image, opacity: c.opacity, blur: c.blur,
      panelTransparency: c.panelTransparency, panels: c.panels
    });
  }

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

  function clearRoot(root) {
    root.classList.remove('sf-dock-bg');
    root.removeAttribute('data-sf-bg-kind');
    root.removeAttribute('data-sf-preset');
    root.style.removeProperty('--sf-bg-image');
    root.style.removeProperty('--sf-bg-opacity');
    root.style.removeProperty('--sf-bg-blur');
    root.style.removeProperty('--sf-bg-scale');
  }

  function clearHost(host) {
    host.classList.remove('sf-panel-surface');
    host.classList.remove('sf-panel-bg');
    host.removeAttribute('data-sf-bg-kind');
    host.removeAttribute('data-sf-preset');
    host.removeAttribute('data-sf-panel-transparency');
    host.style.removeProperty('--sf-panel-surface-pct');
    host.style.removeProperty('--sf-panel-bg-opacity');
    host.style.removeProperty('--sf-panel-bg-image');
    host.style.removeProperty('--sf-panel-bg-size');
    host.style.removeProperty('--sf-panel-bg-repeat');
  }

  function applyConfig(cfg) {
    var c = normalize(cfg);
    var root = document.querySelector(ROOT_SEL);
    var hosts = document.querySelectorAll(HOST_SEL);
    for (var i = 0; i < hosts.length; i++) clearHost(hosts[i]);
    if (root) clearRoot(root);
    if (document.body) document.body.classList.remove('sf-dock-bg-on');

    var preset = c.preset ? presetById(c.preset) : null;
    var kind = preset ? (preset.kind || 'pattern') : (c.image ? 'image' : '');
    if (!kind) return;

    if (root) {
      root.classList.add('sf-dock-bg');
      var dataKind = kind === 'photo' ? 'photo' : (kind === 'pattern' ? 'preset' : 'image');
      root.setAttribute('data-sf-bg-kind', dataKind);
      if (preset) root.setAttribute('data-sf-preset', preset.id);
      root.style.setProperty('--sf-bg-opacity', String(c.opacity));
      /* 纹理预设保持清晰；图片/照片预设支持虚化，并用微放大补偿模糊边缘 */
      var blurPx = dataKind === 'preset' ? 0 : c.blur;
      root.style.setProperty('--sf-bg-blur', blurPx + 'px');
      root.style.setProperty('--sf-bg-scale', String(Number((1 + blurPx * 0.008).toFixed(3))));
      if (dataKind === 'image') {
        var imageUrl = resolveImageUrl(c.image);
        if (!imageUrl) {
          clearRoot(root);
          return;
        }
        root.style.setProperty('--sf-bg-image', cssUrl(imageUrl));
      }
    }

    if (document.body) document.body.classList.add('sf-dock-bg-on');
    for (var j = 0; j < hosts.length; j++) {
      var host = hosts[j];
      var id = host.getAttribute('data-panel-id') || '';
      var t = Object.prototype.hasOwnProperty.call(c.panels, id) ? c.panels[id] : c.panelTransparency;
      var surfacePct = Math.round((1 - t) * 100);
      host.classList.add('sf-panel-surface');
      host.setAttribute('data-sf-panel-transparency', String(t));
      host.style.setProperty('--sf-panel-surface-pct', surfacePct + '%');
    }
  }

  function toast(message) {
    try { if (window.SF && typeof SF.toast === 'function') SF.toast(message); } catch (e) {}
  }

  function buildGallery() {
    var box = document.getElementById('panel-bg-presets');
    if (!box) return;
    box.textContent = '';
    function addButton(id, name, hint, file, thumbSize, kind) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'panel-bg-preset';
      btn.setAttribute('data-preset', id);
      btn.title = hint ? (name + ' — ' + hint) : name;
      btn.setAttribute('aria-pressed', 'false');
      var thumb = document.createElement('span');
      thumb.className = 'panel-bg-thumb';
      if (!file) {
        thumb.classList.add('panel-bg-thumb-none');
        thumb.textContent = '无';
      } else if (kind === 'photo') {
        thumb.classList.add('panel-bg-thumb-photo');
        var img = document.createElement('img');
        img.src = file;
        img.alt = '';
        img.draggable = false;
        thumb.appendChild(img);
      } else {
        /* --sf-thumb 由 panel-bg.css 里的 ::after 使用，相对于 /css/ 解析 */
        thumb.style.setProperty('--sf-thumb', cssUrl('../' + file));
        if (thumbSize) thumb.style.setProperty('--sf-thumb-size', thumbSize);
      }
      var cap = document.createElement('span');
      cap.className = 'panel-bg-preset-name';
      cap.textContent = name;
      btn.appendChild(thumb);
      btn.appendChild(cap);
      box.appendChild(btn);
    }
    addButton('', '无背景', '不设置工作区背景板', '', '', '');
    for (var i = 0; i < PRESETS.length; i++) {
      var p = PRESETS[i];
      addButton(p.id, p.name, p.hint, p.file, p.thumbSize || '', p.kind);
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

  function panelTransparencyFor(id) {
    if (Object.prototype.hasOwnProperty.call(draft.panels, id)) return draft.panels[id];
    return draft.panelTransparency;
  }

  function renderPanelSliders() {
    var box = document.getElementById('panel-bg-panels');
    if (!box) return;
    var list = panelNameList();
    box.textContent = '';
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var row = document.createElement('div');
      row.className = 'panel-bg-panel-row';
      row.setAttribute('data-panel', item.id);
      var name = document.createElement('span');
      name.className = 'panel-bg-panel-name';
      name.textContent = item.title;
      name.title = item.title;
      var slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'panel-bg-panel-slider';
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.setAttribute('data-panel', item.id);
      slider.setAttribute('aria-label', item.title + ' 透明度');
      var out = document.createElement('output');
      out.className = 'panel-bg-panel-val';
      out.setAttribute('data-panel', item.id);
      var pct = Math.round(panelTransparencyFor(item.id) * 100);
      slider.value = String(pct);
      out.textContent = pct + '%';
      row.appendChild(name);
      row.appendChild(slider);
      row.appendChild(out);
      box.appendChild(row);
    }
  }

  function refreshControls() {
    buildGallery();
    renderPanelSliders();
    var pct = Math.round((draft.opacity || DEFAULTS.opacity) * 100);
    var op = document.getElementById('panel-bg-opacity');
    if (op) op.value = String(pct);
    var opv = document.getElementById('panel-bg-opacity-val');
    if (opv) opv.textContent = pct + '%';
    var blur = Math.round(draft.blur);
    var bl = document.getElementById('panel-bg-blur');
    if (bl) bl.value = String(blur);
    var blv = document.getElementById('panel-bg-blur-val');
    if (blv) blv.textContent = blur + 'px';
    var input = document.getElementById('panel-bg-image-path');
    if (input) input.value = draft.image || '';
    var box = document.getElementById('panel-bg-presets');
    if (box) {
      var btns = box.querySelectorAll('button[data-preset]');
      for (var i = 0; i < btns.length; i++) {
        var key = btns[i].getAttribute('data-preset') || '';
        var active;
        if (draft.preset) active = key === draft.preset;
        else if (draft.image) active = false;
        else active = key === '';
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
    var op = document.getElementById('panel-bg-opacity');
    if (op && !op.getAttribute('data-bound')) {
      op.setAttribute('data-bound', '1');
      op.addEventListener('input', function () { SF.panelBg.setOpacity(op.value); });
    }
    var bl = document.getElementById('panel-bg-blur');
    if (bl && !bl.getAttribute('data-bound')) {
      bl.setAttribute('data-bound', '1');
      bl.addEventListener('input', function () { SF.panelBg.setBlur(bl.value); });
    }
    var panelsBox = document.getElementById('panel-bg-panels');
    if (panelsBox && !panelsBox.getAttribute('data-bound')) {
      panelsBox.setAttribute('data-bound', '1');
      panelsBox.addEventListener('input', function (ev) {
        var el = ev.target;
        if (!el || !el.className || String(el.className).indexOf('panel-bg-panel-slider') < 0) return;
        var id = el.getAttribute('data-panel');
        SF.panelBg.setPanelTransparency(id, Number(el.value));
        var row = el.parentNode;
        var out = row && row.querySelector ? row.querySelector('output.panel-bg-panel-val') : null;
        if (out) out.textContent = Math.round(Number(el.value)) + '%';
      });
    }
    var resetPanels = document.getElementById('panel-bg-reset-panels');
    if (resetPanels && !resetPanels.getAttribute('data-bound')) {
      resetPanels.setAttribute('data-bound', '1');
      resetPanels.addEventListener('click', function () { SF.panelBg.resetPanels(); });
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
      toast('保存工作区背景失败：本地存储不可用');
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

  function setPreset(id) {
    if (id && !presetById(id)) return false;
    draft.preset = id || '';
    /* 选预设时清掉自定义图片；点「无背景」时同时清掉预设与自定义图片 */
    draft.image = '';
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

  function setBlur(value) {
    var n = Number(value);
    if (!isFinite(n)) return;
    draft.blur = normalize({ blur: n }).blur;
    applyConfig(draft);
    var bl = document.getElementById('panel-bg-blur');
    if (bl) bl.value = String(draft.blur);
    var blv = document.getElementById('panel-bg-blur-val');
    if (blv) blv.textContent = draft.blur + 'px';
  }

  function setPanelTransparency(id, value) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) return false;
    var pct = Number(value);
    if (!isFinite(pct)) return false;
    pct = Math.max(0, Math.min(100, Math.round(pct)));
    draft.panels[id] = pct / 100;
    applyConfig(draft);
    return true;
  }

  function resetPanels() {
    draft.panels = {};
    draft.panelTransparency = DEFAULTS.panelTransparency;
    applyConfig(draft);
    refreshControls();
    return true;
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
                  (node.id === 'dock-root') ||
                  (node.querySelector && node.querySelector('.dock-host.dock-pane, #dock-root'))) {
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
    BLUR_MIN: BLUR_MIN,
    BLUR_MAX: BLUR_MAX,
    PANEL_T_MIN: PANEL_T_MIN,
    PANEL_T_MAX: PANEL_T_MAX,
    normalize: normalize,
    clone: clone,
    applyConfig: applyConfig,
    refresh: refresh,
    syncSettings: syncSettings,
    saveFromSettings: saveFromSettings,
    cancelDraft: cancelDraft,
    refreshControls: refreshControls,
    setPreset: setPreset,
    setImage: setImage,
    setOpacity: setOpacity,
    setBlur: setBlur,
    setPanelTransparency: setPanelTransparency,
    resetPanels: resetPanels,
    clearBg: clearBg,
    pickImage: pickImage,
    getSaved: function () { return clone(saved); },
    getDraft: function () { return clone(draft); },
    isSettingsOpen: function () { return settingsOpen; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
