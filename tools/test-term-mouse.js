#!/usr/bin/env node
/* 终端输入编码的字节级回归（v1.42.1）：xterm 的 onData 会把鼠标上报序列原样交出来，
 *   - X10 编码（`ESC[M` + 3 个坐标字节，坐标大于 95 时字节 >0x7F）必须是"单字节透传"；
 *     若用 TextEncoder（UTF-8）编码，0x80–0xFF 会被扩成 2 字节，应用解析失败 → 鼠标点了没反应；
 *   - SGR 编码（`ESC[<b;x;yM`）是纯 ASCII，必须一个字节都不变；
 *   - 真正的中文输入仍按 UTF-8 走（不能被 latin1 截断成乱码）。
 * 断言对象是从 ui/js/terminal.js 里抽出的 encodeText 真实函数体，不是复制品。
 * 运行：node tools/test-term-mouse.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'ui/js/terminal.js'), 'utf8');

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

/* ---- 抽取真实实现 ---- */
const start = src.indexOf('function encodeText(value) {');
if (start < 0) {
  console.error('FATAL: ui/js/terminal.js 里找不到 encodeText(value)');
  process.exit(1);
}
const end = src.indexOf('\n  }\n', start);
if (end < 0) {
  console.error('FATAL: encodeText 函数体无法确定边界');
  process.exit(1);
}
const body = src.slice(start, end + 4);
if (body.indexOf('return window.btoa(binary);') < 0) {
  console.error('FATAL: 抽出的 encodeText 函数体不完整');
  process.exit(1);
}

const fakeWindow = { TextEncoder: TextEncoder, btoa: btoa };
const factory = new Function('str', 'window', body + '\nreturn encodeText;');
const encodeText = factory(function (v) { return String(v); }, fakeWindow);

function toBytes(b64) {
  const bin = Buffer.from(b64, 'base64');
  return Array.from(bin);
}
function hex(bytes) {
  return bytes.map(function (b) { return b.toString(16).padStart(2, '0'); }).join(' ');
}

/* ---- 用例 ---- */
test('X10 鼠标：ESC[M + 坐标高位字节按单字节透传（不膨胀成 UTF-8）', function () {
  const text = '\x1b[M' + String.fromCharCode(0x21, 0x2a, 0xe8);
  const bytes = toBytes(encodeText(text));
  const want = [0x1b, 0x5b, 0x4d, 0x21, 0x2a, 0xe8];
  if (JSON.stringify(bytes) !== JSON.stringify(want)) {
    throw new Error('期望 6 字节 [' + hex(want) + ']，实际 ' + bytes.length + ' 字节 [' + hex(bytes) + ']');
  }
});

test('X10 鼠标：坐标字节 0xFF（最大）不被编码成 c3 bf', function () {
  const text = '\x1b[M' + String.fromCharCode(0x20, 0x20, 0xff);
  const bytes = toBytes(encodeText(text));
  if (bytes.length !== 6) throw new Error('长度应为 6，实际 ' + bytes.length + '：' + hex(bytes));
  if (bytes[5] !== 0xff) throw new Error('末字节应为 ff，实际 ' + bytes[5].toString(16));
});

test('SGR 鼠标：ESC[<0;10;5M 纯 ASCII 原样', function () {
  const text = '\x1b[<0;10;5M';
  const bytes = toBytes(encodeText(text));
  const want = Array.from(Buffer.from(text, 'latin1'));
  if (JSON.stringify(bytes) !== JSON.stringify(want)) {
    throw new Error('期望 [' + hex(want) + ']，实际 [' + hex(bytes) + ']');
  }
});

test('控制键：ESC / Tab / 回车 / Ctrl+C 单字节', function () {
  const cases = [
    ['\x1b', [0x1b]],
    ['\t', [0x09]],
    ['\r', [0x0d]],
    ['\x03', [0x03]],
    ['\x7f', [0x7f]]
  ];
  cases.forEach(function (pair) {
    const bytes = toBytes(encodeText(pair[0]));
    if (JSON.stringify(bytes) !== JSON.stringify(pair[1])) {
      throw new Error(JSON.stringify(pair[0]) + ' 期望 [' + hex(pair[1]) + ']，实际 [' + hex(bytes) + ']');
    }
  });
});

test('中文输入仍走 UTF-8（latin1 分支不能截断 Unicode）', function () {
  const bytes = toBytes(encodeText('中'));
  const want = Array.from(Buffer.from('中', 'utf8'));
  if (JSON.stringify(bytes) !== JSON.stringify(want)) {
    throw new Error('期望 [' + hex(want) + ']，实际 [' + hex(bytes) + ']');
  }
});

test('混合：SGR 鼠标序列 + 中文，前缀不许被改', function () {
  const bytes = toBytes(encodeText('\x1b[<0;1;1M中'));
  const want = Array.from(Buffer.from('\x1b[<0;1;1M')).concat(Array.from(Buffer.from('中', 'utf8')));
  if (JSON.stringify(bytes) !== JSON.stringify(want)) {
    throw new Error('期望 [' + hex(want) + ']，实际 [' + hex(bytes) + ']');
  }
});

test('空串编码为空（写入空 buffer 不炸）', function () {
  const bytes = toBytes(encodeText(''));
  if (bytes.length !== 0) throw new Error('应为 0 字节，实际 ' + bytes.length);
});

test('静态：encodeText 有 latin1 分支且导出 encodeInput', function () {
  if (!/X10/.test(src)) throw new Error('缺少 X10 鼠标相关注释，可能被回退');
  if (!/encodeInput:\s*encodeText/.test(src)) throw new Error('未导出 encodeInput，回归脚本无法复用真实实现');
  if (/bytes = new window\.TextEncoder\(\)\.encode\(text\);\s*\} catch/.test(src) &&
      src.indexOf('var latin1 = true;') < 0) {
    throw new Error('仍是无条件 UTF-8 编码');
  }
});

console.log('');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
