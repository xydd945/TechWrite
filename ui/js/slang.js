/* SystemVerilog 语言服务：slang 诊断 + 符号补全。
   只对代码视图里的 HDL 文件生效（.sv/.svh/.v/.vh），不碰文档正文与预览。 */
(function () {
  'use strict';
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
    if (!e.gutter) {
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
    var lines = e.source.value.split('\n');
    var offset = 0;
    for (var i = 0; i < line - 1 && i < lines.length; i += 1) offset += lines[i].length + 1;
    offset += Math.max(0, (col || 1) - 1);
    e.source.focus();
    e.source.setSelectionRange(offset, offset);
    var lh = parseFloat(getComputedStyle(e.source).lineHeight) || 20;
    e.source.scrollTop = Math.max(0, (line - 1) * lh - e.source.clientHeight / 2);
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
    if (e.gutter) e.gutter.textContent = '';
    if (e.badge) e.badge.classList.add('hidden');
    hidePanel();
  }

  /* ---------- 检查 ---------- */
  function schedule(path, text) {
    state.path = path || '';
    if (langOf(path) !== 'hdl') {
      state.diags = [];
      state.error = '';
      clearUi();
      return;
    }
    clearTimeout(state.timer);
    state.timer = setTimeout(function () { run(path, text); }, DEBOUNCE_MS);
  }

  function run(path, text) {
    state.path = path || '';
    if (langOf(state.path) !== 'hdl') {
      state.diags = [];
      state.error = '';
      clearUi();
      return;
    }
    var seq = (state.seq += 1);
    state.running = true;
    invoke('slang_lint', { path: path, content: text }).then(function (diags) {
      if (seq !== state.seq) return;
      state.running = false;
      state.error = '';
      state.diags = diags || [];
      render();
      loadSymbols(path, text);
    }, function (err) {
      if (seq !== state.seq) return;
      state.running = false;
      state.diags = [];
      state.error = '无法运行 slang：' + (err && err.message ? err.message : String(err));
      render();
    });
  }

  function loadSymbols(path, text) {
    if (state.symbolsPath === path && state.symbols.length) return;
    invoke('slang_symbols', { path: path, content: text }).then(function (syms) {
      state.symbols = syms || [];
      state.symbolsPath = path;
    }, function () { state.symbols = []; });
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

  /* 光标处处于什么词法状态：0=代码 1=行注释 2=块注释 3=字符串 */
  function codeContext(text, pos) {
    var i = 0;
    var st = 0;
    while (i < pos) {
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
    if (codeContext(el.value, pos) !== 0) return false;
    return /[A-Za-z_$`]/.test(el.value.charAt(pos - 1));
  }

  /* 候选池：AST 符号 > 宏 > 系统函数 > 关键字，同名先到先得 */
  function buildPool() {
    var pool = [];
    var seen = {};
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
    if (!force && !shouldAuto(e.source)) return;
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
    var before = e.source.value.slice(0, w.start);
    var after = e.source.value.slice(w.end);
    e.source.value = before + state.items[idx].name + after;
    var caret = before.length + state.items[idx].name.length;
    e.source.setSelectionRange(caret, caret);
    e.source.dispatchEvent(new Event('input', { bubbles: true }));
    // 插入后别被自己触发的 input 事件又弹一次
    state.suppress = true;
    setTimeout(function () { state.suppress = false; }, 200);
    closePopup();
  }

  function popupVisible() {
    var pop = document.getElementById('slang-complete');
    return !!(pop && !pop.classList.contains('hidden'));
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var e = els();
    if (!e.source) return;
    e.source.addEventListener('keydown', function (ev) {
      if (popupVisible()) {
        if (ev.key === 'ArrowDown') { ev.preventDefault(); moveSel(1); return; }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); moveSel(-1); return; }
        if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); acceptItem(state.sel); return; }
        if (ev.key === 'Escape') { ev.preventDefault(); closePopup(); return; }
        if (ev.key === 'Backspace') { setTimeout(filterSuggest, 0); return; }
      }
      if (ev.key === ' ' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        openSuggest(true);
      }
    }, true);
    e.source.addEventListener('input', function () {
      if (state.suppress) { state.suppress = false; return; }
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
      if (!shouldAuto(e.source)) return;
      // 连打时不要每个字符都重排，停 130ms 再弹
      state.autoTimer = setTimeout(function () { openSuggest(false); }, 100);
    });
    e.source.addEventListener('scroll', function () {
      var g = document.getElementById('slang-marks');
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
    runNow: function (path, text) { clearTimeout(state.timer); run(path, text); },
    clear: function () { state.diags = []; state.error = ''; state.path = ''; clearUi(); },
    complete: function () { openSuggest(true); },
    suggest: openSuggest,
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
