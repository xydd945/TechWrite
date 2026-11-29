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
/* TechWriter: insert a shape sent from the app sidebar palette. */
(function () {
  function insertShape(m) {
    var ui = window.__sfUi;
    if (!ui || !ui.editor || !ui.editor.graph) return;
    var graph = ui.editor.graph;
    var scale = graph.view.scale || 1;
    var tr = graph.view.translate;
    var box = graph.container.getBoundingClientRect();
    var w = m.w || 120, h = m.h || 60;
    var x = (graph.container.scrollLeft + box.width / 2) / scale - tr.x - w / 2;
    var y = (graph.container.scrollTop + box.height / 2) / scale - tr.y - h / 2;
    try {
      var cell = graph.insertVertex(graph.getDefaultParent(), null, m.label || '', x, y, w, h, m.style || 'rounded=0;whiteSpace=wrap;html=1;');
      graph.setSelectionCell(cell);
      ui.editor.setModified(true);
    } catch (err) { console.error('sf-insert failed', err); }
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (typeof data !== 'string' || data.indexOf('sf-insert') < 0) return;
    var msg;
    try { msg = JSON.parse(data); } catch (e) { return; }
    if (msg && msg.action === 'sf-insert') insertShape(msg);
  });
})();
