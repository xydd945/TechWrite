#!/usr/bin/env node
/* TechWriter 1.28.0「渲染状态无法正常操作」诊断 —— 真实 ui（完整 app.js + dock.js）的 jsdom 动态证据
 *
 * 背景：本轮 DSH 沙箱内 Chromium 系进程无法创建命名管道（Mojo FATAL 拒绝访问），
 *   WebView2/Edge 均启动即崩溃，真机 GUI 不可用（见诊断报告 §1）；本脚本用 jsdom 跑真实
 *   ui/index.html + 全部脚本（假 Tauri 后端），动态验证「不依赖布局/命中的」行为：
 *     A. 渲染/源码/并排 三按钮点击 → body class、#workspace class、pane 显隐、active 状态；
 *     E. 停靠态下控制面板是否在 tools 组、默认激活 tab 是哪个、视图按钮是否在 DOM 中且未被 hidden；
 *     F. 启动/切视图/进出停靠期间未捕获异常（jsdomError / window.onerror / console.error）。
 *   布局滚动/命中（wheel、click 坐标、右键、链接跳转）需真实渲染引擎，本脚本不伪造结论。
 *
 * 运行：NODE_PATH=.tools/node_modules node tools/render-view-diagnose-app.js
 * 输出：.tmp-build/qa/render-app-diag.json（另打印摘要）；只读 ui/，不修改产品代码。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const uiDir = path.join(root, 'ui');
const indexHtml = fs.readFileSync(path.join(uiDir, 'index.html'), 'utf8');
const outPath = path.join(root, '.tmp-build', 'qa', 'render-app-diag.json');
const WORKSPACE = 'C:/fake/ws';
const DOC = [
  '# 综合验收文档',
  '',
  '段落里包含 **粗体**、`行内代码` 和 [链接](https://example.com)。',
  '',
  '## 第二节',
  '',
  '| 项目 | 值 |',
  '| --- | --- |',
  '| VDD | 1.8 |',
  '',
  '![图](pic.png)',
  ''
].join('\n');

const TREE = [{ name: 'guide.md', path: WORKSPACE + '/guide.md', isDir: false, size: 256, mtime: 1700000000 }];

function fakeCtx() {
  const noop = function () {};
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'measureText') return function () { return { width: 8 }; };
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
        return function () { return { addColorStop: noop }; };
      }
      if (prop === 'getImageData' || prop === 'createImageData') {
        return function () { return { data: new Uint8ClampedArray(4), width: 1, height: 1 }; };
      }
      if (prop === 'canvas') return null;
      return noop;
    },
    set() { return true; }
  });
}

class LocalLoader extends ResourceLoader {
  fetch(url) {
    try {
      const parsed = new URL(url);
      if (parsed.host === 'localhost') {
        const file = path.join(uiDir, decodeURIComponent(parsed.pathname));
        if (fs.existsSync(file)) return Promise.resolve(fs.readFileSync(file));
      }
    } catch (err) { /* ignore */ }
    return Promise.resolve(Buffer.from(''));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { generatedAt: new Date().toISOString(), errors: [], steps: {} };

function boot(dock) {
  const state = { errors: [], cmds: [] };
  function fakeInvoke(cmd, args) {
    state.cmds.push(cmd);
    switch (cmd) {
      case 'set_workspace': return Promise.resolve(args && args.path);
      case 'workspace_root': return Promise.resolve(WORKSPACE);
      case 'list_dir': return Promise.resolve(TREE);
      case 'read_doc': return Promise.resolve(DOC);
      case 'app_version': return Promise.resolve('1.28.0');
      case 'profile_get': return Promise.resolve({});
      case 'ssh_profile_list': case 'refs_list': case 'refs_libraries': return Promise.resolve([]);
      case 'git_repo_info': return Promise.resolve({ isRepo: false });
      default: return Promise.resolve(null);
    }
  }
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => state.errors.push('jsdomError: ' + String((err && err.message) || err)));
  virtualConsole.on('error', (...args) => state.errors.push('console.error: ' + args.map(String).join(' ')));
  const dom = new JSDOM(indexHtml, {
    url: 'http://localhost/index.html',
    runScripts: 'dangerously',
    resources: new LocalLoader(),
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.__TAURI__ = {
        core: { invoke: fakeInvoke },
        event: { listen: () => Promise.resolve(() => {}) },
        convertFileSrc: (p) => p,
        dialog: { open: () => Promise.resolve(null), save: () => Promise.resolve(null) }
      };
      window.HTMLCanvasElement.prototype.getContext = function () { return fakeCtx(); };
      window.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve('') });
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      window.Element.prototype.scrollIntoView = function () {};
      window.addEventListener('error', (e) => state.errors.push('window.onerror: ' + e.message));
      try {
        window.localStorage.setItem('sf-desk-dock-enabled', dock ? '1' : '0');
        window.localStorage.removeItem('sf-desk-dock-layout');
      } catch (err) { /* ignore */ }
    }
  });
  return { dom, window: dom.window, errors: state.errors, cmds: state.cmds };
}

