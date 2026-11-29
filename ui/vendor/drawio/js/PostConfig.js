/**
 * Copyright (c) 2006-2024, JGraph Holdings Ltd
 * Copyright (c) 2006-2024, draw.io AG
 */
// null'ing of global vars need to be after init.js
window.ICONSEARCH_PATH = null;
window.ICON_SERVICE_PATH = null;

/* TechWriter: drawio persists compactMode when it is first opened in a narrow
   window; the editor tab is always wide, so force the full three-column layout. */
(function () {
  try {
    var cfg = JSON.parse(localStorage.getItem('.drawio-config') || '{}');
    cfg.compactMode = false;
    if (!cfg.sidebarWidth) cfg.sidebarWidth = 232;
    if (!cfg.formatWidth) cfg.formatWidth = 240;
    localStorage.setItem('.drawio-config', JSON.stringify(cfg));
  } catch (e) {}
})();

/* TechWriter: expose the live EditorUi instance so the host app can load and
   save the diagram while drawio keeps its native menu, sidebar and panels. */
(function () {
  function patch() {
    try {
      var E = window.EditorUi;
      if (!E || !E.prototype || E.prototype.__sfHook) return false;
      var orig = E.prototype.init;
      if (typeof orig !== 'function') return false;
      var patched = function () {
        window.__sfUi = this;
        var r = orig.apply(this, arguments);
        /* TechWriter: 默认展开右侧格式面板（drawio 会按设置/屏宽折叠它）。 */
        try {
          if (this.format && !this.isFormatPanelVisible()) this.toggleFormatPanel(true);
        } catch (e) {}
        return r;
      };
      patched.__sfHook = 1;
      E.prototype.init = patched;
      return true;
    } catch (e) { return false; }
  }
  if (patch()) return;
  var n = 0, t = setInterval(function () { n++; if (patch() || n > 600) clearInterval(t); }, 10);
  window.addEventListener('load', patch);
})();
