/**
 * Copyright (c) 2006-2024, JGraph Holdings Ltd
 * Copyright (c) 2006-2024, draw.io AG
 */
// null'ing of global vars need to be after init.js
window.ICONSEARCH_PATH = null;
window.ICON_SERVICE_PATH = null;

/* TechWriter: expose the live EditorUi instance so the host app can drive
   toolbar actions and settings from its own sidebar. */
(function () {
  function patch() {
    try {
      var E = window.EditorUi;
      if (!E || !E.prototype || E.prototype.__sfHook) return false;
      var orig = E.prototype.init;
      if (typeof orig !== 'function') return false;
      var patched = function () { window.__sfUi = this; return orig.apply(this, arguments); };
      patched.__sfHook = 1;
      E.prototype.init = patched;
      return true;
    } catch (e) { return false; }
  }
  if (patch()) return;
  var n = 0, t = setInterval(function () { n++; if (patch() || n > 600) clearInterval(t); }, 10);
  window.addEventListener('load', patch);
})();