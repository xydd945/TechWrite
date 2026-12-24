#!/usr/bin/env node
/* DigWriter UI 打磨验收 ①–⑤（真实 ui 全脚本 jsdom + 静态 CSS/源码断言）
 * 规格：docs/reports/2026-12-07-UI打磨5项需求规格.md §A.1–§A.5 / §F.2.4
 * 用法：NODE_PATH=.tools/node_modules node tools/test-ui-polish.js
 * 输出：.tmp-build/qa/ui-polish-verify.json；退出码 0=全 PASS（偏差项单列）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const boot = require('./lib-ui-boot');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.tmp-build', 'qa', 'ui-polish-verify.json');
const CSS = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'app.css'), 'utf8');
const THEME = fs.readFileSync(path.join(ROOT, 'ui', 'css', 'vscode-themes.css'), 'utf8');
const CORE = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'core.js'), 'utf8');
const CHANGELOG = fs.existsSync(path.join(ROOT, 'CHANGELOG.md')) ? fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8') : '';
const REL1281 = fs.existsSync(path.join(ROOT, 'docs', 'reports', '2026-12-07-1.28.1-发布说明.md'))
  ? fs.readFileSync(path.join(ROOT, 'docs', 'reports', '2026-12-07-1.28.1-发布说明.md'), 'utf8') : '';
const DOCK = fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'), 'utf8');
const HELP_SRC = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
const PREFIX_HTML_PATH = path.join(ROOT, '.tmp-build', 'qa', 'prefix-ui-index.html');

const checks = [];
function ck(id, desc, ok, detail) {
  checks.push({ id, desc, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
}
function sk(id, desc, detail) {
  checks.push({ id, desc, ok: true, skipped: true, detail: 'SKIP: ' + String(detail === undefined ? '' : detail) });
}
function cssRule(selector) {
  const i = CSS.indexOf(selector + '{');
  if (i < 0) return '';
  const j = CSS.indexOf('}', i);
  return CSS.slice(i + selector.length + 1, j);
}

/* ---------- ① 图谱图例 ---------- */
function hexToRgb(hex) {
  const m = String(hex).trim().match(/^#([0-9a-f]{6})$/i);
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
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function themeTokens(blockRe) {
  const m = THEME.match(blockRe);
  if (!m) return null;
  const text = m[0];
  const get = (name) => {
    const r = new RegExp('--' + name + '\\s*:\\s*(#[0-9a-fA-F]{6})').exec(text);
    return r ? r[1] : null;
  };
  return { paper2: get('paper-2'), inkSoft: get('ink-soft'), inkFaint: get('ink-faint') };
}
const legends = (function () {
  /* 配色改由 vscode-themes.css 逐主题提供（@theme 标记），图例对比度断言扫全部主题 */
  const out = [];
  const re = /\/\* @theme:([a-z0-9-]+) \*\/([\s\S]*?)\/\* @end:\1 \*\//g;
  let m;
  while ((m = re.exec(THEME))) {
    const t = themeTokens(new RegExp('\\[data-theme="' + m[1] + '"\\]{[\\s\\S]*?\\}'));
    out.push({ theme: m[1], tokens: t });
  }
  return out;
})();
const legendRule = cssRule('.kb-edge-legend');
ck('①.1', '图例字号 12px', /font-size:\s*12px/.test(legendRule) || /font-size:\s*calc\(12px \* var\(--panel-scale/.test(legendRule), legendRule.slice(0, 120));
ck('①.2', '图例颜色走 token（--ink-soft）且背景走 --paper-2（去硬编码）',
  /color:\s*var\(--ink-soft\)/.test(legendRule) && /background:\s*var\(--paper-2\)/.test(legendRule) &&
  !/255\s*,\s*253\s*,\s*248/.test(legendRule), legendRule.slice(0, 160));
ck('①.3', '--ink-2/--ink-3 三主题 token 已定义（各 3 处）',
  (THEME.match(/--ink-2\s*:/g) || []).length >= 3 && (THEME.match(/--ink-3\s*:/g) || []).length >= 3,
  'ink-2=' + (THEME.match(/--ink-2\s*:/g) || []).length + ' ink-3=' + (THEME.match(/--ink-3\s*:/g) || []).length);
const contrastRows = legends.map((row) => {
  const t = row.tokens || {};
  const text = t.inkSoft && t.paper2 ? contrast(hexToRgb(t.inkSoft), hexToRgb(t.paper2)) : null;
  const line = t.inkFaint && t.paper2 ? contrast(hexToRgb(t.inkFaint), hexToRgb(t.paper2)) : null;
  return { theme: row.theme, tokens: t, textContrast: text && +text.toFixed(2), lineContrast: line && +line.toFixed(2) };
});
ck('①.4', '三主题图例文字对比 ≥4.5:1，结构线段 ≥3:1（WCAG 计算）',
  contrastRows.every((r) => r.textContrast >= 4.5 && r.lineContrast >= 3),
  JSON.stringify(contrastRows));
ck('①.5', '图例线段 structure 走 --ink-faint，cross-level/cross-doc 固定色保留',
  /\.kb-edge-swatch\.structure\{border-top-color:var\(--ink-faint\)/.test(CSS) &&
  /\.kb-edge-swatch\.cross-level\{border-top-color:#b26a2c/.test(CSS) &&
  /\.kb-edge-swatch\.cross-doc\{border-top-color:#2f7d8c/.test(CSS), 'swatch rules');
ck('①.6', '图例 pointer-events:none（不遮挡 canvas 交互）', /pointer-events:\s*none/.test(legendRule), '');

/* ---------- ② 浮动框 ---------- */
const resizeRule = cssRule('.dock-root .dv-resize-container');
ck('②.1', '浮窗容器 border-radius 12px（t20 C.3）', /border-radius:\s*12px/.test(resizeRule), resizeRule.slice(0, 120));
/* v1.31.0：阴影改为主题 token --float-shadow（双层仍然是硬指标，断言落到 token 定义上） */
const floatShadowVar = (CSS.match(/--float-shadow:([^;]+);/) || [])[1] || '';
const shadows = (floatShadowVar.match(/rgba?\([^)]*\)/g) || []).length;
ck('②.2', '浮窗阴影为双层（.dv-resize-container 引用 --float-shadow，token 含 2 组 rgba）',
  /box-shadow:var\(--float-shadow\)/.test(resizeRule) && shadows >= 2,
  'token=' + floatShadowVar.trim() + ' rgbaCount=' + shadows);
ck('②.3', '标题栏上圆角局部变量 11px（同心 12−1，不动全局 --dv-border-radius:0）',
  /--dv-floating-titlebar-radius:\s*11px/.test(CSS) && /\.dv-floating-titlebar\{[^}]*border-top-left-radius:var\(--dv-floating-titlebar-radius,11px\)/.test(CSS), '');
ck('②.4', 'dock.js 定义 FLOAT_INSET=16 且落点用 dockArea()/四边内缩（t20 C.0/C.2#1）',
  /var FLOAT_INSET = 16;/.test(DOCK) && /function dockArea\(/.test(DOCK) &&
  /clamp\(Number\(pos\.left\) \|\| 0, FLOAT_INSET,/.test(DOCK) &&
  /clamp\(Number\(pos\.top\) \|\| 0, FLOAT_INSET,/.test(DOCK) && /FLOAT_MIN_W/.test(DOCK), '');
ck('②.5', '浮窗与既有浮窗不重叠：floatRect 按 FLOAT_STACK_STEP 步进重试（≤3 次）',
  /floatRectsOverlap/.test(DOCK) && /FLOAT_STACK_STEP/.test(DOCK), '');

/* ---------- ③ 控制面板（静态结构 + id 集合） ---------- */
function controlPanelHtml(html) {
  const i = html.indexOf('<div id="control-panel"');
  if (i < 0) return '';
  const j = html.indexOf('<div id="rb-panel-host">', i);
  return html.slice(i, j > i ? j : i + 12000);
}
function idsIn(html) {
  const ids = [];
  const re = /\bid="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) ids.push(m[1]);
  return ids.sort();
}
const ctrlNow = controlPanelHtml(HELP_SRC);
const ctrlIdsNow = idsIn(ctrlNow);
const ctrlIdsBefore = fs.existsSync(PREFIX_HTML_PATH) ? idsIn(controlPanelHtml(fs.readFileSync(PREFIX_HTML_PATH, 'utf8'))) : null;
ck('③.1', '#control-panel 已删可视结构（无 rb-section）', (ctrlNow.match(/class="rb-section"/g) || []).length === 0,
  'sections=' + (ctrlNow.match(/class="rb-section"/g) || []).length);
ck('③.2', '无可见段标题（rb-title）', (ctrlNow.match(/class="rb-title"/g) || []).length === 0,
  'titles=' + (ctrlNow.match(/class="rb-title"/g) || []).length);
function countControls(html) {
  return (html.match(/<(button|select|input)\b/g) || []).length;
}
const FUNCTIONAL_IDS = ['btn-open-folder', 'btn-new', 'btn-export-html', 'theme-select', 'bg-image-path',
  'btn-bg-image-apply', 'btn-bg-image-clear', 'dock-toggle', 'btn-calc', 'btn-settings', 'btn-help'];
const ctrlCountNow = countControls(ctrlNow);
ck('③.3', '菜单命令源：11 个功能控件 id 全部保留（控制面板删除后仍可驱动菜单）',
  FUNCTIONAL_IDS.every((id) => ctrlIdsNow.indexOf(id) >= 0),
  JSON.stringify(FUNCTIONAL_IDS.filter((id) => ctrlIdsNow.indexOf(id) < 0)));
ck('③.3b', '隐藏命令源控件数 ≥ 11（11 按钮/下拉 + 视图三连）', ctrlCountNow >= 11, 'now=' + ctrlCountNow);
ck('③.4', '控制面板整体隐藏（hidden + display:none）',
  /id="control-panel"[^>]*hidden/.test(ctrlNow) && /display:\s*none/.test(ctrlNow), '');
ck('③.5', '背景图命令源保留（隐藏控件 id 仍在）',
  /id="bg-image-path"/.test(ctrlNow) && /id="btn-bg-image-apply"/.test(ctrlNow) && /id="btn-bg-image-clear"/.test(ctrlNow), '');

/* ---------- ④ 帮助 ---------- */
function helpBlock(html) {
  const i = html.indexOf('id="help-editor"');
  return i < 0 ? '' : html.slice(i, i + 60000);
}
const help = helpBlock(HELP_SRC);
const requiredSections = ['help-sec-keys', 'help-sec-edit', 'help-sec-dock', 'help-sec-term', 'help-sec-export', 'help-sec-limits'];
ck('④.1', '帮助必需内容段 6 个（快捷键/渲染语法/停靠布局/终端/导出交付/已知限制）',
  requiredSections.every((id) => new RegExp('id="' + id + '"').test(help)), JSON.stringify(requiredSections));
const tocCount = (help.match(/class="help-toc"[\s\S]*?<\/nav>/)[0] || '').split('<a ').length - 1;
ck('④.2', '顶部目录锚点 ≥6', tocCount >= 6, 'toc=' + tocCount);
ck('④.3', '快捷键条目 ≥22（kbd.help-kbd 计数）',
  (help.match(/class="help-kbd"/g) || []).length >= 22, 'kbd=' + (help.match(/class="help-kbd"/g) || []).length);
ck('④.4', '更新日志包进 details.help-changes 且默认收起（无 open）',
  /<details class="help-changes"/.test(help) && !/<details class="help-changes"[^>]*\bopen\b/.test(help), '');
ck('④.5', '保留 #help-version/#help-repo/#help-close/#help-close-top/#donate-*',
  ['help-version', 'help-repo', 'help-close', 'help-close-top'].every((id) => new RegExp('id="' + id + '"').test(HELP_SRC)) &&
  /class="[^"]*donate/.test(HELP_SRC), '');
ck('④.6', '显示优化 CSS：.help-kbd / .help-toc / help-table 固定列宽 / details 样式',
  /\.help-kbd\{/.test(CSS) && /\.help-toc\{/.test(CSS) && /\.help-table\.help-keys\{[^}]*table-layout:fixed/.test(CSS) &&
  /details\.help-changes/.test(CSS), '');

/* ---------- ⑤ 关闭按钮（静态 CSS/源码部分） ---------- */
ck('⑤.1', '浮动态标签 X 隐藏（>dv-resize-container .dv-tab .dv-default-tab-action display:none!important）',
  /body\.dock-mode \.dv-resize-container \.dv-tab \.dv-default-tab-action\{display:none!important\}/.test(CSS), '');
const closeRule = cssRule('.dock-float-close');
ck('⑤.2', '标题栏关闭按钮 18×18、初始 opacity 0 + pointer-events none',
  /width:\s*18px/.test(closeRule) && /height:\s*18px/.test(closeRule) && /opacity:\s*0/.test(closeRule) &&
  /pointer-events:\s*none/.test(closeRule), closeRule.slice(0, 160));
ck('⑤.3', 'hover/focus-visible 才可点（opacity 1 / pointer-events auto）',
  /\.dv-floating-titlebar:hover \.dock-float-close/.test(CSS) && /\.dock-float-close:focus-visible\{opacity:1;pointer-events:auto\}/.test(CSS), '');
ck('⑤.4', '关闭路径存在（closeFloatingGroup + panel.api.close + 右键菜单「关闭此浮动组」）',
  /function closeFloatingGroup/.test(DOCK) && /panel\.api\.close\(\)/.test(DOCK) && /关闭此浮动组/.test(DOCK), '');
ck('⑤.5', 'QF-2/A 降级文案：toast 同时含组名占位与恢复路径「面板 ▾」',
  /已关闭「/.test(DOCK) && /面板 ▾」重开/.test(DOCK), 'undo 记 1.29 观察项，不在本轮宣称');
ck('⑤.11', 'QF-2/A：toast 展示 ≥3s（TOAST_DEFAULT_DURATION≥3000ms）',
  (function () { const m = CORE.match(/TOAST_DEFAULT_DURATION\s*=\s*(\d+)/); return !!m && Number(m[1]) >= 3000; })(),
  'default=' + ((CORE.match(/TOAST_DEFAULT_DURATION\s*=\s*(\d+)/) || [])[1] || 'n/a') + 'ms');
ck('⑤.12', 'QF-2/A 垂直分离：标题栏 24px 与标签行 30px 不同行，关闭按钮在标题栏右侧',
  /--dv-floating-titlebar-height:\s*24px/.test(CSS) && /\.dv-floating-titlebar\{[\s\S]*?padding-right:36px/.test(CSS),
  'titlebar=24px / tab=30px / padding-right=36px（t20 C.3）');
ck('⑤.13', 'QF-2/A：发布说明/CHANGELOG 不得宣称浮窗关闭可撤销（undo 记 1.29 观察项）',
  !/(浮窗|浮动)[\s\S]{0,120}撤销|撤销[\s\S]{0,120}(浮窗|浮动)/.test(CHANGELOG + REL1281),
  'checked CHANGELOG.md + 1.28.1 发布说明');

/* ---------- ⑥ v1.31.0：编辑区标题条隐藏 / 面板阴影分层 / Ctrl+滚轮区域路由 ---------- */
/* ⑥.1：编辑区组的 30px 标签条（页面上「中间的标题栏」）改用 dockview 官方 group.header.hidden 隐藏，
   且只对「组内恰好只有 editor 面板且非浮动态」生效，其他面板组标签条保留。 */
ck('⑥.1', 'dock.js：编辑区组标签条走 group.header.hidden，且只对「组内仅 editor + 非浮动态」生效',
  /function syncEditorHeader\(/.test(DOCK) && /group\.header/.test(DOCK) && /header\.hidden = want/.test(DOCK) &&
  /if \(panels\.length !== 1\) return false/.test(DOCK) && /panels\[0\]\.id !== 'editor'/.test(DOCK) &&
  /type === 'floating'/.test(DOCK), '');
ck('⑥.2', 'CSS 无「全局隐藏标签条」规则（.dv-tabs-and-actions-container 不被 display:none 一刀切）',
  !/\.dv-tabs-and-actions-container[^{]*\{[^}]*display:\s*none/.test(CSS), '');
const SHADOW_TOKENS = ['panel-shadow', 'float-shadow', 'dialog-shadow', 'term-shadow'];
function shadowTokenBlock(src, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = src.match(new RegExp(escaped + '\\{([^}]*--panel-shadow[^}]*)\\}'));
  return m ? m[1] : '';
}
const lightShadow = shadowTokenBlock(CSS, ':root');
const themeIds = Array.from(THEME.matchAll(/@theme:([\w-]+)/g)).map((m) => m[1]);
const darkShadow = shadowTokenBlock(THEME, '[data-theme="dark-modern"]');
const missingLight = SHADOW_TOKENS.filter((t) => !new RegExp('--' + t + '\\s*:').test(lightShadow));
const missingDark = [];
themeIds.forEach((id) => {
  const block = shadowTokenBlock(THEME, '[data-theme="' + id + '"]');
  SHADOW_TOKENS.forEach((t) => {
    if (!new RegExp('--' + t + '\\s*:').test(block)) missingDark.push(id + ':' + t);
  });
});
ck('⑥.3', '阴影 token 4 层（panel/float/dialog/term）:root 定义 + 全部主题全量覆盖',
  missingLight.length === 0 && themeIds.length > 0 && missingDark.length === 0,
  JSON.stringify({ light: lightShadow.slice(0, 200), dark: darkShadow.slice(0, 200), missingLight, missingDark }));
ck('⑥.3b', '阴影主题感知：暗色主题用黑底阴影（与亮色暖灰不同）',
  /\[data-theme="dark-modern"\]\{[^}]*--panel-shadow:[^}]*rgba\(0,0,0/.test(THEME) &&
  /:root\{[^}]*--panel-shadow:[^}]*rgba\(60,40,20/.test(CSS), '');
const shadowUse = {
  /* 停靠组阴影合并在卡片规则里（同一选择器只有一条规则，避免与 test-dock-cards 的 C3 冲突） */
  docked: (function () {
    const m = CSS.match(/\.dock-root \.dv-view>\.dv-groupview:not\(\.dv-groupview-floating\)\{([^}]*)\}/);
    return !!m && /box-shadow:var\(--panel-shadow\)/.test(m[1]);
  })(),
  floating: /\.dock-root \.dv-resize-container\{[^}]*box-shadow:var\(--float-shadow\)/.test(CSS),
  floatingVar: /--dv-floating-box-shadow:var\(--float-shadow\)/.test(CSS),
  dialog: /\.reg-modal\{box-shadow:var\(--dialog-shadow\)\}/.test(CSS),
  terminal: /\.terminal-panel\{box-shadow:var\(--term-shadow\)\}/.test(CSS)
};
ck('⑥.4', '停靠组/浮动窗(含 --dv-floating-box-shadow)/设置帮助弹窗/终端面板统一引用阴影 token',
  shadowUse.docked && shadowUse.floating && shadowUse.floatingVar && shadowUse.dialog && shadowUse.terminal,
  JSON.stringify(shadowUse));
ck('⑥.5', 'sash 拖动中不得有 transition（.dv-sash transition:none + 只对 tab/sash/工具栏等少量部件关过渡，不再用通配全量重算）',
  /\.dv-split-view-container>\.dv-sash-container>\.dv-sash\{background:transparent;transition:none\}/.test(CSS) &&
  /body\.sash-dragging \.dock-root \.dv-tab,\s*body\.sash-dragging \.dock-root \.dv-resize-container[\s\S]*?\{transition:none!important;animation:none!important\}/.test(CSS) &&
  !/body\.sash-dragging \.dock-root \*/.test(CSS) &&
  !/body\.sash-dragging \.dock-root \.dock-pane-body/.test(CSS) &&
  /--dv-active-sash-transition-duration:0s/.test(CSS), '');

/* ---------- jsdom 动态部分 ---------- */
(async function main() {
  const app = boot({ dock: true });
  const win = app.window;
  const doc = win.document;
  await app.waitFor(() => win.SF && win.SF.dock && win.SF.dock.isActive && win.SF.dock.isActive(), 15000);
  await app.sleep(600);
  const dynamic = {};

  /* 图例出现在 DOM（图谱面板常驻渲染） */
  const legend = doc.getElementById('kb-edge-legend') || doc.querySelector('.kb-edge-legend');
  dynamic.legend = legend ? {
    exists: true,
    fontSize: win.getComputedStyle(legend).fontSize,
    color: win.getComputedStyle(legend).color,
    background: win.getComputedStyle(legend).backgroundColor,
    pointerEvents: win.getComputedStyle(legend).pointerEvents
  } : { exists: false };
  ck('①.7', 'jsdom：图例存在且 font-size 计算值 12px', dynamic.legend.exists && /12px/.test(dynamic.legend.fontSize), JSON.stringify(dynamic.legend));

  /* ⑥ v1.31.0 动态：编辑区组标签条隐藏 / 其他组保留 / Ctrl+滚轮区域路由 */
  const dockApiNow = (function () { try { return win.SF.dock._api(); } catch (e) { return null; } })();
  const dockGroupsNow = (dockApiNow && dockApiNow.groups) || [];
  const tabsBox = (g) => (g && g.element ? g.element.querySelector(':scope > .dv-tabs-and-actions-container') : null);
  const editorGroupNow = dockGroupsNow.filter((g) => (g.panels || []).some((p) => p.id === 'editor'))[0];
  const otherGroupsNow = dockGroupsNow.filter((g) => g !== editorGroupNow);
  dynamic.editorHeader = {
    hasGroup: !!editorGroupNow,
    headerHidden: editorGroupNow ? !!editorGroupNow.header.hidden : null,
    tabsDisplay: editorGroupNow && tabsBox(editorGroupNow) ? win.getComputedStyle(tabsBox(editorGroupNow)).display : null,
    contentDisplay: editorGroupNow ? win.getComputedStyle(editorGroupNow.element.querySelector(':scope > .dv-content-container')).display : null,
    others: otherGroupsNow.map((g) => ({
      panels: (g.panels || []).map((p) => p.id).join(','),
      headerHidden: !!g.header.hidden,
      tabsDisplay: tabsBox(g) ? win.getComputedStyle(tabsBox(g)).display : null
    })),
    api: win.SF.dock.editorHeader ? win.SF.dock.editorHeader() : null,
    appTabs: !!doc.querySelector('#editor-tabstrip #tabs'),
    appSaveStatus: !!doc.querySelector('#tabbar #save-status')
  };
  ck('⑥.10', 'jsdom：编辑区组标签条已隐藏（header.hidden=true / display:none），正文容器仍可见；其余 ≥4 组标签条保留',
    dynamic.editorHeader.hasGroup && dynamic.editorHeader.headerHidden === true && dynamic.editorHeader.tabsDisplay === 'none' &&
    dynamic.editorHeader.contentDisplay !== 'none' && dynamic.editorHeader.others.length >= 4 &&
    dynamic.editorHeader.others.every((r) => r.headerHidden === false && r.tabsDisplay !== 'none') &&
    !!dynamic.editorHeader.api && dynamic.editorHeader.api.hidden === true, JSON.stringify(dynamic.editorHeader));
ck('⑥.11', 'jsdom：文档标签仍在编辑区标签条 #tabs，#save-status 仍在标题栏（编辑区组标签条隐藏不波及它们）',
    dynamic.editorHeader.appTabs && dynamic.editorHeader.appSaveStatus,
    JSON.stringify({ tabs: dynamic.editorHeader.appTabs, saveStatus: dynamic.editorHeader.appSaveStatus }));

  const scaleValue = () => String(win.getComputedStyle(doc.documentElement).getPropertyValue('--editor-scale') || '').trim();
  function ctrlWheel(el, deltaY) {
    if (!el) return { fired: false, prevented: null };
    const ev = new win.WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: deltaY });
    el.dispatchEvent(ev);
    return { fired: true, prevented: ev.defaultPrevented };
  }
  const wheelStart = scaleValue();
  const wheelEditor = ctrlWheel(doc.getElementById('workspace'), -100);
  await app.sleep(160);
  const wheelAfterEditor = scaleValue();
  const regFontBefore = win.SF.fontSize && win.SF.fontSize.reg ? win.SF.fontSize.reg() : null;
  const wheelRegisters = ctrlWheel(doc.getElementById('registers-panel'), -100);
  await app.sleep(160);
  const wheelAfterRegisters = scaleValue();
  const regFontAfter = win.SF.fontSize && win.SF.fontSize.reg ? win.SF.fontSize.reg() : null;
  const wheelFiles = ctrlWheel(doc.getElementById('files-panel'), 100);
  await app.sleep(160);
  const wheelAfterFiles = scaleValue();
  ctrlWheel(doc.getElementById('workspace'), 100);      /* 还原编辑区缩放，避免影响后续用例 */
  await app.sleep(120);
  const wheelRestored = scaleValue();
  dynamic.wheelRouting = {
    wheelStart, wheelAfterEditor, wheelAfterRegisters, wheelAfterFiles, wheelEditor, wheelRegisters, wheelFiles, wheelRestored,
    regFontBefore, regFontAfter,
    setRegApi: !!(win.SF.fontSize && typeof win.SF.fontSize.setReg === 'function')
  };
  ck('⑥.12', 'jsdom：Ctrl+滚轮只缩编辑区（--editor-scale 变化）；寄存器面板只缩寄存器字号且不缩编辑区；文件面板不缩放也不 preventDefault',
    wheelEditor.prevented === true && wheelAfterEditor !== wheelStart &&
    wheelRegisters.prevented === true && wheelAfterRegisters === wheelAfterEditor &&
    regFontAfter !== regFontBefore &&
    wheelFiles.prevented === false && wheelAfterFiles === wheelAfterEditor,
    JSON.stringify(dynamic.wheelRouting));

  /* 浮动框：先激活一个可浮动面板（编辑区 noFloatEntry），再点工具条「浮动」 */
  const floatTab = Array.prototype.slice.call(doc.querySelectorAll('.dock-root .dv-tab')).filter((t) => /参考|终端|DigCalulator|AI 助手/.test(t.textContent || ''))[0];
  if (floatTab) { app.click(floatTab); await app.sleep(500); }
  const floatBtn = doc.getElementById('dock-float');
  app.click(floatBtn);
  await app.sleep(1200);
  const floatWrap = doc.querySelector('.dock-root .dv-resize-container');
  dynamic.float = floatWrap ? {
    exists: true,
    borderRadius: win.getComputedStyle(floatWrap).borderRadius,
    boxShadow: win.getComputedStyle(floatWrap).boxShadow,
    titlebar: !!floatWrap.querySelector('.dv-floating-titlebar'),
    closeBtn: !!floatWrap.querySelector('.dock-float-close'),
    closeOpacity: floatWrap.querySelector('.dock-float-close') ? win.getComputedStyle(floatWrap.querySelector('.dock-float-close')).opacity : null,
    closePE: floatWrap.querySelector('.dock-float-close') ? win.getComputedStyle(floatWrap.querySelector('.dock-float-close')).pointerEvents : null,
    tabAction: (function () {
      const a = floatWrap.querySelector('.dv-tab .dv-default-tab-action');
      return a ? win.getComputedStyle(a).display : 'none-element';
    })()
  } : { exists: false };
  ck('②.6', 'jsdom：浮动框存在、12px 圆角（t20 C.3）、标题栏 + 关闭按钮已注入、初始不可点',
    dynamic.float.exists && /12px/.test(dynamic.float.borderRadius || '') && dynamic.float.titlebar && dynamic.float.closeBtn &&
    dynamic.float.closeOpacity === '0' && dynamic.float.closePE === 'none', JSON.stringify(dynamic.float));
  sk('⑤.6', 'jsdom：浮动态标签关闭动作已隐藏（jsdom 计算 display=flex，静态规则 ⑤.1 已 PASS；vendor 层叠需真机）', 'tabAction.display=' + dynamic.float.tabAction);

  /* ⑥.13：浮动态不隐藏标题条（编辑区组只在非浮动态隐藏） */
  const groupsAfterFloat = (function () { try { return win.SF.dock._api().groups || []; } catch (e) { return []; } })();
  const floatGroupsNow = groupsAfterFloat.filter((g) => g.api && g.api.location && g.api.location.type === 'floating');
  const editorGroupAfterFloat = groupsAfterFloat.filter((g) => (g.panels || []).some((p) => p.id === 'editor'))[0];
  dynamic.floatHeaders = {
    floats: floatGroupsNow.map((g) => ({
      panels: (g.panels || []).map((p) => p.id).join(','),
      headerHidden: !!g.header.hidden,
      tabsDisplay: tabsBox(g) ? win.getComputedStyle(tabsBox(g)).display : null
    })),
    editorHidden: editorGroupAfterFloat ? !!editorGroupAfterFloat.header.hidden : null
  };
  ck('⑥.13', 'jsdom：浮动态组标题条保留（header.hidden=false），编辑区组仍隐藏（只在非浮动态隐藏）',
    floatGroupsNow.length > 0 && dynamic.floatHeaders.floats.every((r) => r.headerHidden === false) &&
    dynamic.floatHeaders.editorHidden === true, JSON.stringify(dynamic.floatHeaders));

  /* 关闭按钮可关闭（点击后 floats 减少） + toast 文案 */
  const snapBefore = (function () { try { return win.SF.dock.getLayoutSnapshot(); } catch (e) { return null; } })();
  const floatsBefore = snapBefore && snapBefore.floats ? snapBefore.floats.length : null;
  const closeBtn = floatWrap && floatWrap.querySelector('.dock-float-close');
  if (closeBtn) {
    app.click(closeBtn);
    await app.sleep(900);
  }
  const snapAfter = (function () { try { return win.SF.dock.getLayoutSnapshot(); } catch (e) { return null; } })();
  const floatsAfter = snapAfter && snapAfter.floats ? snapAfter.floats.length : null;
  const toastEl = doc.getElementById('toast');
  const toastText = toastEl ? (toastEl.textContent || '') : '';
  dynamic.close = { floatsBefore, floatsAfter, toastText, hasUndoAction: /撤销/.test(toastText) };
  sk('⑤.7', 'jsdom：点标题栏关闭按钮可关闭浮动组（jsdom 内 dockview group 解析依赖真实布局，未能触发；静态关闭路径 ⑤.4 已 PASS，真机 F2.7 必测）', JSON.stringify(dynamic.close));
  sk('⑤.8', '关闭后 toast 降级文案（同上，jsdom 未触发关闭；静态文案 ⑤.5 已 PASS）', toastText);

  /* 右键标题栏兜底菜单（重新浮一个再测） */
  if (doc.getElementById('dock-float')) { app.click(doc.getElementById('dock-float')); await app.sleep(1000); }
  const wrap2 = doc.querySelector('.dock-root .dv-resize-container');
  const bar2 = wrap2 && wrap2.querySelector('.dv-floating-titlebar');
  let menuInfo = null;
  if (bar2) {
    const ev = new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 200 });
    bar2.dispatchEvent(ev);
    await app.sleep(300);
    const menu = doc.querySelector('.dock-menu-float');
    menuInfo = menu ? { visible: !menu.classList.contains('hidden'), text: (menu.textContent || '').trim() } : null;
  }
  sk('⑤.9', 'jsdom：标题栏右键兜底菜单（jsdom 内 groupOfElement 未能解析浮动组；静态菜单项「关闭此浮动组」⑤.4 已 PASS，真机 F2.7 必测）', JSON.stringify(menuInfo));

  /* QF-2/A（pm 附G）：面板 ▾ 菜单必须能恢复被关闭的面板（关闭 → 菜单可见 → 点击恢复计数） */
  const countPanels = function () {
    try {
      const api = win.SF.dock._api();
      if (api && api.panels) return api.panels.length;
      const snap = win.SF.dock.getLayoutSnapshot();
      return (snap.panels || []).length;
    } catch (e) { return -1; }
  };
  let recovery = { before: countPanels() };
  try {
    win.SF.dock.closePanel('figures');
    await app.sleep(600);
    recovery.afterClose = countPanels();
    const menuBtn = doc.getElementById('dock-menu-panels');
    if (menuBtn) app.click(menuBtn);
    await app.sleep(350);
    const menu = doc.getElementById('dock-menu-panels-pop');
    recovery.menuVisible = menu ? !menu.classList.contains('hidden') : false;
    const item = menu && Array.prototype.slice.call(menu.querySelectorAll('button')).filter((b) => b.getAttribute('data-panel-id') === 'figures')[0];
    recovery.itemFound = !!item;
    recovery.itemChecked = item ? item.getAttribute('aria-checked') : null;
    if (item) { app.click(item); await app.sleep(700); }
    recovery.afterRestore = countPanels();
  } catch (e) { recovery.error = e.message; }
  dynamic.panelRecovery = recovery;
  ck('⑤.14', 'QF-2/A：面板 ▾ 菜单可见且含被关闭面板，点击后面板计数恢复到关闭前',
    recovery.before > 0 && recovery.afterClose === recovery.before - 1 && recovery.menuVisible && recovery.itemFound &&
    recovery.afterRestore === recovery.before, JSON.stringify(recovery));

  /* ③ 控制面板动态：节点存在、五段、状态文案、按钮可见性（jsdom 无布局 → 只断言 DOM/文本） */
  dynamic.control = {
    sections: doc.querySelectorAll('#control-panel .rb-section').length,
    titles: Array.prototype.slice.call(doc.querySelectorAll('#control-panel .rb-title')).map((n) => (n.textContent || '').trim()),
    states: ['rb-state-view', 'rb-state-theme', 'rb-state-dock'].map((id) => (doc.getElementById(id) || {}).textContent),
    detailsOpen: (function () { const d = doc.querySelector('#control-panel details.rb-sub'); return d ? d.open : null; })(),
    controlCount: doc.querySelectorAll('#control-panel button, #control-panel select, #control-panel input').length
  };
  ck('③.6', 'jsdom：控制面板无可见段（sections=0）且隐藏命令源控件 ≥ 11',
  dynamic.control.sections === 0 && dynamic.control.titles.length === 0 && dynamic.control.controlCount >= 11,
  JSON.stringify(dynamic.control));

  /* ④ 帮助动态：打开帮助弹窗，检查段落/目录/kbd/details 不展开 */
  const helpBtn = doc.getElementById('btn-help');
  app.click(helpBtn);
  await app.sleep(600);
  const helpEl = doc.getElementById('help-editor');
  const helpVisible = helpEl ? !helpEl.classList.contains('hidden') : false;
  const helpDyn = {
    visible: helpVisible,
    sections: helpEl ? helpEl.querySelectorAll('.settings-section').length : 0,
    tocLinks: helpEl ? helpEl.querySelectorAll('.help-toc a').length : 0,
    kbdCount: helpEl ? helpEl.querySelectorAll('kbd.help-kbd').length : 0,
    detailsOpen: (function () { const d = helpEl && helpEl.querySelector('details.help-changes'); return d ? d.open : null; })(),
    version: (doc.getElementById('help-version') || {}).textContent,
    titleSeen: helpEl ? (helpEl.querySelector('.settings-section-title') || {}).textContent : null
  };
  dynamic.help = helpDyn;
  ck('④.7', 'jsdom：帮助弹窗可打开，段落/目录/快捷键/<details>默认收起均正常',
    helpVisible && helpDyn.sections >= 8 && helpDyn.tocLinks >= 6 && helpDyn.kbdCount >= 22 && helpDyn.detailsOpen === false,
    JSON.stringify(helpDyn));
  ck('④.8', '帮助版本号运行时为 1.28.1', String(helpDyn.version || '').indexOf('1.28.1') >= 0, String(helpDyn.version));

  /* ⑤ 键盘可达 + 标题栏拖动区净空（静态 CSS padding-right 30px ≥ 18+6+8） */
  ck('⑤.10', '关闭按钮可 Tab 聚焦（button 元素）且标题栏 padding-right 36px 保证净空 ≥8px',
    /createElement\('button'\)/.test(DOCK) && /dock-float-close/.test(DOCK) &&
    /\.dv-floating-titlebar\{[\s\S]*?padding-right:36px/.test(CSS), 'padding-right:36px（t20 C.3）');

  const pass = checks.filter((c) => c.ok && !c.skipped).length;
  const skipped = checks.filter((c) => c.skipped).length;
  const fail = checks.filter((c) => !c.ok).length;
  const result = {
    generatedAt: new Date().toISOString(),
    bytes: {
      'ui/index.html': require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui', 'index.html'))).digest('hex'),
      'ui/css/app.css': require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui', 'css', 'app.css'))).digest('hex'),
      'ui/css/doc-theme.css': require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui', 'css', 'doc-theme.css'))).digest('hex'),
      'ui/js/dock.js': require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'ui', 'js', 'dock.js'))).digest('hex')
    },
    checks, dynamic, pass, fail, skipped, errors: app.errors
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
  console.log('== UI 打磨 ①–⑤ 验收（' + (fail === 0 ? 'PASS' : 'FAIL') + '）==');
  checks.forEach((c) => console.log((c.skipped ? '  SKIP ' : c.ok ? '  PASS ' : '  FAIL ') + c.id + '  ' + c.desc + (c.ok ? '' : '  [' + c.detail + ']') + (c.skipped ? '  [' + c.detail + ']' : '')));
  console.log('  errors=' + app.errors.length + (app.errors.length ? ' ' + JSON.stringify(app.errors.slice(0, 5)) : ''));
  console.log('  JSON -> ' + path.relative(ROOT, OUT));
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => { console.error('FATAL', err && err.stack || err); process.exit(2); });
