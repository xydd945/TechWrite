/* 自绘标题栏（v1.34.0）：窗口无系统边框时，最小化/最大化/关闭、拖拽与八向缩放全在前端接管。
 * 依赖 Tauri v2 window API（window.__TAURI__.window）；浏览器预览模式下整体静默降级。 */
(function () {
  'use strict';

  var W = window.__TAURI__ && window.__TAURI__.window;
  var appWindow = W && W.getCurrentWindow ? W.getCurrentWindow() : null;
  var maxBtn = document.getElementById('wc-max');

  function toggleMaxIcon(isMax) {
    document.body.classList.toggle('is-maximized', !!isMax);
    if (!maxBtn) return;
    maxBtn.title = isMax ? '还原' : '最大化';
    maxBtn.setAttribute('aria-label', isMax ? '还原' : '最大化');
    maxBtn.innerHTML = isMax
      ? '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="3.6" width="6.2" height="6.2" rx=".6"/><path d="M4.2 3.6V2.2h5.6v5.6H8.4"/></svg>'
      : '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.6" y="2.6" width="6.8" height="6.8" rx=".6"/></svg>';
  }

  function syncMax() {
    if (!appWindow || !appWindow.isMaximized) return;
    appWindow.isMaximized().then(toggleMaxIcon).catch(function () {});
  }

  function bind(id, fn) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      fn();
    });
  }

  if (appWindow) {
    bind('wc-min', function () { appWindow.minimize(); });
    bind('wc-max', function () { appWindow.toggleMaximize().then(syncMax).catch(function () {}); });
    bind('wc-close', function () { appWindow.close(); });
    if (appWindow.onResized) {
      appWindow.onResized(function () { syncMax(); }).catch(function () {});
    }
    syncMax();
  }

  /* 八向缩放：Tauri v2 startResizeDragging（方向名与 Rust 枚举一致） */
  Array.prototype.forEach.call(document.querySelectorAll('.rs-handle'), function (h) {
    h.addEventListener('mousedown', function (e) {
      if (!appWindow || !appWindow.startResizeDragging) return;
      if (e.button !== 0) return;
      e.preventDefault();
      appWindow.startResizeDragging(h.getAttribute('data-dir')).catch(function () {});
    });
  });

  /* 拖拽区双击 = 最大化/还原（系统边框取消后由前端补上） */
  var bar = document.getElementById('tabbar');
  if (bar) {
    bar.addEventListener('dblclick', function (e) {
      var t = e.target;
      if (!t || !t.hasAttribute || !t.hasAttribute('data-tauri-drag-region')) return;
      if (!appWindow) return;
      appWindow.toggleMaximize().then(syncMax).catch(function () {});
    });
  }
})();
