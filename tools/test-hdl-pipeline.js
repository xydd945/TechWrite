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
  const files = await runYosys(
    ['-q', '-p', 'tee -o synth.log script run.ys'],
    { 'top.v': source, 'run.ys': script.buildScript(top) }
  );
  const log = script.stripAnsi(files['synth.log'] || '');
  const json = JSON.parse(String(files['out.json']));
  const netlist = recipe.yosys2digitaljs(json);
  return { files, log, netlist, stats: script.summarize(netlist), modules: Object.keys(json.modules || {}) };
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
    assert.strictEqual(auto[0], 'read_verilog -sv top.v');
    assert.strictEqual(auto[1], 'hierarchy -auto-top');
    assert.strictEqual(auto[auto.length - 2], 'clean -purge', 'write_json 之前要先 clean');
    assert.strictEqual(auto[auto.length - 1], 'write_json out.json');
    assert.ok(auto.indexOf('techmap') > -1 && auto.indexOf('fsm -nomap') > -1, '缺关键 pass');
    assert.strictEqual(script.buildScript('blinker').split('\n')[1], 'hierarchy -top blinker');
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

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
}());
