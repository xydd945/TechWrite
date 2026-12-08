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
test('app.js：面板 id 映射覆盖侧栏/终端/远程/AI/计算器/Git', function () {
  ['files-panel', 'outline-panel', 'figures-panel', 'annot-panel', 'terms-panel',
    'registers-panel', 'annex-panel', 'refs-panel', 'kb-panel', 'terminal-panel',
    'terminal-view-panel', 'remote-panel', 'agent-panel', 'calc-modal', 'git-panel'
  ].forEach(function (id) {
    assert.ok(new RegExp("\\['" + id + "', '").test(APP_SRC), 'CTX_PANEL_IDS 缺少 ' + id);
  });
});

test('app.js：ctxBuildGroups 在侧栏兜底前解析面板 id', function () {
  const at = APP_SRC.indexOf('var panelName = ctxPanelName(target);');
  assert.ok(at > 0, '缺少面板解析');
  assert.ok(at < APP_SRC.indexOf("if (target.closest('#sidebar'))"),
    '面板解析必须在 #sidebar 兜底之前');
  assert.ok(/ctxPanelContextGroups\(panelName, target\)/.test(APP_SRC), '未按面板构建菜单');
});

test('app.js：各面板有各自的分组构造器与唯一 item id 前缀', function () {
  [
    ['ctxTerminalContextGroups', "terminal.new-powershell"],
    ['ctxRemoteContextGroups', "remote.new"],
    ['ctxAgentContextGroups', "agent.new-session"],
    ['ctxCalcContextGroups', "calc.copy"],
    ['ctxGitContextGroups', "git.refresh"]
  ].forEach(function (pair) {
    const re = new RegExp('function ' + pair[0] + '\\(\\)[\\s\\S]*?' + pair[1].replace(/\./g, '\\.'));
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
    return Array.prototype.slice.call(doc.querySelectorAll('#context-menu .ctx-item'))
      .map(function (el) { return (el.textContent || '').trim(); })
      .filter(Boolean);
  }
  function openPanelMenu(panel) {
    panel.dispatchEvent(new win.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 120, clientY: 90
    }));
    return menuLabels();
  }
  function closeMenu() {
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  const EXPECT = [
    ['files-panel', ['打开文件夹', '新建文档', '刷新文件树']],
    ['outline-panel', ['复制全部大纲']],
    ['registers-panel', ['地址映射']],
    ['terminal-panel', ['新建本地终端（PowerShell）', '清空当前终端', '复制选中文本']],
    ['remote-panel', ['新建连接', '刷新目录', '断开连接']],
    ['git-panel', ['刷新状态', '拉取（pull）', '推送（push）']],
    ['calc-modal', ['复制结果', '整数模式', '关闭计算器']]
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
