#!/usr/bin/env node
/* 由 VS Code 官方主题 JSON（ui/vendor/vscode-themes/*.json）生成：
     ui/css/vscode-themes.css   — 每个主题一套 CSS 变量 + 语法着色
     ui/js/vscode-themes.js     — 主题注册表（含 xterm 16 色）
   规则：
   - 主题文件里的 colors 只覆盖它自己声明的那部分，没声明的键按 VS Code 的做法回落到
     dark/light 基础色板（这里用 Dark Modern / Light Modern 的 colors 当基底）。
   - include 链按 VS Code 语义展开：基主题 tokenColors 在前，自身在后。
   - 派生 token（--ink-soft/--ink-faint 等）做 WCAG 对比度收敛，保证 UI 文字可读。
   用法：node tools/build-vscode-themes.js
   生成物不要手改，改这个脚本或重新下载主题 JSON。 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'ui', 'vendor', 'vscode-themes');
const OUT_CSS = path.join(ROOT, 'ui', 'css', 'vscode-themes.css');
const OUT_JS = path.join(ROOT, 'ui', 'js', 'vscode-themes.js');

/* 展示顺序 / 中文名。kind 由主题自身推断后校正。 */
const META = [
  ['dark-modern', 'Dark Modern', '深色（现代）', 'dark'],
  ['light-modern', 'Light Modern', '浅色（现代）', 'light'],
  ['dark-plus', 'Dark+', '深色+', 'dark'],
  ['light-plus', 'Light+', '浅色+', 'light'],
  ['dark-vs', 'Dark (Visual Studio)', '深色（Visual Studio）', 'dark'],
  ['light-vs', 'Light (Visual Studio)', '浅色（Visual Studio）', 'light'],
  ['hc-black', 'High Contrast Black', '高对比度深色', 'hc'],
  ['hc-light', 'High Contrast Light', '高对比度浅色', 'hc-light'],
  ['monokai', 'Monokai', 'Monokai', 'dark'],
  ['solarized-dark', 'Solarized Dark', 'Solarized 深色', 'dark'],
  ['solarized-light', 'Solarized Light', 'Solarized 浅色', 'light'],
  ['abyss', 'Abyss', 'Abyss', 'dark'],
  ['kimbie-dark', 'Kimbie Dark', 'Kimbie 深色', 'dark'],
  ['red', 'Red', 'Red', 'dark'],
  ['tomorrow-night-blue', 'Tomorrow Night Blue', 'Tomorrow Night Blue', 'dark'],
  ['quiet-light', 'Quiet Light', 'Quiet Light', 'light']
];

/* ---------- 颜色工具 ---------- */
function parseColor(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s === 'transparent') return null;
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('') + h[3] + h[3];
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    if (p.length >= 3) return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  return null;
}
const hex2 = (n) => ('0' + Math.max(0, Math.min(255, Math.round(n))).toString(16)).slice(-2);
function hexOf(c) { return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b); }
function cssOf(c) { return c.a >= 0.999 ? hexOf(c) : 'rgba(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ',' + (+c.a.toFixed(3)) + ')'; }
function lum(c) {
  const f = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(a, b) { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); }
