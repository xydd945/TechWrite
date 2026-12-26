#!/usr/bin/env node
/* VS Code 配色改造的静态验收（不依赖 jsdom / 网络，秒级可跑）
 * 用法：node tools/test-vscode-themes.js
 * 覆盖：主题块完整性、CSS 变量闭环、对比度、旧配色残留、加载顺序、默认主题。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const UI = path.join(ROOT, 'ui');
const CSS_DIR = path.join(UI, 'css');
const JS_DIR = path.join(UI, 'js');

const checks = [];
function ck(id, desc, ok, detail) {
  checks.push({ id, desc, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
}
const read = (p) => fs.readFileSync(p, 'utf8');

const THEME_CSS = read(path.join(CSS_DIR, 'vscode-themes.css'));
const THEME_JS = read(path.join(JS_DIR, 'vscode-themes.js'));
const DOC_CSS = read(path.join(CSS_DIR, 'doc-theme.css'));
const ANT_CSS = read(path.join(CSS_DIR, 'theme-antd.css'));
const APP_CSS = read(path.join(CSS_DIR, 'app.css'));
const INDEX = read(path.join(UI, 'index.html'));
const CORE = read(path.join(JS_DIR, 'core.js'));

/* ---------- 主题块解析 ---------- */
const blocks = [];
{
  const re = /\/\* @theme:([a-z0-9-]+) \*\/([\s\S]*?)\/\* @end:\1 \*\//g;
  let m;
  while ((m = re.exec(THEME_CSS))) blocks.push({ id: m[1], body: m[2] });
}
const ids = blocks.map((b) => b.id);

function varsOf(body) {
  const out = {};
  const re = /--([a-z0-9-]+)\s*:\s*([^;]+);/g;
  let m;
  while ((m = re.exec(body))) out[m[1]] = m[2].trim();
  return out;
}
const parsed = blocks.map((b) => ({ id: b.id, vars: varsOf(b.body), body: b.body, scheme: /color-scheme\s*:\s*([a-z]+)/.exec(b.body) }));

/* ---------- 颜色工具 ---------- */
function hexToRgb(hex) {
  const m = String(hex || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(rgb) {
  const s = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
}
function contrast(a, b) {
  const la = luminance(hexToRgb(a)), lb = luminance(hexToRgb(b));
  if (la == null || lb == null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const uiFiles = [];
(function walk(dir) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
    if (d.name === 'node_modules' || d.name === 'vendor') return;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p);
    else if (/\.(css|js|html)$/.test(d.name)) uiFiles.push(p);
  });
})(UI);

/* ---------- ① 主题数量与一致性 ---------- */
const REQUIRED = ['bg', 'paper', 'paper-2', 'sidebar', 'ink', 'ink-2', 'ink-3', 'ink-soft', 'ink-faint',
  'line', 'line-soft', 'accent', 'accent-link', 'accent-bg', 'hl-bg', 'hl-line', 'note-bg', 'note-line',
  'sel-bg', 'sel-ink', 'code-bg', 'shadow', 'term-red', 'term-blue', 'term-green', 'term-purple',
  'term-ochre', 'term-slate', 'reg-rw', 'reg-ro', 'reg-wo', 'reg-special', 'reg-rsvd', 'reg-empty',
  'dock-board', 'panel-shadow', 'float-shadow', 'dialog-shadow', 'term-shadow', 'sf-shadow', 'sf-bg-veil'];

ck('①.1', '主题块数量 ≥16', blocks.length >= 16, 'blocks=' + blocks.length);
ck('①.2', '主题 id 无重复', new Set(ids).size === ids.length, ids.join(','));

const missing = [];
parsed.forEach((t) => {
  const absent = REQUIRED.filter((k) => !(k in t.vars));
  if (absent.length) missing.push(t.id + ':' + absent.join('|'));
});
ck('①.3', '每套主题都定义了全部必需 token', missing.length === 0, missing.slice(0, 4).join(' ; '));

const schemeBad = parsed.filter((t) => !t.scheme).map((t) => t.id);
ck('①.4', '每套主题都声明 color-scheme', schemeBad.length === 0, schemeBad.join(','));

/* ---------- ② JS 注册表 ---------- */
let registry = [];
try {
  registry = JSON.parse(THEME_JS.replace(/^[\s\S]*?window\.SF_VSCODE_THEMES\s*=\s*/, '').replace(/;\s*window\.SF_VSCODE_DEFAULT_THEME[\s\S]*$/, ''));
} catch (e) { registry = []; }
ck('②.1', '注册表可解析且与 CSS 主题一一对应',
  registry.length === ids.length && registry.every((t) => ids.indexOf(t.id) >= 0),
  'registry=' + registry.length + ' css=' + ids.length);

