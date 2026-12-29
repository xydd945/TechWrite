/* PDF 书签大纲（大纲面板的第二套上下文，v1.34）。
   渲染/编辑面板是 PDF 时，左侧「大纲」切成书签目录；两套逻辑互不可见：
     - 数据：后端 pypdf 产出的扁平 items → 本模块建树（不碰 Markdown 标题）
     - 身份：书签路径 bk（"1.3.2"），不与 md 的 data-index 混用
     - 折叠/筛选：本模块自持，切回 md 不丢
     - active：由查看器当前页反推「最近已到达的书签」，不参与滚动位置二分
     - 跳转：查看器 goToPage(page)
   解析走后端命令 pdf_outline（带 sidecar 缓存）；命令尚未接入时退化为明确空态，不报错。 */
window.SF.pdfOutline = (function () {
  'use strict';
  var SF = window.SF || {};

  var MAX_LEVEL = 6;
  var MAX_DEPTH = 32;
  var CTX_ATTR = 'data-outline-ctx';
  var EMPTY_PDF = '此 PDF 没有书签';
  var EMPTY_LOADING = '正在读取书签…';
  var EMPTY_UNAVAILABLE = '书签解析未接入';
  var EMPTY_ERROR = '书签解析失败';
  /* 超多书签（几百上千条）时整棵树全部进 DOM，会让大纲面板的高度达到数万像素：
     拖动/伸缩面板时浏览器每帧都要重排整棵书签树（数千个节点），实测帧间隔 60ms+。
     超过阈值后改为窗口化渲染：只生成视口附近的行，上下用占位撑出滚动条。 */
  var VIRTUAL_THRESHOLD = 300;
  const rowSize=()=>32+(SF.panelOptions?.step('files')||0);
  var PAD_TOP = 8;
  var OVERSCAN = 8;

  function levelOf(node) { return Math.min(MAX_LEVEL, (node.depth || 0) + 1); }
  function keyOf(node) { return String(node.bk || ''); }

  /* 深度优先展开：顺序与渲染顺序一致，active 反查依赖这一点。 */
  function flatten(nodes, out) {
    var list = out || [];
    (nodes || []).forEach(function (node) {
      list.push(node);
      flatten(node.children, list);
    });
    return list;
  }

  /* 扁平书签 → 嵌套树。深度跳级（父级缺失）时挂到最近的更浅祖先上，
     不让整棵子树丢失；bk 缺省时按兄弟序号推导（1 / 1.1 / 1.1.2）。 */
  function buildTree(items) {
    var roots = [];
    var stack = [];
    var counters = [];
    (items || []).forEach(function (item, i) {
      if (!item) return;
      var text = String(item.title == null ? '' : item.title).trim();
      if (!text) return;
      var depth = parseInt(item.depth, 10);
      if (!isFinite(depth) || depth < 0) depth = 0;
      if (depth > MAX_DEPTH) depth = MAX_DEPTH;
      if (stack.length > depth) stack.length = depth;
      while (stack.length < depth) stack.push(stack[stack.length - 1]);
      counters.length = depth + 1;
      counters[depth] = (counters[depth] || 0) + 1;
      var parent = depth > 0 ? stack[depth - 1] : null;
      var page = parseInt(item.page, 10);
      var rawDest = item.dest && Array.isArray(item.dest) ? item.dest : null;
      var dest = rawDest && isFinite(parseInt(rawDest[0], 10)) &&
        parseInt(rawDest[0], 10) >= 0 ? rawDest : null;
      var node = {
        bk: String(item.bk || ((parent ? parent.bk + '.' : '') + counters[depth])),
        text: text,
        page: isFinite(page) && page > 0 ? page : 0,
        dest: dest,
        depth: depth,
        index: i,
        children: []
      };
      if (parent) parent.children.push(node); else roots.push(node);
      stack[depth] = node;
    });
    return roots;
  }

  /* 当前页对应的书签：取「页码 ≤ 当前页」里最后一个（最近已到达）。
     提前返回 -1 表示当前页在所有书签之前，不点亮任何一项。 */
  function activeForPage(list, page) {
    var target = parseInt(page, 10);
    if (!isFinite(target) || target < 1) return -1;
    var best = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].page > 0 && list[i].page <= target) best = i;
    }
    return best;
  }

  function normalize(data) {
    var raw = data && Array.isArray(data.items) ? data.items : [];
    var items = raw.map(function (it) {
      if (!it) return null;
      var title = String(it.title == null ? '' : it.title).replace(/\s+/g, ' ').trim();
      if (!title) return null;
      var depth = parseInt(it.depth, 10);
      var page = parseInt(it.page, 10);
      return {
        title: title,
        depth: isFinite(depth) && depth > 0 ? Math.min(depth, MAX_DEPTH) : 0,
        page: isFinite(page) && page > 0 ? page : 0,
        /* 查看器 getOutline 产出的精确目标（命名目标/XYZ 坐标），后端条目没有此字段 */
        dest: Array.isArray(it.dest) ? it.dest : null,
        /* bk 只允许数字与点：它会直接进 [data-bk="…"] 选择器。 */
        bk: String(it.bk || '').replace(/[^0-9.]/g, '')
      };
    }).filter(Boolean);
    return {
      state: items.length ? 'ok' : 'empty',
      items: items,
      pages: parseInt(data && data.pages, 10) || 0,
      error: String((data && data.error) || '')
    };
  }

  /* 取书签：优先后端命令（可跨会话缓存），没有该命令时直接用查看器里已解析的 outline。
     两条路径产出的都是扁平 {title, depth, page}，后续建树/渲染完全一致。 */
  function load(path, viewer) {
    var api = (SF && SF.api) || {};
    var hasBackend = typeof api.pdfOutline === 'function';
    var hasViewer = !!(viewer && typeof viewer.getOutline === 'function');
    if (!hasBackend && hasViewer) {
      return Promise.resolve()
        .then(function () { return viewer.getOutline(); })
        .catch(function (err) {
          /* 页码解析失败不该让整份目录消失：退一步只取标题层级（page 全 0，点击不跳转）。 */
          if (window.console && console.warn) console.warn('[outline] 书签页码解析失败，降级为只列标题：', err);
          if (typeof viewer.getOutline !== 'function') throw err;
          return viewer.getOutline(true);
        })
        .then(function (items) { return normalize({ items: items }); })
        .catch(function (err) {
          if (window.console && console.warn) console.warn('[outline] 书签读取失败：', err);
          return { state: 'error', items: [], error: String((err && err.message) || err || '解析失败') };
        });
    }
    if (!path) return Promise.resolve({ state: 'error', items: [], error: '缺少 PDF 路径' });
    if (!hasBackend) return Promise.resolve({ state: 'unavailable', items: [] });
    return Promise.resolve(api.pdfOutline(path)).then(normalize, function (err) {
      return { state: 'error', items: [], error: String((err && err.message) || err || '解析失败') };
    });
  }

  function expandAncestors(nav, link) {
    var node = link.closest ? link.closest('.node') : null;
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

  function create(options) {
    var opts = options || {};
    var nav = opts.nav;
    var emptyEl = opts.emptyEl;
    var onActivate = opts.onActivate || function () {};
    var items = [];
    var tree = [];
    var flat = [];
    var collapsed = Object.create(null);
    var activeBk = '';
    var failMessage = '';
    var stateKind = 'idle';
    var prevEmptyText = null;
    var virtualMode = false;
    var visibleRows = [];
    var parents = Object.create(null);
    var nodeByBk = Object.create(null);
    let ROW_H=rowSize();
    var winStart = -1;
    var winEnd = -1;
    var rafId = 0;

    function esc(value) {
      if (SF && typeof SF.escapeHtml === 'function') return SF.escapeHtml(value == null ? '' : value);
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function indexBookmarks() {
      parents = Object.create(null);
      nodeByBk = Object.create(null);
      function walk(list, parentBk) {
        (list || []).forEach(function (node) {
          var key = keyOf(node);
          if (parentBk) parents[key] = parentBk;
          nodeByBk[key] = node;
          walk(node.children, key);
        });
      }
      walk(tree, '');
    }

    /* 按折叠状态收集可见行（深度优先，顺序与旧嵌套 DOM 的渲染顺序一致）。 */
    function collectVisible() {
      var rows = [];
      function walk(list, depth) {
        (list || []).forEach(function (node) {
          rows.push({ node: node, depth: depth });
          if (node.children.length && !collapsed[keyOf(node)]) walk(node.children, depth + 1);
        });
      }
      walk(tree, 0);
      return rows;
    }

    function rowHtml(entry) {
      var node = entry.node;
      var level = levelOf(node);
      var key = keyOf(node);
      var keyEsc = esc(key);
      var hasKids = node.children.length > 0;
      var isCollapsed = hasKids && !!collapsed[key];
      var cls = 'node lvl' + level + (hasKids ? '' : ' leaf') + (isCollapsed ? ' collapsed' : '');
      var toggle = hasKids
        ? '<button class="tg" type="button" aria-label="展开或收起" aria-expanded="' + (isCollapsed ? 'false' : 'true') + '"></button>'
        : '<span class="tg"></span>';
      return '<div class="' + cls + '" data-bk="' + keyEsc + '">' +
        '<div class="row" style="--d:' + entry.depth + '">' + toggle +
        '<a class="lvl' + level + (key === activeBk ? ' active' : '') + '" data-bk="' + keyEsc + '" href="#">' +
        esc(node.text) + '</a></div></div>';
    }

    function viewRange() {
      var total = visibleRows.length;
      if (!total) return { start: 0, end: 0 };
      var sc = nav && nav.parentNode;
      var top = 0;
      var height = 800;
      if (sc && typeof sc.getBoundingClientRect === 'function' && typeof nav.getBoundingClientRect === 'function') {
        var scRect = sc.getBoundingClientRect();
        var navRect = nav.getBoundingClientRect();
        height = sc.clientHeight || scRect.height || 800;
        top = Math.max(0, scRect.top - navRect.top);
      }
      var first = Math.floor((top - PAD_TOP) / ROW_H) - OVERSCAN;
      var last = Math.ceil((top + height - PAD_TOP) / ROW_H) + OVERSCAN;
      first = Math.max(0, Math.min(total, first));
      last = Math.max(first, Math.min(total, last));
      return { start: first, end: last };
    }

    function renderVirtual(force) {
      if (!nav) return;
      var range = viewRange();
      if (!force && range.start === winStart && range.end === winEnd) return;
      winStart = range.start;
      winEnd = range.end;
      var html = '';
      for (var i = range.start; i < range.end; i += 1) html += rowHtml(visibleRows[i]);
      var topPad = range.start * ROW_H;
      var bottomPad = (visibleRows.length - range.end) * ROW_H;
      nav.innerHTML =
        (topPad > 0 ? '<div class="toc-vpad" style="height:' + topPad + 'px"></div>' : '') +
        html +
        (bottomPad > 0 ? '<div class="toc-vpad" style="height:' + bottomPad + 'px"></div>' : '');
    }

    function refreshRows() {
      visibleRows = collectVisible();
    }

    function onScroll() {
      if (!virtualMode || rafId || !nav) return;
      if (nav.getAttribute(CTX_ATTR) !== 'pdf' || !nav.classList.contains('toc-virtual')) return;
      var schedule = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : function (fn) { return setTimeout(fn, 16); };
      rafId = schedule(function () {
        rafId = 0;
        if (virtualMode && nav.getAttribute(CTX_ATTR) === 'pdf' && nav.classList.contains('toc-virtual')) {
          renderVirtual(false);
        }
      });
    }

    var scrollHost = nav && nav.parentNode && typeof nav.parentNode.addEventListener === 'function'
      ? nav.parentNode
      : null;
    if (scrollHost) scrollHost.addEventListener('scroll', onScroll, { passive: true });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onScroll);
      window.document?.addEventListener?.('sf:panel-options',e=>{
        if(e.detail?.id!=='files'||ROW_H===rowSize())return;
        const old=ROW_H;
        ROW_H=rowSize();
        if(!virtualMode || !scrollHost || nav.getAttribute(CTX_ATTR)!=='pdf')return;
        const pos=scrollHost.scrollTop/old;
        renderVirtual(true);
        scrollHost.scrollTop=pos*ROW_H;
        onScroll();
      });
    }

    function renderer() {
      return SF.outline && typeof SF.outline.renderNodeList === 'function'
        ? SF.outline.renderNodeList
        : null;
    }

    function hideMarkdownFilter() {
      var parent = nav && nav.parentNode;
      if (!parent) return;
      var bar = parent.querySelector('.outline-filter');
      if (bar) bar.style.display = 'none';
    }

    function emptyText() {
      if (stateKind === 'loading') return EMPTY_LOADING;
      /* 失败态把原因带出来：否则只剩一句「解析失败」，现场无法定位。 */
      if (stateKind === 'error') return EMPTY_ERROR + (failMessage ? '：' + failMessage : '');
      if (stateKind === 'unavailable') return EMPTY_UNAVAILABLE;
      return EMPTY_PDF;
    }

    function syncEmpty() {
      if (!emptyEl) return;
      if (prevEmptyText == null) prevEmptyText = emptyEl.textContent;
      var show = flat.length === 0;
      emptyEl.style.display = show ? 'block' : 'none';
      emptyEl.textContent = show ? emptyText() : prevEmptyText;
    }

    function restoreCollapsed() {
      SF.$$('.node', nav).forEach(function (node) {
        if (collapsed[node.getAttribute('data-bk')]) node.classList.add('collapsed');
      });
    }

    function render() {
      activeBk = '';
      if (!nav) return;
      hideMarkdownFilter();
      nav.setAttribute(CTX_ATTR, 'pdf');
      if (flat.length > VIRTUAL_THRESHOLD) {
        virtualMode = true;
        nav.classList.add('toc-virtual');
        winStart = -1;
        winEnd = -1;
        refreshRows();
        renderVirtual(true);
      } else {
        virtualMode = false;
        nav.classList.remove('toc-virtual');
        var draw = renderer();
        nav.innerHTML = draw && tree.length
          ? draw(tree, { keyAttr: 'data-bk', keyOf: keyOf, levelOf: levelOf, showNumber: false })
          : '';
        if (tree.length) restoreCollapsed();
      }
      syncEmpty();
    }

    function setItems(list, meta) {
      items = Array.isArray(list) ? list.filter(Boolean) : [];
      tree = buildTree(items);
      flat = flatten(tree);
      indexBookmarks();
      failMessage = '';
      stateKind = flat.length ? 'ok' : 'empty';
      render();
      if (meta && meta.page) setActivePage(meta.page);
    }

    function fail(kind, message) {
      items = [];
      tree = [];
      flat = [];
      failMessage = String(message || '').replace(/\s+/g, ' ').slice(0, 80);
      stateKind = kind === 'unavailable' ? 'unavailable' : 'error';
      render();
    }

    function loading() {
      items = [];
      tree = [];
      flat = [];
      failMessage = '';
      stateKind = 'loading';
      render();
    }

    /* 进入 PDF 上下文：DOM 可能刚被 Markdown 大纲写过，这里按已有数据重建一次
       （不重新解析文件）；还没有数据就先摆「正在读取书签…」。 */
    function activate() {
      if (nav) nav.setAttribute(CTX_ATTR, 'pdf');
      if (flat.length) render();
      else { stateKind = 'loading'; render(); }
    }

    /* 让位给 Markdown 大纲：清选中态、还原空态文案，DOM 交给 md 自己重建。 */
    function detach() {
      activeBk = '';
      stateKind = 'idle';
      if (nav) {
        nav.removeAttribute(CTX_ATTR);
        nav.classList.remove('toc-virtual');
        SF.$$('a.active', nav).forEach(function (a) { a.classList.remove('active'); });
      }
      /* 把 Markdown 自己的筛选栏还回去，否则回到标题树后筛选框会是隐藏的。 */
      var parent = nav && nav.parentNode;
      var bar = parent && parent.querySelector ? parent.querySelector('.outline-filter') : null;
      if (bar) bar.style.display = '';
      if (emptyEl && prevEmptyText != null) emptyEl.textContent = prevEmptyText;
    }

    function byBookmark(bk) {
      return nodeByBk[bk] || null;
    }

    function setActivePage(page) {
      if(SF.fileOutline?.following()===false)return;
      var index = activeForPage(flat, page);
      var bk = index >= 0 ? keyOf(flat[index]) : '';
      if (bk === activeBk) return;
      activeBk = bk;
      if (!nav) return;
      if (virtualMode) {
        if (bk) {
          /* 折叠的祖先先展开，保证目标行在可见行里。 */
          var p = parents[bk];
          while (p) {
            delete collapsed[p];
            p = parents[p];
          }
        }
        refreshRows();
        winStart = -1;
        winEnd = -1;
        renderVirtual(true);
        if (!bk) return;
        var rowIndex = -1;
        for (var r = 0; r < visibleRows.length; r += 1) {
          if (keyOf(visibleRows[r].node) === bk) { rowIndex = r; break; }
        }
        var sc = nav.parentNode;
        if (rowIndex < 0 || !sc || typeof sc.getBoundingClientRect !== 'function') return;
        var navRect = nav.getBoundingClientRect();
        var scRect = sc.getBoundingClientRect();
        var viewH = sc.clientHeight || scRect.height || 0;
        var rowCenter = navRect.top + PAD_TOP + rowIndex * ROW_H + ROW_H / 2;
        if (rowCenter < scRect.top + ROW_H || rowCenter > scRect.top + viewH - ROW_H) {
          sc.scrollTop += rowCenter - (scRect.top + viewH / 2);
          winStart = -1;
          winEnd = -1;
          renderVirtual(true);
        }
        return;
      }
      SF.$$('a.active', nav).forEach(function (a) { a.classList.remove('active'); });
      if (!bk) return;
      var link = nav.querySelector('a[data-bk="' + bk + '"]');
      if (!link) return;
      link.classList.add('active');
      expandAncestors(nav, link);
      var row = link.getBoundingClientRect();
      var box = nav.parentNode.getBoundingClientRect();
      if (row.top < box.top || row.bottom > box.bottom) {
        nav.parentNode.scrollTop += (row.top + row.height / 2) - (box.top + box.height / 2);
      }
    }

    if (nav) {
      nav.addEventListener('click', function (event) {
        /* 只在 PDF 上下文里接管；md 上下文下这里一律不处理。 */
        if (nav.getAttribute(CTX_ATTR) !== 'pdf') return;
        var toggle = event.target.closest ? event.target.closest('.tg') : null;
        if (toggle && toggle.tagName === 'BUTTON') {
          event.preventDefault();
          var nodeEl = toggle.closest('.node');
          if (!nodeEl) return;
          nodeEl.classList.toggle('collapsed');
          toggle.setAttribute('aria-expanded', nodeEl.classList.contains('collapsed') ? 'false' : 'true');
          var bkKey = nodeEl.getAttribute('data-bk');
          if (nodeEl.classList.contains('collapsed')) collapsed[bkKey] = true;
          else delete collapsed[bkKey];
          if (virtualMode) {
            refreshRows();
            winStart = -1;
            winEnd = -1;
            renderVirtual(true);
          }
          return;
        }
        var link = event.target.closest ? event.target.closest('a[data-bk]') : null;
        if (!link) return;
        event.preventDefault();
        var item = byBookmark(link.getAttribute('data-bk'));
        if (item) onActivate(item, 'pdf');
      });
    }

    /* 右键菜单：整树展开/折叠，与 Markdown 大纲的交互一致（就地改 DOM + 同步 collapsed 表）。 */
    function setAllCollapsed(collapse) {
      if (!nav) return;
      if (virtualMode) {
        flat.forEach(function (node) {
          var key = keyOf(node);
          if (collapse && node.children && node.children.length) collapsed[key] = true;
          else delete collapsed[key];
        });
        refreshRows();
        winStart = -1;
        winEnd = -1;
        renderVirtual(true);
        return;
      }
      SF.$$('.node', nav).forEach(function (node) {
        var key = node.getAttribute('data-bk');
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
      activate: activate,
      detach: detach,
      setItems: setItems,
      fail: fail,
      loading: loading,
      clear: function () { setItems([], null); },
      expandAll: function () { setAllCollapsed(false); },
      collapseAll: function () { setAllCollapsed(true); },
      setActivePage: setActivePage,
      getItems: function () { return items; },
      getActive: function () { return activeBk; },
      getState: function () { return stateKind; }
    };
  }

  return {
    buildTree: buildTree,
    flatten: flatten,
    activeForPage: activeForPage,
    levelOf: levelOf,
    normalize: normalize,
    load: load,
    create: create
  };
})();
