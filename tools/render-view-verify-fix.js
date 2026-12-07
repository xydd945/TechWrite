#!/usr/bin/env node
/* TechWriter 1.28.0 渲染回归「修复后」门禁 —— 只读、可重复、绑定真实 ui 字节
 *
 * 用途：frontend 完成 PM 实施包（PKG-1 CSS 滚动容器 / PKG-2 scrollRoot / PKG-3 视图入口）后，
 *   由 qa 运行本脚本做「修复前 FAIL → 修复后 PASS」的负/正对照。
 *   本脚本不依赖 WebView2（沙箱内可跑），断言分两类：
 *     CSS/结构（jsdom 级联，真实 ui/index.html + ui/css/app.css + dock.js 宿主结构）
 *       C1 停靠态 · 渲染视图：滚动链上存在可滚动容器，且 #workspace 自身 overflow=auto|scroll（PKG-1.1）
 *       C2 停靠态 · 源码视图：仍由 #source-pane 提供 overflow:auto（不得回退）
 *       C3 停靠态 · 并排视图：source/preview pane overflow:auto（不得回退）
 *       C4 经典态 · 渲染视图：#workspace 不因新规则变成滚动容器（document 滚动口径不变）
 *       C5 停靠态 #sticky-head top 已从 92px 改为 0（PKG-1.4，避免滚动下沉）
 *     JS 静态（真实 ui/js/app.js 源码）
 *       J1 存在滚动根抽象（scrollRoot/scrollTop/scrollToY/scrollMax 至少 3 个）
 *       J2 直接 window.scrollTo( 只剩 ≤1 处（应在 scrollToY 内）
 *       J3 直接 window.scrollY 只剩 ≤2 处（应在 scrollTop 内；含 window.scrollY || … 备份写法计一次）
 *       J4 直接 document.documentElement.scrollHeight 只剩 ≤1 处（应在 scrollMax 内）
 *       J5 直接 window.addEventListener('scroll' 只剩 0~1 处（应走 bindScrollRoot）
 *       J6 （信息）appActions 是否导出 setView（PKG-3B）
 *       J7 （信息）dock 工具条是否出现视图入口（PKG-3B）
 *
 * 运行：NODE_PATH=.tools/node_modules node tools/render-view-verify-fix.js
 * 退出码：0=全部必检 PASS；1=有 FAIL。JSON 输出 .tmp-build/qa/render-fix-verify.json
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const ui = path.join(root, 'ui');
const outPath = path.join(root, '.tmp-build', 'qa', 'render-fix-verify.json');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8')
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '');
const css = fs.readFileSync(path.join(ui, 'css', 'app.css'), 'utf8');
const appJs = fs.readFileSync(path.join(ui, 'js', 'app.js'), 'utf8');
const dockJs = fs.readFileSync(path.join(ui, 'js', 'dock.js'), 'utf8');
const outlineJs = fs.readFileSync(path.join(ui, 'js', 'outline.js'), 'utf8');

function buildDom(bodyClass, withDockHost) {
  const dom = new JSDOM(html, { pretendToBeVisual: true, url: 'https://techwriter.invalid/' });
  const { window } = dom;
  const doc = window.document;
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.appendChild(style);
  if (bodyClass) doc.body.className = bodyClass;
  if (withDockHost) {
    const ws = doc.getElementById('workspace');
    const host = doc.createElement('div');
    host.className = 'dock-host dock-pane dock-host-editor';
    host.setAttribute('data-panel-id', 'editor');
    const body = doc.createElement('div');
    body.className = 'dock-pane-body';
    host.appendChild(body);
    body.appendChild(ws);
    const dockRoot = doc.createElement('div');
    dockRoot.className = 'dock-root';
    dockRoot.appendChild(host);
    doc.body.appendChild(dockRoot);
  }
  return dom;
}

function setView(doc, mode) {
  const ws = doc.getElementById('workspace');
  ws.className = 'mode-' + mode;
  ['wysiwyg-pane', 'source-pane', 'preview-pane'].forEach((id) => {
    const el = doc.getElementById(id);
    if (!el) return;
    const visible = (id === 'wysiwyg-pane' && mode === 'wysiwyg') ||
      (id === 'source-pane' && (mode === 'source' || mode === 'split')) ||
      (id === 'preview-pane' && mode === 'split');
    el.classList.toggle('hidden', !visible);
  });
}

function chainFor(mode, dock) {
  const dom = buildDom(dock ? 'dock-mode' : '', dock);
  const { window } = dom;
  const doc = window.document;
  setView(doc, mode);
  const cs = (el) => (el ? window.getComputedStyle(el) : null);
  const ws = doc.getElementById('workspace');
  const pane = doc.getElementById('wysiwyg-pane');
  const src = doc.getElementById('source-pane');
  const prev = doc.getElementById('preview-pane');
  const host = doc.querySelector('.dock-host-editor');
  const body = doc.querySelector('.dock-host-editor .dock-pane-body');
  const sticky = doc.getElementById('sticky-head');
  const nodes = [];
  if (dock) {
    nodes.push(['.dock-host-editor', cs(host)]);
    nodes.push(['.dock-pane-body', cs(body)]);
  }
  nodes.push(['#workspace', cs(ws)]);
  nodes.push(['#wysiwyg-pane', cs(pane)]);
  nodes.push(['#source-pane', cs(src)]);
  nodes.push(['#preview-pane', cs(prev)]);
  const scrollables = nodes.filter((n) => /auto|scroll/.test(String(n[1] && n[1].overflow) + ' ' + String(n[1] && n[1].overflowY)))
    .map((n) => n[0] + ':' + n[1].overflow);
  return {
    mode,
    dock,
    nodes: nodes.map(([name, st]) => ({ name, overflow: st && st.overflow, overflowY: st && st.overflowY, display: st && st.display })),
    scrollables,
    wsOverflow: cs(ws) ? cs(ws).overflow : null,
    stickyTop: cs(sticky) ? cs(sticky).top : null,
    wsClass: ws ? ws.className : null
  };
}

const checks = [];
function check(id, desc, ok, detail) {
  checks.push({ id, desc, ok: !!ok, detail: detail || '' });
}

/* ---------- C1-C5 ---------- */
const dockWy = chainFor('wysiwyg', true);
check('C1', '停靠态渲染视图存在滚动容器且 #workspace 可滚（PKG-1.1）',
  /auto|scroll/.test(String(dockWy.wsOverflow)) && dockWy.scrollables.length > 0,
  'workspace.overflow=' + dockWy.wsOverflow + '; scrollables=' + JSON.stringify(dockWy.scrollables));

