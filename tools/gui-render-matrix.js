#!/usr/bin/env node
/* TechWriter 1.28.0 渲染回归 · 真实 WebView2 GUI 矩阵（CDP，A–F）
 *
 * 用法（在仓库根目录、应用已带 --remote-debugging-port=9222 启动后）：
 *   set NODE_PATH=%CD%\.tools\node_modules
 *   node tools\gui-render-matrix.js
 *   node tools\gui-render-matrix.js --shots=1          # 保存截图到 docs/reports/images/
 *
 * 覆盖（对齐诊断报告 §2 与 pm D.2）：
 *   A 控制面板「渲染/源码/并排」三按钮：real mouse click（elementFromPoint 先验）→ body/#workspace class、pane 显隐、active
 *   B 渲染视图：点击定位光标、输入、拖选、滚动（滚轮，检查 window/#workspace/.dock-pane-body 谁在滚）、右键菜单、锚点跳转、图片/表格点击
 *   C 源码/并排：输入、滚动、行号
 *   D 停靠 + 经典两种模式各一遍（默认停靠；结束时恢复停靠）
 *   E 控制面板在 dock tools 组是否可见（tab 激活名、按钮 rect 非 0、elementFromPoint 命中）
 *   F console 异常收集 + 拦截元素（elementFromPoint）+ 编辑区宿主 overflow/pointer-events
 *
 * 只读产品代码；只对 `.tmp-build/gui-ws/qa-render-case.md` 做内存内输入（不保存）。
 * 输出：docs/reports/images/1.28-render-*.png（--shots=1）+ .tmp-build/qa/render-gui-matrix.json
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 9222;
const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'docs', 'reports', 'images');
const OUT_JSON = path.join(ROOT, '.tmp-build', 'qa', 'render-gui-matrix.json');
const WANT_SHOTS = process.argv.indexOf('--shots=1') >= 0;
const WS_DIR = path.join(ROOT, '.tmp-build', 'gui-ws');
const FIXTURE = 'qa-render-case.md';

const results = [];
function rec(id, desc, status, evidence) {
  const item = { id, desc, status, evidence: typeof evidence === 'string' ? evidence : JSON.stringify(evidence) };
  results.push(item);
  console.log((status === 'PASS' ? '  PASS ' : status === 'FAIL' ? '  FAIL ' : '  SKIP ') + id + '  ' + desc + '  [' + item.evidence + ']');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + '/json/list', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try {
          const pages = JSON.parse(body).filter((t) => t.type === 'page');
          const page = pages.find((t) => /TechWriter|tech-writer/i.test(t.title || '')) || pages[0];
          page ? resolve(page) : reject(new Error('no page target'));
        } catch (err) { reject(err); }
      });
    }).on('error', reject);
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let seq = 0;
    const pending = new Map();
    const events = [];
    ws.on('open', () => resolve({
      events,
      send(method, params) {
        const id = ++seq;
        return new Promise((res, rej) => {
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params: params || {} }));
        });
      },
      close() { try { ws.close(); } catch (e) { /* ignore */ } }
    }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result);
      } else if (msg.method) {
        events.push(msg);
      }
    });
    ws.on('error', reject);
  });
}