function clickIn(win, selector, text) {
  const list = Array.prototype.slice.call(win.document.querySelectorAll(selector));
  const hit = list.filter((n) => !text || (n.textContent || '').indexOf(text) >= 0)[0];
  if (!hit) return false;
  ['pointerdown', 'pointerup', 'click'].forEach((type) => {
    let ev;
    try {
      ev = type === 'click' ? new win.MouseEvent(type, { bubbles: true })
        : new win.PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true });
    } catch (err) { ev = new win.MouseEvent(type, { bubbles: true }); }
    hit.dispatchEvent(ev);
  });
  return true;
}

function viewState(win) {
  const doc = win.document;
  const ws = doc.getElementById('workspace');
  const pane = (id) => {
    const el = doc.getElementById(id);
    if (!el) return null;
    const cs = win.getComputedStyle(el);
    return { hiddenClass: el.classList.contains('hidden'), display: cs.display, overflow: cs.overflow };
  };
  const buttons = Array.prototype.slice.call(doc.querySelectorAll('.view-switch button')).map((b) => ({
    view: b.getAttribute('data-view'),
    active: b.classList.contains('active'),
    ariaSelected: b.getAttribute('aria-selected'),
    display: win.getComputedStyle(b).display
  }));
  const foot = doc.getElementById('foot-left');
  return {
    bodyClass: doc.body.className,
    workspaceClass: ws ? ws.className : null,
    workspaceDisplay: ws ? win.getComputedStyle(ws).display : null,
    workspaceOverflow: ws ? win.getComputedStyle(ws).overflow : null,
    panes: { wysiwyg: pane('wysiwyg-pane'), source: pane('source-pane'), preview: pane('preview-pane') },
    buttons,
    activeViewLabel: foot ? foot.textContent : null,
    sourceValueLen: (doc.getElementById('source') || {}).value ? doc.getElementById('source').value.length : 0,
    docTextLen: (doc.getElementById('doc') || {}).textContent ? doc.getElementById('doc').textContent.trim().length : 0
  };
}

function dockState(win) {
  const doc = win.document;
  const dock = win.SF && win.SF.dock;
  let active = false;
  try { active = !!(dock && dock.isActive && dock.isActive()); } catch (e) { active = 'ERR:' + e.message; }
  const tabs = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-tab')).map((t) => ({
    text: (t.textContent || '').trim(),
    active: t.classList.contains('dv-active-tab'),
    panelId: t.getAttribute('data-tab-panel-id') || ''
  }));
  const ctrl = doc.getElementById('control-panel');
  const ctrlHost = doc.querySelector('.dock-host[data-panel-id="control"]');
  const viewBtns = doc.querySelectorAll('.view-switch button');
  return {
    dockActive: active,
    bodyDockMode: doc.body.classList.contains('dock-mode'),
    tabCount: tabs.length,
    tabs,
    controlPanel: ctrl ? {
      parentPanelId: ctrl.closest('.dock-host') ? ctrl.closest('.dock-host').getAttribute('data-panel-id') : null,
      inDockHost: !!ctrlHost,
      display: win.getComputedStyle(ctrl).display,
      hiddenClass: ctrl.classList.contains('hidden'),
      viewSwitchCount: viewBtns.length
    } : null
  };
}

