#!/usr/bin/env node
/* regmap → UVM RAL 子集导出回归（v1.27.0 D.1）。
   用法：
     npm install --no-save jsdom   （或在 .tools 下安装后设 NODE_PATH）
     node tools/test-uvm-ral.js

   断言跑的是真实模块 ui/js/regmap.js（jsdom 载入 ui/js/core.js + ui/js/regmap.js，
   做法同 tools/test-regmap-range.js），不重写生成逻辑：
     - 真实文档 docs/example/寄存器体系测试.md 的 3 个 ~~~regmap 块；
     - 三个计数（组 / 寄存器 / 非保留位域）由本脚本**独立解析同一份 JSON** 得出后比对，
       不写死魔数；同时核对 §B.4 记录的 3 / 5 / 23 / 72 / 13 / 59；
     - 定点、保留段、未知 access、NOTE 边界（严格 > 64）、两次生成逐字节相同。

   计数一律用完整 token（uvm_reg 是 uvm_reg_block 的子串，不得用裸子串计数）。 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const exampleDoc = fs.readFileSync(path.join(root, 'docs/example/寄存器体系测试.md'), 'utf8');

/* ---------------- jsdom 装载真实模块 ---------------- */

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://techwriter.test/doc',
  runScripts: 'outside-only'
});
const window = dom.window;
window.SF = {
  $$: function (selector, scope) {
    return Array.prototype.slice.call((scope || window.document).querySelectorAll(selector));
  }
};
window.eval(fs.readFileSync(path.join(root, 'ui/js/core.js'), 'utf8'));
window.eval(fs.readFileSync(path.join(root, 'ui/js/regmap.js'), 'utf8'));
window.SF.toast = function (message) { (window.__toasts = window.__toasts || []).push(String(message)); };
const reg = window.SF.regmap;
assert.ok(reg && typeof reg.toCode === 'function', 'ui/js/regmap.js 未导出 toCode');
assert.ok(typeof reg.toUvmRal === 'function', 'ui/js/regmap.js 未导出 toUvmRal（D.1 定义缺失）');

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

/* ---------------- 独立基准：直接解析 ~~~regmap JSON ---------------- */

const blocks = [];
const fenceRe = /^~~~regmap[^\n]*\n([\s\S]*?)^~~~\s*$/gm;
let fence;
while ((fence = fenceRe.exec(exampleDoc))) blocks.push(JSON.parse(fence[1]));

const baseline = { groups: 0, tables: 0, registers: 0, fields: 0, reserved: 0 };
blocks.forEach(function (block) {
  baseline.groups += 1;
  const tables = Array.isArray(block.tables) ? block.tables : [block];
  tables.forEach(function (table) {
    const list = Array.isArray(table.registers) ? table.registers : [];
    if (list.length) baseline.tables += 1;
    list.forEach(function (register) {
      baseline.registers += 1;
      (Array.isArray(register.fields) ? register.fields : []).forEach(function (field) {
        if (/^RSVD/i.test(String(field && field.name || ''))) baseline.reserved += 1;
        else baseline.fields += 1;
      });
    });
  });
});

/* ---------------- 生成产物 ---------------- */

const groups = reg.load(exampleDoc);
assert.ok(Array.isArray(groups) && groups.length === 3, 'SF.regmap.load 应解析出 3 组，实际 ' + (groups && groups.length));
const out = reg.toUvmRal(groups);
assert.ok(typeof out === 'string' && out.length > 0, 'toUvmRal 未返回字符串');

