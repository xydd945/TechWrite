/* 统一查找组件（对标 VS Code 的查找面板）。
 *
 * 为什么自建：终端、源码框、渲染区、PDF 四处各自的查找实现五花八门，
 * 而 Ctrl+F 在 WebView 里会被 Chromium 自带的「页面内查找」抢走——那个框
 * 贴在窗口右上角，跟当前编辑面完全脱节，也会漏掉 canvas 里的终端与 iframe 里的 PDF。
 * 这里统一拦下 Ctrl+F，按焦点决定查谁，并把面板钉在**被查区域的右上角**（position:fixed，
 * 用 getBoundingClientRect 定位，避免被 dock 面板的 overflow:hidden 裁掉）。
 *
 * 查找目标（target）契约：
 *   { kind, el, search(query, opts) -> {count,index}|null, next(), prev(), clear(), focus(),
 *     onResults(cb)? }   // onResults 用于终端这种异步结果源的二次刷新
 * opts: { caseSensitive, wholeWord, regex }
 */
window.SF = window.SF || {};

window.SF.find = (function () {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;

  var state = {
    widget: null,
    input: null,
    counter: null,
    target: null,
    opts: { caseSensitive: false, wholeWord: false, regex: false },
    results: { count: 0, index: -1 },
    replaceMode: false,
    replaceInput: null,
    replaceRow: null,
    replaceButtons: [],
    error: null,        // 当前查询的正则错误（字符串）；null = 没问题
    surfaces: []      // [{ el, factory }]，PDF 预览这类外部查看器注册进来
  };

  /* ---------------- 正则构造（终端自身实现匹配，这里只给 textarea/dom 用） ---------------- */

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 编译成全局正则，并把「正则写错」和「没有匹配」分开：error 非空就是写错了。 */
  function compilePattern(query, opts) {
    if (!query) return { re: null, error: null };
    var pattern = opts.regex ? query : escapeRegExp(query);
    if (opts.wholeWord) pattern = '\\b(?:' + pattern + ')\\b';
    try {
      return { re: new RegExp(pattern, opts.caseSensitive ? 'gm' : 'gim'), error: null };
    } catch (err) {
      return { re: null, error: (err && err.message) || '正则无效' };
    }
  }

  /** 旧签名保留：只要正则，不要诊断。 */
  function buildRegExp(query, opts) {
    return compilePattern(query, opts).re;
  }

  /* 替换文本里 $ 的语义：正则模式下 $1 / $& 是分组引用，非正则模式下必须是字面量。 */
  function replacementText(text, opts) {
    return opts && opts.regex ? text : String(text).replace(/\$/g, '$$$$');
  }

  /* 源码与代码共享查找逻辑。正则和大文件在本地 Worker 运行。 */
  function textareaTarget(el,readonly=null) {
    const content=()=>readonly?readonly.text():el.value;
    var core=window.SF.textQuery;
    var hits=null, snapshot=null, pattern=null, binding;
    var listener, worker, remote, busy=false, revision=0;
    var watching=false, committing=false, refresh=0, queuedSteps=0;

    function stateOfHits() {
      if (busy) return {count:0,index:-1,pending:true};
      return {count:hits?.count || 0,index:hits?.index ?? -1};
    }
    function terminate() {
      ++revision;
      if (worker) worker.terminate();
      worker=null; remote=undefined; busy=false;
    }
    function inputChanged(e) {
      if (committing || (el.editor && e.target!==el)) return;
      // CodeMirror emits the update from a transaction. Reveal only after
      // that transaction finishes, and supersede any earlier result first.
      if (busy) terminate();
      clearTimeout(refresh);
      refresh=setTimeout(function () {
        if (pattern && listener) listener(execute(null,true));
      },60);
    }
    function clear() {
      clearTimeout(refresh);
      terminate();
      if (watching) el.removeEventListener('input',inputChanged);
      watching=false;
      snapshot=hits=pattern=null;
      window.SF.overview?.search(el,null);
      queuedSteps=0;
      el.editor?.clearMatch?.();
    }
    function commit(value,caret) {
      committing=true;
      try {
        el.value=value;
        el.setSelectionRange(caret,caret);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
      } finally { committing=false; }
    }
    function reveal(index) {
      const match=hits && core.range(hits,index);
      if (!match || content()!==snapshot) return;
      const [start,end]=match;
      if(readonly){readonly.reveal(start,end);return}
      const inWidget=state.widget?.contains(document.activeElement);
      if (el.editor) {
        if (inWidget && el.editor.showMatch) el.editor.showMatch(start,end);
        else el.editor.reveal(start,end);
        return;
      }
      if (!inWidget) el.focus({preventScroll:true});
      el.setSelectionRange(start,end);
      const line=snapshot.slice(0,start).split('\n').length-1;
      const height=parseFloat(getComputedStyle(el).lineHeight)||18;
      el.scrollTop=Math.max(0,(line-el.clientHeight/height/2)*height);
    }
    function accept(result,edit,passive) {
      busy=false;
      if (result.error) {hits=null;return {count:0,index:-1,error:result.error};}
      if (listener && (binding!==el.editor?.binding || (edit && (!el.isConnected || el.closest('[inert]'))))) {
        terminate();
        return {count:0,index:-1,error:'编辑区已切换'};
      }
      if (content()!==snapshot) {
        if (edit) remote=undefined;
        if (edit) toast('文档已更改，已取消本次替换');
        return execute(null,true);
      }
      if (edit) {
        commit(result.value,result.caret);
        snapshot=content();
        if (worker) remote=result.value;
        if (snapshot!==result.value && pattern) return execute();
      }
      hits={count:result.count,index:result.index,pages:result.pages};
      window.SF.overview?.search(el,hits,core.range);
      if (hits.count) {
        hits.index=((hits.index+queuedSteps)%hits.count+hits.count)%hits.count;
        // Source edits refresh the count only. A delayed query must never
        // move a user's caret after focus has returned to the editor.
        if (!passive || queuedSteps) reveal(hits.index);
      } else el.editor?.clearMatch?.();
      const meta=stateOfHits();
      if (edit) meta.replaced=result.replaced;
      return meta;
    }
    function execute(edit,passive=false) {
      clearTimeout(refresh);
      if (busy) terminate();
      snapshot=content() || '';
      binding=el.editor?.binding;
      const inBar=state.widget?.contains(document.activeElement);
      el.editor?.clearMatch?.();
      queuedSteps=0;
      hits=null;
      window.SF.overview?.search(el,null);
      const job={source:pattern.re.source,flags:pattern.re.flags,edit};
      if (passive) job.startAt=el.selectionStart||0;
      if (listener && window.Worker && (pattern.regex || snapshot.length>=128*1024)) {
        const ticket=++revision;
        function fail() {
          if (ticket!==revision) return;
          terminate();
          el.editor?.clearMatch?.();
          listener({count:0,index:-1,error:'检索中断，请重试'});
        }
        try {
          if (!worker) worker=new Worker(new URL('js/text-query.js',document.baseURI),{name:'DigWriter find'});
          const lane=worker;
          busy=true;
          lane.onmessage=function (e) {
            if (ticket!==revision || lane!==worker || !busy) return;
            const leftBar=inBar && !state.widget?.contains(document.activeElement);
            const info=accept(e.data,edit,passive || leftBar);
            listener(info);
            if (edit?.all && info.replaced) toast('已替换 '+info.replaced+' 处');
          };
          lane.onerror=function (e) {e.preventDefault();fail();};
          lane.onmessageerror=fail;
          lane.postMessage({job,value:remote===snapshot ? undefined : snapshot});
          remote=snapshot;
          return stateOfHits();
        } catch (e) {
          terminate();
          if (pattern.regex) return {count:0,index:-1,error:'正则检索不可用'};
        }
      }
      return accept(core.execute(snapshot,job),edit,passive);
    }
    function stepMatch(delta) {
      if (busy) queuedSteps+=delta;
      else if (pattern && snapshot!==content()) return execute();
      else if (hits?.count) {
        hits.index=(hits.index+delta+hits.count)%hits.count;
        reveal(hits.index);
      }
      return stateOfHits();
    }
    function replace(text,all) {
      if(readonly)return {...stateOfHits(),replaced:0};
      if (busy) return stateOfHits();
      if (!hits?.count) return {...stateOfHits(),replaced:0};
      if (snapshot!==content() || binding!==el.editor?.binding) {
        toast('文档已更改，请核对匹配后再替换');
        return execute();
      }
      const [from,to]=core.range(hits,hits.index);
      return execute({all,from,to,count:hits.count,caret:el.selectionStart||0,
        replacement:replacementText(text,pattern)});
    }
    return {
      kind:readonly?.kind||'textarea',el:el,canReplace:!readonly,
      onResults(fn){listener=fn;},
      search(query,opts={}) {
        const re=buildRegExp(query,opts);
        if (!re) {clear();return stateOfHits();}
        pattern={re,regex:opts.regex};
        if (!readonly && listener && !watching) {
          watching=true;
          el.addEventListener('input',inputChanged);
        }
        return execute();
      },
      next:()=>stepMatch(1),prev:()=>stepMatch(-1),reveal,clear,
      focus:()=>el.focus({preventScroll:true}),
      replaceOne:text=>replace(text,false),replaceAll:text=>replace(text,true)
    };
  }


  /* ---------------- 目标适配器：contenteditable（渲染区） ----------------
   * 用 CSS Custom Highlight API 上色，不改 DOM：contenteditable 一旦被包 <mark>
   * 就会污染源码与光标位置，撤销栈也会乱。
   */

  function domTarget(el) {
    const document=el.ownerDocument,win=document.defaultView,CSS=win.CSS,Highlight=win.Highlight,NodeFilter=win.NodeFilter;
    var ranges = [];
    var index = -1;

    /* 块级元素之间补 \n：文本节点直接拼接会把 <p>foo</p><p>bar</p> 变成 "foobar"，
       于是 foo\nbar 搜不到、oob 反而误命中。 */
    var BLOCK_TAGS = {
      P: 1, LI: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, PRE: 1,
      BLOCKQUOTE: 1, TD: 1, TH: 1, TR: 1, DIV: 1, DT: 1, DD: 1,
      FIGCAPTION: 1, TABLE: 1, UL: 1, OL: 1, SECTION: 1, ARTICLE: 1
    };

    function blockOf(node) {
      var parent = node.parentElement;
      while (parent && parent !== el) {
        if (BLOCK_TAGS[parent.tagName]) return parent;
        parent = parent.parentElement;
      }
      return el;
    }

    function collect() {
      // Slot summaries are needed only for an active Find, so large
      // hardware documents need no hidden duplicate text layer.
      var walker = el.querySelector('.regmap-slot') ?
        document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            if(node.nodeType===3||node.classList.contains('regmap-slot')) return NodeFilter.FILTER_ACCEPT;
            if(node.parentElement?.classList.contains('regmap-slot')) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_SKIP;
          }
        }) : document.createTreeWalker(el,NodeFilter.SHOW_TEXT,null);
      var map = [];        // [{ node, start, end }] 字符区间
      var text = '';
      var lastBlock = null;
      var node;
      while ((node = walker.nextNode())) {
        var value = node.nodeType===1?SF.regmap.slotText(node):node.nodeValue||'';
        if (!value) continue;
        var block = node.nodeType===1?node:blockOf(node);
        if (lastBlock && block !== lastBlock) text += '\n';
        lastBlock = block;
        map.push({ node: node, start: text.length, end: text.length + value.length });
        text += value;
      }
      return { text: text, map: map };
    }

    function offsetToPoint(map, offset) {
      var lo=0,hi=map.length;
      while(lo<hi) {
        var middle=(lo+hi)>>>1;
        if(map[middle].end<offset) lo=middle+1;else hi=middle;
      }
      if(lo<map.length) return {node:map[lo].node,offset:Math.max(0,offset-map[lo].start)};
      var last = map[map.length - 1];
      return last ? { node: last.node, offset: last.end - last.start } : null;
    }

    function paint() {
      if (!CSS?.highlights || typeof Highlight !== 'function') return;
      var all = [];
      var current;
      ranges.forEach(function (range,i) {
        var start = offsetToPoint(range.map, range.start);
        var end = offsetToPoint(range.map, range.end);
        if (!start || !end || start.node.nodeType===1 || end.node.nodeType===1) return;
        try {
          var domRange = document.createRange();
          domRange.setStart(start.node, start.offset);
          domRange.setEnd(end.node, end.offset);
          if(i===index) current=domRange;
          all.push(domRange);
        } catch (err) { /* ignore */ }
      });
      CSS.highlights.set('sf-find', new Highlight(...all));
      if (current) CSS.highlights.set('sf-find-current', new Highlight(current));
      else CSS.highlights.delete('sf-find-current');
    }

    var target = {
      kind: 'dom',
      el: el,
      search: function (query, opts) {
        ranges = [];
        index = -1;
        var re = buildRegExp(query, opts);
        var capped = false;
        if (re) {
          var snapshot = collect();
          var match;
          var budget = Date.now() + 200;
          while ((match = re.exec(snapshot.text)) !== null) {
            if (match[0] === '') re.lastIndex += 1;
            ranges.push({ start: match.index, end: match.index + match[0].length, map: snapshot.map });
            if (ranges.length > 5000) { capped = true; break; }
            if ((ranges.length & 63) === 0 && Date.now() > budget) { capped = true; break; }
          }
        }
        window.SF.overview?.search(el,ranges.map(r=>offsetToPoint(r.map,r.start)?.node).filter(Boolean));
        if (ranges.length) index = 0;
        paint();
        target.reveal(index);
        return { count: ranges.length, index: index, capped: capped };
      },
      next: function () {
        if (!ranges.length) return { count: 0, index: -1 };
        index = (index + 1) % ranges.length;
        paint();
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      prev: function () {
        if (!ranges.length) return { count: 0, index: -1 };
        index = (index - 1 + ranges.length) % ranges.length;
        paint();
        target.reveal(index);
        return { count: ranges.length, index: index };
      },
      reveal: function (i) {
        var range = ranges[i];
        if (!range) return;
        var point = offsetToPoint(range.map, range.start);
        if (!point) return;
        var box = point.node.nodeType===1?point.node:point.node.parentElement;
        var slot=box?.closest('.regmap-slot');
        el.querySelector('.regmap-find-active')?.classList.remove('regmap-find-active');
        if(slot) {
          SF.regmap?.revealSlot?.(slot);
          slot.classList.add('regmap-find-active');
          box=slot;
        }
        if (box && box.scrollIntoView) box.scrollIntoView({ block:'center',behavior:slot?'instant':SF.motion?.behavior?.()||'auto' });
      },
      clear: function () {
        window.SF.overview?.search(el,null);
        ranges = [];
        index = -1;
        el.querySelector('.regmap-find-active')?.classList.remove('regmap-find-active');
        if (window.CSS && CSS.highlights) {
          CSS.highlights.delete('sf-find');
          CSS.highlights.delete('sf-find-current');
        }
      },
      focus: function () { try { el.focus(); } catch (err) {} },
      inSelection: function () { return false; }
    };
    return target;
  }

  /* ---------------- 面板 ---------------- */

  /* ---------------- 划词种子 ---------------- */

  var SEED_MAX = 120;

  /** 选中文字归一：折行成空格、去首尾成对引号、截断到 120 字符。 */
  function normalizeSeed(text) {
    if (!text) return '';
    var out = String(text).replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (out.length > SEED_MAX) out = out.slice(0, SEED_MAX);
    out = out.replace(/^["'“”‘’「」『』]+/, '')
             .replace(/["'“”‘’「」『』]+$/, '');
    return out.trim();
  }

  /** 当前选区能不能变成查询词：目标自己的 selection() → 页面选区 → 输入框选区。 */
  function selectionSeed(target) {
    var raw = '';
    if (target && typeof target.selection === 'function') {
      try { raw = target.selection() || ''; } catch (err) { raw = ''; }
    }
    if (!raw && window.getSelection) {
      try {
        var sel = window.getSelection();
        if (sel && sel.rangeCount && !sel.isCollapsed) {
          var node = sel.anchorNode;
          if (!target || !target.el || !node || target.el.contains(node)) raw = sel.toString();
        }
      } catch (err) { raw = ''; }
    }
    if (!raw) {
      var active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
        try { raw = active.value.slice(active.selectionStart, active.selectionEnd); } catch (err) { raw = ''; }
      }
    }
    return normalizeSeed(raw);
  }

  /** 用新词覆盖输入框并重算；返回是否真的换了。 */
  function applySeed(seed) {
    var text = normalizeSeed(seed);
    if (!text || !state.input) return false;
    state.input.value = text;
    state.input.classList.remove('invalid');
    run(true);
    return true;
  }

  function build() {
    if (state.widget && state.widget.parentNode) return state.widget;
    var bar = document.createElement('div');
    bar.className = 'find-widget hidden';
    bar.setAttribute('role', 'search');
    bar.setAttribute('aria-label','在此面板查找');
    bar.innerHTML = [
      '<div class="find-row find-primary">',
      '<button type="button" class="find-expand" title="切换替换（Ctrl+H）" aria-label="切换替换" aria-expanded="false">▸</button>',
      '<div class="find-field"><svg class="find-icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.3" cy="8.3" r="5.5"/><path d="m12.6 12.6 4.2 4.2"/></svg>',
      '<input type="text" class="find-input" spellcheck="false" autocomplete="off" placeholder="在此面板查找" aria-label="查找">',
      '<span class="find-count" aria-live="polite"></span></div>',
      '<div class="find-modes" role="group" aria-label="匹配方式">',
      '<button type="button" class="find-toggle" data-opt="caseSensitive" aria-label="区分大小写" title="区分大小写（Alt+C）">Aa</button>',
      '<button type="button" class="find-toggle" data-opt="wholeWord" aria-label="全字匹配" title="全字匹配（Alt+W）">ab</button>',
      '<button type="button" class="find-toggle" data-opt="regex" aria-label="使用正则" title="使用正则（Alt+R）">.*</button></div>',
      '<div class="find-steps" role="group" aria-label="前后匹配">',
      '<button type="button" class="find-step" data-step="-1" aria-label="上一个匹配" title="上一个匹配（Shift+Enter）"><svg viewBox="0 0 20 20"><path d="M10 17V3m-6 6 6-6 6 6"/></svg></button>',
      '<button type="button" class="find-step" data-step="1" aria-label="下一个匹配" title="下一个匹配（Enter）"><svg viewBox="0 0 20 20"><path d="M10 3v14m-6-6 6 6 6-6"/></svg></button></div>',
      '<button type="button" class="find-close" title="关闭（Esc）" aria-label="关闭查找"><svg viewBox="0 0 20 20"><path d="m4 4 12 12M16 4 4 16"/></svg></button>',
      '</div>',
      '<div class="find-row find-replace-row hidden">',
      '<input type="text" class="find-replace" spellcheck="false" placeholder="替换为…" aria-label="替换">',
      '<button type="button" class="find-replace-one" title="替换当前匹配（Enter）">替换</button>',
      '<button type="button" class="find-replace-all" title="全部替换（Ctrl+Alt+Enter）">全部替换</button>',
      '</div>'
    ].join('');
    bar.addEventListener('mousedown', function (event) {
      // 输入框要能拿焦点才能输入；其余按钮按下不抢焦点，避免编辑区光标丢失
      if (event.target !== state.input && event.target !== state.replaceInput) event.preventDefault();
    });
    bar.addEventListener('click', function (event) {
      var button = event.target.closest('button');
      if (!button) return;
      event.preventDefault();
      if (button.classList.contains('find-close')) { close(); return; }
      if (button.classList.contains('find-expand')) { setReplaceMode(!state.replaceMode); return; }
      if (button.classList.contains('find-replace-one')) { doReplace(false); return; }
      if (button.classList.contains('find-replace-all')) { doReplace(true); return; }
      if (button.hasAttribute('data-opt')) {
        var opt = button.getAttribute('data-opt');
        state.opts[opt] = !state.opts[opt];
        button.classList.toggle('active', state.opts[opt]);
        button.setAttribute('aria-pressed',String(state.opts[opt]));
        run(true);
        return;
      }
      var delta = parseInt(button.getAttribute('data-step'), 10);
      step(delta);
      state.input.focus();
    });
    state.input = bar.querySelector('.find-input');
    state.counter = bar.querySelector('.find-count');
    state.replaceInput = bar.querySelector('.find-replace');
    state.replaceRow = bar.querySelector('.find-replace-row');
    state.replaceButtons = [bar.querySelector('.find-replace-one'), bar.querySelector('.find-replace-all')];
    state.input.addEventListener('input', function () { run(true); });
    state.replaceInput.addEventListener('input', function () { updateReplaceButtons(); });
    state.replaceInput.addEventListener('keydown', function (event) {
      if(event.isComposing)return;
      if (event.key === 'Enter' && !event.altKey && !event.ctrlKey) {
        event.preventDefault();
        doReplace(false);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    });
    state.input.addEventListener('keydown', function (event) {
      if(event.isComposing)return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.ctrlKey && event.altKey) doReplace(true);
        else step(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.altKey && (event.key === 'c' || event.key === 'C')) {
        event.preventDefault(); flip('caseSensitive');
      } else if (event.altKey && (event.key === 'w' || event.key === 'W')) {
        event.preventDefault(); flip('wholeWord');
      } else if (event.altKey && (event.key === 'r' || event.key === 'R')) {
        event.preventDefault(); flip('regex');
      }
    });
    document.body.appendChild(bar);
    state.widget = bar;
    return bar;
  }

  function flip(opt) {
    var button = state.widget.querySelector('[data-opt="' + opt + '"]');
    state.opts[opt] = !state.opts[opt];
    if (button) {button.classList.toggle('active', state.opts[opt]);button.setAttribute('aria-pressed',String(state.opts[opt]))}
    run(true);
  }

  /* ---------------- 替换（VS Code：单次 / 全部，只对可写目标开放） ---------------- */

  function setReplaceMode(on) {
    state.replaceMode = !!on;
    if (!state.widget) return;
    var expand = state.widget.querySelector('.find-expand');
    var usable = !!(state.target && state.target.canReplace);
    state.replaceRow.classList.toggle('hidden', !(state.replaceMode && usable));
    if (expand) {
      expand.textContent = (state.replaceMode && usable) ? '▾' : '▸';
      expand.classList.toggle('active', state.replaceMode && usable);
      expand.disabled = !usable;expand.hidden=!usable;
      expand.setAttribute('aria-expanded',String(state.replaceMode&&usable));
    }
    updateReplaceButtons();
    place();
  }

  function updateReplaceButtons() {
    var usable = !!(state.target && state.target.canReplace);
    var hasMatch = usable && state.results.count > 0 && !!state.input.value;
    state.replaceButtons.forEach(function (button) { if (button) button.disabled = !hasMatch; });
  }

  function toast(text) {
    if (window.SF && typeof SF.toast === 'function') { try { SF.toast(text); return; } catch (err) { /* ignore */ } }
  }

  function doReplace(all) {
    var target = state.target;
    if (!target || !target.canReplace) {
      toast('这一区域只读，请在源码或代码编辑器中替换');
      return;
    }
    var text = state.replaceInput ? state.replaceInput.value : '';
    var result = all ? target.replaceAll(text) : target.replaceOne(text);
    if (result && typeof result === 'object') paintResult(result);
    updateReplaceButtons();
    if (all && result?.replaced!==undefined) toast(result.replaced ? ('已替换 ' + result.replaced + ' 处') : '没有可替换的匹配');
    if (state.replaceInput) state.replaceInput.focus();
  }

  function step(direction) {
    var target = state.target;
    if (!target) return;
    var result = direction < 0 ? target.prev() : target.next();
    if (result) paintResult(result);
  }

  function paintValidity() {
    if (!state.input) return;
    var bad = !!state.error;
    state.input.classList.toggle('invalid', bad);state.input.setAttribute('aria-invalid',String(bad));
    if (bad) state.input.title = '正则无效：' + state.error;
    else state.input.removeAttribute('title');
  }

  function paintResult(result) {
    state.results = result || { count: 0, index: -1 };
    var counter = state.counter;
    if (!counter) return;
    if (!state.input.value) {
      counter.textContent = '';
      counter.classList.remove('empty');
    } else if (state.error) {
      counter.textContent = '正则无效';
      counter.classList.add('empty');
    } else if (state.results.error && !state.results.count) {
      counter.textContent = state.results.error;
      counter.classList.add('empty');
    } else if (state.results.pending && !state.results.count) {
      counter.textContent = state.results.total ? '检索 '+(state.results.scanned || 0)+'/'+state.results.total+' 页' : '检索中…';
      counter.classList.remove('empty');
    } else if (!state.results.count) {
      counter.textContent = '无结果';
      counter.classList.add('empty');
    } else {
      counter.textContent = (state.results.index + 1) + '/' + state.results.count +
        (state.results.capped ? '+' : '') + (state.results.pending ? ' · '+state.results.scanned+'/'+state.results.total+' 页' : '') +
        (state.results.error ? ' · '+state.results.error : '');
      counter.classList.remove('empty');
    }
    counter.title=counter.textContent;
    updateReplaceButtons();
  }

  function run(fromStart) {
    var target = state.target;
    if (!target) return;
    var query = state.input.value;
    var compiled = query ? compilePattern(query, state.opts) : { re: null, error: null };
    state.error = compiled.error;
    paintValidity();
    if (!query) {
      target.clear();
      paintResult({ count: 0, index: -1 });
      return;
    }
    if (compiled.error) {          // 写错正则时不再谎报「无结果」
      target.clear();
      paintResult({ count: 0, index: -1 });
      return;
    }
    var result = target.search(query, state.opts);
    if (result) paintResult(result);           // 同步源（textarea/dom/pdf）
    /* 异步源（终端 addon-search）在结果的微任务里回调 */
  }

  // Position relative to a stable, visible viewport rather than a scrolled
  // paragraph, a single PDF page or the top-right corner of the main window.
  let watched=null,resize=null,move=null,placement=0,hadSize=false;
  function anchorFor(target){
    const el=target.el;
    if(target.viewport?.isConnected)return target.viewport;
    const pane=el.closest?.('.terminal-instance,.desk-reference,#preview-pane,#source-pane,#code-pane,.viewer-pdf-layer,#workspace,.orb-dialog,.dock-pane-body,.dock-pane,dialog[open]');
    return pane||el;
  }
  function stopWatching(){
    resize?.disconnect();move?.disconnect();
    if(placement)window.cancelAnimationFrame?.(placement);
    placement=0;resize=move=watched=null;hadSize=false;
  }
  function watch(host){
    if(watched===host)return;
    stopWatching();watched=host;
    const win=host.ownerDocument.defaultView;
    if(win.ResizeObserver){
      resize=new win.ResizeObserver(onViewportChange);resize.observe(host);
    }
    if(win.MutationObserver){
      move=new win.MutationObserver(onViewportChange);
      // A floating group can move without changing size. Observe just the
      // active ancestor chain, never the contents of a large document.
      for(let node=host;node&&node!==host.ownerDocument.body;node=node.parentElement){
        move.observe(node,{attributes:true,attributeFilter:['style','class','hidden']});
      }
    }
  }
  function align(widget,doc,win,rect,valid,maxWidth){
    const toolbar=doc.querySelector('#tabbar');
    const header=toolbar?.getBoundingClientRect()?.bottom||
      (doc===globalThis.document?(parseFloat(win.getComputedStyle(doc.documentElement).getPropertyValue('--chrome-h'))||40):0);
    const l=valid?Math.max(0,rect.left):0;
    const r=valid?Math.min(win.innerWidth,rect.right):win.innerWidth;
    const t=Math.max(header,valid?rect.top:0);
    const b=valid?Math.min(win.innerHeight,rect.bottom):win.innerHeight;
    const gap=r-l<380?6:10;
    const width=Math.max(0,Math.min(maxWidth,r-l-2*gap));
    const position={
      left:Math.round(Math.max(l+gap,r-width-gap))+'px',
      top:Math.round(Math.max(0,Math.min(t+gap,win.innerHeight-44)))+'px',
      width:Math.floor(width)+'px',
      maxHeight:Math.max(42,Math.floor(Math.min(maxWidth>568?win.innerHeight*.77:win.innerHeight,b-t-2*gap)))+'px'
    };
    for(const [k,v] of Object.entries(position))if(widget.style[k]!==v)widget.style[k]=v;
  }
  function pinWorkspace(widget){
    const last=lastRegion?.isConnected&&lastRegion.getClientRects().length?lastRegion:null;
    const current=regionFor(document.activeElement)||last;
    const host=current||document.getElementById('workspace')||document.body;
    const doc=host.ownerDocument,win=doc.defaultView;
    if(widget.ownerDocument!==doc)doc.body.appendChild(widget);
    let frame=0;
    const position=()=>{
      frame=0;const rect=host.getBoundingClientRect();
      align(widget,doc,win,rect,rect.width>0&&rect.height>0,780);
    };
    const schedule=()=>{if(!frame)frame=win.requestAnimationFrame(position)};
    const watchSize=win.ResizeObserver&&new win.ResizeObserver(schedule);
    const watchMove=win.MutationObserver&&new win.MutationObserver(schedule);
    watchSize?.observe(host);
    for(let el=host;el&&el!==doc.body;el=el.parentNode)
      watchMove?.observe(el,{attributes:true,attributeFilter:['style','class']});
    win.addEventListener('resize',schedule);
    position();
    return ()=>{
      watchSize?.disconnect();watchMove?.disconnect();win.removeEventListener('resize',schedule);
      if(frame)win.cancelAnimationFrame(frame);
    };
  }
  function place(){
    placement=0;
    const widget=state.widget,target=state.target;
    if(!widget||widget.classList.contains('hidden')||!target?.el)return;
    if(!target.el.isConnected){close({silent:true});return}
    const host=anchorFor(target),doc=host.ownerDocument,win=doc.defaultView;
    if(!win||win.closed){close({silent:true});return}
    if(widget.ownerDocument!==doc)doc.body.appendChild(widget);
    watch(host);
    const rect=host.getBoundingClientRect();
    const valid=rect.width>0&&rect.height>0;
    if(!valid&&hadSize){close({silent:true});return}
    hadSize=valid;
    align(widget,doc,win,rect,valid,568);
    const context=host.matches('.terminal-instance')?'终端':host.id==='source-pane'?'Markdown 源码':
      host.id==='preview-pane'?'Markdown 预览':host.id==='code-pane'?'源码':host.matches('.desk-reference')?'对照文档':
      host.matches('.orb-dialog')?'AI 对话':target.kind==='pdf'?'PDF':target.kind==='log'?'输出日志':
      host.closest('#files-panel')?'文件':host.id==='workspace'?'当前文档':'当前面板';
    const hint='在'+context+'中查找';
    if(state.input.placeholder!==hint){
      state.input.placeholder=hint;widget.setAttribute('aria-label',hint);
    }
  }
  function onViewportChange(e){
    if(!isOpen()||placement)return;
    if(e?.type==='scroll'&&e.target?.nodeType&&watched?.contains(e.target))return;
    if(window.requestAnimationFrame)placement=window.requestAnimationFrame(place);
    else place();
  }
  const listen=window.SF.surfaces?.onWindow||window.addEventListener.bind(window);
  listen('resize',onViewportChange,true);
  listen('scroll',onViewportChange,true);
  for(const event of ['sf:dock-panel-shown','sf:panels-changed','sf:desk-changed','sf:layout-settled'])
    document.addEventListener(event,onViewportChange);
  /* 关闭的兜底：Esc 在任何焦点下都生效（原先只挂在两个输入框上，
     焦点回到编辑区后按 Esc 关不掉面板，这是「取消不了」的主要来源）。 */
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !isOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }, true);

  /* 目标被换掉/移除时自动关闭：切文档、切视图、关面板都会走到这里 */
  document.addEventListener('sf-find-recheck', function () { onViewportChange(); });

  /* 焦点在哪个窗，搜索就作用哪个窗（用户口径）：面板开着时，点到另一面就换目标，
     查询词与选项保留，只重算高亮/计数；不抢焦点，用户点哪儿焦点留在哪儿。 */
  document.addEventListener('focusin', function (event) {
    if (!isOpen()) return;
    var node = event.target;
    if (state.widget && state.widget.contains(node)) return;
    var next = targetForNode(node);
    if (!next || !next.el) return;
    if (state.target && next.el === state.target.el) return;
    retarget(next);
  }, true);

  function open(target, seed) {
    if (!target) return;
    if (state.target && state.target !== target) state.target.clear();   // 换面时清掉上一面的高亮
    state.target = target;
    var widget = build();
    widget.querySelectorAll('[data-opt]').forEach(function (button) {
      button.classList.toggle('active', !!state.opts[button.getAttribute('data-opt')]);
      button.setAttribute('aria-pressed',String(button.classList.contains('active')));
    });
    widget.classList.remove('hidden');
    if (seed !== undefined && seed !== null) state.input.value = normalizeSeed(seed) || state.input.value;
    if (!target.canReplace) { state.replaceMode = false; }
    setReplaceMode(state.replaceMode);
    if (state.replaceRow && !state.replaceRow.classList.contains('hidden')) state.replaceInput.value = '';
    place();
    /* 首次打开时面板宽度/窗口尺寸可能还没定，下一帧再钉一次（dock 拖动同理） */
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);
    state.input.focus();
    state.input.select();
    if (target.onResults) target.onResults(function (result) { if (state.target===target) paintResult(result); });
    /* pdf.js 查看器用 onResultsChanged（文本还没提取完时先返回 0，再补发一次） */
    else if (target.onResultsChanged !== undefined) {
      target.onResultsChanged = function (result) { if (state.target === target) paintResult(result); };
    }
    run(true);
  }

  /** 面板已开着时换目标（焦点跟随）：保留查询词/选项，只重挂结果回调并重算。 */
  function retarget(target) {
    if (!target || !target.el) return;
    var prev = state.target;
    if (prev && prev.clear) { try { prev.clear(); } catch (err) { /* ignore */ } }
    state.target = target;
    if (target.clear) { try { target.clear(); } catch (err) { /* ignore */ } }
    /* 新目标不可替换就把替换行收起，但记住用户的替换意图（切回可写面再展开） */
    setReplaceMode(!!state.replaceMode && !!target.canReplace);
    if (target.onResults) target.onResults(function (result) { if (state.target===target) paintResult(result); });
    else if (target.onResultsChanged !== undefined) {
      target.onResultsChanged = function (result) { if (state.target === target) paintResult(result); };
    }
    run(true);
    place();
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);
  }

  function close(opts) {
    opts = opts || {};
    var target = state.target;
    if (target) {
      try { target.clear(); } catch (err) { /* ignore */ }
    }
    stopWatching();
    state.target = null;
    state.replaceMode = false;
    if (state.widget) {
      state.widget.classList.add('hidden');
      if (state.replaceRow) state.replaceRow.classList.add('hidden');
    }
    if (state.replaceInput) state.replaceInput.value = '';
    if (!opts.silent && target && target.focus && document.activeElement !== target.el) target.focus();
  }

  function isOpen() {
    return !!(state.widget && !state.widget.classList.contains('hidden'));
  }

  /* ---------------- 外部查看器注册（PDF） ---------------- */

  function registerSurface(el, factory) {
    if (!el) return;
    var item = {el:el,factory:factory};
    state.surfaces.push(item);
    return function unregister() {
      if(state.target?.el===el)close({silent:true});
      var index = state.surfaces.indexOf(item);
      if (index >= 0) state.surfaces.splice(index,1);
    };
  }

  function surfaceFor(node) {
    var editor = node && node.closest && node.closest('#source.source-host,#code-source.source-host');
    if (editor) return textareaTarget(editor);
    for (var i = 0; i < state.surfaces.length; i += 1) {
      var surface = state.surfaces[i];
      if (surface.el && surface.el.isConnected && surface.el.contains(node)) return surface.factory();
    }
    return null;
  }

  /* ---------------- Ctrl+F 路由 ---------------- */

  /** 只按节点解析目标：不做「哪个可见就用哪个」的兜底，用于焦点跟随。 */
  function targetForNode(node) {
    if (!node || node === document || node === document.body) return null;
    var surface = surfaceFor(node);
    if (surface) return surface;
    var terminalHost = node.closest ? node.closest('.terminal-instance') : null;
    if (terminalHost && window.SF.terminal && window.SF.terminal.findTargetFor) {
      var term = window.SF.terminal.findTargetFor(terminalHost);
      if (term) return term;
    }
    /* 只认编辑器本体，避免点侧栏筛选框这种输入框也把搜索目标换走 */
    if (node.tagName === 'TEXTAREA' && (node.id === 'source' || node.id === 'code-source' || node.dataset.findable === '1')) {
      return textareaTarget(node);
    }
    var editor = node.closest ? node.closest('#doc,#preview,#agent-log') : null;
    if (editor) return domTarget(editor);
    return null;
  }

  let lastRegion=null;
  function regionFor(node){
    return node?.closest?.('.terminal-instance,.desk-reference,#preview-pane,#source-pane,#code-pane,.viewer-pdf-layer,#workspace,.orb-dialog,.dock-pane-body,[data-panel-id]');
  }
  function rememberRegion(event){
    const node=event.target;
    if(!node?.closest||node.closest('.find-widget,.dw-menu,.mb-pop,#menubar,.ctx-menu,dialog[open]'))return;
    const region=regionFor(node);
    if(!region)return;
    lastRegion=region;
    if(event.type==='pointerdown'&&isOpen()&&!node.closest('input,textarea,button,select,.map-grip')&&
        !state.target?.el?.contains(node)){
      const next=targetForNode(node);
      if(next&&next.el!==state.target?.el)retarget(next);
    }
  }
  document.addEventListener('pointerdown',rememberRegion,true);
  document.addEventListener('focusin',rememberRegion,true);

  function targetInRegion(region){
    if(!region?.isConnected||!region.getClientRects().length)return null;
    const target=targetForNode(region);
    if(target)return target;
    for(const surface of state.surfaces)
      if(region.contains(surface.el)&&surface.el.isConnected&&surface.el.getClientRects().length)return surface.factory();
    const terminal=region.querySelector('.terminal-instance.active');
    if(terminal&&SF.terminal?.findTargetFor)return SF.terminal.findTargetFor(terminal);
    for(const id of ['code-source','source','doc','preview','agent-log']){
      const el=region.querySelector('#'+id);
      if(el?.getClientRects().length)return id==='source'||id==='code-source'?textareaTarget(el):domTarget(el);
    }
    const body=region.querySelector('.dock-pane-body')||region;
    if(body.closest('.dock-host-editor')||body.querySelector('canvas,iframe,.lab-virtual'))return null;
    return domTarget(body);
  }

  function activeTarget() {
    const active=document.activeElement;
    if (state.widget?.contains(active)) return state.target;
    const direct=targetForNode(active);
    if(direct)return direct;
    const region=regionFor(active)||lastRegion;
    const target=targetInRegion(region);
    if(target)return target;
    if(active?.tagName==='TEXTAREA'||active?.tagName==='INPUT'&&(!active.type||active.type==='text'))return textareaTarget(active);
    const id=window.SF.dock?.currentPanel?.();
    if(id){
      const pane=Array.from(document.querySelectorAll('.dock-pane[data-panel-id]')).find(e=>e.dataset.panelId===id&&e.getClientRects().length);
      const inner=targetInRegion(pane);
      if(inner)return inner;
    }
    // 焦点不在输入控件上时：优先当前可见的 PDF，其次渲染区，再次源码框
    for (var i = 0; i < state.surfaces.length; i += 1) {
      var surface = state.surfaces[i];
      if (surface.el && surface.el.isConnected && surface.el.getClientRects().length) {
        return surface.factory();
      }
    }
    var code = document.getElementById('code-source');
    if (code && code.offsetParent) return textareaTarget(code);
    var doc = document.getElementById('doc');
    if (doc && doc.offsetParent) return domTarget(doc);
    var source = document.getElementById('source');
    if (source && source.offsetParent) return textareaTarget(source);
    return null;
  }

  /* 终端里的 Ctrl+F 是 shell 自己的（readline 的 forward-char，光标右移一个字符），
     必须原样透传；本监听挂在 capture 阶段，不短路就会先把文档查找面板顶出来。
     终端自身的查找改用 Ctrl+Shift+F，由 terminal.js 的 key handler 接。 */
  function isTerminalNode(node) {
    var probe = node;
    if (!probe || probe === document || probe === document.body || probe === window) {
      probe = document.activeElement;
    }
    return !!(probe && probe.closest && probe.closest('.terminal-instance'));
  }

  document.addEventListener('keydown', function (event) {
    var mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey && !event.altKey && (event.key === 'f' || event.key === 'F')) {
      if (isTerminalNode(event.target)) return;
      if (!window.SF || !SF.workspaceSearch) return;
      event.preventDefault();
      event.stopPropagation();
      if (isOpen()) close();
      SF.workspaceSearch.open();
      return;
    }
    if (mod && !event.altKey && (event.key === 'h' || event.key === 'H')) {
      var replaceTarget = activeTarget();
      if (!replaceTarget || !replaceTarget.canReplace) {
        /* 渲染视图没有可写目标：先切源码视图再开替换（VS Code 的替换只作用于文本编辑区） */
        if (replaceTarget?.el?.matches?.('#doc,#preview') && window.SF && typeof SF.setView === 'function') {
          event.preventDefault();
          event.stopPropagation();
          var carried = state.input && state.input.value;
          Promise.resolve(SF.setView('source')).then(function () {
            setTimeout(function () {
              var next = activeTarget();
              if (!next || !next.canReplace) return;
              state.replaceMode = true;
              open(next, carried || undefined);   // 换面时把查询词一起带过去
              if (state.replaceInput && !state.replaceRow.classList.contains('hidden')) state.replaceInput.focus();
            }, 60);
          });
        }
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (isOpen() && state.target && state.target.el === replaceTarget.el) {
        setReplaceMode(true);
        state.replaceInput.focus();
        return;
      }
      state.replaceMode = true;
      open(replaceTarget);
      if (state.replaceInput && !state.replaceRow.classList.contains('hidden')) state.replaceInput.focus();
      return;
    }
    if (mod && !event.altKey && (event.key === 'f' || event.key === 'F')) {
      // The SSH panel has a local search for hosts and the selected directory.
      // Leave Ctrl+Shift+F routed to workspace search above.
      if (window.SF?.remote && event.target?.closest?.('#remote-library,#remote-files')) {
        if (isOpen()) close();
        return;
      }
      /* 焦点在终端：不接管。Ctrl+F 只对编辑区生效，终端交还 shell。 */
      if (isTerminalNode(event.target)) return;
      const focusArea=regionFor(event.target)||lastRegion;
      if(!event.shiftKey&&(!focusArea?.isConnected||focusArea.closest('.dock-host-editor')&&!focusArea.closest('.desk-reference'))&&SF.htmlReader?.find()){
        event.preventDefault();event.stopPropagation();return;
      }
      var target = activeTarget();
      /* 没有任何可查的面时不要静默：用户按了 Ctrl+F 却什么都不发生，只会以为功能坏了 */
      if (!target) { toast('这里没有可查找的内容'); return; }
      event.preventDefault();
      event.stopPropagation();
      var seed = selectionSeed(target);
      if (isOpen() && state.target && state.target.el === target.el) {
        if (seed) applySeed(seed);      // 面板开着也要跟着新划的词走
        state.input.focus();
        state.input.select();
        return;
      }
      open(target, seed || undefined);
    } else if (event.key === 'F3') {
      if (!isOpen()) return;
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  }, true);

  /** 菜单/快捷键共用：打开面板；wantReplace 时按 Ctrl+H 的口径处理只读面。 */
  function openActive(wantReplace) {
    if(!wantReplace&&SF.htmlReader?.find())return true;
    var target = activeTarget();
    if (!target) { toast('当前没有可查找的区域'); return false; }
    var seed = selectionSeed(target);
    if (wantReplace && !target.canReplace && target.el?.matches?.('#doc,#preview') && window.SF && typeof SF.setView === 'function') {
      var carried = seed || (state.input && state.input.value) || '';
      var source = document.getElementById('source');
      if (source && source.offsetParent) {   // 已经在源码视图里就没必要切
        state.replaceMode = true;
        open(target, carried || undefined);
        if (state.replaceInput) state.replaceInput.focus();
        return true;
      }
      Promise.resolve(SF.setView('source')).then(function () {
        setTimeout(function () {
          var next = activeTarget();
          if (!next || !next.canReplace) return;
          state.replaceMode = true;
          open(next, carried || undefined);
          if (state.replaceInput) state.replaceInput.focus();
        }, 60);
      });
      return true;
    }
    state.replaceMode = !!wantReplace && !!target.canReplace;
    open(target, seed || undefined);
    if (wantReplace && target.canReplace && state.replaceInput &&
        state.replaceRow && !state.replaceRow.classList.contains('hidden')) {
      state.replaceInput.focus();
    }
    return true;
  }

  return {
    open: open,
    close: close,
    isOpen: isOpen,
    openActive: openActive,
    pinWorkspace:pinWorkspace,
    selectionSeed: selectionSeed,     // 测试用：划词归一
    compilePattern: compilePattern,   // 测试用：正则诊断
    state: function () { return { error: state.error, opts: state.opts, results: state.results }; },
    registerSurface: registerSurface,
    textareaTarget: textareaTarget,
    readonlyTarget:(el,adapter)=>textareaTarget(el,adapter),
    domTarget: domTarget,
    /* 诊断用：当前搜索目标是谁（焦点跟随是否生效） */
    targetInfo: function () {
      var t = state.target;
      if (!t || !t.el) return null;
      return { id: t.el.id || '', cls: String(t.el.className || ''), canReplace: !!t.canReplace };
    },
    /* 供各模块复用同一套匹配语义 */
    buildRegExp: buildRegExp
  };
})();

