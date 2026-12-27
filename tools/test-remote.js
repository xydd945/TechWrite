#!/usr/bin/env node
/* Remote-SSH 前端回归：remote_* 工作区浏览/打开/保存（含冲突取消）、SFTP 降级、
   指纹流程、上传/下载沿用 ssh_*、xterm 终端面板（open/data/exit/close/主题/多终端）、
   端口转发（add/list/remove/错误）、错误提示与断开。
   用法：node tools/test-remote.js（jsdom，mock 后端与 mock xterm） */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'ui/index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'ui/js/remote.js'), 'utf8');
const terminalSource = fs.readFileSync(path.join(root, 'ui/js/terminal.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'ui/js/app.js'), 'utf8');
const apiSource = fs.readFileSync(path.join(root, 'ui/js/api.js'), 'utf8');
const themesSource = fs.readFileSync(path.join(root, 'ui/js/vscode-themes.js'), 'utf8');

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}
function b64(text) { return Buffer.from(String(text), 'utf8').toString('base64'); }

const calls = {
  remoteConnect: [], fsList: [], fsRead: [], fsWrite: [],
  sshConnect: [], list: [], read: [], write: [],
  download: [], upload: [], uploadBytes: [],
  localTermOpen: [], localTermWrite: [], localTermResize: [], localTermClose: [],
  termOpen: [], termWrite: [], termResize: [], termClose: [],
  forwardAdd: [], forwardRemove: [], forwardList: [],
  disconnectRemote: 0, disconnectSsh: 0, closeSession: 0
};
let credentialReady=false;
const opened = [];
const toasts = [];
let profiles = [{
  id: 'p1', name: '测试机', host: '127.0.0.1', port: 2222,
  user: 'tester', auth: 'password', keyPath: '', x11:false
}];
let remoteError = null;      // remote_connect 抛错（非指纹）
let sshError = null;         // ssh_connect 抛错（降级失败）
let hostKeyUnknown = false;  // 下一次 remote_connect 抛 HOST_KEY_UNKNOWN
let hostKeyMismatch = false; // 下一次 remote_connect 抛 HOST_KEY_MISMATCH
let conflictNext = false;    // 下一次写入返回 conflict
let termSeq = 0;
let forwardAddError = null;
let forwardRules = [{ ruleId: 'f1', localPort: 8080, remoteHost: '127.0.0.1', remotePort: 80 }];

function entriesFor(dir) {
  const base = String(dir).replace(/\/$/, '');
  return [
    { name: 'docs', path: base + '/docs', isDir: true, size: 0, mtime: 0 },
    { name: 'readme.txt', path: base + '/readme.txt', isDir: false, size: 12, mtime: 0 }
  ];
}

const api = {
  async sshProfileList() { return profiles; },
  async sshProfileSave(profile) {
    const saved = Object.assign({}, profile, { id: profile.id || 'p-new' });
    profiles = profiles.concat([saved]);
    return saved;
  },
  async sshProfileDelete() { return null; },
  async sshCredentialStatus() { return {ready:credentialReady,legacy:false,supported:true}; },
  async sshForgetCredential() { credentialReady=false; },
  async remoteConnect(request) {
    calls.remoteConnect.push({...request});
    if (hostKeyUnknown) {
      hostKeyUnknown = false;
      throw 'HOST_KEY_UNKNOWN|SHA256:newfp000|first connect';
    }
    if (hostKeyMismatch) {
      hostKeyMismatch = false;
      throw 'HOST_KEY_MISMATCH|SHA256:old|SHA256:bad|changed';
    }
    if (remoteError) throw remoteError;
    return {
      sessionId: 'rs1',
      home: '/home/tester',
      serverVersion: '1.25.0',
      platform: 'windows',
      arch: 'x86_64',
      hostFingerprint: 'SHA256:abc123',
      hostKeyNew: false
    };
  },
  async remoteDisconnect() { calls.disconnectRemote += 1; },
  async remoteFsList(sessionId, dir) {
    calls.fsList.push(dir);
    return entriesFor(dir);
  },
  async remoteFsRead(sessionId, file) {
    calls.fsRead.push(file);
    return { content: b64('# 远程\n\n内容\n'), size: 9, mtime: 1 };
  },
  async remoteFsWrite(sessionId, file, content, baseMtime, baseSize, force) {
    calls.fsWrite.push({ sessionId, file, content, baseMtime, baseSize, force });
    if (conflictNext && !force) return { conflict: true, mtime: 9, size: 99 };
    return { conflict: false, mtime: 2, size: Buffer.from(String(content), 'base64').length };
  },
  async remoteExec() { return { code: 0, stdout: '', stderr: '', truncated: false }; },
  async remoteTermOpen(sessionId, cols, rows, shell, direct, x11) {
    (calls.terminalOptions??=[]).push({sessionId,direct,x11});
    calls.termOpen.push([sessionId, cols, rows]);
    termSeq += 1;
    return { termId: 't' + termSeq };
  },
  async remoteTermWrite(sessionId, termId, data) {
    calls.termWrite.push([sessionId, termId, data]);
    return {};
  },
  async remoteTermResize(sessionId, termId, cols, rows) {
    calls.termResize.push([sessionId, termId, cols, rows]);
    return {};
  },
  async remoteTermClose(sessionId, termId) {
    calls.termClose.push([sessionId, termId]);
    return {};
  },
  async remoteForwardList(sessionId) {
    calls.forwardList.push(sessionId);
    return forwardRules.map(function (rule) { return Object.assign({}, rule); });
  },
  async remoteForwardAdd(sessionId, localPort, remoteHost, remotePort) {
    calls.forwardAdd.push([sessionId, localPort, remoteHost, remotePort]);
    if (forwardAddError) throw forwardAddError;
    const actualPort = localPort || 9090;
    const rule = {
      ruleId: 'f' + (forwardRules.length + 1),
      localPort: actualPort,
      remoteHost: remoteHost,
      remotePort: remotePort
    };
    forwardRules.push(rule);
    return { ruleId: rule.ruleId, localPort: rule.localPort };
  },
  async remoteForwardRemove(sessionId, ruleId) {
    calls.forwardRemove.push([sessionId, ruleId]);
    forwardRules = forwardRules.filter(function (rule) { return rule.ruleId !== ruleId; });
    return {};
  },
  async sshConnect(request) {
    calls.sshConnect.push({...request});
    if (sshError) throw sshError;
    return {
      sessionId: 'sftp1',
      home: '/home/tester',
      hostFingerprint: 'SHA256:abc123',
      hostKeyNew: false
    };
  },
  async sshDisconnect() { calls.disconnectSsh += 1; },
  async sshListDir(sessionId, dir) {
    calls.list.push(dir);
    return entriesFor(dir);
  },
  async sshReadFile(sessionId, file) {
    calls.read.push(file);
    return sessionId === 'rs1'
      ? {content:'\uFEFF# 远程\r\n\r\n内容\r\n',mtime:1,size:25,revision:'original'}
      : {content:'# SFTP\n',mtime:1,size:7};
  },
  async sshWriteFile(sessionId, file, content, baseMtime, baseSize, force, revision) {
    calls.write.push({ sessionId, file, content, baseMtime, baseSize, force, revision });
    if (conflictNext && !force) return { conflict: true, mtime: 9, size: 99 };
    return { conflict:false, mtime:2, size:Buffer.byteLength(content), revision:'saved' };
  },
  async sshDownload(sessionId, remotePath, localDir) {
    calls.download.push([remotePath, localDir]);
    return localDir + '\\readme.txt';
  },
  async sshUpload(sessionId, localPath, remotePath) {
    calls.upload.push([sessionId, localPath, remotePath]);
    return remotePath;
  },
  async sshUploadBytes(sessionId, fileName, dataBase64, remotePath) {
    calls.uploadBytes.push({ sessionId: sessionId, fileName: fileName, data: dataBase64, remotePath: remotePath });
    return remotePath;
  },
  async pickFolder() { return 'C:\\tmp'; }
};

const appActions = {
  async openRemoteDoc(info) { opened.push(info); },
  async closeRemoteSession() { calls.closeSession += 1; return true; }
};

const mockTerminals = [];
class MockTerminal {
  constructor(options) {
    this.options = Object.assign({}, options || {});
    this.cols = (options && options.cols) || 80;
    this.rows = (options && options.rows) || 24;
    this.written = [];
    this.disposed = false;
    this.el = null;
    this._dataHandlers = [];
    this._resizeHandlers = [];
    mockTerminals.push(this);
  }
  open(el) { this.el = el; el.classList.add('xterm'); }
  write(data) { this.written.push(data); }
  onData(handler) { this._dataHandlers.push(handler); return { dispose() {} }; }
  onResize(handler) { this._resizeHandlers.push(handler); return { dispose() {} }; }
  resize(cols, rows) {
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    this._resizeHandlers.forEach(function (handler) { handler({ cols: cols, rows: rows }); });
  }
  focus() {}
  refresh() {}
  clear() {}
  dispose() { this.disposed = true; }
  emitData(text) { this._dataHandlers.forEach(function (handler) { handler(text); }); }
}

const tauriListeners = {};
const tauri = {
  dialog: { open: async function () { return ['C:\\tmp\\upload.bin']; } },
  event: {
    listen(name, handler) {
      (tauriListeners[name] = tauriListeners[name] || []).push(handler);
      return Promise.resolve(function () {});
    }
  }
};
function emitRemoteTerm(payload) {
  (tauriListeners['remote-term'] || []).forEach(function (handler) {
    handler({ payload: payload });
  });
}
function emitLocalTerm(payload) {
  (tauriListeners['local-term'] || []).forEach(function (handler) {
    handler({ payload: payload });
  });
}
function writtenText(term) {
  return term.written.map(function (item) {
    if (typeof item === 'string') return item;
    return Buffer.from(item).toString('utf8');
  }).join('');
}

const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://local.test/' });
const win = dom.window;
const doc = win.document;
win.confirm = () => false;
win.alert = () => {};
win.__TAURI__ = tauri;
win.Terminal = MockTerminal;
win.SF = {
  dock: {
    revealPanel(id) {
      const panel = doc.getElementById(id+'-panel');
      if (!panel) return false;
      panel.classList.remove('hidden');
      this.active = id;
      return true;
    },
    isPanelVisible(id) { return this.active===id; },
    closePanel(id) { if (this.active===id) this.active=null; }
  },
  escapeHtml,
  toast(message) { toasts.push(String(message)); },
  api,
  appActions
};
win.eval(fs.readFileSync(path.join(root,'ui/js/glyph.js'),'utf8'));
win.eval(fs.readFileSync(path.join(root,'ui/js/remote-files.js'),'utf8'));
win.eval(source);
win.eval(themesSource);
win.eval(terminalSource);
doc.dispatchEvent(new win.Event('DOMContentLoaded'));

async function flush(times) {
  const n = times || 6;
  for (let i = 0; i < n; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.message ? err.message : err));
  }
}

