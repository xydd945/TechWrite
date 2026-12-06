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
  var LAYOUT_VERSION = 6; /* v6：修复前的停靠版本会把残缺布局（如 6 面板）存下来，升版强制丢弃重建 */
  var state = { api: null, root: null, active: false, moved: [], exitBtn: null, saved: null, stash: null, sweepTimer: null, components: {}, mediaStyle: null };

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
    { id: 'editor', title: '编辑区', node: 'workspace', extras: ['viewer-pane'] }
  ];

  function $(id) { return document.getElementById(id); }
  function available() { return !!(DV && (DV.createDockview || DV.DockviewComponent)); }

  /* 开启前先把全部面板节点登记一遍：dockview 可能在组件创建后被延迟销毁/移动，
     若只在 componentFactory 里记，漏记的节点退出时就没有还原依据。 */
  function rememberAll() {
    PANELS.forEach(function (p) {
      var node = $(p.node);
      if (node) remember(node, p.id);
    });
  }
  /* 只记录第一次搬运前的原位置：同一面板被拖到别的组时 componentFactory 会再搬一次，
     若每次都覆盖 parent，退出时就还原不回最初的容器。 */
  function remember(node, id) {
    for (var i = 0; i < state.moved.length; i += 1) {
      if (state.moved[i].node === node) {
        if (id && !state.moved[i].id) state.moved[i].id = id;
        return;
      }
    }
    state.moved.push({ id: id || '', node: node, parent: node.parentNode, next: node.nextSibling, hidden: node.classList.contains('hidden') });
  }
  function putBack(item) {
    try {
      var parent = item.parent;
      if (!parent) return;
      /* 原来的「下一个兄弟」可能也被搬走了，insertBefore 会抛 NotFoundError，
         直接放弃还原；这里退化成 appendChild。 */
      var next = item.next && item.next.parentNode === parent ? item.next : null;
      parent.insertBefore(item.node, next);
      item.node.classList.toggle('hidden', item.hidden);
    } catch (err) {}
  }
  function restore() {
    /* 不清空 moved：退出过程中 dockview 的 dispose 可能晚到，那时还要靠这份记录回家。
       下一次 enable() 会重置。 */
    state.moved.forEach(putBack);
  }
  function restoreNode(node) {
    for (var i = 0; i < state.moved.length; i += 1) {
      if (state.moved[i].node === node) { putBack(state.moved[i]); return; }
    }
  }
  /* dockview 把非活动标签的宿主节点留在内存里但移出文档（不触发 dispose），
     而产品代码大量 document.getElementById(...) 现查现用 → 拿到 null。
     这里对所有搬过的面板节点做一次连通性巡检：不在文档里的先放进隐藏暂存区。 */
  function sweepDetached() {
    var stash = state.stash;
    var activeId = '';
    try {
      var active = state.api && state.api.activePanel;
      activeId = active && (active.id || (active.api && active.api.id)) || '';
    } catch (err) { activeId = ''; }
    state.moved.forEach(function (item) {
      var node = item.node;
      if (!node || node.isConnected) return;
      /* 当前激活的面板必须挂回 dock 宿主，否则标签点开了却是空白。 */
      var comp = state.components[item.id];
      if (item.id && item.id === activeId && comp) { comp.attach(); return; }
      if (stash) stash.appendChild(node);
      else putBack(item);
    });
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
    var heldExtras = [];
    function attach() {
      if (!def) return;
      var node = $(def.node);
      if (!node) return;
      remember(node, def.id);
      node.classList.remove('hidden');
      el.appendChild(node);
      held = node;
      /* 编辑区里媒体预览（PDF/图片）是 #workspace 的兄弟节点 #viewer-pane，
         不一起搬进 dock 的话会被 body.dock-mode #main{display:none} 一起隐藏。 */
      (def.extras || []).forEach(function (extraId) {
        var extra = $(extraId);
        if (!extra) return;
        remember(extra, extraId);
        el.appendChild(extra);
        if (heldExtras.indexOf(extra) < 0) heldExtras.push(extra);
      });
    }
    function detachToStash() {
      var nodes = heldExtras.slice();
      if (held) nodes.push(held);
      nodes.forEach(function (node) {
        if (node.parentNode !== el) return;
        /* 不在停靠状态（退出流程中或已退出）时宿主随时会被移除，节点直接回原位，
           别放进即将消失的暂存区。 */
        if (!state.active) restoreNode(node);
        else if (state.stash) state.stash.appendChild(node);
        else el.removeChild(node);
      });
      held = null;
      heldExtras = [];
    }
    attach();
    var comp = { attach: attach, detach: detachToStash };
    if (def) state.components[def.id] = comp;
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
    /* 媒体预览（PDF/图片）的 #viewer-pane 会和编辑区一起被搬进 dock 宿主；
       这里就地注入覆盖样式，取消它的 fixed 定位改为铺满编辑区。放在 dock.js 里
       是为了不碰 app.css（该文件有别的线的未提交改动）。 */
    var mediaStyle = document.createElement('style');
    mediaStyle.id = 'dock-media-style';
    mediaStyle.textContent = '.dock-host>#viewer-pane{position:static!important;inset:auto!important;' +
      'flex:1 1 auto;width:100%;height:100%;min-height:0}';
    document.head.appendChild(mediaStyle);
    state.mediaStyle = mediaStyle;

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
    state.components = {};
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
      sweepDetached();
    });

    /* 标签被激活时把面板节点挂回宿主：dockview 会复用旧视图而不重新 init，
       若节点已被巡检放进暂存区，用户点开标签只会看到空白。 */
    if (state.api.onDidActivePanelChange) {
      state.api.onDidActivePanelChange(function (ev) {
        try {
          var panel = ev && ev.panel;
          var panelId = panel && (panel.id || (panel.api && panel.api.id));
          var comp = panelId && state.components[panelId];
          if (comp) window.requestAnimationFrame(function () { try { comp.attach(); } catch (err) {} });
        } catch (err) {}
      });
    }

    var restored = false;
    try {
      var raw = localStorage.getItem(LAYOUT_KEY);
      if (raw) {
        var rec = JSON.parse(raw);
        if (rec && rec.v === LAYOUT_VERSION && rec.json) {
          /* 完整性校验：面板集合必须覆盖全部 16 个。浮动组/异常关闭过的布局会少面板
             （实测浮动组之后重载只剩 14 个，terminal 与 agent 永久丢失），这类布局直接丢弃重建。 */
          var savedIds = rec.json.panels ? Object.keys(rec.json.panels) : [];
          var missing = PANELS.filter(function (p) { return savedIds.indexOf(p.id) < 0; });
          if (missing.length) {
            localStorage.removeItem(LAYOUT_KEY);
            try {
              if (window.console && console.warn) console.warn('[dock] 布局缺少面板，改为默认布局：' + missing.map(function (p) { return p.id; }).join(','));
            } catch (e1) {}
          } else {
            state.api.fromJSON(rec.json);
            restored = true;
          }
        } else {
          localStorage.removeItem(LAYOUT_KEY);
        }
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
      sweepDetached();
    });
    /* 非活动标签的面板宿主可能被 dockview 留在内存里（脱离文档），
       定时巡检把脱管节点放进暂存区，保证按 id 现查现用不会拿到 null。 */
    sweepDetached();
    if (state.sweepTimer) clearInterval(state.sweepTimer);
    state.sweepTimer = setInterval(sweepDetached, 600);
    try {
      exitBtn.textContent = '退出停靠布局 [' + (state.api.panels ? state.api.panels.length : '?') + ']' + (state.lastError ? ' E: ' + String(state.lastError).slice(0, 120) : '');
      exitBtn.style.maxWidth = '900px';
    } catch (e) {}
    state.active = true; /* 诊断 */
    try { localStorage.setItem('sf-desk-dock-enabled', '1'); } catch (e) {}
    return true;
  }

  function cleanupDom() {
    if (state.sweepTimer) { clearInterval(state.sweepTimer); state.sweepTimer = null; }
    if (state.exitBtn && state.exitBtn.parentNode) state.exitBtn.parentNode.removeChild(state.exitBtn);
    if (state.floatBtn && state.floatBtn.parentNode) state.floatBtn.parentNode.removeChild(state.floatBtn);
    state.exitBtn = null;
    state.floatBtn = null;
    if (state.root && state.root.parentNode) state.root.parentNode.removeChild(state.root);
    state.root = null;
    if (state.stash && state.stash.parentNode) state.stash.parentNode.removeChild(state.stash);
    state.stash = null;
    if (state.mediaStyle && state.mediaStyle.parentNode) state.mediaStyle.parentNode.removeChild(state.mediaStyle);
    state.mediaStyle = null;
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
