#!/usr/bin/env node
/* FPGA 进制/位运算计算核心回归（ui/js/fpga-calc.js）。
   用法：node tools/test-fpga-calc.js（无需 jsdom） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/fpga-calc.js'), 'utf8'), sandbox);
const calc = sandbox.window.SF.fpgaCalc;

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
function ev(expr, opts) { return calc.evaluate(expr, opts || { width: 32 }); }
function throws(expr, opts, pattern) {
  assert.throws(function () { calc.evaluate(expr, opts || { width: 32 }); }, pattern || /./);
}

test('十六进制/二进制/十进制/八进制互转与分组', function () {
  const r = ev('0x1FF', { width: 8 });
  assert.equal(r.hex, 'FF');
  assert.equal(r.bin, '1111_1111');
  assert.equal(r.dec, '255');
  assert.equal(r.oct, '377');
  assert.equal(r.hexLiteral, '0xFF');
  assert.equal(r.binLiteral, '0b11111111');
});

test('位宽截断与回绕（8 位）', function () {
  assert.equal(ev('0x1FF', { width: 8 }).hex, 'FF');
  assert.equal(ev('8\'d255 + 1', { width: 8 }).hex, '00');
});

test('有符号/无符号解释', function () {
  assert.equal(ev('-1', { width: 8 }).dec, '255');
  assert.equal(ev('-1', { width: 8, signed: true }).dec, '-1');
  const r = ev('0x8000 >> 4', { width: 16, signed: true });
  assert.equal(r.hex, 'F800');
  assert.equal(r.dec, '-2048');
  assert.equal(ev('0x8000 >>> 4', { width: 16 }).hex, '0800');
});

test('移位与位运算', function () {
  assert.equal(ev('1 << 12', { width: 16 }).hex, '1000');
  assert.equal(ev('~0x0F & 0xFFFF', { width: 16 }).hex, 'FFF0');
  assert.equal(ev('0xF0 | 0x0F & 0x33', { width: 16 }).hex, '00F3');
  assert.equal(ev('0xDEAD_BEEF & 0xFF', { width: 32 }).hex, '0000_00EF');
});

test('Verilog 字面量', function () {
  const r = ev("32'hDEAD_BEEF & 32'hFFFF_0000", { width: 32 });
  assert.equal(r.hex, 'DEAD_0000');
  assert.equal(r.verilog, "32'hDEAD0000");
  assert.equal(ev("'hFF", { width: 32 }).hex, '0000_00FF');
  assert.equal(ev("8'b1010_0101", { width: 8 }).bin, '1010_0101');
});

test('有符号除法/取模按 C 语义截断', function () {
  assert.equal(ev('-7 / 2', { width: 8, signed: true }).dec, '-3');
  assert.equal(ev('7 / -2', { width: 8, signed: true }).dec, '-3');
  assert.equal(ev('-7 % 2', { width: 8, signed: true }).dec, '-1');
});

test('64 位大数', function () {
  const r = ev('0xFFFFFFFFFFFFFFFF', { width: 64, signed: true });
  assert.equal(r.dec, '-1');
  assert.equal(r.hex, 'FFFF_FFFF_FFFF_FFFF');
  assert.equal(ev('1 << 63', { width: 64 }).hex, '8000_0000_0000_0000');
});

test('错误处理', function () {
  throws('1 / 0', { width: 32 }, /除以零/);
  throws("32'h1x", { width: 32 }, /x\/z/);
  throws('1 +', { width: 32 }, /表达式不完整|需要数字/);
  throws('0xZZ', { width: 32 }, /无法识别/);
  throws('(1 + 2', { width: 32 }, /右括号/);
});

test('位网格从 MSB 到 LSB', function () {
  const r = ev('0x80000001', { width: 32 });
  assert.equal(r.bits.length, 32);
  assert.equal(r.bits[0].index, 31);
  assert.equal(r.bits[0].value, 1);
  assert.equal(r.bits[31].index, 0);
  assert.equal(r.bits[31].value, 1);
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