function $(id) { return doc.getElementById(id); }
function visible(el) { return !!el && !el.classList.contains('hidden'); }
function statusText() { return $('remote-status').textContent; }

async function connectProfile(password) {
  doc.querySelector('.remote-profile-main').click();
  await flush();
  if (visible($('remote-auth-dialog'))) {
    $('remote-auth-pass').value = password || 'secret';
    $('remote-auth-shell').checked=false;
    $('remote-auth-ok').click();
    await flush();
  }
}

(async function main() {
  await flush();

  await test('远程面板结构存在且无重复 ID（含状态区与错误提示）', function () {
    assert.ok($('remote-panel'), '缺少 #remote-panel');
    assert.ok($('remote-status'), '缺少 #remote-status');
    assert.ok($('remote-error'), '缺少 #remote-error');
    assert.ok($('remote-panel').closest('#dock-hold'));
    assert.ok(!doc.getElementById('activitybar'));
    const ids = Array.prototype.map.call(doc.querySelectorAll('[id]'), (el) => el.id);
    const dups = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepStrictEqual([...new Set(dups)], []);
  });

  await test('已保存连接渲染为列表', function () {
    const list = $('remote-list');
    assert.ok(list.textContent.indexOf('测试机') >= 0, '未渲染连接名');
    assert.ok(list.textContent.indexOf('tester@127.0.0.1:2222') >= 0, '未渲染主机信息');
  });

  await test('连接走 remote_connect，面板显示 server 版本/平台并用 remote_fs_list 列目录', async function () {
    await connectProfile('secret');
    const req = calls.remoteConnect[calls.remoteConnect.length - 1];
    assert.strictEqual(req.host, '127.0.0.1');
    assert.strictEqual(req.port, 2222);
    assert.strictEqual(req.user, 'tester');
    assert.strictEqual(req.auth, 'password');
    assert.strictEqual(req.password, 'secret');
    assert.strictEqual(req.keyPath, '');
    assert.strictEqual(req.approvedHostKey, '');
    assert.strictEqual(req.remember,false);
    assert.strictEqual($('remote-auth-pass').value,'');
    assert.strictEqual(calls.sshConnect.length, 0, 'agent 模式不应调用 ssh_connect');
    assert.ok(visible($('remote-session')), '未进入已连接视图');
    assert.ok($('remote-session-label').textContent.indexOf('server v1.25.0') >= 0, '未显示 server 版本');
    assert.ok($('remote-session-label').textContent.indexOf('tester@127.0.0.1:2222') >= 0, '未显示 user@host');
    assert.ok(visible($('remote-status')), '状态区未显示');
    assert.ok(statusText().indexOf('Remote-SSH') >= 0, '状态区未标记 Remote-SSH');
    assert.ok(statusText().indexOf('windows/x86_64') >= 0, '状态区未显示平台');
    assert.strictEqual($('remote-cwd').value, '/home/tester');
    assert.strictEqual(calls.fsList[calls.fsList.length - 1], '/home/tester');
    assert.strictEqual(calls.list.length, 0, 'agent 模式不应走 SFTP 列目录');
    assert.ok($('remote-tree').textContent.indexOf('readme.txt') >= 0, '未渲染远端文件');
  });

  await test('慢目录请求不会覆盖后来的路径，大目录仅挂载视口，支持跳到底部和筛选',async()=>{
    const list=api.remoteFsList;
    let resolve;
    const delayed=new Promise(done=>{resolve=done;});
    const go=path=>{$('remote-cwd').value=path;$('remote-go').click();};
    api.remoteFsList=async(id,path)=>{
      if(path==='/slow')return delayed;
      if(path==='/large')return Array.from({length:20000},(_,i)=>({name:'net-'+i+'.sv',path:'/large/net-'+i+'.sv',size:18}));
      return list(id,path);
    };
    try{
      go('/slow');go('/large');await flush();
      resolve(entriesFor('/slow'));await flush();
      const tree=$('remote-tree');
      assert.strictEqual($('remote-cwd').value,'/large');
      assert.ok(tree.querySelectorAll('.remote-row').length<100);
      tree.dispatchEvent(new win.KeyboardEvent('keydown',{key:'End',bubbles:true}));
      assert.strictEqual(tree.querySelector('[aria-selected="true"]').dataset.name,'net-19999.sv');
      $('remote-filter').value='net-9052.sv';
      $('remote-filter').dispatchEvent(new win.Event('input'));
      assert.strictEqual(tree.querySelectorAll('.remote-row').length,1);
      assert.strictEqual(tree.querySelector('.remote-row').dataset.path,'/large/net-9052.sv');
    }finally{
      api.remoteFsList=list;go('/home/tester');await flush();
    }
    assert.strictEqual($('remote-filter').value,'');
  });

  await test('路径栏：上一级/刷新/“转到”都使用 remote_fs_list', async function () {
    $('remote-up').click();
    await flush();
    assert.strictEqual(calls.fsList[calls.fsList.length - 1], '/home');
    assert.strictEqual($('remote-cwd').value, '/home');
    $('remote-cwd').value = '/home/tester/docs';
    $('remote-go').click();
    await flush();
    assert.strictEqual(calls.fsList[calls.fsList.length - 1], '/home/tester/docs');
    assert.strictEqual($('remote-cwd').value, '/home/tester/docs');
    const beforeRefresh = calls.fsList.length;
    $('remote-refresh').click();
    await flush();
    assert.strictEqual(calls.fsList.length, beforeRefresh + 1, '刷新未重新列目录');
    assert.strictEqual(calls.fsList[calls.fsList.length - 1], '/home/tester/docs');
  });

  await test('点击目录进入下一级（remote_fs_list）', async function () {
    const dirRow = doc.querySelector('.remote-row[data-dir="1"]');
    assert.ok(dirRow, '未渲染目录行');
    dirRow.click();
    await flush();
    assert.strictEqual(calls.fsList[calls.fsList.length - 1], '/home/tester/docs/docs');
  });

  await test('agent 会话复用 SFTP 读取 UTF-8，保留 BOM、换行及原文版本', async function () {
    const fileRow = doc.querySelector('.remote-row[data-dir="0"]');
    assert.ok(fileRow, '未渲染文件行');
    fileRow.click();
    await flush();
    assert.strictEqual(calls.read[calls.read.length - 1], '/home/tester/docs/docs/readme.txt');
    assert.strictEqual(opened.length, 1, '未调用 openRemoteDoc');
    assert.strictEqual(opened[0].sessionId, 'rs1');
    assert.strictEqual(opened[0].mode, 'agent');
    assert.strictEqual(opened[0].content, '# 远程\n\n内容\n', '编辑区文本未规范化');
    assert.strictEqual(opened[0].bom,true);
    assert.strictEqual(opened[0].eol,'\r\n');
    assert.strictEqual(opened[0].revision,'original');
    assert.strictEqual(opened[0].mtime, 1);
    assert.strictEqual(opened[0].label, 'tester@127.0.0.1:/home/tester/docs/docs/readme.txt');
  });

  await test('行内下载仍走 ssh_download（SFTP 保留）', async function () {
    const dl = doc.querySelector('.remote-row .remote-dl');
    assert.ok(dl, '缺少下载按钮');
    dl.click();
    await flush();
    assert.strictEqual(calls.download.length, 1);
    assert.strictEqual(calls.download[0][0], '/home/tester/docs/docs/docs');
    assert.strictEqual(calls.download[0][1], 'C:\\tmp');
  });

  await test('上传按钮仍走 ssh_upload 并落到当前目录', async function () {
    win.__TAURI__.dialog = { open: async () => ['C:\\tmp\\upload.bin'] };
    $('remote-upload').click();
    await flush();
    assert.strictEqual(calls.upload.length, 1);
    assert.strictEqual(calls.upload[0][0], 'rs1');
    assert.strictEqual(calls.upload[0][1], 'C:\\tmp\\upload.bin');
    assert.ok(/\/upload\.bin$/.test(calls.upload[0][2]), '上传目标路径不对：' + calls.upload[0][2]);
  });

  await test('两种连接的编辑保存都校验原文版本，冲突取消不覆盖，确认后 force 重试', async function () {
    const remote = { sessionId: 'rs1', path: '/home/tester/docs/readme.md', mode: 'agent', mtime: 1, size: 9, eol:'\r\n', bom:true, revision:'original' };
    conflictNext = true;
    win.confirm = () => false;
    const first = await win.SF.remote.saveDoc(remote, '# 新内容\n', {});
    assert.strictEqual(first.cancelled, true, '冲突取消未返回 cancelled');
    assert.strictEqual(calls.write.length, 1);
    assert.strictEqual(calls.write[0].force, false);
    assert.strictEqual(calls.write[0].baseMtime, 1);
    assert.strictEqual(calls.write[0].baseSize, 9);
    assert.strictEqual(calls.write[0].content,'\uFEFF# 新内容\r\n');
    assert.strictEqual(calls.write[0].revision,'original');
    assert.strictEqual(remote.revision,'original');
    win.confirm = () => true;
    const second = await win.SF.remote.saveDoc(remote, '# 新内容\n', {});
    assert.strictEqual(second.cancelled, false);
    assert.strictEqual(calls.write.length, 3, '冲突后应带 force 重试一次');
    assert.strictEqual(calls.write[2].force, true);
    assert.strictEqual(second.written.conflict, false);
    assert.strictEqual(second.written.mtime, 2);
    assert.strictEqual(remote.revision,'saved');
    calls.write.length=0;
    conflictNext = false;
    /* app.js 接线：Ctrl+S 的远端分支调用 SF.remote.saveDoc，且区分 SFTP/SSH 显示。 */
    assert.ok(appSource.indexOf('SF.remote.saveDoc') >= 0, 'app.js 保存分支未接 remote_fs_write');
    assert.ok(appSource.indexOf("current.remote.mode === 'sftp'") >= 0, 'app.js 未区分 SFTP 降级保存');
    assert.ok(apiSource.indexOf("invoke('remote_fs_write'") >= 0, 'api.js 缺少 remote_fs_write 封装');
    assert.ok(apiSource.indexOf("invoke('remote_fs_list'") >= 0, 'api.js 缺少 remote_fs_list 封装');
  });

  await test('编辑器接线：remote:// 标签 + docPath 显示 host:path', function () {
    assert.ok(appSource.indexOf("'remote://' + info.sessionId + info.remotePath") >= 0,
      'openRemoteDoc 未生成 remote:// 标签路径');
    assert.ok(appSource.indexOf('remoteKindPrefix + current.remote.label') >= 0,
      'docPath 未使用包含 host:path 的远端标签');
  });

  /* ---------- 终端面板（xterm.js） ---------- */
  await test('终端/转发结构存在，xterm 从本地 vendor 加载，无终端时面板隐藏', function () {
    assert.ok($('terminal-panel'), '缺少 #terminal-panel');
    assert.ok($('terminal-tabs') && $('terminal-body'), '终端面板子结构缺失');
    assert.ok($('terminal-new'), '缺少新建终端按钮');
    assert.ok($('remote-terminal'), 'remote 面板缺少终端入口');
    assert.ok($('remote-forward') && $('rf-add') && $('rf-list'), '端口转发小节缺失');
    assert.ok(html.indexOf('vendor/xterm/xterm.js') >= 0, 'index.html 未引用本地 xterm.js');
    assert.ok(html.indexOf('vendor/xterm/xterm.css') >= 0, 'index.html 未引用本地 xterm.css');
    assert.ok(html.indexOf('js/terminal.js') >= 0, 'index.html 未引用 terminal.js');
    assert.ok(!/https?:\/\/[^"']*xterm/i.test(html), '不应引用 CDN 上的 xterm');
    assert.ok(visible($('remote-terminal')), 'agent 模式终端入口应可见');
    assert.ok(!visible($('terminal-panel')), '无终端时面板应隐藏');
    assert.ok(!doc.body.classList.contains('term-open'), '无终端时不应占用布局');
  });

  await test('打开终端：remote_term_open + 面板显示 + 标签', async function () {
    $('remote-terminal').click();
    await flush(10);
    assert.strictEqual(calls.termOpen.length, 1, '未调用 remote_term_open');
    assert.deepStrictEqual(calls.termOpen[0], ['rs1', 80, 24], '初始 cols/rows 或 sessionId 不对');
    assert.ok(visible($('terminal-panel')), '终端面板未显示');
    assert.strictEqual(win.SF.dock.active,'terminal');
    assert($('terminal-empty').hidden);
    assert(!doc.body.classList.contains('term-open'));
    assert.strictEqual(doc.querySelectorAll('.terminal-tab').length, 1, '终端标签数量不对');
    assert.ok($('terminal-tabs').textContent.indexOf(win.SF.remote.sessionInfo().label) >= 0, '标签标题不对');
    assert.strictEqual(mockTerminals.length, 1, '未创建 xterm 实例');
    assert.ok(mockTerminals[0].el, 'xterm 未 open 到容器');
  });

  await test('多终端：+ 新建并可切换', async function () {
    $('terminal-new').click();
    await flush(10);
    assert.strictEqual(calls.termOpen.length, 2, '第二个终端未打开');
    assert.strictEqual(doc.querySelectorAll('.terminal-tab').length, 2);
    const tabs = doc.querySelectorAll('.terminal-tab');
    assert.ok(tabs[1].classList.contains('active'), '新终端未激活');
    tabs[0].click();
    await flush();
    assert.ok(doc.querySelectorAll('.terminal-tab')[0].classList.contains('active'), '切换后第一个终端未激活');
    assert.ok(doc.querySelectorAll('.terminal-instance')[0].classList.contains('active'), '实例未同步显示');
    assert.ok(!doc.querySelectorAll('.terminal-instance')[1].classList.contains('active'));
  });

  await test('remote-term data：base64 解码为 Uint8Array 写入 xterm', async function () {
    emitRemoteTerm({ sessionId: 'rs1', termId: 't1', kind: 'data', data: b64('hello 终端') });
    await flush();
    const term = mockTerminals[0];
    const last = term.written[term.written.length - 1];
    assert.ok(last && ArrayBuffer.isView(last), 'data 未按 Uint8Array 写入');
    assert.strictEqual(Buffer.from(last.buffer, last.byteOffset, last.byteLength).toString('utf8'),
      'hello 终端', 'base64 解码内容不对');
  });

  await test('remote-term exit：显示退出码并标记标签', async function () {
    emitRemoteTerm({ sessionId: 'rs1', termId: 't1', kind: 'exit', code: 7 });
    await flush();
    assert.ok(writtenText(mockTerminals[0]).indexOf('退出码 7') >= 0, '未显示退出码');
    const tab = doc.querySelector('.terminal-tab[data-uid="term-1"]');
    assert.ok(tab && tab.classList.contains('exited'), '退出后标签未标记');
  });

  await test('xterm 输入/尺寸变化转发到 remote_term_write/resize', async function () {
    const writes=calls.termWrite.length;
    mockTerminals[0].emitData('dir\r');
    await flush();
    assert.strictEqual(calls.termWrite.length,writes,'已退出的终端不能继续发送输入');
    mockTerminals[1].emitData('dir\r');
    await flush();
    const write = calls.termWrite[calls.termWrite.length - 1];
    assert.deepStrictEqual(write.slice(0, 2), ['rs1', 't2']);
    assert.strictEqual(Buffer.from(write[2], 'base64').toString('utf8'), 'dir\r', '输入未 base64 转发');

    mockTerminals[1].resize(100, 30);
    await flush();
    const resize = calls.termResize[calls.termResize.length - 1];
    assert.deepStrictEqual(resize, ['rs1', 't2', 100, 30], 'resize 未转发');
  });

  await test('data-theme 切换后刷新 xterm 主题', async function () {
    const before = mockTerminals[0].options.theme.background;
    doc.documentElement.setAttribute('data-theme', 'light-modern');
    await flush(3);
    assert.strictEqual(mockTerminals[0].options.theme.background, '#ffffff', '亮色主题未应用');
    assert.notStrictEqual(mockTerminals[0].options.theme.background, before);
    doc.documentElement.setAttribute('data-theme', 'dark-modern');
    await flush(3);
    assert.strictEqual(mockTerminals[0].options.theme.background, '#1f1f1f', '暗色主题未恢复');
  });

  await test('关闭终端走 remote_term_close；全部关闭后面板隐藏', async function () {
    doc.querySelector('.terminal-tab[data-uid="term-1"] .tt-close').click();
    await flush(4);
    assert.strictEqual(calls.termClose.length, 1, '未调用 remote_term_close');
    assert.deepStrictEqual(calls.termClose[0], ['rs1', 't1']);
    assert.strictEqual(doc.querySelectorAll('.terminal-tab').length, 1, '关闭后标签数不对');
    assert.ok(visible($('terminal-panel')), '仍有终端时面板不应隐藏');

    doc.querySelector('.terminal-tab .tt-close').click();
    await flush(4);
    assert.strictEqual(calls.termClose.length, 2, '第二个终端未关闭');
    assert.strictEqual($('terminal-empty').hidden,false);
    assert.ok(visible($('terminal-panel')), '保留新建会话入口');
    $('terminal-empty').querySelector('[data-launch="remote"]').click();
    assert.strictEqual(win.SF.dock.active, 'remote');
    assert.ok(!doc.body.classList.contains('term-open'), 'term-open 未移除');
  });

  /* ---------- 端口转发 ---------- */
  await test('端口转发：连接后列出规则（remote_forward_list）', async function () {
    assert.ok(visible($('remote-forward')), 'agent 模式端口转发小节应可见');
    assert.ok(calls.forwardList.length >= 1, '连接后未拉取转发列表');
    assert.ok($('rf-list').textContent.indexOf('8080') >= 0, '未显示本地端口');
    assert.ok($('rf-list').textContent.indexOf('127.0.0.1:80') >= 0, '未显示远端 host:port');
  });

  await test('端口转发：添加规则后刷新列表', async function () {
    $('rf-local').value = '8123';
    $('rf-host').value = 'localhost';
    $('rf-port').value = '3000';
    $('rf-add').click();
    await flush(8);
    assert.deepStrictEqual(calls.forwardAdd[calls.forwardAdd.length - 1], ['rs1', 8123, 'localhost', 3000]);
    assert.ok($('rf-list').textContent.indexOf('8123') >= 0, '新规则未显示');
    assert.ok($('rf-list').textContent.indexOf('localhost:3000') >= 0, '远端目标未显示');
    assert.ok(!visible($('rf-error')), '成功时不应显示错误');
  });

  await test('端口转发：添加失败（端口占用）错误可见', async function () {
    forwardAddError = '本地端口 8123 无法监听（可能已被占用）：拒绝访问';
    $('rf-local').value = '8123';
    $('rf-host').value = '127.0.0.1';
    $('rf-port').value = '3000';
    $('rf-add').click();
    await flush(8);
    assert.ok(visible($('rf-error')), '端口占用错误未显示');
    assert.ok($('rf-error').textContent.indexOf('占用') >= 0, '错误文案未展示原因');
    assert.ok(!$('rf-add').disabled, '失败后添加按钮未恢复');
    forwardAddError = null;
  });

  await test('端口转发：删除规则（remote_forward_remove）后列表刷新', async function () {
    const del = doc.querySelector('.rf-row[data-rule-id="f1"] .rf-del');
    assert.ok(del, '缺少删除按钮');
    del.click();
    await flush(8);
    assert.deepStrictEqual(calls.forwardRemove[0], ['rs1', 'f1']);
    assert.ok($('rf-list').textContent.indexOf('8080') < 0, '删除后列表未刷新');
  });

  await test('server 不可用时提示原因并降级 SFTP（远程仍可浏览）', async function () {
    remoteError = 'SERVER_UNAVAILABLE|server 启动失败';
    const closeBefore = calls.closeSession;
    const discBefore = calls.disconnectRemote;
    await win.SF.remote.disconnect();
    await connectProfile('secret');
    remoteError = null;
    assert.strictEqual(calls.sshConnect.length, 1, '未回退到 ssh_connect');
    assert.strictEqual(calls.sshConnect[0].password, 'secret');
    assert.strictEqual(calls.closeSession, closeBefore + 1, '重连前未关闭旧会话标签');
    assert.strictEqual(calls.disconnectRemote, discBefore + 1, '重连前未断开旧 agent 会话');
    assert.ok(visible($('remote-session')), '降级后未显示会话');
    assert.ok($('remote-session-label').textContent.indexOf('SFTP') >= 0, '标签未标记 SFTP');
    assert.ok(visible($('remote-status')), '降级状态未显示');
    assert.ok($('remote-status').classList.contains('is-warn'), '降级状态缺少警告样式');
    assert.ok(statusText().indexOf('SERVER_UNAVAILABLE') >= 0, '降级原因未展示');
    assert.ok(!visible($('remote-error')), '降级后不应重复显示两条错误');
    assert.ok(statusText().includes('回退到 SFTP'),'缺少可展开的降级状态');
    assert.strictEqual(calls.list[calls.list.length - 1], '/home/tester');
    assert.ok($('remote-tree').textContent.indexOf('readme.txt') >= 0, '降级后未列出目录');
    assert.ok(!visible($('remote-forward')), 'SFTP 模式不应显示端口转发小节');
    assert.ok(visible($('remote-terminal')), '纯 SFTP 模式必须提供原生 SSH 终端入口');
  });

  await test('降级后打开文件改走 ssh_read_file（mode=sftp）', async function () {
    const fileRow = doc.querySelector('.remote-row[data-dir="0"]');
    fileRow.click();
    await flush();
    assert.strictEqual(calls.read[calls.read.length - 1], '/home/tester/readme.txt');
    assert.strictEqual(opened.length, 2);
    assert.strictEqual(opened[1].mode, 'sftp');
    assert.strictEqual(opened[1].content, '# SFTP\n');
    assert.strictEqual(opened[1].label, 'tester@127.0.0.1:/home/tester/readme.txt');
  });

  await test('降级后保存改走 ssh_write_file（明文，不带 base64）', async function () {
    const remote = { sessionId: 'sftp1', path: '/home/tester/readme.txt', mode: 'sftp', mtime: 1, size: 7 };
    const result = await win.SF.remote.saveDoc(remote, '# 改\n', {});
    assert.strictEqual(result.cancelled, false);
    assert.strictEqual(calls.write.length, 1);
    assert.strictEqual(calls.write[0].content, '# 改\n', 'SFTP 写入不应 base64');
    assert.strictEqual(calls.write[0].baseMtime, 1);
    assert.strictEqual(calls.write[0].baseSize, 7);
    assert.strictEqual(result.written.mtime, 2);
  });

  await test('SSH 直连的图形转发按终端单独确认，不给普通终端或下一次连接授权', async()=>{
    const id=win.SF.remote.currentSessionId();
    const count=calls.termOpen.length;
    $('remote-x11-terminal').click();
    assert.equal($('remote-review').dataset.kind,'display');
    $('remote-review-cancel').click();await flush();
    assert.equal(calls.termOpen.length,count);
    $('remote-x11-terminal').click();
    $('remote-review-confirm').click();await flush();
    assert.deepEqual(calls.terminalOptions.at(-1),{sessionId:id,direct:true,x11:true});
    assert.match(doc.querySelector('.terminal-tab.active .tt-kind').textContent,/X11/);
    assert.equal(win.SF.remote.sessionInfo().x11Default,false);
    $('remote-plain-terminal').click();await flush();
    assert.deepEqual(calls.terminalOptions.at(-1),{sessionId:id,direct:true,x11:false});
    win.SF.terminal.closeAll();
  });

  await test('降级模式断开走 ssh_disconnect', async function () {
    const before = calls.disconnectSsh;
    $('remote-disconnect').click();
    await flush();
    assert.strictEqual(calls.disconnectSsh, before + 1);
    assert.ok(!visible($('remote-session')), '断开后仍显示会话');
  });

  await test('直连默认协商 X11，只有明确的转发失败才改用文本会话', async()=>{
    const peer={id:'gui',name:'GUI',host:'127.0.0.1',user:'atlas',port:22,sftpOnly:true,openShell:true};
    credentialReady=true;
    const start=api.remoteTermOpen;
    try{
      await win.SF.remote.connectProfile(peer);
      assert.equal(calls.sshConnect.at(-1).x11,true);
      assert.equal(calls.terminalOptions.at(-1).x11,true);
      assert.match(doc.querySelector('.terminal-tab.active .tt-kind').textContent,/X11/);
      $('x11-indicator').click();
      assert.equal($('x11-popover').hidden,false);
      assert.match($('x11-session-host').textContent,/atlas@127.0.0.1/);
      $('x11-menu-close').click();
      const requests=[];
      api.remoteTermOpen=async(...args)=>{
        requests.push(args[5]);
        if(args[5])throw Error('X11_UNAVAILABLE|测试主机拒绝转发');
        return start(...args);
      };
      await win.SF.terminal.openRemote('sftp1');
      assert.deepEqual(requests,[true,false]);
      assert.equal(doc.querySelector('.terminal-tab.active .tt-kind').textContent,'SSH');
      assert.match($('remote-status').textContent,/拒绝转发/);
      api.remoteTermOpen=async(...args)=>{requests.push(args[5]);throw Error('other failure');};
      await win.SF.terminal.openRemote('sftp1');
      assert.deepEqual(requests,[true,false,true]);
    }finally{
      api.remoteTermOpen=start;credentialReady=false;
      await win.SF.remote.disconnect();
    }
  });

  await test('首次连接显示主机指纹，确认后 remote_connect 仅允许提示中的指纹重试', async function () {
    hostKeyUnknown = true;
    await connectProfile('secret');
    assert.ok(visible($('remote-trust')), '未显示指纹确认');
    assert.ok($('remote-trust-fp').textContent.indexOf('SHA256:newfp000') >= 0, '指纹未显示');
    $('remote-trust-ok').click();
    await flush();
    const last = calls.remoteConnect[calls.remoteConnect.length - 1];
    assert.strictEqual(last.approvedHostKey,'SHA256:newfp000','重试必须核对刚确认的指纹');
    assert(!('acceptUnknownHostKey' in last));
    assert.ok(visible($('remote-session')), '确认指纹后未连接');
    assert.ok(statusText().indexOf('Remote-SSH') >= 0, '确认指纹后未进入 agent 模式');
  });

  await test('主机密钥变化阻止连接且不降级', async function () {
    await win.SF.remote.disconnect();

    const sshBefore = calls.sshConnect.length;
    hostKeyMismatch = true;
    await connectProfile('secret');
    assert.ok(visible($('remote-review')), '未显示指纹变化警告');
    assert.match($('remote-review-title').textContent,/已阻止连接/);
    assert.equal($('remote-old-key').textContent,'SHA256:old');
    assert.equal($('remote-new-key').textContent,'SHA256:bad');
    assert.equal($('remote-review-confirm').hidden,true,'主机密钥变化不得提供继续登录按钮');
    assert.equal(visible($('remote-trust')),false);
    $('remote-review-cancel').click();
    assert.equal($('remote-new-key').textContent,'');
    assert.strictEqual(calls.sshConnect.length, sshBefore, '指纹不一致时不应降级连接');
    assert.ok(!visible($('remote-session')), '指纹不一致后仍显示会话');
  });

  await test('remote_connect 与降级 ssh_connect 都失败时显示可读错误', async function () {
    remoteError = 'REMOTE_CMD_MISSING|后端未提供 remote_connect';
    sshError = 'AUTH_FAILED|认证失败';
    await connectProfile('bad');
    remoteError = null;
    sshError = null;
    assert.ok(visible($('remote-error')), '连接失败未显示错误区');
    assert.ok($('remote-error').textContent.indexOf('AUTH_FAILED') >= 0, '错误信息未展示后端原因');
    assert.ok(!visible($('remote-session')), '失败后仍显示会话');
    $('remote-error').click();
    assert.ok(!visible($('remote-error')), '点击错误区未关闭');
  });

  await test('agent 模式断开走 remote_disconnect', async function () {
    await connectProfile('secret');
    assert.ok(visible($('remote-session')), '未连接');
    const before = calls.disconnectRemote;
    $('remote-disconnect').click();
    await flush();
    assert.strictEqual(calls.disconnectRemote, before + 1);
    assert.ok(!visible($('remote-session')), '断开后仍显示会话');
    assert.ok(visible($('remote-list')), '断开后未回到连接列表');
  });

  /* ---------- 本机 SSH 历史 / 自动终端登录 / 凭据保存 / 拖拽粘贴上传 ---------- */

  let localTermSeq = 0;
  let currentLocalTermId = '';
  function decodeLocalWrites() {
    return calls.localTermWrite.map(function (item) {
      return Buffer.from(String(item[1]), 'base64').toString('utf8');
    });
  }
  api.localTermOpen = async function (cols, rows, kind, cwd) {
    calls.localTermOpen.push([cols, rows, kind, cwd]);
    localTermSeq += 1;
    currentLocalTermId = 'lt' + localTermSeq;
    return { termId: currentLocalTermId, pid: 100 + localTermSeq, conptyBuild: 19045 };
  };
  api.localTermWrite = async function (termId, data) {
    calls.localTermWrite.push([termId, data]);
    return {};
  };
  api.localTermResize = async function (termId, cols, rows) {
    calls.localTermResize.push([termId, cols, rows]);
    return {};
  };
  api.localTermClose = async function (termId) {
    calls.localTermClose.push(termId);
    return {};
  };

  await test('SSH 历史：连接后记录主机/用户/端口/远端目录并可查询', function () {
    const history = win.SF.remote.sshHistory();
    assert.ok(history.length >= 1, 'SSH 历史为空');
    const first = history[0];
    assert.strictEqual(first.host, '127.0.0.1');
    assert.strictEqual(first.user, 'tester');
    assert.strictEqual(first.port, 2222);
    assert.strictEqual(first.cwd, '/home/tester');
    assert.ok(visible($('remote-history')), '断开时未显示 SSH 历史');
    assert.ok($('remote-history').textContent.indexOf('tester@127.0.0.1:2222') >= 0, '历史未渲染目标');
  });

  await test('历史只连接已验证的传输，凭据留在原生进程',async function(){
    const before=calls.localTermOpen.length;
    credentialReady=true;
    doc.querySelector('.remote-history-main').click();
    await flush(12);
    const last=calls.remoteConnect.at(-1);
    assert.strictEqual(last.useSaved,true);
    assert.strictEqual(last.password,'');
    assert.strictEqual(last.keyPassphrase,'');
    assert.strictEqual(last.profileId,'p1');
    assert.strictEqual(calls.localTermOpen.length,before);
    assert.strictEqual(win.SF.terminal.activeTerm().kind,'remote');
    assert.strictEqual(win.SF.terminal.activeTerm().term.options.windowsPty,undefined);
    assert.ok(!JSON.stringify(win.SF.remote.sshHistory()).includes('secret'));
    await win.SF.remote.disconnect();
    credentialReady=false;
  });

  await test('本地终端中可见的 ssh 命令记录主机，普通输入和提示不触发保存或代填',async function(){
    const item=await win.SF.terminal.openLocal('cmd');
    assert.strictEqual(item.term.options.windowsPty.backend,'conpty');
    assert.strictEqual(item.term.options.windowsPty.buildNumber,19045);
    const visibleText='C:\\Lab>ssh -p 2200 root@box.local';
    item.term.buffer={active:{baseY:0,cursorY:0,getLine:()=>({translateToString:()=>visibleText})}};
    item.term.emitData('\r');
    await flush();
    assert(win.SF.remote.sshHistory().some(h=>h.host==='box.local' && h.port===2200));
    const sent=calls.localTermWrite.length;
    const connections=calls.remoteConnect.length;
    emitLocalTerm({termId:item.termId,kind:'data',data:b64('password: ')});
    await flush();
    assert.strictEqual(calls.localTermWrite.length,sent);
    assert.strictEqual(calls.remoteConnect.length,connections);
    assert(!('cmdBuf' in item));
    assert(!('autoSsh' in item));
    assert.strictEqual(typeof api.sshSecretGet,'undefined');
    win.SF.terminal.closeAll();
  });

  await test('取消指纹确认会清理挂起内容，陈旧按钮不能继续认证',async function(){
    hostKeyUnknown=true;
    await connectProfile('secret');
    const count=calls.remoteConnect.length;
    $('remote-trust-cancel').click();
    $('remote-trust-ok').click();
    await flush();
    assert.strictEqual(calls.remoteConnect.length,count);
    assert.strictEqual($('remote-trust-fp').textContent,'');
  });

  await test('认证失败不能再次发送凭据或触发降级',async function(){
    remoteError='AUTH_FAILED|认证失败';
    const count=calls.sshConnect.length;
    await connectProfile('secret');
    assert.strictEqual(calls.sshConnect.length,count);
    remoteError=null;
  });

  await test('拖拽文件到远程面板：agent 连接用 ssh_upload_bytes 写入远端当前目录', async function () {
    await connectProfile('secret');
    assert.ok(visible($('remote-session')), '未重新连接');
    const before = calls.uploadBytes.length;
    const file = new win.File(['hello drop'], 'drop.txt', { type: 'text/plain' });
    const evt = new win.Event('drop', { bubbles: true, cancelable: true });
    evt.dataTransfer = { types: ['Files'], files: [file] };
    $('remote-panel').dispatchEvent(evt);
    await flush(40);
    const last = calls.uploadBytes[calls.uploadBytes.length - 1];
    assert.ok(calls.uploadBytes.length > before, '未调用 ssh_upload_bytes');
    assert.strictEqual(last.remotePath, '/home/tester/drop.txt', '上传目标路径错误');
    assert.strictEqual(Buffer.from(last.data, 'base64').toString('utf8'), 'hello drop', '上传内容错误');
    assert.strictEqual(last.fileName,'drop.txt');
  });

  await test('粘贴文件到远程面板：SFTP 连接用 ssh_upload_bytes 写入远端当前目录', async function () {
    $('remote-disconnect').click();
    await flush();
    remoteError = 'REMOTE_CMD_MISSING|测试降级';
    await connectProfile('secret');
    remoteError = null;
    assert.ok(statusText().indexOf('SFTP') >= 0, '未进入 SFTP 降级模式');
    const before = calls.uploadBytes.length;
    const pasted = new win.File(['paste data'], 'paste.txt', { type: 'text/plain' });
    const evt = new win.Event('paste', { bubbles: true, cancelable: true });
    evt.clipboardData = {
      files: [],
      items: [{ kind: 'file', getAsFile: function () { return pasted; } }]
    };
    $('remote-panel').dispatchEvent(evt);
    await flush(40);
    assert.strictEqual(calls.uploadBytes.length, before + 1, '未调用 ssh_upload_bytes');
    const last = calls.uploadBytes[calls.uploadBytes.length - 1];
    assert.strictEqual(last.fileName, 'paste.txt');
    assert.strictEqual(last.remotePath, '/home/tester/paste.txt');
    assert.strictEqual(Buffer.from(last.data, 'base64').toString('utf8'), 'paste data');
    $('remote-disconnect').click();
    await flush();
  });

  await test('SSH 历史可单条遗忘', async function () {
    const del = doc.querySelector('.remote-history-del');
    assert.ok(del, '未渲染历史删除按钮');
    const before = win.SF.remote.sshHistory().length;
    del.click();
    await flush();
    assert.strictEqual(win.SF.remote.sshHistory().length, before - 1, '历史条目未删除');
  });

  console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
  process.exit(failed ? 1 : 0);
})();
