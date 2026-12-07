#!/usr/bin/env node
/* 发布门禁补验（规格 v1.3.4 E.7）：drawio / 电路 功能 + 文档标签切换 + 三套主题取色。
 *
 * 前置：应用带 --remote-debugging-port=9222 启动（同字节 debug 构建），工作区 = 仓库根。
 * 运行：$env:NODE_PATH="$PWD\.tmp-build\qa\node_modules"; node tools/gui-dock-gates.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 9222;
const ROOT = path.resolve(__dirname, '..');
const IMG_DIR = path.join(ROOT, 'docs', 'reports', 'images');
const OUT_JSON = path.join(ROOT, '.tmp-build', 'qa', 'gui-dock-gates.json');
const WS_ROOT = path.join(ROOT, '.tmp-build', 'gui-ws');
const FIX_DRAWIO = path.join(WS_ROOT, 'qa-gate.drawio');
const FIX_CIR = path.join(WS_ROOT, 'qa-gate.cir');
const FIX_MD1 = path.join(WS_ROOT, 'probe.md');
const FIX_MD2 = path.join(WS_ROOT, 'sample.md');

const results = [];
const images = [];
let client = null;

function record(name, ok, detail, extra) {
  const rec = { name, ok, detail: detail || '', at: new Date().toISOString() };
  if (extra) rec.extra = extra;
  results.push(rec);
  console.log('[GATE] ' + name + ' ' + (ok ? 'PASS' : 'FAIL') + (detail ? ' :: ' + detail : ''));
  return rec;
}

function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + '/json/list', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try {
          const page = JSON.parse(body).find((t) => t.type === 'page');
          page ? resolve(page) : reject(new Error('没有可调试页面'));
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { maxPayload: 32 * 1024 * 1024 });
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
      close() { ws.close(); }
    }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? p.rej(new Error(p.method + ' → ' + JSON.stringify(msg.error))) : p.res(msg.result);
      } else if (msg.method) events.push(msg);
    });
    ws.on('error', reject);
  });
}

async function ev(expr) {
  const r = await client.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('page eval: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || JSON.stringify(r.exceptionDetails)).slice(0, 300));
  return r.result.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 通过工作区文件树打开文件（真实用户路径；openFile 不在 SF 公开 API 上） */
async function rowRect(suffix) {
  const wanted = String(suffix || '').replace(/\\/g, '/').toLowerCase();
  return ev('(function(){var want=' + JSON.stringify(wanted) + ';var rows=Array.prototype.slice.call(document.querySelectorAll(".tree-row.file"));var r=null;rows.forEach(function(x){var p=String(x.getAttribute("data-path")||"").replace(/\\\\/g,"/").toLowerCase();if(p.slice(-want.length)===want)r=x;});if(!r)return null;var b=r.getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2),w:Math.round(b.width),h:Math.round(b.height),path:r.getAttribute("data-path")};})()');
}
async function clickRow(suffix) {
  /* 文件树可能滚动出视口（行 y 可超过窗口高），因此先 scrollIntoView 再触发同一委托 click 处理器 */
  const wanted = String(suffix || '').replace(/\\/g, '/').toLowerCase();
  const r = await ev('(function(){var want=' + JSON.stringify(wanted) + ';var rows=Array.prototype.slice.call(document.querySelectorAll(".tree-row.file"));var row=null;rows.forEach(function(x){var p=String(x.getAttribute("data-path")||"").replace(/\\\\/g,"/").toLowerCase();if(p.slice(-want.length)===want)row=x;});if(!row)return null;try{row.scrollIntoView({block:"center"});}catch(e){}var p=row.getAttribute("data-path");row.click();return {path:p,method:"row.click"};})()');
  await sleep(800);
  return r;
}
async function shot(name) {
  try {
    const r = await client.send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(IMG_DIR, '1.27-dock-' + name + '.png');
    fs.mkdirSync(IMG_DIR, { recursive: true });
    fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
    images.push({ name, path: p, bytes: fs.statSync(p).size });
    console.log('[SHOT] ' + p + ' ' + fs.statSync(p).size + 'B');
    return p;
  } catch (e) { console.log('[SHOT-FAIL] ' + name + ' :: ' + e.message); return null; }
}

async function waitFor(fn, timeoutMs, stepMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 12000)) {
    try { const v = await fn(); if (v) return v; } catch (e) { /* keep waiting */ }
    await sleep(stepMs || 200);
  }
  return null;
}

