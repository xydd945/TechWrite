#!/usr/bin/env node
/* TechWriter 停靠布局重构 GUI 验收（WebView2 CDP）。
 *
 * 覆盖规格 E.2/E.3/E.4/E.5（D.2 预算）：
 *   - 启动/启用耗时、16 面板常驻渲染、未捕获异常
 *   - 拖拽标签 / 拖拽 sash 的帧时长、长任务、面板父链搬迁、localStorage 写入
 *   - 布局几何（1440/1280/1024/940 四档 build-time）、重叠/溢出/空白/工具条遮挡
 *   - 标签切换 20 次、空闲 3s、空闲 CPU
 *   - 持久化（拖拽结束→重载恢复）、关闭态持久化、浮动组 clamp、脏数据恢复、重置布局
 *   - 退出停靠还原经典布局 / 再次开启恢复
 *
 * 运行（应用需带 --remote-debugging-port=9222 启动）：
 *   $env:NODE_PATH="$PWD\.tmp-build\qa\node_modules"
 *   node tools/gui-dock-perf.js             # 全量
 *   node tools/gui-dock-perf.js --only=layout
 *
 * 说明：本工具只读页面/只做验收动作，不修改 ui/ 与 src-tauri/ 产品代码。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 9222;
const ROOT = path.resolve(__dirname, '..');
const IMG_DIR = path.join(ROOT, 'docs', 'reports', 'images');
const OUT_JSON = path.join(ROOT, '.tmp-build', 'qa', 'gui-dock-result.json');

const IMG = (name) => path.join(IMG_DIR, '1.27-dock-' + name + '.png');

/* 16 个面板：id → 宿主内产品节点 id（B.2；agent 面板由 agent.js 动态创建，按 id 现查） */
const PANEL_NODES = {
  files: 'files-panel', outline: 'outline-panel', figures: 'figures-panel', annot: 'annot-panel',
  terms: 'terms-panel', registers: 'registers-panel', annex: 'annex-panel', refs: 'refs-panel',
  editor: 'workspace', terminal: 'terminal-panel', remote: 'remote-panel',
  control: 'control-panel', agent: 'agent-panel', calc: 'calc-modal', kb: 'kb-panel', git: 'git-panel'
};
const PANEL_IDS = Object.keys(PANEL_NODES);

/* B.2 默认蓝图：组 → 标签（顺序） */
const BLUEPRINT = {
  nav: ['files', 'outline', 'figures', 'annot'],
  data: ['terms', 'registers', 'annex', 'refs'],
  editor: ['editor'],
  term: ['terminal', 'remote'],
  tools: ['control', 'agent', 'calc'],
  assets: ['kb', 'git']
};
const GROUP_ANCHOR = { nav: 'files', data: 'terms', editor: 'editor', term: 'terminal', tools: 'control', assets: 'kb' };

/* E.4（规格 v1.1/v1.2）四档 build-time 几何期望 */
const GEOM_EXPECT = {
  1440: { left: 320, right: 340, editor: 780, minEditor: 520 },
  1280: { left: 296, right: 300, editor: 684, minEditor: 420 },
  1024: { left: 264, right: 268, editor: 492, minEditor: 420 },
  940: { left: 240, right: 260, editor: 440, minEditor: 420 }
};

const results = [];
const images = [];
let client = null;
let targetInfo = null;

function record(phase, ok, detail, extra) {
  const rec = { phase, ok, detail: detail || '', at: new Date().toISOString() };
  if (extra) rec.extra = extra;
  results.push(rec);
  console.log('[PHASE] ' + phase + ' ' + (ok ? 'PASS' : 'FAIL') + (detail ? ' :: ' + detail : ''));
  return rec;
}

/* ---------------- CDP 基础 ---------------- */
function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + '/json/list', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try {
          const page = JSON.parse(body).find((t) => t.type === 'page');
          page ? resolve(page) : reject(new Error('没有可调试页面（应用是否带 --remote-debugging-port=9222 启动？）'));
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function connect(url, info) {
  const listeners = new Map();
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 });
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.on('open', () => resolve({
      send(method, params) {
        const mid = ++id;
        return new Promise((res, rej) => {
          pending.set(mid, { res, rej, method });
          ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
        });
      },
      events,
      waitEvent(method, timeoutMs) {
        return new Promise((res) => {
          const arr = listeners.get(method) || [];
          const entry = { res, timer: null };
          entry.timer = setTimeout(() => {
            const ix = arr.indexOf(entry);
            if (ix >= 0) arr.splice(ix, 1);
            res(null);
          }, timeoutMs || 2000);
          arr.push(entry);
          listeners.set(method, arr);
        });
      },
      close() { ws.close(); }
    }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? p.rej(new Error(p.method + ' → ' + JSON.stringify(msg.error))) : p.res(msg.result);
        return;
      }
      if (msg.method) {
        events.push(msg);
        const arr = listeners.get(msg.method) || [];
        if (arr.length) {
          const entry = arr.shift();
          clearTimeout(entry.timer);
          entry.res(msg.params);
        }
      }
    });
    ws.on('error', reject);
  });
}

async function ev(expr, awaitPromise) {
  const r = await client.send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: awaitPromise !== false
  });
  if (r.exceptionDetails) {
    throw new Error('page eval: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || JSON.stringify(r.exceptionDetails)).slice(0, 400));
  }
  return r.result.value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(name) {
  try {
    const r = await client.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(IMG_DIR, { recursive: true });
    const p = IMG(name);
    fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
    images.push({ name, path: p, bytes: fs.statSync(p).size });
    console.log('[SHOT] ' + p + ' ' + fs.statSync(p).size + 'B');
    return p;
  } catch (e) {
    console.log('[SHOT-FAIL] ' + name + ' :: ' + e.message);
    return null;
  }
}

async function waitDock(timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 12000)) {
    try {
      const st = await ev('(function(){return {ready: !!(window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive()), rs: document.readyState, hosts: document.querySelectorAll(".dock-host").length};})()');
      if (st.ready && st.hosts > 0) return st;
    } catch (e) { /* page may be navigating */ }
    await sleep(200);
  }
  return null;
}

/* build-time 复验：document-start 清掉持久化布局，让 dock 在目标视口重建默认蓝图（否则会 restore 旧几何） */
async function reloadFresh(settleMs) {
  const injected = await client.send('Page.addScriptToEvaluateOnNewDocument', {
    source: '(function(){try{localStorage.removeItem("sf-desk-dock-layout");}catch(e){}})()'
  });
  const st = await reloadAndWait(settleMs);
  await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.identifier }).catch(() => {});
  return st;
}

async function reloadAndWait(settleMs) {
  const done = client.waitEvent('Page.loadEventFired', 15000);
  await client.send('Page.reload', { ignoreCache: false });
  await done;
  await sleep(settleMs == null ? 1200 : settleMs);
  return waitDock(12000);
}

/* ---------------- 页面内测量脚本 ---------------- */