/* Workspace search. The desktop path uses a dedicated worker and native snapshot.
   The sequential fallback is retained for integrations with the original bridge. */
window.SF = window.SF || {};
window.SF.workspaceSearch = (function () {
  'use strict';

  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  var TEXT_EXT = [
    'md', 'markdown', 'txt', 'v', 'sv', 'vh', 'svh', 'vhd', 'vhdl',
    'c', 'h', 'cpp', 'hpp', 'cc', 'py', 'js', 'ts', 'rs', 'json', 'yaml', 'yml',
    'toml', 'ini', 'csv', 'tsv', 'xml', 'html', 'css', 'tcl', 'f', 'sdc', 'xdc'
  ];
  var limits = { MAX_FILE_MATCHES: Infinity, MAX_TOTAL_MATCHES: Infinity, MAX_FILES_SCANNED: Infinity };
  var LINE_CLIP = 200;

  var rootEl = null,unpin=null;
  var inputEl = null;
  var resultsEl = null;
  var countEl = null;
  var modeEls = [];
  var state = { open: false, mode: 'words', filter: '', token: 0, timer: null, openSeq: 0 };

  function toast(text) {
    if (window.SF && typeof SF.toast === 'function') SF.toast(text);
  }

  function emptyResult(extra) {
    var out = { files: [], total: 0, truncated: false, filesScanned: 0, skippedFiles: 0 };
    if (extra) {
      Object.keys(extra).forEach(function (key) { out[key] = extra[key]; });
    }
    return out;
  }

  function cmp(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

  function clipLine(line) {
    var text = String(line == null ? '' : line).trim();
    if (text.length > LINE_CLIP) text = text.slice(0, LINE_CLIP) + '…';
    return text;
  }

  function joinPath(dir, name) {
    var left = String(dir == null ? '' : dir).replace(/\\/g, '/').replace(/\/+$/, '');
    var right = String(name == null ? '' : name).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!left) return right;
    return left + '/' + right;
  }

  function entryPath(entry) {
    if (!entry) return '';
    return String(entry.path != null ? entry.path : (entry.name || ''));
  }

  function apiAvailable() {
    var api = window.SF && SF.api;
    if (!api) return false;
    var flag = api.available;
    if (typeof flag === 'function') {
      try { return !!flag(); } catch (err) { return false; }
    }
    return !!flag;
  }

  /* 根路径：SF.api.workspaceRoot() 优先（真实实现返回 Promise，qa stub 可能是同步串），
     || 回退到 SF.appActions.getWorkspaceRoot()（同步）。 */
  function resolveRoot() {
    var api = window.SF && SF.api;
    var fallback = function () {
      if (window.SF && SF.appActions && typeof SF.appActions.getWorkspaceRoot === 'function') {
        try { return String(SF.appActions.getWorkspaceRoot() || ''); } catch (err) { return ''; }
      }
      return '';
    };
    if (api && typeof api.workspaceRoot === 'function') {
      var raw;
      try { raw = api.workspaceRoot(); } catch (err) { raw = ''; }
      if (raw && typeof raw.then === 'function') {
        return raw.then(function (root) {
          return String(root == null ? '' : root) || fallback();
        }, fallback);
      }
      return Promise.resolve(String(raw == null ? '' : raw) || fallback());
    }
    return Promise.resolve(fallback());
  }

  function symbolRegExp(ident) {
    var escaped = String(ident).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^A-Za-z0-9_$])' + escaped + '($|[^A-Za-z0-9_$])');
  }

  function collectLines(text, test) {
    var lines = text.split(/\r?\n/);
    var matches = [];
    var capped = false;
    for (var i = 0; i < lines.length; i += 1) {
      if (!test(lines[i])) continue;
      if (matches.length >= limits.MAX_FILE_MATCHES) { capped = true; break; }
      matches.push({ line: i + 1, text: clipLine(lines[i]) });
    }
    return { matches: matches, capped: capped };
  }

  function matchFile(text, mode, matcher) {
    if (mode === 'words') {
      var lower = text.toLowerCase();
      for (var w = 0; w < matcher.words.length; w += 1) {
        if (lower.indexOf(matcher.words[w]) < 0) return null;
      }
      return collectLines(text, function (line) {
        var low = line.toLowerCase();
        for (var k = 0; k < matcher.words.length; k += 1) {
          if (low.indexOf(matcher.words[k]) >= 0) return true;
        }
        return false;
      });
    }
    return collectLines(text, function (line) { return matcher.re.test(line); });
  }

  async function walk(root, mode, matcher) {
    var files = [];
    var total = 0;
    var truncated = false;
    var filesScanned = 0;
    var skippedFiles = 0;
    var visited = {};
    var stop = false;

    async function visit(dir) {
      if (stop) return;
      var key = String(dir == null ? '' : dir).replace(/\\/g, '/').replace(/\/+$/, '') || '/';
      if (visited[key]) return;
      visited[key] = true;
      var entries;
      try {
        var listDir = window.SF && SF.api && SF.api.listDir;
        if (typeof listDir !== 'function') return;
        entries = await listDir(dir);
      } catch (err) { return; }
      if (!Array.isArray(entries)) return;
      entries = entries.slice().sort(function (a, b) {
        return cmp(entryPath(a), entryPath(b));
      });
      for (var i = 0; i < entries.length; i += 1) {
        if (stop) return;
        var entry = entries[i];
        if (!entry) continue;
        if (entry.is_dir === true) {
          await visit(String(entry.path != null ? entry.path : joinPath(dir, entry.name || '')));
          continue;
        }
        var full = String(entry.path != null ? entry.path : joinPath(dir, entry.name || ''));
        var name = String(entry.name || full.split(/[\\/]/).pop() || '');
        var dot = name.lastIndexOf('.');
        if (dot < 0) continue;
        var ext = name.slice(dot + 1).toLowerCase();
        if (TEXT_EXT.indexOf(ext) < 0) continue;
        if (filesScanned >= limits.MAX_FILES_SCANNED) { truncated = true; stop = true; return; }
        filesScanned += 1;
        var text;
        try {
          var readTextFile = window.SF && SF.api && SF.api.readTextFile;
          if (typeof readTextFile !== 'function') { skippedFiles += 1; continue; }
          text = await readTextFile(full);
        } catch (err) {
          skippedFiles += 1;
          continue;
        }
        var hit = matchFile(String(text == null ? '' : text), mode, matcher);
        if (!hit) continue;
        if (hit.capped) truncated = true;
        var remaining = limits.MAX_TOTAL_MATCHES - total;
        var own = hit.matches;
        if (own.length > remaining) { own = own.slice(0, remaining); truncated = true; }
        if (own.length) {
          files.push({ path: full, name: name, matches: own });
          total += own.length;
        }
        if (total >= limits.MAX_TOTAL_MATCHES) { truncated = true; stop = true; return; }
      }
    }

    await visit(root);
    files.sort(function (a, b) { return cmp(String(a.path), String(b.path)); });
    return { files: files, total: total, truncated: truncated, filesScanned: filesScanned, skippedFiles: skippedFiles };
  }

  async function search(query, opts) {
    var options = opts || {};
    var mode = options.mode === 'regex' || options.mode === 'symbol' ? options.mode : 'words';
    var q = query == null ? '' : String(query);
    var trimmed = q.trim();
    if (!trimmed) return emptyResult();
    if(SF.remoteWorkspace?.primary()||SF.remoteWorkspace?.mixed()){
      try{
        const data=await SF.remoteWorkspace.search(q,options);
        if(SF.remoteWorkspace.mixed()&&SF.workspaceIndex&&window.Worker){
          const extra=await SF.workspaceIndex.search(q,options);
          data.files.push(...(extra.files||[]));data.total+=extra.total||0;
          data.truncated||=!!extra.truncated;data.skippedFiles+=extra.skippedFiles||0;data.filesScanned+=extra.filesScanned||0;
        }
        return data;
      }catch(e){return emptyResult({error:String(e?.message||e)})}
    }
    if (SF.workspaceIndex && SF.api && SF.api.workspaceSnapshot && window.Worker) {
      try { return await SF.workspaceIndex.search(q,options); }
      catch (err) { return emptyResult({error:err.name==='AbortError'?'':String(err.message||err),cancelled:err.name==='AbortError'}); }
    }
    var matcher;
    if (mode === 'regex') {
      try {
        matcher = { re: new RegExp(q, 'i') };
      } catch (err) {
        return emptyResult({ error: '正则表达式无效' });
      }
    } else if (mode === 'symbol') {
      matcher = { re: symbolRegExp(trimmed) };
    } else {
      matcher = { words: trimmed.split(/\s+/).map(function (word) { return word.toLowerCase(); }) };
    }
    var root = '';
    try { root = String((await resolveRoot()) || ''); } catch (err) { root = ''; }
    if (!root) return emptyResult();
    return walk(root, mode, matcher);
  }

  /* ---------------- 浮层 ---------------- */

  function focusInput(selectAll) {
    if (!inputEl) return;
    try {
      inputEl.focus();
      if (selectAll && typeof inputEl.select === 'function') inputEl.select();
    } catch (err) { /* ignore */ }
  }

  function setMode(mode) {
    if (mode !== 'words' && mode !== 'regex' && mode !== 'symbol' && mode !== 'fuzzy') mode = 'words';
    state.mode = mode;
    for (var i = 0; i < modeEls.length; i += 1) {
      var btn = modeEls[i];
      var on = btn.getAttribute('data-mode') === mode;
      if (on) btn.classList.add('on'); else btn.classList.remove('on');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  const categories={document:'文档',hdl:'HDL',register:'寄存器',graph:'知识关联',code:'代码',pdf:'PDF',label:'电路标签',file:'文件名'};
  const number=n=>n.toLocaleString();
  function runSearch(offset=0) {
    clearTimeout(state.timer);
    const query=inputEl.value;
    const token=++state.token;
    if(!query.trim()) {
      SF.workspaceIndex?.cancel();
      renderResults(emptyResult(),query);
      return;
    }
    let partial=false;
    countEl.textContent='正在检索工作区…';
    const progress=msg=>{
      if(token!==state.token||!state.open) return;
      if(msg.value?.files.length) {
        partial=true;
        renderResults(msg.value,query,true);
      }
      const status=msg.page?'PDF · 第 '+msg.page+' / '+msg.pages+' 页':
        msg.total?'索引 '+msg.scanned+' / '+msg.total+' 个文件':'正在检索…';
      countEl.textContent=(partial?'已有可用结果  ·  ':'')+status;
    };
    search(query,{mode:state.mode,filter:state.filter,offset,limit:80,progress}).then(res=>{
      if(token!==state.token||!state.open||res.cancelled) return;
      if(offset && offset>=res.total && !res.error) return runSearch(0);
      renderResults(res,query,false,partial);
    },err=>{
      if(token!==state.token||!state.open) return;
      renderResults(emptyResult({error:err.message||'检索失败'}),query);
    });
  }
  function scheduleSearch() {
    clearTimeout(state.timer);
    ++state.token;
    SF.workspaceIndex?.cancel();
    state.timer=setTimeout(()=>runSearch(),115);
  }
  function openInEditor(path,match) {
    close();
    if(!SF.appActions?.openDocAtLine) return;
    Promise.resolve(SF.appActions.openDocAtLine(path,match.line-1,match)).catch(e=>toast(e.message||'打开结果失败'));
  }
  function add(parent,tag,cls,text) {
    const node=document.createElement(tag);
    node.className=cls;node.textContent=text;
    parent.appendChild(node);return node;
  }
  function navigation(res) {
    const {offset=0,limit=80,total=0}=res;
    countEl.replaceChildren();
    const status=add(countEl,'span','ws-status',number(res.matchedFiles??res.files.length)+' 个文件 · '+number(total)+' 处'+
      (res.skippedFiles?' · 跳过 '+res.skippedFiles+' 项':''));
    status.title=res.failure||('已检查 '+(res.filesScanned||0)+' 项 · 复用 '+(res.reused||0)+' 项');
    if(!res.limit||total<=limit) return;
    function step(text,next,disabled,label) {
      const b=add(countEl,'button','ws-step',text);
      b.type='button';b.disabled=disabled;b.title=label;b.setAttribute('aria-label',label);
      b.onclick=()=>runSearch(next);
    }
    const page=Math.floor(offset/limit)+1,pages=Math.ceil(total/limit);
    step('‹',offset-limit,!offset,'上一页');
    const input=add(countEl,'input','ws-page','');
    input.type='number';input.min=1;input.max=pages;input.value=page;
    input.setAttribute('aria-label','跳到结果页');
    input.onkeydown=e=>{
      if(e.key==='Enter') {e.preventDefault();runSearch((Math.min(pages,Math.max(1,Math.floor(input.valueAsNumber)||1))-1)*limit);}
    };
    add(countEl,'span','ws-pages','/ '+number(pages));
    step('›',offset+limit,page>=pages,'下一页');
  }
  function renderResults(res,query,partial=false,keep=false) {
    if(!resultsEl||!countEl) return;
    const top=keep?resultsEl.scrollTop:0;
    const focus=keep?Array.from(resultsEl.querySelectorAll('.ws-result-item')).indexOf(document.activeElement):-1;
    const folded=keep?new Set(Array.from(resultsEl.querySelectorAll('details:not([open])')).map(d=>d.dataset.path)):new Set();
    resultsEl.replaceChildren();
    navigation(res);
    if(res.error) {
      add(resultsEl,'div','ws-search-empty ws-search-error',res.error);
      return;
    }
    if(!res.files.length) {
      add(resultsEl,'div','ws-search-empty',query.trim()?'没有匹配结果':'输入位号、信号名或关键词，按 ↓ 选择结果，Enter 跳转');
      if(!query.trim()) countEl.textContent='';
      return;
    }
    const content=document.createDocumentFragment();
    for(const file of res.files) {
      const details=add(content,'details','ws-result-file','');
      details.dataset.path=file.path;
      details.open=!folded.has(file.path);
      const summary=add(details,'summary','ws-result-summary','');
      const relative=file.path.startsWith(res.root)?file.path.slice(res.root.length+1):file.name;
      add(summary,'span','ws-result-name',relative||file.path).title=file.path;
      add(summary,'span','ws-result-num',number(file.total||file.matches.length)+' 处');
      for(const m of file.matches) {
        const button=add(details,'button','ws-result-item','');
        button.type='button';button.dataset.path=file.path;button.dataset.line=m.line;
        const tag=add(button,'span','ws-kind',categories[m.kind]||'文本');
        tag.dataset.kind=m.kind||'';
        const pos=m.page?'第 '+m.page+' 页':m.kind==='file'?'打开':'行 '+m.line;
        add(button,'span','ws-line',pos);
        const line=add(button,'span','ws-snippet','');
        if(m.width>0) {
          line.append(document.createTextNode(m.text.slice(0,m.mark)));
          add(line,'mark','',m.text.slice(m.mark,m.mark+m.width));
          line.append(document.createTextNode(m.text.slice(m.mark+m.width)));
        } else line.textContent=m.text;
        button.title=pos+' · '+m.text;
        button.onclick=()=>openInEditor(file.path,m);
      }
    }
    resultsEl.appendChild(content);
    resultsEl.scrollTop=top;
    if(focus>=0) resultsEl.querySelectorAll('.ws-result-item')[focus]?.focus({preventScroll:true});
  }
  function moveResult(e) {
    if(!['ArrowDown','ArrowUp'].includes(e.key) || e.target.closest('input[type=number],select')) return;
    const buttons=Array.from(resultsEl.querySelectorAll('details[open] .ws-result-item'));
    if(!buttons.length) return;
    e.preventDefault();
    const i=buttons.indexOf(document.activeElement);
    if(i===0&&e.key==='ArrowUp') {inputEl.focus();return;}
    buttons[Math.max(0,Math.min(buttons.length-1,i+(e.key==='ArrowUp'?-1:1)))].focus();
  }

  function ensureEl() {
    if (rootEl && rootEl.parentNode) return rootEl;
    rootEl = document.createElement('div');
    rootEl.id = 'ws-search';
    rootEl.className = 'ws-search hidden';
    rootEl.setAttribute('role', 'dialog');
    rootEl.setAttribute('aria-label', '工作区检索');
    rootEl.innerHTML =
      '<div class="ws-search-bar">' +
        '<input id="ws-search-input" class="ws-search-input" type="text" autocomplete="off" spellcheck="false" ' +
          'placeholder="在工作区中搜索（Ctrl+Shift+F）" aria-label="工作区检索关键词">' +
        '<div class="ws-search-modes" role="group" aria-label="检索模式">' +
          '<button type="button" class="ws-mode-btn on" data-mode="words" aria-pressed="true">分词</button>' +
          '<button type="button" class="ws-mode-btn" data-mode="fuzzy" aria-pressed="false" title="按顺序匹配缩写">模糊</button>' +
          '<button type="button" class="ws-mode-btn" data-mode="regex" aria-pressed="false">正则</button>' +
          '<button type="button" class="ws-mode-btn" data-mode="symbol" aria-pressed="false">符号名</button>' +
        '</div>' +
        '<button type="button" class="ws-close" aria-label="关闭搜索" title="关闭 (Esc)">×</button>' +
      '</div>' +
      '<div class="ws-filters" role="group" aria-label="搜索范围"></div>' +
      '<div id="ws-search-results" class="ws-search-results"></div>' +
      '<div id="ws-search-count" class="ws-search-count"></div>';
    document.body.appendChild(rootEl);
    inputEl = rootEl.querySelector('#ws-search-input');
    resultsEl = rootEl.querySelector('#ws-search-results');
    countEl = rootEl.querySelector('#ws-search-count');
    modeEls = Array.prototype.slice.call(rootEl.querySelectorAll('.ws-mode-btn'));

    const filters=rootEl.querySelector('.ws-filters');
    for(const [id,label] of Object.entries({'':'全部',...categories})) {
      const button=add(filters,'button','ws-filter',label);
      button.type='button';button.dataset.filter=id;
      button.setAttribute('aria-pressed',id===state.filter);
      button.onclick=()=>{
        state.filter=id;
        for(const sibling of filters.children) sibling.setAttribute('aria-pressed',sibling===button);
        runSearch();inputEl.focus();
      };
    }
    rootEl.querySelector('.ws-close').onclick=close;
    rootEl.addEventListener('keydown',moveResult);
    inputEl.addEventListener('input',e=>{if(!e.isComposing) scheduleSearch();});
    inputEl.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        if (state.timer) { clearTimeout(state.timer); state.timer = null; }
        runSearch();
      }
    });
    modeEls.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-mode');
        if (mode === state.mode) return;
        setMode(mode);
        if (state.open) {
          if (state.timer) { clearTimeout(state.timer); state.timer = null; }
          runSearch();
        }
      });
    });
    setMode(state.mode);
    return rootEl;
  }

  function showOpen() {
    /* 与文档内查找条互斥：打开工作区检索时先收起文档查找条 */
    if (window.SF && SF.find && typeof SF.find.isOpen === 'function' && SF.find.isOpen() &&
        typeof SF.find.close === 'function') {
      SF.find.close();
    }
    ensureEl();
    state.lastFocus=document.activeElement;
    rootEl.classList.remove('hidden');
    unpin?.();unpin=SF.find?.pinWorkspace?.(rootEl);
    if (inputEl) inputEl.value = '';
    renderResults(emptyResult(),'');
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    state.token += 1;
    state.open = true;
    state.openSeq += 1;
    focusInput(true);
  }

  function close() {
    state.open = false;
    SF.workspaceIndex?.cancel();
    state.openSeq += 1;
    state.token += 1;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    unpin?.();unpin=null;
    if (rootEl) rootEl.classList.add('hidden');
    if (state.lastFocus?.isConnected) state.lastFocus.focus({preventScroll:true});
    state.lastFocus=null;
  }

  function open() {
    if (state.open) {
      ensureEl();
      focusInput(true);
      return true;
    }
    if (!apiAvailable()) {
      toast('桌面端不可用，无法检索工作区');
      return false;
    }
    var syncFallback = '';
    if (window.SF && SF.appActions && typeof SF.appActions.getWorkspaceRoot === 'function') {
      try { syncFallback = String(SF.appActions.getWorkspaceRoot() || ''); } catch (err) { syncFallback = ''; }
    }
    var api = window.SF && SF.api;
    var raw = '';
    var thenable = null;
    if (api && typeof api.workspaceRoot === 'function') {
      try { raw = api.workspaceRoot(); } catch (err) { raw = ''; }
      if (raw && typeof raw.then === 'function') {
        thenable = raw;
        raw = '';
      }
    }
    var syncRoot = String(raw == null ? '' : raw) || syncFallback;
    if (!thenable) {
      if (!syncRoot) { toast('请先打开工作区文件夹'); return false; }
      showOpen();
      return true;
    }
    showOpen();
    if (syncRoot) return true;   /* api || fallback 必非空，不必等异步结果 */
    var seq = state.openSeq;
    return Promise.resolve(thenable).then(function (value) {
      if (seq !== state.openSeq || !state.open) return state.open;
      var root = String(value == null ? '' : value);
      if (!root) {
        close();
        toast('请先打开工作区文件夹');
        return false;
      }
      return true;
    }, function () {
      if (seq !== state.openSeq || !state.open) return state.open;
      close();
      toast('请先打开工作区文件夹');
      return false;
    });
  }

  document.addEventListener('keydown', function (event) {
    if (!state.open) return;
    if (event.key !== 'Escape' && event.key !== 'Esc') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }, true);

  return {
    refresh: function(){ if (state.open) runSearch(); },
    TEXT_EXT: TEXT_EXT,
    openInEditor,
    limits: limits,
    open: open,
    close: close,
    isOpen: function () { return state.open; },
    search: search
  };
})();
