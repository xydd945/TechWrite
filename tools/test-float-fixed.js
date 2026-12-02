#!/usr/bin/env node
/* 浮点位模式 + 定点 Qm.n 纯函数回归。
   用法：node tools/test-float-fixed.js（无需 jsdom） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/decimal-error.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/float-bits.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'ui/js/fixed-point.js'), 'utf8'), sandbox);
const float = sandbox.window.SF.floatBits;
const fixed = sandbox.window.SF.fixedPoint;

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
function enc(v, k) { return float.encode(v, k); }
function dec(b, k) { return float.decodeBits(b, k); }

test('IEEE-754 十进制编码（已知向量）', function () {
  assert.equal(enc('1.5', 'f32').hex, '0x3FC00000');
  assert.equal(enc('0.1', 'f32').hex, '0x3DCCCCCD');
  assert.equal(enc('0.1', 'f64').hex, '0x3FB999999999999A');
  assert.equal(enc('1.5', 'f16').hex, '0x3E00');
  assert.equal(enc('1.5', 'bf16').hex, '0x3FC0');
  assert.equal(enc('3.4028235e38', 'f32').hex, '0x7F7FFFFF');
  assert.equal(enc('3.5e38', 'f32').kind, 'inf');
  assert.equal(enc('1e-45', 'f32').hex, '0x00000001');
});

test('IEEE-754 位模式解码与特殊值', function () {
  assert.equal(dec('0x3FC00000', 'f32').dec, '1.5');
  assert.equal(dec('0x3FB999999999999A', 'f64').dec, '0.1');
  assert.equal(dec('0x00000001', 'f32').kind, 'subnormal');
  assert.equal(dec('0x7F800000', 'f32').kind, 'inf');
  assert.equal(dec('0x7FC00000', 'f32').kind, 'nan');
  assert.equal(dec('0x80000000', 'f32').dec, '-0');
  assert.equal(dec('0x3C00', 'f16').dec, '1');
});

test('浮点字段拆解', function () {
  const r = dec('0x3FC00000', 'f32');
  assert.equal(r.signBit, '0');
  assert.equal(r.expField, 127);
  assert.equal(r.exponent, 0);
  assert.equal(r.fracHex, '400000');
  assert.equal(r.kind, 'normal');
});

test('Q8.8 定点双向换算', function () {
  const cfg = { m: 8, n: 8, signed: true };
  const r = fixed.encode('1.625', cfg, {});
  assert.equal(r.rawHex, '0x01A0');
  assert.equal(r.value, '1.625');
  assert.equal(r.q, 'Q8.8');
  assert.equal(r.resolution, '0.00390625');
  assert.equal(r.min, '-128');
  assert.equal(r.max, '127.99609375');
  assert.equal(fixed.decodeRaw('0xFE60', cfg).value, '-1.625');
  assert.equal(fixed.decodeRaw('0x01A0', cfg).value, '1.625');
});

test('Q0.8 无符号与自定义 Qm.n', function () {
  const r = fixed.encode('0.5', { m: 0, n: 8, signed: false }, {});
  assert.equal(r.rawHex, '0x80');
  assert.equal(r.value, '0.5');
  const q = fixed.encode('1.25', { m: 3, n: 5, signed: false }, {});
  assert.equal(q.totalWidth, 8);
  assert.equal(q.q, 'Q3.5');
  assert.equal(q.rawHex, '0x28');
  assert.equal(q.value, '1.25');
});

test('定点舍入模式', function () {
  const cfg = { m: 2, n: 2, signed: true };
  assert.equal(fixed.encode('0.125', cfg, { rounding: 'trunc' }).rawHex, '0x0');
  assert.equal(fixed.encode('0.125', cfg, { rounding: 'half' }).rawHex, '0x1');
  assert.equal(fixed.encode('0.125', cfg, { rounding: 'even' }).rawHex, '0x0');
});

test('定点溢出：饱和 / 回绕', function () {
  const cfg = { m: 4, n: 4, signed: true };
  const sat = fixed.encode('10', cfg, { overflow: 'saturate' });
  assert.equal(sat.rawHex, '0x7F');
  assert.equal(sat.value, '7.9375');
  assert.ok(sat.note.indexOf('饱和') >= 0);
  const wrap = fixed.encode('10', cfg, { overflow: 'wrap' });
  assert.equal(wrap.rawHex, '0xA0');
  assert.equal(wrap.value, '-6');
});

test('转换误差：十进制 → 浮点 / 定点', function () {
  const f32 = enc('0.1', 'f32');
  assert.equal(f32.errorText, '+1.49012e-9');
  assert.equal(f32.errorUnit, '+0.2 ULP');
  assert.equal(enc('0.1', 'f64').errorText, '+5.55112e-18');
  assert.equal(enc('1.5', 'f32').errorText, '0');
  const q = fixed.encode('0.1', { m: 8, n: 8, signed: true }, { rounding: 'half' });
  assert.equal(q.errorText, '+0.0015625');
  assert.equal(q.errorUnit, '+0.4 LSB');
  assert.equal(fixed.encode('1.625', { m: 8, n: 8, signed: true }, {}).errorText, '0');
  assert.equal(dec('0x3FC00000', 'f32').errorText, undefined);
});

test('非法配置报错', function () {
  assert.throws(function () { fixed.encode('1', { m: 0, n: 8, signed: true }, {}); }, /至少为 1/);
  assert.throws(function () { fixed.encode('1', { m: 8, n: 57, signed: true }, {}); }, /1\.\.64/);
  assert.throws(function () { float.decodeBits('zz', 'f32'); }, /位模式/);
});

console.log('\n通过 ' + passed + '，失败 ' + failed);
if (failed) process.exitCode = 1;