/* 安装性能计数器（每个新文档自动执行） */
const INSTRUMENT_SRC = '(' + function () {
  if (window.__QA) return;
  var ids = ['files', 'outline', 'figures', 'annot', 'terms', 'registers', 'annex', 'refs', 'editor',
    'terminal', 'remote', 'control', 'agent', 'calc', 'kb', 'git'];
  var nodeIds = ['files-panel', 'outline-panel', 'figures-panel', 'annot-panel', 'terms-panel', 'registers-panel',
    'annex-panel', 'refs-panel', 'workspace', 'terminal-panel', 'remote-panel', 'control-panel', 'agent-panel',
    'calc-modal', 'kb-panel', 'git-panel'];
  var Q = window.__QA = {
    longtasks: [], longAll: [], frames: [], frameOn: false, lastTs: 0,
    dockMutations: 0, panelMoves: 0, moveLog: [],
    storageCounts: {}, storageTotal: 0, storageWriteLog: [], timerSub1s: 0, timerCb: 0, iframeLoads: 0,
    sashPointerDown: 0, pointerMoves: 0,
    ids: ids, nodeIds: nodeIds
  };
  try {
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (e) {
        Q.longAll.push(Math.round(e.duration));
        if (e.duration > 50) Q.longtasks.push({ d: Math.round(e.duration), t: Math.round(e.startTime) });
      });
    }).observe({ entryTypes: ['longtask'] });
  } catch (e) { Q.ltErr = String(e); }

  try {
    var proto = window.Storage && Storage.prototype;
    if (proto && proto.setItem) {
      var orig = proto.setItem;
      proto.setItem = function (k, v) {
        Q.storageTotal++;
        var key = String(k);
        Q.storageCounts[key] = (Q.storageCounts[key] || 0) + 1;
        Q.storageWriteLog.push({ k: key, t: Math.round(performance.now()), len: String(v).length });
        return orig.call(this, k, v);
      };
    }
  } catch (e) { Q.storeErr = String(e); }

  try {
    var si = window.setInterval;
    window.setInterval = function (fn, ms) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof ms === 'number' && ms < 1000) {
        Q.timerSub1s++;
        if (typeof fn === 'function') args[0] = function () { Q.timerCb++; return fn.apply(this, arguments); };
      }
      return si.apply(window, args);
    };
  } catch (e) { Q.timerErr = String(e); }

  try {
    document.addEventListener('pointerdown', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('.dv-sash')) Q.sashPointerDown++;
    }, true);
    document.addEventListener('pointermove', function () { Q.pointerMoves++; }, true);
  } catch (e) { Q.pointerErr = String(e); }

  function watchIframes() {
    var list = document.querySelectorAll('iframe');
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (!f.__qaWatch) { f.__qaWatch = 1; f.addEventListener('load', function () { Q.iframeLoads++; }); }
    }
  }
  Q.watchIframes = watchIframes;

  Q.reset = function () {
    Q.longtasks = []; Q.longAll = []; Q.dockMutations = 0; Q.panelMoves = 0; Q.moveLog = [];
    Q.storageCounts = {}; Q.storageTotal = 0; Q.storageWriteLog = []; Q.timerSub1s = 0; Q.timerCb = 0; Q.iframeLoads = 0;
    Q.sashPointerDown = 0; Q.pointerMoves = 0;
    Q.frames = []; Q.frameTs = []; Q.lastTs = 0;
  };
  Q.startFrames = function () {
    Q.frames = []; Q.frameTs = []; Q.frameStart = performance.now(); Q.lastTs = 0; Q.frameOn = true;
    Q.track = [];
    ids.forEach(function (id) {
      var n = document.querySelector('.dock-host[data-panel-id="' + id + '"]');
      if (n) { n.__qaKey = null; Q.track.push(n); }
    });
    nodeIds.forEach(function (id) {
      var n = document.getElementById(id);
      if (n) { n.__qaKey = null; Q.track.push(n); }
    });
    var tick = function (ts) {
      if (!Q.frameOn) return;
      if (Q.lastTs) { Q.frames.push(Math.round((ts - Q.lastTs) * 10) / 10); Q.frameTs.push(Math.round(ts - Q.frameStart)); }
      Q.lastTs = ts;
      for (var i = 0; i < Q.track.length; i++) {
        var n = Q.track[i];
        var p = n.parentNode;
        var key = p ? (p.tagName + '|' + (p.id || '-') + '|' + (typeof p.className === 'string' ? p.className : '')) : 'null';
        if (n.__qaKey !== key) {
          if (n.__qaKey !== null) { Q.panelMoves++; Q.moveLog.push({ id: n.id || n.getAttribute('data-panel-id'), from: n.__qaKey, to: key }); }
          n.__qaKey = key;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  Q.stopFrames = function () {
    Q.frameOn = false;
    var f = Q.frames.slice().sort(function (a, b) { return a - b; });
    var sum = 0; f.forEach(function (x) { sum += x; });
    return {
      n: f.length,
      p50: f.length ? f[Math.floor(f.length * 0.5)] : null,
      p95: f.length ? f[Math.floor(f.length * 0.95)] : null,
      max: f.length ? f[f.length - 1] : null,
      avg: f.length ? Math.round(sum / f.length * 10) / 10 : null
    };
  };
  Q.stats = function () {
    var f = Q.frames.slice().sort(function (a, b) { return a - b; });
    return {
      frames: f.length,
      frameP50: f.length ? f[Math.floor(f.length * 0.5)] : null,
      frameP95: f.length ? f[Math.floor(f.length * 0.95)] : null,
      frameMax: f.length ? f[f.length - 1] : null,
      longTasks50: Q.longtasks.length,
      longTasksMax: Q.longtasks.length ? Math.max.apply(null, Q.longtasks.map(function (x) { return x.d; })) : 0,
      longAll: Q.longAll.slice(),
      frameTs: (Q.frameTs || []).slice(0, 400),
      frameStartT: Math.round(Q.frameStart || 0),
      panelMoves: Q.panelMoves,
      moveLog: Q.moveLog.slice(0, 20),
      dockMutations: Q.dockMutations,
      storageTotal: Q.storageTotal,
      storageLayout: Q.storageCounts['sf-desk-dock-layout'] || 0,
      storageKeys: Object.keys(Q.storageCounts),
      storageWriteLog: Q.storageWriteLog.slice(0, 40),
      sashPointerDown: Q.sashPointerDown,
      pointerMoves: Q.pointerMoves,
      timerSub1s: Q.timerSub1s,
      timerCb: Q.timerCb,
      iframeLoads: Q.iframeLoads
    };
  };

  try {
    var mo = new MutationObserver(function (recs) {
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i];
        var root = document.getElementById('dock-root');
        if (root && r.target && (r.target === root || (r.target.nodeType === 1 && root.contains(r.target)))) {
          Q.dockMutations++;
        }
        var list = Array.prototype.slice.call(r.addedNodes).concat(Array.prototype.slice.call(r.removedNodes));
        for (var j = 0; j < list.length; j++) {
          var n = list[j];
          if (n && n.nodeType === 1) {
            var pid = n.getAttribute && (n.getAttribute('data-panel-id') || n.id);
            if (pid && (ids.indexOf(pid) >= 0 || nodeIds.indexOf(pid) >= 0)) {
              Q.panelMoves++;
              Q.moveLog.push({ id: pid, type: 'mutation' });
            }
          }
        }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) { Q.moErr = String(e); }
}.toString() + ')()';

/* 页面状态快照 */
const STATE_SRC = '(' + function () {
  var nodeIds = ['files-panel', 'outline-panel', 'figures-panel', 'annot-panel', 'terms-panel', 'registers-panel',
    'annex-panel', 'refs-panel', 'workspace', 'terminal-panel', 'remote-panel', 'control-panel', 'agent-panel',
    'calc-modal', 'kb-panel', 'git-panel'];
  var panelIds = ['files', 'outline', 'figures', 'annot', 'terms', 'registers', 'annex', 'refs', 'editor',
    'terminal', 'remote', 'control', 'agent', 'calc', 'kb', 'git'];
  function R(n) { if (!n) return null; var r = n.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }
  function tabId(t) { return t.getAttribute('data-tab-panel-id') || t.getAttribute('data-panel-id') || ''; }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  var groups = qsa('.dv-groupview').map(function (g) {
    var tabsEl = g.querySelector('.dv-tabs-container');
    var ctl = g.querySelector('.dv-tabs-overflow-dropdown-default');
    var ctlVisible = false;
    if (ctl) {
      var cr = ctl.getBoundingClientRect();
      var ccs = getComputedStyle(ctl);
      ctlVisible = cr.width > 0 && cr.height > 0 && ccs.display !== 'none' && ccs.visibility !== 'hidden';
    }
    return {
      rect: R(g),
      content: R(g.querySelector('.dv-content-container')),
      tabs: qsa('.dv-tab', g).map(function (t) { return { id: tabId(t), text: (t.textContent || '').trim(), rect: R(t), active: /\bdv-active-tab\b/.test(t.className) }; }),
      tabsScrollW: tabsEl ? tabsEl.scrollWidth : null,
      tabsClientW: tabsEl ? tabsEl.clientWidth : null,
      controlVisible: ctlVisible
    };
  });
  var sashes = qsa('.dv-sash').map(function (s) {
    var cs = getComputedStyle(s, '::after');
    return { rect: R(s), afterInset: cs.inset, cursor: getComputedStyle(s).cursor };
  });
  var tools = document.getElementById('dock-tools');
  var root = document.getElementById('dock-root');
  var tabbar = document.getElementById('tabbar');
  var overlays = qsa('.dv-render-overlay').map(function (o) { return { rect: R(o), visibility: getComputedStyle(o).visibility }; });
  return {
    url: location.href,
    viewport: [window.innerWidth, window.innerHeight, window.devicePixelRatio],
    dockActive: !!(window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive()),
    enabledKey: localStorage.getItem('sf-desk-dock-enabled'),
    layoutKey: (function () { try { var s = localStorage.getItem('sf-desk-dock-layout'); return s ? s.length : 0; } catch (e) { return -1; } })(),
    layoutV: (function () { try { return JSON.parse(localStorage.getItem('sf-desk-dock-layout') || '{}').v || null; } catch (e) { return 'parse-error'; } })(),
    preset: (function () { try { return JSON.parse(localStorage.getItem('sf-desk-dock-layout') || '{}').preset || null; } catch (e) { return null; } })(),
    dockRoot: R(root),
    dockRootTop: root ? getComputedStyle(root).top : null,
    dockRootBottom: root ? getComputedStyle(root).bottom : null,
    tabbar: R(tabbar),
    tabbarHidden: tabbar ? getComputedStyle(tabbar).display === 'none' : null,
    tools: tools ? {
      rect: R(tools), hidden: tools.classList.contains('hidden'),
      buttons: qsa('button', tools).filter(function (b) { var r = b.getBoundingClientRect(); return r.width > 0; }).map(function (b) { return { id: b.id, text: (b.textContent || '').trim(), rect: R(b), disabled: !!b.disabled, ariaChecked: b.getAttribute('aria-checked') }; })
    } : null,
    groups: groups,
    sashes: sashes,
    overlays: overlays.length,
    hostCount: qsa('.dock-host').length,
    hosts: qsa('.dock-host').map(function (h) {
      var r = h.getBoundingClientRect();
      return { pid: h.getAttribute('data-panel-id'), w: Math.round(r.width), h: Math.round(r.height), connected: h.isConnected, visible: getComputedStyle(h).visibility !== 'hidden' };
    }),
    panelNodes: nodeIds.map(function (id) {
      var n = document.getElementById(id);
      var hostPid = { 'workspace': 'editor', 'calc-modal': 'calc' }[id] || id.replace(/-panel$/, '');
      var host = document.querySelector('.dock-host[data-panel-id="' + hostPid + '"]');
      return {
        node: id, found: !!n, connected: !!(n && n.isConnected),
        parent: n && n.parentNode ? (n.parentNode.id || n.parentNode.className || n.parentNode.tagName) : null,
        inHost: !!(host && n && host.contains(n)),
        rect: R(n)
      };
    }),
    panelIdsPresent: panelIds.filter(function (id) { return !!document.querySelector('.dock-host[data-panel-id="' + id + '"]'); }),
    tabTexts: qsa('.dv-tab').map(function (t) { return (t.textContent || '').trim(); }),
    tabIds: qsa('.dv-tab').map(tabId),
    overflowIndicators: qsa('.dv-tabs-overflow-dropdown-default, [class*="dv-tabs-overflow-dropdown"]').filter(function (n) { var r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !!n.offsetParent; }).length,
    bodyClass: document.body.className,
    density: document.body.getAttribute('data-dock-density'),
    theme: document.documentElement.getAttribute('data-theme'),
    dvNodes: document.querySelectorAll('[class^="dv-"], [class*=" dv-"]').length,
    dockContainers: qsa('#dock-root, #dock-hold, #dock-stash, .dock-host').length
  };
}.toString() + ')()';

async function state() { return ev(STATE_SRC); }

/* ---------------- 判定工具 ---------------- */
function intersect(a, b) {
  if (!a || !b) return 0;
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return x * y;
}
function near(v, want, tol) { return Math.abs(v - want) <= (tol == null ? 2 : tol); }

function groupByAnchor(st, anchorId) {
  return st.groups.find((g) => g.tabs.some((t) => t.id === anchorId)) || null;
}

function layoutSignature(st) {
  return {
    viewport: st.viewport.slice(0, 2),
    groups: st.groups.map((g) => ({
      tabs: g.tabs.map((t) => t.id).join(','),
      active: (g.tabs.find((t) => t.active) || {}).id || null,
      w: g.rect.w, h: g.rect.h
    })).sort((a, b) => (a.tabs < b.tabs ? -1 : 1))
  };
}

function compareSignatures(a, b, tol) {
  const diffs = [];
  if (a.groups.length !== b.groups.length) diffs.push('组数 ' + a.groups.length + ' → ' + b.groups.length);
  const mapB = new Map(b.groups.map((g) => [g.tabs, g]));
  a.groups.forEach((g) => {
    const other = mapB.get(g.tabs);
    if (!other) { diffs.push('组标签集不同: [' + g.tabs + ']'); return; }
    if (!near(other.w, g.w, tol == null ? 2 : tol)) diffs.push('组宽 [' + g.tabs + '] ' + g.w + '→' + other.w);
    if (!near(other.h, g.h, tol == null ? 2 : tol)) diffs.push('组高 [' + g.tabs + '] ' + g.h + '→' + other.h);
    if (g.active !== other.active) diffs.push('激活面板 [' + g.tabs + '] ' + g.active + '→' + other.active);
  });
  return diffs;
}

/* E.4（规格 v1.3）几何 + 组顺序断言：返回问题数组
   期望：1440→320/340/780；1280→296/300/684；1024→264/268/492；940→240/260/440（±2/±3）；
   组顺序 nav→editor→tools（同一行），data 在 nav 下（左列）、term 在 editor 下、assets 在 tools 下；
   堆叠高 H = innerHeight − 92：nav+data=H（nav 55%±3%）、editor+term=H（term 220±2）、tools+assets=H（tools 60%±3%）。 */
function geometryProblems(st, exp) {
  const probs = [];
  const g = {};
  Object.keys(GROUP_ANCHOR).forEach((k) => { g[k] = groupByAnchor(st, GROUP_ANCHOR[k]); });
  if (Object.keys(g).some((k) => !g[k])) { probs.push('缺少 6 组骨架'); return probs; }
  if (st.groups.length !== 6) probs.push('组数=' + st.groups.length + '（期望 6）');
  const H = Math.max(0, st.viewport[1] - 92);
  /* 宽度 */
  if (!near(g.nav.rect.w, exp.left)) probs.push('左列宽 ' + g.nav.rect.w + '≠' + exp.left + '±2');
  if (!near(g.tools.rect.w, exp.right)) probs.push('右列宽 ' + g.tools.rect.w + '≠' + exp.right + '±2');
  if (!near(g.editor.rect.w, exp.editor, 3)) probs.push('编辑区宽 ' + g.editor.rect.w + '≠' + exp.editor + '±3（=vw−左−右）');
  /* R18 加总不变量：左+编辑区+右 = vw（±1） */
  const vw = st.viewport[0];
  if (Math.abs(g.nav.rect.w + g.editor.rect.w + g.tools.rect.w - vw) > 1) probs.push('宽度加总 左(' + g.nav.rect.w + ')+编辑(' + g.editor.rect.w + ')+右(' + g.tools.rect.w + ')≠vw(' + vw + ')±1');
  if (Math.abs(g.nav.rect.x + g.nav.rect.w - g.editor.rect.x) > 1 || Math.abs(g.editor.rect.x + g.editor.rect.w - g.tools.rect.x) > 1 || Math.abs(g.tools.rect.x + g.tools.rect.w - vw) > 1) probs.push('三列未无缝铺满视口（nav/editor/tools 边界不连续）');
  if (g.editor.rect.w < exp.minEditor) probs.push('编辑区宽 ' + g.editor.rect.w + ' < 最小 ' + exp.minEditor);
  /* 组顺序（v1.3 新增断言） */
  const sameRow = (a, b) => Math.abs(a.y - b.y) <= 2;
  if (!(g.nav.rect.x < g.editor.rect.x && g.editor.rect.x < g.tools.rect.x)) probs.push('横向顺序不是 nav→editor→tools（x=' + g.nav.rect.x + '/' + g.editor.rect.x + '/' + g.tools.rect.x + '）');
  if (!sameRow(g.nav.rect, g.editor.rect) || !sameRow(g.editor.rect, g.tools.rect)) probs.push('nav/editor/tools 不在同一行');
  if (g.data.rect.w > g.nav.rect.w + 4) probs.push('data 组整行宽（' + g.data.rect.w + '，nav=' + g.nav.rect.w + '）');
  if (!near(g.data.rect.x, g.nav.rect.x, 3)) probs.push('data 组未落在左列（x=' + g.data.rect.x + '，nav=' + g.nav.rect.x + '）');
  if (!(g.data.rect.y >= g.nav.rect.y + g.nav.rect.h - 6)) probs.push('data 组不在 nav 下方（nav 底 ' + (g.nav.rect.y + g.nav.rect.h) + '，data 顶 ' + g.data.rect.y + '）');
  if (g.term.rect.w > g.editor.rect.w + 4 || g.term.rect.x < g.editor.rect.x - 2) probs.push('term 组未落在编辑区列（x/w=' + g.term.rect.x + '/' + g.term.rect.w + '）');
  if (!(g.term.rect.y >= g.editor.rect.y + g.editor.rect.h - 6)) probs.push('term 组不在编辑区下方');
  if (!near(g.assets.rect.w, g.tools.rect.w, 3) || g.assets.rect.x < g.tools.rect.x - 2) probs.push('assets 组未落在右列（x/w=' + g.assets.rect.x + '/' + g.assets.rect.w + '）');
  if (!(g.assets.rect.y >= g.tools.rect.y + g.tools.rect.h - 6)) probs.push('assets 组不在 tools 下方');
  /* 堆叠高（v1.3.1 R13）：H = innerHeight − 92；term 目标 = clamp(220, 120, 40%H)，编辑区最小高 = min(320, round(58%H)) */
  const termWant = Math.min(220, Math.max(120, Math.round(H * 0.4)));
  const editorMinH = Math.min(320, Math.round(H * 0.58));
  if (!near(g.nav.rect.h + g.data.rect.h, H, 1)) probs.push('左列高 nav+data=' + (g.nav.rect.h + g.data.rect.h) + '≠H=' + H + '（±1）');
  if (!near(g.nav.rect.h / H, 0.55, 0.03)) probs.push('nav 高占比 ' + (Math.round(g.nav.rect.h / H * 1000) / 10) + '%≠55%±3');
  if (!near(g.editor.rect.h + g.term.rect.h, H, 1)) probs.push('中列高 editor+term=' + (g.editor.rect.h + g.term.rect.h) + '≠H=' + H + '（±1）');
  if (!near(g.term.rect.h, termWant)) probs.push('终端组高 ' + g.term.rect.h + '≠' + termWant + '±2（clamp(220,120,40%H)）');
  if (g.term.rect.h < 120) probs.push('终端组高 ' + g.term.rect.h + ' < 120');
  if (g.editor.rect.h < editorMinH) probs.push('编辑区高 ' + g.editor.rect.h + ' < 门槛 ' + editorMinH + '（min(320,round(58%H))）');
  if (!near(g.tools.rect.h + g.assets.rect.h, H, 1)) probs.push('右列高 tools+assets=' + (g.tools.rect.h + g.assets.rect.h) + '≠H=' + H + '（±1）');
  if (!near(g.tools.rect.h / H, 0.60, 0.03)) probs.push('tools 高占比 ' + (Math.round(g.tools.rect.h / H * 1000) / 10) + '%≠60%±3');
  return probs;
}

/* ---------------- 输入注入 ---------------- */
async function mouse(type, x, y, opts) {
  const o = opts || {};
  const base = {
    type, x: Math.round(x), y: Math.round(y),
    button: o.button || (type === 'mouseMoved' ? 'none' : 'left'),
    buttons: typeof o.buttons === 'number' ? o.buttons : (type === 'mousePressed' ? 1 : 0),
    clickCount: type === 'mouseMoved' ? 0 : (o.clickCount || 1),
    pointerType: 'mouse'
  };
  await client.send('Input.dispatchMouseEvent', base);
}

async function clickAt(x, y) {
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, { buttons: 1 });
  await sleep(30);
  await mouse('mouseReleased', x, y, { buttons: 0 });
  await sleep(60);
}

/* 拖拽标签：CDP Input.setInterceptDrags + dispatchDragEvent（HTML5 DnD 合成真拖拽） */
async function dragTab(fromSel, toPoint, opts) {
  const o = opts || {};
  const steps = o.steps || 120;
  const from = await ev('(function(){var n=document.querySelector(' + JSON.stringify(fromSel) + '); if(!n) return null; var b=n.getBoundingClientRect(); return {x:b.left+b.width/2, y:b.top+b.height/2, w:b.width, h:b.height, text:(n.textContent||"").trim()};})()');
  if (!from) throw new Error('拖拽起点不存在: ' + fromSel);

  await ev('__QA.reset(); __QA.startFrames();');
  let intercepted = null;
  try {
    await client.send('Input.setInterceptDrags', { enabled: true });
  } catch (e) {
    throw new Error('Input.setInterceptDrags 不可用: ' + e.message);
  }
  const waitData = client.waitEvent('Input.dragIntercepted', 3000);
  await mouse('mouseMoved', from.x, from.y);
  await mouse('mousePressed', from.x, from.y, { buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) {
    await sleep(18);
    await mouse('mouseMoved', from.x + (o.dx || 4) * i, from.y + (o.dy || 3) * i, { buttons: 1, button: 'left' });
  }
  const evt = await waitData;
  if (!evt || !evt.data) {
    await client.send('Input.setInterceptDrags', { enabled: false }).catch(() => {});
    throw new Error('未收到 Input.dragIntercepted（HTML5 拖拽未启动）');
  }
  intercepted = evt.data;
  const dragDiag = await ev('(function(){return {dockDragging: document.body.classList.contains("dock-dragging"), anchors: document.querySelectorAll(".dv-drop-target-anchor,.dv-drop-target-container").length};})()');
  await client.send('Input.dispatchDragEvent', { type: 'dragEnter', x: Math.round(from.x + 20), y: Math.round(from.y + 20), data: intercepted });
  for (let i = 1; i <= steps; i++) {
    await sleep(16);
    const t = i / steps;
    const x = from.x + (toPoint.x - from.x) * t;
    const y = from.y + (toPoint.y - from.y) * t;
    await client.send('Input.dispatchDragEvent', { type: 'dragOver', x: Math.round(x), y: Math.round(y), data: intercepted });
  }
  await sleep(120);
  await client.send('Input.dispatchDragEvent', { type: 'dragOver', x: Math.round(toPoint.x), y: Math.round(toPoint.y), data: intercepted });
  await sleep(60);
  const during = await ev('(function(){ return __QA.stats(); })()');
  await ev('(function(){ __QA.storageTotal=0; __QA.storageCounts={}; __QA.storageWriteLog=[]; return true; })()');
  await client.send('Input.dispatchDragEvent', { type: 'drop', x: Math.round(toPoint.x), y: Math.round(toPoint.y), data: intercepted });
  await mouse('mouseReleased', toPoint.x, toPoint.y, { buttons: 0 });
  await client.send('Input.setInterceptDrags', { enabled: false }).catch(() => {});
  await sleep(120);
  const st = await ev('(function(){ return __QA.stopFrames(); })()');
  const rest = await ev('(function(){ return __QA.stats(); })()');
  /* 不手动改 body 类：dock-dragging 由 dock.js beginDrag 添加，用作 onWillDragPanel 是否触发的诊断信号 */
  return { from, to: toPoint, frames: st, rest, during, dragDiag };
}

/* 拖拽 sash（pointer 事件路径） */
async function dragSash(axis, delta, opts) {
  const o = opts || {};
  const sash = await ev('(function(){var list=Array.prototype.slice.call(document.querySelectorAll(".dv-sash")); var out=[]; list.forEach(function(s){var b=s.getBoundingClientRect(); out.push({x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height});}); return out;})()');
  if (!sash.length) throw new Error('没有 .dv-sash');
  const vw = await ev('window.innerWidth');
  const vh = await ev('window.innerHeight');
  let pick;
  if (axis === 'x') {
    pick = sash.filter((s) => s.h > s.w).sort((a, b) => Math.abs(a.x - vw * 0.6) - Math.abs(b.x - vw * 0.6))[0];
  } else {
    pick = sash.filter((s) => s.w > s.h).sort((a, b) => Math.abs(a.y - vh * 0.5) - Math.abs(b.y - vh * 0.5))[0];
  }
  if (!pick) throw new Error('找不到 ' + axis + ' 轴 sash');
  await ev('__QA.reset(); __QA.startFrames();');
  await mouse('mouseMoved', pick.x, pick.y);
  await mouse('mousePressed', pick.x, pick.y, { buttons: 1 });
  const steps = o.steps || 100;
  for (let i = 1; i <= steps; i++) {
    await sleep(16);
    const t = i / steps;
    const x = pick.x + (axis === 'x' ? delta * t : 0);
    const y = pick.y + (axis === 'y' ? delta * t : 0);
    await mouse('mouseMoved', x, y, { buttons: 1, button: 'left' });
  }
  await sleep(80);
  const during = await ev('(function(){ return __QA.stats(); })()');
  await ev('(function(){ __QA.storageTotal=0; __QA.storageCounts={}; __QA.storageWriteLog=[]; return true; })()');
  await mouse('mouseReleased', pick.x + (axis === 'x' ? delta : 0), pick.y + (axis === 'y' ? delta : 0), { buttons: 0 });
  await sleep(120);
  const st = await ev('(function(){ return __QA.stopFrames(); })()');
  const rest = await ev('(function(){ return __QA.stats(); })()');
  return { sash: pick, delta, frames: st, rest, during };
}

/* ---------------- 各验收阶段 ---------------- */
const phases = {};

phases.boot = async () => {
  await client.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT_SRC });
  const st = await reloadFresh(1500);
  const exceptions = client.events.filter((e) => e.method === 'Runtime.exceptionThrown')
    .map((e) => { const d = e.params.exceptionDetails; return ((d.exception && d.exception.description) || d.text || '') + ' @' + (d.url || '') + ':' + (d.lineNumber + 1); });
  if (!st) { record('E.2 启动', false, '停靠布局未就绪（isActive=false / hosts=0）'); return; }
  const s = await state();
  const ok = s.dockActive && s.hostCount === 16 && s.panelIdsPresent.length === 16 && exceptions.length === 0 && s.layoutV === 7;
  record('E.2 启动体检', ok,
    'dockActive=' + s.dockActive + ' hosts=' + s.hostCount + ' 面板宿主=' + s.panelIdsPresent.length + '/16 异常=' + exceptions.length + ' schema=v' + s.layoutV,
    { exceptions: exceptions.slice(0, 5), viewport: s.viewport, enabledKey: s.enabledKey });
};

phases.layout1440 = async () => {
  const s = await state();
  const nav = groupByAnchor(s, 'files');
  const data = groupByAnchor(s, 'terms');
  const editor = groupByAnchor(s, 'editor');
  const term = groupByAnchor(s, 'terminal');
  const tools = groupByAnchor(s, 'control');
  const assets = groupByAnchor(s, 'kb');
  const probs = [];
  probs.push(...geometryProblems(s, GEOM_EXPECT[1440]));
  if (s.dockRoot && s.tabbar) {
    const gap = s.dockRoot.y - (s.tabbar.y + s.tabbar.h);
    if (gap < -1 || gap > 1) probs.push('dock 区与 tabbar 间隙 ' + gap + 'px（应 ∈[-1,1]）');
  }
  if (s.tabbarHidden) probs.push('#tabbar 在停靠态被隐藏（L5 未修）');
  Object.keys(BLUEPRINT).forEach((g) => {
    const grp = groupByAnchor(s, GROUP_ANCHOR[g]);
    if (!grp) { probs.push('组 ' + g + ' 缺失'); return; }
    const ids = grp.tabs.map((t) => t.id);
    const want = BLUEPRINT[g];
    if (ids.length !== want.length || want.some((x) => ids.indexOf(x) < 0)) probs.push('组 ' + g + ' 标签=' + ids.join('/') + ' ≠ ' + want.join('/'));
    if (grp.tabsScrollW > grp.tabsClientW + 1) probs.push('组 ' + g + ' 标签条横向溢出 ' + grp.tabsScrollW + '>' + grp.tabsClientW);
  });
  if (s.tabIds.length !== 16) probs.push('标签总数 ' + s.tabIds.length + '≠16');
  /* C.5/R15：dockview 8.11.1 每组都常驻渲染 ▾ 控件，所以「存在」不代表溢出；
     只有「组溢出且无可见 ▾」才是「裁剪且无入口」（P0 候选，由 tabs16 的四条判据复核）。 */
  s.groups.forEach((g) => {
    if (g.tabsScrollW > g.tabsClientW + 1 && !g.controlVisible) {
      probs.push('组[' + g.tabs.map((t) => t.id).join('/') + '] 标签溢出(' + g.tabsScrollW + '>' + g.tabsClientW + ') 且无可见 ▾（裁剪且无入口）');
    }
  });
  if (s.hostCount !== 16) probs.push('常驻宿主 ' + s.hostCount + '≠16');
  if (s.overlays < 16) probs.push('render overlay 数 ' + s.overlays + ' <16（H5 常驻渲染可疑）');
  for (let i = 0; i < s.groups.length; i++) {
    for (let j = i + 1; j < s.groups.length; j++) {
      const area = intersect(s.groups[i].rect, s.groups[j].rect);
      if (area > 4) probs.push('组重叠 ' + s.groups[i].rect.x + ',' + s.groups[i].rect.y + ' × ' + s.groups[j].rect.x + ',' + s.groups[j].rect.y + ' = ' + area + 'px²');
    }
  }
  if (!s.tools) probs.push('缺少 .dock-tools');
  else {
    const t = s.tools.rect;
    s.groups.forEach((g) => {
      if (intersect(t, g.rect) > 0) probs.push('工具条与组内容重叠');
      g.tabs.forEach((tab) => { if (intersect(t, tab.rect) > 0) probs.push('工具条遮挡标签 ' + tab.id); });
    });
  }
  if (s.sashes.length < 2) probs.push('sash 数 ' + s.sashes.length + ' <2');
  s.sashes.forEach((sa) => {
    const w = Math.min(sa.rect.w, sa.rect.h);
    if (w < 3 || w > 5) probs.push('sash 视觉宽 ' + JSON.stringify(sa.rect) + ' ≠4±1');
  });
  const overflow = await ev('(function(){var out=[]; Array.prototype.forEach.call(document.querySelectorAll(".dv-content-container,.dock-pane-body"),function(n){ if(n.scrollWidth > n.clientWidth + 1) out.push((n.className||n.tagName)+" sw="+n.scrollWidth+">cw="+n.clientWidth); }); return out;})()');
  if (overflow.length) probs.push('内容溢出: ' + overflow.slice(0, 3).join(' | '));
  const miss = s.panelNodes.filter((p) => !p.found || !p.connected || !p.inHost).map((p) => p.node);
  if (miss.length) probs.push('面板节点未常驻宿主: ' + miss.join(','));
  await shot('layout-1440');
  record('E.4 布局几何 1440', probs.length === 0, probs.length ? probs.join('; ') : '6 组几何/16 标签/无重叠/无溢出/工具条不遮挡', {
    nav: nav && nav.rect, tools: tools && tools.rect, editor: editor && editor.rect, term: term && term.rect,
    data: data && data.rect, assets: assets && assets.rect
  });
};

phases.geom = async (width, height) => {
  const exp = GEOM_EXPECT[width];
  if (!exp) throw new Error('未知窗宽 ' + width);
  await client.send('Emulation.setDeviceMetricsOverride', { width, height: height || 800, deviceScaleFactor: 1, mobile: false });
  const st = await reloadFresh(1800);
  if (!st) { record('E.4 布局几何 ' + width, false, '重载后停靠未就绪'); await client.send('Emulation.clearDeviceMetricsOverride'); return; }
  const s = await state();
  const nav = groupByAnchor(s, 'files');
  const tools = groupByAnchor(s, 'control');
  const editor = groupByAnchor(s, 'editor');
  const term = groupByAnchor(s, 'terminal');
  const probs = [];
  if (s.viewport[0] !== width) probs.push('视口宽 ' + s.viewport[0] + '≠' + width);
  probs.push(...geometryProblems(s, exp));
  if (s.tabIds.length !== 16) probs.push('标签总数 ' + s.tabIds.length + '≠16');
  s.groups.forEach((g) => {
    if (g.tabsScrollW > g.tabsClientW + 1 && !g.controlVisible) {
      probs.push('组[' + g.tabs.map((t) => t.id).join('/') + '] 标签溢出(' + g.tabsScrollW + '>' + g.tabsClientW + ') 且无可见 ▾（裁剪且无入口）');
    }
  });
  if (s.dockRoot && s.tabbar) {
    const gap = s.dockRoot.y - (s.tabbar.y + s.tabbar.h);
    if (gap < -1 || gap > 1) probs.push('dock 区与 tabbar 间隙 ' + gap);
  }
  /* v1.3.1 提醒：305/203 是核算值，以实测为准；实测与核算差 >5px 时记录差值来源线索（不判负，交 pm 裁） */
  const H = Math.max(0, s.viewport[1] - 92);
  const calcEditor = Math.max(0, H - Math.min(220, Math.max(120, Math.round(H * 0.4))));
  const calcTerm = Math.min(220, Math.max(120, Math.round(H * 0.4)));
  const obs = [];
  if (editor && Math.abs(editor.rect.h - calcEditor) > 5) obs.push('编辑区高实测 ' + editor.rect.h + ' vs 核算 ' + calcEditor + '（差 ' + (editor.rect.h - calcEditor) + 'px；线索 tabbar 实高=' + (s.tabbar && s.tabbar.h) + '、DPR=' + s.viewport[2] + '、H=' + H + '）');
  if (term && Math.abs(term.rect.h - calcTerm) > 5) obs.push('终端高实测 ' + term.rect.h + ' vs 核算 ' + calcTerm + '（差 ' + (term.rect.h - calcTerm) + 'px）');
  await shot('layout-' + width);
  record('E.4 布局几何 ' + width, probs.length === 0,
    (probs.length ? probs.join('; ') : '左 ' + (nav && nav.rect.w) + ' / 右 ' + (tools && tools.rect.w) + ' / 编辑区 ' + (editor && editor.rect.w) + 'x' + (editor && editor.rect.h) + ' / 终端 ' + (term && term.rect.h)) + (obs.length ? ' | 观察: ' + obs.join('；') : ''),
    { nav: nav && nav.rect, tools: tools && tools.rect, editor: editor && editor.rect, term: term && term.rect, viewport: s.viewport, density: s.density, calc: { H, calcEditor, calcTerm }, obs });
  await client.send('Emulation.clearDeviceMetricsOverride');
};

phases.tabs16at940 = async () => {
  await client.send('Emulation.setDeviceMetricsOverride', { width: 940, height: 600, deviceScaleFactor: 1, mobile: false });
  const st = await reloadFresh(1800);
  if (!st) { record('R7 940×600 16 标签可点', false, '重载后停靠未就绪'); await client.send('Emulation.clearDeviceMetricsOverride'); return; }
  const s0 = await state();
  const probs = [];
  const notes = [];
  if (s0.density !== 'compact') probs.push('data-dock-density=' + s0.density + '（期望 compact）');
  const readActive = '(function(){var p=window.SF.dock._api().activePanel;return {isObject:!!p&&typeof p==="object",id:p?((p.id||(p.api&&p.api.id))||null):null};})()';
  const pressEsc = async () => {
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(120);
  };
  const ctlOf = async (grp) => ev('(function(){var want=' + JSON.stringify(grp.tabs.map((t) => t.id)) + ';var gs=Array.prototype.slice.call(document.querySelectorAll(".dv-groupview"));var g=null;gs.forEach(function(x){var ids=Array.prototype.map.call(x.querySelectorAll(".dv-tab"),function(t){return t.getAttribute("data-tab-panel-id");});if(want.every(function(id){return ids.indexOf(id)>=0;})) g=x;});if(!g) return null;var c=g.querySelector(".dv-tabs-overflow-dropdown-default");if(!c) return null;var b=c.getBoundingClientRect();var cs=getComputedStyle(c);return {cx:Math.round(b.left+b.width/2),cy:Math.round(b.top+b.height/2),visible:b.width>0&&b.height>0&&cs.display!=="none"&&cs.visibility!=="hidden"};})()');

  /* 1) 直接点击可见标签 */
  const seen = new Set();
  const missed = new Set();
  const direct = [];
  for (let round = 0; round < 6 && seen.size + missed.size < 16; round++) {
    const s = await state();
    for (const g of s.groups) {
      for (const tab of g.tabs) {
        if (seen.has(tab.id) || missed.has(tab.id)) continue;
        if (tab.rect.w < 20) { missed.add(tab.id); continue; }
        await clickAt(tab.rect.x + tab.rect.w / 2, tab.rect.y + tab.rect.h / 2);
        await sleep(90);
        const a = await ev(readActive);
        if (a.id === tab.id) { seen.add(tab.id); direct.push(tab.id); }
        else missed.add(tab.id);
      }
    }
  }

  /* 2) 溢出标签走 ▾（R15 ③④）：逐组打开下拉，从列表里点该标签 */
  const viaOverflow = [];
  const overflowEvidence = [];
  for (const pid of Array.from(missed)) {
    const s = await state();
    const grp = s.groups.find((g) => g.tabs.some((t) => t.id === pid));
    if (!grp) { probs.push('标签 ' + pid + ' 不在任何组内'); continue; }
    const ctl = await ctlOf(grp);
    const evi = { pid, control: ctl, opened: false, listVisible: false, options: 0, clicked: null, activeAfter: null };
    if (!ctl || !ctl.visible) {
      evi.reason = '控件不存在或不可见（R15 ①/②）';
      overflowEvidence.push(evi);
      probs.push('▾ 不存在或不可见（R15 ①/②，标签 ' + pid + ' 不可达）');
      continue;
    }
    await clickAt(ctl.cx, ctl.cy);
    await sleep(340);
    const list = await ev('(function(){var n=document.querySelector(".dv-tabs-overflow-container");if(!n){return {present:false};}var r=n.getBoundingClientRect();var cs=getComputedStyle(n);var opts=Array.prototype.map.call(n.querySelectorAll(".dv-tab"),function(o){var b=o.getBoundingClientRect();return {pid:o.getAttribute("data-tab-panel-id"),text:(o.textContent||"").trim(),cx:Math.round(b.left+b.width/2),cy:Math.round(b.top+b.height/2),w:Math.round(b.width),h:Math.round(b.height)};});return {present:true,w:Math.round(r.width),h:Math.round(r.height),display:cs.display,visibility:cs.visibility,visible:r.width>0&&r.height>0&&cs.display!=="none"&&cs.visibility!=="hidden",offsetParent:n.offsetParent?String(n.offsetParent.className||n.offsetParent.tagName):null,ancestors:(function(){var a=[];var p=n.parentElement;for(var i=0;i<5&&p;i++){a.push(p.tagName+(p.className?"."+String(p.className).split(/\\s+/).join("."):""));p=p.parentElement;}return a;})(),options:opts};})()');
    evi.opened = !!list.present;
    evi.listVisible = !!list.visible;
    evi.options = list.options ? list.options.length : 0;
    evi.list = { w: list.w, h: list.h, offsetParent: list.offsetParent, ancestors: list.ancestors };
    if (!list.present || !list.visible || !evi.options) {
      evi.reason = '点击后未弹出可见列表（R15 ③）';
      overflowEvidence.push(evi);
      probs.push('▾ 点击后未弹出可见列表（R15 ③，标签 ' + pid + ' 不可达）');
      await pressEsc();
      continue;
    }
    const opt = list.options.find((o) => o.pid === pid) || list.options.find((o) => o.text === (grp.tabs.find((t) => t.id === pid) || {}).text);
    if (!opt) { evi.reason = '列表内无该标签项'; overflowEvidence.push(evi); probs.push('▾ 列表内无 ' + pid); await pressEsc(); continue; }
    const before = await ev(readActive);
    await clickAt(opt.cx, opt.cy);
    await sleep(380);
    const after = await ev(readActive);
    evi.clicked = opt.text;
    evi.activeBefore = before.id;
    evi.activeAfter = after.id;
    evi.activeAfterIsObject = after.isObject;
    evi.expectId = pid;
    evi.activated = after.id === pid;
    if (evi.activated) { seen.add(pid); missed.delete(pid); viaOverflow.push(pid); }
    else { probs.push('▾ 列表点击未激活 ' + pid + '（R15 ④，实得 ' + after.id + '）'); }
    overflowEvidence.push(evi);
    await pressEsc();
  }

  /* 3) 溢出/可达性汇总 */
  const s1 = await state();
  const overflowGroups = s1.groups.filter((g) => g.tabsScrollW > g.tabsClientW + 1).map((g) => ({
    tabs: g.tabs.map((t) => t.id).join('/'), sw: g.tabsScrollW, cw: g.tabsClientW, controlVisible: g.controlVisible
  }));
  overflowGroups.forEach((g) => {
    if (!g.controlVisible) probs.push('组[' + g.tabs + '] 标签溢出且无可见 ▾（裁剪且无入口，候选 P0 标签可达）');
  });
  const reached = seen.size;
  if (reached !== 16) probs.push('可达标签 ' + reached + '/16（直接 ' + direct.length + ' + 溢出 ▾ ' + viaOverflow.length + '）');
  if (viaOverflow.length) notes.push('存在溢出组，' + viaOverflow.length + ' 个标签经 ▾ 下拉可达：' + viaOverflow.join(','));
  await shot('tabs16-940');
  const ok = reached === 16 && probs.length === 0;
  record('R7 940×600 16 标签可点（含 ▾ 入口）', ok,
    (ok ? '16/16 可达（直接 ' + direct.length + ' + ▾ ' + viaOverflow.length + '）' : '可达 ' + reached + '/16') + (notes.length ? '；' + notes.join('；') : '') + (probs.length ? ' | ' + probs.slice(0, 4).join('; ') : ''),
    { activatedDirect: direct, activatedViaOverflow: viaOverflow, overflowGroups, overflowEvidence, probs, toolsWidth: (groupByAnchor(s1, 'control') || {}).rect });
  await client.send('Emulation.clearDeviceMetricsOverride');
  await reloadAndWait(1500);
};

phases.classicBaseline = async () => {
  const r = await ev('(function(){var t0=performance.now(); var ok=window.SF.dock.disable(); return {ok:ok, ms: Math.round(performance.now()-t0)};})()');
  await sleep(500);
  const s = await state();
  const baseline = await ev('(function(){var ids=' + JSON.stringify(PANEL_NODES) + '; var out={}; Object.keys(ids).forEach(function(k){var n=document.getElementById(ids[k]); if(!n){out[k]=null;return;} var p=n.parentNode; out[k]={parent: p? (p.id||p.className||p.tagName):null, next: n.nextElementSibling? (n.nextElementSibling.id||n.nextElementSibling.tagName):null, hidden: n.classList.contains("hidden"), ariaModal: n.getAttribute("aria-modal")};}); return out;})()');
  fs.writeFileSync(path.join(ROOT, '.tmp-build', 'qa', 'classic-baseline.json'), JSON.stringify(baseline, null, 2));
  await shot('classic');
  const ok = !s.dockActive && s.enabledKey === '0' && s.dvNodes === 0 && s.dockContainers === 0;
  record('E.5 P6 基线（经典布局）', ok, 'dockActive=' + s.dockActive + ' enabled=' + s.enabledKey + ' .dv-*=' + s.dvNodes + ' dock 容器=' + s.dockContainers + ' 退出耗时=' + r.ms + 'ms', { baseline });
};

phases.enableTimed = async () => {
  await ev('__QA.reset()');
  const r = await ev('(function(){var t0=performance.now(); var ok=window.SF.dock.enable(); var t1=performance.now(); return {ok:ok, ms: Math.round((t1-t0)*10)/10};})()');
  await sleep(500);
  const s = await state();
  const perf = await ev('__QA.stats()');
  const long100 = perf.longAll.filter((d) => d > 100).length;
  const probs = [];
  if (!r.ok || !s.dockActive) probs.push('enable() 返回 ' + r.ok + '/active=' + s.dockActive);
  if (r.ms > 250) probs.push('启用耗时 ' + r.ms + 'ms >250');
  if (long100 > 0) probs.push('启用期长任务 >100ms: ' + long100 + ' 个');
  if (s.hostCount !== 16) probs.push('hosts=' + s.hostCount);
  record('D.2 启用耗时', probs.length === 0, probs.length ? probs.join('; ') : ('enable=' + r.ms + 'ms，>100ms 长任务 0，hosts=16'), { enableMs: r.ms, longTasks: perf.longAll });
  return r;
};

phases.dragTab = async () => {
  await ev('(function(){ window.SF.dock.resetLayout(); return true; })()');
  await sleep(700);
  const s = await state();
  const nav = groupByAnchor(s, 'outline');
  const editor = groupByAnchor(s, 'editor');
  if (!nav || !editor) { record('E.3 拖拽标签', false, '找不到源/目标组'); return null; }
  const to = { x: Math.round(editor.rect.x + editor.rect.w / 2), y: Math.round(editor.rect.y + editor.rect.h / 2) };
  let out;
  try {
    out = await dragTab('.dv-tab[data-tab-panel-id="outline"]', to, { steps: 120 });
  } catch (e) {
    record('E.3 拖拽标签', false, '注入失败: ' + e.message);
    return null;
  }
  const s2 = await state();
  const moved = s2.tabIds.filter((x) => x === 'outline').length === 1 &&
    (groupByAnchor(s2, 'outline') || {}).tabs.length !== nav.tabs.length;
  const f = Object.assign({}, out.frames, out.rest);
  const probs = [];
  if (f.longTasks50 > 0) probs.push('拖拽中长任务 ' + f.longTasks50 + ' 个 (max ' + f.longTasksMax + 'ms)');
  if (f.frameP95 != null && f.frameP95 > 20) probs.push('帧 p95 ' + f.frameP95 + 'ms >20');
  if (f.frameMax != null && f.frameMax > 50) probs.push('帧 max ' + f.frameMax + 'ms >50');
  if (f.panelMoves > 0) probs.push('面板父链变更 ' + f.panelMoves + ' 次（H1）');
  const duringWrites = (out.during && out.during.storageLayout) || 0;
  if (duringWrites > 0) probs.push('拖拽期间（drop 前）localStorage 写入 ' + duringWrites + ' 次（H3）');
  if (!moved) probs.push('布局未变化（拖拽未生效）');
  await shot('drag-tab');
  record('E.3 拖拽标签', probs.length === 0,
    (probs.length ? probs.join('; ') + ' | ' : '') + 'frames=' + f.frames + ' p95=' + f.frameP95 + ' max=' + f.frameMax + ' long>50=' + f.longTasks50 + ' moves=' + f.panelMoves + ' drop前写入=' + duringWrites + ' drop前写入日志=' + JSON.stringify((out.during && out.during.storageWriteLog) || []) + ' 帧起点=' + (out.during && out.during.frameStartT) + ' onWillDragPanel=' + JSON.stringify(out.dragDiag),
    { frames: f, from: out.from, to, layoutChanged: moved });
  await sleep(200);
  const after = await ev('__QA.stats()');
  const writes = after.storageLayout;
  record('E.3 拖拽结束持久化（400ms 后恰好 1 次）', writes === 1, '写入 ' + writes + ' 次', { stats: after });
  return { moved, writes };
};

phases.persistAfterDrag = async () => {
  const before = await state();
  const sigBefore = layoutSignature(before);
  await reloadAndWait(1500);
  const after = await state();
  const sigAfter = layoutSignature(after);
  const diffs = compareSignatures(sigBefore, sigAfter, 2);
  await shot('reload-persist');
  record('E.5 P1 拖拽后持久化/重载恢复', diffs.length === 0 && after.layoutV === 7,
    diffs.length ? diffs.join('; ') : '组数/激活/尺寸(±2)/标签集一致，schema=v' + after.layoutV,
    { before: sigBefore, after: sigAfter });
};

phases.dragSash = async () => {
  await ev('(function(){ window.SF.dock.resetLayout(); return true; })()');
  await sleep(700);
  const s0 = await state();
  const nav0 = groupByAnchor(s0, 'files');
  const widths0 = new Map(s0.groups.map((g) => [g.tabs.map((t) => t.id).join(','), g.rect.w]));
  let out;
  try {
    /* 向左拖：编辑器组已在最小宽 520，向右拖会被 clamp 住；向左可让左列变窄 */
    out = await dragSash('x', -48, { steps: 100 });
  } catch (e) {
    record('E.3 拖拽分隔条', false, '注入失败: ' + e.message);
    return null;
  }
  const s1 = await state();
  const nav1 = groupByAnchor(s1, 'files');
  const f = Object.assign({}, out.frames, out.rest);
  const probs = [];
  if (f.longTasks50 > 0) probs.push('长任务 ' + f.longTasks50 + ' 个');
  if (f.frameP95 != null && f.frameP95 > 20) probs.push('帧 p95 ' + f.frameP95 + ' >20');
  if (f.frameMax != null && f.frameMax > 50) probs.push('帧 max ' + f.frameMax + ' >50');
  if (f.panelMoves > 0) probs.push('面板父链变更 ' + f.panelMoves);
  const duringWrites = (out.during && out.during.storageLayout) || 0;
  if (duringWrites > 0) probs.push('拖拽中写入 ' + duringWrites);
  let maxDelta = 0;
  const changed = [];
  s1.groups.forEach((g) => {
    const key = g.tabs.map((t) => t.id).join(',');
    const w0 = widths0.get(key);
    if (w0 == null) return;
    if (Math.abs(g.rect.w - w0) > Math.abs(maxDelta)) maxDelta = g.rect.w - w0;
    if (Math.abs(g.rect.w - w0) >= 20) changed.push(key + ' ' + w0 + '→' + g.rect.w);
  });
  if (!changed.length) probs.push('无任何组宽变化（sash 拖拽未生效；left ' + (nav0 && nav0.rect.w) + '→' + (nav1 && nav1.rect.w) + '）');
  if (f.sashPointerDown === 0) probs.push('sash 未收到 pointerdown（命中区问题）');
  await shot('drag-sash');
  record('E.3 拖拽分隔条', probs.length === 0,
    (probs.length ? probs.join('; ') + ' | ' : '') + 'left ' + (nav0 && nav0.rect.w) + '→' + (nav1 && nav1.rect.w) + ' changed=[' + changed.join('; ') + '] frames=' + f.frames + ' p95=' + f.frameP95 + ' max=' + f.frameMax + ' moves=' + f.panelMoves + ' drop前写入=' + duringWrites + ' sashPointerDown=' + f.sashPointerDown,
    { frames: f, maxDelta, changed, sashPointerDown: f.sashPointerDown });
  await sleep(300);
  const after = await ev('__QA.stats()');
  record('E.3 sash 结束持久化（300ms 防抖后 1 次）', after.storageLayout === 1, '写入 ' + after.storageLayout + ' 次', { writeLog: after.storageWriteLog });
  return { maxDelta };
};

phases.persistAfterSash = async () => {
  const before = await state();
  const sigBefore = layoutSignature(before);
  await reloadAndWait(1500);
  const after = await state();
  const diffs = compareSignatures(sigBefore, layoutSignature(after), 2);
  record('E.5 sash 尺寸持久化/重载恢复', diffs.length === 0, diffs.length ? diffs.join('; ') : '列宽/组尺寸一致',
    { before: sigBefore, after: layoutSignature(after) });
};

phases.switchTabs = async () => {
  const s = await state();
  const nav = groupByAnchor(s, 'files');
  if (!nav || nav.tabs.length < 2) { record('D.2 标签切换 20 次', false, 'nav 组标签不足'); return; }
  const ids = nav.tabs.map((t) => t.id);
  /* 预热：先把 16 个面板各显示一次，排除「首次渲染重面板」的冷启动长帧 */
  const allTabs = (await state()).tabIds;
  for (const pid of allTabs) {
    const t = await ev('(function(){var tb=document.querySelector(\'.dv-tab[data-tab-panel-id="' + pid + '"]\'); if(!tb) return null; var b=tb.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2};})()');
    if (t) { await clickAt(t.x, t.y); await sleep(80); }
  }
  await ev('__QA.reset(); __QA.watchIframes(); __QA.startFrames();');
  const t0 = Date.now();
  let maxVisible = 0;
  for (let i = 0; i < 20; i++) {
    const target = ids[i % ids.length];
    const tab = await ev('(function(){var t=document.querySelector(\'.dv-tab[data-tab-panel-id="' + target + '"]\'); if(!t) return null; var b=t.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2};})()');
    if (!tab) continue;
    const tClick = Date.now();
    await clickAt(tab.x, tab.y);
    for (let k = 0; k < 20; k++) {
      const vis = await ev('(function(){var h=document.querySelector(\'.dock-host[data-panel-id="' + target + '"]\'); if(!h) return false; var r=h.getBoundingClientRect(); return getComputedStyle(h).visibility!=="hidden" && r.width>0 && r.height>0;})()');
      if (vis) { maxVisible = Math.max(maxVisible, Date.now() - tClick); break; }
      await sleep(10);
    }
  }
  const total = Date.now() - t0;
  const f = await ev('(function(){var s=__QA.stopFrames(); __QA.frameOn=false; return s;})()');
  const st = await ev('__QA.stats()');
  const probs = [];
  if (st.panelMoves > 0) probs.push('面板父链变更 ' + st.panelMoves);
  if (st.iframeLoads > 0) probs.push('iframe 重载 ' + st.iframeLoads + ' 次');
  if (f.max != null && f.max > 50) probs.push('帧 max ' + f.max + '>50');
  if (maxVisible > 100) probs.push('内容可见延迟 ' + maxVisible + 'ms >100');
  record('D.2 标签切换 20 次', probs.length === 0,
    (probs.length ? probs.join('; ') + ' | ' : '') + '20 次切换 ' + total + 'ms, 帧 p95=' + f.p95 + ' max=' + f.max + ' moves=' + st.panelMoves + ' iframeLoads=' + st.iframeLoads + ' 可见≤' + maxVisible + 'ms',
    { f, moves: st.panelMoves, iframeLoads: st.iframeLoads, maxVisible });
};

phases.idle = async () => {
  await ev('__QA.reset(); __QA.startFrames();');
  const t0 = Date.now();
  await sleep(3000);
  const f = await ev('(function(){var s=__QA.stopFrames(); return s;})()');
  const st = await ev('__QA.stats()');
  const probs = [];
  if (st.dockMutations > 0) probs.push('dock 区 DOM 变更 ' + st.dockMutations);
  if (st.panelMoves > 0) probs.push('面板父链变更 ' + st.panelMoves);
  if (st.timerCb > 0) probs.push('<1s 定时器回调 ' + st.timerCb + ' 次');
  if (st.longTasks50 > 0) probs.push('长任务 ' + st.longTasks50 + ' 个');
  record('D.2 空闲 3s', probs.length === 0,
    (probs.length ? probs.join('; ') + ' | ' : '') + 'dockMutations=' + st.dockMutations + ' timerCb<1s=' + st.timerCb + ' longTasks=' + st.longTasks50 + ' frames=' + f.n,
    { stats: st, durationMs: Date.now() - t0 });
};

phases.cpuIdle = async () => {
  await client.send('Performance.enable');
  const m1 = await client.send('Performance.getMetrics');
  const t1 = Date.now();
  await sleep(10000);
  const m2 = await client.send('Performance.getMetrics');
  const t2 = Date.now();
  const get = (m, name) => { const e = m.metrics.find((x) => x.name === name); return e ? e.value : 0; };
  const dTask = get(m2, 'TaskDuration') - get(m1, 'TaskDuration');
  const secs = (t2 - t1) / 1000;
  const pct = Math.round((dTask / secs) * 1000) / 10;
  record('D.2 空闲 CPU（10s 平均）', pct <= 2, 'TaskDuration 占比 ' + pct + '%（门槛 ≤2%）', { taskSeconds: dTask, secs });
};

phases.closeReopen = async () => {
  const closeOne = async (pid) => {
    const r = await ev('(function(){var t=document.querySelector(\'.dv-tab[data-tab-panel-id="' + pid + '"]\'); if(!t) return null; var a=t.querySelector(".dv-default-tab-action"); var b=(a||t).getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2, hasAction: !!a};})()');
    if (!r || !r.hasAction) return false;
    await clickAt(r.x, r.y);
    await sleep(250);
    return !(await ev('(function(){return !!document.querySelector(\'.dv-tab[data-tab-panel-id="' + pid + '"]\');})()'));
  };
  const c1 = await closeOne('registers');
  const c2 = await closeOne('refs');
  const s1 = await state();
  await reloadAndWait(1500);
  const s2 = await state();
  const hiddenPersist = !s2.tabIds.includes('registers') && !s2.tabIds.includes('refs');
  const probs = [];
  if (!c1 || !c2) probs.push('关闭操作失败 registers=' + c1 + ' refs=' + c2);
  if (!hiddenPersist) probs.push('重载后关闭态未保持');
  if (s2.tabIds.length !== 14) probs.push('重载后标签数 ' + s2.tabIds.length + '≠14');
  const menuOpened = await ev('(function(){var b=document.getElementById("dock-menu-panels"); if(!b) return false; b.click(); return true;})()');
  await sleep(200);
  const itemClicked = await ev('(function(){var m=document.querySelector(".dock-menu"); if(!m) return []; var out=[]; Array.prototype.forEach.call(m.querySelectorAll("button"),function(btn){ var t=(btn.textContent||"").trim(); if(t.indexOf("寄存器")>=0||t.indexOf("参考")>=0){ btn.click(); out.push(t); } }); return out;})()');
  await sleep(400);
  const s3 = await state();
  const reopened = s3.tabIds.includes('registers') && s3.tabIds.includes('refs');
  if (!reopened) probs.push('菜单重开失败 (菜单=' + menuOpened + ', 点击=' + JSON.stringify(itemClicked) + ')');
  if (s3.tabIds.length !== 16) probs.push('重开后标签数 ' + s3.tabIds.length + '≠16');
  await shot('close-reopen');
  record('E.5 P2 关闭-重开可逆', probs.length === 0, probs.length ? probs.join('; ') : '关闭 2 面板→重载保持关闭(14)→菜单重开恢复 16', { s1: s1.tabIds.length, s2: s2.tabIds.length, s3: s3.tabIds.length });
};

phases.floatClamp = async () => {
  await ev('(function(){var p=window.SF.dock._api().getPanel("calc"); if(p&&p.api&&p.api.setActive) p.api.setActive();})()');
  await sleep(250);
  const floatBtn = await ev('(function(){var b=document.getElementById("dock-float"); if(!b) return null; var r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2, text:(b.textContent||"").trim(), disabled:!!b.disabled};})()');
  if (!floatBtn) { record('E.5 P3 浮动组 clamp', false, '缺少 #dock-float'); return; }
  await clickAt(floatBtn.x, floatBtn.y);
  await sleep(500);
  const floating1 = await ev('(function(){var g=window.SF.dock._api().groups||[]; var f=g.filter(function(x){return x.api&&x.api.location&&x.api.location.type==="floating";}); return f.map(function(x){var b=x.element?x.element.getBoundingClientRect():null; return {id:(x.panels[0]||{}).id, rect: b?{x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)}:null};});})()');
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 700, deviceScaleFactor: 1, mobile: false });
  await reloadAndWait(1500);
  const s2 = await state();
  const floating2 = await ev('(function(){var g=window.SF.dock._api().groups||[]; var f=g.filter(function(x){return x.api&&x.api.location&&x.api.location.type==="floating";}); return f.map(function(x){var b=x.element?x.element.getBoundingClientRect():null; return {id:(x.panels[0]||{}).id, rect: b?{x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)}:null};});})()');
  const probs = [];
  if (!floating1.length) probs.push('浮动操作未产生浮动组');
  if (!floating2.length) probs.push('重载后浮动组丢失');
  floating2.forEach((f) => {
    if (!f.rect) { probs.push('浮动组无 rect'); return; }
    if (f.rect.x + f.rect.w > s2.viewport[0] + 1 || f.rect.y + f.rect.h > s2.viewport[1] + 1 || f.rect.x < 0 || f.rect.y < 0) {
      probs.push('浮动组越界 ' + JSON.stringify(f.rect) + ' vp=' + s2.viewport.slice(0, 2));
    }
  });
  await shot('float-clamp-1024');
  record('E.5 P3 浮动组 clamp', probs.length === 0, probs.length ? probs.join('; ') : ('浮动 ' + JSON.stringify(floating2[0] && floating2[0].rect) + ' 在 1024×700 视口内'), { floating1, floating2 });
  await client.send('Emulation.clearDeviceMetricsOverride');
  await reloadAndWait(1200);
};

