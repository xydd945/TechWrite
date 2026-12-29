/* DigWriter — MuPDF (WASM) 自绘 PDF 查看器。
 *
 * 为什么不用 Chromium 内嵌 <iframe> 阅读器：Tauri 的 asset 协议不提供 Range
 * 响应，内嵌阅读器会白屏；而且 iframe 内部不可编程，应用里的查找组件拿不到
 * 全文。这里用 MuPDF WASM 引擎（ui/js/pdfmupdf.js 适配层）自己画 canvas + 文本层：
 *   - 页壳虚拟化：.pdfv-pages 里只挂视口附近 ±PREFETCH_PER_SIDE 个页壳，
 *     其余页壳不进入 DOM；滚动/缩放只更新这几个节点，巨型 PDF 不再因
 *     成百上千个页壳的样式重算而掉帧或黑屏；
 *   - 滚动坐标映射：逻辑内容高度超过浏览器布局上限（MAX_LAYOUT_HEIGHT）时，
 *     把滚动条线性映射到逻辑位置并按需重定位已挂载页壳，极端缩放（最高
 *     100000%）下跳转/拖动滚动条仍能到达任意页；
 *   - 位图双缓冲：缩放时旧 canvas 以 CSS 拉伸保留在 DOM 中（不白屏），
 *     连续滚轮只改一个 CSS 变量，停下 ZOOM_RERENDER_DELAY 后才按最终比例
 *     重渲并原子替换；每页 canvas 有数量 + 像素双重 LRU 上限；
 *   - 文本层：MuPDF structured text 按行生成透明 span，搜索在页文本字符串上
 *     做匹配，命中后把对应 span 的局部文字包进 .pdf-hit，滚动到眼前；
 *   - 跳转历史：页内链接 / 书签 / 页码 / 查找命中在跳转前记录视图（页码 + 滚动位置 + 缩放），
 *     最多保留 HISTORY_LIMIT 步；工具栏 ↶ 或 Alt+← 回撤到上一个视图。
 *
 * 本文件是 classic script（无模块/无打包器），只通过 window.SF.pdf 暴露
 * create()。MuPDF 引擎由 ui/js/pdfmupdf.js 动态 import vendor/mupdf/ 提供。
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

  /* 缩放不再使用 25%–400% 的硬限制：交互上可自由缩放，仅保留极端安全边界
     （0.1%–100000%），防止 CSS 像素尺寸溢出与浮点退化。 */
  var MIN_SCALE = 0.001;
  var MAX_SCALE = 1000;
  var PAGE_GAP = 18;
  var HISTORY_LIMIT = 100;
  /* 单页链接注解超过该值时改用整页坐标命中测试：不再逐条创建 <a class="pdfv-link">。
     单页 1000~3000 个跳转链接时，成千上万个绝对定位热区会让拖拽/缩放期间的样式与
     布局成本成倍增加；密集模式只留一个覆盖层 + 一份坐标表，常规页仍保持逐条锚点。 */
  var DENSE_LINK_LIMIT = 200;
  /* 内部跳转的聚焦倍率：跳到页内目标后，在“适应宽度”基础上再放大 50%，
     并把落点放到视口中央，避免小字目标停在左上角难以看清。 */
  var FOCUS_ZOOM_FACTOR = 1.5;
  /* 巨幅原理图/工程图 PDF 适应宽度后可能只剩十几%：聚焦时至少放到 100%，
      保证落点附近足以辨认；FitR（带目标矩形）再按目标矩形适配放大，
      并设一个实用上限，避免极小目标把缩放推到离谱倍率。 */
  var FOCUS_MIN_SCALE = 1;
  var FOCUS_RECT_FILL = 0.8;
  var FOCUS_RECT_MAX_SCALE = 8;
  /* 原理图“元件书签”的视窗矩形贴页边时会被 Altium 夹偏，需要靠位号文本重新居中；
     为保持“定位元件”的上下文，这种文本锚定最多放大到 600%。 */
  var FOCUS_TITLE_MAX_SCALE = 6;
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
  /* 虚拟滚动上限：逻辑内容总高超过该值时，滚动容器高度固定为
     MAX_LAYOUT_HEIGHT + clientHeight，把 scrollTop 线性映射到逻辑位置，
     避免超出 Chromium 约 33,554,432px 的元素高度上限后无法滚到后面的页。 */
  var MAX_LAYOUT_HEIGHT = 8000000;
  /* 高倍缩放瓦片：整页位图受 MAX_CANVAS_DIM/AREA 限制后会变糊，此时把页壳底座降为
     低分辨率底图，再按 TILE_CSS_SIZE 铺一层只覆盖视口附近的高清瓦片（带 overscan）。
     瓦片在滚动/缩放/拖拽面板期间不渲染，停下后按队列逐块补清，避免主线程被大页重绘堵死。 */
  var TILE_CSS_SIZE = 512;
  var TILE_OVERSCAN = 256;
  var TILE_MAX_DIM = 2048;
  var TILE_MAX_AREA = 4 * 1024 * 1024;
  var TILE_DETAIL_DIM = 2048;
  var TILE_DETAIL_AREA = 3 * 1024 * 1024;
  var TILE_CONCURRENCY = 2;
  var TILE_SCROLL_IDLE_MS = 60;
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
      paused: false,
      resumeJobs: [],
      geometry: new Map(),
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
      geoMaxBaseH: 0,
      virtualMaxScroll: 0,
      mountedFrom: -1,
      mountedTo: -1,
      shellPool: [],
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
      visibleRange: { first: -1, last: -1 },
      tileQueue: [],
      tileRunning: 0,
      tileTimer: 0,
      busyTimer: 0
    };

    var settleReady;
    var ready = new Promise(function (resolve) { settleReady = resolve; });
    var inst = {
      ready: ready,
      kind: 'pdf',
      el: root,
      canReplace: false,      // PDF 只读
      /* 仅在 search() 因文本未提取完而先返回 0/-1 时补发一次。 */
      onResultsChanged: null,
      destroy: destroy,
      pause: pause,
      resume: resume,
      stats: function () {
        return {worker:!!(state.doc && state.doc.worker), paused:state.paused, pages:state.numPages,
          mounted:Math.max(0,state.mountedTo-state.mountedFrom+1),cached:state.activePages.length,
          geometry:state.geometry.size,indexed:state.readyPages,pixels:cachedPixels()};
      },
      footprint: function () { return cachedPixels()*4 + Number(state.doc && state.doc.byteLength || 0); },
      snapshot: function () {
        if (!state.pageStates.length) return opts.restore || null;
        var snap = viewSnapshot();
        snap.ratio = pageRatio(snap.page);
        snap.history = state.history.slice();
        return snap;
      },
      getDocument: function () { return state.doc; },
      search: search,
      begin:function(){findOrigin=searchOrigin();},finish:function(){findOrigin=null;},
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
      settleReady(false);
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

    /* 适应宽度按“当前所在页”的真实宽度计算：混合尺寸 PDF（A4 正文 + 巨幅原理图）里，
       拿第一页宽度当基准会把巨幅页缩得看不懂或撑爆视口。 */
    function currentFitBaseWidth() {
      var st = state.pageStates && state.pageStates[pageAtScroll()];
      return baseWidthOf(st) || (state.baseSize && state.baseSize.width) || 612;
    }

    /* 页壳虚拟化：只为每页创建（但不挂载）一个页壳节点与状态对象，
       真正进入 DOM 的只有视口窗口 ± PREFETCH_PER_SIDE 的那几页。
       1200 页文档也只会有几个 .pdfv-page 参与样式计算与布局。 */
    function buildPageShells(sizes) {
      pagesEl.innerHTML = '';
      state.pageStates = [];
      state.mountedFrom = -1;
      state.mountedTo = -1;
      var base = state.baseSize || { width: 612, height: 792 };
      for (var i = 0; i < state.numPages; i += 1) {
        var pageSize = sizes && sizes[i];
        var baseW = pageSize && isFinite(Number(pageSize.width)) && Number(pageSize.width) > 0
          ? Number(pageSize.width) : base.width;
        var baseH = pageSize && isFinite(Number(pageSize.height)) && Number(pageSize.height) > 0
          ? Number(pageSize.height) : base.height;
        state.pageStates.push({
          index: i,
          el: null,
          mounted: false,
          baseWidth: baseW,
          baseHeight: baseH,
          textContent: null,
          textPromise: null,
          textError: null,
          items: null,
          starts: null,
          pageText: '',
          canvas: null,
          textLayer: null,
          linkLayer: null,
          linkCleanup: null,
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
          tiles: null,
          tileLayer: null,
          tileToken: 0,
          tileScale: 0,
          shellW: baseW,
          shellH: baseH
        });
      }
      rebuildGeometry();
    }

    // A logical page is only numbers and cache state until a window or a direct jump needs it.
    function ensureShell(st) {
      if (st.el) return;
      var shell = st.el = h('div','pdfv-page');
      shell.setAttribute('data-page',String(st.index+1));
      shell.setAttribute('aria-label','第 '+(st.index+1)+' 页');
      shell.style.setProperty('--pdfv-base-w',st.shellW+'px');
      shell.style.setProperty('--pdfv-base-h',st.shellH+'px');
      shell.style.position = 'absolute';
      shell.style.left = shell.style.top = '0px';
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

    /* 一次写入全文档的缩放比例：已挂载页壳的 width/height 由 CSS calc() 继承换算，
       巨型 PDF 缩放 / 适应宽度时不再产生 O(页数) 的内联样式写入与重排。
       同时刷新虚拟滚动容器高度并重新定位已挂载页壳。 */
    function layoutPages() {
      pagesEl.style.setProperty('--pdfv-scale', String(state.scale));
      var logicalTotal = totalContentHeight();
      var viewH = scroller.clientHeight || 0;
      if (logicalTotal > MAX_LAYOUT_HEIGHT && state.numPages > 0) {
        /* 虚拟滚动模式：容器高度 = MAX_LAYOUT_HEIGHT + 视口高，
           scrollTop ∈ [0, MAX_LAYOUT_HEIGHT] 线性映射到逻辑滚动位置。 */
        state.virtualMaxScroll = MAX_LAYOUT_HEIGHT;
        pagesEl.style.height = Math.ceil(MAX_LAYOUT_HEIGHT + viewH) + 'px';
      } else {
        state.virtualMaxScroll = 0;
        pagesEl.style.height = Math.ceil(logicalTotal) + 'px';
      }
      repositionMounted();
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
      var maxH = 0;
      for (var i = 0; i < n; i += 1) {
        var st = list[i];
        var w = st.baseWidth || base.width;
        var ht = st.baseHeight || base.height;
        if (w > maxW) maxW = w;
        if (ht > maxH) maxH = ht;
        acc += ht;
        prefix[i + 1] = acc;
      }
      state.geoPrefix = prefix;
      state.geoMaxBaseW = maxW || base.width;
      state.geoMaxBaseH = maxH || base.height;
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

    /* 逻辑滚动位置 ↔ 原生 scrollTop：
       - 逻辑总高 ≤ MAX_LAYOUT_HEIGHT 时一一对应（virtualMaxScroll === 0）；
       - 超过时原生 scrollTop ∈ [0, MAX_LAYOUT_HEIGHT] 线性映射到 [0, maxScrollTop()]。 */
    function logicalScrollTop() {
      var raw = scroller.scrollTop || 0;
      if (!state.virtualMaxScroll) return raw;
      var logicalMax = maxScrollTop();
      if (!(logicalMax > 0)) return 0;
      return clamp(raw / state.virtualMaxScroll, 0, 1) * logicalMax;
    }

    // Several short sheets can share the last legal scroll position. Remember
    // an explicit target until the user moves away from that position.
    var pageAnchor = null;
    function setScrollTopLogical(y, index) {
      var logicalMax = maxScrollTop();
      var target = clamp(Number(y) || 0, 0, logicalMax);
      var raw = state.virtualMaxScroll
        ? (logicalMax > 0 ? target / logicalMax * state.virtualMaxScroll : 0)
        : target;
      pageAnchor = Number.isInteger(index) ? { index:index, top:raw } : null;
      scroller.scrollTop = raw;
    }

    /* 页壳挂载/定位：原生布局坐标 top = scrollTop + (逻辑页顶 - 逻辑滚动位置)。
       非虚拟滚动时等于逻辑页顶；虚拟滚动时把可见页壳钉在当前滚动视口附近，
       页面本身保持 1:1 真实尺寸，只是滚动条到内容的映射被压缩。 */
    function positionShell(st) {
      var top = pageTop(st.index);
      if (state.virtualMaxScroll) {
        top = (scroller.scrollTop || 0) + (top - logicalScrollTop());
      }
      st.el.style.top = top + 'px';
      st.el.style.left = pageLeft(st.index) + 'px';
    }

    function mountShell(st) {
      ensureShell(st);
      if (st.mounted) {
        positionShell(st);
        return;
      }
      positionShell(st);
      if (st.el.parentNode !== pagesEl) pagesEl.appendChild(st.el);
      st.mounted = true;
    }

    function unmountShell(st) {
      if (!st.mounted) return;
      if (st.el.parentNode === pagesEl) pagesEl.removeChild(st.el);
      st.mounted = false;
      if (!st.active && !st.queued) st.el = null;
    }

    function repositionMounted() {
      if (state.mountedFrom < 0) return;
      for (var i = state.mountedFrom; i <= state.mountedTo; i += 1) {
        var st = state.pageStates[i];
        if (st && st.mounted) positionShell(st);
      }
    }

    /* 只保留 [from, to] 的页壳在 DOM 中，其余（含已渲染页壳）detach 但保留位图缓存。 */
    function setMountedWindow(from, to) {
      var list = state.pageStates;
      if (!list.length) return;
      from = clamp(from, 0, list.length - 1);
      to = clamp(to, from, list.length - 1);
      var prevFrom = state.mountedFrom;
      var prevTo = state.mountedTo;
      // Keep horizontal overflow alive during a disjoint change of pages.
      // Removing every old shell first makes Chromium clamp scrollLeft to 0.
      for (var k=from;k<=to;k++) mountShell(list[k]);
      if (prevFrom >= 0 && prevFrom <= prevTo) {
        for (var i = prevFrom; i <= prevTo; i += 1) {
          if (i < from || i > to) {
            var old = list[i];
            if (old) unmountShell(old);
          }
        }
      }
      state.mountedFrom = from;
      state.mountedTo = to;
    }

    function mountDestination(index) {
      var st=state.pageStates[index];
      if(!st || st.mounted)return;
      setMountedWindow(Math.max(0,index-PREFETCH_PER_SIDE),Math.min(state.numPages-1,index+PREFETCH_PER_SIDE));
    }

    /* 用滚动位置反查当前页：以视口上方 1/3 处作为探针，按页顶坐标二分。 */
    function pageAtScroll() {
      var list = state.pageStates;
      if (!list.length) return 0;
      var top = logicalScrollTop();
      var height = scroller.clientHeight;
      if (pageAnchor) {
        var target = pageAnchor.index;
        if (list[target] && Math.abs(scroller.scrollTop - pageAnchor.top) <= 1 &&
            pageTop(target) < top + height && pageTop(target) + pageHeight(target) > top) return target;
        pageAnchor = null;
      }
      if (top > 0 && top >= maxScrollTop() - 1) return list.length - 1;
      var probe = top + Math.min(120, height * 0.3);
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
      return clamp((logicalScrollTop() - pageTop(index) + 12) / height, 0, 1);
    }

    function restoreScroll(index, ratio) {
      if (!state.pageStates[index]) return;
      setScrollTopLogical(Math.max(0, pageTop(index) + ratio * pageHeight(index) - 12), index);
      repositionMounted();
    }

    /* ---------- 跳转历史（回撤） ---------- */
    function viewSnapshot() {
      return {
        page: pageAtScroll(),
        top: Math.round(logicalScrollTop()),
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

    var navigationId=0;
    function goBack() {
      navigationId++;
      if (state.destroyed || !state.history.length) return false;
      cancelJumpFocus();
      var snap = state.history.pop();
      updateBackButton();
      if (!state.pageStates.length) return false;
      var index = clamp(snap.page || 0, 0, state.pageStates.length - 1);
      if (Math.abs(state.scale - snap.scale) >= 0.0005) applyScale(snap.scale);
      state.fitMode = !!snap.fitMode;
      var maxTop = maxScrollTop();
      var maxLeft = maxScrollLeft();
      setScrollTopLogical(clamp(snap.top, 0, maxTop), index);
      mountDestination(index);
      scroller.scrollLeft = clamp(snap.left, 0, maxLeft);
      repositionMounted();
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

    /* ---------- 跳转目标高亮框 ----------
       点击书签或页内链接后，在目标页上叠一个醒目的琥珀色框选 + 呼吸光晕，标出标题/目标文本行。
       先用目标点附近的兜底区域立即反馈，目标页文本就绪后再收窄到匹配的标题行；
       用户一旦滚动、缩放、点击拖动、改变窗口/面板尺寸或换页，立即收起。 */
    var jumpFrame = null;
    var jumpFrameEl = null;

    function clearJumpFrameEl() {
      if (jumpFrameEl && jumpFrameEl.parentNode) jumpFrameEl.parentNode.removeChild(jumpFrameEl);
      jumpFrameEl = null;
    }

    function cancelJumpFocus() {
      jumpFrame = null;
      clearJumpFrameEl();
    }

    function dismissJumpFocus() {
      if (jumpFrame) cancelJumpFocus();
    }

    function dismissJumpFocusIfResized() {
      if (!jumpFrame) return;
      var w = scroller.clientWidth || 0;
      var h = scroller.clientHeight || 0;
      if (Math.abs(w - jumpFrame.w) > 1 || Math.abs(h - jumpFrame.h) > 1) cancelJumpFocus();
    }

    function jumpTargetOffsetRect(st, offset) {
      if (!offset || offset.wholePage || !offset.rect) return null;
      var baseW = baseWidthOf(st);
      var baseH = baseHeightOf(st);
      var rx = Number(offset.rect.left);
      var ry = Number(offset.rect.top);
      var rw = Number(offset.rect.width);
      var rh = Number(offset.rect.height);
      if (!isFinite(rx) || !isFinite(ry) || !(rw > 0) || !(rh > 0)) return null;
      if (offset.label) {
        const x=Math.max(0,rx),y=Math.max(0,ry);
        const w=Math.min(baseW,rx+rw)-x,h=Math.min(baseH,ry+rh)-y;
        return w>0 && h>0 ? {x,y,w,h} : null;
      }
      var x = clamp(rx, 0, Math.max(0, baseW - 4));
      var y = clamp(ry, 0, Math.max(0, baseH - 4));
      return {
        x: x,
        y: y,
        w: clamp(rw, 4, Math.max(4, baseW - x)),
        h: clamp(rh, 4, Math.max(4, baseH - y))
      };
    }

    // Only the requested page is inspected. Glyph coordinates stay in the
    // MuPDF worker. The text-only adapter uses the same token matcher.
    async function pageTarget(st,query) {
      const page=await state.doc.getPage(st.index+1);
      if (page.getLabelTarget) return page.getLabelTarget(query);
      const text=await getPageText(st);
      const targets=SF.pdfLabels.targetIndex();
      for (const item of text?.items || []) targets.add(item);
      return targets.locate(query);
    }

    async function labelTarget(st,offset,key,indexed) {
      const query={key,indexed,rect:offset.wholePage?null:offset.rect};
      if (!offset.rect && (offset.hasLeft || offset.hasTop)) {
        query.point={x:offset.hasLeft?offset.left:null,y:offset.hasTop?offset.top:null};
      }
      const match=await pageTarget(st,query);
      if (!match) return null;
      const left=Math.max(0,match.left),top=Math.max(0,match.top);
      const width=Math.min(baseWidthOf(st),match.left+match.width)-left;
      const height=Math.min(baseHeightOf(st),match.top+match.height)-top;
      return width>0 && height>0 ? {left,top,width,height} : null;
    }

    function jumpTargetFallbackRect(st, offset) {
      var area = jumpTargetOffsetRect(st, offset);
      if (area) return area;
      var baseW = baseWidthOf(st);
      var baseH = baseHeightOf(st);
      if (offset && offset.hasTop) {
        var y = clamp((Number(offset.top) || 0) - 12, 0, Math.max(0, baseH - 48));
        if (offset.hasLeft) {
          var x = clamp((Number(offset.left) || 0) - 16, 0, Math.max(0, baseW - 160));
          return { x: x, y: y, w: Math.min(Math.max(160, baseW * 0.45), Math.max(24, baseW - x)), h: 52 };
        }
        return { x: 24, y: y, w: Math.max(60, baseW - 48), h: 52 };
      }
      return { x: 24, y: 24, w: Math.max(60, baseW - 48), h: Math.min(120, Math.max(48, baseH * 0.16)) };
    }

    function jumpTargetTextRect(st, offset, textContent) {
      var raw = (textContent && textContent.items) || [];
      var baseW = baseWidthOf(st);
      var baseH = baseHeightOf(st);
      var boxes = [];
      var i;
      for (i = 0; i < raw.length; i += 1) {
        var it = raw[i];
        if (!it || typeof it.str !== 'string') continue;
        var text = it.str.trim();
        if (!text) continue;
        var left = Number(it.left);
        var top = Number(it.top);
        if (!isFinite(left) || !isFinite(top)) continue;
        var fs = Number(it.fontSize) || Number(it.height) || 10;
        var w = Number(it.width);
        if (!(w > 0.5)) w = Math.max(1, text.length * fs * 0.55);
        var ht = Number(it.height) || fs;
        boxes.push({ left: left, top: top, w: w, h: ht > 0.5 ? ht : fs, fs: fs });
      }
      if (!boxes.length) return null;
      var anchor = null;
      var bestScore = Infinity;
      if (offset && offset.hasTop) {
        var ty = Number(offset.top) || 0;
        var tx = offset.hasLeft ? (Number(offset.left) || 0) : null;
        for (i = 0; i < boxes.length; i += 1) {
          var b = boxes[i];
          if (b.top + b.h < ty - 6) continue;
          if (b.top > ty + Math.max(90, b.fs * 4)) continue;
          var dy = b.top >= ty ? b.top - ty : ty - b.top;
          var score = dy;
          if (tx != null) {
            score += Math.abs(b.left - tx) * 0.4;
            if (b.left + b.w < tx - b.fs) score += 200;
          }
          if (score < bestScore) { bestScore = score; anchor = b; }
        }
        if (!anchor) {
          for (i = 0; i < boxes.length; i += 1) {
            var nb = boxes[i];
            var nd = nb.top + nb.h < ty ? ty - (nb.top + nb.h) : (nb.top > ty ? nb.top - ty : 0);
            if (tx != null) nd += Math.abs(nb.left - tx) * 0.1;
            if (nd < bestScore) { bestScore = nd; anchor = nb; }
          }
        }
      } else {
        for (i = 0; i < boxes.length; i += 1) {
          var topBox = boxes[i];
          if (!anchor || topBox.top < anchor.top - 0.5 ||
            (Math.abs(topBox.top - anchor.top) <= 0.5 && topBox.left < anchor.left)) anchor = topBox;
        }
      }
      if (!anchor) return null;
      var tol = Math.max(2, anchor.fs * 0.45);
      var x1 = anchor.left;
      var y1 = anchor.top;
      var x2 = anchor.left + anchor.w;
      var y2 = anchor.top + anchor.h;
      for (i = 0; i < boxes.length; i += 1) {
        var ob = boxes[i];
        if (ob === anchor) continue;
        if (Math.abs((ob.top + ob.h / 2) - (anchor.top + anchor.h / 2)) > tol) continue;
        var gap = Math.max(x1, ob.left) - Math.min(x2, ob.left + ob.w);
        if (gap > Math.max(anchor.fs * 2.5, 24)) continue;
        if (offset && offset.hasLeft && ob.left + ob.w < (Number(offset.left) || 0) - anchor.fs) continue;
        x1 = Math.min(x1, ob.left);
        y1 = Math.min(y1, ob.top);
        x2 = Math.max(x2, ob.left + ob.w);
        y2 = Math.max(y2, ob.top + ob.h);
      }
      x1 = clamp(x1, 0, Math.max(0, baseW - 4));
      y1 = clamp(y1, 0, Math.max(0, baseH - 4));
      x2 = clamp(x2, x1 + Math.min(4, baseW - x1), baseW);
      y2 = clamp(y2, y1 + Math.min(4, baseH - y1), baseH);
      return { x: x1, y: y1, w: Math.max(4, x2 - x1), h: Math.max(4, y2 - y1) };
    }

    function renderJumpFrame(focus, pageIndex, rect) {
      if (jumpFrame !== focus) return;
      var st = state.pageStates[pageIndex];
      if (!st) return;
      var scale = state.scale;
      var pageL = pageLeft(pageIndex);
      var pageT = pageTop(pageIndex);
      var pageW = pageWidth(pageIndex);
      var pageH = pageHeight(pageIndex);
      if (!rect) rect = jumpTargetFallbackRect(st, null);
      const px=focus.label?3:10, py=focus.label?3:8;
      var frameW = Math.min(Math.max(focus.label?6:24,rect.w*scale+2*px),pageW);
      var frameH = Math.min(Math.max(focus.label?6:20,rect.h*scale+2*py),pageH);
      var left = clamp(pageL + rect.x * scale - px, pageL, pageL + Math.max(0, pageW - frameW));
      var top = clamp(pageT + rect.y * scale - py, pageT, pageT + Math.max(0, pageH - frameH));
      if (state.virtualMaxScroll) {
        top = (scroller.scrollTop || 0) + (top - logicalScrollTop());
      }
      if (!jumpFrameEl) {
        jumpFrameEl = h('div', 'pdfv-jump-frame');
        jumpFrameEl.setAttribute('aria-hidden', 'true');
        jumpFrameEl.setAttribute('data-jump-frame', '1');
        pagesEl.appendChild(jumpFrameEl);
      }
      if (focus.label) jumpFrameEl.setAttribute('data-target','label');
      jumpFrameEl.setAttribute('data-page', String(pageIndex + 1));
      jumpFrameEl.style.left = Math.round(left) + 'px';
      jumpFrameEl.style.top = Math.round(top) + 'px';
      jumpFrameEl.style.width = Math.round(frameW) + 'px';
      jumpFrameEl.style.height = Math.round(frameH) + 'px';
    }

    function beginJumpFocus(pageIndex, offset) {
      cancelJumpFocus();
      var st = state.pageStates[pageIndex];
      if (!st) return;
      /* FitR 覆盖整页时只是一条“跳到该页”的目标，直接框整页既没有信息量也会像页面全部高亮；
         这时只做定位与聚焦，不再画高亮框。 */
      if (offset?.wholePage || offset?.unmatched) return;
      var focus = {
        label: !!offset?.label,
        top: scroller.scrollTop || 0,
        left: scroller.scrollLeft || 0,
        w: scroller.clientWidth || 0,
        h: scroller.clientHeight || 0
      };
      jumpFrame = focus;
      var fixed = jumpTargetOffsetRect(st, offset);
      if (focus.label && !fixed) { cancelJumpFocus(); return; }
      var cached = st.textContent;
      var rect = fixed || (cached ? jumpTargetTextRect(st, offset, cached) : null);
      renderJumpFrame(focus, pageIndex, rect || jumpTargetFallbackRect(st, offset));
      /* FitR 的矩形本身就是要框选的目标区域，不再按文本行收窄；其余目标等文本层就绪后收紧。 */
      if (fixed || cached) return;
      getPageText(st).then(function (text) {
        if (jumpFrame !== focus || state.destroyed) return;
        var better = jumpTargetTextRect(st, offset, text);
        if (better) renderJumpFrame(focus, pageIndex, better);
      }).catch(function () { /* 保持兜底框 */ });
    }

    var requestedPage = null;
    function goToPage(number) {
      navigationId++;
      cancelJumpFocus();
      var n = parseInt(number, 10);
      if (!isFinite(n) || state.destroyed) return;
      // Bookmarks and outline hits may arrive after the PDF handle but before
      // page geometry. Honor the last requested page once layout is possible.
      if (!state.pageStates.length) { requestedPage=n;return; }
      n = clamp(n - 1, 0, state.pageStates.length - 1);
      var targetTop = Math.max(0, pageTop(n) - 8);
      if (n !== pageAtScroll() || Math.abs(logicalScrollTop() - targetTop) >= 1) pushHistory('nav');
      setScrollTopLogical(targetTop, n);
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
      var rectW = null;
      var rectH = null;
      /* pdf.js 从 worker 结构化克隆过来的显式目标形如 [{num,gen}, {name:'XYZ'}, left, top, zoom]：
         view 名是只带 name 属性的 Name 对象，坐标在数组后续位置；
         也有已解析成 {name,left,top} 的对象形态。两种都兼容。 */
      var objMode = !!mode && typeof mode === 'object';
      if (name === 'XYZ') {
        left = objMode && mode.left != null ? mode.left : arr[2];
        top = objMode && mode.top != null ? mode.top : arr[3];
      } else if (name === 'FitH' || name === 'FitBH') {
        top = objMode && mode.top != null ? mode.top : arr[2];
      } else if (name === 'FitV' || name === 'FitBV') {
        left = objMode && mode.left != null ? mode.left : arr[2];
      } else if (name === 'FitR') {
        left = objMode && mode.left != null ? mode.left : arr[2];
        top = objMode && mode.top != null ? mode.top : arr[5];
        if (objMode && mode.width!=null && mode.height!=null) {
          rectW=Number(mode.width);
          rectH=Number(mode.height);
        } else {
          /* 旧式数组：[页引用, 'FitR', left, bottom, right, top]（PDF 用户空间 y 向上）。 */
          var rl = Number(arr[2]);
          var rb = Number(arr[3]);
          var rr = Number(arr[4]);
          var rt = Number(arr[5]);
          if (isFinite(rl) && isFinite(rb) && isFinite(rr) && isFinite(rt)) {
            rectW = rr - rl;
            rectH = rt - rb;
          }
        }
      }
      /* Fit / FitB 没有坐标参数：滚到该页顶部即可。null 坐标（如 XYZ 的 left/top 缺省）同样不参与定位。 */
      var hasLeft = left != null && isFinite(Number(left));
      var hasTop = top != null && isFinite(Number(top));
      var point = null;
      if (hasLeft || hasTop) {
        point = viewport.convertToViewportPoint(hasLeft ? Number(left) : 0, hasTop ? Number(top) : 0);
      }
      var rect = null;
      if (name === 'FitR' && hasLeft && hasTop && point &&
        rectW != null && rectH != null && isFinite(rectW) && isFinite(rectH) && rectW > 0 && rectH > 0) {
        var vscale = Number(viewport.scale) || 1;
        rect = {
          left: point[0],
          top: point[1],
          width: rectW * vscale,
          height: rectH * vscale
        };
      }
      var wholePage = false;
      if (rect) {
        var vpW = Number(viewport.width) || 0;
        var vpH = Number(viewport.height) || 0;
        if (vpW > 0 && vpH > 0) {
          var coversW = rect.width >= vpW * 0.9;
          var coversH = rect.height >= vpH * 0.9;
          var coversArea = rect.width * rect.height >= vpW * vpH * 0.85;
          if ((coversW && coversH) || coversArea) wholePage = true;
        }
      }
      var zoom = null;
      if (name === 'XYZ') {
        var z = objMode && mode.zoom != null ? mode.zoom : arr[4];
        if (z != null && isFinite(Number(z)) && Number(z) > 0) zoom = Number(z);
      }
      return {
        left: hasLeft && point ? point[0] : null,
        top: hasTop && point ? point[1] : 0,
        hasLeft: hasLeft,
        hasTop: hasTop,
        rect: rect,
        wholePage: wholePage,
        zoom: zoom
      };
    }

    /* 跳转聚焦比例：至少放大到适应宽度的 1.5 倍，巨幅页面至少 100%（保证可读）；
       FitR 带目标矩形时按矩形适配放大；目标自带更大的 zoom（XYZ）时优先采用；
       当前已经比这些比例更大时不缩回去。 */
    function focusScaleFor(pageIndex, offset, schematicLabel) {
      var destZoom = offset && offset.zoom;
      var rect = offset && !offset.wholePage && !offset.titleAnchor ? offset.rect : null;
      var baseW = baseWidthOf(state.pageStates[pageIndex]) || 612;
      var width = scroller.clientWidth || 0;
      var fit = width > 0 ? Math.max(120, width - PDF_GUTTER) / baseW : state.scale;
      if (schematicLabel && rect && rect.height>0 && rect.width>0) {
        // A net name is an anchor on a wire. Keep enough of that wire and
        // the adjacent pins in view. Never undo an explicit higher zoom.
        // Use the original line height for reading distance. Tightening the
        // mark to capital-letter ink must not zoom away nearby ICs and pins.
        const thickness=Math.min(rect.height,rect.width);
        const line=clamp(offset.lineSize||thickness,thickness,thickness*2);
        var readable=Math.min(24/line, (width||612)*0.45/rect.width,
          (scroller.clientHeight||792)*0.45/rect.height, FOCUS_RECT_MAX_SCALE);
        return clamp(Math.max(state.scale,fit,readable),MIN_SCALE,MAX_SCALE);
      }
      var want = Math.max(fit * FOCUS_ZOOM_FACTOR, FOCUS_MIN_SCALE);
      if (rect && rect.width > 0 && rect.height > 0) {
        var viewW = width || 0;
        var viewH = scroller.clientHeight || 0;
        if (viewW > 0 && viewH > 0) {
          var rectFit = Math.min(
            viewW * FOCUS_RECT_FILL / rect.width,
            viewH * FOCUS_RECT_FILL / rect.height
          );
          rectFit = clamp(rectFit, MIN_SCALE, Math.min(MAX_SCALE, FOCUS_RECT_MAX_SCALE));
          if (rectFit > want) want = rectFit;
        }
      }
      if (offset && offset.titleAnchor) {
        const box=offset.rect;
        const readable=Math.min(14/Math.min(box.width,box.height),FOCUS_TITLE_MAX_SCALE);
        want=Math.max(want,readable);
        var anchorW = width || 0;
        var anchorH = scroller.clientHeight || 0;
        var anchorBaseH = baseHeightOf(state.pageStates[pageIndex]) || 1;
        if (anchorW > 0 && anchorH > 0) {
          var ax = clamp(Number(offset.titleAnchor.x) || 0, 0.5, Math.max(0.5, baseW - 0.5));
          var ay = clamp(Number(offset.titleAnchor.y) || 0, 0.5, Math.max(0.5, anchorBaseH - 0.5));
          var centerNeed = Math.max(
            anchorW / (2 * ax),
            anchorW / (2 * Math.max(0.5, baseW - ax)),
            anchorH / (2 * ay),
            anchorH / (2 * Math.max(0.5, anchorBaseH - ay))
          );
          centerNeed = clamp(centerNeed + 0.01, MIN_SCALE, Math.min(MAX_SCALE, FOCUS_TITLE_MAX_SCALE));
          if (centerNeed > want) want = centerNeed;
        }
      }
      if (destZoom && isFinite(destZoom) && destZoom > 0) want = Math.max(want, destZoom);
      return clamp(Math.max(state.scale, want), MIN_SCALE, MAX_SCALE);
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

    function goToDestination(dest, opts) {
      var request=++navigationId;
      if (!state.pageStates.length) return Promise.resolve(false);
      opts = opts || {};
      return resolveDestination(dest).then(function (arr) {
        if (request!==navigationId || !arr || state.destroyed) return false;
        return destinationPageIndex(arr[0]).then(function (pageIndex) {
          if (state.destroyed || pageIndex < 0 || pageIndex >= state.pageStates.length) return false;
          return destinationViewport(pageIndex).then(function (baseViewport) {
            if (request!==navigationId || state.destroyed || !state.pageStates[pageIndex]) return false;
            /* 目标页真实尺寸以 MuPDF 返回的 viewport 为准；即使尺寸表不可用或渲染尚未完成，
               跳转前也先同步该页页壳尺寸并重建几何，避免按第一页尺寸算落点。 */
            var targetSt = state.pageStates[pageIndex];
            var vpW = Number(baseViewport && baseViewport.width) || 0;
            var vpH = Number(baseViewport && baseViewport.height) || 0;
            if (targetSt && vpW > 0 && vpH > 0 &&
              (Math.abs(baseWidthOf(targetSt) - vpW) > 0.5 || Math.abs(baseHeightOf(targetSt) - vpH) > 0.5)) {
              targetSt.baseWidth = vpW;
              targetSt.baseHeight = vpH;
              syncShellSize(targetSt);
            }
            var offset = destinationScrollOffset(arr, baseViewport);
            const indexed=!!(opts.labelText || opts.schematicLabel || opts.exactLabel);
            const title=opts.title || opts.text;
            let key=opts.labelText ? SF.pdfLabels?.plain(opts.labelText) :
              !indexed && SF.pdfLabels?.targetKey(title);
            // Internal PDF links have no bookmark title. Read the text under
            // the clicked annotation only on demand, even in a dense drawing.
            const source=opts.link && !key && (offset.rect || (offset.hasLeft && offset.hasTop)) ?
              pageTarget(opts.link.page,{source:opts.link.rect}).catch(()=>'') : null;
            return Promise.resolve(source).then(sourceKey=>{
              if (request!==navigationId || state.destroyed) return null;
              key=key || sourceKey;
              return key && !opts.ocr ? labelTarget(targetSt,offset,key,indexed).catch(()=>null) : null;
            }).then(function (match) {
              if (request!==navigationId || state.destroyed || !state.pageStates[pageIndex]) return false;
              if (match) {
                if(indexed && offset.rect) offset.lineSize=Math.min(offset.rect.width,offset.rect.height);
                offset.rect=match;
                offset.wholePage=false;
                if(!indexed) offset.titleAnchor={x:match.left+match.width/2,y:match.top+match.height/2};
              }
              // Existing indexed/OCR rows already have a box even when the
              // text layer is unavailable. A bookmark's camera alone is not
              // proof of a match. Still navigate, but don't mark that window.
              offset.label=!!(match || (indexed && offset.rect));
              offset.unmatched=!!(key && !indexed && !match);
              var targetScale = focusScaleFor(pageIndex, offset, opts.schematicLabel);
              var scaleChanged = Math.abs(targetScale - state.scale) >= 0.0005;
              if (scaleChanged) {
                /* 先记录跳转前视图（旧缩放/滚动），再放大并聚焦目标。 */
                state.fitMode = false;
                pushHistory('nav');
                applyScale(targetScale);
              }
              /* 有落点坐标时把落点放到视口中央；Fit/FitB 没有坐标，仍从页顶开始。
                 FitR 带矩形时把矩形中心放到视口中央；靠近文档边缘时只能 clamp 到可滚动范围。 */
              var focusLeft = offset.hasLeft ? offset.left : null;
              var focusTop = offset.hasTop ? offset.top : null;
              if (offset.rect) {
                focusLeft = offset.rect.left + offset.rect.width / 2;
                focusTop = offset.rect.top + offset.rect.height / 2;
              }
              var hasFocusTop = focusTop != null && isFinite(Number(focusTop));
              var hasFocusLeft = focusLeft != null && isFinite(Number(focusLeft));
              var targetTop = hasFocusTop
                ? Math.round(pageTop(pageIndex) + focusTop * state.scale - scroller.clientHeight / 2)
                : Math.round(pageTop(pageIndex) - 8);
              targetTop = clamp(targetTop, 0, maxScrollTop());
              var targetLeft = null;
              if (hasFocusLeft) {
                targetLeft = clamp(
                  Math.round(pageLeft(pageIndex) + focusLeft * state.scale - scroller.clientWidth / 2),
                  0,
                  maxScrollLeft()
                );
              }
              var moved = pageIndex !== pageAtScroll() ||
                Math.abs(logicalScrollTop() - targetTop) >= 1 ||
                (targetLeft != null && Math.abs(scroller.scrollLeft - targetLeft) >= 1);
              if (!scaleChanged && moved) pushHistory('nav');
              setScrollTopLogical(targetTop, pageIndex);
              // A cached page can be wider than every currently mounted
              // shell. Restore its native scroll extent before setting x.
              mountDestination(pageIndex);
              if (targetLeft != null) scroller.scrollLeft = targetLeft;
              repositionMounted();
              state.currentPage = pageIndex;
              pageInput.value = String(pageIndex + 1);
              /* 目标页先入队拿到渲染槽，再补齐新视口附近页；不等 scroll 事件的 rAF 回调。 */
              renderPage(pageIndex, true);
              renderNearby();
              if (typeof inst.onPageChanged === 'function') inst.onPageChanged(pageIndex + 1);
              beginJumpFocus(pageIndex, offset);
              return true;
            });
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
                page: page,
                dest: item && item.dest != null ? item.dest : null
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
      clearTiles(st);
      if (st.renderTask) {
        try { st.renderTask.cancel(); } catch (err) { /* 已结束 */ }
        st.renderTask = null;
      }
      if (st.canvas) {
        st.canvas.remove();
        st.canvas.width = st.canvas.height = 0;
      }
      if (st.textLayer && st.textLayer.parentNode) st.textLayer.parentNode.removeChild(st.textLayer);
      disposeLinkLayer(st);
      st.canvas = null;
      st.textLayer = null;
      st.textDivs = [];
      st.painted = {};
      st.rendered = false;
      st.stale = false;
      st.renderedScale = 0;
      st.textTask = null;
      if (!st.mounted) st.el=null;
      if (state.paused || state.destroyed) releaseText(st);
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
        clearTiles(st);
        if (st.renderTask) {
          try { st.renderTask.cancel(); } catch (err) { /* 已结束 */ }
          st.renderTask = null;
        }
        if (!st.rendered && !st.canvas) {
          settleRender(st);
          continue;
        }
        st.stale = true;
        scaleLayers(st);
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
        scheduleTilesRefresh(TILE_SCROLL_IDLE_MS);
      }, ZOOM_RERENDER_DELAY);
    }

    function releaseText(st) {
      state.geometry.delete(st);
      st.textContent=st.items=st.starts=null;
    }
    function touchText(st) {
      state.geometry.delete(st);
      state.geometry.set(st,true);
      // Keep the compact searchable strings. Geometry is recoverable from the worker.
      if (state.geometry.size <= 12) return;
      for (var page of state.geometry.keys()) {
        if (!page.active && page!==st) releaseText(page);
        if (state.geometry.size <= 12) break;
      }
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
        items.push(raw);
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
      st.indexed = true;
      touchText(st);
    }

    function getPageText(st,background) {
      if (st.textContent) {touchText(st);return Promise.resolve(st.textContent);}
      if (st.textPromise) return st.textPromise;
      if (!state.doc) return Promise.reject(new Error('PDF 尚未加载'));
      st.textPromise = state.doc.getPage(st.index + 1).then(function (page) {
        return page.getTextContent({background:!!background});
      }).then(function (textContent) {
        if (!state.destroyed) cacheText(st, textContent);
        return textContent;
      }).finally(function () { st.textPromise=null; });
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
        var yieldEvery = total > 80 ? 1 : 4;
        function worker() {
          if (state.destroyed || nextIndex >= total) return Promise.resolve();
          if (state.paused) return new Promise(function (resolve) { state.resumeJobs.push(resolve); }).then(worker);
          if (state.renderQueue.length || state.runningRender > 0 || state.zoomSettling || isResizeBusy()) {
            return new Promise(function (resolve) { setTimeout(resolve, PREFETCH_WAIT_MS); })
              .then(worker);
          }
          var index = nextIndex;
          nextIndex += 1;
          var st = state.pageStates[index];
          return (st.indexed ? Promise.resolve() : getPageText(st,true)).then(function () {
            state.readyPages += 1;
            if (index % yieldEvery === yieldEvery - 1) {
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
      if (state.destroyed || state.paused) return;
      /* 拖拽面板/分隔条/窗口期间不发起新的页面渲染（MuPDF 渲染在主线程上），
        队列留到松手后由 resumeAfterBusy 统一继续。 */
      if (isResizeBusy()) {
        if (state.renderQueue.length) scheduleBusyRetry();
        return;
      }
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
      if (!st || state.destroyed || state.paused || !state.doc) return Promise.resolve();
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
      ensureShell(st);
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
        var dpr = Math.max(1, window.devicePixelRatio || 1);
        var ratio = dpr;
        /* 理想像素超过整页上限时进入瓦片模式：底座只画低分辨率底图（面积 ≤ 3MP），
           清晰细节交给视口附近的瓦片，避免超高缩放时一次性画一整张巨图。 */
        var detail = vw * dpr > MAX_CANVAS_DIM + 0.5 || vh * dpr > MAX_CANVAS_DIM + 0.5 ||
          vw * vh * dpr * dpr > MAX_CANVAS_AREA + 4096;
        if (detail) {
          ratio = Math.min(ratio, TILE_DETAIL_DIM / vw, TILE_DETAIL_DIM / vh,
            Math.sqrt(TILE_DETAIL_AREA / (vw * vh)));
        }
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
        scheduleTilesRefresh(TILE_SCROLL_IDLE_MS);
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

    function scaleLayers(st) {
      if (st.textLayer) {
        st.textLayer.style.transformOrigin='0 0';
        st.textLayer.style.transform='scale('+(state.scale/(st.textScale || state.scale))+')';
      }
      if (st.linkLayer) {
        st.linkLayer.style.transformOrigin='0 0';
        st.linkLayer.style.transform='scale('+(state.scale/(st.linkScale || state.scale))+')';
      }
    }
    // Swapping a bitmap never changes the text or links on that page. Retain both
    // layers and their live selection when a stepped or wheel zoom settles.
    function commitPageRender(st, page, canvas, viewport, epoch, renderScale) {
      var old=st.canvas;
      st.canvas=canvas;
      st.renderedScale=renderScale;
      if (old && old.parentNode) old.replaceWith(canvas);
      else st.el.insertBefore(canvas,st.el.firstChild);
      if (old) old.width=old.height=0;
      if (!st.linkLayer) {
        st.linkScale=renderScale;
        buildLinkLayer(st,page,viewport,epoch);
      }
      scaleLayers(st);
      if (st.textLayer) return;
      st.textScale=renderScale;
      return buildTextLayer(st, page, viewport, epoch);
    }

    function buildTextLayer(st, page, viewport, epoch) {
      return getPageText(st).then(function (textContent) {
        if (state.destroyed || epoch !== st.epoch) return null;
        var layer = h('div', 'textLayer');
        layer.style.width = viewport.width + 'px';
        layer.style.height = viewport.height + 'px';
        /* --scale-factor 保留给样式/缩放钩子使用；文本层由本文件按行直接排版，
           不再依赖 pdf.js 的 renderTextLayer。字号以基础视口 1pt 为基准，
           MuPDF 适配层返回的每行 item 带 left/top（PDF 用户空间点）与 fontSize。 */
        var scale = viewport.scale || 1;
        layer.style.setProperty('--scale-factor', String(scale));
        var divs = [];
        if (st.stale && st.renderedScale) {
          layer.style.transformOrigin = '0 0';
          layer.style.transform = 'scale(' + (state.scale / st.renderedScale) + ')';
        }
        var rawItems = (textContent && textContent.items) || [];
        for (var i = 0; i < rawItems.length; i += 1) {
          var item = rawItems[i];
          if (!item || typeof item.str !== 'string') continue;
          if (!item.str) { divs.push(null); continue; }
          var span = document.createElement('span');
          span.textContent = item.str;
          var fontSize = (Number(item.fontSize) || Number(item.height) || 10) * scale;
          var left = (Number(item.left) || 0) * scale;
          var top = (item.top == null ? 0 : Number(item.top) || 0) * scale;
          if (item.angle) {
            if (item.angle === -90 || Math.abs(item.angle) === 180) top += item.height * scale;
            if (item.angle === 90 || Math.abs(item.angle) === 180) left += item.width * scale;
            span.style.transform = 'rotate(' + item.angle + 'deg)';
          }
          span.style.left = left + 'px';
          span.style.top = top + 'px';
          span.style.fontSize = fontSize + 'px';
          span.style.lineHeight = '1';
          span.style.fontFamily = 'sans-serif';
          span.style.transformOrigin = '0 0';
          layer.appendChild(span);
          divs.push(span);
        }
        st.textLayer = layer;
        st.textDivs = divs;
        st.el.appendChild(layer);
        paintPageHighlights(st.index);
        return null;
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
    function disposeLinkLayer(st) {
      if (st.linkCleanup) {
        try { st.linkCleanup(); } catch (err) { /* ignore */ }
        st.linkCleanup = null;
      }
      if (st.linkLayer && st.linkLayer.parentNode) st.linkLayer.parentNode.removeChild(st.linkLayer);
      st.linkLayer = null;
    }

    function followPdfLink(page,entry,viewport) {
      if (entry.url) { openLink(entry.url); return; }
      const scale=Number(viewport.scale)||1;
      const rect={left:entry.left/scale,top:entry.top/scale,width:entry.width/scale,height:entry.height/scale};
      goToDestination(entry.dest,{link:{page,rect}});
    }

    /* 密集链接页（单页成百上千个跳转注解）：不再逐条建锚点，改为整页坐标命中测试。
       链接表存成普通数组，事件委托挂在页壳上；hover 时只移动一个浮层，保持热区反馈。 */
    function buildDenseLinkLayer(st, entries, viewport) {
      var layer = h('div', 'pdfv-links pdfv-links-dense');
      var hover = h('div', 'pdfv-link-hover');
      hover.style.display = 'none';
      layer.appendChild(hover);
      st.el.appendChild(layer);
      st.linkLayer = layer;
      var boxW = Math.max(1, viewport.width);
      var boxH = Math.max(1, viewport.height);
      // Vertical bins bound hit testing without changing overlap order. Large target
      // rectangles are tested separately to avoid multiplying them across every row.
      var bins = new Map(), spans = [];
      var binSize = Math.max(16, boxH / Math.min(512, Math.sqrt(entries.length)*2));
      entries.forEach(function (item,i) {
        var a=Math.floor(item.top/binSize), b=Math.floor((item.top+item.height)/binSize);
        if (b-a>8) {spans.push(i);return;}
        for (var row=a;row<=b;row++) {
          if (!bins.has(row)) bins.set(row,[]);
          bins.get(row).push(i);
        }
      });
      var active = null;
      function locate(ev) {
        var r = st.el.getBoundingClientRect();
        var factor = state.scale / (st.linkScale || state.scale);
        var sx = r && r.width > 0 ? r.width / boxW : factor;
        var sy = r && r.height > 0 ? r.height / boxH : factor;
        var x = (ev.clientX - (r ? r.left : 0)) / sx;
        var y = (ev.clientY - (r ? r.top : 0)) / sy;
        var nearby = bins.get(Math.floor(y/binSize)) || [];
        var i=nearby.length-1,j=spans.length-1;
        while (i>=0 || j>=0) {
          var k = j<0 || (i>=0 && nearby[i]>spans[j]) ? nearby[i--] : spans[j--];
          var e = entries[k];
          if (x >= e.left && x < e.left + e.width && y >= e.top && y < e.top + e.height) return e;
        }
        return null;
      }
      function setHover(entry) {
        if (entry === active) return;
        active = entry;
        if (!entry) {
          hover.style.display = 'none';
          st.el.style.cursor = '';
          st.el.removeAttribute('title');
          return;
        }
        hover.style.display = 'block';
        hover.style.left = entry.left + 'px';
        hover.style.top = entry.top + 'px';
        hover.style.width = entry.width + 'px';
        hover.style.height = entry.height + 'px';
        st.el.style.cursor = 'pointer';
        st.el.setAttribute('title', entry.url || '跳转到目标位置');
      }
      function onMove(ev) { setHover(locate(ev)); }
      function onLeave() { setHover(null); }
      function onClick(ev) {
        var entry = locate(ev);
        if (!entry) return;
        ev.preventDefault();
        ev.stopPropagation();
        followPdfLink(st,entry,viewport);
      }
      st.el.addEventListener('mousemove', onMove);
      st.el.addEventListener('mouseleave', onLeave);
      st.el.addEventListener('click', onClick);
      st.linkCleanup = function () {
        st.el.removeEventListener('mousemove', onMove);
        st.el.removeEventListener('mouseleave', onLeave);
        st.el.removeEventListener('click', onClick);
        st.el.style.cursor = '';
        st.el.removeAttribute('title');
      };
    }

    function buildLinkLayer(st, page, viewport, epoch) {
      if (typeof page.getAnnotations !== 'function') return Promise.resolve();
      return Promise.resolve()
        .then(function () { return page.getAnnotations({ intent: 'display' }); })
        .then(function (annots) {
          if (state.destroyed || epoch !== st.epoch) return;
          var list = Array.isArray(annots) ? annots : [];
          var entries = [];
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
            entries.push({ left: left, top: top, width: width, height: height, url: url, dest: dest });
          }
          if (!entries.length) return;
          if (state.destroyed || epoch !== st.epoch) return;
          var layer = null;
          if (entries.length > DENSE_LINK_LIMIT) {
            buildDenseLinkLayer(st, entries, viewport);
            layer = st.linkLayer;
          } else {
            layer = h('div', 'pdfv-links');
            for (var e = 0; e < entries.length; e += 1) {
              var item = entries[e];
              var a = document.createElement('a');
              a.className = 'pdfv-link';
              a.href = '#';
              a.tabIndex = 0;
              a.title = item.url || '跳转到目标位置';
              a.setAttribute('aria-label', item.url ? ('打开链接：' + item.url) : '跳到 PDF 内的目标位置');
              if (item.url) a.setAttribute('data-url', item.url);
              a.style.left = item.left + 'px';
              a.style.top = item.top + 'px';
              a.style.width = item.width + 'px';
              a.style.height = item.height + 'px';
              (function (target) {
                function activate(ev) {
                  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
                  followPdfLink(st,target,viewport);
                }
                a.addEventListener('click', activate);
                a.addEventListener('keydown', function (ev) {
                  if (ev.key === 'Enter' || ev.key === ' ') activate(ev);
                });
              })(item);
              layer.appendChild(a);
            }
            st.el.appendChild(layer);
            st.linkLayer = layer;
          }
          if (!layer) return;
          layer.style.width=viewport.width+'px';
          layer.style.height=viewport.height+'px';
          /* 文本/位图已在新比例下重建、链接层还在异步解析时又发生缩放：
             新挂上去的链接层也要补上同样的 transform，热区才和位图对齐。 */
          if (st.stale && st.renderedScale) {
            var factor = state.scale / st.renderedScale;
            layer.style.transformOrigin = '0 0';
            layer.style.transform = 'scale(' + factor + ')';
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
      var top = logicalScrollTop();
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
      if (state.destroyed || state.paused) return;
      var list = state.pageStates;
      if (!list.length) return;
      var visible = computeVisibleRange();
      state.visibleRange = visible;
      var first = visible.first;
      var last = visible.last;
      var keepFrom = Math.max(0, first - PREFETCH_PER_SIDE);
      var keepTo = Math.min(list.length - 1, last + PREFETCH_PER_SIDE);
      /* 页壳虚拟化：DOM 中只保留视口窗口 ± PREFETCH_PER_SIDE 的页壳。 */
      setMountedWindow(keepFrom, keepTo);
      state.visibleIndices = [];
      for (var i = first; i <= last; i += 1) state.visibleIndices.push(i);
      // Drop far-off queued jobs on fast scroll. Visible work always precedes
      // the speculative band and cache eviction never blanks the visible window.
      state.renderQueue=state.renderQueue.filter(function (i) {
        if (i>=keepFrom && i<=keepTo) return true;
        var page=list[i];
        if (page && page.queued) settleRender(page);
        return false;
      });
      for (var k = first; k <= last; k += 1) renderPage(k);
      for (var before=first-1;before>=keepFrom;before--) renderPage(before);
      for (var after=last+1;after<=keepTo;after++) renderPage(after);
      /* 离开窗口的旧位图及时释放（LRU 保底），避免翻页/缩放一路累积 canvas 撑爆显存。 */
      if (!state.zoomSettling) {
        if (isResizeBusy()) scheduleBusyRetry();
        else evictPageCache(keepFrom, keepTo);
      }
      scheduleTilesRefresh(TILE_SCROLL_IDLE_MS);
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
        totalPixels += pagePixels(active[i]);
      }
      for (i = 0; i < active.length; i += 1) {
        var st = active[i];
        if (!st.active || st.rendering || st.queued) continue;
        if (st.index>=state.visibleRange.first && st.index<=state.visibleRange.last) continue;
        var outside = st.index < keepFrom - CACHE_RETAIN_PAGES || st.index > keepTo + CACHE_RETAIN_PAGES;
        var overCount = state.activePages.length > MAX_CACHED_PAGES;
        var pixels = pagePixels(st);
        var overPixels = totalPixels > MAX_CACHE_PIXELS && pixels > 0;
        if (!outside && !overCount && !overPixels) continue;
        totalPixels -= pixels;
        clearPageVisual(st);
      }
    }

    var scrollRaf = 0;
    function onScroll() {
      if (state.paused || state.destroyed) return;
      if (jumpFrame &&
        (Math.abs((scroller.scrollTop || 0) - jumpFrame.top) > 1.5 ||
          Math.abs((scroller.scrollLeft || 0) - jumpFrame.left) > 1.5)) {
        cancelJumpFocus();
      }
      /* 虚拟滚动模式下 scrollTop 与逻辑位置线性相关：先同步重定位已挂载页壳，
         避免页壳随原生滚动速度移动时与逻辑位置错位（一帧都不能滞后）。 */
      repositionMounted();
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(function () {
        scrollRaf = 0;
        updateCurrentPage();
        renderNearby();
      });
    }

    function applyScale(nextScale, anchor) {
      if (!state.baseSize) return;
      cancelJumpFocus();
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
        keepY = (logicalScrollTop() + anchorY) * (next / oldScale);
      }
      state.scale = next;
      layoutPages();
      /* 保留旧位图并拉伸；位图重建延迟到缩放停止之后（见 schedulePageRefresh）。 */
      markPagesStale();
      if (anchor) {
        var maxTop = maxScrollTop();
        var maxLeft = maxScrollLeft();
        setScrollTopLogical(clamp(Math.round(keepY - anchorY), 0, maxTop));
        scroller.scrollLeft = clamp(Math.round(keepX - anchorX), 0, maxLeft);
        repositionMounted();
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
      dismissJumpFocus();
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
      applyScale(available / currentFitBaseWidth());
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
      var next = clamp((width - PDF_GUTTER) / currentFitBaseWidth(), MIN_SCALE, MAX_SCALE);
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
      if (state.destroyed || state.paused) return;
      if (state.resizeRaf) return;
      state.resizeRaf = requestAnimationFrame(function () {
        state.resizeRaf = 0;
        if (state.destroyed || state.paused) return;
        dismissJumpFocusIfResized();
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
        renderNearby();
        scheduleTilesRefresh(0);
      });
    }

    function onResize() {
      if (state.paused || state.destroyed) return;
      dismissJumpFocusIfResized();
      requestResizeCheck();
    }

    function onSashDragEnd() {
      requestResizeCheck();
    }

    /* ---------- 高倍瓦片 ---------- */
    /* 一页当前真正占用的 canvas 像素（底座 + 已完成的瓦片），用于位图缓存淘汰。 */
    function pagePixels(st) {
      if (!st) return 0;
      var px = st.canvas ? (st.canvas.width || 0) * (st.canvas.height || 0) : 0;
      if (st.tiles) {
        var keys = Object.keys(st.tiles);
        for (var i = 0; i < keys.length; i += 1) {
          var canvas = st.tiles[keys[i]].canvas;
          if (canvas) px += (canvas.width || 0) * (canvas.height || 0);
        }
      }
      return px;
    }

    function clearTiles(st) {
      if (!st) return;
      st.tileToken = (st.tileToken || 0) + 1;
      st.tiles = null;
      st.tileScale = 0;
      if (st.tileLayer && st.tileLayer.parentNode) st.tileLayer.parentNode.removeChild(st.tileLayer);
      st.tileLayer = null;
    }

    /* 当前缩放比例下整页理想位图是否会超过上限——与 startPageRender 的 detail 判定一致。 */
    function detailModeFor(st, scale) {
      var dpr = Math.max(1, window.devicePixelRatio || 1);
      var vw = Math.max(1, (st.baseWidth || 612) * scale);
      var vh = Math.max(1, (st.baseHeight || 792) * scale);
      return vw * dpr > MAX_CANVAS_DIM + 0.5 || vh * dpr > MAX_CANVAS_DIM + 0.5 ||
        vw * vh * dpr * dpr > MAX_CANVAS_AREA + 4096;
    }

    function scheduleTilesRefresh(delay) {
      if (state.destroyed) return;
      if (state.tileTimer) clearTimeout(state.tileTimer);
      state.tileTimer = setTimeout(function () {
        state.tileTimer = 0;
        if (state.destroyed) return;
        updateTiles();
      }, delay == null ? TILE_SCROLL_IDLE_MS : delay);
    }

    function scheduleBusyRetry() {
      if (state.destroyed || state.busyTimer) return;
      state.busyTimer = setTimeout(function () {
        state.busyTimer = 0;
        if (state.destroyed) return;
        if (isResizeBusy()) { scheduleBusyRetry(); return; }
        resumeAfterBusy();
      }, 120);
    }

    function resumeAfterBusy() {
      if (state.destroyed || !state.doc) return;
      pumpRenderQueue();
      renderNearby();
      requestResizeCheck();
      scheduleTilesRefresh(0);
    }

    /* 只给视口附近（含 overscan）的瓦片排队；离开视口的瓦片立即丢弃，
       缩放或重建后 tileScale 不符也会整体清掉由下一轮重建。 */
    function updateTiles() {
      if (state.paused || state.destroyed || !state.doc || !state.baseSize) return;
      if (state.zoomSettling) return;
      if (isResizeBusy()) { scheduleBusyRetry(); return; }
      var dpr = Math.max(1, window.devicePixelRatio || 1);
      var scale = state.scale;
      var viewTop = logicalScrollTop();
      var viewLeft = scroller.scrollLeft || 0;
      var viewW = scroller.clientWidth || 0;
      var viewH = scroller.clientHeight || 0;
      if (!(viewW > 0 && viewH > 0)) return;
      var visible = state.visibleRange || computeVisibleRange();
      var first = visible.first;
      var last = visible.last;
      if (first < 0 || last < first) return;
      if (last - first + 1 > MAX_VISIBLE_RENDER) {
        var center = Math.round((first + last) / 2);
        first = Math.max(0, center - Math.floor(MAX_VISIBLE_RENDER / 2));
        last = Math.min(state.pageStates.length - 1, first + MAX_VISIBLE_RENDER - 1);
      }
      for (var i = first; i <= last; i += 1) {
        var st = state.pageStates[i];
        if (!st) continue;
        if (!detailModeFor(st, scale) || !st.rendered || st.stale || st.renderedScale !== scale) {
          if (st.tiles) clearTiles(st);
          continue;
        }
        var bw = st.shellW || 612;
        var bh = st.shellH || 792;
        var pageCssW = bw * scale;
        var pageCssH = bh * scale;
        var visLeft = viewLeft - pageLeft(i);
        var visTop = viewTop - pageTop(i);
        var x0 = clamp((visLeft - TILE_OVERSCAN) / scale, 0, bw);
        var y0 = clamp((visTop - TILE_OVERSCAN) / scale, 0, bh);
        var x1 = clamp((visLeft + viewW + TILE_OVERSCAN) / scale, 0, bw);
        var y1 = clamp((visTop + viewH + TILE_OVERSCAN) / scale, 0, bh);
        if (!(x1 > x0 && y1 > y0)) {
          if (st.tiles) clearTiles(st);
          continue;
        }
        var tileW = TILE_CSS_SIZE / scale;
        var tileH = TILE_CSS_SIZE / scale;
        var cols = Math.ceil(bw / tileW);
        var rows = Math.ceil(bh / tileH);
        var c0 = clamp(Math.floor(x0 / tileW), 0, cols - 1);
        var c1 = clamp(Math.floor(Math.max(0, x1 - 1e-6) / tileW), 0, cols - 1);
        var r0 = clamp(Math.floor(y0 / tileH), 0, rows - 1);
        var r1 = clamp(Math.floor(Math.max(0, y1 - 1e-6) / tileH), 0, rows - 1);
        if (!st.tiles || st.tileScale !== scale) {
          clearTiles(st);
          st.tiles = {};
          st.tileScale = scale;
        }
        if (!st.tileLayer) {
          st.tileLayer = h('div', 'pdfv-tiles');
          st.el.appendChild(st.tileLayer);
        }
        var wanted = {};
        for (var r = r0; r <= r1; r += 1) {
          for (var c = c0; c <= c1; c += 1) {
            var key = c + ',' + r;
            wanted[key] = true;
            if (st.tiles[key]) continue;
            var tx = c * tileW;
            var ty = r * tileH;
            var tile = {
              key: key,
              x: tx,
              y: ty,
              width: Math.min(tileW, bw - tx),
              height: Math.min(tileH, bh - ty),
              scale: scale,
              canvas: null,
              rendering: false,
              cancelled: false,
              st: st
            };
            st.tiles[key] = tile;
            state.tileQueue.push(tile);
          }
        }
        var keys = Object.keys(st.tiles);
        for (var k = 0; k < keys.length; k += 1) {
          if (wanted[keys[k]]) continue;
          var old = st.tiles[keys[k]];
          old.cancelled = true;
          if (old.canvas && old.canvas.parentNode) old.canvas.parentNode.removeChild(old.canvas);
          delete st.tiles[keys[k]];
        }
      }
      pumpTileQueue();
    }

    function pumpTileQueue() {
      if (state.destroyed || state.paused) return;
      if (state.zoomSettling) return;
      if (isResizeBusy()) {
        if (state.tileQueue.length) scheduleBusyRetry();
        return;
      }
      while (state.tileRunning < TILE_CONCURRENCY && state.tileQueue.length) {
        var tile = state.tileQueue.shift();
        var st = tile && tile.st;
        if (!tile || tile.cancelled || !st || !st.tiles || st.tiles[tile.key] !== tile) continue;
        if (!st.mounted || st.stale || st.renderedScale !== state.scale || st.tileScale !== state.scale) continue;
        if (!st.tileLayer) continue;
        tile.rendering = true;
        startTileRender(st, tile);
      }
    }

    function startTileRender(st, tile) {
      state.tileRunning += 1;
      var token = st.tileToken;
      var scale = tile.scale;
      var dpr = Math.max(1, window.devicePixelRatio || 1);
      function done() {
        tile.rendering = false;
        state.tileRunning = Math.max(0, state.tileRunning - 1);
        pumpTileQueue();
      }
      var chain = state.doc.getPage(st.index + 1).then(function (page) {
        if (state.destroyed || token !== st.tileToken || tile.cancelled || !st.tiles || st.tiles[tile.key] !== tile) return null;
        var baseViewport = page.getViewport({ scale: 1 });
        var bw = baseViewport.width;
        var bh = baseViewport.height;
        var viewport = page.getViewport({ scale: scale });
        var canvas = document.createElement('canvas');
        canvas.className = 'pdfv-tile';
        canvas.style.position = 'absolute';
        canvas.style.left = (tile.x / bw * 100) + '%';
        canvas.style.top = (tile.y / bh * 100) + '%';
        canvas.style.width = (tile.width / bw * 100) + '%';
        canvas.style.height = (tile.height / bh * 100) + '%';
        canvas.style.display = 'block';
        canvas.style.background = '#fff';
        canvas.style.pointerEvents = 'none';
        var cw = Math.max(1, tile.width * scale);
        var ch = Math.max(1, tile.height * scale);
        var ratio = Math.min(dpr, TILE_MAX_DIM / cw, TILE_MAX_DIM / ch, Math.sqrt(TILE_MAX_AREA / (cw * ch)));
        if (!(ratio > 0) || !isFinite(ratio)) ratio = 1;
        canvas.width = Math.max(1, Math.ceil(cw * ratio));
        canvas.height = Math.max(1, Math.ceil(ch * ratio));
        var context = canvas.getContext('2d');
        var task;
        try {
          task = page.render({
            canvasContext: context,
            viewport: viewport,
            transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null,
            region: { x: tile.x, y: tile.y, width: tile.width, height: tile.height }
          });
        } catch (err) {
          if (window.console && console.warn) console.warn('[pdf] 瓦片渲染失败：', err);
          return null;
        }
        return task.promise.then(function () {
          if (state.destroyed || token !== st.tileToken || tile.cancelled || !st.tiles || st.tiles[tile.key] !== tile) return;
          tile.canvas = canvas;
          if (st.tileLayer) st.tileLayer.appendChild(canvas);
        });
      }).catch(function (err) {
        if (!isAbortError(err) && window.console && console.warn) console.warn('[pdf] 瓦片渲染失败：', err);
      });
      chain.then(done, done);
    }

    /* ---------- 搜索高亮 ---------- */
    function clearPaintedAll() {
      state.activePages.forEach(restorePageText);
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
      if (hits && hits.offsets) {
        var block=hits, list=[];
        for (var n=0;n<block.offsets.length;n+=2) list.push({
          start:block.offsets[n],end:block.offsets[n+1],index:block.base+(n>>>1)
        });
        hits=list;
      }
      if (!hits || !hits.length) return;

      var rangesByItem = {};
      var cursor=0;
      for (var m = 0; m < hits.length; m += 1) {
        var match = hits[m];
        while (cursor<st.items.length && st.starts[cursor]+st.items[cursor].str.length<=match.start) cursor++;
        for (var i = cursor; i < st.items.length; i += 1) {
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
      state.activePages.forEach(function (st) {paintPageHighlights(st.index);});
    }

    function applyCurrentClass() {
      var s = state.search;
      var previous = root.querySelectorAll('.pdf-hit.current');
      for (var i = 0; i < previous.length; i += 1) previous[i].classList.remove('current');
      if (!s || s.index < 0) return;
      var hits = root.querySelectorAll('.pdf-hit[data-pdf-hit="' + (s.index-(s.prefix||0)) + '"]');
      for (var j = 0; j < hits.length; j += 1) hits[j].classList.add('current');
    }

    function ensurePageRendered(index) {
      var st = state.pageStates[index];
      if (!st) return Promise.resolve();
      /* 虚拟化后目标页的页壳可能不在 DOM 中：先把它所在的窗口挂上，
         否则文本层/链接层建在被卸载的节点上，命中高亮与滚动都找不到。 */
      mountDestination(index);
      if (st.rendered) return Promise.resolve();
      return renderPage(index, true);
    }

    /* 取匹配起点所在文本行（适配层导出的行级 item：含 top/left/width 基视口坐标）。 */
    function matchItemAt(st, match) {
      if (!st || !st.starts || !st.textContent) return null;
      var low=0, high=st.starts.length;
      while(low<high) {
        var mid=(low+high)>>>1;
        if (st.starts[mid]<=match.start) low=mid+1;
        else high=mid;
      }
      if (!low) return null;
      var start=st.starts[low-1], item=st.items[low-1];
      return {item:item,start:start,end:start+item.str.length};
    }

    /* 命中在基视口（scale=1）页内的大致纵坐标：取匹配起点所在文本行的 top。 */
    function matchOffsetTop(st, match) {
      var hit = matchItemAt(st, match);
      var item = hit && hit.item;
      if (!item) return 0;
      var top = Number(item.top);
      return isFinite(top) ? top : 0;
    }

    /* 命中在基视口（scale=1）页内的大致横坐标：行首 left 加上按字符比例估算的行内偏移。
       MuPDF 适配层给的是行级 item，行内命中位置只能按字数比例近似（足够把命中带进视野）。 */
    function matchOffsetLeft(st, match) {
      var hit = matchItemAt(st, match);
      var item = hit && hit.item;
      if (!item) return 0;
      var left = Number(item.left);
      if (!isFinite(left)) left = 0;
      var str = item.str || '';
      var frac = str.length ? Math.max(0, Math.min(1, (match.start - hit.start) / str.length)) : 0;
      var width = Math.max(0, Number(item.width) || 0);
      return left + frac * width;
    }

    var findOrigin=null;
    function searchOrigin(){
      return {page:state.numPages?pageAtScroll():0,
        y:logicalScrollTop()+scroller.clientHeight*.5,x:scroller.scrollLeft+scroller.clientWidth*.5};
    }
    function distanceToMatch(origin,hit){
      const page=hit.page,st=state.pageStates[page];
      if(!st?.textContent)return 0;
      const dy=pageTop(page)+matchOffsetTop(st,hit)*state.scale-origin.y;
      const dx=pageLeft(page)+matchOffsetLeft(st,hit)*state.scale-origin.x;
      return dx*dx+dy*dy;
    }
    function nearestMatch(origin,matches){
      let best=-1,pages=Infinity,dist=Infinity;
      for(let i=0;i<matches.length;i++){
        const hit=matches[i],delta=Math.abs(hit.page-origin.page);
        if(delta>pages)continue;
        const d=distanceToMatch(origin,hit);
        if(delta<pages||d<dist||d===dist&&best>=0&&matches[best].page<origin.page&&hit.page>=origin.page){
          best=i;pages=delta;dist=d;
        }
      }
      return best;
    }
    function focusMatch(index) {
      dismissJumpFocus();
      var s = state.search;
      if (!s || index<0 || index>=s.count) return;
      var match=s.matches[index],logical=index-(s.prefix||0);
      if (s.blocks) {
        const earlier=logical<0,blocks=earlier?s.earlier:s.blocks;
        var l=0,r=blocks.length;
        while(l<r) {
          var mid=(l+r)>>>1;
          if(earlier?blocks[mid].base>logical:blocks[mid].base<=logical)l=mid+1;
          else r=mid;
        }
        var block=blocks[earlier?l:l-1], off=(logical-block.base)*2;
        match={page:block.page,start:block.offsets[off],end:block.offsets[off+1],index:logical};
      }
      if (!match) return;
      var st = state.pageStates[match.page];
      if (st && !st.textContent && !st.textError) {
        getPageText(st).catch(function (err) {st.textError=err;}).then(function () {
          if (!state.destroyed && state.search===s && s.index-(s.prefix||0)===logical) focusMatch(s.index);
        });
        return;
      }
      if (st) {
        var offset = matchOffsetTop(st, match);
        var target = pageTop(match.page) + offset * state.scale - Math.min(120, scroller.clientHeight * 0.35);
        pushHistory('search');
        setScrollTopLogical(target, match.page);
        /* 放大后页宽可能超出视口：把命中横向也带进视野（窄页时回到左边）。 */
        mountDestination(match.page);
        if (pageWidth(match.page) > scroller.clientWidth + 1) {
          var targetLeft = pageLeft(match.page) + matchOffsetLeft(st, match) * state.scale - Math.min(120, scroller.clientWidth * 0.35);
          scroller.scrollLeft = Math.max(0, Math.min(maxScrollLeft(), targetLeft));
        } else {
          scroller.scrollLeft = 0;
        }
        state.currentPage = match.page;
        updateCurrentPage();
        renderNearby();
      }
      ensurePageRendered(match.page).then(function () {
        if (state.destroyed || state.search !== s || s.index-(s.prefix||0) !== logical) return;
        applyCurrentClass();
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
        }
      }
      s.matches = matches;
      s.byPage = byPage;
      s.count = matches.length;
      s.index = nearestMatch(s.origin,matches);
      paintAllHighlights();
      if (s.index >= 0) focusMatch(s.index);
      return { count: s.count, index: s.index };
    }

    function cancelMatcher() {
      var current=state.search;
      if (!current) return;
      if (current.matcher) current.matcher.terminate();
      if (current.timer) clearTimeout(current.timer);
      current.matcher=current.timer=null;
    }
    function notifySearch(s) {
      var result={count:s.count,index:s.index,query:s.query,pending:s.pending,
        scanned:s.scanned,total:state.numPages,error:s.error};
      if (typeof inst.onResultsChanged==='function') inst.onResultsChanged(result);
      return result;
    }
    function startWorkerSearch(s) {
      if (state.destroyed || state.search!==s) return;
      s.pending=true;
      s.scanned=0;
      // Search the current page first, then alternate around it. Stable
      // signed IDs keep existing highlights valid when earlier pages arrive.
      s.blocks=[];s.earlier=[];s.prefix=0;
      const seed=clamp(s.origin.page,0,Math.max(0,state.numPages-1));
      let left=seed-1,right=seed,batch=[];
      state.pendingSeq=0;
      var regex;
      function stale() {return state.destroyed || state.search!==s || !s.pending;}
      function finish(error) {
        if (stale()) return;
        cancelMatcher();
        s.pending=false;
        s.error=error || (s.unreadable ? s.unreadable+' 页未能解析' : '');
        notifySearch(s);
      }
      async function nextBatch() {
        if (stale()) return;
        var input=[];
        var end = Math.min(state.numPages,s.scanned+(s.scanned?16:1));
        batch=[];
        try {
          while(s.scanned+batch.length<end) {
            const i=left<0||right<state.numPages&&right-seed<=seed-left?right++:left--;
            batch.push(i);
            if (stale()) return;
            if (state.paused) await new Promise(function (resolve) { state.resumeJobs.push(resolve); });
            if (stale()) return;
            var st=state.pageStates[i];
            if (!st.indexed) {
              try {
                st.pageText=await state.doc.pageText(i);
                st.indexed=true;
              } catch (err) { s.unreadable=(s.unreadable||0)+1; }
            }
            input.push(st.pageText || '');
          }
          if (stale()) return;
          s.timer=setTimeout(function () {finish('匹配耗时过长，请简化查找表达式');},3500);
          s.matcher.postMessage({source:regex.source,flags:regex.flags,pages:input});
        } catch (err) {finish(String(err.message || err));}
      }
      try {
        regex=buildRegex(s.query,s.opts);
        s.matcher=new Worker(new URL('js/pdf-search-worker.js',document.baseURI),{name:'DigWriter PDF search'});
        s.matcher.onerror=function (event) {event.preventDefault();finish('PDF 搜索线程加载失败');};
        s.matcher.onmessage=function (event) {
          if (stale()) return;
          clearTimeout(s.timer);
          if (event.data.error) {finish(event.data.error);return;}
          let first=null;
          event.data.results.forEach(function (offsets,i) {
            const page=batch[i],length=offsets.length/2;
            s.scanned++;
            if (!length) return;
            const earlier=page<seed;
            const block={page,base:earlier?-(s.prefix+length):s.count-s.prefix,offsets};
            (earlier?s.earlier:s.blocks).push(block);
            if(earlier){
              s.prefix+=length;
              if(s.index>=0)s.index+=length;
            }
            if(!s.count)first=block;
            s.byPage[page]=block;
            s.count+=length;
            if (state.pageStates[page].active) paintPageHighlights(page);
          });
          state.readyPages=Math.max(s.scanned,state.readyPages);
          if (first){
            let offset=0,best=Infinity;
            if(first.page===seed){
              for(let k=0;k<first.offsets.length;k+=2){
                const d=distanceToMatch(s.origin,{page:seed,start:first.offsets[k]});
                if(d<best){offset=k/2;best=d;}
              }
            }
            s.index=first.base+s.prefix+offset;
            focusMatch(s.index);
          }
          if (s.scanned>=state.numPages) { finish(); return; }
          notifySearch(s);
          nextBatch();
        };
        nextBatch();
      } catch (error) {finish(String(error.message||error));}
    }

    function search(query, searchOpts) {
      cancelMatcher();
      searchOpts = searchOpts || {};
      var q = query == null ? '' : String(query);
      var s = {
        seq: ++state.searchSeq,
        origin:findOrigin||searchOrigin(),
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
      if (state.doc && state.doc.worker && state.doc.pageText) {
        startWorkerSearch(s);
        return {count:s.count,index:s.index,pending:s.pending,scanned:0,total:state.numPages,error:s.error};
      }
      if (!state.allTextReady) {
        /* 文本还没提取完：记住这次查询，提取完成后补算并回调。 */
        state.pendingSeq = s.seq;
        startTextPrefetch();
        return { count: 0, index: -1, pending:true };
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
      if (typeof inst.onResultsChanged==='function') notifySearch(s);
      return s.index;
    }
    function next() { return stepMatch(1); }
    function prev() { return stepMatch(-1); }

    function clear() {
      cancelMatcher();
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

    function cachedPixels() {
      return state.activePages.reduce(function (sum,st) {return sum+pagePixels(st);},0);
    }
    function pause() {
      if (state.destroyed || state.paused) return;
      state.paused=true;
      resetRenderQueue();
      cancelJumpFocus();
      clearTimeout(state.tileTimer);
      state.tileTimer=0;
      state.tileQueue=[];
      state.activePages.slice().forEach(function (st) {
        if (st.index<state.visibleRange.first || st.index>state.visibleRange.last) clearPageVisual(st);
        else if (st.tiles) clearTiles(st);
      });
      for (var st of state.geometry.keys()) if (!st.active) releaseText(st);
      if (state.doc && state.doc.worker) state.doc.trimPages();
    }
    function resume() {
      if (state.destroyed || !state.paused) return;
      state.paused=false;
      state.resumeJobs.splice(0).forEach(function (resolve) {resolve();});
      if (!state.pageStates.length) return;
      requestResizeCheck();
      renderNearby();
      pumpRenderQueue();
    }
    function destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      settleReady(false);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      state.resumeJobs.splice(0).forEach(function (resolve) {resolve();});
      state.geometry.clear();
      cancelMatcher();
      state.search=null;
      state.activePages.slice().forEach(clearPageVisual);
      cancelJumpFocus();
      if (state.refreshTimer) {
        clearTimeout(state.refreshTimer);
        state.refreshTimer = 0;
      }
      if (state.tileTimer) {
        clearTimeout(state.tileTimer);
        state.tileTimer = 0;
      }
      if (state.busyTimer) {
        clearTimeout(state.busyTimer);
        state.busyTimer = 0;
      }
      state.tileQueue = [];
      state.tileRunning = 0;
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
      scroller.removeEventListener('pointerdown', dismissJumpFocus);
      scroller.removeEventListener('touchstart', dismissJumpFocus);
      if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
      resetRenderQueue();
      inst.onResultsChanged = inst.onPageChanged = inst.onDocumentReady = null;
      state.renderQueue = [];
      state.runningRender = 0;
      if (state.loading) {
        try { state.loading.destroy(); } catch (err) { /* ignore */ }
        state.loading = null;
      }
      state.doc = state.outlineFor = state.outlinePromise = null;
      state.pageStates = [];
      state.activePages = [];
      state.mountedFrom = -1;
      state.mountedTo = -1;
      if (root.parentNode) root.parentNode.removeChild(root);
    }

    /* ---------- 文档加载 ---------- */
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
        state.loading = window.SF.pdfMuPdf.open({ data: new Uint8Array(buffer), local:true });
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
      cancelJumpFocus();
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
      state.tileQueue = [];
      state.tileRunning = 0;
      if (state.tileTimer) {
        clearTimeout(state.tileTimer);
        state.tileTimer = 0;
      }
      if (state.busyTimer) {
        clearTimeout(state.busyTimer);
        state.busyTimer = 0;
      }
      state.cacheClock = 0;
      state.visibleIndices = [];
      state.visibleRange = { first: -1, last: -1 };
      state.mountedFrom = -1;
      state.mountedTo = -1;
      updateBackButton();
      // A long document should paint its first viewport before the last page's
      // MediaBox has been parsed. Preserve the viewport anchor when estimates change.
      var deferredSizes = doc.worker && state.numPages > 128 && !opts.restore;
      function allSizes() {
        return typeof doc.getPageSizes === 'function' ?
          Promise.resolve().then(function () {return doc.getPageSizes();}).catch(function () {return null;}) : Promise.resolve(null);
      }
      return Promise.all([doc.getPage(1), deferredSizes ? null : allSizes()]).then(function (loaded) {
        if (state.destroyed || state.doc !== doc) return;
        var page = loaded[0];
        var pageSizes = Array.isArray(loaded[1]) ? loaded[1] : null;
        var viewport = page.getViewport({ scale: 1 });
        state.baseSize = { width: viewport.width, height: viewport.height };
        buildPageShells(pageSizes);
        pageInput.disabled = false;
        totalEl.textContent = '/ ' + state.numPages;
        pageInput.value = '1';
        if (scroller.clientWidth) {
          var available = Math.max(120, scroller.clientWidth - PDF_GUTTER);
          state.scale = Math.round(clamp(available / state.baseSize.width, MIN_SCALE, MAX_SCALE) * 1000) / 1000;
        }
        var saved = opts.restore;
        if (saved && saved.scale>0) {
          state.fitMode=!!saved.fitMode;
          if (!state.fitMode) state.scale=clamp(saved.scale,MIN_SCALE,MAX_SCALE);
          state.history=Array.isArray(saved.history)?saved.history.slice(-HISTORY_LIMIT):[];
          state.currentPage=clamp(saved.page||0,0,state.numPages-1);
          updateBackButton();
        }
        layoutPages();
        if (saved) {
          if (saved.fitMode) restoreScroll(state.currentPage,saved.ratio || 0);
          else setScrollTopLogical(clamp(saved.top || 0,0,maxScrollTop()),state.currentPage);
          mountDestination(state.currentPage);
          scroller.scrollLeft=clamp(saved.left || 0,0,maxScrollLeft());
        }
        updateZoomLabel();
        setStatus('', true);
        scroller.addEventListener('scroll', onScroll, { passive: true });
        scroller.addEventListener('wheel', onWheel, { passive: false });
        scroller.addEventListener('pointerdown', dismissJumpFocus, { passive: true });
        scroller.addEventListener('touchstart', dismissJumpFocus, { passive: true });
        if (requestedPage!==null) { goToPage(requestedPage); requestedPage=null; }
        else renderNearby();
        if (deferredSizes) allSizes().then(function (sizes) {
          if (!sizes || state.destroyed || state.doc!==doc) return;
          var index=pageAtScroll(), ratio=pageRatio(index),changed=false;
          sizes.forEach(function (size,i) {
            var st=state.pageStates[i];
            if (!st || !size || (size.width===st.shellW && size.height===st.shellH)) return;
            st.baseWidth=st.shellW=size.width;
            st.baseHeight=st.shellH=size.height;
            if (st.el) {
              st.el.style.setProperty('--pdfv-base-w',size.width+'px');
              st.el.style.setProperty('--pdfv-base-h',size.height+'px');
            }
            changed=true;
          });
          if (!changed) return;
          rebuildGeometry();
          layoutPages();
          restoreScroll(index,ratio);
          renderNearby();
        });
        // Without a search, page text belongs only to the visible/prefetched window.
        if (state.pendingSeq && doc.worker && doc.pageText) startWorkerSearch(state.search);
        else if (!doc.worker || state.pendingSeq) startTextPrefetch();
        if (window.ResizeObserver) {
          state.resizeObserver = new ResizeObserver(function () { onResize(); });
          state.resizeObserver.observe(scroller);
        }
        window.addEventListener('resize', onResize);
        document.addEventListener('sf:sash-drag-end', onSashDragEnd);
        updateCurrentPage();
        settleReady(true);
        if (typeof inst.onDocumentReady === 'function') inst.onDocumentReady();
      });
    }

    function startLoad() {
      if (state.destroyed) return;
      if (!window.SF || !window.SF.pdfMuPdf || typeof window.SF.pdfMuPdf.open !== 'function') {
        showFail(new Error('MuPDF 引擎未加载：请确认 ui/js/pdfmupdf.js 已引入'));
        return;
      }
      setStatus('正在加载 PDF…');
      state.loading = window.SF.pdfMuPdf.open({ url: opts.url, filePath:opts.filePath });
      state.loading.promise
        .then(function (doc) {
          if (state.destroyed || !doc) return;
          state.doc = doc;
          return initDocument(doc);
        })
        .catch(function (err) {
          if (state.destroyed || isAbortError(err)) return;
          if (err && err.name==='PdfInputError') { showFail(err); return; }
          retryWithBytes(err);
        });
    }

    startLoad();
    return inst;
  }

  return { create: create };
})();