/* 某个寄存器「从建 reg 到下一个 reg」的片段，用于定点断言。 */
function registerSection(text, regName) {
  const marker = '= uvm_reg::type_id::create("' + regName + '");';
  const at = text.indexOf(marker);
  assert.ok(at >= 0, '产物里找不到寄存器 ' + regName);
  const from = text.lastIndexOf('\n', at) + 1;
  const next = text.indexOf('uvm_reg::type_id::create("', at + marker.length);
  return text.slice(from, next < 0 ? text.length : text.lastIndexOf('\n', next) + 1);
}
/* 片段里的「字段建 + 配置」配对：[{name, width, lsb, access}] */
function fieldsOf(section) {
  const items = [];
  const re = /uvm_reg_field::type_id::create\("([^"]+)"\);\s*\n\s*f\.configure\((\w+), (\d+), (\d+), "([A-Z0-9]+)", 0, ('h[0-9a-f]+|0), 1, 1, 1\);/g;
  let match;
  while ((match = re.exec(section))) {
    items.push({
      name: match[1],
      reg: match[2],
      width: Number(match[3]),
      lsb: Number(match[4]),
      access: match[5],
      reset: match[6]
    });
  }
  return items;
}
function headerOf(text) {
  const end = text.indexOf('package ');
  assert.ok(end > 0, '产物缺少 package 声明');
  return text.slice(0, end);
}
function countOf(text, pattern) {
  return (text.match(pattern) || []).length;
}

/* ---------------- A2：计数（脚本独立解析 JSON 后比对） ---------------- */

test('A2-基准 独立解析 3 个 ~~~regmap 块：3 组 / 5 表 / 23 寄存器 / 59 非保留位域（13 RSVD）', function () {
  assert.strictEqual(blocks.length, 3, '真实文档应有 3 个 ~~~regmap 块');
  assert.strictEqual(baseline.groups, 3);
  assert.strictEqual(baseline.tables, 5, '真实文档应有 5 张寄存器表');
  assert.strictEqual(baseline.registers, 23, '真实文档应有 23 个寄存器');
  assert.strictEqual(baseline.reserved, 13, '真实文档应有 13 个 RSVD 位域');
  assert.strictEqual(baseline.fields, 59, '真实文档应有 59 个非保留位域');
  assert.strictEqual(baseline.fields + baseline.reserved, 72, '位域总数应为 72');
});

test('A2-计数 class … extends uvm_reg_block 声明 == 组数（3）', function () {
  const n = countOf(out, /^\s*class \w+_reg_block extends uvm_reg_block;\s*$/gm);
  assert.strictEqual(n, baseline.groups, '类声明数应等于组数');
  assert.strictEqual(n, 3);
});