phases.dirtyData = async () => {
  const cases = [];
  const setLayout = async (raw) => {
    /* 关键：不能先写 localStorage 再 reload —— 应用 beforeunload 会 flush 当前布局把脏值覆盖。
       改为 addScriptToEvaluateOnNewDocument，在新文档的页面脚本之前写入脏值。 */
    /* R19（DEF-05 定案=测试工具缺陷）：不得在 document-start 注入里删 BAK（会删掉上一文档写下的备份）。
       做法：先在当前文档清一次 BAK，再由新文档的迁移逻辑写新 BAK；读回断言 BAK 内容 === 脏值原文。 */
    await ev('(function(){try{localStorage.removeItem("sf-desk-dock-layout.bak");}catch(e){} return true;})()');
    const src = '(function(){try{localStorage.setItem("sf-desk-dock-layout", ' + JSON.stringify(raw) + ');}catch(e){}})()';
    const injected = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: src });
    await reloadAndWait(1700);
    const s = await state();
    const bak = await ev('(function(){return localStorage.getItem("sf-desk-dock-layout.bak");})()');
    await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.identifier }).catch(() => {});
    return { s, bak, bakMatches: bak === raw };
  };
  let r = await setLayout(JSON.stringify({ v: 6, preset: 'writing', grid: {} }));
  cases.push({ name: 'v6 旧布局', tabs: r.s.tabIds.length, v: r.s.layoutV, bak: r.bak != null && r.bak.length > 0, bakMatches: r.bakMatches });
  r = await setLayout('{broken-json');
  cases.push({ name: '损坏 JSON', tabs: r.s.tabIds.length, v: r.s.layoutV, bak: r.bak != null && r.bak.length > 0, bakMatches: r.bakMatches });
  const cur = await ev('(function(){return localStorage.getItem("sf-desk-dock-layout");})()');
  let obj = null;
  try { obj = JSON.parse(cur); } catch (e) { obj = null; }
  if (obj && obj.grid) {
    const patch = JSON.parse(JSON.stringify(obj));
    patch.hidden = [];
    let removed = 0;
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node.views)) {
        node.views = node.views.filter((v) => {
          if (removed < 3 && v && v.id && v.id !== 'editor') { removed++; return false; }
          return true;
        });
      }
      Object.keys(node).forEach((k) => { if (k !== 'views') walk(node[k]); });
    };
    walk(patch.grid);
    r = await setLayout(JSON.stringify(patch));
    cases.push({ name: '缺 3 面板 + hidden 空', tabs: r.s.tabIds.length, v: r.s.layoutV, bak: r.bak != null && r.bak.length > 0 });
  }
  const probs = [];
  if (cases[0].v !== 7 || cases[0].tabs !== 16) probs.push('v6 未重建默认 16 面板 (v=' + cases[0].v + ', tabs=' + cases[0].tabs + ')');
  if (!cases[0].bak) probs.push('v6 未生成 .bak 备份');
  else if (!cases[0].bakMatches) probs.push('v6 .bak 内容与旧串不一致（R19 读回应相等）');
  if (cases[1].v !== 7 || cases[1].tabs !== 16) probs.push('损坏 JSON 未恢复默认 (v=' + cases[1].v + ', tabs=' + cases[1].tabs + ')');
  if (!cases[1].bak) probs.push('损坏 JSON 未生成 .bak');
  else if (!cases[1].bakMatches) probs.push('损坏 JSON .bak 内容与旧串不一致（R19 读回应相等）');
  if (cases[2] && cases[2].tabs !== 16) probs.push('缺面板未补齐 (tabs=' + cases[2].tabs + ')');
  await shot('dirty-data');
  record('E.5 P4 脏数据恢复', probs.length === 0, probs.length ? probs.join('; ') : JSON.stringify(cases), { cases });
};

