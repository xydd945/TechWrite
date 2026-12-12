/* TechWriter · HDL 综合配方（worker 与 Node 测试共用）
 *
 * 这里只放「怎么调 yosys」和「怎么读它的日志」，不放任何浏览器 API —— 因为
 * tools/test-hdl-pipeline.js 要在 Node 里跑同一条脚本，证明 vendor 里的 wasm
 * 与转换器是真的能出网表。脚本一旦分两处写，测试就只能证明「另一份还能跑」。
 *
 * 为什么是这几个 pass（照抄 yosys2digitaljs 的推荐流程，只去掉 abc）：
 *   - fsm -nomap / memory -nomap：把状态机与存储器留在 RTL 层，DigitalJS 认这两种
 *     器件，能画成可点开的子图；再用 abc 映射成门电路就看不懂了。
 *   - techmap：把 $add/$sub 之类展开成位级器件，DigitalJS 才有对应的图形。
 *   - 不加 abc：门级网表虽然更「真」，但教学场景下 RTL 视图更可读。
 */
'use strict';

var ANSI = /\u001b\[[0-9;]*m/g;

export function stripAnsi(text) {
  return String(text == null ? '' : text).replace(ANSI, '');
}

/* yosys 脚本：一行一条命令（script 文件里 ; 与换行等价，换行更好读日志）。 */
export function buildScript(top) {
  return [
    'read_verilog -sv top.v',
    top ? 'hierarchy -top ' + top : 'hierarchy -auto-top',
    'proc',
    'opt',
    'fsm -nomap',
    'memory -nomap',
    'wreduce -memx',
    'opt -full',
    'techmap',
    'opt -full',
    'clean -purge',
    'write_json out.json'
  ].join('\n');
}

/* 从 yosys 日志里挑一条能给用户看的话：优先 ERROR，其次第一条 Warning。 */
export function pickMessage(log) {
  var lines = stripAnsi(log).split('\n');
  var error = null;
  var warning = null;
  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i].trim();
    if (!line) continue;
    if (!error && line.indexOf('ERROR:') >= 0) error = line;
    else if (!warning && line.indexOf('Warning:') >= 0) warning = line;
  }
  return error || warning || '';
}

/* 统计网表规模：面板状态条要显示「多少元件 / 多少连线」。 */
export function summarize(netlist) {
  var devices = netlist && netlist.devices ? Object.keys(netlist.devices) : [];
  var types = {};
  for (var i = 0; i < devices.length; i += 1) {
    var t = netlist.devices[devices[i]].type || '?';
    types[t] = (types[t] || 0) + 1;
  }
  var subcircuits = netlist && netlist.subcircuits ? Object.keys(netlist.subcircuits) : [];
  return {
    devices: devices.length,
    connectors: netlist && netlist.connectors ? netlist.connectors.length : 0,
    subcircuits: subcircuits.length,
    types: types
  };
}

/* 把 yosys 自动生成的名字从图上拿掉。
 *
 * `techmap` / `opt` 会给中间信号起 `$auto$ff.cc:337:slice$75` 这种名字，
 * yosys2digitaljs 把它俩处都带出来：器件上的 `label`、导线上的 `name`。
 * 器件侧它自己会置 `hide_label: true`，导线侧不会——于是图上每根线都挂着一串
 * 编译器内部路径，能用，但一眼看上去全是碎屑。这里分两类处理：
 *   - `$` 开头：编译器生成，没有语义，清成空（导线不画标签，器件补 hide_label）；
 *   - `\\` 开头：Verilog 转义标识符（`\\clk`），去掉反斜杠就是原名。
 * 用户自己写的 `clk` / `cnt` / `state` 一律不动——那是这张图存在的意义。
 */
export function cleanLabels(netlist) {
  var hidden = 0;
  var renamed = 0;

  function kind(name) {
    if (typeof name !== 'string' || !name) return '';
    if (name.charAt(0) === '\\') return 'escape';
    if (name.charAt(0) === '$') return 'auto';
    return 'user';
  }

  function fix(name, onAuto) {
    var k = kind(name);
    if (k === 'escape') {
      renamed += 1;
      return name.slice(1);
    }
    if (k === 'auto') {
      hidden += 1;
      if (onAuto) onAuto();
      return '';
    }
    return name;
  }

  /* 导线：DigitalJS 把 connector.name 画在线上。 */
  var connectors = (netlist && netlist.connectors) || [];
  for (var i = 0; i < connectors.length; i += 1) {
    var c = connectors[i];
    if (c && typeof c.name === 'string' && c.name) c.name = fix(c.name, null);
  }

  /* 器件：label 是器件名，`$auto$` 的直接藏掉（多数上游已置 hide_label）。 */
  var devices = (netlist && netlist.devices) || {};
  var keys = Object.keys(devices);
  for (var j = 0; j < keys.length; j += 1) {
    var d = devices[keys[j]];
    if (!d || typeof d !== 'object') continue;
    if (typeof d.label === 'string' && d.label) {
      var before = d.label;
      d.label = fix(d.label, function () { d.hide_label = true; });
      if (d.label === '' && before) d.hide_label = true;
    }
    /* 兼容旧形状：端口表里带 name 的网表（早期转换器、手工构造的测试数据）。 */
    if (d.net && typeof d.net === 'object') {
      var ports = Object.keys(d.net);
      for (var k = 0; k < ports.length; k += 1) {
        var entry = d.net[ports[k]];
        if (entry && typeof entry === 'object' && typeof entry.name === 'string' && entry.name) {
          entry.name = fix(entry.name, null);
        }
      }
    }
  }

  return { netlist: netlist, hidden: hidden, renamed: renamed };
}

/* 综合结果进图的最后一步：清掉编译器名字，再统计规模。 */
export function prepareNetlist(netlist) {
  var cleaned = cleanLabels(netlist);
  return { netlist: cleaned.netlist, stats: summarize(cleaned.netlist), hidden: cleaned.hidden, renamed: cleaned.renamed };
}