const ansiBad = registry.filter((t) => !t.terminal || !Array.isArray(t.terminal.ansi) || t.terminal.ansi.length !== 16 ||
  t.terminal.ansi.some((c) => !/^#[0-9a-f]{6}$/i.test(c)));
ck('②.2', '每套主题带 16 色 ANSI 终端表（6 位 hex）', ansiBad.length === 0, ansiBad.map((t) => t.id).join(','));

const dv = /window\.SF_VSCODE_DEFAULT_THEME\s*=\s*["']([a-z0-9-]+)["']/.exec(THEME_JS);
ck('②.3', '默认主题存在于注册表', !!dv && !!registry.find((t) => t.id === dv[1]), dv && dv[1]);

/* ---------- ③ 对比度 ---------- */
const rows = parsed.map((t) => {
  const v = t.vars;
  return {
    id: t.id,
    ink: contrast(v.ink, v.paper),
    soft: contrast(v['ink-soft'], v['paper-2']),
    faint: contrast(v['ink-faint'], v['paper-2']),
    accent: contrast(v.accent, v.paper),
    kind: t.scheme ? t.scheme[1] : ''
  };
});
const badBody = rows.filter((r) => !(r.ink >= 4.5));
const badSoft = rows.filter((r) => !(r.soft >= 4.5));
const badFaint = rows.filter((r) => !(r.faint >= 3));
ck('③.1', '正文 ink/paper ≥ 4.5:1', badBody.length === 0, badBody.map((r) => r.id + '=' + r.ink.toFixed(2)).join(','));
ck('③.2', '次级文字 ink-soft/paper-2 ≥ 4.5:1', badSoft.length === 0, badSoft.map((r) => r.id + '=' + r.soft.toFixed(2)).join(','));
ck('③.3', '淡文字 ink-faint/paper-2 ≥ 3:1', badFaint.length === 0, badFaint.map((r) => r.id + '=' + r.faint.toFixed(2)).join(','));
ck('③.4', '框架色与画布色有可辨识阶差（bg ≠ paper）',
  parsed.every((t) => String(t.vars.bg).toLowerCase() !== String(t.vars.paper).toLowerCase()),
  parsed.filter((t) => String(t.vars.bg).toLowerCase() === String(t.vars.paper).toLowerCase()).map((t) => t.id).join(','));

const unreadableActions=parsed.filter(({vars}) =>
  Math.min(contrast(vars['on-accent'],vars.accent),
    contrast(vars['on-accent'],vars['accent-hover'])) < 4.5);
ck('③.5', '强调按钮和悬停态与文字的对比度均至少 4.5', unreadableActions.length===0,
  unreadableActions.map(x=>x.id).join(','));

/* ---------- ④ CSS 变量闭环 ---------- */
const ALL_CSS = fs.readdirSync(CSS_DIR).filter(f=>f.endsWith('.css') && f !== 'vscode-themes.css')
  .map(f=>read(path.join(CSS_DIR,f))).join('\n');
const defined = new Set();
let m;
const defRe = /--([a-z0-9-]+)\s*:/g;
while ((m = defRe.exec(ALL_CSS))) defined.add(m[1]);
parsed.forEach((t) => Object.keys(t.vars).forEach((k) => defined.add(k)));

const used = new Set();      // 没有 fallback 的引用：必须有定义
const usedSoft = new Set();  // 带 fallback 的引用：允许运行时注入，仅记录
const files = fs.readdirSync(CSS_DIR).filter((f) => f.endsWith('.css') && f !== 'vscode-themes.css');
files.forEach((f) => {
  const txt = read(path.join(CSS_DIR, f));
  const u = /var\(\s*--([a-z0-9-]+)\s*([,)])/g;
  let mm;
  while ((mm = u.exec(txt))) (mm[2] === ',' ? usedSoft : used).add(mm[1]);
});
['core.js', 'terminal.js', 'mermaid.js'].forEach((f) => {
  const txt = read(path.join(JS_DIR, f));
  const u = /cssVar\(\s*'--([a-z0-9-]+)',\s*[^)]/g;
  let mm;
  while ((mm = u.exec(txt))) usedSoft.add(mm[1]);
});
/* 运行时由 JS 写到 style 上的变量（--depth/--pct/--avatar-color…）不算缺失 */
const jsSet = new Set();
uiFiles.forEach((p) => {
  const txt = read(p);
  const a = /setProperty\(\s*['"]--([a-z0-9-]+)/g;
  const b = /style="[^"]*--([a-z0-9-]+)\s*:/g;
  let mm;
  while ((mm = a.exec(txt))) jsSet.add(mm[1]);
  while ((mm = b.exec(txt))) jsSet.add(mm[1]);
});
const undef = [...used].filter((k) => !defined.has(k) && !jsSet.has(k));
ck('④.1', '所有被引用的 CSS 变量都有定义', undef.length === 0, undef.slice(0, 8).join(','));

/* ---------- ⑤ 旧配色残留 ---------- */
const oldPalette = ['#141a22', '#202832', '#28313c', '#181f27', '#e3dfd7', '#fbf9f4', '#e8e3d7', '#f4f0e6', '#f1ece0'];
const hits = [];
uiFiles.forEach((p) => {
  if (p.endsWith('vscode-themes.css') || p.endsWith('vscode-themes.js')) return;
  const txt = read(p).toLowerCase();
  oldPalette.forEach((hex) => { if (txt.indexOf(hex) >= 0) hits.push(path.basename(p) + ':' + hex); });
});
ck('⑤.1', '自研调色板的色值已全部清除', hits.length === 0, hits.slice(0, 6).join(','));

const legacySel = /data-theme\s*=\s*["'](light|dark|paper|sepia|reading)["']/;
const legacyHits = uiFiles.filter((p) => legacySel.test(read(p))).map((p) => path.basename(p));
ck('⑤.2', '不存在旧主题 id 的 data-theme 选择器/取值', legacyHits.length === 0, legacyHits.join(','));

/* ---------- ⑥ 加载顺序与默认值 ---------- */
const links = INDEX.match(/<link[^>]+href="([^"]+)"/g) || [];
const cssLinks = (links.join('\n').match(/href="([^"]+\.css)"/g) || []).map((s) => s.slice(6, -1));
ck('⑥.1', 'vscode-themes.css 是最后一个样式表',
  cssLinks[cssLinks.length - 1] === 'css/vscode-themes.css', cssLinks.join(' > '));
ck('⑥.2', 'vscode-themes.js 在 core.js 之前加载',
  INDEX.indexOf('js/vscode-themes.js') > 0 && INDEX.indexOf('js/vscode-themes.js') < INDEX.indexOf('js/core.js'), '');
ck('⑥.3', 'html 默认 data-theme 与注册表默认值一致',
  new RegExp('<html[^>]+data-theme="' + (dv && dv[1]) + '"').test(INDEX), (dv && dv[1]) || '');
ck('⑥.4', 'core.js 不再写死旧主题表',
  CORE.indexOf("id: 'paper'") < 0 && CORE.indexOf("id: 'sepia'") < 0 && CORE.indexOf('SF_VSCODE_THEMES') > 0, '');

/* 注释闭合符一旦提前出现，CSS 会把首个主题块整段吃掉，文本正则仍能匹配到 → 必须单独守一道 */
const head = THEME_CSS.slice(0, THEME_CSS.indexOf('/* @theme:'));
const opens = (head.match(/\/\*/g) || []).length;
const closes = (head.match(/\*\//g) || []).length;
ck('⑥.5', '头部注释闭合符平衡（防止首个主题块被注释吃掉）', opens === 1 && closes === 1, 'open=' + opens + ' close=' + closes);

/* ---------- ⑦ 语法高亮每主题齐全 ---------- */
const hljsBad = parsed.filter((t) => !/\.hljs-keyword/.test(t.body) || !/\.hljs-string/.test(t.body) || !/\.hljs-comment/.test(t.body));
ck('⑦.1', '每套主题都输出 hljs keyword/string/comment 配色', hljsBad.length === 0, hljsBad.map((t) => t.id).join(','));

/* ---------- 汇总 ---------- */
const failed = checks.filter((c) => !c.ok);
const outDir = path.join(ROOT, '.tmp-build', 'qa');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'vscode-themes-verify.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), themes: ids, rows, checks }, null, 2), 'utf8');

checks.forEach((c) => {
  console.log((c.ok ? 'PASS ' : 'FAIL ') + c.id + ' ' + c.desc + (c.detail ? '  [' + c.detail + ']' : ''));
});
console.log('\n' + (failed.length ? failed.length + ' 项失败' : '全部通过') + '（' + checks.length + ' 项）');
process.exit(failed.length ? 1 : 0);