phases.reset = async () => {
  await ev('(function(){var b=document.getElementById("dock-tools-max"); if(b) b.click();})()');
  await sleep(300);
  await ev('(function(){var b=document.getElementById("dock-float"); if(b) b.click();})()');
  await sleep(400);
  const btn = await ev('(function(){var b=document.getElementById("dock-tools-reset"); if(!b) return null; var r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2, text:(b.textContent||"").trim()};})()');
  if (!btn) { record('E.5 P5 重置布局', false, '缺少 #dock-tools-reset'); return; }
  const t0 = Date.now();
  await clickAt(btn.x, btn.y);
  let okState = null;
  while (Date.now() - t0 < 1500) {
    const s = await state();
    const floating = await ev('(function(){var g=window.SF.dock._api().groups||[]; return g.filter(function(x){return x.api&&x.api.location&&x.api.location.type==="floating";}).length;})()');
    const snap = await ev('(function(){try{return window.SF.dock.getLayoutSnapshot();}catch(e){return null;}})()');
    const maximized = snap ? snap.maximized : null;
    if (s.tabIds.length === 16 && s.groups.length === 6 && floating === 0 && !maximized) {
      okState = { ms: Date.now() - t0, s, floating, maximized };
      break;
    }
    await sleep(50);
  }
  const s = okState ? okState.s : await state();
  await shot('reset');
  const probs = [];
  if (!okState) probs.push('重置后未在 1.5s 内回到默认（tabs=' + s.tabIds.length + ' groups=' + s.groups.length + '）');
  else if (okState.ms > 300) probs.push('重置耗时 ' + okState.ms + 'ms >300');
  record('E.5 P5 重置布局', probs.length === 0, probs.length ? probs.join('; ') : ('重置 ' + (okState && okState.ms) + 'ms 回到 6 组 16 面板无浮动'), { ms: okState && okState.ms });
};

