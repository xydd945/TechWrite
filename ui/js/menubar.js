/* 顶层菜单栏（v1.29.3）：文件 / 编辑 / 视图 / 布局 / 工具 / 帮助。
 * 取消控制面板后，所有操作入口收敛到这里；菜单项尽量复用页面里已有的控件
 * （#control-panel 内的按钮/下拉、停靠工具条按钮、dock/app 暴露的 API），
 * 不复制业务逻辑，避免两套实现走偏。 */
window.SF = window.SF || {};

(function () {
  'use strict';

  var MENUS = [
    {
      label: '文件', accel: 'F',
      items: [
        { id: 'open-folder', label: '打开文件夹…', title: '选择工作区文件夹', run: function () { clickId('btn-open-folder'); } },
        { id: 'new-doc', label: '新建文档', title: '新建 Markdown 文件', run: function () { clickId('btn-new'); } },
        { sep: true },
        { id: 'export-html', label: '导出 HTML…', title: '导出为独立 HTML（同目录生成 .manifest.json）', run: function () { clickId('btn-export-html'); } }
      ]
    },
    {
      label: '编辑', accel: 'E',
      items: [
        { id: 'undo', label: '撤销', title: 'Ctrl+Z', run: function () { exec('undo'); } },
        { id: 'redo', label: '重做', title: 'Ctrl+Y', run: function () { exec('redo'); } },
        { sep: true },
        { id: 'select-all', label: '全选', title: 'Ctrl+A', run: function () { exec('selectAll'); } }
      ]
    },
    {
      label: '视图', accel: 'V',
      items: [
        { id: 'view-wysiwyg', label: '渲染视图', title: '所见即所得', enabled: editorOpen, run: function () { setView('wysiwyg'); } },
        { id: 'view-source', label: '源码视图', title: 'Markdown 源码', enabled: editorOpen, run: function () { setView('source'); } },
        { id: 'view-split', label: '并排视图', title: '源码 + 预览', enabled: editorOpen, run: function () { setView('split'); } },
        { sep: true },
        { id: 'theme', label: '主题', sub: themeItems },
        { id: 'panels', label: '面板', sub: panelItems },
        { id: 'presets', label: '预设', sub: [
          { id: 'preset-writing', label: '写作', run: function () { applyPreset('writing'); } },
          { id: 'preset-proof', label: '校对', run: function () { applyPreset('proof'); } },
          { id: 'preset-coding', label: '编码', run: function () { applyPreset('coding'); } }
        ] }
      ]
    },
    {
      label: '布局', accel: 'L',
      items: [
        { id: 'reset', label: '重置布局', title: 'Ctrl+Alt+R', run: function () { clickId('dock-tools-reset'); } },
        { id: 'maximize', label: '最大化 / 还原', title: 'Ctrl+Alt+M', run: function () { clickId('dock-tools-max'); } },
        { id: 'float', label: '浮动 / 收回', title: 'Ctrl+Alt+F', run: function () { clickId('dock-float'); } },
        { sep: true },
        { id: 'save-layout', label: '保存当前布局…', title: '把当前面板分布存成命名方案', run: function () { askSaveLayout(); } },
        { id: 'my-layouts', label: '我的布局', sub: customLayoutItems },
        { sep: true },
        { id: 'rightbar', label: '显示 / 隐藏次级侧栏', title: '右侧 AI 助手 / 计算器面板', run: function () { if (window.SF && SF.appActions && SF.appActions.toggleRightbar) SF.appActions.toggleRightbar(); } }
      ]
    },
    {
      label: '工具', accel: 'T',
      items: [
        { id: 'calc', label: '程序员计算器…', title: '进制 / 位运算', run: function () { clickId('btn-calc'); } },
        { id: 'x11', label: '启动 / 停止 X Server', title: '内置 X Server（DISPLAY=:0，localhost:6000）', run: toggleX11 },
        { sep: true },
        { id: 'settings', label: '设置…', run: function () { clickId('btn-settings'); } }
      ]
    },
    {
      label: '帮助', accel: 'H',
      items: [
        { id: 'help', label: '帮助与关于', title: '快捷键 / 渲染语法 / 停靠 / 终端 / 导出 / 已知限制', run: function () { clickId('btn-help'); } }
      ]
    }
  ];

  var PANELS = [
    ['files', '文件'], ['outline', '大纲'], ['figures', '图表'], ['annot', '标注'],
    ['terms', '术语'], ['registers', '寄存器'], ['annex', '附录'], ['refs', '参考'],
    ['terminal', '终端'], ['remote', '远程'], ['agent', 'AI 助手'], ['calc', '计算器'], ['ziro', 'ZiroEDA'],
    ['kb', '图谱'], ['git', 'Git']
  ];

  var root = null;
  var openIndex = -1;
  var popups = [];

  function $(id) { return document.getElementById(id); }
  function clickId(id) { var el = $(id); if (el) el.click(); }
  function click(sel) { var el = document.querySelector(sel); if (el) el.click(); }
  function exec(cmd) { try { document.execCommand(cmd); } catch (e) { /* noop */ } }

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

  function applyPreset(name) {
    if (window.SF && SF.dock && SF.dock.applyPreset) SF.dock.applyPreset(name);
  }
  function panelHidden(id) {
    try {
      var s = window.SF && SF.dock && SF.dock.stats ? SF.dock.stats() : null;
      return !!(s && s.hidden && s.hidden.indexOf(id) >= 0);
    } catch (e) { return false; }
  }
  function panelVisible(id) { return !panelHidden(id); }
  function panelItems() {
    var list = null;
    try { if (window.SF && SF.dock && SF.dock.panelList) list = SF.dock.panelList(); } catch (e) { list = null; }
    if (!list || !list.length) {
      list = PANELS.map(function (pair) { return { id: pair[0], title: pair[1], hidden: panelHidden(pair[0]) }; });
    }
    return list.map(function (p) {
      var hidden = !!p.hidden;
      return {
        id: 'panel-' + p.id, label: p.title || p.id, check: !hidden,
        run: function () {
          if (!window.SF || !SF.dock) return;
          if (hidden) SF.dock.openPanel(p.id); else SF.dock.closePanel(p.id);
        }
      };
    });
  }
  /* 每次打开「视图 → 面板」前按 dock 的当前状态重建子菜单：
     菜单不是快照，勾选与面板显隐永远同源。 */
  /* 弹层打开后会被搬到 body 上，必须从 document 找；root 内只剩关闭态的一份。 */
  function refreshPanelsMenu() {
    if (!root) return;
    var item = document.querySelector('.mb-pop [data-item="panels"]');
    if (!item) return;
    var sub = item.querySelector('.mb-sub');
    if (!sub) return;
    sub.innerHTML = '';
    panelItems().forEach(function (child) { sub.appendChild(buildItem(child)); });
  }
  function toggleX11() {
    var api = window.SF && SF.api;
    if (!api || !api.xserverStart) return;
    api.xserverStatus().then(function (st) {
      return st && st.running ? api.xserverStop() : api.xserverStart();
    }).then(function (st) {
      if (window.SF.toast) SF.toast(st && st.running ? 'X Server 已启动（DISPLAY=:0）' : 'X Server 已停止');
    }).catch(function (err) {
      if (window.SF.toast) SF.toast('X Server 操作失败：' + (err && err.message ? err.message : err));
    });
  }

  function buildItem(it) {
    if (it.sep) {
      var sep = document.createElement('div');
      sep.className = 'mb-sep';
      sep.setAttribute('role', 'separator');
      return sep;
    }
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mb-item';
    btn.setAttribute('role', 'menuitem');
    if (it.id) btn.setAttribute('data-item', it.id);
    btn.title = it.title || '';
    btn.textContent = (it.check ? '✓ ' : '') + it.label + (it.sub ? '  ▸' : '');
    /* enabled 可以是函数，每次重建菜单时求值：面板被关掉后，依赖它的菜单项立刻置灰。 */
    var live = typeof it.enabled === 'function' ? it.enabled() : it.enabled;
    if (live === false) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.classList.add('is-disabled');
      return btn;
    }
    if (it.sub) {
      var sub = document.createElement('div');
      sub.className = 'mb-sub';
      sub.setAttribute('role', 'menu');
      var children = typeof it.sub === 'function' ? it.sub() : it.sub;
      children.forEach(function (child) { sub.appendChild(buildItem(child)); });
      btn.appendChild(sub);
      return btn;
    }
    if (it.del) {
      /* 命名布局：右键删除，左键应用。子菜单里放不下独立按钮，用右键区分。 */
      btn.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        e.stopPropagation();
        close();
        try { it.del(); } catch (err) { /* ignore */ }
      });
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      close();
      try { it.run(); } catch (err) { /* 单项失败不拖垮菜单 */ }
    });
    return btn;
  }

  function close() {
    openIndex = -1;
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('.mb-menu'), function (m) { m.classList.remove('open'); });
    Array.prototype.forEach.call(root.querySelectorAll('.mb-btn'), function (b) { b.setAttribute('aria-expanded', 'false'); });
    Array.prototype.forEach.call(document.querySelectorAll('body > .mb-pop'), function (p) { p.classList.remove('open'); });
  }

  /* 每次展开都重建成动态项，enabled 才有机会随面板显隐重新求值。 */
  function rebuildMenu(i) {
    var pop = popups[i];
    var menu = MENUS[i];
    if (!pop || !menu || !menu.items) return;
    pop.innerHTML = '';
    menu.items.forEach(function (it) { pop.appendChild(buildItem(it)); });
  }

  function editorOpen() {
    var open = true;
    try {
      if (window.SF && SF.dock && SF.dock.panelList) {
        var list = SF.dock.panelList();
        for (var k = 0; k < list.length; k += 1) {
          if (list[k].id === 'editor') { open = !list[k].hidden; break; }
        }
      }
    } catch (err) { open = true; }
    return !!document.querySelector('.view-switch') && open;
  }

  function open(i) {
    /* #tabbar 有 overflow:hidden，弹层留在里面会被裁掉：打开时把 .mb-pop 挂到 body 上做浮层 */
    close();
    rebuildMenu(i);
    refreshPanelsMenu();
    openIndex = i;
    var menus = root.querySelectorAll('.mb-menu');
    var btns = root.querySelectorAll('.mb-btn');
    for (var k = 0; k < menus.length; k++) {
      btns[k].setAttribute('aria-expanded', k === i ? 'true' : 'false');
    }
    var menu = menus[i];
    var btn = btns[i];
    if (!menu || !btn) return;
    var pop = popups[i];
    if (!pop) return;
    var r = btn.getBoundingClientRect();
    pop.style.position = 'fixed';
    pop.style.left = Math.max(4, Math.min(r.left, (window.innerWidth || 1200) - 220)) + 'px';
    pop.style.top = Math.round(r.bottom + 2) + 'px';
    if (pop.parentNode !== document.body) document.body.appendChild(pop);
    pop.classList.add('open');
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
      btn.textContent = menu.label + (menu.accel ? '(' + menu.accel + ')' : '');
      btn.setAttribute('aria-haspopup', 'true');
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (openIndex === i) close(); else open(i);
      });
      btn.addEventListener('mouseenter', function () { if (openIndex >= 0 && openIndex !== i) open(i); });

      var pop = document.createElement('div');
      pop.className = 'mb-pop';
      pop.setAttribute('role', 'menu');
      menu.items.forEach(function (it) { pop.appendChild(buildItem(it)); });

      wrap.appendChild(btn);
      wrap.appendChild(pop);
      popups.push(pop);
      bar.appendChild(wrap);
    });

    root = bar;
    var tabbar = $('tabbar');
    if (tabbar) {
      var anchor = $('sb-toggle');
      if (anchor && anchor.nextSibling) tabbar.insertBefore(bar, anchor.nextSibling);
      else tabbar.insertBefore(bar, tabbar.firstChild);
    } else {
      document.body.appendChild(bar);
    }
    document.addEventListener('click', function () { if (openIndex >= 0) close(); });
    document.addEventListener('sf:panels-changed', function () { refreshPanelsMenu(); });
    document.addEventListener('keydown', function (e) {
      if (window.SF && SF.input && !SF.input.allowGlobal(e)) return;
      if (e.key === 'Escape') close();
    });
  }

  function init() { if (!root) build(); }
  document.addEventListener('DOMContentLoaded', init);
  if (document.readyState !== 'loading') init();
})();
