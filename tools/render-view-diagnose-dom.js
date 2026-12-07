#!/usr/bin/env node
/* TechWriter 1.28.0「渲染状态无法正常操作」诊断 —— 真实 ui/ 字节的 DOM/CSS 证据采集
 *
 * 背景：2026-12-07 本轮 DSH 沙箱内 Chromium 系进程无法创建命名管道（Mojo 报
 *   FATAL:mojo\public\cpp\platform\platform_channel.cc:187 Check failed: 拒绝访问(0x5)），
 *   WebView2 与 Edge headless 均在启动阶段崩溃，真机 GUI 无法在本沙箱运行（见诊断报告 §1）。
 *   本脚本退化为「真实 ui/index.html + 真实 ui/css/app.css + 真实 dock.js 结构」的可计算证据：
 *   用 jsdom 的 CSS 级联（支持后代/子选择器）算出停靠态下编辑区滚动链每一层的 computed 值。
 *
 * 它回答一个具体问题：
 *   v1.28.0 停靠态下，渲染视图（#workspace.mode-wysiwyg）的内容超出了面板高度时，
 *   有没有任何一个祖先元素是滚动容器（overflow:auto/scroll）？
 *   1.27.0 的停靠实现里 `.dock-host>*{...overflow:auto...}` 是有的；
 *   f4882a0 之后 `.dock-pane-body>*` 把 overflow:auto 丢了、外层 `.dock-pane-body` 是 overflow:hidden。
 *
 * 运行：NODE_PATH=.tools/node_modules node tools/render-view-diagnose-dom.js
 * 输出：JSON 到 .tmp-build/qa/render-dom-diag.json（另打印摘要）
 * 本脚本只读 ui/ 与 docs/，不修改任何产品代码。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const ui = path.join(root, 'ui');
const outPath = path.join(root, '.tmp-build', 'qa', 'render-dom-diag.json');

function read(p) { return fs.readFileSync(p, 'utf8'); }
function sha256(p) { return require('crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

const html = read(path.join(ui, 'index.html'));
const css = read(path.join(ui, 'css', 'app.css'));
const dockJs = read(path.join(ui, 'js', 'dock.js'));

/* 去掉所有 <script>，避免触发 Tauri/网络；样式保留（index.html 用 <link>，下面手工注入 app.css） */
const stripped = html
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '');

function buildDom(bodyClass, withDockHost) {
  const dom = new JSDOM(stripped, { pretendToBeVisual: true, url: 'https://techwriter.invalid/' });
  const { window } = dom;
  const doc = window.document;
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.appendChild(style);
  if (bodyClass) doc.body.className = bodyClass;

  if (withDockHost) {
    /* 与 ui/js/dock.js:246-251 createComponent 完全一致的结构：
       .dock-host.dock-pane.dock-host-editor > .dock-pane-body > #workspace */
    const ws = doc.getElementById('workspace');
    const host = doc.createElement('div');
    host.className = 'dock-host dock-pane dock-host-editor';
    host.setAttribute('data-panel-id', 'editor');
    const body = doc.createElement('div');
    body.className = 'dock-pane-body';
    host.appendChild(body);
    /* #workspace 的原始父节点是 #main；模拟 dock 的「搬一次」 */
    body.appendChild(ws);
    const dockRoot = doc.createElement('div');
    dockRoot.className = 'dock-root';
    dockRoot.appendChild(host);
    doc.body.appendChild(dockRoot);
    /* 编辑器视图按钮所在的 control 面板也放进工具组（dock.js PANELS:63 / GROUPS.tools） */
    const ctrl = doc.getElementById('control-panel');
    if (ctrl) {
      const chost = doc.createElement('div');
      chost.className = 'dock-host dock-pane dock-host-control';
      const cbody = doc.createElement('div');
      cbody.className = 'dock-pane-body';
      chost.appendChild(cbody);
      cbody.appendChild(ctrl);
      dockRoot.appendChild(chost);
    }
  }
  return dom;
}

