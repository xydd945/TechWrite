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

  function renderFigure(source, options) {
    var keepSource = !options || options.keepSource !== false;
    if (!available()) return errorFigure(source, 'WaveDrom 资源未加载');
    var figure = document.createElement('figure');
    figure.className = 'sf-wavedrom';
    if (keepSource) figure.setAttribute('data-sf-wave-src', source);
    try {
      var data = parseSource(source);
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

  /* 把渲染后的时序图与紧随其后的 ^ 题注段落绑定，并给图一个稳定的文内锚点。
     锚点只用于跳转/悬浮预览，不进入节点图谱。 */
  function bindTimingCaptions(root) {
    var timingNo = 0;
    SF.$$('figure.sf-wavedrom', root).forEach(function (figure) {
      timingNo += 1;
      figure.setAttribute('data-fig-kind', 'timing');
      figure.setAttribute('data-fig-no', String(timingNo));
      figure.id = 'fig-timing-' + timingNo;
      figure.setAttribute('data-fig-id', figure.id);
      figure.classList.add('sf-timing-fig');
      figure.classList.add('sf-fig');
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
      if (caption) caption.classList.add('sf-wavedrom-caption');
    });
  }

  /* 把渲染结果中的 ```wavedrom 代码块替换成图形。可对游离的 DOM 片段调用。 */
  function renderIn(root) {
    if (!root || !available()) return;
    var codes = [];
    SF.$$('pre > code', root).forEach(function (code) {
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

  function refresh(root) {
    if (!root || !available()) return;
    SF.$$('figure.sf-wavedrom', root).forEach(function (figure) {
      var source = figure.getAttribute('data-sf-wave-src');
      if (!source) return;
      var next = renderFigure(source);
      if (figure.parentNode) figure.parentNode.replaceChild(next, figure);
    });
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