(async function main() {
  const dock = boot(true);
  const win = dock.window;
  const waitFor = async (fn, ms) => {
    const end = Date.now() + (ms || 8000);
    while (Date.now() < end) {
      try { if (fn()) return true; } catch (e) { /* ignore */ }
      await sleep(100);
    }
    return false;
  };
  await waitFor(() => win.SF && win.SF.dock && win.SF.dock.isActive && win.SF.dock.isActive(), 12000);
  await sleep(600);
  result.steps.dockBoot = dockState(win);

  /* 打开 fixture 文档（走真实文件树委托点击） */
  result.steps.openDoc = { clicked: clickIn(win, '.tree-row.file', 'guide.md') };
  await waitFor(() => (win.document.getElementById('doc') || {}).textContent.trim().length > 10, 8000);
  await sleep(400);
  result.steps.openDoc.after = viewState(win);
  result.steps.openDoc.docPath = (win.document.getElementById('doc-path') || {}).textContent || null;

  /* A：停靠态下逐个点击 渲染/源码/并排 */
  result.steps.dockViewSwitches = [];
  ['wysiwyg', 'source', 'split', 'wysiwyg'].forEach((mode) => {
    const ok = clickIn(win, '.view-switch button[data-view="' + mode + '"]');
    result.steps.dockViewSwitches.push({ clicked: mode, ok, state: viewState(win) });
  });
  await sleep(500);
  result.steps.dockAfterSwitches = viewState(win);
  result.steps.dockStateAfter = dockState(win);
  result.errors = result.errors.concat(dock.errors);

  /* D：退出停靠 → 经典布局，再点一遍视图按钮 */
  const exitOk = clickIn(win, '#dock-toggle');
  await sleep(1200);
  result.steps.classicExit = { clicked: exitOk, dockState: dockState(win) };
  result.steps.classicViewSwitches = [];
  ['source', 'split', 'wysiwyg'].forEach((mode) => {
    const ok = clickIn(win, '.view-switch button[data-view="' + mode + '"]');
    result.steps.classicViewSwitches.push({ clicked: mode, ok, state: viewState(win) });
  });
  await sleep(500);
  result.steps.classicAfter = viewState(win);
  result.steps.classicControlPanel = (function () {
    const ctrl = win.document.getElementById('control-panel');
    return ctrl ? {
      parentId: ctrl.parentNode ? ctrl.parentNode.id : null,
      display: win.getComputedStyle(ctrl).display,
      hiddenClass: ctrl.classList.contains('hidden')
    } : null;
  })();
  result.errors = result.errors.concat(dock.errors);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');

  /* 摘要 */
  const S = (s) => JSON.stringify(s);
  console.log('== 1.28.0 渲染视图 jsdom 动态诊断（真实 ui 全脚本 + 假 Tauri）==');
  console.log('dock boot: active=' + result.steps.dockBoot.dockActive + ' tabs=' + result.steps.dockBoot.tabCount +
    ' control.parent=' + S(result.steps.dockBoot.controlPanel && result.steps.dockBoot.controlPanel.parentPanelId) +
    ' control.display=' + S(result.steps.dockBoot.controlPanel && result.steps.dockBoot.controlPanel.display) +
    ' viewSwitch=' + S(result.steps.dockBoot.controlPanel && result.steps.dockBoot.controlPanel.viewSwitchCount));
  console.log('active dock tab(s): ' + S(result.steps.dockBoot.tabs.filter((t) => t.active).map((t) => t.text + '#' + t.panelId)));
  console.log('openDoc: clicked=' + result.steps.openDoc.clicked + ' docTextLen=' + result.steps.openDoc.after.docTextLen +
    ' docPath=' + S(result.steps.openDoc.docPath));
  /* 注意：jsdom 的 CSS 级联不遵守 !important 对 ID 选择器的优先级（.hidden{display:none!important}
     会被 #workspace.mode-source .pane{display:flex} 覆盖），所以 pane 结论以 hidden class 为准。 */
  const paneHidden = (st) => S({
    wysiwyg: st.panes.wysiwyg && st.panes.wysiwyg.hiddenClass,
    source: st.panes.source && st.panes.source.hiddenClass,
    preview: st.panes.preview && st.panes.preview.hiddenClass
  });
  result.steps.dockViewSwitches.forEach((s) => {
    console.log('  [dock] click ' + s.clicked + ' -> ok=' + s.ok + ' body=' + s.state.bodyClass +
      ' ws=' + s.state.workspaceClass + ' panes.hidden=' + paneHidden(s.state) +
      ' activeBtn=' + S(s.state.buttons.filter((b) => b.active).map((b) => b.view)) +
      ' label=' + S(s.state.activeViewLabel));
  });
  console.log('exit dock: clicked=' + result.steps.classicExit.clicked + ' dockActive=' + S(result.steps.classicExit.dockState.dockActive) +
    ' dockMode=' + S(result.steps.classicExit.dockState.bodyDockMode));
  result.steps.classicViewSwitches.forEach((s) => {
    console.log('  [classic] click ' + s.clicked + ' -> ok=' + s.ok + ' body=' + s.state.bodyClass +
      ' ws=' + s.state.workspaceClass + ' activeBtn=' + S(s.state.buttons.filter((b) => b.active).map((b) => b.view)));
  });
  console.log('classic control-panel.parent=' + S(result.steps.classicControlPanel && result.steps.classicControlPanel.parentId) +
    ' display=' + S(result.steps.classicControlPanel && result.steps.classicControlPanel.display));
  console.log('captured errors (' + result.errors.length + '): ' + S(result.errors.slice(0, 10)));
  console.log('JSON -> ' + path.relative(root, outPath));
  process.exit(0);
})().catch((err) => {
  console.error('FATAL', err && err.stack || err);
  process.exit(1);
});
