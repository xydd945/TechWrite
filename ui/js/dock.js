/* TechWriter 停靠布局（1.26 实验）：用 dockview-core 把侧栏/终端/计算器/编辑器变成可拖拽、可浮动、可标签化的面板。
 *
 * 设计要点：
 * - 只“搬运”现有 DOM 节点，不重建业务界面：面板 id 与元素一一对应，搬过去后原逻辑（terminal.js / calc.js / app.js）继续工作。
 * - 关闭停靠布局时把节点放回原父节点并恢复 hidden，旧布局完全回到原样。
 * - 布局 JSON 存 localStorage（sf-desk-dock-layout），下次开启自动恢复。
 */
'use strict';
window.SF = window.SF || {};
window.SF.dock = (function () {
  var DV = window['dockview-core'] || null;
  var LAYOUT_KEY = 'sf-desk-dock-layout';
  var state = { api: null, root: null, moved: [], active: false };

  var PANELS = [
    { id: 'files', title: '文件', node: 'files-panel', group: 'left' },
    { id: 'outline', title: '大纲', node: 'outline-panel', group: 'left' },
    { id: 'figures', title: '图表', node: 'figures-panel', group: 'left' },
    { id: 'annot', title: '标注', node: 'annot-panel', group: 'left' },
    { id: 'terms', title: '术语', node: 'terms-panel', group: 'left' },
    { id: 'registers', title: '寄存器', node: 'registers-panel', group: 'left' },
    { id: 'annex', title: '附录', node: 'annex-panel', group: 'left' },
    { id: 'kb', title: '图谱', node: 'kb-panel', group: 'left' },
    { id: 'refs', title: '参考', node: 'refs-panel', group: 'left' },
    { id: 'git', title: 'Git', node: 'git-panel', group: 'left' },
    { id: 'remote', title: '远程', node: 'remote-panel', group: 'left' },
    { id: 'control', title: '控制', node: 'control-panel', group: 'right' },
    { id: 'agent', title: 'AI 助手', node: 'agent-panel', group: 'right' },
    { id: 'calc', title: '计算器', node: 'calc-modal', group: 'right' },
    { id: 'terminal', title: '终端', node: 'terminal-panel', group: 'bottom' },
    { id: 'editor', title: '编辑区', node: 'workspace', group: 'center', fixed: true }
  ];

  function $(id) { return document.getElementById(id); }
  function has() { return !!(DV && (DV.createDockview || DV.DockviewComponent)); }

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

  function defaultLayout() {
    function tabgroup(ids, size) {
      return { type: 'tabgroup', size: size, children: ids.map(function (id) { return { type: 'panel', id: id }; }) };
    }
    return {
      root: {
        type: 'row',
        children: [
          { type: 'column', size: 320, children: [tabgroup(['files', 'outline', 'figures', 'annot', 'terms', 'registers', 'annex', 'kb', 'refs', 'git', 'remote'])] },
          {
            type: 'column',
            children: [
              { type: 'panel', id: 'editor' },
              tabgroup(['terminal'], 260)
            ]
          },
          { type: 'column', size: 340, children: [tabgroup(['control', 'calc', 'agent'])] }
        ]
      }
    };
  }

  function rememberOriginal(node) {
    state.moved.push({ node: node, parent: node.parentNode, next: node.nextSibling, hidden: node.classList.contains('hidden') });
  }

  function adopt(node) {
    if (!node) return null;
    rememberOriginal(node);
    node.classList.remove('hidden');
    return node;
  }

  function restore() {
    state.moved.forEach(function (item) {
      try {
        if (item.parent) item.parent.insertBefore(item.node, item.next || null);
        item.node.classList.toggle('hidden', item.hidden);
      } catch (err) {}
    });
    state.moved = [];
  }

  function saveLayout() {
    if (!state.api) return;
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.api.toJSON())); } catch (err) {}
  }

  function enable() {
    if (state.active) return true;
    if (!has()) { if (SF.toast) SF.toast('停靠框架未加载（ui/vendor/dockview）'); return false; }
    var main = $('main');
    if (!main) return false;
    var root = document.createElement('div');
    root.id = 'dock-root';
    root.className = 'dock-root';
    document.body.appendChild(root);
    document.body.classList.add('dock-mode');
    state.root = root;
    var exitBtn = document.createElement('button');
    exitBtn.id = 'dock-exit';
    exitBtn.type = 'button';
    exitBtn.className = 'dock-exit';
    exitBtn.textContent = '退出停靠布局';
    exitBtn.title = '恢复原来的侧栏 / 底部终端布局';
    exitBtn.addEventListener('click', function () { disable(); });
    document.body.appendChild(exitBtn);
    state.exitBtn = exitBtn;

    var nodes = {};
    PANELS.forEach(function (p) { nodes[p.id] = adopt($(p.node)); });

    try {
      state.api = create(root, Object.assign({
        disableFloatingGroups: false,
        floatingGroupBounds: 'boundedWithinViewport',
        components: { panel: panelRenderer }
      }, themeOptions()));
    } catch (err) {
      document.body.classList.remove('dock-mode');
      if (root.parentNode) root.parentNode.removeChild(root);
      restore();
      if (SF.toast) SF.toast('停靠布局初始化失败：' + (err && err.message ? err.message : err));
      return false;
    }

    state.api.onDidLayoutChange(saveLayout);

    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch (err) {}
    var restored = false;
    if (saved) {
      try { state.api.fromJSON(saved); restored = true; } catch (err) { restored = false; }
    }
    if (!restored) {
      try { state.api.fromJSON(defaultLayout()); } catch (err) {
        PANELS.forEach(function (p) {
          if (p.fixed) return;
          try {
            state.api.addPanel({
              id: p.id,
              component: 'panel',
              title: p.title,
              params: { id: p.id }
            });
          } catch (e2) {}
        });
      }
    }

    state.active = true;
    if (SF.dock.onChange) SF.dock.onChange(true);
    return true;
  }

  function panelRenderer(params) {
    var def = PANELS.filter(function (p) { return p.id === params.id; })[0];
    var el = document.createElement('div');
    el.className = 'dock-panel-body';
    if (def) {
      var node = $(def.node);
      if (node) el.appendChild(node);
    }
    return {
      element: el,
      init: function () {},
      dispose: function () {}
    };
  }

  function disable() {
    if (!state.active) return;
    try { saveLayout(); } catch (err) {}
    try { if (state.api) state.api.dispose(); } catch (err) {}
    state.api = null;
    if (state.root && state.root.parentNode) state.root.parentNode.removeChild(state.root);
    state.root = null;
    document.body.classList.remove('dock-mode');
    if (state.exitBtn && state.exitBtn.parentNode) state.exitBtn.parentNode.removeChild(state.exitBtn);
    state.exitBtn = null;
    restore();
    state.active = false;
    if (SF.dock.onChange) SF.dock.onChange(false);
  }

  function toggle(force) {
    var want = typeof force === 'boolean' ? force : !state.active;
    return want ? enable() : (disable(), true);
  }

  function init() {
    if (!has()) return;
    var btn = document.getElementById('dock-toggle');
    if (btn) {
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', function () {
        var ok = toggle();
        if (ok) btn.setAttribute('aria-pressed', state.active ? 'true' : 'false');
      });
    }
    // 注册面板组件（dockview 通过 component 名找到反序列化模板）
    // 组件在 create 之后通过 api 使用，这里只暴露 renderer 供后续挂载。
    state.renderer = panelRenderer;
    // 主题切换时同步 dockview 主题
    if (window.MutationObserver) {
      new window.MutationObserver(function () {
        if (!state.active || !state.api) return;
        var opts = themeOptions();
        if (opts.theme && state.api.updateOptions) {
          try { state.api.updateOptions(opts); } catch (err) {}
        }
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    enable: enable,
    disable: disable,
    toggle: toggle,
    isActive: function () { return state.active; },
    available: has,
    renderer: panelRenderer
  };
})();
