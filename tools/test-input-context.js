#!/usr/bin/env node
/* 输入上下文守卫（v1.32.4）：终端里的按键不得触发全局快捷键/面板操作。
 * 回归：xterm 的 keydown 冒泡到 document，计算器面板在 document 捕获阶段监听 Escape，
 * 于是终端里按 Esc（或 shell 控制键）会把计算器关掉、dock 退出最大化。
 * 契约：全局处理器入口调用 SF.input.allowGlobal(event)；终端内的键只由 xterm/terminal.js 处理。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const INPUT = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'input-context.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
const CALC = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'calc.js'), 'utf8');
const DOCK = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (err) { failed += 1; console.error('  FAIL ' + name + '\n       ' + err.message); }
}

test('input-context.js：终端检测 + 全局放行契约', function () {
  assert.ok(/function inTerminal\(event\)/.test(INPUT), '缺少 inTerminal');
  assert.ok(/function allowGlobal\(event\)/.test(INPUT), '缺少 allowGlobal');
  assert.ok(INPUT.indexOf('.xterm') >= 0 && INPUT.indexOf('#terminal-panel') >= 0, '终端选择器不完整');
  assert.ok(/SF\.input\s*=/.test(INPUT), '未挂到 SF.input');
});

test('index.html：守卫在 app/calc/dock 之前加载', function () {
  const i = HTML.indexOf('js/input-context.js');
  assert.ok(i >= 0, '未加载 input-context.js');
  ['js/app.js', 'js/calc.js', 'js/dock.js'].forEach(function (f) {
    assert.ok(HTML.indexOf('<script src="' + f + '">') > i, f + ' 早于 input-context.js');
  });
});

test('全局处理器入口统一调用 allowGlobal', function () {
  assert.ok(!CALC.includes("document.addEventListener('keydown'"), '计算器不应拦截其他面板的按键');
  assert.ok(CALC.includes("modal?.addEventListener('keydown'"), '计算器未绑定局部按键');
  assert.ok(DOCK.indexOf('SF.input.allowGlobal(event)') >= 0, 'dock 键盘处理器未守卫');
});

(async function main() {
  const boot = require('./lib-ui-boot');
  const app = boot({ dock: true });
  const win = app.window;
  const ready = await app.waitFor(function () {
    return win.SF && win.SF.input && win.SF.calc?.open && win.SF.dock?.isActive();
  }, 8000);
  test('只处理来自计算器面板内部的 Escape', function () {
    assert.ok(ready, 'SF.input/SF.calc 未在 8s 内就绪');
    win.SF.calc.open();
    assert.strictEqual(win.SF.calc.isOpen(), true, '计算器未打开');
    const panel = win.document.getElementById('terminal-panel');
    assert.ok(panel, '缺少 #terminal-panel');
    const ta = win.document.createElement('textarea');
    ta.className = 'xterm-helper-textarea';
    panel.appendChild(ta);
    ta.focus();
    ta.dispatchEvent(new win.KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true
    }));
    assert.strictEqual(win.SF.calc.isOpen(), true, '终端内 Esc 把计算器关掉了（守卫未生效）');
    ta.blur();
    ta.remove();
    win.document.body.dispatchEvent(new win.KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true
    }));
    assert.strictEqual(win.SF.calc.isOpen(), true, '其他面板的 Esc 不应关闭计算器');
    win.document.getElementById('fpga-expr').dispatchEvent(new win.KeyboardEvent('keydown', {
      key:'Escape',code:'Escape',bubbles:true,cancelable:true
    }));
    assert.strictEqual(win.SF.calc.isOpen(), false, '计算器内 Esc 应关闭计算器');
  });
  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})().catch(function (err) {
  console.error('运行失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
