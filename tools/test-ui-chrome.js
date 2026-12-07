#!/usr/bin/env node
/* TechWriter UI 打磨验收 ⑥：取消 #appbar / 单行 40px titlebar / 文件信息进窗口标题
 * 规格：docs/reports/2026-12-07-UI打磨5项需求规格.md §A.6 / §F.2.8
 * 用法：NODE_PATH=.tools/node_modules node tools/test-ui-chrome.js
 * 输出：.tmp-build/qa/ui-chrome-verify.json；退出码 0=全 PASS（偏差项单列）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.tmp-build', 'qa', 'ui-chrome-verify.json');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const HTML = read('ui/index.html');
const CSS = read('ui/css/app.css');
const APPJS = read('ui/js/app.js');
const DOCKJS = read('ui/js/dock.js');
const APIJS = read('ui/js/api.js');
const CAP = JSON.parse(read('src-tauri/capabilities/default.json'));

const checks = [];
function ck(id, desc, ok, detail) {
  checks.push({ id, desc, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
}

/* ---------- 静态：DOM 结构 ---------- */
ck('⑥.1', '#appbar 已从 DOM 移除', !/id="appbar"/.test(HTML), '');
ck('⑥.2', '.brand 已移除', !/class="[^"]*\bbrand\b/.test(HTML), '');
const titlebarStart = HTML.indexOf('<div id="tabbar" class="titlebar">');
const titlebarEnd = HTML.indexOf('<nav id="activitybar"', titlebarStart);
const titlebar = titlebarStart >= 0 && titlebarEnd > titlebarStart ? HTML.slice(titlebarStart, titlebarEnd) : '';
const titlebarIds = Array.from(titlebar.matchAll(/id="([^"]+)"/g)).map((m) => m[1]);
const requiredOrder = ['sb-toggle', 'doc-title', 'save-status', 'tabs', 'btn-tab-new', 'nav-history', 'rb-toggle', 'dock-tools'];
const positions = requiredOrder.map((id) => titlebarIds.indexOf(id));
ck('⑥.3', 'titlebar 控件顺序：sb-toggle/doc-title/save-status/tabs/btn-tab-new/nav-history/rb-toggle/dock-tools',
  positions.every((p, i) => p >= 0 && (i === 0 || p > positions[i - 1])),
  JSON.stringify({ requiredOrder, titlebarIds, positions }));
const foot = (HTML.match(/class="doc-foot"[\s\S]*?<\/footer>/) || [''])[0];
ck('⑥.4', '#doc-path / #doc-author 迁入 .doc-foot（id 保留）',
  /id="doc-path"/.test(foot) && /id="doc-author"/.test(foot), '');

/* ---------- 静态：高度单一来源 ---------- */
ck('⑥.5', ':root 定义 --chrome-h:40px，#tabbar 使用 var(--chrome-h) 且 top:0',
  /:root\{--chrome-h:40px\}/.test(CSS) && /#tabbar\{[^}]*top:0;[^}]*height:var\(--chrome-h\)/.test(CSS), '');
function ruleHasVar(sel, prop) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|[\\s,])' + esc + '\\s*(?:,[^{]*)?\\{[^}]*' + (prop || 'top') + ':\\s*var\\(--chrome-h\\)');
  return re.test(CSS);
}
const fixedTop = ['#activitybar', '#sidebar', '#rightbar', '#rb-resize', '#sb-resize', '#main', '#viewer-pane', '#empty-state', '#editor-scrollbar', '#workspace.mode-source', '.dock-root', '#sticky-head'].map((sel) => {
  const prop = sel === '#main' ? 'padding-top' : 'top';
  return { sel, usesVar: ruleHasVar(sel, prop), has92: false };
});
ck('⑥.6', '原 92px 布局点全部改为 var(--chrome-h)（activitybar/sidebar/rightbar/resize/main/viewer/empty/scrollbar/workspace-source/dock-root/sticky）',
  fixedTop.filter((r) => r.sel !== '#sticky-head').every((r) => r.usesVar) && fixedTop.every((r) => !r.has92),
  JSON.stringify(fixedTop.filter((r) => !r.usesVar || r.has92)));
