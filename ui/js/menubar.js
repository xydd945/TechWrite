/* 顶层菜单与命令面板共享操作入口。
 * 取消控制面板后，所有操作入口收敛到这里；菜单项尽量复用页面里已有的控件
 * （#control-panel 内的按钮/下拉、停靠工具条按钮、dock/app 暴露的 API），
 * 不复制业务逻辑，避免两套实现走偏。 */
window.SF = window.SF || {};

(function () {
  'use strict';

  function helpItem(id,label,section){
    const icons={'help':'search','help-workshop':'home','help-shortcuts':'key','help-changes':'clock',
      'help-repo':'open','help-support':'heart','help-about':'info'};
    return {id,label,glyph:icons[id],run(){
      clickId('btn-help');
      if(section)SF.help?.go(section);
    }};
  }
  var MENUS = [
    {
      label: '文件', accel: 'F',
      items: [
        { id: 'new-doc', label: '新建文档', title: '新建 Markdown 文件', run: function () { clickId('btn-new'); } },
        { id: 'quick-open', label: '快速打开…', title: 'Ctrl+P · 已打开的标签、最近文件和工作区', run: function () { SF.sessions?.quick(); } },
        { id: 'reopen-tab', label: '恢复已关闭标签', title: 'Ctrl+Shift+T · 恢复最近关闭的本地文件', run: function () { SF.sessions?.reopen(); } },
        { sep: true },
        { id:'open-folder',label:'打开本地文件夹…',glyph:'files',run:()=>SF.remoteWorkspace?.primary()?SF.remoteWorkspace.localFolder():clickId('btn-open-folder') },
        { id:'ssh-workspace',label:'打开远端文件夹…',glyph:'remote',run:()=>SF.lab.handle(()=>SF.remoteWorkspace.primary()?SF.remoteWorkspace.browse():SF.remoteWorkspace.hub())() },
        { sep: true },
        { id: 'export-html', label: '导出 HTML…', title: '导出为独立 HTML（同目录生成 .manifest.json）', run: function () { clickId('btn-export-html'); } },
        { id: 'export-circuit', label: '导出电路分析', title: '用当前仿真状态更新同名 .analysis.json',
          enabled: function () { return !!SF.circuitLab?.ready?.(); },
          run: function () { return SF.circuitLab?.exportAnalysis(); } },
        {sep:true},
        {id:'preferences',label:'设置…',glyph:'settings',run:()=>clickId('btn-settings')}
      ]
    },
    {
      label: '编辑', accel: 'E',
      items: [
        { id: 'undo', label: '撤销', title: 'Ctrl+Z', run: function () { exec('undo'); } },
        { id: 'redo', label: '重做', title: 'Ctrl+Y', run: function () { exec('redo'); } },
        { sep: true },
        { id: 'find', label: '查找…', title: 'Ctrl+F（选中文字时直接带词）', run: function () { if (window.SF && SF.find) SF.find.openActive(false); } },
        { id: 'replace', label: '替换…', title: 'Ctrl+H（支持正则与 $1 分组）', run: function () { if (window.SF && SF.find) SF.find.openActive(true); } },
        { id: 'select-all', label: '全选', title: 'Ctrl+A', run: function () { exec('selectAll'); } },
        { id: 'doc-structure-copy', label: '复制文档结构 JSON', title: '只读结构：标题层级 / 代码块 / 验证记录 / 图片行号（schema sf-doc-structure/1）', run: function () { if (window.SF && SF.doc && SF.doc.copyStructure) SF.doc.copyStructure(); } },
        { id: 'term-rules-edit', label: '术语/信号名规则…', title: '禁用词 / 忽略词 / 术语大小写（文档体检「术语/信号名一致性」）', run: function () { if (window.SF && SF.termRules && SF.termRules.edit) SF.termRules.edit(); } }
      ]
    },
    {
      label: '视图', accel: 'V',
      items: [
        {id:'op-palette',label:'搜索命令…',title:'Ctrl+Shift+P',glyph:'search',run:()=>SF.cmdPalette.open()},
        {id:'jobs',label:'后台任务',glyph:'clock',run:()=>SF.jobs.open()},
        {sep:true},
        { id: 'view-wysiwyg', label: '渲染视图', title: '所见即所得（Ctrl+E 在渲染与源码之间来回切）', enabled: editorOpen, run: function () { setView('wysiwyg'); } },
        { id: 'view-source', label: '源码视图', title: 'Markdown 源码（Ctrl+E 切回渲染）', enabled: editorOpen, run: function () { setView('source'); } },
        { id: 'view-split', label: '并排视图', title: '源码 + 预览', enabled: editorOpen, run: function () { setView('split'); } },
        { sep: true },
        {id:'map-visible',label:'全局缩略图',glyph:'figures',run:()=>SF.overview?.actions()[0].run()},
        {id:'map-ruler',label:'概览标尺',glyph:'outline',run:()=>SF.overview?.actions()[1].run()},
        {id:'map-style',label:'缩略图样式',glyph:'tune',sub:()=>SF.overview?.actions()[2].sub().concat({sep:true},...SF.overview.actions().slice(3))||[]},
        {sep:true},
        { id: 'theme', label: '主题', sub: themeItems },
        {id:'zoom-more',label:'放大界面',title:'Ctrl++',run:()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'=',ctrlKey:true,bubbles:true}))},
        {id:'zoom-less',label:'缩小界面',title:'Ctrl+-',run:()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'-',ctrlKey:true,bubbles:true}))},
        {id:'fullscreen',label:'全屏专注',run:()=>clickId('desk-focus')},
        {sep:true},
        {id:'reveal-outline',label:'定位到文件大纲',glyph:'outline',run:()=>SF.fileOutline?.reveal()},
        {id:'show-ai',label:'显示 AI 悬浮球',run:()=>SF.orb?.toggleVisible()},
        {id:'ai-options',label:'助手外观和快捷键…',run:()=>SF.orb?.settings()}
      ]
    },
    {
      label: '窗口', accel: 'W', legacy:'布局',
      items: [
        { id: 'reveal-panel', label: '转到面板', sub: revealItems },
        { id: 'panel-options', label: '自定义面板…', enabled:dockActive, run: function () { SF.panelOptions.open(SF.dock.currentPanel?.()); } },
        { id: 'maximize', enabled: dockActive, label: '最大化 / 还原', title: 'Ctrl+Alt+M', run: function () { clickId('dock-tools-max'); } },
        { id: 'screen-popout', label:'独立窗口 / 停靠回来', title:'Ctrl+Alt+O', enabled:()=>!!SF.screens?.can(), run:()=>SF.screens.toggle(SF.dock.currentPanel()) },
        { id: 'screen-manager', label:'多屏与窗口…', enabled:()=>!!SF.screens?.can(), run:()=>SF.screens.manage() },
        { id: 'screen-recover', label:'找回全部独立窗口', enabled:()=>!!SF.screens?.list().length, run:()=>SF.screens.rescue() },
        { id: 'screen-collect', label:'全部停靠回来', title:'Ctrl+Alt+Shift+O', enabled:()=>!!SF.screens?.list().length, run:()=>SF.screens.collectAll() },
        { id: 'float', enabled: dockActive, label: '浮动 / 收回', title: 'Ctrl+Alt+F', run: function () { clickId('dock-float'); } },

      ]
    },
    {
      label: '工具', accel: 'T', tools:true, items:[]
    },
    {
      label: '帮助', accel: 'H',
      items: [
        helpItem('help','搜索帮助…'),
        helpItem('help-workshop','工程入门','help-sec-workshop'),
        helpItem('help-shortcuts','键盘快捷键','help-sec-keys'),
        {id:'help-topics',label:'使用指南',glyph:'outline',sub:()=>[
          helpItem('help-edit','Markdown 与渲染语法','help-sec-edit'),
          helpItem('help-dock','工作台布局','help-sec-dock'),
          helpItem('help-term','终端与远程','help-sec-term'),
          helpItem('help-export','导出与交付','help-sec-export'),
          helpItem('help-limits','已知限制','help-sec-limits')]},
        {sep:true},
        helpItem('help-changes','版本记录','help-sec-changes'),
        helpItem('help-repo','项目主页与反馈','help-sec-more'),
        helpItem('help-support','支持作者','donate-editor'),
        {sep:true},
        helpItem('help-about','关于 DigWriter','help-sec-start')
      ]
    }
  ];

  var root = null;
  var openIndex = -1;
  var popups = [];

  function $(id) { return document.getElementById(id); }
  function clickId(id) { var el = $(id); if (el) el.click(); }
  function click(sel) { var el = document.querySelector(sel); if (el) el.click(); }
  // The menu and palette take focus. Remember which text surface owned
  // the command without retaining a discarded editor or modal.
  var textSurface='';
  function rememberSurface(target) {
    if (!target || target.closest?.('.menubar,.mb-pop,#cmd-palette')) return;
    textSurface=target.closest?.('.source-host')?.id || '';
  }
  document.addEventListener('focusin',e=>rememberSurface(e.target),true);
  document.addEventListener('pointerdown',e=>{
    if (e.target.closest?.('.menubar')) rememberSurface(document.activeElement);
  },true);
  function exec(cmd) {
    var host=document.activeElement?.closest?.('.source-host') ||
      (textSurface && document.getElementById(textSurface));
    if (host?.editor && host.getClientRects().length && !host.closest('[inert]')) {
      host.focus();
      if (cmd==='selectAll') host.select();
      else if (cmd==='undo' || cmd==='redo') host.editor[cmd]();
      return;
    }
    try { document.execCommand(cmd); } catch (e) { /* noop */ }
  }

  function themeItems() {
    var list = (window.SF && SF.THEMES) || [{ id: 'dark-modern', label: 'Dark Modern' }, { id: 'light-modern', label: 'Light Modern' }];
    return list.map(function (t) {
      return { id: 'theme-' + t.id, label: t.label, run: function () { setTheme(t.id); } };
    });
  }
  function setView(mode) { click('.view-switch button[data-view="' + mode + '"]'); }
  function setTheme(name) {
    var sel = $('theme-select');
    if (!sel) return;
    sel.value = name;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function askSaveLayout() {
    if (!(window.SF && SF.dock && SF.dock.saveLayoutAs)) return;
    var initial = SF.dock.suggestLayoutName ? SF.dock.suggestLayoutName() : '';
    SF.dock.promptName('保存当前布局', initial, function (name) { SF.dock.saveLayoutAs(name); });
  }

  function customLayoutItems() {
    if (!(window.SF && SF.dock && SF.dock.listCustoms)) {
      return [{ id: 'custom-none', label: '（停靠未开启）', enabled: false }];
    }
    var list = SF.dock.listCustoms();
    if (!list.length) return [{ id: 'custom-none', label: '（还没有保存的布局）', enabled: false }];
    return list.map(function (it) {
      return {
        id: 'custom-' + it.id,
        label: it.name,
        title: '点击切换到该布局，右键删除',
        run: function () { SF.dock.applyCustom(it.id); },
        del: function () { SF.dock.deleteCustom(it.id); }
      };
    });
  }

  function dockActive() { return !!window.SF?.dock?.isActive?.(); }

  function presetItems() {
    return (window.SF?.dock?.modePresets?.() || []).map(function (preset) {
      return {
        id: 'preset-' + preset.id, label: preset.label,
        run: function () { SF.dock.applyPreset(preset.id); }
      };
    });
  }
  // 转到面板保留原位置，显隐操作只在「视图 → 面板」下进行。
  var counts = {kb:'kb',terms:'term',refs:'ref',figures:'fig',annot:'annot',registers:'reg',annex:'annex',git:'git'};
  function revealItems() {
    return (window.SF?.dock?.panelList() || []).map(function (p) {
      var badge = counts[p.id] && $(counts[p.id] + '-count');
      return {
        id:'reveal-' + p.id, label:p.title, count:badge ? Number(badge.textContent) : 0,
        title:p.hidden ? '重新打开并定位' : '定位面板',
        run:function () { SF.dock.revealPanel(p.id); }
      };
    });
  }
  function panelItems() {
    var list = [];
    try { if (window.SF && SF.dock && SF.dock.panelList) list = SF.dock.panelList() || []; } catch (e) { list = []; }
    return list.map(function (p) {
      var hidden = !!p.hidden;
      return {
        id: 'panel-' + p.id, label: p.title || p.id, check: !hidden,
        run: function () {
          if (!dockActive()) return;
          if (SF.dock.isPanelOpen(p.id)) SF.dock.closePanel(p.id);
          else SF.dock.revealPanel(p.id);
        }
      };
    });
  }
  // Keep commands, shortcuts and enabled predicates in the menu model. The
  // same renderer handles mouse, keyboard and edge placement for all levels.
  // Commands keep their original IDs even when moved to another menu.
  function projectItems(run){
    if(!SF.projectDeck)return [];
    const parts=SF.projectDeck.build();
    const convert=groups=>groups.filter(g=>g.items?.length).flatMap((g,i)=>[
      ...(i?[{sep:true}]:[]),...g.items.map(a=>{
        const children=a.childrenGroups||(a.children&&[{items:a.children}]);
        return {id:a.id,label:a.label,glyph:a.glyph,title:a.disabled?a.reason:a.hint,enabled:!a.disabled,check:a.checked,
          sub:children?()=>convert(children):null,
          run:()=>SF.workbench.actions('hdl').has(a.id)?SF.workbench.invoke('hdl',a.id):a.action?.()};
      })
    ]);
    const verify=SF.verification?.commands().map(a=>({id:a.id,label:a.label,glyph:a.glyph,run:a.action}))||[];
    const remote=verify.find(a=>a.id==='verification.remote');
    if(run)return [...convert(parts.run),{sep:true},...verify.filter(a=>!['verification.remote','verification.desk'].includes(a.id)),
      ...(SF.hdlWorkflow.taskItems?.()||[])];
    const file=convert(parts.file);
    if(remote)file.splice(1,0,remote);
    return [
      {id:'source',label:'源码与层级',glyph:'code',sub:()=>convert(parts.source)},
      {id:'flow',label:'Makefile 流程',glyph:'files',sub:()=>file},
      {id:'open-project',label:'显示流程面板',glyph:'hdl',run:()=>SF.hdl.show('project')},
      {sep:true},
      ...convert(parts.view).filter(a=>a.id==='flow.properties'||a.id==='flow.settings')
    ];
  }
  const windows=MENUS.splice(3,1)[0];
  MENUS.splice(3,0,{label:'工程',accel:'P',items:[],dynamic:()=>projectItems(false)},
    {label:'运行',accel:'R',items:[],dynamic:()=>projectItems(true)});
  MENUS.splice(6,0,windows);
  const studio=SF.layoutStudio;
  if(studio){
    const [files,edit,view]=MENUS;
    const source=MENUS.slice();
    const get=label=>source.find(m=>m.label===label);
    const workspace=get('工程'),tasks=get('运行');
    MENUS.splice(0,MENUS.length,files,edit,view,
      {label:'面板',accel:'B',items:[],custom:'panels'},
      {label:'预设',accel:'L',items:[],custom:'presets'},workspace,tasks,get('窗口'),get('帮助'));
  }
  function actionGroups(items){
    const groups=[];
    let group=[];
    function end(){
      if(group.length)groups.push({items:group});
      group=[];
    }
    for(const it of items){
      if(it.sep){end();continue;}
      const id=String(it.id||'');
      const button={id:'menu.'+id,dataItem:id,label:it.label,title:it.title||'',glyph:it.glyph,
        hint:it.title?.match(/^(?:Ctrl|Alt|Shift)(?:\+[A-Za-z0-9]+)+/)?.[0]||'',
        count:it.count,checked:it.check,action:it.run,del:it.del,
        disabled:(typeof it.enabled==='function'?it.enabled():it.enabled)===false};
      if(id.startsWith('theme-'))button.checked=it.id==='theme-'+document.documentElement.dataset.theme;
      if(id==='map-visible')button.checked=SF.mapRail?.prefs.map;
      if(id==='map-ruler')button.checked=SF.mapRail?.prefs.ruler;
      if(id==='show-ai')button.checked=SF.orb?.enabled();
      if(id.startsWith('view-'))button.checked=it.id==='view-'+SF.appActions?.getView?.();
      if(id.startsWith('reveal-'))button.glyph=it.id.slice(7);
      if(it.sub)button.getGroups=()=>actionGroups(typeof it.sub==='function'?it.sub():it.sub);
      group.push(button);
    }
    end();
    return groups;
  }
  function refreshPanelsMenu() {
    if(openIndex<0)return;
    const item=document.querySelector('.mb-pop [data-item="panels"]');
    if(!item || item.getAttribute('aria-expanded')!=='true')return;
    const sub=document.getElementById(item.getAttribute('aria-controls'));
    if(!sub)return;
    const checked=new Map(panelItems().map(it=>[it.id,it.check]));
    for(const btn of sub.querySelectorAll('[data-item]')){
      if(!checked.has(btn.dataset.item))continue;
      const on=checked.get(btn.dataset.item);
      btn.setAttribute('aria-checked',String(on));
      const icon=btn.querySelector('.ctx-ic');
      icon.replaceChildren();
      if(on)icon.append(SF.glyph.icon('check'));
    }
  }
  function close() {
    SF.layoutStudio?.close();
    if(openIndex>=0)SF.actionMenu.hide();
  }

  function editorOpen() {
    var open = true;
    try {
      if (dockActive() && SF.dock.panelList) {
        var list = SF.dock.panelList();
        for (var k = 0; k < list.length; k += 1) {
          if (list[k].id === 'editor') { open = !list[k].hidden; break; }
        }
      }
    } catch (err) { open = true; }
    return !!document.querySelector('.view-switch') && open;
  }

  /* ---------- v1.42.0 D.1-A：全局命令面板（Ctrl+Shift+P） ----------
     第一版只镜像现有菜单树：MENUS 是唯一命令来源，面板开关来自 panelItems()
     （与 C 项同源，自动 17 条），不新造「保存当前文档」这类菜单里没有的命令。
     浮层懒创建、挂 document.body、不写 index.html；子序列模糊匹配，无拼音/首字母。 */
  var PALETTE_ID = 'cmd-palette';
  var PALETTE_ROWS = 60;
  var paletteEl = null;
  var paletteInput = null;
  var paletteListEl = null;
  var paletteRows = [];
  var paletteIndex = 0;
  var paletteLastRun = '';
  var paletteSkipped = [];
  /* v1.45.0 D.1-B：命令面板 2.0——固定/最近/别名（全部经 SF.settings，键在 sf-desk-settings 内部）、
     run(id) 统一入口与插件命令源（SF.plugins.commands()，运行期守卫）。 */
  var PALETTE_PIN_KEY = 'sf-desk-cmd-pins';
  var PALETTE_RECENT_KEY = 'sf-desk-cmd-recent';
  var PALETTE_ALIAS_KEY = 'sf-desk-cmd-aliases';
  var PALETTE_PIN_MAX = 12;
  var PALETTE_RECENT_MAX = 8;
  var PALETTE_ALIAS_MAX = 40;
  var paletteMemStore = {};

  function paletteStoreGet(key, fallback) {
    try {
      if (window.SF && SF.settings && typeof SF.settings.get === 'function') {
        var v = SF.settings.get(key, fallback);
        if (v !== undefined) return v;
      }
    } catch (e) { /* ignore */ }
    return paletteMemStore[key] !== undefined ? paletteMemStore[key] : fallback;
  }
  function paletteStoreSet(key, value) {
    var text = String(value);
    try {
      if (window.SF && SF.settings && typeof SF.settings.set === 'function') {
        SF.settings.set(key, text);
        return;
      }
    } catch (e) { /* ignore */ }
    paletteMemStore[key] = text;
  }
  function paletteReadArray(key) {
    try {
      var raw = paletteStoreGet(key, '[]');
      var arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!Array.isArray(arr)) return [];
      var out = [];
      arr.forEach(function (v) { if (typeof v === 'string' && out.indexOf(v) < 0) out.push(v); });
      return out;
    } catch (e) { return []; }
  }
  function paletteReadAliases() {
    try {
      var raw = paletteStoreGet(PALETTE_ALIAS_KEY, '{}');
      var obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
      var out = {};
      Object.keys(obj).forEach(function (k) { if (typeof obj[k] === 'string') out[k] = obj[k]; });
      return out;
    } catch (e) { return {}; }
  }
  function commandById(id) {
    if(id==='文件.workspace-local')id='文件.open-folder';
    if (typeof id !== 'string' || !id) return null;
    var all = commandList();
    for (var i = 0; i < all.length; i += 1) { if (all[i].id === id) return all[i]; }
    return null;
  }
  function palettePins() { return paletteReadArray(PALETTE_PIN_KEY); }
  function paletteRecent() { return paletteReadArray(PALETTE_RECENT_KEY); }
  function palettePin(id, on) {
    var pins = palettePins();
    var at = pins.indexOf(id);
    if (on) {
      if (!commandById(id)) return false;
      if (at >= 0) return true;
      if (pins.length >= PALETTE_PIN_MAX) return false;
      pins.push(id);
      paletteStoreSet(PALETTE_PIN_KEY, JSON.stringify(pins));
      return true;
    }
    if (at >= 0) {
      pins.splice(at, 1);
      paletteStoreSet(PALETTE_PIN_KEY, JSON.stringify(pins));
      return true;
    }
    return false;
  }
  function paletteRecordRecent(id) {
    var recent = paletteRecent();
    var at = recent.indexOf(id);
    if (at >= 0) recent.splice(at, 1);
    recent.unshift(id);
    if (recent.length > PALETTE_RECENT_MAX) recent = recent.slice(0, PALETTE_RECENT_MAX);
    paletteStoreSet(PALETTE_RECENT_KEY, JSON.stringify(recent));
  }
  function paletteAlias(id, text) {
    if (!commandById(id)) return null;
    var value = String(text == null ? '' : text).trim();
    var map = paletteReadAliases();
    if (!value) {
      if (Object.prototype.hasOwnProperty.call(map, id)) {
        delete map[id];
        paletteStoreSet(PALETTE_ALIAS_KEY, JSON.stringify(map));
      }
      return '';
    }
    if (value.length > PALETTE_ALIAS_MAX) return null;
    map[id] = value;
    paletteStoreSet(PALETTE_ALIAS_KEY, JSON.stringify(map));
    return value;
  }
  function paletteAliasOf(id) {
    var map = paletteReadAliases();
    return typeof map[id] === 'string' ? map[id] : '';
  }

  /* enabled 可以是布尔或函数；抛错的分支按「跳过」处理并记进 audit().skipped。 */
  function itemDisabled(it) {
    if (!it) return true;
    if (typeof it.enabled !== 'function') return it.enabled === false;
    try { return it.enabled() === false; } catch (err) { return true; }
  }

  function flattenItems(items, menuLabel, trail, out, skipped) {
    if (!items || !items.length) return;
    for (var i = 0; i < items.length; i += 1) {
      var it = items[i];
      if (!it || it.sep) continue;
      if (itemDisabled(it)) continue;
      if (it.sub) {
        var children = null;
        try { children = typeof it.sub === 'function' ? it.sub() : it.sub; } catch (err) { children = null; }
        if (children && children.length) flattenItems(children, menuLabel, trail.concat([it.label]), out, skipped);
        else skipped.push(menuLabel + '.' + (it.id || it.label));
        continue;
      }
      /* 子菜单项也带上父级标签，否则「面板」这类分组词搜不到（A-2 的 filter('面板')）。 */
      var label = it.label || '';
      var id = [menuLabel].concat(trail).concat([it.id || label]).join('.');
      out.push({
        id: id,
        label: label,
        group: menuLabel,
        path: trail.slice(),
        hint: it.title || '',
        hay: (menuLabel + ' ' + trail.join(' ') + ' ' + label +
          (it.id === 'reveal-calc' ? ' digcalculator digcalulator' : '')).toLowerCase(),
        run: it.run
      });
    }
  }

  function commandList() {
    var out = [];
    paletteSkipped = [];
    MENUS.forEach(function (menu) {
      if(menu.custom==='panels')return flattenItems([...studio.panels()].map(([id,name])=>({id:'panel-'+id,label:name,run:()=>SF.workbench.open(id)})),menu.label,[],out,paletteSkipped);
      if(menu.custom==='presets')return flattenItems(studio.commands(),menu.label,[],out,paletteSkipped);
      flattenItems(menu.items,menu.legacy||menu.label,[],out,paletteSkipped);
    });
    if(SF.workbench&&SF.dock)out.push(...SF.workbench.palette());
    appendPluginCommands(out);
    return out;
  }

  /* v1.45.0 D.0 跨包契约 C→B：插件命令源运行期守卫 + try/catch；id 已存在则跳过（去重）。 */
  function appendPluginCommands(out) {
    var list = null;
    try {
      if (window.SF && SF.plugins && typeof SF.plugins.commands === 'function') list = SF.plugins.commands();
    } catch (e) { list = null; }
    if (!list || !list.length) return;
    var seen = {};
    for (var i = 0; i < out.length; i += 1) seen[out[i].id] = true;
    for (var j = 0; j < list.length; j += 1) {
      var pc = list[j];
      if (!pc || typeof pc.id !== 'string' || !pc.id || seen[pc.id]) continue;
      seen[pc.id] = true;
      out.push({
        id: pc.id,
        label: pc.label,
        group: '插件',
        path: [pc.pluginTitle],
        hint: '',
        hay: ('插件 ' + pc.pluginTitle + ' ' + pc.label).toLowerCase(),
        run: pc.run
      });
    }
  }

  /* 子序列匹配：query 的每个字符按序出现在 label+分组路径里即命中。 */
  function subseq(hay, needle) {
    var h = 0;
    for (var i = 0; i < needle.length; i += 1) {
      var at = hay.indexOf(needle.charAt(i), h);
      if (at < 0) return false;
      h = at + 1;
    }
    return true;
  }

  function filterCommands(query) {
    var all = commandList();
    var q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) {
      /* 空查询：固定（pins 顺序）→ 最近（recent() 顺序，跳过已固定/未知）→ 其余（原顺序去重）。 */
      var byId = Object.create(null);
      var i;
      for (i = 0; i < all.length; i += 1) byId[all[i].id] = all[i];
      var ordered = [];
      var used = Object.create(null);
      var take = function (id) {
        if (used[id]) return;
        var c = byId[id];
        if (!c) return;
        used[id] = true;
        ordered.push(c);
      };
      palettePins().forEach(take);
      paletteRecent().forEach(take);
      all.forEach(function (c) { take(c.id); });
      return ordered;
    }
    var aliases = paletteReadAliases();
    var hits = [];
    for (var j = 0; j < all.length; j += 1) {
      var cmd = all[j];
      var hit = subseq(cmd.hay, q);
      if (!hit) {
        var al = typeof aliases[cmd.id] === 'string' ? aliases[cmd.id].toLowerCase() : '';
        if (al && subseq(al, q)) hit = true;
      }
      if (hit) hits.push(cmd);
    }
    return hits;
  }

  function paletteAudit() {
    var all = commandList();
    var seen = {};
    var duplicates = [];
    var emptyLabels = [];
    all.forEach(function (c) {
      if (seen[c.id] && duplicates.indexOf(c.id) < 0) duplicates.push(c.id);
      seen[c.id] = true;
      if (!c.label) emptyLabels.push(c.id);
    });
    return { total: all.length, duplicates: duplicates, emptyLabels: emptyLabels, skipped: paletteSkipped.slice() };
  }

  function paletteRowNode(cmd, idx) {
    var row = document.createElement('div');
    row.className = 'cp-item' + (idx === paletteIndex ? ' active' : '');
    row.setAttribute('role', 'option');
    row.setAttribute('data-cmd', cmd.id);
    if(cmd.disabled){row.setAttribute('aria-disabled','true');row.title=cmd.reason||'当前不可用';}
    row.setAttribute('aria-selected', idx === paletteIndex ? 'true' : 'false');
    var label = document.createElement('span');
    label.className = 'cp-label';
    label.textContent = cmd.label;
    row.appendChild(label);
    var aliasText = paletteAliasOf(cmd.id);
    if (aliasText) {
      var aliasEl = document.createElement('span');
      aliasEl.className = 'cp-alias';
      aliasEl.textContent = '= ' + aliasText;
      row.appendChild(aliasEl);
    }
    var path = document.createElement('span');
    path.className = 'cp-path';
    path.textContent = cmd.disabled?(cmd.reason||'当前不可用'):[cmd.group].concat(cmd.path).join(' › ');
    row.appendChild(path);
    var pinned = palettePins().indexOf(cmd.id) >= 0;
    var pinEl = document.createElement('span');
    pinEl.className = 'cp-pin';
    pinEl.setAttribute('role', 'button');
    pinEl.setAttribute('tabindex', '0');
    pinEl.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    pinEl.setAttribute('aria-label', pinned ? '取消固定' : '固定命令');
    pinEl.textContent = pinned ? '★' : '☆';
    row.appendChild(pinEl);
    var aliasBtn = document.createElement('span');
    aliasBtn.className = 'cp-alias-btn';
    aliasBtn.setAttribute('role', 'button');
    aliasBtn.setAttribute('tabindex', '0');
    aliasBtn.title = '设置别名';
    aliasBtn.textContent = '别名';
    row.appendChild(aliasBtn);
    row.addEventListener('mouseenter', function () {
      paletteIndex = idx;
      syncPaletteActive();
    });
    row.addEventListener('click', function (e) {
      e.stopPropagation();
      var target = e.target;
      if (target && target.closest) {
        if (target.closest('.cp-pin')) {
          palettePin(cmd.id, palettePins().indexOf(cmd.id) < 0);
          rerenderPaletteKeeping(cmd.id);
          return;
        }
        if (target.closest('.cp-alias-btn')) { openAliasEditor(row, cmd); return; }
        if (target.closest('.cp-alias-input')) return;
      }
      runCommand(cmd);
    });
    return row;
  }

  /* 重渲染后保持指定 id 为当前行（不在结果里则回到索引 0）。 */
  function rerenderPaletteKeeping(id) {
    var query = paletteInput ? paletteInput.value : '';
    renderPalette(query);
    var keep = 0;
    for (var i = 0; i < paletteRows.length && i < PALETTE_ROWS; i += 1) {
      if (paletteRows[i].id === id) { keep = i; break; }
    }
    paletteIndex = keep;
    syncPaletteActive();
  }

  /* 行内别名输入框：Enter 提交、Esc 取消、blur 提交；完成后重渲染并保留当前行。 */
  function openAliasEditor(row, cmd) {
    var existing = row.querySelector('.cp-alias-input');
    if (existing) { try { existing.focus(); } catch (err) { /* ignore */ } return; }
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'cp-alias-input';
    input.value = paletteAliasOf(cmd.id);
    var done = false;
    function finish(apply) {
      if (done) return;
      done = true;
      if (apply) paletteAlias(cmd.id, input.value);
      rerenderPaletteKeeping(cmd.id);
      try { if (paletteInput) paletteInput.focus(); } catch (err) { /* ignore */ }
    }
    input.addEventListener('click', function (e) { e.stopPropagation(); });
    input.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    input.addEventListener('keydown', function (e) {
      if (!e) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', function () { finish(true); });
    input.__cpFinish = finish;
    row.appendChild(input);
    try { input.focus(); input.select(); } catch (err) { /* ignore */ }
  }

  function syncPaletteActive() {
    if (!paletteListEl) return;
    Array.prototype.forEach.call(paletteListEl.querySelectorAll('.cp-item'), function (n, i) {
      if (i === paletteIndex) n.classList.add('active'); else n.classList.remove('active');
      n.setAttribute('aria-selected', i === paletteIndex ? 'true' : 'false');
    });
    var cur = paletteListEl.querySelector('.cp-item.active');
    if (cur && cur.scrollIntoView) { try { cur.scrollIntoView({ block: 'nearest' }); } catch (err) { /* ignore */ } }
  }

  function renderPalette(query) {
    if (!paletteListEl) return [];
    paletteRows = filterCommands(query);
    if (paletteIndex >= paletteRows.length) paletteIndex = 0;
    paletteListEl.innerHTML = '';
    if (!paletteRows.length) {
      var empty = document.createElement('div');
      empty.className = 'cp-empty';
      empty.textContent = '无匹配命令';
      paletteListEl.appendChild(empty);
      return paletteRows;
    }
    paletteRows.slice(0, PALETTE_ROWS).forEach(function (cmd, idx) {
      paletteListEl.appendChild(paletteRowNode(cmd, idx));
    });
    syncPaletteActive();
    return paletteRows;
  }

  function runCommand(cmd) {
    if (!cmd) return false;
    if(paletteEl&&paletteTarget&&!paletteTarget()){
      closePalette();SF.toast('操作对象已变更，请重新选择命令');return false;
    }
    if(cmd.disabled){SF.toast?.(cmd.reason||'当前不可用');return false;}
    paletteLastRun = cmd.id;
    paletteRecordRecent(cmd.id);
    closePalette();
    try { if (typeof cmd.run === 'function') cmd.run(); } catch (err) { /* 单项失败不拖垮面板 */ }
    return true;
  }

  /* v1.45.0 D.1-B：按精确 id 调用命令（含插件命令），不懒创建 #cmd-palette。 */
  function runCommandById(id) {
    if(/(^|\.)(panel|reveal)-outline$/.test(id))return SF.fileOutline?.reveal()||false;
    if (typeof id !== 'string' || !id) return false;
    var hit = null;
    try { hit = commandById(id); } catch (e) { hit = null; }
    if (!hit) return false;
    return runCommand(hit);
  }

  function paletteKeydown(e) {
    if (!e) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      var cur = paletteRows[paletteIndex] || paletteRows[0];
      if (cur) {
        palettePin(cur.id, palettePins().indexOf(cur.id) < 0);
        rerenderPaletteKeeping(cur.id);
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'Down') {
      e.preventDefault();
      if (paletteRows.length) { paletteIndex = (paletteIndex + 1) % paletteRows.length; syncPaletteActive(); }
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'Up') {
      e.preventDefault();
      if (paletteRows.length) { paletteIndex = (paletteIndex - 1 + paletteRows.length) % paletteRows.length; syncPaletteActive(); }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      runCommand(paletteRows[paletteIndex] || paletteRows[0]);
    }
  }

  function buildPalette() {
    var el = document.createElement('div');
    el.id = PALETTE_ID;
    el.className = 'cmd-palette';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '命令面板');
    el.setAttribute('aria-modal', 'false');

    var head = document.createElement('div');
    head.className = 'cp-head';
    var input = document.createElement('input');
    input.id = 'cmd-palette-input';
    input.type = 'text';
    input.className = 'cp-input';
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('placeholder', '搜索菜单命令…（↑↓ 选择 · Enter 执行 · Ctrl+Enter 固定 · Esc 关闭）');
    input.addEventListener('input', function () { paletteIndex = 0; renderPalette(input.value); });
    input.addEventListener('keydown', paletteKeydown);
    head.appendChild(input);

    var list = document.createElement('div');
    list.id = 'cmd-palette-list';
    list.className = 'cp-list';
    list.setAttribute('role', 'listbox');

    var foot = document.createElement('div');
    foot.className = 'cp-foot';
    foot.textContent = '搜索面板、工程工具和插件命令 · Ctrl+Enter 固定';

    el.appendChild(head);
    el.appendChild(list);
    el.appendChild(foot);
    /* 浮层内的点击/按下不能冒泡到 document：menubar 的全局 click 会 close() 菜单。 */
    el.addEventListener('click', function (e) { e.stopPropagation(); });
    el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    document.body.appendChild(el);
    paletteEl = el;
    paletteInput = input;
    paletteListEl = list;
    return el;
  }

  let paletteTarget;
  function openPalette() {
    paletteTarget=SF.workbench?.commandTarget?.();
    rememberSurface(document.activeElement);
    if (!paletteEl) buildPalette();
    else if (paletteEl.parentNode !== document.body) document.body.appendChild(paletteEl);
    paletteEl.classList.remove('hidden');
    paletteIndex = 0;
    if (paletteInput) paletteInput.value = '';
    renderPalette('');
    try { paletteInput.focus(); paletteInput.select(); } catch (err) { /* ignore */ }
    return paletteRows.length;
  }

  /* Esc / 执行后整节点移除：下次 open 重建（懒创建，A-3 要求 boot 时不存在）。 */
  function closePalette() {
    if (paletteEl && paletteEl.parentNode) paletteEl.parentNode.removeChild(paletteEl);
    paletteEl = null;
    paletteInput = null;
    paletteListEl = null;
    paletteRows = [];
    paletteIndex = 0;
  }

  function paletteShortcut(e) {
    if (!e || e.altKey) return false;
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return false;
    if (e.key === 'P' || e.key === 'p') return true;
    return e.code === 'KeyP';
  }

  function open(i,keyboard=false,actions=null) {
    const button=root.querySelectorAll('.mb-btn')[i],pop=popups[i];
    if(!pop||!button)return;
    close();
    SF.dock?.closeMenus?.();
    if(MENUS[i].custom&&!actions){
      button.setAttribute('aria-expanded','true');openIndex=i;
      const closed=()=>{button.setAttribute('aria-expanded','false');openIndex=-1};
      studio.popup(MENUS[i].custom,button,closed,keyboard,which=>{
        const item=SF.workbench.topItems().find(a=>a.id===which);
        if(item?.sub)open(i,keyboard,item.sub());
        else item?.run?.();
      });return;
    }
    const rect=button.getBoundingClientRect();
    document.body.appendChild(pop);
    pop.classList.add('open');
    button.setAttribute('aria-expanded','true');
    pop.setAttribute('aria-label',MENUS[i].label);
    openIndex=i;
    SF.actionMenu.show({
      root:pop,trigger:button,zone:'menubar',keyboard,
      x:rect.left,y:rect.bottom+3,groups:actionGroups(actions||(MENUS[i].tools?(SF.workbench?.topItems()||[]):MENUS[i].dynamic?.()||MENUS[i].items)),
      onCycle:delta=>open((i+delta+MENUS.length)%MENUS.length,true),
      onClose(){
        pop.classList.remove('open');
        button.setAttribute('aria-expanded','false');
        openIndex=-1;
      }
    });
  }

  function build() {
    var bar = document.createElement('div');
    bar.id = 'menubar';
    bar.className = 'menubar';
    bar.setAttribute('role', 'menubar');
    bar.setAttribute('aria-label', '主菜单');

    MENUS.forEach(function (menu, i) {
      var wrap = document.createElement('div');
      wrap.className = 'mb-menu';

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mb-btn';
      btn.textContent = menu.label;
      btn.title=menu.label+' · Alt+'+menu.accel;
      btn.setAttribute('role','menuitem');
      btn.setAttribute('aria-haspopup','menu');
      btn.setAttribute('aria-keyshortcuts','Alt+'+menu.accel);
      btn.addEventListener('mousedown',e=>e.preventDefault());
      btn.addEventListener('keydown',e=>{
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();e.stopPropagation();
          open(i,true);
        }
      });
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (openIndex === i) close(); else open(i,e.detail===0);
      });
      btn.addEventListener('mouseenter', function () { if (openIndex >= 0 && openIndex !== i) open(i); });

      var pop = document.createElement('div');
      pop.className = 'mb-pop';
      pop.setAttribute('role', 'menu');
      pop.id='app-menu-'+menu.accel;
      btn.setAttribute('aria-controls',pop.id);

      wrap.appendChild(btn);
      wrap.appendChild(pop);
      popups.push(pop);
      bar.appendChild(wrap);
    });

    root = bar;
    var tabbar = $('tabbar');
    if (tabbar) {
      tabbar.insertBefore(bar, $('doc-meta') || tabbar.firstChild);
      bar.dataset.model='presets';
    } else {
      document.body.appendChild(bar);
    }
    document.addEventListener('click', function () { if (openIndex >= 0) close(); });
    document.addEventListener('sf:panels-changed', function () { refreshPanelsMenu(); });
    window.addEventListener('keydown',function(e){
      if(e.target?.closest?.('.find-widget')||!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.isComposing || e.defaultPrevented ||
          SF.input?.allowGlobal(e)===false || document.querySelector('dialog[open],.reg-modal:not(.hidden):not(#calc-modal)'))return;
      const i=MENUS.findIndex(menu=>menu.accel===e.key.toUpperCase());
      if(i<0)return;
      e.preventDefault();e.stopPropagation();open(i,true);
    },true);
    /* 命令面板打开时 Esc 必须在 window 捕获阶段就被吃掉：calc.js(:744)、find.js(:594)、
       dock 都在 document 捕获阶段对 Escape 调 stopPropagation，浮层挂在 body 上就收不到
       target 阶段的事件（A-5：面板打开后 Esc 关不掉）。window 捕获早于 document，最稳。 */
    window.addEventListener('keydown', function (e) {
      if (!paletteEl) return;
      if (!e || e.key !== 'Escape') return;
      /* v1.45.0 D.1-B：行内别名输入框的 Esc 只取消编辑，不关闭整个面板。 */
      if (e.target && e.target.classList && e.target.classList.contains('cp-alias-input')) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.target.__cpFinish === 'function') e.target.__cpFinish(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      closePalette();
    }, true);
    document.addEventListener('keydown', function (e) {
      if (window.SF && SF.input && !SF.input.allowGlobal(e)) return;
      if (e.key === 'Escape') { closePalette(); close(); return; }
      /* v1.42.0 D.1-A：Ctrl+Shift+P 入口。必须先过 allowGlobal（终端内不触发），
         再关菜单，最后懒建浮层；preventDefault 吃掉浏览器/编辑器默认绑定。 */
      if (paletteShortcut(e)) {
        e.preventDefault();
        close();
        openPalette();
      }
    });
  }

  /* 命令面板对外接口（A-1/A-4/A-5 的断言面）。lastRun 返回最近一次执行过的命令 id。 */
  window.SF.cmdPalette = {
    list: commandList,
    filter: filterCommands,
    open: openPalette,
    close: closePalette,
    audit: paletteAudit,
    lastRun: function () { return paletteLastRun || null; },
    panelCount: function () { return panelItems().length; },
    run: runCommandById,
    pin: palettePin,
    pins: palettePins,
    recent: paletteRecent,
    alias: paletteAlias,
    aliasOf: paletteAliasOf
  };

  function init() { if (!root) build(); }
  document.addEventListener('DOMContentLoaded', init);
  if (document.readyState !== 'loading') init();
})();
