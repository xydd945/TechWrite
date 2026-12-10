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
      var node = {
        bk: String(item.bk || ((parent ? parent.bk + '.' : '') + counters[depth])),
        text: text,
        page: isFinite(page) && page > 0 ? page : 0,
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
      var draw = renderer();
      nav.innerHTML = draw && tree.length
        ? draw(tree, { keyAttr: 'data-bk', keyOf: keyOf, levelOf: levelOf, showNumber: false })
        : '';
      if (tree.length) restoreCollapsed();
      syncEmpty();
    }

    function setItems(list, meta) {
      items = Array.isArray(list) ? list.filter(Boolean) : [];
      tree = buildTree(items);
      flat = flatten(tree);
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
        SF.$$('a.active', nav).forEach(function (a) { a.classList.remove('active'); });
      }
      /* 把 Markdown 自己的筛选栏还回去，否则回到标题树后筛选框会是隐藏的。 */
      var parent = nav && nav.parentNode;
      var bar = parent && parent.querySelector ? parent.querySelector('.outline-filter') : null;
      if (bar) bar.style.display = '';
      if (emptyEl && prevEmptyText != null) emptyEl.textContent = prevEmptyText;
    }

    function byBookmark(bk) {
      for (var i = 0; i < flat.length; i++) {
        if (flat[i].bk === bk) return flat[i];
      }
      return null;
    }

    function setActivePage(page) {
      var index = activeForPage(flat, page);
      var bk = index >= 0 ? keyOf(flat[index]) : '';
      if (bk === activeBk) return;
      activeBk = bk;
      if (!nav) return;
      SF.$$('a.active', nav).forEach(function (a) { a.classList.remove('active'); });
      if (!bk) return;
      var link = nav.querySelector('a[data-bk="' + bk + '"]');
      if (!link) return;
      link.classList.add('active');
      expandAncestors(nav, link);
      var row = link.getBoundingClientRect();
      var box = nav.getBoundingClientRect();
      if (row.top < box.top || row.bottom > box.bottom) {
        nav.scrollTop += (row.top + row.height / 2) - (box.top + box.height / 2);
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
