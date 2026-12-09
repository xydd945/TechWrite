#!/usr/bin/env node
/* Git 面板懒加载（v1.32.6）：启动/切工作区不再自动跑 git 命令，避免大仓库打开就卡。 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const GIT = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'git.js'), 'utf8');
const APP = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'app.js'), 'utf8');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (err) { failed += 1; console.error('  FAIL ' + name + '\n       ' + err.message); }
}
test('Git 刷新只在面板可见时执行（带 1.5s 节流）', function () {
  assert.ok(/function panelVisible\(\)/.test(GIT), '缺少 panelVisible');
  assert.ok(/if \(!options\.force && !panelVisible\(\)\) return;/.test(GIT), 'refresh 未按可见性早退');
  assert.ok(/lastRefreshAt/.test(GIT), '缺少刷新节流');
});
test('工作区切换不再自动 git fetch / status', function () {
  const at = GIT.indexOf('function onWorkspaceChanged()');
  assert.ok(at >= 0, '缺少 onWorkspaceChanged');
  const body = GIT.slice(at, GIT.indexOf('\n  }', at));
  assert.ok(body.indexOf('fetch: true') < 0, '仍自动 fetch');
  assert.ok(body.indexOf('autoPull: true') < 0, '仍自动 pull');
});
test('Git 面板显示时才触发刷新', function () {
  assert.ok(/sf:dock-panel-shown/.test(GIT), '缺少停靠面板显示监听');
  assert.ok(/detail\.id === 'git'/.test(GIT), '未按 git 面板过滤');
});
console.log('\n通过 ' + passed + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