test('A2-计数 uvm_reg::type_id::create == 寄存器数（23，不得用裸 uvm_reg 子串）', function () {
  const n = countOf(out, /uvm_reg::type_id::create\("/g);
  assert.strictEqual(n, baseline.registers, 'uvm_reg 实例数应等于寄存器数');
  assert.strictEqual(n, 23);
  /* 反证：裸子串会把 uvm_reg_block 算进来，两个数必须不同（防止将来改成裸计数）。 */
  assert.notStrictEqual(countOf(out, /uvm_reg/g), n, '裸 uvm_reg 子串计数必须与完整 token 计数不同');
});

test('A2-计数 uvm_reg_field::type_id::create == 非保留位域数（59）', function () {
  const n = countOf(out, /uvm_reg_field::type_id::create\("/g);
  assert.strictEqual(n, baseline.fields, '字段实例数应等于非保留位域数');
  assert.strictEqual(n, 59);
});

test('A1-分发 toCode("uvm-ral") 与 toUvmRal 同源；未知 kind 仍返回空串', function () {
  assert.strictEqual(reg.toCode(groups, 'uvm-ral'), reg.toUvmRal(groups));
  assert.strictEqual(reg.toCode(groups, 'not-a-kind'), '');
  const kinds = ['c-struct', 'c-macro', 'v-struct', 'v-macro'];
  kinds.forEach(function (kind) {
    const text = reg.toCode(groups, kind);
    assert.ok(typeof text === 'string' && text.length > 0, kind + ' 既有导出不应被改坏');
    assert.strictEqual(text.indexOf('uvm_reg'), -1, kind + ' 不应含 UVM 内容');
  });
});

/* ---------------- A2：定点字段 ---------------- */

test('A2-定点 CTRL.EN → uvm_reg_field configure(CTRL, 1, 0, "RW", …)', function () {
  const fields = fieldsOf(registerSection(out, 'CTRL'));
  const en = fields.filter(function (f) { return f.name === 'EN'; })[0];
  assert.ok(en, 'CTRL 应有 EN 字段：' + JSON.stringify(fields.map(function (f) { return f.name; })));
  assert.strictEqual(en.reg, 'CTRL');
  assert.strictEqual(en.width, 1);
  assert.strictEqual(en.lsb, 0);
});

test('A2-定点 TIMESTAMP.TS → 宽度 64、lsb 0', function () {
  const fields = fieldsOf(registerSection(out, 'TIMESTAMP'));
  const ts = fields.filter(function (f) { return f.name === 'TS'; })[0];
  assert.ok(ts, 'TIMESTAMP 应有 TS 字段：' + JSON.stringify(fields.map(function (f) { return f.name; })));
  assert.strictEqual(ts.width, 64);
  assert.strictEqual(ts.lsb, 0);
});

test('A2-定点 DMA_DESC 4 个字段 lsb 依次 0 / 32 / 64 / 96，宽度均 32', function () {
  const fields = fieldsOf(registerSection(out, 'DMA_DESC'));
  assert.strictEqual(fields.length, 4, 'DMA_DESC 应有 4 个字段：' + JSON.stringify(fields));
  assert.deepStrictEqual(fields.map(function (f) { return f.lsb; }), [0, 32, 64, 96]);
  assert.deepStrictEqual(fields.map(function (f) { return f.width; }), [32, 32, 32, 32]);
});

test('A2-定点 INT_STAT 的 TX/RX/ERR/OVR access 全为 "W1C"', function () {
  const fields = fieldsOf(registerSection(out, 'INT_STAT'));
  const names = fields.map(function (f) { return f.name; }).sort();
  assert.deepStrictEqual(names, ['ERR', 'OVR', 'RX', 'TX']);
  fields.forEach(function (f) {
    assert.strictEqual(f.access, 'W1C', f.name + ' 的 access 应为 W1C，实际 ' + f.access);
  });
  /* 寄存器级 add_reg 只取 RW/RO/WO 三态：W1C 归 RW。 */
  assert.ok(/default_map\.add_reg\(INT_STAT, 'h0?c, "RW"\);/.test(out), 'INT_STAT 的 add_reg 权限应为 RW');
});

test('A2-定点 TX_FIFO.DATA → "WO"（DATA 是真实字段，不得当保留段）', function () {
  const fields = fieldsOf(registerSection(out, 'TX_FIFO'));
  const data = fields.filter(function (f) { return f.name === 'DATA'; })[0];
  assert.ok(data, 'TX_FIFO 应有 DATA 字段：' + JSON.stringify(fields));
  assert.strictEqual(data.access, 'WO');
  assert.ok(/default_map\.add_reg\(TX_FIFO, 'h10, "WO"\);/.test(out), 'TX_FIFO 的 add_reg 权限应为 WO');
});

/* ---------------- A3：保留段 ---------------- */

test('A3-保留段 不生成任何 "…RSVD…" 的 uvm_reg_field，且保留区间留有注释', function () {
  const rsvdCreates = out.match(/uvm_reg_field::type_id::create\("[^"]*RSVD[^"]*"\)/gi) || [];
  assert.deepStrictEqual(rsvdCreates, [], '保留段不应建 uvm_reg_field');
  assert.ok(/\/\/ reserved: \[/.test(out), '保留段应留一行 // reserved: [high:low] 注释');
  assert.ok(/\/\/ reserved: \[28:21\]/.test(registerSection(out, 'CTRL')), 'CTRL 的保留段应为 [28:21]');
});

test('A3-保留段 TX_FIFO.DATA / RX_FIFO.DATA 两个真实字段都存在', function () {
  ['TX_FIFO', 'RX_FIFO'].forEach(function (regName) {
    const fields = fieldsOf(registerSection(out, regName));
    const names = fields.map(function (f) { return f.name; });
    assert.ok(names.indexOf('DATA') >= 0, regName + ' 应生成 DATA 字段：' + JSON.stringify(names));
  });
});

/* ---------------- A3：未知 access ---------------- */

function uvmFixture(accessValue) {
  const data = {
    id: 'uvm_fixture',
    name: 'UVM 夹具',
    base: '0x8000_0000',
    width: 32,
    tables: [{
      name: '夹具表',
      base: '0x8000_0000',
      registers: [{
        name: 'FOO',
        offset: '0x00',
        width: 8,
        access: 'RW',
        reset: '0x0',
        fields: [
          { bits: '7:4', width: 4, name: 'RSVD', access: 'RO', reset: '0' },
          { bits: '3:0', width: 4, name: 'BAR', access: accessValue, reset: '0x5' }
        ]
      }]
    }]
  };
  return '~~~regmap\n' + JSON.stringify(data, null, 2) + '\n~~~\n';
}

test('A3-未知 access "XYZ" → 该字段按 "RW" 输出且文件头注释含 XYZ', function () {
  const fixtureGroups = reg.load(uvmFixture('XYZ'));
  assert.strictEqual(fixtureGroups.length, 1, '夹具应解析出 1 组');
  const text = reg.toCode(fixtureGroups, 'uvm-ral');
  const header = headerOf(text);
  assert.ok(header.indexOf('XYZ') >= 0, '文件头应记录未识别的原值 XYZ：' + header);
  assert.ok(/access 未识别/.test(header), '文件头应有 access 未识别说明');
  const fields = fieldsOf(registerSection(text, 'FOO'));
  const bar = fields.filter(function (f) { return f.name === 'BAR'; })[0];
  assert.ok(bar, '夹具字段 BAR 应被生成：' + JSON.stringify(fields));
  assert.strictEqual(bar.access, 'RW', '未识别 access 应映射为 RW');
  assert.strictEqual(bar.lsb, 0);
  assert.strictEqual(bar.width, 4);
  assert.strictEqual(bar.reset, "'h5");
  /* 保留段在夹具里同样不建字段。 */
  assert.strictEqual(fields.length, 1, '夹具的 RSVD 段不应建字段');
});

test('A3-未知 access 白名单内的 W1C/WO 等原样大写输出', function () {
  const fixtureGroups = reg.load(uvmFixture('w1c'));
  const fields = fieldsOf(registerSection(reg.toCode(fixtureGroups, 'uvm-ral'), 'FOO'));
  assert.strictEqual(fields[0].access, 'W1C', '小写 w1c 应规范成 W1C');
});

/* ---------------- A3：NOTE 边界（严格 > 64） ---------------- */

test('A3-NOTE DMA_DESC(128) 出 // NOTE: 且含 128', function () {
  const header = headerOf(out);
  const notes = header.split('\n').filter(function (line) { return /\/\/ NOTE:/.test(line); });
  assert.strictEqual(notes.length, 1, '示例文档只应有一条 NOTE：' + JSON.stringify(notes));
  assert.ok(/DMA_DESC/.test(notes[0]), 'NOTE 应点名 DMA_DESC：' + notes[0]);
  assert.ok(/128/.test(notes[0]), 'NOTE 应写出 128：' + notes[0]);
  assert.ok(/UVM_REG_DATA_WIDTH/.test(notes[0]), 'NOTE 应提到 UVM_REG_DATA_WIDTH：' + notes[0]);
});

test('A3-NOTE 恰好 64 位的 TIMESTAMP / RESERVED 不出 NOTE', function () {
  const header = headerOf(out);
  ['TIMESTAMP', 'RESERVED'].forEach(function (regName) {
    const lines = header.split('\n').filter(function (line) {
      return /\/\/ NOTE:/.test(line) && line.indexOf(regName) >= 0;
    });
    assert.deepStrictEqual(lines, [], regName + '（64 位）不应出 NOTE');
  });
  /* 全局也不得出现「宽 64 位」的 NOTE。 */
  assert.strictEqual(/\/\/ NOTE:[^\n]*宽 64 位/.test(out), false, '不得出现 64 位 NOTE');
});

test('A3-NOTE 128 位寄存器字段仍按原始 lsb/width 输出（不截断、不拆分）', function () {
  const fields = fieldsOf(registerSection(out, 'DMA_DESC'));
  assert.deepStrictEqual(fields.map(function (f) { return f.width; }), [32, 32, 32, 32]);
  assert.deepStrictEqual(fields.map(function (f) { return f.lsb; }), [0, 32, 64, 96]);
});

/* ---------------- 结构 / 稳定性 ---------------- */

test('结构 package / import / `include / endpackage 与每组一个 reg_block', function () {
  const head = headerOf(out);
  assert.ok(/^package regmap_ral_pkg;$/m.test(out), '应有 package 声明');
  assert.ok(/^\s{2}import uvm_pkg::\*;$/m.test(out), '应 import uvm_pkg::*');
  assert.ok(/^\s{2}`include "uvm_macros\.svh"$/m.test(out), '应 include uvm_macros.svh');
  assert.ok(/^endpackage$/m.test(out), '应有 endpackage');
  assert.ok(head.indexOf('// Generated by') >= 0, '文件头应有生成说明');
  /* 不出现时间戳 / 随机量（逐字节稳定的前提）。 */
  assert.strictEqual(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(out), false, '产物不得含时间戳');
  const blocks = out.match(/class \w+_reg_block extends uvm_reg_block;/g) || [];
  assert.strictEqual(blocks.length, 3);
  /* default_map 每组建一次。 */
  assert.strictEqual(countOf(out, /create_map\(/g), 3, '每组应有且仅一次 create_map');
});

test('稳定遍历 同一输入连续两次生成逐字节相同', function () {
  const a = reg.toUvmRal(groups);
  const b = reg.toUvmRal(groups);
  assert.strictEqual(a === b, true, '两次生成必须逐字节相同');
  assert.strictEqual(a, out);
});

test('缺 base / 缺 offset 写注释而不猜值', function () {
  const noBase = reg.load('~~~regmap\n' + JSON.stringify({
    name: '无 base 组',
    tables: [{ name: 'T', registers: [{ name: 'A', offset: '0x04', width: 8, fields: [{ bits: '7:0', name: 'V', access: 'RW', reset: '0' }] }] }]
  }, null, 2) + '\n~~~\n');
  const text = reg.toCode(noBase, 'uvm-ral');
  assert.strictEqual(/create_map\(/.test(text), false, 'base 缺失时不应生成 create_map');
  assert.ok(/base 未声明，default_map 需手工补/.test(text), 'base 缺失应写注释');
  assert.ok(/add_reg 待补/.test(text), 'base 缺失时 add_reg 应写成待补注释');
  /* 待补行里应回显真实 offset 0x04 → 'h4，而不是猜一个地址。 */
  assert.ok(/add_reg 待补（default_map 未建立）：A, 'h4, "RW"/.test(text),
    'add_reg 待补行应回显 offset 0x04：' + text.split('\n').filter(function (l) { return /add_reg/.test(l); }).join(' | '));

  const noOffset = reg.load('~~~regmap\n' + JSON.stringify({
    name: '无 offset 组',
    base: '0x9000_0000',
    tables: [{ name: 'T', registers: [{ name: 'B', width: 8, fields: [{ bits: '7:0', name: 'V', access: 'RW', reset: '0' }] }] }]
  }, null, 2) + '\n~~~\n');
  const text2 = reg.toCode(noOffset, 'uvm-ral');
  assert.ok(/\/\/ offset 未声明/.test(text2), 'offset 缺失应写注释');
  assert.strictEqual(/default_map\.add_reg\(B,/.test(text2), false, 'offset 缺失不得猜 add_reg 地址');
});

/* ---------------- 汇总 ---------------- */

console.log('');
console.log('通过 ' + passed + '，失败 ' + failed);
if (failed) {
  process.exitCode = 1;
} else {
  console.log('UVM RAL 回归通过：3 组 / 23 寄存器 / 59 非保留位域，定点 5 项 + 未知 access + 保留段 + NOTE 边界 + 稳定性');
}
