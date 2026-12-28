#!/usr/bin/env node
/* X11 自动转发（方案A）静态回归：不做真实 SSH 握手，只核对跨层接线是否齐全且顺序正确。
 *
 * 覆盖：
 *   - ssh.rs：客户端发 x11-req（MIT-MAGIC-COOKIE-1），在 exec 之前发送；
 *   - ssh.rs：服务端 x11 通道回调（server_channel_open_x11）桥接到本机动态端口
 *     （默认 127.0.0.1:6000，被占用时 6001..6019），未就绪时以 AdministrativelyProhibited 拒绝；
 *   - remote.rs：连接时 ensure_running 复用/启动内置 X Server，结果带 x11 状态；
 *   - 端口口径：X_PORT=6000、X_PORT_MAX=6019，生产路径统一走 local_port()；
 *   - xserver.rs：按需启动（不在应用启动时拉起）、VcXsrv 优先（支持 XInput2 2.0）、
 *     X11 探测复用、字体随盘（-fp）；
 *   - UI：连接结果与状态条展示 X11 状态；X11 按钮提示自动转发（不再是手动 ssh -R）。
 *
 * 运行：node tools/test-x11-forward.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

const sshRs = read('src-tauri/src/ssh.rs');
const remoteRs = read('src-tauri/src/remote.rs');
const xserverRs = read('src-tauri/src/xserver.rs');
const mainRs = read('src-tauri/src/main.rs');
const remoteJs = read('ui/js/remote.js');
const terminalJs = read('ui/js/terminal.js');
const indexHtml = read('ui/index.html');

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

function indexOfOrFail(source, needle, label) {
  const at = source.indexOf(needle);
  assert.ok(at >= 0, label || ('未找到：' + needle));
  return at;
}

/* ---------------------------------------------------------------------------
 * 1. ssh.rs：x11-req 在 exec 之前发送
 * ------------------------------------------------------------------------- */
test('ssh.rs：open_exec_channel_x11 在 exec 之前请求 X11（x11-req 先于远端命令）', function () {
  const fnAt = indexOfOrFail(sshRs, 'pub(crate) async fn open_exec_channel_x11', '未找到 open_exec_channel_x11');
  const nextFn = sshRs.indexOf('pub(crate) async fn ', fnAt + 10);
  const body = sshRs.slice(fnAt, nextFn > 0 ? nextFn : sshRs.length);
  const reqAt = indexOfOrFail(body, 'request_x11_forward(&mut channel,', '未在会话通道上请求 X11');
  const execAt = indexOfOrFail(body, '.exec(true, command.as_bytes().to_vec())', '未找到 exec');
  assert.ok(reqAt < execAt, 'x11-req 必须在 exec 之前发送（sshd 只对请求成功的会话注入 DISPLAY）');
});

test('ssh.rs：x11-req 参数为 OpenSSH 的 MIT-MAGIC-COOKIE-1 / 非单次连接', function () {
  assert.ok(/X11_AUTH_PROTOCOL: &str = "MIT-MAGIC-COOKIE-1"/.test(sshRs), '未使用 MIT-MAGIC-COOKIE-1');
  assert.ok(/X11_SCREEN_NUMBER: u32 = 0/.test(sshRs), '未使用 screen 0');
  const block = (sshRs.match(/channel\s*\.request_x11\(([\s\S]*?)\)\s*\.await/) || [])[1] || '';
  assert.ok(block.length > 0, '未找到 request_x11 调用');
  assert.ok(/^\s*true,/m.test(block), 'want_reply 必须为 true（要拿到 CHANNEL_SUCCESS/FAILURE）');
  assert.ok(/^\s*false,/m.test(block), 'single_connection 必须为 false（同一会话可多次使用 X11）');
});

