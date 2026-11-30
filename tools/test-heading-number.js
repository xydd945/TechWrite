#!/usr/bin/env node
/* 标题编号纯计算回归（ui/js/heading-number.js）。
   用法：node tools/test-heading-number.js（无需 jsdom） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/heading-number.js'), 'utf8'), sandbox);
const hn = sandbox.window.SF.headingNumber;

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
function entry(level, extra) {
  return Object.assign({ level: level, appendix: '', empty: false }, extra || {});
}

test('十进制：按层级路径编号', function () {
  const out = hn.compute([
    entry(1), entry(2), entry(3), entry(2), entry(3), entry(3)
  ], 'decimal', false);
  assert.deepEqual(out, ['1 ', '1.1 ', '1.1.1 ', '1.2 ', '1.2.1 ', '1.2.2 ']);
});

test('跳过 H1：H2 作为顶层重新从 1 开始', function () {
  const out = hn.compute([entry(1), entry(2), entry(2), entry(3)], 'decimal', true);
  assert.deepEqual(out, ['', '1 ', '2 ', '2.1 ']);
});

test('空标题不编号、也不占号（避免后续标题整体后移）', function () {
  const out = hn.compute([
    entry(2), entry(2, { empty: true }), entry(2), entry(3)
  ], 'decimal', false);
  assert.deepEqual(out, ['1 ', '', '2 ', '2.1 ']);
});

test('空标题在开头同样不占号', function () {
  const out = hn.compute([entry(2, { empty: true }), entry(2)], 'decimal', false);
  assert.deepEqual(out, ['', '1 ']);
});

test('decimal-dot 加尾点', function () {
  assert.deepEqual(hn.compute([entry(1), entry(2)], 'decimal-dot', false), ['1. ', '1.1. ']);
});

test('中文编号', function () {
  assert.deepEqual(hn.compute([entry(1), entry(2), entry(2)], 'chinese', false),
    ['一、', '一、（一）', '一、（二）']);
  assert.deepEqual(hn.compute([entry(2), entry(2)], 'chinese', true), ['一、', '二、']);
});

test('罗马 + 字母编号', function () {
  assert.deepEqual(hn.compute([entry(1), entry(2), entry(2)], 'roman', false),
    ['I. ', 'I.A. ', 'I.B. ']);
  assert.deepEqual(hn.compute([entry(2), entry(2)], 'roman', true), ['I. ', 'II. ']);
});

test('附录 H2 不重复显示编号，也不占顶层号', function () {
  const out = hn.compute([
    entry(2, { appendix: 'A' }), entry(2), entry(2, { appendix: 'B' })
  ], 'decimal', false);
  assert.deepEqual(out, ['', '1 ', '']);
});

test('装饰指纹：空标题输入文字后必须变化（否则编号永远不出现）', function () {
  assert.equal(hn.decorKey('H2', '', false), 'H2E');
  assert.equal(hn.decorKey('H2', '', true), 'H2T');
  assert.notEqual(hn.decorKey('H2', '', false), hn.decorKey('H2', '', true));
  assert.equal(hn.decorKey('H2', '1 ', true), 'H2#1 T');
  /* 编号还在但文字被删空：指纹变化，触发一次重编号撤掉编号 */
  assert.notEqual(hn.decorKey('H2', '1 ', true), hn.decorKey('H2', '1 ', false));
});

test('format 边界：roman 0 归一为 I，超出 3999 用数字', function () {
  assert.equal(hn.format('roman', [0]), 'I.');
  assert.equal(hn.format('roman', [4000]), '4000.');
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
