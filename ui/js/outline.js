/* Outline tree for rendered headings and Markdown source headings. */
window.SF = window.SF || {};
window.SF.outline = (function () {
  'use strict';

  var SF = window.SF;

  /* 章节号（如 5.3.3.1）决定层级：文档里同级标题常常都是 ####，
     仅靠 Markdown 层级无法把 5.3.3.1 收进 5.3.3。 */
  function sectionNumber(text) {
    var match = String(text || '').match(/^(\d+(?:\.\d+)*)\.?(?=\s|$)/);
    if (!match) return null;
    return match[1].split('.').map(function (part) { return parseInt(part, 10); });
  }
  function isSameOrPrefix(prefix, value) {
    if (!prefix || !value || prefix.length >= value.length) return false;
    for (var i = 0; i < prefix.length; i++) {
      if (prefix[i] !== value[i]) return false;
    }
    return true;
  }

  /* 标题文字：剔除渲染层装饰（层级折叠按钮的 ▾/▸、历史编号 span），
     否则大纲里会混进「实心小箭头」和旧编号。 */
  function headingText(el) {
    if (!el) return '';
    var plain = function (root) {
      return String(root.textContent || '')
        .replace(/[\u200b\u00a0]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    };
    if (!el.firstElementChild || !el.querySelector('.sf-collapse-toggle, .sf-heading-no')) return plain(el);
    if (el.childNodes.length === 2 && el.firstElementChild === el.firstChild &&
        el.firstChild.matches('.sf-collapse-toggle') && el.lastChild.nodeType === 3) return plain(el.lastChild);
    var clone = el.cloneNode(true);
    Array.prototype.forEach.call(clone.querySelectorAll('.sf-collapse-toggle, .sf-heading-no'), function (node) {
      if (node.parentNode) node.parentNode.removeChild(node);
    });
    return plain(clone);
  }

  /* 源码模式的大纲看不到渲染层剥编号的结果，这里按同一套前缀规则剥一次，
     避免「1. 概述」再叠上自动编号变成「1 1. 概述」。 */
  var MANUAL_NUMBER_PATTERNS = [
    /^\s*\d+(?:\.\d+)+[.、．)）]?\s*/,
    /^\s*\d+[.、．)）]\s*/,
    /^\s*[（(]\d+[）)]\s*/,
    /^\s*[一二三四五六七八九十百千]+[、.．]\s*/,
    /^\s*[（(][一二三四五六七八九十百千]+[）)]\s*/,
    /^\s*[IVXLCDMivxlcdm]+[.、)）．]\s*(?=\S)/,
    /^\s*[A-Za-z][.、)）．]\s*(?=\S)/
  ];
  function stripManualNumber(text) {
    var value = String(text || '');
    for (var i = 0; i < MANUAL_NUMBER_PATTERNS.length; i++) {
      var next = value.replace(MANUAL_NUMBER_PATTERNS[i], '');
      if (next !== value) return next;
    }
    return value;
  }

  function collectRoot(root,known) {
    var elements=known || SF.markdown.ensureHeadingIds(root) || SF.$$('h1,h2,h3,h4,h5,h6',root);
    return elements.map(function (el, index) {
      var text = headingText(el)
        .replace(/\{no-term\}|\{无术语\}/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        index: index,
        level: parseInt(el.tagName.charAt(1), 10),
        text: text,
        number: el.getAttribute('data-sf-heading-no') || '',
        hasEmbed: !!el.firstElementChild && !!el.querySelector('img,hr,table,pre,figure,video,audio,ul,ol'),
        sections: sectionNumber(text),
        id: el.id,
        el: el
      };
    });
  }

  function collectMarkdown(markdown) {
    return SF.markdown.sourceHeadings(markdown).map(function (item,index) {
      return {index,level:item.level,text:item.text,number:'',hasEmbed:false,
        sections:sectionNumber(item.text),line:item.line,id:item.id,el:null};
    });
  }

  function appendixLetter(text) {
    var match = String(text || '').match(/^\s*(?:附录|Appendix)\s*([A-Z])\b/i);
    return match ? match[1].toUpperCase() : '';
  }

  /* opts: { numberStyle: 'none'|'decimal'|..., skipH1: bool }
     大纲编号与正文标题编号用同一套 compute，保证两处一致；
     没有 opts 时（如导出 TOC）退回标题上已有的 data-sf-heading-no。 */
  function buildTree(headings, opts) {
    opts = opts || {};
    var numberStyle = opts.numberStyle || 'none';
    var displayTexts = headings.map(function (h) {
      return numberStyle === 'none' ? h.text : stripManualNumber(h.text);
    });
    var numbers = null;
    if (numberStyle !== 'none' && SF.headingNumber) {
      numbers = SF.headingNumber.compute(headings.map(function (h, i) {
        return {
          level: h.level,
          appendix: appendixLetter(displayTexts[i]),
          empty: !String(displayTexts[i] || '').trim() && !h.hasEmbed
        };
      }), numberStyle, !!opts.skipH1);
    }
    var roots = [];
    var stack = [];
    headings.forEach(function (h, i) {
      var node = {
        index: h.index,
        level: h.level,
        text: displayTexts[i],
        number: numbers ? String(numbers[i] || '').trim() : String(h.number || '').trim(),
        sections: h.sections || null,
        line: h.line,
        id: h.id,
        el: h.el,
        depth: 0,
        children: []
      };
      if (node.sections) {
        var parentAt = -1;
        for (var i = stack.length - 1; i >= 0; i--) {
          if (stack[i].sections && isSameOrPrefix(stack[i].sections, node.sections)) {
            parentAt = i;
            break;
          }
        }
        if (parentAt >= 0) {
          /* 编号父级优先；中间夹着的无编号标题自动变成它的同级兄弟。 */
          stack.length = parentAt + 1;
        } else {
          while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
        }
      } else {
        while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
      }
      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);
      stack.push(node);
    });
    (function assignDepth(list, depth) {
      list.forEach(function (node) {
        node.depth = depth;
        assignDepth(node.children, depth + 1);
      });
    })(roots, 0);
    return roots;
  }

  /* 通用节点列表渲染：Markdown 大纲与 PDF 书签共用同一套 DOM 与样式，
     两者的差异全部通过 opts 描述——
       keyAttr   身份属性名（md 用 data-index，书签用 data-bk）
       keyOf     从节点取身份值的函数
       levelOf   从节点取视觉层级（md 用 heading level，书签用书签深度 + 1）
       showNumber 是否输出编号列（书签没有章节编号）
     不传 opts 时输出与旧实现逐字节一致。 */
  function renderNodeList(nodes, opts, depth) {
    var o = opts || {};
    var anchors = !!o.anchors;
    var keyAttr = o.keyAttr || 'data-index';
    var showNumber = o.showNumber !== false;
    var keyOf = typeof o.keyOf === 'function' ? o.keyOf : function (node) { return node.index; };
    var levelOf = typeof o.levelOf === 'function' ? o.levelOf : function (node) { return node.level; };
    var d = depth || 0;
    return nodes.map(function (node) {
      var level = levelOf(node);
      var key = SF.escapeHtml(keyOf(node) == null ? '' : keyOf(node));
      var hasKids = node.children.length > 0;
      var cls = 'node lvl' + level + (hasKids ? '' : ' leaf');
      var toggle = hasKids
        ? '<button class="tg" type="button" aria-label="展开或收起" aria-expanded="true"></button>'
        : '<span class="tg"></span>';
      var kids = hasKids
        ? '<div class="kids"><div class="kids-inner">' + renderNodeList(node.children, opts, d + 1) + '</div></div>'
        : '';
      var href = anchors && node.id ? '#' + SF.escapeHtml(node.id) : '#';
      var number = showNumber && node.number
        ? '<span class="outline-no">' + SF.escapeHtml(node.number) + '</span>'
        : '';
      return '<div class="' + cls + '" ' + keyAttr + '="' + key + '">' +
        '<div class="row" style="--d:' + d + '">' + toggle +
        '<a class="lvl' + level + '" ' + keyAttr + '="' + key + '" href="' + href + '">' +
        number + SF.escapeHtml(node.text) + '</a></div>' + kids + '</div>';
    }).join('');
  }

  function renderNodes(nodes, opts, depth) {
    return renderNodeList(nodes, opts, depth);
  }

  function staticHtml(root, anchors) {
    return renderNodes(buildTree(collectRoot(root)), { anchors: !!anchors });
  }

  // Intrinsic heights change as offscreen blocks enter layout. Query only log2(n)
  // actual headings. Hidden descendants share the outer collapsed heading's position.
  function visibleHeading(el) {
    var hidden = el.closest && el.closest('.sf-collapsed > .sf-collapse-body');
    while (hidden) {
      el = hidden.parentElement.firstElementChild;
      hidden = el.closest('.sf-collapsed > .sf-collapse-body');
    }
    return el;
  }
  function headingAt(list, viewportY, max) {
    var lo=0,hi=max == null ? list.length : Math.min(list.length,max);
    var match = null;
    while (lo < hi) {
      var mid=(lo+hi)>>>1;
      var node=visibleHeading(list[mid].el || list[mid]);
      const group=node.closest?.('.dw-page-block');
      const region=group && group.getBoundingClientRect();
      const before=region && (region.top>viewportY || region.bottom<=viewportY) ?
        region.bottom<=viewportY : node.getBoundingClientRect().top<=viewportY;
      if (before) { lo=mid+1; match=node; }
      else hi=mid;
    }
    if (!match) return -1;
    if (match === (list[lo-1].el || list[lo-1])) return lo-1;
    for (var i=lo-2;i>=0;i--) if (match === (list[i].el || list[i])) return i;
    return -1;
  }

  function create(options) {
    var nav = options.nav;
    var emptyEl = options.emptyEl;
    var onJump = options.onJump || function () {};
    var getOffsetTop = typeof options.getOffsetTop === 'function'
      ? options.getOffsetTop
      : function () { return 130; };
    function numberingOptions() {
      var read = options.getNumbering;
      var conf = typeof read === 'function' ? (read() || {}) : {};
      return { numberStyle: conf.style || 'none', skipH1: !!conf.skipH1 };
    }
    var headings = [];
    var tree = [];
    var mode = 'md';
    var collapsed = Object.create(null);
    var activeIndex = -1;
    var positions = null;
    /* 筛选（v1.17 D2）：查询词、命中计数与「可见序号表」都挂在实例上；
       重建大纲后按同一查询词重算，不写 localStorage、不改 Markdown 文本。 */
    var filterBar = null;
    var filterInput = null;
    var filterCount = null;
    var filterClear = null;
    var query = '';
    var visible = null;

    /* 标题的文档绝对偏移只在内容或尺寸变化后重算一次，滚动时用二分查找，
       避免每帧对每个标题调用 getBoundingClientRect。
       滚动位置统一向 app.js 的滚动根取（停靠态文档不可滚，window.scrollY 恒 0）。 */
    function invalidatePositions() { positions = null; }
    function outlineOriginY() {
      if (window.SF && SF.scroll && SF.scroll.originY) return SF.scroll.originY();
      return window.scrollY || document.documentElement.scrollTop || 0;
    }
    function outlineScrollTop() {
      if (window.SF && SF.scroll && SF.scroll.top) return SF.scroll.top();
      return window.scrollY || document.documentElement.scrollTop || 0;
    }
    function computePositions() {
      var y = outlineOriginY();
      positions = headings.map(function (heading) {
        return heading.el ? visibleHeading(heading.el).getBoundingClientRect().top + y : Infinity;
      });
    }

    function needleOf() {
      return String(query == null ? '' : query).trim().toLowerCase();
    }
    /* 只按标题的纯文本匹配：标题编号是 data-sf-heading-no + CSS ::before，
       不在 textContent 里，因此编号永远不参与筛选（也不改 heading-number.js）。 */
    function hitsHeading(heading, needle) {
      return String((heading && heading.text) || '').toLowerCase().indexOf(needle) >= 0;
    }

    /* 命中项及其祖先、子孙保持可见，其余节点 display:none（DOM 与折叠态都保留）。 */
    function markVisible(nodes, needle, inherited, out) {
      var any = false;
      nodes.forEach(function (node) {
        var self = inherited || hitsHeading(node, needle);
        var childAny = markVisible(node.children, needle, self, out);
        if (self || childAny) {
          out[node.index] = true;
          any = true;
        }
      });
      return any;
    }

    function updateCount(hits) {
      if (!filterCount) return;
      if (hits == null) {
        filterCount.textContent = headings.length ? '共 ' + headings.length + ' 项' : '';
        filterCount.classList.remove('is-empty');
        return;
      }
      if (hits > 0) {
        filterCount.textContent = '命中 ' + hits + ' / ' + headings.length;
        filterCount.classList.remove('is-empty');
      } else {
        filterCount.textContent = '无匹配';
        filterCount.classList.add('is-empty');
      }
    }

    // Render a moving window of the visible preorder, keeping heading identity
    // independent from row order, filters and the PDF panel sharing this host.
    const lineSize=()=>32+(SF.panelOptions?.step('files')||0);
    let rowHeight=lineSize();
    let virtual=false, pendingWindow=0,windowStart=-1,windowEnd=-1;
    let rows=[],parents=[],position=[];
    const scrollHost=nav.parentNode;
    function flatten() {
      rows=[];
      parents=[];
      position=[];
      function visit(nodes,parent,show) {
        for (const n of nodes) {
          parents[n.index]=parent;
          const include=show && (!visible || visible[n.index]);
          if (include) {position[n.index]=rows.length;rows.push(n);}
          if (n.children.length) visit(n.children,n.index,include && (!collapsed[n.index] || !!visible));
        }
      }
      visit(tree,-1,true);
      windowStart=windowEnd=-1;
    }
    function drawRows(initial) {
      if (!virtual || nav.getAttribute('data-outline-ctx')==='pdf') return;
      const height=initial?800:scrollHost.clientHeight||800;
      const top=initial?0:Math.max(0,scrollHost.getBoundingClientRect().top-nav.getBoundingClientRect().top-8);
      const first=Math.min(Math.max(0,rows.length-48),Math.max(0,Math.floor(top/rowHeight)-10));
      const last=Math.min(rows.length,Math.ceil((height+top)/rowHeight)+10);
      if (first===windowStart && last===windowEnd) return;
      windowStart=first;windowEnd=last;
      const output=[];
      function spacer(size) {
        if(size>0) output.push('<div class="toc-vpad" aria-hidden="true" style="height:'+size*rowHeight+'px"></div>');
      }
      spacer(first);
      for(let i=first;i<last;i++) {
        const n=rows[i],closed=!visible && collapsed[n.index],expandable=n.children.length;
        const state=expandable?(closed?' collapsed':''):' leaf';
        const button=expandable?'<button type="button" class="tg" aria-label="展开或收起" aria-expanded="'+!closed+'"></button>':'<span class="tg"></span>';
        const number=n.number?'<span class="outline-no">'+SF.escapeHtml(n.number)+'</span>':'';
        output.push('<div class="node lvl'+n.level+state+'" data-index="'+n.index+'">'+
          '<div class="row" style="--d:'+n.depth+'">'+button+
          '<a href="#" class="lvl'+n.level+(activeIndex===n.index?' active':'')+'" data-index="'+n.index+'" title="'+SF.escapeHtml(n.text)+'">'+
          number+SF.escapeHtml(n.text)+'</a></div></div>');
      }
      spacer(rows.length-last);
      nav.innerHTML=output.join('');
    }
    function queueWindow() {
      if (!virtual || pendingWindow || nav.getAttribute('data-outline-ctx')==='pdf') return;
      pendingWindow=requestAnimationFrame(()=>{pendingWindow=0;drawRows(false);});
    }
    if (scrollHost?.addEventListener) {
      scrollHost.addEventListener('scroll',queueWindow,{passive:true});
      window.document?.addEventListener?.('sf:panel-options',event=>{
        if(event.detail?.id!=='files' || rowHeight===lineSize())return;
        const before=rowHeight;
        rowHeight=lineSize();
        if(!virtual||nav.getAttribute('data-outline-ctx')==='pdf')return;
        windowStart=windowEnd=-1;
        const pos=scrollHost.scrollTop/before;
        drawRows(false);
        scrollHost.scrollTop=pos*rowHeight;
        queueWindow();
      });
      if (typeof ResizeObserver!=='undefined') new ResizeObserver(queueWindow).observe(scrollHost);
    }
    function displayRows() {
      flatten();
      drawRows(true);
      queueWindow();
    }
    function revealVirtual(index) {
      if (visible && !visible[index]) return;
      if (position[index]==null) {
        for(let p=parents[index];p>=0;p=parents[p]) delete collapsed[p];
        flatten();
      }
      if(position[index]==null) return;
      if (!scrollHost.clientHeight) return;
      const top=scrollHost.getBoundingClientRect().top-nav.getBoundingClientRect().top;
      const y=position[index]*rowHeight+8;
      if(y<top || y+rowHeight>top+scrollHost.clientHeight) {
        scrollHost.scrollTop+=y-top-scrollHost.clientHeight/2;
      }
      drawRows(false);
      const link=nav.querySelector('a[data-index="'+index+'"]');
      if (link) link.classList.add('active');
    }
    function applyFilter() {
      visible = null;
      var needle = needleOf();
      if (!needle) {
        if(virtual){displayRows();updateCount(null);return;}
        SF.$$('.node', nav).forEach(function (node) { node.style.display = ''; });
        updateCount(null);
        return;
      }
      var out = Object.create(null);
      markVisible(tree, needle, false, out);
      visible = out;
      var hits = 0;
      headings.forEach(function (heading) {
        if (hitsHeading(heading, needle)) hits += 1;
      });
      if(virtual){displayRows();updateCount(hits);return;}
      SF.$$('.node', nav).forEach(function (node) {
        var index = parseInt(node.getAttribute('data-index'), 10);
        node.style.display = out[index] ? '' : 'none';
      });
      updateCount(hits);
    }

    function setQuery(value) {
      query = String(value == null ? '' : value);
      if (filterInput && filterInput.value !== query) filterInput.value = query;
      if (filterClear) filterClear.disabled = !needleOf();
      applyFilter();
    }

    function clearQuery() {
      setQuery('');
      if (filterInput && typeof filterInput.focus === 'function') filterInput.focus();
    }

    function jumpToFirstHit() {
      var needle = needleOf();
      if (!needle) return;
      for (var i = 0; i < headings.length; i++) {
        if (hitsHeading(headings[i], needle)) {
          setActive(headings[i].index);
          onJump(headings[i], mode);
          return;
        }
      }
    }

    /* 筛选栏由 JS 动态注入到 #toc 之前：入口页 ui/index.html 不新增任何节点，
       也不新增需要 <script>/<link> 引入的文件。 */
    function ensureFilterBar() {
      var parent = nav && nav.parentNode;
      if (!parent || typeof parent.insertBefore !== 'function') return null;
      /* 面板被整体替换后旧筛选栏会失去宿主，这里按宿主校验后重建。 */
      if (filterBar && filterBar.parentNode === parent) return filterBar;
      filterBar = null;
      var bar = document.createElement('div');
      bar.className = 'outline-filter';
      bar.setAttribute('role', 'search');
      var input = document.createElement('input');
      input.type = 'search';
      input.className = 'outline-filter-input';
      input.setAttribute('placeholder', '筛选标题…');
      input.setAttribute('aria-label', '筛选标题');
      input.setAttribute('autocomplete', 'off');
      var count = document.createElement('span');
      count.className = 'outline-filter-count';
      count.setAttribute('aria-live', 'polite');
      var clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'outline-filter-clear';
      clear.setAttribute('aria-label', '清空筛选');
      clear.setAttribute('title', '清空筛选');
      clear.textContent = '×';
      bar.appendChild(input);
      bar.appendChild(count);
      bar.appendChild(clear);
      parent.insertBefore(bar, nav);
      filterBar = bar;
      filterInput = input;
      filterCount = count;
      filterClear = clear;
      input.addEventListener('input', function () { setQuery(input.value); });
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          clearQuery();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          jumpToFirstHit();
        }
      });
      clear.addEventListener('click', function () { clearQuery(); });
      updateCount(null);
      return bar;
    }

    function render() {
      invalidatePositions();
      var saved = Object.create(null);
      SF.$$('.node.collapsed', nav).forEach(function (node) {
        saved[node.getAttribute('data-index')] = true;
      });
      Object.keys(saved).forEach(function (k) { collapsed[k] = true; });
      tree = buildTree(headings, numberingOptions());
      virtual=headings.length>=480 && !!scrollHost && !!nav.classList;
      if(nav.classList) nav.classList.toggle('toc-virtual',virtual);
      if(!virtual) {rows=[];parents=[];position=[];}
      nav.innerHTML = headings.length && !virtual ? renderNodes(tree) : '';
      SF.$$('.node', nav).forEach(function (node) {
        if (collapsed[node.getAttribute('data-index')]) node.classList.add('collapsed');
      });
      ensureFilterBar();
      if (filterBar) filterBar.style.display = headings.length ? '' : 'none';
      if (emptyEl) emptyEl.style.display = headings.length ? 'none' : 'block';
      activeIndex = -1;
      applyFilter();
    }

    function buildFromRoot(root,ready) {
      mode = 'root';
      headings = ready?.headings || collectRoot(root,ready?.elements);
      render();
    }

    function buildFromMarkdown(markdown) {
      mode = 'md';
      headings = collectMarkdown(markdown);
      render();
    }

    function clear() {
      headings = [];
      render();
    }

    function expandAncestors(link) {
      var node = link.closest('.node');
      var parent = node ? node.parentNode : null;
      while (parent && parent !== nav) {
        if (parent.classList && parent.classList.contains('node') && parent.classList.contains('collapsed')) {
          parent.classList.remove('collapsed');
          var tg = parent.querySelector('.row>.tg');
          if (tg && tg.tagName === 'BUTTON') tg.setAttribute('aria-expanded', 'true');
        }
        parent = parent.parentNode;
      }
    }

    function setActive(index) {
      if (index === activeIndex || SF.fileOutline?.following()===false) return;
      activeIndex = index;
      SF.$$('a.active', nav).forEach(function (a) { a.classList.remove('active'); });
      if(virtual){revealVirtual(index);return;}
      var link = nav.querySelector('a[data-index="' + index + '"]');
      if (!link) return;
      link.classList.add('active');
      expandAncestors(link);
      /* 被过滤隐藏的节点只更新选中态，不滚动（否则会把已收起的节点强行拉出来）。 */
      if (visible && !visible[index]) return;
      var row = link.getBoundingClientRect();
      var box = scrollHost.getBoundingClientRect();
      if (row.top < box.top+40 || row.bottom > box.bottom) {
        scrollHost.scrollTop += (row.top + row.height / 2) - (box.top + box.height / 2);
      }
    }

    function updateActive() {
      /* 过滤激活期间暂停自动高亮/滚动同步，避免滚动时强行展开被过滤的节点。 */
      if (needleOf()) return;
      if (mode !== 'root' || !headings.length) return;
      if (headings.length >= 64) {
        var active = headingAt(headings,outlineScrollTop() + getOffsetTop() - outlineOriginY());
        if (active >= 0) setActive(headings[active].index);
        return;
      }
      if (!positions || positions.length !== headings.length) computePositions();
      var target = outlineScrollTop() + getOffsetTop();
      var lo = 0, hi = positions.length - 1, found = -1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (positions[mid] <= target) { found = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      if (found>=0 && headings[found]) {
        const target=visibleHeading(headings[found].el);
        while(found>0 && headings[found].el!==target)found--;
        setActive(headings[found].index);
      }
    }

    nav.addEventListener('click', function (event) {
      /* 面板此时由 PDF 书签上下文接管（两套逻辑互不干扰）：Markdown 大纲不参与任何点击，
         否则同一个 .tg 会被两边各切换一次，互相抵消。 */
      if (nav.getAttribute('data-outline-ctx') === 'pdf') return;
      var toggle = event.target.closest ? event.target.closest('.tg') : null;
      if (toggle && toggle.tagName === 'BUTTON') {
        event.preventDefault();
        var node = toggle.closest('.node');
        node.classList.toggle('collapsed');
        toggle.setAttribute('aria-expanded', node.classList.contains('collapsed') ? 'false' : 'true');
        var idx = node.getAttribute('data-index');
        if (node.classList.contains('collapsed')) collapsed[idx] = true;
        else delete collapsed[idx];
        if (virtual) {flatten();drawRows(false);}
        return;
      }
      var link = event.target.closest ? event.target.closest('a[data-index]') : null;
      if (!link) return;
      event.preventDefault();
      var heading = headings[parseInt(link.getAttribute('data-index'), 10)];
      if (heading) onJump(heading, mode);
    });

    /* 右键菜单：整树展开/折叠。直接改 DOM 同时同步 collapsed 表，避免只动 DOM
       被下一次 render 覆盖，也避免整树重绘把滚动位置弹回顶部。 */
    function setAllCollapsed(collapse) {
      if(virtual) {
        collapsed=Object.create(null);
        if(collapse) for(const p of parents) if(p>=0) collapsed[p]=true;
        displayRows();return;
      }
      SF.$$('.node', nav).forEach(function (node) {
        var key = node.getAttribute('data-index');
        var toggle = node.querySelector('.row>.tg');
        if (collapse && toggle) {
          node.classList.add('collapsed');
          if (toggle.tagName === 'BUTTON') toggle.setAttribute('aria-expanded', 'false');
          collapsed[key] = true;
        } else {
          node.classList.remove('collapsed');
          if (toggle && toggle.tagName === 'BUTTON') toggle.setAttribute('aria-expanded', 'true');
          delete collapsed[key];
        }
      });
    }

    return {
      buildFromRoot: buildFromRoot,
      buildFromMarkdown: buildFromMarkdown,
      clear: clear,
      updateActive: updateActive,
      invalidatePositions: invalidatePositions,
      setActive: setActive,
      setQuery: setQuery,
      expandAll: function () { setAllCollapsed(false); },
      collapseAll: function () { setAllCollapsed(true); },
      getQuery: function () { return query; },
      getMode: function () { return mode; },
      getHeadings: function () { return headings; }
    };
  }

  return {
    headingText: headingText,
    headingAt: headingAt,
    collectRoot: collectRoot,
    collectMarkdown: collectMarkdown,
    buildTree: buildTree,
    renderNodes: renderNodes,
    renderNodeList: renderNodeList,
    staticHtml: staticHtml,
    create: create
  };
})();
