/* Keep recently used PDF layers warm. A cold layer keeps its view and navigation state
   and can reacquire the engine from the same local source when selected again. */
window.SF = window.SF || {};
window.SF.viewerPersist = (function () {
  'use strict';

  var LAYER_CLASS = 'viewer-pdf-layer';

  var clock = 0;
  function trim(container) {
    var kept = 0, bytes = 0;
    Array.from(container.children).filter(function (layer) {
      return isLayer(layer) && typeof layer.__weight === 'function' && !layer.__cold;
    }).sort(function (a,b) { return b.__stamp - a.__stamp; }).forEach(function (layer) {
      var size = layer.__weight();
      if (layer.classList.contains('hidden') && (kept >= 4 || bytes + size > 320 * 1024 * 1024)) {
        if (layer.__hibernate) layer.__hibernate();
        return;
      }
      kept++;
      bytes += size;
    });
  }
  function isLayer(el) {
    return !!(el && el.classList && el.classList.contains(LAYER_CLASS));
  }

  /* 隐藏全部 PDF 层，移除图片/占位等一次性内容。 */
  function hideAll(container) {
    if (!container) return;
    Array.prototype.slice.call(container.children).forEach(function (el) {
      if (isLayer(el)) {
        if (!el.classList.contains('hidden') && el.__setActive) el.__setActive(false);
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
    if (layer && layer.parentNode !== container) { drop(tab); layer = null; }
    if (!layer) {
      layer = createLayer();
      if (!layer) return null;
      layer.classList.add(LAYER_CLASS);
      tab.viewerLayer = layer;
      container.appendChild(layer);
    }
    layer.classList.remove('hidden');
    layer.__stamp = ++clock;
    if (layer.__setActive) layer.__setActive(true);
    trim(container);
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

  return { hideAll: hideAll, show: show, drop: drop, trim:trim };
})();
