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
const STORE = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'settings-store.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (err) { failed += 1; console.error('  FAIL ' + name + '\n       ' + err.message); }
}

test('设置 JSON：单键存储 + 面板间隔默认 3px', function () {
  assert.ok(STORE.indexOf("'sf-desk-settings'") >= 0, '缺少统一 JSON 键 sf-desk-settings');
  assert.ok(STORE.indexOf("'sf-desk-dock-gap': 3") >= 0, '默认面板间隔应为 3px（历史 6px 的一半）');
  assert.ok(HTML.indexOf('settings-store.js') > HTML.indexOf('input-context.js'), 'settings-store 加载顺序不对');
  assert.ok(HTML.indexOf('settings-dock-gap') >= 0, '设置里缺少面板间隔下拉');
  assert.ok(CSS.indexOf('--dock-gap,3px') >= 0, 'CSS 未使用 --dock-gap（默认 3px）');
});

test('内置字体：DejaVu / Ubuntu 随包 + 渲染字体下拉', function () {
  assert.ok(CSS.indexOf("@font-face{font-family:'DejaVu Sans'") >= 0, 'CSS 缺少 DejaVu @font-face');
  assert.ok(CSS.indexOf('Ubuntu-R.woff2') >= 0, 'CSS 缺少 Ubuntu 字体');
  assert.ok(HTML.indexOf('settings-doc-font') >= 0, '设置缺少渲染字体下拉');
  assert.ok(STORE.indexOf("'sf-desk-doc-font'") >= 0, 'JSON 设置缺少渲染字体键');
  ['DejaVuSans.ttf', 'DejaVuSerif.ttf', 'DejaVuSansMono.ttf', 'Ubuntu-R.woff2'].forEach(function (name) {
    assert.ok(fs.existsSync(path.join(ROOT, 'ui', 'fonts', name)), '缺少字体文件 ' + name);
  });
});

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
  test('运行时：JSON 设置与 --dock-gap 同步', function () {
    const st = win.SF.settings;
    assert.ok(st && st.all, 'SF.settings 未就绪');
    assert.strictEqual(Number(st.get('sf-desk-dock-gap', 0)), 3, 'JSON 默认间隔应为 3');
    assert.strictEqual(win.document.documentElement.style.getPropertyValue('--dock-gap').trim(), '3px', '本次运行未应用 3px');
    st.set('sf-desk-dock-gap', 6); st.apply();
    assert.strictEqual(win.document.documentElement.style.getPropertyValue('--dock-gap').trim(), '6px', '修改后未应用 6px');
    st.set('sf-desk-dock-gap', 3); st.apply();
  });
  test('运行时：渲染字体切换写入 --doc-font-family', function () {
    const sel = win.document.getElementById('settings-doc-font');
    assert.ok(sel, '缺少渲染字体下拉');
    sel.value = 'dejavu-serif';
    sel.dispatchEvent(new win.Event('change', { bubbles: true }));
    const stack = win.document.documentElement.style.getPropertyValue('--doc-font-family');
    assert.ok(/DejaVu Serif/.test(stack), '未应用 DejaVu Serif：' + stack);
    sel.value = 'theme';
    sel.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.strictEqual(win.document.documentElement.style.getPropertyValue('--doc-font-family'), '', 'theme 未清除字体变量');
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