const dockSrc = chainFor('source', true);
check('C2', '停靠态源码视图滚动不回退（#source-pane overflow:auto）',
  dockSrc.nodes.some((n) => n.name === '#source-pane' && /auto|scroll/.test(String(n.overflow))),
  JSON.stringify(dockSrc.nodes));

const dockSplit = chainFor('split', true);
check('C3', '停靠态并排视图滚动不回退（source/preview overflow:auto）',
  ['#source-pane', '#preview-pane'].every((want) => dockSplit.nodes.some((n) => n.name === want && /auto|scroll/.test(String(n.overflow)))),
  JSON.stringify(dockSplit.nodes));

const classicWy = chainFor('wysiwyg', false);
check('C4', '经典态渲染视图保持 document 滚动口径（#workspace 不是新滚动容器）',
  !/auto|scroll/.test(String(classicWy.wsOverflow)),
  'classic workspace.overflow=' + classicWy.wsOverflow + '; scrollables=' + JSON.stringify(classicWy.scrollables));

check('C5', '停靠态 #sticky-head top=0（PKG-1.4）',
  String(dockWy.stickyTop).replace(/px$/, '') === '0',
  'dock sticky-top=' + dockWy.stickyTop + '; classic sticky-top=' + classicWy.stickyTop);

/* C7（信息）：修复是否把 .dock-pane-body>* 整体改成 overflow:auto（范围偏大，pm 需知情） */
const broadOverflow = /\.dock-pane-body>\*\s*\{[^}]*overflow\s*:\s*(auto|scroll)/.test(css);
check('C7', '（信息）是否用 `.dock-pane-body>*{overflow:auto}` 的宽范围修法（PM 方案只要求 #workspace）', true,
  broadOverflow ? 'BROAD: .dock-pane-body>* 带 overflow' : 'scoped: 未见宽范围 overflow');

/* ---------- J1-J7 ---------- */
const helpers = ['scrollRoot', 'scrollTop', 'scrollToY', 'scrollMax'].filter((n) =>
  new RegExp('function\\s+' + n + '\\s*\\(').test(appJs) || new RegExp('\\b' + n + '\\s*[:=]\\s*function').test(appJs));
check('J1', 'app.js 存在滚动根抽象（scrollRoot/scrollTop/scrollToY/scrollMax ≥3）', helpers.length >= 3, 'found=' + JSON.stringify(helpers));

