/* DigWriter 停靠布局（1.27 重构；dockview-core 8.11.1 / MIT，本地 vendor，离线）
 *
 * 设计要点（对应 docs/reports/2026-12-07-停靠布局重构需求规格.md 的 H1-H8）：
 *   1) 常驻渲染：createDockview({defaultRenderer:'always'})，dockview 把每个面板的内容留在
 *      DOM（.dv-render-overlay，非活动用 visibility:hidden 隐藏）→ 标签切换/拖拽期间
 *      N 个产品节点父链变更 = 0（H1/H5），不需要暂存区与巡检。
 *   2) 布局回调只置脏：onDidLayoutChange 里不读 DOM、不 toJSON、不写 localStorage（H4）；
 *      持久化由 scheduleSave() 300ms 防抖 + 宏任务完成，拖拽中 0 次写入（H3）。
 *   3) 无定时器巡检：没有 setInterval / 600ms 巡检；节点首次挂载由 componentFactory 与
 *      onDidActivePanelChange 驱动（事件驱动，H2）。
 *   4) 关闭可逆：关闭 = api.removePanel()，产品节点搬进常驻 #dock-hold（仍 connected），
 *      面板菜单可重开，hidden 集合写入持久化（H8）。
 *   5) 窗口只有一棵面板树。重建后通知各分组的可见标签，关闭的节点在 #dock-hold 等待复用。
 *
 * revealPanel 定位面板，openPanel / closePanel 控制显隐，isPanelVisible 查询当前是否可见。
 */
