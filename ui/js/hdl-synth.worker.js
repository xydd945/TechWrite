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
import { buildScript, pickMessage, prepareNetlist, sourcesToTree, stripAnsi } from './hdl-synth.script.js';
import { preprocessSource, findSvPackages, svPackageHint } from './hdl-preprocess.js';

self.onmessage = async function (ev) {
  var req = ev.data || {};
  var id = req.id;
  var started = Date.now();
  /* 两种入参：sources = 工程里的源文件清单（新），source = 单份源码（老调用方/测试）。
     文件按**相对路径**建进 yosys 的虚拟文件系统：`include "x.vh" 是按包含者所在目录
     找的，平铺会让子目录里的工程找不到同目录的头文件。 */
  var sources = Array.isArray(req.sources) ? req.sources : null;
  if (!sources) {
    var one = String(req.source || '');
    sources = one.trim() ? [{ name: 'top.v', text: one }] : [];
  }
  var usable = sources.filter(function (f) { return f && String(f.text || '').trim(); });
  if (!usable.length) {
    self.postMessage({ id: id, ok: false, error: '工程里没有可综合的源文件', log: '', ms: 0 });
    return;
  }
  /* Yosys 前端不认 SV package：先记下行首的 package 声明，失败时把原因
     放进 error 与日志开头。没有 package 时 svHint 为空串，输出与原先一致。 */
  const svPkgs = findSvPackages(sources);
  const svHint = svPackageHint(svPkgs);
  try {
    var relOf = function (f, i) {
      return String(f.rel || f.name || ('source' + i + '.v'))
        .replace(/\\/g, '/').replace(/^\/+/, '');
    };
    var names = usable.map(relOf);
    /* 送进 Yosys 之前先做一遍 real 消解：real'()／real 变量／$ceil(real 参数)
     * 这一版 Yosys 都吃不下，折出来的值记在 notes 里，跟日志一起回给面板。 */
    var notes = [];
    var fsFiles = sourcesToTree(usable.map(function (f, i) {
      var rel = relOf(f, i);
      var pre = preprocessSource(f.text);
      if (pre.changed) {
        notes.push('── ' + rel + ' ──');
        pre.notes.forEach(function (n) { notes.push(n); });
      }
      return { rel: rel, text: pre.text };
    }));
    var device = req.device === 'xc7' ? 'xc7' : 'generic';
    fsFiles['run.ys'] = buildScript(req.top || '', names, { device: device });
    var files = await runYosys(['-q', '-p', 'tee -o synth.log script run.ys'], fsFiles);
    var log = stripAnsi(files['synth.log'] || '');
    if (notes.length) log = '── 预处理（real 消解）──\n' + notes.join('\n') + '\n\n' + log;
    var raw = files['out.json'];
    if (!raw) {
      self.postMessage({
        id: id,
        ok: false,
        error: svHint || pickMessage(log) || '没有产出网表',
        log: svHint ? ('── 诊断 ──\n' + svHint + '\n' + log) : log,
        ms: Date.now() - started
      });
      return;
    }
    var json = JSON.parse(String(raw));
    var modules = Object.keys(json.modules || {});
    if (!modules.length) {
      self.postMessage({ id: id, ok: false, error: '综合结果里没有模块', log: log, ms: Date.now() - started });
      return;
    }
    /* 面积：Xilinx 模式下按**映射前**的器件类型计数（LUT6 4、FDRE 8 …），
     * 映射之后它们已经变成 $lut/$sdff，数出来的东西对用户没意义。 */
    var area = null;
    if (device === 'xc7') {
      area = {};
      Object.keys(json.modules || {}).forEach(function (mn) {
        Object.keys(json.modules[mn].cells || {}).forEach(function (cn) {
          var t = json.modules[mn].cells[cn].type;
          area[t] = (area[t] || 0) + 1;
        });
      });
    }
    /* 转换阶段的说明（哪些原语被并成了导线、双沿寄存器怎么画的）先捞出来，
     * prepareNetlist 会重建对象，过了这一步就没了。 */
    var converted = yosys2digitaljs(json);
    var convNotes = (converted && converted.notes) || [];
    if (convNotes.length) {
      log = '── 转换说明 ──\n' + convNotes.join('\n') + '\n\n' + log;
    }
    /* prepareNetlist：顺手把 `$auto$…` 这类编译器名字从图上抹掉，再统计规模。 */
    var prepared = prepareNetlist(converted);
    self.postMessage({
      id: id,
      ok: true,
      netlist: prepared.netlist,
      modules: modules,
      stats: prepared.stats,
      log: log,
      ms: Date.now() - started,
      files: names,
      device: device,
      area: area,
      notes: notes.concat(convNotes),
      yosys: yosysVersion
    });
  } catch (err) {
    var failedLog = stripAnsi((err && err.files && err.files['synth.log']) || '');
    var baseLog = failedLog || String(err && err.stack ? err.stack : err);
    self.postMessage({
      id: id,
      ok: false,
      error: svHint || (err && err.xilinxUnsupported ? String(err.message) : '') || pickMessage(failedLog) || (err && err.message) || '综合失败',
      log: svHint ? ('── 诊断 ──\n' + svHint + '\n' + baseLog) : baseLog,
      ms: Date.now() - started
    });
  }
};
