/* draw.io tab integration: hosts the bundled draw.io webapp in the workspace,
   loads/saves the diagram file and exposes its editing actions to the app
   sidebar so the native menu bar and toolbar can stay hidden. */
window.SF = window.SF || {};
window.SF.drawio = (function () {
  'use strict';

  var BLANK = '<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';

  var frame = null;
  var ready = false;
  var path = '';
  var currentXml = '';
  var savedXml = '';
  var pendingLoad = null;
  var flushTimer = null;
  var pendingExport = null;
  var dirtyHandler = null;
  var statusHandler = null;

  function frameWindow() {
    try { return frame && frame.contentWindow; } catch (err) { return null; }
  }

  function editorUi() {
    try {
      var win = frameWindow();
      return win ? win.__sfUi : null;
    } catch (err) { return null; }
  }

  function send(msg) {
    var win = frameWindow();
    if (!win) return;
    win.postMessage(JSON.stringify(msg), '*');
  }

  function basename(p) {
    var s = String(p || '').replace(/\\/g, '/');
    return s.slice(s.lastIndexOf('/') + 1);
  }

  function setDirty(value) {
    if (dirtyHandler) dirtyHandler(!!value);
  }

  function setStatus(text) {
    if (statusHandler) statusHandler(text);
  }

  function injectChromeFix() {
    try {
      var doc = frame.contentDocument;
      if (!doc || doc.getElementById('sf-drawio-chrome')) return;
      var style = doc.createElement('style');
      style.id = 'sf-drawio-chrome';
      style.textContent = [
        '.geMenubarContainer,.geToolbarContainer{display:none!important}',
        'body.geEditor{padding-top:0!important}',
        '.geSidebarContainer{width:216px!important}',
        'body{background:#fff}',
        '.geTitle{font-size:11px}'
      ].join('\n');
      doc.head.appendChild(style);
      // Draw.io reserves the menubar height on body; drop it so the canvas fills the tab.
      doc.body.style.paddingTop = '0px';
    } catch (err) { /* keep the native chrome if the frame is not same-origin */ }
  }

  function applyLoad(xml) {
    pendingLoad = null;
    send({ action: 'load', xml: xml || BLANK, autosave: 1, title: path ? basename(path) : '' });
  }

  function onMessage(event) {
    var win = frameWindow();
    if (!win || event.source !== win) return;
    var data = event.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (err) { return; }
    }
    if (!data || !data.event) return;
    if (data.event === 'init') {
      ready = true;
      injectChromeFix();
      if (pendingLoad !== null) applyLoad(pendingLoad);
      updateZoomLabel();
      return;
    }
    if (data.event === 'autosave' || data.event === 'save') {
      if (typeof data.xml === 'string' && data.xml) {
        currentXml = data.xml;
        if (savedXml && data.xml !== savedXml) setDirty(true);
        if (data.event === 'save') flush();
        else scheduleFlush();
      }
      return;
    }
    if (data.event === 'export' && pendingExport && data.format === pendingExport.format) {
      var resolve = pendingExport.resolve;
      pendingExport = null;
      resolve(data.data || '');
      return;
    }
    if (data.event === 'exit') { /* embedded mode: the app owns the tab */ }
  }

  function scheduleFlush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(function () { flush(); }, 1200);
  }

  function flush() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (!path || !currentXml || currentXml === savedXml) return Promise.resolve(false);
    var target = path;
    var xml = currentXml;
    return SF.api.writeTextFile(target, xml).then(function () {
      savedXml = xml;
      setDirty(false);
      setStatus('已保存');
      return true;
    }).catch(function (err) {
      setStatus('保存失败');
      SF.toast('保存 drawio 失败：' + (err && err.message ? err.message : err));
      return false;
    });
  }

  function serialize() {
    if (!ready) return Promise.resolve(currentXml || '');
    if (pendingExport) return Promise.resolve(currentXml || '');
    return new Promise(function (resolve) {
      pendingExport = { format: 'xml', resolve: resolve };
      send({ action: 'export', format: 'xml' });
      setTimeout(function () {
        if (pendingExport && pendingExport.resolve === resolve) {
          pendingExport = null;
          resolve(currentXml || '');
        }
      }, 2000);
    });
  }

  function exportAs(format) {
    if (!ready) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (value) {
        if (done) return;
        done = true;
        window.removeEventListener('message', handler);
        resolve(value);
      };
      var handler = function (event) {
        var data = event.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch (err) { return; }
        }
        if (data && data.event === 'export' && data.format === format) finish(data.data || '');
      };
      window.addEventListener('message', handler);
      send({ action: 'export', format: format });
      setTimeout(function () { finish(null); }, 5000);
    });
  }

  function act(name) {
    var ui = editorUi();
    if (!ui || !ui.actions) return;
    try {
      var action = ui.actions.get(name);
      if (action && action.funct) action.funct();
    } catch (err) { /* ignore unavailable actions */ }
    updateZoomLabel();
  }

  function zoomReset() {
    var ui = editorUi();
    if (!ui || !ui.editor || !ui.editor.graph) return;
    try {
      ui.editor.graph.zoomTo(1, false);
      ui.editor.graph.view.validate();
    } catch (err) {}
    updateZoomLabel();
  }

  function updateZoomLabel() {
    var label = document.getElementById('dw-zoom-label');
    if (!label) return;
    var ui = editorUi();
    var zoom = 1;
    try { zoom = (ui && ui.editor && ui.editor.graph && ui.editor.graph.zoom) || 1; } catch (err) {}
    label.textContent = Math.round(zoom * 100) + '%';
  }

  function setGrid(on) {
    var ui = editorUi();
    if (!ui || !ui.editor || !ui.editor.graph) return;
    try {
      ui.editor.graph.gridEnabled = !!on;
      ui.editor.graph.view.validate();
    } catch (err) {}
  }

  function setGridSize(size) {
    var ui = editorUi();
    if (!ui || !ui.editor || !ui.editor.graph) return;
    try {
      ui.editor.graph.gridSize = Math.max(2, Math.min(100, parseInt(size, 10) || 10));
      ui.editor.graph.view.validate();
    } catch (err) {}
  }

  function applyPageSize(name) {
    var ui = editorUi();
    if (!ui || !ui.editor || !ui.editor.graph) return;
    var sizes = { a4: [827, 1169], letter: [850, 1100], a3: [1169, 1654], a5: [583, 827] };
    var size = sizes[name];
    if (!size) return;
    try {
      var graph = ui.editor.graph;
      graph.pageFormat = { x: 0, y: 0, width: size[0], height: size[1] };
      if (ui.editor.setPageFormat) ui.editor.setPageFormat(graph.pageFormat);
      else if (ui.setPageFormat) ui.setPageFormat(graph.pageFormat);
      graph.view.validate();
    } catch (err) {}
  }

  function openDoc(p, xml) {
    path = p || '';
    currentXml = xml || BLANK;
    savedXml = currentXml;
    ready = false;
    pendingLoad = currentXml;
    setDirty(false);
    if (frame) {
      try { frame.contentWindow.location.reload(); } catch (err) { frame.src = frame.src; }
    }
  }

  function closeDoc() {
    flush();
    path = '';
    currentXml = '';
    savedXml = '';
    pendingLoad = null;
    ready = false;
  }

  function bindFrame() {
    frame = document.getElementById('drawio-frame');
    if (!frame) return;
    window.addEventListener('message', onMessage);
    frame.addEventListener('load', function () {
      ready = false;
      injectChromeFix();
    });
  }

  function bindControls() {
    function on(id, fn) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    }
    on('dw-undo', function () { act('undo'); });
    on('dw-redo', function () { act('redo'); });
    on('dw-zoom-out', function () { act('zoomOut'); });
    on('dw-zoom-in', function () { act('zoomIn'); });
    on('dw-zoom-100', function () { zoomReset(); });
    on('dw-fit', function () { act('fitPage'); });
    on('dw-save', function () { flush(); });
    on('dw-export-svg', function () {
      exportAs('svg').then(function (data) {
        if (!data) { SF.toast('导出失败'); return; }
        var dir = SF.dirname(path);
        var name = basename(path).replace(/\.drawio$/i, '') + '.svg';
        return SF.api.exportFile(dir, name, data).then(function () { SF.toast('已导出 ' + name); });
      }).catch(function (err) { SF.toast('导出失败：' + (err && err.message ? err.message : err)); });
    });
    var grid = document.getElementById('dw-grid');
    if (grid) grid.addEventListener('change', function () { setGrid(grid.checked); });
    var gridSize = document.getElementById('dw-grid-size');
    if (gridSize) gridSize.addEventListener('change', function () { setGridSize(gridSize.value); });
    var pageSize = document.getElementById('dw-page-size');
    if (pageSize) pageSize.addEventListener('change', function () { applyPageSize(pageSize.value); });

    var formatActions = {
      'dw-bold': 'bold', 'dw-italic': 'italic', 'dw-underline': 'underline',
      'dw-align-left': 'alignCellsLeft', 'dw-align-center': 'alignCellsCenter', 'dw-align-right': 'alignCellsRight',
      'dw-fill': 'fillColor', 'dw-stroke': 'strokeColor',
      'dw-front': 'toFront', 'dw-back': 'toBack', 'dw-delete': 'delete',
      'dw-group': 'group', 'dw-ungroup': 'ungroup'
    };
    Object.keys(formatActions).forEach(function (id) {
      on(id, function () { act(formatActions[id]); });
    });
  }

  function init() {
    bindFrame();
    bindControls();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return {
    open: openDoc,
    close: closeDoc,
    flush: flush,
    serialize: serialize,
    exportAs: exportAs,
    undo: function () { act('undo'); },
    redo: function () { act('redo'); },
    zoomIn: function () { act('zoomIn'); },
    zoomOut: function () { act('zoomOut'); },
    fit: function () { act('fitPage'); },
    zoomReset: zoomReset,
    setGrid: setGrid,
    setGridSize: setGridSize,
    applyPageSize: applyPageSize,
    isOpen: function () { return !!path; },
    path: function () { return path; },
    onDirty: function (fn) { dirtyHandler = fn; },
    onStatus: function (fn) { statusHandler = fn; },
    BLANK: BLANK
  };
})();
