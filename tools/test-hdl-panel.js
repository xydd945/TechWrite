#!/usr/bin/env node
/* HDL View 面板回归（v1.40.0 · 本地化版）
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
const WORKER_SRC = read('ui/js/hdl-synth.worker.js');
const RECIPE_SRC = read('ui/js/hdl-synth.script.js');
const CSS = read('ui/css/app.css');

const PANEL_HTML = (INDEX.match(/<section id="hdl-panel"[\s\S]*?<\/section>/) || [''])[0];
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
    assert.ok(/\['hdl', '[^']+'\]/.test(MENUBAR_SRC), 'menubar.js 兜底名单缺 hdl');
    assert.ok(/hdl: '[^']+'/.test(APP_SRC), 'app.js SIDE_LABEL 缺 hdl');
  });

  await test('结构：一个面板 / 三个标签 code+graph+wave / 没有任何 iframe', function () {
    assert.ok(PANEL_HTML, '缺少 #hdl-panel');
    const tabs = (PANEL_HTML.match(/data-hdl-tab="([^"]+)"/g) || []).map((t) => t.replace(/.*="|"/g, ''));
    assert.deepStrictEqual(tabs.sort(), ['code', 'graph', 'wave'], '标签不是 code/graph/wave：' + tabs.join(','));
    assert.ok(PANEL_HTML.indexOf('<iframe') < 0, '面板里还有 iframe：本地化后不该再内嵌站点');
    ['hdl-code', 'hdl-paper', 'hdl-status', 'hdl-log', 'hdl-run', 'hdl-example', 'hdl-top', 'hdl-synth',
      'hdl-wave', 'hdl-wave-clear', 'hdl-wave-hint', 'hdl-settings', 'hdl-set-auto', 'hdl-set-samples']
      .forEach((id) => assert.ok(new RegExp('id="' + id + '"').test(PANEL_HTML), '缺 #' + id));
    assert.ok(/<textarea id="hdl-code"/.test(PANEL_HTML), '编辑器不是 textarea');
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
    ['read_verilog -sv top.v', 'hierarchy', 'proc', 'fsm -nomap', 'memory -nomap', 'techmap', 'write_json out.json']
      .forEach((pass) => assert.ok(RECIPE_SRC.indexOf(pass) >= 0, '配方缺 ' + pass));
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

  /* Worker 打桩：拦住 postMessage，记录请求，供测试手动回包 */
  const workers = [];
  w.Worker = function FakeWorker(url) {
    this.url = url;
    this.posts = [];
    this.listeners = {};
    workers.push(this);
  };
  w.Worker.prototype.addEventListener = function (type, fn) { this.listeners[type] = fn; };
  w.Worker.prototype.postMessage = function (msg) { this.posts.push(msg); };
  w.Worker.prototype.reply = function (data) { if (this.listeners.message) this.listeners.message({ data: data }); };

  const ready = await app.waitFor(() => w.SF && w.SF.hdl && doc.readyState === 'complete', 10000);
  const hdl = w.SF && w.SF.hdl;
  assert.ok(ready && hdl && typeof hdl.init === 'function', 'SF.hdl 未挂载（脚本未加载或 hdl.js 抛错）');
  hdl.init();
  const $ = (id) => doc.getElementById(id);

  await test('init：编辑器预填示例代码，状态条「就绪」，运行按钮禁用', function () {
    assert.ok($('hdl-code').value.indexOf('module blinker') >= 0, '编辑器没有预填示例：' + $('hdl-code').value.slice(0, 40));
    assert.strictEqual($('hdl-status-text').textContent, '就绪');
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'idle');
    assert.ok($('hdl-run').disabled, '运行按钮一开始就该禁用（没有电路）');
    assert.ok($('hdl-paper').children.length === 0, '还没综合就有图了');
  });

  await test('默认不自动综合：改代码只落盘，不点按钮就不跑 Yosys', async function () {
    const box = $('hdl-code');
    box.value = 'module top(input a, output b); assign b = ~a; endmodule\n';
    box.dispatchEvent(new w.Event('input'));
    assert.strictEqual(workers.length, 0, '一输入就综合了');
    /* 默认「点了才跑」：连防抖都不该起（面板不可见只是第二道闸） */
    await new Promise((r) => setTimeout(r, 1200));
    assert.strictEqual(workers.length, 0, '默认不该自动综合');
    assert.ok((w.localStorage.getItem('sf-hdl-code') || '').indexOf('module top') >= 0, '代码没落盘');
    assert.strictEqual(hdl.synthNow(true), true, '手动综合被拦下了');
    assert.strictEqual(workers.length, 1, '手动综合没有起 worker');
    assert.strictEqual(workers[0].url, 'js/hdl-synth.worker.js', 'worker 路径不对：' + workers[0].url);
    assert.ok(workers[0].posts[0].source.indexOf('module top') >= 0, '请求里没有源码');
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'running');
    assert.strictEqual($('hdl-status-text').textContent, '正在综合…');
  });

  await test('worker 回包成功：状态条出统计、DigitalJS 懒加载一次、图挂上、运行键可用', async function () {
    const netlist = { devices: { d0: { type: 'Not' } }, connectors: [{ from: {}, to: {} }], subcircuits: {} };
    const req = workers[0].posts[0];
    workers[0].reply({
      id: req.id,
      ok: true,
      netlist: netlist,
      modules: ['top'],
      stats: { devices: 14, connectors: 28, subcircuits: 0, types: ['Not'] },
      log: 'yosys ok',
      ms: 1420
    });
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'ok');
    assert.strictEqual($('hdl-status-text').textContent, '综合成功');
    const meta = $('hdl-status-meta').textContent;
    assert.ok(meta.indexOf('14 元件') >= 0 && meta.indexOf('28 连线') >= 0, '状态条统计不对：' + meta);
    assert.ok(meta.indexOf('1420 ms') >= 0, '状态条没带耗时：' + meta);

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
    assert.deepStrictEqual(papers[0].host, $('hdl-paper'), '把图挂到了别处');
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
    const before = workers[0].posts.length;
    assert.strictEqual(hdl.synthNow(true, true), true, '「综合并仿真」没发出请求');
    const req = workers[0].posts[before];
    workers[0].reply({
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
    assert.ok($('hdl-pane-graph').classList.contains('hidden'), '切到波形后电路图没藏起来');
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
    hdl.show('code');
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
    let saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings') || '{}');
    assert.strictEqual(saved.auto, true, '自动综合没落盘：' + JSON.stringify(saved));
    const samples = $('hdl-set-samples');
    samples.value = '5';
    samples.dispatchEvent(new w.Event('change'));
    saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings') || '{}');
    assert.strictEqual(saved.samples, 20, '点数没被夹到下限：' + saved.samples);
    assert.strictEqual(samples.value, '20');
    /* 每拍间隔：太小会把主线程顶死，太大看不出波形在动 —— 夹在 20–2000ms。 */
    const period = $('hdl-set-period');
    assert.ok(period, '设置里没有每拍间隔');
    period.value = '5';
    period.dispatchEvent(new w.Event('change'));
    saved = JSON.parse(w.localStorage.getItem('sf-hdl-settings') || '{}');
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
    inputs.checked = false;
    inputs.dispatchEvent(new w.Event('change'));
    assert.strictEqual(hdl._state().settings.withInputs, false, '波形含输入没生效');
    assert.strictEqual(hdl._state().wave.samples, 0, '改端口集合后旧采样应清掉');
    /* 还原成默认，别影响后面的用例 */
    auto.checked = false;
    auto.dispatchEvent(new w.Event('change'));
    inputs.checked = true;
    inputs.dispatchEvent(new w.Event('change'));
    btn.click();
    assert.ok($('hdl-settings-menu').classList.contains('hidden'), '再点一次没收起');
  });

  await test('worker 回包失败：状态条转红、日志自动展开、详情键出现', async function () {
    const before = workers[0].posts.length;
    assert.strictEqual(hdl.synthNow(true), true);
    assert.strictEqual(workers[0].posts.length, before + 1, '没有发出新请求');
    const req = workers[0].posts[before];
    workers[0].reply({
      id: req.id,
      ok: false,
      error: "ERROR: syntax error, unexpected ';'",
      log: "1. Executing Verilog-2005 frontend.\nERROR: syntax error, unexpected ';'",
      ms: 900
    });
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'error');
    assert.ok($('hdl-status-text').textContent.indexOf('syntax error') >= 0, '状态条没显示错误：' + $('hdl-status-text').textContent);
    assert.ok($('hdl-log').classList.contains('hidden') === false, '出错没展开日志');
    assert.ok($('hdl-log').textContent.indexOf('unexpected') >= 0, '日志内容没写进 <pre>');
    assert.ok($('hdl-detail-toggle').classList.contains('hidden') === false, '详情键没出现');
  });

  await test('迟到回包被丢弃：旧 id 的 success 不覆盖当前失败状态', function () {
    workers[0].reply({ id: 999, ok: true, netlist: { devices: {}, connectors: [] }, modules: [], stats: {}, log: '', ms: 1 });
    assert.strictEqual($('hdl-status').getAttribute('data-state'), 'error', '旧请求把状态改回去了');
  });

  await test('Ctrl+Enter 强制重综合（源码没变也要发）', function () {
    const before = workers[0].posts.length;
    const ev = new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
    $('hdl-code').dispatchEvent(ev);
    assert.strictEqual(workers[0].posts.length, before + 1, 'Ctrl+Enter 没触发综合');
    assert.ok(ev.defaultPrevented, 'Ctrl+Enter 没 preventDefault');
  });

  await test('Tab 在编辑器里插两个空格，不跳焦点', function () {
    const box = $('hdl-code');
    box.value = 'ab';
    box.selectionStart = box.selectionEnd = 1;
    const ev = new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    box.dispatchEvent(ev);
    assert.strictEqual(box.value, 'a  b', 'Tab 没插入缩进：' + JSON.stringify(box.value));
    assert.strictEqual(box.selectionStart, 3, '光标没跟着走');
    assert.ok(ev.defaultPrevented, 'Tab 没 preventDefault');
  });

  await test('标签切换：面板与 aria 同步，状态写进 localStorage', function () {
    hdl.show('graph');
    assert.ok($('hdl-pane-graph').classList.contains('hidden') === false, '电路图面板没显示');
    assert.ok($('hdl-pane-code').classList.contains('hidden'), '代码面板没藏起来');
    const btn = doc.querySelector('[data-hdl-tab="graph"]');
    assert.ok(btn.classList.contains('is-active'), 'graph 按钮未激活');
    assert.strictEqual(btn.getAttribute('aria-selected'), 'true');
    assert.strictEqual(doc.querySelector('[data-hdl-tab="code"]').getAttribute('aria-selected'), 'false');
    assert.strictEqual(w.localStorage.getItem('sf-hdl-tab'), 'graph', '标签没落盘');
    hdl.show('wave');
    assert.strictEqual(w.localStorage.getItem('sf-hdl-tab'), 'wave', '波形标签没落盘');
    assert.ok($('hdl-pane-wave').classList.contains('hidden') === false, '波形面板没显示');
    hdl.show('code');
    assert.strictEqual(w.localStorage.getItem('sf-hdl-tab'), 'code');
  });

  await test('示例下拉：四个中文示例齐全，选中即换码并综合', function () {
    const sel = $('hdl-example');
    assert.ok(sel.options.length >= 4, '示例少于 4 个：' + sel.options.length);
    const before = workers[0].posts.length;
    assert.strictEqual(hdl.loadExample('fsm'), true);
    assert.ok($('hdl-code').value.indexOf('localparam IDLE') >= 0, '示例代码没进编辑器');
    assert.strictEqual(workers[0].posts.length, before + 1, '换示例没有重新综合');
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
    assert.ok(/"trace":true/.test(w.localStorage.getItem('sf-hdl-settings') || ''), '勾上没落盘');
    box.checked = false;
    box.dispatchEvent(new w.Event('change'));
    assert.strictEqual(/"trace":true/.test(w.localStorage.getItem('sf-hdl-settings') || ''), false, '取消勾选没落盘');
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

  await test('reset：清空编辑器、拆掉电路、状态回到等待', function () {
    assert.strictEqual(hdl.reset(), true);
    assert.strictEqual($('hdl-code').value, '');
    assert.strictEqual($('hdl-status-text').textContent, '等待代码');
    assert.ok($('hdl-run').disabled, '清空后运行键应禁用');
    assert.strictEqual($('hdl-paper').children.length, 0, '清空后画布没收拾干净');
  });

  await test('CSS：新面板的类都在，且用的是主题 token 不是硬编码颜色', function () {
    ['.hdl-paper', '.hdl-status', '.hdl-log', '.hdl-code', '.hdl-menu', '.hdl-btn-primary',
      '.hdl-wave-path', '.hdl-wave-label', '.hdl-pop', '.hdl-check']
      .forEach((sel) => assert.ok(CSS.indexOf(sel) >= 0, 'app.css 缺 ' + sel));
    const block = CSS.slice(CSS.indexOf('/* ---------- HDL View 面板'));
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

  await test('波形：滚轮横向缩放、拖框放大，采样一条不丢', async function () {
    const host = $('hdl-wave');
    assert.ok(host, '没有波形宿主');
    /* jsdom 的 rect 恒为 0：给个假尺子，绘图区 400-78-10=312px */
    host.getBoundingClientRect = function () { return { left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 }; };
    /* 前面的用例会把电路和采样清掉：这里自己重跑一遍综合，别指望上一段的现场 */
    if (!hdl._state().hasCircuit) {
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

    /* 滚轮向上 = 放大，锚在鼠标下的那一拍 */
    host.dispatchEvent(new w.WheelEvent('wheel', { deltaY: -100, clientX: 234, bubbles: true, cancelable: true }));
    v = hdl.waveView();
    assert.ok(v.b - v.a < N, '滚轮没放大：' + JSON.stringify(v));
    assert.strictEqual(hdl.waveZoomed(), true, '放大后没标记为已缩放');
    assert.strictEqual(hdl._state().wave.samples, N + 1, '缩放把采样丢了：' + hdl._state().wave.samples);
    assert.ok($('hdl-wave-hint').textContent.indexOf('视窗') >= 0, '提示里没报当前视窗：' + $('hdl-wave-hint').textContent);

    /* 滚轮向下 = 缩小，回到全览就复位 */
    for (let i = 0; i < 6; i += 1) host.dispatchEvent(new w.WheelEvent('wheel', { deltaY: 100, clientX: 234, bubbles: true, cancelable: true }));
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

  console.log('\n通过 ' + passed + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
}());