phases.exitRestore = async () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, '.tmp-build', 'qa', 'classic-baseline.json'), 'utf8'));
  const t0 = Date.now();
  await ev('(function(){window.SF.dock.disable(); return true;})()');
  const ms = Date.now() - t0;
  await sleep(500);
  const s = await state();
  const now = await ev('(function(){var ids=' + JSON.stringify(PANEL_NODES) + '; var out={}; Object.keys(ids).forEach(function(k){var n=document.getElementById(ids[k]); if(!n){out[k]=null;return;} var p=n.parentNode; out[k]={parent: p? (p.id||p.className||p.tagName):null, next: n.nextElementSibling? (n.nextElementSibling.id||n.nextElementSibling.tagName):null, hidden: n.classList.contains("hidden"), ariaModal: n.getAttribute("aria-modal")};}); return out;})()');
  const diffs = [];
  Object.keys(baseline).forEach((k) => {
    const a = baseline[k], b = now[k];
    if (!a || !b) { diffs.push(k + ' 缺失'); return; }
    if (a.parent !== b.parent) diffs.push(k + ' 父节点 ' + a.parent + '→' + b.parent);
    if (a.next !== b.next) diffs.push(k + ' 顺序 ' + a.next + '→' + b.next);
    if (a.hidden !== b.hidden) diffs.push(k + ' hidden ' + a.hidden + '→' + b.hidden);
    if (a.ariaModal !== b.ariaModal) diffs.push(k + ' aria-modal ' + a.ariaModal + '→' + b.ariaModal);
  });
  const probs = diffs.slice();
  if (s.dvNodes !== 0) probs.push('.dv-* 残留 ' + s.dvNodes);
  if (s.dockContainers !== 0) probs.push('dock 容器残留 ' + s.dockContainers);
  if (s.enabledKey !== '0') probs.push('enabled key=' + s.enabledKey);
  if (ms > 200) probs.push('退出耗时 ' + ms + 'ms >200');
  await shot('exit-restored');
  record('E.5 P6 退出还原经典布局', probs.length === 0,
    probs.length ? probs.join('; ') : ('退出 ' + ms + 'ms；16 节点父节点/顺序/hidden/aria-modal 全部还原；.dv-*=0；enabled=0'),
    { ms, diffs });
};

