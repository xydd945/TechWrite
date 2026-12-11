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
  var BASE = 'https://designer.ziroeda.com';
  var DEMO = BASE + '/demo/ecc83';
  var LOAD_TIMEOUT = 20000;        /* 跨域 iframe 读不到内容，超时后先放行再提示 */

  var $ = function (id) { return document.getElementById(id); };
  var el = {};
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

  /* ---------- 交给系统浏览器 ---------- */
  function openExternal() {
    var url = state.url || BASE;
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

    var ext = $('ziro-external');
    if (ext) ext.addEventListener('click', openExternal);

    if (el.frame) {
      el.frame.addEventListener('load', function () {
        if (!state.url) return;              /* about:blank 的首次 load 不算 */
        clearTimeout(timer);
        state.loading = false;
        showFrame();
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
