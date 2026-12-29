#!/usr/bin/env node
/* HDL IDE 面板回归（v1.40.0 · 本地化版）
 *
 * 面板不再嵌别人的网站：Verilog 写在左栏，Yosys 以 WASM 在 worker 里综合，
 * DigitalJS 把网表画成电路图。所以这里钉的是四类事情：
 *
 *   ① 注册齐全 —— dock 蓝图 / 分组 / 菜单兜底 / 侧栏标题，漏一处就点不出来；
 *   ② 结构 —— 一个面板、两个标签（code/graph）、没有 iframe；vendor 里三个
 *      依赖必须真在盘上，缺一个大文件面板就是死的；
 *   ③ 管道 —— 输入防抖后才综合、worker 回包驱动状态条与出图、失败要露出日志；
 *   ④ 护栏 —— 外部站点只能走 open_url，绝不许再塞回 iframe。
 *
 * 用法：NODE_PATH=<jsdom 所在 node_modules> node tools/test-hdl-panel.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stat = (p) => fs.statSync(path.join(ROOT, p));

const INDEX = read('ui/index.html');
const DOCK_SRC = read('ui/js/dock.js');
const MENUBAR_SRC = read('ui/js/menubar.js');
const APP_SRC = read('ui/js/app.js');
const HDL_SRC = read('ui/js/hdl.js');
const NODEGRAPH_SRC = read('ui/js/nodegraph.js');
const WORKER_SRC = read('ui/js/hdl-synth.worker.js');
const RECIPE_SRC = read('ui/js/hdl-synth.script.js');
const CSS = read('ui/css/app.css')+read('ui/css/wave-deck.css');

const PANEL_HTML = (INDEX.match(/<section id="hdl-panel"[\s\S]*?id="hdl-wave"[\s\S]*?<\/section>/) || [''])[0];
const EXTERNALS = ['https://8bitworkshop.com/', 'https://useotools.com/zh/online-verilog-compiler', 'https://digitaljs.tilk.eu/'];

/* 波形用例共用的最小网表：一个 clk 输入 + 一个 4 位输出，中间过总线壳。
   单独抽出来是因为「波形视窗」那段要自己重建电路，不能指望前一段的现场。 */
const WAVE_NETLIST = {
  devices: {
    i0: { type: 'Input', net: 'clk', bits: 1 },
    o0: { type: 'Output', net: 'cnt', bits: 4 },
    g0: { type: 'BusGroup', groups: [1, 1, 1, 1] },
    d0: { type: 'Dff', bits: 1 },
    d1: { type: 'Dff', bits: 1 },
    d2: { type: 'Dff', bits: 1 },
    d3: { type: 'Dff', bits: 1 }
  },
  connectors: [
    { to: { id: 'o0', port: 'in' }, from: { id: 'g0', port: 'out' } },
    { to: { id: 'g0', port: 'in0' }, from: { id: 'd0', port: 'out' } },
    { to: { id: 'g0', port: 'in1' }, from: { id: 'd1', port: 'out' } },
    { to: { id: 'g0', port: 'in2' }, from: { id: 'd2', port: 'out' } },
    { to: { id: 'g0', port: 'in3' }, from: { id: 'd3', port: 'out' } }
  ],
  subcircuits: {}
};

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