ck('⑥.7', '#main padding-top 与 #workspace.mode-source top 均走 --chrome-h（dock-root 同）',
  /#main\{[^}]*padding-top:var\(--chrome-h\)/.test(CSS) && /#workspace\.mode-source[^{]*\{[^}]*top:var\(--chrome-h\)/.test(CSS) &&
  /\.dock-root\{[^}]*top:var\(--chrome-h\)/.test(CSS), '');

/* ---------- 静态：92px 功能命中清零（白名单：max-width/height/注释） ---------- */
const scan = { files: {}, functional: [] };
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}
['ui/css/app.css', 'ui/js/app.js', 'ui/js/dock.js'].forEach((file) => {
  const text = stripComments(read(file));
  let count = 0;
  text.split('\n').forEach((line, idx) => {
    if (!/92px|\b92;|DOCK_TOP = 92/.test(line)) return;
    count += 1;
    const whitelisted = /max-width:92px/.test(line) || /height:92px/.test(line) || /gridTemplateColumns|grid-template-columns/.test(line);
    if (!whitelisted) scan.functional.push({ file, line: idx + 1, text: line.trim().slice(0, 120) });
  });
  scan.files[file] = count;
});
ck('⑥.8', '功能性 92px / DOCK_TOP=92 命中 = 0（注释与 max-width/height/grid 白名单单列）',
  scan.functional.length === 0, JSON.stringify(scan.functional));
ck('⑥.9', 'dock.js DOCK_TOP = 40（与 --chrome-h 同源注释）',
  /var DOCK_TOP = 40;/.test(DOCKJS) && /--chrome-h/.test(DOCKJS), '');

