/* DigWriter · HDL IDE 面板（本地综合 + 本地电路图）
 *
 * 这个面板不再嵌别人的网站：Verilog 代码写在左栏，Yosys 以 WASM 形式在 worker 里
 * 综合，DigitalJS 把网表画成可点开的电路图。改代码 → 自动综合 → 电路图自动更新，
 * 断网也能用。
 *
 * 三件事决定了实现方式，写在这里免得以后有人「顺手优化」掉：
 *
 *   ① 综合放 worker（js/hdl-synth.worker.js）。yosys.core.wasm 有 80MB 量级，
 *      首次编译加综合约 1–2 秒；放主线程会让整个编辑器卡住。
 *   ② digitaljs 的 2.4MB bundle 懒加载。面板多数时间不看电路图，没必要在启动时
 *      解析；第一次切到「电路图」或第一次综合成功时才注入 <script>。
 *   ③ 自动综合要防抖，并且只在面板真的可见时跑——停靠区里隐藏的面板不应该烧 CPU。
 *
 * 依赖都在 ui/vendor/hdl/ 下，版本与许可证见那里的 README.md。
 */
'use strict';
window.SF = window.SF || {};
window.SF.hdl = (function () {
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  var STORE_PROJECT = 'sf-hdl-project';   /* 工程里列着的源文件：[{path,name,text?}] */
  var STORE_TAB = 'sf-hdl-tab';
  var STORE_EXAMPLE = 'sf-hdl-example';
  var STORE_SETTINGS = 'sf-hdl-settings';
  var SYNTH_DEBOUNCE = 900;
  var DIGITALJS_SRC = 'vendor/hdl/digitaljs/main.js';
  var wavePorts=window.SF.hdlWave;
  var STEP_MS_DEFAULT = 120;  /* 每拍之间的间隔（毫秒）：一拍 = 翻一次 clk + 记一行 */
  var PUMP_MAX = 48;          /* 一次最多推引擎几轮，够把整条组合链走到底 */
  var ZOOM_MIN = -12;         /* 缩放档位：digitaljs 自己用 pow(1.1, n)，±12 ≈ 0.32–3.1 倍 */
  var ZOOM_MAX = 12;

  /* 设置：默认「点了才跑」——写完代码按「综合并仿真」，综合完直接开仿真并把波形画出来。
   * 想要老式的自动综合，在设置里勾上即可（防抖仍是 900ms，且面板不可见时不跑）。 */
  var storeName = STORE_SETTINGS, activeRoot = '';
  function defaults() {return {project: [], top:'', frontend:'auto', checker:'wasm', device: 'generic', auto: false, clock: true, clockPort:'', resetPort:'', resetPolarity:'auto', samples: 120, withInputs: true, period: STEP_MS_DEFAULT, trace: false, waveUnit: 'cycle', waveLabelW: 78, wavePalette: 'classic', waveOrder: [] };}
  var settings = defaults();

  var EXAMPLES = {
    blinker: {
      title: '分频计数（D 触发器）',
      code: [
        '// 4 位计数器：每个时钟上升沿加一，rst 同步清零。',
        '// 综合后可以看到 Dff + 加法器展开成的位级门电路。',
        'module blinker(input clk, input rst, output reg [3:0] cnt);',
        '  always @(posedge clk)',
        '    if (rst) cnt <= 4\'d0;',
        '    else     cnt <= cnt + 4\'d1;',
        'endmodule',
        ''
      ].join('\n')
    },
    mux: {
      title: '四选一多路器',
      code: [
        '// 纯组合逻辑：一个 case 语句会综合成树状的多路选择器。',
        'module mux4(input [1:0] sel, input [7:0] a, b, c, d, output reg [7:0] y);',
        '  always @* begin',
        '    case (sel)',
        '      2\'d0: y = a;',
        '      2\'d1: y = b;',
        '      2\'d2: y = c;',
        '      default: y = d;',
        '    endcase',
        '  end',
        'endmodule',
        ''
      ].join('\n')
    },
    fsm: {
      title: '三段式状态机',
      code: [
        '// 简单状态机：IDLE → RUN → DONE，周期性回到 IDLE。',
        'module seq(input clk, input rst, output reg busy, output reg done);',
        '  localparam IDLE = 2\'d0, RUN = 2\'d1, DONE = 2\'d2;',
        '  reg [1:0] state;',
        '  reg [3:0] cnt;',
        '  always @(posedge clk) begin',
        '    if (rst) begin',
        '      state <= IDLE; cnt <= 4\'d0;',
        '    end else begin',
        '      case (state)',
        '        IDLE: state <= RUN;',
        '        RUN:  if (cnt == 4\'d9) begin cnt <= 4\'d0; state <= DONE; end',
        '              else cnt <= cnt + 4\'d1;',
        '        default: state <= IDLE;',
        '      endcase',
        '    end',
        '  end',
        '  always @* begin',
        '    busy = (state == RUN);',
        '    done = (state == DONE);',
        '  end',
        'endmodule',
        ''
      ].join('\n')
    },
    counter8: {
      title: '八位加法器',
      code: [
        '// 纯组合：观察 8 位加法怎么被 techmap 展开成全加器链。',
        'module adder8(input [7:0] a, b, output [7:0] sum, output cout);',
        '  assign {cout, sum} = a + b;',
        'endmodule',
        ''
      ].join('\n')
    }
  };

  var $ = function (id) { return document.getElementById(id); };
  var el = {};
  var worker = null;
  var drawing = 0;           /* 已挂载、仍等布局回包的电路 */
  var seq = 0;
  var pending = 0;            /* 最近一次发出的综合请求 id */
  var debounceTimer = 0;
  var lastSynthSig = '';      /* 上次成功综合时的「源文件清单 + 内容」指纹，判断有没有真的改 */
  var pendingSig = '';        /* 发出去那一版的指纹，成功后落到 lastSynthSig */
  var circuit = null;
  var paper = null;
  var simOn = false;          /* 仿真意图态：按下运行/暂停立刻翻转，不等 worker 回话 */
  var fitPending = false;
  var paperRO = null;         /* 监听宿主尺寸变化；面板拖宽／窗口缩放后重设画布 */
  var djLoading = null;
  var styledDj = null;        /* 已做过可读性调整的 digitaljs 全局对象 */
  var state = { status: 'idle', text: '就绪', meta: '', error: '', log: '', stats: null };
  var cur = 'code',compactWave=false;
  /* 波形：每拍一行采样，signals 决定画哪些道（顶层输入／输出）。 */
  var wave = {
    signals: [], samples: [], lastTick: -1, full: false, netlist: null, view: null,
    opts: Object.create(null),          /* 每道信号的显示选项：{bus, radix, analog, hidden}，按信号名记 */
    rows: [],          /* 上一帧每道信号占的纵向区间，右键靠它认出点了哪一道 */
    order: []          /* 信号名的手工顺序（拖拽得到），换电路后按名字恢复 */
  };
  var lab=null;
  var waveCellCache=new Map();
  var waveSvgEl = null;            /* 当前那张波形 svg，复制时按它克隆 */
  var driver = {};                /* 端口 → 驱动它的器件：见 buildDriverIndex */
  var stepTimer = null;           /* 自己在推节拍：见 startSim／stepOnce */

  function panelIsVisible() {
    try { return !!(el.panel && el.panel.getClientRects().length); } catch (e) { return false; }
  }
  function toast(msg) {
    try { if (window.SF && SF.toast) SF.toast(msg); } catch (e) { /* 没有 toast 就算了 */ }
  }
  function readStore(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeStore(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 存储被禁就只记内存 */ }
  }

  /* ---------- 状态条 ---------- */
  /* 面积：Xilinx 目标下把映射前的器件计数收成一行（LUT ×n · FF ×n · CARRY ×n）。
   * 通用目标下 worker 不给 area，返回空串，状态行保持原样。 */
  function areaLine(area) {
    if (!area) return '';
    var lut = 0, ff = 0, carry = 0, other = 0;
    Object.keys(area).forEach(function (t) {
      var n = area[t] || 0;
      if (/^LUT[1-9]$/.test(t)) lut += n;
      else if (/^FD(RE|SE|CE|PE)$/.test(t)) ff += n;
      else if (/^CARRY[48]$/.test(t)) carry += n;
      else other += n;
    });
    var parts = [];
    if (lut) parts.push('LUT ×' + lut);
    if (ff) parts.push('FF ×' + ff);
    if (carry) parts.push('CARRY ×' + carry);
    if (other) parts.push('其它 ×' + other);
    return parts.join(' · ');
  }

  function syncBusy() {
    var busy=state.status==='running' || !!state.rendering;
    if ($('hdl-cancel-synth')) $('hdl-cancel-synth').hidden=!busy;
    if (el.status) el.status.setAttribute('aria-busy',String(busy));
  }

  function setStatus(status, text, meta) {
    state.status = status;
    state.text = text || '';
    state.meta = meta || '';
    syncBusy();
    if (el.statusText) el.statusText.textContent = state.text;
    if (el.statusMeta) state.meta ? (el.statusMeta.textContent = state.meta) : (el.statusMeta.textContent = '');
    if (el.status) {
      el.status.setAttribute('data-state', status);
    }
  }
  function setLog(text, open) {
    state.log = text || '';
    if (!el.log) return;
    el.log.textContent = state.log;
    if (open) el.log.classList.remove('hidden');
  }

  /* ---------- 设置 ---------- */
  function readSettings() {
    try {
      var raw = JSON.parse(localStorage.getItem(storeName) || 'null');
      if (raw && typeof raw === 'object') {
        settings.project = normalizeProject(raw.project);
        settings.top = typeof raw.top==='string'?raw.top:'';
        settings.device = raw.device==='xc7'?'xc7':'generic';
        settings.auto = raw.auto===true;
        settings.frontend = ['classic','slang'].includes(raw.frontend)?raw.frontend:'auto';
        settings.checker = raw.checker==='cli'?'cli':'wasm';
        settings.clock = raw.clock !== false;
        settings.clockPort=typeof raw.clockPort==='string'?raw.clockPort:'';
        settings.resetPort=typeof raw.resetPort==='string'?raw.resetPort:'';
        settings.resetPolarity=['high','low'].includes(raw.resetPolarity)?raw.resetPolarity:'auto';
        settings.withInputs = raw.withInputs !== false;
        settings.trace = raw.trace === true;
        var n = parseInt(raw.samples, 10);
        if (isFinite(n)) settings.samples = Math.max(20, Math.min(600, n));
        var ms = parseInt(raw.period, 10);
        if (isFinite(ms)) settings.period = Math.max(20, Math.min(2000, ms));
        settings.waveUnit = (raw.waveUnit === 'ms' || raw.waveUnit === 's') ? raw.waveUnit : 'cycle';
        settings.waveOrder = Array.isArray(raw.waveOrder)
          ? raw.waveOrder.filter(function (n) { return typeof n === 'string' && n; })
          : [];
        var lw = parseInt(raw.waveLabelW, 10);
        if (isFinite(lw)) settings.waveLabelW = clampLabelW(lw);
        settings.wavePalette = WAVE_PALETTES[raw.wavePalette] ? raw.wavePalette : 'classic';
      }
    } catch (e) { /* 脏数据用默认值 */ }
    return settings;
  }
  function writeSettings() {
    if (SF.hdlFiles && !activeRoot && SF.api?.available) return;
    try {localStorage.setItem(storeName,JSON.stringify(settings));}
    catch (err) {toast('HDL 工程设置未保存，请导出清单，'+err.message);}
  }

  // Keep the previous global record intact for rollback. Only the first
  // workspace gets a copy, and only after a round trip verifies it.
  function activateWorkspace(root) {
    if (!root || !SF.hdlFiles) return;
    var key=SF.hdlFiles.key(root).replace(/\/+$/,'');
    if (activeRoot===key) return;
    invalidateProject(true);
    SF.hdlEngine?.dispose();
    SF.slang?.clear();
    activeRoot=key;
    storeName=STORE_SETTINGS+':v2:'+key;
    undoList=null;
    try {undoList=JSON.parse(localStorage.getItem(storeName+':undo')||'null');} catch(_) {}
    if ($('hdl-undo-list')) $('hdl-undo-list').hidden=!Array.isArray(undoList?.project);
    if ($('hdl-proj-filter')) $('hdl-proj-filter').value='';
    settings=defaults();
    var blank=true;
    try {
      var owner=STORE_SETTINGS+':owner';
      var legacy=localStorage.getItem(STORE_SETTINGS);
      blank=localStorage.getItem(storeName)==null;
      if (legacy && (!localStorage.getItem(owner)||localStorage.getItem(owner)===key) && blank) {
        JSON.parse(legacy);
        localStorage.setItem(storeName,legacy);
        if (localStorage.getItem(storeName)!==legacy) throw Error('设置校验失败');
        localStorage.setItem(owner,key);
        blank=false;
      }
    } catch (err) {toast('HDL 旧清单仍保留，迁移失败，'+err.message);}
    readSettings();
    if (blank) {
      var sample=readStore(STORE_EXAMPLE,'blinker');
      if (!EXAMPLES[sample]) sample='blinker';
      settings.project=[{path:'',name:sample+'.v',text:EXAMPLES[sample].code,virtual:true,sample:true}];
    }
    SF.hdlWorkflow?.reset();
    if (el.top) el.top.value=settings.top;
    traceOn=settings.trace;
    syncSettingsUi();
    renderProject();
    setStatus('idle','就绪');
    setLog('',false);
    if (cur==='design'&&panelIsVisible()||SF.hdlPanels?.ready()&&SF.dock.isPanelVisible('lab-design')) SF.hdlDesign?.open();
  }
  // One request owns source reads, synthesis, layout, first paint and
  // cancellation. The previous completed diagram remains usable until swap.
  let buildSession=null,stagingScene=null;
  function completeBuild(id,error){
    if(!buildSession||id!==buildSession.id)return;
    const {job,options}=buildSession;buildSession=null;
    const progress=$('hdl-scene-progress');if(progress)progress.hidden=true;
    if(error){
      if(error.name==='AbortError')job?.invalidate(error.message);
      else job?.fail(error);
      options?.reject?.(error);
    }else{
      job?.done();options?.resolve?.({stats:state.stats,log:state.log,layout:state.layout});
    }
  }
  function reportBuild(id,processed,stage){
    if(buildSession?.id!==id||pending!==id)return;
    const update={stage,processed,total:100};
    if(buildSession.percent>processed)return;
    buildSession.percent=processed;
    buildSession.job?.update(update);
    buildSession.options?.progress?.(update);
    const block=$('hdl-scene-progress');
    if(block){
      block.hidden=false;
      block.querySelector('progress').value=processed;
      block.querySelector('span').textContent=stage+' · '+processed+'%';
    }
    if(!block&&el.statusText)el.statusText.textContent=stage;
  }
  function startBuild(id,options){
    const job=options?.progress?null:SF.jobs?.start({title:'HDL 原理图',stage:'读取工程源文件',panel:'lab-flow',
      owner:'hdl.synthesis',version:id,processed:0,total:100,cancel:()=>{if(pending===id&&buildSession?.id===id)cancelSynth('已取消综合')}});
    buildSession={id,job,options,percent:0};
    reportBuild(id,2,'读取工程源文件');
  }
  function generate({simulate=false,progress,top,backend,steps,automatic}={}){
    return new Promise((resolve,reject)=>{
      const start=synthNow(true,simulate,{progress,resolve,reject,top,backend,steps,automatic});
      Promise.resolve(start).then(ok=>{if(!ok)reject(Error(state.text||'无法开始综合'))},reject);
    });
  }
  function createScene(msg){
    const sourceList=(pendingSig?.sources||[]).map(s=>s.rel||s.name);
    const sourcePaths=(SF.hdlWorkflow?.selected()||settings.project).map(f=>f.path||'');
    const viewer=SF.hdlScene.create(el.paper,msg.scenePort,{
      progress:(percent,label)=>reportBuild(msg.id,percent,label),
      locate({file,line}){
        const idx=sourceList.indexOf(file);
        if(idx<0||!sourcePaths[idx]){toast(file+' · 第 '+line+' 行');return}
        SF.appActions.openDocAtLine(absPath(sourcePaths[idx]),Math.max(0,line-1),{kind:'hdl'});
      },
      drive(id){
        const sig=wave.signals.find(sig=>sig.id===id);
        if(circuit!==viewer||wave.trace)return toast('请先切回当前电路的实时波形');
        if(sig)traceSource.driveSignal(sig);
      },
      failed(error){
        if(circuit!==viewer)return;
        stopSim();setStatus('error',error.message);toast(error.message);
      }
    });
    return viewer;
  }
  function earlyScene(id,port){
    if(id!==pending||!buildSession){port.close();return}
    const fail=e=>{
      if(id!==pending)return;
      completeBuild(id,e);cancelSynth('原理图生成失败');
      setStatus('error',e.message);
    };
    try{
      const viewer=stagingScene=createScene({id,scenePort:port});
      viewer.ready.then(()=>{
        if(id!==pending||stagingScene!==viewer)return;
        viewer.mount();
        if(el.statusText)el.statusText.textContent='RTL 可浏览，门级图正在生成';
        updateSimButtons();
        if(cur==='project'&&panelVisibleForFlow()&&!buildSession?.options?.automatic)show('graph');
      }).catch(fail);
    }catch(error){fail(error)}
  }
  function panelVisibleForFlow(){
    return SF.dock?.isPanelVisible?.('lab-flow');
  }
  async function mountScene(msg){
    reportBuild(msg.id,73,'建立原理图索引');
    const viewer=msg.preview?stagingScene:(stagingScene=createScene(msg));
    if(!viewer)throw Error('绘图线程已取消');
    try{
      await viewer.ready;
      if(!await viewer.complete)throw Error('绘图线程未能完成布局');
      if(msg.id!==pending||stagingScene!==viewer){viewer.shutdown();return}
      destroyCircuit();
      circuit=viewer;paper=viewer.paper;viewPin=null;fitPending=false;
      state.layout='canvas-worker';
      viewer.mount();
      resetWave(msg.netlist);updateSimButtons();
    }finally{if(stagingScene===viewer){stagingScene=null;updateSimButtons()}}
  }
  function interruptDrawing() {
    stagingScene?.shutdown();stagingScene=null;
    if(buildSession)completeBuild(buildSession.id,new DOMException('综合任务已取消','AbortError'));
    state.rendering=false;
    if (drawing) {
      SF.hdlLayout?.reset();
      destroyCircuit();
      lastSynthSig='';
    }
    syncBusy();updateSimButtons();
  }
  function cancelSynth(reason) {
    pending=++seq;
    pendingSig='';
    state.autoSim=false;
    var busy=state.status==='running' || state.rendering;
    interruptDrawing();
    clearTimeout(debounceTimer);
    SF.hdlEngine?.cancel('synth');
    if (busy) setStatus('idle',reason);
  }
  function invalidateProject(full) {
    cancelSynth('工程已更改');
    pendingSig=lastSynthSig='';
    state.autoSim=false;
    SF.hdlDesign?.invalidate();
    setStatus('idle',settings.project.length
      ? (circuit && !full ? '工程已变更，当前显示上次综合结果' : '工程已就绪，等待综合')
      : '工程已清空');
    if (full) {
      SF.hdlFiles?.reset();
      SF.hdlLayout?.reset();
      destroyCircuit();
      wave.netlist=null;
      resetWave(null);
      state.stats=null;
    }
  }
  /* 把设置回填到控件上（初始化和外部改动都走这里）。 */
  function syncSettingsUi() {
    if ($('hdl-frontend')) $('hdl-frontend').value=settings.frontend;
    if ($('hdl-checker')) $('hdl-checker').value=settings.checker;
    if (el.device) el.device.value = settings.device === 'xc7' ? 'xc7' : 'generic';
    if (el.setAuto) el.setAuto.checked = settings.auto === true;
    if (el.setClock) el.setClock.checked = settings.clock !== false;
    syncPortControls();
    if (el.setInputs) el.setInputs.checked = settings.withInputs !== false;
    if (el.setTrace) el.setTrace.checked = settings.trace === true;
    if (el.setSamples) el.setSamples.value = String(settings.samples);
    if (el.setPeriod) el.setPeriod.value = String(settings.period);
  }

  /* ---------- 波形 ---------- */
  /* 从网表里挑出顶层端口：Input / Output 器件，带名字与位宽。
   * 内部信号不进波形——一张 8 位计数器有几十根内部线，画出来没人看。 */
  function collectSignals(netlist) {
    var devices = (netlist && netlist.devices) || {};
    var out = [];
    Object.keys(devices).forEach(function (id) {
      var d = devices[id] || {};
      var dir = d.type === 'Input' ? 'in' : (d.type === 'Output' ? 'out' : '');
      if (!dir) return;
      var name = typeof d.net === 'string' && d.net ? d.net : (d.label || id);
      out.push({ id: id, name: name, dir: dir, bits: Number.isSafeInteger(+d.bits) && +d.bits>0 ? +d.bits : 1 });
    });
    /* 稳定顺序：输入在前（clk / rst），输出在后，同组按名字。 */
    out.sort(function (a, b) {
      if (a.dir !== b.dir) return a.dir === 'in' ? -1 : 1;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });
    return out;
  }

  /* 连线索引：谁在驱动某个端口。网表里的连线是 {to:{id,port}, from:{id,port}}。 */
  function buildDriverIndex(netlist) {
    var idx = Object.create(null);
    var conns = (netlist && netlist.connectors) || [];
    for (var i = 0; i < conns.length; i += 1) {
      var c = conns[i] || {};
      if (!c.to || !c.from) continue;
      idx[c.to.id + '.' + c.to.port] = { id: c.from.id, port: c.from.port };
    }
    return idx;
  }

  /* 顺着连线往回找真正算出来的那一位。
   * Output 和 BusGroup 只是壳：worker 只把电平写进实打实的门／触发器的
   * outputSignals，壳上的 in 永远是 x。所以多位的输出要从总线各位的驱动源
   * 逐位拼回来，否则波形上就是四条空线。 */
  /* 网表里这个器件声明了多少位。回溯连线时要拿它跟目标位宽对表：
   * BusSlice 的驱动源是**整条**总线，按 1 位读回来只会拿到总线的最低位 ——
   * 波形上四条道读同一根线，数值看着乱跳（实测 cnt 读出 13/0/4/14/9 就是这个）。 */
  function devBits(id) {
    /* 拿不到就当不知道（0）：宁可按老路试一次，也不要因为查不到位宽就判死。 */
    try {
      var d = wave.netlist && wave.netlist.devices && wave.netlist.devices[id];
      if (d && d.bits) return d.bits;
      var cell = cellFor(id);
      var b = cell && typeof cell.get === 'function' ? cell.get('bits') : null;
      return b || 0;
    } catch (e) { return 0; }
  }

  function bitsFromCell(cellId, port, width, depth) {
    if ((depth || 0) > 8) return null;
    var cell = cellFor(cellId);
    if (!cell) return null;
    var own = null;
    try {
      var sigs = cell.get('outputSignals');
      own = sigs && sigs[port] != null ? bitsToArray(sigs[port], width) : null;
    } catch (e) { own = null; }
    /* 只有「拿得出确定值」才算数，壳上的电平是 xxxx —— 长度对、值全未知，
     * 按长度判断就直接交回四条空线，波形永远是直的。 */
    var hasUnknown = false;
    if (own && own.length === width) {
      for (var u = 0; u < own.length; u += 1) {
        if (own[u] == null) { hasUnknown = true; break; }
      }
      if (!hasUnknown) return own;
    }
    /* 没有确定电平：是壳，顺着连线找真正的驱动源。
     * 两种壳：Output 只有一根 in 线，整条总线从那儿进来；
     * 总线壳是一位一根（in0/in1/…），要逐位拼。 */
    var whole = driver[cellId + '.in'];
    if (whole && (devBits(whole.id) || width) === width) {
      var got = bitsFromCell(whole.id, whole.port, width, (depth || 0) + 1);
      if (got) return got;
    }
    var out = [];
    var ok = true;
    for (var i = 0; i < width; i += 1) {
      var from = driver[cellId + '.in' + i];
      if (!from || (devBits(from.id) || 1) !== 1) { ok = false; break; }
      var one = bitsFromCell(from.id, from.port, 1, (depth || 0) + 1);
      if (!one) { ok = false; break; }
      out.push(one[0]);
    }
    if (ok) return out;
    return own;   /* 找不着驱动源就把自己那份（可能是 x）交出去，别把信息丢掉 */
  }

  /* 拿一个器件的 joint cell。
   * 坑：网表里的器件 id 是 "3" 这种，joint 图的 cell id 未必同名（有的版本带前缀），
   * 直接 getCell(id) 会静默拿到 null，波形就成了一条平线。所以先按 id 取，
   * 取不到再按 id 扫一遍图里的 cell。 */
  function cellFor(id) {
    var g = circuit && circuit._graph;
    if (!g || typeof g.getCell !== 'function') return null;
    if (waveCellCache.has(id)) return waveCellCache.get(id);
    function remember(cell) {waveCellCache.set(id,cell);return cell;}
    /* DigitalJS 画图时给器件 id 加了 "dev" 前缀，网表里没有 —— 两种写法都试。 */
    var keys = [String(id), 'dev' + id, String(id).replace(/^dev/, '')];
    for (var k = 0; k < keys.length; k += 1) {
      var cell = null;
      try { cell = g.getCell(keys[k]); } catch (e) { cell = null; }
      if (cell) return remember(cell);
    }
    var cells = [];
    try { cells = (typeof g.getCells === 'function' ? g.getCells() : []) || []; } catch (e) { cells = []; }
    for (var i = 0; i < cells.length; i += 1) {
      var c = cells[i];
      if (!c) continue;
      var cid = c.id;
      if (typeof c.get === 'function') {
        var stored = c.get('id');
        if (stored != null && keys.indexOf(String(stored)) >= 0) return remember(c);
      }
      if (cid != null && keys.indexOf(String(cid)) >= 0) return remember(c);
    }
    return null;
  }

  /* DigitalJS 的电平是它自己的 Vector3vl（四态：-1 是 0、1 是 1、0 是 x、z 另存），
   * 不是布尔数组。直接 bits[i] 拿到 undefined，把 -1 当布尔又会读成真 ——
   * 两种错都会让波形变成一条假的平线。 */
  function vlToArray(vl, width) {
    var arr = null;
    try { arr = vl.toArray(); } catch (e) { arr = null; }
    if (!Array.isArray(arr)) return null;
    var out = [];
    for (var i = 0; i < width; i += 1) {
      var v = arr[i];
      out.push(v === 1 ? 1 : (v === -1 ? 0 : null));
    }
    return out;
  }

  /* 普通布尔／数组（测试桩和少数器件）按 0/1 语义翻。 */
  function bitsToArray(bits, width) {
    var out = [];
    var i;
    if (bits == null) return null;
    if (typeof bits === 'boolean') return [bits ? 1 : 0];
    if (typeof bits === 'number') return [bits ? 1 : 0];
    if (Array.isArray(bits)) {
      for (i = 0; i < width; i += 1) {
        var v = bits[i];
        out.push(v === true || v === 1 ? 1 : (v === false || v === 0 ? 0 : null));
      }
      return out;
    }
    if (typeof bits.toArray === 'function') return vlToArray(bits, width);
    return null;
  }

  /* 取一个器件自己那一路信号：输入器件看它往外的 outputSignals.out，
   * 输出器件看它从外的 inputSignals.in（getOutput() 在输入器件上常常是空的）。 */
  /* 读一个器件的当前电平；读不到就是未知（null）。 */
  function readSignal(sig) {
    var got = bitsFromCell(sig.id, sig.dir === 'in' ? 'out' : 'in', sig.bits, 0);
    /* 引擎有时把输入读回 x（Vector3vl 的四态），但我们推过什么自己是知道的。 */
    if (got) {
      var unknown = false;
      for (var i = 0; i < got.length; i += 1) if (got[i] == null) { unknown = true; break; }
      if (!unknown) return got;
    }
    var driven = wave.drive && wave.drive[sig.id];
    if (driven) return driven.slice();
    return got;
  }

  /* 样本按最低位在前存储。仅在交给 DigitalJS 的二进制文本时翻转。 */
  function driveInput(sig, bits) {
    const force=wave.forces?.get(sig.id);
    if(force)bits=force.bits;
    if(circuit?.fast){
      circuit.drive(sig.id,bits);
      if(wave.drive)wave.drive[sig.id]=bits.slice();
      return true;
    }
    var cell = cellFor(sig.id);
    if (!cell) return false;
    var cur = null;
    try { cur = cell.get('outputSignals').out; } catch (e) { cur = null; }
    var Ctor = cur && cur.constructor;
    if (!Ctor || typeof Ctor.fromString !== 'function') return false;
    var vl = null;
    try { vl = Ctor.fromString(sig.bits + "'b" + bits.slice().reverse().join('')); } catch (e) { vl = null; }
    if (!vl) return false;
    /* 必须走 Input 器件自己的 setInput：它会 set("outputSignals")，
     * WorkerEngine 监听这个变化并给 worker 发 changeInput —— 仿真那边才吃到。
     * circuit.setInput() 只改主线程这份模型，worker 里那份永远是 x。 */
    var ok = false;
    try {
      if (typeof cell.setInput === 'function') { cell.setInput(vl); ok = true; }
    } catch (e) { ok = false; }
    if (!ok && circuit && typeof circuit.setInput === 'function') {
      try { circuit.setInput(sig.id, vl); ok = true; } catch (e) { ok = false; }
    }
    if (ok && wave.drive) wave.drive[sig.id] = bits.slice();
    return ok;
  }

  /* 开跑前把顶层输入按到 0：DigitalJS 的输入初值是 x，不按下去的话
   * rst 看着像高电平，计数器永远不动 —— 用户点了运行却什么都没有。 */
  function zeroInputs() {
    for (var i = 0; i < wave.signals.length; i += 1) {
      var sig = wave.signals[i];
      if (sig.dir !== 'in') continue;
      var zeros = [];
      for (var b = 0; b < sig.bits; b += 1) zeros.push(0);
      driveInput(sig, zeros);
    }
  }

  let storedLive=null,traceWorker=null;
  function valueAt(row,i){
    const sig=wave.signals[i];
    const patch=row.v?.[i];
    return patch===undefined && sig?.net ? SF.vcd.read(sig,row.t) : patch;
  }
  function toIndex(t){return wave.trace?Math.max(0,SF.vcd.index(wave.trace.times,t)):Math.floor(t);}
  function liveWave(redraw=true){
    SF.jobs?.release('hdl.vcd');
    traceWorker?.terminate();traceWorker=null;
    if($('trace-state'))$('trace-state').textContent='';
    if(!storedLive)return;
    Object.assign(wave,storedLive,{trace:null});storedLive=null;
    $('trace-live').hidden=true;
    lab?.reset();newRecording();
    if(redraw){updateSimButtons();renderWave();setWaveHint();}
  }
  // Analysis tools request only the lanes that they use. A VCD column
  // stays sparse, including all four states, until that lane has been edited.
  let traceSerial=0;
  function newRecording() {
    cancelWaveZoom?.();
    traceSerial++;
    SF.scope?.bind(traceSerial);
  }
  function traceInfo(){
    return {id:traceSerial,signals:wave.signals,from:wave.trace?.from??0,to:wave.trace?.to??wave.samples.at(-1)?.t??0,
      count:wave.trace?.available??wave.samples.length,native:wave.trace?.native,base:wave.trace?.base||0n,
      seconds:wave.trace?.seconds||0,unit:wave.trace?.unit||'tick',name:wave.trace?.name||'内置仿真',
      origin:wave.trace?.origin||'simulation',stream:wave.trace?.stream,offline:!!wave.trace&&!wave.trace.stream,running:wave.trace?.stream?!!wave.trace.running:!!simOn,active:SF.hdlPanels?.ready()?SF.dock.isPanelVisible('hdl'):cur==='wave',circuit:!!circuit};
  }
  function traceSnapshot(names){
    const pick=names?new Set(names):null;
    const record=traceInfo(),signals=[];
    for(let i=0;i<wave.signals.length;i++){
      const s=wave.signals[i];
      if(pick&&!pick.has(s.name))continue;
      const {name,bits,scope,reference,dimensions,dir}=s;
      let net=s.net;
      if(!net||s.patched){
        const at=[],values=[];
        for(const row of wave.samples){
          let text;
          if(s.net&&row.v?.[i]===undefined)text=SF.vcd.word(s,row.t);
          else {
            const value=valueAt(row,i);
            text=value?Array.from(value,b=>b===1?'1':b===0?'0':b==='z'?'z':'x').reverse().join(''):'x';
          }
          if(values.at(-1)!==text){at.push(row.t);values.push(text);}
        }
        net={at,values};
      }
      signals.push({name,bits,scope,reference,dimensions,dir,net});
    }
    return {...record,signals};
  }
  // A recording owns the browser list; the sampling array always contains
  // every signal. Old display snapshots used only the per-signal hidden flag.
  function roster(start,order,initialIndices){
    const api=SF.waveRoster;
    if(!api)return null;
    const prior=wave.roster;
    if(!prior||start||order||prior.signals!==wave.signals||prior.opts!==wave.opts||prior.length!==wave.signals.length){
      if(!start&&!order&&prior?.signals===wave.signals&&prior.opts===wave.opts){
        order=prior.indices.map(i=>wave.signals[i]?.name).filter(Boolean);
      }
      wave.roster=new api.Roster(wave.signals,wave.opts,{start,order,initialIndices});
    }
    return wave.roster;
  }
  function changeLanes(names,action='add',focus=true){
    const list=roster();
    if(list)list.change(names,action);
    else{
      if(action==='replace')for(const s of wave.signals)laneOpts(s.name).hidden=true;
      for(const name of names)laneOpts(name).hidden=action==='remove';
    }
    if(action!=='remove'){
      SF.collections?.reveal(names);
      if(el.waveFilter)el.waveFilter.value='';
      if(!settings.withInputs&&list&&names.some(n=>wave.signals[list.index(n)]?.dir==='in')){
        settings.withInputs=true;if(el.setInputs)el.setInputs.checked=true;
      }
    }
    if(action!=='add'&&list){
      const selected=SF.scope?.names()||[];
      const retained=selected.filter(name=>list.has(list.index(name)));
      if(retained.length!==selected.length)SF.scope.selectMany(retained);
    }
    wave.restoreTop=null;wave.reveal=focus&&action!=='remove'?names[0]:null;
    if(action==='replace'&&el.wave)el.wave.scrollTop=0;
    renderWave();setWaveHint();SF.workbench?.refresh();
  }
  function setRecording(data){
    const td=SF.traceData;
    if(!data?.signals?.length)throw Error('没有可用的波形信号');
    if(!data.times?.length){
      const times=Array.from(td.changes(data.signals));
      if(!times.length||times[0]>(data.from??0))times.unshift(data.from??0);
      if(data.to>times.at(-1))times.push(data.to);
      data={...data,times:Float64Array.from(times)};
    }
    if(traceWorker)SF.jobs?.release('hdl.vcd');
    traceWorker?.terminate();traceWorker=null;
    stopSim();closeWaveMenu();
    if(!storedLive)storedLive={...wave};
    const prepared=data.native&&data.prepared;
    const opts=prepared?.opts||Object.create(null);
    let longest=prepared?.longest||'';
    if(!prepared)for(const sig of data.signals){
      opts[sig.name]={bus:sig.bits>1};
      if(sig.name.length>longest.length)longest=sig.name;
    }
    if(settings.waveLabelW===WAVE_LABEL_W){
      const label=waveLabelFont(el.wave);
      data.autoLabelWidth=Math.ceil((label?.measureText(longest).width??longest.length*7)+18);
      if(!compactWave&&SF.dock?.contentMode?.())data.autoLabelWidth=Math.max(data.autoLabelWidth,Math.min(300,longest.length*8+22));
    }
    Object.assign(wave,{signals:data.stream?data.signals.slice():data.signals,trace:data,opts,view:data.initial??(data.from>0?{a:data.from,b:data.to}:null),full:false,order:[],
      samples:new SF.vcd.Timeline(data.times)});
    wave.reveal=null;wave.restoreTop=null;
    roster(data.initialSignals||SF.waveRoster?.initial(wave.signals),null,prepared?.indices);
    if(prepared)delete data.prepared;
    lab?.reset();
    if(el.waveFilter)el.waveFilter.value='';
    if(el.wave)el.wave.scrollTop=0;
    $('trace-live').hidden=false;
    $('trace-state').textContent=(data.name||'记录')+' · '+data.unit;
    newRecording();
    updateSimButtons();renderWave();setWaveHint();
    return traceSerial;
  }
  const traceSource={
    latest(name){
      const j=wave.signals.findIndex(s=>s.name===name),row=wave.samples.at(-1);
      if(j<0||!row||wave.trace?.native)return null;
      const value=valueAt(row,j);
      return value?Array.from(value,b=>b===1?'1':b===0?'0':b==='z'?'z':'x').reverse().join(''):null;
    },
    stream(data,follow,updated){
      if(!wave.trace||wave.trace!==data)return;
      for(const s of data.signals)if(!wave.opts[s.name]){
        if(!wave.signals.includes(s))wave.signals.push(s);
        wave.opts[s.name]={bus:s.bits>1,radix:s.signed?'signed':'hex',
          hidden:!!wave.roster&&wave.signals.length>SF.waveRoster.DEFAULT_COUNT};
      }
      if(follow&&wave.view){
        const span=wave.view.b-wave.view.a;
        wave.view=waveMath.clamp(waveSpanN(),Math.max(0,data.to-span),data.to);
      }
      if(updated)SF.scope?.sample(data.to);
      SF.scope?.paintSoon();setWaveHint();
    },
    forced:()=>wave.trace?[]:wave.signals.filter(s=>wave.forces?.has(s.id)).map(s=>s.name),
    control(op,name,text){
      if(!circuit||wave.trace||simOn)throw Error('请先暂停内置仿真');
      const signal=wave.signals.find(s=>s.name===name&&s.dir==='in');
      if(!signal)throw Error('内置引擎只允许驱动顶层输入');
      prepareInputs();
      const set=wave.forces??=new Map(),existing=set.get(signal.id);
      if(op==='write')return setPortValue(signal,text);
      if(op==='force'){
        const bits=wavePorts.parseDrive(text,signal.bits);
        const prior=existing?.prior||wave.drive?.[signal.id]?.slice()||readSignal(signal);
        if(!prior||prior.some(v=>v==null))throw Error('输入初值不确定，请先设置激励');
        set.set(signal.id,{bits,prior});
        if(!driveInput(signal,bits)){
          if(existing)set.set(signal.id,existing);else set.delete(signal.id);
          throw Error('强制赋值失败');
        }
      }else if(op==='release'){
        if(!existing)throw Error('此信号当前没有强制');
        set.delete(signal.id);
        if(!driveInput(signal,existing.prior)){set.set(signal.id,existing);throw Error('恢复输入失败');}
      }else throw Error('未识别的控制操作');
      pump();sampleWave();
    },
    resetHistory:()=>lab?.reset(),
    derive:(...args)=>lab.derive(...args),history:op=>lab.history(op),
    info:traceInfo,snapshot:traceSnapshot,open:setRecording,live:liveWave,render:renderWave,hint:setWaveHint,
    roster:()=>roster(),changeLanes,
    displayed:()=>wave.model?.groups.map(g=>g.signal.name)||[],
    captureDisplay(){
      const top=el.wave?.scrollTop||0;
      const line=wavePorts.rows(wave.model||measureLanes(),top,top+wavePorts.TOP+1)[0];
      const base=traceInfo().base, v=waveWindow();
      return {a:String(base+BigInt(Math.floor(v.a))),b:String(base+BigInt(Math.ceil(v.b))),
        lanes:roster()?.names(),
        groups:SF.collections?.get().map(g=>({title:g.title,closed:g.closed})),full:!wave.view,opts:JSON.parse(JSON.stringify(wave.opts)),filter:el.waveFilter?.value||'',
        anchor:line&&{name:line.lane.name,bit:line.lane.bit,offset:top-line.top},top};
    },
    restoreDisplay(data){
      const base=traceInfo().base;
      wave.view=data.full?null:waveMath.clamp(waveSpanN(),Number(BigInt(data.a)-base),Number(BigInt(data.b)-base));
      wave.opts=Object.assign(Object.create(null),JSON.parse(JSON.stringify(data.opts)));
      roster(undefined,data.lanes);
      if(el.waveFilter)el.waveFilter.value=data.filter;
      const groups=new Map((data.groups||[]).map(g=>[g.title,g.closed]));
      for(const g of SF.collections?.get()||[])if(groups.has(g.title))g.closed=groups.get(g.title);
      const line=data.anchor;
      const group=line&&measureLanes().groups.find(g=>line.name===g.signal.name||
        (line.bit>=0&&line.name===g.signal.name+'['+line.bit+']'));
      wave.restoreTop=group?group.top+Math.max(0,line.bit||0)*group.step+line.offset:data.top;
      renderWave();
      setWaveHint();
    },
    checkpoint(){
      return wave.trace?{record:{...wave},editor:lab?.saveState(),measures:SF.measures?.book(),scroll:el.wave?.scrollTop||0,filter:el.waveFilter?.value||''}:null;
    },
    restore(checkpoint){
      if(!checkpoint){liveWave();return;}
      Object.assign(wave,checkpoint.record);
      lab?.reset();lab?.restoreState(checkpoint.editor);
      if(el.waveFilter)el.waveFilter.value=checkpoint.filter;
      wave.restoreTop=checkpoint.scroll;wave.reveal=null;
      $('trace-live').hidden=false;
      $('trace-state').textContent=wave.trace.name;
      newRecording();SF.measures?.restore(checkpoint.measures);updateSimButtons();renderWave();setWaveHint();
    },
    timeAt(x){const v=waveWindow();return v.a+fracAt(x)*(v.b-v.a);},
    locate(time,end=time){
      const span=waveSpanN(),pad=Math.max((end-time)*.2,Math.min(span*.04,40),2);
      wave.view=waveMath.clamp(span,time-pad,end+pad);
      renderWave();setWaveHint();
    },
    showLanes(names){if(names.length)changeLanes(names);},
    driveSignal(sig){
      const dlg=SF.lab.modal('驱动输入 · '+sig.name,{text:sig.bits+' 位输入，可用 0x、0b 或整数。只改变后续仿真。'});
      const row=inputRow(sig,dlg.close);dlg.body.append(row);
      dlg.show(row.querySelector('input'));
    },
    canChange:op=>!!lab?.can(op),
    revealAll(){changeLanes(wave.signals.map(s=>s.name),'add',false);},
    resetLanes(){changeLanes(wave.trace?.initialSignals||SF.waveRoster.initial(wave.signals),'replace',false);},
    selectSignal(name,mode){
      const i=wave.signals.findIndex(s=>s.name===name);
      if(wave.signals.length)lab?.select(i,mode);
    },
    async selectRange(a,b,locked=true,current=()=>true){
      const id=traceSerial;
      let left,right;
      lab?.prepareRange();
      if(wave.trace?.native){
        [left,right]=await Promise.all([SF.traceNative.indexOf(a),SF.traceNative.indexOf(b)]);
        if(id!==traceSerial||!current())return;
        if(await SF.traceNative.timeOf(left)<a)left++;
      }else if(wave.trace){
        left=SF.traceData.lower(wave.trace.times,Number(a));right=SF.traceData.upper(wave.trace.times,Number(b))-1;
      }else{left=toIndex(Number(a));right=toIndex(Number(b));}
      if(id!==traceSerial||!current())return;
      if(left>right)throw Error('区间内没有记录采样点');
      lab?.rangeAt(left,right,locked);
    },
    unlockRange(){lab?.unlockRange();},
    run:startSim,stop:stopSim,step:()=>stepOnce(true),reset:resetWave,
    zoom(factor,anchor=.5){wave.view=waveMath.zoom(waveSpanN(),wave.view,anchor,factor);renderWave();setWaveHint();}
  };

  function importVcd(file){
    if(!file)return;
    SF.jobs?.release('hdl.vcd');
    traceWorker?.terminate();
    const job=traceWorker=new Worker('js/hdl-vcd.js');
    const notice=$('trace-state');
    const task=SF.jobs?.start({title:'波形读取',stage:'VCD',owner:'hdl.vcd',panel:'hdl',
      file:file.name,version:file.lastModified,processed:0,total:file.size,unit:'bytes',
      retry:()=>importVcd(file),locate:()=>{SF.dock.revealPanel('hdl');show('wave');},
      cancel(){
        job.terminate();
        if(traceWorker===job){traceWorker=null;notice.textContent=wave.trace?.name||'';}
      }});
    notice.textContent='正在读取 '+file.name;
    function fail(message){job.terminate();if(job===traceWorker){traceWorker=null;notice.textContent=message;task?.fail(message);}}
    job.onerror=()=>fail('无法读取 VCD');
    job.onmessage=e=>{
      if(traceWorker!==job)return;
      const data=e.data;
      if(data.phase){task?.update({processed:data.bytes,stage:data.phase});return;}
      if(data.error){fail(data.error);return;}
      job.terminate();traceWorker=null;
      data.name=file.name;data.origin='vcd';
      try{setRecording(data);task?.done();}catch(err){notice.textContent=err.message||String(err);task?.fail(err);}
    };
    job.postMessage(file);
  }
  function resetWave(netlist) {
    liveWave(false);
    waveCellCache.clear();
    wave.view=null;
    if (el.wave) el.wave.scrollTop=0;
    if (el.waveFilter) el.waveFilter.value='';
    closeWaveMenu();
    wave.signals = collectSignals(netlist || wave.netlist);
    lab?.reset();
    wave.samples = [];
    wave.lastTick = -1;
    wave.full = false;
    wave.zeroed = false;          /* 新电路（或清空）之后，下次开跑要重新把输入按到 0 */
    wave.forces = new Map();
    wave.drive = Object.create(null);              /* 我们自己推过的输入电平：引擎读回 x 时以它为准 */
    wave.netlist = netlist || wave.netlist;
    /* 采样还没采，这里只按记下的名字排信号（applyStoredOrder 不碰 samples）。 */
    applyStoredOrder();
    wave.reveal=null;
    roster(SF.waveRoster?.initial(wave.signals));
    wave.devices=Object.keys(wave.netlist?.devices||{}).length;
    driver = buildDriverIndex(wave.netlist);
    syncPortControls();
    newRecording();
    renderWave();
    setWaveHint();
  }

  function setWaveHint() {
    if (!el.waveHint) return;
    if(wave.trace){
      const status=(wave.roster?.size??wave.signals.length)+' / '+wave.signals.length+' 路 · '+
        (wave.trace.status||wave.samples.length+' 个时间点')+' · '+wave.trace.unit;
      el.waveHint.textContent=status;el.waveHint.title=status;
      SF.waveDeck?.state();
      return;
    }
    var n = wave.samples.length;
    var text;
    if (!wave.signals.length) {
      text = '从文件菜单打开波形、载入示例，或综合电路后运行仿真';
    } else if (!n) {
      text = '已就绪，点击运行或单步开始记录';
    } else if (wave.full) {
      text = '波形已满（' + n + ' 点）：点「清空」重来，或在设置里调大点数';
    } else {
      text = n + ' / ' + settings.samples + ' 点 · 顶层 ' + wave.signals.length + ' 个端口';
    }
    /* 「已满」和「进行中」都要报视窗 —— 缩放跟记录满不满是两件事 */
    if (n && waveZoomed()) {
      var win = waveWindow();
      text += ' · 视窗 ' + Math.round(win.a) + '–' + Math.round(win.b) + '（双击回全览）';
    }
    var clk=wavePorts.select(wave.signals,'clock',settings.clockPort);
    if (settings.clock && clk.index>=0) text+=' · 时钟 '+wave.signals[clk.index].name;
    if (settings.clock && clk.reason==='ambiguous') text+=' · 请在设置中选择时钟';
    if (settings.clock && settings.clockPort && clk.index<0) text+=' · 指定的时钟不在当前顶层';
    if (wavePorts.select(wave.signals,'reset',settings.resetPort).reason==='ambiguous') text+=' · 请在设置中选择复位';
    el.waveHint.textContent=text;
    el.waveHint.title=text;
    SF.waveDeck?.state();
  }

  function syncPortControls() {
    var inputs=wave.signals.filter(wavePorts.oneBit);
    function fill(box,kind,key) {
      if (!box) return;
      var choice=settings[key];
      var automatic=wavePorts.select(wave.signals,kind,'');
      var label=automatic.index>=0 ? wave.signals[automatic.index].name :
        automatic.reason==='ambiguous'?'多个候选，请指定':'未找到';
      var fragment=document.createDocumentFragment();
      function option(value,text) {
        var row=document.createElement('option');
        row.textContent=text;row.value=value;
        fragment.appendChild(row);
      }
      option('','自动 · '+label);
      if (kind==='reset') option('@none','不自动复位');
      inputs.forEach(function(sig){option(sig.name,sig.name);});
      if (choice && choice!=='@none' && !inputs.some(function(sig){return sig.name===choice;}))
        option(choice,choice+'（不在当前顶层）');
      box.replaceChildren(fragment);
      box.value=choice;
    }
    fill(el.clockPort,'clock','clockPort');
    fill(el.resetPort,'reset','resetPort');
    if (el.resetPolarity) el.resetPolarity.value=settings.resetPolarity;
  }

  function resetIndex() {
    return wavePorts.select(wave.signals,'reset',settings.resetPort).index;
  }

  function clockIndex() {
    var index=wavePorts.select(wave.signals,'clock',settings.clockPort).index;
    return index>=0 && index!==resetIndex() ? index : -1;
  }

  function configureSignal(key,control) {
    if (!control) return;
    control.addEventListener('change',function(){
      var old=settings[key];
      settings[key]=control.value;
      var clk=wavePorts.select(wave.signals,'clock',settings.clockPort).index;
      if (clk>=0 && clk===resetIndex()) {
        settings[key]=old;control.value=old;
        toast('请为时钟和复位选择不同端口');
        return;
      }
      writeSettings();
      setWaveHint();
      updateSimButtons();
      renderWave();
    });
  }


  /* 翻一次 clk 然后把引擎推到底。Dff 是边沿触发的：光把 rst 拉高不算数，
   * 得等一个时钟沿它才认。 */
  function pulseClock() {
    var idx = clockIndex();
    if (idx < 0) return false;
    var sig = wave.signals[idx];
    var prev = (wave.drive && wave.drive[sig.id]) || [0];
    if (!driveInput(sig, [prev[0] ? 0 : 1])) return false;
    pump();
    return true;
  }

  /* 拉一下复位再松开，让触发器与整条组合链从确定值起步。
   *
   * 三个坑叠在一起：Dff 的 Q 初值是 x；D 端读到 x 又反过来喂给 Dff（自锁）；
   * 这里的 srst 是**同步**复位 —— 只拉电平不给时钟沿，永远清不掉。所以复位
   * 期间必须打拍。 */
  function applyReset(manual) {
    var idx = resetIndex();
    if (idx < 0) return false;
    var sig = wave.signals[idx];
    var low=wavePorts.activeLow(sig.name,settings.resetPolarity);
    if (!driveInput(sig,[low?0:1])) return false;
    pump();
    // Include both edges under reset and finish low. Deasserting reset
    // must not consume a live rising edge before the first single step.
    var ci=clockIndex(),clockOk=true;
    if ((manual || settings.clock) && ci>=0) {
      var clock=wave.signals[ci];
      // An explicit reset may be requested in the high half of a cycle.
      for (var level of [0,1,0]) {
        if (!driveInput(clock,[level])) { clockOk=false;break; }
        pump();
      }
    }
    if (!driveInput(sig,[low?1:0])) return false;
    pump();
    return clockOk;
  }

  function prepareInputs() {
    if (wave.zeroed) return;
    zeroInputs();
    wave.zeroed=true;
    if (!applyReset()) pump();
  }

  function resetSim() {
    if (!circuit || resetIndex()<0) return;
    if (!wave.zeroed) { zeroInputs();wave.zeroed=true; }
    if (!applyReset(true)) { toast('复位引脚驱动失败，请检查设置');return; }
    if (!sampleWave()) toast('复位已执行，波形已满');
  }

  function setPortValue(sig,text) {
    var bits=wavePorts.parseDrive(text,sig.bits);
    if (!circuit || sig.dir!=='in' || !wave.signals.includes(sig)) throw Error('电路已切换');
    prepareInputs();
    if(wave.forces?.has(sig.id))throw Error('请先解除强制赋值');
    if (!driveInput(sig,bits)) throw Error('无法驱动 '+sig.name);
    pump();
    if (!simOn && !sampleWave()) toast('输入已更新，波形已满');
  }


  /* 把引擎手上攒的事件推完，返回推了几轮。
   *
   * DigitalJS 的主线程引擎自带 10ms 的 setInterval，但 WebView2 在窗口失焦时把它
   * 节流到几拍一秒，甚至干脆不动 —— 那样读回来的电平永远停在 x 上，波形看着像
   * 死的。节拍改由面板自己推，窗口在不在前台都不影响数据的正确性。 */
  function pump(max) {
    if(circuit?.fast){circuit.settle();return 0}
    var e = circuit && circuit._engine;
    if (!e) return 0;
    var dev=wave.devices || 0;
    var guard = max || Math.max(8, Math.min(PUMP_MAX, dev + 4));
    var n = 0;
    /* 一步一步把队列排空（引擎自己的 startFast 也是这么做的），每轮只处理
     * 最低那一拍上的门。**不能**用 updateGates() 空转：队列里没事件时它只把
     * tick 往前推，推过去的那些拍上排着的门就永远轮不到了 —— 实测计数器
     * 一直是 x 就是这个原因。 */
    if (typeof e.updateGatesNext === 'function') {
      while (n < guard && e.hasPendingEvents) {
        e.updateGatesNext();
        n += 1;
      }
      return n;
    }
    for (; n < guard; n += 1) e.updateGates();
    return n;
  }

  /* 记一行波形。到上限就停表，并把提示换成「波形已满」。 */
  function sampleWave(received) {
    if(wave.trace)return false;
    if (!wave.signals.length) return false;
    if (wave.samples.length >= settings.samples) {
      if (!wave.full) {
        wave.full = true;
        setWaveHint();
      }
      return false;
    }
    if(circuit?.fast&&!received){
      const session=circuit,record=wave.samples;
      return session.sample(values=>{
        if(circuit!==session||record!==wave.samples||wave.trace)return;
        sampleWave(values);
        if(wave.full||wave.samples.length>=settings.samples)stopSim();
      });
    }
    var row=[],prev=wave.samples.at(wave.samples.length-1)?.v;
    // Each row is immutable. Share unchanged columns across time so a
    // wide data bus doesn't allocate and format the same value per tick.
    for (var i=0;i<wave.signals.length;i++) {
      var value=wave.signals[i].formula?null:received?received[wave.signals[i].id]||null:readSignal(wave.signals[i]), prior=prev?.[i];
      if (value && prior && value.length===prior.length) {
        var j=0;
        while(j<value.length && value[j]===prior[j]) j++;
        if (j===value.length) value=prior;
      }
      row.push(value);
    }
    lab?.calculate(row);
    wave.samples.push({ t: wave.samples.length, v: row });
    SF.scope?.sample(wave.samples.at(-1).t);
    if (cur === 'wave'||SF.hdlPanels?.ready()&&SF.dock.isPanelVisible('hdl')) {
      renderWave();
      if (probePointer) readAtPointer({clientX:probePointer.x,clientY:probePointer.y});
    }
    setWaveHint();
    return true;
  }

  /* 推进半拍：翻一次 clk，推完引擎，记一行。一个完整周期是两行 —— 波形里量的
   * 正是时序，一拍两行的 clk 才看得见高低电平。 */
  function stepOnce(record) {
    if(wave.trace||circuit?.sampling)return false;
    if (!circuit) return false;
    prepareInputs();
    // Inputs toggled in the schematic may still be propagating through
    // address decoders. Settle their setup values before the active edge.
    pump();
    if (settings.clock) pulseClock();
    if (record !== false) sampleWave();
    if (wave.full) stopSim();
    return true;
  }

  /* 总线（多位信号）取一位"有没有值"：全 0 为 0，其它非空为 1，含未知位算未知。 */
  function busValue(bits) {
    if (!bits) return null;
    if (bits.length === 1) return bits[0];
    var any = 0;
    for (var i = 0; i < bits.length; i += 1) {
      if (bits[i] == null) return null;
      if (bits[i] !== 0) any = 1;
    }
    return any;
  }

  /* ---------- 波形视窗 ----------
   * 视窗用「采样下标区间」表示，null = 全览。缩放和框选只改这个区间，
   * 采样数据一条都不丢 —— 所以怎么缩、怎么框，原始记录都还在。 */
  var WAVE_LABEL_W = 78;        /* 标签列默认宽（也是「双击分隔线」回到的值） */
  var WAVE_LABEL_MIN = 52;
  var WAVE_LABEL_MAX = 320;
  var WAVE_RIGHT_PAD = 10;

  /* 配色方案是**用户数据**（不是主题 chrome）：每套给三档颜色，
   * 位道/总线/模拟各一条；classic 直接用主题变量，所以默认外观与主题一致。 */
  var WAVE_PALETTES = {
    classic: { title: '经典（跟随主题）', bit: 'var(--accent)', bus: 'var(--accent)', analog: 'var(--term-blue)' },
    neon: { title: '霓虹', bit: '#31d0ff', bus: '#ffb454', analog: '#b388ff' },
    forest: { title: '林间', bit: '#5fd18d', bus: '#e6c86e', analog: '#8ab4f8' },
    mono: { title: '单色（打印）', bit: 'var(--ink)', bus: 'var(--ink-2)', analog: 'var(--ink-soft)' }
  };

  function clampLabelW(w) {
    var n = Math.round(Number(w));
    if (!isFinite(n)) return WAVE_LABEL_W;
    return Math.max(WAVE_LABEL_MIN, Math.min(WAVE_LABEL_MAX, n));
  }
  function waveLabelWidth(available) {
    if(!compactWave&&SF.dock?.contentMode?.()){
      const w=available||el.wave?.clientWidth||640;
      const preferred=settings.waveLabelW===WAVE_LABEL_W?246:settings.waveLabelW;
      return Math.min(preferred,Math.max(80,Math.floor(w*.44)));
    }
    if(wave.trace?.autoLabelWidth){
      const width=available||el.wave?.clientWidth||0;
      return clampLabelW(Math.max(WAVE_LABEL_W,Math.min(wave.trace.autoLabelWidth,width*.38)));
    }
    return clampLabelW(settings.waveLabelW);
  }
  function setWaveLabelWidth(w, save) {
    var next = clampLabelW(w);
    if (next === settings.waveLabelW && !wave.trace?.autoLabelWidth) return false;
    if(wave.trace)delete wave.trace.autoLabelWidth;
    settings.waveLabelW = next;
    if (save !== false) writeSettings();
    return true;
  }
  function wavePalette() {
    return WAVE_PALETTES[settings.wavePalette] ? settings.wavePalette : 'classic';
  }
  function setWavePalette(name, save) {
    var key = WAVE_PALETTES[name] ? name : 'classic';
    if (key === wavePalette()) return false;
    settings.wavePalette = key;
    if (save !== false) writeSettings();
    /* 从右键菜单改的也要回到工具栏下拉上，否则两处显示打架 */
    if (el.waveScheme) el.waveScheme.value = key;
    renderWave();
    return true;
  }

  var waveMath = {
    MIN_SPAN: 4,                                  /* 最窄 4 个采样点，再窄就分不清阶梯了 */
    /* 把第 from 个挪到第 to 个位置，返回 perm[新位置]=旧下标；不动就返回 null。 */
    permMove: function (n, from, to) {
      if (!(n > 0) || !(from >= 0) || from >= n) return null;
      var t = Math.max(0, Math.min(n - 1, parseInt(to, 10)));
      if (!isFinite(t) || t === from) return null;
      var p = [];
      for (var i = 0; i < n; i += 1) p.push(i);
      var moved = p.splice(from, 1)[0];
      p.splice(t, 0, moved);
      return p;
    },
    /* 按 order 里的名字排序（没在 order 里的排后面、互相保持原次序）。 */
    permByOrder: function (names, order) {
      var pos=Object.create(null);
      (order || []).forEach(function (n, i) { if (pos[n] === undefined) pos[n] = i; });
      var p = names.map(function (_, i) { return i; });
      p.sort(function (a, b) {
        var ka = pos[names[a]];
        var kb = pos[names[b]];
        if (ka === undefined && kb === undefined) return a - b;
        if (ka === undefined) return 1;
        if (kb === undefined) return -1;
        return ka - kb;
      });
      return p;
    },
    /* 夹进 [0, n]，保底 MIN_SPAN 宽；越界时整体平移，不硬截断。 */
    clamp: function (n, a, b) {
      var total = Math.max(1, n);
      var min = Math.min(this.MIN_SPAN, total);
      var lo = Math.min(a, b);
      var hi = Math.max(a, b);
      var span = Math.max(min, Math.min(total, hi - lo));
      var s0 = (lo + hi) / 2 - span / 2;
      if (s0 < 0) s0 = 0;
      if (s0 + span > total) s0 = Math.max(0, total - span);
      return { a: s0, b: s0 + span };
    },
    windowOf: function (n, view) {
      var total = Math.max(1, n);
      if (!view || !isFinite(view.a) || !isFinite(view.b) || view.b - view.a <= 0) return { a: 0, b: total };
      return this.clamp(total, view.a, view.b);
    },
    /* 以 frac 为锚点缩放：鼠标底下那一拍不动，两边等比拉开。 */
    zoom: function (n, view, frac, factor) {
      var v = this.windowOf(n, view);
      var f = Math.max(0, Math.min(1, frac));
      var span = (v.b - v.a) * factor;
      var anchor = v.a + (v.b - v.a) * f;
      return this.clamp(n, anchor - span * f, anchor + span * (1 - f));
    },
    pan: function (n, view, delta) {
      var v = this.windowOf(n, view);
      return this.clamp(n, v.a + delta, v.b + delta);
    },
    /* 框选：两个比例 → 视窗；顺手排序，从右往左拉也一样。 */
    select: function (n, view, f0, f1) {
      var v = this.windowOf(n, view);
      var x0 = v.a + (v.b - v.a) * Math.max(0, Math.min(1, f0));
      var x1 = v.a + (v.b - v.a) * Math.max(0, Math.min(1, f1));
      return this.clamp(n, Math.min(x0, x1), Math.max(x0, x1));
    }
  };

  function waveSpanN() { return Math.max(1,wave.trace?(wave.trace.to??wave.trace.times.at(-1)):wave.samples.length-1); }
  function waveWindow() { return waveMath.windowOf(waveSpanN(), wave.view); }
  function waveZoomed() {
    var v = waveWindow();
    return v.a > 0.01 || v.b < waveSpanN() - 0.01;
  }
  function resetWaveView() {
    if(wave.trace?.native)SF.traceNative?.overview();
    wave.view = null;
    renderWave();
    setWaveHint();
    return true;
  }

  /* 比例 ↔ 像素：绘图区不含左边信号名和右边留白。 */
  function plotRect() {
    var r = el.wave ? el.wave.getBoundingClientRect() : { left: 0, width: 640 };
    return {
      left: r.left + waveLabelWidth(),
      width: Math.max(1, (el.wave?.clientWidth || r.width) - waveLabelWidth() - WAVE_RIGHT_PAD),
      hostLeft: r.left
    };
  }
  function fracAt(clientX) {
    var p = plotRect();
    return Math.max(0, Math.min(1, (clientX - p.left) / p.width));
  }

  /* ---------- 刻度与数值 ----------
   * 横轴一格是若干个采样点（一拍 = 一个采样点）。步子取 1/2/5 序列，
   * 相邻标签至少隔 64px，挤了就退一档 —— 刻度是给人读的，不是像素装饰。 */
  var RULER_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  var WAVE_UNITS = { cycle: '拍', ms: 'ms', s: 's' };
  var RADIX_LABELS = [['hex', '十六进制'], ['bin', '二进制'], ['dec', '十进制'], ['signed', '有符号定点']];

  /* 拍 → 显示值。拍是采样序号，ms/s 按「设置 → 节拍」换算成墙钟时间。 */
  function formatTimeLabel(k, unit, periodMs) {
    if (unit === 'ms') return String(Math.round(k * (periodMs || 0)));
    if (unit === 's') {
      var s = (k * (periodMs || 0)) / 1000;
      return s >= 10 ? String(Math.round(s)) : s.toFixed(2).replace(/\.?0+$/, '');
    }
    return String(k);
  }

  function rulerTicks(view, plotW, unit, periodMs) {
    var span = Math.max(1e-6, view.b - view.a);
    var want = Math.max(2, Math.floor(Math.max(1, plotW) / 64));
    var raw = span / want;
    var step = RULER_STEPS[RULER_STEPS.length - 1];
    for (var i = 0; i < RULER_STEPS.length; i += 1) {
      if (RULER_STEPS[i] >= raw) { step = RULER_STEPS[i]; break; }
    }
    var ticks = [];
    for (var k = Math.ceil(view.a / step) * step; k <= view.b + 1e-6; k += step) {
      ticks.push({ k: k, x: (k - view.a) / span * Math.max(1, plotW), label: formatTimeLabel(k, unit, periodMs) });
    }
    return { step: step, ticks: ticks };
  }

  /* 「拍」按时钟**上升沿**编号：横轴上的数字是第几个时钟周期，不是第几个采样点。
   * 认时钟用打拍子那套 clockIndex()（clk/clock/ck 的一位输入），所以单拍两点的方波
   * 里只有 0→1 那一下算一个新周期。视窗里没有上升沿、或者根本没有时钟时返回 null，
   * 由调用方退回按采样点编号 —— 横轴不该是一片空白。 */
  function cycleTicks(view, plotW) {
    var ci = clockIndex();
    if (ci < 0 || !wave.samples || wave.samples.length < 2) return null;
    var id = ci;                 /* 采样按信号下标存：v[时钟下标] 就是 clk 的电平 */
    var span = Math.max(1e-6, view.b - view.a);
    var W = Math.max(1, plotW);
    var edges = [];
    var cycle = 0;
    var prev = valueAt(wave.samples.at(0), id)?.[0];
    for (var k = 1; k < wave.samples.length; k += 1) {
      var bit = valueAt(wave.samples.at(k), id)?.[0];
      if (bit === 1 && prev === 0) {
        cycle += 1;
        if (k >= view.a - 1 && k <= view.b + 1) edges.push({ k: k, cycle: cycle });
      }
      prev = bit === 1 || bit === 0 ? bit : null;
    }
    if (!edges.length) return null;
    /* 方波密的时候沿与沿之间可能只有十几像素：格线与数字都只给放得下的那些，
       数字少而清楚，好过糊成一片。 */
    var ticks = [];
    var lastX = -1e9;
    edges.forEach(function (e) {
      var x = (e.k - view.a) / span * W;
      if (x - lastX < 40) return;
      lastX = x;
      ticks.push({ k: e.k, x: x, label: String(e.cycle) });
    });
    return ticks.length ? { step: 0, ticks: ticks, cycle: true } : null;
  }

  var busText=wavePorts.busText, analogNorm=wavePorts.analogNorm;
  function measureLanes() {
    const list=roster();
    SF.waveBrowser?.sync(list);
    const model=wavePorts.layout(wave.signals,wave.opts,settings.withInputs,el.waveFilter?.value,list?.indices);
    model.filtering=!!el.waveFilter?.value.trim();
    model.top=wavePorts.TOP;
    if(!compactWave&&SF.dock?.contentMode?.())SF.deskWave?.size(model,wave.opts,el.wave.clientHeight);
    const font=SF.waveStyle?.current().font;
    if(font){
      let top=model.top;
      for(const group of model.groups){
        group.step=Math.max(group.step,font+6);
        group.top=top;group.bottom=top+=group.step*group.count;
      }
      model.height=top+8;
    }
    SF.scope?.measure(model,model.top);
    return model;
  }
  function laneModel() {
    return wavePorts.rows(measureLanes()).map(function (row) {return row.lane;});
  }

  /* ---------- 信号顺序：在左栏拖拽改位置 ----------
   * 拖的是「信号」，不是单道电平：cnt 展开成四道时，动其中一道整组跟着走。
   * 顺序按信号名记进 settings.waveOrder，换电路再综合仍照这份顺序排；
   * 隐藏的信号不参与拖拽，但它们占的槽位保持不变（只重排可见的那些）。 */
  var waveDrag = null;             /* {from, y0, moved, to} 拖拽中的一次重排 */

  function visibleSigIndices() {
    return sigGroups().map(function(group){return group.sig;});
  }
  function sigGroups() {
    return (wave.model || measureLanes()).groups;
  }
  /* 落点落在第几组之前（0 = 最上面，groups.length = 最下面） */
  function dropBoundary(clientY) {
    var host = el.wave;
    if (!host) return 0;
    var y = clientY - host.getBoundingClientRect().top + host.scrollTop;
    var groups = sigGroups();
    for (var i = 0; i < groups.length; i += 1) {
      var mid = (groups[i].top + groups[i].bottom) / 2;
      if (y < mid) return i;
      if (y < groups[i].bottom) return i + 1;
    }
    return groups.length;
  }
  function dropLine() {
    var host = el.wave;
    if (!host) return null;
    var line = host.querySelector('.hdl-wave-drop');
    if (line) return line;
    line = document.createElement('div');
    line.className = 'hdl-wave-drop';
    line.hidden = true;
    host.appendChild(line);
    return line;
  }
  function paintDropLine(boundary) {
    var line = dropLine();
    if (!line) return;
    var groups = sigGroups();
    var y;
    if (!groups.length) { line.hidden = true; return; }
    if (boundary <= 0) y = groups[0].top;
    else if (boundary >= groups.length) y = groups[groups.length - 1].bottom;
    else y = groups[boundary].top;
    line.hidden = false;
    line.style.top = Math.round(y) + 'px';
  }
  function hideDropLine() {
    var line = el.wave && el.wave.querySelector('.hdl-wave-drop');
    if (line) line.hidden = true;
  }

  /* 核心：按 perm 换位（perm[新位置] = 原下标）。采样按信号下标存，必须一起换。 */
  function applySignalPerm(perm, persist) {
    if (!perm || !perm.length || perm.length !== wave.signals.length) return false;
    var same = true;
    for (var i = 0; i < perm.length; i += 1) if (perm[i] !== i) { same = false; break; }
    if (same) return false;
    var oldSignals = wave.signals.slice();
    wave.signals = perm.map(function (i) { return oldSignals[i]; });
    (wave.samples.visitEdits||wave.samples.forEach).call(wave.samples,function (s) {
      if(!s.v)return;
      var oldV = s.v.slice();
      s.v = perm.map(function (i) { return oldV[i]; });
    });
    if (persist && !wave.trace) {
      wave.order = wave.signals.map(function (s) { return s.name; });
      settings.waveOrder=wave.order.slice();
      writeSettings();
    }
    renderWave();
    setWaveHint();
    return true;
  }

  /* 把第 from 个信号拖到「可见序列的第 boundary 个之前」。 */
  function applyVisibleMove(from, boundary) {
    var vis = visibleSigIndices();
    var at = vis.indexOf(from);
    if (at < 0) return false;
    var seq = vis.filter(function (s) { return s !== from; });
    var k = Math.max(0, Math.min(typeof boundary === 'number' ? boundary : at, vis.length));
    if (k > at) k -= 1;                       /* 被拖的那组原本在上面，边界要左移一格 */
    seq.splice(Math.max(0, Math.min(k, seq.length)), 0, from);
    if(SF.collections?.get().length&&SF.collections.move(wave.signals[from].name,seq.map(i=>wave.signals[i].name),k))return true;
    if(wave.trace&&roster()){
      wave.roster.move(seq);renderWave();setWaveHint();return true;
    }
    var perm = wave.signals.map(function (_, i) { return i; });
    for (var j = 0; j < vis.length; j += 1) perm[vis[j]] = seq[j];
    return applySignalPerm(perm, true);
  }

  /* 对外：把第 from 个信号移到第 to 个位置（0 起，越界夹取）。 */
  function moveSignal(from, to) {
    var perm = waveMath.permMove(wave.signals.length, from, to);
    if (!perm) return false;
    return applySignalPerm(perm, true);
  }

  /* 综合出新电路后按记下的名字恢复顺序（新冒出来的信号排在后面）。 */
  function applyStoredOrder() {
    var order = settings.waveOrder || [];
    if (!order.length || wave.signals.length < 2) return;
    var perm = waveMath.permByOrder(wave.signals.map(function (s) { return s.name; }), order);
    var old = wave.signals.slice();
    wave.signals = perm.map(function (i) { return old[i]; });
  }

  /* 画波形：刻度 + 每道信号。位道画阶梯线，总线道画一半高的阶梯并标数值，
   * 模拟道画折线。信号名始终以文本节点写入。 */
  // Cache only the last viewport, keyed by the measured lane model. A
  // style, selection, trace, zoom, edit or group change invalidates reuse.
  const laneFrames=new WeakMap();
  function renderWave(opts) {
    var host = el.wave;
    if (!host) return;
    var dragging = !!(opts && opts.dragging);
    if(!wave.trace?.native)waveSvgEl=null;
    lab?.update();
    const reuse=(opts?.scroll||opts?.viewport&&wave.trace?.native)&&wave.model&&wave.viewportWidth===host.clientWidth&&wave.viewportHeight===host.clientHeight;
    var model=wave.model=reuse?wave.model:measureLanes();
    wave.viewportWidth=host.clientWidth;wave.viewportHeight=host.clientHeight;
    if ((!model.rows&&!model.protocolHeight&&!model.headers?.length) || !wave.samples.length) {
      wave.rows=[];
      var empty=document.createElement('div');
      empty.className='hdl-wave-empty';
      empty.textContent=!wave.signals.length?'请在「流程」中运行 schematic，或打开已有波形':
        !wave.samples.length?'尚无采样，点击「运行」或「单步」开始记录':
        el.waveFilter?.value?'没有匹配的信号':'浏览列表为空';
      if(wave.samples.length&&wave.signals.length&&SF.waveBrowser){
        const filtered=!!el.waveFilter?.value;
        const title=document.createElement('strong'),hint=document.createElement('span'),pick=document.createElement('button');
        title.textContent=empty.textContent;empty.classList.add('wl-empty');
        hint.textContent=filtered?'请修改筛选条件，或恢复当前浏览列表。':'双击信号加入，也可以将信号拖到这里。';
        pick.className='wl-empty-action';pick.type='button';pick.textContent=filtered?'清除筛选':'打开信号库';
        pick.onclick=()=>{if(filtered){el.waveFilter.value='';renderWave()}else SF.waveBrowser.open()};
        empty.replaceChildren(SF.glyph.icon('scopeAdd'),title,hint,pick);
        SF.deskWave?.empty?.();
      }
      host.replaceChildren(empty);
      host.scrollTop=0;
      if (el.waveCopy) el.waveCopy.disabled=true;
      if (el.waveFit) el.waveFit.disabled=true;
      return;
    }
    var W=host.clientWidth || 640;
    var padTop=model.top;
    var labelW=waveLabelWidth(W);
    var plotW=Math.max(1,W-labelW-WAVE_RIGHT_PAD);
    var H=Math.min(model.height,Math.max(64,host.clientHeight || 640));
    var virtual=model.height>H;
    var previousTop=host.scrollTop||0;
    var offset=Math.min(Math.max(0,wave.restoreTop??previousTop),model.height-H);
    if(wave.reveal){
      const g=model.groups.find(g=>g.signal.name===wave.reveal);
      if(g&&(g.top<offset+padTop||g.bottom>offset+H)){
        offset=Math.max(0,Math.min(model.height-H,g.top-padTop-24));
      }
    }
    const visibleRows=wavePorts.rows(model,offset+padTop,offset+H);
    if(wave.trace?.native&&SF.traceNative?.frame(wave,visibleRows,waveWindow(),plotW,offset+padTop,offset+H))return;
    wave.rows=visibleRows;
    wave.offset=offset;wave.reveal=null;wave.restoreTop=null;
    var labelContext=dragging?null:waveLabelFont(host);
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'hdl-wave-svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '顶层端口波形');

    /* 配色：挂在宿主上，SVG 里只写 var(--wv-*) —— 换方案不用重建节点 */
    var pal = WAVE_PALETTES[wavePalette()];
    host.style.setProperty('--wv-bit', pal.bit);
    host.style.setProperty('--wv-bus', !compactWave&&SF.dock?.contentMode?.() && wavePalette()==='classic'
      ? 'var(--desk-wave-bus, var(--accent))' : pal.bus);
    host.style.setProperty('--wv-analog', pal.analog);

    /* 标签列右边界：文字超出就裁掉（列宽可变，靠 clipPath 兜底，
     * 非拖拽时再用 fitLabelText 收成省略号），波形区永远从 labelW 起画。 */
    var labelClip = document.createElementNS(ns, 'clipPath');
    labelClip.setAttribute('id', 'hdl-wave-labelclip');
    var clipRect = document.createElementNS(ns, 'rect');
    clipRect.setAttribute('x', '0');
    clipRect.setAttribute('y', '0');
    clipRect.setAttribute('width', String(Math.max(8, labelW - 8)));
    clipRect.setAttribute('height', String(Math.max(240,H)));
    labelClip.appendChild(clipRect);
    svg.appendChild(labelClip);

    var v = waveWindow();
    var span = Math.max(1e-6, v.b - v.a);
    var dx = plotW / span;
    var last = wave.samples.length - 1;
    var k0 = wave.trace?toIndex(v.a):Math.max(0, Math.ceil(v.a) - 1);
    var k1 = Math.min(last, toIndex(v.b));
    var unit = settings.waveUnit || 'cycle';
    var axis = wave.trace?SF.vcd.ticks(v,plotW):(unit === 'cycle' ? cycleTicks(v, plotW) : null)
      || rulerTicks(v, plotW, unit, settings.period);

    /* 刻度：格线压在波形下面，轴线与数值在最上层之前先铺好 */
    axis.ticks.forEach(function (t) {
      var grid = document.createElementNS(ns, 'line');
      grid.setAttribute('class', 'hdl-wave-grid');
      grid.setAttribute('x1', String(Math.round(labelW + t.x) + 0.5));
      grid.setAttribute('y1', String(padTop - 4));
      grid.setAttribute('x2', String(Math.round(labelW + t.x) + 0.5));
      grid.setAttribute('y2', String(H - 4));
      svg.appendChild(grid);
    });
    var axisLine = document.createElementNS(ns, 'line');
    axisLine.setAttribute('class', 'hdl-wave-axis');
    axisLine.setAttribute('x1', String(labelW));
    axisLine.setAttribute('y1', String(padTop - 4));
    axisLine.setAttribute('x2', String(labelW + plotW));
    axisLine.setAttribute('y2', String(padTop - 4));
    svg.appendChild(axisLine);

    var unitTag = document.createElementNS(ns, 'text');
    unitTag.setAttribute('class', 'hdl-wave-unit-tag');
    unitTag.setAttribute('x', '4');
    unitTag.setAttribute('y', String(padTop - 6));
    const desk=!compactWave&&SF.dock?.contentMode?.()&&SF.deskWave;
    unitTag.textContent = desk?(wave.roster&&labelW>=153?'浏览中 · '+wave.roster.size:'信号名称'):wave.trace?.unit || WAVE_UNITS[unit] || WAVE_UNITS.cycle;
    if(desk){unitTag.setAttribute('x','13');unitTag.setAttribute('y','24');}
    svg.appendChild(unitTag);

    axis.ticks.forEach(function (t) {
      var tick = document.createElementNS(ns, 'line');
      tick.setAttribute('class', 'hdl-wave-tick');
      tick.setAttribute('x1', String(Math.round(labelW + t.x) + 0.5));
      tick.setAttribute('y1', String(padTop - 8));
      tick.setAttribute('x2', String(Math.round(labelW + t.x) + 0.5));
      tick.setAttribute('y2', String(padTop - 4));
      svg.appendChild(tick);
      var text = document.createElementNS(ns, 'text');
      text.setAttribute('class', 'hdl-wave-tick-label');
      const edge=wave.trace && t.x+String(t.label).length*7+4>plotW;
      if(edge)text.setAttribute('text-anchor','end');
      text.setAttribute('x', String(Math.round(labelW + t.x) + (edge?-2:2)));
      text.setAttribute('y', String(padTop - 9));
      text.textContent = desk&&wave.trace ? t.label+' '+wave.trace.unit : t.label;
      if(desk){
        text.setAttribute('y','24');
        text.setAttribute('x',String(labelW+Math.min(plotW-24,Math.max(25,t.x))));
        text.setAttribute('text-anchor','middle');
      }
      svg.appendChild(text);
    });

    // Keep the ruler fixed. The inner group contains only visible lanes.
    var plot=svg;
    if (virtual) {
      var bodyClip=document.createElementNS(ns,'clipPath');
      bodyClip.setAttribute('id','hdl-wave-plotclip');
      var clip=document.createElementNS(ns,'rect');
      clip.setAttribute('y',String(padTop));
      clip.setAttribute('width',String(W));
      clip.setAttribute('height',String(H-padTop));
      bodyClip.appendChild(clip);
      svg.appendChild(bodyClip);
      plot=document.createElementNS(ns,'g');
      plot.setAttribute('clip-path','url(#hdl-wave-plotclip)');
      svg.appendChild(plot);
    }
    const frame={svg,plot,labelW,dx,v,H,W,top:padTop,offset,plotW,model,dragging,scrolling:!!reuse};
    if(desk)desk.prepare(frame,wave,(i,t)=>valueAt(wave.samples.at(toIndex(t)),i));
    SF.scope?.paint(frame);
    const ratio=host.ownerDocument.defaultView?.devicePixelRatio||1;
    const palette=wavePalette();
    const native=wave.trace?.native;
    const stamp=native?[native,v.a,v.b,W,H,labelW,ratio,palette,!!desk,SF.scope?.revision?.(),SF.waveStyle?.revision()].join(':'):'';
    const lastFrame=reuse&&native&&laneFrames.get(model);
    const reuseRows=lastFrame&&lastFrame.stamp===stamp?lastFrame.items:null;
    const items=new Map();
    for(const row of wave.rows){
      if(!native){drawRow(row,frame,plot,offset);continue;}
      const key=row.lane.sig+':'+row.lane.bit;
      let entry=reuseRows?.get(key);
      if(!entry){
        const layer=document.createElementNS(ns,'g');
        const before=frame.readings?.length;
        drawRow(row,{...frame,plot:layer,offset:row.top},layer,row.top);
        entry={layer,reading:frame.readings?.[before]};
      }else if(entry.reading)frame.readings.push(entry.reading);
      entry.layer.setAttribute('transform','translate(0 '+(row.top-offset)+')');
      plot.appendChild(entry.layer);
      items.set(key,entry);
    }
    if(native)laneFrames.set(model,{stamp,items});
    function drawRow(row,frame,plot,offset) {
      var lane=row.lane;
      const traceSig=wave.signals[lane.sig];
      const sparse=wave.trace && traceSig?.net && !traceSig.patched;
      const plotX=t=>labelW+(t-v.a)*dx;
      var rowH=row.bottom-row.top;
      var yTop=row.top-offset;
      var yHigh=yTop+5;
      var yLow=yTop+rowH-5;

      var label = document.createElementNS(ns, 'text');
      label.setAttribute('class', 'hdl-wave-label');
      label.setAttribute('x', '4');
      label.setAttribute('y', String((yHigh+yLow)/2+4));
      label.setAttribute('clip-path', 'url(#hdl-wave-labelclip)');
      label.textContent = lane.name+(traceSig?.unsubscribed?' · 已停采':'');
      if(desk)desk.lane(frame,row,traceSig,label);
      SF.waveStyle?.paintName(label,wave.opts[traceSig.name]);
      fitLabelText(label,labelContext,desk?frame.nameWidth-Number(label.getAttribute('x'))-5:labelW-10);
      SF.scope?.decorate(frame,row,traceSig,label);
      plot.appendChild(label);

      var base = document.createElementNS(ns, 'line');
      base.setAttribute('class', 'hdl-wave-base');
      base.setAttribute('x1', String(labelW));
      base.setAttribute('y1', String(yLow));
      base.setAttribute('x2', String(W - 6));
      base.setAttribute('y2', String(yLow));
      plot.appendChild(base);

      var xOf = function (k) {
        var x = labelW + ((wave.trace?(wave.trace.times[k]??v.b):k) - v.a) * dx;
        if (x < labelW) return labelW;
        if (x > labelW + plotW) return labelW + plotW;
        return x;
      };

      if (lane.kind === 'analog') {
        var dLine = '';
        var open = false;
        if(sparse) {
          SF.vcd.runs(traceSig,v.a,v.b,(start,end)=>{
            const n=analogNorm(SF.vcd.read(traceSig,start),lane.radix);
            if(n===null){open=false;return;}
            dLine+=(open?' L':'M')+plotX(start).toFixed(2)+' '+(yLow-n*(yLow-yHigh)).toFixed(2)+' H'+plotX(end).toFixed(2);
            open=true;
          });
        }else for (var ka = k0; ka <= k1; ka += 1) {
          var norm = analogNorm(valueAt(wave.samples.at(ka),lane.sig), lane.radix);
          if (norm === null) { open = false; continue; }
          dLine += (open ? ' L' : 'M') + xOf(ka).toFixed(1) + ' ' + (yLow - norm * (yLow - yHigh)).toFixed(1);
          open = true;
        }
        var poly = document.createElementNS(ns, 'path');
        poly.setAttribute('class', 'hdl-wave-analog');
        poly.setAttribute('d', dLine);
        if(desk)desk.analog(frame,poly,dLine,yLow,row);
        SF.waveStyle?.paint(poly,wave.opts[traceSig.name],'analog');
        plot.appendChild(poly);
        return;
      }

      if (lane.kind === 'bus') {
        /* 标准总线形状：一段「值不变」的区间画成一个**六边形单元格**——
           上下两条水平线 + 两侧斜边收到中线一点，相邻两个单元格在这一点上对顶，
           交接处自然收成一个 X。x/z 段不画（没有稳定值）。
           窄到 3px 以下的段退化成一段平线。 */
        var yMid = (yHigh + yLow) / 2;
        const half=wavePorts.busHalf(rowH);
        var yTop = yMid - half;
        var yBot = yMid + half;
        var busRuns = [];
        if(sparse){
          SF.vcd.runs(traceSig,v.a,v.b,(start,end,raw)=>{
            const x0=plotX(start),x1=plotX(end);
            if(x1-x0<3){
              if(/[xz]/.test(raw))return;
              const last=busRuns.at(-1);
              if(last?.thin && last.x1===x0){last.x1=x1;return;}
              busRuns.push({x0,x1,val:'',thin:true});
            }else busRuns.push({x0,x1,val:SF.fsm?.label(traceSig,raw)??busText(SF.vcd.read(traceSig,start),lane.radix)});
          });
        }else{
          var busFrom = k0;
          const displayBus=value=>SF.fsm?.label(traceSig,value)??busText(value,lane.radix);
          var busVal=displayBus(wave.samples.at(k0)?valueAt(wave.samples.at(k0),lane.sig):null);
          for (var m1 = k0 + 1; m1 <= k1 + 1; m1 += 1) {
            var busNext = m1<=k1 ? (valueAt(wave.samples.at(m1),lane.sig)===valueAt(wave.samples.at(m1-1),lane.sig)
              ? busVal : displayBus(valueAt(wave.samples.at(m1),lane.sig))) : null;
            var busLast = m1 > k1;
            if (!busLast && busNext === busVal) continue;
            busRuns.push({ x0: xOf(busFrom), x1: xOf(busLast ? k1 + 1 : m1), val: busVal });
            busFrom = m1;
            busVal = busNext;
          }
        }
        var busKnown = function (r) { return r.val !== 'x' && r.val !== 'z'; };
        var busSlant = function (r) { return Math.max(2, Math.min(Math.max(9,Math.round(half*.6)), (r.x1 - r.x0) / 4)); };

        /* 单元格轮廓 */
        var dBus = '';
        var busLabels = [];
        var digitWidth=labelContext?.measureText('0').width || 6;
        busRuns.forEach(function (r) {
          if (!busKnown(r)) return;
          if (r.thin || r.x1 - r.x0 < 3) {
            /* 区间被视窗切得只剩几像素：画一条平线，硬画斜边会画成反向的 H */
            dBus += 'M' + r.x0.toFixed(1) + ' ' + yMid.toFixed(1) + 'H' + r.x1.toFixed(1);
            return;
          }
          var d = busSlant(r);
          dBus += 'M' + r.x0.toFixed(1) + ' ' + yMid.toFixed(1)
            + 'L' + (r.x0 + d).toFixed(1) + ' ' + yTop.toFixed(1)
            + 'H' + (r.x1 - d).toFixed(1)
            + 'L' + r.x1.toFixed(1) + ' ' + yMid.toFixed(1)
            + 'L' + (r.x1 - d).toFixed(1) + ' ' + yBot.toFixed(1)
            + 'H' + (r.x0 + d).toFixed(1) + 'Z';
          var room=r.x1-r.x0-2*d-3;
          var value=desk&&lane.radix==='hex'&&/^[\da-f]+$/i.test(r.val)
            ?r.val.toUpperCase().replace(/^0+(?=..)/,''):r.val;
          if ((lane.radix==='hex'||lane.radix==='bin') && value.length*digitWidth>room)
            value=value.replace(/^0+(?=.)/,'');
          if (value.length*digitWidth<=room) busLabels.push({x0:r.x0,x1:r.x1,val:value,full:r.val});
        });
        if (dBus) {
          var busPath = document.createElementNS(ns, 'path');
          busPath.setAttribute('class', 'hdl-wave-bus');
          if(desk)desk.color(busPath,traceSig,lane.kind,palette);
          SF.waveStyle?.paint(busPath,wave.opts[traceSig.name],'bus');
          busPath.setAttribute('d', dBus);
          plot.appendChild(busPath);
        }
        /* 值写在单元格正中，窄到放不下就不写 */
        busLabels.forEach(function (r) {
          var txtEl = document.createElementNS(ns, 'text');
          txtEl.setAttribute('class', 'hdl-wave-busval');
          txtEl.setAttribute('text-anchor', 'middle');
          txtEl.setAttribute('x', ((r.x0 + r.x1) / 2).toFixed(1));
          txtEl.setAttribute('y', String(yMid + 3.5));
          txtEl.textContent = r.val;
          txtEl.setAttribute('aria-label',r.full);
          plot.appendChild(txtEl);
        });
        return;
      }

      /* 位道：阶梯线，x/z 留缺口 */
      var d='',previousBit=null;
      if(sparse)d=SF.vcd.bitPath(traceSig,Math.max(0,lane.bit),v.a,v.b,labelW,dx,yHigh,yLow,ratio);
      else for (var kb=k0;kb<=k1;kb++) {
        var bitsOf=valueAt(wave.samples.at(kb),lane.sig);
        var bit=lane.bit>=0 ? (bitsOf ? bitsOf[lane.bit] : null) : busValue(bitsOf);
        if (bit==null) { previousBit=null;continue; }
        // Only emit a vertex on transitions and the last point before a
        // gap. Repeated collinear H/V commands have no effect on the trace.
        if (previousBit===bit && kb<k1) {
          var following=valueAt(wave.samples.at(kb+1),lane.sig);
          if (following && following[Math.max(0,lane.bit)]!=null) continue;
        }
        var xb=xOf(kb).toFixed(1);
        var y=bit===1?yHigh:yLow;
        d+=previousBit!==null ? ' H'+xb+' V'+y : 'M'+xb+' '+y;
        previousBit=bit;
      }
      if (wave.trace && previousBit!==null && k1<last && wave.samples.at(k1).t<v.b) d+=' H'+(labelW+plotW).toFixed(1);
      var bitPath = document.createElementNS(ns, 'path');
      bitPath.setAttribute('class', 'hdl-wave-path');
      if(desk)desk.color(bitPath,traceSig,lane.kind,palette);
      SF.waveStyle?.paint(bitPath,wave.opts[traceSig.name],'bit');
      bitPath.setAttribute('d', d);
      plot.appendChild(bitPath);
    }

    /* 分隔线画在最上层：拖它改标签列宽（双击回到默认宽度） */
    var splitLine = document.createElementNS(ns, 'line');
    splitLine.setAttribute('class', 'hdl-wave-split');
    splitLine.setAttribute('x1', String(labelW));
    splitLine.setAttribute('x2', String(labelW));
    splitLine.setAttribute('y1', '0');
    splitLine.setAttribute('y2', String(H));
    svg.appendChild(splitLine);

    var splitHit = document.createElementNS(ns, 'rect');
    splitHit.setAttribute('class', 'hdl-wave-split-hit');
    splitHit.setAttribute('x', String(labelW - 4));
    splitHit.setAttribute('y', '0');
    splitHit.setAttribute('width', '9');
    splitHit.setAttribute('height', String(H));
    svg.appendChild(splitHit);
    lab?.annotate(svg,v,labelW,dx,H);
    SF.scope?.overlay(frame);

    // Keep the sticky clipping layer mounted while its SVG content changes.
    // Destroying a sticky layer every scroll can leave old compositor tiles.
    var track=host.querySelector('.hdl-wave-track');
    if (!track) {
      track=document.createElement('div');
      track.className='hdl-wave-track';
      const viewport=document.createElement('div');
      viewport.className='hdl-wave-viewport';track.append(viewport);
      host.replaceChildren(track);
    }
    track.style.height=model.height+'px';
    track.firstElementChild.replaceChildren(svg);
    if (previousTop!==offset) host.scrollTop=offset;
    if (el.waveCopy) el.waveCopy.disabled=false;
    if (el.waveFit) el.waveFit.disabled=false;
    waveSvgEl=svg;
    if(desk)desk.complete(frame);
  }

  var measureWave;
  function waveLabelFont(host) {
    if (!window.CanvasRenderingContext2D) return null;
    if (!measureWave) measureWave=document.createElement('canvas').getContext('2d');
    if (!measureWave) return null;
    var family=getComputedStyle(host).getPropertyValue('--font-mono').trim() || 'monospace';
    measureWave.font=(SF.waveStyle?.current().font||(!compactWave&&SF.dock?.contentMode?.()?12:10.5))+'px '+family;
    return measureWave;
  }
  function fitLabelText(node,ctx,maxWidth) {
    var name=node.textContent;
    node.setAttribute('aria-label',name);
    if (!ctx || ctx.measureText(name).width<=maxWidth) return;
    var suffix=name.match(/\[\d+\]$/)?.[0]||'';
    if(wave.trace && name.includes('.')){
      // Keep the instance nearest the leaf legible when repeated modules
      // have identical ports (lane[0].valid vs lane[1].valid).
      const dot=name.lastIndexOf('.');
      const leaf=name.slice(dot+1);
      const qualified=name.slice(name.lastIndexOf('.',dot-1)+1);
      if(qualified!==name&&ctx.measureText(qualified).width<=maxWidth){
        node.textContent=ctx.measureText('…'+qualified).width<=maxWidth?'…'+qualified:qualified;
        const title=document.createElementNS(node.namespaceURI,'title');title.textContent=name;node.appendChild(title);
        return;
      }
      if(ctx.measureText('…'+leaf).width<=maxWidth)suffix=leaf;
    }
    if (ctx.measureText('…'+suffix).width>maxWidth) suffix='';
    var lo=0,hi=name.length-suffix.length;
    while(lo<hi) {
      var mid=Math.ceil((lo+hi)/2);
      if(ctx.measureText(name.slice(0,mid)+'…'+suffix).width<=maxWidth) lo=mid;
      else hi=mid-1;
    }
    node.textContent=name.slice(0,lo)+'…'+suffix;
    var title=document.createElementNS(node.namespaceURI,'title');
    title.textContent=name;
    node.appendChild(title);
  }

  /* ---------- 右键菜单：折叠/展开、进制、模拟波形 ---------- */
  function closeWaveMenu(){SF.waveDeck?.closeContext();}

  function laneAt(clientY) {
    var host = el.wave;
    if (!host) return null;
    var r = host.getBoundingClientRect();
    var y=clientY-r.top;
    if (!wave.model||y<wave.model.top) return null;
    return wavePorts.hit(wave.model,y+host.scrollTop);
  }

  function laneOpts(name) {
    if (!wave.opts[name]) wave.opts[name] = {};
    return wave.opts[name];
  }

  function inputRow(sig,done=closeWaveMenu) {
    var group=document.createElement('form');
    group.className='hdl-wave-drive';
    var field=document.createElement('input');
    field.type='text';field.spellcheck=false;
    field.setAttribute('aria-label','驱动 '+sig.name+'，'+sig.bits+' 位');
    field.placeholder='0x、0b 或整数';
    var value=busText(readSignal(sig),'hex');
    if(value!=='x')field.value='0x'+value;
    var button=document.createElement('button');
    button.type='submit';
    button.className='hdl-btn';button.textContent='驱动';
    var error=document.createElement('span');
    error.setAttribute('role','alert');
    group.append(field,button,error);
    group.addEventListener('submit',function(event){
      event.preventDefault();
      try {
        setPortValue(sig,field.value);
        done();
      } catch (e) {
        error.textContent=e.message;
        field.focus();field.select();
      }
    });
    return group;
  }

  function openWaveMenu(e) {
    clearReadout();
    var host = el.wave;
    if (!host) return;
    closeWaveMenu();
    var lane = laneAt(e.clientY);
    if(SF.waveDeck&&SF.actionMenu){
      const signal=lane&&wave.signals[lane.sig];
      return SF.waveDeck.context(e,signal,lane?.name,signal&&laneOpts(signal.name),RADIX_LABELS,patch=>{
        if(!signal||!wave.signals.includes(signal))return;
        if(patch.hidden){changeLanes([signal.name],'remove');return;}
        Object.assign(laneOpts(signal.name),patch);
        renderWave();setWaveHint();
      });
    }
  }

  function onWaveContextMenu(e) {
    if (!wave.samples.length) return;
    e.preventDefault();
    openWaveMenu(e);
  }

  /* ---------- 波形交互：滚轮浏览，Ctrl 缩放时间、拖框选、双击全览 ---------- */
  var cancelWaveZoom = null;
  var splitDrag = null;         /* 拖「信号名 / 波形」分隔线时的起点 */

  function isSplitTarget(node) {
    return !!(node && node.classList && node.classList.contains('hdl-wave-split-hit'));
  }

  function onWaveWheel(e) {
    if(cancelWaveZoom){e.preventDefault();return;}
    const {kind,delta}=wavePorts.wheel(e);
    if(kind==='none')return;
    clearReadout();
    // The native scroll surface owns vertical scrolling on both sides of
    // the ruler, even at either edge or when every row already fits.
    if(kind==='scroll')return;
    e.preventDefault();
    if(!wave.samples.length)return;
    if(kind==='shift'){
      const lane=laneAt(e.clientY),names=SF.scope?.names()||[];
      if(lane&&names.length&&wave.model){
        const selected=new Set(names);
        const targets=wave.model.groups.filter(g=>selected.has(g.signal.name));
        if(targets.length){
          e.preventDefault();
          const host=el.wave,local=e.clientY-host.getBoundingClientRect().top;
          const group=wave.model.groups.find(g=>g.sig===lane.sig);
          const offset=group?(host.scrollTop+local-group.top)/group.step:0;
          for(const g of targets)laneOpts(g.signal.name).height=wavePorts.resizeHeight(g.step,delta);
          renderWave();
          const after=wave.model.groups.find(g=>g.sig===lane.sig);
          if(group&&after)host.scrollTop=after.top+offset*after.step-local;
          return;
        }
      }
    }
    var n = waveSpanN();
    var v = waveWindow();
    if (kind!=='zoom') wave.view = waveMath.pan(n,wave.view,
      Math.sign(delta)*(v.b-v.a)*(e.deltaMode?0.15:Math.min(.18,Math.abs(delta)*.0015)));
    else wave.view = waveMath.zoom(n, wave.view, fracAt(e.clientX), delta < 0 ? 0.8 : 1.25);
    renderWave({viewport:true});
    setWaveHint();
  }

  function onWaveDown(e) {
    clearReadout();
    if (e.button !== 0 || !wave.samples.length || cancelWaveZoom) return;
    const plotArea=plotRect();
    if(!e.target.closest?.('input,button,textarea,[contenteditable=true]'))el.wave.focus?.({preventScroll:true});
    const navigate=SF.deskWave&&e.shiftKey && e.clientX>=plotArea.left &&
      !e.ctrlKey&&!e.metaKey&&!e.altKey&&!isSplitTarget(e.target)&&
      !e.target.closest?.('[data-track-hit],[data-scope-command],[data-cursor],[data-collection]');
    if(navigate&&e.clientY-el.wave.getBoundingClientRect().top>=wave.model.top){
      SF.deskWave.pan(e,plotArea,waveWindow(),waveSpanN());return;
    }
    if(SF.scope?.down(e,laneAt(e.clientY),wave.signals))return;
    if(e.altKey && lab){
      e.preventDefault();const v=waveWindow(),at=v.a+fracAt(e.clientX)*(v.b-v.a);
      if(wave.trace?.native)SF.traceNative.indexOf(at).then(i=>lab.cursor(i)).catch(()=>{});
      else lab.cursor(toIndex(at));
      return;
    }
    /* 先看是不是按在分隔线上：拖它改标签列宽，不进框选也不进换位 */
    if (isSplitTarget(e.target)) {
      splitDrag = { x0: e.clientX, w0: waveLabelWidth(), id: e.pointerId };
      el.wave.classList.add('is-split-dragging');
      try { el.wave.setPointerCapture(e.pointerId); } catch (err) { /* 老 WebView 没有就算了 */ }
      if (e.preventDefault) e.preventDefault();
      return;
    }
    /* 左栏（标签列）按下 = 拽信号位置；按下就接管，不进入框选。 */
    var hostRect = el.wave.getBoundingClientRect();
    if (e.clientX - hostRect.left < waveLabelWidth()) {
      var lane = laneAt(e.clientY);
      if (lane) {
        waveDrag = { from: lane.sig, y0: e.clientY, moved: false, to: null };
        el.wave.classList.add('is-lane-dragging');
        try { el.wave.setPointerCapture(e.pointerId); } catch (err) { /* 老 WebView 没有就算了 */ }
        if (e.preventDefault) e.preventDefault();
        return;
      }
    }
    if(e.clientX<plotArea.left||e.clientX>plotArea.left+plotArea.width)return;
    const view=waveWindow(),top=wave.model?.top??wavePorts.TOP;
    const desk=!compactWave&&SF.dock?.contentMode?.()&&e.clientY-hostRect.top>=top;
    const seconds=wave.trace?.seconds;
    cancelWaveZoom=wavePorts.boxZoom(e,{
      host:el.wave,left:plotArea.left,width:plotArea.width,top,
      height:Math.max(0,el.wave.clientHeight-top),view,
      format:span=>seconds&&SF.traceData?SF.traceData.scaled(span,seconds,6):Number(span.toFixed(2))+' 点',
      done:()=>{cancelWaveZoom=null;},
      tap:ev=>{if(desk&&SF.deskWave)SF.deskWave.place(ev,view);else SF.scope?.tap(ev);},
      commit:(first,last)=>{
        wave.view=waveMath.select(waveSpanN(),view,first,last);
        renderWave({viewport:true});setWaveHint();
      }
    });
  }
  var probeFrame=0, probePointer=null;
  function clearReadout() {
    if (probeFrame) cancelAnimationFrame(probeFrame);
    probeFrame=0;
    probePointer=null;
    var cursor=el.wave?.querySelector('.hdl-wave-readout');
    if (cursor) cursor.hidden=true;
  }
  function readAtPointer(event) {
    probePointer={x:event.clientX,y:event.clientY};
    if (probeFrame) return;
    probeFrame=requestAnimationFrame(function(){
      probeFrame=0;
      if (!wave.samples.length || !el.wave || !probePointer || SF.waveDeck?.hasContext()) return clearReadout();
      var pointer=probePointer, host=el.wave;
      var plot=plotRect();
      var x=pointer.x-plot.hostLeft;
      var lane=laneAt(pointer.y);
      if(!lane || pointer.x<plot.left || pointer.x>plot.left+plot.width)return clearReadout();
      var v=waveWindow();
      var at=v.a+(pointer.x-plot.left)/plot.width*(v.b-v.a);
      var i=Math.max(0,Math.min(wave.samples.length-1,!wave.trace&&lane.kind==='analog'?Math.round(at):toIndex(at)));
      var sig=wave.signals[lane.sig];
      var bits=wave.trace?.native?SF.vcd.read(sig,at):valueAt(wave.samples.at(i),lane.sig);
      var raw=lane.kind==='bit' ? String(bits?.[Math.max(lane.bit,0)]??'x') : busText(bits,lane.radix);
      if (raw!=='x') raw=(lane.radix==='hex'?'0x':lane.kind!=='bit'&&lane.radix==='bin'?'0b':'')+raw;
      var cursor=host.querySelector('.hdl-wave-readout');
      if (!cursor) {
        cursor=document.createElement('div');
        cursor.className='hdl-wave-readout';
        cursor.setAttribute('aria-hidden','true');
        cursor.appendChild(document.createElement('span'));
        host.appendChild(cursor);
      }
      cursor.hidden=false;
      cursor.style.top=(host.scrollTop+wavePorts.TOP)+'px';
      cursor.style.height=Math.max(0,host.clientHeight-wavePorts.TOP)+'px';
      cursor.style.left=x+'px';
      var right=pointer.x-plot.left>plot.width/2;
      cursor.classList.toggle('is-right',right);
      cursor.firstChild.style.maxWidth=Math.max(50,(right?x:host.clientWidth-x)-12)+'px';
      const native=wave.trace?.native;
      if(native){
        const tick=Math.floor(at);
        const prefix=String(wave.trace.base+BigInt(tick))+'×'+wave.trace.unit+' · '+lane.name+'  ';
        cursor.firstChild.textContent=prefix+'…';
        const probe=probePointer;
        SF.traceNative.values([sig.name],tick).then(values=>{
          if(probe!==probePointer||native!==wave.trace?.native)return;
          const word=values[sig.name];
          cursor.firstChild.textContent=prefix+(lane.kind==='bit'?word.at(-1-Math.max(0,lane.bit)):
            SF.traceData.format(word,lane.radix));
        }).catch(()=>{if(probe===probePointer)cursor.firstChild.textContent=prefix+'不可用';});
      }else cursor.firstChild.textContent=(wave.trace?wave.samples.at(i).t+'×'+wave.trace.unit+' · #'+i:'#'+(i+1))+' · '+lane.name+'  '+raw;
    });
  }

  function onWaveMove(e) {
    if (splitDrag) {
      var next = clampLabelW(splitDrag.w0 + (e.clientX - splitDrag.x0));
      if (setWaveLabelWidth(next,false)) renderWave({ dragging: true });
      return;
    }
    if (waveDrag) {
      if (!waveDrag.moved && Math.abs(e.clientY - waveDrag.y0) > 3) waveDrag.moved = true;
      if (waveDrag.moved) {
        waveDrag.to = dropBoundary(e.clientY);
        paintDropLine(waveDrag.to);
      }
      return;
    }
    if(!cancelWaveZoom)readAtPointer(e);
  }
  function onWaveUp(e) {
    if (splitDrag) {
      splitDrag = null;
      el.wave.classList.remove('is-split-dragging');
      writeSettings();
      renderWave();
      setWaveHint();
      return;
    }
    if (waveDrag) {
      var drag = waveDrag;
      waveDrag = null;
      hideDropLine();
      el.wave.classList.remove('is-lane-dragging');
      if (e && e.pointerId != null) {
        try { el.wave.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
      if(drag.moved&&e&&SF.orb?.dropSignal(e,wave.signals[drag.from]))return;
      if (drag.moved && drag.to != null) applyVisibleMove(drag.from, drag.to);
      else if(!drag.moved)SF.scope?.pick(wave.signals[drag.from]?.name);
      return;
    }
  }

  function bindWaveView() {
    var host = el.wave;
    if (!host || host.dataset.waveBound) return;
    host.dataset.waveBound = '1';
    $('trace-open')?.addEventListener('click',()=>$('trace-input').click());
    $('trace-input')?.addEventListener('change',e=>{importVcd(e.target.files[0]);e.target.value='';});
    $('trace-live')?.addEventListener('click',()=>liveWave());
    lab=SF.createWaveLab?.({wave,valueAt,stop:stopSim,render:()=>{renderWave();setWaveHint();}});
    host.addEventListener('wheel', onWaveWheel, { passive: false });
    host.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!SF.actionMenu?.isOpen()&&SF.scope?.names().length){
        e.preventDefault();e.stopPropagation();SF.scope.selectMany([]);
      }
    });
    var frame=0;
    function redrawWave(){
      if (frame || cur!=='wave'&&!SF.hdlPanels?.ready()) return;
      frame=requestAnimationFrame(function(){
        frame=0;
        if ((cur==='wave'||SF.hdlPanels?.ready()&&SF.dock.isPanelVisible('hdl')) && !host.closest('[inert]')) renderWave({scroll:true});
      });
    }
    host.addEventListener('scroll',function(){
      clearReadout();
      // The browser dispatches one scroll event per rendering opportunity.
      // A second RAF here drops alternating positions during continuous input.
      if(wave.offset===host.scrollTop||host.closest('[inert]'))return;
      if(cur==='wave'||SF.hdlPanels?.ready()&&SF.dock.isPanelVisible('hdl')){
        if(frame){cancelAnimationFrame(frame);frame=0;}
        renderWave({scroll:true});
      }
    },{passive:true});
    if (window.ResizeObserver) new ResizeObserver(redrawWave).observe(host);
    el.waveFilter?.addEventListener('input',function(){
      host.scrollTop=0;
      renderWave();
      setWaveHint();
    });
    host.addEventListener('pointerdown', onWaveDown);
    host.addEventListener('pointermove', onWaveMove);
    host.addEventListener('pointerleave',clearReadout);
    host.addEventListener('pointerup', onWaveUp);
    host.addEventListener('pointercancel', onWaveUp);
    host.addEventListener('dblclick', function (e) {
      if(e.target?.closest?.('[data-track-hit],[data-scope-command],[data-cursor],[data-collection]'))return;
      if(!compactWave&&SF.dock?.contentMode?.()&&!isSplitTarget(e.target)&&e.clientX<plotRect().left){
        const lane=laneAt(e.clientY);
        if(lane)SF.lab.handle(()=>SF.deskWave.rtl(wave.signals[lane.sig].name))();
        return;
      }
      /* 双击分隔线 = 标签列回到默认宽度；此时不要再顺手把视窗也重置了 */
      if (isSplitTarget(e.target)) {
        if (setWaveLabelWidth(WAVE_LABEL_W)) { renderWave(); setWaveHint(); }
        if (e.preventDefault) e.preventDefault();
        return;
      }
      if (waveZoomed()) resetWaveView();
    });
    host.addEventListener('contextmenu', onWaveContextMenu);
  }

  function clearWave() {
    if(wave.trace){liveWave();return true;}
    wave.samples = [];
    wave.signals=wave.signals.filter(s=>!s.formula);
    lab?.reset();
    wave.lastTick = -1;
    wave.full = false;
    wave.view = null;
    newRecording();
    renderWave();
    setWaveHint();
    return true;
  }

  /* ---------- 复制图片：SVG → 透明 PNG → 剪贴板 ----------
   * 波形和电路图走同一条路：克隆节点、把计算样式写回属性（脱离页面也画得对），
   * 画布不填底色，粘出来就是透明背景。 */
  var SVG_PAINT_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size',
    'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'shape-rendering'];

  function inlineSvgPaint(svg) {
    var src = svg.querySelectorAll('*');
    var clone = svg.cloneNode(true);
    var dst = clone.querySelectorAll('*');
    var n = Math.min(src.length, dst.length);
    for (var i = 0; i < n; i += 1) {
      var cs = window.getComputedStyle(src[i]);
      if (!cs) continue;
      for (var j = 0; j < SVG_PAINT_PROPS.length; j += 1) {
        var p = SVG_PAINT_PROPS[j];
        var val = cs.getPropertyValue(p);
        if (!val) continue;
        if (p === 'stroke-dasharray' && val === 'none') continue;
        dst[i].setAttribute(p, String(val).trim());
      }
    }
    return clone;
  }

  /* box: 本地坐标的取景框；w/h: 输出像素尺寸。stripViewport 用于 joint 那种根 <g> 带 transform 的图。 */
  function svgMarkup(svg, box, w, h, stripViewport) {
    var clone = inlineSvgPaint(svg);
    if (stripViewport) {
      var kids = clone.children || [];
      for (var i = 0; i < kids.length; i += 1) {
        if (kids[i].tagName && kids[i].tagName.toLowerCase() === 'g' && kids[i].getAttribute('transform')) {
          kids[i].removeAttribute('transform');
          break;
        }
      }
    }
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(Math.round(w)));
    clone.setAttribute('height', String(Math.round(h)));
    clone.setAttribute('viewBox', box.x + ' ' + box.y + ' ' + box.w + ' ' + box.h);
    clone.removeAttribute('role');
    clone.removeAttribute('aria-label');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
  }

  function svgToPng(str, w, h, scale) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * scale));
        c.height = Math.max(1, Math.round(h * scale));
        var g = c.getContext('2d');
        g.drawImage(img, 0, 0, c.width, c.height);       /* 不填底色 = 透明 */
        c.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('生成 PNG 失败')); }, 'image/png');
      };
      img.onerror = function () { reject(new Error('SVG 画不出来')); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(str);
    });
  }

  function copyPng(blob, what) {
    if (!navigator.clipboard || !window.ClipboardItem) return Promise.reject(new Error('这个环境不支持复制图片'));
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () {
      toast(what + '已复制（PNG，透明背景）');
      return true;
    });
  }

  function waveMarkup() {
    if (!waveSvgEl) return null;
    var w = Number(waveSvgEl.getAttribute('width')) || (el.wave.clientWidth || 640);
    var h = Number(waveSvgEl.getAttribute('height')) || 200;
    return svgMarkup(waveSvgEl, { x: 0, y: 0, w: w, h: h }, w, h, false);
  }

  function copyWaveImage() {
    if (!wave.samples.length) { toast('还没有波形：先综合，再跑一会儿'); return Promise.resolve(false); }
    var str = waveMarkup();
    if (!str) { toast('波形还没画出来'); return Promise.resolve(false); }
    var w = Number(waveSvgEl.getAttribute('width')) || 640;
    var h = Number(waveSvgEl.getAttribute('height')) || 200;
    return svgToPng(str, w, h, 2).then(function (blob) { return copyPng(blob, '波形图'); })
      .catch(function (err) { toast('复制失败：' + (err && err.message ? err.message : err)); return false; });
  }

  /* 电路图取景框跟着当前缩放/平移走 —— 「当前视图」就是屏幕上这一块。 */
  function graphBox() {
    var svg = el.paper && el.paper.querySelector('svg');
    if (!svg) return null;
    var W = svg.clientWidth || el.paper.clientWidth || 800;
    var H = svg.clientHeight || el.paper.clientHeight || 600;
    var sc = { sx: 1, sy: 1 };
    var tr = { tx: 0, ty: 0 };
    try {
      if (paper && paper.scale) sc = paper.scale();
      if (paper && paper.translate) tr = paper.translate();
    } catch (err) { /* 没 paper 就按 1:1 */ }
    var sx = Math.abs(sc.sx) || 1;
    var sy = Math.abs(sc.sy) || 1;
    return {
      svg: svg,
      px: { w: W, h: H },
      box: { x: -tr.tx / sx, y: -tr.ty / sy, w: W / sx, h: H / sy }
    };
  }

  function copyGraphImage() {
    if(stagingScene||circuit?.fast)return (stagingScene||circuit).copy().then(blob=>copyPng(blob,'电路图')).catch(e=>{toast(e.message);return false});
    var g = graphBox();
    if (!g) { toast('请在「流程」中运行 schematic 生成原理图'); return Promise.resolve(false); }
    var str = svgMarkup(g.svg, g.box, g.px.w, g.px.h, true);
    return svgToPng(str, g.px.w, g.px.h, 2).then(function (blob) { return copyPng(blob, '电路图'); })
      .catch(function (err) { toast('复制失败：' + (err && err.message ? err.message : err)); return false; });
  }

  /* ---------- DigitalJS（懒加载） ---------- */
  function loadDigitaljs() {
    if (window.digitaljs) return Promise.resolve(window.digitaljs);
    if (djLoading) return djLoading;
    djLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = DIGITALJS_SRC;
      s.async = true;
      s.onload = function () {
        if (window.digitaljs) { resolve(window.digitaljs); return; }
        djLoading = null;
        reject(new Error('DigitalJS 加载了但没导出 digitaljs 全局'));
      };
      s.onerror = function () {
        djLoading = null;
        reject(new Error('DigitalJS 脚本加载失败（' + DIGITALJS_SRC + '）'));
      };
      document.head.appendChild(s);
    });
    return djLoading;
  }

  function destroyCircuit() {
    drawing=0;
    waveCellCache.clear();
    if (circuit && typeof circuit.shutdown === 'function') {
      try { circuit.shutdown(); } catch (e) { /* 已经坏了就别再炸一次 */ }
    }
    if (paper) {
      // A JointJS paper owns an animation frame and delegated pointer events.
      // Only remove the private canvas element, never the permanent host.
      try {
        paper.freeze?.();
        if (paper.el && paper.el!==el.paper) paper.remove?.();
        else {paper.stopListening?.();paper.undelegateEvents?.();paper.off?.();}
      } catch (_) {}
    }
    circuit = null;
    paper = null;
    if (stepTimer) { clearInterval(stepTimer); stepTimer = null; }
    simOn = false;
    if (el.paper) el.paper.innerHTML = '';
    updateSimButtons();
  }

  function updateSimButtons() {
    SF.scope?.state();
    /* circuit.running 要等 worker 回话才置真，按钮会先显示成「▶ 运行」再跳一下 ——
     * 自己记一份意图态，按下就翻转，引擎回话后以它为准。 */
    var running = !!(circuit && (simOn || circuit.running));
    if (el.run) {
      el.run.disabled = !circuit || !!wave.trace || !!stagingScene;
      el.run.textContent = running ? '⏸ 暂停' : '▶ 运行';
      el.run.title = running ? '暂停实时仿真' : '开始实时仿真（每拍翻一次 clk）';
      el.run.classList.toggle('is-on', running);
    }
    if (el.step) el.step.disabled = !circuit || !!wave.trace || !!stagingScene;
    if (el.waveRun) {
      el.waveRun.textContent=running?'⏸ 暂停':'▶ 运行';
      el.waveRun.classList.toggle('is-on',running);
      el.waveRun.disabled=!circuit || !!wave.trace;
    }
    if (el.waveStep) el.waveStep.disabled=!circuit || !!wave.trace;
    if (el.waveReset) el.waveReset.disabled=!circuit || !!wave.trace || resetIndex()<0;
    if (el.waveUnit) el.waveUnit.disabled=!!wave.trace;
    if (el.fit) el.fit.disabled = !paper&&!stagingScene;
    if (el.graphCopy) el.graphCopy.disabled = !paper&&!stagingScene;
    if (el.waveCopy) el.waveCopy.disabled = !waveSvgEl;
    if (el.waveFit) el.waveFit.disabled = !waveSvgEl;
    if (el.zoomIn) el.zoomIn.disabled = !circuit&&!stagingScene;
    if (el.zoomOut) el.zoomOut.disabled = !circuit&&!stagingScene;
  }

  /* ---------- DigitalJS 电路图可读性调整 ---------- */
  /* 一根线扇出到多个负载时，网表会给每一段都写同一个 connector.name；DigitalJS 把
   * 每段的名字都画一遍，密一点的电路（计数器、多路选择器）就叠成一团。绘图前只保留
   * 每个名字第一次出现的标签，其余留空；返回浅拷贝，原网表仍供波形与驱动索引使用。 */
  function displayNetlist(netlist) {
    if (!netlist || !netlist.connectors || !netlist.connectors.length) return netlist;
    var seen = {};
    var conns = netlist.connectors.map(function (c) {
      if (!c || typeof c.name !== 'string' || !c.name) return c;
      var keep = !Object.prototype.hasOwnProperty.call(seen, c.name);
      if (keep) seen[c.name] = true;
      return Object.assign({}, c, { name: keep ? c.name : '' });
    });
    return Object.assign({}, netlist, { connectors: conns });
  }

  /* DigitalJS 默认的元件框和 7/8pt 端口字在 WebView 里太小：矩形门 80×30、
   * 多路器和总线切片 40 宽、触发器 80 宽，长端口名（clk/srst/en）常和相邻行贴在一起。
   * 第一次出图前把常规元件放大一档、字放大到 8.5/9.5pt，并让多输入门形状同步放大；
   * 这里只改显示用类和尺寸，不改逻辑、端口 id 与网表。 */
  // Detached SVG text has no metrics. Temporarily mount just the box whose
  // exact width DigitalJS needs for ELK, leaving the other cell views detached.
  var widthHost=null;
  function measureBoxInDocument(proto) {
    var measure=proto && proto._calculateBoxWidth;
    if (typeof measure!=='function' || measure.__dwMounted) return;
    function mounted() {
      var node=this.el;
      const full=()=>{
        const natural=measure.apply(this,arguments);
        return SF.hdlDisplay?.width(this,natural)??natural;
      };
      if (!widthHost || !node || node.isConnected) return full();
      var parent=node.parentNode,after=node.nextSibling;
      widthHost.appendChild(node);
      try {return full();}
      finally {
        if (parent) parent.insertBefore(node,after);
        else node.remove();
      }
    }
    mounted.__dwMounted=true;
    proto._calculateBoxWidth=mounted;
  }
  function styleDigitaljs(dj) {
    if (!dj || !dj.cells || styledDj === dj) return;
    styledDj = dj;
    var cells = dj.cells;
    SF.hdlDisplay?.prepare(cells.Subcircuit?.prototype);
    SF.hdlDisplay?.alignInputs(cells);
    Object.keys(cells).forEach(function (name) {
      var C = cells[name];
      measureBoxInDocument(C && C.prototype);
      var def = C && C.prototype && C.prototype.defaults;
      if (!def) return;
      if (def.size) def.size = Object.assign({}, def.size);
      if (def.attrs) {
        ['label', 'value', 'ioname', 'type', 'info'].forEach(function (key) {
          var a = def.attrs[key];
          if (a && typeof a === 'object') a.fontSize = '9.5pt';
        });
      }
      var groups = def.ports && def.ports.groups;
      if (!groups) return;
      Object.keys(groups).forEach(function (g) {
        var ga = groups[g] && groups[g].attrs;
        if (!ga) return;
        if (ga.bits && typeof ga.bits === 'object') ga.bits.fontSize = '8.5pt';
        if (ga.iolabel && typeof ga.iolabel === 'object') ga.iolabel.fontSize = '9.5pt';
        if (ga.port && typeof ga.port === 'object') {
          ga.port = Object.assign({}, ga.port, { r: 8 });
        }
      });
    });
    function grow(name, width, height) {
      var C = cells[name];
      var sz = C && C.prototype && C.prototype.defaults && C.prototype.defaults.size;
      if (!sz) return;
      if (width) sz.width = width;
      if (height) sz.height = height;
    }
    grow('Gate', 96, 34);
    grow('Constant', 96, 34);
    grow('Dff', 112);
    grow('BusSlice', 56, 30);
    grow('BusRegroup', 56);
    grow('Mux', 56);
    grow('GenMux', 52);
    grow('Clock', 40, 40);
    var GX = cells.GateX1;
    if (GX && GX.prototype && typeof GX.prototype.initialize === 'function' && !GX.prototype.__twReadable) {
      GX.prototype.__twReadable = true;
      var initGX = GX.prototype.initialize;
      GX.prototype.initialize = function () {
        initGX.apply(this, arguments);
        var inputs = this.get('inputs') || 2;
        var s = 1.25;
        var i = (inputs / 2) * s;
        this.set('size', { width: 60 * i, height: 32 * i });
        this.attr('body/transform', 'translate(-4, 0) scale(' + i + ')');
        var px = 30 * i;
        var wx = px + 20 * s;
        this.prop('ports/groups/in/position/args/dx', px);
        this.prop('ports/groups/in/attrs/wire/x2', -wx);
        this.prop('ports/groups/in/attrs/port/refX', -wx);
        this.prop('ports/groups/out/position/args/dx', -px);
        this.prop('ports/groups/out/attrs/wire/x2', wx);
        this.prop('ports/groups/out/attrs/port/refX', wx);
      };
    }
    var W = cells.Wire;
    if (W && W.prototype && typeof W.prototype.initialize === 'function' && !W.prototype.__twReadable) {
      W.prototype.__twReadable = true;
      var initWire = W.prototype.initialize;
      W.prototype.initialize = function () {
        initWire.apply(this, arguments);
        if (this.has && this.has('netname') && typeof this.label === 'function') {
          try {
            this.label(0, {
              position:{distance:0.5,offset:{x:0,y:-12}},
              attrs:{label:{fontSize:'9pt',textAnchor:'middle',textVerticalAnchor:'middle',
                fill:'#182e3c',stroke:'#fff',strokeWidth:2.5,paintOrder:'stroke'}}
            });
          } catch (e) { /* Preserve a label supplied by another engine. */ }
        }
      };
    }
  }

  /* 把网表画出来。失败一律落到状态条，不让异常冒到全局。 */
  function render(netlist, requestId) {
    return loadDigitaljs().then(async function (dj) {
      if (requestId!==pending) return;
      var engine=SF.hdlLayout;
      if (engine) await engine.next();
      if (requestId!==pending) return;
      /* 先确认容器在，再拆旧电路：拆完才失败会把面板留在「有状态条、没电路」的半截里。 */
      if (!el.paper) throw new Error('找不到电路图容器');
      styleDigitaljs(dj);
      var nextCircuit = new dj.Circuit(displayNetlist(netlist));
      destroyCircuit();
      circuit=nextCircuit;
      drawing=requestId;
      var surface=el.paper;
      if (engine) {
        surface=document.createElement('div');
        surface.className='hdl-canvas';
        widthHost=document.createElementNS('http://www.w3.org/2000/svg','svg');
        widthHost.setAttribute('class','djs joint-paper');
        widthHost.style.cssText='position:fixed;visibility:hidden;contain:strict;inset:0;pointer-events:none';
        document.body.appendChild(widthHost);
      }
      // Measure SVG labels before ELK placement, including when the graph tab
      // is hidden. A detached element reports a zero-width bounding box.
      try {
        paper = circuit.displayOn(surface);
        SF.hdlDisplay?.usePinAnchors(paper);
      } finally {
        if (widthHost) {widthHost.remove();widthHost=null;}
      }
      if (engine) {
        // Split expensive SVG view creation without changing route quality.
        surface.style.width=surface.style.height='100%';
        el.paper.appendChild(surface);
        if (paper.isAsync?.()) paper.freeze();
        var mode=await engine.ready(circuit._graph);
        if (requestId!==pending || circuit!==nextCircuit) return;
        state.layout=mode;
        if (paper.isAsync?.()) paper.unfreeze({batchSize:12});
      }
      /* digitaljs 在 _makePaper 里挂了 `render:done → paper.fitToContent(...)`。joint 每
       * 走完一批视图更新就发一次 render:done —— 仿真一跑，每 10 ms 都有信号文本在变，
       * 于是**每一拍把视图重新 fit 一遍**：刚拖出来的平移、刚滚的缩放下一拍就被抹平，
       * 运行中看着就是「根本移不动」。把它的 fitToContent 弄成空操作。
       * 我们自己的「适应窗口」走 paper.transformToFitContent，不受影响。 */
      if (paper && typeof paper.fitToContent === 'function') {
        paper.fitToContent = function () { return this; };
      }
      /* 一只手拖图：joint 默认让元件跟着鼠标走。我们已经在整个宿主上开了平移手势，两者
       * 一起动就是「按在元件上拖 → 元件跑了、画布也跑」的乱图。把它的拖拽类交互全关掉；
       * 看值、双击展开子模块这些是 DOM 事件，不受影响。 */
      if (paper && typeof paper.translate === 'function' && !paper.__traced) {
        paper.__traced = true;
        var _tr = paper.translate.bind(paper);
        var _sc = typeof paper.scale === 'function' ? paper.scale.bind(paper) : null;
        paper.translate = function () {
          var r = _tr.apply(null, arguments);
          trace('paper.translate', { args: [].slice.call(arguments), from: stackTop(3) });
          return r;
        };
        if (_sc) {
          paper.scale = function () {
            var r = _sc.apply(null, arguments);
            trace('paper.scale', { args: [].slice.call(arguments), from: stackTop(3) });
            return r;
          };
        }
      }
      if (paper && paper.options) {
        paper.options.interactive = {
          elementMove: false, linkMove: false, labelMove: false, arrowheadMove: false,
          vertexMove: false, vertexAdd: false, vertexRemove: false, useLinkTools: false
        };
      }
      /* DigitalJS 用 width:100／height:100 建 paper，joint 会把这两个数字写成宿主元素的
       * 内联样式。宿主是 flex 子项，内联 100px 一旦生效，clientWidth 就锁死在 100，
       * 之后「适应窗口」读到的全是这个死值，图缩在左上角一条窄带里。清掉，尺寸交给布局。 */
      el.paper.style.width = '';
      el.paper.style.height = '';
      fitPending = true;
      if (paper && paper.on) {
        paper.on('render:done', function () {
          /* 任何一批视图更新之后，把用户看到的视图写回去（见 viewPin 的注释）。 */
          if (viewPin) applyView(viewPin);
          updateSimButtons();
        });
      }
      /* 波形：换电路就重开一轮，旧信号名留着会跟新网表对不上。 */
      resetWave(netlist);
      scheduleFit();
      watchPaperSize();
      var box0 = el.paper.getBoundingClientRect();
      paperBox = { w: Math.round(box0.width), h: Math.round(box0.height) };
      bindPan();
      bindWheel();
      updateSimButtons();
      var warn = typeof circuit.hasWarnings === 'function' && circuit.hasWarnings();
      return { warnings: !!warn };
    });
  }

  /* ---------- 综合 ---------- */
  function ensureWorker() {
    if (worker) return worker;
    var Ctor = window.Worker;
    if (!Ctor) throw new Error('当前环境没有 Worker，无法综合');
    worker = new Ctor('js/hdl-synth.worker.js', { type: 'module' });
    SF.inputBridge?.attach(worker);
    worker.addEventListener('message', onWorkerMessage);
    worker.addEventListener('error', function (ev) {
      worker=null;
      setStatus('error', '综合引擎出错：' + ((ev && ev.message) || '未知错误'));
    });
    return worker;
  }

  function onWorkerMessage(ev) {
    var msg = ev.data || {};
    if (msg.id !== pending){msg.scenePort?.close();return}
    if (!msg.ok) {
      state.rendering=false;state.autoSim=false;
      stagingScene?.shutdown();stagingScene=null;updateSimButtons();
      completeBuild(msg.id,Error(msg.error||'综合失败'));
      setStatus('error', msg.error || '综合失败', msg.ms ? msg.ms + ' ms' : '');
      setLog(msg.log || '', true);
      if (el.detailToggle) el.detailToggle.classList.remove('hidden');
      return;
    }
    setLog(msg.log || '', false);
    if (el.detailToggle) el.detailToggle.classList.add('hidden');
    var st = msg.stats || {};
    state.rendering=true;
    setStatus('ok', '综合成功', [
      (msg.modules && msg.modules.length ? msg.modules.join(' / ') : ''),
      (st.devices || 0) + ' 元件',
      (st.connectors || 0) + ' 连线',
      areaLine(msg.area),
      msg.ms + ' ms'
    ].filter(Boolean).join(' · '));
    state.stats = st;
    var autoSim = state.autoSim === true;
    state.autoSim = false;
    if(!msg.scene)reportBuild(msg.id,79,'安排元件与连线');
    (msg.scene?mountScene(msg):render(msg.netlist,msg.id)).then(function () {
      if (msg.id!==pending) return;
      drawing=0;
      lastSynthSig=pendingSig;
      state.rendering=false;
      syncBusy();
      state.text='原理图已就绪';if(el.statusText)el.statusText.textContent=state.text;
      completeBuild(msg.id);
      if (!autoSim) return;
      /* 「综合并仿真」：综合完直接开跑，波形从第一拍开始记。 */
      startSim();
      if (cur === 'graph') return;
      show('graph');
    }).catch(function (err) {
      if (msg.id!==pending) return;
      state.rendering=false;
      completeBuild(msg.id,err);
      if(!msg.scene){lastSynthSig='';destroyCircuit()}
      setStatus('error', '电路图渲染失败：' + (err && err.message ? err.message : err));
    });
  }

  /* 综合：读工程里列出的源文件，一起交给 Yosys。force=false 时清单和内容都没变就跳过。 */
  function synthNow(force, autoSim, options) {
    const activeFiles=SF.hdlWorkflow?.selected()||settings.project;
    if (!activeFiles.length) {
      setStatus('idle', '工程里还没有源文件');
      destroyCircuit();
      return false;
    }
    var requestId=++seq;
    if(buildSession)SF.hdlEngine?.cancel('synth');
    interruptDrawing();
    pending=requestId;
    startBuild(requestId,options);
    pendingSig='';
    var top0 = options?.top ?? SF.hdlWorkflow?.top() ?? (el.top && el.top.value || '').trim();
    var allInMemory = activeFiles.every(function (f) { return typeof f.text === 'string'; });
    if (allInMemory) {
      /* 工程里全是内存里的源码（示例/粘贴），同步发出去：点一下立刻有反应 */
      return postSynth(activeFiles.map(function (f) {
        var nm = f.name || baseName(f.path);
        return { name: nm, rel: f.path ? relPath(f.path) : nm, text: f.text };
      }), top0, force, autoSim);
    }
    setStatus('running','正在读取工程源文件…');
    return readSources().then(function (sources) {
      if (requestId!==pending) return false;
      return postSynth(sources, top0, force, autoSim);
    }).catch(function (err) {
      if (requestId!==pending) return false;
      completeBuild(requestId,err);
      setStatus('error', '读源文件失败：' + (err && err.message ? err.message : err));
      return false;
    });
  }

  /* 真正投递：算指纹、判缓存、起 worker。异步读盘与同步内存两条路都收在这里。
   * synthNow 的返回值：全是内存源码时是 boolean（同步），需要读盘时是 Promise<boolean>。 */
  function postSynth(sources, top, force, autoSim) {
    {
      var sig={top:top,device:settings.device,frontend:settings.frontend,sources:sources};
      var old=lastSynthSig;
      if (!force && old && sig.top===old.top && sig.device===old.device && sig.frontend===old.frontend &&
          (SF.hdlFiles?SF.hdlFiles.same(sources,old.sources):JSON.stringify(sources)===JSON.stringify(old.sources))) {
        pendingSig=old;
        completeBuild(pending);
        if (state.status!=='ok') setStatus('ok', '已是最新');
        return false;
      }
      try {
        if (!SF.hdlEngine) ensureWorker();
      } catch (err) {
        completeBuild(pending,err);
        setStatus('error', err && err.message ? err.message : String(err));
        return false;
      }
      state.autoSim = autoSim === true;
      pendingSig = sig;
      setStatus('running', '正在综合 ' + sources.length + ' 个源文件…');
      var req={id:pending,sources:sources,top:top,device:settings.device,frontend:settings.frontend,backend:buildSession?.options?.backend,steps:buildSession?.options?.steps};
      if (SF.hdlEngine) {
        SF.hdlEngine.synthesize(req,(p,s,port)=>{reportBuild(req.id,p,s);if(port)earlyScene(req.id,port)}).then(function (data) {onWorkerMessage({data:data});},function (err) {
          if (req.id!==pending) return;
          stagingScene?.shutdown();stagingScene=null;updateSimButtons();
          completeBuild(req.id,err);
          setStatus(err.name==='AbortError'?'idle':'error',err.message||String(err));
        });
      } else worker.postMessage(req);
      return true;
    }
  }

  /* 防抖：只有「示例」这类程序化改动才会用到，编辑已经没有了。 */
  function scheduleSynth() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      if (!panelIsVisible()) return;
      SF.hdlWorkflow?.autoSchematic?.();
    }, SYNTH_DEBOUNCE);
  }

  /* ---------- 标签 ---------- */
  function show(tab,options) {
    if (tab !== 'design' && tab !== 'project' && tab !== 'graph' && tab !== 'wave') tab = 'project';
    cur = tab;
    if(SF.hdlPanels?.ready()&&!options?.fromPanel)SF.hdlPanels.focus(tab);
    SF.contentDesk?.sync();
    SF.projectDeck?.tab(tab);
    SF.workbench?.refresh?.();
    if(!options?.transient)writeStore(STORE_TAB, tab);
    var buttons = el.panel ? el.panel.querySelectorAll('[data-hdl-tab]') : [];
    for (var i = 0; i < buttons.length; i += 1) {
      var name = buttons[i].getAttribute('data-hdl-tab');
      buttons[i].classList.toggle('is-active', name === tab);
      buttons[i].setAttribute('aria-selected', name === tab ? 'true' : 'false');
    }
    if(!SF.hdlPanels?.ready()){
    $('hdl-pane-design')?.classList.toggle('hidden',tab!=='design');
    if (el.paneProject) el.paneProject.classList.toggle('hidden', tab !== 'project');
    if (el.paneGraph) el.paneGraph.classList.toggle('hidden', tab !== 'graph');
    if (el.paneWave) el.paneWave.classList.toggle('hidden', tab !== 'wave');
    }
    if (tab === 'wave') {
      /* 波形是按拍记的，切过去只要把已有的画出来；采样在后台照常进行。 */
      renderWave();
      setWaveHint();
    } else if (tab === 'graph') {
      if (paper) {
        /* 隐藏时 render 的那张图从来没算过缩放，切过来补一次。 */
        if (fitPending) {
          fitPending = false;
          scheduleFit();
        }
        setTimeout(function () { updateSimButtons(); }, 0);
      }
    } else if (tab==='design') {
      SF.hdlDesign?.open();
    } else if (el.projectList) {
      renderProject();
    }
    return true;
  }

  function toggleRun() {
    if (!circuit) return false;
    return simOn ? stopSim() : startSim();
  }

  /* 开跑（幂等）：复位 → 起自己的节拍。
   *
   * 不调用 circuit.start()：那只是让 DigitalJS 自己的 setInterval 开始推，而它
   * 在窗口失焦时会被浏览器节流，波形就跟着停摆、读到的还是 x。这里把引擎当纯
   * DigCalulator用 —— 一拍手动 updateGates 到底，再读电平。 */
  function startSim() {
    if(wave.trace){toast("请先返回实时仿真");return false;}
    if (!circuit) return false;
    try {
      if (typeof circuit.stop === 'function') circuit.stop();
    } catch (e) { /* 没起过就没什么可停的 */ }
    prepareInputs();
    simOn = true;
    if (stepTimer) clearInterval(stepTimer);
    stepTimer = setInterval(function () { stepOnce(true); }, settings.period);
    updateSimButtons();
    setWaveHint();
    return true;
  }

  function stopSim() {
    if (stepTimer) {
      clearInterval(stepTimer);
      stepTimer = null;
    }
    simOn = false;
    updateSimButtons();
    return true;
  }

  /* 适应窗口。
   *
   * 三个坑各自踩过一次：
   *   1. joint 3.x 的 API 名字随版本变（transformToFitContent / scaleContentToFit /
   *      fitToContent），写死一个就有一半环境静默不动 —— 这里按可用性挑一个；
   *   2. 面板隐藏时容器宽高是 0，算出来的缩放是垃圾值，所以隐藏时干脆不算，
   *      等切到「电路图」标签再补一次（见 show()）；
   *   3. 刚 displayOn 完元素还没进布局，bbox 是空的 —— 调用方用 rAF 推一帧再进来。
   */
  function fitView() {
    if(stagingScene)return stagingScene.fit();
    if(circuit?.fast)return circuit.fit();
    if (!paper) return false;
    var host = el.paper;
    if (!host || !host.clientWidth || !host.clientHeight) return false;
    /* 4. 面板隐藏时 render 的 paper 尺寸是 0（joint 的 getComputedSize 直接读
     *    el.clientWidth），之后 el 有尺寸了它也不会自己更新 —— 不改尺寸的话
     *    缩放算得再对，内容照样被裁在画布外。 */
    if (typeof paper.setDimensions === 'function') {
      try { paper.setDimensions(host.clientWidth, host.clientHeight); } catch (e) { /* 老版本没有就算了 */ }
    }
    trace('fit', { host: [host.clientWidth, host.clientHeight], from: stackTop(3) });
    try {
      if (typeof paper.transformToFitContent === 'function') {
        paper.transformToFitContent({padding:20,maxScale:1.2,verticalAlign:'middle',horizontalAlign:'middle'});
      } else if (typeof paper.scaleContentToFit === 'function') {
        paper.scaleContentToFit({padding:20,useModelGeometry:true,maxScale:1.2,verticalAlign:'middle',horizontalAlign:'middle'});
      } else if (typeof paper.fitToContent === 'function') {
        paper.fitToContent({ padding: 20, allowNewOrigin: 'any' });
      } else {
        return false;
      }
    } catch (e) {
      return false;
    }
    /* 适应窗口是 joint 算的比例，把它折回档位：否则「+」第一下会跳回老比例。 */
    try {
      var sc = typeof paper.scale === 'function' ? paper.scale() : null;
      if (sc && sc.sx) setZoomLevel(levelOfScale(sc.sx));
    } catch (e) { /* 读不到就当没这回事 */ }
    pinView();   /* 适应窗口之后的视图也要钉住，否则下一次重绘又把它冲掉 */
    return true;
  }

  /* 宿主尺寸随时会变（拖侧栏、拉窗口、停靠切换）。没有观察器时 paper 只在 render 那一次
   * 量过尺寸，之后一直用旧值：拖宽留白、拖窄裁边。这里只重设画布，缩放仍走 fitView。 */
  var paperBox = { w: 0, h: 0 };
  var lastZoomAt = 0;         /* 上一次手动缩放的时刻：之后 800ms 内不抢着适应窗口 */

  /* RO 会在「重画」时也响（resetCells 换了 svg 的尺寸属性），这时**不能**重新适应窗口：
     用户刚滚轮缩放过的比例会被 fitView 一把改回去，表现为「滚轮没反应」。
     只认宿主自己的尺寸真的变了（拖窗口、切停靠模式）。 */
  function watchPaperSize() {
    if (paperRO || !window.ResizeObserver || !el.paper) return;
    paperRO = new ResizeObserver(function () {
      if (!paper||circuit?.fast) return;
      var b = el.paper.getBoundingClientRect();
      if (!b.width || !b.height) return;
      var w = Math.round(b.width);
      var h = Math.round(b.height);
      var dimsChanged = w !== paperBox.w || h !== paperBox.h;
      if (dimsChanged) {
        paperBox = { w: w, h: h };
        try {
          paper.setDimensions(w, h);
        } catch (e) {
          return;
        }
      }
      /* 刚滚过轮就别急着 fit：内容溢出会冒出滚动条，宿主尺寸量出来的差值会
         触发一次适应窗口，把用户刚放大的比例一把改回去。 */
      var recent = typeof performance !== 'undefined' && performance.now
        ? performance.now() - lastZoomAt < 800
        : false;
      if (dimsChanged && !recent) scheduleFit();
    });
    paperRO.observe(el.paper);
  }

  /* 空白处拖拽平移。joint 的 paper 默认只让元件跟着鼠标走，画布本身不动 —— 网表一大
   * 就只看得到左上角，滚轮还没接上，等于整图卡死。「适应窗口」只能回到全局，
   * 想看某一段中间区域就没有手段了。这里把拖拽接到 paper.translate() 上。 */
  var panBound = false;
  var panDrag = null;

  /* ── 视图事件记录（默认关，`SF.hdl._trace(true)` 打开） ─────────────────────
   * 用来回答「拖的时候到底谁在动视图」：我们自己的平移、joint 的 fit、digitaljs 自己
   * 往 paper 上写的 translate/scale，全都记一条带调用栈的记录，谁动的赖不掉。 */
  /* ── 视图钉住 ───────────────────────────────────────────────────────────────
   * 「图里任何一个元素变一下（信号变色、引脚高亮、文本刷新），视图就跳回原位」——
   * joint 每走完一批视图更新都会发 render:done，digitaljs 在那上面挂了 fitToContent，
   * 它自己还有一些地方 resetCells（会把 translate 改成它算的值）。与其逐个去拦，不如
   * 记住用户此刻看到的视图，重绘之后原样写回去。用户没动过视图时不钉（让首次 fit 生效）。 */
  var viewPin = null;

  function readView() {
    if (!paper) return null;
    var s = typeof paper.scale === 'function' ? (paper.scale() || {}) : {};
    var t = typeof paper.translate === 'function' ? (paper.translate() || {}) : {};
    var sx = typeof s.sx === 'number' ? s.sx : 1;
    return { s: sx, tx: t.tx || 0, ty: t.ty || 0 };
  }

  /* 写回去的时候会再发一批视图更新 → 又进 render:done。不设闸就会自己咬自己：
   * 悬停一下元素，缩放/平移被反复写，视图抖动，定时器也被挤得跑不动（仿真像卡死）。
   * 所以 (1) 只在真的不一样时才写；(2) 写的这一轮直接放过。 */
  var applyingView = false;

  function viewDiffers(v) {
    var cur = readView();
    if (!cur) return true;
    return Math.abs(cur.s - v.s) > 1e-6 || Math.abs(cur.tx - v.tx) > 0.5 || Math.abs(cur.ty - v.ty) > 0.5;
  }

  function applyView(v) {
    if (!paper || !v || applyingView) return false;
    if (!viewDiffers(v)) return false;
    var cur = readView();
    applyingView = true;
    try {
      if (typeof paper.scale === 'function' && Math.abs(cur.s - v.s) > 1e-6) paper.scale(v.s, v.s);
      if (typeof paper.translate === 'function') {
        if (Math.abs(cur.tx - v.tx) > 0.5 || Math.abs(cur.ty - v.ty) > 0.5) paper.translate(v.tx, v.ty);
      }
    } catch (e) { /* 老版本没有这些 API 就算了 */ } finally { applyingView = false; }
    return true;
  }

  function pinView() {
    viewPin = readView();
    return viewPin;
  }

  var traceOn = false;     /* 默认不记：设置里勾「视图事件记录」才记（只进内存环形缓冲） */
  var traceBuf = [];
  var TRACE_MAX = 600;

  function stackTop(n) {
    var lines = String(new Error().stack || '').split('\n').slice(2, 2 + (n || 2));
    return lines.map(function (l) { return l.trim().replace(/^at\s+/, '').slice(0, 90); });
  }

  /* 事件落点在哪个器件上（joint 的 view 元素带 model-id）。 */
  function cellIdOf(node) {
    var n = node;
    for (var i = 0; n && i < 6; i++, n = n.parentNode) {
      if (n.getAttribute) {
        var id = n.getAttribute('model-id');
        if (id) return id;
      }
    }
    return null;
  }

  /* 把最近这一串事件摊在面板底部（图上直接看得见，不用开控制台）。 */
  function fmtTrace(r) {
    var d = r.d || {};
    if (r.ev === 'down') return r.t + ' down  目标=' + (d.target || '?') + ' 器件=' + (d.cell || '-') + ' 基准=' + JSON.stringify(d.base);
    if (r.ev === 'move') return r.t + ' move  +' + d.dx + '+' + d.dy + ' → ' + JSON.stringify(d.set);
    if (r.ev === 'up') return r.t + ' up    ' + (d.last ? JSON.stringify(d.last) : '');
    if (r.ev === 'fit') return r.t + ' fit   宿主=' + JSON.stringify(d.host) + ' 来自 ' + (d.from || []).join(' / ');
    if (r.ev === 'paper.translate' || r.ev === 'paper.scale') {
      return r.t + ' ' + r.ev + ' ' + JSON.stringify(d.args) + ' 来自 ' + (d.from || []).join(' / ');
    }
    return r.t + ' ' + r.ev + ' ' + JSON.stringify(d).slice(0, 120);
  }

  function showTrace() {
    if (!traceOn || !el.trace) return;
    var rows = traceBuf.slice(-18);
    el.trace.textContent = rows.map(fmtTrace).join('\n');
    el.trace.hidden = false;
  }

  function trace(ev, data) {
    if (!traceOn) return;
    traceBuf.push({ t: Math.round(performance.now()), ev: ev, d: data });
    if (traceBuf.length > TRACE_MAX) traceBuf.shift();
  }

  function onPanDown(evt) {
    if (!paper || typeof paper.translate !== 'function') return;
    var e = (evt && evt.originalEvent) || evt || {};
    var t = paper.translate() || { tx: 0, ty: 0 };
    panDrag = { x: e.clientX || 0, y: e.clientY || 0, tx: t.tx || 0, ty: t.ty || 0 };
    trace('down', {
      x: panDrag.x, y: panDrag.y, base: [panDrag.tx, panDrag.ty],
      target: evt && evt.target ? (evt.target.tagName || '?') + '.' + String(evt.target.getAttribute && evt.target.getAttribute('class') || '').slice(0, 40) : '?',
      cell: cellIdOf(evt && evt.target)
    });
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';   /* 拖图时别顺手选中一片文字 */
  }

  function endPan() {
    if (!panDrag) return;
    trace('up', { last: panDrag });
    showTrace();
    panDrag = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }

  function bindPan() {
    if (!paper || typeof paper.on !== 'function') return;
    panDrag = null;
    /* 每次 render 都是新 paper，事件要重绑；document 上的监听只装一次。 */
    try { paper.on('blank:pointerdown', onPanDown); } catch (e) { return; }
    if (panBound) return;
    panBound = true;
    /* 从哪按都能拖：连线上、器件上、标签上都行。joint 只在空白处发
       blank:pointerdown，按在线上拖原来什么都不发生（或者更糟：拿着上一次的
       基准跳一下）。这里在捕捉阶段按下就开一个手势，基准永远是**当下**的平移量。 */
    if (el.paper) {
      el.paper.addEventListener('mousedown', function (evt) {
        if (evt.button || !paper || circuit?.fast || stagingScene) return;
        var tgt = evt.target;
        if (tgt && tgt.closest && tgt.closest('button, a, input, select, textarea')) return;
        onPanDown(evt);
      }, true);
    }
    document.addEventListener('mousemove', function (evt) {
      if (!panDrag || !paper) return;
      if (evt.buttons === 0) { endPan(); return; }
      evt.preventDefault();
      try {
        var nx = panDrag.tx + (evt.clientX - panDrag.x);
        var ny = panDrag.ty + (evt.clientY - panDrag.y);
        trace('move', { dx: evt.clientX - panDrag.x, dy: evt.clientY - panDrag.y, set: [nx, ny] });
        paper.translate(nx, ny);
        pinView();
      } catch (e) { /* 老版本没有 translate 就保持不动 */ }
    });
    /* 松手／失焦一律收尾。用捕捉阶段：在器件或连线上松手时 joint 会
     * stopPropagation，冒泡到 document 的那一份收不到 —— 留下一个残废的
     * panDrag，下一次移动就还按**老基准**平移，看着像「视图跳回原处」。 */
    const listen=window.SF.surfaces?.listenWindow||window.addEventListener.bind(window);
    listen('mouseup', endPan, true);
    listen('blur', endPan);
    /* 新的手势开始前先清干净：按在器件上是数字电路自己的拖拽，不该再平移视图。 */
    listen('mousedown', function (evt) {
      if (!evt.button) endPan();
    }, true);
  }

  /* 滚轮缩放：接在宿主上，按住不松就连续缩放；passive:false 才能拦掉页面滚动。 */
  function bindWheel() {
    if (!el.paper || el.paper.__wheelBound) return;
    el.paper.__wheelBound = true;
    el.paper.addEventListener('wheel', function (evt) {
      if (!paper || !circuit) return;
      evt.preventDefault();
      /* 一格滚轮 = 一次（Chrome 是 120，Firefox 是 3 行）；触控板的小增量也算一次，
       * 免得轻轻一划就跳好几档。 */
      var step = Math.max(1, Math.min(3, Math.round(Math.abs(evt.deltaY) / 100) || 1));
      var box = el.paper.getBoundingClientRect();
      zoom(evt.deltaY > 0 ? -step : step, { x: evt.clientX - box.left, y: evt.clientY - box.top });
    }, { passive: false });
  }

  /* 推一帧再适应：displayOn 之后立刻算，元素还没进布局。 */
  function scheduleFit() {
    var run = function () { fitView(); };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(function () { window.requestAnimationFrame(run); });
    } else {
      setTimeout(run, 0);
    }
  }

  /* 缩放档位存在 digitaljs 的 model 上，**不在 circuit 上**：
   * 它自己的缩放按钮是 `({circuit, model, paper}) => model.get('zoomLevel')`。
   * 按 circuit.get('zoomLevel') 取会抛 "circuit.get is not a function" ——
   * 抛在 wheel 监听里，滚轮就永远没反应（实测就是这个）。 */
  function zoomModel() {
    var m = circuit && circuit.model;
    return m && typeof m.get === 'function' && typeof m.set === 'function' ? m : null;
  }
  function zoomLevel() {
    var m = zoomModel();
    if (m) {
      var v = m.get('zoomLevel');
      return typeof v === 'number' && isFinite(v) ? v : 0;
    }
    /* 没有 model（老版本／测试桩）：自己在 circuit 上记一份。 */
    return circuit && typeof circuit.__zoom === 'number' ? circuit.__zoom : 0;
  }
  function setZoomLevel(level) {
    var m = zoomModel();
    if (m) { m.set('zoomLevel', level); return; }
    if (circuit) circuit.__zoom = level;
  }
  /* 反向换算：fitView 之后画布是 joint 算出来的比例，把它折回档位，+/− 才接得上。 */
  function levelOfScale(scale) {
    if (!isFinite(scale) || scale <= 0) return 0;
    return Math.log(scale) / Math.log(1.1);
  }

  /* 画布上真实的比例。以它为准推档位 —— 不拿 model 里的 zoomLevel 当起点：
   * 「适应窗口」是 joint 自己算的比例，两边一旦不同步（先 fit 后缩放），
   * 按档位乘出来就跳档，看着像「缩放没生效」。 */
  function currentScale() {
    try {
      var s = paper && typeof paper.scale === 'function' ? paper.scale() : null;
      return s && s.sx > 0 ? s.sx : 1;
    } catch (e) { return 1; }
  }

  /* 缩放。给了 anchor（相对宿主的像素坐标）就以光标为原点。
   *
   * joint 3.x 实测语义（一步一步量出来的，别再猜）：
   *   paper.scale()        → {sx, sy}，读当前绝对比例
   *   paper.scale(sx, sy)  → **设绝对值**，不是乘！传 k=1.1 得到的就是 1.1
   *   paper.translate()    → {tx, ty}；paper.translate(x, y) 定值，直接就是矩阵的 e/f
   *   resetCells（digitaljs 的 scaleAndRefreshPaper 会做）会把 translate 改回它自己算的
   *   值 —— 视图会跳，所以缩放只设 scale+translate，**不**重排 cell（SVG 是矢量，
   *   放大不会糊）
   * 视口映射：screen = paper·s + T。要锚点那一点不动：
   *   P = (C − T) / s（缩放前）→ T' = C − P·s' = C − (C − T)·(s'/s)。 */
  function centerAnchor() {
    if (!el.paper) return null;
    var box = el.paper.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return { x: box.width / 2, y: box.height / 2 };
  }

  function zoom(delta, anchor) {
    if(stagingScene)return stagingScene.zoom(delta,anchor);
    if(circuit?.fast)return circuit.zoom(delta,anchor);
    if (!circuit || !paper) return false;
    var from = currentScale();
    var to = Math.max(Math.pow(1.1, ZOOM_MIN), Math.min(Math.pow(1.1, ZOOM_MAX), from * Math.pow(1.1, delta)));
    if (!isFinite(to) || Math.abs(to - from) < 1e-12) return false;   /* 已经到顶／到底 */
    var ratio = to / from;
    try {
      /* 按钮和滚轮走同一条路：以面板中心为锚点。digitaljs 自己的
       * scaleAndRefreshPaper 会 resetCells，把 translate 改成它算的值 —— 视图会跳。 */
      if (!anchor) anchor = centerAnchor();
      if (typeof paper.scale !== 'function') return false;
      var t = typeof paper.translate === 'function' ? (paper.translate() || { tx: 0, ty: 0 }) : { tx: 0, ty: 0 };
      var tx = t.tx || 0;
      var ty = t.ty || 0;
      paper.scale(to, to);
      if (anchor && typeof paper.translate === 'function') {
        paper.translate(anchor.x - (anchor.x - tx) * ratio, anchor.y - (anchor.y - ty) * ratio);
      }
      pinView();
    } catch (e) { return false; }
    setZoomLevel(levelOfScale(to));
    if (typeof performance !== 'undefined' && performance.now) lastZoomAt = performance.now();
    return true;
  }

  var undoList=null;
  function saveList() {
    if (!settings.project.length || settings.project.every(f=>f.sample)) return;
    undoList={project:settings.project.slice(),top:settings.top};
    if ($('hdl-undo-list')) $('hdl-undo-list').hidden=false;
    try {localStorage.setItem(storeName+':undo',JSON.stringify(undoList));}
    catch(_) {toast('旧清单本次会话内可恢复');}
  }
  function restoreList() {
    if (!Array.isArray(undoList?.project)) return;
    var restored=undoList;
    undoList=null;
    try {localStorage.removeItem(storeName+':undo');}catch(_){}
    saveList();
    invalidateProject(true);
    settings.project=normalizeProject(restored.project);
    settings.top=restored.top||'';
    el.top.value=settings.top;
    if ($('hdl-proj-filter')) $('hdl-proj-filter').value='';
    $('hdl-undo-list').hidden=!undoList;
    writeSettings();renderProject();
    setStatus('idle','已恢复工程清单');setLog('',false);
  }
  function loadExample(key,stageOnly=false) {
    var ex = EXAMPLES[key];
    if (!ex) return false;
    saveList();
    invalidateProject(true);
    if (el.top) el.top.value='';
    settings.top='';
    settings.project = [{ path: '', name: key + '.v', text: ex.code, virtual: true }];
    writeSettings();
    writeStore(STORE_EXAMPLE, key);
    lastSynthSig = '';
    renderProject();
    if(stageOnly)SF.projectDeck?.changed();else synthNow(true);
    return true;
  }

  function reset() {
    saveList();
    if ($('hdl-proj-filter')) $('hdl-proj-filter').value='';
    invalidateProject(true);
    if (el.top) el.top.value='';
    settings.top='';
    settings.project = [];
    writeSettings();
    lastSynthSig = '';
    renderProject();
    setStatus('idle', '工程已清空');
    setLog('', false);
    return true;
  }

  /* ---------- 给 AI 助手的上下文（面板可见时才给） ---------- */
  function panelContext() {
    if (!panelIsVisible()) return '';
    if (!settings.project.length) return 'HDL IDE：面板已打开，工程里还没有源文件。';
    var head = ['HDL IDE 工程（本地 Yosys 综合，DigitalJS 出图）源文件：' + settings.project.length + ' 个'];
    settings.project.forEach(function (f) {
      head.push('- ' + (f.path || f.name));
    });
    /* 正文只在内存里有（示例/粘贴的源码）；磁盘文件给路径，助手要读会自己读 */
    settings.project.forEach(function (f) {
      if (typeof f.text !== 'string') return;
      head.push('');
      head.push('```verilog ' + (f.name || ''));
      head.push(f.text.replace(/\s+$/, ''));
      head.push('```');
    });
    if (state.stats) {
      head.push('最近一次综合：' + (state.stats.devices || 0) + ' 元件 / ' + (state.stats.connectors || 0) + ' 连线'
        + (state.status === 'error' ? '（当前有错误：' + state.error + '）' : ''));
    }
    return head.join('\n');
  }

  /* ---------- 工程：源文件清单 ----------
   * 工程就是一串文件条目：{ path, name, text? }。path 是工作区里的相对路径（磁盘文件），
   * text 只有「示例」这种虚拟条目才带。综合时按清单把内容读出来一起喂给 Yosys，
   * 顺序不影响结果 —— 层次由顶层模块解析。 */
  var HDL_FILE_RE = /\.(v|sv|vh|svh)$/i;

  function normSlashes(p) { return String(p || '').replace(/\\/g, '/'); }

  function workspaceRoot() {
    try {
      if (window.SF && SF.appActions && SF.appActions.getWorkspaceRoot) return normSlashes(SF.appActions.getWorkspaceRoot() || '');
      if (window.SF && SF.workspace && SF.workspace.getRoot) return normSlashes(SF.workspace.getRoot() || '');
    } catch (e) { /* 工作区没开就算了 */ }
    return '';
  }

  /* 工作区里的文件一律存相对路径：绝对路径一挪目录就全废。 */
  function relPath(p) {
    var abs = normSlashes(p).replace(/\/+$/, '');
    var root = workspaceRoot().replace(/\/+$/, '');
    if (root && abs.toLowerCase().indexOf(root.toLowerCase() + '/') === 0) return abs.slice(root.length + 1);
    return abs;
  }

  function absPath(p) {
    var s = normSlashes(p);
    if (!s) return '';
    if (/^[A-Za-z]:\//.test(s) || s.indexOf('//') === 0) return s;
    var root = workspaceRoot().replace(/\/+$/, '');
    return root ? root + '/' + s.replace(/^\/+/, '') : s;
  }

  function baseName(p) {
    var s = normSlashes(p);
    var i = s.lastIndexOf('/');
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function normalizeProject(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var seen = Object.create(null);
    list.forEach(function (f) {
      if (!f || typeof f !== 'object') return;
      var path = normSlashes(f.path || '');
      var name = String(f.name || baseName(path) || '');
      if (!name) return;
      var key = (path || ('#' + name)).toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      var item = { path: path, name: name };
      if (f.sample===true && !path && typeof f.text==='string' && EXAMPLES[name.replace(/\.v$/,'')]?.code===f.text) item.sample=true;
      if (typeof f.text === 'string') item.text = f.text;
      if (path && !f.text) item.virtual = false; else item.virtual = true;
      out.push(item);
    });
    return out;
  }

  /* 认三种写法：磁盘条目的绝对/相对路径，以及光溜溜的文件名（虚拟条目只有名字，
   * 面板与文件树回传的也可能是名字——先按路径找，再按名字找）。 */
  function projectIndex(path) {
    var raw = String(path == null ? '' : path).trim();
    if (!raw) return -1;
    var abs = absPath(raw);
    var i;
    for (i = 0; i < settings.project.length; i += 1) {
      if (settings.project[i].path && absPath(settings.project[i].path).toLowerCase() === abs.toLowerCase()) return i;
    }
    if (raw.indexOf('/') < 0 && raw.indexOf('\\') < 0) {
      for (i = 0; i < settings.project.length; i += 1) {
        if (settings.project[i].name === raw) return i;
      }
    }
    return -1;
  }

  function hasFile(path) { return projectIndex(path) >= 0; }

  /* 加入工程：给的是文件树里的路径（多半是绝对路径），存相对路径。 */
  function addFile(path) {
    var result=addFiles([path]);
    return result.added?{added:true,name:baseName(path)}:{added:false,reason:result.reason,name:baseName(path)};
  }
  function addFiles(paths) {
    var added=0,reason='';
    var known=new Set(settings.project.filter(f=>f.path).map(f=>absPath(f.path).toLowerCase()));
    for (var path of paths) {
      if (!path) {reason='没有路径';continue;}
      var abs=absPath(path);
      if (!HDL_FILE_RE.test(abs)) {reason='只收 .v / .sv / .vh / .svh';continue;}
      if (known.has(abs.toLowerCase())) {reason='已经在工程里';continue;}
      var rel=relPath(abs);
      if (/^(?:[a-z]:|\/)|(?:^|\/)\.\.(?:$|\/)/i.test(rel) && workspaceRoot()) {reason='文件不在当前工作区';continue;}
      known.add(abs.toLowerCase());
      settings.project.push({path:rel,name:baseName(abs)});
      added++;
    }
    if (added) {
      settings.project=settings.project.filter(f=>!f.sample);
      invalidateProject(false);
      writeSettings();
      renderProject();
    }
    return {added:added,reason:reason};
  }

  /* 虚拟条目：没有磁盘路径的源码（示例、AI 生成、粘贴进来的一段）。
   * 综合时直接用正文；生成 filelist 时落到工作区 .hdl-project/ 下变成真文件。 */
  function validSourceName(name) {
    return typeof name==='string' && !/[\u0000-\u001f:"<>|?*]/.test(name)
      && normSlashes(name).split('/').every(p=>p && !/[. ]$/.test(p));
  }
  function addSource(name, text) {
    var nm = String(name || '').trim();
    if (!nm || !HDL_FILE_RE.test(nm)) return false;
    if (typeof text !== 'string') return false;
    if (!validSourceName(nm)) return false;
    settings.project = settings.project.filter(function (f) { return f.name !== nm || f.path; });
    settings.project.push({ name: nm, text: text, virtual: true });
    invalidateProject(false);
    writeSettings();
    lastSynthSig = '';
    renderProject();
    return true;
  }

  /* 源码清单（同步）：虚拟条目连正文一起给；磁盘条目只有名字，正文要 readSources 异步读。 */
  function getSources() {
    return settings.project.map(function (f) {
      var row = { name: f.name || baseName(f.path), path: f.path ? absPath(f.path) : '' };
      if (typeof f.text === 'string') row.text = f.text;
      return row;
    });
  }

  function moved(from,to,directory) {
    const left=normSlashes(from),right=normSlashes(to),key=left.toLowerCase();
    function update(list) {
      let changed=false;
      const next=list.map(function(file) {
        if(!file.path)return file;
        const path=absPath(file.path),lower=path.toLowerCase();
        if (lower!==key && !(directory && lower.startsWith(key+'/'))) return file;
        const pathNow=relPath(right+path.slice(left.length));
        changed=true;
        return {...file,path:pathNow,name:baseName(pathNow)};
      });
      return changed?normalizeProject(next):null;
    }
    if (Array.isArray(undoList?.project)) {
      const restored=update(undoList.project);
      if(restored){
        undoList.project=restored;
        try {localStorage.setItem(storeName+':undo',JSON.stringify(undoList));}
        catch(_){toast('移动后的旧清单本次会话内可恢复');}
      }
    }
    const next=update(settings.project);
    if (!next)return;
    settings.project=next;
    invalidateProject(false);
    SF.hdlFiles?.reset();
    writeSettings();
    renderProject();
    if (settings.auto) scheduleSynth();
  }

  function removeFile(path) {
    var i = projectIndex(path);
    if (i < 0) return false;
    var name = settings.project[i].name;
    settings.project.splice(i, 1);
    invalidateProject(!settings.project.length);
    writeSettings();
    lastSynthSig = '';
    renderProject();
    return name;
  }

  function projectFiles() {
    return settings.project.map(function (f) { return f.path || f.name; });
  }

  /* 综合要的源文件内容：磁盘条目读盘，虚拟条目用自带正文。 */
  function readSources() {
    const scan=SF.hdlWorkflow?.selected();
    if (scan) return SF.hdlFiles.snapshot(scan);
    var list = settings.project.slice();
    if (!list.length) return Promise.resolve([]);
    var api = window.SF && SF.api;
    if (SF.hdlFiles && api?.workspaceStamps) return SF.hdlFiles.snapshot(list.map(function (f) {
      return {name:f.name,rel:f.path?relPath(f.path):f.name,path:f.path?absPath(f.path):'',text:f.text};
    }));
    return Promise.all(list.map(function (f) {
      var name = f.name || baseName(f.path);
      /* rel = 相对工作区的路径：`include 要按它所在目录解析，平铺只剩文件名就找不到了 */
      var rel = f.path ? relPath(f.path) : name;
      if (typeof f.text === 'string') return { name: name, rel: rel, text: f.text };
      if (!api || !api.readTextFile) throw new Error('没有读文件的通道：' + name);
      return api.readTextFile(absPath(f.path)).then(function (text) {
        if (typeof text !== 'string') throw new Error('读不到文件：' + f.path);
        return { name: name, rel: rel, text: text };
      });
    }));
  }

  function sourceFiles() {
    var entries=settings.project.slice();
    return readSources().then(function (list) {
      return list.map(function (s,i) {
        if (typeof s.path==='string') return s;
        var entry=entries[i]||{};
        return {name:s.name,text:s.text,rel:s.rel,path:entry.path?absPath(entry.path):''};
      });
    });
  }

  /* virtual map：虚拟条目名 → 落盘后的绝对路径（生成 filelist 时才会有值） */
  function filelistText(virtualAbs) {
    var lines = ['# HDL IDE 工程源文件清单（' + settings.project.length + ' 个）', '# 用法：slang -f hdl-filelist.f'];
    settings.project.forEach(function (f) {
      if (f.path) lines.push(absPath(f.path));
      else if (f.name) lines.push((virtualAbs && virtualAbs[f.name]) || '# 虚拟条目 ' + f.name + '（还没落盘）');
    });
    return lines.map(path=>!path.startsWith('#')&&/\s/.test(path)?'"'+path+'"':path).join('\n') + '\n';
  }

  function writeFilelist() {
    if (!settings.project.length) {
      setStatus('idle', '工程里还没有源文件，filelist 没东西可写');
      return Promise.resolve({ ok: false, count: 0 });
    }
    var root = workspaceRoot();
    var api = window.SF && SF.api;
    var write=api && (api.writeDoc||api.writeTextFile);
    if (!root || !write) {
      setStatus('error', '写不了 filelist：没有工作区或没有写文件通道');
      return Promise.resolve({ ok: false, count: 0 });
    }
    var target = root + '/hdl-filelist.f';
    var project=settings.project.slice();
    if (project.some(f=>!validSourceName(f.name)||/[\r\n"\0]/.test(f.path||''))) {
      setStatus('error','工程清单中有无效的文件名，请移除并重新添加该条目');
      return Promise.resolve({ok:false,count:0});
    }
    var dir = root + '/.hdl-project';
    var virtuals = project.filter(function (f) { return f.virtual && typeof f.text === 'string'; });
    /* 虚拟条目没有路径，先写成真文件，否则 filelist 里那行 yosys 读不到 */
    var spill = Promise.all(virtuals.map(function (f) {
      var p = dir + '/' + f.name;
      return Promise.resolve(write(p, f.text)).then(function () { return { name: f.name, path: p }; });
    })).then(function (rows) {
      var map = {};
      rows.forEach(function (r) { map[r.name] = r.path; });
      return map;
    });
    return spill.then(function (map) {
      if (root!==workspaceRoot()||project.length!==settings.project.length||project.some((f,i)=>f!==settings.project[i]))
        throw new Error('工程已切换，请重新导出');
      return write(target, filelistText(map));
    }).then(function () {
      setStatus('ok', 'filelist 已写到 ' + relPath(target), settings.project.length + ' 个文件');
      if (window.SF && SF.toast) SF.toast('filelist：' + relPath(target));
      return { ok: true, path: target, count: settings.project.length };
    }).catch(function (err) {
      setStatus('error', 'filelist 写入失败：' + (err && err.message ? err.message : err));
      return { ok: false, count: 0 };
    });
  }

  /* 工程列表：一行一个文件；点名字用编辑区打开，右侧显路径，× 移除。 */
  function renderProject() {
    if (!el.projectList) return;
    var list=el.projectList,query=$('hdl-proj-filter')?.value.trim().toLowerCase()||'';
    var files=query?settings.project.filter(f=>(f.path||f.name).toLowerCase().includes(query)):settings.project;
    if ($('hdl-proj-count')) $('hdl-proj-count').textContent=files.length+' / '+settings.project.length;
    var height=31+(window.SF.panelOptions?.step('hdl')||0),total=files.length,virtual=total>80;
    var max=Math.max(0,height*total-list.clientHeight);
    var y=Math.min(list.scrollTop,max);
    var first=virtual?Math.max(0,Math.floor(y/height)-6):0;
    var last=virtual?Math.min(total,first+Math.ceil((list.clientHeight||400)/height)+12):total;
    var slice=first+'-'+last;
    if (arguments[0]===true && list.dataset.window===slice) return;
    list.dataset.window=slice;
    var fragment=document.createDocumentFragment();
    function gap(size) {
      if (!size) return;
      var spacer=document.createElement('li');
      spacer.setAttribute('aria-hidden','true');
      spacer.style.height=size+'px';
      fragment.appendChild(spacer);
    }
    gap(first*height);
    files.slice(first,last).forEach(function (f, i) {
      var li = document.createElement('li');
      li.className = 'hdl-proj-row';
      li.setAttribute('data-hdl-proj-row', f.path || f.name);
      if(f.path)li.dataset.rtlPath=absPath(f.path);
      var name = document.createElement('button');
      name.type = 'button';
      name.className = 'hdl-proj-name';
      name.textContent = f.name;
      name.title = f.path ? ('在编辑区打开 ' + f.path) : '示例源码（虚拟条目，不落盘）';
      name.addEventListener('click', function () {
        if (f.path && window.SF && SF.appActions && SF.appActions.openDocByPath) {
          SF.appActions.openDocByPath(SF.hdlFiles?SF.hdlFiles.native(absPath(f.path)):absPath(f.path));
        }
      });
      var meta = document.createElement('span');
      meta.className = 'hdl-proj-path';
      meta.textContent = f.path || '示例';
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'hdl-proj-del';
      del.textContent = '×';
      del.title = '从工程里移除';
      del.setAttribute('aria-label', '移除 ' + f.name);
      del.addEventListener('click', function () { removeFile(f.path || f.name); });
      li.dataset.virtual=String(!f.path);
      const mark=document.createElement('span');mark.className='project-source-kind';
      const ext=f.name.split('.').pop();mark.textContent=/^s?vh?$/i.test(ext)?ext.toUpperCase():'RTL';
      li.appendChild(mark);
      if(!f.path)name.addEventListener('click',()=>SF.projectDeck?.preview(f.name,f.text||''));
      li.appendChild(name);
      li.appendChild(meta);
      li.appendChild(del);
      li.setAttribute('aria-posinset',String(first+i+1));
      li.setAttribute('aria-setsize',String(total));
      fragment.appendChild(li);
    });
    gap((total-last)*height);
    list.replaceChildren(fragment);
    if (list.scrollTop>max) list.scrollTop=max;
    if (el.projectEmpty) el.projectEmpty.classList.toggle('hidden', settings.project.length > 0);
    el.projectList.classList.toggle('hidden', settings.project.length === 0);
    if(arguments[0]!==true)SF.projectDeck?.changed();
  }

  /* ---------- 初始化（幂等） ---------- */
  function init() {
    el.panel = $('hdl-panel');
    if (!el.panel || el.panel.getAttribute('data-hdl-init') === '1') return false;
    el.panel.setAttribute('data-hdl-init', '1');

    el.projectList = $('hdl-proj-files');
    el.projectEmpty = $('hdl-proj-empty');
    el.filelistBtn = $('hdl-filelist');
    el.top = $('hdl-top');
    el.device = $('hdl-device');
    el.status = $('hdl-status');
    el.statusText = $('hdl-status-text');
    el.statusMeta = $('hdl-status-meta');
    el.log = $('hdl-log');
    el.paper = $('hdl-paper');
    el.trace = $('hdl-trace');
    el.paneProject = $('hdl-pane-project');
    el.paneGraph = $('hdl-pane-graph');
    el.run = $('hdl-run');
    el.step = $('hdl-step');
    el.fit = $('hdl-fit');
    el.zoomIn = $('hdl-zoom-in');
    el.zoomOut = $('hdl-zoom-out');
    el.detailToggle = $('hdl-detail-toggle');
    el.paneWave = $('hdl-pane-wave');
    el.wave = $('hdl-wave');
    el.waveFilter=$('hdl-wave-filter');
    el.waveRun=$('hdl-wave-run');
    el.waveStep=$('hdl-wave-step');
    el.waveReset=$('hdl-wave-reset');
    el.clockPort=$('hdl-clock-port');
    el.resetPort=$('hdl-reset-port');
    el.resetPolarity=$('hdl-reset-polarity');
    el.waveHint = $('hdl-wave-hint');
    el.waveClear = $('hdl-wave-clear');
    el.waveFit = $('hdl-wave-fit');
    el.waveCopy = $('hdl-wave-copy');
    el.graphCopy = $('hdl-graph-copy');
    el.settingsBtn = $('hdl-settings');
    el.settingsMenu = $('hdl-settings-menu');
    el.setAuto = $('hdl-set-auto');
    el.setClock = $('hdl-set-clock');
    el.setInputs = $('hdl-set-inputs');
    el.setTrace = $('hdl-set-trace');
    el.setSamples = $('hdl-set-samples');
    el.setPeriod = $('hdl-set-period');

    renderProject();

    var raf=0;
    var redraw=function(){
      if (!raf) raf=requestAnimationFrame(function(){raf=0;renderProject(true);});
    };
    el.projectList?.addEventListener('scroll',redraw,{passive:true});
    if (el.projectList&&window.ResizeObserver) new ResizeObserver(redraw).observe(el.projectList);
    $('hdl-proj-filter')?.addEventListener('input',function(){el.projectList.scrollTop=0;renderProject();});
    document.addEventListener('sf:panel-options',e=>{if(e.detail?.id==='hdl')renderProject();});
    $('hdl-frontend')?.addEventListener('change',function(){
      settings.frontend=this.value;writeSettings();invalidateProject(false);
    });
    $('hdl-checker')?.addEventListener('change',function(){
      settings.checker=this.value;writeSettings();SF.slang?.recheck?.();
    });
    $('hdl-cancel-synth')?.addEventListener('click',function(){
      cancelSynth('已取消综合');
    });
    el.top?.addEventListener('change',function(){
      settings.top=this.value.trim();writeSettings();invalidateProject(false);SF.projectDeck?.changed();
    });
    var buttons = el.panel.querySelectorAll('[data-hdl-tab]');
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].addEventListener('click', function (ev) {
        show(ev.currentTarget.getAttribute('data-hdl-tab'));
      });
    }

    if (el.filelistBtn) el.filelistBtn.addEventListener('click', function () { writeFilelist(); });
    $('hdl-undo-list')?.addEventListener('click',restoreList);
    var resetBtn = $('hdl-reset');
    if (resetBtn) resetBtn.addEventListener('click', reset);
    if (el.run) el.run.addEventListener('click', toggleRun);
    if (el.step) el.step.addEventListener('click', function () { stepOnce(true); });
    el.waveRun?.addEventListener('click',toggleRun);
    el.waveStep?.addEventListener('click',function(){stepOnce(true);});
    el.waveReset?.addEventListener('click',resetSim);
    configureSignal('clockPort',el.clockPort);
    configureSignal('resetPort',el.resetPort);
    configureSignal('resetPolarity',el.resetPolarity);
    if (el.fit) el.fit.addEventListener('click', fitView);
    if (el.zoomIn) el.zoomIn.addEventListener('click', function () { zoom(1); });
    if (el.zoomOut) el.zoomOut.addEventListener('click', function () { zoom(-1); });
    if (el.detailToggle && el.log) {
      el.detailToggle.addEventListener('click', function () {
        el.log.classList.toggle('hidden');
      });
    }

    /* 设置：一个 popover，点外面/再点按钮都收起。改动即时生效并落盘。 */
    var deferRoot=SF.hdlFiles && SF.api?.available && !activeRoot;
    if (!deferRoot) readSettings();
    syncSettingsUi();
    renderProject();
    function placeSettings(){
      var menu=el.settingsMenu;
      if (!menu || menu.classList.contains('hidden')) return;
      var panel=el.panel.getBoundingClientRect();
      var anchor=el.settingsBtn.parentElement.getBoundingClientRect();
      if (!panel.width || !panel.height) return;
      menu.style.right=Math.round(anchor.right-panel.right+8)+'px';
      menu.style.width=Math.min(300,Math.max(100,panel.width-16))+'px';
      menu.style.maxHeight=Math.max(52,panel.bottom-anchor.bottom-12)+'px';
    }
    if (window.ResizeObserver) new ResizeObserver(placeSettings).observe(el.panel);
    function closeSettings() {
      if (el.settingsMenu) el.settingsMenu.classList.add('hidden');
      if (el.settingsBtn) el.settingsBtn.setAttribute('aria-expanded', 'false');
    }
    function toggleSettings(ev) {
      if (ev) ev.stopPropagation();
      if (!el.settingsMenu) return;
      var open = el.settingsMenu.classList.toggle('hidden') === false;
      if (open) placeSettings();
      if (el.settingsBtn) el.settingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (el.settingsBtn) el.settingsBtn.addEventListener('click', toggleSettings);
    if (el.settingsMenu) el.settingsMenu.addEventListener('click', function (ev) { ev.stopPropagation(); });
    el.settingsMenu?.addEventListener('keydown',function(e){
      if(e.key==='Escape'){e.stopPropagation();closeSettings();el.settingsBtn.focus();}
    });
    document.addEventListener('click', closeSettings);
    if (el.device) {
      el.device.addEventListener('change', function () {
        settings.device = el.device.value === 'xc7' ? 'xc7' : 'generic';
        writeSettings();
        invalidateProject(false);
        if(settings.auto&&settings.project.length)scheduleSynth();
      });
    }
    if (el.setAuto) {
      el.setAuto.addEventListener('change', function () {
        settings.auto = !!el.setAuto.checked;
        writeSettings();
        /* 自动综合也只能走内置流程，不能自动执行外部 Makefile。 */
        if (settings.auto && settings.project.length) scheduleSynth();
      });
    }
    if (el.setClock) {
      el.setClock.addEventListener('change', function () {
        settings.clock = !!el.setClock.checked;
        writeSettings();
        setWaveHint();
      });
    }
    if (el.setTrace) {
      el.setTrace.addEventListener('change', function () {
        settings.trace = !!el.setTrace.checked;
        writeSettings();
        traceOn = settings.trace;
        if (!traceOn) { traceBuf = []; if (el.trace) el.trace.hidden = true; }
      });
    }
    if (el.setInputs) {
      el.setInputs.addEventListener('change', function () {
        settings.withInputs = !!el.setInputs.checked;
        writeSettings();
        // Only change visible rows. Keep the sampling order and all prior inputs.
        renderWave();
        setWaveHint();
      });
    }
    if (el.setPeriod) {
      el.setPeriod.addEventListener('change', function () {
        var ms = parseInt(el.setPeriod.value, 10);
        if (!isFinite(ms)) ms = STEP_MS_DEFAULT;
        settings.period = Math.max(20, Math.min(2000, ms));
        el.setPeriod.value = String(settings.period);
        writeSettings();
        /* 正在跑就按新节拍重起表；停着就只记下来。 */
        if (simOn) startSim();
      });
    }
    if (el.setSamples) {
      el.setSamples.addEventListener('change', function () {
        var n = parseInt(el.setSamples.value, 10);
        if (!isFinite(n)) n = 120;
        settings.samples = Math.max(20, Math.min(600, n));
        el.setSamples.value = String(settings.samples);
        writeSettings();
        wave.full = wave.samples.length >= settings.samples;
        setWaveHint();
      });
    }
    if (el.waveClear) el.waveClear.addEventListener('click', function () { clearWave(); });
    if (el.waveFit) el.waveFit.addEventListener('click', function () { resetWaveView(); });
    if (el.waveCopy) el.waveCopy.addEventListener('click', function () { copyWaveImage(); });
    el.waveScheme = $('hdl-wave-scheme');
    if (el.waveScheme) {
      el.waveScheme.value = wavePalette();
      el.waveScheme.addEventListener('change', function () {
        setWavePalette(el.waveScheme.value);
        setWaveHint();
      });
    }
    el.waveUnit = $('hdl-wave-unit');
    if (el.waveUnit) {
      el.waveUnit.value = settings.waveUnit || 'cycle';
      el.waveUnit.addEventListener('change', function () {
        settings.waveUnit = el.waveUnit.value;
        writeSettings();
        renderWave();
        setWaveHint();
      });
    }
    if (el.graphCopy) el.graphCopy.addEventListener('click', function () { copyGraphImage(); });
    bindWaveView();

    var exSelect = $('hdl-example');
    if (exSelect) {
      Object.keys(EXAMPLES).forEach(function (key) {
        var opt = document.createElement('option');
        opt.value = key;
        opt.textContent = EXAMPLES[key].title;
        exSelect.appendChild(opt);
      });
      exSelect.addEventListener('change', function () { loadExample(exSelect.value,true);exSelect.value=''; });
    }

    var density=$('hdl-compact-wave');
    compactWave=readStore('sf-hdl-compact-wave','0')==='1';
    if(density){density.checked=compactWave;density.onchange=()=>{compactWave=density.checked;writeStore('sf-hdl-compact-wave',compactWave?'1':'0');renderWave()}}
    var savedTab = readStore(STORE_TAB, 'project');
    cur = (savedTab === 'graph' || savedTab === 'wave') ? savedTab : 'project';
    /* 工程空的时候预置一个示例：新用户第一眼要有东西可点。
       已经有工程（上次保存的）就不动它。 */
    if (!deferRoot && !settings.project.length) {
      var seedKey = EXAMPLES[readStore(STORE_EXAMPLE, 'blinker')] ? readStore(STORE_EXAMPLE, 'blinker') : 'blinker';
      addSource(seedKey + '.v', EXAMPLES[seedKey].code);
    }
    show(cur);
    setStatus('idle', '就绪', '');
    setWaveHint();

    /* 面板常驻但默认 hidden：真的可见时才做首次综合，否则隐藏面板白烧 CPU。 */
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (entries) {
        for (var j = 0; j < entries.length; j += 1) {
          if (entries[j].isIntersecting) {
            io.disconnect();
            /* 默认什么都不做：等用户点「综合并仿真」。 */
            setWaveHint();
            return;
          }
        }
      });
      io.observe(el.panel);
    }
    return true;
  }

  return {
    /* 视图记录：_trace(true) 开始记，_traceLog() 取，_traceClear() 清。
       拖一次两秒钟，就能看清「谁在写 paper.translate/scale」。 */
    _trace: function (on) {
      traceOn = !!on;
      settings.trace = traceOn;
      writeSettings();
      if (traceOn) traceBuf = []; else if (el.trace) el.trace.hidden = true;
      return traceOn;
    },
    _traceLog: function () { return traceBuf.slice(); },
    _traceClear: function () { traceBuf = []; return 0; },
    init: init,
    show: show,
    currentTab:()=>cur,
    /* 工程接口：文件树右键、AI 助手、测试都走这几个 */
    addFile: addFile,
    addFiles: addFiles,
    activateWorkspace: activateWorkspace,
    moved:moved,
    checker: function () {return settings.checker;},
    changed: function (path) {
      SF.hdlWorkflow?.saved(path);
      if (!hasFile(path) && !SF.hdlWorkflow?.selected()?.some(f=>SF.hdlFiles.key(f.path)===SF.hdlFiles.key(path))) return;
      SF.hdlDesign?.dirty();
      if (settings.auto) scheduleSynth();
    },
    addSource: addSource,
    getSources: getSources,
    sourceCount:()=>settings.project.length,
    removeFile: removeFile,
    hasFile: hasFile,
    projectFiles: projectFiles,
    renderProject: renderProject,
    filelistText: filelistText,
    writeFilelist: writeFilelist,
    _projectState: function () { return settings.project.map(function (f) { return { path: f.path, name: f.name, virtual: !!f.virtual }; }); },
    synthNow: synthNow,generate,cancelSynth,
    loadExample: loadExample,
    reset: reset,
    toggleRun: toggleRun,
    startSim: startSim,
    stopSim: stopSim,
    step: stepOnce,
    clearWave: clearWave,
    fitView: fitView,
    zoom: zoom,
    panelContext: panelContext,
    _examples: EXAMPLES,
    /* 调试：零输入这一步到底成没成，逐条报出来。 */
    _probeInputs: function () {
      return wave.signals.map(function (sig) {
        var cell = cellFor(sig.id);
        var row = { id: sig.id, name: sig.name, dir: sig.dir, bits: sig.bits, hasCell: !!cell };
        if (!cell) return row;
        try {
          var o = cell.get('outputSignals');
          row.out = o && o.out != null ? String(o.out) : null;
          row.outCtor = o && o.out ? (o.out.constructor && o.out.constructor.name) : null;
          row.ta = o && o.out && typeof o.out.toArray === 'function' ? JSON.stringify(o.out.toArray()) : 'no-toArray';
          row.g0 = o && o.out && typeof o.out.get === 'function' ? String(o.out.get(0)) : 'no-get';
          row.bits2 = o && o.out ? String(o.out.bits) + '/' + String(o.out.width) : null;
        } catch (e) { row.outErr = String(e.message || e); }
        row.canSet = typeof cell.setInput === 'function';
        if (row.canSet) {
          try {
            var cur = cell.get('outputSignals').out;
            var Ctor = cur && cur.constructor;
            var zero = Ctor && typeof Ctor.fromString === 'function' ? Ctor.fromString(sig.bits + "'b0") : null;
            row.zeroStr = zero ? String(zero) : null;
            if (zero) { cell.setInput(zero); row.after = String(cell.get('outputSignals').out); }
          } catch (e) { row.setErr = String(e.message || e); }
        }
        return row;
      });
    },
    /* 调试用：把图里的 cell 和它们的 id／类型列出来，波形读不到值时先看这个。 */
    _cells: function () {
      var g = circuit && circuit._graph;
      var cells = [];
      try { cells = (g && typeof g.getCells === 'function' ? g.getCells() : []) || []; } catch (e) { cells = []; }
      return cells.map(function (c) {
        return {
          id: String(c.id),
          stored: typeof c.get === 'function' ? c.get('id') : null,
          type: typeof c.get === 'function' ? c.get('type') : null,
          out: (function () {
            try {
              var o = typeof c.getOutput === 'function' ? c.getOutput() : null;
              return o == null ? null : ((o.width != null ? o.width + ':' : '') + String(o));
            } catch (e) { return 'ERR'; }
          })(),
          sigs: typeof c.get === 'function' ? Object.keys(c.get('outputSignals') || {}) : []
        };
      });
    },
    /* 调试用：单个 cell 的原始电平。 */
    _cellRaw: function (id) {
      var cell = cellFor(id);
      if (!cell) return null;
      var row = { id: id, type: null, outs: {}, ins: {} };
      try { row.type = cell.get('type'); } catch (e) { row.type = 'E'; }
      ['outputSignals', 'inputSignals'].forEach(function (k) {
        try {
          var h = cell.get(k) || {};
          Object.keys(h).forEach(function (p) {
            var v = h[p];
            row[k === 'outputSignals' ? 'outs' : 'ins'][p] = v == null ? null
              : (String(v) + '|' + JSON.stringify(typeof v.toArray === 'function' ? v.toArray() : null));
          });
        } catch (e) { row[k] = 'E'; }
      });
      return row;
    },
    /* 调试用：跑这份电路的是哪个 engine（主线程还是 worker）。 */
    _engine: function () {
      var e = circuit && circuit._engine;
      return {
        name: e ? (e.constructor && e.constructor.name) : null,
        worker: !!(e && e._worker),
        interval: e ? e.interval : null,
        pending: !!(e && e.hasPendingEvents),
        tick: e ? e.tick : null,
        next: !!(e && typeof e.updateGatesNext === 'function'),
        circuitRunning: !!(circuit && circuit.running),
        simOn: simOn
      };
    },
    /* 调试用：按名字推一个顶层输入，再用引擎自己推 n 拍。 */
    _drive: function (name, str) {
      for (var i = 0; i < wave.signals.length; i += 1) {
        var sig = wave.signals[i];
        if (sig.name===name && sig.dir==='in') {
          if (!/^[01]+$/.test(str) || str.length>sig.bits) return false;
          return driveInput(sig,wavePorts.parseDrive('0b'+str,sig.bits));
        }
      }
      return false;
    },
    /* 调试用：让引擎把手上的事件跑完（最多 n 轮）。 */
    _pump: function (n) {
      var e = circuit && circuit._engine;
      if (!e || typeof e.updateGates !== 'function') return -1;
      for (var i = 0; i < (n || 4); i += 1) e.updateGates();
      return 0;
    },
    /* 调试用：缩放状态（档位 + 画布上真实的比例）。 */
    _zoom: function () {
      var sc = null;
      try { sc = paper && typeof paper.scale === 'function' ? paper.scale() : null; } catch (e) { sc = null; }
      return { level: zoomLevel(), scale: sc ? sc.sx : null, min: ZOOM_MIN, max: ZOOM_MAX };
    },
    /* 调试用：最近 n 行采样（每行各信号位串，null 记作 x）。 */
    _samples: function (n) {
      return wave.samples.slice(-(n || 8)).map(function (r) {
        return wave.signals.map((_,i)=>valueAt(r,i)).map(function (bits) {
          if (!bits) return 'x';
          return bits.map(function (b) { return b == null ? 'x' : String(b); }).join('');
        }).join('|');
      });
    },
    /* 波形视窗数学（纯函数，测试直接调） */
    waveMath: waveMath,
    waveView: function () { return waveWindow(); },
    waveZoomed: waveZoomed,
    waveLabelWidth: waveLabelWidth,
    setWaveLabelWidth: setWaveLabelWidth,
    wavePalette: wavePalette,
    setWavePalette: setWavePalette,
    palettes: function () { return Object.keys(WAVE_PALETTES).map(function (k) { return { key: k, title: WAVE_PALETTES[k].title }; }); },
    setWaveView: function (a, b) {
      wave.view = { a: a, b: b };
      renderWave({viewport:true});
      setWaveHint();
      return waveWindow();
    },
    resetWaveView: resetWaveView,
    waveMarkup: waveMarkup,
    graphMarkup: function () {
      var g = graphBox();
      return g ? svgMarkup(g.svg, g.box, g.px.w, g.px.h, true) : null;
    },
    copyWaveImage: copyWaveImage,
    laneModel: laneModel,
    laneAt: laneAt,
    /* 信号顺序：moveSignal 是纯位移入口，_signalNames 给测试读当前顺序 */
    moveSignal: moveSignal,
    applyVisibleMove: applyVisibleMove,
    _signalNames: function () { return wave.signals.map(function (s) { return s.name; }); },
    _waveOrderStored: function () { return (settings.waveOrder || []).slice(); },
    /* 每个信号这一路的采样列（按当前顺序），给测试核对重排没把数据排错位 */
    /* 道的位置（拖拽/框选都按 clientY 找道），给 GUI 探针与回归用 */
    _laneRects: function () {
      return wave.rows.map(function (r) {
        return { name: wave.signals[r.lane.sig].name, sig: r.lane.sig, kind: r.lane.kind, top: r.top, bottom: r.bottom };
      });
    },
    importVcd:importVcd,traceSource,
    _waveCols: function () {
      var out=Object.create(null);
      wave.signals.forEach(function (sig, i) {
        out[sig.name] = wave.samples.map(function (s) { return valueAt(s,i); });
      });
      return out;
    },
    openWaveMenu: openWaveMenu,
    closeWaveMenu: closeWaveMenu,
    laneOpts: laneOpts,
    rulerTicks: rulerTicks,
    cycleTicks: cycleTicks,
    busText: busText,
    analogNorm: analogNorm,
    formatTimeLabel: formatTimeLabel,
    _opts: function () { return wave.opts; },
    _rows: function () { return wave.rows; },
    copyGraphImage: copyGraphImage,
    /* 调试用：看网表的器件与连线。 */
    _net: function () { return wave.netlist; },
    /* 测试用：电路图显示前的标签去重与元件尺寸调整。 */
    _displayNetlist: displayNetlist,
    _styleDigitaljs: styleDigitaljs,
    /* 调试用：逐条报一个信号两路电平（输入器件看 out、输出器件看 in）。 */
    _sigRaw: function () {
      return wave.signals.map(function (sig) {
        var cell = cellFor(sig.id);
        var row = { id: sig.id, name: sig.name, dir: sig.dir, bits: sig.bits, cell: !!cell };
        if (!cell) return row;
        ['outputSignals', 'inputSignals'].forEach(function (k) {
          try {
            var h = cell.get(k);
            var v = h && (h.out != null ? h.out : h.in);
            row[k] = v == null ? null : String(v) + '|' + JSON.stringify(typeof v.toArray === 'function' ? v.toArray() : null);
          } catch (e) { row[k] = 'E:' + String(e.message || e); }
        });
        row.read = JSON.stringify(readSignal(sig));
        row.drive = wave.drive && wave.drive[sig.id] ? JSON.stringify(wave.drive[sig.id]) : null;
        return row;
      });
    },
    _state: function () {
      return {
        status: state.status,
        text: state.text,
        meta: state.meta,
        log: state.log,
        stats: state.stats,
        tab: cur,
        wave: {
          signals: wave.signals.length,
          samples: wave.samples.length,
          full: wave.full,
          last: wave.samples.length ? wave.samples.at(wave.samples.length - 1).v : null
        },
        settings: {
          clock: settings.clock, samples: settings.samples,
          clockPort:settings.clockPort,resetPort:settings.resetPort,resetPolarity:settings.resetPolarity,
          withInputs: settings.withInputs, period: settings.period, waveUnit: settings.waveUnit
        },
        sim: simOn,
        hasCircuit: !!circuit,
        rendering: state.rendering===true,
        layout: state.layout||'',
        scene:stagingScene?.info()||(circuit?.fast?circuit.info():null),
        hasWorker: !!worker || !!SF.hdlEngine?.state().live,
        project: settings.project.map(function (f) { return f.path || f.name; }),
        synced: lastSynthSig !== '' && lastSynthSig === pendingSig
      };
    },

    /* 供语言服务用：工程里的源文件（磁盘条目读盘，虚拟条目取正文）。 */
    sources: sourceFiles
  };
}());

document.addEventListener('DOMContentLoaded', function () { window.SF.hdl.init(); });