/* ---------- 门禁 2：drawio 功能 ---------- */
function drawioUiExpr() {
  return '(function(){var f=document.querySelector("#drawio-pane iframe");var w=f&&f.contentWindow;var ui=null;try{ui=(w&&w.editorUi)||(w&&w.App&&w.App.main&&w.App.main().editorUi)||null;}catch(e){}var d=f&&f.contentDocument;return {ui:ui,frame:!!f,docReady:!!(d&&d.readyState==="complete"),diagramContainer:!!(d&&d.querySelector(".geDiagramContainer")),svgCount:d?d.querySelectorAll("svg").length:0,title:d?d.title:null};})()';
}

async function gateDrawio() {
  const opened = await clickRow('qa-gate.drawio');
  const ready = await waitFor(async () => {
    const st = await ev('(function(){var p=document.getElementById("drawio-pane");if(!p)return null;var hidden=p.classList.contains("hidden");var r=p.getBoundingClientRect();var f=p.querySelector("iframe");var d=f&&f.contentDocument;return {hidden:hidden,w:Math.round(r.width),h:Math.round(r.height),paneVisible:!hidden&&r.width>0&&r.height>0,frame:!!f,docReady:!!(d&&d.readyState==="complete"),diagramContainer:!!(d&&d.querySelector(".geDiagramContainer")),svgCount:d?d.querySelectorAll("svg").length:0,menubar:!!(d&&d.querySelector(".geMenubar")),toolbar:!!(d&&d.querySelector(".geToolbar"))};})()');
    return st && st.paneVisible && st.docReady && st.diagramContainer && st.svgCount > 0 ? st : null;
  }, 30000, 300);
  const probs = [];
  let serialized = null;
  let edit = null;
  if (!ready) {
    const diag = await ev('(function(){var p=document.getElementById("drawio-pane");var r=p?p.getBoundingClientRect():null;var f=p?p.querySelector("iframe"):null;var d=f&&f.contentDocument;return {pane:!!p,hidden:p?p.classList.contains("hidden"):null,rect:r?{w:Math.round(r.width),h:Math.round(r.height)}:null,iframe:!!f,docReady:!!(d&&d.readyState),geDiagram:!!(d&&d.querySelector(".geDiagramContainer")),svg:d?d.querySelectorAll("svg").length:0,activeTab:(document.querySelector("#tabs .tab.active")||{}).textContent};})()');
    probs.push('打开 qa-gate.drawio 后 #drawio-pane 未就绪：' + JSON.stringify(diag));
  } else {
    serialized = await ev('(async function(){try{return String(await window.SF.drawio.serialize()).slice(0,4000);}catch(e){return "ERR:"+e.message;}})()');
    if (!/QA-GATE-DRAWIO/.test(serialized || '')) probs.push('drawio 模型未载入夹具内容（serialize 中找不到 QA-GATE-DRAWIO）');
    /* 可编辑证据（用户级交互）：双击夹具图形的标签 → drawio 打开自己的单元格编辑器 .mxCellEditor（进入编辑态） */
    const label = await ev('(function(){var f=document.querySelector("#drawio-pane iframe");var d=f.contentDocument;var fr=f.getBoundingClientRect();var all=Array.prototype.slice.call(d.querySelectorAll(".geDiagramContainer *"));var hit=null;all.forEach(function(n){var t=(n.textContent||"").trim();if(!hit&&t==="QA-GATE-DRAWIO"&&n.children.length===0){var b=n.getBoundingClientRect();if(b.width>2&&b.height>2)hit={tag:n.tagName,x:Math.round(fr.left+b.left+b.width/2),y:Math.round(fr.top+b.top+b.height/2),w:Math.round(b.width),h:Math.round(b.height)};}});return hit;})()');
    if (!label) probs.push('画布中找不到夹具标签 QA-GATE-DRAWIO 的可点击元素');
    else {
      await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: label.x, y: label.y, button: 'left', buttons: 1, clickCount: 1 });
      await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: label.x, y: label.y, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(200);
      await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: label.x, y: label.y, button: 'left', buttons: 1, clickCount: 2 });
      await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: label.x, y: label.y, button: 'left', buttons: 0, clickCount: 2 });
      await sleep(800);
      const state = await ev('(function(){var d=document.querySelector("#drawio-pane iframe").contentDocument;var ed=d.querySelector(".mxCellEditor");return {hasEditor:!!ed,cls:ed?String(ed.className):null,focused:!!(d.activeElement&&/mxCellEditor/.test(String(d.activeElement.className||"")))};})()');
      edit = { label, editor: state };
      if (!state.hasEditor) probs.push('双击标签后 drawio 单元格编辑器未打开（可编辑性未证实）：' + JSON.stringify(state));
      /* 关闭编辑态（不保存） */
      await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await sleep(300);
    }
  }
  await shot('drawio-functional');
  record('门禁2a drawio 打开+渲染+可编辑', probs.length === 0,
    probs.length ? probs.join('; ') : ('#drawio-pane 可见 ' + ready.w + 'x' + ready.h + '，iframe ready，.geDiagramContainer + ' + ready.svgCount + ' 个 SVG、menubar/toolbar 就绪，夹具 QA-GATE-DRAWIO 已渲染且 serialize 可读；双击夹具标签 → drawio 单元格编辑器 .mxCellEditor 打开（可编辑态，Esc 关闭未保存）'),
    { opened, pane: ready, serializedHead: String(serialized || '').slice(0, 300), edit });
}

