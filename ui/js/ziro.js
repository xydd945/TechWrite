/* DigWriter · ZiroEDA Designer 面板
 *
 * ZiroEDA 是浏览器里的 KiCad 10（原理图 + PCB，TypeScript 移植，GPL-3.0），
 * 站点没有 X-Frame-Options / CSP，可以直接嵌进侧栏面板。
 *
 * 三种入口（与站点路由一一对应）：
 *   https://designer.ziroeda.com                  空白编辑器
 *   https://designer.ziroeda.com/demo/<id>        官方示例工程
 *   https://designer.ziroeda.com/gh/<owner>/<repo> GitHub 公开工程（只读，可另存副本）
 *
 * iframe 不预加载：第一次点入口才把 src 指向站点，省掉面板常驻时的网络开销。
 * 外链一律交给系统浏览器（SF.api.openUrl），不受 webview 沙箱限制。
 */
'use strict';
window.SF = window.SF || {};
window.SF.ziro = (function () {
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  /* 本地版：ZiroEDA 构建产物随应用打包，路径相对 ui/index.html。
     没有 Supabase 变量时账号/云同步自动关闭，编辑与打开 .kicad_* 全离线可用。 */
  var BASE = 'vendor/ziroeda/index.html';
  var REMOTE = 'https://designer.ziroeda.com';
  var DEMO = BASE;   /* 本地版没有 demo 路由，从启动器的示例列表进 */
  var LOAD_TIMEOUT = 20000;        /* 跨域 iframe 读不到内容，超时后先放行再提示 */

  var $ = function (id) { return document.getElementById(id); };
  var el = {};
  var lastStrippedDoc = null;
  var timer = 0;
  var state = { url: '', label: '', loading: false, opened: false };
  var frozenRect = null;

  /* 拖分隔条 / 面板伸缩期间把 iframe 的像素尺寸钉住：
     ZiroEDA（KiCad 10 移植）的 Pixi 画布会随 iframe 尺寸变化逐帧重建
     后备缓冲，隐藏标签页里的 iframe 也同样被 ResizeObserver 触发，
     导致拖动面板掉到 ~20fps。松手后恢复 100% 尺寸，只做一次 resize。 */
  function freezeFrameSize() {
    if (!el.frame || frozenRect) return;
    var r = el.frame.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return;
    frozenRect = { w: r.width, h: r.height };
    el.frame.style.width = r.width + 'px';
    el.frame.style.height = r.height + 'px';
    el.frame.style.flex = 'none';
  }

  function thawFrameSize() {
    if (!frozenRect) return;
    frozenRect = null;
    if (!el.frame) return;
    el.frame.style.width = '';
    el.frame.style.height = '';
    el.frame.style.flex = '';
  }

  function toast(msg) {
    try { if (window.SF && SF.toast) SF.toast(msg); } catch (e) { /* ignore */ }
  }

  /* ---------- 舞台两态：加载中 / iframe ----------
     面板不再有引导卡：可见即进编辑器，未加载时只剩一个转圈。 */
  function showLoading() {
    if (el.loading) el.loading.classList.remove('hidden');
    if (el.frame) el.frame.classList.add('hidden');
  }
  function showFrame() {
    state.opened = true;
    if (el.loading) el.loading.classList.add('hidden');
    if (el.frame) el.frame.classList.remove('hidden');
  }

  /* ---------- 打开一个站点 URL ---------- */
  /* ZiroEDA 自带右下角「与我们聊天」浮窗（.ze-chat-handle）和帮助菜单里的
     Support Chat 项。这套客服入口对本应用没用，同源可以直接抹掉：
     注入一条只在 iframe 文档内生效的样式，再用 MutationObserver 兜住动态
     渲染出来的菜单项（SPA 每次重绘都会重建菜单节点）。 */
  function stripChat() {
    var doc = null;
    try { doc = el.frame && el.frame.contentDocument; } catch (err) { doc = null; }
    if (!doc || doc === lastStrippedDoc) return;
    lastStrippedDoc = doc;

    var style = doc.createElement('style');
    style.setAttribute('data-digwriter', 'strip-chat');
    style.textContent = '.ze-chat-handle,.ze-chat-close,.ze-chat-frame{display:none!important}';
    (doc.head || doc.documentElement).appendChild(style);

    function hideItems() {
      var nodes;
      try { nodes = doc.querySelectorAll('li,button,[role="menuitem"]'); } catch (err) { return; }
      for (var i = 0; i < nodes.length; i += 1) {
        var text = nodes[i].textContent || '';
        if (text.length < 40 && /Support Chat|与我们聊天/i.test(text)) {
          nodes[i].style.display = 'none';
        }
      }
    }
    hideItems();

    if (doc.body && doc.defaultView && doc.defaultView.MutationObserver) {
      var pending = 0;
      new doc.defaultView.MutationObserver(function () {
        if (pending) return;
        pending = setTimeout(function () { pending = 0; hideItems(); }, 120);
      }).observe(doc.body, { childList: true, subtree: true });
    }
  }

  function open(url, label) {
    if (!url) return false;
    state.url = url;
    state.label = label || '';
    if (!el.frame) return false;
    showLoading();
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (!state.loading) return;
      state.loading = false;
      showFrame();
      toast('加载较慢，检查网络后点工具栏的重新加载');
    }, LOAD_TIMEOUT);
    el.frame.src = url;
    return true;
  }

  function reload() {
    if (!state.url) { toast('先选择要打开的工程'); return; }
    open(state.url, state.label);
  }

  /* ---------- 交给 AI 助手 ----------
     iframe 跨域，助手拿不到工程内容；递过去的是工程标识 + 一句提示，
     真正分析靠助手自己读工作区里的 .kicad_pro / .kicad_sch / .kicad_pcb。 */
  function edaContext() {
    var lines = [
      'ZiroEDA（浏览器版 KiCad 10）当前工程：' + (state.label || '未打开工程'),
      '地址：' + (state.url || '—'),
      '说明：工程跑在嵌入式 iframe 里，跨域无法读取内容；'
        + '若工作区里存在同名 .kicad_pro / .kicad_sch / .kicad_pcb 文件，请直接读取它们来分析。'
    ];
    return lines.join('\n');
  }

  /* 面板可见且有工程时返回上下文串，否则空串。
     AI 助手在组 prompt 时自动来取，不需要用户点按钮。 */
  function panelContext() {
    var host = el.panel || $('ziro-panel');
    if (!host || !host.getClientRects().length) return '';
    if (!state.url) return '';
    return edaContext();
  }

  function current() { return state.url || BASE; }

  /* ---------- 给 AI 助手用的两个通道 ----------
     iframe 同源，能直接拿它的 window/document。可用的只有两条路：
     ① 往文件输入框塞 File 再派发 change —— 等价于用户点了「打开工程」；
     ② 往目标元素派发合成 KeyboardEvent —— KiCad 的快捷键不看 isTrusted。 */
  function frameWin() {
    var f = el.frame || $('ziro-frame');
    if (!f) return null;
    try { return f.contentWindow || null; } catch (err) { return null; }
  }

  var KEYS = {
    a: [65, 'KeyA'], b: [66, 'KeyB'], c: [67, 'KeyC'], d: [68, 'KeyD'], e: [69, 'KeyE'],
    f: [70, 'KeyF'], g: [71, 'KeyG'], h: [72, 'KeyH'], i: [73, 'KeyI'], j: [74, 'KeyJ'],
    k: [75, 'KeyK'], l: [76, 'KeyL'], m: [77, 'KeyM'], n: [78, 'KeyN'], o: [79, 'KeyO'],
    p: [80, 'KeyP'], q: [81, 'KeyQ'], r: [82, 'KeyR'], s: [83, 'KeyS'], t: [84, 'KeyT'],
    u: [85, 'KeyU'], v: [86, 'KeyV'], w: [87, 'KeyW'], x: [88, 'KeyX'], y: [89, 'KeyY'],
    z: [90, 'KeyZ'], Escape: [27, 'Escape'], Enter: [13, 'Enter'], Delete: [46, 'Delete'],
    Backspace: [8, 'Backspace'], Tab: [9, 'Tab'], ' ': [32, 'Space']
  };

  function press(key, opts) {
    var w = frameWin();
    if (!w) return false;
    opts = opts || {};
    var spec = KEYS[key] || KEYS[String(key || '').toLowerCase()] || [0, ''];
    var doc = w.document;
    var target = doc.activeElement || doc.body;
    var init = {
      key: key,
      code: opts.code || spec[1] || '',
      keyCode: spec[0] || 0,
      which: spec[0] || 0,
      ctrlKey: !!opts.ctrl,
      shiftKey: !!opts.shift,
      altKey: !!opts.alt,
      metaKey: !!opts.meta,
      bubbles: true,
      cancelable: true
    };
    ['keydown', 'keypress', 'keyup'].forEach(function (type) {
      try { target.dispatchEvent(new w.KeyboardEvent(type, init)); } catch (err) { /* keypress 对部分键非法 */ }
    });
    return true;
  }

  /* 工程文件输入框只在工程管理页存在，进了编辑器就没有了 */
  function projectInput(doc) {
    var all = doc.querySelectorAll('input[type=file]');
    for (var i = 0; i < all.length; i += 1) {
      if (/kicad_pro/.test(all[i].getAttribute('accept') || '')) return all[i];
    }
    return null;
  }

  function fillInput(w, input, list) {
    var dt = new w.DataTransfer();
    list.forEach(function (f) {
      var body = f.blob || String(f.text == null ? '' : f.text);
      dt.items.add(new w.File([body], f.name));
    });
    input.files = dt.files;
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    return list.map(function (f) { return f.name; });
  }

  /* files: [{name, text}] 或 [{name, blob}]；顺序无所谓，ZiroEDA 自己按扩展名归类。
     当前若停在某个编辑器里，先退回工程管理页再塞文件。 */
  function loadProject(files) {
    var list = (files || []).filter(function (f) { return f && f.name; });
    if (!list.length) return Promise.reject(new Error('没有要载入的文件'));
    var w = frameWin();
    if (!w) return Promise.reject(new Error('ZiroEDA 还没加载'));
    var input = projectInput(w.document);
    if (input) return Promise.resolve(fillInput(w, input, list));

    /* 关键：ZiroEDA 把「上次停在哪个编辑器」记在 ziro.session 里，
       不清掉的话重载后直接跳回编辑器，工程管理页的输入框根本不会出现。 */
    try { w.localStorage.removeItem('ziro.session'); } catch (err) { /* 存储被禁就算了 */ }
    var f = el.frame || $('ziro-frame');
    if (f) {
      state.url = BASE;
      state.label = '工程';
      f.src = 'about:blank';                     /* 走一手中转，保证一定重载 */
      setTimeout(function () { f.src = BASE; }, 60);
    }
    return new Promise(function (resolve, reject) {
      var tries = 0;
      (function wait() {
        var w2 = frameWin();
        if (w2) {
          var inp = projectInput(w2.document);
          if (inp) { resolve(fillInput(w2, inp, list)); return; }
        }
        tries += 1;
        if (tries > 80) { reject(new Error('等工程管理页超时')); return; }
        setTimeout(wait, 300);
      })();
    });
  }

  /* 从 vendor/templates 下取一个内置工程并载入，供演示与自测 */
  function loadTemplate(dir, stem) {
    var w = frameWin();
    if (!w) return Promise.reject(new Error('ZiroEDA 还没加载'));
    /* 必须用相对宿主页的绝对地址：iframe 的 location 在 vendor/ziroeda/ 下，
       相对路径会拼成 .../vendor/ziroeda/vendor/ziroeda/...，服务器回 SPA fallback 的 HTML，
       r.ok 仍是 true，塞进去的文件内容是网页，KiCad 报 "Expected a top-level list"。 */
    var base = new URL('vendor/ziroeda/templates/' + dir + '/', window.location.href).href;
    var names = [
      (stem || dir) + '.kicad_pro',
      (stem || dir) + '.kicad_sch',
      (stem || dir) + '.kicad_pcb'
    ];
    return Promise.all(names.map(function (n) {
      return w.fetch(base + n).then(function (r) {
        if (!r.ok) throw new Error(n + ' ' + r.status);
        return r.blob();
      }).then(function (b) {
        if (/\.kicad_/.test(n) && b.size < 32) throw new Error(n + ' 内容异常（' + b.size + ' 字节）');
        return { name: n, blob: b };
      });
    })).then(loadProject);
  }

  /* ---------- 初始化（幂等） ---------- */
  function init() {
    el.panel = $('ziro-panel');
    if (!el.panel || el.panel.getAttribute('data-ziro-init') === '1') return;
    el.panel.setAttribute('data-ziro-init', '1');

    el.frame = $('ziro-frame');
    el.loading = $('ziro-loading');


    if (el.frame) {
      el.frame.addEventListener('load', function () {
        if (!state.url) return;              /* about:blank 的首次 load 不算 */
        clearTimeout(timer);
        state.loading = false;
        showFrame();
        stripChat();
      });
    }
    document.addEventListener('sf:sash-drag-start', freezeFrameSize);
    document.addEventListener('sf:sash-drag-end', thawFrameSize);

    /* 面板第一次真正显示出来就进编辑器主界面，不再有空态引导卡。
       停靠区的非活动页签用 visibility:hidden 隐藏（元素仍有布局尺寸），
       IntersectionObserver 会把它们当成「可见」——启动时就会把整套 ZiroEDA
       （Pixi/WASM 及外链聊天组件）拉起来。这里改为检查计算后的可见性，
       并用 dock 的显示事件 + 属性变化监听作为触发。 */
    var watching = false;
    function reallyVisible() {
      if (!el.panel || !el.panel.isConnected) return false;
      try {
        var cs = getComputedStyle(el.panel);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        var r = el.panel.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch (err) {
        return false;
      }
    }
    function stopWatching() {
      if (!watching) return;
      watching = false;
      document.removeEventListener('sf:dock-panel-shown', onShown);
      for (var i = 0; i < observers.length; i += 1) {
        try { observers[i].disconnect(); } catch (err) { /* ignore */ }
      }
      observers.length = 0;
    }
    var pendingCheck=0;
    function scheduleCheck() {
      if(state.url || !watching || pendingCheck || !el.panel?.isConnected || el.panel.classList.contains('hidden')) return;
      pendingCheck=requestAnimationFrame(function(){ pendingCheck=0;maybeOpen(); });
    }
    function maybeOpen() {
      if (state.url || !watching || !reallyVisible()) return;
      stopWatching();
      open(BASE, '编辑器');
    }
    function onShown(event) {
      if (event && event.detail && event.detail.id !== 'ziro') return;
      scheduleCheck();
    }
    var observers = [];
    function watchPanel() {
      if (state.url || !el.panel) return;
      watching = true;
      document.addEventListener('sf:dock-panel-shown', onShown);
      if (window.MutationObserver) {
        /* 面板自身 .hidden 的切换、停靠区外层 .dv-render-overlay 的 style 切换 */
        var node = el.panel;
        for (var depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
          var mo = new MutationObserver(scheduleCheck);
          mo.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
          observers.push(mo);
        }
      }
      scheduleCheck();
    }
    watchPanel();
  }

  return {
    init: init,
    open: open,
    reload: reload,
    openEditor: function () { return open(BASE, '编辑器'); },
    openDemo: function () { return open(DEMO, '示例工程'); },
    panelContext: panelContext,
    loadProject: loadProject,
    loadTemplate: loadTemplate,
    press: press,
    current: current,
    state: state
  };
})();

/* 脚本在 body 末尾加载，面板节点此时已存在；停靠/经典两种布局都直接吃这份 DOM。 */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { window.SF.ziro.init(); });
} else {
  window.SF.ziro.init();
}