function mix(a, b, t) {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: a.a };
}
const BLACK = { r: 0, g: 0, b: 0, a: 1 }, WHITE = { r: 255, g: 255, b: 255, a: 1 };
/* 对比度收敛：把 fg 朝黑/白推，直到达到 ratio（保持色相路径最短） */
function ensureContrast(fg, bg, ratio) {
  if (contrast(fg, bg) >= ratio) return fg;
  const target = lum(bg) > 0.5 ? BLACK : WHITE;
  let best = fg;
  for (let i = 1; i <= 50; i++) {
    const c = mix(fg, target, i / 50);
    best = c;
    if (contrast(c, bg) >= ratio) return c;
  }
  return best;
}
function withAlpha(c, a) { return cssOf({ r: c.r, g: c.g, b: c.b, a }); }
/* 半透明前景压到不透明底上（accent 必须是实色，否则按钮/描边会透底） */
function over(fg, bg) {
  const a = fg.a == null ? 1 : fg.a;
  if (a >= 0.999) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

/* ---------- 主题加载（含 include 链） ---------- */
const cache = new Map();
function load(id, seen) {
  if (cache.has(id)) return cache.get(id);
  const file = path.join(SRC, id + '.json');
  if (!fs.existsSync(file)) throw new Error('缺少主题文件：' + file);
  const own = JSON.parse(fs.readFileSync(file, 'utf8'));
  seen = seen || [];
  if (seen.indexOf(id) >= 0) throw new Error('include 循环：' + id);
  let base = { colors: {}, tokenColors: [] };
  if (own.include) {
    const depId = path.basename(own.include, '.json').replace(/_/g, '-');
    base = load(depId, seen.concat(id));
  }
  const merged = {
    id,
    type: own.type || base.type,
    colors: Object.assign({}, base.colors, own.colors || {}),
    tokenColors: (base.tokenColors || []).concat(own.tokenColors || [])
  };
  cache.set(id, merged);
  return merged;
}

/* ---------- 语法 token ---------- */
const SLOTS = {
  comment: ['comment'],
  string: ['string'],
  number: ['constant.numeric'],
  keyword: ['keyword'],
  control: ['keyword.control', 'storage.type'],
  function: ['entity.name.function', 'support.function'],
  type: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'],
  variable: ['variable', 'variable.other'],
  constant: ['constant'],
  tag: ['entity.name.tag'],
  attr: ['entity.other.attribute-name'],
  regexp: ['string.regexp'],
  invalid: ['invalid']
};
function syntaxOf(tokenColors) {
  const rules = [];
  (tokenColors || []).forEach((r) => {
    const set = r && r.settings ? r.settings : null;
    if (!set || !set.foreground) return;
    let scopes = r.scope;
    if (typeof scopes === 'string') scopes = scopes.split(',');
    if (!Array.isArray(scopes)) scopes = [];
    scopes.forEach((s) => rules.push({ scope: String(s).trim(), color: set.foreground, bold: set.fontStyle && /bold/.test(set.fontStyle), italic: set.fontStyle && /italic/.test(set.fontStyle) }));
  });
  const out = {};
  const bestMatch = (cand) => {
    let exact = null, best = null;
    rules.forEach((r) => {
      if (r.scope === cand) exact = r;
      else if (r.scope.indexOf(cand + '.') === 0 && (!best || r.scope.length < best.scope.length)) best = r;
    });
    return exact || best;
  };
  Object.keys(SLOTS).forEach((slot) => {
    let found = null;
    for (const cand of SLOTS[slot]) {
      found = bestMatch(cand);
      if (found) break;
    }
    if (found) out[slot] = found;
  });
  return out;
}

/* VS Code 内置终端默认 ANSI（主题没声明 terminal.ansi* 时用） */
const ANSI_DEFAULT = ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#e5e5e5'];
const ANSI_KEYS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const ANSI_COLOR_KEYS = ['terminal.ansiBlack', 'terminal.ansiRed', 'terminal.ansiGreen', 'terminal.ansiYellow',
  'terminal.ansiBlue', 'terminal.ansiMagenta', 'terminal.ansiCyan', 'terminal.ansiWhite',
  'terminal.ansiBrightBlack', 'terminal.ansiBrightRed', 'terminal.ansiBrightGreen', 'terminal.ansiBrightYellow',
  'terminal.ansiBrightBlue', 'terminal.ansiBrightMagenta', 'terminal.ansiBrightCyan', 'terminal.ansiBrightWhite'];

const SYNTAX_FALLBACK = {};
function defaultSyntax(isLight) {
  const key = isLight ? 'light' : 'dark';
  if (!SYNTAX_FALLBACK[key]) SYNTAX_FALLBACK[key] = syntaxOf(load(isLight ? 'light-vs' : 'dark-vs').tokenColors);
  return SYNTAX_FALLBACK[key];
}

/* ---------- token 派生 ---------- */
function build(id, label, labelZh, kindHint) {
  const t = load(id);
  const colors = t.colors || {};
  const isLight = kindHint === 'light' || kindHint === 'hc-light';
  const hc = kindHint === 'hc' || kindHint === 'hc-light';
  const kind = isLight ? 'light' : 'dark';

  const pick = (...keys) => {
    for (const k of keys) {
      const c = parseColor(colors[k]);
      if (c) return c;
    }
    return null;
  };

  const paper = pick('editor.background') || (isLight ? WHITE : { r: 30, g: 30, b: 30, a: 1 });
  const bg = pick('sideBar.background', 'activityBar.background', 'titleBar.activeBackground', 'editorGroupHeader.tabsBackground')
    || mix(paper, isLight ? BLACK : WHITE, 0.05);
  /* 抬升面必须在纸面上「看得出来」：候选键在两代主题里语义不一致
     （现代主题的 tab.inactiveBackground 常等于框架色），所以要校验阶差。 */
  let paper2Raw = pick('list.hoverBackground', 'editorWidget.background', 'menu.background', 'tab.inactiveBackground', 'sideBarSectionHeader.background');
  /* 半透明的 hover 色（solarized/tomorrow 系列）必须先合成到纸面上，
     否则 --paper-2 会输出 rgba()，对比度计算与 WCAG 断言都拿不到实色。 */
  let paper2 = paper2Raw ? over(paper2Raw, paper) : mix(paper, isLight ? BLACK : WHITE, 0.05);
  if (contrast(paper2, paper) < 1.12) paper2 = mix(paper, isLight ? BLACK : WHITE, 0.055);
  let ink = pick('editor.foreground', 'foreground') || mix(paper, isLight ? BLACK : WHITE, 0.86);
  /* solarized-light 的正文色官方值只有 4.13:1，按 WCAG AA 提到 4.5。 */
  ink = ensureContrast(ink, paper, 4.5);
  let inkSoft = pick('descriptionForeground', 'foreground') || mix(ink, paper, 0.38);
  let inkFaint = pick('activityBar.inactiveForeground', 'descriptionForeground') || mix(ink, paper, 0.58);
  let ink2 = mix(ink, paper, 0.16);
  inkSoft = ensureContrast(inkSoft, paper2, 4.6);
  inkFaint = ensureContrast(inkFaint, paper2, 3.2);
  ink2 = ensureContrast(ink2, paper, 7);

  /* 控件描边优先吃 input.border（VS Code 里输入框/下拉的 #3c3c3c），
     panel.border 只是面板分隔线，跟底色几乎同色，当描边会看不见。 */
  let line = pick('input.border', 'dropdown.border', 'widget.border', 'panel.border', 'tab.border', 'editorGroup.border', 'sideBar.border')
    || mix(paper, ink, 0.2);
  if (contrast(line, paper) < 1.35) line = mix(line, ink, 0.3);
  let lineSoft = pick('panel.border', 'sideBar.border', 'tab.border') || mix(paper, ink, 0.1);
  if (contrast(lineSoft, paper) >= contrast(line, paper) - 0.02) lineSoft = mix(paper, line, 0.55);

  const accentRaw = pick('focusBorder', 'button.background', 'activityBar.activeBorder', 'editorCursor.foreground', 'textLink.foreground')
    || (isLight ? { r: 0, g: 95, b: 184, a: 1 } : { r: 0, g: 120, b: 212, a: 1 });
  const accent = ensureContrast(over(accentRaw, paper), paper, 3.2);
  const accentLink = over(pick('textLink.foreground', 'textLink.activeForeground') || accent, paper);

  const sel = pick('editor.selectionBackground', 'list.activeSelectionBackground', 'editor.selectionHighlightBackground')
    || { r: accent.r, g: accent.g, b: accent.b, a: 0.3 };
  const codeBg = pick('textCodeBlock.background', 'editorWidget.background') || paper2;
  const hlBg = pick('editor.findMatchHighlightBackground', 'editor.findMatchBackground') || { r: accent.r, g: accent.g, b: accent.b, a: 0.22 };
  const hlLine = pick('editor.findMatchBackground', 'editor.findMatchBorder') || accent;

  const ansi = ANSI_COLOR_KEYS.map((k, i) => {
    const c = parseColor(colors[k]);
    return c ? hexOf(c) : ANSI_DEFAULT[i];
  });
  /* UI 语义色（--term-*）取 ANSI 对应位再做可读性收敛 */
  const ui = (idx) => cssOf(ensureContrast(parseColor(ansi[idx]) || parseColor(ANSI_DEFAULT[idx]), paper, 4.2));
  const termRed = ui(1), termGreen = ui(2), termOchre = ui(3), termBlue = ui(4), termPurple = ui(5), termSlate = pick('descriptionForeground') ? cssOf(ensureContrast(mix(inkSoft, paper, 0.15), paper, 4.2)) : ui(8);

  const shadow = isLight ? 'rgba(0,0,0,.16)' : 'rgba(0,0,0,.5)';
  const tokens = {
    '--bg': cssOf(bg),
    '--paper': cssOf(paper),
    '--paper-2': cssOf(paper2),
    '--sidebar': cssOf(bg),
    '--ink': cssOf(ink),
    '--ink-2': cssOf(ink2),
    '--ink-3': cssOf(inkSoft),
    '--ink-soft': cssOf(inkSoft),
    '--ink-faint': cssOf(inkFaint),
    '--line': cssOf(line),
    '--line-soft': cssOf(lineSoft),
    '--accent': cssOf(accent),
    '--accent-link': cssOf(accentLink),
    '--accent-bg': withAlpha(accent, kind === 'hc' ? 0.32 : 0.16),
    '--sel-bg': cssOf(sel),
    '--sel-ink': cssOf(ink),
    '--hl-bg': cssOf(hlBg),
    '--hl-line': cssOf(hlLine),
    '--note-bg': withAlpha(accentLink, 0.14),
    '--note-line': cssOf(accentLink),
    '--code-bg': cssOf(codeBg),
    '--shadow': shadow,
    '--term-red': termRed,
    '--term-blue': termBlue,
    '--term-green': termGreen,
    '--term-purple': termPurple,
    '--term-ochre': termOchre,
    '--term-slate': termSlate,
    '--reg-rw': termGreen,
    '--reg-ro': termBlue,
    '--reg-wo': termOchre,
    '--reg-special': termPurple,
    '--reg-rsvd': cssOf(lineSoft),
    '--reg-empty': cssOf(paper2),
    '--dock-board': cssOf(bg),
    '--panel-shadow': '0 0 0 1px ' + cssOf(lineSoft) + ',0 2px 8px ' + shadow,
    '--float-shadow': '0 0 0 1px ' + cssOf(lineSoft) + ',0 10px 28px ' + shadow,
    '--dialog-shadow': '0 0 0 1px ' + cssOf(lineSoft) + ',0 24px 64px ' + shadow,
    '--term-shadow': '0 -6px 18px ' + shadow + ',0 -1px 0 ' + cssOf(lineSoft),
    '--sf-shadow': '0 0 0 1px ' + cssOf(lineSoft) + ',0 10px 28px ' + shadow,
    '--sf-bg-veil': 'linear-gradient(' + withAlpha(bg, 0.88) + ',' + withAlpha(bg, 0.88) + ')'
  };
  const syntax = Object.assign({}, defaultSyntax(isLight), syntaxOf(t.tokenColors));
  const term = {
    background: cssOf(paper),
    foreground: cssOf(ink),
    cursor: cssOf(accent),
    cursorAccent: cssOf(paper),
    selectionBackground: cssOf(sel),
    ansi
  };
  return { id, label, labelZh, kind, hc, isLight, tokens, syntax, term, colors };
}

/* DigWriter palettes. Syntax scopes and ANSI colors inherit the audited Modern variants. */
function workbench(light) {
  const t = build(light ? 'light-modern' : 'dark-modern',
    light ? 'Workbench Light' : 'Workbench Dark', light ? '工程浅色' : '工程深色', light ? 'light' : 'dark');
  t.id = light ? 'workbench-light' : 'workbench-dark';
  const colors = light ? {
    bg:'#edf2f6', paper:'#ffffff', 'paper-2':'#f2f6fa', sidebar:'#f7f9fc', ink:'#1b2b3a',
    'ink-2':'#35495c', 'ink-3':'#526578', 'ink-soft':'#526578','ink-faint':'#63768a',
    line:'#ced9e1', 'line-soft':'#e0e7ee', accent:'#007264', 'accent-link':'#096ab5',
    'code-bg':'#f3f7fa','accent-bg':'#e1f3ef','sel-bg':'#ccebe5','on-accent':'#ffffff',
    'term-red':'#b83248','term-green':'#08735c','term-blue':'#1f63b7','term-purple':'#7146bb',
    'term-ochre':'#9b5500','term-slate':'#526578'
  } : {
    bg:'#0c131b',paper:'#141e29','paper-2':'#1c2937',sidebar:'#101923',ink:'#e2ebf3',
    'ink-2':'#c4d1df','ink-3':'#a5b8c9','ink-soft':'#a5b8c9','ink-faint':'#8499ad',
    line:'#344659','line-soft':'#263647',accent:'#56d9bb','accent-link':'#79bffe',
    'code-bg':'#0f1923','accent-bg':'#1c3c40','sel-bg':'#22555a','on-accent':'#08251f',
    'term-red':'#ff8d93','term-green':'#5bd8b1','term-blue':'#86bcff','term-purple':'#c3a2ff',
    'term-ochre':'#ffc574','term-slate':'#acbdd1'
  };
  for (const [key,value] of Object.entries(colors)) t.tokens['--'+key] = value;
  const shadow = light ? 'rgba(32,55,77,.1)' : 'rgba(0,6,16,.28)';
  const edge = '0 0 0 1px ' + (light ? colors.line : colors['line-soft']);
  const veil = withAlpha(parseColor(colors.bg),.88);
  Object.assign(t.tokens,{
    '--sel-ink':colors.ink,'--note-bg':withAlpha(parseColor(colors['accent-link']),.12),
    '--note-line':colors['accent-link'],'--reg-rw':colors['term-green'],'--reg-ro':colors['term-blue'],
    '--reg-wo':colors['term-ochre'],'--reg-special':colors['term-purple'],
    '--reg-rsvd':colors['line-soft'],'--reg-empty':colors['paper-2'],'--dock-board':colors.bg,
    '--shadow':shadow,'--panel-shadow':edge+',0 2px 5px '+shadow,
    '--sf-shadow':edge+',0 8px 22px '+shadow,'--float-shadow':edge+',0 10px 30px '+shadow,
    '--dialog-shadow':edge+',0 20px 60px '+shadow,'--term-shadow':'0 -4px 16px '+shadow,
    '--sf-bg-veil':'linear-gradient('+veil+','+veil+')'
  });
  Object.assign(t.term,{background:colors.paper,foreground:colors.ink,cursor:colors.accent,
    cursorAccent:colors.paper,selectionBackground:colors['sel-bg']});
  return t;
}

/* ---------- 输出 ---------- */
const HLJS = {
  comment: ['.hljs-comment', '.hljs-quote'],
  keyword: ['.hljs-keyword', '.hljs-selector-tag', '.hljs-literal', '.hljs-type', '.hljs-built_in'],
  string: ['.hljs-string', '.hljs-regexp', '.hljs-addition', '.hljs-attribute', '.hljs-meta .hljs-string'],
  number: ['.hljs-number', '.hljs-symbol', '.hljs-bullet', '.hljs-link', '.hljs-selector-attr', '.hljs-selector-pseudo'],
  function: ['.hljs-title', '.hljs-section', '.hljs-title.function_'],
  variable: ['.hljs-variable', '.hljs-template-variable', '.hljs-params'],
  type: ['.hljs-class .hljs-title', '.hljs-title.class_'],
  attr: ['.hljs-attr', '.hljs-property', '.hljs-selector-class', '.hljs-selector-id'],
  meta: ['.hljs-meta', '.hljs-doctag', '.hljs-tag'],
  invalid: ['.hljs-deletion']
};
const SLOT_TO_HLJS = { comment: 'comment', string: 'string', number: 'number', keyword: 'keyword', control: 'keyword', function: 'function', type: 'type', variable: 'variable', constant: 'number', tag: 'keyword', attr: 'attr', regexp: 'string', meta: 'meta', invalid: 'invalid' };

function emitCss(themes) {
  const out = [];
  out.push('/* ==========================================================================');
  out.push('   DigWriter 工程主题与 VS Code 官方内置配色（生成物，勿手改）');
  // 头部里绝不能出现星号斜杠组合（会提前闭合注释），路径用 [主题] 占位
  out.push('   来源：microsoft/vscode/extensions/[扩展]/themes/[主题].json（MIT）');
  out.push('   重新生成：node tools/build-vscode-themes.js');
  // 头部注释里不能出现注释定界符：CSS 不嵌套注释，内层闭合符会提前结束注释并把首个主题块吃掉。
  out.push('   每个主题一段，用 @theme:<id> 与 @end:<id> 注释标记；导出 HTML 按标记切片。');
  out.push('   ========================================================================== */');
  themes.forEach((t) => {
    out.push('');
    out.push('/* @theme:' + t.id + ' */');
    out.push('[data-theme="' + t.id + '"]{');
    out.push('  ' + Object.keys(t.tokens).map((k) => k + ':' + t.tokens[k]).join('; ') + ';');
    out.push('  ' + (t.isLight ? 'color-scheme:light' : 'color-scheme:dark') + ';');
    out.push('}');
    const s = t.syntax;
    const rule = (sel, color) => 'html[data-theme="' + t.id + '"] ' + sel;
    const lines = [];
    if (s.comment) lines.push(rule('.tok-com{color:' + s.comment.color + ';font-style:italic}'));
    if (s.keyword) lines.push(rule('.tok-kw{color:' + s.keyword.color + ';font-weight:600}'));
    if (s.string) lines.push(rule('.tok-str{color:' + s.string.color + '}'));
    if (s.number) lines.push(rule('.tok-num{color:' + s.number.color + '}'));
    if (s.type) lines.push(rule('.tok-pre{color:' + s.type.color + '}'));
    if (s.constant) lines.push(rule('.tok-sys{color:' + s.constant.color + '}'));
    Object.keys(HLJS).forEach((slot) => {
      const src = s[slot] || s[SLOT_TO_HLJS[slot]];
      if (!src) return;
      const sel = HLJS[slot].map((c) => 'html[data-theme="' + t.id + '"] ' + c).join(',');
      lines.push(sel + '{color:' + src.color + '}');
    });
    if (lines.length) out.push(lines.join('\n'));
    out.push('/* @end:' + t.id + ' */');
  });
  return out.join('\n') + '\n';
}

function emitJs(themes) {
  const rows = themes.map((t) => '  ' + JSON.stringify({
    id: t.id, label: t.label, labelZh: t.labelZh, kind: t.kind, hc: t.hc,
    light: t.isLight,
    terminal: t.term
  }));
  return '/* 生成物：工作台与 VS Code 内置主题注册表（勿手改）。' +
    '重新生成：node tools/build-vscode-themes.js */\n' +
    'window.SF_VSCODE_THEMES = [\n' + rows.join(',\n') + '\n];\n' +
    'window.SF_VSCODE_DEFAULT_THEME = "workbench-dark";\n';
}

const themes = META.map(([id, label, labelZh, kind]) => {
  try { return build(id, label, labelZh, kind); }
  catch (e) { console.error('skip ' + id + ': ' + e.message); return null; }
}).filter(Boolean);

themes.unshift(workbench(false), workbench(true));
// Evaluate the actual rounded CSS colour, not the unrounded mix from the
// source theme. Hover moves further from the foreground; a brightness filter
// would also lighten the lettering and could reduce legibility.
for (const {id,tokens} of themes) {
  const fill = parseColor(tokens['--accent']);
  const text = parseColor(tokens['--on-accent'] || (contrast(WHITE,fill) >= 4.5 ? '#ffffff' : '#000000'));
  const hover = mix(fill,lum(text) > lum(fill) ? BLACK : WHITE,0.1);
  tokens['--on-accent'] = cssOf(text);
  tokens['--accent-hover'] = cssOf(hover);
  if (Math.min(contrast(text,fill),contrast(text,parseColor(tokens['--accent-hover']))) < 4.5)
    throw Error('Review primary action contrast for '+id);
}
fs.writeFileSync(OUT_CSS, emitCss(themes), 'utf8');
fs.writeFileSync(OUT_JS, emitJs(themes), 'utf8');

const rows = themes.map((t) => {
  const paper = parseColor(t.tokens['--paper']);
  const soft = parseColor(t.tokens['--ink-soft']);
  return [t.id, t.kind, t.tokens['--bg'], t.tokens['--paper'], t.tokens['--accent'],
    'soft=' + contrast(soft, parseColor(t.tokens['--paper-2'])).toFixed(2),
    'ink=' + contrast(parseColor(t.tokens['--ink']), paper).toFixed(2),
    'syntax=' + Object.keys(t.syntax).length].join(' ');
});
console.log(rows.join('\n'));
console.log('css=' + fs.statSync(OUT_CSS).size + 'B js=' + fs.statSync(OUT_JS).size + 'B themes=' + themes.length);