(async function main() {
  /* ------------------------------ 静态 ------------------------------ */
  await test('dock 蓝图：hdl 面板以 hdl-panel 节点注册在 tools 组，可浮动', function () {
    assert.ok(/\{ id: 'hdl', title: '[^']+', node: 'hdl-panel', group: 'tools'/.test(DOCK_SRC), 'dock.js 缺 hdl 面板定义');
    assert.ok(/tools: \{ label: '[^']+', panels: \[[^\]]*'hdl'\]/.test(DOCK_SRC), 'GROUPS.tools 未列入 hdl');
  });

  await test('菜单兜底与侧栏标题包含 hdl', function () {
    assert.ok(!/\[\s*'files'\s*,\s*'文件'\s*\]/.test(MENUBAR_SRC), 'menubar.js 又长出静态面板副本（v1.42.0 起应只读 SF.dock.panelList()）');
    assert.ok(/SF\.dock\.panelList\(\)/.test(MENUBAR_SRC), 'panelItems() 未走 dock 单一事实源');
    assert.ok(/hdl: '[^']+'/.test(APP_SRC), 'app.js SIDE_LABEL 缺 hdl');
  });

  await test('结构：四个独立内容区沿用控制器，不再渲染内部标签栏', function () {
    assert.ok(PANEL_HTML, '缺少 #hdl-panel');
    const tabs = (PANEL_HTML.match(/data-hdl-tab="([^"]+)"/g) || []).map((t) => t.replace(/.*="|"/g, ''));
    assert.deepStrictEqual(tabs,[]);
    for (const id of ['design','graph','project','wave'])assert.ok(PANEL_HTML.includes('hdl-pane-'+id));
    assert.ok(PANEL_HTML.indexOf('<iframe') < 0, '面板里还有 iframe：本地化后不该再内嵌站点');
    ['hdl-proj-files', 'hdl-proj-empty', 'hdl-filelist', 'hdl-paper', 'hdl-status', 'hdl-log', 'hdl-run',
      'hdl-example', 'hdl-top', 'hdl-scene-progress', 'hdl-wave', 'hdl-wave-clear', 'hdl-wave-hint', 'hdl-settings',
      'hdl-set-auto', 'hdl-set-samples']
      .forEach((id) => assert.ok(new RegExp('id="' + id + '"').test(PANEL_HTML), '缺 #' + id));
    /* 编辑框必须真的没了：工程模式里源码只在文件树上 */
    assert.ok(!/id="hdl-code"|<textarea/.test(PANEL_HTML), '面板里还有 Verilog 编辑框');
    assert.ok(/<script src="js\/hdl\.js"><\/script>/.test(INDEX), 'index.html 未引入 js/hdl.js');
  });

  await test('结构：旧的 iframe 面板不留残骸（id 与 CSS 都不许留）', function () {
    ['hdl-sim', 'hdl-graph', 'hdl-loading', 'hdl-useotools', 'hdl-reload'].forEach((id) => {
      assert.ok(INDEX.indexOf('"' + id + '"') < 0, 'index.html 还留着 #' + id);
      assert.ok(HDL_SRC.indexOf("'" + id + "'") < 0, 'hdl.js 还引用 #' + id);
    });
    assert.ok(CSS.indexOf('.hdl-frame') < 0, 'app.css 还留着 .hdl-frame');
    assert.ok(CSS.indexOf('.hdl-spinner') < 0, 'app.css 还留着 .hdl-spinner');
  });

  await test('按钮：图谱面板不挂独立全屏键，由面板最大化替代', function () {
    assert.ok(INDEX.indexOf('btn-kb-fullscreen') < 0, 'index.html 还留着图谱全屏按钮');
    assert.ok(!/toggleKbFullscreen|exitKbFullscreenForAction|btn-kb-fullscreen|requestFullscreen/.test(APP_SRC),
      'app.js 还留着图谱原生全屏逻辑');
    assert.ok(!/:fullscreen/.test(CSS), 'app.css 还留着 :fullscreen 样式');
    assert.ok(!/fullscreenElement|requestFullscreen/.test(NODEGRAPH_SRC), 'nodegraph.js 还按全屏切 DPR');
  });

  await test('vendor：三个依赖真在盘上，且大到不可能是占位文件', function () {
    const need = [
      ['ui/vendor/hdl/yosys/bundle.js', 1e5],
      ['ui/vendor/hdl/yosys/yosys.core.wasm', 1e7],
      ['ui/vendor/hdl/yosys/yosys-resources.0.tar', 1e6],
      ['ui/vendor/hdl/digitaljs/main.js', 1e6],
      ['ui/vendor/hdl/digitaljs/285.main.js', 1e5],
      ['ui/vendor/hdl/yosys2digitaljs.js', 5e4]
    ];
    need.forEach(function (pair) {
      const s = stat(pair[0]);
      assert.ok(s.size > pair[1], pair[0] + ' 只有 ' + s.size + ' 字节，像是没复制全');
    });
  });

  await test('worker：从 vendor 引入 yosys 与转换器，配方单独成模块供 Node 复用', function () {
    assert.ok(/from '\.\.\/vendor\/hdl\/yosys\/bundle\.js'/.test(WORKER_SRC), 'worker 未从 vendor 引入 yosys');
    assert.ok(/from '\.\.\/vendor\/hdl\/yosys2digitaljs\.js'/.test(WORKER_SRC), 'worker 未从 vendor 引入转换器');
    assert.ok(/from '\.\/hdl-synth\.script\.js'/.test(WORKER_SRC), 'worker 未复用 hdl-synth.script.js 的配方');
    ['read_verilog -sv', 'hierarchy', 'proc', 'fsm -nomap', 'memory -nomap', 'techmap', 'write_json out.json']
      .forEach((pass) => assert.ok(RECIPE_SRC.indexOf(pass) >= 0, '配方缺 ' + pass));
    /* 逐文件读入：一个工程多个源文件，不能只读写死的那一个 */
    assert.ok(/files\.map\(/.test(RECIPE_SRC) && /read_verilog -sv' \+ inc \+ ' ' \+ n/.test(RECIPE_SRC), '配方没有逐文件 read_verilog');
    assert.ok(/export function buildScript/.test(RECIPE_SRC), '配方模块没导出 buildScript');
    assert.ok(/hdl-synth\.worker\.js/.test(HDL_SRC), '主线程没起 hdl-synth.worker.js');
  });

  await test('护栏：面板里不留任何外部站点入口（整条链都在本机）', function () {
    assert.strictEqual(/data-hdl-url=/.test(PANEL_HTML), false, '还留着外部工具链接');
    EXTERNALS.forEach(function (host) {
      assert.strictEqual(PANEL_HTML.indexOf(host) < 0, true, '面板里还有 ' + host);
    });
    assert.strictEqual(/openExternal|openUrl/.test(HDL_SRC), false, 'hdl.js 还留着外部跳转的封装');
    assert.strictEqual(/<iframe/i.test(PANEL_HTML), false, '面板里出现了 iframe');
    assert.strictEqual(/hdl-external/.test(PANEL_HTML), false, '还留着「外部工具」按钮');
  });

  /* ------------------------------ 行为 ------------------------------ */
  const app = boot({ dock: false });
  const w = app.window;
  const doc = w.document;
  // The geometric assertions below cover the compact renderer. The
  // workbench renderer is exercised by the content desk and native suites.
  w.localStorage.setItem('sf-hdl-compact-wave','1');

  /* Worker 打桩：拦住 postMessage，记录请求，供测试手动回包 */
  const workers = [],posts=[];
  const currentWorker=()=>workers[workers.length-1];
  // The application starts fetching DigitalJS alongside synthesis. Manually
  // signal the external script's load after the stub circuit is installed.
  const append=doc.head.appendChild.bind(doc.head);
  doc.head.appendChild=node=>{
    if (node.src?.includes('digitaljs/main.js')) node.type='application/x-test-digitaljs';
    return append(node);
  };
  w.Worker = function FakeWorker(url) {
    this.url = url;
    this.posts = posts;
    this.listeners = {};
    workers.push(this);
  };
  w.Worker.prototype.addEventListener = function (type, fn) { this.listeners[type] = fn; };
  w.Worker.prototype.postMessage = function (msg) { this.posts.push(msg); };
  w.Worker.prototype.terminate = function () { this.stopped=true; };
  w.Worker.prototype.reply = function (data) { (this.onmessage||this.listeners.message)?.({data}); };

  const ready = await app.waitFor(() => w.SF && w.SF.hdl && doc.readyState === 'complete', 10000);
  const hdl = w.SF && w.SF.hdl;
  assert.ok(ready && hdl && typeof hdl.init === 'function', 'SF.hdl 未挂载（脚本未加载或 hdl.js 抛错）');
  hdl.init();
  const $ = (id) => doc.getElementById(id);

  await test('电路图显示：重复线名只留一次标签，原网表不改', function () {
    const nl = {
      devices: {},
      connectors: [{ name: 'clk' }, { name: 'clk' }, { name: 'rst' }, { name: '' }, { name: 'clk' }]
    };
    const out = hdl._displayNetlist(nl);
    assert.deepStrictEqual(out.connectors.map((c) => c.name), ['clk', '', 'rst', '', '']);
    assert.deepStrictEqual(nl.connectors.map((c) => c.name), ['clk', 'clk', 'rst', '', 'clk'], '原网表被改了');
    assert.notStrictEqual(out, nl, '应返回浅拷贝');
    assert.notStrictEqual(out.connectors[0], nl.connectors[0], '连线对象应复制');
    assert.strictEqual(hdl._displayNetlist(null), null);
  });

  await test('电路图显示：元件和端口字放大一档，重复调用不二次包裹', function () {
    const mk = (defaults) => {
      function C() {}
      C.prototype.defaults = defaults;
      C.prototype.initialize = function () {};
      return C;
    };
    const sharedSize = { width: 80, height: 30 };
    let gxInit = 0;
    function GX() {}
    GX.prototype.defaults = { size: { width: 60, height: 32 }, attrs: {}, ports: { groups: { in: { attrs: {} }, out: { attrs: {} } } } };
    GX.prototype.initialize = function () { gxInit += 1; };
    let wireInit = 0;
    let labelCall = null;
    function W() {}
    W.prototype.defaults = { attrs: {} };
    W.prototype.initialize = function () { wireInit += 1; };
    W.prototype.has = function (k) { return k === 'netname'; };
    W.prototype.label = function (idx, opts) { labelCall = { idx: idx, opts: opts }; };
    const fake = {
      cells: {
        Gate: mk({
          size: sharedSize,
          attrs: { label: { fontSize: '8pt' }, value: { fontSize: '8pt' } },
          ports: { groups: { in: { attrs: { bits: { fontSize: '7pt' }, iolabel: { fontSize: '8pt' }, port: { r: 7 } } } } }
        }),
        Constant: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        Dff: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        BusSlice: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        BusRegroup: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        Mux: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        GenMux: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        Clock: mk({ size: sharedSize, attrs: {}, ports: { groups: {} } }),
        GateX1: GX,
        Wire: W
      }
    };
    hdl._styleDigitaljs(fake);
    assert.strictEqual(fake.cells.Gate.prototype.defaults.size.width, 96);
    assert.strictEqual(fake.cells.Gate.prototype.defaults.size.height, 34);
    assert.strictEqual(fake.cells.Dff.prototype.defaults.size.width, 112);
    assert.strictEqual(fake.cells.BusSlice.prototype.defaults.size.width, 56);
    assert.strictEqual(sharedSize.width, 80, '共享的原始 size 对象被改了');
    assert.strictEqual(fake.cells.Gate.prototype.defaults.attrs.label.fontSize, '9.5pt');
    assert.strictEqual(fake.cells.Gate.prototype.defaults.ports.groups.in.attrs.bits.fontSize, '8.5pt');
    assert.strictEqual(fake.cells.Gate.prototype.defaults.ports.groups.in.attrs.port.r, 8);
    const inst = Object.create(GX.prototype);
    inst.get = function () { return 4; };
    inst.set = function (k, v) { this.size = v; };
    inst.attr = function (k, v) { this.attrs = this.attrs || {}; this.attrs[k] = v; };
    inst.prop = function (k, v) { this.props = this.props || {}; this.props[k] = v; };
    inst.initialize();
    assert.strictEqual(gxInit, 1);
    assert.strictEqual(inst.size.width, 150, '4 输入门宽度没有按 1.25 倍放大');
    assert.strictEqual(inst.size.height, 80);
    assert.ok(/scale\(2\.5\)/.test(inst.attrs['body/transform']), '门形状没缩放');
    assert.strictEqual(inst.props['ports/groups/in/position/args/dx'], 75);
    assert.strictEqual(inst.props['ports/groups/in/attrs/wire/x2'], -100);
    const wInst = Object.create(W.prototype);
    wInst.initialize();
    assert.strictEqual(wireInit, 1);
    assert.ok(labelCall && labelCall.opts.attrs.label.fontSize === '9pt', '线名标签没放大到 9pt');
    hdl._styleDigitaljs(fake);
    gxInit = 0;
    inst.initialize();
    assert.strictEqual(gxInit, 1, '第二次 style 把 initialize 包了两层');
  });

  await test('init：工程里预置示例文件，状态条「就绪」，运行按钮禁用', function () {
    const seed = hdl.getSources();
    assert.strictEqual(seed.length, 1, '工程初始文件数不对：' + seed.length);
    assert.strictEqual(seed[0].name, 'blinker.v', '预置文件名不对：' + seed[0].name);
    assert.ok(seed[0].text.indexOf('module blinker') >= 0, '预置文件不是示例源码');
    assert.ok($('hdl-proj-files').textContent.indexOf('blinker.v') >= 0, '列表没渲染文件名');
    assert.strictEqual($('hdl-status-text').textContent, '就绪');
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'idle');
    assert.ok($('hdl-run').disabled, '运行按钮一开始就该禁用（没有电路）');
    assert.ok($('hdl-paper').children.length === 0, '还没综合就有图了');
  });

  await test('默认不自动综合：工程里加文件只落盘，不点按钮就不跑 Yosys', async function () {
    assert.strictEqual(hdl.addSource('top.v', 'module top(input a, output b); assign b = ~a; endmodule\n'), true, 'addSource 失败');
    assert.strictEqual(hdl.getSources().length, 2, '加完应该是两个文件');
    assert.strictEqual(workers.length, 0, '一加文件就综合了');
    /* 默认「点了才跑」：连防抖都不该起（面板不可见只是第二道闸） */
    await new Promise((r) => setTimeout(r, 1200));
    assert.strictEqual(workers.length, 0, '默认不该自动综合');
    assert.ok((w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '').indexOf('top.v') >= 0, '工程没落盘');
    assert.strictEqual(hdl.synthNow(true), true, '手动综合被拦下了');
    assert.strictEqual(workers.length, 1, '手动综合没有起 worker');
    assert.strictEqual(currentWorker().url, 'js/hdl-synth.worker.js', 'worker 路径不对：' + currentWorker().url);
    const req0 = currentWorker().posts[0];
    assert.strictEqual(req0.sources.length, 2, '请求里不是一个工程：' + req0.sources.length);
    assert.strictEqual(JSON.stringify(req0.sources.map((s) => s.name)), JSON.stringify(['blinker.v', 'top.v']), '文件名没带进 worker');
    assert.ok(req0.sources[1].text.indexOf('module top') >= 0, '请求里没有源码');
    assert.strictEqual(req0.device, 'generic', '默认综合目标应是 generic，实际：' + req0.device);
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'running');
    assert.strictEqual($('hdl-status-text').textContent, '正在综合 2 个源文件…');
  });

  await test('worker 回包成功：状态条出统计、DigitalJS 懒加载一次、图挂上、运行键可用', async function () {
    const netlist = { devices: { d0: { type: 'Not' } }, connectors: [{ from: {}, to: {} }], subcircuits: {} };
    const req = currentWorker().posts[0];
    currentWorker().reply({
      id: req.id,
      ok: true,
      netlist: netlist,
      modules: ['top'],
      stats: { devices: 14, connectors: 28, subcircuits: 0, types: ['Not'] },
      log: 'yosys ok',
      ms: 1420
    });
    await Promise.resolve();
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'ok');
    assert.strictEqual($('hdl-status-text').textContent, '综合成功');
    const meta = $('hdl-status-meta').textContent;
    assert.ok(meta.indexOf('14 元件') >= 0 && meta.indexOf('28 连线') >= 0, '状态条统计不对：' + meta);
    assert.ok(meta.indexOf('1420 ms') >= 0, '状态条没带耗时：' + meta);
    assert.strictEqual(meta.indexOf('LUT'), -1, '通用目标不该报 LUT 面积：' + meta);

    const injected = doc.head.querySelectorAll('script[src*="digitaljs/main.js"]');
    assert.strictEqual(injected.length, 1, 'DigitalJS 脚本没注入（或注入了多次）：' + injected.length);

    /* jsdom 不会真去取脚本：手动补上全局再触发 load，走真实渲染路径 */
    const papers = [];
    /* DigitalJS 的电平是四态 Vector3vl：toArray() 里 -1 是 0、1 是 1、0 是 x。
       桩必须照这个语义给值，否则测出来的是桩自己的 0/1 习惯，不是真库的行为。 */
    function VL(bits, arr) { this.bits = bits; this._v = arr.slice(); }
    VL.prototype.toArray = function () { return this._v.slice(); };
    VL.fromString = function (s) {
      const m = /^(\d+)'b([01]+)$/.exec(String(s));
      const width = m ? Number(m[1]) : 1;
      const bin = m ? m[2] : '0';
      const out = [];
      for (let i = 0; i < width; i += 1) out.push(bin[width - 1 - i] === '1' ? 1 : -1);
      return new VL(width, out);
    };
    function asVL(v) {
      if (v && typeof v.toArray === 'function') return v;
      /* 'xxxx' 这种字符串表示四态的未知位（真库 Vector3vl 里 x 编成 0）：
         波形必须认得出「长度对但值全未知」是壳，不能当成有效电平。 */
      if (typeof v === 'string') {
        return new VL(v.length, v.split('').map((ch) => (ch === '1' ? 1 : (ch === '0' ? -1 : 0))));
      }
      const arr = Array.isArray(v) ? v : [v];
      return new VL(arr.length, arr.map((b) => (b === 1 || b === true ? 1 : -1)));
    }
    w.digitaljs = {
      Circuit: function Circuit(nl) {
        this.netlist = nl;
        this.running = false;
        this.zoom = 0;
        this.handlers = {};
        this.on = function (ev, cb) { this.handlers[ev] = cb; return this; };
        this.emit = function (ev, arg) { if (this.handlers[ev]) this.handlers[ev](arg); };
        this._graph = {
          /* 真图里每个器件都是一个 cell，但没有电平的壳（Output／BusGroup）
             也会拿得到 cell，只是 outputSignals.out 是空的 —— 桩要照这个来，
             否则测不出「顺着连线找回真值」这条路径。 */
          getCell: function (id) {
            return {
              get: function (key) {
                const raw = (w.__vals || {})[id];
                if (key === 'outputSignals') return { out: raw === undefined ? undefined : asVL(raw) };
                if (key === 'inputSignals') return { in: raw === undefined ? undefined : asVL(raw) };
                if (key === 'bits') return raw === undefined ? undefined : asVL(raw).bits;
                return raw;
              },
              getOutput: function () {
                const raw = (w.__vals || {})[id];
                return raw === undefined ? null : asVL(raw);
              }
            };
          }
        };
        w.__circuit = this;
        /* 面板自己推节拍：每拍调 updateGates 把事件跑完。桩记下推了几次，
           并让 hasPendingEvents 立刻为 false（真引擎推空一次就到底）。 */
        this._engine = {
          hasPendingEvents: true,
          calls: 0,
          updateGatesNext: function () { this.calls += 1; },
          updateGates: function () { this.calls += 1; }
        };
        this.start = function () { this.running = true; };
        this.stop = function () { this.running = false; };
        this.setInput = function (id, vl) {
          w.__setInputs = (w.__setInputs || []).concat([id + '=' + vl.toArray().join(',')]);
        };
        this.shutdown = function () { this.dead = true; };
        /* 真库：circuit 上没有 get/set，zoomLevel 存在 model 上（Backbone）。
           桩如果给 circuit 装上 get，按 circuit.get 取的那份代码就永远测不出错 ——
           真机上滚轮失效正是这里抛的 TypeError。 */
        this.zoom = 0;
        this.model = {
          get: function (k) { return k === 'zoomLevel' ? this._z || 0 : undefined; },
          set: function (k, v) { if (k === 'zoomLevel') this._z = v; }
        };
        this.scaleAndRefreshPaper = function (pp, lvl) {
          this.zoom = lvl;
          if (pp && typeof pp.scale === 'function') pp.scale(Math.pow(1.1, lvl));
        };
        this.hasWarnings = function () { return false; };
        this.displayOn = function (host) {
          const paper = {
            host: host,
            fitted: 0,
            scaled: null,          /* 最近一次 paper.scale(...) 的参数 */
            s: 1,
            on: function (ev, cb) { this.cbs = this.cbs || {}; this.cbs[ev] = cb; },
            fitToContent: function () { this.fitted += 1; this.s = 0.8; },
            /* 真 joint 3.x（`_dbg` 实测）：paper.scale() 读回 {sx, sy}；
               paper.scale(sx, sy) 设**绝对**比例（不是乘！）；paper.translate()
               读回 {tx, ty}，paper.translate(x, y) 定值，直接就是矩阵的 e/f。 */
            scale: function (sx, sy, ox, oy) {
              if (arguments.length === 0) return { sx: this.s, sy: this.s };
              this.s = sx;
              this.scaled = [sx, sy, ox, oy];
            },
            tx: 0, ty: 0, moved: null,
            translate: function (tx, ty) {
              if (arguments.length === 0) return { tx: this.tx, ty: this.ty };
              this.tx = tx; this.ty = ty;
              this.moved = [tx, ty];
            },
            freeze: function () { this.frozen = (this.frozen || 0) + 1; },
            unfreeze: function () { this.frozen = (this.frozen || 0) - 1; },
            model: { getCells: function () { return [1]; }, resetCells: function () {} },
            /* joint 默认让元件跟着鼠标走；我们整张纸都能拖，必须把它关掉，否则按在元件上
               拖的时候元件和画布一起动。桩给 options 就是为了钉住这一条。 */
            options: { interactive: true }
          };
          papers.push(paper);
          w.__paper = paper;          /* 后面的用例直接拿它，不必知道 papers 在哪个作用域 */
          return paper;
        };
      }
    };
    injected[0].dispatchEvent(new w.Event('load'));

    const drew = await app.waitFor(() => papers.length === 1, 3000);
    assert.ok(drew, 'DigitalJS 没拿到网表');
    assert.strictEqual(papers[0].host.parentElement,$('hdl-paper'),'图必须挂到固定宿主内');
    assert.ok(papers[0].host.classList.contains('hdl-canvas'),'画布应该有自己的生命周期');
    assert.strictEqual(w.__lastCircuitNetlist, undefined);
    assert.ok($('hdl-run').disabled === false, '有图之后运行键仍禁用');
    assert.strictEqual($('hdl-run').textContent, '▶ 运行');
    assert.ok($('hdl-fit').disabled === false, '适应窗口键仍禁用');

    /* 适应窗口：容器量不到尺寸时不下手（jsdom 里 clientWidth 恒 0），量到才调 joint 的
       fit API —— joint 3.x 的名字随版本变，这里只认第一个可用的。 */
    const paper = papers[0];
    /* digitaljs 自带 `render:done → fitToContent`：仿真每 10 ms 改一次信号文本就触发一批
       视图更新，等于每拍把视图 fit 回原点 —— 运行中拖不动、缩放也保不住。桩里的
       fitToContent 会记账，这里点一次必须什么都不发生。 */
    assert.strictEqual(paper.fitted, 0, '建图时就自己 fit 了？先看清是谁调的');
    paper.fitToContent({ padding: 30, allowNewOrigin: 'any' });
    assert.strictEqual(paper.fitted, 0, 'digitaljs 的自动 fitToContent 没被摘掉：仿真时会每拍把视图 fit 回去');
    assert.strictEqual(paper.options.interactive.elementMove, false,
      'joint 的元件拖拽没关：按在元件上拖会连元件一起拖走');
    paper.transformToFitContent = function () { this.fitted += 1; };
    paper.dims = null;
    paper.setDimensions = function (w, h) { this.dims = [w, h]; };
    const host = $('hdl-paper');
    assert.strictEqual(hdl.fitView(), false, '容器没有尺寸时不该硬算缩放');
    assert.strictEqual(paper.dims, null, '容器没尺寸时不该去改 paper 尺寸');
    Object.defineProperty(host, 'clientWidth', { configurable: true, value: 640 });
    Object.defineProperty(host, 'clientHeight', { configurable: true, value: 320 });
    assert.strictEqual(hdl.fitView(), true, '有尺寸时没能适应窗口');
    assert.deepStrictEqual(paper.dims, [640, 320], '没把容器尺寸同步给 paper（隐藏时建的是 0×0）');
    assert.strictEqual(paper.fitted, 1, '没调到 joint 的 fit API');
  });

  /* 滚轮缩放：真库把 zoomLevel 存在 circuit.model 上，circuit 上没有 get/set。
     桩照真库给（见 displayOn 上面的 model），因此这条能钉住「别再按 circuit.get 取」。
     另外要钉住锚点：不给锚点时 joint 以 (0,0) 为中心缩放，图会一路往左上角跑。 */
  await test('滚轮缩放：纸面上光标那一点不动，档位随真实比例走', function () {
    const p = w.__paper;
    /* 对齐到 1.0 起算，锚点取 (200,150)、平移 (40,20)：缩放后
       P = (C − T) / s 必须原地不动 —— 只把 ox/oy 传下去是做不到这件事的。 */
    p.s = 1; p.tx = 40; p.ty = 20; p.scaled = null; p.moved = null;
    const px = (200 - 40) / p.s;
    const py = (150 - 20) / p.s;
    assert.strictEqual(hdl.zoom(1, { x: 200, y: 150 }), true, '滚轮放大没生效');
    assert.ok(Math.abs(p.s - 1.1) < 1e-9, '比例不是 1.1 倍：' + p.s);
    assert.ok(Math.abs((200 - p.tx) / p.s - px) < 1e-6, '光标处的横向纸面坐标跑了：' + ((200 - p.tx) / p.s));
    assert.ok(Math.abs((150 - p.ty) / p.s - py) < 1e-6, '光标处的纵向纸面坐标跑了：' + ((150 - p.ty) / p.s));
    assert.ok(Math.abs(w.__circuit.model.get('zoomLevel') - 1) < 1e-9, '档位没记到 model 上');
    /* 缩放走的是 scale+translate，不再 resetCells（reset 会把 translate 改回它自己的值）；
       但也不许把纸面留在冻结状态 */
    assert.ok(!p.frozen, '滚轮缩放后纸面被冻住了：' + p.frozen);

    /* 档位跟着画布真实比例走，而不是 model 里可能过期的那个数 */
    p.s = 0.5;
    hdl.zoom(1, { x: 0, y: 0 });
    assert.ok(Math.abs(p.s - 0.55) < 1e-9, '没有按真实比例乘：' + p.s);

    /* 上下限：连推 40 次不越界，也不抛 */
    for (let i = 0; i < 40; i += 1) hdl.zoom(1, { x: 1, y: 1 });
    assert.ok(p.s <= Math.pow(1.1, 12) + 1e-6, '放大没有夹在 1.1^12：' + p.s);
    for (let i = 0; i < 60; i += 1) hdl.zoom(-1, { x: 1, y: 1 });
    assert.ok(p.s >= Math.pow(1.1, -12) - 1e-6, '缩小没有夹在 1.1^−12：' + p.s);

    /* 适应窗口把 joint 算出的比例折回档位：「+」接着这一档往上，不跳回老比例 */
    p.s = 0.8;
    hdl.fitView();
    assert.ok(Math.abs(w.__circuit.model.get('zoomLevel') - Math.log(0.8) / Math.log(1.1)) < 1e-9,
      '适应窗口后没把比例折回档位：' + w.__circuit.model.get('zoomLevel'));
  });

  /* 平移：鼠标在器件／连线上松手时 joint 会 stopPropagation，document 那份 mouseup
     收不到，旧的手势基准（tx/ty + 起点）就留在 panDrag 里。下一次按在连线上拖动，
     若不清掉，平移会按**上一次**的起点算 —— 视图先跳回老位置再跟着鼠标走。 */
  await test('平移：按在器件上开始的新手势不会带着旧基准把视图跳回去', function () {
    const p = w.__paper;
    p.tx = 40; p.ty = 20; p.moved = null;
    assert.ok(p.cbs && p.cbs['blank:pointerdown'], 'blank:pointerdown 没接上');
    p.cbs['blank:pointerdown']({ clientX: 100, clientY: 100 });
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 150, clientY: 140, buttons: 1 }));
    assert.deepStrictEqual(p.moved, [40 + 50, 20 + 40], '平移没按增量走：' + JSON.stringify(p.moved));

    /* 在连线上松手 → mouseup 收不到（这里干脆不发），旧基准留在原地 */
    const wire = w.document.createElement('div');
    w.document.body.appendChild(wire);
    const keep = p.moved.slice();
    /* 按在连线上（非空白）：捕捉阶段的 mousedown 必须先把旧基准清掉 */
    wire.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 300 }));
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 460, clientY: 420, buttons: 1 }));
    assert.deepStrictEqual(p.moved, keep, '旧基准没清掉：按上一次起点一路平移，视图跳回去了');

    /* 空白处再正常拖一次：从当前位置接上，不回到旧起点 */
    p.cbs['blank:pointerdown']({ clientX: 200, clientY: 200 });
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 230, clientY: 260, buttons: 1 }));
    assert.deepStrictEqual(p.moved, [keep[0] + 30, keep[1] + 60], '正常拖动没能接着当前平移量：' + JSON.stringify(p.moved));

    /* 松手：window 捕捉阶段的 mouseup 一定收得到 */
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
    const done = p.moved.slice();
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 900, clientY: 900, buttons: 1 }));
    assert.deepStrictEqual(p.moved, done, '松手之后仍在跟着鼠标平移');
    assert.strictEqual(w.document.body.style.cursor, '', '松手后光标还停在 grabbing');
    assert.strictEqual(w.document.body.style.userSelect, '', '松手后没把文字选中状态还回去');

    /* 按在连线上（宿主里的非空白元素）也要能拖：原来只有 blank:pointerdown 起手势，
       按在线上拖要么没反应、要么拿着旧基准跳一下。 */
    const hostPaper = $('hdl-paper');
    const wireEl = w.document.createElement('div');
    wireEl.className = 'joint-connector-hit';
    hostPaper.appendChild(wireEl);
    p.tx = 10; p.ty = 10; p.moved = null;
    wireEl.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 500, clientY: 500 }));
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 560, clientY: 540, buttons: 1 }));
    assert.deepStrictEqual(p.moved, [70, 50], '按在连线上拖动没跟着走：' + JSON.stringify(p.moved));
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
  });

  /* 用户 m02958：「只要电路图中有元素变化（颜色、高亮）视图就会恢复。」
     元素一变，joint 走一批视图更新并发 render:done —— 谁在这个事件里动 translate/
     scale，用户刚拖好的视图就没了。这里模拟：先拖到一个位置，再让别人把 translate
     改掉（等价于在元件上点一下触发高亮重绘），render:done 之后必须回到用户那一份。 */
  await test('视图钉住：元素变化触发重绘后，用户看到的缩放/平移不被冲掉', function () {
    const p = w.__paper;
    const hostPaper2 = $('hdl-paper');
    p.tx = 30; p.ty = 12; p.moved = null; p.s = 1.4; p.scaled = null;
    hostPaper2.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200, clientY: 200 }));
    w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 240, clientY: 230, buttons: 1 }));
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
    assert.deepStrictEqual(p.moved, [70, 42], '手动平移没生效：' + JSON.stringify(p.moved));
    assert.ok(p.cbs && p.cbs['render:done'], 'render:done 没接上');
    /* 模拟别人重置了视图（digitaljs 的 resetCells、fitToContent 之类） */
    p.tx = 0; p.ty = 0; p.s = 1;
    p.cbs['render:done']();
    assert.deepStrictEqual(p.moved, [70, 42], '重绘把平移冲掉了：' + JSON.stringify(p.moved));
    assert.strictEqual(p.s, 1.4, '重绘把缩放冲掉了，用户看到的是别人的比例');
  });

  await test('运行/暂停：按钮文案与 is-on 同步', function () {
    assert.strictEqual(hdl.toggleRun(), true, '第一次运行失败');
    assert.strictEqual($('hdl-run').textContent, '⏸ 暂停');
    assert.ok($('hdl-run').classList.contains('is-on'), '运行时没有 is-on');
    assert.strictEqual(hdl.toggleRun(), true, '暂停失败');
    assert.strictEqual($('hdl-run').textContent, '▶ 运行');
  });

  await test('综合并仿真：成功后自动开跑并切到电路图', async function () {
    const before = currentWorker().posts.length;
    assert.strictEqual(hdl.synthNow(true, true), true, '「综合并仿真」没发出请求');
    const req = currentWorker().posts[before];
    currentWorker().reply({
      id: req.id,
      ok: true,
      netlist: {
        devices: {
          i0: { type: 'Input', net: 'clk', bits: 1 },
          o0: { type: 'Output', net: 'cnt', bits: 4 },
          g0: { type: 'BusGroup', groups: [1, 1, 1, 1] },
          d0: { type: 'Dff', bits: 1 },
          d1: { type: 'Dff', bits: 1 },
          d2: { type: 'Dff', bits: 1 },
          d3: { type: 'Dff', bits: 1 }
        },
        /* 真网表里 4 位的 cnt 不是从某个器件直接出来的：中间要过一个总线壳，
           壳自己不hold电平 —— 波形必须顺着连线找回 d0..d3 才算得出值。 */
        connectors: [
          { to: { id: 'o0', port: 'in' }, from: { id: 'g0', port: 'out' } },
          { to: { id: 'g0', port: 'in0' }, from: { id: 'd0', port: 'out' } },
          { to: { id: 'g0', port: 'in1' }, from: { id: 'd1', port: 'out' } },
          { to: { id: 'g0', port: 'in2' }, from: { id: 'd2', port: 'out' } },
          { to: { id: 'g0', port: 'in3' }, from: { id: 'd3', port: 'out' } }
        ],
        subcircuits: {}
      },
      modules: ['blinker'],
      stats: { devices: 2, connectors: 0, types: ['Input', 'Output'] },
      log: '',
      ms: 12
    });
    await Promise.resolve();
    const started = await app.waitFor(() => hdl._state().sim === true, 3000);
    assert.ok(started, '综合成功后没有自动开跑');
    assert.strictEqual(hdl._state().settings.period, 120, '默认每拍间隔不是 120ms');
    assert.strictEqual(hdl._state().tab, 'graph', '综合并仿真后没有切到电路图');
    assert.strictEqual($('hdl-run').textContent, '⏸ 暂停', '运行按钮没跟上');
    assert.strictEqual(hdl._state().wave.signals, 2, '波形没认出两个顶层端口：' + hdl._state().wave.signals);
  });

  await test('波形：每拍采样顶层输入／输出，按位画阶梯线；清空可重来', async function () {
    const circ = w.__circuit;
    assert.ok(circ, '没有电路实例');
    /* 节拍由面板自己推（窗口失焦时浏览器会把 digitaljs 的 setInterval 节流，
       靠引擎的定时器采样会永远读到 x）。先停表，改成手动一拍一拍走。 */
    hdl.stopSim();
    hdl.clearWave();
    assert.strictEqual(typeof hdl.step, 'function', '没有单拍接口');
    w.__vals = { i0: [1], d0: [1], d1: [0], d2: [1], d3: [0] };
    w.__setInputs = [];
    for (let t = 0; t < 21; t += 1) {
      w.__vals = {
        i0: [t % 2],
        d0: [(t >> 0) & 1], d1: [(t >> 1) & 1], d2: [(t >> 2) & 1], d3: [(t >> 3) & 1]
      };
      hdl.step();
    }
    assert.ok(circ._engine.calls >= 21, '每拍没推引擎：' + circ._engine.calls);
    const st = hdl._state().wave;
    assert.strictEqual(st.samples, 21, '采样点数不对：' + st.samples);
    /* 每拍翻一次 clk：21 拍 → 21 次 1/0 交替。走的是 Input 器件的 setInput
       （桩里退化成 Circuit.setInput 记账）。 */
    assert.strictEqual(w.__setInputs.length, 21, '每拍没有翻时钟：' + JSON.stringify(w.__setInputs));
    assert.strictEqual(w.__setInputs[0], 'i0=1', '第一次翻转不是把 clk 拉高：' + w.__setInputs[0]);
    assert.strictEqual(w.__setInputs[1], 'i0=-1', '第二次翻转不是把 clk 拉低：' + w.__setInputs[1]);
    /* jsdom 里的数组是另一个 realm 的，deepStrictEqual 会假失败，按下标比 */
    assert.strictEqual(st.last[0][0], 0, 'clk 的电平没读到（应为第 20 拍的 0）：' + JSON.stringify(st.last[0]));
    /* 第 20 拍：cnt 的 d0..d3 = 0,0,1,0（20 = 0b10100）→ 总线壳要能还原成 [0,0,1,0]。
       壳自己不给电平，读的是它 in0..in3 上那几个触发器。 */
    assert.strictEqual(JSON.stringify(st.last[1]), '[0,0,1,0]',
      '4 位输出没顺着总线壳读回来（应为第 20 拍的 0,0,1,0）：' + JSON.stringify(st.last[1]));
    hdl.show('wave');
    assert.ok($('hdl-pane-wave').classList.contains('hidden') === false, '波形面板没显示');
    assert.ok($('hdl-pane-graph').isConnected&&w.SF.dock.isPanelVisible('hdl'));
    /* 总线壳自己报 xxxx（真库就是这样：电平只落在门／触发器上）——
       必须顺着 in0..in3 找回 dj 的那几位，不能交回四条空线。 */
    hdl.clearWave();
    w.__vals = { i0: [1], g0: 'xxxx', d0: [1], d1: [1], d2: [0], d3: [1] };
    hdl.step();
    assert.strictEqual(JSON.stringify(hdl._state().wave.last[1]), '[1,1,0,1]',
      '壳报 x 时没顺着连线找回真值：' + JSON.stringify(hdl._state().wave.last[1]));
    /* 壳报 x、又找不到驱动源 — 只能老实报未知，不许编一个 0 出来。 */
    w.__vals = { i0: [1], g0: 'xxxx' };
    hdl.step();
    assert.strictEqual(JSON.stringify(hdl._state().wave.last[1]), '[null,null,null,null]',
      '找不到驱动源时不该编造电平：' + JSON.stringify(hdl._state().wave.last[1]));
    hdl.clearWave();
    /* 两行才画得出台阶：一行只有一个点，路径是 "M x y"，看不出阶梯。 */
    w.__vals = { i0: [1], d0: [0], d1: [0], d2: [1], d3: [0] };
    hdl.step();
    w.__vals = { i0: [0], d0: [1], d1: [0], d2: [1], d3: [0] };
    hdl.step();
    const svg = $('hdl-wave').querySelector('svg');
    assert.ok(svg, '波形没画出来');
    /* 1 位 clk + 4 位 cnt → 5 道线 */
    assert.strictEqual(svg.querySelectorAll('path').length, 5,
      '道的数量不对（clk 1 + cnt 4）：' + svg.querySelectorAll('path').length);
    const d = svg.querySelector('path').getAttribute('d');
    assert.ok(/^M[\d.]+ [\d.]+( H[\d.]+ V[\d.]+)+$/.test(d), '不是阶梯线：' + d);
    assert.ok($('hdl-wave-hint').textContent.indexOf('点') >= 0, '提示文案没更新：' + $('hdl-wave-hint').textContent);
    assert.strictEqual(hdl.clearWave(), true);
    assert.strictEqual(hdl._state().wave.samples, 0, '清空后还有采样');
    assert.ok($('hdl-wave').querySelector('.hdl-wave-empty'), '清空后没有空态提示');
    hdl.show('project');
  });

  await test('信号顺序：拖拽重排整组随动，采样列跟着搬，顺序落盘并在重新综合后恢复', async function () {
    /* 采样：clk 走 1/0/1/0…，cnt 走 t 的二进制 —— 每列的值各不相同，
       重排后哪一列跟着谁，一比对就露。 */
    hdl.clearWave();
    for (let t = 0; t < 8; t += 1) {
      w.__vals = {
        i0: [t % 2], d0: [(t >> 0) & 1], d1: [(t >> 1) & 1], d2: [(t >> 2) & 1], d3: [(t >> 3) & 1]
      };
      hdl.step();
    }
    assert.strictEqual(hdl._state().wave.samples, 8, '采样没进来：' + hdl._state().wave.samples);
    /* 数组来自 jsdom 的 realm，deepStrictEqual 会假失败 —— 一律按 JSON 比 */
    const j = (v) => JSON.stringify(v);
    const names0 = hdl._signalNames();
    assert.strictEqual(j(names0), j(['clk', 'cnt']), '初始顺序不对：' + j(names0));
    const cols0 = JSON.parse(JSON.stringify(hdl._waveCols()));
    const first0 = cols0.clk[0];
    const last0 = cols0.cnt[7];

    assert.strictEqual(hdl.moveSignal(0, 1), true, '把 clk 移到 cnt 后面没生效');
    assert.strictEqual(j(hdl._signalNames()), j(['cnt', 'clk']), '顺序没换：' + j(hdl._signalNames()));
    /* 数据得跟着信号走：换完 clk 这一列还是 clk 那串电平 */
    const cols1 = hdl._waveCols();
    assert.strictEqual(j(cols1.clk), j(cols0.clk), 'clk 的电平没跟着信号搬：' + j(cols1.clk));
    assert.strictEqual(j(cols1.cnt), j(cols0.cnt), 'cnt 的电平没跟着信号搬：' + j(cols1.cnt));
    assert.notStrictEqual(cols1.clk[0], cols1.cnt[0], '两列数据被搬到同一个信号上了');
    assert.strictEqual(j(cols1.clk[0]), j(first0), 'clk 首拍变了：' + j(cols1.clk[0]));
    assert.strictEqual(j(cols1.cnt[7]), j(last0), 'cnt 末拍变了：' + j(cols1.cnt[7]));
    /* 顺序落盘 */
    assert.strictEqual(j(hdl._waveOrderStored()), j(['cnt', 'clk']), '顺序没落盘：' + j(hdl._waveOrderStored()));

    /* 越界与原地：夹取，不动返回 false */
    assert.strictEqual(hdl.moveSignal(0, 0), false, '原地拖拽不该算改动');
    assert.strictEqual(hdl.moveSignal(9, 0), false, '越界下标不该算改动');
    assert.strictEqual(hdl.moveSignal(0, 99), true, '拖到末尾之外应夹到末尾');
    assert.strictEqual(j(hdl._signalNames()), j(['clk', 'cnt']), '夹取后顺序不对：' + j(hdl._signalNames()));

    /* 重新综合（新网表）后：顺序按记下的名字恢复，数据清空 */
    hdl.moveSignal(0, 1);                        /* 再换成 cnt, clk */
    hdl.clearWave();
    hdl.stopSim();
    const before = currentWorker().posts.length;
    hdl.synthNow(true, true);
    const req = currentWorker().posts[before];
    currentWorker().reply({
      id: req.id, ok: true,
      netlist: {
        devices: {
          i0: { type: 'Input', net: 'clk', bits: 1 },
          o0: { type: 'Output', net: 'cnt', bits: 4 },
          o1: { type: 'Output', net: 'flag', bits: 1 },   /* 新冒出来的端口：证明回包真生效了 */
          g0: { type: 'BusGroup', groups: [1, 1, 1, 1] },
          d0: { type: 'Dff', bits: 1 }, d1: { type: 'Dff', bits: 1 },
          d2: { type: 'Dff', bits: 1 }, d3: { type: 'Dff', bits: 1 },
          d4: { type: 'Dff', bits: 1 }
        },
        connectors: [
          { to: { id: 'o1', port: 'in' }, from: { id: 'd4', port: 'out' } },
          { to: { id: 'o0', port: 'in' }, from: { id: 'g0', port: 'out' } },
          { to: { id: 'g0', port: 'in0' }, from: { id: 'd0', port: 'out' } },
          { to: { id: 'g0', port: 'in1' }, from: { id: 'd1', port: 'out' } },
          { to: { id: 'g0', port: 'in2' }, from: { id: 'd2', port: 'out' } },
          { to: { id: 'g0', port: 'in3' }, from: { id: 'd3', port: 'out' } }
        ],
        subcircuits: {}
      },
      modules: ['blinker'], stats: { devices: 2, connectors: 0, types: [] }, log: '', ms: 5
    });
    await Promise.resolve();
    /* 回包是异步落到面板上的：先等新端口出现，再看顺序 */
    const arrived = await app.waitFor(() => hdl._signalNames().indexOf('flag') >= 0, 2000);
    assert.ok(arrived, '重新综合的回包没生效：' + j(hdl._signalNames()));
    assert.strictEqual(j(hdl._signalNames()), j(['cnt', 'clk', 'flag']),
      '重新综合后没恢复记下的顺序：' + j(hdl._signalNames()));
    assert.strictEqual(hdl._state().wave.samples, 0, '重新综合后采样没清');

    /* 拖拽要看得见道：得先有采样（没有采样时面板是空态，没有可拖的列） */
    hdl.show('wave');
    hdl.clearWave();
    for (let t = 0; t < 3; t += 1) {
      w.__vals = { i0: [t % 2], d0: [(t >> 0) & 1], d1: [(t >> 1) & 1], d2: 0, d3: 0, d4: [1] };
      hdl.step();
    }
    assert.strictEqual(hdl._state().wave.samples, 3, '拖拽前采样没进来：' + hdl._state().wave.samples);

    /* 拖拽走的是 applyVisibleMove（按可见序列重排 + 边界修正）：
       三个信号时才看得出「被拖的那组原本在上面要把落点左移一格」。 */
    assert.strictEqual(hdl.applyVisibleMove(2, 0), true, '把 flag 拖到顶没生效');
    assert.strictEqual(j(hdl._signalNames()), j(['flag', 'cnt', 'clk']), '拖到顶顺序不对：' + j(hdl._signalNames()));
    assert.strictEqual(hdl.applyVisibleMove(0, 3), true, '把 flag 拖到底没生效');
    assert.strictEqual(j(hdl._signalNames()), j(['cnt', 'clk', 'flag']), '拖到底顺序不对：' + j(hdl._signalNames()));
    /* 落在自己正下方那格 = 没动（不做边界修正会误判成换位） */
    assert.strictEqual(hdl.applyVisibleMove(1, 2), false, '落在自己下一格不该算改动：' + j(hdl._signalNames()));
    assert.strictEqual(j(hdl._signalNames()), j(['cnt', 'clk', 'flag']), '误判后顺序被改了：' + j(hdl._signalNames()));

    /* 收尾：换回原来的两信号网表、默认顺序，并留一拍采样给后面的用例 */
    hdl.stopSim();
    assert.strictEqual(hdl.moveSignal(0, 1), true, '没把顺序换回默认');
    assert.strictEqual(j(hdl._signalNames()), j(['clk', 'cnt', 'flag']),
      '收尾顺序不对：' + j(hdl._signalNames()));
    const b2 = currentWorker().posts.length;
    hdl.synthNow(true, true);
    const r2 = currentWorker().posts[b2];
    currentWorker().reply({
      id: r2.id, ok: true,
      netlist: {
        devices: {
          i0: { type: 'Input', net: 'clk', bits: 1 },
          o0: { type: 'Output', net: 'cnt', bits: 4 },
          g0: { type: 'BusGroup', groups: [1, 1, 1, 1] },
          d0: { type: 'Dff', bits: 1 }, d1: { type: 'Dff', bits: 1 },
          d2: { type: 'Dff', bits: 1 }, d3: { type: 'Dff', bits: 1 }
        },
        connectors: [
          { to: { id: 'o0', port: 'in' }, from: { id: 'g0', port: 'out' } },
          { to: { id: 'g0', port: 'in0' }, from: { id: 'd0', port: 'out' } },
          { to: { id: 'g0', port: 'in1' }, from: { id: 'd1', port: 'out' } },
          { to: { id: 'g0', port: 'in2' }, from: { id: 'd2', port: 'out' } },
          { to: { id: 'g0', port: 'in3' }, from: { id: 'd3', port: 'out' } }
        ],
        subcircuits: {}
      },
      modules: ['blinker'], stats: { devices: 2, connectors: 0, types: [] }, log: '', ms: 4
    });
    await Promise.resolve();
    const back = await app.waitFor(() => hdl._signalNames().indexOf('flag') < 0, 2000);
    assert.ok(back, '收尾没换回两信号网表：' + j(hdl._signalNames()));
    assert.strictEqual(j(hdl._signalNames()), j(['clk', 'cnt']),
      '收尾顺序不对：' + j(hdl._signalNames()));
    hdl.stopSim();
    hdl.clearWave();
    w.__vals = { i0: [1], d0: [0], d1: [0], d2: [1], d3: [0] };
    hdl.step();
    assert.strictEqual(hdl._state().wave.samples, 1, '收尾采样不对：' + hdl._state().wave.samples);
  });

  await test('设置：⚙ 打开 popover，自动综合／波形点数落盘，点数被夹在 20–600', function () {
    const btn = $('hdl-settings');
    assert.ok(btn, '缺设置按钮');
    btn.click();
    assert.ok($('hdl-settings-menu').classList.contains('hidden') === false, '设置面板没展开');
    assert.strictEqual(btn.getAttribute('aria-expanded'), 'true');
    const auto = $('hdl-set-auto');
    assert.strictEqual(auto.checked, false, '自动综合默认应关闭（点了才综合）');
    auto.checked = true;
    auto.dispatchEvent(new w.Event('change'));
    let saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '{}');
    assert.strictEqual(saved.auto, true, '自动综合没落盘：' + JSON.stringify(saved));
    assert.notEqual(w.SF.hdlEngine.state().active,'synth','设置切换不能立即绕过流程执行');
    hdl.synthNow(true);
    assert.strictEqual(w.SF.hdlEngine.state().active,'synth','任务可以通过状态行取消');
    $('hdl-cancel-synth').click();
    assert.ok($('hdl-settings-menu').classList.contains('hidden'),'点击设置外的取消按钮应关闭设置菜单');
    btn.click();
    assert.strictEqual(w.SF.hdlEngine.state().active,'','取消综合后仍有任务');
    const samples = $('hdl-set-samples');
    samples.value = '5';
    samples.dispatchEvent(new w.Event('change'));
    saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '{}');
    assert.strictEqual(saved.samples, 20, '点数没被夹到下限：' + saved.samples);
    assert.strictEqual(samples.value, '20');
    /* 每拍间隔：太小会把主线程顶死，太大看不出波形在动 —— 夹在 20–2000ms。 */
    const period = $('hdl-set-period');
    assert.ok(period, '设置里没有每拍间隔');
    period.value = '5';
    period.dispatchEvent(new w.Event('change'));
    saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '{}');
    assert.strictEqual(saved.period, 20, '每拍间隔没被夹到下限：' + saved.period);
    assert.strictEqual(period.value, '20');
    period.value = '300';
    period.dispatchEvent(new w.Event('change'));
    assert.strictEqual(hdl._state().settings.period, 300, '每拍间隔没生效');
    const clockBox = $('hdl-set-clock');
    assert.strictEqual(clockBox.checked, true, '自动打时钟默认应打开');
    clockBox.checked = false;
    clockBox.dispatchEvent(new w.Event('change'));
    assert.strictEqual(hdl._state().settings.clock, false, '自动打时钟没生效');
    clockBox.checked = true;
    clockBox.dispatchEvent(new w.Event('change'));
    const inputs = $('hdl-set-inputs');
    assert.strictEqual(inputs.checked, true, '波形含输入默认应打开');
    const countBefore=hdl._state().wave.samples;
    const beforeVisibility=JSON.stringify(hdl._waveCols());
    inputs.checked = false;
    inputs.dispatchEvent(new w.Event('change'));
    assert.strictEqual(hdl._state().settings.withInputs, false, '波形含输入没生效');
    assert.ok(countBefore>0,'需要已有采样才能验证保留');
    assert.strictEqual(hdl._state().wave.samples,countBefore,'隐藏输入不能清空采样');
    assert.strictEqual(JSON.stringify(hdl._waveCols()),beforeVisibility,'显示设置不得改变信号的历史');
    assert.ok(!hdl.laneModel().some(l=>l.name==='clk'),'时钟通道应隐藏');
    assert.ok(hdl._signalNames().includes('clk'),'隐藏时钟不能从仿真中移除它');
    /* 还原成默认，别影响后面的用例 */
    auto.checked = false;
    auto.dispatchEvent(new w.Event('change'));
    inputs.checked = true;
    inputs.dispatchEvent(new w.Event('change'));
    assert.strictEqual(JSON.stringify(hdl._waveCols()),beforeVisibility,'重新显示输入应还原全部采样');
    assert.ok(hdl.laneModel().some(l=>l.name==='clk'));
    btn.click();
    assert.ok($('hdl-settings-menu').classList.contains('hidden'), '再点一次没收起');
  });

  await test('worker 回包失败：状态条转红、日志自动展开、详情键出现', async function () {
    const before = currentWorker().posts.length;
    assert.strictEqual(hdl.synthNow(true), true);
    assert.strictEqual(currentWorker().posts.length, before + 1, '没有发出新请求');
    const req = currentWorker().posts[before];
    currentWorker().reply({
      id: req.id,
      ok: false,
      error: "ERROR: syntax error, unexpected ';'",
      log: "1. Executing Verilog-2005 frontend.\nERROR: syntax error, unexpected ';'",
      ms: 900
    });
    await Promise.resolve();
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'error');
    assert.ok($('hdl-status-text').textContent.indexOf('syntax error') >= 0, '状态条没显示错误：' + $('hdl-status-text').textContent);
    assert.ok($('hdl-log').classList.contains('hidden') === false, '出错没展开日志');
    assert.ok($('hdl-log').textContent.indexOf('unexpected') >= 0, '日志内容没写进 <pre>');
    assert.ok($('hdl-detail-toggle').classList.contains('hidden') === false, '详情键没出现');
  });

  await test('迟到回包被丢弃：旧 id 的 success 不覆盖当前失败状态', function () {
    currentWorker().reply({ id: 999, ok: true, netlist: { devices: {}, connectors: [] }, modules: [], stats: {}, log: '', ms: 1 });
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'error', '旧请求把状态改回去了');
  });

  await test('波形面板的 Ctrl+Enter 不得绕过流程触发综合', function () {
    const before = currentWorker().posts.length;
    const ev = new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
    $('hdl-panel').dispatchEvent(ev);
    assert.strictEqual(currentWorker().posts.length, before, '波形快捷键意外执行综合');
    assert.ok(!$('hdl-synth')&&!$('hdl-pane-graph').textContent.includes('从工程生成'));
  });

  /* 同一个文件不能进工程两次：文件树右键靠 hasFile 决定显示「加入」还是「移除」 */
  await test('重复加入：同一路径第二次被拒，工程里只留一份', function () {
    w.SF.appActions.getWorkspaceRoot = function () { return ROOT; };
    const real = path.join(ROOT, 'example', 'rtl', 'a.v');
    const first = hdl.addFile(real);
    assert.strictEqual(first.added, true, '第一次应该加入');
    const again = hdl.addFile(real);
    assert.strictEqual(again.added, false, '同一个文件被加了两次');
    assert.strictEqual(again.reason, '已经在工程里', '拒绝理由不对：' + again.reason);
    assert.strictEqual(hdl.hasFile(real), true, 'hasFile 说不在工程里');
    assert.strictEqual(hdl.projectFiles().filter((p) => /a\.v$/.test(p)).length, 1, '工程里出现了两份');
    assert.strictEqual(hdl.removeFile(real), 'a.v', '移除返回的文件名不对');
    assert.strictEqual(hdl.hasFile(real), false, '移除后 hasFile 仍为真');
  });

  /* 面板的 × 与文件树的「从工程移除」回传的不一定是绝对路径：虚拟条目只有名字 */
  await test('按名字移除：虚拟条目与磁盘条目都能用文件名删掉', function () {
    hdl.reset();
    hdl.addSource('virt.v', 'module v; endmodule\n');
    assert.strictEqual(hdl.hasFile('virt.v'), true, 'hasFile 认不出名字');
    assert.strictEqual(hdl.removeFile('virt.v'), 'virt.v', '按名字移除虚拟条目失败');
    assert.strictEqual(hdl.projectFiles().indexOf('virt.v') < 0, true, '虚拟条目还在工程里');

    const real = path.join(ROOT, 'example', 'rtl', 'b.v');
    assert.strictEqual(hdl.addFile(real).added, true, 'addFile 失败');
    assert.strictEqual(hdl.removeFile('b.v'), 'b.v', '按名字移除磁盘条目失败');
    assert.strictEqual(hdl.hasFile(real), false, '磁盘条目没删掉');
  });

  /* 源文件的相对路径：\`include 要按「包含者所在目录」找，平铺成 basename 就找不着了 */
  await test('综合请求带相对路径：磁盘文件给工程内路径，虚拟条目给文件名', async function () {
    const prevRead = w.SF.api.readTextFile;
    const originalStamps=w.SF.api.workspaceStamps,originalBatch=w.SF.api.workspaceReadBatch;
    w.TextDecoder=TextDecoder;
    w.SF.api.workspaceStamps=async paths=>paths.map(()=>'0:20');
    w.SF.api.workspaceReadBatch=async paths=>{
      const buffers=paths.map(()=>Buffer.from('module a; endmodule\n'));
      return Buffer.concat(buffers.flatMap(b=>[Buffer.from([b.length,0,0,0]),b]));
    };
    w.SF.api.readTextFile = function () { return Promise.resolve('module a; endmodule\n'); };
    w.SF.appActions.getWorkspaceRoot = function () { return ROOT; };
    hdl.reset();
    const real = path.join(ROOT, 'example', 'rtl', 'a.v');
    assert.strictEqual(hdl.addFile(real).added, true, 'addFile 失败');
    hdl.addSource('top.v', 'module top; endmodule\n');
    const wk = currentWorker();
    const before = wk.posts.length;
    hdl.synthNow(true);
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(wk.posts.length > before, '综合没起来');
    const req = wk.posts[wk.posts.length - 1];
    const disk = req.sources.filter((x) => /a\.v$/.test(x.name))[0];
    const virt = req.sources.filter((x) => x.name === 'top.v')[0];
    assert.ok(disk && virt, '请求里缺文件：' + JSON.stringify(req.sources.map((x) => x.name)));
    assert.strictEqual(disk.rel, 'example/rtl/a.v', '磁盘源文件没给相对路径：' + disk.rel);
    assert.strictEqual(virt.rel, 'top.v', '虚拟条目应给文件名：' + virt.rel);
    /* worker 必须按相对路径建目录树，并且 yosys 要拿到每个目录的 -I */
    assert.ok(WORKER_SRC.indexOf('sourcesToTree(') >= 0, 'worker 还在平铺源文件');
    assert.ok(/f\.rel \|\| f\.name/.test(WORKER_SRC), 'worker 没优先用相对路径');
    assert.ok(RECIPE_SRC.indexOf("' -I'") >= 0, '综合脚本没有把目录加进搜索路径');
    w.SF.api.readTextFile = prevRead;
    w.SF.api.workspaceStamps=originalStamps;
    w.SF.api.workspaceReadBatch=originalBatch;
  });

  /* 同步路径：全是内存源码时也带 rel（示例/粘贴进来的工程没有磁盘路径） */
  await test('同步综合：内存源码也带相对路径', function () {
    hdl.reset();
    hdl.addSource('only.v', 'module only; endmodule\n');
    assert.strictEqual(hdl.synthNow(true), true, '内存工程没走同步路径');
    const wk = currentWorker();
    const req = wk.posts[wk.posts.length - 1];
    assert.ok(req && req.sources.length >= 1, '请求里没有源文件');
    assert.strictEqual(req.sources[0].rel, req.sources[0].name, '内存条目的 rel 应等于文件名');
    assert.ok(req.sources[0].rel, '内存条目没有 rel');
  });

  /* 配方本身：-I 列表与目录树，都是纯函数，直接在 Node 里跑一遍 */
  await test('综合配方：每个源文件目录都进 -I，相对路径建真目录树', async function () {
    const recipe = await import(require('url').pathToFileURL(path.join(ROOT, 'ui/js/hdl-synth.script.js')).href);
    const script = recipe.buildScript('top', ['example/rtl/a.v', 'top.v']);
    assert.ok(script.indexOf('-Iexample/rtl') >= 0, '源文件目录没进 -I：' + script.split('\n')[0]);
    assert.ok(script.indexOf('read_verilog -sv -I. -Iexample/rtl example/rtl/a.v') >= 0, 'read_verilog 行不对：' + script.split('\n')[0]);
    const tree = recipe.sourcesToTree([{ rel: 'example/rtl/a.v', text: 'A' }, { rel: 'top.v', text: 'T' }]);
    assert.strictEqual(tree.example.rtl['a.v'], 'A', '目录树没按路径嵌套：' + JSON.stringify(tree));
    assert.strictEqual(tree['top.v'], 'T', '根目录文件丢了');
    assert.strictEqual(recipe.includeDirs(['a/b.v', 'a/c.v']).length, 2, '-I 目录去重不对');
  });

  /* 生成 filelist：把工程里每个文件按顺序写成一行，给 yosys/iverilog 之类的命令行用 */
  await test('filelist：按工程顺序写路径，虚拟文件落成真文件', async function () {
    const written = [];
    w.SF.appActions.getWorkspaceRoot = function () { return ROOT; };
    w.SF.api.writeDoc = function (p, text) { written.push({ path: p, text: text }); return Promise.resolve(true); };
    hdl.reset();
    hdl.addSource('b.v', 'module b; endmodule\n');
    const real = path.join(ROOT, 'example', 'rtl', 'a.v');
    assert.strictEqual(hdl.addFile(real).added, true, 'addFile 失败');
    const out = await hdl.writeFilelist();
    assert.strictEqual(written.length, 2, '应该写两次（虚拟文件 + 清单）：' + written.length);
    assert.ok(/\.hdl-project\/b\.v$/.test(written[0].path), '虚拟文件没先落盘：' + written[0].path);
    assert.strictEqual(written[1].text.indexOf('module b') , -1, '清单里不该塞源码');
    assert.ok(/hdl-filelist\.f$/.test(written[1].path), '文件名不是 hdl-filelist.f：' + written[1].path);
    const lines = written[1].text.trim().split('\n').filter((l) => l && l[0] !== '#');
    assert.strictEqual(lines.length, 2, 'filelist 路径行数不对：' + JSON.stringify(lines));
    assert.ok(/\.hdl-project\/b\.v$/.test(lines[0]), '虚拟文件应落到工程缓存目录：' + lines[0]);
    assert.strictEqual(lines[1], path.join(ROOT, 'example', 'rtl', 'a.v').replace(/\\/g, '/'), '磁盘文件应是绝对路径：' + lines[1]);
    assert.strictEqual(out.count, 2, '返回值不对：' + JSON.stringify(out));
  });

  await test('独立面板路由：旧调用映射到停靠面板，保留最后访问位置', function () {
    hdl.show('graph');
    assert.ok($('hdl-pane-graph').classList.contains('hidden') === false, '电路图面板没显示');
    assert.ok(w.SF.dock.isPanelVisible('lab-schematic'));
    assert.strictEqual(doc.querySelector('.hdl-tabs'),null);
    assert.ok($('hdl-pane-project').isConnected);
    assert.strictEqual(w.localStorage.getItem('sf-hdl-tab'), 'graph', '标签没落盘');
    hdl.show('wave');
    assert.strictEqual(w.localStorage.getItem('sf-hdl-tab'), 'wave', '波形标签没落盘');
    assert.ok($('hdl-pane-wave').classList.contains('hidden') === false, '波形面板没显示');
    hdl.show('project');
    assert.strictEqual(w.localStorage.getItem('sf-hdl-tab'), 'project');
  });

  /* 综合目标：换器件等于换整条配方，必须写进设置、落盘、并立刻重跑一次 */
  await test('综合目标：下拉切到 Xilinx，设置落盘且下一次请求带 xc7，状态条报面积', async function () {
    const sel = $('hdl-device');
    assert.ok(sel, '没有 hdl-device 下拉');
    assert.strictEqual(sel.options.length, 2, '选项数不对：' + sel.options.length);
    /* 工程里全是内存源码时综合是同步投递的；清干净再加一个虚拟源，避免真去读盘 */
    hdl.reset();
    hdl.addSource('dev.v', 'module dev; endmodule\n');
    const before = currentWorker().posts.length;
    sel.value = 'xc7';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(currentWorker().posts.length,before,'修改器件不应触发即时编译');
    hdl.synthNow(true);
    assert.strictEqual(currentWorker().posts.length,before+1);
    const req = currentWorker().posts[currentWorker().posts.length - 1];
    assert.strictEqual(req.device, 'xc7', '请求里没带 xc7');
    const saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '{}');
    assert.strictEqual(saved.device, 'xc7', '设置没落盘：' + JSON.stringify(saved));

    /* 回一个带 area 的结果：状态条要把映射前的器件计数拼上去 */
    currentWorker().reply({
      id: req.id, ok: true, netlist: { devices: {}, connectors: [], subcircuits: {} },
      modules: ['top'], stats: { devices: 0, connectors: 0, subcircuits: 0, types: [] },
      area: { LUT6: 3, LUT4: 1, FDRE: 5, CARRY4: 4 }, log: '', ms: 30
    });
    await Promise.resolve();
    const meta = $('hdl-status-meta').textContent;
    assert.ok(meta.indexOf('LUT ×4') >= 0, '面积里的 LUT 计数不对：' + meta);
    assert.ok(meta.indexOf('FF ×5') >= 0, '面积里的 FF 计数不对：' + meta);
    assert.ok(meta.indexOf('CARRY ×4') >= 0, '面积里的 CARRY 计数不对：' + meta);

    sel.value = 'generic';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    hdl.synthNow(true);
    assert.strictEqual(currentWorker().posts[currentWorker().posts.length - 1].device, 'generic', '切回通用没生效');
  });

  await test('示例下拉：四个中文示例齐全，选中即换成工程里的一个文件', function () {
    const sel = $('hdl-example');
    assert.ok(sel.options.length >= 4, '示例少于 4 个：' + sel.options.length);
    const before = currentWorker().posts.length;
    assert.strictEqual(hdl.loadExample('fsm'), true);
    const fsm = hdl.getSources().filter((s) => s.name === 'fsm.v')[0];
    assert.ok(fsm && fsm.text.indexOf('localparam IDLE') >= 0, '示例没变成 fsm.v');
    assert.strictEqual(hdl.getSources().filter((s) => s.name === 'blinker.v').length, 0, '换示例没替换掉旧示例');
    assert.strictEqual(currentWorker().posts.length, before + 1, '换示例没有重新综合');
    assert.strictEqual(w.localStorage.getItem('sf-hdl-example'), 'fsm');
    assert.strictEqual(hdl.loadExample('nope'), false, '不存在的示例应返回 false');
  });

  /* 视图事件记录只给排查用：默认必须关（否则底部那块一直占地方），设置里勾上才开始记，
     而且要记住这个选择，下次开面板还是你上次的样子。 */
  await test('视图事件记录：默认关，设置里能开，选择会落盘', function () {
    const box = $('hdl-set-trace');
    assert.ok(box, '设置里没有「视图事件记录」开关');
    assert.strictEqual(box.checked, false, '默认应当是关的');
    assert.strictEqual(hdl._traceLog().length, 0, '默认不该记任何事件');
    box.checked = true;
    box.dispatchEvent(new w.Event('change'));
    assert.ok(/"trace":true/.test(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || ''), '勾上没落盘');
    box.checked = false;
    box.dispatchEvent(new w.Event('change'));
    assert.strictEqual(/"trace":true/.test(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || ''), false, '取消勾选没落盘');
    assert.strictEqual(hdl._trace(false), false, '_trace(false) 没关掉记录');
  });

  await test('panelContext：不可见时给空串，可见时把 RTL 交给助手', function () {
    assert.strictEqual(hdl.panelContext(), '', '面板不可见时仍返回了上下文');
    const panel = $('hdl-panel');
    const orig = panel.getClientRects;
    panel.getClientRects = function () { return [{ width: 400, height: 300 }]; };
    try {
      const ctx = hdl.panelContext();
      assert.ok(ctx.indexOf('```verilog') >= 0, '上下文里没有代码块');
      assert.ok(ctx.indexOf('module seq') >= 0 || ctx.indexOf('module') >= 0, '上下文里没有源码');
    } finally {
      panel.getClientRects = orig;
    }
  });

  await test('reset：清空工程、拆掉电路、状态回到等待', function () {
    assert.strictEqual(hdl.reset(), true);
    assert.strictEqual(hdl.getSources().length, 0, '工程没清空');
    assert.ok($('hdl-proj-empty').classList.contains('hidden') === false, '清空后没露出空态提示');
    assert.strictEqual($('hdl-status-text').textContent, '工程已清空');
    assert.ok($('hdl-run').disabled, '清空后运行键应禁用');
    assert.strictEqual($('hdl-paper').children.length, 0, '清空后画布没收拾干净');
    const wk=currentWorker(),old=wk.posts[wk.posts.length-1];
    wk.reply({id:old.id,ok:true,netlist:WAVE_NETLIST,modules:['stale'],stats:{},log:'',ms:8});
    assert.strictEqual(hdl._state().status,'idle','清空后的旧请求回写状态');
    assert.strictEqual(hdl._state().wave.signals,0,'旧网表泄漏到空工程');
  });

  await test('CSS：新面板的类都在，且用的是主题 token 不是硬编码颜色', function () {
    ['.hdl-paper', '.hdl-status', '.hdl-log', '.hdl-proj-row', '.hdl-proj-empty', '.hdl-menu', '.hdl-btn-primary',
      '.hdl-wave-path', '.hdl-wave-label', '.hdl-pop', '.hdl-check']
      .forEach((sel) => assert.ok(CSS.indexOf(sel) >= 0, 'app.css 缺 ' + sel));
    const block = CSS.slice(CSS.indexOf('/* ---------- HDL IDE 面板'));
    const hard = (block.match(/#[0-9a-fA-F]{3,6}/g) || []);
    assert.ok(hard.every((c) => /^#3fa34d$|^#d9534f$|^#141517$/i.test(c)), '出现了硬编码颜色：' + hard.join(','));
    assert.ok(block.indexOf('var(--font-mono)') >= 0, '代码区没用 --font-mono');
  });

  /* --------------------- 波形视窗：缩放 / 框选 / 复制 --------------------- */

  await test('视窗数学：缩放锚在指针下，越界整体平移，最窄 4 拍', function () {
    const M = hdl.waveMath;
    assert.strictEqual(M.MIN_SPAN, 4, '最小视窗不是 4 拍');
    let v = M.windowOf(20, null);
    assert.deepStrictEqual([v.a, v.b], [0, 20], '全览窗口不对：' + JSON.stringify(v));
    /* 中间放大一倍：中心 10 不动 */
    v = M.zoom(20, { a: 0, b: 20 }, 0.5, 0.5);
    assert.deepStrictEqual([v.a, v.b], [5, 15], '以中点放大没夹住中心：' + JSON.stringify(v));
    /* 锚在右边界：右边界钉住，左边界往里收 */
    v = M.zoom(20, { a: 0, b: 20 }, 1, 0.5);
    assert.deepStrictEqual([v.a, v.b], [10, 20], '靠右放大没钉住右边界：' + JSON.stringify(v));
    /* 锚在左边界：左边界钉住 */
    v = M.zoom(20, { a: 0, b: 20 }, 0, 0.5);
    assert.deepStrictEqual([v.a, v.b], [0, 10], '靠左放大没钉住左边界：' + JSON.stringify(v));
    /* 缩小到超出总量：收敛成全览而不是负数 */
    v = M.zoom(20, { a: 5, b: 15 }, 0.5, 4);
    assert.deepStrictEqual([v.a, v.b], [0, 20], '缩小越界没回到全览：' + JSON.stringify(v));
    /* 左侧越界：整体平移 */
    v = M.clamp(20, -5, 5);
    assert.deepStrictEqual([v.a, v.b], [0, 10], '左越界没平移到 0：' + JSON.stringify(v));
    /* 宽度保留（15 拍），整体左移让右边界贴住末端 */
    v = M.clamp(20, 15, 30);
    assert.deepStrictEqual([v.a, v.b], [5, 20], '右越界没贴住末端：' + JSON.stringify(v));
    /* 窄于一拍也保底 4 */
    v = M.clamp(20, 10, 10.2);
    assert.strictEqual(v.b - v.a, 4, '最小宽度没保底：' + JSON.stringify(v));
    assert.ok(Math.abs((v.a + v.b) / 2 - 10.1) < 1e-9, '保底时没守住框选中心：' + JSON.stringify(v));
    /* 数据比 4 拍还少时不能撑出界 */
    v = M.clamp(2, 0, 1);
    assert.deepStrictEqual([v.a, v.b], [0, 2], '样本数小于最小窗口时越界了：' + JSON.stringify(v));
  });

  await test('视窗数学：框选排序、从右往左拉也成立', function () {
    const M = hdl.waveMath;
    let v = M.select(20, null, 0.2, 0.6);
    assert.deepStrictEqual([v.a, v.b], [4, 12], '正着框选不对：' + JSON.stringify(v));
    v = M.select(20, null, 0.6, 0.2);
    assert.deepStrictEqual([v.a, v.b], [4, 12], '反着框选没排序：' + JSON.stringify(v));
    /* 在已放大的视窗里再框，比例要对当前视窗算 */
    v = M.select(20, { a: 0, b: 10 }, 0.5, 1);
    assert.deepStrictEqual([v.a, v.b], [5, 10], '嵌套框选没按当前视窗换算：' + JSON.stringify(v));
    /* 竖直一条线也不许把窗口压成 0 */
    v = M.select(20, null, 0.5, 0.5);
    assert.deepStrictEqual([v.a, v.b], [8, 12], '点一下就把窗口压没了：' + JSON.stringify(v));
    /* 平移 */
    v = M.pan(20, { a: 5, b: 15 }, 5);
    assert.deepStrictEqual([v.a, v.b], [10, 20], '平移不对：' + JSON.stringify(v));
  });

  await test('波形：普通滚轮上下浏览，Ctrl 滚轮和框选缩放不丢采样', async function () {
    const host = $('hdl-wave');
    assert.ok(host, '没有波形宿主');
    /* jsdom 的 rect 恒为 0：给个假尺子，绘图区 400-78-10=312px */
    host.getBoundingClientRect = function () { return { left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 }; };
    /* 前面的用例会把电路和采样清掉：这里自己重跑一遍综合，别指望上一段的现场 */
    if (!hdl._state().hasCircuit) {
      // Reset must reject a late response. Seed a new request instead of
      // replaying the last request from the project that was just cleared.
      if (!hdl.projectFiles().length) hdl.addSource('blinker.v','module blinker; endmodule');
      /* 前面可能换过 worker 实例：谁收到就是谁，别认死 workers[last] */
      hdl.synthNow(true, true);
      const wk = workers.slice().reverse().filter(function (x) { return x.posts.length; })[0];
      const req = wk && wk.posts[wk.posts.length - 1];
      assert.ok(req, '综合请求没发出去');
      wk.reply({ id: req.id, ok: true, netlist: WAVE_NETLIST, modules: ['blinker'], stats: { devices: 2, connectors: 0, types: [] }, log: '', ms: 9 });
      await app.waitFor(() => hdl._state().hasCircuit === true, 3000);
    }
    hdl.stopSim();
    hdl.clearWave();
    hdl.resetWaveView();
    w.__vals = { i0: [0], d0: [0], d1: [0], d2: [0], d3: [0] };
    for (let t = 0; t < 21; t += 1) {
      w.__vals = { i0: [t % 2], d0: [t & 1], d1: [(t >> 1) & 1], d2: [(t >> 2) & 1], d3: [(t >> 3) & 1] };
      hdl.step();
    }
    const N = hdl._state().wave.samples - 1;
    assert.ok(N >= 15, '样本没进来：len=' + hdl._state().wave.samples + ' N=' + N);
    let v = hdl.waveView();
    assert.deepStrictEqual([v.a, v.b], [0, N], '一开始不是全览：' + JSON.stringify(v));
    assert.strictEqual(hdl.waveZoomed(), false, '全览时不该报「已缩放」');

    const beforeScroll=hdl.waveView();
    for(const x of [8,234]){
      const scroll=new w.WheelEvent('wheel',{deltaY:-100,clientX:x,bubbles:true,cancelable:true});
      host.dispatchEvent(scroll);
      assert(!scroll.defaultPrevented,'leave vertical scroll to the viewport');
      assert.deepEqual(hdl.waveView(),beforeScroll,'plain wheel cannot zoom even when all rows fit');
    }
    /* Ctrl 滚轮向上 = 放大，锚在鼠标下的那一拍 */
    host.dispatchEvent(new w.WheelEvent('wheel', { ctrlKey:true,deltaY: -100, clientX: 234, bubbles: true, cancelable: true }));
    v = hdl.waveView();
    assert.ok(v.b - v.a < N, '滚轮没放大：' + JSON.stringify(v));
    assert.strictEqual(hdl.waveZoomed(), true, '放大后没标记为已缩放');
    assert.strictEqual(hdl._state().wave.samples, N + 1, '缩放把采样丢了：' + hdl._state().wave.samples);
    assert.ok($('hdl-wave-hint').textContent.indexOf('视窗') >= 0, '提示里没报当前视窗：' + $('hdl-wave-hint').textContent);

    /* 滚轮向下 = 缩小，回到全览就复位 */
    for (let i = 0; i < 6; i += 1) host.dispatchEvent(new w.WheelEvent('wheel', { ctrlKey:true,deltaY: 100, clientX: 234, bubbles: true, cancelable: true }));
    v = hdl.waveView();
    assert.deepStrictEqual([v.a, v.b], [0, N], '缩小没回到全览：' + JSON.stringify(v));

    /* 框选：从 1/4 到 3/4 → 视窗正好是中间一半 */
    const ev = (type, x) => host.dispatchEvent(new w.MouseEvent(type, { button: 0, clientX: x, bubbles: true, cancelable: true }));
    ev('pointerdown', 78 + 312 * 0.25);
    const selBox = $('hdl-wave').querySelector('.hdl-wave-sel');
    assert.ok(selBox, '按下没建出框选层（bindWaveView 没跑？）');
    ev('pointermove', 78 + 312 * 0.75);
    assert.strictEqual($('hdl-wave').querySelector('.hdl-wave-sel').hidden, false, '拖拽时没有框选高亮');
    ev('pointerup', 78 + 312 * 0.75);
    v = hdl.waveView();
    assert.ok(Math.abs(v.a - N * 0.25) < 0.6 && Math.abs(v.b - N * 0.75) < 0.6,
      '框选没铺满所选区间（应为 ' + (N * 0.25).toFixed(1) + '–' + (N * 0.75).toFixed(1) + '）：' + JSON.stringify(v));
    assert.strictEqual($('hdl-wave').querySelector('.hdl-wave-sel').hidden, true, '松手后框选高亮没收');
    assert.strictEqual(hdl._state().wave.samples, N + 1, '框选把采样丢了');
    const prior=hdl.waveView();
    for (const type of ['pointercancel','lostpointercapture']) {
      ev('pointerdown',180);ev('pointermove',280);ev(type,280);ev('pointerup',280);
      assert.deepStrictEqual(hdl.waveView(),prior,'取消操作改变了视窗');
      assert(host.querySelector('.hdl-wave-sel').hidden);
    }

    /* 双击回全览 */
    host.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    v = hdl.waveView();
    assert.deepStrictEqual([v.a, v.b], [0, N], '双击没回全览：' + JSON.stringify(v));
    assert.strictEqual(hdl.waveZoomed(), false, '回全览后还标记着已缩放');
  });

  await test('波形视窗：放大后每拍变宽（子区间铺满），不是把整段压缩', function () {
    const stepPx = function () {
      const svg = $('hdl-wave').querySelector('svg');
      assert.ok(svg, '没有 svg');
      const paths = svg.querySelectorAll('.hdl-wave-path');
      assert.ok(paths.length >= 2, '没画路径');
      const d = paths[0].getAttribute('d');
      const xs = (d.match(/[MH](-?\d+(?:\.\d+)?)/g) || []).map(function (t) { return Number(t.replace(/[MH]/, '')); });
      const steps = [];
      for (let i = 1; i < xs.length; i += 1) { const dx = xs[i] - xs[i - 1]; if (dx > 0.5) steps.push(dx); }
      assert.ok(steps.length, '路径上找不到水平拐点：' + d.slice(0, 60));
      steps.sort(function (a, b) { return a - b; });
      return steps[Math.floor(steps.length / 2)];
    };
    hdl.resetWaveView();
    const full = stepPx();
    const N = hdl._state().wave.samples - 1;
    hdl.setWaveView(0, N / 2);                 /* 只看前一半 */
    const win = hdl.waveView();
    assert.ok(win.b - win.a < N, '视窗没切到半段：' + JSON.stringify(win) + ' N=' + N);
    const half = stepPx();
    assert.ok(half > full * 1.6, '放到半段后每拍没变宽：全览 ' + full.toFixed(1) + 'px → 半段 ' + half.toFixed(1) + 'px');
    assert.ok(half < full * 3.2, '放大倍数不合理（应有约 2 倍）：' + (half / full).toFixed(2));
    hdl.resetWaveView();
  });

  /* ------------------- 波形右键：总线 / 进制 / 模拟 / 刻度 ------------------- */

  const resetLaneOpts = function () {
    const o = hdl._opts();
    Object.keys(o).forEach(function (k) { delete o[k]; });
  };
  const ctxMenu = function () { return w.document.body.querySelector('.wave-context'); };
  const menuItems = function () {
    const m = ctxMenu();
    return m ? Array.from(m.querySelectorAll('.ctx-item')) : [];
  };
  const branchItems = function (id) {
    const trigger=ctxMenu().querySelector('[data-ctx-id="lane.'+id+'"]');
    assert.ok(trigger, 'Missing waveform menu '+id);
    trigger.click();
    const nested=w.document.getElementById(trigger.getAttribute('aria-controls'));
    assert.ok(nested?.classList.contains('dw-menu'),id+' submenu');
    return Array.from(nested.querySelectorAll('.ctx-item'));
  };
  const laneY = function (idx) {
    const rows = hdl._rows();
    assert.ok(rows[idx], '没记下第 ' + idx + ' 道的位置：' + rows.length + ' 道');
    return (rows[idx].top + rows[idx].bottom) / 2;
  };

  await test('波形右键：多位信号默认按位展开，折叠后并成一道总线', function () {
    resetLaneOpts();
    hdl.resetWaveView();
    let lanes = hdl.laneModel();
    assert.strictEqual(lanes.filter(function (l) { return /^cnt\[/.test(l.name); }).length, 4,
      'cnt 默认应展开 4 位：' + lanes.map(function (l) { return l.name; }).join(','));
    hdl.laneOpts('cnt').bus = true;
    hdl.resetWaveView();
    lanes = hdl.laneModel();
    const bus = lanes.filter(function (l) { return l.name === 'cnt'; });
    assert.strictEqual(bus.length, 1, '折叠后应只剩一道 cnt：' + lanes.map(function (l) { return l.name; }).join(','));
    assert.strictEqual(bus[0].kind, 'bus', '折叠后的道不是总线：' + bus[0].kind);
    assert.strictEqual(lanes.filter(function (l) { return /^cnt\[/.test(l.name); }).length, 0, '折叠后还留着位道');
    assert.ok($('hdl-wave').querySelector('svg .hdl-wave-bus'), '总线道没画出来');
    resetLaneOpts();
    hdl.resetWaveView();
  });

  await test('总线形状：一段值画成六边形单元格，相邻两格在一条线上对顶；值不变不换格', function () {
    resetLaneOpts();
    hdl.show('wave');
    hdl.clearWave();
    /* 0,0,1,2,2：三段值（相邻同值必须并成一段，不许一段一拍） */
    [0, 0, 1, 2, 2].forEach(function (v, t) {
      w.__vals = { i0: [t % 2], d0: [v & 1], d1: [(v >> 1) & 1], d2: 0, d3: 0, d4: [1] };
      hdl.step();
    });
    hdl.laneOpts('cnt').bus = true;
    hdl.resetWaveView();
    const svg = $('hdl-wave').querySelector('svg');
    const busPath = svg.querySelector('.hdl-wave-bus');
    assert.ok(busPath, '折叠后没画出总线');
    const d = busPath.getAttribute('d');
    const segs = d.match(/M[^M]+/g) || [];
    assert.strictEqual(segs.length, 3, '三段值（0,1,2）应该三个单元格，实际 ' + segs.length + '：' + d);
    let cells = 0;
    segs.forEach(function (seg, i) {
      const n = (seg.match(/-?[\d.]+/g) || []).map(Number);
      if (n.length === 3) {                    /* 被视窗切窄的段：只画平线 */
        assert.ok(n[2] >= n[0], '第 ' + i + ' 段的平线方向反了：' + seg);
        return;
      }
      /* M x0 yMid L x0+d yTop H x1-d L x1 yMid L x1-d yBot H x0+d Z */
      assert.strictEqual(n.length, 10, '第 ' + i + ' 个单元格的点数不对：' + seg);
      const yMid = n[1];
      assert.strictEqual(n[6], yMid, '第 ' + i + ' 个单元格没收在中线：' + seg);
      assert.strictEqual(n[3], yMid - 6, '第 ' + i + ' 个单元格的上边不在中线上方 6px：' + seg);
      assert.strictEqual(n[8], yMid + 6, '第 ' + i + ' 个单元格的下边不在中线下方 6px：' + seg);
      assert.strictEqual(n[2] - n[0], n[5] - n[4], '第 ' + i + ' 个单元格上下两条斜边不等宽：' + seg);
      assert.strictEqual(n[9], n[2], '第 ' + i + ' 个单元格下边起点没和上边对齐：' + seg);
      assert.strictEqual(n[7], n[4], '第 ' + i + ' 个单元格下边终点没和上边对齐：' + seg);
      assert.ok(n[2] - n[0] > 0 && n[2] - n[0] <= 9, '第 ' + i + ' 个单元格的斜边宽度应在 (0,9]：' + seg);
      cells += 1;
    });
    assert.ok(cells >= 2, '单元格太少了：' + cells);
    /* 相邻两格在交接处对顶：前一笔的收尾点必须落在后一笔的起点上（中间不留缝、也不重叠） */
    for (let i = 1; i < segs.length; i += 1) {
      const prev = (segs[i - 1].match(/-?[\d.]+/g) || []).map(Number);
      const cur = (segs[i].match(/-?[\d.]+/g) || []).map(Number);
      if (prev.length !== 10 || cur.length < 3) continue;   /* 被视窗切窄的段不参与 */
      assert.strictEqual(prev[5], cur[0], '第 ' + i + ' 格没接住上一格的收尾点：' + segs[i - 1] + ' / ' + segs[i]);
      assert.strictEqual(prev[6], cur[1], '第 ' + i + ' 格的交接点纵向没对齐：' + segs[i - 1] + ' / ' + segs[i]);
    }
    /* 只剩单元格一层：不再画过渡带阴影（用户要求去掉斜线） */
    assert.strictEqual(svg.querySelector('#hdl-bus-hatch'), null, '不该再有斜线阴影的 pattern');
    assert.strictEqual(svg.querySelector('.hdl-wave-bushatch'), null, '不该再有过渡带阴影');
    /* 收尾：把采样补回十几拍（后面的「转模拟波形」用例要 >=8 个点），总线设置复原 */
    resetLaneOpts();
    hdl.clearWave();
    for (let t = 0; t < 12; t += 1) {
      w.__vals = { i0: [t % 2], d0: [(t >> 0) & 1], d1: [(t >> 1) & 1], d2: [(t >> 2) & 1], d3: 0, d4: [1] };
      hdl.step();
    }
    hdl.resetWaveView();
  });

  await test('波形数值：十六／二／十／有符号定点按位序换算，模拟归一到 0..1', function () {
    const bits = [0, 1, 0, 1];              /* bits[0] 是最低位 → 值 10 */
    assert.strictEqual(hdl.busText(bits, 'hex'), 'a', '十六进制不对（4 位 = 1 个 nibble）');
    assert.strictEqual(hdl.busText([0, 1, 0, 1, 0, 0, 0, 0], 'hex'), '0a', '八位十六进制没补前导 0');
    assert.strictEqual(hdl.busText(bits, 'bin'), '1010', '二进制不对');
    assert.strictEqual(hdl.busText(bits, 'dec'), '10', '十进制不对');
    assert.strictEqual(hdl.busText(bits, 'signed'), '-6', '有符号定点不对');
    assert.strictEqual(hdl.busText([null, 1, 1, 0], 'hex'), 'x', 'x 位应该报 x');
    assert.strictEqual(hdl.busText([1], 'hex'), '1', '一位信号读数不对');
    assert.strictEqual(hdl.analogNorm([0, 0, 0, 0], 'hex'), 0, '全 0 应贴底');
    assert.strictEqual(hdl.analogNorm([1, 1, 1, 1], 'hex'), 1, '满量程应到顶');
    assert.strictEqual(hdl.analogNorm([0, 0, 0, 0], 'signed'), 0.5, '有符号的 0 应在中间');
  });

  await test('波形右键：菜单给出折叠/进制/模拟，选进制后总线道标出数值', function () {
    resetLaneOpts();
    hdl.resetWaveView();
    const host = $('hdl-wave');
    host.dispatchEvent(new w.MouseEvent('contextmenu', { clientX: 200, clientY: laneY(1), bubbles: true, cancelable: true }));
    const labels = menuItems().map(function (b) { return b.textContent; });
    assert.ok(ctxMenu(), '右键没出菜单');
    assert.ok(labels.some(function (t) { return t.indexOf('折叠成总线') === 0; }), '缺折叠项：' + labels.join(' / '));
    assert.ok(labels.some(function (t) { return t.indexOf('显示进制') === 0; }), '缺进制项：' + labels.join(' / '));
    assert.ok(labels.some(function (t) { return t.indexOf('信号显示') === 0; }), '缺模拟项：' + labels.join(' / '));
    const hexItem = branchItems('radix').filter(function (b) { return b.textContent.indexOf('十六进制') >= 0; })[0];
    hexItem.click();
    assert.strictEqual(ctxMenu(), null, '点完菜单没收起');
    assert.strictEqual(hdl._opts().cnt.radix, 'hex', '进制没记下来');
    assert.strictEqual(hdl._opts().cnt.bus, true, '选进制没顺带折叠成总线');
    const svg = host.querySelector('svg');
    const vals = Array.from(svg.querySelectorAll('.hdl-wave-busval')).map(function (t) { return t.textContent; });
    assert.ok(vals.length, '总线道没有数值标签');
    assert.ok(vals.every(function (t) { return /^[0-9a-f]+$/.test(t); }), '数值不是十六进制：' + vals.join(','));
    resetLaneOpts();
    hdl.resetWaveView();
  });

  await test('波形右键：转模拟波形把多位值画成折线，值大的更高', function () {
    resetLaneOpts();
    hdl.laneOpts('cnt').bus = true;
    hdl.resetWaveView();
    hdl.openWaveMenu({ clientX: 160, clientY: laneY(1) });
    const item = branchItems('style').filter(function (b) { return b.textContent === '转模拟波形'; })[0];
    assert.ok(item, '没有「转模拟波形」：' + menuItems().map(function (b) { return b.textContent; }).join(' / '));
    item.click();
    assert.strictEqual(hdl._opts().cnt.analog, true, '模拟开关没记下来');
    const poly = $('hdl-wave').querySelector('svg .hdl-wave-analog');
    assert.ok(poly, '模拟折线没画出来');
    const d = poly.getAttribute('d');
    const ys = (d.match(/[ML]-?\d+(?:\.\d+)? (-?\d+(?:\.\d+)?)/g) || []).map(function (t) { return Number(t.split(' ')[1]); });
    assert.ok(ys.length >= 8, '折线点太少：' + ys.length);
    assert.ok(Math.max.apply(null, ys) - Math.min.apply(null, ys) > 4,
      '折线是平的，值没映射到纵向：' + d.slice(0, 80));
    resetLaneOpts();
    hdl.resetWaveView();
  });

  await test('刻度：1/2/5 步长、标签按单位换算，单位选择器落盘', function () {
    let r = hdl.rulerTicks({ a: 0, b: 120 }, 312, 'cycle', 120);
    const labels = function (rr) { return rr.ticks.map(function (t) { return t.label; }).join(','); };
    assert.strictEqual(labels(hdl.rulerTicks({ a: 0, b: 120 }, 312, 'cycle', 120)), '0,50,100', '拍刻度不对');
    assert.strictEqual(labels(hdl.rulerTicks({ a: 0, b: 120 }, 312, 'ms', 120)), '0,6000,12000', 'ms 刻度没按节拍换算');
    assert.strictEqual(labels(hdl.rulerTicks({ a: 0, b: 120 }, 312, 's', 120)), '0,6,12', 's 刻度没换算');
    const near = hdl.rulerTicks({ a: 10, b: 20 }, 312, 'cycle', 120);
    assert.ok(near.step <= 5, '放大后步长没自动缩小：' + near.step);

    const sel = $('hdl-wave-unit');
    assert.ok(sel, '面板里没有刻度单位选择器');
    const tag = function () { return $('hdl-wave').querySelector('.hdl-wave-unit-tag').textContent; };
    assert.strictEqual(tag(), '拍', '默认单位不是拍：' + tag());
    sel.value = 'ms';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.strictEqual(hdl._state().settings.waveUnit, 'ms', '单位没进设置');
    assert.strictEqual(JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws')).waveUnit, 'ms', '单位没落盘');
    assert.strictEqual(tag(), 'ms', '刻度标签没跟着换单位：' + tag());
    sel.value = 'cycle';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.strictEqual(tag(), '拍', '换回拍失败：' + tag());
  });

  await test('刻度：拍按 clk 上升沿编号（一周期一个数），挤了只标放得下的', function () {
    hdl.stopSim();
    hdl.clearWave();
    w.__setInputs = [];
    /* 一拍两点：clk 在 0/1 之间翻，8 行 = 4 个上升沿 → 周期 1,2,3,4 */
    for (let t2 = 0; t2 < 8; t2 += 1) {
      w.__vals = { i0: [t2 % 2], d0: [0], d1: [0], d2: [0], d3: [0] };
      hdl.step();
    }
    const ax = hdl.cycleTicks({ a: 0, b: 8 }, 800);
    assert.ok(ax, '没有算出上升沿刻度');
    assert.strictEqual(ax.ticks.map(function (x) { return x.label; }).join(','), '1,2,3,4',
      '拍刻度不是按上升沿编号：' + ax.ticks.map(function (x) { return x.label; }).join(','));
    assert.strictEqual(ax.ticks.map(function (x) { return x.k; }).join(','), '1,3,5,7',
      '上升沿的位置不对：' + ax.ticks.map(function (x) { return x.k; }).join(','));
    /* 周期数不是采样点数：8 个点只有 4 个周期 */
    assert.ok(ax.ticks.length < 8, '拍刻度还是在按采样点编号');
    /* 挤窄了要少标，但不能乱序 */
    const tight = hdl.cycleTicks({ a: 0, b: 8 }, 120);
    assert.ok(tight && tight.ticks.length >= 1 && tight.ticks.length < ax.ticks.length,
      '挤窄后没减少标签：' + (tight ? tight.ticks.length : 'null'));
    const nums = tight.ticks.map(function (x) { return Number(x.label); });
    for (let i2 = 1; i2 < nums.length; i2 += 1) assert.ok(nums[i2] > nums[i2 - 1], '标签乱序');
    /* 高电平持续两拍：沿只在 0→1 那一下算，不能把"高电平的每一拍"都编成一个周期 */
    hdl.clearWave();
    for (let t3 = 0; t3 < 8; t3 += 1) {
      w.__vals = { i0: [t3 % 4 >= 2 ? 1 : 0], d0: [0], d1: [0], d2: [0], d3: [0] };
      hdl.step();
    }
    const wide = hdl.cycleTicks({ a: 0, b: 8 }, 800);
    assert.ok(wide, '高电平两拍的 clk 没算出上升沿');
    assert.strictEqual(wide.ticks.map(function (x) { return x.k; }).join(','), '2,6',
      '把高电平的每一拍都当成了沿：' + wide.ticks.map(function (x) { return x.k; }).join(','));
    assert.strictEqual(wide.ticks.map(function (x) { return x.label; }).join(','), '1,2', '周期数不对');
    /* 没有采样（也就谈不上上升沿）时给 null，渲染那边退回按采样点编号 */
    const keep = hdl._state().wave.samples;
    hdl.clearWave();
    assert.strictEqual(hdl._state().wave.samples, 0, '清空没生效：' + keep);
    assert.strictEqual(hdl.cycleTicks({ a: 0, b: 8 }, 800), null, '没有采样时应该返回 null');
  });

  await test('刻度：渲染出来的拍刻度用的是周期号，不是采样点号', function () {
    hdl.clearWave();
    w.__setInputs = [];
    for (let t2 = 0; t2 < 12; t2 += 1) {
      w.__vals = { i0: [t2 % 2], d0: [0], d1: [0], d2: [0], d3: [0] };
      hdl.step();
    }
    hdl.show('wave');
    hdl.resetWaveView();
    const labels = Array.prototype.map.call(
      $('hdl-wave').querySelectorAll('.hdl-wave-tick-label'),
      function (n) { return Number(n.textContent); }
    );
    assert.ok(labels.length >= 2, '刻度太少了：' + labels.length);
    /* 12 个采样点 = 6 个周期：最后那个数不该超过 6，也不该出现 11 这种点号 */
    const max = Math.max.apply(null, labels);
    assert.ok(max <= 6, '刻度出现了超出周期数的数字：' + labels.join(','));
    assert.ok(labels.indexOf(5) >= 0 || labels.indexOf(6) >= 0, '末尾周期没标出来：' + labels.join(','));
  });

  await test('波形右键：隐藏一道，空白处可「显示全部信号」', function () {
    resetLaneOpts();
    hdl.resetWaveView();
    const before = hdl.laneModel().length;
    assert.ok(before >= 2, '车道太少，测不了隐藏：' + before);
    hdl.laneOpts('clk').hidden = true;
    hdl.laneOpts('cnt').radix = 'binary';
    hdl.resetWaveView();
    assert.strictEqual(hdl.laneModel().length, before - 1, '隐藏没生效');
    const host = $('hdl-wave');
    const rows = hdl._rows();
    host.dispatchEvent(new w.MouseEvent('contextmenu', {
      clientX: 200, clientY: rows[rows.length - 1].bottom + 8, bubbles: true, cancelable: true
    }));
    const item = menuItems().filter(function (b) { return b.textContent === '显示全部信号'; })[0];
    assert.ok(item, '空白处右键没有「显示全部信号」：' + menuItems().map(function (b) { return b.textContent; }).join(' / '));
    item.click();
    assert.strictEqual(hdl.laneModel().length, before, '没恢复被隐藏的道');
    assert.strictEqual(hdl._opts().cnt.radix, 'binary', '显示全部信号时不应覆盖进制');
  });

  await test('波形右键：仿真在跑时菜单和绘图区独立更新', function () {
    resetLaneOpts();
    hdl.resetWaveView();
    hdl.openWaveMenu({ clientX: 140, clientY: laneY(0) });
    assert.ok(ctxMenu(), '菜单没打开');
    /* 每拍都会走 renderWave，菜单应保持打开 */
    hdl.resetWaveView();
    hdl.resetWaveView();
    assert.ok(ctxMenu(), '每次重画都把菜单冲掉了（右键菜单在跑仿真时点不到）');
    hdl.closeWaveMenu();
    assert.strictEqual(ctxMenu(), null, '收起后菜单还在');
    assert.ok($('hdl-wave').querySelector('.hdl-wave-svg'), '收起菜单后波形消失');
  });

  await test('波形右键：单根线也能隐藏（菜单里有「隐藏此信号」）', function () {
    resetLaneOpts();
    hdl.resetWaveView();
    const before = hdl.laneModel().length;
    /* 第 0 道是单比特的 clk：这一档菜单不该只有「全览／复制」 */
    hdl.openWaveMenu({ clientX: 140, clientY: laneY(0) });
    const labels = menuItems().map(function (b) { return b.textContent; });
    assert.ok(labels.indexOf('隐藏此信号') >= 0, '单根线的菜单里没有「隐藏此信号」：' + labels.join(' / '));
    menuItems().filter(function (b) { return b.textContent === '隐藏此信号'; })[0].click();
    assert.strictEqual(hdl.laneModel().length, before - 1, '单根线隐藏没生效');
    hdl.closeWaveMenu();
  });

  await test('波形右键：Esc 与点别处都收起菜单', function () {
    resetLaneOpts();
    hdl.resetWaveView();
    hdl.openWaveMenu({ clientX: 140, clientY: laneY(0) });
    assert.ok(ctxMenu(), '菜单没打开');
    ctxMenu().dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.strictEqual(ctxMenu(), null, 'Esc 没收起菜单');
    hdl.openWaveMenu({ clientX: 140, clientY: laneY(0) });
    assert.ok(ctxMenu(), '菜单没再打开');
    w.document.body.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true }));
    assert.strictEqual(ctxMenu(), null, '点别处没收起菜单');
  });

  await test('静态：刻度选择器、右键监听、菜单与总线样式都在', function () {
    assert.ok(/id="hdl-wave-unit"/.test(PANEL_HTML), '面板里没有刻度单位选择器');
    assert.ok(/addEventListener\('contextmenu', onWaveContextMenu\)/.test(HDL_SRC), '没绑 contextmenu');
    ['.wave-context', '.hdl-wave-busval', '.hdl-wave-analog', '.hdl-wave-tick-label', '.hdl-wave-unit']
      .forEach(function (cls) { assert.ok(CSS.indexOf(cls) >= 0, 'app.css 缺 ' + cls); });
  });

  await test('复制：波形能出透明 SVG（无白底），电路图没有 paper 时老实返回 null', function () {
    const str = hdl.waveMarkup();
    assert.ok(str && str.indexOf('<svg') >= 0, '波形没生成 SVG');
    assert.ok(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(str), 'SVG 缺 xmlns，粘出去打不开');
    assert.ok(/viewBox="0 0 \d+ \d+"/.test(str), 'SVG 缺 viewBox');
    assert.ok(!/<rect[^>]*fill="(#fff|white|#FFFFFF)"/i.test(str), 'SVG 里垫了白底，透明背景就没了');
    assert.ok(str.indexOf('<path') >= 0, 'SVG 里没有波形路径');
    /* 复制走平台剪贴板：jsdom 没有 ClipboardItem，必须走 catch 而不是抛异常 */
    assert.strictEqual(hdl.graphMarkup(), null, '没有电路图却生成了 SVG');
  });

  await test('静态：三个新按钮在位，滚轮监听 non-passive，框选层有样式', function () {
    ['hdl-graph-copy', 'hdl-wave-copy', 'hdl-wave-fit'].forEach(function (id) {
      assert.ok(PANEL_HTML.indexOf('id="' + id + '"') >= 0, '面板里没有 ' + id);
    });
    assert.ok(/addEventListener\('wheel', onWaveWheel, \{ passive: false \}\)/.test(HDL_SRC),
      '滚轮监听不是 non-passive，缩放会被页面滚动吃掉');
    assert.ok(/e\.preventDefault\(\);/.test(HDL_SRC), '滚轮没 preventDefault');
    assert.ok(/pointerdown/.test(HDL_SRC) && /pointermove/.test(HDL_SRC) && /pointerup/.test(HDL_SRC),
      '框选三件套没绑');
    assert.ok(/dblclick/.test(HDL_SRC), '双击回全览没绑');
    assert.ok(/\.hdl-wave-sel\{/.test(CSS), 'CSS 缺 .hdl-wave-sel');
    assert.ok(/\.hdl-wave\{[^}]*position:relative/.test(CSS), '.hdl-wave 不是定位上下文，框选层会跑偏');
    assert.ok(/\.hdl-wave\{[^}]*cursor:crosshair/.test(CSS), '波形区光标没提示可框选');
    /* 「透明背景」得落到栅格化那一步：canvas 上只要 fillRect 过，出来的 PNG 就有白底。
       字符串里看不出这种错，所以直接盯 svgToPng 的函数体。 */
    const pngBody = (HDL_SRC.match(/function svgToPng\([\s\S]*?\n  \}/) || [''])[0];
    assert.ok(pngBody.length > 200, '没找到 svgToPng 实现');
    assert.ok(!/fillRect|fillStyle|globalAlpha/.test(pngBody), 'svgToPng 里垫了底色，导出就不是透明背景：' + pngBody.slice(0, 120));
  });

  /* --------------------- 停靠模式：面板能真正被打开 --------------------- */
  const docked = boot({ dock: true });
  const dw = docked.window;
  await docked.waitFor(() => dw.SF && dw.SF.dock && dw.SF.dock.isActive(), 15000);

  await test('停靠模式：openPanel(hdl) 建出宿主，节点搬进 .dock-pane-body', async function () {
    assert.ok(dw.SF.dock.openPanel('hdl'), 'openPanel(hdl) 返回失败');
    const okHost = await docked.waitFor(() => dw.document.querySelector('.dock-host[data-panel-id="hdl"]'), 8000);
    assert.ok(okHost, '没有 hdl 面板宿主');
    const node = dw.document.getElementById('hdl-panel');
    assert.ok(node, '#hdl-panel 丢了');
    assert.ok(node.closest('.dock-pane-body'), '面板节点不在停靠区内');
    assert.ok(node.classList.contains('hidden') === false, '节点仍带 hidden');
  });

  await test('停靠模式：面板可见后能拿到 hdl API（jsdom 无 IO 也不许抛错）', async function () {
    const okApi = await docked.waitFor(() => dw.SF && dw.SF.hdl && typeof dw.SF.hdl.init === 'function', 8000);
    assert.ok(okApi, 'SF.hdl 在停靠模式没挂上');
    /* jsdom 没有 IntersectionObserver、rect 恒为 0 → 走「不预加载」分支；
       这里只断言降级路径不抛错、也不会去碰外部站点 */
    const before = dw.SF.hdl._state();
    assert.ok(before && before.status, '状态快照异常');
    assert.strictEqual(dw.document.querySelectorAll('#hdl-panel iframe').length, 0, '面板里又冒出 iframe');
  });


  /* ---------------------- 名字列分隔线与配色 ---------------------- */

  const seedWave = function () {
    hdl.show('wave');
    hdl.clearWave();
    hdl.resetWaveView();
    w.__vals = { i0: [0], d0: [0], d1: [0], d2: [0], d3: [0] };
    for (let t = 0; t < 13; t += 1) {
      w.__vals = { i0: [t % 2], d0: [t & 1], d1: [(t >> 1) & 1], d2: [(t >> 2) & 1], d3: [(t >> 3) & 1] };
      hdl.step();
    }
  };
  const splitEl = function () { return $('hdl-wave').querySelector('svg .hdl-wave-split'); };
  const splitHit = function () { return $('hdl-wave').querySelector('svg .hdl-wave-split-hit'); };
  const firstPathX = function () {
    const path = $('hdl-wave').querySelector('svg .hdl-wave-path');
    assert.ok(path, '没画出位道');
    const m = (path.getAttribute('d') || '').match(/M(-?\d+(?:\.\d+)?)/);
    assert.ok(m, '位道路径没有起点：' + path.getAttribute('d').slice(0, 40));
    return Number(m[1]);
  };

  await test('名字列分隔：标签有裁剪、分隔线画在列宽处、波形从列宽之后起画', function () {
    resetLaneOpts();
    seedWave();
    hdl.setWaveLabelWidth(78);
    const clip = $('hdl-wave').querySelector('#hdl-wave-labelclip rect');
    assert.ok(clip, '标签没有 clipPath，名字会溢到波形上');
    assert.strictEqual(Number(clip.getAttribute('width')), 70, '裁剪宽度应是列宽减 8：' + clip.getAttribute('width'));
    const label = $('hdl-wave').querySelector('svg .hdl-wave-label');
    assert.ok(label, '没有标签节点');
    assert.strictEqual(label.getAttribute('clip-path'), 'url(#hdl-wave-labelclip)', '标签没挂裁剪');
    const split = splitEl();
    assert.ok(split, '没有分隔线');
    assert.strictEqual(Number(split.getAttribute('x1')), 78, '分隔线不在列宽处：' + split.getAttribute('x1'));
    assert.ok(splitHit(), '分隔线没有可拖的命中区');
    assert.strictEqual(firstPathX(), 78, '波形没从列宽之后起画：' + firstPathX());
  });

  await test('名字列分隔：拖分隔线改列宽 → 立即重画 → 记进设置，并夹在 52–320', function () {
    const host = $('hdl-wave');
    const drag = function (x0, x1) {
      splitHit().dispatchEvent(new w.MouseEvent('pointerdown', { button: 0, clientX: x0, clientY: 40, bubbles: true, cancelable: true }));
      host.dispatchEvent(new w.MouseEvent('pointermove', { button: 0, clientX: x1, clientY: 40, bubbles: true, cancelable: true }));
      host.dispatchEvent(new w.MouseEvent('pointerup', { button: 0, clientX: x1, clientY: 40, bubbles: true, cancelable: true }));
    };
    hdl.setWaveLabelWidth(78);
    hdl.show('wave');
    drag(78, 148);
    assert.strictEqual(hdl.waveLabelWidth(), 148, '拖完宽度不对：' + hdl.waveLabelWidth());
    assert.strictEqual(Number(splitEl().getAttribute('x1')), 148, '重画后分隔线没跟着走');
    assert.strictEqual(firstPathX(), 148, '重画后波形没从新列宽起画：' + firstPathX());
    const saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '{}');
    assert.strictEqual(saved.waveLabelW, 148, '列宽没落盘：' + JSON.stringify(saved.waveLabelW));
    drag(148, -900);
    assert.strictEqual(hdl.waveLabelWidth(), 52, '往左拖过头没夹到 52：' + hdl.waveLabelWidth());
    drag(52, 4000);
    assert.strictEqual(hdl.waveLabelWidth(), 320, '往右拖过头没夹到 320：' + hdl.waveLabelWidth());
    assert.strictEqual($('hdl-wave').querySelectorAll('svg').length, 1, '拖拽在宿主里堆了多个 svg');
  });

  await test('名字列分隔：双击分隔线回到默认 78，且不会顺手把视窗也重置', function () {
    const host = $('hdl-wave');
    hdl.setWaveLabelWidth(200);
    hdl.setWaveView(0, 5);
    assert.strictEqual(hdl.waveZoomed(), true, '前置条件：先缩放');
    splitHit().dispatchEvent(new w.MouseEvent('dblclick', { button: 0, clientX: 200, clientY: 40, bubbles: true, cancelable: true }));
    assert.strictEqual(hdl.waveLabelWidth(), 78, '双击没回到默认宽度：' + hdl.waveLabelWidth());
    assert.strictEqual(hdl.waveZoomed(), true, '双击分隔线把视窗也重置了');
    hdl.resetWaveView();
  });

  await test('配色：默认跟随主题，切换后写 CSS 变量、同步工具栏并落盘', function () {
    const host = $('hdl-wave');
    hdl.setWavePalette('classic');
    assert.strictEqual(hdl.wavePalette(), 'classic', '默认配色不是经典');
    assert.strictEqual(host.style.getPropertyValue('--wv-bit').trim(), 'var(--accent)', '经典配色的位道没跟随主题：' + host.style.getPropertyValue('--wv-bit'));
    assert.strictEqual(host.style.getPropertyValue('--wv-analog').trim(), 'var(--term-blue)', '经典配色的模拟道没跟随主题');
    assert.ok(hdl.setWavePalette('neon'), '切到霓虹失败');
    assert.strictEqual(host.style.getPropertyValue('--wv-bit').trim(), '#31d0ff', '切换后 CSS 变量没更新：' + host.style.getPropertyValue('--wv-bit'));
    assert.strictEqual($('hdl-wave-scheme').value, 'neon', '工具栏下拉没跟着变：' + $('hdl-wave-scheme').value);
    const saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings:v2:c:/fake/ws') || '{}');
    assert.strictEqual(saved.wavePalette, 'neon', '配色没落盘：' + JSON.stringify(saved.wavePalette));
    assert.strictEqual(hdl.setWavePalette('neon'), false, '重复设置同一套应该返回 false');
    assert.strictEqual(hdl.setWavePalette('nope'), true, '非法名字应回落到 classic');
    assert.strictEqual(hdl.wavePalette(), 'classic', '非法名字没回落');
  });

  await test('配色：更改设置后右键配色子菜单标出当前项', function () {
    const sel = $('hdl-wave-scheme');
    sel.value = 'forest';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.strictEqual(hdl.wavePalette(), 'forest', '下拉没切换配色：' + hdl.wavePalette());
    assert.strictEqual($('hdl-wave').style.getPropertyValue('--wv-bus').trim(), '#e6c86e', '林间配色的总线色不对');

    const host = $('hdl-wave');
    host.dispatchEvent(new w.MouseEvent('contextmenu', { clientX: 200, clientY: laneY(1), bubbles: true, cancelable: true }));
    const paletteItems = branchItems('colors');
    assert.strictEqual(paletteItems.length, 4, '菜单里的配色项不是 4 个：' + paletteItems.map(function (b) { return b.textContent; }).join(','));
    const checked = paletteItems.filter(function (b) { return b.getAttribute('aria-checked') === 'true'; });
    assert.strictEqual(checked.length, 1, '没有恰好一项标为当前配色：' + checked.length);
    assert.ok(/林间/.test(checked[0].textContent), '当前项不是林间：' + checked[0].textContent);
    const neonItem = paletteItems.filter(function (b) { return /霓虹/.test(b.textContent); })[0];
    neonItem.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    assert.strictEqual(hdl.wavePalette(), 'neon', '点菜单没换成霓虹：' + hdl.wavePalette());
    assert.strictEqual(ctxMenu(), null, '选完菜单没收起来');
    hdl.setWavePalette('classic');
  });

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
}());