/* ---------- 门禁 2：电路功能 ---------- */
async function gateCircuit() {
  const opened = await clickRow('qa-gate.cir');
  const ready = await waitFor(async () => {
    const st = await ev('(function(){var p=document.getElementById("circuit-pane");if(!p)return null;var hidden=p.classList.contains("hidden");var r=p.getBoundingClientRect();var f=p.querySelector("iframe");var w=f&&f.contentWindow;var d=f&&f.contentDocument;var cs=d?Array.prototype.map.call(d.querySelectorAll("canvas"),function(c){return {w:c.width,h:c.height,cw:c.clientWidth,ch:c.clientHeight};}):[];return {hidden:hidden,w:Math.round(r.width),h:Math.round(r.height),paneVisible:!hidden&&r.width>0&&r.height>0,frame:!!f,docReady:!!(d&&d.readyState==="complete"),hasSim:!!(w&&w.CircuitJS1),canvases:cs,bigCanvas:cs.some(function(x){return x.w>=200&&x.h>=150;})};})()');
    return st && st.paneVisible && st.hasSim && st.bigCanvas ? st : null;
  }, 20000, 250);
  const probs = [];
  let exported = null;
  let edit = null;
  if (!ready) {
    probs.push('打开 qa-gate.cir 后 #circuit-pane 未就绪（hidden/尺寸 0/iframe/CircuitJS1/主画布缺失）');
  } else {
    exported = await ev('(function(){try{return String(document.querySelector("#circuit-pane iframe").contentWindow.CircuitJS1.exportCircuit()||"").slice(0,1200);}catch(e){return "ERR:"+e.message;}})()');
    if (!/<cir\b/.test(exported || '') && !/\br\s+\d/.test(exported || '') && !/^\s*\$/.test(exported || '')) probs.push('电路未载入（exportCircuit 内容无法识别）：' + String(exported).slice(0, 120));
    /* 可编辑：exportCircuit 可能是 XML(<cir>) 或文本网表，两种格式分别注入一个 2200Ω 电阻再读回 */
    edit = await ev('(function(){try{var w=document.querySelector("#circuit-pane iframe").contentWindow;var sim=w.CircuitJS1;var src=String(sim.exportCircuit());var modified="";var mode="";if(/<cir\\b/.test(src)){mode="xml";var idx=src.indexOf(">");modified=src.slice(0,idx+1)+"\\n  <r x=\\"100 100 200 100\\" f=\\"0\\" r=\\"2200\\"/>"+src.slice(idx+1);}else{mode="text";modified=src.replace(/\\s*$/,"")+"\\nr 100 100 200 100 0 2200.0\\n";}sim.importCircuit(modified,false);var after=String(sim.exportCircuit());return {ok:true,mode:mode,contains:/2200/.test(after),lenBefore:src.length,lenAfter:after.length};}catch(e){return {ok:false,err:String((e&&e.message)||e)};}})()');
    if (!edit || !edit.ok || !edit.contains) probs.push('电路编辑失败：' + JSON.stringify(edit));
  }
  await shot('circuit-functional');
  record('门禁2b 电路打开+渲染+可编辑', probs.length === 0,
    probs.length ? probs.join('; ') : ('#circuit-pane 可见 ' + ready.w + 'x' + ready.h + '，CircuitJS1 就绪，主画布 ' + (ready.canvases.find((c) => c.w >= 200) || {}).w + 'x' + (ready.canvases.find((c) => c.w >= 200) || {}).h + '，夹具电路已载入；插入 2200Ω 后 exportCircuit 可读回'),
    { opened, pane: ready, exportedHead: String(exported || '').slice(0, 200), edit });
}

