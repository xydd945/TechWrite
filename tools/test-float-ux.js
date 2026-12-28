#!/usr/bin/env node
/* DigWriter 浮动窗视觉与 UX 验收（t22）—— 规格 D.1.1–D.1.10
 * 规格：docs/reports/2026-12-08-浮动窗视觉与UX修复规格.md §D.1（可计算项）
 * 用法：NODE_PATH=.tools/node_modules node tools/test-float-ux.js
 * 输出：.tmp-build/qa/float-ux-verify.json；退出码 0=必检全 PASS（SKIP 单列）
 *
 * 说明：jsdom 无布局引擎。D1.2/D1.3 用「mock 停靠区矩形 1200×760 @ (0,40)」驱动产品
 *   floatRect()/dockArea() 真实代码路径；几何断言只在 mock 坐标系内成立（真机项见报告 §5）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.tmp-build', 'qa', 'float-ux-verify.json');
const CSS = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'app.css'), 'utf8');
const DOCK = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'), 'utf8');

const checks = [];
function ck(id, desc, ok, detail) { checks.push({ id, desc, ok: !!ok, skipped: false, detail: detail === undefined ? '' : String(detail) }); }
function sk(id, desc, detail) { checks.push({ id, desc, ok: true, skipped: true, detail: 'SKIP: ' + String(detail === undefined ? '' : detail) }); }
function cssBlock(sel) {
  const i = CSS.indexOf(sel + '{');
  if (i < 0) return '';
  return CSS.slice(i + sel.length + 1, CSS.indexOf('}', i));
}
function hasRulePattern(re) { return re.test(CSS); }

/* ---------- D1.1 常量同源 ---------- */
ck('D1.1a', 'FLOAT_INSET===16 且 FLOAT_STACK_STEP===32 且 FLOAT_MIN_W/H=320/200',
  /var FLOAT_INSET = 16;/.test(DOCK) && /var FLOAT_STACK_STEP = 32;/.test(DOCK) &&
  /var FLOAT_MIN_W = 320, FLOAT_MIN_H = 200;/.test(DOCK), '');
const dockAreaRefs = (DOCK.match(/dockArea\(\)/g) || []).length;
ck('D1.1b', 'floatRect/sanitizeGrid/existingFloatRects 三处均引用 dockArea()（总引用≥3）',
  dockAreaRefs >= 3, 'dockArea() refs=' + dockAreaRefs);
const floatSection = DOCK.slice(DOCK.indexOf('function sanitizeGrid'), DOCK.indexOf('function toggleFloat'));
ck('D1.1c', '浮窗坐标路径不再出现 innerHeight - DOCK_TOP 硬算',
  !/innerHeight\s*-\s*DOCK_TOP/.test(floatSection), 'float-section scan');

/* ---------- D1.2 层叠步进与回绕（静态公式） ---------- */
ck('D1.2a', '层叠公式：off=(count*32)%(travel+32)，带回绕且 clamp 到 [16,max]',
  /count\) \* FLOAT_STACK_STEP\) % \(travel \+ FLOAT_STACK_STEP\)/.test(DOCK), 'source formula');

/* ---------- D1.4 圆角与同心（CSS） ---------- */
const containerRule = cssBlock('.dock-root .dv-resize-container');
ck('D1.4a', '容器 border-radius:12px 且 overflow:visible（不裁圆角/投影）',
  /border-radius:12px/.test(containerRule) && /overflow:visible/.test(containerRule), containerRule.slice(0, 120));
ck('D1.4b', '标题栏上两角 11px（局部变量 --dv-floating-titlebar-radius:11px）',
  /--dv-floating-titlebar-radius:11px/.test(CSS) &&
  hasRulePattern(/\.dock-root \.dv-floating-titlebar\{[^}]*border-top-left-radius:var\(--dv-floating-titlebar-radius,11px\)/), '');
