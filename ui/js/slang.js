/* SystemVerilog 语言服务：slang 诊断 + 符号补全。
   只对代码视图里的 HDL 文件生效（.sv/.svh/.v/.vh），不碰文档正文与预览。 */
(function () {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  var SF = window.SF || (window.SF = {});
  var HDL_EXT = { sv: 1, svh: 1, v: 1, vh: 1, svi: 1, svp: 1 };
  var DEBOUNCE_MS = 700;

  var KEYWORDS = ('module endmodule program endprogram interface endinterface package endpackage class endclass ' +
    'function endfunction task endtask always always_ff always_comb always_latch initial final ' +
    'assign deassign wire reg logic bit byte int shortint longint integer real time realtime shortreal ' +
    'input output inout ref const var static automatic local protected virtual pure extern ' +
    'begin end fork join join_any join_none if else case casez casex endcase default for foreach while do repeat forever ' +
    'break continue return generate endgenerate genvar parameter localparam defparam typedef typedef class enum struct union ' +
    'signed unsigned packed tagged import export modport clocking endclocking property endproperty sequence endsequence ' +
    'assert assume cover restrict expect disable wait posedge negedge edge unique priority inside dist with ' +
    'string void new super this null type typeof extends implements rand randc constraint solve before ' +
    'supply0 supply1 tri triand trior wand wor trireg pullup pulldown nmos pmos cmos tran tranif0 tranif1 ' +
    'specify endspecify table endtable primitive endprimitive config endconfig ' +
    'and or nand nor xor xnor buf not bufif0 bufif1 notif0 notif1 ' +
    '`define `include `ifdef `ifndef `else `elsif `endif `timescale `default_nettype `undef').split(/\s+/);

  var MACROS = ('`define `undef `ifdef `ifndef `else `elsif `endif `include `timescale ' +
    '`default_nettype `resetall `celldefine `endcelldefine `line `pragma `begin_keywords ' +
    '`end_keywords `unconnected_drive `nounconnected_drive `__FILE__ `__LINE__').split(/\s+/);

  var SYSTEM = ('$display $write $strobe $monitor $displayb $displayh $displayo $finish $stop ' +
    '$fatal $error $warning $info $time $stime $realtime $random $urandom $urandom_range ' +
    '$clog2 $bits $size $left $right $low $high $signed $unsigned $cast ' +
    '$past $rose $fell $stable $changed $isunknown $onehot $onehot0 $countones $typename ' +
    '$value$plusargs $test$plusargs $readmemh $readmemb $fopen $fclose $fgetc $fgets $fscanf ' +
    '$fdisplay $fwrite $fprintf $sformatf $sformat $sscanf $feof $fflush $dumpfile $dumpvars').split(/\s+/);

  var state = {
    path: '',
    timer: 0,
    seq: 0,
    diags: [],
    symbols: [],
    symbolsPath: '',
    running: false,
    error: '',
    popup: null,
    items: [],
    all: [],
    sel: 0,
    word: null,
    autoTimer: 0,
    suppress: false,
    hoverWord: '',
    hoverModifierDown: false,
    pointerX: 0,
    pointerY: 0,
    pointerInSource: false,
    files: [],
  };

  function invoke(cmd, args) {
    var t = window.__TAURI__;
    if (t && t.core && t.core.invoke) return t.core.invoke(cmd, args);
    if (window.api && typeof window.api.invoke === 'function') return window.api.invoke(cmd, args);
    return Promise.reject(new Error('没有可用的 Tauri invoke'));
  }

  function langOf(path) {
    var m = /\.([A-Za-z0-9_]+)$/.exec(String(path || ''));
    return m && HDL_EXT[m[1].toLowerCase()] ? 'hdl' : '';
  }

  /* ---------- 编辑器元素 ---------- */
  function els() {
    return {
      pane: document.getElementById('code-pane'),
      source: document.getElementById('code-source'),
      lines: document.getElementById('code-lines'),
      label: document.getElementById('code-label'),
    };
  }

  function ensureLayers() {
    var e = els();
    if (!e.pane || !e.lines) return null;
    if (!e.source?.editor) {
      e.gutter = document.getElementById('slang-marks');
      if (!e.gutter) {
        e.gutter = document.createElement('div');
        e.gutter.id = 'slang-marks';
        e.gutter.className = 'slang-marks';
        (e.lines.parentNode || e.pane).appendChild(e.gutter);
      }
    }
    if (!e.panel) {
      e.panel = document.getElementById('slang-panel');
      if (!e.panel) {
        e.panel = document.createElement('div');
        e.panel.id = 'slang-panel';
        e.panel.className = 'slang-panel hidden';
        e.panel.innerHTML = '<div class="slang-head"><span class="slang-title">问题</span>' +
          '<span class="slang-count"></span><button class="slang-close" type="button" aria-label="关闭">×</button></div>' +
          '<div class="slang-list"></div>';
        e.pane.appendChild(e.panel);
        e.panel.querySelector('.slang-close').addEventListener('click', function () { hidePanel(); });
        e.panel.querySelector('.slang-list').addEventListener('click', function (ev) {
          var row = ev.target.closest ? ev.target.closest('.slang-row') : null;
          if (!row) return;
          gotoLine(parseInt(row.getAttribute('data-line'), 10), parseInt(row.getAttribute('data-col'), 10));
        });
      }
    }
    if (!e.badge) {
      e.badge = document.getElementById('slang-badge');
      if (!e.badge) {
        e.badge = document.createElement('span');
        e.badge.id = 'slang-badge';
        e.badge.className = 'slang-badge hidden';
        e.badge.title = '点击查看问题列表';
        e.badge.addEventListener('click', function () {
          if (e.panel && e.panel.classList.contains('hidden')) showPanel(); else hidePanel();
        });
        if (e.label) e.label.appendChild(e.badge);
      }
    }
    return e;
  }

  function hidePanel() {
    var p = document.getElementById('slang-panel');
    if (p) p.classList.add('hidden');
  }
  function showPanel() {
    var p = document.getElementById('slang-panel');
    if (p) p.classList.remove('hidden');
  }

  function gotoLine(line, col) {
    var e = els();
    if (!e.source || !line) return;
    if (e.source.editor) return e.source.editor.goto(line,col || 1);
    var lines = e.source.value.split('\n');
    var offset = 0;
    for (var i = 0; i < line - 1 && i < lines.length; i += 1) offset += lines[i].length + 1;
    offset += Math.max(0, (col || 1) - 1);
    e.source.focus();
    e.source.setSelectionRange(offset, offset);
    var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
    e.source.scrollTop = Math.max(0, (line - 1) * lh - e.source.clientHeight / 2);
  }

  /* 跨文件跳转：先把目标文件打开（app.js 的 openDocByPath），再定位到行列。
     打开是异步的，所以等它 resolve 之后再落到本文件的光标上。 */
  function reveal(path, line, col) {
    var here = state.path;
    if (!path || samePath(path, here)) { gotoLine(line, col); return Promise.resolve(); }
    var acts = window.SF && window.SF.appActions;
    if (acts?.openDocAtLine) return acts.openDocAtLine(path,line-1,{kind:'hdl',column:Math.max(0,(col||1)-1),width:0});
    if (!acts || typeof acts.openDocByPath !== 'function') return Promise.resolve();
    return Promise.resolve(acts.openDocByPath(path)).then(function () {
      // 打开的可能是同一个 tab 的另一份内容，下一拍再定位
      setTimeout(function () { if (samePath(state.path,path)) gotoLine(line,col); },60);
    }, function () {});
  }

  /* ---------- 渲染 ---------- */
  function render() {
    var e = ensureLayers();
    if (!e) return;
    var hdl = langOf(state.path) === 'hdl';
    if (!hdl) {
      clearUi();
      return;
    }
    var errs = 0, warns = 0;
    for (var i = 0; i < state.diags.length; i += 1) {
      if (state.diags[i].severity === 'error') errs += 1; else warns += 1;
    }
    if (e.badge) {
      e.badge.classList.toggle('hidden', !state.diags.length && !state.error);
      if (state.error) {
        e.badge.className = 'slang-badge is-error hidden';
        e.badge.textContent = 'slang 不可用';
        e.badge.title = state.error;
        e.badge.classList.remove('hidden');
      } else if (errs || warns) {
        e.badge.className = 'slang-badge ' + (errs ? 'is-error' : 'is-warn');
        e.badge.textContent = (errs ? '✕ ' + errs : '') + (errs && warns ? ' · ' : '') + (warns ? '⚠ ' + warns : '');
        e.badge.title = 'SystemVerilog 检查：' + errs + ' 个错误，' + warns + ' 个警告';
      } else {
        e.badge.className = 'slang-badge is-ok';
        e.badge.textContent = '✓';
        e.badge.title = 'SystemVerilog 检查通过';
      }
    }
    drawMarks(e);
    fillPanel(e);
  }

  function drawMarks(e) {
    if (e.source?.editor) { e.source.editor.diagnostics(state.diags); return; }
    if (!e.gutter) return;
    e.gutter.textContent = '';
    var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
    var padTop = parseFloat(getComputedStyle(e.source).paddingTop) || 0;
    var seen = {};
    for (var i = 0; i < state.diags.length; i += 1) {
      var d = state.diags[i];
      if (!d.line) continue;
      var key = d.line + ':' + d.severity;
      if (seen[key]) continue;
      seen[key] = 1;
      var mark = document.createElement('i');
      mark.className = 'slang-mark ' + (d.severity === 'error' ? 'is-error' : 'is-warn');
      mark.setAttribute('data-line', d.line);
      mark.style.top = (padTop + (d.line - 1) * lh - e.source.scrollTop + lh * 0.22) + 'px';
      mark.style.height = Math.max(4, lh * 0.5) + 'px';
      mark.title = '第 ' + d.line + ' 行：' + d.message;
      e.gutter.appendChild(mark);
    }
  }

  function fillPanel(e) {
    if (!e.panel) return;
    var list = e.panel.querySelector('.slang-list');
    var count = e.panel.querySelector('.slang-count');
    var errs = 0;
    for (var i = 0; i < state.diags.length; i += 1) if (state.diags[i].severity === 'error') errs += 1;
    count.textContent = state.diags.length ? (state.diags.length + ' 项 · ' + errs + ' 错误') : '无';
    if (!state.diags.length) {
      list.innerHTML = '<div class="slang-empty">' + (state.error ? escapeHtml(state.error) : '没有发现问题') + '</div>';
      return;
    }
    var html = '';
    for (var j = 0; j < state.diags.length; j += 1) {
      var d = state.diags[j];
      html += '<div class="slang-row ' + (d.severity === 'error' ? 'is-error' : 'is-warn') +
        '" data-line="' + d.line + '" data-col="' + d.col + '">' +
        '<span class="slang-pos">' + (d.line ? d.line + ':' + d.col : '—') + '</span>' +
        '<span class="slang-msg">' + escapeHtml(d.message) + '</span>' +
        (d.code ? '<span class="slang-code">' + escapeHtml(d.code) + '</span>' : '') +
        '</div>';
    }
    list.innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function clearUi() {
    var e = ensureLayers();
    if (!e) return;
    e.source?.editor?.diagnostics([]);
    if (e.gutter) e.gutter.textContent = '';
    if (e.badge) e.badge.classList.add('hidden');
    hidePanel();
  }

  /* ---------- 检查 ---------- */
  function samePath(a, b) {
    var n = function (p) {return String(p||'').replace(/\\/g,'/').toLowerCase();};
    return n(a)===n(b);
  }
  function clear() {
    clearTimeout(state.timer);
    clearTimeout(state.autoTimer);
    state.pointerInSource = false;
    state.seq++;
    state.path='';
    invalidateContext('');
    state.diags=[]; state.symbols=[]; state.files=[];
    state.semantic=null;state.error='';state.running=false;
    modCache={files:null,map:Object.create(null)};
    closePopup();
    hideHover();
    if (document.getElementById('slang-badge')) clearUi();
  }
  function schedule(path, text, changedFrom) {
    if (!langOf(path)) {if (state.path) clear();return;}
    if (!samePath(state.path,path)) clear();
    if (lexed!==text) invalidateContext(text,changedFrom);
    clearTimeout(state.timer);
    state.path=path;
    state.seq++;
    state.running=false;
    state.timer=setTimeout(function () {run(path,text);},DEBOUNCE_MS);
  }

  async function run(path,text) {
    if (!langOf(path)) {clear();return;}
    if (!samePath(state.path,path)) clear();
    state.path=path;
    var seq=++state.seq;
    state.running=true;
    try {
      if (SF.hdlDesign && SF.hdl.checker()!=='cli') {
        var result=await SF.hdlDesign.analyze(path,text);
        if (seq!==state.seq||!result) return;
        var view=SF.hdlDesign.editor(result,path);
        state.files=result.files;
        state.semantic=view;
        state.diags=view.diags;
        state.symbols=view.symbols;
      } else {
        // Optional native Slang. Never select an executable from a document.
        var files=SF.hdlDesign ? await SF.hdlDesign.sources(path,text)
          : await (SF.hdl?.sources?.()||Promise.resolve([]));
        if (seq!==state.seq) return;
        state.semantic=null;
        var others=files.filter(f=>!samePath(f.path,path)&&typeof f.text==='string')
          .map(f=>({path:f.path||f.rel||f.name,content:f.text}));
        state.files=[{path:path,text:text}].concat(others.map(o=>({path:o.path,text:o.content})));
        var diags=await invoke('slang_lint',{path:path,content:text,others:others});
        if (seq!==state.seq) return;
        state.diags=diags||[];
        state.symbols=[];
        invoke('slang_symbols',{path:path,content:text}).then(function (syms) {
          if (seq===state.seq) state.symbols=(syms||[]).map(s=>({...s,ty:s.ty||s.type||''}));
        },function () {});
      }
      state.error='';
      render();
    } catch(err) {
      if (seq!==state.seq||err?.name==='AbortError') return;
      state.diags=[];state.files=[];state.semantic=null;state.symbols=[];
      state.error='无法运行 Slang，'+(err?.message||String(err));
      render();
    } finally {
      if (seq===state.seq) state.running=false;
    }
  }

  /* ---------- 补全 ---------- */
  /* 等宽字体下按「行号 × 行高 + 列号 × 字符宽」算光标位置，
     比 mirror 复制整段文本再量 offsetTop 更稳（不折行、不受滚动影响）。 */
  var cwCache = {};
  function charWidth(el) {
    var cs = getComputedStyle(el);
    var key = cs.fontFamily + '|' + cs.fontSize + '|' + cs.fontWeight + '|' + cs.letterSpacing;
    if (cwCache[key]) return cwCache[key];
    var ctx = document.createElement('canvas').getContext('2d');
    ctx.font = (cs.fontWeight || '400') + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    var w = ctx.measureText('M').width + (parseFloat(cs.letterSpacing) || 0);
    cwCache[key] = w;
    return w;
  }

  function caretPos(el) {
    var pos = el.selectionStart;
    if (el.editor) {
      var at=el.editor.coordsAtPos(pos);
      if (!at) return null;
      var origin=el.getBoundingClientRect();
      return {top:at.top-origin.top,left:at.left-origin.left,height:at.bottom-at.top};
    }
    var upto = el.value.slice(0, pos);
    var lineIdx = upto.split('\n').length - 1;
    var col = pos - (upto.lastIndexOf('\n') + 1);
    var cs = getComputedStyle(el);
    var lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.75 || 22;
    var padTop = parseFloat(cs.paddingTop) || 0;
    var padLeft = parseFloat(cs.paddingLeft) || 0;
    return {
      top: el.offsetTop + padTop + lineIdx * lh - el.scrollTop,
      left: el.offsetLeft + padLeft + col * charWidth(el),
      height: lh,
    };
  }

  function currentWord(el) {
    var text = el.value;
    var pos = el.selectionStart;
    var start = pos;
    while (start > 0 && /[A-Za-z0-9_$`]/.test(text.charAt(start - 1))) start -= 1;
    return { word: text.slice(start, pos), start: start, end: pos };
  }

  /* ---------- 自动联想（VS Code quickSuggestions 式） ---------- */
  var KIND_RANK = {
    Variable: 0, FormalArgument: 1, Parameter: 2, Instance: 3, Module: 4, Interface: 5,
    Package: 6, Typedef: 7, macro: 8, system: 9, keyword: 10,
  };
  var KIND_GLYPH = {
    Variable: 'v', FormalArgument: 'a', Parameter: 'p', Instance: 'i', Module: 'm',
    Interface: 'n', Package: 'g', Typedef: 't', macro: '`', system: '$', keyword: 'k',
  };

  function kindRank(k) { var v = KIND_RANK[k]; return v == null ? 20 : v; }
  function glyphOf(k) { return KIND_GLYPH[k] || '?'; }

  // Cache at token boundaries. Truncate from the first edit, including
  // the lookahead used for two-character delimiters. A new document,
  // reload or text replacement with no change range drops the entire index.
  var lexed='',points=[];
  function invalidateContext(text,from) {
    if (!Number.isInteger(from)) points.length=0;
    else while (points.length && points[points.length-1].at>=from) points.pop();
    lexed=text;
  }
  /* 光标状态 0 代码，1 行注释，2 块注释，3 字符串 */
  function codeContext(text,pos) {
    if (lexed!==text) invalidateContext(text);
    var lo=0,hi=points.length;
    while (lo<hi) {
      var mid=(lo+hi)>>>1;
      if (points[mid].at<=pos) lo=mid+1;
      else hi=mid;
    }
    var previous=points[lo-1];
    var i=previous?.at || 0, st=previous?.mode || 0;
    var checkpoint=(points[points.length-1]?.at || 0)+4096;
    while (i<pos) {
      if (i>=checkpoint) {
        points.push({at:i,mode:st});
        checkpoint=i+4096;
      }
      var c = text.charAt(i);
      var n = text.charAt(i + 1);
      if (st === 0) {
        if (c === '/' && n === '/') { st = 1; i += 2; continue; }
        if (c === '/' && n === '*') { st = 2; i += 2; continue; }
        if (c === '"') { st = 3; i += 1; continue; }
      } else if (st === 1) {
        if (c === '\n') st = 0;
      } else if (st === 2) {
        if (c === '*' && n === '/') { st = 0; i += 2; continue; }
      } else if (st === 3) {
        if (c === '\\') { i += 2; continue; }
        if (c === '"') st = 0;
      }
      i += 1;
    }
    return st;
  }

  /* 是否该自动弹：有选区不弹、注释/字符串里不弹、只在单词字符后面弹 */
  function shouldAuto(el) {
    if (el.selectionStart !== el.selectionEnd) return false;
    var pos = el.selectionStart;
    if (!/[A-Za-z_$\x60]/.test(el.value.charAt(pos-1))) return false;
    return codeContext(el.value,pos)===0;
  }

  /* 候选池：AST 符号 > 宏 > 系统函数 > 关键字，同名先到先得 */
  function buildPool() {
    var pool = [];
    var seen = Object.create(null);
    function add(name, kind, ty) {
      if (!name || seen[name]) return;
      seen[name] = 1;
      pool.push({ name: name, kind: kind, ty: ty || '', k: kindRank(kind) });
    }
    var i;
    for (i = 0; i < state.symbols.length; i += 1) {
      add(state.symbols[i].name, state.symbols[i].kind, state.symbols[i].ty);
    }
    for (i = 0; i < MACROS.length; i += 1) add(MACROS[i], 'macro');
    for (i = 0; i < SYSTEM.length; i += 1) add(SYSTEM[i], 'system');
    for (i = 0; i < KEYWORDS.length; i += 1) add(KEYWORDS[i], 'keyword');
    return pool;
  }

  /* 打分：完全相同 > 前缀 > 驼峰缩写 > 子串；同分时短名字优先 */
  function scoreOf(name, w) {
    if (!w) return 100;
    var n = name.toLowerCase();
    if (n === w) return 1000;
    if (n.indexOf(w) === 0) return 900 - Math.min(90, name.length);
    var parts = name.split(/(?=[A-Z])|_/).filter(function (x) { return !!x; });
    if (parts.length > 1) {
      var abbr = parts.map(function (x) { return x.charAt(0).toLowerCase(); }).join('');
      if (abbr.indexOf(w) === 0) return 700;
    }
    var idx = n.indexOf(w);
    if (idx > 0) return 500 - Math.min(200, idx * 10);
    return 0;
  }

  function rank(pool, word) {
    var w = String(word || '').toLowerCase();
    var scored = [];
    var i;
    for (i = 0; i < pool.length; i += 1) {
      var sc = scoreOf(pool[i].name, w);
      if (sc <= 0) continue;
      scored.push({ it: pool[i], s: sc - pool[i].k });
    }
    scored.sort(function (x, y) { return y.s - x.s; });
    var out = [];
    for (i = 0; i < scored.length; i += 1) out.push(scored[i].it);
    return out;
  }

  function markHtml(name, word) {
    var w = String(word || '').toLowerCase();
    if (!w) return escapeHtml(name);
    var i = name.toLowerCase().indexOf(w);
    if (i < 0) return escapeHtml(name);
    return escapeHtml(name.slice(0, i)) +
      '<b>' + escapeHtml(name.slice(i, i + w.length)) + '</b>' +
      escapeHtml(name.slice(i + w.length));
  }

  function rowsHtml(list, word) {
    var html = '';
    for (var i = 0; i < list.length; i += 1) {
      var it = list[i];
      html += '<div class="slang-item' + (i === 0 ? ' is-active' : '') +
        '" data-idx="' + i + '" data-kind="' + escapeHtml(it.kind) + '">' +
        '<span class="slang-kind">' + escapeHtml(glyphOf(it.kind)) + '</span>' +
        '<span class="slang-kw">' + markHtml(it.name, word) + '</span>' +
        (it.ty ? '<span class="slang-ty">' + escapeHtml(it.ty) + '</span>' : '') +
        '</div>';
    }
    return html;
  }

  function ensurePopup() {
    var pop = document.getElementById('slang-complete');
    if (pop) return pop;
    pop = document.createElement('div');
    pop.id = 'slang-complete';
    pop.className = 'slang-complete hidden';
    pop.addEventListener('mousedown', function (ev) {
      ev.preventDefault();
      var row = ev.target.closest ? ev.target.closest('.slang-item') : null;
      if (row) acceptItem(parseInt(row.getAttribute('data-idx'), 10));
    });
    document.body.appendChild(pop);
    return pop;
  }

  function placePopup(pop, el) {
    var rect = caretPos(el);
    if (!rect) {closePopup(); return;}
    var box = el.getBoundingClientRect();
    var caretTop = box.top + rect.top;
    var left = Math.max(8, Math.min(window.innerWidth - 340, box.left + rect.left + 8));
    var top = caretTop + rect.height + 2;
    var maxTop = window.innerHeight - 246;
    if (top > maxTop) top = caretTop - 238;
    pop.style.left = left + 'px';
    pop.style.top = Math.max(8, Math.min(top, maxTop)) + 'px';
    pop.classList.remove('hidden');
  }

  /* 输入变化时按新前缀重排，不重建位置以外的任何东西 */
  function filterSuggest() {
    var e = els();
    if (!e.source) return;
    var pop = document.getElementById('slang-complete');
    if (!pop) return;
    var w = currentWord(e.source);
    var list = rank(state.all, w.word);
    if (!list.length) { closePopup(); return; }
    var show = list.slice(0, 120);
    state.items = show;
    state.sel = 0;
    state.word = w;
    pop.innerHTML = rowsHtml(show, w.word);
    placePopup(pop, e.source);
  }

  function openSuggest(force) {
    var e = els();
    if (!e.source || langOf(state.path) !== 'hdl') return;
    if (e.pane && e.pane.classList.contains('hidden')) return;
    if (!force && (!e.source.contains(document.activeElement) || !shouldAuto(e.source))) return;
    state.all = buildPool();
    ensurePopup();
    filterSuggest();
  }

  function closePopup() {
    var pop = document.getElementById('slang-complete');
    if (pop) pop.classList.add('hidden');
    state.popup = null;
  }

  function moveSel(delta) {
    if (!state.popup || !state.items.length) return;
    state.sel = (state.sel + delta + state.items.length) % state.items.length;
    var rows = state.popup.querySelectorAll('.slang-item');
    for (var i = 0; i < rows.length; i += 1) rows[i].classList.toggle('is-active', i === state.sel);
    if (rows[state.sel] && rows[state.sel].scrollIntoView) rows[state.sel].scrollIntoView({ block: 'nearest' });
  }

  function acceptItem(idx) {
    var e = els();
    if (!e.source || !state.items[idx]) return;
    var w = currentWord(e.source);
    clearTimeout(state.autoTimer);
    state.suppress=true;
    try {
      e.source.setRangeText(state.items[idx].name,w.start,w.end,'end');
      e.source.dispatchEvent(new Event('input',{bubbles:true}));
    } finally {state.suppress=false;}
    closePopup();
  }

  function popupVisible() {
    var pop = document.getElementById('slang-complete');
    return !!(pop && !pop.classList.contains('hidden'));
  }

  /* ---------- 悬停提示（VS Code 风格） ---------- */
  var KIND_COLOR = {
    Variable: '#5b9bd5', FormalArgument: '#5b9bd5',
    Parameter: '#c9973b', system: '#c9973b',
    Instance: '#3f9e9e',
    Module: '#5aa469', Interface: '#5aa469', Package: '#5aa469', Typedef: '#5aa469',
    macro: '#a87bd0',
  };
  var DECL_KW = /\b(logic|wire|reg|bit|byte|shortint|int|integer|longint|real|realtime|time|string|typedef|struct|union|enum|module|interface|package|program|parameter|localparam|genvar|function|task)\b/;

  /* 鼠标坐标 -> 字符位移：把 padding 和 scrollTop 都扣掉再按格宽/行高反算 */
  function posFromPoint(el, clientX, clientY) {
    if (el.editor) return el.editor.posAtCoords(clientX,clientY) ?? -1;
    var cs = getComputedStyle(el);
    var box = el.getBoundingClientRect();
    var padL = parseFloat(cs.paddingLeft) || 0;
    var padT = parseFloat(cs.paddingTop) || 0;
    var lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 14) * 1.75;
    var cw = charWidth(el) || 8;
    var x = clientX - box.left - padL + el.scrollLeft;
    var y = clientY - box.top - padT + el.scrollTop;
    if (x < -8 || y < 0) return -1;
    var lines = el.value.split('\n');
    var line = Math.floor(y / lh);
    if (line >= lines.length) return -1;
    var col = Math.max(0, Math.min(Math.round(x / cw), lines[line].length));
    var start = 0;
    for (var i = 0; i < line; i += 1) start += lines[i].length + 1;
    return start + col;
  }

  function wordAt(text, pos) {
    var ch = /[A-Za-z0-9_$]/;
    if (!text || pos < 0 || pos > text.length) return '';
    var s = pos;
    var e = pos;
    while (s > 0 && ch.test(text.charAt(s - 1))) s -= 1;
    while (e < text.length && ch.test(text.charAt(e))) e += 1;
    return text.slice(s, e);
  }

  /* 声明上方的行注释：允许跳过 struct/module 这类开括号行，最多向上 8 行 */
  function docAbove(lines, i) {
    var out = [];
    for (var k = i - 1; k >= 0 && k >= i - 8; k -= 1) {
      var t = lines[k].trim();
      if (!/^\/\//.test(t)) {
        if (out.length) break;
        continue;
      }
      out.unshift(t.replace(/^\/\/\s?/, ''));
      if (out.length >= 3) break;
    }
    return out.filter(function (v) { return v && !/^[=\-\u2500\u2501\u2014*]{3,}$/.test(v); });
  }

  /* 符号表只到顶层声明，struct 成员靠声明行反推种类 */
  function kindFromDecl(text) {
    if (/\b(parameter|localparam)\b/.test(text)) return 'Parameter';
    if (/\b(typedef|struct|union|enum)\b/.test(text)) return 'Typedef';
    if (/\b(module|interface|package|program)\b/.test(text)) return 'Module';
    return 'Variable';
  }

  /* 在源码里找这个名字的声明行。
     内置类型靠 DECL_KW，自定义类型（spi_ctrl_t ctrl_q;）与 typedef 收尾（} bus_state_e;）
     靠形状匹配；assign 与连续赋值行显式排除，避免把用法当成声明。 */
  function declOf(name, text) {
    if (!name) return null;
    var lines = String(text || '').split('\n');
    var esc = name.replace(/[$]/g, '\\$&');
    var use = new RegExp('(^|[^A-Za-z0-9_$])' + esc + '([^A-Za-z0-9_$]|$)');
    var typeDecl = new RegExp('^\\s*[A-Za-z_][A-Za-z0-9_$]*(?:\\s*::\\s*[A-Za-z_][A-Za-z0-9_$]*)*(?:\\s*\\[[^\\]]*\\])*\\s+' + esc + '\\s*(?:=|;|,|\\[)');
    var braceDecl = new RegExp('^\\s*\\}\\s*' + esc + '\\s*;');
    /* 例化：Type inst_name(  —— 端口写在小括号里，跳转要靠这一条才认得出实例名 */
    var instDecl = new RegExp('^\\s*[A-Za-z_][A-Za-z0-9_$]*\\s+' + esc + '\\s*\\(');
    for (var i = 0; i < lines.length; i += 1) {
      var ln = lines[i];
      if (/^\s*\/\//.test(ln)) continue;
      if (/^\s*assign\b/.test(ln)) continue;
      if (!use.test(ln)) continue;
      if (!(typeDecl.test(ln) || braceDecl.test(ln) || instDecl.test(ln) || DECL_KW.test(ln))) continue;
      var doc = docAbove(lines, i);
      if (!doc.length) {
        var tail = /\/\/\s*(.+)$/.exec(ln);
        if (tail) doc = [tail[1].trim()];
      }
      return { line: i + 1, text: ln.trim().replace(/\s+/g, ' '), doc: doc };
    }
    return null;
  }

  /* ---------- 工程内的模块与声明索引（跨文件跳转用） ---------- */
  /* slang 的 AST JSON 不带行列，所以模块定义在 JS 侧按源码扫一遍：
     module 头给名字/行/端口，声明则复用 declOf 的形状匹配。 */
  function parsePorts(header) {
    var out = [];
    /* 按方向关键字切段：一段里的标识符才是这一组的端口名，
       否则 `input logic a, output logic y` 会把下一个 output 当成名字。 */
    var re = /\b(input|output|inout)\b((?:(?!\b(?:input|output|inout)\b)[^;])*)/g;
    var m;
    while ((m = re.exec(header))) {
      var dir = m[1];
      var rest = String(m[2] || '').replace(/\[[^\]]*\]/g, ' ').replace(/[()]/g, ' ');
      var names = rest.match(/[A-Za-z_][A-Za-z0-9_$]*/g) || [];
      for (var i = 0; i < names.length; i += 1) {
        if (/^(logic|wire|reg|bit|byte|int|integer|signed|unsigned|tri|var|const|shortint|longint|string|real|time|realtime)$/.test(names[i])) continue;
        out.push({ dir: dir, name: names[i] });
      }
    }
    return out;
  }

  function indexModules(files) {
    var map = Object.create(null);
    for (var f = 0; f < files.length; f += 1) {
      var file = files[f];
      if (!file || !file.text) continue;
      var re = /^[ \t]*(?:module|macromodule)[ \t]+([A-Za-z_][A-Za-z0-9_$]*)([^;]*);/gm;
      var m;
      while ((m = re.exec(file.text))) {
        var name = m[1];
        if (map[name]) continue; // 同名重复定义：slang 会报错，这里取第一个
        var before = file.text.slice(0, m.index);
        map[name] = {
          name: name,
          path: file.path || '',
          line: before.split('\n').length,
          col: m[0].length - m[0].replace(/^\s*/, '').length + 1,
          ports: parsePorts(m[2] || ''),
        };
      }
    }
    return map;
  }

  var modCache={files:null,map:Object.create(null)};
  function moduleIndex() {
    if (state.semantic) return state.semantic.modules;
    var files=state.files.length?state.files:currentFiles();
    if (files!==modCache.files) modCache={files:files,map:indexModules(files)};
    return modCache.map;
  }

  /* 还没跑过检查（state.files 为空）时，至少用打开着的那一个文件建索引 */
  function currentFiles() {
    var e = els();
    var text = e.source ? e.source.value : '';
    if (!state.path && !text) return [];
    return [{ path: state.path, text: text }];
  }

  function moduleDef(name) {
    if (!name) return null;
    var map = moduleIndex();
    return map[name] || null;
  }

  /* 别的文件里有没有这个信号的声明（跨文件跳转的兜底） */
  function findDeclElsewhere(name) {
    for (var i = 0; i < state.files.length; i += 1) {
      var f = state.files[i];
      if (!f || !f.text || samePath(f.path, state.path)) continue;
      var d = declOf(name, f.text);
      if (d) return { path: f.path, line: d.line, col: 1 };
    }
    return null;
  }

  function hoverInfo(name, text) {
    var semantic=state.semantic;
    if (semantic) {
      var module=semantic.modules[name],instance=semantic.instances.get(name),symbol=semantic.byName.get(name);
      var owner=module||instance||symbol;
      if (owner) return {
        name:name,kind:module?'Module':instance?'Instance':symbol.kind,ty:instance?.name||symbol?.ty||'',
        mod:module,inst:instance,decl:null,
        def:owner.path?{path:owner.path,line:owner.line,col:owner.col}:null
      };
      // Never rescan every companion source for each unresolved mouse hover.
      var local=declOf(name,text);
      return local?{name:name,kind:kindFromDecl(local.text),decl:local,def:{path:state.path,line:local.line,col:1}}:null;
    }
    var list = state.symbols || [];
    var sym = null;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].name === name) { sym = list[i]; break; }
    }
    var decl = declOf(name, text);
    var mod = moduleDef(name);
    var elsewhere = (!decl && !mod) ? findDeclElsewhere(name) : null;
    if (!sym && !decl && !mod && !elsewhere) return null;
    /* 光标停在例化名上（sub u_sub(...)）：按实例给信息，跳转仍落到模块定义 */
    if (!mod && decl) {
      var m = /^([A-Za-z_][A-Za-z0-9_$]*)\s+([A-Za-z_][A-Za-z0-9_$]*)/.exec(decl.text);
      if (m && m[2] === name) {
        var owner = moduleDef(m[1]);
        if (owner) {
          return {
            name: name, kind: 'Instance', ty: m[1], decl: decl, inst: owner,
            def: { path: owner.path, line: owner.line, col: owner.col },
          };
        }
      }
    }
    var kind = sym ? sym.kind : (decl ? kindFromDecl(decl.text) : 'Identifier');
    if (mod) {
      return {
        name: name, kind: 'Module', ty: '', decl: decl, mod: mod,
        def: { path: mod.path, line: mod.line, col: mod.col },
      };
    }
    var def = { path: state.path, line: decl ? decl.line : 0, col: 1 };
    if (!decl && elsewhere) def = elsewhere;
    return { name: name, kind: kind, ty: sym ? (sym.ty || '') : '', decl: decl, def: def };
  }

  function hoverHtml(info) {
    var code = info.decl ? info.decl.text : (info.ty ? info.ty + ' ' + info.name : info.name);
    if (info.mod) {
      var p = info.mod.ports || [];
      code = p.length
        ? p.slice(0, 8).map(function (x) { return x.dir + ' ' + x.name; }).join(', ') +
          (p.length > 8 ? ' …' : '')
        : 'module ' + info.mod.name;
    }
    var color = KIND_COLOR[info.kind] || 'var(--ink-faint)';
    var h = '<div class="slang-hover-head">' +
      '<span class="slang-kind" style="--kc:' + color + '">' + escapeHtml(glyphOf(info.kind)) + '</span>' +
      '<span class="slang-hover-kind">' + escapeHtml(info.kind) + '</span>' +
      (info.mod ? '<span class="slang-hover-line">' + escapeHtml(basename(info.mod.path) + ':' + info.mod.line) + '</span>'
        : (info.decl ? '<span class="slang-hover-line">第 ' + info.decl.line + ' 行</span>' : '')) +
      '</div>' +
      '<div class="slang-hover-code">' + escapeHtml(code) + '</div>';
    if (info.mod) {
      h += '<div class="slang-hover-doc">' + (info.mod.ports ? info.mod.ports.length : 0) + ' 个端口</div>';
    }
    if (info.inst) {
      h += '<div class="slang-hover-doc">实例 · 模块 ' + escapeHtml(info.inst.name) +
        '（' + escapeHtml(basename(info.inst.path) + ':' + info.inst.line) + '）</div>';
    }
    if (info.decl && info.decl.doc.length) {
      h += '<div class="slang-hover-doc">' + info.decl.doc.map(escapeHtml).join('<br>') + '</div>';
    }
    if (info.def && info.def.line) {
      h += '<div class="slang-hover-foot">' +
        '<button type="button" class="slang-hover-go" data-path="' + escapeHtml(info.def.path || '') +
        '" data-line="' + info.def.line + '" data-col="' + (info.def.col || 1) + '">跳转到定义</button>' +
        '<span class="slang-hover-hint">Alt+点击</span></div>';
    }
    return h;
  }

  function basename(p) {
    if (window.SF && typeof SF.basename === 'function') return SF.basename(p);
    return String(p || '').replace(/^.*[\\/]/, '');
  }

  let symbolDwell=0;
  function queueSymbol(source){
    clearTimeout(symbolDwell);
    if(!SF.info||SF.info.pinned())return;
    symbolDwell=setTimeout(()=>showSymbol(source),SF.info.dwell());
  }
  function showSymbol(source){
    if(!state.pointerInSource||!state.hoverModifierDown||!SF.info || !SF.tips.enabled('hdl') || popupVisible())return;
    const x=state.pointerX,y=state.pointerY;
    const pos=posFromPoint(source,x,y);
    const doc=source.editor?.textDocument;
    const from=Math.max(0,pos-512);
    const text=doc?doc.sliceString(from,Math.min(doc.length,pos+512)):source.value;
    const at=doc?pos-from:pos;
    const name=pos<0?'':wordAt(text,at)||wordAt(text,at-1);
    if(!name){hideHover(true);return;}
    showHoverAt(name,x,y,pos,doc);
  }
  function showHoverAt(name,x,y,pos,doc){
    const source=els().source;
    if(!source || !state.hoverModifierDown || !SF.info || !SF.tips.enabled('hdl') || popupVisible())return;
    const file=state.path;
    if(name===state.hoverWord && SF.info.ownedBy('hdl'))return;
    state.hoverWord=name;
    const anchor=()=>({left:SF.clientToRectX(x-4),top:SF.clientToRectY(y-9),
      right:SF.clientToRectX(x+4),bottom:SF.clientToRectY(y+9)});
    SF.info.preview('hdl',anchor,()=>{
      if(!state.hoverModifierDown || popupVisible())return;
      if(doc&&doc!==source.editor?.textDocument)return;
      const index=SF.documentIndex?.active()?.index;
      let info;
      // Keep the HDL project path for instances and module ports. For a
      // local signal use the same scoped declaration as a normal hover.
      if(doc&&index?.doc===doc&&index.done&&index.variables){
        const line=doc.lineAt(pos);
        const hit=SF.variableIndex.lookup(index,line.number-1,pos-line.from,true);
        const own=hit?.name===name?SF.variableIndex.describe(index,hit):null;
        if(own&&own.kind!=='模块'&&!state.semantic?.instances?.has(name)){
          info={name,kind:own.kind,decl:{text:own.text,doc:own.docs?[own.docs]:[],line:own.line+1},
            def:{path:file,line:own.line+1,col:own.col+1}};
        }
      }
      if(!info){
        const semantic=state.semantic;
        const known=semantic&&(semantic.modules[name]||semantic.instances.has(name)||semantic.byName.has(name));
        info=hoverInfo(name,known?'':source.value);
      }
      if(!info){hideHover();return;}
      const node=document.createElement('div');
      node.id='slang-hover';
      node.className='slang-hover';
      node.innerHTML=hoverHtml(info);
      node.querySelector('.slang-hover-head')?.remove();
      const go=node.querySelector('.slang-hover-go');
      const actions=[];
      if(go){
        node.querySelector('.slang-hover-foot').remove();
        actions.push({id:'go-definition',label:'跳转到定义',icon:'open',primary:true,title:'Alt + 点击标识符',
          onClick:()=>reveal(info.def.path,info.def.line,info.def.col)});
      }
      const where=info.def?.line?basename(info.def.path||file)+':'+info.def.line:'';
      return {kind:'HDL',meta:[info.kind,where].filter(Boolean).join(' · '),title:name,body:node,
        size:'wide',actions,copyText:node.querySelector('.slang-hover-code').textContent,copyLabel:'复制声明',
        onClose:()=>{node.classList.add('hidden');if(state.hoverWord===name)state.hoverWord='';}};
    },{key:name,source,delay:0,valid:()=>state.path===file&&(!doc||source.editor?.textDocument===doc)});
  }
  function hideHover(grace=false) {
    clearTimeout(symbolDwell);
    state.hoverWord='';
    if(SF.info?.pinned())return;
    if(grace===true)SF.info?.hideSoon(undefined,'hdl');
    else SF.info?.hide('hdl');
  }
  function onHoverMove(ev) {
    const source=els().source;
    if(!source || langOf(state.path)!=='hdl')return;
    state.pointerInSource=true;
    state.pointerX=ev.clientX;state.pointerY=ev.clientY;
    state.hoverModifierDown=!!(ev.ctrlKey||ev.metaKey);
    // A plain pointer move must never read/split the whole source buffer.
    if(!state.hoverModifierDown || ev.buttons || popupVisible()){
      if(state.hoverWord)hideHover();
      return;
    }
    queueSymbol(source);
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var e = els();
    if (!e.source) return;
    e.source.addEventListener('mousemove', onHoverMove);
    e.source.addEventListener('mouseleave',()=>{
      state.pointerInSource=false;
      hideHover(true);
    });
    function isModifierKey(ev) { return ev.key === 'Control' || ev.key === 'Meta'; }
    window.addEventListener('keydown',function(ev){
      if(!isModifierKey(ev)||ev.repeat)return;
      state.hoverModifierDown=true;
      if(state.pointerInSource && langOf(state.path)==='hdl')queueSymbol(e.source);
    });
    window.addEventListener('keyup', function (ev) {
      if (!isModifierKey(ev)) return;
      if (ev.ctrlKey || ev.metaKey) return;
      state.hoverModifierDown = false;
      hideHover();
    });
    window.addEventListener('blur', function () {
      state.hoverModifierDown = false;
      hideHover();
    });
    e.source.addEventListener('mousedown', hideHover);
    /* Alt+点击标识符 = 跳到定义（VS Code 的 Ctrl+点击在 Here 上留给多光标） */
    e.source.addEventListener('click', function (ev) {
      if (!ev.altKey || ev.shiftKey) return;
      var pos = posFromPoint(e.source, ev.clientX, ev.clientY);
      if (pos < 0) return;
      var name = wordAt(e.source.value, pos) || wordAt(e.source.value, pos - 1);
      if (!name) return;
      ev.preventDefault();
      var info = hoverInfo(name, e.source.value);
      if (info && info.def && info.def.line) reveal(info.def.path, info.def.line, info.def.col);
    });
    e.source.addEventListener('keydown', function (ev) {
      if (ev.isComposing || ev.defaultPrevented) return;
      if (ev.key==='F12' && !ev.shiftKey && langOf(state.path)) {
        var word=wordAt(e.source.value,e.source.selectionStart)||wordAt(e.source.value,e.source.selectionStart-1);
        var target=word&&hoverInfo(word,e.source.value)?.def;
        if (target?.line) {
          ev.preventDefault();ev.stopPropagation();
          closePopup();reveal(target.path,target.line,target.col);
        }
        return;
      }
      if (popupVisible()) {
        if (ev.key === 'ArrowDown') { ev.preventDefault(); ev.stopPropagation(); moveSel(1); return; }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); moveSel(-1); return; }
        if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); ev.stopPropagation(); acceptItem(state.sel); return; }
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePopup(); return; }
        if (ev.key === 'Backspace') { setTimeout(filterSuggest, 0); return; }
      }
      if (ev.key === ' ' && (ev.ctrlKey || ev.metaKey) && langOf(state.path)) {
        ev.preventDefault();
        ev.stopPropagation();
        openSuggest(true);
      }
    }, true);
    e.source.addEventListener('blur',function () {
      clearTimeout(state.autoTimer);
      closePopup();
    });
    e.source.addEventListener('input', function (event) {
      if (!state.path || (e.source.editor && event.target!==e.source)) return;
      if (state.suppress) return;
      if (popupVisible()) {
        // 还在往词里打字：就地过滤；打了空格/括号之类就收起来
        if (/[A-Za-z0-9_$`]/.test(e.source.value.charAt(e.source.selectionStart - 1))) {
          filterSuggest();
          return;
        }
        closePopup();
        return;
      }
      clearTimeout(state.autoTimer);
      // Only inspect the lexical context once, when typing pauses.
      if (!/[A-Za-z_$\x60]/.test(e.source.value.charAt(e.source.selectionStart-1))) return;
      state.autoTimer = setTimeout(function () { openSuggest(false); }, 100);
    });
    e.source.addEventListener('scroll', function () {
      var g = !e.source.editor && document.getElementById('slang-marks');
      if (g) {
        var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
        var padTop = parseFloat(getComputedStyle(e.source).paddingTop) || 0;
        var marks = g.querySelectorAll('.slang-mark');
        for (var i = 0; i < marks.length; i += 1) {
          var line = parseInt(marks[i].getAttribute('data-line'), 10);
          if (line) marks[i].style.top = (padTop + (line - 1) * lh - e.source.scrollTop + lh * 0.22) + 'px';
        }
      }
      var pop = document.getElementById('slang-complete');
      if (pop && !pop.classList.contains('hidden')) placePopup(pop, e.source);
      else closePopup();
    });
    document.addEventListener('mousedown', function (ev) {
      if (state.popup && !state.popup.contains(ev.target)) closePopup();
    });
  }

  /* ---------- 导出 ---------- */
  SF.slang = {
    isHdl: function (path) { return langOf(path) === 'hdl'; },
    schedule: schedule,
    runNow: function (path, text) { clearTimeout(state.timer);return run(path, text); },
    recheck: function () {clearTimeout(state.timer);if(state.path) return run(state.path,els().source.value);},
    clear: clear,
    complete: function () { openSuggest(true); },
    suggest: openSuggest,
    hover: showHoverAt,
    hideHover: hideHover,
    reveal: reveal,
    /* 测试与菜单用：按名字拿定义位置（模块跨文件、信号就地/跨文件兜底） */
    definition: function (name) {
      var info = hoverInfo(name, (els().source || {}).value || '');
      return info && info.def ? info.def : null;
    },
    modules: function () { return Object.keys(moduleIndex()); },
    /* 测试缝：直接喂一份「工程文件」清单，免得起 slang */
    _setFiles: function (list) {
      state.files = (list || []).map(function (f) { return { path: f.path, text: f.text }; });
      state.semantic=null;
      modCache.files=null;
    },
    _hoverHtml: function (name) {
      var info = hoverInfo(name, (els().source || {}).value || '');
      return info ? hoverHtml(info) : '';
    },
    diagnostics: function () { return state.diags.slice(); },
    symbols: function () { return state.symbols.slice(); },
    showProblems: showPanel,
    state: function () {
      return {
        path: state.path, running: state.running, error: state.error,
        diags: state.diags.length, symbols: state.symbols.length,
      };
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
