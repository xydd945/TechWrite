/* DigWriter · HDL 综合 Worker
 *
 * 把「Verilog 源码 → DigitalJS 网表」整条链放在 worker 里跑，主线程只负责画。
 * 综合配方（哪几个 pass、为什么）与日志解析在 hdl-synth.script.js，这里只做
 * 「收消息 → 调 yosys → 回包」，好让 Node 侧能引同一份配方做真管道测试。
 *
 * 日志用 yosys 自己的 `tee -o synth.log` 抓（不靠捕获 stdout）：
 * 成功失败都会落到虚拟文件系统里，失败时用来把 ERROR 行回显到面板状态条。
 */
import './engine-assets.js';
import { runYosys, version as yosysVersion } from '../vendor/hdl/yosys/bundle.js';
import { yosys2digitaljs } from '../vendor/hdl/yosys2digitaljs.js';
import { buildScript, pickMessage, prepareNetlist, sourcesToTree, stripAnsi, slangList, classicPath } from './hdl-synth.script.js';
import { preprocessSource, findSvPackages } from './hdl-preprocess.js';
import { elaborate } from './hdl-elaborate.js';
const sourceCache = new Map();

async function analyze(req) {
  try {
    const sources=req.sources.map(f=>{
      if (typeof f.text==='string') return f;
      const cached=sourceCache.get(f.rel);
      if (!cached) throw Error('需要重新读取工程，' + f.rel);
      return {rel:f.rel,text:cached.text};
    });
    const result=await elaborate(sources,req.top,runYosys,sourceCache);
    self.postMessage({id:req.id,ok:true,result});
  } catch(err) {
    sourceCache.clear();
    self.postMessage({id:req.id,ok:false,error:err?.message||String(err)});
  }
}

self.onmessage = async function (ev) {
  var req = ev.data || {};
  if (req.kind==='analyze') return analyze(req);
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
  var slang=false;
  try {
    var relOf = function (f, i) {
      return String(f.rel || f.name || ('source' + i + '.v'))
        .replace(/\\/g, '/').replace(/^\/+/, '');
    };
    var names = sources.map(relOf);
    slang = req.frontend==='slang' || (req.frontend!=='classic' &&
      (!names.every(classicPath) || findSvPackages(sources).length>0));
    /* 送进 Yosys 之前先做一遍 real 消解：real'()／real 变量／$ceil(real 参数)
     * 这一版 Yosys 都吃不下，折出来的值记在 notes 里，跟日志一起回给面板。 */
    var notes = [];
    var fsFiles = sourcesToTree(sources.map(function (f, i) {
      var rel = relOf(f, i);
      if (slang) return {rel:rel,text:f.text};
      var pre = preprocessSource(f.text);
      if (pre.changed) {
        notes.push('── ' + rel + ' ──');
        pre.notes.forEach(function (n) { notes.push(n); });
      }
      return { rel: rel, text: pre.text };
    }));
    var device = req.device === 'xc7' ? 'xc7' : 'generic';
    if (slang) fsFiles['design.f']=slangList(names);
    var units=names.filter(n=>!/\.s?vh$/i.test(n));
    fsFiles['run.ys'] = buildScript(req.top || '', units.length?units:names, { device: device, slang: slang, allNames: names });
    notes.push(slang?'SystemVerilog · Slang':'Verilog · Yosys');
    var files = await runYosys(['-q', '-p', 'tee -o synth.log script run.ys'], fsFiles);
    var log = stripAnsi(files['synth.log'] || '');
    if (notes.length) log = '── 综合前端 ──\n' + notes.join('\n') + '\n\n' + log;
    var raw = files['out.json'];
    if (!raw) throw Object.assign(Error('没有产出网表'),{files:files});
    var json = JSON.parse(stripAnsi(raw));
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
      frontend: slang?'slang':'classic',
      notes: notes.concat(convNotes),
      yosys: yosysVersion
    });
  } catch (err) {
    var failedLog = stripAnsi((err && err.files && err.files['synth.log']) || '');
    var baseLog = failedLog || String(err && err.stack ? err.stack : err);
    var diag = '';
    try {
      const rows=JSON.parse(stripAnsi(err.files?.['diag.json'])||'[]');
      diag=rows.filter(d=>d.severity==='error').map(d=>[d.location,d.message].join(' ')).join('\n');
    } catch(_) {}
    self.postMessage({
      id: id,
      ok: false,
      error: diag.split('\n')[0] || (err?.xilinxUnsupported ? String(err.message) : '') || pickMessage(failedLog) || err?.message || '综合失败',
      log: (diag?diag+'\n':'')+baseLog,
      ms: Date.now() - started
    });
  }
};
