/* TechWriter 停靠布局（1.26 实验，dockview-core / MIT）
 *
 * 交互对齐 Smart UI 的 Docking Layout：
 * - 四条边的吸附落点由 dockview 内置（拖标签到边缘高亮）
 * - 浮动组（floating group）可拖动/缩放
 * - 布局 JSON 持久化（localStorage）
 * - 标签溢出由 dockview 的 overflow 处理
 *
 * 实现方式：只搬运现有 DOM 节点，不重建界面；关闭时还原父节点与 hidden。
 */
'use strict';
window.SF = window.SF || {};
window.SF.dock = (function () {
  var DV = window['dockview-core'] || null;
  var LAYOUT_KEY = 'sf-desk-dock-layout';
  var LAYOUT_VERSION = 5;
  var state = { api: null, root: null, active: false, moved: [], exitBtn: null, saved: null, stash: null };

  var PANELS = [
    { id: 'files', title: '文件', node: 'files-panel' },
    { id: 'outline', title: '大纲', node: 'outline-panel' },
    { id: 'figures', title: '图表', node: 'figures-panel' },
    { id: 'annot', title: '标注', node: 'annot-panel' },
    { id: 'terms', title: '术语', node: 'terms-panel' },
    { id: 'registers', title: '寄存器', node: 'registers-panel' },
    { id: 'annex', title: '附录', node: 'annex-panel' },
    { id: 'kb', title: '图谱', node: 'kb-panel' },
    { id: 'refs', title: '参考', node: 'refs-panel' },
    { id: 'git', title: 'Git', node: 'git-panel' },
    { id: 'remote', title: '远程', node: 'remote-panel' },
    { id: 'control', title: '控制', node: 'control-panel' },
    { id: 'agent', title: 'AI 助手', node: 'agent-panel' },
    { id: 'calc', title: '计算器', node: 'calc-modal' },
    { id: 'terminal', title: '终端', node: 'terminal-panel' },
    { id: 'editor', title: '编辑区', node: 'workspace' }
  ];

  function $(id) { return document.getElementById(id); }
  function available() { return !!(DV && (DV.createDockview || DV.DockviewComponent)); }

  /* 开启前先把全部面板节点登记一遍：dockview 可能在组件创建后被延迟销毁/移动，
     若只在 componentFactory 里记，漏记的节点退出时就没有还原依据。 */
  function rememberAll() {
    PANELS.forEach(function (p) {
      var node = $(p.node);
      if (node) remember(node);
    });
  }
  /* 只记录第一次搬运前的原位置：同一面板被拖到别的组时 componentFactory 会再搬一次，
     若每次都覆盖 parent，退出时就还原不回最初的容器。 */
  function remember(node) {
    for (var i = 0; i < state.moved.length; i += 1) {
      if (state.moved[i].node === node) return;
    }
    state.moved.push({ node: node, parent: node.parentNode, next: node.nextSibling, hidden: node.classList.contains('hidden') });
  }
  function restore() {
    state.moved.forEach(function (item) {
      try {
        var parent = item.parent;
        if (!parent) return;
        /* 原来的「下一个兄弟」可能也被搬走了，insertBefore 会抛 NotFoundError，
           直接放弃还原；这里退化成 appendChild。 */
        var next = item.next && item.next.parentNode === parent ? item.next : null;
        parent.insertBefore(item.node, next);
        item.node.classList.toggle('hidden', item.hidden);
      } catch (err) {}
    });
    state.moved = [];
  }

  /* dockview 在切换标签/回收面板时会销毁组件并把宿主节点移出文档；产品代码里大量
     document.getElementById(...) 按 id 现查现用，节点一旦脱离文档就查不到 → 触发
     「Cannot read properties of null」。所以 dispose 时把节点先搬进隐藏暂存区，
     保证在停靠模式存续期间所有面板节点始终 connected，重新挂载时再取回来。 */
  function componentFactory(options) {
    var id = (options && (options.id || options.name)) || '';
    var def = PANELS.filter(function (p) { return p.id === id; })[0];
    var el = document.createElement('div');
    el.className = 'dock-host dock-host-' + (def ? def.id : 'unknown');
    var held = null;
    function attach() {
      if (!def) return;
      var node = $(def.node);
      if (!node) return;
      remember(node);
      node.classList.remove('hidden');
      el.appendChild(node);
      held = node;
    }
    function detachToStash() {
      if (held && held.parentNode === el) {
        var stash = state.stash;
        if (stash) stash.appendChild(held);
        else el.removeChild(held);
      }
      held = null;
    }
    attach();
    return { element: el, init: function () { if (!held) attach(); }, dispose: detachToStash };
  }

  function create(el, options) {
    if (DV.createDockview) return DV.createDockview(el, options);
    var comp = new DV.DockviewComponent(el, options);
    if (comp.layout) comp.layout(el.clientWidth || 1200, el.clientHeight || 800);
    return comp;
  }

  function themeOptions() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    var theme = dark ? (DV.themeDark || DV.themeAbyss) : (DV.themeLight || DV.themeReplit);
    return theme ? { theme: theme } : {};
  }

  function buildDefaultLayout(api) {
    var opt = { component: "default" };
    function add(spec) { return api.addPanel(Object.assign({}, opt, spec)); }
    var files = add({ id: "files", title: "文件", params: { id: "files" }, position: { direction: "left", size: 320 } });
    [["outline","大纲"],["figures","图表"],["annot","标注"],["terms","术语"],["registers","寄存器"],["annex","附录"],["kb","图谱"],["refs","参考"],["git","Git"],["remote","远程"]].forEach(function (p) {
      add({ id: p[0], title: p[1], params: { id: p[0] }, position: { referencePanel: files, direction: "within" } });
    });
    var editor = add({ id: "editor", title: "编辑区", params: { id: "editor" }, position: { referencePanel: files, direction: "right" } });
    var control = add({ id: "control", title: "控制", params: { id: "control" }, position: { referencePanel: editor, direction: "right", size: 340 } });
    add({ id: "calc", title: "计算器", params: { id: "calc" }, position: { referencePanel: control, direction: "within" } });
    add({ id: "agent", title: "AI 助手", params: { id: "agent" }, position: { referencePanel: control, direction: "within" } });
    var terminal = add({ id: "terminal", title: "终端", params: { id: "terminal" }, position: { referencePanel: editor, direction: "below", size: 240 } });
    return { editor: editor, files: files, terminal: terminal, control: control };
  }
  function enable() {
    if (state.active) return true;
    if (!available()) { if (SF.toast) SF.toast('停靠框架未加载（ui/vendor/dockview）'); return false; }
    var host = document.createElement('div');
    host.id = 'dock-root';
    host.className = 'dock-root';
    document.body.appendChild(host);
    var stash = document.createElement('div');
    stash.id = 'dock-stash';
    stash.style.display = 'none';
    document.body.appendChild(stash);
    state.stash = stash;
    document.body.classList.add('dock-mode');

    var exitBtn = document.createElement('button');
    exitBtn.id = 'dock-exit';
    exitBtn.type = 'button';
    exitBtn.className = 'dock-exit';
    exitBtn.textContent = '退出停靠布局';
    exitBtn.title = '恢复原来的侧栏 / 底部终端布局';
    exitBtn.addEventListener('click', function () { disable(); });
    document.body.appendChild(exitBtn);
    state.exitBtn = exitBtn;

    var floatBtn = document.createElement('button');
    floatBtn.id = 'dock-float';
    floatBtn.type = 'button';
    floatBtn.className = 'dock-exit dock-float';
    floatBtn.textContent = '浮动当前面板';
    floatBtn.title = '把当前面板变成可拖动/缩放的浮动窗口';
    floatBtn.addEventListener('click', function () {
      try {
        var panel = state.api && state.api.activePanel;
        if (!panel || !state.api.addFloatingGroup) { if (SF.toast) SF.toast('当前没有可浮动的面板'); return; }
        var fw = Math.min(760, Math.round(window.innerWidth * 0.58));
        var fh = Math.min(460, Math.round(window.innerHeight * 0.55));
        state.api.addFloatingGroup(panel, { x: Math.max(24, window.innerWidth - fw - 48), y: Math.max(24, window.innerHeight - fh - 96), width: fw, height: fh });
      } catch (err) {
        if (SF.toast) SF.toast('浮动失败：' + (err && err.message ? err.message : err));
      }
    });
    document.body.appendChild(floatBtn);
    state.floatBtn = floatBtn;

    state.moved = [];
    rememberAll();
    state.root = host;
    try {
      state.api = create(host, Object.assign({
        createComponent: componentFactory,
        floatingGroupBounds: 'boundedWithinViewport',
        disableFloatingGroups: false
      }, themeOptions()));
    } catch (err) {
      cleanupDom();
      restore();
      if (SF.toast) SF.toast('停靠布局初始化失败：' + (err && err.message ? err.message : err));
      try { if (window.console && console.warn) console.warn('[dock] init failed:', err); } catch (e2) {}
      return false;
    }

    state.api.onDidLayoutChange(function () {
      try { state.saved = state.api.toJSON(); localStorage.setItem(LAYOUT_KEY, JSON.stringify({ v: LAYOUT_VERSION, json: state.saved })); } catch (err) {}
    });

    var restored = false;
    try {
      var raw = localStorage.getItem(LAYOUT_KEY);
      if (raw) {
        var rec = JSON.parse(raw);
        if (rec && rec.v === LAYOUT_VERSION && rec.json) { state.api.fromJSON(rec.json); restored = true; } else { localStorage.removeItem(LAYOUT_KEY); }
      }
    } catch (err) { restored = false; }
    if (!restored || !state.api.panels || state.api.panels.length === 0) {
      try { buildDefaultLayout(state.api); } catch (err) {
        state.lastError = (err && (err.stack || err.message)) || String(err);
      }
      if (!state.api.panels || state.api.panels.length === 0) state.lastError = state.lastError || 'addPanel 未创建任何面板';
    }

    try { if (state.api.layout) state.api.layout(host.clientWidth, host.clientHeight); } catch (err) {}
    window.requestAnimationFrame(function () {
      try { if (state.api && state.api.layout) state.api.layout(host.clientWidth, host.clientHeight); } catch (err) {}
    });
    try {
      exitBtn.textContent = '退出停靠布局 [' + (state.api.panels ? state.api.panels.length : '?') + ']' + (state.lastError ? ' E: ' + String(state.lastError).slice(0, 120) : '');
      exitBtn.style.maxWidth = '900px';
    } catch (e) {}
    state.active = true; /* 诊断 */
    try { localStorage.setItem('sf-desk-dock-enabled', '1'); } catch (e) {}
    return true;
  }

  function cleanupDom() {
    if (state.exitBtn && state.exitBtn.parentNode) state.exitBtn.parentNode.removeChild(state.exitBtn);
    if (state.floatBtn && state.floatBtn.parentNode) state.floatBtn.parentNode.removeChild(state.floatBtn);
    state.exitBtn = null;
    state.floatBtn = null;
    if (state.root && state.root.parentNode) state.root.parentNode.removeChild(state.root);
    state.root = null;
    if (state.stash && state.stash.parentNode) state.stash.parentNode.removeChild(state.stash);
    state.stash = null;
    document.body.classList.remove('dock-mode');
  }

  function disable() {
    if (!state.active) return;
    try { if (state.api) state.api.dispose(); } catch (err) {}
    state.api = null;
    cleanupDom();
    restore();
    state.active = false;
    try { localStorage.setItem('sf-desk-dock-enabled', '0'); } catch (e) {}
  }

  function toggle(force) {
    var want = typeof force === 'boolean' ? force : !state.active;
    if (want) return enable();
    disable();
    return true;
  }

  function init() {
    try {
      if (localStorage.getItem('sf-desk-dock-enabled') !== '0') {
        setTimeout(function () {
          if (state.active) return;
          var okAuto = false;
          try { okAuto = enable(); } catch (err) { okAuto = false; }
          if (!okAuto) {
            try { localStorage.setItem('sf-desk-dock-enabled', '0'); } catch (err) {}
            try { disable(); } catch (err) {}
          }
        }, 900);
      }
    } catch (e) {}
    var btn = document.getElementById('dock-toggle');
    if (btn) {
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', function () {
        var ok = toggle();
        if (ok) btn.setAttribute('aria-pressed', state.active ? 'true' : 'false');
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    enable: enable,
    disable: disable,
    toggle: toggle,
    isActive: function () { return state.active; },
    available: available
  };
})();
