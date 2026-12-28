#!/usr/bin/env node
/* 面板级右键菜单回归（v1.31.3）
 * 每个面板应有各自的常用操作；停靠布局下不能再全部落到通用「应用」菜单。
 * 用法：node tools/test-panel-context-menus.js（NODE_PATH 指向 .tools/node_modules）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'ui/js/app.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}

/* ------------------------------ 静态 ------------------------------ */
test('app.js：面板 id 映射覆盖文件/终端/远程/AI/计算器/Git', function () {
  ['files-panel', 'outline-panel', 'figures-panel', 'annot-panel', 'terms-panel',
    'registers-panel', 'annex-panel', 'refs-panel', 'kb-panel', 'terminal-panel',
    'remote-panel', 'agent-panel', 'calc-modal', 'git-panel',
    'ziro-panel', 'hdl-panel'
  ].forEach(function (id) {
    assert.ok(new RegExp("\\['" + id + "', '").test(APP_SRC), 'CTX_PANEL_IDS 缺少 ' + id);
  });
});

test('自管右键的面板：全局菜单与标签菜单都让路', function () {
  /* 波形图的信号菜单挂在宿主自己身上，全局两处 handler 必须在捕获阶段就退出，
     否则右键会同时弹出「工作区」菜单（v1.41.0 实测踩到）。 */
  const idx = fs.readFileSync(path.join(ROOT, 'ui/index.html'), 'utf8');
  assert.ok(/id="hdl-wave"[^>]*data-own-context-menu="1"/.test(idx),
    '#hdl-wave 没标 data-own-context-menu');
  assert.ok(/closest\('\[data-own-context-menu\]'\)/.test(APP_SRC),
    'app.js 的 onContextMenu 没给自管右键的面板让路');
  const DOCK_SRC = fs.readFileSync(path.join(ROOT, 'ui/js/dock.js'), 'utf8');
  assert.ok(/closest\('\[data-own-context-menu\]'\)/.test(DOCK_SRC),
    'dock.js 的标签菜单没给自管右键的面板让路');
});

test('app.js：ctxBuildGroups 直接按面板 id 分流', function () {
  const at = APP_SRC.indexOf('var panelName = ctxPanelName(target);');
  assert.ok(at > 0, '缺少面板解析');
  assert.ok(at < APP_SRC.indexOf("if (target.closest('#viewer-pane'))", at));
  assert.ok(!/ctx(?:Sidebar|Rightbar|Activity)ContextGroups/.test(APP_SRC));
  assert.ok(/ctxPanelContextGroups\(panelName, target\)/.test(APP_SRC), '未按面板构建菜单');
});

test('app.js：HDL IDE 菜单按当前标签分支，ZiroEDA 有独立构造器', function () {
  /* 认「分支」而不是认标签名：disabled: tab === 'wave' 那种地方也有 'wave'，
     只写 tab === 'wave' 的话把 else-if 分支删掉照样匹配（变异体逃逸过一次）。 */
  assert.ok(/if \(tab === 'graph'\) \{[\s\S]*?hdl\.copy-graph[\s\S]*?else if \(tab === 'wave'\) \{[\s\S]*?hdl\.copy-wave/.test(APP_SRC),
    'HDL IDE 菜单没有按标签分支');
  assert.ok(/id: 'hdl\.synth'/.test(APP_SRC), '缺少「综合并仿真」');
  assert.ok(/id: 'hdl\.filelist'/.test(APP_SRC), '缺少「生成 filelist」');
  assert.ok(/id: 'hdl\.copy-graph'/.test(APP_SRC), '电路图标签缺少复制图片');
  assert.ok(/id: 'hdl\.copy-wave'/.test(APP_SRC), '波形图标签缺少复制波形');
  assert.ok(/function ctxZiroContextGroups\(\)[\s\S]*?ziro\.reload/.test(APP_SRC), 'ZiroEDA 菜单缺少重新加载');
  assert.ok(/name === 'hdl'\) groups = ctxHdlContextGroups\(\)/.test(APP_SRC), '分发器没接 hdl');
  assert.ok(/name === 'ziro'\) groups = ctxZiroContextGroups\(\)/.test(APP_SRC), '分发器没接 ziro');
});

