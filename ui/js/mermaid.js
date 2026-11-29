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

  function appTheme() {
    return document.documentElement.getAttribute('data-theme') || 'paper';
  }

  function configure() {
    if (!available()) return false;
    var theme = appTheme();
    if (configuredTheme === theme) return true;
    configuredTheme = theme;
    var dark = theme === 'dark';
    try {
      window.mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: dark ? 'dark' : 'base',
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
        themeVariables: dark ? {} : {
          background: 'transparent',
          primaryColor: '#efe7d8',
          primaryTextColor: '#3d3528',
          primaryBorderColor: '#9d8d73',
          lineColor: '#75654f',
          secondaryColor: '#f7f1e6',
          tertiaryColor: '#e7ddcb',
          noteBkgColor: '#fff6d8',
          noteTextColor: '#4a412f',
          noteBorderColor: '#c8ae76',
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
        svgEl.setAttribute('aria-label', 'Mermaid 图');
        /* Mermaid 输出 width="100%" 时，窄图会被拉到整栏宽度，节点和文字
           随之被放大；按 viewBox 计算一个不超过画布/视口的上限尺寸。 */
        var vb = svgEl.viewBox && svgEl.viewBox.baseVal;
        var naturalW = (vb && vb.width) || parseFloat(svgEl.getAttribute('width')) || 0;
        var naturalH = (vb && vb.height) || parseFloat(svgEl.getAttribute('height')) || 0;
        if (naturalW > 0 && naturalH > 0) {
          var maxW = Math.max(260, Math.min(canvas.clientWidth || (window.innerWidth * 0.72), 960));
          var maxH = Math.max(280, Math.min(window.innerHeight * 0.62, 620));
          var scale = Math.min(1, maxW / naturalW, maxH / naturalH);
          svgEl.removeAttribute('width');
          svgEl.removeAttribute('height');
          svgEl.style.width = Math.max(1, Math.round(naturalW * scale)) + 'px';
          svgEl.style.height = Math.max(1, Math.round(naturalH * scale)) + 'px';
          svgEl.style.maxWidth = '100%';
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

  function sourceOf(figure) {
    return figure ? (figure.getAttribute('data-sf-mermaid-src') || '') : '';
  }

  return {
    available: available,
    renderIn: renderIn,
    hydrate: hydrate,
    refresh: refresh,
    refreshAll: refreshAll,
    sourceOf: sourceOf
  };
})();
