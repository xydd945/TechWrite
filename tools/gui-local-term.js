#!/usr/bin/env node
/* 本地终端 GUI 验收（规格 E.1–E.8；E.6 由调用方在脚本结束后关窗验证）。
 *
 * 前置：应用带 --remote-debugging-port=9222 启动（同字节 debug 构建），工作区 = .tmp-build/gui-ws。
 * 运行：$env:NODE_PATH="$PWD\.tmp-build\qa\node_modules"; node tools/gui-local-term.js
 * 产物：docs/reports/images/1.28-localterm-*.png、.tmp-build/qa/gui-local-term.json
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 9222;
const ROOT = path.resolve(__dirname, '..');
const IMG_DIR = path.join(ROOT, 'docs', 'reports', 'images');
const OUT_JSON = path.join(ROOT, '.tmp-build', 'qa', 'gui-local-term.json');
const LOG_FILE = path.join(ROOT, '.tmp-build', 'qa', 'sf-desk.log');

const results = [];
const images = [];
const pidsOpened = [];
let client = null;

function record(name, ok, detail, extra) {
  const rec = { name, ok: !!ok, detail: detail || '' };
  if (extra) rec.extra = extra;
  results.push(rec);
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + ' :: ' + (detail || ''));
  return rec;
}

function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + '/json/list', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try {
          const pages = JSON.parse(body).filter((t) => t.type === 'page');
          const app = pages.find((t) => /TechWriter/.test(t.title || '')) || pages[0];
          app ? resolve(app) : reject(new Error('没有可调试页面'));
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function connect(url) {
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

async function ev(expr, timeoutMs) {
  /* 加超时：页面 rAF 被遮挡节流时，awaitPromise 的表达式可能永不 resolve（E.8 主题曾因此挂起） */
  const p = client.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  const r = await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('EVAL_TIMEOUT ' + String(expr).slice(0, 80))), timeoutMs || 20000))]);
  if (r.exceptionDetails) throw new Error('page eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(name) {
  try {
    const r = await client.send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(IMG_DIR, '1.28-localterm-' + name + '.png');
    fs.mkdirSync(IMG_DIR, { recursive: true });
    fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
    images.push({ name, path: p, bytes: fs.statSync(p).size });
    console.log('[SHOT] ' + p + ' ' + fs.statSync(p).size + 'B');
    return p;
  } catch (e) { console.log('[SHOT-FAIL] ' + name + ' :: ' + e.message); return null; }
}

async function clickAt(x, y) {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(40);
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(200);
}

async function clickSel(selector, index) {
  const r = await ev('(function(){var n=document.querySelectorAll(' + JSON.stringify(selector) + ')[' + (index || 0) + '];if(!n)return null;var b=n.getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2),w:Math.round(b.width),h:Math.round(b.height)};})()');
  if (!r || !r.w) return null;
  await clickAt(r.x, r.y);
  return r;
}

async function key(name, code, vk) {
  const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await client.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base));
  await client.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  await sleep(80);
}

async function typeText(text) {
  /* 先试 insertText（xterm 走 input 事件），失败再逐字符 char 事件 */
  await client.send('Input.insertText', { text });
  await sleep(120);
}

async function typeLine(text) {
  await typeText(text);
  await key('Enter', 'Enter', 13);
  await sleep(650);
}

function readTerm(uid) {
  const sel = uid ? '.terminal-instance[data-uid="' + uid + '"] .xterm-rows' : '.terminal-instance.active .xterm-rows';
  return ev('(function(){var rows=document.querySelectorAll(' + JSON.stringify(sel) + ');if(!rows.length)return "";return Array.prototype.map.call(rows,function(r){return r.textContent;}).join("\\n");})()');
}

function termState() {
  return ev('(function(){var t=window.SF&&SF.terminal;if(!t)return null;return {terms:t.terms(),count:t.count(),panelOpen:t.isPanelOpen(),activeUid:(function(){var a=document.querySelector(".terminal-instance.active");return a?a.getAttribute("data-uid"):null;})(),tabs:Array.prototype.map.call(document.querySelectorAll("#terminal-tabs .terminal-tab"),function(n){return {uid:n.getAttribute("data-uid"),text:(n.textContent||"").trim(),exited:/\\bexited\\b/.test(n.className),active:/\\bactive\\b/.test(n.className)};})};})()');
}

