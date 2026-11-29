/* TechWriter — drawio 标签页。
 *
 * 画布来自 ui/vendor/drawio（drawio v32.7.7 官方离线包），保留 drawio 原生界面：
 * 菜单栏、工具栏、左侧形状库与右侧格式面板都由 drawio 自己提供，应用只负责
 * 标签页生命周期与自动保存。
 *
 * 文件读写：iframe 与主页面同源，直接通过 window.__sfUi（由
 * vendor/drawio/js/PostConfig.js 暴露的 EditorUi 实例）读写图形模型，
 * 不再使用 embed 模式的 postMessage 协议，从而保留完整原生界面。
 */
window.SF.drawio = (function () {
  var FRAME_URL = 'vendor/drawio/index.html?lang=zh&noSaveBtn=1&noExitBtn=1&noAnalytics=1&spin=0';
  var MODEL_BLANK = '<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';
  var BLANK = '<mxfile host="TechWriter"><diagram id="tw-page-1" name="Page-1">' + MODEL_BLANK + '</diagram></mxfile>';

  var frame = null;
  var path = '';
  var savedXml = '';
  var currentXml = '';
  var dirtyHandler = null;
  var statusHandler = null;
  var saveTimer = null;
  var readyTimer = null;
  var writing = false;
  var openToken = 0;

  function frameWindow() {
    try { return frame && frame.contentWindow; } catch (err) { return null; }
  }

  function ui() {
    var win = frameWindow();
    if (!win || !win.__sfUi) return null;
    return win.__sfUi;
  }

  function editor() {
    var u = ui();
    return u && u.editor ? u.editor : null;
  }

  function isReady() {
    var e = editor();
    return !!(e && typeof e.getGraphXml === 'function' && typeof e.setGraphXml === 'function' && e.graph && e.graph.model);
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

  function ensureFrame() {
    if (!frame) frame = document.getElementById('drawio-frame');
    if (!frame) return;
    if (!frame.dataset.loaded) {
      frame.dataset.loaded = '1';
      frame.src = FRAME_URL;
    }
  }

  function waitReady(callback, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 25000);
    if (readyTimer) { clearInterval(readyTimer); readyTimer = null; }
    if (isReady()) { callback(true); return; }
    readyTimer = setInterval(function () {
      if (isReady()) {
        clearInterval(readyTimer); readyTimer = null;
        callback(true);
      } else if (Date.now() > deadline) {
        clearInterval(readyTimer); readyTimer = null;
        callback(false);
      }
    }, 120);
  }

  /* 把 drawio 文件文本解析成 mxGraphModel 节点（同源，用 iframe 内的 mxUtils）。 */
  function parseModel(text) {
    var win = frameWindow();
    if (!win) return null;
    try {
      var doc = win.mxUtils.parseXml(text || BLANK);
      var root = doc.documentElement;
      if (!root) return null;
      if (root.nodeName === 'mxfile') {
        var diagram = root.getElementsByTagName('diagram')[0];
        if (!diagram) return null;
        var model = diagram.firstElementChild;
        if (model && model.nodeName === 'mxGraphModel') return model;
        if (typeof win.Graph.decompress !== 'function') return null;
        var decoded = win.Graph.decompress(diagram.textContent, diagram);
        return win.mxUtils.parseXml(decoded).documentElement;
      }
      return root;
    } catch (err) {
      return null;
    }
  }

  /* 当前画布的 mxGraphModel 序列化文本。 */
  function modelXml() {
    var win = frameWindow();
    var e = editor();
    if (!win || !e) return '';
    try {
      var node = e.getGraphXml();
      return new win.XMLSerializer().serializeToString(node);
    } catch (err) {
      return '';
    }
  }

  /* 当前画布写成 .drawio 文件内容（mxfile 包装，未压缩 diagram）。 */
  function fileXml() {
    var model = modelXml();
    if (!model) return '';
    return '<mxfile host="TechWriter"><diagram id="tw-page-1" name="Page-1">' + model + '</diagram></mxfile>';
  }

  function load(text) {
    var e = editor();
    var node = parseModel(text);
    if (!e || !node) return false;
    try {
      e.setGraphXml(node);
      e.setModified(false);
      return true;
    } catch (err) {
      return false;
    }
  }

  function writeNow() {
    if (!path || writing) return Promise.resolve(false);
    var target = path;
    var xml = currentXml;
    if (!xml || xml === savedXml) { setDirty(false); return Promise.resolve(false); }
    writing = true;
    return SF.api.writeTextFile(target, xml).then(function () {
      writing = false;
      savedXml = xml;
      setDirty(false);
      setStatus('已保存');
      var u = ui();
      try { if (u && u.editor && u.editor.setModified) u.editor.setModified(false); } catch (err) {}
      return true;
    }).catch(function (err) {
      writing = false;
      setStatus('保存失败');
      SF.toast('保存 drawio 失败：' + (err && err.message ? err.message : err));
      return false;
    });
  }

  function tick() {
    if (!path || !isReady() || writing) return;
    var xml = fileXml();
    if (!xml) return;
    currentXml = xml;
    if (xml !== savedXml) {
      setDirty(true);
      setStatus('未保存…');
      writeNow();
    }
  }

  function startAutosave() {
    if (saveTimer) clearInterval(saveTimer);
    saveTimer = setInterval(tick, 1200);
  }

  function stopAutosave() {
    if (saveTimer) { clearInterval(saveTimer); saveTimer = null; }
  }

  function decorate(name) {
    var f = frameWindow();
    if (!f || !f.document) return;
    var doc = f.document;
    if (!doc.getElementById('sf-drawio-style')) {
      var st = doc.createElement('style');
      st.id = 'sf-drawio-style';
      /* 隐藏 drawio 自带的「修改未保存，点击此处保存」提示条：保存由 TechWriter 负责。 */
      st.textContent = '.geStatusAlert{display:none!important}';
      (doc.head || doc.documentElement).appendChild(st);
    }
    var title = doc.querySelector('.geFilename');
    if (title && name) title.textContent = name;
  }

  function openDoc(p, xml) {
    path = p || '';
    savedXml = xml || BLANK;
    currentXml = savedXml;
    setDirty(false);
    setStatus('正在载入…');
    ensureFrame();
    var token = ++openToken;
    waitReady(function (ok) {
      if (token !== openToken) return;
      if (!ok) { setStatus('drawio 载入失败'); return; }
      if (!path) return;
      if (!load(currentXml)) {
        setStatus('drawio 载入失败');
        SF.toast('无法载入 drawio 文件：' + basename(path));
        return;
      }
      try {
        decorate(basename(path));
        setTimeout(function () { if (token === openToken && path) decorate(basename(path)); }, 400);
      } catch (err) {}
      /* 载入后 drawio 会补全默认属性，取一次基准，避免刚打开就触发保存。 */
      setTimeout(function () {
        if (token !== openToken) return;
        var base = fileXml();
        if (base) { savedXml = base; currentXml = base; }
        setDirty(false);
        setStatus('已保存');
        startAutosave();
      }, 500);
    });
  }

  function closeDoc() {
    stopAutosave();
    var p = path;
    path = '';
    var done = p ? writeNow() : Promise.resolve(false);
    return done.then(function () {
      savedXml = '';
      currentXml = '';
      setDirty(false);
      return true;
    });
  }

  function flush() {
    if (!path) return Promise.resolve(false);
    var xml = isReady() ? fileXml() : currentXml;
    if (xml) currentXml = xml;
    return writeNow();
  }

  function serialize() {
    var xml = fileXml();
    return Promise.resolve(xml || currentXml || savedXml || '');
  }

  function bindFrame() {
    frame = document.getElementById('drawio-frame');
  }

  function init() {
    bindFrame();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return {
    open: openDoc,
    close: closeDoc,
    flush: flush,
    serialize: serialize,
    isOpen: function () { return !!path; },
    get path() { return path; },
    onDirty: function (fn) { dirtyHandler = fn; },
    onStatus: function (fn) { statusHandler = fn; },
    BLANK: BLANK
  };
})();