test('ssh.rs：x11-req 应答按 CHANNEL_SUCCESS / CHANNEL_FAILURE 判定并带超时', function () {
  assert.ok(/ChannelMsg::Success/.test(sshRs), '未处理 CHANNEL_SUCCESS');
  assert.ok(/ChannelMsg::Failure/.test(sshRs), '未处理 CHANNEL_FAILURE');
  assert.ok(/X11_REQ_TIMEOUT_SECS/.test(sshRs), '缺少等待应答的超时');
  assert.ok(/X11ForwardInfo::new\("denied"/.test(sshRs), '拒绝时未返回 denied 状态');
});

/* ---------------------------------------------------------------------------
 * 2. ssh.rs：服务端 x11 通道 → 本机 X Server 桥接
 * ------------------------------------------------------------------------- */
test('ssh.rs：实现 server_channel_open_x11 并把 x11 通道桥接到本机动态端口', function () {
  indexOfOrFail(sshRs, 'async fn server_channel_open_x11', '未实现 server_channel_open_x11');
  assert.ok(/pub fn local_port\(\) -> u16/.test(xserverRs), 'xserver 缺少动态端口 local_port()');
  assert.ok(/let port\s*=\s*crate::xserver::local_port\(\);[\s\S]*?grant\(port\)[\s\S]*?conn\.allow_display\(port,\s*grant\)/.test(remoteRs),
    '生产路径必须用动态 local_port()（6000 被占用时会顺延）');
  assert.ok(/TcpStream::connect\(\("127\.0\.0\.1", x11_port\)\)/.test(sshRs), '未连接本机 X Server 端口');
  assert.ok(/channel\.into_stream\(\)/.test(sshRs), 'x11 通道未转成流');
  assert.ok(/bridge_x11_stream/.test(sshRs), '缺少桥接实现');
  assert.ok(/copy_bidirectional/.test(sshRs), '桥接未做双向拷贝');
});

test('ssh.rs：校验会话授权后才连接当前显示服务', function () {
  assert.ok(/ChannelOpenFailure::AdministrativelyProhibited/.test(sshRs), '未提供拒绝路径');
  const block = (sshRs.match(/async fn accept_x11_channel\([\s\S]*?\n\}/) || [])[0] || '';
  assert.ok(block, '缺少 accept_x11_channel（x11 与 forwarded-tcpip 共用同一条桥接）');
  assert.ok(block.includes('.reject('), 'accept_x11_channel 内必须 reject');
  assert.ok(block.indexOf('.reject(')<block.indexOf('reply.accept()'), '缺少会话许可必须直接拒绝');
  assert.ok(block.indexOf('grant.accept(')>0 && block.indexOf('grant.accept(')<block.indexOf('TcpStream::connect'),
    '访问本机显示前须先验证 X11 连接头');
  assert.equal(sshRs.match(/accept_x11_channel\(channel, reply, x11_port, self\.x11\.grant\(\)\)/g)?.length,2);
  assert.ok(/expected\s*!=\s*connected_port/.test(sshRs),'只允许本次授权的目标端口');
  assert.ok(sshRs.includes('grant.hex().as_str()')&&!sshRs.includes('X11_AUTH_COOKIE: &str = ""'));
});

/* ---------------------------------------------------------------------------
 * 3. remote.rs：连接时自动请求 + 结果回传状态
 * ------------------------------------------------------------------------- */
test('remote.rs：连接前确保内置 X Server（复用/启动），再决定 x11_forward 交给 bootstrap', function () {
  assert.ok(/fn ensure_x11_forward\(app: &AppHandle\)/.test(remoteRs), '缺少 ensure_x11_forward');
  assert.ok(/let x11_forward = if request\.policy\.x11[\s\S]{0,200}ensure_x11_forward\(&host\)/.test(remoteRs),
    'remote_connect 未在连接前确保 X Server（否则终端没有 DISPLAY）');
  assert.ok(/crate::xserver::ensure_running\(app\)/.test(remoteRs),
    'ensure_x11_forward 未走 ensure_running（自动复用/启动 X Server）');
  assert.ok(/st\.running/.test(remoteRs), '未按 ensure_running 的结果决定是否转发');
  assert.ok(/fn bootstrap\([\s\S]*?x11_tunnel_port: Option<u32>,[\s\S]*?x11_forward: bool,/.test(remoteRs),
    'bootstrap 未接收 x11_tunnel_port/x11_forward');
  assert.ok(remoteRs.includes('open_exec_channel_x11(&command, x11_forward && tunnel_display.is_none())'),
    'bootstrap 未使用 x11 版本的 exec 通道');
});

test('ssh.rs：反向隧道取代 x11-req（不依赖 sshd X11Forwarding / xauth）', function () {
  assert.ok(/async fn forward_x11_tunnel/.test(sshRs), '缺少 forward_x11_tunnel');
  assert.ok(/tcpip_forward\(X11_TUNNEL_BIND, port\)/.test(sshRs), '未发 tcpip-forward 全局请求');
  assert.ok(sshRs.includes('const X11_TUNNEL_PORT: u32 = crate::xserver::X_PORT as u32'),
    '隧道首选端口必须与 X_PORT 对齐（才能拿到干净的 display :0）');
  assert.ok(/async fn server_channel_open_forwarded_tcpip/.test(sshRs), '未处理 forwarded-tcpip 通道');
  assert.ok(remoteRs.includes('conn.forward_x11_tunnel().await'), 'remote_connect 未建立反向隧道');
  assert.ok(remoteRs.includes('X11ForwardInfo::tunnel'), '缺少隧道成功状态构造');
  assert.ok(remoteRs.includes("env DISPLAY='{value}'"), '未把隧道 DISPLAY 注入远端 server 进程');
  assert.ok(remoteRs.includes('platform.platform != "windows"'), 'Windows 远端不应注入 env DISPLAY');
});

test('remote-server：仅使用当前连接的显示环境和独立授权文件', function () {
  const termRs = fs.readFileSync(path.join(root, 'remote-server/src/term.rs'), 'utf8');
  const session = fs.readFileSync(path.join(root, 'remote-server/src/display.rs'), 'utf8');
  assert.ok(/fn forwarded_x11_env\(\)/.test(termRs));
  assert.ok(!termRs.includes('/tmp/.X11-unix')&&!termRs.includes('forwarded_display_numbers'),
    '不得探测其他会话显示');
  assert.ok(/command\.env\("DISPLAY", display\)/.test(termRs));
  assert.ok(/command\.env\("XAUTHORITY", auth\)/.test(termRs));
  assert.ok(remoteRs.includes('--stdio --x11-session')&&remoteRs.includes('channel.data_bytes(grant.session_key().to_vec())'));
  assert.ok(session.includes('input.read_exact(&mut token)') && session.includes('0o600')&&session.includes('0o700'));
  assert.ok(session.includes('impl Drop for Session'));
  assert.ok(!xserverRs.includes('OsString::from("-ac")'));
  assert.ok(xserverRs.match(/OsString::from\("-auth"\)/g)?.length===2);
  assert.match(xserverRs,/match probe_x11_setup\(port,PROBE_TIMEOUT\)\s*\{\s*Some\(0\) => return true,\s*Some\(_\) => return false,\s*None => \{\}/,
    '只允许明确拒绝匿名连接的显示服务，超时允许重试');
});

test('remote.rs：RemoteConnectResult 回传 x11 状态，供前端提示', function () {
  assert.ok(/pub x11: ssh::X11ForwardInfo/.test(remoteRs), 'RemoteConnectResult 缺少 x11 字段');
  assert.ok(/x11: boot\.x11\.clone\(\)/.test(remoteRs), '结果未填充 x11 状态');
});

/* ---------------------------------------------------------------------------
 * 4. 端口一致性
 * ------------------------------------------------------------------------- */
test('端口口径：X_PORT=6000、顺延到 6019，生产路径统一走 local_port()', function () {
  const xPort = Number((xserverRs.match(/pub const X_PORT: u16 = (\d+)/) || [])[1]);
  const maxOffset = Number((xserverRs.match(/pub const X_PORT_MAX: u16 = X_PORT \+ (\d+)/) || [])[1]);
  assert.strictEqual(xPort, 6000, 'xserver.rs X_PORT 不是 6000');
  assert.strictEqual(maxOffset, 19, 'X_PORT_MAX 应为 X_PORT + 19（6000–6019）');
  assert.ok(/pub fn local_port\(\) -> u16/.test(xserverRs), '缺少动态端口 local_port()');
  assert.ok(/let port\s*=\s*crate::xserver::local_port\(\);[\s\S]*?grant\(port\)[\s\S]*?conn\.allow_display\(port,\s*grant\)/.test(remoteRs), '生产桥接未用动态端口');
  assert.ok(/#\[cfg\(test\)\]\s*pub\(crate\) const X11_LOCAL_PORT: u16 = crate::xserver::X_PORT;/.test(sshRs),
    'X11_LOCAL_PORT 常量应只在测试构建里保留（生产用 local_port()）');
});

test('xserver.rs：按需启动（不在 app 启动时拉起）、VcXsrv 优先（支持 XInput2）、端口探测/复用、字体随盘', function () {
  assert.ok(!/fn auto_start\(/.test(xserverRs), 'auto_start 应移除（改按需启动）');
  assert.ok(!/xserver::auto_start/.test(mainRs), 'main.rs 不应再在应用启动时自动拉起 X Server');
  assert.ok(/xserver::ensure_running\(/.test(remoteRs), 'Remote-SSH 连接前未调用 ensure_running');
  const vcStart = xserverRs.indexOf('spawn_vcxsrv(state, &exe, &dir, &log');
  const xorgStart = xserverRs.indexOf('spawn_xorg(state, &xorg_exe');
  assert.ok(vcStart >= 0 && xorgStart >= 0, '缺少 VcXsrv/Xorg 启动路径');
  assert.ok(vcStart < xorgStart, '应先尝试 VcXsrv（支持 XInput2），Xorg 只作回退');
  const caps=read('src-tauri/src/x11_caps.rs');
  assert.ok(/state\.xi2\(st\.port\)/.test(xserverRs) && /caps::version\(port,packet\)/.test(xserverRs),
    '诊断必须使用当前显示服务和授权数据');
  assert.ok(/XInputExtension/.test(caps) && /opcode, 47, 2, 0, 2, 0, 4, 0/.test(caps), '未发送 XIQueryVersion 版本协商');
  assert.ok(/X11_UNAVAILABLE/.test(read('src-tauri/src/ssh_pty.rs')), '转发不可用应与认证失败分开');
  assert.ok(/XInput2/.test(xserverRs) && /XInput 1\.x/.test(xserverRs), 'Xorg 回退缺少 XInput2 不支持说明');
  assert.ok(/15000/.test(terminalJs) && /document\.hidden/.test(terminalJs), 'X11 状态轮询应低频且避开后台标签');
  assert.ok(/fn probe_x11\(/.test(xserverRs), '缺少 X11 setup 端口探测（区分别的程序占用）');
  assert.match(xserverRs,/fn find_adoptable\(profile:\s*Profile\)/, '外部显示复用必须遵守当前配置');
  {
    const fnAt = xserverRs.indexOf('fn find_adoptable(');
    const fnEnd = xserverRs.indexOf('\n}', fnAt);
    const body = xserverRs.slice(fnAt, fnEnd);
    assert.match(body,/!adopt_external_enabled\(\).*?!profile\.legacy_ok\(\)/);
    assert.match(body,/for port in profile\.ports\(\)/);
    assert.ok(/TcpListener::bind\(\("127\.0\.0\.1", port\)\)\.is_ok\(\)/.test(body),
      'find_adoptable 必须先跳过空闲端口（Windows 上对空闲 loopback 端口 connect_timeout 会扫满 20×400ms）');
  }
  assert.ok(/"-fp"/.test(xserverRs) && /fonts\/misc/.test(xserverRs),
    '未显式指定 -fp 核心字体路径（xterm 的 fixed/6x13 需要它）');
});

/* ---------------------------------------------------------------------------
 * 5. UI 接线
 * ------------------------------------------------------------------------- */
test('remote.js：连接结果与状态条展示 X11 状态（ok/denied/off/error）', function () {
  assert.ok(/x11:\s*result\.x11\s*\|\|\s*null/.test(remoteJs), '连接会话未保存 x11 状态');
  ['ok', 'denied', 'off', 'error'].forEach(function (state) {
    assert.ok(new RegExp("x11\\.state === '" + state + "'").test(remoteJs), '缺少状态分支：' + state);
  });
  assert.ok(/X11 已转发/.test(remoteJs) && /X11 被远端拒绝/.test(remoteJs), '缺少 X11 结果提示文案');
});

test('terminal.js / index.html：X11 按钮只在用户选择的可信主机上转发', function () {
  assert.ok(/可信主机的连接选项中开启 X11/.test(indexHtml), 'index.html 的 X11 按钮 title 未说明需要明确授权');
  assert.ok(/可信主机的连接选项中开启 X11/.test(terminalJs), 'terminal.js 的 X11 提示未说明需要明确授权');
  assert.ok(!/远端通过反向端口转发（远端 6000/.test(terminalJs), '仍保留「手动反向转发」旧注释');
});

console.log('\nSUITES=1 PASS=' + passed + ' FAIL=' + failed);
process.exit(failed ? 1 : 0);