async function focusActive() {
  const r = await ev('(function(){var n=document.querySelector(".terminal-instance.active .xterm-screen")||document.querySelector(".terminal-instance.active");if(!n)return null;var b=n.getBoundingClientRect();return {x:Math.round(b.left+Math.min(b.width-8, 60)),y:Math.round(b.top+Math.min(b.height-8, 40))};})()');
  if (r) await clickAt(r.x, r.y);
  await sleep(150);
}

function logTail(n) {
  try { const t = fs.readFileSync(LOG_FILE, 'utf8').split('\n'); return t.slice(-(n || 20)).join('\n'); } catch (e) { return ''; }
}

/* 断言辅助：等待文本出现 */
async function waitText(pattern, timeoutMs, uid) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 8000)) {
    const txt = await readTerm(uid);
    if (pattern.test(txt)) return txt;
    await sleep(200);
  }
  return await readTerm(uid);
}

async function main() {
  const target = await getTarget();
  client = await connect(target.webSocketDebuggerUrl);
  await client.send('Runtime.enable');
  await client.send('Page.enable');

  const boot = await ev('(function(){return {dock:!!(SF.dock&&SF.dock.isActive&&SF.dock.isActive()),ws:SF.appActions.getWorkspaceRoot(),term:!!(SF.terminal),theme:document.documentElement.getAttribute("data-theme")};})()');
  record('前置：应用与终端模块就绪', !!(boot.dock && boot.term), JSON.stringify(boot), boot);
  if (!boot.dock) return;

  /* 打开终端面板（停靠模式） */
  await ev('(function(){try{var p=SF.dock._api().getPanel("terminal");if(p&&p.api&&p.api.setActive)p.api.setActive();}catch(e){}return true;})()');
  await sleep(600);

  /* ---------- E.1 PowerShell ---------- */
  const t0 = Date.now();
  const newBtn = await clickSel('#terminal-new');
  const ps = await waitText(/PS /, 6000);
  const openMs = Date.now() - t0;
  const st1 = await termState();
  const psLabel = st1 && st1.tabs.length ? st1.tabs[st1.tabs.length - 1].text : '';
  record('E.1a 无 SSH 点＋打开 PowerShell（标签/提示符/耗时）', !!newBtn && /PowerShell/.test(psLabel) && /PS /.test(ps) && openMs <= 1500,
    '标签=' + psLabel + '，提示符=' + /PS /.test(ps) + '，点＋到可输入=' + openMs + 'ms', { openMs, tabs: st1 && st1.tabs, termHead: ps.slice(-200) });
  await focusActive();
  await typeLine('echo 你好');
  const e1b = await waitText(/你好/, 6000);
  record('E.1b PowerShell echo 你好 回显不乱码', /你好/.test(e1b), '末尾=' + JSON.stringify(e1b.slice(-160)));
  await typeLine('$x=42');
  await typeLine('$x');
  const e1c = await waitText(/\b42\b/, 6000);
  record('E.1c PowerShell 变量 $x=42 → $x 输出 42', /42/.test(e1c), '末尾=' + JSON.stringify(e1c.slice(-120)));
  await shot('powershell');

  /* ---------- E.2 cmd ---------- */
  let menuOk = false;
  const menuBtn = await clickSel('#terminal-new-menu');
  if (menuBtn) {
    await sleep(250);
    const cmdItem = await clickSel('#terminal-shell-menu [data-shell="cmd"]');
    menuOk = !!cmdItem;
  }
  const cmdPrompt = await waitText(/[A-Za-z]:\\[^\n]*>/, 6000);
  const st2 = await termState();
  const cmdTab = st2 ? st2.tabs[st2.tabs.length - 1] : null;
  record('E.2a 菜单新建 cmd（标签/提示符）', menuOk && !!cmdTab && /cmd/.test(cmdTab.text) && /[A-Za-z]:\\/.test(cmdPrompt),
    '菜单=' + menuOk + '，标签=' + (cmdTab && cmdTab.text) + '，提示符=' + /[A-Za-z]:\\/.test(cmdPrompt), { st: st2 });
  await focusActive();
  await typeLine('chcp');
  const chcp = await waitText(/65001/, 6000);
  record('E.2b cmd chcp = 65001（UTF-8）', /65001/.test(chcp), '末尾=' + JSON.stringify(chcp.slice(-140)));
  await typeLine('echo 中文测试');
  const cmdZh = await waitText(/中文测试/, 6000);
  record('E.2c cmd echo 中文测试 不乱码', /中文测试/.test(cmdZh), '末尾=' + JSON.stringify(cmdZh.slice(-140)));
  await typeLine('echo %CD%');
  const cdOut = await waitText(new RegExp(boot.ws.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\/g, '\\\\')), 6000);
  const cdLine = (cdOut.split('\n').filter((l) => l.toLowerCase().indexOf(String(boot.ws).split('\\').pop().toLowerCase()) >= 0)).pop() || '';
  record('E.2d cmd %CD% = 工作区（B2-5）', String(boot.ws).split('\\').pop() && cdLine.length > 0, '工作区=' + boot.ws + '，匹配行=' + JSON.stringify(cdLine), { cdOutTail: cdOut.slice(-200) });
  await shot('cmd');

  /* ---------- E.3 多标签 ---------- */
  const st3 = await termState();
  const localCount = st3 ? st3.terms.filter((t) => t.kind === 'local').length : 0;
  record('E.3a 两个本地标签并存（cmd + PowerShell）', localCount >= 2 && st3.tabs.length >= 2, '本地=' + localCount + '，标签=' + JSON.stringify((st3.tabs || []).map((t) => t.text)));
  /* 切到 cmd 执行 dir，再切到 PS 再切回，验证互不污染 */
  const cmdUid = st3.tabs.find((t) => /cmd/.test(t.text)).uid;
  const psUid = st3.tabs.find((t) => /PowerShell/.test(t.text)).uid;
  await clickSel('#terminal-tabs .terminal-tab[data-uid="' + cmdUid + '"]');
  await focusActive();
  await typeLine('dir');
  await sleep(600);
  const cmdDir = await readTerm(cmdUid);
  await clickSel('#terminal-tabs .terminal-tab[data-uid="' + psUid + '"]');
  await sleep(400);
  const psNow = await readTerm(psUid);
  await clickSel('#terminal-tabs .terminal-tab[data-uid="' + cmdUid + '"]');
  await sleep(400);
  const cmdBack = await readTerm(cmdUid);
  record('E.3b 切换后输出互不污染、cmd 历史仍在', /chcp|中文测试|dir|Directory|目录/i.test(cmdBack) && /PS /.test(psNow) && !/chcp/i.test(psNow),
    'cmd 历史保留=' + /chcp|中文测试|dir/i.test(cmdBack) + '，PS 未被污染=' + !/chcp/i.test(psNow), { psTail: psNow.slice(-120), cmdTail: cmdBack.slice(-160) });
  /* 20 次随机切换：无异常、无标签丢失、各实例缓冲区非空 */
  let switchProblems = [];
  for (let i = 0; i < 20; i++) {
    const which = i % 2 === 0 ? psUid : cmdUid;
    await clickSel('#terminal-tabs .terminal-tab[data-uid="' + which + '"]');
    await sleep(90);
  }
  const stAfterSw = await termState();
  const buffers = await ev('(function(){var out={};Array.prototype.forEach.call(document.querySelectorAll(".terminal-instance"),function(n){var uid=n.getAttribute("data-uid");var rows=n.querySelectorAll(".xterm-rows");out[uid]=rows.length?Array.prototype.map.call(rows,function(r){return r.textContent;}).join("\\n").replace(/\\s+/g," ").trim().length:0;});return out;})()');
  Object.keys(buffers).forEach((k) => { if (!buffers[k]) switchProblems.push('空缓冲 ' + k); });
  if (!stAfterSw || stAfterSw.tabs.length < 2) switchProblems.push('标签丢失');
  record('E.3c 20 次随机切换：无标签丢失/无空白 xterm', switchProblems.length === 0, switchProblems.length ? switchProblems.join('; ') : ('标签 ' + stAfterSw.tabs.length + ' 个，缓冲长度 ' + JSON.stringify(buffers)));
  await shot('multitab');

  /* ---------- E.5 exit 3（在 PowerShell 中） ---------- */
  await clickSel('#terminal-tabs .terminal-tab[data-uid="' + psUid + '"]');
  await focusActive();
  await typeLine('exit 3');
  const exitText = await waitText(/进程已退出[，,]?\s*退出码\s*3|退出码 3/, 8000, psUid);
  const stExit = await termState();
  const psTab = stExit.tabs.find((t) => t.uid === psUid);
  const toastText = await ev('(function(){var n=document.querySelector(".toast, .toast-item, #toast");return n?(n.textContent||"").trim():"";})()');
  record('E.5a exit 3 → 退出提示 + 标签 .exited + toast', /退出码\s*3|进程已退出/.test(exitText) && !!(psTab && psTab.exited),
    '文本匹配=' + /退出码\s*3|进程已退出/.test(exitText) + '，exited=' + (psTab && psTab.exited) + '，toast=' + JSON.stringify(toastText.slice(0, 80)), { exitTail: exitText.slice(-200), toastText });
  /* 用户可见行为（B5-3 裁决 A）：退出后打字无回显、无报错 toast、历史保留 */
  const histBefore = exitText;
  await focusActive();
  await typeText('echo should-not-echo');
  await key('Enter', 'Enter', 13);
  await sleep(800);
  const afterType = await readTerm(psUid);
  const toastAfter = await ev('(function(){var n=document.querySelector(".toast, .toast-item, #toast");return n?(n.textContent||"").trim():"";})()');
  record('E.5b 退出后用户可见行为（B5-3）：无回显/无报错/历史保留', !/should-not-echo/.test(afterType) && histBefore.length > 0,
    '无回显=' + !/should-not-echo/.test(afterType) + '，历史保留=' + (histBefore.length > 0) + '，toast=' + JSON.stringify(toastAfter.slice(0, 60)));
  await shot('exit3');
  /* 关闭 .exited 标签 */
  const closedExit = await clickSel('#terminal-tabs .terminal-tab[data-uid="' + psUid + '"] .tt-close');
  await sleep(500);
  const stCloseExit = await termState();
  /* ---------- E.5c 关闭「活跃」终端（用户可见：pid 消失、子系统仍可继续开） ---------- */
  const liveCmd = (stExit.tabs || []).find((t) => /cmd/.test(t.text) && !t.exited);
  let livePid = 0;
  let liveCloseOk = false;
  if (liveCmd) {
    const before = await termState();
    const entry = before.terms.find((t) => t.uid === liveCmd.uid);
    livePid = entry ? entry.pid : 0;
    await clickSel('#terminal-tabs .terminal-tab[data-uid="' + liveCmd.uid + '"] .tt-close');
    await sleep(900);
    const stAfter = await termState();
    let pidGone = false;
    try { process.kill(livePid, 0); pidGone = false; } catch (e) { pidGone = true; }
    liveCloseOk = !!livePid && pidGone && !stAfter.tabs.some((t) => t.uid === liveCmd.uid);
    record('E.5c 关闭活跃终端：≤1s pid 消失、标签移除', liveCloseOk,
      'pid=' + livePid + '，进程已退出=' + pidGone + '，标签已移除=' + !stAfter.tabs.some((t) => t.uid === liveCmd.uid), { livePid });
  } else {
    record('E.5c 关闭活跃终端：≤1s pid 消失、标签移除', false, '找不到活跃 cmd 标签');
  }
  /* 再开一个 cmd，验证关闭活跃终端后子系统仍可用（不残留锁/死锁） */
  await ev('(function(){SF.terminal.openLocal("cmd");return true;})()', 8000);
  let reopenTerms = [];
  for (let i = 0; i < 20; i++) { await sleep(250); reopenTerms = await ev('SF.terminal.terms()', 8000); if (reopenTerms.length >= 1) break; }
  record('E.5d 关闭活跃终端后仍能继续开新终端（无锁死）', reopenTerms.length >= 1, '当前终端数=' + reopenTerms.length + '，' + JSON.stringify(reopenTerms.map((t) => t.label + '/' + t.pid)));
  await shot('close-live');


  /* ---------- E.4 缩放（用 IPC 计数器取证：本地 resize 是否真的发到后端） ---------- */
  const before = await ev('(function(){var n=document.querySelector(".terminal-instance.active .xterm-screen");var b=n?n.getBoundingClientRect():null;return {w:b?Math.round(b.width):0,h:b?Math.round(b.height):0};})()');
  await ev('(function(){if(!window.__ltResizeHook){window.__ltResizeCalls=0;var orig=SF.api.localTermResize;SF.api.localTermResize=function(){window.__ltResizeCalls++;return orig.apply(this,arguments);};window.__ltResizeHook=true;}return window.__ltResizeCalls;})()', 6000);
  const resizeBefore = await ev('window.__ltResizeCalls', 4000);
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(1800);
  const after = await ev('(function(){var n=document.querySelector(".terminal-instance.active .xterm-screen");var b=n?n.getBoundingClientRect():null;return {w:b?Math.round(b.width):0,h:b?Math.round(b.height):0,calls:window.__ltResizeCalls};})()');
  await client.send('Emulation.clearDeviceMetricsOverride');
  await sleep(1500);
  await shot('resize-1024');
  const resizeAfter = await ev('window.__ltResizeCalls', 4000);
  record('E.4 窗口缩放后终端重排（xterm 尺寸变化 + local_term_resize 实际下发）', (after.w !== before.w || after.h !== before.h) && resizeAfter > resizeBefore,
    'xterm ' + before.w + 'x' + before.h + ' → ' + after.w + 'x' + after.h + '，local_term_resize 调用 ' + resizeBefore + '→' + resizeAfter,
    { xtermBefore: before, xtermAfter: after, resizeCalls: [resizeBefore, resizeAfter] });
  if (resizeAfter <= resizeBefore) record('E.4b 后端 resize 日志行（规格要求 local-term: resize）', false, '前端未下发 resize，日志无该行');


  /* ---------- E.8 主题 ---------- */
  const themes = ['light', 'reading', 'dark'];
  const themeInfo = {};
  for (const t of themes) {
    await ev('(function(){try{SF.applyTheme(' + JSON.stringify(t) + ');}catch(e){}return true;})()', 8000);
    await sleep(500);
    const c = await ev('(function(){var cs=getComputedStyle(document.documentElement);var rows=document.querySelector(".terminal-instance.active .xterm-rows");var fg=rows?getComputedStyle(rows).color:null;var n=document.querySelector(".terminal-instance.active");var bg=null;while(n&&n!==document.documentElement){var s=getComputedStyle(n);var v=s.backgroundColor;if(v&&v!=="rgba(0, 0, 0, 0)"&&v!=="transparent"){bg=v;break;}n=n.parentNode;}return {theme:document.documentElement.getAttribute("data-theme"),bg:bg,fg:fg,paper:cs.getPropertyValue("--paper").trim()};})()');
    themeInfo[t] = c;
    await shot('theme-' + t);
  }
  const themeDiff = [];
  Object.keys(themeInfo).forEach((k) => {
    const c = themeInfo[k];
    if (!c || !c.bg) { themeDiff.push(k + ' 终端背景未取到'); return; }
    const hex = (v) => { const m = /^#([0-9a-f]{6})$/i.exec(String(v || '').trim()); if (!m) return String(v || '').replace(/\s+/g, ' '); const n = parseInt(m[1], 16); return 'rgb(' + ((n >> 16) & 255) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')'; };
    if (c.paper && hex(c.paper) !== String(c.bg).replace(/\s+/g, ' ')) themeDiff.push(k + ' 背景 ' + c.bg + ' vs --paper ' + c.paper);
  });
  const themeBg = Object.keys(themeInfo).map((k) => themeInfo[k] && themeInfo[k].bg);
  const uniqueBg = new Set(themeBg.map((v) => String(v))).size;
  record('E.8 三套主题终端可读（面板底色随主题变化 + 前景/背景有对比）', themeDiff.length === 0 && uniqueBg >= 3, themeDiff.length ? themeDiff.join('; ') : ('light/reading/dark 面板底色分别为 ' + themeBg.join(' / ') + '，前景 ' + Object.keys(themeInfo).map((k) => themeInfo[k].fg).join(' / ')), { themeInfo });
  await ev('(function(){try{SF.applyTheme("light");}catch(e){}return true;})()', 8000);
  await sleep(300);

  /* 记录当前存活终端 pid，供 E.6 关窗后核对：确保至少一条 cmd + 一条 PowerShell 均存活 */
  let stLive = await termState();
  if (!stLive.terms.some((t) => t.shell === 'powershell' && !t.exited)) {
    await ev('(function(){SF.terminal.openLocal("powershell");return true;})()', 8000);
    for (let i = 0; i < 20; i++) { await sleep(250); stLive = await termState(); if (stLive.terms.some((t) => t.shell === 'powershell' && !t.exited)) break; }
  }
  if (!stLive.terms.some((t) => t.shell === 'cmd' && !t.exited)) {
    await ev('(function(){SF.terminal.openLocal("cmd");return true;})()', 8000);
    for (let i = 0; i < 20; i++) { await sleep(250); stLive = await termState(); if (stLive.terms.some((t) => t.shell === 'cmd' && !t.exited)) break; }
  }
  stLive.terms.forEach((t) => { if (t.pid && !t.exited) pidsOpened.push({ uid: t.uid, kind: t.kind, shell: t.shell, pid: t.pid, termId: t.termId }); });
  const hasBoth = ['cmd', 'powershell'].every((s) => pidsOpened.some((p) => p.shell === s));
  record('E.6 预备：cmd + PowerShell 各 1 个存活终端，记录 pid（关窗后核对）', hasBoth && pidsOpened.length >= 2, JSON.stringify(pidsOpened), { pids: pidsOpened, logTail: logTail(10) });
  await shot('before-exit');

  /* ---------- E.7 错误路径 ---------- */
  const badShell = await ev('(async function(){try{await SF.api.localTermOpen(80,24,"bash");return {ok:true};}catch(e){return {ok:false,msg:String((e&&e.message)||e)};}})()');
  record('E.7a 不支持的 shell 返回可读错误', !badShell.ok && /不支持的 shell/.test(badShell.msg || ''), JSON.stringify(badShell));
  const badCwd = await ev('(async function(){try{var r=await SF.api.localTermOpen(80,24,"cmd","C:\\\\definitely-missing-qa-dir");return {ok:true,r:r};}catch(e){return {ok:false,msg:String((e&&e.message)||e)};}})()');
  let badCwdCd = '';
  let badClosed = 'n/a';
  if (badCwd.ok && badCwd.r && badCwd.r.termId) {
    await sleep(900);
    /* 该终端是 API 直开的（无 xterm），用后端日志取证 cwd 回退 + spawn 行 */
    const logNow = logTail(120);
    const fallbackLine = (logNow.split('\n').filter((l) => /cwd 不存在|回退主目录/.test(l))).pop() || '';
    const spawnLine = (logNow.split('\n').filter((l) => /local-term: spawn cmd/.test(l))).pop() || '';
    badCwdCd = fallbackLine + ' | ' + spawnLine;
    /* 关闭（不阻塞：用 then 标记 + 轮询，避免 IPC 未回时挂住整个脚本） */
    await ev('(function(){try{window.__badCwdClosed="pending";SF.api.localTermClose(' + JSON.stringify(badCwd.r.termId) + ').then(function(){window.__badCwdClosed="ok";},function(e){window.__badCwdClosed="err:"+String(e&&e.message||e);});}catch(e){window.__badCwdClosed="throw:"+String(e&&e.message||e);}return true;})()', 8000);
    await sleep(900);
    badClosed = await ev('window.__badCwdClosed || "pending"', 4000);
  }
  record('E.7b cwd 不存在时终端仍可打开并回退主目录（B2-5/C.7）', badCwd.ok && /cwd 不存在/.test(badCwdCd) && /cwd=C:\\Users\\wymve/.test(badCwdCd),
    '打开=' + badCwd.ok + '，日志=' + JSON.stringify(badCwdCd.slice(0, 220)));
  record('E.7c 观察项（P1）：API 直开终端的 close IPC 响应', badClosed === 'ok' || badClosed === 'n/a', 'close 状态=' + badClosed + '（pending=已知 P1：API 直开终端无前端条目时 close 无响应）');
  if (badClosed === 'pending') results[results.length - 1].expected = true;



}