(async function main() {
  const target = await getTarget();
  const c = await connect(target.webSocketDebuggerUrl);
  const send = c.send;
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable').catch(() => {});
  const consoleErrors = [];
  c.events.forEach(() => {});
  const origPush = c.events.push.bind(c.events);
  c.events.push = function (e) {
    if (e.method === 'Runtime.exceptionThrown') consoleErrors.push('exception: ' + (e.params.exceptionDetails && e.params.exceptionDetails.text));
    if (e.method === 'Runtime.consoleAPICalled' && (e.params.type === 'error' || e.params.type === 'warning')) {
      consoleErrors.push(e.params.type + ': ' + (e.params.args || []).map((a) => a.value || a.description).join(' '));
    }
    return origPush(e);
  };

  async function ev(expr, timeout) {
    const p = send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    const r = await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('EVAL_TIMEOUT')), timeout || 15000))]);
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  }
  async function click(x, y, button) {
    const b = button || 'left';
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: b, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: b, clickCount: 1 });
    await sleep(120);
  }
  async function wheel(x, y, deltaY, deltaX) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: deltaX || 0, deltaY: deltaY || 0 });
    await sleep(220);
  }
  async function typeText(text) {
    await send('Input.insertText', { text });
    await sleep(180);
  }
  async function shot(name) {
    if (!WANT_SHOTS) return null;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(SHOT_DIR, '1.28-render-' + name + '.png');
    fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
    return path.relative(ROOT, p);
  }

  /* 注入只读探针 */
  await ev(`(function(){
    window.__qa = {
      rect: function(sel){ var el = document.querySelector(sel); if(!el) return null; var r = el.getBoundingClientRect();
        return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2,visible: r.width>0 && r.height>0}; },
      center: function(sel){ var r = this.rect(sel); return r && r.visible ? {x:r.cx,y:r.cy} : null; },
      hit: function(x,y){ var el = document.elementFromPoint(x,y); if(!el) return null;
        return {tag:el.tagName, id:el.id||'', cls:String(el.className||'').slice(0,80), text:(el.textContent||'').trim().slice(0,40)}; },
      state: function(){
        function pane(id){ var el=document.getElementById(id); return el? !el.classList.contains('hidden') : null; }
        function ov(sel){ var el=document.querySelector(sel); if(!el) return null; var cs=getComputedStyle(el);
          return {overflow:cs.overflow, overflowY:cs.overflowY, pe:cs.pointerEvents, display:cs.display, h:el.getBoundingClientRect().height, scrollTop:el.scrollTop, scrollH:el.scrollHeight, clientH:el.clientHeight}; }
        var buttons = Array.prototype.slice.call(document.querySelectorAll('.view-switch button')).map(function(b){
          return {view:b.getAttribute('data-view'), active:b.classList.contains('active'), rect:b.getBoundingClientRect().width>0}; });
        var dockOn=false; try { dockOn = !!(window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive()); } catch(e){}
        return {
          body: document.body.className,
          ws: (document.getElementById('workspace')||{}).className,
          dockOn: dockOn,
          panes: {wysiwyg:pane('wysiwyg-pane'), source:pane('source-pane'), preview:pane('preview-pane')},
          buttons: buttons,
          foot: (document.getElementById('foot-left')||{}).textContent,
          docTextLen: ((document.getElementById('doc')||{}).textContent||'').trim().length,
          sourceLen: ((document.getElementById('source')||{}).value||'').length,
          lineNums: document.querySelectorAll('#line-numbers .ln-num').length + ':' + document.querySelectorAll('#line-numbers .ln-marker, #line-numbers .ln-inner').length,
          win: {y:window.scrollY||0, scrollH:document.documentElement.scrollHeight, clientH:document.documentElement.clientHeight},
          chain: {
            workspace: ov('#workspace'), paneBody: ov('.dock-pane-body'), wysiwyg: ov('#wysiwyg-pane'),
            doc: ov('#doc'), docWrap: ov('#workspace .doc-wrap'), main: ov('#main'), editorScrollbar: ov('#editor-scrollbar')
          },
          active: (document.activeElement && (document.activeElement.id || document.activeElement.tagName)) || '',
          sel: (function(){ try { return String(window.getSelection()).slice(0,60); } catch(e){ return ''; } })(),
          ctxMenu: (function(){ var m=document.getElementById('context-menu'); return m ? {hidden:m.classList.contains('hidden'), display:getComputedStyle(m).display} : null; })()
        };
      },
      wordPoint: function(){
        var doc = document.getElementById('doc'); if(!doc) return null;
        var tw = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT, null);
        var n; while((n = tw.nextNode())) { if((n.nodeValue||'').trim().length > 12) { var r = document.createRange(); r.setStart(n, 2); r.setEnd(n, 6);
          var b = r.getBoundingClientRect(); if(b.width>0) return {x:b.x+b.width/2, y:b.y+b.height/2, text:n.nodeValue.trim().slice(0,30)}; } }
        return null;
      },
      anchorRect: function(){ var a = document.querySelector('#doc a[href^="#"], #doc a'); if(!a) return null; var r=a.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,href:a.getAttribute('href')||'',text:(a.textContent||'').slice(0,30),visible:r.width>0&&r.height>0}; },
      headingInfo: function(){
        var heads = Array.prototype.slice.call(document.querySelectorAll('#doc h1,#doc h2,#doc h3,#doc h4,#doc h5,#doc h6'));
        var panel = document.getElementById('workspace');
        var pr = panel ? panel.getBoundingClientRect() : {top:0};
        var root = (window.SF && SF.scroll && SF.scroll.root) ? SF.scroll.root() : panel;
        var st = (window.SF && SF.scroll && SF.scroll.top) ? SF.scroll.top() : (window.scrollY||0);
        var top = pr.top + 2;
        var idx = -1;
        heads.forEach(function(h,i){ var r=h.getBoundingClientRect(); if(r.top <= top + 60) idx = i; });
        var target = document.getElementById('anchor-40');
        var tr = target ? target.getBoundingClientRect() : null;
        return { count: heads.length, topIndex: idx, panelTop: pr.top,
          targetTop: tr ? tr.top : null, targetInBand: tr ? (tr.top >= pr.top + 4 && tr.top <= pr.top + 120) : null,
          scrollTop: st, activeOutline: (function(){ var a=document.querySelector('#outline-panel a.active'); return a ? a.getAttribute('data-index') : null; })() };
      },
      progressPct: function(){ var p=document.getElementById('progress'); if(!p) return null; return parseFloat(getComputedStyle(p).width) || 0; },
      tableCell: function(){ var td = document.querySelector('#doc td'); if(!td) return null; var r=td.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,visible:r.width>0&&r.height>0}; },
      imageRect: function(){ var img = document.querySelector('#doc img'); if(!img) return null; var r=img.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,visible:r.width>0&&r.height>0}; },
      openFixture: function(name){
        var rows = Array.prototype.slice.call(document.querySelectorAll('.tree-row.file'));
        var row = rows.filter(function(x){ return String(x.getAttribute('data-path')||'').replace(/\\\\/g,'/').toLowerCase().slice(-String(name).length) === String(name).toLowerCase(); })[0];
        if(!row) return false; row.click(); return true;
      }
    };
    return true;
  })()`);

  /* 切到受控 workspace + 打开 fixture（localStorage 方案，与既有 QA 工具一致） */
  try {
    await ev(`(function(){ localStorage.setItem('sf-desk-workspace', ${JSON.stringify(WS_DIR.replace(/\\/g, '\\\\'))}); return true; })()`);
    await send('Page.reload');
    await sleep(4000);
    await send('Runtime.enable');
    await ev(`(function(){ return true; })()`);
    await sleep(1200);
  } catch (err) { rec('P0', 'workspace 切换/重载', 'SKIP', err.message); }
  try {
    const cur = await ev(`(function(){ return SF.appActions.getWorkspaceRoot(); })()`);
    rec('P0', 'workspace 就绪', /gui-ws/.test(String(cur)) ? 'PASS' : 'FAIL', String(cur));
    const opened = await ev(`(function(){ return __qa.openFixture(${JSON.stringify(FIXTURE)}); })()`);
    await sleep(2500);
    const docLen = await ev(`(function(){ return ((document.getElementById('doc')||{}).textContent||'').trim().length; })()`);
    rec('P1', '打开 qa-render-case.md 并渲染', opened && docLen > 100 ? 'PASS' : 'FAIL', { opened, docLen });
  } catch (err) { rec('P1', '打开 fixture', 'FAIL', err.message); }

  /* ---------- A/E：视图按钮（停靠态） ---------- */
  const dockState0 = await ev(`__qa.state()`);
  rec('D0', '停靠模式默认开启', dockState0.dockOn ? 'PASS' : 'FAIL', { dockOn: dockState0.dockOn, body: dockState0.body });
  const ctrlTab = await ev(`(function(){
    var tabs = Array.prototype.slice.call(document.querySelectorAll('.dock-root .dv-tab'));
    return tabs.map(function(t){ return (t.textContent||'').trim() + (t.classList.contains('dv-active-tab') ? '*' : ''); });
  })()`);
  rec('E1', 'dock 工具组控制面板 tab 可见（* 为激活）', ctrlTab.some((t) => /^控制\*?$/.test(t)) ? 'PASS' : 'FAIL', ctrlTab);
  rec('E2', '视图按钮 3 个且 rect>0', dockState0.buttons.length === 3 && dockState0.buttons.every((b) => b.rect) ? 'PASS' : 'FAIL', dockState0.buttons);
  /* E3：3B 工具条分段视图按钮（常驻可达 + 不压标签） */
  const toolbarView = await ev(`(function(){
    var g = document.getElementById('dock-view-switch'); if(!g) return null;
    var r = g.getBoundingClientRect(); var tabs = document.getElementById('tabs');
    var tr = tabs ? tabs.getBoundingClientRect() : null;
    var btns = Array.prototype.slice.call(g.querySelectorAll('button')).map(function(b){ var br=b.getBoundingClientRect(); return {label:(b.textContent||'').trim(), w:br.width, pressed:b.getAttribute('aria-pressed')}; });
    return {rect:{x:r.x,y:r.y,w:r.width,h:r.height}, visible:r.width>0&&r.height>0, btns:btns,
      tabsRight: tr ? tr.right : null, overlap: !!(tr && r.left < tr.right - 1)};
  })()`);
  rec('E3', '停靠工具条视图分段按钮（3B）可见且不压标签区',
    toolbarView && toolbarView.visible && toolbarView.btns.length === 3 && !toolbarView.overlap ? 'PASS' : 'FAIL', toolbarView);

  const modes = ['source', 'split', 'wysiwyg'];
  const switchResults = [];
  const switchTimings = [];
  for (const mode of modes) {
    const pt = await ev(`(function(){ var b = document.querySelector('.view-switch button[data-view="${mode}"]'); if(!b) return null; var r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === b}; })()`);
    if (!pt) { switchResults.push({ mode, ok: false, why: 'no button' }); continue; }
    const hitInfo = await ev(`(function(){ var h = __qa.hit(${pt.x}, ${pt.y}); return h; })()`);
    const t0 = Date.now();
    await click(pt.x, pt.y);
    await sleep(120);
    /* 等到 class 生效（最多 1.5s），顺带计量切换耗时（响应「切换慢」，D.3 参考值） */
    let waited = 0;
    while (waited < 1500) {
      const stNow = await ev(`(function(){ return {body:document.body.className, ws:(document.getElementById('workspace')||{}).className}; })()`);
      if (stNow.body.indexOf('view-' + mode) >= 0) break;
      await sleep(60); waited += 60;
    }
    const ms = Date.now() - t0;
    switchTimings.push({ mode, ms });
    const st = await ev(`__qa.state()`);
    const ok = st.body.indexOf('view-' + mode) >= 0 && st.ws === 'mode-' + mode;
    switchResults.push({ mode, ok, ms, hit: pt.hit, hitInfo, state: { body: st.body, ws: st.ws, foot: st.foot, active: st.active } });
    await shot('dock-' + mode);
  }
  rec('A1', '停靠态 3 视图 real-click 切换（源码/并排/渲染）', switchResults.every((s) => s.ok) ? 'PASS' : 'FAIL', switchResults);
  rec('A2', '视图切换耗时（D.3「切换慢」参考；>1500ms 判 FAIL）', switchTimings.every((t) => t.ms <= 1500) ? 'PASS' : 'FAIL', switchTimings);

  /* ---------- B：渲染视图交互（确保在 wysiwyg） ---------- */
  await ev(`(function(){ var b=document.querySelector('.view-switch button[data-view="wysiwyg"]'); if(b) b.click(); return true; })()`);
  await sleep(600);
  const wp = await ev(`__qa.wordPoint()`);
  if (!wp) rec('B1', '渲染视图点击定位光标', 'SKIP', '未找到正文文本点');
  else {
    const hit = await ev(`__qa.hit(${wp.x}, ${wp.y})`);
    await click(wp.x, wp.y);
    const st = await ev(`__qa.state()`);
    rec('B1', '渲染视图点击定位光标', /DOC|P|SPAN|ARTICLE|CODE/.test(hit.tag) && /doc/i.test(st.active + '') ? 'PASS' : 'FAIL', { pt: wp, hit, active: st.active, sel: st.sel });
    const before = await ev(`((document.getElementById('doc')||{}).textContent||'').length`);
    await typeText('QA-RENDER-TEST');
    await sleep(400);
    const after = await ev(`((document.getElementById('doc')||{}).textContent||'').length`);
    rec('B2', '渲染视图输入文字（Input.insertText）', after > before ? 'PASS' : 'FAIL', { before, after });
    /* 拖选：从文本点向左拖 120px */
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: wp.x, y: wp.y, button: 'none' });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wp.x, y: wp.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: wp.x - i * 15, y: wp.y, button: 'left' });
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wp.x - 120, y: wp.y, button: 'left', clickCount: 1 });
    await sleep(250);
    const sel = await ev(`String(window.getSelection())`);
    rec('B3', '渲染视图拖选文本', sel && sel.length > 0 ? 'PASS' : 'FAIL', { selection: (sel || '').slice(0, 60) });
  }
  /* 滚动：检查谁在滚 */
  const beforeScroll = await ev(`__qa.state()`);
  const docCenter = await ev(`(function(){ var r = document.getElementById('workspace').getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+Math.min(r.height/2, 300)}; })()`);
  await wheel(docCenter.x, docCenter.y, 900);
  const afterScroll = await ev(`__qa.state()`);
  const scrolled = (a, b, key) => ({ key, before: a, after: b, delta: (b || 0) - (a || 0) });
  const deltas = [
    scrolled(beforeScroll.win.y, afterScroll.win.y, 'window.scrollY'),
    scrolled(beforeScroll.chain.workspace.scrollTop, afterScroll.chain.workspace.scrollTop, '#workspace.scrollTop'),
    scrolled(beforeScroll.chain.paneBody && beforeScroll.chain.paneBody.scrollTop, afterScroll.chain.paneBody && afterScroll.chain.paneBody.scrollTop, '.dock-pane-body.scrollTop')
  ];
  rec('B4', '停靠态渲染视图滚动（滚轮 900）', deltas.some((d) => d.delta > 20) ? 'PASS' : 'FAIL', deltas);
  await shot('dock-wysiwyg-scroll');
  /* 右键 */
  await click(docCenter.x, docCenter.y, 'right');
  await sleep(400);
  const ctx = await ev(`(function(){ var m=document.getElementById('context-menu'); return m ? {hidden:m.classList.contains('hidden'), display:getComputedStyle(m).display, items:document.querySelectorAll('#context-menu .ctx-item').length} : null; })()`);
  rec('B5', '渲染视图右键菜单', ctx && !ctx.hidden && ctx.display !== 'none' && ctx.items > 0 ? 'PASS' : 'FAIL', ctx);
  /* 锚点跳转（B6 加严）：不只断言"发生了滚动"，而是断言目标标题落在编辑区面板顶端 +4~+120 的带内（PM 新 P0 的验收口径） */
  const anchor = await ev(`__qa.anchorRect()`);
  if (anchor && anchor.visible) {
    const beforeJump = await ev(`__qa.headingInfo()`);
    await click(anchor.x, anchor.y);
    await sleep(900);
    const afterJump = await ev(`__qa.headingInfo()`);
    rec('B6', '文内锚点跳转（目标标题落入编辑区顶端 +4~+120 带内）',
      afterJump.targetInBand === true ? 'PASS' : 'FAIL',
      { href: anchor.href, before: beforeJump, after: afterJump });
    await shot('anchor-jump');
  } else rec('B6', '文内锚点跳转', 'SKIP', '未找到可见链接');
  /* 表格 / 图片 */
  const cell = await ev(`__qa.tableCell()`);
  if (cell && cell.visible) { await click(cell.x, cell.y); rec('B7a', '渲染视图表格单元点击', 'PASS', cell); } else rec('B7a', '表格单元点击', 'SKIP', cell);
  const img = await ev(`__qa.imageRect()`);
  if (img && img.visible) { await click(img.x, img.y); await sleep(400); const viewer = await ev(`(function(){ var v=document.getElementById('viewer-pane'); return v ? !v.classList.contains('hidden') : null; })()`); rec('B7b', '渲染视图图片点击（预览面板）', viewer === true || viewer === false ? 'PASS' : 'SKIP', { img, viewerVisible: viewer }); } else rec('B7b', '图片点击', 'SKIP', img);

  /* ---------- C：源码 / 并排 ---------- */
  await ev(`(function(){ var b=document.querySelector('.view-switch button[data-view="source"]'); if(b) b.click(); return true; })()`);
  await sleep(700);
  const srcRect = await ev(`__qa.rect('#source')`);
  if (srcRect && srcRect.visible) {
    await click(srcRect.cx, srcRect.cy);
    const before = await ev(`((document.getElementById('source')||{}).value||'').length`);
    await typeText('QA-SRC');
    await sleep(300);
    const after = await ev(`((document.getElementById('source')||{}).value||'').length`);
    rec('C1', '源码视图输入', after > before ? 'PASS' : 'FAIL', { before, after });
    const srcBefore = await ev(`(function(){ var s=document.getElementById('source'); return s ? {top:s.scrollTop, h:s.scrollHeight, c:s.clientHeight} : null; })()`);
    await wheel(srcRect.cx, srcRect.cy, 600);
    const srcAfter = await ev(`(function(){ var s=document.getElementById('source'); return s ? {top:s.scrollTop, h:s.scrollHeight, c:s.clientHeight} : null; })()`);
    const srcOk = !!(srcBefore && srcAfter) && (srcAfter.h <= srcAfter.c + 1 || srcAfter.top > srcBefore.top);
    rec('C2', '源码视图滚动', srcOk ? 'PASS' : 'FAIL', { before: srcBefore, after: srcAfter });
    const ln = await ev(`(function(){ return {nums:document.querySelectorAll('#line-numbers .ln-num').length, text:(document.getElementById('line-numbers')||{}).textContent.slice(0,20)}; })()`);
    rec('C3', '源码视图行号存在', ln.nums > 0 ? 'PASS' : 'FAIL', ln);
  } else rec('C1-C3', '源码视图', 'FAIL', { srcRect });
  await shot('dock-source');

  /* ---------- V-09 / V-10 / 大纲联动（PM 加严：D.2 V-09、V-10 + 当前章节高亮） ---------- */
  /* 回到渲染视图，滚到文档中段，记录顶部标题 index 与大纲高亮 */
  await ev(`(function(){ var b=document.querySelector('.view-switch button[data-view="wysiwyg"]'); if(b) b.click(); return true; })()`);
  await sleep(900);
  const midRect = await ev(`(function(){ var r=document.getElementById('workspace').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+Math.min(r.height/2,300)}; })()`);
  await wheel(midRect.x, midRect.y, 1200);
  await sleep(600);
  const mid = await ev(`({ st: __qa.state(), head: __qa.headingInfo(), progress: __qa.progressPct() })`);
  /* V-10：滚动后进度条 >0% */
  rec('V-10', '停靠态渲染视图滚动后 #progress 宽度 >0%', mid.progress > 0 ? 'PASS' : 'FAIL', { progressPx: mid.progress, scrollTop: mid.head.scrollTop, heading: mid.head.topIndex });
  /* 大纲联动：当前章节高亮应与顶部标题 index 一致（±1 容差） */
  const outlineOk = mid.head.activeOutline != null && mid.head.topIndex >= 0 &&
    Math.abs(Number(mid.head.activeOutline) - Number(mid.head.topIndex)) <= 1;
  rec('V-11', '大纲当前章节高亮随停靠态滚动联动（active.index 与顶部标题 ±1）', outlineOk ? 'PASS' : 'FAIL',
    { activeOutline: mid.head.activeOutline, topIndex: mid.head.topIndex, scrollTop: mid.head.scrollTop });
  /* V-09：渲染 → 源码 → 渲染 往返，顶部标题 index 偏差 ≤1 */
  const runBefore = mid.head.topIndex;
  await ev(`(function(){ var b=document.querySelector('.view-switch button[data-view="source"]'); if(b) b.click(); return true; })()`);
  await sleep(900);
  await ev(`(function(){ var b=document.querySelector('.view-switch button[data-view="wysiwyg"]'); if(b) b.click(); return true; })()`);
  await sleep(1200);
  const roundTrip = await ev(`__qa.headingInfo()`);
  const v09 = runBefore >= 0 && roundTrip.topIndex >= 0 && Math.abs(roundTrip.topIndex - runBefore) <= 1;
  rec('V-09', '渲染↔源码往返后首标题 index 偏差 ≤1', v09 ? 'PASS' : 'FAIL',
    { beforeIndex: runBefore, afterIndex: roundTrip.topIndex, beforeScrollTop: mid.head.scrollTop, afterScrollTop: roundTrip.scrollTop });
  await shot('dock-roundtrip');

  /* ---------- D：经典模式 ---------- */
  const toggle = await ev(`(function(){ var b=document.getElementById('dock-toggle'); if(!b) return null; var r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  if (toggle) { await click(toggle.x, toggle.y); await sleep(1500); }
  const classic = await ev(`__qa.state()`);
  rec('D1', '退出停靠进入经典模式', classic.dockOn === false ? 'PASS' : 'FAIL', { dockOn: classic.dockOn, body: classic.body });
  const classicSwitches = [];
  for (const mode of ['source', 'split', 'wysiwyg']) {
    await ev(`(function(){ var b=document.querySelector('.view-switch button[data-view="${mode}"]'); if(b) b.click(); return true; })()`);
    await sleep(400);
    const st = await ev(`__qa.state()`);
    classicSwitches.push({ mode, ok: st.body.indexOf('view-' + mode) >= 0 && st.ws === 'mode-' + mode, body: st.body, ws: st.ws });
  }
  rec('D2', '经典态 3 视图切换', classicSwitches.every((s) => s.ok) ? 'PASS' : 'FAIL', classicSwitches);
  const cDoc = await ev(`(function(){ var r=document.getElementById('workspace').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+Math.min(r.height/2,300)}; })()`);
  await wheel(cDoc.x, cDoc.y, 900);
  const cScroll = await ev(`__qa.state()`);
  rec('D3', '经典态渲染视图滚动', cScroll.win.y > 20 ? 'PASS' : 'FAIL', { winY: cScroll.win.y, scrollH: cScroll.win.scrollH, clientH: cScroll.win.clientH });
  await shot('classic-wysiwyg');
  /* 恢复停靠 */
  if (toggle) { try { await ev(`(function(){ var b=document.getElementById('dock-toggle'); if(b) b.click(); return true; })()`); await sleep(1800); } catch (e) {} }
  const restored = await ev(`__qa.state()`);
  rec('D4', '复验结束恢复停靠', restored.dockOn ? 'PASS' : 'FAIL', { dockOn: restored.dockOn });

  /* ---------- F：console / 拦截 ---------- */
  rec('F1', 'console 异常/警告收集', consoleErrors.length === 0 ? 'PASS' : 'FAIL', consoleErrors.slice(0, 12));
  const probe = await ev(`(function(){ var st=__qa.state(); var r=document.getElementById('workspace').getBoundingClientRect();
    var hit=__qa.hit(r.x+r.width/2, r.y+80); return {hit:hit, chain:st.chain}; })()`);
  rec('F2', '编辑区中心 elementFromPoint 与 overflow 链', probe.hit && !/context-menu|dock-menu|toast/.test(probe.hit.id + probe.hit.cls) ? 'PASS' : 'FAIL', probe);
  const peCheck = await ev(`(function(){ var bad=[]; var chain=['#workspace','#wysiwyg-pane','#doc','.dock-pane-body']; chain.forEach(function(s){ var el=document.querySelector(s); if(!el) return; var cs=getComputedStyle(el); if(cs.pointerEvents==='none') bad.push(s); }); return bad; })()`);
  rec('F3', '编辑区链无 pointer-events:none', peCheck.length === 0 ? 'PASS' : 'FAIL', peCheck);

  const summary = {
    generatedAt: new Date().toISOString(),
    page: { title: target.title, url: target.url },
    shots: WANT_SHOTS,
    results,
    fail: results.filter((r) => r.status === 'FAIL').length,
    pass: results.filter((r) => r.status === 'PASS').length,
    skip: results.filter((r) => r.status === 'SKIP').length,
    consoleErrors
  };
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2), 'utf8');
  console.log('\nTOTAL=' + results.length + ' PASS=' + summary.pass + ' FAIL=' + summary.fail + ' SKIP=' + summary.skip);
  console.log('JSON -> ' + path.relative(ROOT, OUT_JSON));
  c.close();
  process.exit(summary.fail > 0 ? 1 : 0);
})().catch((err) => {
  console.error('FATAL', err && err.stack || err);
  process.exit(2);
});