test('dock.js：标签菜单合并面板专属项（停靠布局下不再只有最大化/关闭）', function () {
  const DOCK_SRC = fs.readFileSync(path.join(ROOT, 'ui/js/dock.js'), 'utf8');
  assert.ok(/SF\.appActions\.dockPanelGroups\(id\)/.test(DOCK_SRC),
    'dock.js 没有去取面板专属组');
  const menuSource=fs.readFileSync(path.join(ROOT,'ui/js/action-menu.js'),'utf8');
  assert.ok(/SF\.ctx\.open\(/.test(DOCK_SRC) && /'separator'/.test(menuSource), '未通过共享菜单按组分隔操作');
  assert.ok(/dockPanelGroups: function \(id\)/.test(APP_SRC), 'appActions 没暴露 dockPanelGroups');
  ['ziro', 'hdl'].forEach(function (id) {
    assert.ok(new RegExp('DOCK_CTX_NAME = \\{[\\s\\S]*?' + id + ": '" + id + "'").test(APP_SRC),
      'DOCK_CTX_NAME 缺少 ' + id);
  });
});

test('app.js：各面板有各自的分组构造器与唯一 item id 前缀', function () {
  [
    ['ctxTerminalContextGroups', "terminal.new-powershell"],
    ['ctxRemoteContextGroups', "remote.new"],
    ['ctxAgentContextGroups', "agent.new-session"],
    ['ctxCalcContextGroups', "calc.copy"],
    ['ctxGitContextGroups', "git.refresh"]
  ].forEach(function (pair) {
    const re = new RegExp('function ' + pair[0] + '\\((?:target)?\\)[\\s\\S]*?' + pair[1].replace(/\./g, '\\.'));
    assert.ok(re.test(APP_SRC), pair[0] + ' 缺少 ' + pair[1]);
  });
  assert.ok(/panel\.reset-layout/.test(APP_SRC), '缺少停靠布局重置项');
  assert.ok(/SF\.dock\.closePanel\(name\)/.test(APP_SRC), '停靠态关闭面板未接线');
});

/* ------------------------------ 行为（真实 ui/ + jsdom） ------------------------------ */
(async function main() {
  const app = boot({ dock: true });
  const win = app.window;
  const doc = win.document;
  const ready = await app.waitFor(function () {
    return win.SF && win.SF.appActions && win.SF.dock && win.SF.dock.isActive &&
      win.SF.dock.isActive() && doc.getElementById('context-menu');
  }, 12000);
  test('启动后 context-menu 容器存在', function () { assert.ok(ready, 'context-menu 未就绪'); });
  if (!ready) { finish(); return; }
  /* 关闭「智能菜单」（按使用频率把不常用项收进“更多操作”），让断言直接看到本面板的完整操作。 */
  if (win.SF.ctxmenu && win.SF.ctxmenu.setSmartEnabled) win.SF.ctxmenu.setSmartEnabled(false);

  function menuLabels() {
    const pick = function (sel) {
      return Array.prototype.slice.call(doc.querySelectorAll(sel))
        .map(function (el) { return (el.textContent || '').trim(); })
        .filter(Boolean);
    };
    /* 面板操作同时覆盖 Dockview 标签和内容区。 */
    const docked = pick('.dock-menu-tab:not(.hidden) button');
    return docked.length ? docked : pick('#context-menu .ctx-item');
  }
  function openPanelMenu(panel) {
    panel.dispatchEvent(new win.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 120, clientY: 90
    }));
    return menuLabels();
  }
  function closeMenu() {
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const tabMenu = doc.querySelector('.dock-menu-tab');
    if (tabMenu) tabMenu.classList.add('hidden');
  }

  const EXPECT = [
    ['files-panel', ['打开文件夹', '新建文档', '刷新文件树']],
    ['outline-panel', ['复制全部大纲']],
    ['registers-panel', ['地址映射']],
    ['terminal-panel', ['新建本地终端（PowerShell）', '清空当前终端', '复制选中文本']],
    ['remote-panel', ['新建连接', '搜索主机', '刷新主机列表']],
    ['git-panel', ['刷新状态', '拉取（pull）', '推送（push）']],
    ['calc-modal', ['复制结果', '整数模式', '关闭计算器']],
    /* 两个工具面板以前没有自己的菜单，落到了通用「应用」菜单 */
    ['hdl-panel', ['综合并仿真', '生成 filelist', '工程', '电路图', '波形图']],
    ['ziro-panel', ['重新加载工程', '打开设计编辑器', '载入示例工程']]
  ];

  const seen = [];
  EXPECT.forEach(function (entry) {
    const panel = doc.getElementById(entry[0]);
    if (!panel) return;
    const labels = openPanelMenu(panel);
    seen.push(labels.join('|'));
    test('面板 ' + entry[0] + ' 的菜单包含自己的操作', function () {
      entry[1].forEach(function (keyword) {
        assert.ok(labels.some(function (label) { return label.indexOf(keyword) >= 0; }),
          entry[0] + ' 菜单缺少「' + keyword + '」；实际：' + labels.join(' / '));
      });
      assert.ok(!(labels.length === 1 && labels[0] === '打开文件夹…'),
        entry[0] + ' 落到了通用应用菜单');
    });
    closeMenu();
  });

  // Use the real remote controls with a private, in-memory transport.
  const ssh = {id:'sample',host:'example.invalid',user:'test',name:'Test Lab',port:22,auth:'password',sftpOnly:true,openShell:false};
  const remote = win.SF.remote;
  Object.assign(win.SF.api, {
    sshProfileList:async()=>[ssh],sshCredentialStatus:async()=>({ready:true}),
    sshConnect:async()=>({sessionId:'session-one',home:'/test',hostFingerprint:'test-fingerprint'}),
    sshListDir:async()=>[{name:'timing.sv',path:'/test/timing.sv'}],
    sshDisconnect:async()=>{}
  });
  remote.onShow();
  await remote.refreshHosts();
  test('远程主机菜单只作用于当前行',function(){
    const labels=openPanelMenu(doc.querySelector('#remote-list .remote-profile')).join('|');
    assert.match(labels,/编辑连接/);
    assert.match(labels,/复制连接地址/);
    assert.match(labels,/删除连接配置/);
    assert.doesNotMatch(labels,/下载|断开连接/);
  });
  closeMenu();
  await remote.connectProfile(ssh);
  test('远端文件由全局文件树提供上下文操作',function(){
    const entry=doc.querySelector('#file-tree .tree-row[data-path^="remote://"]');
    assert(entry,'未自动挂载远程文件');
    const labels=openPanelMenu(entry).join('|');
    for(const item of ['打开','复制远端路径','下载到本地'])assert.ok(labels.includes(item),item+' '+labels);
    assert(!labels.includes('断开连接'));
  });
  closeMenu();
  doc.getElementById('remote-browse').click();
  test('活动会话菜单指向所选会话',function(){
    const labels=openPanelMenu(doc.querySelector('#remote-live .rm-peer')).join('|');
    assert.match(labels,/切换到此会话/);
    assert.match(labels,/断开此会话/);
    assert.doesNotMatch(labels,/删除连接配置/);
  });
  closeMenu();
  await remote.disconnect();

  test('各面板菜单互不相同（首项去重）', function () {
    const firsts = seen.map(function (s) { return s.split('|')[0]; });
    assert.strictEqual(new Set(firsts).size, firsts.length, '存在相同首项：' + firsts.join(' / '));
  });

  test('停靠面板也带「面板」操作（重置布局 / 关闭）', function () {
    const panel = doc.getElementById('terminal-panel');
    if (!panel) return;
    const labels = openPanelMenu(panel);
    assert.ok(labels.some(function (l) { return l.indexOf('重置停靠布局') >= 0; }), '缺少重置停靠布局');
    closeMenu();
  });

  test('停靠组内右键：专属项与「最大化此组 / 关闭面板」同在一个菜单里', function () {
    const group = doc.querySelector('.dv-groupview');
    if (!group) return;                       /* 这套 harness 没起停靠布局就跳过 */
    const pane = group.querySelector('.dv-content-container') || group;
    pane.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 140, clientY: 120 }));
    const menu = doc.querySelector('.dock-menu-tab');
    const labels = menu ? Array.prototype.slice.call(menu.querySelectorAll('button'))
      .map(function (el) { return (el.textContent || '').trim(); }) : [];
    assert.ok(labels.length,'面板组右键必须生成操作');
    assert.ok(labels.some(function (l) { return /最大化此组|还原布局/.test(l); }),
      '停靠菜单缺少最大化项；实际：' + labels.join(' / '));
    assert.ok(labels.length > 2,
      '停靠菜单只有最大化/关闭，没有面板专属项：' + labels.join(' / '));
    assert.ok(menu.querySelector('[role="separator"]'), '专属项与面板操作之间没有分隔线');
    assert.ok(menu.querySelector('[data-ctx-id="panel.customize"]'),'缺少自定义入口');
    assert.ok(menu.querySelector('[data-ctx-id="panel.close"]'),'缺少关闭面板');
    closeMenu();
    assert.equal(menu.childElementCount,0,'关闭后应释放菜单引用');
  });

  /* 文件树里的 RTL 文件：右键要给出「加入 HDL IDE 工程」，加入后再右键变成「移除」。
     菜单由 app.js 的 ctxHdlGroup 提供（工作区不再自己开菜单，否则会开出两个）。 */
  test('文件树 .v 右键：HDL IDE 工程一组，加入后变「移除」', function () {
    const tree = doc.getElementById('file-tree');
    const hdl = win.SF && win.SF.hdl;
    assert.ok(tree && hdl, '文件树或 SF.hdl 不可用');
    const row = doc.createElement('div');
    row.className = 'tree-row';
    const root=win.SF.appActions.getWorkspaceRoot();
    assert.ok(root);
    const path=root+'/rtl/probe_rtl.v';
    assert.strictEqual(hdl.addFile('C:/tmp/probe_rtl.v').added,false,'不能混入另一个工程的文件');
    assert.strictEqual(hdl.addFile(root+'/../other/probe_rtl.v').added,false,'不能使用越级相对路径');
    row.setAttribute('data-path', path);
    row.setAttribute('data-dir', '0');
    row.textContent = 'probe_rtl.v';
    tree.appendChild(row);
    try {
      row.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 80 }));
      let labels = menuLabels();
      assert.ok(labels.some(function (l) { return l.indexOf('加入 HDL IDE 工程') >= 0; }),
        '没有「加入 HDL IDE 工程」；实际：' + labels.join(' / '));
      assert.ok(labels.some(function (l) { return l.indexOf('在 HDL IDE 里综合') >= 0; }), '没有「在 HDL IDE 里综合」');
      const clickMenu=label=>{
        const menu=Array.from(doc.querySelectorAll('.dock-menu-tab:not(.hidden) button,#context-menu .ctx-item'))
          .find(el=>el.textContent.includes(label));
        assert.ok(menu,'找不到菜单 '+label);
        menu.click();closeMenu();
      };
      clickMenu('加入 HDL IDE 工程');
      assert.ok(hdl.hasFile(path),'加不进工程');
      assert.ok(hdl.projectFiles().includes('rtl/probe_rtl.v'));
      row.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 80 }));
      labels = menuLabels();
      assert.ok(labels.some(function (l) { return l.indexOf('从 HDL IDE 工程移除') >= 0; }),
        '已在工程里却没给「移除」；实际：' + labels.join(' / '));
      assert.ok(!labels.some(function (l) { return l.indexOf('加入 HDL IDE 工程') >= 0; }), '还在提示「加入」');
      clickMenu('从 HDL IDE 工程移除');
      assert.ok(!hdl.hasFile(path),'清单没有移除');
    } finally {
      hdl.removeFile(path);
      row.remove();
    }
  });

  /* 非 RTL 文件不许出现这一组（不抢别人的右键） */
  test('文件树 .md 右键：不出现 HDL IDE 一组', function () {
    const tree = doc.getElementById('file-tree');
    const row = doc.createElement('div');
    row.className = 'tree-row';
    row.setAttribute('data-path', 'C:/tmp/probe_note.md');
    row.setAttribute('data-dir', '0');
    row.textContent = 'probe_note.md';
    tree.appendChild(row);
    try {
      row.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 80 }));
      const labels = menuLabels();
      assert.ok(!labels.some(function (l) { return l.indexOf('HDL IDE') >= 0; }),
        '.md 里混进了 HDL IDE；实际：' + labels.join(' / '));
      closeMenu();
    } finally {
      row.remove();
    }
  });

  finish();

  function finish() {
    console.log('\n通过 ' + passed + '，失败 ' + failed);
    try { win.close(); } catch (e) { /* ignore */ }
    if (failed) process.exitCode = 1;
  }
})().catch(function (err) {
  console.error('测试异常：' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
