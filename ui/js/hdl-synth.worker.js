/* TechWriter · HDL 综合 Worker
 *
 * 把「Verilog 源码 → DigitalJS 网表」整条链放在 worker 里跑，主线程只负责画。
 * 综合配方（哪几个 pass、为什么）与日志解析在 hdl-synth.script.js，这里只做
 * 「收消息 → 调 yosys → 回包」，好让 Node 侧能引同一份配方做真管道测试。
 *
 * 日志用 yosys 自己的 `tee -o synth.log` 抓（不靠捕获 stdout）：
 * 成功失败都会落到虚拟文件系统里，失败时用来把 ERROR 行回显到面板状态条。
 */
import { runYosys, version as yosysVersion } from '../vendor/hdl/yosys/bundle.js';
import { yosys2digitaljs } from '../vendor/hdl/yosys2digitaljs.js';
import { buildScript, pickMessage, prepareNetlist, stripAnsi } from './hdl-synth.script.js';

self.onmessage = async function (ev) {
  var req = ev.data || {};
  var id = req.id;
  var started = Date.now();
  var source = String(req.source || '');
  if (!source.trim()) {
    self.postMessage({ id: id, ok: false, error: '代码是空的', log: '', ms: 0 });
    return;
  }
  try {
    var files = await runYosys(
      ['-q', '-p', 'tee -o synth.log script run.ys'],
      { 'top.v': source, 'run.ys': buildScript(req.top || '') }
    );
    var log = stripAnsi(files['synth.log'] || '');
    var raw = files['out.json'];
    if (!raw) {
      self.postMessage({ id: id, ok: false, error: pickMessage(log) || '没有产出网表', log: log, ms: Date.now() - started });
      return;
    }
    var json = JSON.parse(String(raw));
    var modules = Object.keys(json.modules || {});
    if (!modules.length) {
      self.postMessage({ id: id, ok: false, error: '综合结果里没有模块', log: log, ms: Date.now() - started });
      return;
    }
    /* prepareNetlist：顺手把 `$auto$…` 这类编译器名字从图上抹掉，再统计规模。 */
    var prepared = prepareNetlist(yosys2digitaljs(json));
    self.postMessage({
      id: id,
      ok: true,
      netlist: prepared.netlist,
      modules: modules,
      stats: prepared.stats,
      log: log,
      ms: Date.now() - started,
      yosys: yosysVersion
    });
  } catch (err) {
    var failedLog = stripAnsi((err && err.files && err.files['synth.log']) || '');
    self.postMessage({
      id: id,
      ok: false,
      error: pickMessage(failedLog) || (err && err.message) || '综合失败',
      log: failedLog || String(err && err.stack ? err.stack : err),
      ms: Date.now() - started
    });
  }
};