'use strict';
window.SF = window.SF || {};
window.SF.dock = (function () {
  var DV = window['dockview-core'] || null;
  var LAYOUT_KEY = 'sf-desk-dock-layout';
  // Independent of panel visibility. Layout records created before the
  // document desk can be restored intact when switching back.
  const deskChoice='sf-desk-workbench-mode';
  let undoLayouts={};
  const defaultKey='sf-desk-default-mode';
  function saveUndo(){undoLayouts[SF.deskState.mode()]=collectRecord();}
  function undoLayout(){
    const id=SF.deskState.mode(),layout=undoLayouts[id];
    if(!layout||!restoreWorkspaceLayout(layout))return false;
    delete undoLayouts[id];return true;
  }
  function preferredDesk(){
    try{return (localStorage.getItem(defaultKey)||localStorage.getItem(deskChoice))!=='panels';}catch{return true;}
  }
  function rememberMode(mode){
    localStorage.setItem(defaultKey,mode);
  }
  var LAYOUT_BAK = 'sf-desk-dock-layout.bak';
  // Preserve the pre-upgrade v7 snapshot for downgrade. Session data lives
  // separately in IndexedDB, never in this global bootstrap record.
  const bootstrap=()=>SF.layoutRecords(localStorage,LAYOUT_KEY+'.dual.1',
    r=>r?.v===7&&Array.isArray(r.hidden)&&!!r.grid?.grid?.root);

  var CUSTOM_KEY = 'sf-desk-dock-layouts';   /* 用户命名的布局方案集合 */
  var SCHEMA = 7;                 /* v7：grid + floats + hidden + maximized（B.6） */
  var SAVE_DEBOUNCE = 300;        /* 拖拽/缩放结束后 300ms 写 1 次（H3） */
  var DOCK_TOP = 40;              /* 顶部 chrome = 单行 titlebar 40px，与 ui/css/app.css 的 --chrome-h 同源（改则同改）；实际落点以 dockArea() 量测为准 */
  var FLOAT_INSET = 16;           /* 停靠区四边内缩 16px（VS Code spacing.size160，t20 规格） */
  var FLOAT_STACK_STEP = 32;      /* 浮窗层叠步长（标题栏 24 + 8 净空）；带回绕避免贴死角落 */
  var FLOAT_MIN_W = 320, FLOAT_MIN_H = 200;   /* 浮窗绝对下限，沿用现值 */
  var DRAG_CLASS = 'dock-dragging';

  var $ = function (id) { return document.getElementById(id); };

  function warn(msg, err) {
    try {
      if (window.console && console.warn) console.warn('[dock] ' + msg + (err ? '：' + (err.message || err) : ''));
    } catch (e) { /* ignore */ }
  }
  function toast(msg) {
    try { if (window.SF && SF.toast) SF.toast(msg); } catch (e) { /* ignore */ }
  }
  function clamp(n, min, max) {
    var v = Number(n);
    if (!isFinite(v)) v = min;
    return Math.min(max, Math.max(min, v));
  }

  /* ---------- 面板与分组蓝图（B.2：PANELS 里的面板一个不少） ---------- */
  var PANELS = [
    { id: 'files', title: '文件', node: 'files-panel', group: 'nav' },
    { id: 'figures', title: '图表', node: 'figures-panel', group: 'nav' },
    { id: 'annot', title: '标注', node: 'annot-panel', group: 'nav' },
    { id: 'terms', title: '术语', node: 'terms-panel', group: 'data' },
    { id: 'registers', title: '寄存器', node: 'registers-panel', group: 'data' },
    { id: 'annex', title: '附录', node: 'annex-panel', group: 'data' },
    { id: 'refs', title: '参考', node: 'refs-panel', group: 'data', floatable: true },
    { id: 'editor', title: '编辑区', node: 'workspace', group: 'editor',
      closable: true, floatable: true, minWidth: 520, minHeight: 320,
      extras: ['editor-tabstrip', 'viewer-pane', 'drawio-pane', 'circuit-pane'] },
    { id: 'terminal', title: '终端', node: 'terminal-panel', group: 'term', floatable: true, minHeight: 120 },
    { id: 'remote', title: '远程', node: 'remote-panel', group: 'term' },
    { id: 'agent', title: 'AI 助手', node: 'agent-panel', group: 'tools', floatable: true },
    { id: 'calc', title: '计算器', node: 'calc-modal', group: 'tools', floatable: true },
    { id: 'ziro', title: 'ZiroEDA', node: 'ziro-panel', group: 'tools', floatable: true },
    { id: 'hdl', title: '波形', node: 'hdl-panel', group: 'tools', floatable: true },
    { id: 'kb', title: '图谱', node: 'kb-panel', group: 'assets' },
    { id: 'git', title: 'Git', node: 'git-panel', group: 'assets' }
  ];
  var PANEL_ORDER = PANELS.map(function (p) { return p.id; });
  var PANEL_MAP = {};
  PANELS.forEach(function (p) { PANEL_MAP[p.id] = p; });

  /* v1.32.3：面板菜单的唯一事实源。menubar 不再维护自己的 PANELS 副本，
     每次打开菜单都从这里读标题与显隐，避免勾选状态与停靠区不一致。 */
  // Optional panels are registered lazily. Existing layouts and built-in
  // presets retain their original set of open tools.
  function registerView({id,title,node,group='tools',preserveFrame=false}){
    if(!/^(?:lab|ext)-[a-z0-9-]{1,58}$/.test(id)||!Object.hasOwn(GROUPS,group)||
       !node?.id||!node.isConnected||!title||title.length>80)return false;
    const known=defOf(id);
    if(known){
      if(!known.optional||known.node!==node.id)return false;
      known.title=title;syncPanelTitles();broadcastPanels();return true;
    }
    const def={id,title,node:node.id,group,optional:true,floatable:true};
    PANELS.push(def);PANEL_ORDER.push(id);PANEL_MAP[id]=def;
    GROUPS[group].panels.push(id);
    if(preserveFrame)frameOwners[id]=[def.node];
    state.hidden[id]=true;
    remember(node,id);
    broadcastPanels();
    return true;
  }

  function unregisterView(id){
    if(SF.screens?.has(id))SF.screens.collect(id);
    const def=defOf(id);
    if(!def?.optional)return false;
    if(panelOf(id)&&!closePanel(id))return false;
    const node=$(def.node);
    const drop=(list,value)=>{const i=list.indexOf(value);if(i>=0)list.splice(i,1);};
    drop(PANELS,def);drop(PANEL_ORDER,id);drop(GROUPS[def.group].panels,id);
    state.origins=state.origins.filter(rec=>rec.node!==node);
    for(const rec of state.origins)if(rec.next===node)rec.next=null;
    delete PANEL_MAP[id];delete state.hidden[id];delete frameOwners[id];
    delete state.pending[id];delete state.attachFns[id];delete state.hosts[id];
    node?.remove();broadcastPanels();scheduleSave(0);return true;
  }

  const external=id=>!!SF.screens?.has(id);
  const isRail=id=>id==='remote'&&(!!state.contentReturn||!!SF.layoutStudio)&&!!SF.terminalRail&&!external(id);
  const panelOpen=id=>id==='outline'?panelOpen('files')&&!!SF.fileOutline?.expanded():isRail(id)?SF.terminalRail.shown():external(id)||!!panelOf(id)&&!state.hidden[id];
  function publicPanels() {
    return PANELS.filter(function (d) { return d.closable !== false&&(!SF.layoutStudio||!['agent','remote','lab-make-output'].includes(d.id)); }).map(function (d) {
      return { id:d.id,title:isRail(d.id)?'远程侧栏':d.title,hidden:!panelOpen(d.id) };
    });
  }
  function broadcastPanels() {
    try {
      if (typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('sf:panels-changed'));
    } catch (err) { /* ignore */ }
  }

  var GROUPS = {
    nav: { label: '导航', panels: ['files', 'figures', 'annot'] },
    data: { label: '数据', panels: ['terms', 'registers', 'annex', 'refs'] },
    editor: { label: '编辑区', panels: ['editor'] },
    term: { label: '终端', panels: ['terminal', 'remote'] },
    tools: { label: '工具', panels: ['agent', 'calc', 'ziro', 'hdl'] },
    assets: { label: '资源', panels: ['kb', 'git'] }
  };
  var GROUP_ORDER = ['nav', 'data', 'editor', 'term', 'tools', 'assets'];

  /* v1.42.0 D.1-C（B-26 收口）：能力清单 = 「有哪些面板、属于哪组、当前开没开」的唯一取数口径。
     只读导出：不碰 PANELS / GROUPS 的结构（改结构会牵动面板重建路径），也不写任何持久化键。
     取数口径与 publicPanels()（:80-84）一致：open = 面板存在 且 不在 hidden 集合里。 */
  function abilityList() {
    const ids=new Set(publicPanels().map(p=>p.id));
    return PANELS.filter(d=>ids.has(d.id)).map(function (d) {
      var g = GROUPS[d.group];
      return {
        id: d.id,
        title: d.title,
        group: d.group,
        groupLabel: g ? g.label : '',
        open: panelOpen(d.id),
        closable: d.closable !== false,
        floatable: d.floatable === true
      };
    });
  }

  /* 三方自检（停靠蓝图 / 菜单条目 / 设置行）：只比对，不修数据。
     menuItems 走菜单自己的取数（menubar.js 的 panelItems → panelList），
     settingsRows 走设置段真实渲染出来的行；两者都带运行时守卫（menubar.js 在本文件之后加载）。 */
  function abilityAudit() {
    var list = abilityList();
    var seen = {};
    var duplicates = [];
    var missingMeta = [];
    list.forEach(function (a) {
      if (!a.title) missingMeta.push(a.id + ':title');
      if (!a.groupLabel) missingMeta.push(a.id + ':group');
      if (seen[a.id]) {
        if (duplicates.indexOf(a.id) < 0) duplicates.push(a.id);
      }
      seen[a.id] = true;
    });
    /* GROUPS 声明的成员（按 GROUP_ORDER 展开）与 PANELS 实际分组双向比对 */
    var declared = [];
    GROUP_ORDER.forEach(function (key) {
      var g = GROUPS[key];
      if (!g) { missingMeta.push('group:' + key); return; }
      (g.panels || []).forEach(function (id) {
        if(!SF.layoutStudio||!['remote','agent','lab-make-output'].includes(id))declared.push(id);
      });
    });
    Object.keys(GROUPS).forEach(function (key) {
      if (GROUP_ORDER.indexOf(key) < 0) missingMeta.push('group-order:' + key);
    });
    var orphans = [];
    list.forEach(function (a) {
      if (declared.indexOf(a.id) < 0 && orphans.indexOf(a.id) < 0) orphans.push(a.id);
    });
    declared.forEach(function (id) {
      if (!seen[id]) missingMeta.push('group-panel:' + id);
    });
    var menuItems = 0;
    try {
      if (window.SF && SF.cmdPalette && SF.cmdPalette.panelCount) menuItems = SF.cmdPalette.panelCount();
      else menuItems = publicPanels().length;
    } catch (err) { menuItems = -1; }
    var settingsRows = 0;
    try {
      if (window.SF && SF.ability && SF.ability.ensureSection) SF.ability.ensureSection();
      settingsRows = document.querySelectorAll('#settings-editor section[data-section="abilities"] .ability-row').length;
    } catch (err) { settingsRows = -1; }
    return {
      ok: list.length === publicPanels().length && Object.keys(GROUPS).length === 6 && menuItems === list.length &&
        settingsRows === list.length && !orphans.length && !missingMeta.length && !duplicates.length,
      panels: list.length,
      groups: Object.keys(GROUPS).length,
      menuItems: menuItems,
      settingsRows: settingsRows,
      orphans: orphans,
      missingMeta: missingMeta,
      duplicates: duplicates
    };
  }

  /* 各组在骨架里的相对位置：重开面板时用来找锚点。
     不能一律用 direction:'within'——组里最后一个面板被关掉后组就没了，
     此时 firstPresent() 会退到别组的第一个面板，把重开的面板塞进无关的组。 */
  var GROUP_PLACE = {
    nav: { ref: '', dir: 'right' },        /* 最左，没有左邻居 */
    editor: { ref: 'nav', dir: 'right' },
    tools: { ref: 'editor', dir: 'right' },
    data: { ref: 'nav', dir: 'below' },
    term: { ref: 'data', dir: 'right' },
    assets: { ref: 'term', dir: 'right' }
  };

  /* B.4：预设 = 固定 6 组骨架 + 每组激活面板 + 尺寸；moves 把某面板移到目标组 */
  var PRESETS = {
    writing: {
      label: '写作', left: 0, right: 0, term: 0, moves: {},
      active: { nav: 'files', data: 'terms', editor: 'editor', term: 'terminal', tools: 'agent', assets: 'kb' }
    },
    proof: {
      label: '校对', left: 340, right: 300, term: 120, moves: { annot: 'data' },
      active: { nav: 'files', data: 'annot', editor: 'editor', term: 'terminal', tools: 'agent', assets: 'kb' }
    },
    coding: {
      label: '编码', left: 320, right: 320, term: 320, moves: { git: 'tools' },
      active: { nav: 'files', data: 'registers', editor: 'editor', term: 'terminal', tools: 'git', assets: 'kb' }
    },
    /* 硬件开发：AI + ZiroEDA + Git 同屏。骨架只有 6 个位置，所以把 AI 面板挪到左列，
       右上给 ZiroEDA、右下给 Git —— 三件套一眼全在，编辑区留在中间。 */
    hw: {
      label: '硬件开发', left: 380, right: 440, term: 180,
      moves: { agent: 'nav' },
      active: { nav: 'agent', data: 'refs', editor: 'editor', term: 'terminal', tools: 'ziro', assets: 'git' }
    },
    /* RTL 设计：AI | 编辑区 | HDL IDE（工程 / 电路图 / 波形三页） + 图谱。
       「电路仿真」就在 HDL IDE 里（电路图页与波形页），不再单开一个面板。 */
    rtl: {
      label: 'RTL 设计', left: 360, right: 480, term: 200,
      moves: { agent: 'nav' },
      active: { nav: 'agent', data: 'registers', editor: 'editor', term: 'terminal', tools: 'hdl', assets: 'kb' }
    },
    /* 波形验证：右列放宽给 HDL IDE（波形页占地方），左列回到大纲，数据组给寄存器。 */
    verif: {
      label: '波形验证', left: 320, right: 540, term: 220,
      moves: { agent: 'nav' },
      active: { nav: 'files', data: 'registers', editor: 'editor', term: 'terminal', tools: 'hdl', assets: 'kb' }
    }
  };
  var PRESET_ORDER = ['writing', 'proof', 'coding', 'hw', 'rtl', 'verif'];

  /* PKG-3/3B：主界面常驻的视图入口。渲染/源码/并排三个按钮原本只存在于 #control-panel，
     而 #control-panel 是 tools 组的一个面板——tools 组切到别的标签后就看不到视图入口
     （F-07 / H3）。这里在工具条做一组同语义的分段按钮。 */
  var VIEW_MODES = [
    { id: 'wysiwyg', label: '渲染', title: '渲染视图（所见即所得）' },
    { id: 'source', label: '源码', title: '源码视图' },
    { id: 'split', label: '并排', title: '并排视图（源码 + 预览）' }
  ];

  var state = {
    contentReturn: null,
    api: null,
    root: null,
    hold: null,
    tools: null,
    exitBtn: null,
    floatBtn: null,
    maxBtn: null,
    viewBtns: [],
    active: false,
    building: false,
    rebuilding: false,
    dragging: false,
    sashDragging: false,
    preset: 'writing',
    custom: '',
    hidden: {},
    maximized: null,
    origins: [],
    hosts: {},
    attachFns: {},
    pending: {},
    menus: { panels: null, presets: null, float: null, tab: null, open: '' },
    saveTimer: 0,
    saveUrgent: false,
    presetGuard: 0,
    dirty: false,
    stats: { saves: 0, toJSON: 0, scheduled: 0, moves: 0, restoreFailures: 0 },
    observers: [],
    keyHandler: null,
    resizeRaf: 0,
    lastEditorMinH: 0,
    /* v1.32.0 D.3：会话内单步 undo —— 用户主动关闭浮窗时记 { id, ids, rect, at }，
       「面板 ▾」重开命中则恢复浮动态与原位置。不持久化（不改 SCHEMA v7），刷新即失效。 */
    lastFloatClosed: null
  };

  function defOf(id) { return Object.hasOwn(PANEL_MAP, id) ? PANEL_MAP[id] : null; }
  function available() { return !!(DV && (DV.createDockview || DV.DockviewComponent)); }
  function apiPanels() { return (state.api && state.api.panels) || []; }
  function panelOf(id) {
    var list = apiPanels();
    for (var i = 0; i < list.length; i += 1) if (list[i].id === id) return list[i];
    return null;
  }
  function activePanelId() {
    var p = state.api && state.api.activePanel;
    return p ? p.id : '';
  }
  function isFloating(panel) {
    return !!(panel && panel.api && panel.api.location && panel.api.location.type === 'floating');
  }

  /* ---------- 原始位置记录与还原（C.10） ---------- */
  function remember(node, id) {
    for (var i = 0; i < state.origins.length; i += 1) {
      if (state.origins[i].node === node) {
        if (id && !state.origins[i].id) state.origins[i].id = id;
        return state.origins[i];
      }
    }
    var parent = node.parentNode;
    var index = 0;
    if (parent) {
      var kids = parent.children || [];
      for (var k = 0; k < kids.length; k += 1) if (kids[k] === node) { index = k; break; }
    }
    var rec = {
      id: id || '',
      node: node,
      parent: parent,
      next: node.nextSibling,
      index: index,
      hidden: node.classList.contains('hidden')
    };
    state.origins.push(rec);
    return rec;
  }
  function rememberAll() {
    PANELS.forEach(function (def) {
      var node = $(def.node);
      if (node) remember(node, def.id);
      (def.extras || []).forEach(function (extraId) {
        var extra = $(extraId);
        if (extra) remember(extra, extraId);
      });
    });
  }
  /* 反序还原：后搬走的先回家，记录里的 nextSibling 此时才可能已归位（L10/F-16）。
     失败不再静默：记录并 console.warn。 */
  function restoreOrigins() {
    headerObserver?.disconnect();
    tabRows.clear();
    var list = state.origins.slice().sort(function (a, b) { return (b.index || 0) - (a.index || 0); });
    var failed = [];
    list.forEach(function (rec) {
      var node = rec.node;
      if (!node) return;
      var parent = rec.parent;
      if (!parent || !parent.isConnected) { failed.push(rec.id || '?'); return; }
      try {
        var next = rec.next && rec.next.parentNode === parent ? rec.next : null;
        parent.insertBefore(node, next);
        if (rec.hidden) node.classList.add('hidden');
        else node.classList.remove('hidden');
      } catch (err) {
        failed.push(rec.id || '?');
        warn('还原 ' + (rec.id || '?') + ' 失败', err);
      }
    });
    state.stats.restoreFailures = failed.length;
    if (failed.length) warn('退出还原失败的面板：' + failed.join(','));
    return failed;
  }

  // An iframe loses its browsing context the moment its parent is detached.
  // Dockview removes the renderer *before* calling dispose. Park the three
  // frame owners atomically at the synchronous layout boundary instead.
  const frameOwners = {editor:['drawio-pane','circuit-pane'],ziro:['ziro-panel']};
  function bindFrameMoves(api) {
    if (!state.hold?.moveBefore || !api.onWillMutateLayout || !api.onDidMutateLayout) return;
    api.onWillMutateLayout(function (event) {
      if (!['clear','load','remove'].includes(event.kind) || !state.hold?.isConnected) return;
      for (const [id,owners] of Object.entries(frameOwners)) {
        const host=state.hosts[id];
        if (!host?.isConnected) continue;
        for (const owner of owners) {
          const pane=$(owner);
          if (!pane || !host.contains(pane)) continue;
          state.hold.moveBefore(pane,null);
          state.pending[id]=true;
        }
      }
    });
    api.onDidMutateLayout(function () {
      for (const id of Object.keys(frameOwners)) {
        if (state.pending[id] && panelOf(id) && state.hosts[id]?.isConnected) state.attachFns[id]?.();
      }
    });
  }
  function appendPane(parent,node) {
    if (node.isConnected && parent.isConnected && parent.moveBefore) parent.moveBefore(node,null);
    else parent.appendChild(node);
  }

  /* ---------- 面板宿主（常驻：产品节点只搬 1 次） ---------- */
  /* componentFactory：一次创建 .dock-host 常驻宿主，产品节点只进一次；
     panel 关闭时节点搬进 #dock-hold（仍 connected），重开时再取回。 */
  function createComponent(options) {
    var id = '';
    try {
      id = (options && (options.id || options.name || (options.params && options.params.id))) || '';
    } catch (e) { id = ''; }
    var def = defOf(id) || { id: id, title: id, node: '' };
    var host = document.createElement('div');
    host.className = 'dock-host dock-pane dock-host-' + (def.id || 'unknown');
    host.setAttribute('data-panel-id', def.id || 'unknown');
    if (SF.panelBg && SF.panelBg.mount) SF.panelBg.mount(host);
    SF.panelOptions?.mount(host);
    var body = document.createElement('div');
    body.className = 'dock-pane-body';
    host.appendChild(body);
    var attached = false;

    function attach() {
      if (!def.node) return false;
      if (external(def.id)) {delete state.pending[def.id];return true;}
      if (attached && body.firstChild && !state.pending[def.id]) return true;
      // onDidRemovePanel can fire before the renderer is disposed.
      if (attached && frameOwners[def.id] && (!panelOf(def.id) || state.hidden[def.id])) return false;
      // A newly created host is initially detached. Waiting for its first
      // connection allows a state-preserving move in both directions.
      if (frameOwners[def.id] && body.moveBefore && !body.isConnected) {
        state.pending[def.id]=true;
        return false;
      }
      var node = $(def.node);
      if (!node) { state.pending[def.id] = true; return false; }
      remember(node, def.id);
      /* 编辑区的 #workspace 是否可见由 app.js viewChrome() 按当前文档类型决定
         （PDF/drawio/电路打开时它必须保持 hidden）。这里若无条件去掉 hidden，
         布局重建（重置布局/切预设）或面板重挂后会把 Markdown 编辑区与 PDF 叠在一起，
         挤压 PDF 视口。其余面板由各自分组控制可见性。 */
      if (def.id !== 'editor') node.classList.remove('hidden');
      if (node.parentNode !== body) appendPane(body,node);
      (def.extras || []).forEach(function (extraId) {
        var extra = $(extraId);
        if (!extra) return;
        remember(extra, extraId);
        if (extra.parentNode === body) return;
        /* tab 条是编辑面板的第一行，必须插到面板体最前面；
           其余 extras（viewer/drawio/circuit）是绝对定位覆盖层，追加即可。 */
        if (extraId === 'editor-tabstrip') body.insertBefore(extra, body.firstChild);
        else appendPane(body,extra);
      });
      attached = true;
      delete state.pending[def.id];
      state.stats.moves += 1;
      return true;
    }
    function detachToHold() {
      var nodes = Array.prototype.slice.call(body.childNodes);
      nodes.forEach(function (node) {
        if (state.hold) appendPane(state.hold,node);
        else {
          for (var i = 0; i < state.origins.length; i += 1) {
            if (state.origins[i].node === node && state.origins[i].parent) {
              state.origins[i].parent.appendChild(node);
              break;
            }
          }
        }
      });
      attached = false;
      /* 宿主已被 dockview 销毁：注册表必须一并摘掉，否则 finishAttach() 会把节点
         重新塞回这个已脱离文档的宿主（表现为面板节点 connected=false）。 */
      if (state.hosts[def.id] === host) delete state.hosts[def.id];
      if (state.attachFns[def.id] === attach) delete state.attachFns[def.id];
      delete state.pending[def.id];
    }

    attach();
    state.hosts[def.id] = host;
    state.attachFns[def.id] = attach;
    return {
      element: host,
      init: function () { attach(); },
      dispose: detachToHold
    };
  }

  /* 一次性补齐尚未挂载的产品节点（动态创建的 #agent-panel 等） */
  function finishAttach() {
    Object.keys(state.attachFns).forEach(function (id) {
      try { state.attachFns[id](); } catch (err) { warn('attach ' + id, err); }
    });
  }

  /* ---------- 尺寸（B.3） ----------
     断点只影响 build-time 的列宽/约束，不做骨架重建（重建会搬面板节点，违反 H1）：
       ≥1360   → 左 320 / 右 340 / 编辑区最小 520
       1100-1359 → 左 296 / 右 300 / 编辑区最小 520
       <1100（compact）→ 左 264 / 右 268 / 编辑区最小 420
       两列 + 编辑区最小宽超出视口 → 收成 240 / 260（940 及以下）
     R13：编辑区最小高不写死 320，按 min(320, round(H×0.58)) 随窗高降级
          （940×600 → H=508 → 295），避免最小窗口物理上不可达。 */
  function layoutMetrics() {
    var vw = Math.max(720, window.innerWidth || 1280);
    var vh = Math.max(420, (window.innerHeight || 800) - DOCK_TOP);
    var compact = vw < 1100;
    var left = compact ? 264 : (vw >= 1360 ? 320 : 296);
    var right = compact ? 268 : (vw >= 1360 ? 340 : 300);
    var editorMin = compact ? 420 : 520;
    if (left + right + editorMin > vw) { left = 240; right = 260; }
    var editorMinH = Math.min(320, Math.round(vh * 0.58));
    var navH = Math.max(200, Math.round(vh * 0.55));
    var dataH = Math.max(160, vh - navH);
    var termH = clamp(220, 120, Math.round(vh * 0.4));
    var toolsH = Math.max(220, Math.round(vh * 0.6));
    var assetsH = Math.max(160, vh - toolsH);
    return {
      vw: vw, vh: vh, compact: compact,
      left: left, right: right, editorMin: editorMin, editorMinH: editorMinH,
      /* editorSpan = 建 editor 分组时一次性分给「编辑区 + 工具列」的宽度（dockview 首个分组
         的 initialWidth 不生效，必须靠后建的分组切出来：editor 先吃 editorSpan，tools 再切 right）；
         editorW = 编辑区最终宽 = vw-left-right —— dockview 8.11.1 的 sash 是覆盖层不占布局，
         所以这里不减 sash（规格 B.3 的 772 是「减 2×4px」的旧口径，实际是 780/684/492/440）。 */
      editorSpan: Math.max(320, vw - left),
      editorW: Math.max(0, vw - left - right),
      navH: navH, dataH: dataH,
      termH: termH, toolsH: toolsH, assetsH: assetsH
    };
  }

  function membershipFor(preset) {
    var map = {};
    PANELS.forEach(function (p) {
      var moved = preset && preset.moves && preset.moves[p.id];
      map[p.id] = moved || p.group;
    });
    return map;
  }
  function groupLists(preset) {
    var map = membershipFor(preset);
    var lists = {};
    GROUP_ORDER.forEach(function (key) { lists[key] = []; });
    PANEL_ORDER.forEach(function (id) {
      if (defOf(id)?.optional) return;
      var key = map[id];
      if (!lists[key]) lists[key] = [];
      lists[key].push(id);
    });
    return lists;
  }

  /* addPanel 的尺寸只能走 initialWidth / initialHeight —— dockview 8.11.1 不识别 position.size
     （DEF-01，vendor 里 addPanel 读取的是 e.initialWidth/e.initialHeight）。尺寸只加在「新建分组」
     的首面板上，同组后续面板用 direction:'within'。 */
  /* 重开面板时定位：同组还有兄弟就回原组，否则按 GROUP_PLACE 找相邻组的代表面板 */
  function anchorFor(id) {
    var def = defOf(id);
    if (!def) return null;
    var grp = GROUPS[def.group];
    if (!grp) return null;
    var same = grp.panels.filter(function (pid) { return pid !== id && panelOf(pid); });
    if (same.length) return { referencePanel: panelOf(same[0]), direction: 'within' };
    var place = GROUP_PLACE[def.group];
    if (!place || !place.ref) return null;
    var rgrp = GROUPS[place.ref];
    if (!rgrp) return null;
    var cand = rgrp.panels.filter(function (pid) { return panelOf(pid); });
    if (!cand.length) return null;
    return { referencePanel: panelOf(cand[0]), direction: place.dir };
  }

  function addPanelById(id, position, sizes) {
    var def = defOf(id);
    if (!def || !state.api) return null;
    var metrics = layoutMetrics();
    var opts = { id: id, component: 'default', title: def.title, params: { id: id } };
    var pos = position || anchorFor(id);
    if (pos) opts.position = pos;
    if (sizes) {
      if (sizes.initialWidth) opts.initialWidth = Math.round(sizes.initialWidth);
      if (sizes.initialHeight) opts.initialHeight = Math.round(sizes.initialHeight);
    }
    var minW = def.id === 'editor' ? metrics.editorMin : def.minWidth;
    if (minW) opts.minimumWidth = minW;
    var minH = def.id === 'editor' ? metrics.editorMinH : def.minHeight;
    if (minH) opts.minimumHeight = minH;
    var panel = null;
    try {
      panel = state.api.addPanel(opts);
    } catch (err) {
      warn('addPanel ' + id, err);
      return null;
    }
    return panel;
  }


  // The preset is a tree of tab groups. Keep the live renderers and their
  // documents connected; only Dockview placements are changed in this batch.
  function arrangePreset(layout) {
    if(!state.active||state.rebuilding||state.dragging||!layout?.tree)return false;
    const model=SF.layoutModel,tree=layout.tree,api=state.api;
    const desired=new Set(model.ids(tree));
    const floats=layout.floats||[];
    floats.forEach(g=>g.ids.forEach(id=>desired.add(id)));
    for(const id of desired)if(!defOf(id)&&!SF.workbench?.materialize(id))throw Error('面板不可用 '+id);
    const previousFocus=document.activeElement;
    // Greedily retain compatible branches of the current splitter tree.
    // Compare only groups present in both trees. A missing subtree takes no
    // space, so a new row on the right need not disturb the left column.
    const current=model.capture(collectRecord()),kept=new Set(),seeds=new Map();
    function topology(t){
      if(!t)return '';
      if(t.ids)return t.ids.filter(id=>kept.has(id)).join('+');
      const children=t.parts.map(topology).filter(Boolean);
      return children.length>1?t.axis+'('+children.join('|')+')':children[0]||'';
    }
    function compatible(n){
      if(n.ids)return true;
      const sizes=n.parts.map(t=>model.ids(t).filter(id=>kept.has(id)).length);
      const first=sizes.findIndex(size=>size>0);
      // moveTo splits a leaf, not its parent. If a new sibling must be
      // inserted next to a branch, retain just its representative until
      // that split exists, then position the other children.
      for(let i=0;i<sizes.length;i++){
        if(sizes[i]>1&&((i===first&&i>0)||sizes[i+1]===0))return false;
      }
      return n.parts.every(compatible);
    }
    const targets=[];
    model.walk(tree,n=>targets.push(n));
    targets.sort((a,b)=>Number(b.ids.includes('editor'))-Number(a.ids.includes('editor')));
    for(const n of targets){
      for(const id of n.ids){
        if(!panelOf(id)||external(id)||isFloating(panelOf(id)))continue;
        kept.add(id);
        if(topology(current?.tree)===topology(tree)&&compatible(tree)){seeds.set(n,id);break}
        kept.delete(id);
      }
    }
    const anchor=[...kept][0]||model.first(tree);
    function seed(n){
      if(n.ids)return seeds.get(n)||n.ids[0];
      if(!seeds.has(n)){
        const part=n.parts.find(p=>topology(p))||n.parts[0];
        seeds.set(n,seed(part));
      }
      return seeds.get(n);
    }
    const box=dockArea();
    const before=new Map(apiPanels().map(p=>[p.id,groupOf(p)]));
    const groups=[];
    function move(id,ref,direction){
      const p=panelOf(id),head=panelOf(ref);
      if(!p||!head||id===ref)return;
      const g=groupOf(head);
      if(direction==='center'&&groupOf(p)===g)return;
      p.api.moveTo({group:g,position:direction});
    }
    function split(n,width,height){
      if(n.ids){
        const head=seed(n);
        n.ids.forEach(id=>move(id,head,'center'));
        const g=groupOf(panelOf(head));
        if(!g)return;
        groups.push({g,n,width,height});
        return;
      }
      const sum=n.weights.reduce((a,b)=>a+b,0);
      const initial=Math.max(0,n.parts.findIndex(p=>topology(p)));
      for(let i=initial-1;i>=0;i--)move(seed(n.parts[i]),seed(n.parts[i+1]),n.axis==='x'?'left':'top');
      for(let i=initial+1;i<n.parts.length;i++){
        if(!topology(n.parts[i]))move(seed(n.parts[i]),seed(n.parts[i-1]),n.axis==='x'?'right':'bottom');
      }
      n.parts.forEach((p,i)=>split(p,n.axis==='x'?width*n.weights[i]/sum:width,n.axis==='y'?height*n.weights[i]/sum:height));
    }
    state.building=state.rebuilding=true;
    state.contentReturn={stock:true};state.preset='custom';state.custom='';pinnedTool=null;
    try{
      if(state.maximized){api.exitMaximizedGroup();state.maximized=null;}
      if(!panelOf(anchor))addPanelById(anchor);
      if(!panelOf(anchor))throw Error('工作区锚点不可用');
      delete state.hidden[anchor];
      for(const n of [...targets,...floats]){
        const ref=seeds.get(n)||anchor;
        for(const id of n.ids){
          if(external(id))continue;
          if(!panelOf(id))addPanelById(id,{referencePanel:panelOf(ref),direction:'within'});
          else if(id!==ref&&!kept.has(id)&&!isFloating(panelOf(id)))move(id,ref,'center');
          else if(isFloating(panelOf(id))&&!floats.includes(n)&&id!==ref)move(id,ref,'center');
          delete state.hidden[id];
        }
      }
      // Always keep the destination alive while retiring unused tabs.
      for(const p of apiPanels().slice())if(!desired.has(p.id)){
        state.hidden[p.id]=true;p.api.close();
      }
      split(tree,box.width,box.height);
      applyConstraints();
      for(const {g,n,width,height} of groups){
        if(g.api.isVisible===false)g.api.setVisible(true);
        n.ids.forEach((id,index)=>{if(g.panels[index]?.id!==id)panelOf(id)?.api.moveTo({group:g,position:'center',index})});
        if(g.activePanel?.id!==n.active)panelOf(n.active)?.api.setActive();
        const target={};
        if(width>0&&Math.abs(width-g.api.width)>1)target.width=Math.round(width);
        if(height>0&&Math.abs(height-g.api.height)>1)target.height=Math.round(height);
        if(Object.keys(target).length)g.api.setSize(target);
      }
      for(const f of floats){
        const p=panelOf(f.ids[0]);if(!p)continue;
        if(!isFloating(p))api.addFloatingGroup(p,f.position);
        for(const id of f.ids.slice(1))move(id,p.id,'center');
        panelOf(f.active)?.api.setActive();
      }
      if(layout.maximized&&panelOf(layout.maximized)){
        api.maximizeGroup(panelOf(layout.maximized));state.maximized=layout.maximized;
      }
      state.stats.lastMoved=apiPanels().filter(p=>before.has(p.id)&&before.get(p.id)!==groupOf(p)).length;
    }finally{
      state.building=state.rebuilding=false;finishAttach();syncEditorHeader();announceVisible();updateToolbar();scheduleSave(0);
      if(previousFocus?.isConnected&&previousFocus.getClientRects().length&&!previousFocus.closest('.mb-pop'))previousFocus.focus({preventScroll:true});
    }
    return true;
  }

  function firstPresent(id) {
    var def = defOf(id);
    if (!def) return null;
    var group = GROUPS[def.group];
    var candidates = (group ? group.panels : []).concat(PANEL_ORDER);
    for (var i = 0; i < candidates.length; i += 1) {
      var panel = panelOf(candidates[i]);
      if (panel) return panel;
    }
    return null;
  }

  /* 按 B.1/B.2/B.3 构建 6 组骨架（尺寸以像素给 dockview，再由其内建 ResizeObserver 跟随窗口） */
  function buildBlueprint(presetName) {
    var api = state.api;
    if (!api) return null;
    var preset = PRESETS[presetName] || PRESETS.writing;
    var m = layoutMetrics();
    var lists = groupLists(preset);
    var leftW = preset.left || m.left;
    var rightW = preset.right || m.right;
    var termH = preset.term || m.termH;
    var firsts = {};
    if (state.contentReturn) {
      // The editor and HDL retain their real controllers. Other tools are
      // registered as usual, but do not allocate groups until requested.
      for (const id of PANEL_ORDER) state.hidden[id]=true;
      const files=external('files')?null:addPanelById('files',{direction:'left'});
      const editor=external('editor')?null:addPanelById('editor',files?
        {referencePanel:files,direction:'right'}:{direction:'right'},
        {initialWidth:Math.max(320,m.vw-(m.compact?206:230))});
      if(files)delete state.hidden.files;
      if(editor)delete state.hidden.editor;
      if(state.contentReturn.verification){
        SF.workbench?.materialize('lab-verification');
        const below=editor&&addPanelById('lab-verification',{referencePanel:editor,direction:'below'},
          {initialHeight:Math.max(158,Math.round(m.vh*.25)||200)});
        if(below)delete state.hidden['lab-verification'];
        if(editor&&!external('hdl')&&addPanelById('hdl',{referencePanel:editor,direction:m.vw<1060?'within':'right'},
          {initialWidth:Math.round((m.vw-230)*.55)}))delete state.hidden.hdl;
        editor?.api.setActive();
        return {nav:files,editor};
      }
      const keepHDL=!external('hdl')&&previouslyUsingHDL(state.contentReturn);
      if(keepHDL && editor && addPanelById('hdl',{referencePanel:editor,direction:'within'})){
        delete state.hidden.hdl;
      }else editor?.api.setActive();
      return {nav:files,editor};
    }

    function addGroup(key, position, sizes) {
      var ids = (lists[key] || []).filter(id=>{if(!external(id))return true;state.hidden[id]=true;return false;});
      var head = null;
      ids.forEach(function (id, index) {
        var pos = index === 0 ? position : { referencePanel: head, direction: 'within' };
        var panel = addPanelById(id, pos, index === 0 ? sizes : null);
        if (panel && !head) head = panel;
      });
      firsts[key] = head;
      return head;
    }

    /* 列优先（DEF-01）：先把三列竖起来，再各自向下切行。
       nav(left) → editor(nav 右侧) → tools(editor 右侧) → data(nav 下方) → term(editor 下方) → assets(tools 下方)。
       尺寸全部走 initialWidth/initialHeight（position.size 在 8.11.1 不存在）。
       注意：dockview 里「首个分组」的 initialWidth 不生效（单独一组总是吃满），所以 nav 的宽度是靠
       后建的 editor 分组按 editorSpan=vw-left 切出来的，tools 再切 right —— 实测四档列宽精确命中。 */
    addGroup('nav', { direction: 'left' }, { initialWidth: leftW, initialHeight: m.navH });
    addGroup('editor', firsts.nav ? { referencePanel: firsts.nav, direction: 'right' } : null,
      { initialWidth: Math.max(320, m.vw - leftW) });
    addGroup('tools', firsts.editor ? { referencePanel: firsts.editor, direction: 'right' } : null,
      { initialWidth: rightW, initialHeight: m.toolsH });
    addGroup('data', firsts.nav ? { referencePanel: firsts.nav, direction: 'below' } : null,
      { initialHeight: m.dataH });
    addGroup('term', firsts.editor ? { referencePanel: firsts.editor, direction: 'below' } : null,
      { initialHeight: termH });
    addGroup('assets', firsts.tools ? { referencePanel: firsts.tools, direction: 'below' } : null,
      { initialHeight: m.assetsH });

    /* 每组激活预设面板；editor 最后激活，让初始焦点落在编辑区 */
    ['nav', 'data', 'tools', 'assets', 'term', 'editor'].forEach(function (key) {
      var wantId = preset.active && preset.active[key];
      /* active 写错（面板不在该组）时不能拿它 setActive —— dockview 的 setActive 不校验分组，
         会把本来属于别组的标签激活，结果两组显示同一个面板。这里直接回落该组第一个面板。 */
      if (wantId && (lists[key] || []).indexOf(wantId) < 0) wantId = '';
      wantId = wantId || (lists[key] || [])[0];
      var panel = wantId ? panelOf(wantId) : null;
      if (panel && panel.api && panel.api.setActive) {
        try { panel.api.setActive(); } catch (err) { warn('setActive ' + wantId, err); }
      }
    });
    return firsts;
  }

  /* 组/面板最小尺寸（B.3 + R13）：组 200×140；编辑区宽 520（compact 420）、高 min(320, H×0.58)；
     其余面板沿用各自 minWidth/minHeight。 */
  function applyConstraints() {
    var api = state.api;
    if (!api) return;
    var metrics = layoutMetrics();
    function panelMinWidth(def) {
      if (def.id === 'editor') return metrics.editorMin;
      return def.minWidth || 200;
    }
    function panelMinHeight(def) {
      if (def.id === 'editor') return metrics.editorMinH;
      return def.minHeight || 140;
    }
    (api.groups || []).forEach(function (group) {
      var minW = 200;
      var minH = 140;
      (group.panels || []).forEach(function (panel) {
        var def = defOf(panel.id);
        if (!def) return;
        minW = Math.max(minW, panelMinWidth(def));
        minH = Math.max(minH, panelMinHeight(def));
      });
      try {
        if (group.api && group.api.setConstraints) group.api.setConstraints({ minimumWidth: minW, minimumHeight: minH });
      } catch (err) { /* 约束失败不阻断布局 */ }
    });
    PANELS.forEach(function (def) {
      var panel = panelOf(def.id);
      if (!panel || !panel.api || !panel.api.setConstraints) return;
      try {
        panel.api.setConstraints({
          minimumWidth: panelMinWidth(def),
          minimumHeight: panelMinHeight(def)
        });
      } catch (err) { /* ignore */ }
    });
  }

  /* ---------- 持久化（B.6：白名单写入 + 防抖） ---------- */
  function backupLayout(raw) {
    try {
      if (!localStorage.getItem(LAYOUT_BAK)) localStorage.setItem(LAYOUT_BAK, raw);
      // Older releases still own this key. Never overwrite the source.
    } catch (err) { warn('备份旧布局失败', err); }
  }
  var pendingWorkspaceLayout=null;
  function readSaved() {
    var raw = null;
    try {
      raw=localStorage.getItem(LAYOUT_KEY);

      const next=bootstrap().read();
      if(next)return next;
    } catch (err) { warn('读取工作台布局失败',err);return null; }
    if (!raw) return null;
    var rec = null;
    try { rec = JSON.parse(raw); } catch (err) { rec = null; }
    if (!rec || rec.v !== SCHEMA || (rec.hidden != null && !Array.isArray(rec.hidden)) || !rec.grid?.grid?.root) {
      backupLayout(raw);
      return null;
    }
    return rec;
  }
  function sanitizeGrid(grid, hidden) {
    if (!grid || typeof grid !== 'object' || !grid.grid || !grid.grid.root) return null;
    grid=SF.layoutModel?.mergeLegacyOutline?.(grid)||grid;
    var panels = grid.panels || {};
    for(const id of Object.keys(panels)) if(!defOf(id)) SF.workbench?.materialize(id);
    var known = 0;
    Object.keys(panels).forEach(function (id) { if (defOf(id)) known += 1; });
    // 允许用户刻意精简到 1–3 个面板；缺项没有相应关闭记录时按损坏快照处理。
    if (!known || (known < 4 && !PANEL_ORDER.every(function (id) {
      return defOf(id)?.optional || Object.hasOwn(panels,id) || hidden?.includes(id);
    }))) return null;
    /* t20 C.2#3：clamp 用停靠区矩形（与落点同口径）；不做数据迁移（见规格 E.2） */
    var area = dockArea();
    var vw = Math.max(1, area.width);
    var vh = Math.max(1, area.height);
    var list = grid.floatingGroups || [];
    list.forEach(function (item) {
      var pos = item && item.position;
      if (!pos) return;
      var w = clamp(Number(pos.width) || 720, FLOAT_MIN_W, Math.max(FLOAT_MIN_W, vw - FLOAT_INSET * 2));
      var h = clamp(Number(pos.height) || 460, FLOAT_MIN_H, Math.max(FLOAT_MIN_H, vh - FLOAT_INSET * 2));
      pos.width = w;
      pos.height = h;
      pos.left = clamp(Number(pos.left) || 0, FLOAT_INSET, Math.max(FLOAT_INSET, vw - w - FLOAT_INSET));
      pos.top = clamp(Number(pos.top) || 0, FLOAT_INSET, Math.max(FLOAT_INSET, vh - h - FLOAT_INSET));
    });
    return grid;
  }
  function scheduleSave(delay) {
    if (!state.active) return;
    var next = typeof delay === 'number' ? delay : SAVE_DEBOUNCE;
    /* 关闭/预设/最大化走「立即保存」：不能被随后必然出现的 layout change 降级成 300ms 防抖（B.6） */
    if (state.saveTimer && state.saveUrgent && next > 0) return;
    state.stats.scheduled += 1;
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }
    state.saveUrgent = next === 0;
    state.saveTimer = window.setTimeout(function () {
      state.saveTimer = 0;
      state.saveUrgent = false;
      writeLayout();
    }, next);
  }
  /* 只在写入时调用一次 toJSON，且运行在宏任务里（H3）。
     DEF-02：拖拽/缩放进行中永不落盘 —— 拖拽前（mousedown/激活）排下的 300ms 保存可能恰好在
     drop 前触发，这里再兜一层；force=true 仅供退出/卸载时的同步 flush 使用。 */
  /* 构造一份布局记录（不落盘）。writeLayout 与「保存命名布局」共用。 */
  function collectRecord() {
    if (!state.active || !state.api) return null;
    var json = null;
    try { json = state.api.toJSON(); } catch (err) { warn('toJSON 失败', err); return null; }
    state.stats.toJSON += 1;
    var floats = (json.floatingGroups || []).map(function (item) {
      var pos = (item && item.position) || {};
      var view = item && item.data && item.data.views && item.data.views[0];
      return { id: view || '', x: Math.round(Number(pos.left) || 0), y: Math.round(Number(pos.top) || 0), w: Math.round(Number(pos.width) || 0), h: Math.round(Number(pos.height) || 0) };
    });
    var hidden = Object.keys(state.hidden).filter(function (id) { return !panelOf(id); }).sort();
    return {
      v: SCHEMA,
      preset: state.preset,
      ...(state.contentReturn?{contentReturn:{stock:true},...(state.contentReturn.verification?{verification:true}:{}),pinnedTool,deskTabs:1}:{}),
      savedAt: Date.now(),
      grid: json,
      floats: floats,
      hidden: hidden,
      maximized: state.maximized || null
    };
  }

  function writeLayout(force) {
    if (!state.active || !state.api) return false;
    if (state.dragging && !force) {
      state.dirty = true;
      return false;
    }
    var rec = collectRecord();
    if (!rec) return false;
    try {
      bootstrap().write(rec);
      SF.layoutStudio?.saveGeometry(rec);

      state.stats.saves += 1;
      if (window.SF) SF.sessions?.layout(SF.deskState.pack(rec));
      state.dirty = false;
      return true;
    } catch (err) { warn('写布局失败', err); return false; }
  }

  /* ---------- 面板开/关/激活（B.7） ---------- */
  function ensureAllPanels() {
    PANEL_ORDER.forEach(function (id) {
      if (panelOf(id)) return;
      if (state.hidden[id] || defOf(id)?.optional) return;                  /* 用户关闭的保持关闭 */
      addPanelById(id);
    });
  }
  // Dockview 常驻所有标签的 DOM。可见性只能由所属组与最大化状态决定。
  function groupOf(panel) {
    return panel && (panel.group || panel.api?.group);
  }
  function isPanelVisible(id) {
    if(id==='outline')return isPanelVisible('files')&&!!SF.fileOutline?.expanded();
    if(id==='agent'&&SF.orb)return SF.orb.visible();
    if(isRail(id))return SF.terminalRail.shown()&&isPanelVisible('terminal');
    if(external(id))return true;
    var panel = panelOf(id);
    if (!state.active || !panel || state.hidden[id]) return false;
    var group = groupOf(panel);
    if (group?.activePanel && group.activePanel.id !== id) return false;
    if (state.maximized && !isFloating(panel)) {
      var maximized = groupOf(panelOf(state.maximized));
      if (maximized && maximized !== group) return false;
    }
    return panel.api?.isVisible !== false && group?.api?.isVisible !== false;
  }
  // 定位保留浮窗，用户显式选了另一个分组时才退出最大化。
  function revealPanel(id) {
    if(id==='outline')return SF.fileOutline?.reveal()??revealPanel('files');
    if(id==='agent'&&SF.orb)return SF.orb.open();
    if(isRail(id))return SF.terminalRail.open();
    if(external(id)){SF.screens.focus(id);return true;}
    if (!state.active || !defOf(id)) return false;
    var panel = panelOf(id);
    if (state.maximized && groupOf(panelOf(state.maximized)) !== groupOf(panel) &&
        (!panel || !isFloating(panel))) {
      state.api.exitMaximizedGroup();
      state.maximized = null;
    }
    if (panel && state.contentReturn && groupOf(panel)?.api?.isVisible===false)
      groupOf(panel).api.setVisible(true);
    if (!panel && !openPanel(id)) return false;
    return activatePanel(id);
  }
  function announceVisible() {
    (state.api?.groups || []).forEach(function (group) {
      var id = group.activePanel?.id;
      if (id && isPanelVisible(id)) notifyShown(id);
    });
    broadcastPanels();
  }
  // v7 的布局和工作区快照优先。仅首次、没有面板布局时沿用过去的活动视图。
  // 旧版键保持只读，以便用户回滚。
  function migratePanelChoice() {
    try {
      [['sf-desk-rb-view','sf-desk-rb-hidden'], ['sf-desk-side-view','sf-desk-sb-hidden']].forEach(function (keys) {
        var id = localStorage.getItem(keys[0]);
        if (localStorage.getItem(keys[1]) !== '1' && PANEL_ORDER.includes(id)) activatePanel(id);
      });
    } catch (err) { warn('读取旧视图失败', err); }
  }
  // The tab strip scrolls independently of the document. Read the affected
  // group headers first, then move only those whose active tab is clipped.
  // Dockview measures the overflow menu after populating the group. Observe
  // the row itself so that changes to the menu's width are included too.
  const tabRows = new Map();
  const headerObserver = window.ResizeObserver && new ResizeObserver(function (entries) {
    if (!state.active || state.dragging || state.sashDragging) return;
    alignActiveTabs(entries.map(e=>tabRows.get(e.target)).filter(Boolean));
  });
  function alignActiveTabs(groups) {
    if (!state.active || state.dragging || state.sashDragging) return;
    const moves=[];
    for (const group of groups) {
      const row=group?.element?.querySelector('.dv-tabs-container');
      if (row && headerObserver && !tabRows.has(row)) {
        tabRows.set(row,group);
        headerObserver.observe(row);
      }
      if (!row || !row.clientWidth || row.scrollWidth<=row.clientWidth) continue;
      const tab=row.querySelector('.dv-tab.dv-active-tab');
      if (!tab) continue;
      const clip=row.getBoundingClientRect(), active=tab.getBoundingClientRect();
      const dx=active.left<clip.left ? active.left-clip.left : Math.max(0,active.right-clip.right);
      if (Math.abs(dx)>0.5) moves.push([row,row.scrollLeft+dx]);
    }
    for (const [row,left] of moves) row.scrollLeft=left;
  }
  var tabFrame=0;
  function alignAfterLayout() {
    if (tabFrame || !state.active) return;
    tabFrame=window.requestAnimationFrame(function () {
      tabFrame=0;
      alignActiveTabs(state.api?.groups || []);
    });
  }
  var pendingShown = new Map();
  var lastShown = new WeakMap();
  var panelFrame = 0;
  // Dockview swaps overlay visibility in rAF. The group underneath stays
  // mounted across the swap, even when neither overlay is ready to paint.
  function syncGroupSurface(group) {
    const surface = group?.element?.querySelector('.dv-content-container');
    if (!surface) return;
    const host = state.hosts[group.activePanel?.id];
    const key = '--sf-panel-surface-pct';
    const value = host?.style.getPropertyValue(key) || '';
    if (surface.style.getPropertyValue(key) === value) return;
    if (value) surface.style.setProperty(key, value);
    else surface.style.removeProperty(key);
  }
  function syncSurfaces() {
    (state.api?.groups || []).forEach(syncGroupSurface);
  }
  function notifyShown(id) {
    if (!id) return;
    var panel = panelOf(id);
    if (!panel) return;
    var group = panel.group || (panel.api && panel.api.group) || panel;
    syncGroupSurface(group);
    pendingShown.set(group, id);
    if (panelFrame) return;
    panelFrame = window.requestAnimationFrame(function () {
      panelFrame = 0;
      var batch = pendingShown;
      pendingShown = new Map();
      if (!state.active) return;
      if (!tabFrame) alignActiveTabs(batch.keys());
      batch.forEach(function (shown, owner) {
        var host = state.hosts[shown];
        if (!host || !host.isConnected || !isPanelVisible(shown)) return;
        var prev = lastShown.get(owner);
        lastShown.set(owner, host);
        if (prev !== host && !state.dragging && !state.sashDragging && shown !== 'editor' &&
            !host.classList.contains('sf-panel-surface') &&
            !document.documentElement.classList.contains('reduce-motion')) {
          var body = host.firstElementChild;
          if (body && body.animate) {
            if (body._entry) body._entry.cancel();
            body._entry = body.animate([{opacity:0.86, transform:'translateY(3px)'}, {opacity:1, transform:'none'}],
              {duration:145, easing:'cubic-bezier(.2,.7,.2,1)'});
          }
        }
        document.dispatchEvent(new window.CustomEvent('sf:dock-panel-shown', {detail:{id:shown}}));
      });
    });
  }
  function activatePanel(id) {
    if(external(id)){SF.screens.focus(id);return true;}
    var panel = panelOf(id);
    if (!panel || !panel.api || !panel.api.setActive) return false;
    try { panel.api.setActive(); } catch (err) { warn('激活 ' + id, err); return false; }
    return true;
  }
  function openPanel(id, placement) {
    if(id==='outline')return SF.fileOutline?.reveal()??openPanel('files',placement);
    if(id==='agent'&&SF.orb)return SF.orb.open();
    if(isRail(id))return SF.terminalRail.open();
    if(external(id)){SF.screens.focus(id);return true;}
    if (!state.active || !state.api) return false;
    var def = defOf(id);
    if (!def) return false;
    var panel = panelOf(id);
    if (panel) {
      /* 面板还在但浮在窗口上：先收回再激活，避免同一个面板出现两份 */
      if (isFloating(panel)) {
        try { toggleFloatOn(panel); } catch (err) { warn('收回浮窗 ' + id, err); }
      }
      activatePanel(id);
      return true;
    }
    if(state.contentReturn&&(!SF.layoutStudio||!placement?.referencePanel))placement=deskPlacement(id,placement);
    var pos=placement?.referencePanel?{referencePanel:panelOf(placement.referencePanel),direction:placement.direction}:null;
    const destination=pos?.direction==='within'&&groupOf(pos.referencePanel);
    if(state.contentReturn&&destination?.api?.isVisible===false)destination.api.setVisible(true);
    var created = addPanelById(id,pos?.referencePanel?pos:null,placement);
    if (!created) return false;
    delete state.hidden[id];
    finishAttach();
    applyConstraints();
    /* v1.32.0 D.3：命中「刚被 × 关掉的浮窗」则恢复浮动态与原位置（会话内单步 undo） */
    if(!state.contentReturn)restoreClosedFloat(id);
    updateToolbar();
    refreshMenus();
    scheduleSave(0);
    broadcastPanels();
    return true;
  }
  function closePanel(id) {
    if(id==='outline'){SF.fileOutline?.collapse(true);return true}
    if(id==='agent'&&SF.orb)return SF.orb.close();
    if(isRail(id))return SF.terminalRail.hide();
    if(external(id)){SF.screens.collect(id);return true;}
    var def = defOf(id);
    var panel = panelOf(id);
    if (!def || !panel) return false;
    if (def.closable === false) { toast('「' + def.title + '」不可关闭'); return false; }
    if(id===pinnedTool)pinnedTool=null;
    try { panel.api.close(); } catch (err) { warn('关闭 ' + id, err); return false; }
    return true;
  }
  function groupFor(key) {
    var def = GROUPS[key];
    var groups = (state.api && state.api.groups) || [];
    if (!def) return null;
    for (var i = 0; i < groups.length; i += 1) {
      var panels = groups[i].panels || [];
      for (var j = 0; j < panels.length; j += 1) {
        if (def.panels.indexOf(panels[j].id) >= 0) return groups[i];
      }
    }
    return null;
  }

  /* ---------- 预设 / 重置 ---------- */
  function previouslyUsingHDL(rec){
    return !!(rec?.grid?.panels?.hdl && (SF.scope?.info().count || SF.hdlWorkflow?.state?.()?.busy));
  }
  const bottomTools=['terminal','lab-make-output','lab-transactions','lab-measure','lab-spectrum'];
  let pinnedTool=null;
  // In the content desk, only Files owns a navigation column. All tools
  // enter a content group. Explicit splits and floating windows take priority.
  const inlinePage=p=>p&&p.id!=='files'&&!isFloating(p)&&!external(p.id);
  function deskGroups(){
    if(!state.contentReturn||!state.api)return [];
    return state.api.groups.filter(g=>g.panels.some(inlinePage)).map(g=>({
      header:g.element?.querySelector('.dv-tabs-and-actions-container'),
      ids:g.panels.filter(p=>inlinePage(p)||p.id==='files').map(p=>p.id),active:g.activePanel?.id
    }));
  }
  function moveDeskPage(id,position='right',target){
    if(!state.contentReturn||!['left','right','center'].includes(position))return false;
    const p=panelOf(id);
    if(!inlinePage(p))return false;
    const own=groupOf(p);
    let dest=groupOf(panelOf(target));
    if(!dest&&position==='center'){
      const anchor=[panelOf('editor'),panelOf('hdl'),...apiPanels()].find(x=>inlinePage(x)&&groupOf(x)!==own);
      if(!anchor)return false;
      dest=groupOf(anchor);
    }
    dest=dest||own;
    if(!dest.panels.some(inlinePage))return false;
    if(dest===own&&(position==='center'||own.panels.length===1))return false;
    const nav=groupOf(panelOf('files')),width=nav?.api?.width;
    p.api.moveTo({group:dest,position});
    if(width)nav.api.setSize({width});
    activatePanel(id);applyConstraints();syncEditorHeader();scheduleSave(0);announceVisible();
    return true;
  }
  function pinTool(id){
    if(!state.contentReturn||!bottomTools.includes(id))return;
    if(pinnedTool===id){moveDeskPage(id,'center');pinnedTool=null;}
    else{
      if(pinnedTool)moveDeskPage(pinnedTool,'center');
      if(moveDeskPage(id,'right'))pinnedTool=id;
    }
    SF.contentDesk?.sync();scheduleSave(0);
  }
  function toolForDesk(){
    const active=state.api?.activePanel?.id;
    return bottomTools.includes(active)?active:bottomTools.find(isPanelVisible);
  }
  function toggleDeskTool(id){
    if(!state.contentReturn||!bottomTools.includes(id))return;
    const p=panelOf(id);
    if(p&&isPanelVisible(id)){
      const other=groupOf(p)?.panels.find(x=>x.id!==id&&x.id==='hdl')||
        groupOf(p)?.panels.find(x=>x.id!==id&&x.id==='editor');
      if(other)return revealPanel(other.id);
    }
    SF.workbench.open(id);SF.contentDesk.sync();
  }
  function deskPlacement(id,original){
    if(state.contentReturn?.verification||SF.layoutStudio){
      const anchor=panelOf('editor')||panelOf('hdl');
      const tray=panelOf('lab-verification');
      if(anchor&&id==='lab-verification')return {referencePanel:anchor.id,direction:'below',initialHeight:198};
      if(tray&&bottomTools.includes(id))return {referencePanel:tray.id,direction:'within'};
      if(id==='lab-regression'&&panelOf('hdl'))return {referencePanel:'hdl',direction:'within'};
    }
    const candidates=apiPanels().filter(inlinePage);
    const middle=candidates.find(p=>p.id==='editor')||candidates.find(p=>p.id==='hdl')||candidates[0];
    if(id==='files')return middle?{referencePanel:middle.id,direction:'left',initialWidth:244}:original;
    const category=SF.deskTabs?.category(id);
    const peer=candidates.find(p=>p.id!==pinnedTool&&category&&SF.deskTabs?.category(p.id)===category);
    const destination=peer||middle;
    if(destination)return {referencePanel:destination.id,direction:'within'};
    if(panelOf('files')&&!external('files'))return {referencePanel:'files',direction:'right'};
    return original;
  }
  function useContentDesk() {return selectDesk(state.contentReturn?'panels':'content');}
  function selectDesk(mode) {
    if(!state.active||!state.api)return false;
    if(SF.layoutStudio)return SF.layoutStudio.apply(mode==='panels'?'studio':mode);
    const current=collectRecord();
    if(!current)return false;
    return SF.deskState.change(current,target=>{
      if(target)return restoreWorkspaceLayout(target);
      return mode==='panels'?rebuild('writing'):rebuild('custom',mode==='hdl'?{stock:true,verification:true}:current.verification?{stock:true}:current);
    },mode);
  }
  function startContentDesk(){
    if(SF.layoutStudio){if(!SF.deskState.selected()&&preferredDesk())SF.contentDesk?.welcome();return}
    if(!state.active||!preferredDesk())return;
    // Migrate stock six-group workspaces once. Hand-arranged layouts,
    // detached windows and explicit preset choices retain their positions.
    if(!SF.deskState.selected()&&!state.contentReturn&&state.preset==='writing'&&!state.custom&&!state.maximized&&
        !SF.screens?.list().length&&state.api.groups.length===6&&
        !apiPanels().some(isFloating))useContentDesk();
    if(state.contentReturn)SF.contentDesk?.welcome();
  }
  function toggleDeskNavigation(){
    const p=panelOf('files'),group=groupOf(p);
    if(!p||!isPanelVisible('files')||group?.panels.length!==1)return revealPanel('files');
    group.api.setVisible(false);scheduleSave(0);
  }
  function arrangeContent(position) {
    if(!state.contentReturn||!['center','left','right'].includes(position))return false;
    if(external('editor')||external('hdl')){toast('请先收回独立窗口再分屏');return false;}
    for(const id of ['editor','hdl'])if(!panelOf(id)&&!openPanel(id))return false;
    const editor=panelOf('editor'),hdl=panelOf('hdl');
    if(!editor||!hdl||isFloating(editor)||isFloating(hdl))return false;
    const focus=state.api.activePanel?.id;
    if((groupOf(editor)===groupOf(hdl))!==(position==='center')){
      const nav=groupOf(panelOf('files')),navWidth=nav?.api?.width;
      hdl.api.moveTo({group:groupOf(editor),position});
      if(navWidth&&nav.panels.length===1)nav.api?.setSize?.({width:navWidth});
      if(focus==='editor'||focus==='hdl')activatePanel(focus);
      applyConstraints();syncEditorHeader();scheduleSave(0);announceVisible();
    }
    return true;
  }
  function rebuild(presetName,previous=null) {
    if (!state.api) return false;
    state.rebuilding = true;
    state.building = true;
    try { state.api.clear(); } catch (err) { warn('clear 失败', err); }
    state.hidden = {};
    state.maximized = null;
    state.custom = '';
    state.contentReturn=previous;
    pinnedTool=null;
    state.preset = previous?'custom':PRESETS[presetName] ? presetName : 'writing';
    state.presetGuard = Date.now() + 600;
    /* D.3 边界：重置布局 / 切预设后，旧浮窗位置不再被「重开恢复」套用 */
    state.lastFloatClosed = null;
    buildBlueprint(state.preset);
    applyConstraints();
    state.lastEditorMinH = layoutMetrics().editorMinH;
    applyTheme();
    state.building = false;
    state.rebuilding = false;
    finishAttach();
    announceVisible();
    updateToolbar();
    refreshMenus();
    scheduleSave(0);
    return true;
  }
  function focusEditor() {
    var doc = $('doc');
    if (doc && typeof doc.focus === 'function') {
      try { doc.focus({ preventScroll: true }); } catch (err) { try { doc.focus(); } catch (e) { /* ignore */ } }
    }
  }
  function resetLayout(opts) {
    if (!state.active || !state.api) return false;
    if(SF.layoutStudio)return SF.layoutStudio.reset();
    var silent = opts && opts.silent;
    saveUndo();
    if(state.contentReturn)rebuild('custom',{stock:true,verification:!!state.contentReturn.verification});else rebuild('writing');
    if (!silent) toast('已重置停靠布局');
    focusEditor();
    return true;
  }
  function applyPreset(name) {
    if(SF.layoutStudio)return SF.layoutStudio.apply(name);
    if(state.contentReturn?.verification&&['verify','trace','regress'].includes(name)){
      resetLayout({silent:true});
      if(name==='trace'){SF.hdl.show('wave');arrangeContent('center');revealPanel('hdl');}
      if(name==='regress')SF.verification?.openMatrix();
      return true;
    }
    if(state.contentReturn&&['read','wave','debug'].includes(name)){
      saveUndo();rebuild('custom',{stock:true});
      revealPanel(name==='read'?'editor':'hdl');
      if(name!=='read')SF.hdl.show('wave');
      if(name==='debug'){arrangeContent('right');toggleDeskTool('lab-transactions');}
      return true;
    }
    if (PRESET_ORDER.indexOf(name) < 0) return false;
    if(state.contentReturn&&!useContentDesk())return false;
    saveUndo();
    if (!(state.active ? rebuild(name) : enable(name))) return false;

    toast('已切换到「' + PRESETS[name].label + '」预设');
    return true;
  }

  /* ---------- 最大化 / 浮动（C.3/B.5） ---------- */
  function toggleMaximize() {
    var api = state.api;
    if (!api) return false;
    try {
      if (api.hasMaximizedGroup && api.hasMaximizedGroup()) {
        api.exitMaximizedGroup();
        state.maximized = null;
      } else {
        var panel = api.activePanel;
        if (!panel) return false;
        api.maximizeGroup(panel);
        state.maximized = panel.id;
      }
    } catch (err) {
      toast('最大化失败：' + (err && err.message ? err.message : err));
      return false;
    }
    updateToolbar();
    scheduleSave(0);
    return true;
  }
  /* 停靠区矩形（视口坐标）：dockview 的浮动 overlay host 原点 = 停靠区原点，
     所以浮窗落点必须用「停靠区坐标」而不是 innerHeight 硬算（t20 B.2 根因）。 */
  function dockArea() {
    var node = document.querySelector('.dock-root .dv-dockview') ||
               document.querySelector('.dock-root') || document.body;
    var r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
  }
  /* 视口坐标矩形 → 停靠区坐标（相交检测/落点统一口径） */
  function toDockRect(box, area) {
    var a = area || dockArea();
    return { x: box.left - a.left, y: box.top - a.top, width: box.width, height: box.height };
  }
  function floatRectsOverlap(a, b) {
    return !(a.x + a.width <= b.x || b.x + b.width <= a.x ||
             a.y + a.height <= b.y || b.y + b.height <= a.y);
  }
  function existingFloatRects() {
    var out = [];
    var area = dockArea();
    var groups = (state.api && state.api.groups) || [];
    groups.forEach(function (group) {
      var node = group && group.element;
      if (!node || typeof node.getBoundingClientRect !== 'function') return;
      var box = node.getBoundingClientRect();
      if (!box || !box.width) return;
      if (node.closest && !node.closest('.dv-resize-container')) return;
      out.push(toDockRect(box, area));       /* 统一成停靠区坐标，否则相交检测差一整个 chrome */
    });
    return out;
  }
  function floatRect() {
    /* t20 C.2#1：全部在停靠区坐标里算；宽高受停靠区限制；16px 四边内缩；层叠 32px 带回绕 */
    var area = dockArea();
    var W = Math.max(1, area.width);
    var H = Math.max(1, area.height);
    var w = Math.max(FLOAT_MIN_W, Math.min(720, W - FLOAT_INSET * 2));
    var h = Math.max(FLOAT_MIN_H, Math.min(460, H - FLOAT_INSET * 2));
    w = Math.min(w, Math.max(FLOAT_MIN_W, W - FLOAT_INSET * 2));
    h = Math.min(h, Math.max(FLOAT_MIN_H, H - FLOAT_INSET * 2));
    var maxX = Math.max(FLOAT_INSET, W - w - FLOAT_INSET);
    var maxY = Math.max(FLOAT_INSET, H - h - FLOAT_INSET);
    /* 层叠带回绕：第 n 个浮窗错开 n*32，越过可用行程后回到起点，不会贴死底边 */
    var travel = Math.max(0, maxX - FLOAT_INSET);
    var count = ((state.api && state.api.component && state.api.component.floatingGroups) || []).length;
    var off = ((Math.max(0, count) * FLOAT_STACK_STEP) % (travel + FLOAT_STACK_STEP));
    var rect = {
      x: Math.round(clamp(maxX - off, FLOAT_INSET, maxX)),
      y: Math.round(clamp(maxY - off, FLOAT_INSET, maxY)),
      width: Math.round(w),
      height: Math.round(h)
    };
    /* 与已有浮窗相交时按 32px 步进再错开（≤3 次），避免完全盖住旧浮窗 */
    var taken = existingFloatRects();
    for (var i = 0; i < 3 && taken.length; i += 1) {
      var hit = false;
      for (var j = 0; j < taken.length; j += 1) {
        if (floatRectsOverlap(rect, taken[j])) { hit = true; break; }
      }
      if (!hit) break;
      rect.x = Math.round(clamp(rect.x - FLOAT_STACK_STEP, FLOAT_INSET, maxX));
      rect.y = Math.round(clamp(rect.y - FLOAT_STACK_STEP, FLOAT_INSET, maxY));
      if (rect.x === FLOAT_INSET && rect.y === FLOAT_INSET) { rect.x = maxX; rect.y = maxY; }
    }
    return rect;
  }
  /* 收回/重开后，浮起的组已经空了，但 dockview 不一定立刻销毁外壳，
     标题条会孤零零留在界面上。这里把空浮组主动收掉。 */
  function pruneEmptyFloats() {
    var api = state.api;
    if (!api || !api.component) return 0;
    var floats = api.component.floatingGroups || [];
    var killed = 0;
    for (var i = floats.length - 1; i >= 0; i -= 1) {
      var g = floats[i] && floats[i]._group;
      if (!g) continue;
      if (g.panels && g.panels.length) continue;
      try { api.removeGroup(g); killed += 1; } catch (err) {
        try { if (g.api && g.api.close) { g.api.close(); killed += 1; } } catch (err2) { /* ignore */ }
      }
    }
    return killed;
  }

  function toggleFloat() {
    var api = state.api;
    if (!api) return false;
    return toggleFloatOn(api.activePanel);
  }
  function toggleFloatOn(panel) {
    var api = state.api;
    if (!api || !panel) return false;
    var def = defOf(panel.id);
    if (def && def.noFloatEntry) { toast('「' + def.title + '」不支持浮动'); return false; }
    try {
      if (isFloating(panel)) {
        /* 收回：dockview 的 moveTo 对浮组不生效（面板留在浮层，只多出一个空壳），
           所以走「销毁浮组 → 按骨架位置重建」——与 openPanel 同一条已验证的路径。 */
        var backId = panel.id;
        try {
          if (panel.api && panel.api.close) panel.api.close();
        } catch (err) { warn('收回浮窗 ' + backId, err); }
        pruneEmptyFloats();
        delete state.hidden[backId];
        if (!panelOf(backId)) openPanel(backId);
        toast('已收回「' + (def ? def.title : backId) + '」');
      } else {
        var floats = (api.component && api.component.floatingGroups) || [];
        if (floats.length >= 3) {
          var oldest = floats[0]._group;
          var victim = oldest && oldest.panels && oldest.panels[0];
          var fallback = api.groups && api.groups[0];
          if (victim) {
            var victimDef = defOf(victim.id);
            /* 同样不能 moveTo(api.groups[0])：那会把整块并进第一组。走统一收回路径。 */
            toggleFloatOn(victim);
            /* t20 C.2#4：不再静默收回，告知用户被收回的是哪个面板 */
            toast('最多 3 个浮窗，已收回最早的「' + (victimDef ? victimDef.title : victim.id) + '」到停靠网格');
          }
        }
        api.addFloatingGroup(panel, floatRect());
      }
    } catch (err) {
      toast('浮动失败：' + (err && err.message ? err.message : err));
      return false;
    }
    updateToolbar();
    scheduleSave(SAVE_DEBOUNCE);
    return true;
  }

  /* ---------- 主题（C.7：只更新主题类，不重建布局、不写持久化） ---------- */
  function themeName() {
    var name = (document.documentElement && document.documentElement.getAttribute('data-theme')) || '';
    if (window.SF && typeof SF.themeKind === 'function') return SF.themeKind(name);
    return name.indexOf('light') === 0 || name === 'hc-light' ? 'light' : 'dark';
  }
  function themeOptions() {
    if (!DV) return {};
    var dark = themeName() === 'dark';
    var theme = dark
      ? (DV.themeDark || DV.themeAbyss || DV.themeVisualStudio)
      : (DV.themeLight || DV.themeGithubLight);
    return theme ? { theme: theme } : {};
  }
  function applyTheme() {
    if (!state.api) return;
    try { state.api.updateOptions(themeOptions()); } catch (err) { warn('主题更新失败', err); }
    document.body.setAttribute('data-dock-theme', themeName());
  }
  function observeTheme() {
    if (typeof window.MutationObserver !== 'function' || !document.documentElement) return;
    var mo = new window.MutationObserver(function () { applyTheme(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    state.observers.push(mo);
  }

  /* ---------- 工具条（F-09：放进 #tabbar 的 .dock-tools 槽位，不覆盖内容） ---------- */
  function makeButton(id, label, title, className) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    if (className) btn.className = className;
    btn.textContent = label;
    if (title) btn.title = title;
    return btn;
  }
  /* 工具条视图按钮：走 app.js 导出的 appActions.setView（与 #control-panel 的 .view-switch 同一实现） */
  function switchView(mode) {
    if (!window.SF || !SF.appActions?.canSwitchMarkdownView?.()) return false;
    try {
      var out = SF.appActions.setView(mode);
      if (out && typeof out.then === 'function') out.catch(function () { /* setView 内部已处理 */ });
    } catch (err) {
      warn('切换视图失败', err);
      return false;
    }
    return true;
  }
  function buildToolbar(tools) {
    tools.innerHTML = '';
    /* PKG-3/3B：dock-tool 分段视图按钮：渲染 / 源码 / 并排（常驻，不随 tools 组激活面板变化） */
    state.viewBtns = [];
    var viewGroup = document.createElement('div');
    viewGroup.id = 'dock-view-switch';
    viewGroup.className = 'dock-view-switch';
    viewGroup.setAttribute('role', 'group');
    viewGroup.setAttribute('aria-label', '视图模式');
    VIEW_MODES.forEach(function (def) {
      var btn = makeButton('dock-view-' + def.id, def.label, def.title, 'dock-tool dock-view-tool');
      btn.setAttribute('data-view', def.id);
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', function () { switchView(def.id); });
      state.viewBtns.push(btn);
      viewGroup.appendChild(btn);
    });
    tools.appendChild(viewGroup);

    var panelsBtn = makeButton('dock-menu-panels', '面板 ▾', '显示/隐藏停靠面板', 'dock-tool');
    panelsBtn.setAttribute('aria-haspopup', 'true');
    panelsBtn.setAttribute('aria-expanded', 'false');
    panelsBtn.addEventListener('click', function () { toggleMenu('panels'); });

    var presetsBtn = makeButton('dock-menu-presets', '预设 ▾', '切换布局预设', 'dock-tool');
    presetsBtn.setAttribute('aria-haspopup', 'true');
    presetsBtn.setAttribute('aria-expanded', 'false');
    presetsBtn.addEventListener('click', function () { toggleMenu('presets'); });

    var resetBtn = makeButton('dock-tools-reset', '重置', '重置为默认布局（Ctrl+Alt+R）', 'dock-tool');
    resetBtn.addEventListener('click', function () { resetLayout(); });

    var maxBtn = makeButton('dock-tools-max', '最大化', '最大化 / 还原当前组（Ctrl+Alt+M）', 'dock-tool');
    maxBtn.addEventListener('click', function () { toggleMaximize(); });
    state.maxBtn = maxBtn;

    var floatBtn = makeButton('dock-float', '浮动', '浮动 / 收回当前面板（Ctrl+Alt+F）', 'dock-tool');
    floatBtn.addEventListener('click', function () { toggleFloat(); });
    state.floatBtn = floatBtn;

    tools.appendChild(panelsBtn);
    tools.appendChild(presetsBtn);
    tools.appendChild(resetBtn);
    tools.appendChild(maxBtn);
    tools.appendChild(floatBtn);

    state.menus.panels = document.createElement('div');
    state.menus.panels.id = 'dock-menu-panels-pop';
    state.menus.panels.className = 'dock-menu hidden';
    state.menus.panels.setAttribute('role', 'menu');
    state.menus.panels.setAttribute('aria-label', '停靠面板');
    state.menus.presets = document.createElement('div');
    state.menus.presets.id = 'dock-menu-presets-pop';
    state.menus.presets.className = 'dock-menu dock-menu-presets hidden';
    state.menus.presets.setAttribute('role', 'menu');
    state.menus.presets.setAttribute('aria-label', '布局预设');
    tools.appendChild(state.menus.panels);
    tools.appendChild(state.menus.presets);
  }
  function renderPanelMenu() {
    var menu = state.menus.panels;
    if (!menu) return;
    menu.innerHTML = '';
    PANELS.forEach(function (def) {
      var present = !!panelOf(def.id);
      var item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitemcheckbox');
      item.setAttribute('aria-checked', present ? 'true' : 'false');
      item.setAttribute('data-panel-id', def.id);
      item.textContent = def.title;
      if (def.closable === false) {
        item.disabled = true;
        item.title = '编辑区不可关闭';
      }
      item.addEventListener('click', function () {
        closeMenus();
        if (present) closePanel(def.id);
        else openPanel(def.id);
      });
      menu.appendChild(item);
    });
  }
  function renderPresetMenu() {
    var menu = state.menus.presets;
    if (!menu) return;
    menu.innerHTML = '';
    PRESET_ORDER.forEach(function (key) {
      var preset = PRESETS[key];
      var item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', state.preset === key && !state.custom ? 'true' : 'false');
      item.setAttribute('data-preset', key);
      item.textContent = preset.label;
      item.addEventListener('click', function () {
        state.custom = '';
        closeMenus();
        applyPreset(key);
      });
      menu.appendChild(item);
    });

    /* 用户命名的布局方案：与应用内置预设并列，环境变量不冲突 */
    var customs = readCustoms();
    if (customs.length) {
      var sep = document.createElement('div');
      sep.className = 'dock-menu-sep';
      sep.setAttribute('role', 'separator');
      menu.appendChild(sep);
      customs.forEach(function (it) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', state.custom === it.id ? 'true' : 'false');
        btn.setAttribute('data-custom', it.id);
        var label = document.createElement('span');
        label.className = 'dock-menu-name';
        label.textContent = it.name;
        btn.appendChild(label);
        var del = document.createElement('span');
        del.className = 'dock-menu-x';
        del.setAttribute('role', 'button');
        del.setAttribute('aria-label', '删除布局 ' + it.name);
        del.textContent = '×';
        del.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          closeMenus();
          deleteCustom(it.id);
        });
        btn.appendChild(del);
        btn.addEventListener('click', function () {
          closeMenus();
          applyCustom(it.id);
        });
        menu.appendChild(btn);
      });
    }

    var saveItem = document.createElement('button');
    saveItem.type = 'button';
    saveItem.setAttribute('role', 'menuitem');
    saveItem.className = 'dock-menu-save';
    saveItem.textContent = '保存当前布局…';
    saveItem.addEventListener('click', function () {
      closeMenus();
      promptName('保存当前布局', suggestLayoutName(), function (name) { saveLayoutAs(name); });
    });
    menu.appendChild(saveItem);
  }

  /* 命名输入：WebView2 的 window.prompt 会阻塞渲染进程（CDP 都拿不到回执），
     所以自绘一个轻量输入层，菜单栏和停靠工具条共用。 */
  var promptEl = null;
  function closePrompt() {
    if (!promptEl) return;
    try { promptEl.remove(); } catch (err) { /* ignore */ }
    promptEl = null;
  }
  function promptName(title, initial, onOk) {
    closePrompt();
    var veil = document.createElement('div');
    veil.className = 'sf-prompt-veil';
    var box = document.createElement('div');
    box.className = 'sf-prompt';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    var head = document.createElement('div');
    head.className = 'sf-prompt-title';
    head.textContent = title || '命名';
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'sf-prompt-input';
    input.maxLength = 40;
    input.value = initial || '';
    var row = document.createElement('div');
    row.className = 'sf-prompt-row';
    var okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'sf-prompt-ok';
    okBtn.textContent = '确定';
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
    function done(save) {
      var name = input.value.trim();
      closePrompt();
      if (!save) return;
      if (!name) return;
      if (typeof onOk === 'function') onOk(name);
    }
    okBtn.addEventListener('click', function () { done(true); });
    cancelBtn.addEventListener('click', function () { done(false); });
    input.addEventListener('keydown', function (ev) {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); done(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); done(false); }
    });
    veil.addEventListener('mousedown', function (ev) { if (ev.target === veil) done(false); });
    row.appendChild(okBtn);
    row.appendChild(cancelBtn);
    box.appendChild(head);
    box.appendChild(input);
    box.appendChild(row);
    veil.appendChild(box);
    document.body.appendChild(veil);
    promptEl = veil;
    window.setTimeout(function () { try { input.focus(); input.select(); } catch (err) { /* ignore */ } }, 0);
  }

  function suggestLayoutName() {
    var used = {};
    readCustoms().forEach(function (it) { used[it.name] = true; });
    var base = '布局';
    for (var i = 1; i < 100; i += 1) {
      var name = base + ' ' + i;
      if (!used[name]) return name;
    }
    return base + ' ' + Date.now();
  }
  function refreshMenus() {
    renderPanelMenu();
    renderPresetMenu();
  }
  function closeMenus() {
    if(state.menus.open==='tab' || state.menus.open==='float') SF.actionMenu?.hide();
    ['panels', 'presets', 'tab', 'float'].forEach(function (key) {
      var menu = state.menus[key];
      if (menu) menu.classList.add('hidden');
    });
    var buttons = { panels: $('dock-menu-panels'), presets: $('dock-menu-presets') };
    Object.keys(buttons).forEach(function (key) {
      if (buttons[key]) buttons[key].setAttribute('aria-expanded', 'false');
    });
    state.menus.open = '';
  }
  function toggleMenu(kind) {
    var menu = state.menus[kind];
    if (!menu) return;
    var willOpen = menu.classList.contains('hidden');
    closeMenus();
    if (!willOpen) return;
    if (kind === 'panels') renderPanelMenu();
    else renderPresetMenu();
    menu.classList.remove('hidden');
    state.menus.open = kind;
    var button = $(kind === 'panels' ? 'dock-menu-panels' : 'dock-menu-presets');
    if (button) button.setAttribute('aria-expanded', 'true');
    var first = menu.querySelector('button:not([disabled])');
    if (first && typeof first.focus === 'function') first.focus();
  }
  /* ---------- ⑤ 浮动组关闭（防误触 C-B）：标题栏 hover × + 右键菜单 ----------
     浮动态标签上的关闭 ×（20×20 热区）与「按住标签拖动」完全重叠，是误关的主因：
     已由 CSS 隐藏（body.dock-mode .dv-resize-container .dv-tab .dv-default-tab-action）。
     这里把关闭入口搬到浮动框标题栏右侧：默认 opacity:0/pointer-events:none，hover 或
     键盘聚焦才可用；另提供右键菜单兜底，保证"仍可关闭"。 */
  function groupOfElement(el) {
    var groups = (state.api && state.api.groups) || [];
    for (var i = 0; i < groups.length; i += 1) {
      var node = groups[i] && groups[i].element;
      if (node && (node === el || (node.contains && node.contains(el)))) return groups[i];
    }
    /* v1.32.0 D.3 修复：浮窗标题栏（.dv-floating-titlebar）与关闭 × 是 group.element 的
       **兄弟**节点（同挂在 .dv-resize-container 下），node.contains(el) 永远为 false，
       于是「关闭浮动组」的两个入口（× / 右键标题栏）都解析不到分组、点了没反应。
       这里补一条反向解析：按最近的 .dv-resize-container 反查其内部的分组。 */
    var host = el && el.closest ? el.closest('.dv-resize-container') : null;
    if (!host) return null;
    for (var j = 0; j < groups.length; j += 1) {
      var inner = groups[j] && groups[j].element;
      if (inner && host.contains(inner)) return groups[j];
    }
    return null;
  }
  function groupLabel(group) {
    var panel = group && group.panels && group.panels[0];
    var def = panel ? defOf(panel.id) : null;
    return def ? def.title : (panel ? panel.id : '浮动组');
  }
  /* ---------- v1.32.0 D.3：关闭浮窗后的「会话内单步 undo」 ----------
     1.29.0/1.29.1 §7 两次登记、一直被抱怨「关了找不回来」：点 × 关掉浮窗后只能从
     「面板 ▾」重开且一定回到停靠网格。这里在关闭前把「该浮窗在停靠区里的矩形」记进
     会话态（单槽，新值覆盖旧值），重开同一面板时恢复浮动态与原位置。
     边界（规格 §D.3 写死）：不持久化（不改 SCHEMA v7）；不做多步 undo 栈；
     被自动收回的第 4 个浮窗不写记录（它走 toggleFloat 的 moveTo，不经过这里）；
     重置布局 / 退出停靠 / 切预设三处清空；布局恢复（building/rebuilding）期间不恢复。 */
  /* 该浮动组在停靠区里的矩形：优先取 dockview 的 toJSON().floatingGroups[].position
     （与 writeLayout/sanitizeGrid 同源，jsdom 无布局引擎时也有值），退化时才量 element。 */
  function floatingGroupRect(ids) {
    var json = null;
    try { json = state.api ? state.api.toJSON() : null; } catch (err) { json = null; }
    var list = (json && json.floatingGroups) || [];
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i] || {};
      var views = (item.data && item.data.views) || [];
      var hit = false;
      for (var j = 0; j < views.length; j += 1) {
        if (ids.indexOf(views[j]) >= 0) { hit = true; break; }
      }
      if (!hit) continue;
      var pos = item.position || {};
      var rect = {
        left: Number(pos.left) || 0,
        top: Number(pos.top) || 0,
        width: Number(pos.width) || 0,
        height: Number(pos.height) || 0
      };
      if (rect.width > 0 && rect.height > 0) return rect;
    }
    return null;
  }
  function rememberClosedFloat(group, panels) {
    try {
      var ids = (panels || []).map(function (panel) { return panel && panel.id; })
        .filter(function (id) { return !!id; });
      if (!ids.length) return null;
      /* 统一成停靠区坐标（与 floatRect()/existingFloatRects() 同口径） */
      var rect = floatingGroupRect(ids);
      if (!rect) {
        var node = group && group.element;
        var box = node && typeof node.getBoundingClientRect === 'function' ?
          node.getBoundingClientRect() : null;
        if (!box || !box.width || !box.height) return null;
        rect = toDockRect(box, dockArea());
      }
      state.lastFloatClosed = {
        id: ids[0],
        ids: ids,
        rect: {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        },
        at: Date.now()
      };
      return state.lastFloatClosed;
    } catch (err) { warn('记录关闭浮窗失败', err); return null; }
  }
  /* 记录里的 rect（停靠区坐标 left/top/width/height）→ dockview 的 {x,y,width,height}；
     先过一遍与 floatRect() 同一套 FLOAT_INSET / FLOAT_MIN_W|H / clamp，
     保证「关窗后把窗口缩小再从面板 ▾ 重开」时浮窗仍完整落在停靠区内。 */
  function clampFloatRect(rect) {
    if (!rect) return null;
    var area = dockArea();
    var W = Math.max(1, area.width);
    var H = Math.max(1, area.height);
    var width = Number(rect.width);
    var height = Number(rect.height);
    if (!isFinite(width) || !isFinite(height) || width <= 0 || height <= 0) return null;
    var w = clamp(Math.round(width), FLOAT_MIN_W, Math.max(FLOAT_MIN_W, Math.round(W - FLOAT_INSET * 2)));
    var h = clamp(Math.round(height), FLOAT_MIN_H, Math.max(FLOAT_MIN_H, Math.round(H - FLOAT_INSET * 2)));
    var maxX = Math.max(FLOAT_INSET, W - w - FLOAT_INSET);
    var maxY = Math.max(FLOAT_INSET, H - h - FLOAT_INSET);
    var x = Number(rect.left);
    var y = Number(rect.top);
    return {
      x: Math.round(clamp(isFinite(x) ? x : FLOAT_INSET, FLOAT_INSET, maxX)),
      y: Math.round(clamp(isFinite(y) ? y : FLOAT_INSET, FLOAT_INSET, maxY)),
      width: Math.round(w),
      height: Math.round(h)
    };
  }
  function restoreClosedFloat(id) {
    var rec = state.lastFloatClosed;
    if (!rec) return false;
    /* 布局恢复/预设重建期间一律不恢复：否则加载布局会凭空多出浮窗 */
    if (state.building || state.rebuilding) return false;
    var matched = rec.id === id ||
      (Array.isArray(rec.ids) && rec.ids.indexOf(id) >= 0);
    if (!matched) return false;
    /* 单步 undo：用掉即清（第二次重开不再浮起来） */
    state.lastFloatClosed = null;
    var panel = panelOf(id);
    if (!panel) return false;
    var floats = (state.api && state.api.component && state.api.component.floatingGroups) || [];
    if (floats.length >= 3) return false;      /* 已到 3 个浮窗上限：保持停靠，不挤掉别人 */
    var rect = clampFloatRect(rec.rect);
    if (!rect) return false;
    try {
      state.api.addFloatingGroup(panel, rect);
    } catch (err) { warn('恢复浮窗失败', err); return false; }
    return true;
  }

  function closeFloatingGroup(group) {
    if (!group) return false;
    var panels = (group.panels || []).slice();
    if (!panels.length) return false;
    var label = groupLabel(group);
    /* 必须在 panel.api.close() 之前取矩形：关掉后 group.element 就没了 */
    rememberClosedFloat(group, panels);
    panels.forEach(function (panel) {
      try { panel.api.close(); } catch (err) { warn('关闭浮动面板失败', err); }
    });
    /* 降级文案（spec A.5 步 3 允许）：toast 无 action 参数时提示从「面板 ▾」重开。
       v1.32.0 D.3：文案点明「恢复浮窗」，同时保留「回到停靠网格」——后者是
       tools/test-float-ux.js D1.9a 的既有断言（无记录/记录已被占用时确实回停靠网格）。 */
    toast('已关闭「' + label + '」 · 可从「面板 ▾」重开恢复浮窗（回到停靠网格）');
    scheduleSave(0);
    return true;
  }
  function showFloatMenu(event,group) {
    if(!SF.ctx)return;
    let menu=state.menus.float;
    if(!menu){
      menu=document.createElement('div');
      menu.className='dock-menu dock-menu-float hidden';
      document.body.appendChild(menu);
      state.menus.float=menu;
    }
    const id=group.activePanel?.id||group.panels?.[0]?.id;
    const groups=[{title:'浮动组',items:[
      {id:'float.restore',label:'收回到停靠区',action:()=>toggleFloatOn(panelOf(id))},
      {id:'float.customize',label:'自定义面板…',action:()=>SF.panelOptions.open(id)},
      {id:'float.close',label:'关闭此浮动组',danger:true,action:()=>closeFloatingGroup(group)}
    ]}];
    if(SF.ctx.open({root:menu,zone:'floating',panel:id,trigger:event.target,groups,
      onClose:()=>{if(state.menus.open==='float')state.menus.open='';}
    },event.clientX,event.clientY))state.menus.open='float';
  }

  function toggleGroupMax(id) {
    if (!state.api) return;
    var panel = panelOf(id);
    if (!panel) return;
    var on = false;
    try { on = !!(state.api.hasMaximizedGroup && state.api.hasMaximizedGroup()); } catch (err) { on = false; }
    try {
      if (on) { state.api.exitMaximizedGroup(); state.maximized = null; }
      else { state.api.maximizeGroup(panel); state.maximized = id; }
    } catch (err) { warn('切换面板最大化失败', err); return; }
    updateToolbar();
    scheduleSave(0);
  }

  function panelState(id) {
    const def=defOf(id),panel=panelOf(id);
    if(!def)return null;
    return {title:isRail(id)?'远程侧栏':def.title,open:panelOpen(id),detached:external(id),closable:def.closable!==false,
      floatable:!!def.floatable,floating:!!panel && isFloating(panel),
      maximized:!!state.api?.hasMaximizedGroup?.()};
  }
  function showTabMenu(event,id,def) {
    if(!SF.ctx)return;
    let menu=state.menus.tab;
    if(!menu){
      menu=document.createElement('div');
      menu.className='dock-menu dock-menu-tab hidden';
      document.body.appendChild(menu);
      state.menus.tab=menu;
    }
    menu.dataset.tabPanel=id;
    const own=SF.appActions.dockPanelGroups(id);
    if(SF.ctx.open({root:menu,zone:'panel:'+id,panel:id,title:def.title+'面板',
      trigger:event.target,groups:own,footer:SF.ctx.panelTail(id,true),
      onClose:()=>{if(state.menus.open==='tab')state.menus.open='';}
    },event.clientX,event.clientY))state.menus.open='tab';
  }

  /* 捕获阶段绑定：先于 dockview 自己的标签处理，避免拖拽起手与菜单冲突 */
  function bindTabMenu() {
    var root = state.root;
    if (!root || root.getAttribute('data-tab-menu') === '1') return;
    root.setAttribute('data-tab-menu', '1');
    root.addEventListener('contextmenu', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      if (target.closest('[data-own-context-menu]')) return;   /* 面板自己弹菜单 */
      if (target.closest('.dock-pane,.dv-floating-titlebar')) return;
      var id = '';
      var tab = target.closest('.dv-tab');
      if (tab && root.contains(tab)) {
        id = tab.getAttribute('data-tab-panel-id') || '';
      } else {
        /* 面板内容区右键：v1.38.0 之前只认标签，内容为空（终端没开实例、AI 没会话、
           编辑区没开文件）时用户没有可点的标签区，右键就落到了宿主全局菜单上，
           表现为「空面板不能右键关闭」。这里回落到所在组的活动面板。 */
        var pane = target.closest('.dv-content-container') || target.closest('.dv-groupview');
        if (!pane || !root.contains(pane)) return;
        var group = groupOfElement(pane);
        var active = group && group.api ? group.api.activePanel : null;
        if (active && active.id) id = active.id;
        else {
          var first = group && group.panels && group.panels[0];
          if (first) id = first.id;
        }
      }
      if (!id) return;
      var def = defOf(id);
      if (!def) return;
      event.preventDefault();
      event.stopPropagation();
      showTabMenu(event, id, def);
    }, true);
  }

  function decorateFloatingGroups() {
    if (!state.active) return;
    var activePanel = state.api && state.api.activePanel;
    var activePanelId = activePanel ? activePanel.id : '';
    var boxes = document.querySelectorAll('.dock-root .dv-resize-container');
    for (var b = 0; b < boxes.length; b += 1) {
      var box = boxes[b];
      var group = groupOfElement(box);
      var panel = group && (group.panels || [])[0];
      var def = panel ? defOf(panel.id) : null;
      var label = def ? def.title : (panel ? panel.id : '浮动组');
      /* t20 C.1#9/C.2#7：浮窗级活动态（不动 z 序/聚焦），每次刷新（updateToolbar 调用）都同步 */
      var isActive = !!(activePanelId && group && (group.panels || []).some(function (p) { return p.id === activePanelId; }));
      box.setAttribute('data-float-active', isActive ? '1' : '0');
      var bar = box.querySelector('.dv-floating-titlebar');
      if (!bar) continue;
      /* t20 C.1#8/C.2#6①：标题栏显示面板名 */
      var nameEl = bar.querySelector('.dock-float-name');
      if (!nameEl) {
        nameEl = document.createElement('span');
        nameEl.className = 'dock-float-name';
        bar.appendChild(nameEl);
      }
      if (nameEl.textContent !== label) nameEl.textContent = label;
      nameEl.title = label;
      if (bar.getAttribute('data-float-decorated')) continue;
      bar.setAttribute('data-float-decorated', '1');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dock-float-close';
      btn.setAttribute('aria-label', '关闭浮动组');
      btn.title = '关闭浮动组（也可右键标题栏）';
      btn.textContent = '×';
      /* t20 C.2#6③：拖动意图守卫 —— 按下后移动 ≥4px 就不当作点击关闭（防「想拖却关掉」） */
      (function (button) {
        var downX = 0, downY = 0, moved = false;
        button.addEventListener('pointerdown', function (ev) {
          downX = ev.clientX; downY = ev.clientY; moved = false;
        });
        button.addEventListener('pointermove', function (ev) {
          if (Math.abs(ev.clientX - downX) >= 4 || Math.abs(ev.clientY - downY) >= 4) moved = true;
        });
        button.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          if (moved) { moved = false; return; }
          var g = groupOfElement(button);
          if (g) { closeFloatingGroup(g); return; }
          /* 兜底：分组对象不可用（如异常挂载）时退回 vendor 的标签关闭动作，保证「仍可关闭」 */
          var tabAction = button.parentNode && button.parentNode.querySelector('.dv-default-tab-action');
          if (tabAction) tabAction.click();
        });
      }(btn));
      bar.appendChild(btn);
      bar.addEventListener('contextmenu', function (event) {
        var g = groupOfElement(this);
        if (!g) return;
        event.preventDefault();
        event.stopPropagation();
        showFloatMenu(event, g);
      });
    }
  }

  /* ---------- 编辑区标题条（v1.31.0，对应 VS Code workbench.editor.showTabs = none） ----------
     停靠编辑区组自带的 30px 标签条（.dv-tabs-and-actions-container）就是页面中部
     「多出来的那条标题栏」。dockview 8.11.1 的 group.header.hidden 是它的官方开关
     （内部给标签条写 inline display:none），只对「组内恰好只有 editor」且非浮动态的组生效：
     文件/大纲/终端/工具等其他面板组的标签条一律保留，浮窗标题栏也不受影响。 */
  var editorHeader = { hidden: false, groupId: '' };

  function editorGroupTarget(group) {
    var panels = (group && group.panels) || [];
    if(state.contentReturn&&group.api?.location?.type!=='floating')
      return panels.length===1&&panels[0].id==='files';
    if (panels.length !== 1) return false;          /* 拖动混排后不隐藏，避免连带藏掉别的面板标签 */
    if (!panels[0] || panels[0].id !== 'editor') return false;
    var loc = null;
    try { loc = group.api && group.api.location; } catch (err) { loc = null; }
    return !(loc && loc.type === 'floating');       /* 浮动态保留标题栏（拖动/关闭手感靠它） */
  }
  function syncEditorHeader() {
    if (!state.active || !state.api) return editorHeader.hidden;
    state.hosts.editor?.classList.toggle('desk-tabbed-editor',!!state.contentReturn&&!!inlinePage(panelOf('editor')));
    if(window.document?.body){
      const enabled=!!state.contentReturn||!!SF.layoutStudio;
      if(document.body.classList.toggle)document.body.classList.toggle('verification-desk',!!state.contentReturn?.verification);
      if(document.body.classList.contains('content-desk')!==enabled)
        document.body.classList.toggle('content-desk',enabled);
      SF.contentDesk?.sync();
    }
    SF.terminalRail?.sync();
    var groups = state.api.groups || [];
    var hiddenId = '';
    groups.forEach(function (group) {
      syncGroupSurface(group);
      var header = group && group.header;
      if (!header) return;                          /* 旧版/异常分组：不隐藏，保持可用 */
      var want = editorGroupTarget(group);
      if (want && group.panels.some(p=>p.id==='editor')) hiddenId = group.id || '';
      if (!!header.hidden === want) return;
      try { header.hidden = want; } catch (err) { warn('切换编辑区标题条失败', err); }
    });
    editorHeader.hidden = !!hiddenId;
    editorHeader.groupId = hiddenId;
    return editorHeader.hidden;
  }

  function updateToolbar() {
    var count = apiPanels().length;
    if (state.exitBtn) state.exitBtn.textContent = '退出停靠布局 [' + count + ']';
    if (state.viewBtns && state.viewBtns.length) {
      const available=!!SF.appActions?.canSwitchMarkdownView?.();
      state.viewBtns[0].parentElement.hidden=!available;
      var currentView = '';
      try {
        if (window.SF && SF.appActions && SF.appActions.getView) currentView = SF.appActions.getView() || '';
      } catch (err) { currentView = ''; }
      state.viewBtns.forEach(function (btn) {
        btn.disabled=!available;
        var on = available && btn.getAttribute('data-view') === currentView;
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.classList.toggle('active', on);
      });
    }
    if (state.maxBtn) {
      var maximized = false;
      try { maximized = !!(state.api && state.api.hasMaximizedGroup && state.api.hasMaximizedGroup()); } catch (e) { maximized = false; }
      state.maxBtn.textContent = maximized ? '还原' : '最大化';
    }
    if (state.floatBtn) {
      var floating = isFloating(state.api && state.api.activePanel);
      state.floatBtn.textContent = floating ? '收回' : '浮动';
      /* t20 C.2#8：文案保持「浮动/收回」，可发现性靠 title/aria 说明（不用「浮动 [n]」） */
      var floatHint = floating ? '收回当前浮窗（Ctrl+Alt+F）' : '浮动当前面板（Ctrl+Alt+F）';
      state.floatBtn.title = floatHint;
      state.floatBtn.setAttribute('aria-label', floatHint);
    }
    /* 编辑区组的标签条随分组构成变化同步（幂等：只在不一致时写 header.hidden） */
    syncEditorHeader();
    /* ⑤ 每次工具条刷新顺带补齐浮动框标题栏的关闭按钮（幂等：data-float-decorated） */
    decorateFloatingGroups();
  }

  /* ---------- 键鼠事件（C.6） ---------- */
  function onDocumentPointerDown(event) {
    if (!state.menus.open) return;
    if (state.tools && state.tools.contains(event.target)) return;
    /* 标签右键菜单挂在 body 上，不在 state.tools 里。若不排除它，按下鼠标的
       那一刻菜单就被 hidden 掉，随后的 mouseup 落空、click 根本不会生成——
       表现为「菜单项点了没反应」（程序化的 element.click() 反而正常）。 */
    if (event.target && event.target.closest && event.target.closest('.dock-menu,.dw-menu')) return;
    closeMenus();
  }
  function onDocumentKeyDown(event) {
    if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
    if (!state.active) return;
    var key = event.key || '';
    if (key === 'Escape') {
      if (state.menus.open) { closeMenus(); event.preventDefault(); return; }
      try {
        if (state.api && state.api.hasMaximizedGroup && state.api.hasMaximizedGroup()) {
          state.api.exitMaximizedGroup();
          state.maximized = null;
          updateToolbar();
          scheduleSave(0);
          event.preventDefault();
        }
      } catch (err) { /* ignore */ }
      return;
    }
    if (!(event.ctrlKey && event.altKey)) return;
    if (key >= '1' && key <= '6') {
      event.preventDefault();
      focusGroup(Number(key) - 1);
      return;
    }
    if (key === 'ArrowLeft') { event.preventDefault(); cycleTab(-1); return; }
    if (key === 'ArrowRight') { event.preventDefault(); cycleTab(1); return; }
    var lower = key.toLowerCase();
    if (lower === 'm') { event.preventDefault(); toggleMaximize(); }
    else if (lower === 'f') { event.preventDefault(); toggleFloat(); }
    else if (lower === 'r') { event.preventDefault(); resetLayout(); }
  }
  function focusGroup(index) {
    var key = GROUP_ORDER[index];
    var group = groupFor(key);
    if (!group) return;
    try {
      if (group.api && group.api.setActive) group.api.setActive();
      var panel = group.activePanel;
      if (panel && panel.api && panel.api.setActive) panel.api.setActive();
      if (panel) notifyShown(panel.id);
    } catch (err) { warn('聚焦分组失败', err); }
  }
  function cycleTab(step) {
    var api = state.api;
    if (!api) return;
    var panel = api.activePanel;
    if (!panel) return;
    var group = panel.group || (panel.api && panel.api.group);
    if (!group || !group.panels || group.panels.length < 2) return;
    var list = group.panels;
    var index = list.indexOf(panel);
    if (index < 0) index = 0;
    var next = list[(index + step + list.length) % list.length];
    if (next && next.api && next.api.setActive) {
      try { next.api.setActive(); notifyShown(next.id); } catch (err) { warn('切换标签失败', err); }
    }
  }

  /* ---------- 布局变更入口（H3/H4：这里只置脏 + 排保存，不碰 DOM/尺寸） ---------- */
  function onLayoutChange() {
    if (!state.active) return;
    state.dirty = true;
    /* 用户手工调整（拖标签/拉分隔条/浮动）后预设标记变 custom（B.4）。
       预设刚应用/刚恢复时 dockview 还会补发若干 layout change，用时间窗把它们排除。 */
    if (!state.building && !state.rebuilding && state.preset !== 'custom' && Date.now() >= state.presetGuard) {
      state.preset = 'custom';
      if (state.menus.open === 'presets') renderPresetMenu();
    }
    /* 分组构成可能因拖入/拖出面板而变化：同步编辑区标题条。
       只在拖拽结束后才动 header（拖拽中改标签条会打断 ghost），松手由 endDrag 兜底。 */
    if (!state.building && !state.rebuilding && !state.dragging && !state.sashDragging) syncEditorHeader();
    if (state.dragging) return;               /* 拖拽中不写盘，松手后 onDidDrop 再排 */
    if (state.sashDragging) return;           /* 拉分隔条中同理：松手后一次性排保存 */
    scheduleSave(SAVE_DEBOUNCE);
  }
  function beginDrag() {
    if (!state.active) return;
    state.dragging = true;
    /* DEF-02：取消拖拽前已排队的 300ms 保存，保证 drop 前 0 次写入 */
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }
    state.saveUrgent = false;
    document.body.classList.add(DRAG_CLASS);
  }
  function endDrag() {
    if (!state.dragging) return;
    state.dragging = false;
    document.body.classList.remove(DRAG_CLASS);
    /* drop 后组内面板可能已变（特别是别的面板被拖进编辑区组）：
       立刻按最新分组重算编辑区标题条，避免「组里已有两个面板、标签条却还隐藏」
       导致激活面板是黑底终端时整块编辑区变黑且没有标签可切回。 */
    if (state.active) syncEditorHeader();
    alignAfterLayout();
    if (state.active) scheduleSave(SAVE_DEBOUNCE);   /* drop 后恰好 1 次（D.2） */
  }

  /* ---------- 拉分隔条（sash）时的流畅度（v1.29.3） ----------
     dockview 在拖 sash 时每帧重排各面板；面板内容（文件树/编辑器/终端 canvas）会跟着重排重绘。
     拖动期间给 body 加 `sash-dragging`：
       - CSS 侧暂时去掉卡片的圆角裁剪（border-radius 会让每帧重新栅格化裁剪层），
         关掉面板内指针事件（避免 hover/焦点样式重建），并给各区 contain:layout paint 隔离重排；
       - JS 侧把持久化推迟到松手之后（和拖标签 drop 同一口径），拖拽中零写盘。 */
  /* 拖拽态变化的对外广播：app.js 用 sf:sash-drag-end 把「拖拽中只置脏」的收尾接在
     结束点上（含下方 8s 兜底恢复路径）。老内核没有 CustomEvent 时静默跳过，
     拖拽本身不依赖这个事件。 */
  function dispatchSashEvent(name) {
    try {
      if (typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent(name));
    } catch (err) { /* 仅收尾提示，失败不影响拖拽 */ }
  }
  function beginSashDrag(event) {
    if (!state.active) return;
    var target = event && event.target;
    if (!target || !target.closest) return;
    if (!target.closest('.dv-sash')) return;
    if (state.sashDragging) return;
    state.sashDragging = true;
    document.body.classList.add('sash-dragging');
    dispatchSashEvent('sf:sash-drag-start');
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }
    /* 兜底：pointerup 丢失（指针捕获异常/拖出窗口/被 Esc 打断）时，
       8s 后强制恢复，避免 pointer-events:none 一直生效、界面看着像卡死。 */
    armSashTimeout();
  }
  function armSashTimeout() {
    if (!state.sashDragging) return;
    if (state.sashTimer) window.clearTimeout(state.sashTimer);
    state.sashTimer = window.setTimeout(function () {
      state.sashTimer = 0;
      endSashDrag();
    }, 8000);
  }
  function endSashDrag() {
    if (state.sashTimer) { window.clearTimeout(state.sashTimer); state.sashTimer = 0; }
    if (!state.sashDragging) return;
    state.sashDragging = false;
    document.body.classList.remove('sash-dragging');
    dispatchSashEvent('sf:sash-drag-end');
    alignAfterLayout();
    if (state.active) scheduleSave(SAVE_DEBOUNCE);
  }

  function bindApiEvents(api) {
    bindFrameMoves(api);
    api.onDidLayoutChange(onLayoutChange);
    if (api.onDidActivePanelChange) {
      api.onDidActivePanelChange(function (event) {
        var panel = event && (event.panel || event);
        var id = panel && panel.id;
        if (!id) return;
        if (state.pending[id] && state.attachFns[id]) {
          try { state.attachFns[id](); } catch (err) { warn('attach ' + id, err); }
        }
        if (!state.building && !state.rebuilding) {
          updateToolbar();
          notifyShown(id);
        }
      });
    }
    if (api.onDidAddPanel) {
      api.onDidAddPanel(function (panel) {
        var id = panel && panel.id;
        if (!id) return;
        if (state.attachFns[id] && !state.rebuilding) {
          try { state.attachFns[id](); } catch (err) { warn('attach ' + id, err); }
        }
        if (state.building || state.rebuilding) return;
        updateToolbar();
        refreshMenus();
      });
    }
    if (api.onDidRemoveGroup) {
      api.onDidRemoveGroup(function (group) {
        for (const [row,owner] of tabRows) {
          if (owner!==group && row.isConnected) continue;
          headerObserver.unobserve(row);
          tabRows.delete(row);
        }
      });
    }
    if (api.onDidRemovePanel) {
      api.onDidRemovePanel(function (panel) {
        var id = panel && panel.id;
        if (!id) return;
        var def = defOf(id);
        if (!state.building && !state.rebuilding && def && def.closable !== false) state.hidden[id] = true;
        if (state.building || state.rebuilding) return;
        if(!external(id))SF.workbench?.closed(id);
        finishAttach();
        updateToolbar();
        refreshMenus();
        scheduleSave(0);
        broadcastPanels();
      });
    }
    if (api.onDidMaximizedGroupChange) {
      api.onDidMaximizedGroupChange(function (event) {
        var on = !!(event && event.isMaximized);
        state.maximized = on ? (activePanelId() || state.maximized || null) : null;
        if (!on && state.active && !state.building && !state.rebuilding) announceVisible();
        updateToolbar();
        scheduleSave(0);
      });
    }
    if (api.onWillDragPanel) api.onWillDragPanel(beginDrag);
    if (api.onWillDragGroup) api.onWillDragGroup(beginDrag);
    if (api.onDidDrop) api.onDidDrop(endDrag);
    if (api.onWillDrop) api.onWillDrop(function () { /* 拖拽进行中：保持 dragging，松手后 saving */ });
  }

  /* ---------- 视口变化：只切密度标记 + 刷新最小尺寸约束 ----------
     不重建骨架、不搬面板节点（H1）、不写持久化（H3）。
     用 rAF 合帧而不是定时器：不引入 <1s 周期/延迟任务（H2）。 */
  function onWindowResize() {
    if (!state.active || state.resizeRaf) return;
    state.resizeRaf = window.requestAnimationFrame(function () {
      state.resizeRaf = 0;
      if (!state.active) return;
      var metrics = layoutMetrics();
      var density = metrics.compact ? 'compact' : 'normal';
      var densityChanged = document.body.getAttribute('data-dock-density') !== density;
      if (densityChanged) document.body.setAttribute('data-dock-density', density);
      /* 断点（宽度）或编辑区最小高（窗高 R13）变化时才重设约束；不重建、不搬节点、不写持久化 */
      if (densityChanged || state.lastEditorMinH !== metrics.editorMinH) {
        state.lastEditorMinH = metrics.editorMinH;
        state.presetGuard = Date.now() + 600;      /* 纯窗口缩放不把预设标记打成 custom */
        applyConstraints();
      }
      alignAfterLayout();
    });
  }

  /* ---------- 面板树初始化 ---------- */
  function createChrome() {
    var root = document.createElement('div');
    root.id = 'dock-root';
    root.className = 'dock-root';
    if (SF.panelBg && SF.panelBg.mount) SF.panelBg.mount(root);
    document.body.appendChild(root);
    state.root = root;
    bindTabMenu();

    state.hold = $('dock-hold');
    if (!state.hold) throw new Error('缺少面板暂存区');

    var tools = $('dock-tools');
    if (!tools) {
      tools = document.createElement('div');
      tools.id = 'dock-tools';
      tools.className = 'dock-tools';
      tools.setAttribute('role', 'toolbar');
      tools.setAttribute('aria-label', '停靠布局');
      var tabbar = $('tabbar');
      if (tabbar) tabbar.appendChild(tools);
      else document.body.appendChild(tools);
    }
    tools.classList.remove('hidden');
    state.tools = tools;
    buildToolbar(tools);
    refreshMenus();

    document.body.classList.add('dock-mode');
    var m = layoutMetrics();
    document.body.setAttribute('data-dock-density', m.compact ? 'compact' : 'normal');
  }
  function cleanupChrome() {
    closeMenus();
    state.hold = null;
    if (state.root && state.root.parentNode) state.root.parentNode.removeChild(state.root);
    state.root = null;
    var tools = state.tools || $('dock-tools');
    if (tools) {
      /* 初始化失败时保留命令槽以便重试。 */
      tools.innerHTML = '';
      tools.classList.add('hidden');
    }
    state.tools = null;
    state.exitBtn = null;
    state.floatBtn = null;
    state.maxBtn = null;
    state.viewBtns = [];
    state.menus.panels = null;
    state.menus.presets = null;
    if (state.menus.float && state.menus.float.parentNode) {
      state.menus.float.parentNode.removeChild(state.menus.float);
    }
    state.menus.float = null;
    state.menus.open = '';
    if (panelFrame) { window.cancelAnimationFrame(panelFrame); panelFrame = 0; }
    pendingShown.clear();
    state.hosts = {};
    state.attachFns = {};
    state.pending = {};
    document.body.classList.remove('dock-mode', DRAG_CLASS);
    document.body.removeAttribute('data-dock-density');
    document.body.removeAttribute('data-dock-theme');
  }
  function teardownObservers() {
    state.observers.forEach(function (mo) {
      try { mo.disconnect(); } catch (err) { /* ignore */ }
    });
    state.observers = [];
    if (state.keyHandler) {
      document.removeEventListener('keydown', state.keyHandler, true);
      state.keyHandler = null;
    }
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    document.removeEventListener('pointerup', endDrag, true);
    window.removeEventListener('resize', onWindowResize);
    window.removeEventListener('beforeunload', onBeforeUnload);
  }

  function enable(initialPreset) {
    if (state.active) return true;
    if (!available()) {
      toast('停靠框架未加载（ui/vendor/dockview）');
      return false;
    }
    state.origins = [];
    state.hosts = {};
    state.attachFns = {};
    state.pending = {};
    state.hidden = {};
    state.maximized = null;
    state.preset = 'writing';
    state.stats = { saves: 0, toJSON: 0, scheduled: 0, moves: 0, restoreFailures: 0 };
    state.dirty = false;
    state.saveUrgent = false;
    state.lastFloatClosed = null;                /* D.3：新会话不继承上次的浮窗记录 */
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }

    rememberAll();
    createChrome();
    state.active = true;
    state.building = true;

    try {
      state.api = DV.createDockview
        ? DV.createDockview(state.root, createOptions())
        : (function () {
          var comp = new DV.DockviewComponent(state.root, createOptions());
          if (comp.layout) comp.layout(state.root.clientWidth || 1200, state.root.clientHeight || 800);
          return comp;
        })();
    } catch (err) {
      state.active = false;
      state.building = false;
      warn('初始化失败', err);
      toast('停靠布局初始化失败：' + (err && err.message ? err.message : err));
      cleanupChrome();
      restoreOrigins();
      return false;
    }

    bindApiEvents(state.api);
    state.presetGuard = Date.now() + 600;

    var restored = false;
    var preset = PRESET_ORDER.indexOf(initialPreset) >= 0 ? initialPreset : '';
    var rec = preset ? null : (pendingWorkspaceLayout || readSaved());
    pendingWorkspaceLayout=null;
    if (rec) restored = restoreFrom(rec);
    if (!restored || !apiPanels().length) {
      state.hidden = {};
      state.preset = preset || 'writing';
      state.contentReturn=null;
      if(SF.layoutStudio||!preset&&!rec&&preferredDesk()){
        state.contentReturn={stock:true};
        state.preset='custom';
      }
      state.custom = '';
      state.maximized = null;
      buildBlueprint(state.preset);
      if (!preset && !rec) migratePanelChoice();
    }
    syncPanelTitles();
    applyConstraints();
    state.lastEditorMinH = layoutMetrics().editorMinH;
    applyTheme();
    state.building = false;

    state.keyHandler = onDocumentKeyDown;
    document.addEventListener('keydown', state.keyHandler, true);
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('pointerup', endDrag, true);
    window.addEventListener('resize', onWindowResize);
    window.addEventListener('beforeunload', onBeforeUnload);
    observeTheme();

    updateToolbar();
    refreshMenus();
    /* PKG-2/2.9：停靠态滚动根换成编辑区面板，让 app.js 把滚动监听重绑过来 */
    try { if (window.SF && SF.appActions && SF.appActions.rebindDocScroll) SF.appActions.rebindDocScroll(); } catch (err) { /* ignore */ }

    /* 一帧后补齐动态节点（#agent-panel 由 agent.js 创建）并通知首个可见面板 */
    var mounted = state.api;
    window.requestAnimationFrame(function () {
      if (!state.active || state.api !== mounted) return;
      finishAttach();
      if (state.root && state.root.clientWidth > 0 && state.root.clientHeight > 0) {
        try { state.api.layout(state.root.clientWidth, state.root.clientHeight); } catch (err) { /* ignore */ }
      }
      announceVisible();
      updateToolbar();
      // Both the persisted session and the host must be ready. On a warm
      // start file I/O may complete before Dockview's first animation frame.
      SF.workspaceReady?.then(ok=>{
        if(ok&&state.api===mounted&&state.active&&window.document?.body)startContentDesk();
      }).catch(err=>warn('工作台首屏初始化失败',err));
    });
    scheduleSave(0);
    return true;
  }

  function createOptions() {
    var options = {
      createComponent: createComponent,
      ...(SF.workbench ? {createRightHeaderActionComponent: SF.workbench.header} : {}),
      /* H5：常驻渲染，非活动面板内容不 detach（这是卡顿的根因修复） */
      defaultRenderer: 'always',
      floatingGroupBounds: 'boundedWithinViewport',
      disableFloatingGroups: false,
      disableDnd: false
    };
    var theme = themeOptions();
    if (theme.theme) options.theme = theme.theme;
    return options;
  }

  /* 存的布局 JSON 里带着当时的标签文字：面板改过名之后，恢复出来的还是旧名字
     （`hdl` 面板就曾一直显示「HDL 在线工具」）。名字以 PANELS 蓝图为准，恢复完统一刷一遍。 */
  function syncPanelTitles() {
    var api = state.api;
    if (!api) return;
    PANELS.forEach(function (d) {
      var p = api.getPanel ? api.getPanel(d.id) : null;
      if (!p) return;
      try {
        if (p.api && typeof p.api.setTitle === 'function') p.api.setTitle(d.title);
        else if (typeof p.setTitle === 'function') p.setTitle(d.title);
      } catch (err) { /* 面板已经关了就算了 */ }
    });
  }

  function restoreFrom(rec) {
    var api = state.api;
    var grid = sanitizeGrid(rec && rec.grid, rec && rec.hidden);
    if (!grid) return false;
    var hidden = {};
    (rec && rec.hidden ? rec.hidden : []).forEach(function (id) {
      if (defOf(id)) hidden[id] = true;
    });
    state.preset = rec && PRESETS[rec.preset] ? rec.preset : 'custom';
    pinnedTool=bottomTools.includes(rec.pinnedTool)?rec.pinnedTool:null;
    const prior=rec?.contentReturn;
    state.contentReturn=prior?.stock===true?{stock:true,verification:!!rec.verification}:prior?.v===SCHEMA&&prior.grid?.grid?.root&&Array.isArray(prior.hidden)
      && !prior.contentReturn?prior:null;
    state.rebuilding = true;
    var ok = false;
    try {
      api.fromJSON(grid);
      if(SF.layoutStudio){
        state.contentReturn={stock:true};
        const ai=panelOf('agent');if(ai){ai.api.close();hidden.agent=true;}
      }
      // Fold a saved v3.2 Remote tab into Terminal on content desks only.
      const legacyRemote=panelOf('remote');
      if(legacyRemote&&isRail('remote')){
        const focused=api.activePanel===legacyRemote;
        const anchor=panelOf('editor')||panelOf('hdl')||legacyRemote;
        if(!panelOf('terminal')&&!external('terminal'))
          addPanelById('terminal',{referencePanel:anchor,direction:'within'});
        if(panelOf('terminal')||external('terminal')){
          legacyRemote.api.close();hidden.remote=true;
          if(focused)activatePanel('terminal');
        }
      }
      // Older content snapshots placed consoles in an implicit bottom group
      // and Remote alongside Files. Retain explicit splits and floating views.
      if(state.contentReturn&&!rec.deskTabs){
        const anchor=[panelOf('editor'),panelOf('hdl')].find(inlinePage);
        if(anchor){
          const dest=groupOf(anchor),selected=dest.activePanel?.id;
          for(const p of apiPanels().filter(inlinePage)){
            const source=groupOf(p);
            if(!source||source===dest||p.id===pinnedTool)continue;
            if(source.panels.some(x=>x.id==='files')||source.panels.every(x=>bottomTools.includes(x.id)))
              p.api.moveTo({group:dest,position:'center'});
          }
          if(selected)activatePanel(selected);
        }
      }
      for(const id of SF.screens?.list()||[]){
        const duplicate=panelOf(id);
        if(duplicate){duplicate.api.close();hidden[id]=true;}
      }
      ok = true;
    } catch (err) {
      warn('fromJSON 失败，改回默认布局', err);
      ok = false;
    }
    state.rebuilding = false;
    if (!ok) return false;
    state.hidden = hidden;
    ensureAllPanels();
    syncPanelTitles();                       /* B.6.2/L7：缺面板按 hidden 补齐，保留用户布局 */
    PANEL_ORDER.forEach(function (id) { if (panelOf(id)) delete state.hidden[id]; });
    const restoredMax=rec?.maximized==='outline'?'files':rec?.maximized;
    state.maximized = restoredMax&&panelOf(restoredMax)?restoredMax:null;
    if (state.maximized) {
      try { api.maximizeGroup(panelOf(state.maximized)); } catch (err) { state.maximized = null; }
    }
    return true;
  }

  function restoreWorkspaceLayout(rec) {
    if (!rec || rec.v!==SCHEMA || !rec.grid?.grid?.root || !Array.isArray(rec.hidden)) return false;
    if (!state.active || !state.api) {
      pendingWorkspaceLayout=rec;
      return true;
    }
    const current=collectRecord();
    if (current && !!current.verification===!!rec.verification && !!current.contentReturn===!!rec.contentReturn && current.maximized===rec.maximized && current.preset===rec.preset &&
        JSON.stringify(current.grid)===JSON.stringify(rec.grid)) return true;
    if (state.saveTimer) {clearTimeout(state.saveTimer);state.saveTimer=0;}
    state.lastFloatClosed=null;
    state.saveUrgent=false;
    state.building=true;
    let ok=false;
    try {
      ok=restoreFrom(rec);
      if (ok) {
        state.custom='';
        state.presetGuard=Date.now()+600;
        applyConstraints();
        applyTheme();
        state.lastEditorMinH=layoutMetrics().editorMinH;
      }
    } catch(err) {warn('工作区布局恢复失败',err);}
    finally {state.building=false;}
    if (!ok) {
      if (!current || !restoreFrom(current)) rebuild('writing');
      toast('无法恢复工作区布局，已保留可用面板');
      return false;
    }
    finishAttach();
    announceVisible();
    updateToolbar();
    refreshMenus();
    scheduleSave(0);
    return true;
  }

  /* ---------- 命名布局方案（自定义预设） ---------- */
  function customStore(){
    return SF.layoutRecords(localStorage,CUSTOM_KEY+'.2.'+SF.deskState.mode(),obj=>Array.isArray(obj?.items)&&[1,2].includes(obj.version),CUSTOM_KEY);
  }
  function readCustoms() {
    try {
      var obj = customStore().read();
      if (!obj || !Array.isArray(obj.items)) return [];
      return obj.items.filter(function (it) {
        return it && typeof it.name === 'string' && it.name && it.rec?.grid && !!it.rec.contentReturn===!!state.contentReturn&&!!it.rec.verification===!!state.contentReturn?.verification;
      });
    } catch (err) { return []; }
  }
  function writeCustoms(items) {
    try {
      customStore().write({version:2,items});
      return true;
    } catch (err) { warn('写命名布局失败', err); toast('布局保存失败：存储空间不足'); return false; }
  }
  function saveLayoutAs(name) {
    var clean = String(name || '').trim();
    if (!clean) return false;
    var rec = collectRecord();
    if (!rec) { toast('停靠模式未开启，无法保存布局'); return false; }
    var items = readCustoms();
    var exist = null;
    for (var i = 0; i < items.length; i += 1) { if (items[i].name === clean) { exist = items[i]; break; } }
    if (exist) {
      exist.rec = rec;
      exist.savedAt = rec.savedAt;
      state.custom = exist.id;
    } else {
      var id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      items.push({ id: id, name: clean, savedAt: rec.savedAt, rec: rec });
      state.custom = id;
    }
    if (!writeCustoms(items)) return false;
    refreshMenus();
    toast(exist ? ('布局「' + clean + '」已更新') : ('布局「' + clean + '」已保存'));
    return true;
  }
  function applyCustom(id) {
    var items = readCustoms();
    var hit = null;
    for (var i = 0; i < items.length; i += 1) { if (items[i].id === id) { hit = items[i]; break; } }
    if (!hit) return false;
    if (!state.active && !enable()) return false;
    // 老的命名布局可能没有版本号与 hidden。与工作区恢复共用校验和失败回退。
    var rec = Object.assign({ hidden: [] }, hit.rec);
    if (!rec.v || rec.v < SCHEMA) rec.v = SCHEMA;
    saveUndo();
    if (!restoreWorkspaceLayout(rec)) { toast('布局「' + hit.name + '」恢复失败'); return false; }
    state.custom = hit.id;
    refreshMenus();
    toast('已切换到布局「' + hit.name + '」');
    return true;
  }
  function deleteCustom(id) {
    var items = readCustoms();
    var hit = null;
    for (var i = 0; i < items.length; i += 1) { if (items[i].id === id) { hit = items[i]; break; } }
    if (!hit) return false;
    items = items.filter(function (it) { return it.id !== id; });
    if (!writeCustoms(items)) return false;
    if (state.custom === id) state.custom = '';
    refreshMenus();
    toast('已删除布局「' + hit.name + '」');
    return true;
  }
  function listCustoms() {
    return readCustoms().map(function (it) { return { id: it.id, name: it.name, savedAt: it.savedAt }; });
  }

  function onBeforeUnload() {
    if (!state.active) return;
    if (state.saveTimer) { window.clearTimeout(state.saveTimer); state.saveTimer = 0; }
    writeLayout(true);
  }

  /* ---------- 对外只读快照（qa / 回归测试用） ---------- */
  function getLayoutSnapshot() {
    if (!state.active || !state.api) return null;
    var json = null;
    try { json = state.api.toJSON(); } catch (err) { json = null; }
    return {
      active: state.active,
      preset: state.preset,
      panelCount: apiPanels().length,
      panels: apiPanels().map(function (p) { return p.id; }),
      hidden: Object.keys(state.hidden).filter(function (id) { return !panelOf(id); }).sort(),
      maximized: state.maximized,
      groups: ((state.api && state.api.groups) || []).map(function (group) {
        return {
          id: group.id,
          panels: (group.panels || []).map(function (p) { return p.id; }),
          active: group.activePanel ? group.activePanel.id : ''
        };
      }),
      floats: (json && json.floatingGroups || []).map(function (item) {
        return {
          id: item && item.data && item.data.views && item.data.views[0],
          position: (item && item.position) || null
        };
      }),
      stats: {
        saves: state.stats.saves,
        toJSON: state.stats.toJSON,
        moves: state.stats.moves,
        observedHeaders: tabRows.size,
        restoreFailures: state.stats.restoreFailures
      }
    };
  }
  function stats() {
    return {
      saves: state.stats.saves,
      toJSON: state.stats.toJSON,
      scheduled: state.stats.scheduled,
      moves: state.stats.moves,
      restoreFailures: state.stats.restoreFailures,
      dragging: state.dragging,
      active: state.active,
      saveTimer: !!state.saveTimer,
      hidden: Object.keys(state.hidden)
    };
  }
  function syncViewButtons() {
    if (!state.active) return;
    if (state.menus.open) refreshMenus();
    updateToolbar();
  }

  /* 编辑区组的 dockview 标题条是隐藏的（文档标签占那一行），所以它的 × 放在
     #editor-tabstrip 右端，行为与其它面板标签的 × 一致：关掉整个编辑区面板。 */
  function bindEditorPaneClose() {
    var btn = document.getElementById('btn-tab-close');
    if (!btn || btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      closePanel('editor');
    });
  }

  /* 编辑区组的 dockview 标题条被整条隐藏，面板标签没有可抓的地方，
     所以让 #editor-tabstrip 自己当拖拽源：拖动超过阈值后跟随指针，
     松手落在哪个组，就把编辑区面板 moveTo 过去（作为标签并入该组）。
     这是 B 方案的落地——保持一行，不把标题条放回来。 */
  var editorDrag = null;

  function groupAtPoint(x, y) {
    var api = state.api;
    if (!api) return null;
    var groups = api.groups || [];
    for (var i = 0; i < groups.length; i += 1) {
      var el = groups[i] && groups[i].element;
      if (!el) continue;
      var r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return groups[i];
    }
    return null;
  }

  function clearDropTarget() {
    var marked = document.querySelectorAll('.editor-drop-target');
    for (var i = 0; i < marked.length; i += 1) marked[i].classList.remove('editor-drop-target');
  }

  function endEditorDrag() {
    editorDrag = null;
    document.body.classList.remove('editor-pane-dragging');
    clearDropTarget();
  }

  function bindEditorPaneDrag() {
    var strip = document.getElementById('editor-tabstrip');
    if (!strip || strip.dataset.dragBound === '1') return;
    strip.dataset.dragBound = '1';

    strip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if(state.contentReturn&&e.target.closest('.tab,button'))return;
      if (e.target.closest('#btn-tab-new, #btn-tab-close, #tab-more')) return;
      var panel = panelOf('editor');
      if (!panel) return;
      editorDrag = { x: e.clientX, y: e.clientY, started: false, panel: panel, pid: e.pointerId };
    });

    window.addEventListener('pointermove', function (e) {
      var d = editorDrag;
      if (!d || e.pointerId !== d.pid) return;
      if (!d.started) {
        if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 6) return;
        d.started = true;
        document.body.classList.add('editor-pane-dragging');
      }
      clearDropTarget();
      var g = groupAtPoint(e.clientX, e.clientY);
      var own = d.panel.group && d.panel.group.id;
      if (g && g.element && g.id !== own) g.element.classList.add('editor-drop-target');
    });

    window.addEventListener('pointerup', function (e) {
      var d = editorDrag;
      if (!d) return;
      var started = d.started;
      var g = started ? groupAtPoint(e.clientX, e.clientY) : null;
      var own = d.panel.group && d.panel.group.id;
      endEditorDrag();
      if(!g&&started){SF.screens?.dragOutside?.('editor',e);return;}
      if (!g || g.id === own) return;
      try {
        d.panel.api.moveTo({ group: g, position: 'center' });
        syncEditorHeader();
        updateToolbar();
        scheduleSave(SAVE_DEBOUNCE);
        toast('已把「编辑区」并入该面板组');
      } catch (err) { warn('拖动编辑区失败', err); }
    }, true);

    window.addEventListener('pointercancel', function (e) {
      if (!editorDrag || e.pointerId !== editorDrag.pid) return;
      endEditorDrag();
    });
  }

  function init() {
    bindEditorPaneClose();
    bindEditorPaneDrag();
    /* 拉 sash 的拖拽起止（捕获阶段，dockview 自己的监听不受影响） */
    document.addEventListener('pointerdown', beginSashDrag, true);
    document.addEventListener('mousedown', function (e) { if (!state.sashDragging) beginSashDrag(e); }, true);
    /* 窗口拉伸（拖窗口边框）时：立刻打标记，rAF 合并高频 resize，松手 220ms 后收尾。
       CSS 侧在标记期间关过渡、去卡片圆角（避免每帧重栅格化圆角遮罩）。 */
    var winResizeTimer = 0;
    window.addEventListener('resize', function () {
      document.body.classList.add('window-resizing');
      if (winResizeTimer) window.clearTimeout(winResizeTimer);
      winResizeTimer = window.setTimeout(function () {
        winResizeTimer = 0;
        document.body.classList.remove('window-resizing');
      }, 220);
    }, { passive: true });
    window.addEventListener('pointermove', armSashTimeout, { capture:true, passive:true });
    window.addEventListener('contextmenu', endSashDrag, true);
    window.addEventListener('pointerup', endSashDrag, true);
    window.addEventListener('mouseup', endSashDrag, true);
    window.addEventListener('pointercancel', endSashDrag, true);
    window.addEventListener('blur', endSashDrag);
    /* 拖拽态只应出现在按住期间：任何非 sash 的按下都说明上一次没收到抬指，立即清理 */
    document.addEventListener('pointerdown', function (e) {
      if (!state.sashDragging) return;
      var t = e && e.target;
      if (t && t.closest && t.closest('.dv-sash')) return;
      endSashDrag();
    }, true);
    // 各模块在 DOMContentLoaded 注册的面板先完成初始化，下一帧挂载。
    function mount() {
      if (state.active) return;
      try { if (enable()) return; }
      catch (err) { warn('初始化面板失败', err); }
      // 保留现有文档 DOM 和持久化快照，只销毁未完成的面板树。
      state.building = false;
      state.rebuilding = true;
      state.active = false;
      teardownObservers();
      try { state.api?.dispose(); } catch (err) { warn('面板清理失败',err); }
      state.api = null;
      state.rebuilding = false;
      restoreOrigins();
      cleanupChrome();
      var status = $('dock-retry');
      if (!status) {
        status = document.createElement('div');
        status.id = 'dock-retry';
        status.setAttribute('role','alert');
        status.textContent = '面板加载失败。请重试或检查本地安装文件。';
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '重试';
        retry.addEventListener('click', function () { status.remove(); mount(); });
        status.appendChild(retry);
        document.body.appendChild(status);
      }
    }
    if (window.requestAnimationFrame) window.requestAnimationFrame(mount);
    else window.setTimeout(mount, 0);
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    registerView, unregisterView,arrangePreset,
    capturePreset:()=>SF.layoutModel.capture(collectRecord()),
    layoutRecord:collectRecord,
    useContentDesk,selectDesk,verificationMode:()=>!!state.contentReturn?.verification,arrangeContent,toggleDeskTool,toggleDeskNavigation,startContentDesk,
    deskGroups,moveDeskPage,pinTool,toolForDesk,pinnedTool:()=>pinnedTool,
    rebuilding:()=>state.building||state.rebuilding,
    contentMode:()=>!!state.contentReturn||!!SF.layoutStudio,
    contentSplit:()=>!!(panelOf('editor')&&panelOf('hdl')&&groupOf(panelOf('editor'))!==groupOf(panelOf('hdl'))),
    revealPanel: revealPanel,
    isPanelVisible: isPanelVisible,
    syncSurfaces: syncSurfaces,
    panelState: panelState,
    currentPanel: function () { return state.api?.activePanel?.id || 'editor'; },
    togglePanelFloat: function (id) { return toggleFloatOn(panelOf(id)); },
    isActive: function () { return state.active; },
    available: available,
    resetLayout: resetLayout,
    applyPreset,undoLayout,saveUndo,canUndoLayout:()=>!!undoLayouts[SF.deskState.mode()],
    defaultMode:()=>preferredDesk()?'content':'panels',setDefaultMode:rememberMode,
    modePresets:()=>state.contentReturn?.verification?[{id:'verify',label:'源码与波形'},{id:'trace',label:'波形调试'},{id:'regress',label:'回归矩阵'}]:state.contentReturn?[{id:'read',label:'文档阅读'},{id:'wave',label:'波形分析'},{id:'debug',label:'源码与事务'}]:SF.dock.presetList(),
    presetList: function () {
      return PRESET_ORDER.map(function (id) { return { id: id, label: PRESETS[id].label }; });
    },
    /* 命名布局方案 */
    saveLayoutAs: saveLayoutAs,
    applyCustom: applyCustom,
    deleteCustom: deleteCustom,
    listCustoms: listCustoms,
    promptName: promptName,
    suggestLayoutName: suggestLayoutName,
    openPanel: openPanel,
    closePanel: closePanel,
    closeMenus: closeMenus,
    toggleGroupMax: toggleGroupMax,
    getLayoutSnapshot: getLayoutSnapshot,
    captureWorkspaceLayout: ()=>{const rec=collectRecord();return rec?SF.deskState.pack(rec):null;},
    storedDocuments:SF.deskState.documents,
    beginWorkspace(rec){
      undoLayouts={};SF.deskState.begin(rec);
      if(rec)return restoreWorkspaceLayout(rec);
      if(SF.layoutStudio)return SF.layoutStudio.start(true);
      if(!state.active)return;
      if(preferredDesk())return rebuild('custom',{stock:true});
      return rebuild('writing');
    },
    restoreWorkspaceLayout: restoreWorkspaceLayout,
    stats: stats,
    /* v1.32.3：面板菜单取数（唯一事实源）与显隐查询 */
    panelList: publicPanels,
    /* v1.42.0 D.1-C：能力清单（只读）与三方自检（停靠蓝图 / 菜单 / 设置行） */
    abilityList: abilityList,
    abilityAudit: abilityAudit,
    isPanelOpen:panelOpen,
    externalSlot(id) {
      const p=panelOf(id),host=state.hosts[id],group=groupOf(p);
      const sibling=group?.panels?.find(other=>other.id!==id);
      if(!host||!p)return null;
      let placement=sibling?{referencePanel:sibling.id,direction:'within'}:null;
      if(!sibling&&!isFloating(p)&&group?.element){
        const a=group.element.getBoundingClientRect();
        let score=Infinity;
        for(const other of state.api.groups){
          if(group===other||!other.element||!other.activePanel||isFloating(other.activePanel))continue;
          const b=other.element.getBoundingClientRect();
          const h=Math.min(a.right,b.right)-Math.max(a.left,b.left);
          const v=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
          if(h<=0&&v<=0)continue;
          const side=v>h;
          const gap=side?Math.min(Math.abs(a.left-b.right),Math.abs(a.right-b.left)):
            Math.min(Math.abs(a.top-b.bottom),Math.abs(a.bottom-b.top));
          const weight=gap-Math.max(0,side?v:h)*.001;
          if(weight>=score)continue;
          score=weight;
          placement={referencePanel:other.activePanel.id,
            direction:side?(a.left<b.left?'left':'right'):(a.top<b.top?'above':'below'),
            ...(side?{initialWidth:a.width}:{initialHeight:a.height})};
        }
      }
      return {host,body:host.querySelector('.dock-pane-body'),placement,
        title:defOf(id).title,maximized:state.maximized===id,close(){p.api.close();}};
    },
    parkFromWindow(id,nodes,placement) {
      for(const node of nodes)state.hold.appendChild(node);
      if(!panelOf(id))openPanel(id,placement);
      state.pending[id]=true;finishAttach();revealPanel(id);notifyShown(id);scheduleSave(0);
      return !!state.hosts[id]?.querySelector('.dock-pane-body')?.firstElementChild;
    },
    /* v1.31.0：编辑区组标签条状态（只读；qa/回归用，业务代码不要依赖） */
    editorHeader: function () { return { hidden: editorHeader.hidden, groupId: editorHeader.groupId }; },
    /* v1.32.0 D.3：会话内「刚被 × 关掉的浮窗」记录（只读；qa/回归用，业务代码不要依赖） */
    lastFloatClosed: function () {
      var rec = state.lastFloatClosed;
      if (!rec) return null;
      return {
        id: rec.id,
        ids: (rec.ids || []).slice(),
        rect: {
          left: rec.rect.left,
          top: rec.rect.top,
          width: rec.rect.width,
          height: rec.rect.height
        },
        at: rec.at
      };
    },
    syncViewButtons: syncViewButtons,
    /* 诊断用（qa / 回归测试触发布局变更、读取断点尺寸）；业务代码不要依赖 */
    _api: function () { return state.api; },
    _floatPanel: function (id) { var p = panelOf(id); return p ? toggleFloatOn(p) : false; },
    _metrics: function () { return layoutMetrics(); }
  };
})();

