/* TechWriter — pdf.js 自绘 PDF 查看器。
 *
 * 为什么不用 Chromium 内嵌 <iframe> 阅读器：Tauri 的 asset 协议不提供 Range
 * 响应，内嵌阅读器会白屏；而且 iframe 内部不可编程，应用里的查找组件拿不到
 * 全文。这里用 pdf.js 自己画 canvas + 文本层：
 *   - 页面按视口懒渲染（滚动时二分定位可视页，前后各预渲染约 800px），
 *     页数多时不会一次性画完所有页，也不在每帧遍历全部页壳；
 *   - 文本层用 pdfjsLib.renderTextLayer 摆放透明 span，搜索在页文本字符串上
 *     做匹配，命中后把对应 span 的局部文字包进 .pdf-hit，滚动到眼前；
 *   - canvas 按 devicePixelRatio 放大，CSS 尺寸仍用逻辑像素，HiDPI 不糊。
 *   - 跳转历史：页内链接 / 书签 / 页码 / 查找命中在跳转前记录视图（页码 + 滚动位置 + 缩放），
 *     最多保留 HISTORY_LIMIT 步；工具栏 ↶ 或 Alt+← 回撤到上一个视图。
 *
 * 本文件是 classic script（无模块/无打包器），只通过 window.SF.pdf 暴露
 * create()。pdfjsLib 由 vendor/pdfjs/pdf.min.js 提供。
 *
 * 异步搜索约定：文本提取在文档打开后后台预取；若 search() 调用时还没提取完，
 * 先同步返回 {count:0, index:-1}，提取完成后自动补算，并通过实例上的
 * onResultsChanged({count, index, query, error}) 通知一次（可选实现）。
 */
window.SF = window.SF || {};

