/* Timing diagrams from `wavedrom` fenced code blocks.

   A fenced block whose info string is `wavedrom`, `wavejson` or
   `wavedrom-json` holds a WaveDrom drawing object (JSON5). It is parsed and
   rendered to inline SVG. The original source is kept on
   `figure[data-sf-wave-src]` so DOM -> Markdown round-trips stay lossless.
*/
window.SF = window.SF || {};
window.SF.wavedrom = (function () {
  'use strict';

  var SF = window.SF;
  var FENCE_RE = /(^|\s)language-(wavedrom|wavejson|wavedrom-json)(\s|$)/i;
  var seq = 0;
  var stage = null;

  function available() {
    return !!(window.WaveDrom && window.WaveDrom.RenderWaveForm &&
      window.JSON5 && window.JSON5.parse);
  }

  /* 优先用 app.js 的 SF.$$（带 Shadow DOM 兼容）；单独加载本模块时退回原生选择器，
     这样单测可以直接拿本文件 + vendor 跑。 */
  function $$(selector, root) {
    if (SF && typeof SF.$$ === 'function') return SF.$$(selector, root);
    var scope = root || document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];
    return Array.prototype.slice.call(scope.querySelectorAll(selector));
  }

  function ensureStage() {
    if (!document.body) return null;
    if (stage && stage.parentNode) return stage;
    stage = document.createElement('div');
    stage.id = 'sf-wave-stage';
    stage.setAttribute('aria-hidden', 'true');
    stage.style.cssText = 'position:absolute;left:-10000px;top:0;width:1px;height:1px;' +
      'overflow:hidden;visibility:hidden;pointer-events:none';
    document.body.appendChild(stage);
    return stage;
  }

  /* WaveDrom 渲染出的 SVG 自带白色背景矩形，而官方 dark 皮肤是给深色页面
     使用的浅色线条（text 白、s1 白），放在白底上波形会完全看不见。因此这里
     不跟随页面主题，始终使用 default 皮肤：白底黑线，任何主题下都清晰。 */
  function applySkin(data) {
    if (!data || typeof data !== 'object') return;
    data.config = (data.config && typeof data.config === 'object') ? data.config : {};
    data.config.skin = 'default';
  }

  function parseSource(source) {
    var data = window.JSON5.parse(String(source || ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('时序图的顶层必须是 {signal:[...]} 或 {assign:[...]} 对象');
    }
    return data;
  }

  /* WaveDrom 会在画布四周留出固定边距（顶部标题带尤其明显）。
     渲染完成后按实际内容包围盒收一下 viewBox，去掉多余留白。 */
  function trimSvgWhitespace(svg) {
    if (!svg || typeof svg.getBBox !== 'function') return;
    try {
      var box = svg.getBBox();
      if (!box || !isFinite(box.width) || !isFinite(box.height) ||
          box.width <= 0 || box.height <= 0) return;
      var pad = 3;
      var x = box.x - pad;
      var y = box.y - pad;
      var w = box.width + pad * 2;
      var h = box.height + pad * 2;
      /* 只接受可信的包围盒，避免个别浏览器返回异常值时把图裁坏。 */
      if (w < 24 || h < 24 || w > 20000 || h > 20000) return;
      var oldH = parseFloat(svg.getAttribute('height'));
      if (isFinite(oldH) && oldH > 0 && h > oldH * 1.08) return;
      svg.setAttribute('viewBox', x + ' ' + y + ' ' + w + ' ' + h);
      svg.setAttribute('width', Math.ceil(w));
      svg.setAttribute('height', Math.ceil(h));
    } catch (err) { /* 无布局环境（测试）下忽略 */ }
  }

  function renderSvg(data) {
    var host = ensureStage();
    if (!host) throw new Error('页面尚未就绪');
    var index = ++seq;
    var out = document.createElement('div');
    out.id = 'sf-wave-out-' + index;
    host.appendChild(out);
    try {
      window.WaveDrom.RenderWaveForm(index, data, 'sf-wave-out-', false, false);
      var svg = null;
      for (var i = 0; i < out.childNodes.length; i += 1) {
        var node = out.childNodes[i];
        if (node.nodeName && node.nodeName.toLowerCase() === 'svg') { svg = node; break; }
      }
      if (!svg) throw new Error('没有生成 SVG');
      svg.setAttribute('role', 'img');
      trimSvgWhitespace(svg);
      return svg;
    } finally {
      if (out.parentNode) out.parentNode.removeChild(out);
    }
  }

  function errorFigure(source, message) {
    var figure = document.createElement('figure');
    figure.className = 'sf-wavedrom sf-wavedrom-invalid';
    figure.setAttribute('data-sf-wave-src', source);
    var notice = document.createElement('div');
    notice.className = 'sf-wavedrom-error';
    notice.textContent = '时序图渲染失败：' + message;
    figure.appendChild(notice);
    var pre = document.createElement('pre');
    pre.className = 'sf-wavedrom-source';
    pre.textContent = source;
    figure.appendChild(pre);
    return figure;
  }

  /* 内置 WaveDrom 3.8.0 不含逻辑图（assign）渲染器：直接给可读占位，不再交给
     RenderWaveForm 产出 width="NaN" 的坏图。结构与 errorFigure() 一致，源码保留可编辑。 */
  function unsupportedAssignFigure(source) {
    var figure = document.createElement('figure');
    figure.className = 'sf-wavedrom sf-wavedrom-invalid';
    figure.setAttribute('data-sf-wave-src', source);
    figure.setAttribute('data-sf-wave-unsupported', 'assign');
    var notice = document.createElement('div');
    notice.className = 'sf-wavedrom-error';
    notice.textContent = '内置 WaveDrom 3.8.0 不含逻辑图渲染器，1.26.0 仅支持 signal 时序图';
    figure.appendChild(notice);
    var pre = document.createElement('pre');
    pre.className = 'sf-wavedrom-source';
    pre.textContent = source;
    figure.appendChild(pre);
    return figure;
  }

  function isAssignOnly(data) {
    return !!(data && typeof data === 'object' &&
      Object.prototype.hasOwnProperty.call(data, 'assign'));
  }

  function renderFigure(source, options) {
    var keepSource = !options || options.keepSource !== false;
    if (!available()) return errorFigure(source, 'WaveDrom 资源未加载');
    var figure = document.createElement('figure');
    figure.className = 'sf-wavedrom';
    if (keepSource) figure.setAttribute('data-sf-wave-src', source);
    try {
      var data = parseSource(source);
      /* 逻辑图先拦下来：renderSvg() 对 assign 会产出 NaN 尺寸的 SVG。 */
      if (isAssignOnly(data)) {
        var placeholder = unsupportedAssignFigure(source);
        if (!keepSource) placeholder.removeAttribute('data-sf-wave-src');
        return placeholder;
      }
      applySkin(data);
      var svg = renderSvg(data);
      var box = document.createElement('div');
      box.className = 'sf-wavedrom-canvas';
      box.appendChild(svg);
      figure.appendChild(box);
      return figure;
    } catch (e) {
      return errorFigure(source, e && e.message ? e.message : String(e));
    }
  }

  /* 给一张时序图挂上稳定的文内锚点与图号（binding 的公共部分）。
     锚点只用于跳转/悬浮预览，不进入节点图谱。 */
  function prepareTimingFigure(figure, timingNo) {
    figure.setAttribute('data-fig-kind', 'timing');
    figure.setAttribute('data-fig-no', String(timingNo));
    figure.id = 'fig-timing-' + timingNo;
    figure.setAttribute('data-fig-id', figure.id);
    figure.classList.add('sf-timing-fig');
    figure.classList.add('sf-fig');
    var caption = figure.querySelector('figcaption');
    if (caption) caption.classList.add('sf-wavedrom-caption');
    return caption;
  }

  function bindTimingCaptions(root) {
    var timingNo = 0;
    $$('figure.sf-wavedrom', root).forEach(function (figure) {
      timingNo += 1;
      var caption = figure.querySelector('figcaption');
      if (!caption) {
        var next = figure.nextElementSibling;
        if (next && next.nodeName === 'P') {
          var text = String(next.textContent || '').trim();
          var m = text.match(/^[\^＾]\s*(.+)$/);
          if (m) {
            caption = document.createElement('figcaption');
            caption.textContent = m[1];
            figure.appendChild(caption);
            next.parentNode.removeChild(next);
          }
        }
      }
      prepareTimingFigure(figure, timingNo);
    });
  }

  /* 把渲染结果中的 ```wavedrom 代码块替换成图形。可对游离的 DOM 片段调用。 */
  function renderIn(root) {
    if (!root || !available()) return;
    var codes = [];
    $$('pre > code', root).forEach(function (code) {
      if (FENCE_RE.test(code.className || '')) codes.push(code);
    });
    codes.forEach(function (code) {
      var pre = code.parentNode;
      if (!pre || !pre.parentNode) return;
      var figure = renderFigure(code.textContent || '');
      pre.parentNode.replaceChild(figure, pre);
    });
    bindTimingCaptions(root);
  }

  /* 主题切换/手动刷新会重建 figure：把旧节点上的 id、图号与题注搬到新节点，
     避免每刷一次图号和题注就丢一次（别的模块可能改写过 id，一律以旧值优先）。 */
  function transferTimingMeta(from, to) {
    if (!from || !to) return;
    if (from.id) to.id = from.id;
    ['data-fig-id', 'data-fig-no', 'data-fig-kind'].forEach(function (name) {
      var value = from.getAttribute(name);
      if (value) to.setAttribute(name, value);
    });
    if (from.classList.contains('sf-fig')) to.classList.add('sf-fig');
    if (from.classList.contains('sf-timing-fig')) to.classList.add('sf-timing-fig');
    var caption = from.querySelector('figcaption');
    if (!caption) return;
    var target = to.querySelector('figcaption');
    if (!target) {
      target = document.createElement('figcaption');
      to.appendChild(target);
    }
    target.textContent = caption.textContent;
    target.className = caption.className || 'sf-wavedrom-caption';
  }

  /* 从未绑过锚点的图（例如 refresh 前还没走过 bindTimingCaptions）补一个不冲突的图号，
     已带 data-fig-no 的一律保持原值，不重新计数。 */
  function numberMissingTimingFigures(root) {
    var figures = $$('figure.sf-wavedrom', root);
    var max = 0;
    figures.forEach(function (figure) {
      var no = parseInt(figure.getAttribute('data-fig-no') || '', 10);
      if (no > max) max = no;
    });
    figures.forEach(function (figure) {
      if (figure.getAttribute('data-fig-no')) return;
      max += 1;
      prepareTimingFigure(figure, max);
    });
  }

  function refresh(root) {
    if (!root || !available()) return;
    $$('figure.sf-wavedrom', root).forEach(function (figure) {
      var source = figure.getAttribute('data-sf-wave-src');
      if (!source) return;
      var next = renderFigure(source);
      transferTimingMeta(figure, next);
      if (figure.parentNode) figure.parentNode.replaceChild(next, figure);
    });
    numberMissingTimingFigures(root);
  }

  function refreshAll() {
    refresh(document);
  }

  return {
    available: available,
    renderIn: renderIn,
    refresh: refresh,
    refreshAll: refreshAll,
    renderFigure: renderFigure
  };
})();
