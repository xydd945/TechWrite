#!/usr/bin/env node
/* 界面字体下拉 + 面板菜单同源（v1.32.3）
 * 1) 设置里的字号全部是下拉框，新增字体样式 / 菜单栏 / 面板标题 / 整体界面字号；
 * 2) 「视图 → 面板」的勾选从 dock 的 panelList 实时读取，不再维护第二份快照。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const FONT = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'font-size.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'app.css'), 'utf8');
const DOCK = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'), 'utf8');
const MENU = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'menubar.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (err) { failed += 1; console.error('  FAIL ' + name + '\n       ' + err.message); }
}

test('设置：字号控件全是 select，含字体样式/菜单栏/面板标题/整体界面', function () {
  ['settings-ui-font-family', 'settings-menubar-font', 'settings-panel-title-font',
    'settings-ui-font', 'settings-panel-font', 'settings-reg-font'].forEach(function (id) {
    const re = new RegExp('<select id="' + id + '"');
    assert.ok(re.test(HTML), '缺少下拉框 ' + id);
  });
  assert.ok(!/id="settings-(panel|reg)-font"[^>]*type="range"/.test(HTML), '字号控件仍是 range');
});

test('font-size.js：新增键 + CSS 变量 + 字体族白名单', function () {
  ['sf-desk-ui-font-family', 'sf-desk-menubar-font', 'sf-desk-panel-title-font', 'sf-desk-ui-font'].forEach(function (k) {
    assert.ok(FONT.indexOf(k) >= 0, '缺少持久化键 ' + k);
  });
  ['--ui-font-family', '--ui-menubar-font-size', '--panel-title-font-size', '--ui-font-size'].forEach(function (v) {
    assert.ok(FONT.indexOf(v) >= 0, '缺少 CSS 变量 ' + v);
  });
  assert.ok(/var FAMILIES\s*=/.test(FONT), '缺少字体族白名单');
});

test('app.css：界面字体变量落到菜单栏/面板标题/整体界面', function () {
  assert.ok(/#tabbar,#sidebar,#rightbar,\.menubar/.test(CSS), '缺少界面字体作用域');
  assert.ok(/\.mb-btn,\.mb-pop \.mb-item\{font-size:var\(--ui-menubar-font-size/.test(CSS), '菜单栏字号未接线');
  assert.ok(/\.dv-tab \.dv-default-tab-content\{font-size:var\(--panel-title-font-size/.test(CSS), '面板标题字号未接线');
  assert.ok(/#statusbar\{font-size:var\(--ui-font-size/.test(CSS), '整体界面字号未接线');
});

test('dock.js：面板唯一事实源 + 变更广播', function () {
  assert.ok(/function publicPanels\(\)/.test(DOCK), '缺少 publicPanels');
  assert.ok(/function broadcastPanels\(\)/.test(DOCK), '缺少 broadcastPanels');
  assert.ok(/panelList:\s*publicPanels/.test(DOCK), 'API 未暴露 panelList');
  assert.ok(/isPanelOpen:/.test(DOCK), 'API 未暴露 isPanelOpen');
  assert.ok(/sf:panels-changed/.test(DOCK), '缺少面板变更事件');
});

test('menubar.js：面板勾选从 dock 实时读取并可重建', function () {
  assert.ok(/SF\.dock\.panelList/.test(MENU), '未从 dock.panelList 取数');
  assert.ok(/function refreshPanelsMenu\(\)/.test(MENU), '缺少 refreshPanelsMenu');
  assert.ok(MENU.indexOf("document.querySelector('.mb-pop [data-item=\"panels\"]')") >= 0, 'refresh 未从 document 找弹层（打开后会被搬到 body）');
  assert.ok(/sf:panels-changed/.test(MENU), '未监听面板变更事件');
});

(async function main() {
  const boot = require('./lib-ui-boot');
  const app = boot({ dock: true });
  const win = app.window;
  const ready = await app.waitFor(function () {
    return win.SF && win.SF.dock && typeof win.SF.dock.panelList === 'function';
  }, 8000);
  test('运行时 panelList 与 dock 状态同源', function () {
    assert.ok(ready, 'dock.panelList 未在 8s 内就绪');
    const list = win.SF.dock.panelList();
    assert.ok(list.length >= 10, '面板数量异常：' + list.length);
    assert.ok(list.every(function (p) { return p.id && p.title && typeof p.hidden === 'boolean'; }), '条目结构不完整');
  });
  test('panelList.hidden 与 isPanelOpen 同源', function () {
    const list = win.SF.dock.panelList();
    list.forEach(function (p) {
      assert.strictEqual(p.hidden, !win.SF.dock.isPanelOpen(p.id), '面板 ' + p.id + ' 的 hidden 与 isPanelOpen 不一致');
    });
  });
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})().catch(function (err) {
  console.error('运行失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
