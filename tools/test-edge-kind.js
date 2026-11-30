#!/usr/bin/env node
/* 图谱边语义分类回归（ui/js/edge-kind.js）。
   用法：node tools/test-edge-kind.js（无需 jsdom） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/edge-kind.js'), 'utf8'), sandbox);
const ek = sandbox.window.SF.edgeKind;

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
function node(id, parentId, docPath, level) {
  return { id: id, parentId: parentId || '', type: 'heading', docPath: docPath || '/a.md', headingLevel: level || 1 };
}

test('tree / 结构边 → structure', function () {
  assert.equal(ek.classify({ tree: true }, node('h2', 'h1'), node('h3', 'h2')), 'structure');
  assert.equal(ek.classify({ contain: true }, node('h1'), node('h2', 'h1')), 'structure');
});

test('显式连接父子节点 → structure', function () {
  assert.equal(ek.classify({ explicit: true }, node('h1'), node('h2', 'h1')), 'structure');
  assert.equal(ek.classify({ explicit: true }, node('h2', 'h1'), node('h1')), 'structure');
});

test('同文档祖先-后代（非直接父子）→ cross-level', function () {
  assert.equal(ek.classify({ explicit: true }, node('h1'), node('h3', 'h3p', '/a.md', 3)), 'cross-level');
});

test('同文档旁系/兄弟 → cross-level', function () {
  assert.equal(ek.classify({ explicit: true }, node('a', 'root', '/a.md', 2), node('b', 'root', '/a.md', 2)), 'cross-level');
});

test('跨文档 / URL → cross-doc', function () {
  assert.equal(ek.classify({ explicit: true }, node('h1', 'root', '/a.md'), node('x', '', '/b.md')), 'cross-doc');
  assert.equal(ek.classify({ explicit: true }, node('h1', 'root', '/a.md'), node('u', '', 'url:https://x')), 'cross-doc');
});

test('端点缺失按结构边处理（不误染跨文档色）', function () {
  assert.equal(ek.classify({ explicit: true }, null, null), 'structure');
});

test('层级跨度计算', function () {
  assert.equal(ek.levelSpan(node('a', '', '/a.md', 1), node('b', '', '/a.md', 3)), 2);
  assert.equal(ek.levelSpan(null, node('b', '', '/a.md', 2)), 2);
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
