#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const RS = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'xserver.rs'), 'utf8');
const API = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'api.js'), 'utf8');
const TERM = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'terminal.js'), 'utf8');
const HTML = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.error('  FAIL ' + name + '\n       ' + e.message); }
}
test('Rust：自定义后端命令 + 诊断命令存在', function () {
  assert.ok(/pub fn xserver_set_backend\(/.test(RS), '缺少 xserver_set_backend');
  assert.ok(/pub fn xserver_diagnose\(/.test(RS), '缺少 xserver_diagnose');
  assert.ok(/fn spawn_custom\(/.test(RS), '缺少 spawn_custom');
  assert.ok(/last_error/.test(RS), '缺少 last_error 持久化');
});
test('Rust：自定义后端优先于内置 VcXsrv，并带占位符替换', function () {
  const start = RS.slice(RS.indexOf('pub fn start('), RS.indexOf('pub fn ensure_running'));
  assert.ok(start.indexOf('custom_backend()') >= 0, 'start 未尝试自定义后端');
  assert.ok(start.indexOf('spawn_custom') >= 0, 'start 未调用 spawn_custom');
  assert.ok(RS.indexOf('{display}') >= 0 && RS.indexOf('{log}') >= 0, '缺少占位符');
});
test('前端：API 与设置入口/诊断输出齐全', function () {
  assert.ok(API.indexOf('xserver_set_backend') >= 0, 'api 缺 xserverSetBackend');
  assert.ok(API.indexOf('xserver_diagnose') >= 0, 'api 缺 xserverDiagnose');
  assert.ok(HTML.indexOf('settings-xserver-cmd') >= 0, '设置缺自定义路径');
  assert.ok(HTML.indexOf('xserver-diagnose') >= 0, '设置缺诊断按钮');
  assert.ok(TERM.indexOf('initXserverSettings') >= 0, 'terminal 未初始化 X Server 设置');
  assert.ok(TERM.indexOf('sf-desk-xserver-args') >= 0, '未持久化参数');
});
test('独立工作目录只通过目录选择器设置，诊断不覆盖原有文件', function () {
  assert.match(RS,/pub fn xserver_location\(/);
  assert.match(RS,/\.blocking_pick_folder\(\)/);
  assert.match(RS,/\.create_new\(true\)/);
  assert.doesNotMatch(RS,/\.join\("\.write-test"\)/);
  assert.match(HTML,/id="xserver-location"/);
  assert.match(TERM,/api\.xserverLocation/);
});
console.log('\n通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
