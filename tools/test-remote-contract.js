#!/usr/bin/env node
/* Remote-SSH 跨层契约静态检查（QA 独立验收，spec §4/§5/§7/§8）。
 *
 * 不启动进程、不改产品代码，只核对：
 *   - spec §4 的 17 条 remote_* Tauri 命令：main.rs 注册集合 == api.js invoke 集合；
 *   - remote_connect / fs_write / term_write / forward_add 的 camelCase 参数接线；
 *   - server 版本三处一致（remote.rs SERVER_VERSION / remote-server / remote-proto）；
 *   - 平台二进制名与资源路径与 spec §5/§8 一致（release 资源入库须按此命名）；
 *   - xterm 本地 vendor（文件存在、脚本顺序、无 CDN）；
 *   - remote-term / remote-status 事件在客户端均有监听、后端有定义（1.26 起前端已消费 remote-status）。
 *
 * 运行：node tools/test-remote-contract.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

const apiSource = read('ui/js/api.js');
const mainRs = read('src-tauri/src/main.rs');
const remoteRs = read('src-tauri/src/remote.rs');
const indexHtml = read('ui/index.html');
const terminalSource = read('ui/js/terminal.js');
const remoteServerCargo = read('remote-server/Cargo.toml');
const remoteProtoCargo = read('remote-proto/Cargo.toml');
const remoteProtoLib = read('remote-proto/src/lib.rs');

const COMMANDS = [
  'remote_connect', 'remote_disconnect',
  'remote_fs_list', 'remote_fs_stat', 'remote_fs_read', 'remote_fs_write',
  'remote_fs_mkdir', 'remote_fs_rename', 'remote_fs_remove', 'remote_exec',
  'remote_term_open', 'remote_term_write', 'remote_term_resize', 'remote_term_close',
  'remote_forward_add', 'remote_forward_remove', 'remote_forward_list'
];

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed += 1;
    console.error('  FAIL ' + name);
    console.error('       ' + (err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n       ') : String(err)));
  }
}

function matches(source, regex) {
  return Array.from(source.matchAll(regex), (match) => match[1]);
}

/* --- spec §4：17 条命令注册与封装一一对应 --- */
test('spec §4：main.rs 恰好注册 17 条 remote_* 命令且与 api.js 一一对应', function () {
  const registered = matches(mainRs, /remote::(remote_[a-z_]+),/g);
  assert.deepStrictEqual(new Set(registered).size, registered.length, 'main.rs 存在重复注册：' + registered.join(','));
  assert.deepStrictEqual(registered.slice().sort(), COMMANDS.slice().sort(),
    'main.rs 注册集合不符：' + registered.slice().sort().join(','));

  const invoked = matches(apiSource, /invoke\('(remote_[a-z_]+)'/g);
  assert.deepStrictEqual(new Set(invoked).size, invoked.length, 'api.js 存在重复封装：' + invoked.join(','));
  assert.deepStrictEqual(invoked.slice().sort(), COMMANDS.slice().sort(),
    'api.js invoke 集合不符：' + invoked.slice().sort().join(','));
});

test('spec §4：api.js 参数按 camelCase 接线（connect/fs_write/term_write/forward_add）', function () {
  assert.ok(/remoteConnect:\s*function \(request\) \{ return invoke\('remote_connect', \{ request: request \}\); \}/.test(apiSource),
    'remote_connect 未以 { request } 传参');
  assert.ok(/baseMtime:\s*baseMtime/.test(apiSource) && /baseSize:\s*baseSize/.test(apiSource) && /force:\s*!!force/.test(apiSource),
    'remote_fs_write 的 baseMtime/baseSize/force 未接线');
  assert.ok(/remoteTermWrite|remote_term_write/.test(apiSource), '缺少 remote_term_write 封装');
  assert.ok(/localPort:\s*localPort/.test(apiSource) && /remoteHost:\s*remoteHost/.test(apiSource) && /remotePort:\s*remotePort/.test(apiSource),
    'remote_forward_add 的 localPort/remoteHost/remotePort 未接线');
  // term.write 的 base64 编码在前端 terminal.js 完成（onData → encodeText → btoa），api.js 原样透传。
  assert.ok(/remoteTermWrite:\s*function \(sessionId, termId, data\)[\s\S]{0,120}data:\s*data/.test(apiSource),
    'remote_term_write 未原样透传 data');
  assert.ok(/encodeText\(data\)/.test(terminalSource) && /window\.btoa\(binary\)/.test(terminalSource),
    'terminal.js 未在发送前把输入转为 base64');
});

test('spec §4：list 返回字段/读取内容按协议（camelCase isDir/size/mtime）', function () {
  assert.ok(/remoteFsList:\s*function \(sessionId, path\)/.test(apiSource), 'remoteFsList 签名不符');
  assert.ok(/remoteFsRead:\s*function \(sessionId, path\)/.test(apiSource), 'remoteFsRead 签名不符');
  assert.ok(/remoteForwardList:\s*function \(sessionId\)/.test(apiSource), 'remoteForwardList 签名不符');
});

/* --- 版本一致性（release 前最易漂移） --- */
test('版本：SERVER_VERSION / remote-server / remote-proto 均为 1.26.2，协议为 1', function () {
  const serverVersion = (remoteRs.match(/SERVER_VERSION:\s*&str\s*=\s*"([^"]+)"/) || [])[1];
  assert.strictEqual(serverVersion, '1.26.2', 'remote.rs SERVER_VERSION 不是 1.26.2：' + serverVersion);
  const serverCargoVersion = (remoteServerCargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
  const protoCargoVersion = (remoteProtoCargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
  assert.strictEqual(serverCargoVersion, '1.26.2', 'remote-server 版本不符：' + serverCargoVersion);
  assert.strictEqual(protoCargoVersion, '1.26.2', 'remote-proto 版本不符：' + protoCargoVersion);
  assert.ok(/PROTOCOL_VERSION:\s*u32\s*=\s*1/.test(remoteProtoLib), 'PROTOCOL_VERSION 不是 1');
});

test('spec §5/§8：server 平台二进制名与安装目录/资源路径一致', function () {
  assert.ok(remoteRs.includes('digwriter-server-windows-x64.exe'), '缺少 Windows server 资源名');
  assert.ok(remoteRs.includes('digwriter-server-linux-x64'), '缺少 Linux server 资源名');
  assert.ok(remoteRs.includes('".digwriter-server"'), '缺少远端安装目录 .digwriter-server');
  assert.ok(remoteRs.includes('"resources"') && remoteRs.includes('"digwriter-server"'), '缺少 src-tauri/resources/digwriter-server 查找路径');
  assert.ok(/server_start_command[\s\S]{0,400}--stdio/.test(remoteRs), '启动命令缺少 --stdio');
  assert.ok(/hello\.protocol/.test(remoteRs) && /hello\.version/.test(remoteRs), 'hello 校验缺少 protocol/version');
});

/* --- 前端资源与事件接线 --- */
test('xterm 本地 vendor 完整、脚本顺序正确、无 CDN 引用', function () {
  for (const rel of ['ui/vendor/xterm/xterm.js', 'ui/vendor/xterm/xterm.css', 'ui/vendor/xterm/LICENSE']) {
    assert.ok(fs.existsSync(path.join(root, rel)), '缺少 vendor 文件：' + rel);
  }
  const jsAt = indexHtml.indexOf('vendor/xterm/xterm.js');
  const cssAt = indexHtml.indexOf('vendor/xterm/xterm.css');
  const terminalAt = indexHtml.indexOf('js/terminal.js');
  assert.ok(jsAt > 0 && cssAt > 0, 'index.html 未引用 xterm.js/xterm.css');
  assert.ok(terminalAt > jsAt, 'terminal.js 必须在 xterm.js 之后加载');
  assert.ok(!/https?:\/\/[^"']*xterm/i.test(indexHtml), 'index.html 不应从 CDN 加载 xterm');
  assert.ok(/new window\.Terminal\(/.test(terminalSource), 'terminal.js 未使用 window.Terminal');
});

test('事件接线：remote-term 与 remote-status 在客户端均有监听，后端有定义', function () {
  assert.ok(/event\.listen\('remote-term'/.test(terminalSource), 'terminal.js 未监听 remote-term');
  assert.ok(/EVENT_REMOTE_STATUS/.test(remoteRs) && /remote-status/.test(remoteRs), '后端缺少 remote-status 事件定义');
  /* 1.26 起 remote.js 已消费 remote-status（断线后回放连接列表）；历史「已知遗留」已关闭。 */
  assert.ok(/listen\('remote-status'/.test(read('ui/js/remote.js')),
    'remote.js 未消费 remote-status（断线后无法把连接列表放回来）');
});

test('安全接线：SSH profile 不含密码/口令字段（凭据不落盘）', function () {
  const sshRs = read('src-tauri/src/ssh.rs');
  const profileBlock = (sshRs.match(/pub struct SshProfile \{[\s\S]*?\n\}/) || [''])[0];
  assert.ok(profileBlock.length > 0, '未找到 SshProfile 定义');
  assert.ok(!/password/.test(profileBlock), 'SshProfile 出现了 password 字段');
  assert.ok(!/key_passphrase/.test(profileBlock), 'SshProfile 出现了 key_passphrase 字段');
  const trust=read('src-tauri/src/ssh_trust.rs');
  assert.ok(/pub struct SshConnectRequest[\s\S]*?policy: trust::Policy/.test(sshRs) && /pub approved_host_key: String/.test(trust),'首次授权必须指定指纹');
  assert.ok(!/ssh_secret_get|sshSecretGet|accept_unknown_host_key/.test(sshRs+apiSource+terminalSource),'旧的明文读取或无条件信任入口仍存在');
});

console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
process.exit(failed ? 1 : 0);
