#!/usr/bin/env node
/* GUI 停靠布局体检（WebView2 远程调试通道）。
 *
 * 前置：TechWriter 需带 --remote-debugging-port=9222 启动，例如：
 *   set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--no-sandbox --disable-gpu --disable-software-rasterizer --remote-debugging-port=9222
 *   start "" tech-writer.exe
 *
 * 作用：重新加载页面 → 收集启动期未捕获异常 → 打印停靠状态与面板节点连通性 → 截图。
 * 运行：NODE_PATH=.tmp-build/qa/node_modules node tools/gui-dock-check.js [截图后缀]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 9222;
const root = path.resolve(__dirname, '..');
const suffix = process.argv[2] || 'check';

function getTarget() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + '/json/list', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try {
          const page = JSON.parse(body).find((t) => t.type === 'page');
          page ? resolve(page) : reject(new Error('没有可调试页面（HTA/WEBVIEW2 是否带 --remote-debugging-port 启动？）'));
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
      } else if (msg.method) {
        events.push(msg);
      }
    });
    ws.on('error', reject);
  });
}

const STATE_EXPR = `(function(){
  var d = document;
  var exit = d.getElementById('dock-exit');
  var ids = ['files-panel','outline-panel','figures-panel','annot-panel','terms-panel','registers-panel','annex-panel','kb-panel','refs-panel','git-panel','remote-panel','control-panel','agent-panel','calc-modal','terminal-panel','workspace'];
  var detached = ids.filter(function (id) { var n = d.getElementById(id); return !n || !n.isConnected; });
  return {
    dockActive: !!(window.SF && SF.dock && SF.dock.isActive && SF.dock.isActive()),
    exitText: exit ? exit.textContent : null,
    layoutVersion: JSON.parse(localStorage.getItem('sf-desk-dock-layout') || '{}').v || null,
    dockRoot: !!d.getElementById('dock-root'),
    stash: !!d.getElementById('dock-stash'),
    hosts: d.querySelectorAll('.dock-host').length,
    tabs: Array.prototype.map.call(d.querySelectorAll('.dv-tab'), function(n){ return n.textContent; }),
    detachedPanels: detached,
    docPath: (d.getElementById('doc-path') || {}).textContent,
    viewport: [window.innerWidth, window.innerHeight]
  };
})()`;

(async () => {
  const target = await getTarget();
  const client = await connect(target.webSocketDebuggerUrl);
  await client.send('Runtime.enable');
  await client.send('Page.enable');
  await client.send('Page.reload', { ignoreCache: true });
  await new Promise((r) => setTimeout(r, 4500));

  const res = await client.send('Runtime.evaluate', { expression: STATE_EXPR, returnByValue: true });
  const state = res.result.value;
  console.log('STATE', JSON.stringify(state, null, 2));

  const exceptions = client.events
    .filter((e) => e.method === 'Runtime.exceptionThrown')
    .map((e) => {
      const d = e.params.exceptionDetails;
      return (d.exception && d.exception.description ? d.exception.description : d.text) + ' @' + d.url + ':' + (d.lineNumber + 1);
    });
  console.log('EXCEPTIONS', exceptions.length);
  exceptions.forEach((x) => console.log(' - ' + String(x).split('\n')[0]));

  const shot = await client.send('Page.captureScreenshot', { format: 'png' });
  const out = path.join(root, 'docs', 'reports', 'images', '1.26-dock-gui-' + suffix + '.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('SHOT', out, fs.statSync(out).size);
  client.close();

  const ok = exceptions.length === 0 && state.detachedPanels.length === 0;
  console.log(ok ? 'RESULT ok' : 'RESULT problems');
  process.exit(ok ? 0 : 2);
})().catch((err) => {
  console.error('FATAL', err && err.message ? err.message : err);
  process.exit(1);
});