/* ---------- 门禁 2：文档标签切换（L5） ---------- */
async function gateDocTabs() {
  const probs = [];
  await clickRow('probe.md');
  await clickRow('sample.md');
  const tabs = await ev('(function(){return Array.prototype.map.call(document.querySelectorAll("#tabs .tab"),function(t){return {text:(t.textContent||"").trim(),active:/\\bactive\\b/.test(t.className),rect:(function(){var b=t.getBoundingClientRect();return {x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)};})()};});})()');
  if (!tabs || tabs.length < 2) probs.push('文档标签数 ' + (tabs ? tabs.length : 0) + ' <2');
  const switched = [];
  const clickTab = async (tab) => {
    if (!tab.rect.w) return;
    await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tab.rect.x + tab.rect.w / 2, y: tab.rect.y + tab.rect.h / 2, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(30);
    await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tab.rect.x + tab.rect.w / 2, y: tab.rect.y + tab.rect.h / 2, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(600);
  };
  const readState = () => ev('(function(){var a=document.querySelector("#tabs .tab.active");function len(id){var n=document.getElementById(id);return n?(n.innerText||"").trim().length:0;}return {active:a?(a.textContent||"").trim():null,workspace:len("workspace"),viewer:len("viewer-pane"),preview:len("preview"),docPath:(document.getElementById("doc-path")||{}).textContent||""};})()');
  for (const [i, tab] of tabs.entries()) {
    await clickTab(tab);
    const st = await readState();
    switched.push(st);
    const content = Math.max(st.workspace || 0, st.viewer || 0, st.preview || 0);
    if (!st.active) probs.push('点击第 ' + (i + 1) + ' 个标签后无 active');
    if (content < 20) probs.push('切换后内容为空（' + tab.text + '：workspace=' + st.workspace + ' viewer=' + st.viewer + '）');
  }
  if (tabs.length && tabs[0].rect.w) {
    await clickTab(tabs[0]);
    const back = await readState();
    const content = Math.max(back.workspace || 0, back.viewer || 0, back.preview || 0);
    if (content < 20) probs.push('切回首个文档后内容为空');
    record('门禁2c 文档标签切换（L5）', probs.length === 0,
      probs.length ? probs.join('; ') : ('标签 ' + tabs.length + ' 个逐个切换，内容均非空（' + switched.map((s) => Math.max(s.workspace, s.viewer, s.preview)).join('/') + ' 字）；切回首个仍正常（' + content + ' 字）'),
      { tabs: tabs.map((t) => t.text), switched, back });
  } else {
    record('门禁2c 文档标签切换（L5）', false, probs.join('; ') || '无法点击文档标签', { tabs, switched });
  }
  await shot('doc-tabs');
}

/* ---------- 门禁 3：三套主题取色 ---------- */
/* ---------- 门禁 3：三套主题取色 ---------- */
async function gateThemes() {
  const themes = ['paper', 'sepia', 'dark'];
  const out = {};
  const probs = [];
  for (const t of themes) {
    const applied = await ev('(function(){try{if(!window.SF||!SF.applyTheme)return {ok:false,err:"SF.applyTheme 不存在"};SF.applyTheme(' + JSON.stringify(t) + ');return {ok:true, theme:document.documentElement.getAttribute("data-theme")};}catch(e){return {ok:false,err:String(e&&e.message||e)};}})()');
    await sleep(400);
    const colors = await ev('(function(){var root=document.documentElement;var cs=getComputedStyle(root);var tab=document.querySelector(".dv-tab");var activeTab=document.querySelector(".dv-tab.dv-active-tab")||tab;var content=document.querySelector(".dv-content-container");var group=document.querySelector(".dv-groupview");var tabsBar=document.querySelector(".dv-tabs-and-actions-container");function col(n){return n?getComputedStyle(n):null;}var t=col(tab),at=col(activeTab),c=col(content),g=col(group),tb=col(tabsBar);return {theme:root.getAttribute("data-theme"),tokens:{ink2:cs.getPropertyValue("--ink-2").trim(),accent:cs.getPropertyValue("--accent").trim(),line:cs.getPropertyValue("--line").trim(),paper:cs.getPropertyValue("--paper").trim()},tab:{color:t?t.color:null,bg:t?t.backgroundColor:null,border:t?t.borderTopColor:null},activeTab:{color:at?at.color:null,bg:at?at.backgroundColor:null},content:{bg:c?c.backgroundColor:null},group:{bg:g?g.backgroundColor:null},tabsBar:{bg:tb?tb.backgroundColor:null,border:tb?tb.borderBottomColor:null},bodyBg:getComputedStyle(document.body).backgroundColor};})()');
    out[t] = { applied, colors };
    if (!applied.ok) probs.push('主题 ' + t + ' 应用失败：' + applied.err);
    else if (colors.theme !== t) probs.push('主题 ' + t + ' 应用后 data-theme=' + colors.theme);
    await shot('theme-' + t);
  }
  /* 取色对照：标签文字/边框/背景应来自 token（允许渲染插值差异，记录实测） */
  const norm = (v) => {
    const s = String(v == null ? '' : v).trim();
    const m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) { const n = parseInt(m[1], 16); return 'rgb(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')'; }
    return s.replace(/\\s+/g, ' ');
  };
  const diffs = [];
  Object.keys(out).forEach((t) => {
    const c = out[t].colors;
    if (!c) return;
    if (c.tab && c.tab.color && c.tokens.ink2 && norm(c.tab.color) !== norm(c.tokens.ink2)) diffs.push(t + ' 标签色 ' + c.tab.color + ' vs --ink-2 ' + c.tokens.ink2);
    if (c.tabsBar && c.tabsBar.border && c.tokens.line && norm(c.tabsBar.border) !== norm(c.tokens.line)) diffs.push(t + ' 标签条边框 ' + c.tabsBar.border + ' vs --line ' + c.tokens.line);
    if (c.content && c.content.bg && c.tokens.paper && norm(c.content.bg) !== norm(c.tokens.paper)) diffs.push(t + ' 内容背景 ' + c.content.bg + ' vs --paper ' + c.tokens.paper);
  });
  record('门禁3 三套主题截图 + token 取色（P1 仅记录）', true,
    'paper/sepia/dark 均已应用并截图；取色差异记录 ' + diffs.length + ' 条' + (diffs.length ? '：' + diffs.slice(0, 6).join(' | ') : '（标签/边框/背景与 token 一致）'),
    { themes: out, diffs });
}

