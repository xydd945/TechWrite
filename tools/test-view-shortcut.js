#!/usr/bin/env node
/* 视图快捷键：Ctrl+E 在渲染 / 源码之间一键互换
 * 用法：NODE_PATH=.tmp-build/nodetools/node_modules node tools/test-view-shortcut.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}

(async function main() {
  const app = boot({ dock: false });
  const w = app.window;
  const d = w.document;
  const ready = await app.waitFor(() => w.SF && w.SF.appActions && d.readyState === 'complete', 10000);
  const SF = w.SF;

  function pressCtrlE() {
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true }));
  }
  function mode() {
    const ws = d.getElementById('workspace');
    const m = /mode-(wysiwyg|source|split|code)/.exec(ws.className);
    return m ? m[1] : '';
  }
  function storedView() {
    try { return w.localStorage.getItem('sf-desk-view'); } catch (err) { return null; }
  }
  function setViewByClick(kind) {
    const btn = d.querySelector('.view-switch button[data-view="' + kind + '"]');
    if (!btn) return false;
    app.click(btn);
    return true;
  }

  await test('SF 已挂载，app.js 导出当前视图', function () {
    assert.ok(ready, 'UI 没起来');
    assert.ok(SF.appActions, 'SF.appActions 未挂载');
  });

  await test('静态接线：全局 keydown 里有 Ctrl+E，且带 isEditable 守卫', function () {
    const src = read('ui/js/app.js');
    assert.ok(/event\.key\.toLowerCase\(\) === 'e'/.test(src), '找不到 Ctrl+E 分支');
    assert.ok(/toggleEditRender\(\)/.test(src), 'Ctrl+E 没调用 toggleEditRender');
    assert.ok(/function toggleEditRender\(\)/.test(src), '缺 toggleEditRender 定义');
    assert.ok(/if \(!isEditable\(\)\) \{ SF\.toast\('当前文档没有源码 \/ 渲染视图可切换'\); return; \}/.test(src), '缺不可编辑守卫');
    assert.ok(/setView\(view === 'wysiwyg' \? 'source' : 'wysiwyg'\)/.test(src), '切换逻辑不是渲染↔源码');
  });

  await test('菜单与帮助页都标了 Ctrl+E', function () {
    const menu = read('ui/js/menubar.js');
    assert.ok(/所见即所得（Ctrl\+E/.test(menu), '渲染视图菜单没标 Ctrl+E');
    assert.ok(/Markdown 源码（Ctrl\+E/.test(menu), '源码视图菜单没标 Ctrl+E');
    const help = read('ui/index.html');
    assert.ok(/Ctrl \+ E<\/kbd><\/td><td>视图：渲染 ↔ 源码一键互换/.test(help), '帮助页缺 Ctrl+E 行');
  });

  await test('没打开文档时按 Ctrl+E：给提示，不崩', function () {
    const seen = [];
    const realToast = SF.toast;
    SF.toast = function (msg) { seen.push(String(msg)); };
    try { pressCtrlE(); } finally { SF.toast = realToast; }
    assert.ok(seen.length >= 1, '没有给提示');
    assert.ok(/源码 \/ 渲染视图可切换/.test(seen[0]), '提示文案不对：' + seen[0]);
  });

  await test('打开 Markdown 后：Ctrl+E 渲染→源码→渲染', async function () {
    const ok = SF.appActions.openDocByPath
      ? (SF.appActions.openDocByPath('C:/fake/ws/guide.md'), true)
      : setViewByClick('');
    assert.ok(ok, '打不开 fixture 文档');
    const opened = await app.waitFor(() => mode() === 'wysiwyg' && (d.getElementById('doc') || {}).textContent, 6000);
    assert.ok(opened, '没能进渲染视图，当前 mode=' + mode());
    pressCtrlE();
    assert.ok(await app.waitFor(() => mode() === 'source', 4000), 'Ctrl+E 没切到源码视图，当前 mode=' + mode());
    assert.strictEqual(storedView(), 'source', '视图没落盘');
    pressCtrlE();
    assert.ok(await app.waitFor(() => mode() === 'wysiwyg', 4000), '再按一次没回到渲染视图，当前 mode=' + mode());
  });

  await test('并排视图按 Ctrl+E 回到渲染视图', async function () {
    assert.ok(setViewByClick('split'), '找不到并排视图按钮');
    assert.ok(await app.waitFor(() => mode() === 'split', 4000), '没进并排视图，当前 mode=' + mode());
    pressCtrlE();
    assert.ok(await app.waitFor(() => mode() === 'wysiwyg', 4000), '并排视图按 Ctrl+E 没回渲染，当前 mode=' + mode());
  });

  await test('Ctrl+E 拦掉默认行为（不让浏览器抢这个键）', async function () {
    /* cancelable 事件被 preventDefault 时 dispatchEvent 返回 false。
       这条会真按一次键，所以按完把视图切回来，别影响后面的用例。 */
    const before = mode();
    const ev = new w.KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true });
    const notPrevented = d.dispatchEvent(ev);
    assert.strictEqual(notPrevented, false, 'Ctrl+E 没 preventDefault');
    if (mode() !== before) {
      pressCtrlE();
      await app.waitFor(() => mode() === before, 4000);
    }
    assert.strictEqual(mode(), before, '恢复视图失败：' + mode());
  });

  await test('Ctrl+Shift+E 不抢：留给系统/其它绑定', async function () {
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'e', ctrlKey: true, shiftKey: true, bubbles: true }));
    await app.sleep(250);
    assert.strictEqual(mode(), 'wysiwyg', 'Ctrl+Shift+E 不该切换视图');
  });

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