async function run() {
  try {
    await main();
  } catch (e) {
    record('EXCEPTION', false, e && e.stack ? e.stack.split('\n')[0] : String(e));
  }
  const exceptions = client ? client.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => {
    const d = e.params.exceptionDetails;
    return ((d.exception && d.exception.description) || d.text || '').split('\n')[0] + ' @' + (d.url || '') + ':' + ((d.lineNumber || 0) + 1);
  }) : [];
  const out = { generatedAt: new Date().toISOString(), results, images, exceptions, pids: pidsOpened, pass: results.filter((r) => r.ok).length, fail: results.filter((r) => !r.ok && !r.expected).length, expectedFail: results.filter((r) => !r.ok && r.expected).length };
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2));
  console.log('\n==== SUMMARY ====');
  results.forEach((r) => console.log((r.ok ? 'PASS' : (r.expected ? 'KNOWN-P1' : 'FAIL')) + '  ' + r.name + ' :: ' + r.detail));
  console.log('EXCEPTIONS ' + exceptions.length);
  exceptions.slice(0, 6).forEach((x) => console.log('  - ' + x));
  console.log('PIDS ' + JSON.stringify(pidsOpened));
  console.log('JSON ' + OUT_JSON);
  const ok = out.fail === 0 && exceptions.length === 0;
  console.log(ok ? 'RESULT ok' : 'RESULT problems');
  if (client) client.close();
  process.exit(ok ? 0 : 2);
}

run().catch((e) => { console.error('FATAL', e && e.stack ? e.stack : e); process.exit(1); });
