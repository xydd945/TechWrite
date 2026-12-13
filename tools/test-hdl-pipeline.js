#!/usr/bin/env node
/* HDL 真管道回归（v1.40.0）
 *
 * 面板测试（tools/test-hdl-panel.js）把 Worker 打了桩，能证明「协议对」，但证明不了
 * 「vendor 里那 83MB 真的能综合」。这个文件补上后半句：直接用 ui/vendor/hdl/ 里的
 * yosys wasm 与 yosys2digitaljs，跑 worker 用的同一份配方（hdl-synth.script.js），
 * 断言真的产出 DigitalJS 网表、真的能把语法错翻译成人话。
 *
 * 它同时是这三个 vendor 文件的完整性检查：截断的 wasm / 漏拷的 resource tar /
 * 导出名被改过的转换器，都会在这里炸出来，而不是等用户在面板里点「综合」。
 *
 * 用法：node tools/test-hdl-pipeline.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const VENDOR = path.join(ROOT, 'ui', 'vendor', 'hdl');
const imp = (rel) => import(pathToFileURL(path.join(VENDOR, rel)).href);
const impJs = (rel) => import(pathToFileURL(path.join(ROOT, 'ui', 'js', rel)).href);

const BLINKER = [
  'module blinker(input clk, input rst, output reg [3:0] cnt);',
  '  always @(posedge clk)',
  "    if (rst) cnt <= 4'd0;",
  "    else     cnt <= cnt + 4'd1;",
  'endmodule',
  ''
].join('\n');

/* 4 位 ALU：既有 LUT 组合逻辑（case/加法），又有进位链和寄存器，用来验 Xilinx 器件映射。 */
const ALU4 = [
  'module alu4(input clk, input rst, input [3:0] a, input [3:0] b, input [1:0] op, output reg [4:0] y);',
  '  always @(posedge clk) begin',
  "    if (rst) y <= 5'd0;",
  '    else case (op)',
  "      2'd0: y <= a + b;",
  "      2'd1: y <= a - b;",
  "      2'd2: y <= a & b;",
  '      default: y <= {a[0], b};',
  '    endcase',
  '  end',
  'endmodule',
  ''
].join('\n');

const BROKEN = [
  'module broken(input a, output b);',
  '  assign b = a +;',
  'endmodule',
  ''
].join('\n');

let passed = 0;
let failed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed += 1; console.log('  ok   ' + name); })
    .catch((err) => {
      failed += 1;
      console.error('  FAIL ' + name);
      console.error('       ' + (err && err.message ? err.message : String(err)));
    });
}

/* 跑一条综合，返回 {files, log, netlist, stats}；失败信息原样带回，供断言。 */
async function synth(source, opts) {
  const { runYosys } = await imp('yosys/bundle.js');
  const recipe = await imp('yosys2digitaljs.js');
  const script = await impJs('hdl-synth.script.js');
  const top = (opts && opts.top) || '';
  const device = (opts && opts.device) || 'generic';
  const files = await runYosys(
    ['-q', '-p', 'tee -o synth.log script run.ys'],
    { 'top.v': source, 'run.ys': script.buildScript(top, ['top.v'], { device: device }) }
  );
  const log = script.stripAnsi(files['synth.log'] || '');
  const json = JSON.parse(String(files['out.json']));
  const types = {};
  Object.keys(json.modules || {}).forEach(function (mn) {
    Object.keys(json.modules[mn].cells || {}).forEach(function (cn) {
      const t = json.modules[mn].cells[cn].type;
      types[t] = (types[t] || 0) + 1;
    });
  });
  const netlist = recipe.yosys2digitaljs(json);
  return { files, log, types: types, netlist, stats: script.summarize(netlist), modules: Object.keys(json.modules || {}) };
}