phases.reenter = async () => {
  const t = await ev('(function(){var t0=performance.now(); var ok=window.SF.dock.enable(); return {ok:ok, ms:Math.round((performance.now()-t0)*10)/10};})()');
  await sleep(800);
  const s = await state();
  const probs = [];
  if (!s.dockActive || s.hostCount !== 16) probs.push('再次开启失败 active=' + s.dockActive + ' hosts=' + s.hostCount);
  if (s.tabIds.length !== 16) probs.push('标签数 ' + s.tabIds.length);
  await shot('reenter');
  record('E.5 P7 退出后再次开启', probs.length === 0, probs.length ? probs.join('; ') : ('再次开启 ' + t.ms + 'ms，16 面板恢复'), { enableMs: t.ms });
};

/* ---------------- 主流程 ---------------- */
async function main() {
  const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
  targetInfo = await getTarget();
  client = await connect(targetInfo.webSocketDebuggerUrl, targetInfo);
  await client.send('Runtime.enable');
  await client.send('Page.enable');
  await client.send('Log.enable').catch(() => {});

  try {
    if (!only || only === 'boot') {
      await phases.boot();
    } else {
      /* 定向跑：仍要安装计数器（新 session 需要重装）并重载一次 */
      await client.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT_SRC });
      await reloadFresh(1200);
    }
    if (!only || only === 'layout') await phases.layout1440();
    if (!only || only === 'geom') {
      await phases.geom(1280, 800);
      await phases.geom(1024, 700);
      await phases.geom(940, 600);
    }
    if (!only || only === 'tabs16') await phases.tabs16at940();
    if (!only || only === 'classic') await phases.classicBaseline();
    if (!only || only === 'enable') await phases.enableTimed();
    if (!only || only === 'dragtab') {
      await phases.dragTab();
      await phases.persistAfterDrag();
    }
    if (!only || only === 'dragsash') {
      await phases.dragSash();
      await phases.persistAfterSash();
    }
    if (!only || only === 'switch') await phases.switchTabs();
    if (!only || only === 'idle') {
      await phases.idle();
      await phases.cpuIdle();
    }
    if (!only || only === 'close') await phases.closeReopen();
    if (!only || only === 'float') await phases.floatClamp();
    if (!only || only === 'dirty') await phases.dirtyData();
    if (!only || only === 'reset') await phases.reset();
    if (!only || only === 'exit') {
      await phases.exitRestore();
      await phases.reenter();
    }
  } catch (e) {
    record('EXCEPTION', false, e.message);
  }

  const exceptions = client.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => {
    const d = e.params.exceptionDetails;
    return ((d.exception && d.exception.description) || d.text || '').split('\n')[0] + ' @' + (d.url || '') + ':' + ((d.lineNumber || 0) + 1);
  });
  const out = {
    generatedAt: new Date().toISOString(),
    target: targetInfo && { url: targetInfo.url, title: targetInfo.title },
    phases: results,
    images,
    exceptions,
    pass: results.filter((r) => r.ok).length,
    fail: results.filter((r) => !r.ok).length
  };
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2));
  console.log('\n==== SUMMARY ====');
  results.forEach((r) => console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + r.phase + ' :: ' + r.detail));
  console.log('EXCEPTIONS ' + exceptions.length);
  exceptions.slice(0, 5).forEach((x) => console.log('  - ' + x));
  console.log('JSON ' + OUT_JSON);
  console.log(out.fail === 0 && exceptions.length === 0 ? 'RESULT ok' : 'RESULT problems');
  client.close();
  process.exit(out.fail === 0 && exceptions.length === 0 ? 0 : 2);
}

main().catch((e) => {
  console.error('FATAL', e && e.stack ? e.stack : e);
  process.exit(1);
});
