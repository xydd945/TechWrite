#!/usr/bin/env node
/* 电路打开回归（静态）：.cir 打开/新建不得注入任何默认电路或 CircuitJS 示例电路。
 * 运行：node tools/test-circuit-clean.js */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const lab = fs.readFileSync(path.join(root, 'ui/js/circuitlab.js'), 'utf8');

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
    console.error('       ' + ((err && err.message) || String(err)));
  }
}

function block(startMarker, endMarker) {
  const start = lab.indexOf(startMarker);
  assert.ok(start >= 0, '未找到 ' + startMarker);
  const end = lab.indexOf(endMarker, start + startMarker.length);
  return lab.slice(start, end > 0 ? end : start + 3000);
}

test('全仓不再有默认电路网表（$ 1 5.0E-6 …）', function () {
  assert.ok(app.indexOf('5.0E-6 10 50') < 0, 'app.js 新建模板仍带默认电路');
  assert.ok(lab.indexOf('5.0E-6 10 50') < 0, 'circuitlab.js 仍在注入默认电路');
});

test('新建 .cir 为空文件', function () {
  const m = app.match(/circuit:\s*\{[^}]*content:\s*'([^']*)'[^}]*\}/);
  assert.ok(m, '未找到 circuit 新建模板');
  assert.strictEqual(m[1], '', '新建 .cir 模板内容不是空字符串');
});

test('打开电路前先 clearCircuit，空文件保留空白画布', function () {
  const body = block('function importText(', 'function captureBaseline');
  assert.ok(/sim\.clearCircuit\(\)/.test(body), 'importText 未清空 CircuitJS 自带/上一张电路');
  assert.ok(/if \(!body\.trim\(\)\) return Promise\.resolve\(\)/.test(body), '空文件仍在继续导入（会保留默认电路）');
  assert.ok(body.includes("else await sim.importCircuit('',false)"), '内置模拟器没有 clearCircuit，需要空导入');
  assert.ok(body.indexOf("sim.importCircuit('',false)") < body.indexOf('if (!body.trim())'), '空文件也必须清空');
});

test('打开 .cir 时未就绪不会沿用旧基线；空文件可直接进入自动保存', function () {
  const body = block('function open(path)', 'function openNew');
  assert.ok(/baselineReady = false/.test(body), '打开前未重置基线就绪标志');
  assert.ok(/if \(String\(text[^)]*\)\.trim\(\)\) captureBaseline\(seq\);\s*else baselineReady = true;/.test(body),
    '空文件未直接置 baselineReady（会导致无法自动保存或沿用旧电路）');
});

test('自动保存以 baselineReady 判定，空文件首次作画也能写回', function () {
  const body = block('function autosaveTick()', 'function startAutosave');
  assert.ok(/!baselineReady/.test(body), 'autosaveTick 未使用 baselineReady');
  assert.ok(body.indexOf('!savedText') < 0, 'autosaveTick 仍以 savedText 非空为前置（空文件改不动）');
});

test('openNew 新建为空白，不导入任何网表', function () {
  const body = block('function openNew()', 'function exportText');
  assert.ok(/importText\(''\)/.test(body), 'openNew 未走空导入');
  assert.ok(body.indexOf('importText(\'$') < 0, 'openNew 仍在导入默认网表');
});

console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
process.exit(failed ? 1 : 0);
