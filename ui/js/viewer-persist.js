/* TechWriter — PDF 标签查看器保活。
 *
 * PDF 由浏览器内嵌阅读器渲染，页码、缩放、滚动位置都在 iframe 内部。
 * 切换标签时若销毁 iframe，切回来会回到第一页；这里给每个 PDF 标签保留
 * 一层 viewer-pdf-layer，切换时只隐藏、不销毁，切回来原样显示。
 */
window.SF = window.SF || {};
window.SF.viewerPersist = (function () {
  'use strict';

  var LAYER_CLASS = 'viewer-pdf-layer';

  function isLayer(el) {
    return !!(el && el.classList && el.classList.contains(LAYER_CLASS));
  }

  /* 隐藏全部 PDF 层，移除图片/占位等一次性内容。 */
  function hideAll(container) {
    if (!container) return;
    Array.prototype.slice.call(container.children).forEach(function (el) {
      if (isLayer(el)) {
        el.classList.add('hidden');
      } else if (el.parentNode === container) {
        container.removeChild(el);
      }
    });
  }

  /* 显示（首次则创建）某个 PDF 标签的查看器层；createLayer 只在首次调用。 */
  function show(container, tab, createLayer) {
    if (!container || !tab) return null;
    hideAll(container);
    var layer = tab.viewerLayer;
    if (layer && layer.parentNode !== container) layer = null;
    if (!layer) {
      layer = createLayer();
      if (!layer) return null;
      layer.classList.add(LAYER_CLASS);
      tab.viewerLayer = layer;
      container.appendChild(layer);
    }
    layer.classList.remove('hidden');
    return layer;
  }

  /* 关闭标签时移除查看器层，释放内嵌阅读器（并回收 PDF 的 blob URL）。 */
  function drop(tab) {
    if (!tab || !tab.viewerLayer) return;
    var layer = tab.viewerLayer;
    if (typeof layer.__release === 'function') {
      try { layer.__release(); } catch (err) {}
    }
    var frame = layer.querySelector && layer.querySelector('iframe.pdf-frame');
    if (frame) { try { frame.src = 'about:blank'; } catch (err) {} }
    if (layer.parentNode) layer.parentNode.removeChild(layer);
    tab.viewerLayer = null;
  }

  return { hideAll: hideAll, show: show, drop: drop };
})();
