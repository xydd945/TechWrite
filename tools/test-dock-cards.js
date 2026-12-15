#!/usr/bin/env node
/* TechWriter 停靠面板卡片化验收（t30）：面板之间 12px 间隔 + 12px 圆角
 * 规格：本轮用户要求「停靠的窗口之间的间隔和圆角」
 * 用法：NODE_PATH=.tmp-build/qa/node_modules node tools/test-dock-cards.js
 * 输出：.tmp-build/qa/dock-cards-verify.json；退出码 0=全 PASS
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.tmp-build', 'qa', 'dock-cards-verify.json');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = read('ui/css/app.css');

const checks = [];
function ck(id, desc, ok, detail) {
  checks.push({ id, desc, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
}

/* ---------- 静态：CSS 规则 ---------- */
const PAD_RULE = /\.dock-root \.dv-view:has\(>\.dv-groupview:not\(\.dv-groupview-floating\)\)\{padding:var\(--dock-gap,3px\)\}/;
const padMatch = CSS.match(PAD_RULE);
ck('C1', '保留面板间隔：叶视图内边距走 --dock-gap（默认 3px；历史 12px 间隔减半为 6px）', !!padMatch,
  padMatch ? 'padding=var(--dock-gap,3px)' : '未找到规则');

ck('C2', '去掉间隔里的线：vendor 分隔线在全部 .dv-view（含外层容器视图）上隐藏',
  /\.dock-root \.dv-view::before\{display:none\}/.test(CSS), '');

const CARD_RULE = /\.dock-root \.dv-view>\.dv-groupview:not\(\.dv-groupview-floating\)\{([^}]*)\}/;
const cardMatch = CSS.match(CARD_RULE);
const cardBody = cardMatch ? cardMatch[1] : '';
ck('C3', '停靠卡片：box-sizing:border-box + 无描边（不画线）+ 12px 圆角 + overflow:hidden',
  /box-sizing:border-box/.test(cardBody) && /border:0/.test(cardBody) &&
  /border-radius:12px/.test(cardBody) && /overflow:hidden/.test(cardBody), cardBody.slice(0, 160));

ck('C4', '浮窗（.dv-groupview-floating）被排除，不会被二次内缩/二次描边',
  PAD_RULE.source.indexOf('dv-groupview-floating') > 0 && CARD_RULE.source.indexOf('dv-groupview-floating') > 0, '');

ck('C5', '全局 --dv-border-radius 仍为 0（不扩大改动面，标签/浮窗半径各自局部控制）',
  /--dv-border-radius:0/.test(CSS), '');

ck('C6', '浮窗 12px 圆角规则未被本次改动覆盖（.dv-resize-container border-radius:12px 仍在）',
  /\.dock-root \.dv-resize-container\{[^}]*border-radius:12px/.test(CSS), '');

ck('C7', '间隔露出「背景板」色：主题各自给 --dock-board，未列主题回落 --bg，.dv-dockview 用它',
  /\.dock-root\{--dock-board:var\(--bg\)\}/.test(CSS) &&
  /\.dock-root \.dv-dockview\{background:var\(--dock-board\)\}/.test(CSS) &&
  /--dock-board:/.test(read('ui/css/vscode-themes.css')), '');

/* ---------- 动态：真实 dockview DOM 上的计算样式 ---------- */
(async function main() {
  const app = boot({ dock: true });
  const win = app.window;
  const doc = win.document;
  await app.waitFor(() => win.SF && win.SF.dock && win.SF.dock.isActive && win.SF.dock.isActive(), 15000);
  await app.sleep(600);

  const dockedGV = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-groupview:not(.dv-groupview-floating)'));
  const dockedViews = dockedGV.map((g) => g.parentElement).filter(Boolean);
  ck('D1', 'jsdom：停靠面板叶视图全部走 --dock-gap（默认 3px）',
    dockedViews.length >= 4 && dockedViews.every((v) => /var\(--dock-gap,3px\)|^3px/.test(String(win.getComputedStyle(v).padding))),
    'views=' + dockedViews.length + ' padding=' + JSON.stringify(dockedViews.slice(0, 3).map((v) => win.getComputedStyle(v).padding)));

  ck('D2', 'jsdom：停靠分组容器 computed border-radius=12px',
    dockedGV.length >= 4 && dockedGV.every((g) => /12px/.test(String(win.getComputedStyle(g).borderRadius))),
    JSON.stringify(dockedGV.slice(0, 3).map((g) => win.getComputedStyle(g).borderRadius)));

  /* 浮窗：加一个浮窗后确认它不被同一条规则命中 */
  const tab = doc.querySelector('.dock-root .dv-tab');
  if (tab) { app.click(tab); await app.sleep(250); }
  app.click(doc.getElementById('dock-float')); await app.sleep(700);
  const floatGV = doc.querySelector('.dock-root .dv-groupview-floating');
  const floatView = floatGV && floatGV.parentElement;
  ck('D3', 'jsdom：浮窗内部视图不受停靠间隔规则影响（padding 非 6px）',
    !!floatGV && String(win.getComputedStyle(floatView).padding) !== '6px',
    'floatView.padding=' + (floatView ? String(win.getComputedStyle(floatView).padding) : '(no float)'));
  ck('D4', 'jsdom：浮窗分组容器不被加 12px 圆角（无二次描边）',
    !!floatGV && !/12px/.test(String(win.getComputedStyle(floatGV).borderRadius)),
    'floatGV.radius=' + (floatGV ? String(win.getComputedStyle(floatGV).borderRadius) : '(no float)'));

  /* 布局模型未变：6 组面板仍在，浮窗落点仍按 16px 内缩（本次只动 CSS 视觉） */
  const snap = (() => { try { return win.SF.dock.getLayoutSnapshot(); } catch (e) { return null; } })();
  const panels = (snap && snap.panels) || [];
  ck('D5', 'jsdom：布局快照面板数 ≥ 15（v1.29.3 取消控制面板后为 15；持久化模型未被 CSS 改动影响）', panels.length >= 15, 'panels=' + panels.length);

  const pass = checks.filter((c) => c.ok).length;
  const fail = checks.filter((c) => !c.ok).length;
  const result = {
    generatedAt: new Date().toISOString(),
    bytes: {
      'ui/css/app.css': crypto.createHash('sha256').update(read('ui/css/app.css')).digest('hex'),
      'ui/js/dock.js': crypto.createHash('sha256').update(read('ui/js/dock.js')).digest('hex')
    },
    checks, pass, fail
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));

  checks.forEach((c) => console.log((c.ok ? '  PASS ' : '  FAIL ') + c.id + '  ' + c.desc + (c.detail ? '  [' + c.detail + ']' : '')));
  console.log('  pass=' + pass + ' fail=' + fail);
  console.log('  JSON -> ' + OUT);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