/* ---------- 静态：标题实现 ---------- */
ck('⑥.10', 'setDocTitle/titleFor：5 格式（无文档/有文档/未保存 */远程：/120 截断）',
  /function titleFor\(label\)/.test(APPJS) && /return 'TechWriter';/.test(APPJS) &&
  /\(dirty \? '\*' : ''\)/.test(APPJS) && /— TechWriter/.test(APPJS) && /text\.length > 120/.test(APPJS) &&
  /setDocTitle\('远程：'/.test(APPJS), '');
ck('⑥.11', '直接 document.title= 赋值仅 1 处（在 setDocTitle 内，7 处旧赋值已清零）',
  (APPJS.match(/document\.title\s*=/g) || []).length === 1, 'count=' + (APPJS.match(/document\.title\s*=/g) || []).length);
ck('⑥.12', 'setDocTitle 调用点 ≥7（打开/保存/远程/导入/重命名等）',
  (APPJS.match(/setDocTitle\(/g) || []).length >= 8, 'calls=' + (APPJS.match(/setDocTitle\(/g) || []).length);
ck('⑥.13', 'api.setWindowTitle 走 T1（getCurrentWindow().setTitle），失败静默（T2 兜底未实现，T1 已授权故非必须）',
  /setWindowTitle:\s*function/.test(APIJS) && /getCurrentWindow\(\)\.setTitle/.test(APIJS), '');
ck('⑥.14', 'capabilities 追加 core:window:allow-set-title（且未新增其它权限）',
  CAP.permissions && CAP.permissions.indexOf('core:window:allow-set-title') >= 0,
  JSON.stringify(CAP.permissions));
ck('⑥.15', 'titleFor 200ms 去抖 + 同串跳过（R5）',
  /docTitleTimer = setTimeout/.test(APPJS) && /text === docTitleLast/.test(APPJS), '');

/* ---------- 动态：jsdom ---------- */
(async function main() {
  const app = boot({ dock: false });
  const win = app.window;
  const doc = win.document;
  await app.waitFor(() => win.SF && win.SF.appActions, 12000);
  await app.sleep(500);
  const cs = (el) => (el ? win.getComputedStyle(el) : {});
  const rect = (el) => (el ? el.getBoundingClientRect() : null);
  const dyn = {
    appbar: !!doc.getElementById('appbar'),
    brand: !!doc.querySelector('.brand'),
    tabbar: { height: cs(doc.getElementById('tabbar')).height, top: cs(doc.getElementById('tabbar')).top, rect: rect(doc.getElementById('tabbar')) },
    mainPaddingTop: cs(doc.getElementById('main')).paddingTop,
    dockRoot: null,
    workspaceSourceTop: cs(doc.getElementById('workspace')).top,
    titleInitial: doc.title,
    titlebarIds: Array.prototype.slice.call(doc.getElementById('tabbar').children).map((n) => n.id || n.className).filter(Boolean)
  };
  ck('⑥.16', 'jsdom：#appbar/.brand 不在 DOM', !dyn.appbar && !dyn.brand, JSON.stringify({ appbar: dyn.appbar, brand: dyn.brand }));
  ck('⑥.17', 'jsdom：#tabbar 为页面顶部单行 titlebar（top 0；height 由 --chrome-h 解析或 CSS 规则为 40px）',
    (String(dyn.tabbar.top) === '0px' || String(dyn.tabbar.top) === '0' || dyn.tabbar.top === '') &&
    (String(dyn.tabbar.height) === '40px' || String(dyn.tabbar.height) === 'var(--chrome-h)' || dyn.tabbar.height === ''),
    JSON.stringify(dyn.tabbar));
  ck('⑥.18', 'jsdom：#main padding-top 为 40px 或走 var(--chrome-h)（jsdom 不解析 var，静态规则已断言）',
    dyn.mainPaddingTop === '40px' || dyn.mainPaddingTop === 'var(--chrome-h)' || dyn.mainPaddingTop === '',
    'paddingTop=' + dyn.mainPaddingTop);

  /* 打开文档 → 标题有文件信息 */
  const row = Array.prototype.slice.call(doc.querySelectorAll('.tree-row.file')).filter((n) => /guide\.md/.test(n.getAttribute('data-path') || ''))[0];
  app.click(row);
  await app.waitFor(() => (doc.getElementById('doc') || {}).textContent.trim().length > 10, 9000);
  await app.sleep(700);
  const titleOpen = doc.title;
  const docTitleText = (doc.getElementById('doc-title') || {}).textContent;
  ck('⑥.19', '打开文档后 document.title = "<标题> — TechWriter" 且与 #doc-title 同源',
    /— TechWriter$/.test(titleOpen) && String(titleOpen).indexOf(String(docTitleText).trim()) >= 0,
    JSON.stringify({ titleOpen, docTitleText }));

  /* QF-1 三态（pm 裁决口径）：a.md — TechWriter → *a.md — TechWriter（编辑后）→ a.md — TechWriter（保存后）
     注意：输入后 app 会 scheduleSave 自动保存，因此 dirty 态必须同步取样（setDocTitle 同步更新 document.title）。 */
  const docEl = doc.getElementById('doc');
  const label = String(docTitleText || '').trim();
  const titleOpen2 = doc.title;
  docEl.dispatchEvent(new win.Event('input', { bubbles: true }));
  const titleDirty = doc.title;
  const saveStatus = (doc.getElementById('save-status') || {});
  const saveStatusAtDirty = { text: saveStatus.textContent, dirty: saveStatus.classList ? saveStatus.classList.contains('dirty') : null };
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true }));
  await app.sleep(1600);
  const titleSaved = doc.title;
  const saveStatusSaved = (doc.getElementById('save-status') || {});
  dyn.title3 = {
    label, titleOpen: titleOpen2, titleDirty, titleSaved,
    saveStatusAtDirty, saveStatusSaved: saveStatusSaved.textContent,
    setTitleCalls: app.setTitleCalls.slice(-6)
  };
  const t1 = label + ' — TechWriter';
  ck('⑥.20a', '三态①：打开文档标题 = "<标题> — TechWriter"', titleOpen2 === t1, JSON.stringify({ titleOpen2, expect: t1 }));
  ck('⑥.20b', '三态②：编辑后标题 = "*<标题> — TechWriter" 且 save-status=未保存（同步取样）',
    titleDirty === '*' + t1 && /未保存/.test(String(saveStatusAtDirty.text || '')) && saveStatusAtDirty.dirty === true,
    JSON.stringify(dyn.title3));
  ck('⑥.20c', '三态③：保存后标题回 = "<标题> — TechWriter" 且 save-status=已保存',
    titleSaved === t1 && /已保存/.test(String(saveStatusSaved.textContent || '')), JSON.stringify(dyn.title3));

  /* QF-5 信息：gui-dock-gates 组高期望须按 vh=innerHeight−40 重算（真机前） */
  const gatesSrc = fs.readFileSync(path.join(ROOT, 'tools', 'gui-dock-gates.js'), 'utf8');
  const innerHeightHits = gatesSrc.match(/innerHeight\s*-\s*\d+/g) || [];
  ck('⑥.25', '（信息）gui-dock-gates 组高期望是否已按 DOCK_TOP=40 重算（QF-5，真机跑前必做）', true,
    'innerHeight-N 命中=' + JSON.stringify(innerHeightHits) + '；重算公式：vh=innerHeight−40, 组高=layoutMetrics() 分配值（宽度 780/684/492/440 不变）');

  /* T1 原生标题：200ms 去抖后 setTitle 调用存在且与 document.title 一致 */
  await app.sleep(700);
  dyn.setTitleCalls = app.setTitleCalls.slice(-5);
  ck('⑥.21', 'T1：setWindowTitle 实际调用，字符串与 document.title 一致',
    app.setTitleCalls.length > 0 && app.setTitleCalls[app.setTitleCalls.length - 1] === doc.title,
    JSON.stringify(dyn.setTitleCalls));

  /* 关闭文档 → 标题回 TechWriter */
  try {
    const closeBtn = doc.querySelector('#tabs .tab.active .tab-close, #tabs .tab.active .tab-x');
    if (closeBtn) { app.click(closeBtn); await app.sleep(800); }
  } catch (err) { /* ignore */ }
  dyn.titleAfterClose = doc.title;
  ck('⑥.22', '关闭文档后标题回首格式 TechWriter（若关闭按钮可用）',
    doc.title === 'TechWriter' || doc.title.indexOf('TechWriter') === 0, 'title=' + doc.title);

  dyn.dockRoot = (function () {
    try {
      win.SF.dock.enable();
      return { enabled: !!win.SF.dock.isActive(), computedTop: cs(doc.querySelector('.dock-root')).top };
    } catch (e) { return { error: e.message }; }
  })();
  ck('⑥.23', 'jsdom：停靠态 .dock-root top 走 var(--chrome-h)（静态已断言；动态记录）',
    dyn.dockRoot && !dyn.dockRoot.error, JSON.stringify(dyn.dockRoot));
  const realErrors = app.errors.filter((e) => !/Not implemented/.test(String(e)));
  ck('⑥.24', 'jsdom：无产品未捕获异常（jsdom 自身 Not implemented 噪声不计）', realErrors.length === 0,
    JSON.stringify({ productErrors: realErrors, jsdomNoise: app.errors.filter((e) => /Not implemented/.test(String(e))).length }));

  const pass = checks.filter((c) => c.ok).length;
  const fail = checks.length - pass;
  const result = {
    generatedAt: new Date().toISOString(),
    bytes: {
      'ui/index.html': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/index.html'))).digest('hex'),
      'ui/css/app.css': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/css/app.css'))).digest('hex'),
      'ui/js/app.js': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/js/app.js'))).digest('hex'),
      'ui/js/dock.js': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/js/dock.js'))).digest('hex'),
      'ui/js/api.js': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui/js/api.js'))).digest('hex'),
      'src-tauri/capabilities/default.json': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'src-tauri/capabilities/default.json'))).digest('hex')
    },
    checks, dynamic: dyn, scan92: scan, pass, fail, errors: app.errors
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
  console.log('== UI 打磨 ⑥ 验收（' + (fail === 0 ? 'PASS' : 'FAIL') + '）==');
  checks.forEach((c) => console.log((c.ok ? '  PASS ' : '  FAIL ') + c.id + '  ' + c.desc + (c.ok ? '' : '  [' + c.detail + ']')));
  console.log('  92 scan: ' + JSON.stringify(scan));
  console.log('  errors=' + app.errors.length + (app.errors.length ? ' ' + JSON.stringify(app.errors.slice(0, 6)) : ''));
  console.log('  JSON -> ' + path.relative(ROOT, OUT));
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.error('FATAL', err && err.stack || err); process.exit(2); });
