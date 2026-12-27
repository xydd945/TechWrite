/* DigWriter — drawio 标签页。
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
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  var FRAME_URL = 'vendor/drawio/index.html?lang=zh&noSaveBtn=1&noExitBtn=1&noAnalytics=1&spin=0&offline=1&splash=0';
  var MODEL_BLANK = '<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';
  var BLANK = '<mxfile host="DigWriter"><diagram id="tw-page-1" name="Page-1">' + MODEL_BLANK + '</diagram></mxfile>';

  var frame = null;
  var path = '';
  var session = null;
  var uncompressed = true;
  var unwatch = null;
  var dirtyHandler = null;
  var statusHandler = null;
  var saveTimer = null;
  var readyTimer = null;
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
    // App starts an asynchronous blank document after EditorUi.init().
    // Loading sooner lets fileLoaded() clear or overwrite our first page.
    return !!(e && ui().getCurrentFile?.() && typeof e.getGraphXml === 'function' && typeof e.setGraphXml === 'function' && e.graph && e.graph.model);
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

  function fileXml() {
    const u=ui(), win=frameWindow();
    if (!u || !win || !u.currentPage || !u.pages?.length) throw Error('图表尚未载入');
    // The document API retains all pages, page IDs and mxfile attributes.
    // editor.getGraphXml() alone returns the active graph only.
    const node=u.getXmlFileData(true,false,uncompressed);
    if (node?.nodeName!=='mxfile' || node.getElementsByTagName('diagram').length!==u.pages.length)
      throw Error('图表页数与画布不一致');
    return new win.XMLSerializer().serializeToString(node);
  }

  function watch(u,token) {
    const win=frameWindow(), graph=u.editor.graph, model=graph.getModel();
    const listener=(_,event)=>{
      if (token!==openToken || !session) return;
      // draw.io marks selection-only page changes as ignored.
      if (event.getProperty('edit')?.ignoreEdit) return;
      session.edited();
    };
    const type=win.mxEvent;
    model.addListener(type.CHANGE,listener);
    model.addListener(type.UNDO,listener);
    // Key events from the embedded editor don't bubble into the workbench.
    const saveKey=event=>{
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key?.toLowerCase()!=='s') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      flush();
    };
    win.addEventListener('keydown',saveKey,true);
    unwatch=()=>{
      model.removeListener(listener);
      win.removeEventListener('keydown',saveKey,true);
    };
    // Serialize only changed drawings. Viewport changes must not rewrite the file.
    saveTimer=setInterval(()=>{
      if (session?.dirty && !graph.isEditing()) session.flush(false);
    },1200);
  }

  function dispose() {
    if (session && !session.dispose()) return false;
    ++openToken;
    if (unwatch) unwatch();
    unwatch=null;
    if (saveTimer) clearInterval(saveTimer);
    if (readyTimer) clearInterval(readyTimer);
    readyTimer=saveTimer=null;
    session=null;
    path='';
    if (frame) frame.inert=true;
    return true;
  }

  function decorate(name) {
    var f = frameWindow();
    if (!f || !f.document) return;
    var doc = f.document;
    if (!doc.getElementById('sf-drawio-style')) {
      var st = doc.createElement('style');
      st.id = 'sf-drawio-style';
      /* 隐藏 drawio 自带的「修改未保存，点击此处保存」提示条：保存由 DigWriter 负责。 */
      st.textContent = '.geStatusAlert{display:none!important}';
      (doc.head || doc.documentElement).appendChild(st);
    }
    var title = doc.querySelector('.geFilename');
    if (title && name) title.textContent = name;
  }

  function openDoc(p,xml) {
    if (!dispose()) throw Error('上一张图表尚未保存');
    path=p;
    setDirty(false);
    setStatus('正在载入…');
    ensureFrame();
    if (frame) {
      frame.inert=true;
      frame.style.visibility='hidden';
    }
    const token=++openToken;
    waitReady(function (ok) {
      if (token!==openToken || !path) return;
      try {
        if (!ok) throw Error('编辑器未就绪');
        const u=ui(), e=u.editor, win=frameWindow();
        const content=xml.trim() ? xml.replace(/^\uFEFF/,'') : BLANK;
        const root=win.mxUtils.parseXml(content).documentElement;
        if (!root || !['mxfile','mxGraphModel'].includes(root.nodeName)) throw Error('文件格式无法识别');
        const first=root.getElementsByTagName('diagram')[0];
        if (root.nodeName==='mxfile' && !first) throw Error('没有可载入的图页');
        uncompressed=!first || !!first.firstElementChild;
        if (e.graph.isEditing()) e.graph.stopEditing(true);
        u.setFileData(content);
        e.undoManager?.clear();
        u.updateTabContainer?.();
        e.setModified(false);
        const base=fileXml();
        session=SF.engineeringFile({
          name:'draw.io',path:p,raw:xml,baseline:base,serialize:fileXml,
          changed:function (value) {
            if (token!==openToken) return;
            setDirty(value);
            setStatus(value?'未保存…':'已保存');
            if (!value) e.setModified(false);
          },
          failed:function () { setStatus('保存失败 · 保留编辑内容'); }
        });
        frame.style.visibility='';
        frame.inert=false;
        decorate(basename(p));
        watch(u,token);
        setStatus('已保存');
        setTimeout(()=>{if (token===openToken) decorate(basename(path));},400);
      } catch (err) {
        setStatus('draw.io 载入失败');
        SF.toast('无法载入 '+basename(p)+'，原文件已保留。'+String(err.message||err));
      }
    });
  }

  async function closeDoc() {
    const token=openToken;
    return await flush() && token===openToken && dispose();
  }

  function flush() {
    if (!session) return Promise.resolve(true);
    const graph=editor()?.graph;
    if (graph?.isEditing()) graph.stopEditing(false);
    return session.flush();
  }

  async function serialize() {
    return session ? fileXml() : '';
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
    beginMove(expected) {
      const finish=session?.beginMove(expected);
      if (!finish)return null;
      return next=>{
        finish(next);
        if (next) {path=next;decorate(basename(next));}
      };
    },
    open: openDoc,
    close: closeDoc,
    flush: flush,
    dispose: dispose,
    ready: function () { return !!session; },
    serialize: serialize,
    isOpen: function () { return !!path; },
    get path() { return path; },
    onDirty: function (fn) { dirtyHandler = fn; },
    onStatus: function (fn) { statusHandler = fn; },
    BLANK: BLANK
  };
})();
