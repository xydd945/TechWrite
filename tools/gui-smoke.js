#!/usr/bin/env node
/* DigWriter 真 GUI 冒烟（WebView2 CDP）。
 *
 * 前置：应用带 --remote-debugging-port=9222 启动，且已打开一个工作区。
 * 覆盖：文件打开（md/代码/PDF/图片/CSV）、停靠 16 面板逐个激活、浮动组、
 *       退出停靠还原 + 重新开启、全程未捕获异常收集、关键步骤截图。
 *
 * 运行：NODE_PATH=.tmp-build/qa/node_modules node tools/gui-smoke.js [fixture1,fixture2,...]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 9222;
const root = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(root, 'docs', 'reports', 'images');
const FIXTURES = (process.argv[2] || 'probe.md,sample.py,real.pdf,pic.png,table.csv,sample.pdf').split(',').map((s) => s.trim()).filter(Boolean);

const PANEL_NODES = {
  '文件': 'files-panel', '大纲': 'outline-panel', '图表': 'figures-panel', '标注': 'annot-panel',
  '术语': 'terms-panel', '寄存器': 'registers-panel', '附录': 'annex-panel', '图谱': 'kb-panel',
  '参考': 'refs-panel', 'Git': 'git-panel', '远程': 'remote-panel', '编辑区': 'workspace',
  '终端': 'terminal-panel', '控制': 'control-panel', 'DigCalulator': 'calc-modal', 'AI 助手': 'agent-panel'
};

function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + '/json/list', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try {
          const page = JSON.parse(body).find((t) => t.type === 'page');
          page ? resolve(page) : reject(new Error('没有可调试页面'));
        } catch (err) { reject(err); }
      });
    }).on('error', reject);
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.on('open', () => resolve({
      send(method, params) {
        const mid = ++id;
        return new Promise((res, rej) => {
          pending.set(mid, { res, rej });
          ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
        });
      },
      events,
      close() { ws.close(); }
    }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result);
      } else if (msg.method) { events.push(msg); }
    });
    ws.on('error', reject);
  });
}

let client;
async function evaluate(expression) {
  const res = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (res.exceptionDetails) {
    throw new Error((res.exceptionDetails.exception && res.exceptionDetails.exception.description) || res.exceptionDetails.text);
  }
  return res.result.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(name) {
  const res = await client.send('Page.captureScreenshot', { format: 'png' });
  const out = path.join(SHOT_DIR, '1.26-smoke-' + name + '.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(res.data, 'base64'));
  return out;
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? ' — ' + detail : ''));
}

const CLICK_FN = `
function clickByText(selector, text, exact) {
  var list = Array.prototype.slice.call(document.querySelectorAll(selector));
  var hit = list.filter(function (n) {
    var t = (n.textContent || '').trim();
    return exact ? t === text : t.indexOf(text) >= 0;
  })[0];
  if (!hit) return false;
  ['pointerdown', 'pointerup', 'click'].forEach(function (type) {
    var ev;
    try {
      ev = type === 'click'
        ? new MouseEvent(type, { bubbles: true })
        : new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true });
    } catch (err) { ev = new MouseEvent(type, { bubbles: true }); }
    hit.dispatchEvent(ev);
  });
  return true;
}
`;

async function openFixture(name) {
  return evaluate(`(async function () {
    ${CLICK_FN}
    var clicked = clickByText('.tree-row.file', ${JSON.stringify(name)}, true) ||
                  clickByText('.tree-row.file', ${JSON.stringify(name)}, false);
    if (!clicked) return { clicked: false };
    await new Promise(function (r) { setTimeout(r, 2200); });
    var doc = document.getElementById('doc');
    var frame = document.querySelector('.viewer-pdf-layer:not(.hidden) iframe.pdf-frame');
    var img = document.querySelector('#viewer-body img');
    var viewer = document.getElementById('viewer-pane');
    var layer = document.querySelector('.viewer-pdf-layer:not(.hidden)');
    var code = document.getElementById('code-highlight');
    var codePane = document.getElementById('code-pane');
    var sourcePane = document.getElementById('source-pane');
    var sourceText = sourcePane ? sourcePane.querySelector('textarea') : null;
    return {
      clicked: true,
      docPath: (document.getElementById('doc-path') || {}).textContent,
      title: document.title,
      docTextLen: doc ? doc.textContent.trim().length : -1,
      sourceLen: sourceText ? sourceText.value.length : -1,
      sourceVisible: sourcePane ? !sourcePane.classList.contains('hidden') : null,
      codeTextLen: code ? code.textContent.trim().length : -1,
      codePaneVisible: codePane ? !codePane.classList.contains('hidden') : null,
      viewerHidden: viewer ? viewer.classList.contains('hidden') : null,
      pdfSrc: frame ? frame.src : null,
      pdfLayerHeight: layer ? layer.getBoundingClientRect().height : null,
      imgOk: img ? (img.complete && img.naturalWidth > 0) : null,
      imgW: img ? img.naturalWidth : null,
      bodyKind: document.body.className
    };
  })()`);
}

async function activatePanel(title) {
  return evaluate(`(async function () {
    ${CLICK_FN}
    var ok = clickByText('.dv-tab', ${JSON.stringify(title)}, true);
    await new Promise(function (r) { setTimeout(r, 700); });
    var id = ${JSON.stringify(PANEL_NODES[title] || '')};
    /* QA 门禁加固：合成 click 失效时回退 dock API；编辑区需在渲染视图测量（源码视图下 #workspace 为 display:none） */
    if (!ok && id && window.SF && SF.dock && SF.dock._api) {
      try { var _p = SF.dock._api().getPanel(id); if (_p && _p.api && _p.api.setActive) { _p.api.setActive(); ok = true; } } catch (e) {}
    }
    if (id === 'workspace') {
      var _vb = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
      if (_vb) _vb.click();
    }
    await new Promise(function (r) { setTimeout(r, 800); });
    var node = id ? document.getElementById(id) : null;
    /* QA 门禁加固：编辑区改测 dock 面板容器（当前文档可能是 PDF/源码视图，#workspace 会合法地 0 尺寸） */
    if (id === 'workspace') node = document.querySelector('.dock-host[data-panel-id="editor"]') || node;
    var rect = node ? node.getBoundingClientRect() : null;
    return {
      tabFound: ok,
      nodeId: id,
      connected: !!(node && node.isConnected),
      w: rect ? Math.round(rect.width) : 0,
      h: rect ? Math.round(rect.height) : 0,
      inDockHost: !!(node && node.closest && node.closest('.dock-host'))
    };
  })()`);
}

(async () => {
  const target = await getTarget();
  client = await connect(target.webSocketDebuggerUrl);
  await client.send('Runtime.enable');
  await client.send('Page.enable');
  await sleep(500);

  const boot = await evaluate(`(function () {
    var exit = document.getElementById('dock-exit');
    return {
      dockActive: SF.dock.isActive(),
      panels: exit ? exit.textContent : null,
      workspace: (SF.appActions && SF.appActions.getWorkspaceRoot()) || '',
      rows: document.querySelectorAll('.tree-row.file').length
    };
  })()`);
  console.log('STATE', JSON.stringify(boot));
  record('停靠布局已开启且面板数为 16', boot.dockActive && /\[16\]/.test(boot.panels || ''), boot.panels || '(未开启)');
  record('工作区已加载', !!boot.workspace && boot.rows > 0, boot.workspace + ' / ' + boot.rows + ' 行');

  /* 归一化视图：之前会话可能把「源码」视图持久化了，先切回渲染视图再测文件打开 */
  await evaluate(`(async function () {
    var btn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
    if (btn) btn.click();
    await new Promise(function (r) { setTimeout(r, 500); });
    return true;
  })()`);

  /* 文件打开矩阵 */
  console.log('\n== 文件打开 ==');
  for (const name of FIXTURES) {
    const info = await openFixture(name);
    if (!info.clicked) { record('打开 ' + name, false, '工作区树找不到该文件'); continue; }
    const isPdf = /\.pdf$/i.test(name);
    const isImg = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name);
    const isCode = /\.(py|js|ts|rs|go|v|sv|c|cpp|h|json|yaml|yml|sh|sql|csv|tsv)$/i.test(name);
    const isText = /\.(md|markdown|txt)$/i.test(name);
    const opened = String(info.docPath || '').indexOf(name) >= 0;
    if (!opened) { record('打开 ' + name, false, '当前文档是 ' + info.docPath + '（点击未生效）'); continue; }
    if (isPdf) {
      const ok = /^blob:/.test(info.pdfSrc || '') && info.pdfLayerHeight > 40 && info.viewerHidden === false;
      record('打开 PDF ' + name, ok, 'src=' + String(info.pdfSrc).slice(0, 28) + '… layerH=' + info.pdfLayerHeight);
    } else if (isImg) {
      record('打开图片 ' + name, info.imgOk === true && info.imgW > 0, 'naturalWidth=' + info.imgW);
    } else if (isCode) {
      const ok = info.codePaneVisible === true && info.codeTextLen > 0;
      record('打开代码 ' + name, ok, 'codeLen=' + info.codeTextLen + ' pane=' + info.codePaneVisible);
    } else if (isText) {
      /* 文档可能记住上次的源码视图，先切回渲染再看正文。 */
      await evaluate(`(async function () {
        var btn = Array.prototype.filter.call(document.querySelectorAll('.view-switch button'), function (b) { return b.getAttribute('data-view') === 'wysiwyg'; })[0];
        if (btn) btn.click();
        await new Promise(function (r) { setTimeout(r, 450); });
        return true;
      })()`);
      const reread = await evaluate(`(function () {
        var doc = document.getElementById('doc');
        return { docLen: doc ? doc.textContent.trim().length : -1, bodyCls: document.body.className };
      })()`);
      record('打开文本 ' + name, reread.docLen > 0 || info.sourceLen > 0,
        'docLen=' + reread.docLen + ' sourceLen=' + info.sourceLen + ' kind=' + info.bodyKind);
    } else {
      record('打开 ' + name, true, 'kind=' + info.bodyKind);
    }
  }
  await shot('files');

  /* 16 面板逐个激活 */
  console.log('\n== 停靠面板 ==');
  for (const title of Object.keys(PANEL_NODES)) {
    const info = await activatePanel(title);
    const ok = info.tabFound && info.connected && info.w > 0 && info.h > 0;
    record('面板 ' + title, ok, 'w=' + info.w + ' h=' + info.h + (info.inDockHost ? ' dock' : ''));
  }
  await shot('panels');

  /* 浮动组 */
  console.log('\n== 浮动组与退出还原 ==');
  const floating = await evaluate(`(async function () {
    ${CLICK_FN}
    /* QA 门禁加固：先经 API 激活可浮动面板（AI 助手）；若已有遗留浮动组先收回，保证“点后确有浮动组” */
    try { if (window.SF && SF.dock && SF.dock._api) { var _ap = SF.dock._api().getPanel('agent'); if (_ap && _ap.api && _ap.api.setActive) _ap.api.setActive(); } } catch (e) {}
    await new Promise(function (r) { setTimeout(r, 400); });
    function _floatCount() { try { return (SF.dock._api().groups || []).filter(function (x) { return x.api && x.api.location && x.api.location.type === 'floating'; }).length; } catch (e) { return 0; } }
    function _fireFloat() { var b = document.getElementById('dock-float'); if (!b) return false; ['pointerdown','pointerup','click'].forEach(function (t) { b.dispatchEvent(new MouseEvent(t, { bubbles: true })); }); return true; }
    var beforeFloat = _floatCount();
    if (beforeFloat > 0) { _fireFloat(); await new Promise(function (r) { setTimeout(r, 800); }); }
    var btn = document.getElementById('dock-float');
    if (!btn) { record('浮动当前面板', false, JSON.stringify({ found: false })); return { found: false }; }
    var disabled = !!btn.disabled;
    _fireFloat();
    await new Promise(function (r) { setTimeout(r, 1000); });
    var afterFloat = _floatCount();
    return { found: true, disabled: disabled, beforeFloat: beforeFloat, apiFloating: afterFloat, containers: document.querySelectorAll('.dv-resize-container').length, resizable: document.querySelectorAll('.dv-resizable-container').length, floating: document.querySelectorAll('.dv-floating').length };
  })()`);
  record('浮动当前面板', floating.found && !floating.disabled && (floating.apiFloating > 0 || floating.containers > 0 || floating.resizable > 0 || floating.floating > 0), JSON.stringify(floating));
  await shot('floating');

  const exit = await evaluate(`(async function () {
    ${CLICK_FN}
    var btn = document.getElementById('dock-exit');
    if (!btn) return { found: false };
    ['pointerdown','pointerup','click'].forEach(function (t) { btn.dispatchEvent(new MouseEvent(t, { bubbles: true })); });
    await new Promise(function (r) { setTimeout(r, 1300); });
    var ids = ['files-panel','workspace','viewer-pane','terminal-panel','control-panel','calc-modal','agent-panel'];
    var detached = ids.filter(function (id) { var n = document.getElementById(id); return !n || !n.isConnected; });
    return {
      found: true,
      dockActive: SF.dock.isActive(),
      dockRoot: !!document.getElementById('dock-root'),
      detached: detached,
      docPath: (document.getElementById('doc-path') || {}).textContent
    };
  })()`);
  record('退出停靠并还原', exit.found && !exit.dockActive && !exit.dockRoot && exit.detached.length === 0, JSON.stringify(exit.detached));
  await shot('classic');

  /* 经典模式下再开一次 PDF（验证 #viewer-pane 还原后仍可见） */
  const classicPdf = await openFixture('real.pdf');
  record('经典模式打开 PDF', /^blob:/.test(classicPdf.pdfSrc || '') && classicPdf.viewerHidden === false,
    'src=' + String(classicPdf.pdfSrc).slice(0, 28) + '…');
  await shot('classic-pdf');

  const reenable = await evaluate(`(async function () {
    var tabs = Array.prototype.slice.call(document.querySelectorAll('button'));
    var btn = tabs.filter(function (b) { return /停靠布局/.test(b.textContent || ''); })[0];
    if (!btn) return { found: false };
    ['pointerdown','pointerup','click'].forEach(function (t) { btn.dispatchEvent(new MouseEvent(t, { bubbles: true })); });
    await new Promise(function (r) { setTimeout(r, 1600); });
    var exit = document.getElementById('dock-exit');
    return { found: true, active: SF.dock.isActive(), panels: exit ? exit.textContent : null };
  })()`);
  record('重新开启停靠布局', reenable.found && reenable.active && /\[16\]/.test(reenable.panels || ''), reenable.panels || '');
  await shot('reenabled');

  const exceptions = client.events
    .filter((e) => e.method === 'Runtime.exceptionThrown')
    .map((e) => {
      const d = e.params.exceptionDetails;
      return ((d.exception && d.exception.description) || d.text).split('\n')[0] + ' @' + d.url + ':' + (d.lineNumber + 1);
    });
  record('运行期无未捕获异常', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));

  client.close();
  const failed = results.filter((r) => !r.ok);
  console.log('\nSMOKE total=' + results.length + ' failed=' + failed.length);
  process.exit(failed.length ? 2 : 0);
})().catch((err) => {
  console.error('FATAL', err && err.stack ? err.stack : err);
  process.exit(1);
});
