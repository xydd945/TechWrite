'use strict';
/* 全功能自测（真 GUI / CDP）：
 *  PDF 标签切换、富文本 Markdown 渲染（表格/代码/提示块/Mermaid/WaveDrom/图片/公式）、
 *  大纲联动、图片缩放、编辑保存、源码视图、设置弹窗、主题切换、
 *  16 面板内容抽查、不支持/超大文件错误提示、重载持久化、异常收集。
 *
 * 前置：应用带 --remote-debugging-port=9222 启动，工作区默认 .tmp-build/gui-ws。
 * 夹具（放工作区根目录）：feature.md（表格/代码/提示块/Mermaid/WaveDrom/图片/公式）、
 *   edit-test.md（保存用例，会被追加一行）、pic.png、real.pdf、scanned.pdf、
 *   x.bin（不支持类型）、big.md（>16MB）。
 *
 * 运行：NODE_PATH=.tmp-build/qa/node_modules node tools/gui-selftest.js */
const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');
const SHOT_DIR = path.resolve(__dirname, '..', 'docs', 'reports', 'images');

function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:9222/json/list', (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => {
        try { const p = JSON.parse(b).find((t) => t.type === 'page'); p ? resolve(p) : reject(new Error('no page')); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

(async () => {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) events.push(m);
  });
  const send = (method, params) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) return { __error: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
    return r.result.result.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await send('Runtime.enable');
  await send('Page.enable');

  const results = [];
  function record(name, ok, detail) {
    results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail).slice(0, 160) });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + ' — ' + String(detail === undefined ? '' : detail).slice(0, 140));
  }
  async function shot(name) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, '1.26-selftest-' + name + '.png'), Buffer.from(r.result.data, 'base64'));
  }

  const HELPERS = `
  function fire(el){if(!el)return false;['pointerdown','pointerup','click'].forEach(function(t){var e;try{e=t==='click'?new MouseEvent(t,{bubbles:true}):new PointerEvent(t,{bubbles:true,pointerId:1,isPrimary:true});}catch(x){e=new MouseEvent(t,{bubbles:true});}el.dispatchEvent(e);});return true;}
  function tabByText(t){return Array.prototype.slice.call(document.querySelectorAll('.dv-tab')).filter(function(n){return n.textContent===t;})[0];}
  function rowByText(text, kind){return Array.prototype.slice.call(document.querySelectorAll('.tree-row'+(kind?'.'+kind:''))).filter(function(n){return n.textContent.indexOf(text)>=0;})[0];}
  async function openRow(name, wait) {
    var row = rowByText(name, 'file');
    if (!row) return { found: false };
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(function (r) { setTimeout(r, wait || 1400); });
    return { found: true, docPath: (document.getElementById('doc-path') || {}).textContent };
  }
  async function clickTab(title) {
    var t = tabByText(title);
    if (!t) return false;
    fire(t);
    await new Promise(function (r) { setTimeout(r, 700); });
    return true;
  }
  `;

  /* 0) 准备：刷新工作区、停靠、文件面板 */
  const prep = await evaluate(`(async function () { ${HELPERS}
    await SF.appActions.refreshWorkspace();
    await new Promise(function (r) { setTimeout(r, 900); });
    if (!SF.dock.isActive()) {
      var dockBtn = Array.prototype.filter.call(document.querySelectorAll('button'), function (b) { return /停靠布局/.test(b.textContent || ''); })[0];
      if (dockBtn) dockBtn.click();
      await new Promise(function (r) { setTimeout(r, 1800); });
    }
    fire(tabByText('文件'));
    await new Promise(function (r) { setTimeout(r, 500); });
    var btn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
    if (btn) btn.click();
    return { rows: document.querySelectorAll('.tree-row').length, dock: SF.dock.isActive() };
  })()`);
  record('工作区与停靠就绪', prep && prep.rows > 10 && prep.dock, JSON.stringify(prep));

  /* 1) PDF 标签切换（真实标签按钮） */
  const pdfSwitch = await evaluate(`(async function () { ${HELPERS}
    await openRow('real.pdf', 2300);
    await openRow('scanned.pdf', 2300);
    function pdfState() {
      var f = document.querySelector('.viewer-pdf-layer:not(.hidden) iframe.pdf-frame');
      var cd = f ? f.contentDocument : null;
      return { path: (document.getElementById('doc-path') || {}).textContent, ct: cd ? cd.contentType : null, embed: !!(cd && cd.querySelector('embed')) };
    }
    var onScanned = pdfState();
    var tabs = Array.prototype.map.call(document.querySelectorAll('#tabs .tab'), function (n) { return (n.textContent || '').trim(); });
    var realTab = Array.prototype.slice.call(document.querySelectorAll('#tabs .tab')).filter(function (n) { return /real\\.pdf/.test(n.textContent); })[0];
    if (realTab) fire(realTab);
    await new Promise(function (r) { setTimeout(r, 1200); });
    var onReal = pdfState();
    var scannedTab = Array.prototype.slice.call(document.querySelectorAll('#tabs .tab')).filter(function (n) { return /scanned\\.pdf/.test(n.textContent); })[0];
    if (scannedTab) fire(scannedTab);
    await new Promise(function (r) { setTimeout(r, 1000); });
    var backToScanned = pdfState();
    return { tabs: tabs.length, onScanned: onScanned, onReal: onReal, backToScanned: backToScanned };
  })()`);
  record('PDF 双标签切换/回切', pdfSwitch && pdfSwitch.onScanned.ct === 'application/pdf' &&
    pdfSwitch.onReal.ct === 'application/pdf' && /real\.pdf/.test(pdfSwitch.onReal.path) &&
    pdfSwitch.backToScanned.ct === 'application/pdf', JSON.stringify(pdfSwitch));

  /* 2) 富文本 Markdown 渲染 */
  const md = await evaluate(`(async function () { ${HELPERS}
    await openRow('feature.md', 2600);
    var wBtn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
    if (wBtn) wBtn.click();
    await new Promise(function (r) { setTimeout(r, 1400); });
    var doc = document.getElementById('doc');
    var out = {
      docPath: (document.getElementById('doc-path') || {}).textContent,
      h1: doc.querySelectorAll('h1').length,
      h2: doc.querySelectorAll('h2').length,
      tables: doc.querySelectorAll('table').length,
      tableRows: doc.querySelectorAll('table tr').length,
      codeBlocks: doc.querySelectorAll('pre code').length,
      hljs: doc.querySelectorAll('pre code.hljs, pre code [class*=hljs]').length,
      alerts: doc.querySelectorAll('blockquote.md-alert').length,
      svgs: doc.querySelectorAll('svg').length,
      mermaid: doc.querySelectorAll('.mermaid svg, svg[id*=mermaid], [data-mermaid] svg').length,
      wavedrom: doc.querySelectorAll('figure.sf-wavedrom, .wavedrom svg, svg[data-wavedrom]').length,
      images: doc.querySelectorAll('img').length,
      footnote: doc.querySelectorAll('sup, .footnote, .sf-footnote').length,
      math: doc.querySelectorAll('.katex, mjx-container, .math').length
    };
    return out;
  })()`);
  record('渲染：标题/表格/代码块/提示块', md && md.h1 >= 1 && md.tableRows >= 3 && md.codeBlocks >= 2 && md.alerts >= 1, JSON.stringify({ h1: md.h1, rows: md.tableRows, code: md.codeBlocks, alert: md.alerts }));
  record('渲染：Mermaid / WaveDrom / 图片', md && (md.mermaid + md.wavedrom) >= 1 && md.images >= 1, JSON.stringify({ svg: md.svg, mermaid: md.mermaid, wavedrom: md.wavedrom, img: md.images }));
  await shot('markdown');

  /* 3) 大纲联动 */
  const outline = await evaluate(`(async function () { ${HELPERS}
    await clickTab('大纲');
    await new Promise(function (r) { setTimeout(r, 800); });
    var panel = document.getElementById('outline-panel');
    var nodes = panel ? panel.querySelectorAll('.node, a, li').length : 0;
    var text = panel ? (panel.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) : null;
    return { nodes: nodes, text: text };
  })()`);
  record('大纲面板随文档联动', outline && outline.nodes >= 3, JSON.stringify(outline));

  /* 4) 图表面板 */
  const figures = await evaluate(`(async function () { ${HELPERS}
    await clickTab('图表');
    await new Promise(function (r) { setTimeout(r, 700); });
    var panel = document.getElementById('figures-panel');
    var text = panel ? (panel.textContent || '').replace(/\\s+/g, ' ').trim() : '';
    var items = panel ? panel.querySelectorAll('li, .fig-row, .fig-item').length : 0;
    return { items: items, hasMermaid: /Mermaid/.test(text), text: text.slice(0, 90) };
  })()`);
  record('图表面板有内容', figures && (figures.items >= 1 || figures.hasMermaid), JSON.stringify(figures));

  /* 5) 图片缩放 */
  const img = await evaluate(`(async function () { ${HELPERS}
    await openRow('pic.png', 1800);
    var tools = document.getElementById('viewer-tools');
    var imgEl = document.querySelector('#viewer-body img');
    var before = imgEl ? imgEl.style.width : null;
    var zin = document.getElementById('img-zoom-in');
    var zout = document.getElementById('img-zoom-out');
    var zreset = document.getElementById('img-zoom-reset');
    if (zin) { zin.click(); zin.click(); }
    await new Promise(function (r) { setTimeout(r, 400); });
    var afterIn = imgEl ? imgEl.style.width : null;
    if (zout) zout.click();
    await new Promise(function (r) { setTimeout(r, 300); });
    var afterOut = imgEl ? imgEl.style.width : null;
    if (zreset) zreset.click();
    await new Promise(function (r) { setTimeout(r, 300); });
    var afterReset = imgEl ? imgEl.style.width : null;
    return { img: !!imgEl, naturalW: imgEl ? imgEl.naturalWidth : 0, before: before, afterIn: afterIn, afterOut: afterOut, afterReset: afterReset, resetLabel: zreset ? zreset.textContent : null };
  })()`);
  record('图片预览与缩放按钮', img && img.img && img.naturalW > 0 && img.afterIn !== img.before && img.afterOut !== img.afterIn, JSON.stringify(img));

  /* 6) 编辑保存（源码视图 textarea → Ctrl+S → 后端落盘） */
  const save = await evaluate(`(async function () { ${HELPERS}
    await SF.appActions.refreshWorkspace();
    await new Promise(function (r) { setTimeout(r, 800); });
    await openRow('edit-test.md', 1200);
    var srcBtn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'source'; })[0];
    if (srcBtn) srcBtn.click();
    await new Promise(function (r) { setTimeout(r, 700); });
    var pane = document.getElementById('source-pane');
    var ta = pane ? pane.querySelector('textarea') : null;
    if (!ta) return { error: 'no textarea' };
    var marker = 'SAVE-' + Date.now();
    ta.value = ta.value + ' ' + marker;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function (r) { setTimeout(r, 400); });
    ta.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await new Promise(function (r) { setTimeout(r, 1600); });
    var bs = String.fromCharCode(92);
    var root = SF.appActions.getWorkspaceRoot();
    if (root.slice(-1) === bs) root = root.slice(0, -1);
    var full = root + bs + 'edit-test.md';
    var text = '';
    try { text = await SF.api.readDoc(full); } catch (e) { text = 'READ_ERR:' + e.message; }
    var wBtn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
    if (wBtn) wBtn.click();
    return { marker: marker, saved: text.indexOf(marker) >= 0, len: text.length };
  })()`);
  record('源码视图编辑后 Ctrl+S 落盘', save && save.saved === true, JSON.stringify(save));

  /* 7) 源码视图（含内容） */
  const source = await evaluate(`(async function () { ${HELPERS}
    await openRow('feature.md', 1200);
    var srcBtn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'source'; })[0];
    if (srcBtn) srcBtn.click();
    await new Promise(function (r) { setTimeout(r, 700); });
    var pane = document.getElementById('source-pane');
    var ta = pane ? pane.querySelector('textarea') : null;
    var out = { visible: pane ? !pane.classList.contains('hidden') : null, len: ta ? ta.value.length : -1, hasHeading: ta ? /功能自测文档/.test(ta.value) : false };
    var wBtn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
    if (wBtn) wBtn.click();
    await new Promise(function (r) { setTimeout(r, 600); });
    return out;
  })()`);
  record('源码视图内容正确', source && source.visible && source.len > 100 && source.hasHeading, JSON.stringify(source));

  /* 8) 设置弹窗 */
  const settings = await evaluate(`(async function () { ${HELPERS}
    var btn = Array.prototype.filter.call(document.querySelectorAll('button'), function (b) { return /^设置/.test((b.textContent || '').trim()); })[0];
    if (!btn) return { found: false };
    btn.click();
    await new Promise(function (r) { setTimeout(r, 800); });
    var modal = document.getElementById('settings-editor');
    var open = modal ? !modal.classList.contains('hidden') : null;
    var inputs = modal ? modal.querySelectorAll('input, select, button').length : 0;
    var title = modal ? (modal.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40) : null;
    var close = modal ? modal.querySelector('.reg-close, #settings-close, [data-act=close]') : null;
    if (close) close.click(); else document.body.click();
    await new Promise(function (r) { setTimeout(r, 400); });
    return { found: true, open: open, inputs: inputs, title: title, closed: modal ? modal.classList.contains('hidden') : null };
  })()`);
  record('设置弹窗打开/关闭', settings && settings.open === true && settings.inputs > 5 && settings.closed === true, JSON.stringify(settings));

  /* 9) 主题切换 + 暗色截图 */
  const theme = await evaluate(`(async function () {
    var sel = document.getElementById('theme-select');
    if (!sel) return { found: false };
    var before = document.documentElement.getAttribute('data-theme');
    sel.value = 'dark'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(function (r) { setTimeout(r, 800); });
    var dark = document.documentElement.getAttribute('data-theme');
    var darkBg = getComputedStyle(document.body).backgroundColor;
    return { found: true, before: before, dark: dark, darkBg: darkBg };
  })()`);
  await shot('dark-theme');
  const themeBack = await evaluate(`(async function () {
    var sel = document.getElementById('theme-select');
    sel.value = 'light'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(function (r) { setTimeout(r, 700); });
    return { theme: document.documentElement.getAttribute('data-theme') };
  })()`);
  record('主题切换（暗色→亮色）', theme && theme.dark === 'dark' && themeBack.theme === 'light', JSON.stringify({ dark: theme.dark, darkBg: theme.darkBg, back: themeBack.theme }));

  /* 10) 16 面板内容抽查 */
  const EXPECT = {
    '文件': ['gui-ws'], '大纲': [''], '图表': ['图表'], '标注': ['标注'], '术语': ['术语'],
    '寄存器': ['寄存器'], '附录': ['附录'], '图谱': ['FPS'], '参考': ['文献'], 'Git': ['dig-writer'],
    '远程': ['连接'], '控制': ['打开文件夹'], 'DigCalulator': ['DigCalulator'], 'AI 助手': ['AI'], '终端': [''], '编辑区': ['']
  };
  const panelResults = {};
  for (const title of Object.keys(EXPECT)) {
    const info = await evaluate(`(async function () { ${HELPERS}
      await clickTab(${JSON.stringify(title)});
      await new Promise(function (r) { setTimeout(r, 450); });
      var id = ${JSON.stringify({
        '文件': 'files-panel', '大纲': 'outline-panel', '图表': 'figures-panel', '标注': 'annot-panel', '术语': 'terms-panel',
        '寄存器': 'registers-panel', '附录': 'annex-panel', '图谱': 'kb-panel', '参考': 'refs-panel', 'Git': 'git-panel',
        '远程': 'remote-panel', '控制': 'control-panel', 'DigCalulator': 'calc-modal', 'AI 助手': 'agent-panel', '终端': 'terminal-panel', '编辑区': 'workspace'
      }[title])};
      var n = document.getElementById(id);
      var rect = n ? n.getBoundingClientRect() : null;
      return { connected: !!(n && n.isConnected), w: rect ? Math.round(rect.width) : 0, h: rect ? Math.round(rect.height) : 0,
        text: n ? (n.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) : null };
    })()`);
    const needles = EXPECT[title].filter(Boolean);
    const textOk = needles.every((k) => (info.text || '').indexOf(k) >= 0);
    panelResults[title] = info;
    record('面板内容 ' + title, info.connected && info.w > 0 && info.h > 0 && (needles.length === 0 || textOk), JSON.stringify({ w: info.w, h: info.h, text: info.text && info.text.slice(0, 48) }));
  }

  /* 11) 错误处理：不支持类型 / 超大文件 */
  await evaluate(`(async function () { ${HELPERS} await SF.appActions.refreshWorkspace(); await new Promise(function (r) { setTimeout(r, 800); }); fire(tabByText('文件')); await new Promise(function (r) { setTimeout(r, 400); }); return true; })()`);
  const errCases = await evaluate(`(async function () { ${HELPERS}
    function toastText() { var t = document.getElementById('toast'); return t ? (t.textContent || '').trim() : ''; }
    function clearToast() { var t = document.getElementById('toast'); if (t) t.textContent = ''; }
    var out = {};
    var binRow = rowByText('x.bin', 'file');
    if (binRow) { clearToast(); binRow.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise(function (r) { setTimeout(r, 700); }); out.bin = toastText(); } else out.bin = 'row-missing';
    var bigRow = rowByText('big.md', 'file');
    if (bigRow) { clearToast(); bigRow.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise(function (r) { setTimeout(r, 1600); }); out.big = toastText(); } else out.big = 'row-missing';
    return out;
  })()`);
  record('不支持类型给出提示', /不支持/.test((errCases && errCases.bin) || ''), JSON.stringify(errCases.bin));
  record('超过 16MB 文档给出提示', /16 ?MB/.test((errCases && errCases.big) || ''), JSON.stringify(errCases.big));

  /* 12) 重载持久化 */
  await send('Page.reload', { ignoreCache: true });
  await sleep(5200);
  const reload = await evaluate(`(function () {
    var exit = document.getElementById('dock-exit');
    return {
      dock: SF.dock.isActive(),
      panels: exit ? exit.textContent : null,
      workspace: SF.appActions.getWorkspaceRoot(),
      rows: document.querySelectorAll('.tree-row').length,
      docPath: (document.getElementById('doc-path') || {}).textContent
    };
  })()`);
  record('重载后停靠/工作区/文档恢复', reload && reload.dock && /\[16\]/.test(reload.panels || '') && /gui-ws$/.test(reload.workspace || ''), JSON.stringify(reload));

  const exceptions = events.filter((e) => e.method === 'Runtime.exceptionThrown')
    .map((e) => ((e.params.exceptionDetails.exception || {}).description || e.params.exceptionDetails.text).split('\n')[0]);
  record('全程无未捕获异常', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));
  await shot('final');

  const failed = results.filter((r) => !r.ok);
  console.log('\nSELFTEST total=' + results.length + ' failed=' + failed.length);
  if (failed.length) failed.forEach((f) => console.log('  FAILED:', f.name, '—', f.detail));
  ws.close();
  process.exit(failed.length ? 2 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack ? e.stack : e); process.exit(1); });
