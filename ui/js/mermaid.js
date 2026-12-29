/* Mermaid diagrams: render fenced ```mermaid blocks, keep source for round-trip. */
window.SF = window.SF || {};
window.SF.mermaid = (function () {
  'use strict';

  var SF = window.SF;
  var seq = 0;
  var configuredTheme = '';
  var FENCE_SELECTOR = 'pre > code';
  var rendering = typeof WeakMap === 'function' ? new WeakMap() : null;

  function available() {
    return !!(window.mermaid && typeof window.mermaid.render === 'function');
  }

  function editorScale() {
    try {
      var value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--editor-scale'));
      return isFinite(value) && value > 0 ? value : 1;
    } catch (e) {
      return 1;
    }
  }
  /* SVG 宽度上限：允许随渲染窗放大到自然宽度 2 倍，但很高的图仍受视口高度
     约束；宽度在 CSS 里用 min(100%, 上限)，所以窗口/分栏变宽时图会跟着放大，
     窄图不会被硬拉到整栏宽。 */
  function fitCap(naturalW, naturalH, viewH) {
    var w = Number(naturalW);
    var h = Number(naturalH);
    var limit = Number(viewH);
    if (!(w > 0) || !(h > 0)) return 0;
    var heightLimitedW = (limit > 0 && h > limit) ? w * (limit / h) : Infinity;
    return Math.max(1, Math.min(w * 2, heightLimitedW));
  }
  function applySvgSize(svgEl) {
    if (!svgEl) return;
    var naturalW = parseFloat(svgEl.getAttribute('data-sf-mermaid-w') || '') || 0;
    var naturalH = parseFloat(svgEl.getAttribute('data-sf-mermaid-h') || '') || 0;
    if (!(naturalW > 0) || !(naturalH > 0)) return;
    var zoom = editorScale();
    var owner=svgEl.ownerDocument?.defaultView||window;
    var viewH = Math.max(280, Math.min(owner.innerHeight * 0.62, 620)) * zoom;
    var capW = fitCap(naturalW, naturalH, viewH) * zoom;
    svgEl.style.width = 'min(100%, ' + Math.max(1, Math.round(capW)) + 'px)';
    svgEl.style.height = 'auto';
    svgEl.style.maxWidth = '100%';
  }
  /* 编辑区缩放/窗口尺寸变化后重新计算上限（纯百分比部分由 CSS 自动跟随）。 */
  function refitAll(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var list = scope.querySelectorAll ? scope.querySelectorAll('figure.sf-mermaid svg[data-sf-mermaid-w]') : [];
    Array.prototype.forEach.call(list, applySvgSize);
  }

  function appTheme() {
    return document.documentElement.getAttribute('data-theme') || '';
  }
  function cssVar(name, fallback) {
    try {
      var value = getComputedStyle(document.documentElement).getPropertyValue(name);
      value = String(value || '').trim();
      return value || fallback;
    } catch (err) { return fallback; }
  }
  function themeIsDark() {
    var name = appTheme();
    if (window.SF && typeof SF.themeKind === 'function') return SF.themeKind(name) === 'dark';
    return name !== 'light' && name !== 'hc-light' && name.indexOf('light') !== 0;
  }

  function configure() {
    if (!available()) return false;
    var theme = appTheme();
    if (configuredTheme === theme) return true;
    configuredTheme = theme;
    var dark = themeIsDark();
    try {
      window.mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: 'base',
        fontFamily: '"Segoe UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
        flowchart: { htmlLabels: true, useMaxWidth: true },
        sequence: { useMaxWidth: true },
        gantt: { useMaxWidth: true },
        pie: { useMaxWidth: true },
        er: { useMaxWidth: true },
        class: { useMaxWidth: true },
        state: { useMaxWidth: true },
        requirement: { useMaxWidth: true },
        packet: { useMaxWidth: true },
        architecture: { useMaxWidth: true },
        radar: { useMaxWidth: true },
        treemap: { useMaxWidth: true },
        /* 深色也走 base + 主题变量：Mermaid 自带的 dark 主题会盖掉 VS Code 配色。 */
        themeVariables: {
          darkMode: dark,
          background: 'transparent',
          primaryColor: cssVar('--paper-2', '#2b2b2b'),
          primaryTextColor: cssVar('--ink', '#cccccc'),
          primaryBorderColor: cssVar('--line', '#3c3c3c'),
          lineColor: cssVar('--ink-faint', '#9d9d9d'),
          secondaryColor: cssVar('--paper', '#1f1f1f'),
          tertiaryColor: cssVar('--code-bg', '#2b2b2b'),
          textColor: cssVar('--ink', '#cccccc'),
          /* base 主题实际吃的是这几个键，不补的话节点底色/描边会退回 Mermaid 默认灰紫。 */
          mainBkg: cssVar('--paper-2', '#2b2b2b'),
          nodeBorder: cssVar('--line', '#3c3c3c'),
          nodeTextColor: cssVar('--ink', '#cccccc'),
          clusterBkg: cssVar('--paper', '#1f1f1f'),
          clusterBorder: cssVar('--line', '#3c3c3c'),
          titleColor: cssVar('--ink', '#cccccc'),
          edgeLabelBackground: cssVar('--paper', '#1f1f1f'),
          noteBkgColor: cssVar('--hl-bg', 'rgba(158,106,3,.35)'),
          noteTextColor: cssVar('--ink', '#cccccc'),
          noteBorderColor: cssVar('--hl-line', '#9e6a03'),
          fontFamily: '"Segoe UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
        }
      });
    } catch (e) {
      if (window.console) console.warn('Mermaid 初始化失败', e);
      return false;
    }
    return true;
  }

  function makeFigure(source) {
    var figure = document.createElement('figure');
    figure.className = 'sf-mermaid sf-fig';
    figure.setAttribute('data-fig-kind', 'mermaid');
    figure.setAttribute('data-sf-mermaid-src', source);
    figure.setAttribute('contenteditable', 'false');
    var canvas = document.createElement('div');
    canvas.className = 'sf-mermaid-canvas';
    canvas.setAttribute('aria-label', 'Mermaid 图');
    var loading = document.createElement('div');
    loading.className = 'sf-mermaid-loading';
    loading.textContent = '正在渲染 Mermaid…';
    canvas.appendChild(loading);
    figure.appendChild(canvas);
    return figure;
  }

  function bindCaption(figure) {
    if (!figure || figure.querySelector('figcaption')) return;
    var next = figure.nextElementSibling;
    if (!next || next.nodeName !== 'P') return;
    var match = String(next.textContent || '').trim().match(/^[\^＾]\s*(.+)$/);
    if (!match) return;
    var caption = document.createElement('figcaption');
    caption.textContent = match[1];
    figure.appendChild(caption);
    next.parentNode.removeChild(next);
  }

  function renderIn(root) {
    if (!root || !available()) return;
    var codes = SF.$$(FENCE_SELECTOR, root).filter(function (code) {
      return /(^|\s)(?:language-)?mermaid(?:\s|$)/i.test(code.className || '');
    });
    codes.forEach(function (code) {
      var pre = code.parentNode;
      if (!pre || !pre.parentNode) return;
      var source = String(code.textContent || '');
      var figure = makeFigure(source);
      pre.parentNode.replaceChild(figure, pre);
      bindCaption(figure);
    });
  }

  function errorText(error) {
    var message = error && error.message ? error.message : String(error || '');
    return message.replace(/\s+/g, ' ').trim().slice(0, 500);
  }

  function hydrateFigure(figure) {
    if (!figure) return Promise.resolve(figure);
    if (figure.getAttribute('data-sf-mermaid-rendered') === '1') return Promise.resolve(figure);
    if (rendering && rendering.has(figure)) return rendering.get(figure);
    var source = figure.getAttribute('data-sf-mermaid-src');
    if (!source) return Promise.resolve(figure);
    var canvas = figure.querySelector('.sf-mermaid-canvas');
    if (!canvas) return Promise.resolve(figure);
    configure();
    var id = 'sf-mermaid-render-' + (++seq);
    var promise;
    try {
      promise = Promise.resolve(window.mermaid.render(id, source));
    } catch (e) {
      promise = Promise.reject(e);
    }
    promise = promise.then(function (result) {
      var svg = result && typeof result === 'object' ? result.svg : result;
      canvas.innerHTML = svg || '';
      var svgEl = canvas.querySelector('svg');
      if (svgEl) {
        svgEl.setAttribute('role', 'img');
        canvas.tabIndex=0;
        canvas.setAttribute('aria-label','Mermaid 图，Ctrl 加滚轮缩放，拖动平移，双击展开大图');
        /* flowchart 的描边不吃 nodeBorder，渲染后用主题线色补一遍，否则节点跟底色糊在一起。 */
        var nodeLine = cssVar('--line', '#3c3c3c');
        Array.prototype.forEach.call(
          svgEl.querySelectorAll('.node > rect,.node > circle,.node > ellipse,.node > polygon,.node > path'),
          function (shape) { shape.style.stroke = nodeLine; }
        );
        svgEl.setAttribute('aria-label', 'Mermaid 图');
        /* Mermaid 输出 width="100%" 时，窄图会被拉到整栏宽度，节点和文字
           随之被放大；按 viewBox 计算一个不超过画布/视口的上限尺寸。 */
        var vb = svgEl.viewBox && svgEl.viewBox.baseVal;
        var naturalW = (vb && vb.width) || parseFloat(svgEl.getAttribute('width')) || 0;
        var naturalH = (vb && vb.height) || parseFloat(svgEl.getAttribute('height')) || 0;
        if (naturalW > 0 && naturalH > 0) {
          svgEl.removeAttribute('width');
          svgEl.removeAttribute('height');
          /* 记住自然尺寸，窗口/编辑区缩放后由 applySvgSize 重算；
             宽度写成 min(100%, 上限)，分栏变宽时图自动跟着放大。 */
          svgEl.setAttribute('data-sf-mermaid-w', String(Math.round(naturalW)));
          svgEl.setAttribute('data-sf-mermaid-h', String(Math.round(naturalH)));
          applySvgSize(svgEl);
        } else {
          svgEl.removeAttribute('height');
          svgEl.style.maxWidth = '100%';
          svgEl.style.height = 'auto';
        }
      }
      if (result && typeof result.bindFunctions === 'function') {
        try { result.bindFunctions(canvas); } catch (e) {}
      }
      figure.classList.remove('sf-mermaid-error');
      figure.setAttribute('data-sf-mermaid-rendered', '1');
      return figure;
    }).catch(function (error) {
      figure.classList.add('sf-mermaid-error');
      canvas.innerHTML = '';
      var notice = document.createElement('div');
      notice.className = 'sf-mermaid-error-title';
      notice.textContent = 'Mermaid 渲染失败';
      canvas.appendChild(notice);
      var detail = document.createElement('div');
      detail.className = 'sf-mermaid-error-detail';
      detail.textContent = errorText(error);
      canvas.appendChild(detail);
      var pre = document.createElement('pre');
      pre.className = 'sf-mermaid-source';
      pre.textContent = source;
      canvas.appendChild(pre);
      return figure;
    });
    if (rendering) rendering.set(figure, promise);
    return promise;
  }

  function hydrate(root) {
    if (!root || !available()) return Promise.resolve();
    var figures = SF.$$('figure.sf-mermaid[data-sf-mermaid-src]', root);
    return Promise.all(figures.map(hydrateFigure)).then(function () {});
  }

  function refresh(root) {
    if (!root || !available()) return Promise.resolve();
    configuredTheme = '';
    var figures = SF.$$('figure.sf-mermaid[data-sf-mermaid-src]', root);
    figures.forEach(function (figure) {
      figure.removeAttribute('data-sf-mermaid-rendered');
      figure.classList.remove('sf-mermaid-error');
      var canvas = figure.querySelector('.sf-mermaid-canvas');
      if (canvas) canvas.innerHTML = '<div class="sf-mermaid-loading">正在渲染 Mermaid…</div>';
    });
    return hydrate(root);
  }

  function refreshAll() {
    return refresh(document);
  }

  /* 切主题后重渲染一次，否则图还是上一套配色。 */
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('sf-theme', function () {
      if (!available()) return;
      refreshAll();
    });
  }

  function sourceOf(figure) {
    return figure ? (figure.getAttribute('data-sf-mermaid-src') || '') : '';
  }

  return {
    available: available,
    renderIn: renderIn,
    hydrate: hydrate,
    refresh: refresh,
    refreshAll: refreshAll,
    refitAll: refitAll,
    fitCap: fitCap,
    sourceOf: sourceOf
  };
})();