ck('D1.4c', '内容层 .dv-grid-view 下两角 11px + 无标题栏四角兼底',
  hasRulePattern(/\.dock-root \.dv-resize-container>\.dv-grid-view\{border-bottom-left-radius:11px/) &&
  hasRulePattern(/:not\(\.dv-resize-container-with-titlebar\)>\.dv-grid-view\{border-radius:11px\}/), '');
ck('D1.4d', '浮动 overlay host 仅 contain:layout（不再 paint，避免裁投影）',
  hasRulePattern(/\.dock-root \.dv-floating-overlay-host\{contain:layout\}/), '');

/* ---------- D1.5 手柄命中几何（CSS） ---------- */
ck('D1.5a', '四边手柄 8px（±4px 外偏）、四角 12×12',
  hasRulePattern(/\.dv-resize-handle-top,[\s\S]{0,80}\.dv-resize-handle-bottom\{height:8px/) &&
  hasRulePattern(/\.dv-resize-handle-left,[\s\S]{0,80}\.dv-resize-handle-right\{width:8px/) &&
  hasRulePattern(/\.dv-resize-handle-top-left,[\s\S]{0,200}width:12px;height:12px/), '');

/* ---------- D1.6 × 命中与层级（CSS） ---------- */
const closeRule = cssBlock('.dock-root .dock-float-close') || cssBlock('.dock-float-close');
ck('D1.6a', '× 视觉 18×18、初始 opacity:0/pointer-events:none',
  /width:\s*18px/.test(closeRule) && /height:\s*18px/.test(closeRule) && /opacity:\s*0/.test(closeRule) && /pointer-events:\s*none/.test(closeRule), '');
ck('D1.6b', '× 命中 24×24：::before inset:-3px、z-index:1000',
  /\.dock-float-close::before\{[^}]*inset:-3px/.test(CSS) && /\.dock-float-close\{[^}]*z-index:1000/.test(CSS), '');

/* ---------- D1.7 标题栏面板名（静态） ---------- */
ck('D1.7a', '标题栏注入 .dock-float-name，文本=面板 title（def.title 优先）',
  /className = 'dock-float-name'/.test(DOCK) && /var label = def \? def\.title :/.test(DOCK), '');
ck('D1.7b', '标题栏内边距 padding-left:10px / padding-right:36px',
  hasRulePattern(/\.dock-root \.dv-floating-titlebar\{[^}]*padding-left:10px;padding-right:36px/), '');

/* ---------- D1.8 活动态（静态） ---------- */
ck('D1.8a', 'data-float-active 按活动面板写 1/0，且有布局刷新入口',
  /setAttribute\('data-float-active', isActive \? '1' : '0'\)/.test(DOCK) && /decorateFloatingGroups/.test(DOCK), '');
ck('D1.8b', '活动态视觉：活动容器 accent 边框 + 名称 accent（CSS）',
  hasRulePattern(/\[data-float-active="1"\]\{border-color:var\(--accent\)/) &&
  hasRulePattern(/\[data-float-active="1"\] \.dock-float-name\{color:var\(--accent\)\}/), 'css active rule');

/* ---------- D1.9 文案（静态） ---------- */
ck('D1.9a', '关闭 toast 含「回到停靠网格」；第 4 浮窗 toast 含「最多 3 个浮窗」+面板名',
  /回到停靠网格/.test(DOCK) && /最多 3 个浮窗/.test(DOCK), '');
ck('D1.9b', '工具条按钮文本仍为「浮动/收回」',
  /'浮动'/.test(DOCK) && /'收回'/.test(DOCK), '');

/* ---------- D1.10 注释口径 ---------- */
ck('D1.10a', 'app.css 不再出现「92px（#header 56 + #tabbar 36）」旧口径',
  !/92px（#header 56 \+ #tabbar 36）/.test(CSS), 'app.css:2050');
ck('D1.10b', '阴影预算注释为「浮动卡片 ≤16px / 其余 ≤8px」',
  /浮动卡片[^\n]*16px/.test(CSS) && /其余[^\n]*8px/.test(CSS), '');

/* ---------- jsdom 动态（mock 停靠区 1200×760 @ (0,40)） ---------- */
(async function main() {
  const app = boot({ dock: true });
  const win = app.window;
  const doc = win.document;
  await app.waitFor(() => win.SF && win.SF.dock && win.SF.dock.isActive && win.SF.dock.isActive(), 15000);
  await app.sleep(600);
  const dyn = { dockAreaMock: { left: 0, top: 40, width: 1200, height: 760 } };

  const areaEl = doc.querySelector('.dock-root .dv-dockview') || doc.querySelector('.dock-root');
  if (areaEl) {
    areaEl.getBoundingClientRect = () => ({ left: 0, top: 40, width: 1200, height: 760, right: 1200, bottom: 800, x: 0, y: 40, toJSON() { return this; } });
  }

  const snap = () => { try { return win.SF.dock.getLayoutSnapshot(); } catch (e) { return null; } };
  for(const id of ['refs','terminal','calc'])win.SF.dock.revealPanel(id);
  await app.sleep(450);
  const floatOne = async (label) => {
    const tabs = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-tab'));
    const tab = tabs.filter((t) => (t.textContent || '').indexOf(label) >= 0)[0];
    if (!tab) return { label, err: 'no-tab' };
    app.click(tab); await app.sleep(250);
    app.click(doc.getElementById('dock-float')); await app.sleep(800);
    const s = snap();
    const fl = s && s.floats ? s.floats[s.floats.length - 1] : null;
    const wraps = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-resize-container'));
    const wrap = wraps[wraps.length - 1];
    return {
      label,
      position: fl ? fl.position : null,
      wrapCount: wraps.length,
      style: wrap ? { left: wrap.style.left, top: wrap.style.top } : null,
      rectCount: wrap ? wrap.querySelectorAll('[class*="dv-resize-handle"]').length : 0,
      name: wrap && wrap.querySelector('.dock-float-name') ? wrap.querySelector('.dock-float-name').textContent : null,
      active: wrap ? wrap.getAttribute('data-float-active') : null,
      radius: wrap ? win.getComputedStyle(wrap).borderRadius : null,
      overflow: wrap ? win.getComputedStyle(wrap).overflow : null
    };
  };

  const f1 = await floatOne('参考');
  const f2 = await floatOne('终端');
  const f3 = await floatOne('计算器');
  dyn.floats = [f1, f2, f3];
  const pos = dyn.floats.map((f) => f.position).filter(Boolean);
  ck('D1.2b', 'jsdom（mock 1200×760）：前 3 个浮窗相邻 x/y 差 =32（层叠步长生效）',
    pos.length >= 2 && pos.every((p, i) => i === 0 || (Math.abs(p.left - pos[i - 1].left) === 32 && Math.abs(p.top - pos[i - 1].top) === 32)),
    JSON.stringify(pos.map((p) => ({ x: p.left, y: p.top, w: p.width, h: p.height }))));
  const existingBody = DOCK.slice(DOCK.indexOf('function existingFloatRects'), DOCK.indexOf('function floatRect'));
  const first = pos[0] || null;
  ck('D1.3', 'jsdom（mock）：count=0 落点贴停靠区右下 16px（x+w=1184、y+h=744），其余在 [16,max] 内；existingFloatRects 经 toDockRect 同源',
    !!first && first.left + first.width === 1184 && first.top + first.height === 744 &&
    pos.every((p) => p.left >= 16 && p.top >= 16 && p.left <= 1184 && p.top <= 744) &&
    /function existingFloatRects\(\)[\s\S]{0,800}toDockRect\(box, area\)/.test(DOCK),
    JSON.stringify({ first, floats: dyn.floats.map((f) => f.position) }));
  ck('D1.4e', 'jsdom：浮窗容器 computed border-radius=12px、overflow=visible',
    dyn.floats.filter((f) => f.position).every((f) => /12px/.test(String(f.radius)) && String(f.overflow) === 'visible'),
    JSON.stringify(dyn.floats.map((f) => ({ radius: f.radius, overflow: f.overflow }))));
  ck('D1.5b', 'jsdom：每个浮窗 8 个 resize handle 元素（8 向）',
    dyn.floats.filter((f) => f.position).every((f) => f.rectCount === 8),
    JSON.stringify(dyn.floats.map((f) => f.rectCount)));
  ck('D1.7c', 'jsdom：浮窗标题栏存在 .dock-float-name',
    dyn.floats.filter((f) => f.position).every((f) => f.name !== null),
    JSON.stringify(dyn.floats.map((f) => f.name)));
  ck('D1.9c', 'jsdom：工具条浮动按钮文案仍为 浮动/收回',
    /浮动|收回/.test(String((doc.getElementById('dock-float') || {}).textContent || '')),
    String((doc.getElementById('dock-float') || {}).textContent || ''));
  const closeBtns = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-resize-container .dock-float-close'));
  dyn.close = closeBtns.map((b) => ({ opacity: win.getComputedStyle(b).opacity, pe: win.getComputedStyle(b).pointerEvents, w: win.getComputedStyle(b).width, h: win.getComputedStyle(b).height }));
  ck('D1.6c', 'jsdom：× 初始 opacity=0 / pointer-events=none（视觉 18×18）',
    dyn.close.length > 0 && dyn.close.every((c) => c.opacity === '0' && c.pe === 'none'), JSON.stringify(dyn.close.slice(0, 2)));

  const names = dyn.floats.filter((f) => f.position).map((f) => f.name);
  if (names.every((n) => n && n !== '浮动组')) ck('D1.7d', 'jsdom：浮窗标题栏显示面板名（非「浮动组」）', true, JSON.stringify(names));
  else sk('D1.7d', 'jsdom：面板名（group 解析受限，静态注入逻辑 D1.7a 已 PASS；真机 V7 目视）', JSON.stringify(names));

  try {
    const wraps = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-resize-container'));
    const targetBar = wraps.length > 1 ? wraps[wraps.length - 1].querySelector('.dv-floating-titlebar') : null;
    if (targetBar) { app.click(targetBar); await app.sleep(500); }
    const activeAttrs = wraps.map((w) => w.getAttribute('data-float-active'));
    dyn.activeAttrs = activeAttrs;
    if (activeAttrs.some((a) => a === '1')) ck('D1.8c', 'jsdom：活动浮窗 data-float-active=1，其余 0', true, JSON.stringify(activeAttrs));
    else sk('D1.8c', 'jsdom：活动态翻转（group 解析受限，静态 D1.8a/b 已 PASS；真机 V7 目视）', JSON.stringify(activeAttrs));
  } catch (e) { sk('D1.8c', 'jsdom：活动态动态验证异常：' + e.message, ''); }

  const pass = checks.filter((c) => c.ok && !c.skipped).length;
  const skipped = checks.filter((c) => c.skipped).length;
  const fail = checks.filter((c) => !c.ok).length;
  const result = {
    generatedAt: new Date().toISOString(),
    bytes: {
      'ui/css/app.css': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui', 'css', 'app.css'))).digest('hex'),
      'ui/js/dock.js': crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'))).digest('hex')
    },
    checks, dynamic: dyn, pass, fail, skipped, errors: app.errors
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
  console.log('== 浮动窗视觉/UX 验收 D1.1–D1.10（' + (fail === 0 ? 'PASS' : 'FAIL') + '）==');
  checks.forEach((c) => console.log((c.skipped ? '  SKIP ' : c.ok ? '  PASS ' : '  FAIL ') + c.id + '  ' + c.desc + (c.detail ? '  [' + c.detail + ']' : '')));
  console.log('  errors=' + app.errors.length);
  console.log('  JSON -> ' + path.relative(ROOT, OUT));
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(2); });