window.SF.pdf = (function () {
  /* 页面两侧留白：只留 2px 给阴影，视觉上等于贴边。原来写死 48，暗色下就是一圈很厚的外框。 */
  var PDF_GUTTER = 2;
  'use strict';

  /* 资源基准目录：取本脚本自身地址里的 ui/ 目录，而不是页面目录。
     这样测试页放在仓库外层 .tmp-build/ 时也能定位到 ui/vendor/pdfjs/。 */
  var APP_BASE = (function () {
    try {
      var src = document.currentScript && document.currentScript.src;
      if (src) {
        var m = /^(.*\/)js\/[^/]*$/.exec(src);
        if (m) return m[1];
        return src.replace(/[^/]*$/, '');
      }
    } catch (err) { /* 忽略：退回文档目录 */ }
    return document.baseURI;
  })();

  var WORKER_REL = 'vendor/pdfjs/pdf.worker.min.js';
  var CMAP_REL = 'vendor/pdfjs/cmaps/';
  var FONT_REL = 'vendor/pdfjs/standard_fonts/';

  /* 缩放不再使用 25%–400% 的硬限制：交互上可自由缩放，仅保留极端安全边界
     （0.1%–100000%），防止 CSS 像素尺寸溢出与浮点退化。 */
  var MIN_SCALE = 0.001;
  var MAX_SCALE = 1000;
  var PAGE_GAP = 18;
  var MAX_MATCHES = 20000;
  var HISTORY_LIMIT = 100;
  /* 单页位图（canvas 后备存储）上限：极端放大时按 CSS 拉伸显示已有位图，
     限制显存/内存占用与绘制耗时，避免大尺寸 canvas 卡死。 */
  var MAX_CANVAS_DIM = 4096;
  var MAX_CANVAS_AREA = 12 * 1024 * 1024;
  /* 滚轮连续缩放时先只做布局与旧位图拉伸，停下后再按最终比例重建清晰位图。 */
  var ZOOM_RERENDER_DELAY = 120;
  /* 页面几何：.pdfv-page 之间固定 8px 间距、.pdfv-pages 底部 8px padding（最后一页无下边距）。
     用前缀和缓存每页顶边位置，跳转 / 缩放 / 滚动定位都不再读 DOM offsetTop，
     巨型 PDF 不必为一次定位触发整篇 500+ 页壳的布局计算。 */
  var PAGE_MARGIN = 8;
  /* 巨文档渲染窗口：视口内最多同时渲染 8 页，前后各最多预取 2 页；
     已经渲染过的页按 LRU 保留有限张位图（数量 + 像素双重上限），
     滚远后及时释放 canvas，避免一路翻页累积几百张 canvas 把显存撑爆。 */
  var MAX_VISIBLE_RENDER = 8;
  var PREFETCH_PER_SIDE = 1;
  var MAX_CACHED_PAGES = 12;
  var MAX_CACHE_PIXELS = 36 * 1024 * 1024;
  /* 视口外再多保留几页位图：回滚/来回翻页命中缓存不白屏，更远的页立即释放。 */
  var CACHE_RETAIN_PAGES = 6;
  /* 后台全文提取：2 条链并发，但只在渲染队列空闲时发请求，
     避免把 jump 目标页的 getPage / page.render 排在大量文本提取后面。 */
  var PREFETCH_WORKERS = 2;
  var PREFETCH_WAIT_MS = 60;
  /* 同时进行的 page.render 上限（canvas 分配 + 主线程绘制节流）。 */
  var RENDER_CONCURRENCY = 2;
  /* .pdfv-pages 底部 padding（与 pdfview.css 保持一致）。 */
  var PAD = 8;

  var WORKER_SETUP = null;
  var WORKER_BLOB = '';

  function vendorUrl(rel) {
    try { return new URL(rel, APP_BASE).href; } catch (err) { return APP_BASE + rel; }
  }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function isAbortError(err) {
    if (!err) return false;
    return err.name === 'AbortException' ||
      err.name === 'RenderingCancelledException' ||
      /cancelled|canceled|destroyed/i.test(String(err.message || ''));
  }

  function readBytesXHR(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      var timer = 0;
      var settled = false;
      function finish(ok, value) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (ok) resolve(value);
        else reject(value);
      }
      xhr.open('GET', url, true);
      xhr.responseType = 'arraybuffer';
      xhr.onload = function () {
        if (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) finish(true, xhr.response);
        else finish(false, new Error('HTTP ' + xhr.status));
      };
      xhr.onerror = function () { finish(false, new Error('读取失败：' + url)); };
      /* file:// 下 Chromium 的 XHR 可能既不 load 也不 error，必须有超时兜底。 */
      timer = setTimeout(function () {
        try { xhr.abort(); } catch (err) {}
        finish(false, new Error('读取超时：' + url));
      }, timeoutMs || 3000);
      xhr.send();
    });
  }

  /* pdf.js worker 选址：
     - 正常 Web/asset 协议：workerSrc 指向 ui/vendor/pdfjs 下的真实文件；
     - file://：Chromium 的 fetch(file://) 会挂起，new Worker(file://) 也不可用；
       改用 XHR 读 worker 脚本（--allow-file-access-from-files 下可读）包成 blob；
       若 XHR 也失败，就交给 pdf.js 的 fake worker（它用 <script> 加载同一地址）。 */
  function setupWorker() {
    if (WORKER_SETUP) return WORKER_SETUP;
    WORKER_SETUP = new Promise(function (resolve) {
      var lib = window.pdfjsLib;
      if (!lib) { resolve(); return; }
      var src = vendorUrl(WORKER_REL);
      if (location.protocol !== 'file:') {
        lib.GlobalWorkerOptions.workerSrc = src;
        resolve();
        return;
      }
      readBytesXHR(src).then(function (buffer) {
        if (!WORKER_BLOB) {
          WORKER_BLOB = URL.createObjectURL(new Blob([buffer], { type: 'text/javascript' }));
        }
        lib.GlobalWorkerOptions.workerSrc = WORKER_BLOB;
        resolve();
      }).catch(function () {
        lib.GlobalWorkerOptions.workerSrc = src;
        resolve();
      });
    });
    return WORKER_SETUP;
  }

  function create(container, opts) {
    opts = opts || {};
    var title = opts.title || 'PDF';

    var root = h('div', 'pdf-viewer');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'PDF 阅读器：' + title);
    root.tabIndex = -1;

    /* ---------- 工具条 ---------- */
    var bar = h('div', 'pdfv-bar');
    var titleEl = h('div', 'pdfv-title', title);
    titleEl.title = title;
    bar.appendChild(titleEl);

    var historyGroup = h('div', 'pdfv-group');
    var backBtn = h('button', 'pdfv-btn pdfv-back', '↶');
    backBtn.type = 'button';
    backBtn.disabled = true;
    backBtn.title = '没有可返回的跳转位置（Alt+←）';
    backBtn.setAttribute('aria-label', '返回上一次跳转位置');
    historyGroup.appendChild(backBtn);
    bar.appendChild(historyGroup);

    var navGroup = h('div', 'pdfv-group');
    var prevPageBtn = h('button', 'pdfv-btn', '‹');
    prevPageBtn.type = 'button';
    prevPageBtn.title = '上一页';
    prevPageBtn.setAttribute('aria-label', '上一页');
    var pageBox = h('span', 'pdfv-pagebox');
    var pageInput = document.createElement('input');
    pageInput.className = 'pdfv-page-input';
    pageInput.type = 'text';
    pageInput.inputMode = 'numeric';
    pageInput.value = '-';
    pageInput.disabled = true;
    pageInput.setAttribute('aria-label', '当前页码，回车跳转');
    var totalEl = h('span', 'pdfv-total', '/ -');
    pageBox.appendChild(pageInput);
    pageBox.appendChild(totalEl);
    var nextPageBtn = h('button', 'pdfv-btn', '›');
    nextPageBtn.type = 'button';
    nextPageBtn.title = '下一页';
    nextPageBtn.setAttribute('aria-label', '下一页');
    navGroup.appendChild(prevPageBtn);
    navGroup.appendChild(pageBox);
    navGroup.appendChild(nextPageBtn);
    bar.appendChild(navGroup);

    var zoomGroup = h('div', 'pdfv-group');
    var zoomOutBtn = h('button', 'pdfv-btn', '−');
    zoomOutBtn.type = 'button';
    zoomOutBtn.title = '缩小';
    zoomOutBtn.setAttribute('aria-label', '缩小');
    var zoomLabel = h('span', 'pdfv-zoom', '100%');
    var zoomInBtn = h('button', 'pdfv-btn', '+');
    zoomInBtn.type = 'button';
    zoomInBtn.title = '放大';
    zoomInBtn.setAttribute('aria-label', '放大');
    var fitBtn = h('button', 'pdfv-btn pdfv-fit', '适应宽度');
    fitBtn.type = 'button';
    fitBtn.title = '适应宽度';
    zoomGroup.appendChild(zoomOutBtn);
    zoomGroup.appendChild(zoomLabel);
    zoomGroup.appendChild(zoomInBtn);
    zoomGroup.appendChild(fitBtn);
    bar.appendChild(zoomGroup);

    var openBtn = h('button', 'pdfv-btn pdfv-open', '用系统程序打开');
    openBtn.type = 'button';
    openBtn.title = '交给系统默认 PDF 程序打开';
    bar.appendChild(openBtn);

    /* ---------- 滚动区 ---------- */
    var scroller = h('div', 'pdfv-scroll');
    scroller.tabIndex = 0;
    scroller.setAttribute('aria-label', 'PDF 页面滚动区');
    var pagesEl = h('div', 'pdfv-pages');
    var statusEl = h('div', 'pdfv-status');
    scroller.appendChild(pagesEl);
    scroller.appendChild(statusEl);

    root.appendChild(bar);
    root.appendChild(scroller);
    container.appendChild(root);

    var state = {
      destroyed: false,
      doc: null,
      loading: null,
      retried: false,
      numPages: 0,
      baseSize: null,
      scale: 1,
      fitMode: true,
      pageStates: [],
      activePages: [],
      resizeObserver: null,
      currentPage: 0,
      textPromise: null,
      readyPages: 0,
      allTextReady: false,
      textError: null,
      search: null,
      searchSeq: 0,
      pendingSeq: 0,
      history: [],
      zoomSettling: false,
      refreshTimer: 0,
      resizeRaf: 0,
      resizeTimer: 0,
      resizeDirty: false,
      geoPrefix: [],
      geoMaxBaseW: 0,
      renderQueue: [],
      runningRender: null,
      prefetchWaiters: [],
      cacheClock: 0,
      destinationCache: {},
      pageIndexCache: {},
      destViewports: {},
      outlinePromise: null,
      outlineFor: null,
      pageMeta: {},
      cachesCleared: 0,
      visibleIndices: [],
      visibleRange: { first: -1, last: -1 }
    };

    var inst = {
      kind: 'pdf',
      el: root,
      canReplace: false,      // PDF 只读
      /* 仅在 search() 因文本未提取完而先返回 0/-1 时补发一次。 */
      onResultsChanged: null,
      destroy: destroy,
      search: search,
      next: next,
      prev: prev,
      clear: clear,
      focus: focus,
      /* 划词在文本层里选，Ctrl+F 时把它当成查询词 */
      selection: function () {
        try {
          var sel = window.getSelection();
          if (sel && sel.rangeCount && !sel.isCollapsed && root.contains(sel.anchorNode)) return sel.toString();
        } catch (err) { /* ignore */ }
        return '';
      },
      /* 供大纲书签跳页与页码联动使用（两处都按 1-based 页码，与 UI 页码框一致）。 */
      goToPage: goToPage,
      /* 页内链接（/Dest）跳转：命名目标或显式目标数组，解析到页与页内位置。 */
      goToDestination: goToDestination,
      /* 跳转回撤：回到上一次跳转前的页 / 滚动位置 / 缩放；空栈返回 false。 */
      goBack: goBack,
      canGoBack: function () { return state.history.length > 0; },
      getHistoryDepth: function () { return state.history.length; },
      getScale: function () { return state.scale; },
      getPage: function () { return state.currentPage + 1; },
      /* 书签目录：大纲面板在 PDF 上下文里用它，不走后端解析也不再读文件。 */
      getOutline: getOutline,
      onPageChanged: null,
      /* 文档解析完成（第一页就绪）后触发一次：大纲面板靠它补读书签，
         否则查看器实例先有、doc 后到，书签会读到空文档。 */
      onDocumentReady: null
    };

    /* ---------- 工具函数 ---------- */
    function setStatus(text, hidden) {
      if (text != null) statusEl.textContent = text;
      statusEl.hidden = !!hidden;
    }
    function showFail(err) {
      var msg = err && err.message ? err.message : String(err || '未知错误');
      statusEl.className = 'pdfv-status pdfv-failed';
      statusEl.hidden = false;
      statusEl.textContent = '';
      statusEl.appendChild(h('div', 'pdfv-error-title', 'PDF 预览加载失败'));
      statusEl.appendChild(h('div', 'pdfv-error-msg', msg));
      if (typeof opts.onNeedSystemOpen === 'function') {
        var open = h('button', 'pdfv-btn', '用系统程序打开');
        open.type = 'button';
        open.addEventListener('click', function () { opts.onNeedSystemOpen(); });
        statusEl.appendChild(open);
      }
      pageInput.disabled = true;
      prevPageBtn.disabled = true;
      nextPageBtn.disabled = true;
    }

    function openSystem() {
      if (typeof opts.onNeedSystemOpen === 'function') {
        try { opts.onNeedSystemOpen(); } catch (err) { /* 调用方自己处理提示 */ }
      }
    }
    openBtn.addEventListener('click', openSystem);
    backBtn.addEventListener('click', function () { goBack(); });
    root.addEventListener('keydown', function (event) {
      if (!event.altKey || event.key !== 'ArrowLeft') return;
      if (!state.history.length) return;
      event.preventDefault();
      event.stopPropagation();
      goBack();
    });
    prevPageBtn.addEventListener('click', function () { stepPage(-1); });
    nextPageBtn.addEventListener('click', function () { stepPage(1); });
    pageInput.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      goToPage(pageInput.value);
      pageInput.blur();
    });
    pageInput.addEventListener('blur', function () {
      if (state.pageStates.length) pageInput.value = String(state.currentPage + 1);
    });
    zoomOutBtn.addEventListener('click', function () {
      state.fitMode = false;
      applyScale(state.scale / 1.15);
    });
    zoomInBtn.addEventListener('click', function () {
      state.fitMode = false;
      applyScale(state.scale * 1.15);
    });
    fitBtn.addEventListener('click', function () { fitToWidth(); });

    function updateZoomLabel() {
      var pct = state.scale * 100;
      if (pct >= 10) zoomLabel.textContent = Math.round(pct) + '%';
      else if (pct >= 1) zoomLabel.textContent = (Math.round(pct * 10) / 10) + '%';
      else zoomLabel.textContent = (Math.round(pct * 100) / 100) + '%';
    }

    function buildPageShells() {
      pagesEl.innerHTML = '';
      state.pageStates = [];
      var fragment = document.createDocumentFragment();
      var base = state.baseSize || { width: 612, height: 792 };
      for (var i = 0; i < state.numPages; i += 1) {
        var shell = h('div', 'pdfv-page');
        shell.setAttribute('data-page', String(i + 1));
        shell.setAttribute('aria-label', '第 ' + (i + 1) + ' 页');
        /* 页壳的排版尺寸交给 CSS calc(var(--pdfv-base-w) * var(--pdfv-scale))，
           缩放时只改容器上一个变量，不再逐页写 style.width/height。 */
        shell.style.setProperty('--pdfv-base-w', base.width + 'px');
        shell.style.setProperty('--pdfv-base-h', base.height + 'px');
        fragment.appendChild(shell);
        state.pageStates.push({
          index: i,
          el: shell,
          baseWidth: base.width,
          baseHeight: base.height,
          textContent: null,
          textPromise: null,
          textError: null,
          items: null,
          starts: null,
          pageText: '',
          canvas: null,
          textLayer: null,
          linkLayer: null,
          textDivs: [],
          painted: {},
          rendered: false,
          stale: false,
          renderedScale: 0,
          rendering: false,
          renderPromise: null,
          renderTask: null,
          textTask: null,
          textScale: 0,
          linkScale: 0,
          lastUsed: 0,
          epoch: 0,
          active: false,
          shellW: base.width,
          shellH: base.height
        });
      }
      pagesEl.appendChild(fragment);
      rebuildGeometry();
    }

    function syncShellSize(st) {
      var w = st.baseWidth || (state.baseSize && state.baseSize.width) || 612;
      var ht = st.baseHeight || (state.baseSize && state.baseSize.height) || 792;
      var changed = false;
      if (st.shellW !== w) {
        st.shellW = w;
        st.el.style.setProperty('--pdfv-base-w', w + 'px');
        changed = true;
      }
      if (st.shellH !== ht) {
        st.shellH = ht;
        st.el.style.setProperty('--pdfv-base-h', ht + 'px');
        changed = true;
      }
      if (changed) rebuildGeometry();
    }

    /* 一次写入全文档的缩放比例：各页的 width/height 由 CSS calc() 继承换算，
       巨型 PDF 缩放 / 适应宽度时不再产生 O(页数) 的内联样式写入与重排。 */
    function layoutPages() {
      pagesEl.style.setProperty('--pdfv-scale', String(state.scale));
    }

    /* ---------- 页面几何缓存（纯计算，不读 DOM 布局） ----------
       每页顶边 = 前面所有页基础高度之和 × scale + 序号 × 8px 间距；
       整篇高度 = 基础高度之和 × scale + 页数 × 8px（页间 8px + 底部 8px padding）。
       跳转 / 滚动定位 / 可视窗口判定全部走这里，避免对 500+ 页壳做 offsetTop 读取。 */
    function rebuildGeometry() {
      var list = state.pageStates || [];
      var n = list.length;
      var base = state.baseSize || { width: 612, height: 792 };
      var prefix = new Array(n + 1);
      prefix[0] = 0;
      var acc = 0;
      var maxW = 0;
      for (var i = 0; i < n; i += 1) {
        var st = list[i];
        var w = st.baseWidth || base.width;
        var ht = st.baseHeight || base.height;
        if (w > maxW) maxW = w;
        acc += ht;
        prefix[i + 1] = acc;
      }
      state.geoPrefix = prefix;
      state.geoMaxBaseW = maxW || base.width;
    }

    function baseHeightOf(st) {
      return (st && st.baseHeight) || (state.baseSize && state.baseSize.height) || 792;
    }

    function baseWidthOf(st) {
      return (st && st.baseWidth) || (state.baseSize && state.baseSize.width) || 612;
    }

    function pageTop(index) {
      var prefix = state.geoPrefix;
      var baseSum = prefix && prefix[index] != null ? prefix[index] : 0;
      return baseSum * state.scale + index * PAGE_MARGIN;
    }

    function pageHeight(index) {
      var st = state.pageStates[index];
      return Math.max(1, baseHeightOf(st) * state.scale);
    }

    function pageWidth(index) {
      var st = state.pageStates[index];
      return Math.max(1, baseWidthOf(st) * state.scale);
    }

    function pageLeft(index) {
      var w = pageWidth(index);
      var cw = scroller.clientWidth;
      return w < cw ? (cw - w) / 2 : 0;
    }

    function totalContentHeight() {
      var n = state.pageStates.length;
      if (!n) return 0;
      var prefix = state.geoPrefix;
      var baseSum = prefix && prefix[n] != null ? prefix[n] : 0;
      return baseSum * state.scale + n * PAGE_MARGIN + PAD;
    }

    function maxScrollTop() {
      return Math.max(0, totalContentHeight() - scroller.clientHeight);
    }

    function maxScrollLeft() {
      var widest = (state.geoMaxBaseW || (state.baseSize && state.baseSize.width) || 612) * state.scale;
      return Math.max(0, widest - scroller.clientWidth);
    }

    /* 用滚动位置反查当前页：以视口上方 1/3 处作为探针，按页顶坐标二分。 */
    function pageAtScroll() {
      var list = state.pageStates;
      if (!list.length) return 0;
      var probe = scroller.scrollTop + Math.min(120, scroller.clientHeight * 0.3);
      var lo = 0;
      var hi = list.length - 1;
      var ans = 0;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (pageTop(mid) <= probe) { ans = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      return ans;
    }

    function pageRatio(index) {
      if (!state.pageStates[index]) return 0;
      var height = pageHeight(index);
      return clamp((scroller.scrollTop - pageTop(index) + 12) / height, 0, 1);
    }

    function restoreScroll(index, ratio) {
      if (!state.pageStates[index]) return;
      scroller.scrollTop = Math.max(0, pageTop(index) + ratio * pageHeight(index) - 12);
    }

    /* ---------- 跳转历史（回撤） ---------- */
    function viewSnapshot() {
      return {
        page: pageAtScroll(),
        top: Math.round(scroller.scrollTop),
        left: Math.round(scroller.scrollLeft),
        scale: state.scale,
        fitMode: !!state.fitMode
      };
    }

    function sameView(a, b) {
      return a.page === b.page &&
        Math.abs(a.top - b.top) < 1 &&
        Math.abs(a.left - b.left) < 1 &&
        Math.abs(a.scale - b.scale) < 0.0005;
    }

    function updateBackButton() {
      var depth = state.history.length;
      backBtn.disabled = depth === 0;
      backBtn.title = depth
        ? ('返回上一次跳转位置（Alt+←，可回退 ' + depth + ' 步）')
        : '没有可返回的跳转位置（Alt+←）';
      backBtn.setAttribute('aria-label', depth
        ? ('返回上一次跳转位置，可回退 ' + depth + ' 步')
        : '返回上一次跳转位置');
    }

    /* origin='search' 的同一次查找会话只在第一次跳转前入栈一次，
       避免输入查询词时每个字符都把中间位置压进历史。 */
    function pushHistory(origin) {
      var snap = viewSnapshot();
      snap.origin = origin || 'nav';
      var last = state.history[state.history.length - 1];
      if (last && sameView(last, snap)) return false;
      if (snap.origin === 'search' && last && last.origin === 'search') return false;
      state.history.push(snap);
      if (state.history.length > HISTORY_LIMIT) state.history.splice(0, state.history.length - HISTORY_LIMIT);
      updateBackButton();
      return true;
    }

    function goBack() {
      if (state.destroyed || !state.history.length) return false;
      var snap = state.history.pop();
      updateBackButton();
      if (!state.pageStates.length) return false;
      var index = clamp(snap.page || 0, 0, state.pageStates.length - 1);
      if (Math.abs(state.scale - snap.scale) >= 0.0005) applyScale(snap.scale);
      state.fitMode = !!snap.fitMode;
      var maxTop = maxScrollTop();
      var maxLeft = maxScrollLeft();
      scroller.scrollTop = clamp(snap.top, 0, maxTop);
      scroller.scrollLeft = clamp(snap.left, 0, maxLeft);
      state.currentPage = index;
      pageInput.value = String(index + 1);
      renderPage(index, true);
      if (typeof inst.onPageChanged === 'function') inst.onPageChanged(index + 1);
      return true;
    }

    function updateCurrentPage() {
      if (!state.pageStates.length) return;
      var index = pageAtScroll();
      var changed = index !== state.currentPage;
      state.currentPage = index;
      if (document.activeElement !== pageInput) pageInput.value = String(index + 1);
      if (changed && typeof inst.onPageChanged === 'function') inst.onPageChanged(index + 1);
    }

    function goToPage(number) {
      if (!state.pageStates.length) return;
      var n = parseInt(number, 10);
      if (!isFinite(n)) return;
      n = clamp(n - 1, 0, state.pageStates.length - 1);
      var targetTop = Math.max(0, pageTop(n) - 8);
      if (n !== pageAtScroll() || Math.abs(scroller.scrollTop - targetTop) >= 1) pushHistory('nav');
      scroller.scrollTop = targetTop;
      state.currentPage = n;
      pageInput.value = String(n + 1);
      renderPage(n, true);
      renderNearby();
      if (typeof inst.onPageChanged === 'function') inst.onPageChanged(n + 1);
    }

    /* 页内跳转（链接注解的 /Dest）：把命名目标或显式目标解析成页索引 + 页内偏移。
       目标数组形如 [页引用, {name:'XYZ', left, top, zoom}] 或旧式 [页引用, 'XYZ', left, top, zoom]，
       坐标是 PDF 用户空间（原点在页面左下角），用 viewport 换算成 CSS 像素。 */
    function resolveDestination(dest) {
      var doc = state.doc;
      if (!doc || dest == null) return Promise.resolve(null);
      try {
        if (typeof dest === 'string') {
          if (typeof doc.getDestination !== 'function') return Promise.resolve(null);
          return Promise.resolve(doc.getDestination(dest)).then(function (arr) {
            return Array.isArray(arr) ? arr : null;
          }, function () { return null; });
        }
        return Promise.resolve(Array.isArray(dest) ? dest : null);
      } catch (err) {
        return Promise.resolve(null);
      }
    }

    function destinationPageIndex(ref) {
      var doc = state.doc;
      if (ref == null) return Promise.resolve(-1);
      if (typeof ref === 'number') return Promise.resolve(isFinite(ref) ? ref : -1);
      if (typeof doc.getPageIndex !== 'function') return Promise.resolve(-1);
      return Promise.resolve()
        .then(function () { return doc.getPageIndex(ref); })
        .then(function (index) { return typeof index === 'number' ? index : -1; }, function () { return -1; });
    }

    function destinationScrollOffset(arr, viewport) {
      var mode = arr[1];
      var name = mode && typeof mode === 'object' ? mode.name : mode;
      var left = null;
      var top = null;
      /* pdf.js 从 worker 结构化克隆过来的显式目标形如 [{num,gen}, {name:'XYZ'}, left, top, zoom]：
         view 名是只带 name 属性的 Name 对象，坐标在数组后续位置；
         也有已解析成 {name,left,top} 的对象形态。两种都兼容。 */
      var objMode = !!mode && typeof mode === 'object';
      if (name === 'XYZ') {
        left = objMode && mode.left != null ? mode.left : arr[2];
        top = objMode && mode.top != null ? mode.top : arr[3];
      } else if (name === 'FitH' || name === 'FitBH') {
        top = objMode && mode.top != null ? mode.top : arr[2];
      } else if (name === 'FitR') {
        left = objMode && mode.left != null ? mode.left : arr[2];
        top = objMode && mode.top != null ? mode.top : arr[5];
      }
      /* Fit / FitB 没有坐标参数：滚到该页顶部即可。null 坐标（如 XYZ 的 left/top 缺省）同样不参与定位。 */
      var hasLeft = left != null && isFinite(Number(left));
      var hasTop = top != null && isFinite(Number(top));
      var point = null;
      if (hasLeft || hasTop) {
        point = viewport.convertToViewportPoint(hasLeft ? Number(left) : 0, hasTop ? Number(top) : 0);
      }
      return {
        left: hasLeft && point ? point[0] : null,
        top: hasTop && point ? point[1] : 0
      };
    }

    /* 目标坐标换算只需要目标页的基础尺寸（scale=1 的 viewport），
       命中缓存后不再向 worker 取页，跳转路径只剩滚动 + 视口那几页的渲染。 */
    function destinationViewport(pageIndex) {
      var cache = state.destViewports;
      var hit = cache[pageIndex];
      if (hit) return Promise.resolve(hit);
      return state.doc.getPage(pageIndex + 1).then(function (page) {
        var viewport = page.getViewport({ scale: 1 });
        cache[pageIndex] = viewport;
        return viewport;
      });
    }

    function goToDestination(dest) {
      if (!state.pageStates.length) return Promise.resolve(false);
      return resolveDestination(dest).then(function (arr) {
        if (!arr || state.destroyed) return false;
        return destinationPageIndex(arr[0]).then(function (pageIndex) {
          if (state.destroyed || pageIndex < 0 || pageIndex >= state.pageStates.length) return false;
          return destinationViewport(pageIndex).then(function (baseViewport) {
            if (state.destroyed || !state.pageStates[pageIndex]) return false;
            var offset = destinationScrollOffset(arr, baseViewport);
            var targetTop = clamp(Math.round(pageTop(pageIndex) + offset.top * state.scale - 12), 0, maxScrollTop());
            var targetLeft = null;
            if (offset.left != null) {
              targetLeft = clamp(Math.round(pageLeft(pageIndex) + offset.left * state.scale - 12), 0, maxScrollLeft());
            }
            var moved = pageIndex !== pageAtScroll() ||
              Math.abs(scroller.scrollTop - targetTop) >= 1 ||
              (targetLeft != null && Math.abs(scroller.scrollLeft - targetLeft) >= 1);
            if (moved) pushHistory('nav');
            scroller.scrollTop = targetTop;
            if (targetLeft != null) scroller.scrollLeft = targetLeft;
            state.currentPage = pageIndex;
            pageInput.value = String(pageIndex + 1);
            /* 目标页先入队拿到渲染槽，再补齐新视口附近页；不等 scroll 事件的 rAF 回调。 */
            renderPage(pageIndex, true);
            renderNearby();
            if (typeof inst.onPageChanged === 'function') inst.onPageChanged(pageIndex + 1);
            return true;
          });
        });
      }).catch(function (err) {
        if (window.console && console.warn) console.warn('[pdf] 跳转目标解析失败：', err);
        return false;
      });
    }

    /* 书签目录（PDF outline）：pdf.js 已经解析好树结构，这里只把目标解析成页码。
       dest 有两种形态：字符串（命名目标，要 getDestination 展开）与数组（显式目标，
       数组首元素才是页引用——数字是页索引，{num,gen} 要 getPageIndex）。
       返回扁平的 {title, depth, page}，depth 从 0 起、page 为 1-based；
       目标解析不了的条目 page 记 0，仍保留在目录里。
       noPages=true 时只取标题与层级（页码解析异常时的降级路径）。 */
    function getOutline(noPages) {
      var doc = state.doc;
      if (!doc || typeof doc.getOutline !== 'function') return Promise.resolve([]);
      /* 同一文档的书签树只解析一次（含每项目标 → 页码的换算），
         大纲面板反复展开/切换文档时不再重复跑 getDestination/getPageIndex 往返。 */
      if (state.outlineFor === doc && state.outlinePromise) {
        if (noPages) {
          return state.outlinePromise.then(function (list) {
            return list.map(function (it) {
              return { title: it.title, depth: it.depth, page: 0 };
            });
          });
        }
        return state.outlinePromise;
      }

      function pageFromRef(ref) {
        if (ref == null) return 0;
        if (typeof ref === 'number') return ref + 1;
        if (typeof ref !== 'object') return 0;
        var key = String(ref.num) + '_' + String(ref.gen);
        var cache = state.pageIndexCache;
        if (cache[key] == null) {
          cache[key] = Promise.resolve()
            .then(function () { return doc.getPageIndex(ref); })
            .then(function (index) { return index + 1; }, function () { return 0; });
        }
        return cache[key];
      }

      function pageOf(dest) {
        if (noPages || dest == null) return 0;
        var resolved;
        try {
          if (Array.isArray(dest)) {
            resolved = Promise.resolve(dest);
          } else {
            var cache = state.destinationCache;
            var key = String(dest);
            if (!cache[key]) {
              cache[key] = Promise.resolve(doc.getDestination(dest)).catch(function () { return null; });
            }
            resolved = cache[key];
          }
        } catch (err) {
          return 0;
        }
        return resolved.then(function (arr) {
          if (!arr) return 0;
          return pageFromRef(Array.isArray(arr) ? arr[0] : arr);
        }, function () { return 0; });
      }

      var flat = [];
      function walk(list, depth) {
        var items = Array.isArray(list) ? list : [];
        return items.reduce(function (chain, item) {
          return chain.then(function () {
            return Promise.resolve(pageOf(item && item.dest)).then(function (page) {
              flat.push({
                title: String((item && item.title) || '').replace(/\s+/g, ' ').trim(),
                depth: depth,
                page: page
              });
              if (item && item.items && item.items.length) return walk(item.items, depth + 1);
              return null;
            });
          });
        }, Promise.resolve());
      }

      var chain = Promise.resolve()
        .then(function () { return doc.getOutline(); })
        .then(function (outline) { return walk(outline, 0); })
        .then(function () { return flat; });
      state.outlineFor = doc;
      state.outlinePromise = chain;
      return chain
        .catch(function (err) {
          if (window.console && console.warn) console.warn('[pdf] 书签读取失败：', err);
          state.outlinePromise = null;
          return [];
        });
    }

    function stepPage(delta) {
      if (!state.pageStates.length) return;
      var index = clamp(pageAtScroll() + delta, 0, state.pageStates.length - 1);
      goToPage(index + 1);
    }

    /* ---------- 页面渲染 ---------- */
    /* 活动页 = 当前持有位图/文本层/链接层，或正在渲染的页（通常 2~4 页）。
       缩放时要作废旧位图的只有这些页；不再每帧遍历巨型 PDF 的全部页壳。 */
    function markPageActive(st) {
      if (!st || st.active) return;
      st.active = true;
      state.activePages.push(st);
    }

    function unmarkPageActive(st) {
      if (!st || !st.active) return;
      st.active = false;
      var idx = state.activePages.indexOf(st);
      if (idx >= 0) state.activePages.splice(idx, 1);
    }

    function clearPageVisual(st) {
      if (!st) return;
      unmarkPageActive(st);
      st.epoch += 1;
      if (st.renderTask) {
        try { st.renderTask.cancel(); } catch (err) { /* 已结束 */ }
        st.renderTask = null;
      }
      if (st.canvas && st.canvas.parentNode) st.canvas.parentNode.removeChild(st.canvas);
      if (st.textLayer && st.textLayer.parentNode) st.textLayer.parentNode.removeChild(st.textLayer);
      if (st.linkLayer && st.linkLayer.parentNode) st.linkLayer.parentNode.removeChild(st.linkLayer);
      st.canvas = null;
      st.textLayer = null;
      st.linkLayer = null;
      st.textDivs = [];
      st.painted = {};
      st.rendered = false;
      st.stale = false;
      st.renderedScale = 0;
      st.textTask = null;
      settleRender(st);
    }

    /* 结束一次排队中/渲染中的请求：唤醒等待者并清掉 Promise 引用。
       调用方只关心「这次渲染请求结束了」，是否真的画出了位图由 st.rendered 决定。 */
    function settleRender(st) {
      if (!st) return;
      st.queued = false;
      st.rendering = false;
      st.renderForce = false;
      var deferred = st.renderDeferred;
      st.renderDeferred = null;
      st.renderPromise = null;
      if (deferred && typeof deferred.resolve === 'function') {
        try { deferred.resolve(); } catch (err) { /* ignore */ }
      }
    }

    function resetRenderQueue() {
      var queue = state.renderQueue;
      state.renderQueue = [];
      for (var i = 0; i < queue.length; i += 1) {
        var st = state.pageStates[queue[i]];
        if (st && st.queued) settleRender(st);
      }
    }

    /* 缩放瞬间不销毁旧位图：让旧 canvas 通过 CSS 尺寸拉伸到新的页面尺寸，
       文字层/链接层同步做 transform 缩放，先给用户即时的缩放反馈；清晰位图留到
        缩放停止后再按最终比例重建，避免每个滚轮事件都重绘整页导致卡顿与白屏。 */
    function markPagesStale() {
      /* canvas 由 CSS 100% 铺满页壳，缩放时自动跟随，不需要逐页写宽高。 */
      resetRenderQueue();
      var active = state.activePages;
      for (var i = 0; i < active.length; i += 1) {
        var st = active[i];
        st.epoch += 1;
        if (st.renderTask) {
          try { st.renderTask.cancel(); } catch (err) { /* 已结束 */ }
          st.renderTask = null;
        }
        if (!st.rendered) {
          settleRender(st);
          continue;
        }
        st.stale = true;
        var factor = state.scale / (st.renderedScale || state.scale);
        if (st.textLayer) {
          st.textLayer.style.transformOrigin = '0 0';
          st.textLayer.style.transform = 'scale(' + factor + ')';
        }
        if (st.linkLayer) {
          st.linkLayer.style.transformOrigin = '0 0';
          st.linkLayer.style.transform = 'scale(' + factor + ')';
        }
        /* 正在渲染新位图的旧位图保持原样继续显示，等新位图完成时原子替换。 */
        if (st.rendering) settleRender(st);
      }
    }

    function schedulePageRefresh() {
      if (state.refreshTimer) clearTimeout(state.refreshTimer);
      state.refreshTimer = setTimeout(function () {
        state.refreshTimer = 0;
        if (state.destroyed) return;
        state.zoomSettling = false;
        renderNearby();
      }, ZOOM_RERENDER_DELAY);
    }

    function cacheText(st, textContent) {
      if (st.textContent) return;
      var rawItems = textContent.items || [];
      var items = [];
      var starts = [];
      var parts = [];
      var offset = 0;
      for (var i = 0; i < rawItems.length; i += 1) {
        var raw = rawItems[i];
        if (typeof raw.str !== 'string') continue;
        items.push({ str: raw.str, hasEOL: !!raw.hasEOL });
        starts.push(offset);
        parts.push(raw.str);
        offset += raw.str.length;
        /* 只在 pdf.js 标记换行处插入分隔符：中文 PDF 的 text item 常常
           一字一段，若每段都插 \n，跨段的词组就永远搜不到。 */
        if (raw.hasEOL) {
          parts.push('\n');
          offset += 1;
        }
      }
      st.textContent = textContent;
      st.items = items;
      st.starts = starts;
      st.pageText = parts.join('');
    }

    function getPageText(st) {
      if (st.textContent) return Promise.resolve(st.textContent);
      if (st.textPromise) return st.textPromise;
      if (!state.doc) return Promise.reject(new Error('PDF 尚未加载'));
      st.textPromise = state.doc.getPage(st.index + 1).then(function (page) {
        return page.getTextContent();
      }).then(function (textContent) {
        cacheText(st, textContent);
        return textContent;
      });
      return st.textPromise;
    }

    /* 后台预取全页文本：PREFETCH_WORKERS 条串行链并发，每几页让出一次主线程；
       有页面渲染排队/进行中时先让路，避免大量 getPage/getTextContent 把
       跳转目标页的渲染排在 pdf.js worker 长队之后。 */
    function startTextPrefetch() {
      if (state.textPromise || !state.doc) return state.textPromise;
      state.textPromise = (function () {
        var nextIndex = 0;
        var total = state.numPages;
        function worker() {
          if (state.destroyed || nextIndex >= total) return Promise.resolve();
          if (state.renderQueue.length || state.runningRender > 0 || state.zoomSettling) {
            return new Promise(function (resolve) { setTimeout(resolve, PREFETCH_WAIT_MS); })
              .then(worker);
          }
          var index = nextIndex;
          nextIndex += 1;
          var st = state.pageStates[index];
          return getPageText(st).then(function () {
            state.readyPages += 1;
            if (index % 4 === 3) {
              return new Promise(function (resolve) { setTimeout(resolve, 0); });
            }
          }).catch(function (err) {
            if (!st.textError) st.textError = err;
            state.readyPages += 1;
          }).then(worker);
        }
        var workers = [];
        for (var w = 0; w < PREFETCH_WORKERS; w += 1) workers.push(worker());
        return Promise.all(workers).then(function () {
          if (state.destroyed) return;
          state.allTextReady = true;
          finishPendingSearch();
        });
      })();
      return state.textPromise;
    }

    /* 渲染调度：同一时刻最多 RENDER_CONCURRENCY 页在画（缩放的最终重建即使
       滚动窗口内有 3~5 页也只两页并发），其余进 FIFO 队列，避免一屏页面同时
       申请大 canvas 造成内存尖峰与长时间卡住主线程（跳转/缩放的白屏来源之一）。 */
    function pumpRenderQueue() {
      if (state.destroyed) return;
      while (state.runningRender < RENDER_CONCURRENCY && state.renderQueue.length) {
        var index = state.renderQueue.shift();
        var st = state.pageStates[index];
        if (!st || !st.queued) continue;
        st.queued = false;
        if (state.zoomSettling && !st.renderForce) { settleRender(st); continue; }
        if (st.rendered && !st.stale) { settleRender(st); continue; }
        state.runningRender += 1;
        startPageRender(st, st.renderForce);
      }
    }

    function renderPage(index, force) {
      var st = state.pageStates[index];
      if (!st || state.destroyed || !state.doc) return Promise.resolve();
      /* 缩放手势进行中不重建位图，等 stop 后的 refreshTimer 统一重建。 */
      if (state.zoomSettling && !force) return Promise.resolve();
      if (st.rendered && !st.stale) return Promise.resolve();
      if (st.renderPromise || st.queued) {
        /* 排队中的页被跳转/搜索强制点名：升级为强制并挪到队首，不再等预取页先画完。 */
        if (force && st.queued) {
          st.renderForce = true;
          var pos = state.renderQueue.indexOf(index);
          if (pos > 0) {
            state.renderQueue.splice(pos, 1);
            state.renderQueue.unshift(index);
          }
        }
        return st.renderPromise || Promise.resolve();
      }
      var deferred = {};
      deferred.promise = new Promise(function (resolve) { deferred.resolve = resolve; });
      st.renderPromise = deferred.promise;
      st.renderDeferred = deferred;
      st.renderForce = !!force;
      st.queued = true;
      state.renderQueue.push(index);
      pumpRenderQueue();
      return st.renderPromise;
    }

    function startPageRender(st, force) {
      var index = st.index;
      markPageActive(st);
      st.epoch += 1;
      var epoch = st.epoch;
      var renderScale = state.scale;
      st.rendering = true;
      st.lastUsed = ++state.cacheClock;
      function done() {
        state.runningRender = Math.max(0, state.runningRender - 1);
        pumpRenderQueue();
      }
      var chain = state.doc.getPage(index + 1).then(function (page) {
        if (state.destroyed || epoch !== st.epoch) return null;
        var baseViewport = page.getViewport({ scale: 1 });
        st.baseWidth = baseViewport.width;
        st.baseHeight = baseViewport.height;
        syncShellSize(st);
        var viewport = page.getViewport({ scale: renderScale });
        var canvas = document.createElement('canvas');
        canvas.className = 'pdfv-canvas';
        /* 高倍缩放时 canvas 后备存储不能无限增长：限制单边与面积，
           超出后降低像素比，由 CSS 尺寸把位图拉伸铺满页面位置。 */
        var vw = Math.max(1, viewport.width);
        var vh = Math.max(1, viewport.height);
        var ratio = Math.max(1, window.devicePixelRatio || 1);
        ratio = Math.min(ratio, MAX_CANVAS_DIM / vw, MAX_CANVAS_DIM / vh,
          Math.sqrt(MAX_CANVAS_AREA / (vw * vh)));
        if (!(ratio > 0) || !isFinite(ratio)) ratio = 1 / Math.max(vw, vh);
        canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
        canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
        /* 显示尺寸由 CSS（width/height: 100%）铺满页壳，缩放时自动跟随页壳。 */
        var context = canvas.getContext('2d');
        var task = page.render({
          canvasContext: context,
          viewport: viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null
        });
        st.renderTask = task;
        return task.promise.then(function () {
          if (state.destroyed || epoch !== st.epoch) return null;
          return commitPageRender(st, page, canvas, viewport, epoch, renderScale);
        });
      }).then(function () {
        if (state.destroyed || epoch !== st.epoch) return;
        st.rendered = true;
        st.stale = false;
        st.renderedScale = renderScale;
        st.renderTask = null;
        st.lastUsed = ++state.cacheClock;
        settleRender(st);
      }).catch(function (err) {
        if (state.destroyed || epoch !== st.epoch || isAbortError(err)) return;
        st.rendered = false;
        st.renderTask = null;
        unmarkPageActive(st);
        settleRender(st);
        showPageError(st, err);
      });
      /* 持有内部链引用便于错误时清理，但外部等待者拿到的是 deferred.promise。 */
      chain.then(done, done);
      return chain;
    }

    /* 新位图完成后一次性替换旧 canvas / 文本层 / 链接层：
       旧位图在新位图就绪前一直留在 DOM 里，缩放重建全程没有空白帧（不白屏）。 */
    function commitPageRender(st, page, canvas, viewport, epoch, renderScale) {
      if (st.canvas && st.canvas.parentNode) st.canvas.parentNode.removeChild(st.canvas);
      if (st.textLayer && st.textLayer.parentNode) st.textLayer.parentNode.removeChild(st.textLayer);
      if (st.linkLayer && st.linkLayer.parentNode) st.linkLayer.parentNode.removeChild(st.linkLayer);
      st.textLayer = null;
      st.linkLayer = null;
      st.textDivs = [];
      st.painted = {};
      st.canvas = canvas;
      st.renderedScale = renderScale;
      st.el.appendChild(canvas);
      buildLinkLayer(st, page, viewport, epoch);
      return buildTextLayer(st, page, viewport, epoch);
    }

    function buildTextLayer(st, page, viewport, epoch) {
      return getPageText(st).then(function (textContent) {
        if (state.destroyed || epoch !== st.epoch) return null;
        var layer = h('div', 'textLayer');
        layer.style.width = viewport.width + 'px';
        layer.style.height = viewport.height + 'px';
        /* pdf.js 3.11 的 renderTextLayer 会校验 --scale-factor 与 viewport.scale
           一致，否则在控制台报错；容器自身带上该变量。 */
        layer.style.setProperty('--scale-factor', String(viewport.scale));
        var divs = [];
        st.textLayer = layer;
        st.textDivs = divs;
        st.el.appendChild(layer);
        if (st.stale && st.renderedScale) {
          layer.style.transformOrigin = '0 0';
          layer.style.transform = 'scale(' + (state.scale / st.renderedScale) + ')';
        }
        var task = window.pdfjsLib.renderTextLayer({
          textContentSource: textContent,
          container: layer,
          viewport: viewport,
          textDivs: divs,
          textContentItemsStr: []
        });
        return task.promise.then(function () {
          if (state.destroyed || epoch !== st.epoch) return;
          paintPageHighlights(st.index);
        });
      }).catch(function (err) {
        if (state.destroyed || epoch !== st.epoch || isAbortError(err)) return;
        showPageError(st, err);
      });
    }

    function openLink(url) {
      if (typeof opts.onOpenUrl === 'function') {
        try { opts.onOpenUrl(url); return; } catch (err) { /* 回退到 window.open */ }
      }
      try { window.open(url, '_blank', 'noopener'); } catch (err) { /* ignore */ }
    }

    /* 链接注解层：把 /Annots 里的 Link 注解（页内目录、交叉引用、外部 URL）铺成透明热区。
       没有这一层，PDF 页内跳转只是画在 canvas 上的文字，点击没有反应。 */
    function buildLinkLayer(st, page, viewport, epoch) {
      if (typeof page.getAnnotations !== 'function') return Promise.resolve();
      return Promise.resolve()
        .then(function () { return page.getAnnotations({ intent: 'display' }); })
        .then(function (annots) {
          if (state.destroyed || epoch !== st.epoch) return;
          var list = Array.isArray(annots) ? annots : [];
          var layer = null;
          for (var i = 0; i < list.length; i += 1) {
            var ann = list[i];
            if (!ann) continue;
            if (ann.subtype !== 'Link' && ann.annotationType !== 2) continue;
            var rect = ann.rect;
            if (!Array.isArray(rect) || rect.length < 4) continue;
            /* 只取 pdf.js 校验过的绝对地址（http/https/mailto 等）；unsafeUrl 是未过滤的原始串，
               不拿来调用系统打开，避免 javascript:/file: 等协议被带出去。 */
            var url = ann.url || '';
            if (url && !/^(https?:\/\/|mailto:)/i.test(url)) url = '';
            var dest = ann.dest;
            if (dest == null && ann.action && typeof ann.action === 'object' && ann.action.D != null) dest = ann.action.D;
            if (!url && dest == null) continue;
            var box = viewport.convertToViewportRectangle(rect);
            var left = Math.min(box[0], box[2]);
            var top = Math.min(box[1], box[3]);
            var width = Math.abs(box[2] - box[0]);
            var height = Math.abs(box[3] - box[1]);
            if (!(width > 0.5 && height > 0.5)) continue;
            if (!layer) layer = h('div', 'pdfv-links');
            var a = document.createElement('a');
            a.className = 'pdfv-link';
            a.href = '#';
            a.tabIndex = 0;
            a.title = url || '跳转到目标位置';
            a.setAttribute('aria-label', url ? ('打开链接：' + url) : '跳到 PDF 内的目标位置');
            if (url) a.setAttribute('data-url', url);
            a.style.left = left + 'px';
            a.style.top = top + 'px';
            a.style.width = width + 'px';
            a.style.height = height + 'px';
            (function (linkUrl, linkDest) {
              function activate(ev) {
                if (ev) { ev.preventDefault(); ev.stopPropagation(); }
                if (linkUrl) { openLink(linkUrl); return; }
                goToDestination(linkDest);
              }
              a.addEventListener('click', activate);
              a.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') activate(ev);
              });
            })(url, dest);
            layer.appendChild(a);
          }
          if (layer) {
            if (state.destroyed || epoch !== st.epoch) return;
            st.el.appendChild(layer);
            st.linkLayer = layer;
            /* 文本/位图已在新比例下重建、链接层还在异步解析时又发生缩放：
               新挂上去的链接层也要补上同样的 transform，热区才和位图对齐。 */
            if (st.stale && st.renderedScale) {
              var factor = state.scale / st.renderedScale;
              layer.style.transformOrigin = '0 0';
              layer.style.transform = 'scale(' + factor + ')';
            }
          }
        })
        .catch(function (err) {
          if (window.console && console.warn && !isAbortError(err)) console.warn('[pdf] 链接注解读取失败：', err);
        });
    }

    function showPageError(st, err) {
      if (!st || !st.el) return;
      if (st.el.querySelector('.pdfv-page-error')) return;
      var box = h('div', 'pdfv-page-error');
      box.textContent = '第 ' + (st.index + 1) + ' 页渲染失败：' +
        (err && err.message ? err.message : String(err));
      st.el.appendChild(box);
    }

    /* ---------- 懒渲染 ---------- */
    /* 二分：第一张底边 >= y 的页（可能 = n 表示 y 在所有页之后）。纯几何计算，不读 DOM。 */
    function pageIndexAtOrBelow(y) {
      var list = state.pageStates;
      var lo = 0;
      var hi = list.length - 1;
      var ans = list.length;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (pageTop(mid) + pageHeight(mid) >= y) {
          ans = mid;
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }
      return ans;
    }

    function pageIndexAtOrAbove(y) {
      var list = state.pageStates;
      var lo = 0;
      var hi = list.length - 1;
      var ans = -1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (pageTop(mid) <= y) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return ans;
    }

    /* 当前视口覆盖的页范围（精确，不含预取）。 */
    function computeVisibleRange() {
      var n = state.pageStates.length;
      if (!n) return { first: -1, last: -1 };
      var top = scroller.scrollTop;
      var bottom = top + Math.max(1, scroller.clientHeight);
      var first = pageIndexAtOrBelow(top);
      if (first >= n) first = n - 1;
      var last = pageIndexAtOrAbove(bottom - 1);
      if (last < 0) last = 0;
      if (last < first) last = first;
      if (first < 0) first = 0;
      return { first: first, last: last };
    }

    function renderNearby() {
      var list = state.pageStates;
      if (!list.length) return;
      var visible = computeVisibleRange();
      state.visibleRange = visible;
      var first = visible.first;
      var last = visible.last;
      /* 极端缩小会让可视范围覆盖大量页，限制同时渲染的页数，围绕视口中心取窗口。 */
      if (last - first + 1 > MAX_VISIBLE_RENDER) {
        var center = Math.round((first + last) / 2);
        first = Math.max(0, center - Math.floor(MAX_VISIBLE_RENDER / 2));
        last = Math.min(list.length - 1, first + MAX_VISIBLE_RENDER - 1);
      }
      var keepFrom = Math.max(0, first - PREFETCH_PER_SIDE);
      var keepTo = Math.min(list.length - 1, last + PREFETCH_PER_SIDE);
      state.visibleIndices = [];
      for (var i = first; i <= last; i += 1) state.visibleIndices.push(i);
      for (var k = keepFrom; k <= keepTo; k += 1) renderPage(k);
      /* 离开窗口的旧位图及时释放（LRU 保底），避免翻页/缩放一路累积 canvas 撑爆显存。 */
      if (!state.zoomSettling) evictPageCache(keepFrom, keepTo);
    }

    /* 保留窗口 [keepFrom, keepTo] 内的页，其余按最近使用时间淘汰；
       数量上限 MAX_CACHED_PAGES，且估算像素总量不超过 MAX_CACHE_PIXELS。 */
    function evictPageCache(keepFrom, keepTo) {
      var active = state.activePages.slice();
      if (!active.length) return;
      active.sort(function (a, b) { return (a.lastUsed || 0) - (b.lastUsed || 0); });
      var totalPixels = 0;
      var i;
      for (i = 0; i < active.length; i += 1) {
        var s = active[i];
        if (s.canvas) totalPixels += (s.canvas.width || 0) * (s.canvas.height || 0);
      }
      for (i = 0; i < active.length; i += 1) {
        var st = active[i];
        if (!st.active || st.rendering || st.queued) continue;
        var outside = st.index < keepFrom - CACHE_RETAIN_PAGES || st.index > keepTo + CACHE_RETAIN_PAGES;
        var overCount = state.activePages.length > MAX_CACHED_PAGES;
        var pixels = st.canvas ? (st.canvas.width || 0) * (st.canvas.height || 0) : 0;
        var overPixels = totalPixels > MAX_CACHE_PIXELS && pixels > 0;
        if (!outside && !overCount && !overPixels) continue;
        totalPixels -= pixels;
        clearPageVisual(st);
      }
    }

    var scrollRaf = 0;
    function onScroll() {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(function () {
        scrollRaf = 0;
        updateCurrentPage();
        renderNearby();
      });
    }

    function applyScale(nextScale, anchor) {
      if (!state.baseSize) return;
      var oldScale = state.scale;
      var n = Number(nextScale);
      if (!isFinite(n) || !(n > 0)) return;
      var next = Math.round(clamp(n, MIN_SCALE, MAX_SCALE) * 1000000) / 1000000;
      if (!(next > 0) || Math.abs(next - oldScale) < 1e-9) return;
      var index = pageAtScroll();
      var ratio = pageRatio(index);
      var keepX = null;
      var keepY = null;
      var anchorX = 0;
      var anchorY = 0;
      if (anchor) {
        /* Ctrl+滚轮：把鼠标指向的页面位置留在原地，缩放不会跳到别的页 */
        anchorX = Number(anchor.x) || 0;
        anchorY = Number(anchor.y) || 0;
        keepX = (scroller.scrollLeft + anchorX) * (next / oldScale);
        keepY = (scroller.scrollTop + anchorY) * (next / oldScale);
      }
      state.scale = next;
      layoutPages();
      /* 保留旧位图并拉伸；位图重建延迟到缩放停止之后（见 schedulePageRefresh）。 */
      markPagesStale();
      if (anchor) {
        var maxTop = maxScrollTop();
        var maxLeft = maxScrollLeft();
        scroller.scrollTop = clamp(Math.round(keepY - anchorY), 0, maxTop);
        scroller.scrollLeft = clamp(Math.round(keepX - anchorX), 0, maxLeft);
      } else {
        restoreScroll(index, ratio);
      }
      /* 缩放后可视窗口已变化：同步视口页列表（纯几何计算），等重建时按新窗口渲染。 */
      state.visibleRange = computeVisibleRange();
      updateZoomLabel();
      updateCurrentPage();
      state.zoomSettling = true;
      schedulePageRefresh();
    }

    /* Ctrl/Cmd + 滚轮缩放 PDF 自身（不触发应用全局界面缩放）：以鼠标位置为锚点。 */
    function onWheel(event) {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (state.destroyed || !state.baseSize) return;
      var delta = Number(event.deltaY) || 0;
      if (!delta) return;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= Math.max(1, scroller.clientHeight || 800);
      event.preventDefault();
      event.stopPropagation();
      state.fitMode = false;
      var rect = scroller.getBoundingClientRect ? scroller.getBoundingClientRect() : null;
      var anchor = null;
      if (rect) {
        var x = event.clientX - rect.left;
        var y = event.clientY - rect.top;
        if (isFinite(x) && isFinite(y) && x >= 0 && y >= 0 && x <= rect.width && y <= rect.height) {
          anchor = { x: x, y: y };
        }
      }
      applyScale(state.scale * Math.pow(1.15, -delta / 100), anchor);
    }

    function fitToWidth() {
      state.fitMode = true;
      if (!state.baseSize) return;
      var width = scroller.clientWidth;
      if (!width) return; /* 图层还没插进文档；ResizeObserver 会再触发 */
      var available = Math.max(120, width - PDF_GUTTER);
      applyScale(available / state.baseSize.width);
    }

    /* ---------- 面板/窗口尺寸变化 ---------- */
    function isResizeBusy() {
      var body = document.body;
      if (!body || !body.classList) return false;
      /* 分隔条拖拽（dock  sash / 左栏 sb / 右栏 rb）、面板标签拖拽（dock-dragging，
         dockview 预览落点时每帧重排布局）、编辑区面板拖拽（editor-pane-dragging，
         #editor-tabstrip 自定义拖拽源）和窗口拉伸进行中：容器宽度每帧都在变，
         此时重排全部页壳只会把巨型 PDF 拖垮（WebView2 渲染进程高频重排崩溃 → 黑屏）。 */
      return body.classList.contains('sash-dragging') ||
        body.classList.contains('dock-dragging') ||
        body.classList.contains('editor-pane-dragging') ||
        body.classList.contains('window-resizing') ||
        body.classList.contains('sb-resizing') ||
        body.classList.contains('rb-resizing');
    }

    function applyFitWidth() {
      if (state.destroyed || !state.doc || !state.fitMode || !state.baseSize) return;
      var width = scroller.clientWidth;
      if (!width) return;
      var next = clamp((width - PDF_GUTTER) / state.baseSize.width, MIN_SCALE, MAX_SCALE);
      if (Math.abs(next - state.scale) < 0.01) return;
      applyScale(next);
    }

    function scheduleResizeRetry() {
      if (state.resizeTimer) return;
      state.resizeTimer = setTimeout(function () {
        state.resizeTimer = 0;
        if (state.destroyed) return;
        if (isResizeBusy()) { scheduleResizeRetry(); return; }
        if (state.resizeDirty) requestResizeCheck();
      }, 120);
    }

    /* 拉分隔条 / 连续拉伸窗口时只记脏，不逐帧改比例：巨型 PDF 的页壳保持原尺寸，
       拖拽期间只做容器裁剪；松手（sf:sash-drag-end）或空闲后一次适应宽度。 */
    function requestResizeCheck() {
      if (state.destroyed) return;
      if (state.resizeRaf) return;
      state.resizeRaf = requestAnimationFrame(function () {
        state.resizeRaf = 0;
        if (state.destroyed) return;
        if (isResizeBusy()) {
          state.resizeDirty = true;
          scheduleResizeRetry();
          return;
        }
        if (state.resizeTimer) {
          clearTimeout(state.resizeTimer);
          state.resizeTimer = 0;
        }
        state.resizeDirty = false;
        applyFitWidth();
      });
    }

    function onResize() {
      requestResizeCheck();
    }

    function onSashDragEnd() {
      requestResizeCheck();
    }

    /* ---------- 搜索高亮 ---------- */
    function clearPaintedAll() {
      for (var i = 0; i < state.pageStates.length; i += 1) restorePageText(state.pageStates[i]);
    }

    function restorePageText(st) {
      if (!st.textDivs || !st.items) return;
      var keys = Object.keys(st.painted);
      for (var i = 0; i < keys.length; i += 1) {
        var index = parseInt(keys[i], 10);
        var div = st.textDivs[index];
        var item = st.items[index];
        if (div && item) div.textContent = item.str;
      }
      st.painted = {};
    }

    function paintItem(div, text, ranges) {
      div.textContent = '';
      ranges.sort(function (a, b) { return a.start - b.start; });
      var pos = 0;
      for (var i = 0; i < ranges.length; i += 1) {
        var range = ranges[i];
        var start = Math.max(pos, range.start);
        var end = Math.max(start, range.end);
        if (start > pos) div.appendChild(document.createTextNode(text.slice(pos, start)));
        if (end > start) {
          var hit = h('span', 'pdf-hit', text.slice(start, end));
          hit.setAttribute('data-pdf-hit', String(range.match));
          div.appendChild(hit);
        }
        pos = Math.max(pos, end);
      }
      if (pos < text.length) div.appendChild(document.createTextNode(text.slice(pos)));
    }

    /* 一个命中可能横跨多个 text item：逐 item 求交集，分别包 span。 */
    function paintPageHighlights(pageIndex) {
      var st = state.pageStates[pageIndex];
      var searchState = state.search;
      if (!st || !st.textDivs || !st.textDivs.length || !st.items) return;
      restorePageText(st);
      var hits = searchState && searchState.byPage[pageIndex];
      if (!hits || !hits.length) return;

      var rangesByItem = {};
      for (var m = 0; m < hits.length; m += 1) {
        var match = hits[m];
        for (var i = 0; i < st.items.length; i += 1) {
          var itemStart = st.starts[i];
          var itemEnd = itemStart + st.items[i].str.length;
          if (itemEnd <= match.start) continue;
          if (itemStart >= match.end) break;
          var start = Math.max(match.start, itemStart) - itemStart;
          var end = Math.min(match.end, itemEnd) - itemStart;
          if (end > start) {
            if (!rangesByItem[i]) rangesByItem[i] = [];
            rangesByItem[i].push({ start: start, end: end, match: match.index });
          }
        }
      }

      var keys = Object.keys(rangesByItem);
      for (var k = 0; k < keys.length; k += 1) {
        var itemIndex = parseInt(keys[k], 10);
        var div = st.textDivs[itemIndex];
        var item = st.items[itemIndex];
        if (!div || !item || !item.str) continue;
        paintItem(div, item.str, rangesByItem[keys[k]]);
        st.painted[itemIndex] = true;
      }
    }

    function paintAllHighlights() {
      clearPaintedAll();
      for (var i = 0; i < state.pageStates.length; i += 1) paintPageHighlights(i);
    }

    function applyCurrentClass() {
      var s = state.search;
      var previous = root.querySelectorAll('.pdf-hit.current');
      for (var i = 0; i < previous.length; i += 1) previous[i].classList.remove('current');
      if (!s || s.index < 0) return;
      var hits = root.querySelectorAll('.pdf-hit[data-pdf-hit="' + s.index + '"]');
      for (var j = 0; j < hits.length; j += 1) hits[j].classList.add('current');
    }

    function ensurePageRendered(index) {
      var st = state.pageStates[index];
      if (!st) return Promise.resolve();
      if (st.rendered) return Promise.resolve();
      return renderPage(index, true);
    }

    function focusMatch(index) {
      var s = state.search;
      if (!s || index < 0 || !s.matches[index]) return;
      var match = s.matches[index];
      ensurePageRendered(match.page).then(function () {
        if (state.destroyed || state.search !== s || s.index !== index) return;
        applyCurrentClass();
        var el = root.querySelector('.pdf-hit[data-pdf-hit="' + index + '"]');
        if (el && el.scrollIntoView) {
          pushHistory('search');
          try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (err) { /* 老 WebView */ }
        }
      });
    }

    function buildRegex(query, searchOpts) {
      var flags = 'g' + (searchOpts.caseSensitive ? '' : 'i');
      var source = searchOpts.regex ? query : escapeRegExp(query);
      if (searchOpts.wholeWord) source = '(?<![\\w])' + source + '(?![\\w])';
      return new RegExp(source, flags);
    }

    function runSearch(s) {
      var regex;
      try {
        regex = buildRegex(s.query, s.opts);
      } catch (err) {
        s.error = '正则表达式无效：' + (err && err.message ? err.message : err);
        s.matches = [];
        s.byPage = {};
        s.count = 0;
        s.index = -1;
        return { count: 0, index: -1 };
      }
      var matches = [];
      var byPage = {};
      var pages = state.pageStates;
      outer:
      for (var p = 0; p < pages.length; p += 1) {
        var text = pages[p].pageText;
        if (!text) continue;
        regex.lastIndex = 0;
        var m;
        while ((m = regex.exec(text)) !== null) {
          if (!m[0].length) { regex.lastIndex += 1; continue; }
          var hit = {
            page: p,
            start: m.index,
            end: m.index + m[0].length,
            index: matches.length
          };
          matches.push(hit);
          if (!byPage[p]) byPage[p] = [];
          byPage[p].push(hit);
          if (matches.length >= MAX_MATCHES) break outer;
        }
      }
      s.matches = matches;
      s.byPage = byPage;
      s.count = matches.length;
      s.index = matches.length ? 0 : -1;
      paintAllHighlights();
      if (s.index >= 0) focusMatch(s.index);
      return { count: s.count, index: s.index };
    }

    function search(query, searchOpts) {
      searchOpts = searchOpts || {};
      var q = query == null ? '' : String(query);
      var s = {
        seq: ++state.searchSeq,
        query: q,
        opts: {
          caseSensitive: !!searchOpts.caseSensitive,
          wholeWord: !!searchOpts.wholeWord,
          regex: !!searchOpts.regex
        },
        matches: [],
        byPage: {},
        count: 0,
        index: -1,
        error: ''
      };
      state.search = s;
      clearPaintedAll();
      state.pendingSeq = 0;
      if (!q) return { count: 0, index: -1 };
      if (!state.allTextReady) {
        /* 文本还没提取完：记住这次查询，提取完成后补算并回调。 */
        state.pendingSeq = s.seq;
        startTextPrefetch();
        return { count: 0, index: -1 };
      }
      runSearch(s);
      return { count: s.count, index: s.index };
    }

    function finishPendingSearch() {
      var s = state.search;
      if (!s || !state.pendingSeq || state.pendingSeq !== s.seq) return;
      state.pendingSeq = 0;
      runSearch(s);
      if (typeof inst.onResultsChanged === 'function') {
        try {
          inst.onResultsChanged({
            count: s.count,
            index: s.index,
            query: s.query,
            error: s.error || ''
          });
        } catch (err) { /* 回调异常不影响查看器 */ }
      }
    }

    function stepMatch(delta) {
      var s = state.search;
      if (!s || !s.count) return -1;
      s.index = (s.index + delta + s.count) % s.count;
      applyCurrentClass();
      focusMatch(s.index);
      return s.index;
    }
    function next() { return stepMatch(1); }
    function prev() { return stepMatch(-1); }

    function clear() {
      state.pendingSeq = 0;
      state.searchSeq += 1;
      /* 查找会话结束：把本次会话的历史锚点转为普通记录，下次查找重新入栈。 */
      for (var hIdx = 0; hIdx < state.history.length; hIdx += 1) {
        if (state.history[hIdx].origin === 'search') state.history[hIdx].origin = 'nav';
      }
      state.search = {
        seq: state.searchSeq,
        query: '',
        opts: {},
        matches: [],
        byPage: {},
        count: 0,
        index: -1,
        error: ''
      };
      clearPaintedAll();
    }

    function focus() {
      try { scroller.focus({ preventScroll: true }); } catch (err) { scroller.focus(); }
    }

    function destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      if (state.refreshTimer) {
        clearTimeout(state.refreshTimer);
        state.refreshTimer = 0;
      }
      state.zoomSettling = false;
      state.pendingSeq = 0;
      state.searchSeq += 1;
      if (state.resizeRaf) {
        cancelAnimationFrame(state.resizeRaf);
        state.resizeRaf = 0;
      }
      if (state.resizeTimer) {
        clearTimeout(state.resizeTimer);
        state.resizeTimer = 0;
      }
      state.resizeDirty = false;
      if (state.resizeObserver) {
        try { state.resizeObserver.disconnect(); } catch (err) { /* ignore */ }
        state.resizeObserver = null;
      }
      window.removeEventListener('resize', onResize);
      document.removeEventListener('sf:sash-drag-end', onSashDragEnd);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
      for (var i = 0; i < state.pageStates.length; i += 1) {
        var st = state.pageStates[i];
        st.epoch += 1;
        if (st.renderTask) {
          try { st.renderTask.cancel(); } catch (err) { /* ignore */ }
          st.renderTask = null;
        }
        settleRender(st);
      }
      state.renderQueue = [];
      state.runningRender = 0;
      if (state.loading) {
        try { state.loading.destroy(); } catch (err) { /* ignore */ }
        state.loading = null;
      }
      state.doc = null;
      state.pageStates = [];
      state.activePages = [];
      if (root.parentNode) root.parentNode.removeChild(root);
    }

    /* ---------- 文档加载 ---------- */
    function loadParams() {
      return {
        cMapUrl: vendorUrl(CMAP_REL),
        cMapPacked: true,
        standardFontDataUrl: vendorUrl(FONT_REL),
        /* Tauri 的 CSP 可能禁止 eval，pdf.js 会退到非 eval 的字体路径。 */
        isEvalSupported: false
      };
    }

    function retryWithBytes(firstErr) {
      if (state.retried) { showFail(firstErr); return; }
      state.retried = true;
      if (state.loading) {
        try { state.loading.destroy(); } catch (err) { /* ignore */ }
        state.loading = null;
      }
      setStatus('正在用完整字节重新加载 PDF…');
      fetch(opts.url).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      }).then(function (buffer) {
        if (state.destroyed) return null;
        var params = loadParams();
        params.data = new Uint8Array(buffer);
        state.loading = window.pdfjsLib.getDocument(params);
        return state.loading.promise;
      }).then(function (doc) {
        if (state.destroyed || !doc) return;
        state.doc = doc;
        return initDocument(doc);
      }).catch(function (err) {
        if (state.destroyed) return;
        showFail(err || firstErr);
      });
    }

    function initDocument(doc) {
      state.numPages = doc.numPages || 0;
      if (!state.numPages) { showFail(new Error('这份 PDF 没有页面')); return; }
      state.history = [];
      state.destinationCache = {};
      state.pageIndexCache = {};
      state.destViewports = {};
      state.outlineFor = null;
      state.outlinePromise = null;
      state.renderQueue = [];
      state.runningRender = 0;
      state.cacheClock = 0;
      state.visibleIndices = [];
      state.visibleRange = { first: -1, last: -1 };
      updateBackButton();
      return doc.getPage(1).then(function (page) {
        var viewport = page.getViewport({ scale: 1 });
        state.baseSize = { width: viewport.width, height: viewport.height };
        buildPageShells();
        pageInput.disabled = false;
        totalEl.textContent = '/ ' + state.numPages;
        pageInput.value = '1';
        if (scroller.clientWidth) {
          var available = Math.max(120, scroller.clientWidth - PDF_GUTTER);
          state.scale = Math.round(clamp(available / state.baseSize.width, MIN_SCALE, MAX_SCALE) * 1000) / 1000;
        }
        layoutPages();
        updateZoomLabel();
        setStatus('', true);
        scroller.addEventListener('scroll', onScroll, { passive: true });
        scroller.addEventListener('wheel', onWheel, { passive: false });
        renderNearby();
        renderPage(0);
        if (state.numPages > 1) renderPage(1);
        startTextPrefetch();
        if (window.ResizeObserver) {
          state.resizeObserver = new ResizeObserver(function () { onResize(); });
          state.resizeObserver.observe(scroller);
        }
        window.addEventListener('resize', onResize);
        document.addEventListener('sf:sash-drag-end', onSashDragEnd);
        updateCurrentPage();
        if (typeof inst.onDocumentReady === 'function') inst.onDocumentReady();
      });
    }

    function startLoad() {
      if (state.destroyed) return;
      if (!window.pdfjsLib) {
        showFail(new Error('pdf.js 未加载：请确认 ui/vendor/pdfjs/pdf.min.js 已引入'));
        return;
      }
      setStatus('正在加载 PDF…');
      setupWorker().then(function () {
        if (state.destroyed) return null;
        var params = loadParams();
        params.url = opts.url;
        state.loading = window.pdfjsLib.getDocument(params);
        return state.loading.promise;
      }).then(function (doc) {
        if (state.destroyed || !doc) return;
        state.doc = doc;
        return initDocument(doc);
      }).catch(function (err) {
        if (state.destroyed || isAbortError(err)) return;
        retryWithBytes(err);
      });
    }

    startLoad();
    return inst;
  }

  return { create: create };
})();