/* ---------- v1.45.0 D.1-C：本地插件注册表（SF.plugins） ----------
   只做本地描述符登记：校验/规范化（register）、只读列表副本（list）、启停
   持久化（setEnabled，写 sf-desk-settings 内部的 sf-desk-plugins 键）、命令
   贡献（commands）与清单 JSON（manifest）。不做远程安装/插件市场，不新增
   存储顶层键。dock.js 在 app.js 之后加载，app.js 侧访问均带运行期守卫。 */
window.SF.plugins = (function () {
  'use strict';
  var API_VERSION = '1';
  var STORE_KEY = 'sf-desk-plugins';
  var ID_RE = /^[a-z][a-z0-9._-]{2,47}$/;
  var CMD_ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
  var VERSION_RE = /^\d+\.\d+\.\d+$/;
  var COSTS = ['轻', '中', '重'];
  var CONTRIB_KEYS = ['commands', 'panels', 'exporters', 'healthRules', 'searchProviders', 'aiProviders', 'decoders'];
  var registry = Object.create(null);   /* id -> 内部记录（含 run 函数与面板等贡献） */
  var memStore = {};                    /* SF.settings 不可用时的内存降级 */

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function cloneValue(v) {
    if (Array.isArray(v)) return v.map(cloneValue);
    if (isPlainObject(v)) {
      var out = {};
      Object.keys(v).forEach(function (k) { out[k] = cloneValue(v[k]); });
      return out;
    }
    return v;
  }
  function readStoredString() {
    try {
      if (window.SF && SF.settings && typeof SF.settings.get === 'function') {
        var raw = SF.settings.get(STORE_KEY, '{}');
        return typeof raw === 'string' ? raw : '';
      }
    } catch (e) { /* ignore */ }
    return memStore[STORE_KEY] || '';
  }
  function writeStoredString(text) {
    try {
      if (window.SF && SF.settings && typeof SF.settings.set === 'function') {
        SF.settings.set(STORE_KEY, text);
        return;
      }
    } catch (e) { /* ignore */ }
    memStore[STORE_KEY] = text;
  }
  function parseMap(raw) {
    try {
      var obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!isPlainObject(obj)) return {};
      var out = {};
      Object.keys(obj).forEach(function (k) { if (typeof obj[k] === 'boolean') out[k] = obj[k]; });
      return out;
    } catch (e) { return {}; }
  }
  function publicRow(rec) {
    return {
      id: rec.id,
      title: rec.title,
      desc: rec.desc,
      group: rec.group,
      version: rec.version,
      apiVersion: rec.apiVersion,
      cost: rec.cost,
      deps: rec.deps.slice(),
      source: rec.source,
      enabled: !!rec.enabled,
      params: cloneValue(rec.params),
      contributes: {
        commands: rec.contributes.commands.map(function (c) { return { id: c.id, title: c.title }; }),
        panels: rec.contributes.panels.slice(),
        decoders: cloneValue(rec.contributes.decoders),
        exporters: rec.contributes.exporters.slice(),
        healthRules: rec.contributes.healthRules.slice(),
        searchProviders: rec.contributes.searchProviders.slice(),
        aiProviders: rec.contributes.aiProviders.slice()
      },
      commandCount: rec.contributes.commands.length,
      panelCount: rec.contributes.panels.length
    };
  }

  /* 登记本地插件描述符：整体校验通过才落表，否则返回 null（不部分注册、不抛异常）。 */
  function register(desc) {
    try {
      if (!isPlainObject(desc)) return null;
      if (typeof desc.id !== 'string' || !ID_RE.test(desc.id)) return null;
      if (registry[desc.id]) return null;
      if (typeof desc.title !== 'string') return null;
      var title = desc.title.trim();
      if (!title || title.length > 80) return null;
      if (typeof desc.version !== 'string' || !VERSION_RE.test(desc.version)) return null;
      if (desc.apiVersion !== undefined && String(desc.apiVersion) !== '1') return null;
      var apiVersion = '1';
      var descText = '';
      if (desc.desc !== undefined) {
        if (typeof desc.desc !== 'string') return null;
        descText = desc.desc.trim();
        if (descText.length > 200) return null;
      }
      var group = '扩展';
      if (desc.group !== undefined) {
        if (typeof desc.group !== 'string') return null;
        group = desc.group.trim();
        if (!group) group = '扩展';
        if (group.length > 40) return null;
      }
      var cost = '中';
      if (desc.cost !== undefined) {
        if (COSTS.indexOf(desc.cost) < 0) return null;
        cost = desc.cost;
      }
      var deps = [];
      if (desc.deps !== undefined) {
        if (!Array.isArray(desc.deps)) return null;
        for (var d = 0; d < desc.deps.length; d += 1) {
          if (typeof desc.deps[d] !== 'string' || !desc.deps[d].trim()) return null;
        }
        deps = desc.deps.slice();
      }
      var params = {};
      if (desc.params !== undefined) {
        if (!isPlainObject(desc.params)) return null;
        params = cloneValue(desc.params);
      }
      var contributes = { commands: [], panels: [], exporters: [], healthRules: [], searchProviders: [], aiProviders: [], decoders: [] };
      if (desc.contributes !== undefined) {
        if (!isPlainObject(desc.contributes)) return null;
        var c = desc.contributes;
        for (var k = 0; k < CONTRIB_KEYS.length; k += 1) {
          var key = CONTRIB_KEYS[k];
          if (c[key] === undefined) continue;
          if (!Array.isArray(c[key])) return null;
          contributes[key] = c[key].slice();
        }
        var seenCmd = Object.create(null);
        var cmds = [];
        for (var i = 0; i < contributes.commands.length; i += 1) {
          var cmd = contributes.commands[i];
          if (!isPlainObject(cmd)) return null;
          if (typeof cmd.id !== 'string' || !CMD_ID_RE.test(cmd.id)) return null;
          if (seenCmd[cmd.id]) return null;
          seenCmd[cmd.id] = true;
          if (typeof cmd.title !== 'string') return null;
          var cmdTitle = cmd.title.trim();
          if (!cmdTitle || cmdTitle.length > 80) return null;
          if (typeof cmd.run !== 'function') return null;
          cmds.push({ id: cmd.id, title: cmdTitle, run: cmd.run });
        }
        contributes.commands = cmds;
      }
      var stored = parseMap(readStoredString());
      var enabled = desc.enabled === false ? false : true;
      if (typeof stored[desc.id] === 'boolean') enabled = stored[desc.id];
      registry[desc.id] = {
        id: desc.id,
        title: title,
        desc: descText,
        group: group,
        version: desc.version,
        apiVersion: apiVersion,
        cost: cost,
        deps: deps,
        source: 'local',
        enabled: enabled,
        params: params,
        contributes: contributes
      };
      return publicRow(registry[desc.id]);
    } catch (e) { return null; }
  }

  /* 只读列表副本（不含 run），按 id 升序；每次返回全新对象/数组。 */
  function list() {
    return Object.keys(registry).sort().map(function (id) { return publicRow(registry[id]); });
  }

  function setEnabled(id, enabled) {
    if (typeof id !== 'string' || !registry[id]) return false;
    var next = !!enabled;
    registry[id].enabled = next;
    var map = {};
    Object.keys(registry).forEach(function (pid) {
      map[pid] = pid === id ? next : !!registry[pid].enabled;
    });
    writeStoredString(JSON.stringify(map));
    try {
      if (typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('sf:plugins-changed', { detail: { id: id, enabled: next } }));
      }
    } catch (e) { /* ignore */ }
    return true;
  }

  /* 命令贡献：仅 enabled 插件，插件按 id 升序、命令按声明序；id 用 plugin. 前缀，
     run 保留原函数引用，返回项每次新建。 */
  function commands() {
    var out = [];
    Object.keys(registry).sort().forEach(function (pid) {
      var rec = registry[pid];
      if (!rec.enabled) return;
      rec.contributes.commands.forEach(function (cmd) {
        out.push({
          id: 'plugin.' + pid + '.' + cmd.id,
          label: '插件: ' + cmd.title,
          title: cmd.title,
          pluginId: pid,
          pluginTitle: rec.title,
          run: cmd.run
        });
      });
    });
    return out;
  }

  function manifest() {
    var all = list();
    var enabled = 0;
    for (var i = 0; i < all.length; i += 1) { if (all[i].enabled) enabled += 1; }
    return { schema: 'sf-plugins/1', apiVersion: API_VERSION, count: all.length, enabled: enabled, plugins: all };
  }

  return {
    API_VERSION: API_VERSION,
    register: register,
    unregister: function(id){
      if (!registry[id])return false;
      delete registry[id];
      document.dispatchEvent(new CustomEvent('sf:plugins-changed',{detail:{id,removed:true}}));
      return true;
    },
    list: list,
    setEnabled: setEnabled,
    commands: commands,
    manifest: manifest
  };
})();
