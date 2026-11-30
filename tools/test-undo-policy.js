#!/usr/bin/env node
/* Ctrl+Z 归属策略回归测试（ui/js/undo-policy.js）。
   用法：node tools/test-undo-policy.js（无需 jsdom） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/undo-policy.js'), 'utf8'), sandbox);
const policy = sandbox.window.SF.undoPolicy;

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

function entry(path, md) { return { path: path, md: md, label: '编辑' }; }
const same = () => true;
const differ = () => false;

test('空栈：交原生撤销', function () {
  assert.equal(policy.decide({ stack: [], armed: true, currentPath: 'C:/a.md' }), 'native');
});

test('输入过文字（armed=false）：即使焦点不在编辑器也交原生撤销', function () {
  const stack = [entry('C:/a.md', 'old')];
  assert.equal(policy.decide({ stack: stack, armed: false, currentPath: 'C:/a.md', sameAsTop: differ }), 'native');
});

test('刚执行应用命令（armed=true）且快照与当前不同：应用撤销', function () {
  const stack = [entry('C:/a.md', 'old')];
  assert.equal(policy.decide({ stack: stack, armed: true, currentPath: 'C:/a.md', sameAsTop: differ }), 'app');
});

test('栈顶与当前状态相同的空记录：弹出后交原生撤销', function () {
  const stack = [entry('C:/a.md', 'same')];
  assert.equal(policy.decide({ stack: stack, armed: true, currentPath: 'C:/a.md', sameAsTop: same }), 'skip');
});

test('跨文档旧记录：交原生撤销', function () {
  const stack = [entry('C:/a.md', 'old')];
  assert.equal(policy.decide({ stack: stack, armed: true, currentPath: 'C:/b.md', sameAsTop: differ }), 'native');
});

test('无当前文档路径时不认领（避免对临时/代码文档误撤销）', function () {
  const stack = [entry('C:/a.md', 'old')];
  assert.equal(policy.decide({ stack: stack, armed: true, currentPath: '', sameAsTop: differ }), 'native');
});

test('dropNoopEntries：连续弹出栈顶空记录', function () {
  const stack = [entry('p', 'a'), entry('p', 'same'), entry('p', 'same')];
  const dropped = policy.dropNoopEntries(stack, (top) => top.md === 'same');
  assert.equal(dropped, 2);
  assert.equal(stack.length, 1);
  assert.equal(stack[0].md, 'a');
});

test('dropNoopEntries：遇到不同状态即停止，不误删真实历史', function () {
  const stack = [entry('p', 'a'), entry('p', 'b')];
  const dropped = policy.dropNoopEntries(stack, (top) => top.md === 'b');
  assert.equal(dropped, 1);
  assert.equal(stack.length, 1);
  assert.equal(stack[0].md, 'a');
});

test('dropNoopEntries：空栈返回 0', function () {
  assert.equal(policy.dropNoopEntries([], () => true), 0);
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
