/* TechWriter · ZiroEDA Designer 面板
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

  function toast(msg) {
    try { if (window.SF && SF.toast) SF.toast(msg); } catch (e) { /* ignore */ }
  }

  /* ---------- 舞台三态：空白卡 / 加载中 / iframe ---------- */
  function showEmpty() {
    state.opened = false;
    if (el.empty) el.empty.classList.remove('hidden');
    if (el.loading) el.loading.classList.add('hidden');
    if (el.frame) el.frame.classList.add('hidden');
    if (el.url) el.url.textContent = '未加载';
  }
  function showLoading() {
    if (el.empty) el.empty.classList.add('hidden');
    if (el.loading) el.loading.classList.remove('hidden');
    if (el.frame) el.frame.classList.add('hidden');
  }
  function showFrame() {
    state.opened = true;
    if (el.empty) el.empty.classList.add('hidden');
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
    style.setAttribute('data-techwriter', 'strip-chat');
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
    if (el.url) el.url.textContent = label || url.replace(BASE, '') || '/';
    if (!el.frame) return false;
    showLoading();
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (!state.loading) return;
      state.loading = false;
      showFrame();
      toast('加载较慢，可点右上角 ↗ 在系统浏览器打开');
    }, LOAD_TIMEOUT);
    el.frame.src = url;
    return true;
  }

  function reload() {
    if (!state.url) { toast('先选择要打开的工程'); return; }
    open(state.url, state.label);
  }

  /* ---------- GitHub 工程地址解析 ----------
   * 接受 owner/repo、github.com/owner/repo、https://github.com/owner/repo(.git)、
   * git@github.com:owner/repo.git —— 统一收敛成 owner/repo。 */
  function parseRepo(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    s = s.replace(/^git@github\.com:/i, '');
    s = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
    s = s.replace(/^github\.com\//i, '');
    s = s.replace(/\.git$/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    var m = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
    return m ? m[1] + '/' + m[2] : '';
  }

  function openRepo(raw) {
    var repo = parseRepo(raw);
    if (!repo) { toast('请输入 owner/repo 形式的 GitHub 仓库'); return false; }
    if (el.input) el.input.value = repo;
    return open(BASE + '/gh/' + repo, repo);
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

  function askAi() {
    var agent = window.SF && SF.agent;
    if (!agent || typeof agent.attachEda !== 'function') {
      toast('AI 助手不可用');
      return;
    }
    if (!state.url) {
      toast('先打开一个工程，再交给 AI');
      return;
    }
    agent.attachEda(edaContext());
    if (typeof agent.open === 'function') agent.open();
    if (window.SF.dock && typeof SF.dock.openPanel === 'function') {
      try { SF.dock.openPanel('agent'); } catch (err) { /* 经典布局没有 dock */ }
    }
    toast('已附加 EDA 工程上下文，写下你的问题后发送');
  }

  /* ---------- 交给系统浏览器 ---------- */
  function openExternal() {
    var url = state.url || BASE;
    if (url.indexOf('vendor/') === 0) url = REMOTE;   /* 本地页交给系统浏览器没意义 */
    if (window.SF && SF.api && SF.api.openUrl) {
      SF.api.openUrl(url).catch(function () { toast('无法打开系统浏览器'); });
      return;
    }
    try { window.open(url, '_blank', 'noopener'); } catch (e) { toast('无法打开系统浏览器'); }
  }

  function current() { return state.url || BASE; }

  /* ---------- 初始化（幂等） ---------- */
  function init() {
    el.panel = $('ziro-panel');
    if (!el.panel || el.panel.getAttribute('data-ziro-init') === '1') return;
    el.panel.setAttribute('data-ziro-init', '1');

    el.frame = $('ziro-frame');
    el.empty = $('ziro-empty');
    el.loading = $('ziro-loading');
    el.url = $('ziro-url');
    el.form = $('ziro-repo-form');
    el.input = $('ziro-repo-input');
    el.askAi = $('ziro-ask-ai');

    if (el.form) {
      el.form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        openRepo(el.input && el.input.value);
      });
    }

    el.panel.addEventListener('click', function (ev) {
      var node = ev.target;
      var btn = node && node.closest ? node.closest('[data-ziro]') : null;
      if (!btn || !el.panel.contains(btn)) return;
      var kind = btn.getAttribute('data-ziro');
      if (kind === 'editor') open(BASE, '编辑器');
      else if (kind === 'demo') open(DEMO, '示例工程');
      else if (kind === 'reload') reload();
    });

    if (el.askAi) el.askAi.addEventListener('click', askAi);
    var ext = $('ziro-external');
    if (ext) ext.addEventListener('click', openExternal);

    if (el.frame) {
      el.frame.addEventListener('load', function () {
        if (!state.url) return;              /* about:blank 的首次 load 不算 */
        clearTimeout(timer);
        state.loading = false;
        showFrame();
        stripChat();
      });
    }

    showEmpty();
  }

  return {
    init: init,
    open: open,
    reload: reload,
    openEditor: function () { return open(BASE, '编辑器'); },
    openDemo: function () { return open(DEMO, '示例工程'); },
    openRepo: openRepo,
    parseRepo: parseRepo,
    openExternal: openExternal,
    askAi: askAi,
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