(async function main() {
  await test('vendor 目录齐整：bundle.js / wasm / resources / 转换器都在', function () {
    const need = {
      'yosys/bundle.js': 1e5,
      'yosys/yosys.core.wasm': 1e7,
      'yosys/yosys-resources.0.tar': 1e6,
      'yosys2digitaljs.js': 5e4,
      'package.json': 40
    };
    Object.keys(need).forEach(function (rel) {
      const s = fs.statSync(path.join(VENDOR, rel));
      assert.ok(s.size > need[rel], rel + ' 只有 ' + s.size + ' 字节，像是没复制全');
    });
  });

  await test('yosys wasm 能起来，version() 报得出版本号', async function () {
    const bundle = await imp('yosys/bundle.js');
    assert.strictEqual(typeof bundle.runYosys, 'function', 'bundle 没导出 runYosys');
    assert.strictEqual(typeof bundle.version, 'string', 'bundle 没导出 version 字符串');
    assert.ok(/^0\.\d+/.test(bundle.version), '版本号不像 yosys：' + bundle.version);
  });

  await test('配方：自动选顶层时 12 步齐全，指定顶层时换成 hierarchy -top', async function () {
    const script = await impJs('hdl-synth.script.js');
    const auto = script.buildScript('').split('\n');
    assert.strictEqual(auto.length, 12, '步骤数不是 12：' + auto.length);
    assert.strictEqual(auto[0], 'read_verilog -sv -I. top.v', '单文件调用也要带当前目录的 -I');
    assert.strictEqual(auto[1], 'hierarchy -auto-top');
    assert.strictEqual(auto[auto.length - 2], 'clean -purge', 'write_json 之前要先 clean');
    assert.strictEqual(auto[auto.length - 1], 'write_json out.json');
    assert.ok(auto.indexOf('techmap') > -1 && auto.indexOf('fsm -nomap') > -1, '缺关键 pass');
    assert.strictEqual(script.buildScript('blinker').split('\n')[1], 'hierarchy -top blinker');
  });

  await test('Xilinx 目标：配方里是 synth_xilinx，产出 LUT6/FDRE/CARRY4 这些真器件', async function () {
    const script = await impJs('hdl-synth.script.js');
    const ys = script.buildScript('alu4', ['alu4.v'], { device: 'xc7' });
    assert.ok(ys.indexOf('synth_xilinx -family xc7') > -1, '配方里没有 synth_xilinx：' + ys);
    assert.ok(ys.indexOf('-noiopad') > -1 && ys.indexOf('-noclkbuf') > -1, '缺 -noiopad/-noclkbuf，图上会多出 IBUF/OBUF/BUFG');
    assert.ok(ys.indexOf('write_json -selected out.json') > -1, '必须用 -selected，否则库模块里的 process 会把 JSON 后端打挂');
    assert.strictEqual(ys.indexOf('techmap'), -1, 'Xilinx 目标不该再走通用 techmap');

    const out = await synth(ALU4, { device: 'xc7' });
    const lut = Object.keys(out.types).filter((t) => /^LUT[1-9]$/.test(t));
    assert.ok(lut.length > 0, '没有产出任何 LUT：' + JSON.stringify(out.types));
    assert.ok((out.types.CARRY4 || 0) > 0, '没有 CARRY4：' + JSON.stringify(out.types));
    assert.ok((out.types.FDRE || 0) > 0, '没有 FDRE：' + JSON.stringify(out.types));
    assert.strictEqual(out.modules.length, 1, 'write_json -selected 应只写顶层模块：' + out.modules.join(','));
  });

  await test('Xilinx 器件能被转换：LUT6 变查找表、FDRE 变 Dff、CARRY4 展开成 mux/xor', async function () {
    const out = await synth(ALU4, { device: 'xc7' });
    const devs = Object.keys(out.netlist.devices || {}).map((k) => out.netlist.devices[k]);
    const byType = {};
    devs.forEach((d) => { byType[d.type] = (byType[d.type] || 0) + 1; });
    assert.ok(byType.Memory > 0, 'LUT 没有变成查找表（Memory）：' + JSON.stringify(byType));
    assert.ok(byType.Dff > 0, 'FDRE 没有变成 Dff：' + JSON.stringify(byType));
    assert.ok(byType.Mux > 0 && byType.Xor > 0, 'CARRY4 没有展开成 mux/xor：' + JSON.stringify(byType));
    assert.strictEqual(byType.Subcircuit, undefined, '还有没映射的器件（Subcircuit 兜底）');
    assert.ok(out.stats.connectors > 0, '转换后一根连线都没有');
  });

  await test('cleanLabels：导线与器件上的 $auto$ 名字都抹掉，用户信号名原样留下', async function () {
    const script = await impJs('hdl-synth.script.js');
    const net = {
      connectors: [
        { name: 'clk', from: { id: 'd0', port: 'out' }, to: { id: 'd1', port: 'clk' } },
        { name: '$auto$ff.cc:337:slice$75' },
        { name: '\\state[2]' }
      ],
      devices: {
        d0: { type: 'Input', label: 'clk' },
        d1: { type: 'Dff', label: '$auto$ff.cc:337:slice$76' },
        d2: { type: 'Output', label: 'cnt', net: { out: { name: '$auto$simplemap.cc:106:simplemap_bitop$83' } } }
      }
    };
    const out = script.cleanLabels(net);
    assert.strictEqual(out.netlist.connectors[0].name, 'clk', '用户导线名被改了');
    assert.strictEqual(out.netlist.connectors[1].name, '', '$auto$ 导线名没被抹掉');
    assert.strictEqual(out.netlist.connectors[2].name, 'state[2]', '转义标识符没去掉反斜杠');
    assert.strictEqual(out.netlist.devices.d1.label, '', '$auto$ 器件名没被抹掉');
    assert.strictEqual(out.netlist.devices.d1.hide_label, true, '抹掉名字后要顺手藏标签');
    assert.strictEqual(out.netlist.devices.d2.label, 'cnt', '用户器件名被改了');
    assert.strictEqual(out.netlist.devices.d2.net.out.name, '', '端口表里的 $auto$ 名字没被抹掉');
    assert.strictEqual(out.hidden, 3, 'hidden 计数不对：' + out.hidden);
    assert.strictEqual(out.renamed, 1, 'renamed 计数不对：' + out.renamed);
  });

  await test('prepareNetlist 清真网表的 $auto$ 标签：导线与器件都不留，用户信号名还在', async function () {
    const out = await synth(BLINKER);
    const script = await impJs('hdl-synth.script.js');
    const prepared = script.prepareNetlist(out.netlist);
    const n = prepared.netlist;
    let autoLeft = 0;
    let userLabels = 0;
    n.connectors.forEach(function (c) {
      if (typeof c.name !== 'string' || !c.name) return;
      if (c.name.charAt(0) === '$') autoLeft += 1;
      if (c.name === 'clk') userLabels += 1;
    });
    Object.keys(n.devices).forEach(function (k) {
      const d = n.devices[k] || {};
      if (typeof d.label === 'string' && d.label.charAt(0) === '$') autoLeft += 1;
      if (d.label === 'clk' || d.label === 'cnt' || d.label === 'rst') userLabels += 1;
    });
    assert.strictEqual(autoLeft, 0, '清完还剩 ' + autoLeft + ' 个 $auto$ 标签');
    assert.ok(prepared.hidden > 0, 'blinker 本来就有自动生成的名字，hidden 却是 0');
    assert.ok(userLabels > 0, '用户写的 clk / cnt 标签被一起抹掉了');
    assert.strictEqual(prepared.stats.devices, out.stats.devices, '统计与网表不自洽');
    assert.strictEqual(prepared.stats.connectors, out.stats.connectors);
    assert.strictEqual(script.prepareNetlist(n).hidden, 0, '清过的网表不该再动它');
  });

  await test('blinker 真综合：出网表、有 Dff、统计与 netlist 自洽', async function () {
    const out = await synth(BLINKER);
    assert.ok(out.modules.indexOf('blinker') >= 0, '综合结果里没有 blinker：' + out.modules.join(','));
    const n = out.netlist;
    assert.ok(n && n.devices && n.connectors, '转换器没给网表');
    assert.ok(Object.keys(n.devices).length >= 8, '器件太少，可能被优化掉了：' + Object.keys(n.devices).length);
    assert.ok(n.connectors.length >= 8, '连线太少：' + n.connectors.length);
    const types = out.stats.types;
    assert.ok(types.Dff >= 4, '没有 D 触发器：' + JSON.stringify(types));
    assert.strictEqual(out.stats.devices, Object.keys(n.devices).length, 'summarize 的器件数与网表不一致');
    assert.strictEqual(out.stats.connectors, n.connectors.length, 'summarize 的连线数与网表不一致');
    assert.ok(out.log.length > 20, 'synth.log 是空的，日志没抓住');
  });

  await test('顶层模块可指定：hierarchy -top blinker 也能出同一张图', async function () {
    const out = await synth(BLINKER, { top: 'blinker' });
    assert.ok(out.modules.indexOf('blinker') >= 0);
    assert.ok(out.stats.devices >= 8, '指定顶层后器件数异常：' + out.stats.devices);
  });

  await test('语法错：runYosys 抛错，日志里能挑出 ERROR 那一行', async function () {
    const script = await impJs('hdl-synth.script.js');
    let caught = null;
    try {
      await synth(BROKEN);
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, '坏代码居然综合成功了');
    const log = script.stripAnsi((caught.files && caught.files['synth.log']) || '');
    assert.ok(log.length > 0, '失败时没留下 synth.log');
    const msg = script.pickMessage(log);
    assert.ok(/ERROR:/.test(msg), 'pickMessage 没挑出 ERROR 行：' + JSON.stringify(msg));
    assert.ok(msg.indexOf('\u001b') < 0, 'stripAnsi 没生效');
  });

  /* real 消解：先把「Yosys 必失败」这条钉住，再证明预处理之后能出网表。
     两条都要，否则哪天 Yosys 支持了 real'()，这条用例会悄悄变成空转。 */
  await test('real 消解：$ceil(real 参数) / real\'() / real 变量 —— 原样失败，预处理后出网表', async function () {
    const pre = await impJs('hdl-preprocess.js');
    const RAW = [
      'module realtop #(parameter real CLK_HZ = 50e6, parameter real BAUD = 115200.0)',
      '  (input clk, input rst, output reg [7:0] data);',
      '  localparam integer DIV = $ceil(CLK_HZ / BAUD);',
      '  real acc;',
      '  always @(posedge clk) begin',
      '    if (rst) acc <= 0.0;',
      "    else acc <= real'(DIV);",
      '  end',
      "  always @(posedge clk) data <= int'(acc[7:0]);",
      'endmodule',
      ''
    ].join('\n');

    let rawErr = null;
    try { await synth(RAW); } catch (e) { rawErr = e; }
    assert.ok(rawErr, '未预处理的源码居然综合成功了 —— 这条用例失去意义');

    const r = pre.preprocessSource(RAW);
    assert.ok(r.changed, '预处理器没动这段源码');
    assert.ok(r.notes.length >= 2, 'notes 太少：' + JSON.stringify(r.notes));

    const out = await synth(r.text);
    assert.ok(out.modules.indexOf('realtop') >= 0, '预处理后仍没有 realtop：' + out.modules.join(','));
    assert.ok(out.stats.devices > 0, '预处理后网表是空的');
  });

  /* 门级单比特触发器：techmap 会把 $dff 压成 $_DFF_P_，上游转换器不认识这种类型，
     会直接抛 "Invalid cell type"。vendor 里打了补丁做归一，这里钉住它。 */
  await test('单比特寄存器（techmap 后是 $_DFF_P_）也能出网表，不抛 Invalid cell type', async function () {
    const SRC = [
      'module one(input clk, input rst, input d, output reg q);',
      '  always @(posedge clk) q <= rst ? 1\'b0 : d;',
      'endmodule',
      ''
    ].join('\n');
    const out = await synth(SRC);
    assert.ok(out.modules.indexOf('one') >= 0, '没有 one 模块');
    assert.ok(out.stats.types.Dff >= 1, '没有 D 触发器：' + JSON.stringify(out.stats.types));
  });

  /* FPGA 工程的顶层几乎都有 IBUF/OBUF/BUFG/ODDR 这些 wrapper。它们不该把整张图挡住：
     buffer 并成导线、双沿寄存器按数据直连画，剩下真正画不出来的原语才报错（并带上器件名）。 */
  const WRAPPED = [
    'module wrapped(input clk, input d, output q);',
    '  wire clk_b, q_o;',
    '  BUFG u_bufg(.I(clk), .O(clk_b));',
    '  IBUF u_ib(.I(d), .O(q_o));',
    '  OBUF u_ob(.I(q_o), .O(q));',
    'endmodule',
    ''
  ].join('\n');
  const DDR_SRC = [
    'module ddr(input clk, input d, output q);',
    '  ODDR #(.DDR_CLK_EDGE("SAME_EDGE"), .INIT(1\'b0), .SRTYPE("SYNC")) u_oddr(',
    '    .Q(q), .C(clk), .CE(1\'b1), .D1(d), .D2(d), .R(1\'b0), .S(1\'b0));',
    'endmodule',
    ''
  ].join('\n');
  const SRL_SRC = [
    'module srl(input clk, input ce, input d, output q);',
    '  SRL16E #(.INIT(16\'h0000)) u_srl(',
    '    .Q(q), .A0(1\'b0), .A1(1\'b1), .A2(1\'b0), .A3(1\'b0), .CE(ce), .CLK(clk), .D(d));',
    'endmodule',
    ''
  ].join('\n');

  await test('XC7：BUFG/IBUF/OBUF 当导线，整图照样出（不报「不支持 Xilinx 器件」）', async function () {
    const out = await synth(WRAPPED, { device: 'xc7' });
    assert.ok(out.types.IBUF === 1 && out.types.OBUF === 1, '夹具本身没进 Xilinx 模式：' + JSON.stringify(out.types));
    const devs = out.netlist.devices || {};
    const types = Object.keys(devs).map(function (k) { return devs[k].type; });
    assert.ok(types.indexOf('Input') >= 0 && types.indexOf('Output') >= 0, '缓冲器并线后连输入输出都没了：' + JSON.stringify(types));
    assert.strictEqual(types.filter((t) => /BUF|IBUF|OBUF/.test(t)).length, 0, '缓冲器不该留在图里：' + JSON.stringify(types));
    /* 并线得真的接上：只剩端口三个器件，而且 q 与 d 之间有连线。
       只删器件不改网的话（漏了 remap），图上就是两个断开的方块 —— 连线数为 0。 */
    assert.strictEqual(Object.keys(devs).length, 3, '并线后器件数不对：' + JSON.stringify(types));
    assert.ok((out.netlist.connectors || []).length >= 1, 'IBUF→OBUF 没接上，图里没有连线');
  });

  await test('XC7：ODDR 按数据直连画，说明里留一条「双沿没有建模」', async function () {
    const out = await synth(DDR_SRC, { device: 'xc7' });
    assert.ok(out.types.ODDR === 1, '夹具没进 Xilinx 模式：' + JSON.stringify(out.types));
    const notes = (out.netlist && out.netlist.notes) || [];
    assert.ok(notes.join('').indexOf('ODDR') >= 0, '没有留下 ODDR 的说明：' + JSON.stringify(notes));
    const types = Object.keys(out.netlist.devices || {}).map(function (k) { return out.netlist.devices[k].type; });
    assert.strictEqual(types.filter((t) => /ODDR/.test(t)).length, 0, 'ODDR 不该留在图里：' + JSON.stringify(types));
  });

  await test('XC7：真画不出来的原语仍然报错，但必须点名到器件', async function () {
    let err = null;
    try {
      await synth(SRL_SRC, { device: 'xc7' });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'SRL16E 应该报错，结果没报');
    assert.ok(String(err.message).indexOf('SRL16E') >= 0, '错误里没点名器件：' + err.message);
    assert.ok(err.xilinxUnsupported && err.xilinxUnsupported.SRL16E === 1, 'xilinxUnsupported 没带上计数：' + JSON.stringify(err.xilinxUnsupported));
  });

  /* 门级原语（unisim 的 INV/AND2/NAND2/XNOR2）也要能画：它们是普通逻辑门，
     不该进黑名单。带反相的（NAND/NOR/XNOR）用两级单元拼出来。 */
  const INV_SRC = [
    'module invg(input a, output y);',
    '  INV u_inv(.I(a), .O(y));',
    'endmodule',
    ''
  ].join('\n');
  const GATE_SRC = [
    'module gateg(input a, input b, output y, output z, output w);',
    '  INV   u1(.I(a), .O(y));',
    '  NAND2 u2(.I0(a), .I1(b), .O(z));',
    '  XNOR2 u3(.I0(a), .I1(b), .O(w));',
    'endmodule',
    ''
  ].join('\n');

  await test('XC7：INV 画成 Not（不再报「暂不支持 INV」）', async function () {
    const out = await synth(INV_SRC, { device: 'xc7' });
    assert.ok(out.types.INV === 1, '夹具没进 Xilinx 模式：' + JSON.stringify(out.types));
    const types = Object.keys(out.netlist.devices || {}).map(function (k) { return out.netlist.devices[k].type; });
    assert.strictEqual(types.filter((t) => /INV/.test(t)).length, 0, 'INV 不该留在图里：' + JSON.stringify(types));
    assert.strictEqual(types.filter((t) => t === 'Not').length, 1, '没有画出 Not：' + JSON.stringify(types));
  });

  /* NAND2/XNOR2 不在 Xilinx 的 xc7 库里（synth_xilinx 直接报 not part of the design），
     所以这一条走通用目标：它们以黑盒单元留在网表里，转换器照样要把它们画成门。 */
  await test('通用：NAND2/XNOR2 画成 And+Not / Xor+Not', async function () {
    const out = await synth(GATE_SRC, { device: 'generic' });
    assert.ok(out.types.NAND2 === 1 && out.types.XNOR2 === 1, '夹具没留下门原语：' + JSON.stringify(out.types));
    const types = Object.keys(out.netlist.devices || {}).map(function (k) { return out.netlist.devices[k].type; });
    assert.strictEqual(types.filter((t) => /NAND|XNOR/.test(t)).length, 0, '原语不该留在图里：' + JSON.stringify(types));
    assert.strictEqual(types.filter((t) => t === 'And').length, 1, 'NAND2 没画成 And：' + JSON.stringify(types));
    assert.strictEqual(types.filter((t) => t === 'Xor').length, 1, 'XNOR2 没画成 Xor：' + JSON.stringify(types));
    assert.strictEqual(types.filter((t) => t === 'Not').length, 3, '三处反相（INV/NAND/XNOR）应该有三只 Not：' + JSON.stringify(types));
  });

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
}());