function chain(dom, label) {
  const { window } = dom;
  const doc = window.document;
  const ids = ['workspace', 'wysiwyg-pane', 'source-pane', 'preview-pane'];
  const items = {};
  ids.forEach((id) => {
    const el = doc.getElementById(id);
    if (!el) return;
    const cs = window.getComputedStyle(el);
    items[id] = {
      className: el.className,
      display: cs.display,
      overflow: cs.overflow,
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      height: cs.height,
      position: cs.position
    };
  });
  const host = doc.querySelector('.dock-host-editor');
  const paneBody = doc.querySelector('.dock-host-editor .dock-pane-body');
  const dockRoot = doc.querySelector('.dock-root');
  const pick = (el, tag) => {
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    return {
      tag,
      className: el.className,
      overflow: cs.overflow,
      overflowY: cs.overflowY,
      position: cs.position,
      height: cs.height
    };
  };
  const scrollbar = doc.getElementById('editor-scrollbar');
  const sbStyle = scrollbar ? window.getComputedStyle(scrollbar) : null;
  return {
    label,
    bodyClass: doc.body.className,
    nodes: items,
    ancestors: [pick(dockRoot, '.dock-root'), pick(host, '.dock-host-editor'), pick(paneBody, '.dock-pane-body')],
    editorScrollbarDisplay: sbStyle ? sbStyle.display : null,
    /* 「谁能滚」：只有 overflow auto/scroll 的祖先能把超出的内容滚出来 */
    scrollContainers: [pick(dockRoot, '.dock-root'), pick(host, '.dock-host-editor'), pick(paneBody, '.dock-pane-body')]
      .concat(Object.keys(items).map((id) => {
        const el = doc.getElementById(id);
        if (!el) return null;
        const cs = window.getComputedStyle(el);
        return { tag: '#' + id, overflow: cs.overflow, overflowY: cs.overflowY };
      }))
      .filter(Boolean)
      .filter((n) => /auto|scroll/.test(String(n.overflow) + ' ' + String(n.overflowY)))
  };
}

function setView(doc, mode) {
  const ws = doc.getElementById('workspace');
  ws.className = 'mode-' + mode;
  doc.body.className = 'dock-mode view-' + mode;
  ['wysiwyg-pane', 'source-pane', 'preview-pane'].forEach((id) => {
    const el = doc.getElementById(id);
    if (!el) return;
    const visible = (id === 'wysiwyg-pane' && mode === 'wysiwyg') ||
      (id === 'source-pane' && (mode === 'source' || mode === 'split')) ||
      (id === 'preview-pane' && mode === 'split');
    el.classList.toggle('hidden', !visible);
  });
}

const result = {
  generatedAt: new Date().toISOString(),
  source: {
    html: sha256(path.join(ui, 'index.html')),
    css: sha256(path.join(ui, 'css', 'app.css')),
    dockJs: sha256(path.join(ui, 'js', 'dock.js')),
    appJs: sha256(path.join(ui, 'js', 'app.js'))
  },
  dockStructureFromDockJs: /dock-host dock-pane/.test(dockJs) && /dock-pane-body/.test(dockJs),
  cases: []
};

['wysiwyg', 'source', 'split'].forEach((mode) => {
  const dock = buildDom('dock-mode', true);
  setView(dock.window.document, mode);
  result.cases.push(chain(dock, 'dock-mode / ' + mode));
  const classic = buildDom('', false);
  setView(classic.window.document, mode);
  classic.window.document.body.className = 'view-' + mode; /* 经典态无 dock-mode */
  result.cases.push(chain(classic, 'classic / ' + mode));
});

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');

/* ---------- 摘要输出 ---------- */
const pad = (s, n) => String(s).padEnd(n);
console.log('== TechWriter 1.28.0 渲染视图滚动链（真实 ui/css/app.css + jsdom 级联）==');
console.log('ui bytes: index.html=' + result.source.html.slice(0, 12) + '… app.css=' + result.source.css.slice(0, 12) +
  '… dock.js=' + result.source.dockJs.slice(0, 12) + '… app.js=' + result.source.appJs.slice(0, 12) + '…');
result.cases.forEach((c) => {
  console.log('\n[' + c.label + ']');
  c.ancestors.filter(Boolean).forEach((n) => {
    console.log('  ' + pad(n.tag, 22) + pad('overflow=' + n.overflow, 20) + 'position=' + n.position);
  });
  Object.keys(c.nodes).forEach((id) => {
    const n = c.nodes[id];
    console.log('  ' + pad('#' + id, 22) + pad('display=' + n.display, 18) + pad('overflow=' + n.overflow, 16) + 'class=' + n.className);
  });
  console.log('  editor-scrollbar display = ' + c.editorScrollbarDisplay);
  console.log('  scroll containers in chain = ' + (c.scrollContainers.length ? JSON.stringify(c.scrollContainers) : 'NONE'));
});
console.log('\nJSON -> ' + path.relative(root, outPath));