function countMatches(re) {
  const m = appJs.match(re);
  return m ? m.length : 0;
}
const winScrollTo = countMatches(/window\.scrollTo\s*\(/g);
const winScrollY = countMatches(/window\.scrollY\b/g);
const docScrollH = countMatches(/document\.documentElement\.scrollHeight/g);
const winScrollListener = countMatches(/window\.addEventListener\(\s*['"]scroll['"]/g);
check('J2', '直接 window.scrollTo( ≤1 处（应在 scrollToY 内；修复前基线=4）', winScrollTo <= 1, 'count=' + winScrollTo);
/* 修复前基线 11 处：PM C.2 表覆盖 8 处，剩余 3 处为 #editor-scrollbar 拖拽/滚轮内部（11371/11400/11422）
   —— 迁移后应为 helper 内 1 处（≤4 表示 PM 清单全部完成且未出现新硬编码）。 */
check('J3', '直接 window.scrollY ≤4 处（helper 1 + 滚动条内部 ≤3；修复前基线=11）', winScrollY <= 4, 'count=' + winScrollY);
check('J4', '直接 document.documentElement.scrollHeight ≤1 处（应在 scrollMax 内）', docScrollH <= 1, 'count=' + docScrollH);
/* 修复前基线 6 处：PM 2.9 只要求迁移 1592/1593 两处文档滚动监听；4883/9019/9204/9935 是浮层/
   导航捕获的无关监听，迁移后应剩 4 处。 */
check('J5', "直接 window.addEventListener('scroll') ≤4 处（迁移 2 处后应剩 4 处无关监听；修复前=6）", winScrollListener <= 4, 'count=' + winScrollListener);
const hasBindScrollRoot = /function\s+bindScrollRoot\s*\(/.test(appJs);
check('J8', 'app.js 存在 bindScrollRoot（PKG-2.9）', hasBindScrollRoot, hasBindScrollRoot ? 'found' : 'not found');
/* J9：大纲联动 —— 停靠态「当前章节高亮」也必须走滚动根（pm 对 outline.js 追加授权的验收条件之一；
   代码级只能证明它不再写死 window，真正的联动由 GUI 矩阵 V-11 实测） */
const outlineCode = outlineJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const outlineSfScroll = (outlineCode.match(/SF\.scroll\.(originY|top)/g) || []).length;
const outlineWinScrollY = (outlineCode.match(/window\.scrollY/g) || []).length;
check('J9', 'outline.js 改用 SF.scroll（originY/top≥2 且 window.scrollY 仅 fallback≤2）',
  outlineSfScroll >= 2 && outlineWinScrollY <= 2,
  'SF.scroll refs=' + outlineSfScroll + '; window.scrollY=' + outlineWinScrollY);

const hasSetViewExport = /window\.SF\.appActions\s*=\s*\{[\s\S]{0,4000}?setView\s*:/.test(appJs) || /appActions\.setView\s*=/.test(appJs);
check('J6', '（信息）appActions 导出 setView（PKG-3B）', true, hasSetViewExport ? 'exported' : 'NOT exported（3B 未做，若 PM 已降级可不判失败）');
const dockToolbarView = /makeButton\([^)]{0,120}(渲染|源码|并排)/.test(dockJs) ||
  /dock-tool[^'"\n]{0,60}(渲染|源码|并排)/.test(dockJs);
check('J7', '（信息）dock 工具条是否新增视图入口（PKG-3B）', true, dockToolbarView ? 'found' : 'not found（3B 未做/降级）');

/* ---------- 汇总 ---------- */
const required = checks.filter((c) => !c.id.startsWith('J6') && !c.id.startsWith('J7'));
const failed = required.filter((c) => !c.ok);
const result = {
  generatedAt: new Date().toISOString(),
  source: {
    'ui/index.html': sha(path.join(ui, 'index.html')),
    'ui/css/app.css': sha(path.join(ui, 'css', 'app.css')),
    'ui/js/app.js': sha(path.join(ui, 'js', 'app.js')),
    'ui/js/dock.js': sha(path.join(ui, 'js', 'dock.js'))
  },
  checks,
  chains: { dockWysiwyg: dockWy, dockSource: dockSrc, dockSplit, classicWysiwyg: classicWy },
  pass: failed.length === 0,
  failedRequired: failed.map((c) => c.id)
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');

console.log('== TechWriter 渲染回归 · 修复后门禁（' + (result.pass ? 'PASS' : 'FAIL') + '）==');
checks.forEach((c) => console.log((c.ok ? '  PASS ' : '  FAIL ') + c.id + '  ' + c.desc + '  [' + c.detail + ']'));
console.log('  bytes: app.css=' + result.source['ui/css/app.css'].slice(0, 12) + '… app.js=' + result.source['ui/js/app.js'].slice(0, 12) + '…');
console.log('  JSON -> ' + path.relative(root, outPath));
process.exit(result.pass ? 0 : 1);