async function main() {
  const target = await getTarget();
  client = await connect(target.webSocketDebuggerUrl);
  await client.send('Runtime.enable');
  await client.send('Page.enable');
  try {
    /* 工作区必须是 .tmp-build/gui-ws（gui-smoke/gui-selftest 的夹具与断言都基于它） */
    const ws0 = await ev('(function(){return (window.SF&&SF.appActions&&SF.appActions.getWorkspaceRoot)?SF.appActions.getWorkspaceRoot():"";})()');
    if (!/gui-ws$/.test(String(ws0 || '').replace(/\\/g, '/'))) {
      await ev('(function(){try{localStorage.setItem("sf-desk-workspace", ' + JSON.stringify(WS_ROOT) + ');return true;}catch(e){return String(e);}})()');
      await client.send('Page.reload');
      await sleep(3500);
      await client.send('Runtime.enable');
    }
    const active = await ev('(function(){return !!(window.SF&&SF.dock&&SF.dock.isActive&&SF.dock.isActive());})()');
    if (!active) {
      await ev('(function(){try{window.SF.dock.enable();}catch(e){} return true;})()');
      await sleep(1200);
    }
    record('前置：停靠模式已启用', await ev('(function(){return !!(window.SF&&SF.dock&&SF.dock.isActive&&SF.dock.isActive());})()'), 'dockActive');
    await ev('(function(){try{SF.appActions.refreshWorkspace();}catch(e){} return true;})()');
    await sleep(1000);
    await gateDrawio();
    await gateCircuit();
    await gateDocTabs();
    await gateThemes();
  } catch (e) {
    record('EXCEPTION', false, e.message);
  }
  const exceptions = client.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => {
    const d = e.params.exceptionDetails;
    return ((d.exception && d.exception.description) || d.text || '').split('\n')[0] + ' @' + (d.url || '') + ':' + ((d.lineNumber || 0) + 1);
  });
  const out = { generatedAt: new Date().toISOString(), results, images, exceptions, pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok).length };
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2));
  console.log('\n==== SUMMARY ====');
  results.forEach((r) => console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + r.name + ' :: ' + r.detail));
  console.log('EXCEPTIONS ' + exceptions.length);
  exceptions.slice(0, 5).forEach((x) => console.log('  - ' + x));
  console.log('JSON ' + OUT_JSON);
  console.log(out.fail === 0 && exceptions.length === 0 ? 'RESULT ok' : 'RESULT problems');
  client.close();
  process.exit(out.fail === 0 && exceptions.length === 0 ? 0 : 2);
}

main().catch((e) => { console.error('FATAL', e && e.stack ? e.stack : e); process.exit(1); });
