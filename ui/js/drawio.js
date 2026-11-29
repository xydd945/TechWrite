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
        '.geSidebarContainer,.geFormatContainer{display:none!important}',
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
      syncStyleToggles();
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
    var styleToggles = { 'dw-page-view': 'pageView', 'dw-arrows': 'connectionArrows', 'dw-conn-points': 'connectionPoints', 'dw-guides': 'guides' };
    Object.keys(styleToggles).forEach(function (id) {
      var box = document.getElementById(id);
      if (box) box.addEventListener('change', function () { act(styleToggles[id]); });
    });
    on('dw-background', function () { act('backgroundColor'); });
    on('dw-edit-data', function () { act('editData'); });
    on('dw-clear-style', function () { act('clearDefaultStyle'); });
  }

  var PALETTE = [
    { title: '通用', items: [
      { label: '矩形', style: 'rounded=0;whiteSpace=wrap;html=1;', w: 120, h: 60, svg: '<rect x="4" y="7" width="18" height="12" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '圆角矩形', style: 'rounded=1;whiteSpace=wrap;html=1;arcSize=20;', w: 120, h: 60, svg: '<rect x="4" y="7" width="18" height="12" rx="3" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '椭圆', style: 'ellipse;whiteSpace=wrap;html=1;', w: 120, h: 70, svg: '<ellipse cx="13" cy="13" rx="9" ry="6.5" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '菱形', style: 'rhombus;whiteSpace=wrap;html=1;', w: 120, h: 80, svg: '<path d="M13 5l8 8-8 8-8-8z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '三角形', style: 'triangle;whiteSpace=wrap;html=1;', w: 100, h: 90, svg: '<path d="M13 5l9 16H4z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '圆柱', style: 'shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;backgroundOutline=1;size=15;', w: 100, h: 90, svg: '<path d="M6 8v10c0 2 3.1 3.5 7 3.5s7-1.5 7-3.5V8" fill="#fff" stroke="currentColor" stroke-width="1.4"/><ellipse cx="13" cy="8" rx="7" ry="3.5" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '文档', style: 'shape=document;whiteSpace=wrap;html=1;boundedLbl=1;backgroundOutline=1;size=0.2;', w: 120, h: 80, svg: '<path d="M6 5h14v12l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '云', style: 'ellipse;shape=cloud;whiteSpace=wrap;html=1;', w: 140, h: 90, svg: '<path d="M8 18a3.6 3.6 0 0 1 .4-7.2 4.6 4.6 0 0 1 8.8-1.1A3.5 3.5 0 0 1 18.4 18z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '六边形', style: 'shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;fixedSize=1;', w: 120, h: 80, svg: '<path d="M8 6h10l4 7-4 7H8l-4-7z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '平行四边形', style: 'shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;fixedSize=1;', w: 130, h: 70, svg: '<path d="M8 7h15l-4 12H4z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '注释', style: 'shape=note;whiteSpace=wrap;html=1;backgroundOutline=1;darkOpacity=0.05;size=14;', w: 110, h: 80, svg: '<path d="M6 5h10l4 4v12H6z" fill="#fff" stroke="currentColor" stroke-width="1.4"/><path d="M16 5v4h4" fill="none" stroke="currentColor" stroke-width="1.4"/>' }
    ]},
    { title: '箭头', items: [
      { label: '箭头', style: 'shape=arrow;whiteSpace=wrap;html=1;', w: 110, h: 60, svg: '<path d="M4 13h11V8l7 5-7 5v-5z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '双向箭头', style: 'shape=doubleArrow;whiteSpace=wrap;html=1;', w: 130, h: 60, svg: '<path d="M3 13l5-5v3h10V8l5 5-5 5v-3H8v3z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '粗箭头', style: 'shape=flexArrow;endArrow=classic;html=1;', w: 120, h: 60, svg: '<path d="M4 10h11V5l8 8-8 8v-5H4z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '连接线', style: 'endArrow=classic;html=1;rounded=0;', w: 120, h: 60, svg: '<path d="M4 19L22 7M16 7h6v6" fill="none" stroke="currentColor" stroke-width="1.4"/>' }
    ]},
    { title: '流程图', items: [
      { label: '处理', style: 'rounded=0;whiteSpace=wrap;html=1;', w: 140, h: 70, svg: '<rect x="4" y="8" width="18" height="10" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '判断', style: 'rhombus;whiteSpace=wrap;html=1;', w: 130, h: 90, svg: '<path d="M13 5l8 8-8 8-8-8z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '开始/结束', style: 'ellipse;whiteSpace=wrap;html=1;', w: 130, h: 60, svg: '<ellipse cx="13" cy="13" rx="9.5" ry="5.5" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '数据', style: 'shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;fixedSize=1;', w: 140, h: 70, svg: '<path d="M8 7h15l-4 12H4z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '数据库', style: 'shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;backgroundOutline=1;size=15;', w: 110, h: 100, svg: '<path d="M6 8v10c0 2 3.1 3.5 7 3.5s7-1.5 7-3.5V8" fill="#fff" stroke="currentColor" stroke-width="1.4"/><ellipse cx="13" cy="8" rx="7" ry="3.5" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '预定义处理', style: 'shape=process;whiteSpace=wrap;html=1;backgroundOutline=1;', w: 140, h: 70, svg: '<rect x="4" y="8" width="18" height="10" fill="#fff" stroke="currentColor" stroke-width="1.4"/><path d="M8 8v10M18 8v10" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '手动输入', style: 'shape=manualInput;whiteSpace=wrap;html=1;', w: 140, h: 70, svg: '<path d="M4 11l18-5v14H4z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '延时', style: 'shape=delay;whiteSpace=wrap;html=1;', w: 120, h: 70, svg: '<path d="M6 7h7a6 6 0 0 1 0 12H6z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '连接点', style: 'ellipse;whiteSpace=wrap;html=1;aspect=fixed;', w: 40, h: 40, svg: '<circle cx="13" cy="13" r="6" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' }
    ]},
    { title: 'UML', items: [
      { label: '类', style: 'swimlane;fontStyle=1;align=center;verticalAlign=top;childLayout=stackLayout;horizontal=1;startSize=26;horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;collapsible=1;marginBottom=0;whiteSpace=wrap;html=1;', w: 160, h: 120, svg: '<rect x="4" y="6" width="18" height="14" fill="#fff" stroke="currentColor" stroke-width="1.4"/><path d="M4 10h18M4 15h18" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '用例', style: 'ellipse;whiteSpace=wrap;html=1;', w: 140, h: 70, svg: '<ellipse cx="13" cy="13" rx="9.5" ry="5.5" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '参与者', style: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;', w: 50, h: 100, svg: '<circle cx="13" cy="7" r="2.6" fill="#fff" stroke="currentColor" stroke-width="1.4"/><path d="M13 10v6M9 12h8M13 16l-3 5M13 16l3 5" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '包', style: 'shape=folder;whiteSpace=wrap;html=1;', w: 150, h: 100, svg: '<path d="M4 8h6l2 2h10v11H4z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '节点', style: 'shape=cube;whiteSpace=wrap;html=1;boundedLbl=1;backgroundOutline=1;darkOpacity=0.05;darkOpacity2=0.1;size=12;', w: 130, h: 100, svg: '<path d="M13 5l8 4v8l-8 4-8-4V9z" fill="#fff" stroke="currentColor" stroke-width="1.4"/><path d="M5 9l8 4 8-4M13 13v8" fill="none" stroke="currentColor" stroke-width="1.2"/>' },
      { label: '接口', style: 'ellipse;whiteSpace=wrap;html=1;', w: 120, h: 60, svg: '<circle cx="13" cy="13" r="7" fill="#fff" stroke="currentColor" stroke-width="1.4"/><path d="M6 13h14" fill="none" stroke="currentColor" stroke-width="1.2"/>' }
    ]},
    { title: '实体关系', items: [
      { label: '实体', style: 'rounded=0;whiteSpace=wrap;html=1;', w: 140, h: 70, svg: '<rect x="4" y="8" width="18" height="10" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '弱实体', style: 'rounded=0;whiteSpace=wrap;html=1;', w: 140, h: 70, svg: '<rect x="4" y="6" width="18" height="14" fill="#fff" stroke="currentColor" stroke-width="1.4"/><rect x="7" y="9" width="12" height="8" fill="none" stroke="currentColor" stroke-width="1.2"/>' },
      { label: '关系', style: 'rhombus;whiteSpace=wrap;html=1;', w: 120, h: 80, svg: '<path d="M13 5l8 8-8 8-8-8z" fill="#fff" stroke="currentColor" stroke-width="1.4"/>' },
      { label: '属性', style: 'ellipse;whiteSpace=wrap;html=1;', w: 120, h: 60, svg: '<ellipse cx="13" cy="13" rx="9" ry="5.5" fill="#fff" stroke="currentColor" stroke-width="1.4" stroke-dasharray="3 2"/>' }
    ]}
  ];

  function renderPalette() {
    var host = document.getElementById('shape-groups');
    if (!host || host.getAttribute('data-rendered') === '1') return;
    var html = '';
    PALETTE.forEach(function (group, gi) {
      html += '<div class="shape-group"><div class="shape-group-title">' + group.title + '</div><div class="shape-grid">';
      group.items.forEach(function (item, ii) {
        html += '<button type="button" class="shape-item" data-g="' + gi + '" data-i="' + ii + '" title="' + item.label + '" aria-label="' + item.label + '"><svg viewBox="0 0 26 26" aria-hidden="true">' + item.svg + '</svg></button>';
      });
      html += '</div></div>';
    });
    host.innerHTML = html;
    host.setAttribute('data-rendered', '1');
    host.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.shape-item') : null;
      if (!btn) return;
      var group = PALETTE[+btn.getAttribute('data-g')];
      var item = group && group.items[+btn.getAttribute('data-i')];
      if (item) insertShape(item);
    });
    var filter = document.getElementById('shape-filter');
    if (filter) {
      filter.addEventListener('input', function () {
        var q = String(filter.value || '').trim().toLowerCase();
        SF.$$('.shape-group', host).forEach(function (group) {
          var any = false;
          SF.$$('.shape-item', group).forEach(function (btn) {
            var show = !q || String(btn.getAttribute('title') || '').toLowerCase().indexOf(q) >= 0;
            btn.classList.toggle('hidden', !show);
            if (show) any = true;
          });
          group.classList.toggle('hidden', !any);
        });
      });
    }
  }

  function insertShape(item) {
    if (!ready || !editorUi()) {
      SF.toast('请先打开一个 drawio 文件');
      return;
    }
    send({ action: 'sf-insert', style: item.style, w: item.w || 120, h: item.h || 60, label: item.label || '' });
  }

  function syncStyleToggles() {
    var ui = editorUi();
    if (!ui || !ui.actions) return;
    var map = { 'dw-page-view': 'pageView', 'dw-arrows': 'connectionArrows', 'dw-conn-points': 'connectionPoints', 'dw-guides': 'guides' };
    Object.keys(map).forEach(function (id) {
      var box = document.getElementById(id);
      var action = ui.actions.get(map[id]);
      if (!box || !action || typeof action.isSelected !== 'function') return;
      try { box.checked = !!action.isSelected(); } catch (err) {}
    });
  }

  function init() {
    bindFrame();
    bindControls();
    renderPalette();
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
