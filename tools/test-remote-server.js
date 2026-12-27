#!/usr/bin/env node
/* Remote-SSH 协议 / 服务端进程 E2E（spec §9 A2/A3/A6 的服务端侧）。
 *
 * 直接启动 release 版 `digwriter-server --stdio`（Windows：target/release，
 * Linux：target/x86_64-unknown-linux-musl/release），用 NDJSON 逐项验证：
 *   - 首行 hello（协议 1 / 版本 1.28.0 / 平台架构 / home）、server/info；
 *   - fs.stat/list/read/write（含冲突、force、删除后基线冲突、8 MiB 读上限）、
 *     fs.mkdir/rename/remove 与错误映射；
 *   - exec：退出码、stdout/stderr、截断、空命令报错；
 *   - term.open/write/resize/close 与 term/data（含 ConPTY ESC[6n 应答）、term/exit；
 *   - 失败路径：未知方法、坏参数、相对路径、坏 base64、非法 JSON 行后仍可服务；
 *   - 协议卫生：stdout 全部是合法 JSON-RPC 2.0 行，日志只走 stderr；stdin 关闭后退出码 0。
 *
 * 运行：node tools/test-remote-server.js
 * 环境变量：
 *   DIGWRITER_SERVER_BIN   指定 server 二进制（默认按平台找 release 产物）
 *   DIGWRITER_SKIP_SERVER_E2E=1  临时跳过（打印 SKIP，退出码 0；报告中必须说明）
 *
 * 沙箱说明：DSH 的 Windows 沙箱禁止 Node 的 child_process 捕获管道（spawn EPERM），
 * 因此 Windows 下用一段 PowerShell 桥（.tmp-build/ 下临时生成）把 TCP 与 server 的
 * stdin/stdout 对接；Linux 下直接 spawn。桥只搬运字节，不参与任何断言。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const IS_WINDOWS = process.platform === 'win32';
const SERVER_VERSION = '1.28.0';
const PROTOCOL_VERSION = 1;

function info(message) {
  process.stdout.write(message + '\n');
}

function b64(text) {
  return Buffer.from(String(text), 'utf8').toString('base64');
}
function unb64(text) {
  return Buffer.from(String(text), 'base64').toString('utf8');
}

function resolveServerBinary() {
  if (process.env.DIGWRITER_SERVER_BIN) {
    const explicit = path.resolve(process.env.DIGWRITER_SERVER_BIN);
    if (!fs.existsSync(explicit)) {
      throw new Error('DIGWRITER_SERVER_BIN 指向的文件不存在：' + explicit);
    }
    return explicit;
  }
  const candidates = IS_WINDOWS
    ? [path.join(root, 'src-tauri', 'target', 'release', 'digwriter-server.exe')]
    : [
        path.join(root, 'src-tauri', 'target', 'x86_64-unknown-linux-musl', 'release', 'digwriter-server'),
        path.join(root, 'src-tauri', 'target', 'release', 'digwriter-server')
      ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    '未找到 digwriter-server 产物，已尝试：\n  ' + candidates.join('\n  ') +
    '\n请先按 docs/reports/2026-12-04-remote-ssh-design.md §8 构建 release server。'
  );
}

/* ---------- 传输层：Windows 走 PowerShell TCP↔stdio 桥，Linux 直接 spawn ---------- */

class Transport {
  constructor(label) {
    this.label = label;
    this.pending = [];
    this.handler = null;
    this.exitPromise = null;
  }
  deliver(chunk) {
    if (this.handler) this.handler(chunk);
    else this.pending.push(chunk);
  }
  onData(handler) {
    this.handler = handler;
    const queued = this.pending;
    this.pending = [];
    queued.forEach((chunk) => handler(chunk));
  }
  write(text) {
    throw new Error('未实现的 transport.write');
  }
  close() {}
  waitExit() {
    return this.exitPromise || Promise.resolve(-1);
  }
}

function openDirect(serverBinary) {
  const transport = new Transport('spawn');
  const child = spawn(serverBinary, ['--stdio'], {
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true
  });
  child.on('error', (err) => {
    transport.deliver(Buffer.from('\n[transport-error] ' + err.message + '\n'));
  });
  child.stdout.on('data', (chunk) => transport.deliver(chunk));
  transport.write = (text) => {
    if (!child.stdin.destroyed) child.stdin.write(text);
  };
  transport.close = () => {
    try {
      child.stdin.end();
    } catch (err) {
      /* ignore */
    }
  };
  transport.exitPromise = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve(code == null ? (signal ? -1 : -1) : code));
  });
  return transport;
}

const BRIDGE_SCRIPT = `param([int]$Port, [string]$Server)
$ErrorActionPreference = 'Stop'
$client = New-Object System.Net.Sockets.TcpClient
$deadline = (Get-Date).AddSeconds(20)
$connected = $false
while (-not $connected) {
  try { $client.Connect('127.0.0.1', $Port); $connected = $true }
  catch {
    if ((Get-Date) -gt $deadline) { exit 9 }
    Start-Sleep -Milliseconds 100
  }
}
$stream = $client.GetStream()

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Server
$psi.Arguments = '--stdio'
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $false
$psi.CreateNoWindow = $true
$proc = [System.Diagnostics.Process]::Start($psi)

$outRs = [runspacefactory]::CreateRunspace()
$outRs.Open()
$outPs = [powershell]::Create()
$outPs.Runspace = $outRs
$null = $outPs.AddScript({
  param($src, $dst)
  $buf = New-Object byte[] 65536
  try {
    while (($n = $src.Read($buf, 0, $buf.Length)) -gt 0) {
      $dst.Write($buf, 0, $n)
      $dst.Flush()
    }
  } catch {}
  try { $dst.Close() } catch {}
}).AddArgument($proc.StandardOutput.BaseStream).AddArgument($stream)
$handle = $outPs.BeginInvoke()

$buf = New-Object byte[] 65536
try {
  while (($n = $stream.Read($buf, 0, $buf.Length)) -gt 0) {
    $proc.StandardInput.BaseStream.Write($buf, 0, $n)
    $proc.StandardInput.BaseStream.Flush()
  }
} catch {}
try { $proc.StandardInput.Close() } catch {}
$proc.WaitForExit(15000) | Out-Null
try { $outPs.Stop() } catch {}
try { $outRs.Close() } catch {}
try { $client.Close() } catch {}
try { if (-not $proc.HasExited) { $proc.Kill() } } catch {}
`;

async function openWindowsBridge(serverBinary) {
  const transport = new Transport('powershell-bridge');
  const bridgeDir = path.join(root, '.tmp-build');
  fs.mkdirSync(bridgeDir, { recursive: true });
  const scriptPath = path.join(bridgeDir, 'qa-remote-server-bridge.ps1');
  const logPath = path.join(bridgeDir, 'qa-remote-server-bridge.log');
  fs.writeFileSync(scriptPath, BRIDGE_SCRIPT, 'utf8');

  const acceptor = net.createServer();
  const connection = new Promise((resolve, reject) => {
    acceptor.once('connection', resolve);
    acceptor.once('error', reject);
    setTimeout(() => reject(new Error('PowerShell 桥未在 20s 内连回 TCP 端口')), 20000);
  });
  await new Promise((resolve, reject) => {
    acceptor.listen(0, '127.0.0.1', resolve);
    acceptor.once('error', reject);
  });
  const port = acceptor.address().port;

  const errFd = fs.openSync(logPath, 'w');
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Port', String(port), '-Server', serverBinary],
    { stdio: ['ignore', 'ignore', errFd], windowsHide: true }
  );
  transport.bridgeLog = logPath;
  transport.exitPromise = new Promise((resolve) => {
    child.on('exit', (code) => {
      try {
        fs.closeSync(errFd);
      } catch (err) {
        /* ignore */
      }
      resolve(code == null ? -1 : code);
    });
  });

  let socket;
  try {
    socket = await connection;
  } catch (err) {
    try {
      child.kill();
    } catch (killErr) {
      /* ignore */
    }
    throw err;
  } finally {
    acceptor.close();
  }
  socket.setNoDelay(true);
  socket.on('data', (chunk) => transport.deliver(chunk));
  socket.on('error', () => {});
  transport.write = (text) => {
    if (!socket.destroyed) socket.write(text);
  };
  transport.close = () => {
    try {
      socket.end();
    } catch (err) {
      /* ignore */
    }
  };
  return transport;
}

/* ---------- NDJSON 协议客户端 ---------- */

class Peer {
  constructor(transport) {
    this.transport = transport;
    this.buffer = '';
    this.rawLines = [];
    this.messages = [];
    this.badLines = [];
    this.notifications = [];
    this.noteWaiters = [];
    this.pending = new Map();
    this.seq = 0;
    this.hello = null;
    transport.onData((chunk) => this.feed(chunk.toString('utf8')));
  }

  feed(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const raw = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      if (!raw.trim()) continue;
      this.rawLines.push(raw);
      let message;
      try {
        message = JSON.parse(raw);
      } catch (err) {
        this.badLines.push(raw);
        continue;
      }
      this.messages.push(message);
      this.dispatch(message);
    }
  }

  dispatch(message) {
    if (message && message.method === 'server/hello') {
      this.hello = message;
    }
    if (
      message &&
      message.id !== undefined &&
      message.id !== null &&
      (Object.prototype.hasOwnProperty.call(message, 'result') ||
        Object.prototype.hasOwnProperty.call(message, 'error'))
    ) {
      const waiter = this.pending.get(String(message.id));
      if (waiter) {
        this.pending.delete(String(message.id));
        waiter.resolve(message);
      }
      return;
    }
    const waiterIndex = this.noteWaiters.findIndex((waiter) => {
      try {
        return waiter.predicate(message);
      } catch (err) {
        return false;
      }
    });
    if (waiterIndex >= 0) {
      const waiter = this.noteWaiters.splice(waiterIndex, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(message);
      return;
    }
    this.notifications.push(message);
  }

  request(method, params, timeoutMs) {
    const id = String((this.seq += 1));
    const line = JSON.stringify({ jsonrpc: '2.0', id, method, params: params === undefined ? {} : params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('请求 ' + method + ' 超时（' + (timeoutMs || 15000) + 'ms）'));
      }, timeoutMs || 15000);
      this.pending.set(id, {
        resolve: (message) => {
          clearTimeout(timer);
          try {
            assert.strictEqual(message.jsonrpc, '2.0', method + ' 响应缺少 jsonrpc=2.0');
            assert.strictEqual(String(message.id), id, method + ' 响应 id 未回显：' + JSON.stringify(message));
            const hasResult = Object.prototype.hasOwnProperty.call(message, 'result');
            const hasError = Object.prototype.hasOwnProperty.call(message, 'error');
            assert.notStrictEqual(hasResult, hasError, method + ' 响应必须 result/error 二选一');
          } catch (err) {
            reject(err);
            return;
          }
          resolve(message);
        }
      });
      this.transport.write(line + '\n');
    });
  }

  async call(method, params, timeoutMs) {
    const message = await this.request(method, params, timeoutMs);
    if (message.error) {
      throw new Error(
        method + ' 返回错误 ' + JSON.stringify(message.error) +
        '（期望成功，params=' + JSON.stringify(params) + '）'
      );
    }
    return message.result;
  }

  async callError(method, params, timeoutMs) {
    const message = await this.request(method, params, timeoutMs);
    assert.ok(message.error, method + ' 应返回错误，实际 result=' + JSON.stringify(message.result));
    assert.strictEqual(typeof message.error.code, 'number', 'error.code 应为数字：' + JSON.stringify(message.error));
    assert.ok(message.error.data && typeof message.error.data.kind === 'string',
      'error.data.kind 应为字符串：' + JSON.stringify(message.error));
    return message.error;
  }

  takeNotification(predicate, timeoutMs) {
    const index = this.notifications.findIndex(predicate);
    if (index >= 0) {
      return Promise.resolve(this.notifications.splice(index, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const at = this.noteWaiters.indexOf(waiter);
          if (at >= 0) this.noteWaiters.splice(at, 1);
          reject(new Error('等待通知超时（' + timeoutMs + 'ms）'));
        }, timeoutMs)
      };
      this.noteWaiters.push(waiter);
    });
  }

  writeRaw(text) {
    this.transport.write(text);
  }

  async waitExit(timeoutMs) {
    const exit = this.transport.waitExit();
    return Promise.race([
      exit,
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
    ]);
  }

  close() {
    this.transport.close();
  }
}

/* ---------- 终端输出泵：处理 term/data + ConPTY ESC[6n 应答 ---------- */

async function pumpTerm(peer, termId, options) {
  const state = { collected: '', replies: 0, dataChunks: 0 };
  const deadline = Date.now() + (options.timeoutMs || 25000);
  let cursorQueryReplyFailed = false;
  while (Date.now() < deadline) {
    let message;
    try {
      message = await peer.takeNotification(
        (item) => item.method === 'term/data' && item.params && item.params.termId === termId,
        Math.min(1000, Math.max(50, deadline - Date.now()))
      );
    } catch (err) {
      continue;
    }
    state.dataChunks += 1;
    state.collected += unb64(message.params.data);
    const queries = (state.collected.match(/\u001b\[6n/g) || []).length;
    while (state.replies < queries && !cursorQueryReplyFailed) {
      try {
        await peer.call('term.write', { termId: termId, data: b64('\u001b[1;1R') }, 10000);
        state.replies += 1;
      } catch (err) {
        cursorQueryReplyFailed = true;
      }
    }
    if (!options.until || options.until(state)) return state;
  }
  throw new Error(
    '终端 ' + termId + ' 输出等待超时（已收 ' + state.dataChunks + ' 块）：' +
    JSON.stringify(state.collected.slice(-500))
  );
}

/* ---------- 测试主流程 ---------- */

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    info('  ok   ' + name);
  } catch (err) {
    failed += 1;
    process.stderr.write('  FAIL ' + name + '\n');
    process.stderr.write('       ' + (err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n       ') : String(err)) + '\n');
  }
}

async function main() {
  if (process.env.DIGWRITER_SKIP_SERVER_E2E === '1') {
    info('SKIP  DIGWRITER_SKIP_SERVER_E2E=1，未运行协议/服务端 E2E');
    info('SUITES=1 PASS=0 FAIL=0 SKIPPED=1');
    return 0;
  }

  const serverBinary = resolveServerBinary();
  info('server binary: ' + serverBinary + '（' + fs.statSync(serverBinary).size + ' B）');

  const transport = IS_WINDOWS ? await openWindowsBridge(serverBinary) : openDirect(serverBinary);
  const peer = new Peer(transport);
  const workDir = path.join(root, '.tmp-build', 'qa-remote-server-' + process.pid + '-' + Date.now());
  fs.mkdirSync(path.join(workDir, 'beta'), { recursive: true });
  fs.mkdirSync(path.join(workDir, 'Alpha'), { recursive: true });
  fs.writeFileSync(path.join(workDir, 'gamma.txt'), 'g');
  fs.writeFileSync(path.join(workDir, 'delta.txt'), 'd');

  try {
    const hello = peer.hello || (await peer.takeNotification((m) => m.method === 'server/hello', 20000));

await test('A2/hello：首行 server/hello 通知，protocol=1 / version=1.28.0 / 平台架构正确', function () {
      assert.strictEqual(hello.jsonrpc, '2.0');
      assert.strictEqual(hello.method, 'server/hello');
      assert.strictEqual(hello.id, undefined, 'hello 必须是通知（无 id）');
      assert.strictEqual(hello.params.protocol, PROTOCOL_VERSION);
      assert.strictEqual(hello.params.version, SERVER_VERSION);
      assert.strictEqual(hello.params.platform, IS_WINDOWS ? 'windows' : 'linux');
      assert.strictEqual(hello.params.arch, 'x86_64');
      assert.ok(path.isAbsolute(hello.params.home), 'home 应为绝对路径：' + hello.params.home);
    });

    await test('A2/device：远端回环保留二进制数据，读回后释放', async function () {
      const session='unit-loop';
      const device=(op,extra={})=>peer.call('device',{op,session,...extra});
      assert.equal((await device('features')).version,1);
      const opened=await device('open',{options:{kind:'loop'}});
      assert.equal(opened.virtual,true);
      const data=Buffer.from([0,255,3,4]).toString('base64');
      const tx=await device('send',{data});
      assert.equal(tx.data,data);
      const record=(await device('read')).items[0];
      assert.equal(record.kind,'rx');assert.equal(record.data,data);
      assert.ok(BigInt(record.time)>=BigInt(tx.time));
      await device('close');
    });
    await test('A2/server/info：与 hello 一致，响应回显字符串 id', async function () {
      const result = await peer.call('server/info', {});
      assert.strictEqual(result.protocol, PROTOCOL_VERSION);
      assert.strictEqual(result.version, SERVER_VERSION);
      assert.strictEqual(result.platform, hello.params.platform);
      assert.strictEqual(result.arch, hello.params.arch);
      assert.strictEqual(result.home, hello.params.home);
    });

    await test('A2/fs.stat：目录 size=0、文件 size/mtime 正确', async function () {
      const dirStat = await peer.call('fs.stat', { path: workDir });
      assert.strictEqual(dirStat.isDir, true);
      assert.strictEqual(dirStat.size, 0, '目录 size 应固定为 0');
      assert.ok(dirStat.mtime > 0, '目录 mtime 应可读：' + dirStat.mtime);
      assert.strictEqual(dirStat.path, workDir);

      const fileStat = await peer.call('fs.stat', { path: path.join(workDir, 'delta.txt') });
      assert.strictEqual(fileStat.isDir, false);
      assert.strictEqual(fileStat.size, 1);
      assert.ok(fileStat.mtime > 0);
    });

    await test('A2/fs.list：目录在前、名不区分大小写排序、路径为绝对路径', async function () {
      const entries = await peer.call('fs.list', { path: workDir });
      const names = entries.map((entry) => entry.name);
      assert.deepStrictEqual(names.slice(0, 4), ['Alpha', 'beta', 'delta.txt', 'gamma.txt'], '排序不符：' + names.join(','));
      assert.strictEqual(entries[0].isDir, true);
      assert.strictEqual(entries[2].isDir, false);
      for (const entry of entries) {
        assert.ok(path.isAbsolute(entry.path), '目录项 path 应为绝对路径：' + entry.path);
        assert.ok(entry.path.endsWith(entry.name), '目录项 path 应以 name 结尾：' + entry.path);
      }
    });

    await test('A2/fs.read：base64 往返、size/mtime 正确；>8 MiB 报 too_large', async function () {
      const read = await peer.call('fs.read', { path: path.join(workDir, 'delta.txt') });
      assert.strictEqual(unb64(read.content), 'd');
      assert.strictEqual(read.size, 1);
      assert.ok(read.mtime > 0, 'read.mtime 应可读');
      const bigPath = path.join(workDir, 'big.bin');
      fs.writeFileSync(bigPath, Buffer.alloc(8 * 1024 * 1024 + 1, 0x78));
      const error = await peer.callError('fs.read', { path: bigPath }, 30000);
      assert.strictEqual(error.code, -32000);
      assert.strictEqual(error.data.kind, 'too_large');
      fs.unlinkSync(bigPath);
    });

    await test('A2/fs.write：新建 / 基线冲突不写盘 / force 覆盖', async function () {
      const notePath = path.join(workDir, 'note.md');
      const body = '# 远端\n\nhello QA\n';
      const written = await peer.call('fs.write', { path: notePath, content: b64(body) });
      assert.strictEqual(written.conflict, false);
      assert.strictEqual(written.size, Buffer.byteLength(body));
      assert.ok(written.mtime > 0);

      const afterCreate = await peer.call('fs.read', { path: notePath });
      assert.strictEqual(unb64(afterCreate.content), body);

      const conflict = await peer.call('fs.write', {
        path: notePath,
        content: b64('覆盖内容'),
        baseMtime: 1,
        baseSize: 1
      });
      assert.strictEqual(conflict.conflict, true, '基线不符应报冲突');
      assert.strictEqual(conflict.size, Buffer.byteLength(body));
      const afterConflict = await peer.call('fs.read', { path: notePath });
      assert.strictEqual(unb64(afterConflict.content), body, '冲突时不得写盘');

      const forced = await peer.call('fs.write', {
        path: notePath,
        content: b64('覆盖内容'),
        baseMtime: 1,
        baseSize: 1,
        force: true
      });
      assert.strictEqual(forced.conflict, false, 'force 应直接覆盖');
      const afterForce = await peer.call('fs.read', { path: notePath });
      assert.strictEqual(unb64(afterForce.content), '覆盖内容');
    });

    await test('A2/fs.write：文件已被删除但携带基线 → conflict，且不得重新创建', async function () {
      const gonePath = path.join(workDir, 'gone.md');
      fs.writeFileSync(gonePath, 'v1');
      fs.unlinkSync(gonePath);
      const result = await peer.call('fs.write', {
        path: gonePath,
        content: b64('v2'),
        baseSize: 2
      });
      assert.strictEqual(result.conflict, true);
      assert.strictEqual(result.mtime, 0);
      assert.strictEqual(result.size, 0);
      assert.strictEqual(fs.existsSync(gonePath), false, '冲突时不得创建文件');
    });

    await test('A2/fs.mkdir：创建 / 已存在目录幂等 / 覆盖文件报 conflict', async function () {
      const sub = path.join(workDir, 'sub', 'deep');
      await peer.call('fs.mkdir', { path: sub });
      assert.strictEqual(fs.statSync(sub).isDirectory(), true);
      await peer.call('fs.mkdir', { path: sub });
      const error = await peer.callError('fs.mkdir', { path: path.join(workDir, 'delta.txt') });
      assert.strictEqual(error.code, -32001);
      assert.strictEqual(error.data.kind, 'conflict');
    });

    await test('A2/fs.rename：重命名生效、同路径 no-op', async function () {
      const from = path.join(workDir, 'gamma.txt');
      const to = path.join(workDir, 'renamed.txt');
      await peer.call('fs.rename', { from: from, to: to });
      assert.strictEqual(fs.existsSync(from), false);
      assert.strictEqual(fs.statSync(to).size, 1);
      await peer.call('fs.rename', { from: to, to: to });
    });

    await test('A2/fs.remove：递归删除 / 非空非递归报 IO / 不存在报 not_found', async function () {
      const rmDir = path.join(workDir, 'rmdir');
      fs.mkdirSync(rmDir, { recursive: true });
      fs.writeFileSync(path.join(rmDir, 'x.txt'), 'x');
      const ioError = await peer.callError('fs.remove', { path: rmDir });
      assert.strictEqual(ioError.code, -32000);
      assert.strictEqual(ioError.data.kind, 'io');
      await peer.call('fs.remove', { path: rmDir, recursive: true });
      assert.strictEqual(fs.existsSync(rmDir), false);

      const missing = await peer.callError('fs.remove', { path: path.join(workDir, 'missing.txt') });
      assert.strictEqual(missing.code, -32000);
      assert.strictEqual(missing.data.kind, 'not_found');
    });

    await test('A2/exec：退出码 / stdout / stderr / 截断 / 空命令报错', async function () {
      const echo = await peer.call('exec', { command: 'echo QA_EXEC_MARKER' });
      assert.strictEqual(echo.code, 0);
      assert.ok(echo.stdout.includes('QA_EXEC_MARKER'), 'stdout 应含回显：' + JSON.stringify(echo.stdout));
      assert.strictEqual(echo.truncated, false);

      const failedCommand = IS_WINDOWS ? 'exit /b 7' : 'exit 7';
      const failed = await peer.call('exec', { command: failedCommand });
      assert.strictEqual(failed.code, 7, '退出码应透传：' + JSON.stringify(failed));

      const stderr = await peer.call('exec', { command: 'echo QA_STDERR 1>&2' });
      assert.ok(stderr.stderr.includes('QA_STDERR'), 'stderr 应被捕获：' + JSON.stringify(stderr.stderr));

      const longCommand = IS_WINDOWS
        ? 'for /L %i in (1,1,300) do @echo 0123456789'
        : 'i=0; while [ $i -lt 300 ]; do echo 0123456789; i=$((i+1)); done';
      const truncated = await peer.call('exec', { command: longCommand, maxBytes: 64 }, 30000);
      assert.strictEqual(truncated.truncated, true, '应标记输出截断');
      assert.ok(truncated.stdout.length <= 64, 'stdout 应不超过 maxBytes：' + truncated.stdout.length);

      const empty = await peer.callError('exec', { command: '   ' });
      assert.strictEqual(empty.code, -32602);
      assert.strictEqual(empty.data.kind, 'invalid_params');
    });

    await test('A3/terminal：启动无需继承光标，输入回显、调整、关闭和退出均可用', async function () {
      const opened = await peer.call('term.open', { cols: 80, rows: 24 }, 30000);
      assert.ok(opened.termId, 'term.open 应返回 termId');
      const termId = opened.termId;

      const handshake = await pumpTerm(peer, termId, {
        until: (state) => state.replies >= 1 || (process.platform === 'win32' ? state.collected.includes('>') : !!state.collected),
        timeoutMs: 25000
      });
      if (process.platform==='win32') {
        assert.ok(handshake.collected.includes('>'),'ConPTY 应直接给出提示符');
        assert.equal(handshake.replies,0,'新终端不应等待父光标应答');
      }

      const marker = 'QA_TERM_MARKER_' + process.pid;
      await peer.call('term.write', { termId: termId, data: b64('echo ' + marker + '\r\n') }, 15000);
      const echoed = await pumpTerm(peer, termId, {
        until: (state) => state.collected.includes(marker),
        timeoutMs: 25000
      });
      assert.ok(echoed.collected.includes(marker), 'PTY 应回显命令输出：' + JSON.stringify(echoed.collected.slice(-300)));

      await peer.call('term.resize', { termId: termId, cols: 100, rows: 30 }, 15000);
      await peer.call('term.close', { termId: termId }, 15000);

      const exited = await peer.takeNotification(
        (message) => message.method === 'term/exit' && message.params && message.params.termId === termId,
        20000
      );
      assert.strictEqual(typeof exited.params.code, 'number', 'term/exit 应带数字退出码：' + JSON.stringify(exited));

      await peer.call('term.close', { termId: termId }, 10000);
    });

    await test('A3/terminal：显式 shell 参数生效（Windows cmd.exe / Unix /bin/sh）', async function () {
      const shell = IS_WINDOWS ? 'cmd.exe' : '/bin/sh';
      const opened = await peer.call('term.open', { cols: 60, rows: 20, shell: shell }, 30000);
      const termId = opened.termId;
      await pumpTerm(peer, termId, { until: (state) => state.replies>=1 || !!state.collected, timeoutMs: 25000 });
      const marker = 'QA_SHELL_' + process.pid;
      await peer.call('term.write', { termId: termId, data: b64('echo ' + marker + '\r\n') }, 15000);
      const echoed = await pumpTerm(peer, termId, {
        until: (state) => state.collected.includes(marker),
        timeoutMs: 25000
      });
      assert.ok(echoed.collected.includes(marker), '显式 shell 应能回显：' + JSON.stringify(echoed.collected.slice(-300)));
      await peer.call('term.close', { termId: termId }, 15000);
      await peer.takeNotification(
        (message) => message.method === 'term/exit' && message.params && message.params.termId === termId,
        20000
      );
    });

    await test('A6/term 失败路径：0 尺寸 / 未知终端 write/resize / 坏 base64 / close 幂等', async function () {
      const zeroSize = await peer.callError('term.open', { cols: 0, rows: 24 });
      assert.strictEqual(zeroSize.code, -32602);

      const unknownWrite = await peer.callError('term.write', { termId: 't404', data: b64('x') });
      assert.strictEqual(unknownWrite.code, -32000);
      assert.strictEqual(unknownWrite.data.kind, 'not_found');

      const unknownResize = await peer.callError('term.resize', { termId: 't404', cols: 80, rows: 24 });
      assert.strictEqual(unknownResize.code, -32000);
      assert.strictEqual(unknownResize.data.kind, 'not_found');

      const badBase64 = await peer.callError('term.write', { termId: 't404', data: '!!!not-base64!!!' });
      assert.strictEqual(badBase64.code, -32602);

      const closed = await peer.call('term.close', { termId: 't404' });
      assert.deepStrictEqual(closed, {});
    });

    await test('A6/协议失败路径：未知方法 / 缺参数 / 相对路径 / 不存在 / 读目录 / 坏 base64', async function () {
      const unknown = await peer.callError('fs.not-a-method', {});
      assert.strictEqual(unknown.code, -32601);
      assert.strictEqual(unknown.data.kind, 'method_not_found');

      const missing = await peer.callError('fs.stat', {});
      assert.strictEqual(missing.code, -32602);
      assert.strictEqual(missing.data.kind, 'invalid_params');

      const relative = await peer.callError('fs.stat', { path: 'relative.md' });
      assert.strictEqual(relative.code, -32602);

      const blank = await peer.callError('fs.stat', { path: '   ' });
      assert.strictEqual(blank.code, -32602);

      const notFound = await peer.callError('fs.read', { path: path.join(workDir, 'nope.md') });
      assert.strictEqual(notFound.code, -32000);
      assert.strictEqual(notFound.data.kind, 'not_found');

      const readDir = await peer.callError('fs.read', { path: workDir });
      assert.strictEqual(readDir.code, -32602);

      const listFile = await peer.callError('fs.list', { path: path.join(workDir, 'delta.txt') });
      assert.strictEqual(listFile.code, -32602);

      const badBase64 = await peer.callError('fs.write', {
        path: path.join(workDir, 'bad.md'),
        content: '!!!not-base64!!!'
      });
      assert.strictEqual(badBase64.code, -32602);
      assert.strictEqual(fs.existsSync(path.join(workDir, 'bad.md')), false);
    });

    await test('A6/协议失败路径：非法 JSON 行返回 -32600 且连接继续可用', async function () {
      const before = peer.messages.length;
      peer.writeRaw('{not json at all\n');
      const deadline = Date.now() + 10000;
      let errorMessage = null;
      while (Date.now() < deadline) {
        errorMessage = peer.messages.slice(before).find(
          (message) => message.id === null && message.error && message.error.code === -32600
        );
        if (errorMessage) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.ok(errorMessage, '非法 JSON 应返回 id=null 的 -32600 错误');
      const alive = await peer.call('server/info', {});
      assert.strictEqual(alive.version, SERVER_VERSION, '非法行后连接应继续可用');
    });

    await test('协议卫生：stdout 全部是合法 JSON-RPC 2.0 行，无日志污染', async function () {
      assert.deepStrictEqual(peer.badLines, [], 'stdout 出现非 JSON 行：' + JSON.stringify(peer.badLines.slice(0, 3)));
      assert.ok(peer.rawLines.length >= 20, '协议行数异常偏少：' + peer.rawLines.length);
      for (const line of peer.rawLines) {
        const message = JSON.parse(line);
        assert.strictEqual(message.jsonrpc, '2.0', '缺少 jsonrpc=2.0：' + line.slice(0, 120));
      }
    });
  } finally {
    peer.close();
    const exitCode = await peer.waitExit(20000);
    if (IS_WINDOWS && transport.bridgeLog && exitCode !== null) {
      try {
        const logText = fs.readFileSync(transport.bridgeLog, 'utf8');
        await test('服务端生命周期：stderr 有启动/退出日志，stdin 关闭后退出码 0', function () {
          assert.strictEqual(exitCode, 0, 'server 退出码应为 0，实际 ' + exitCode);
          assert.ok(logText.includes('已启动'), 'stderr 缺少启动日志：' + logText.slice(0, 300));
          assert.ok(logText.includes('stdin 已关闭'), 'stderr 缺少 stdin 关闭日志：' + logText.slice(-300));
        });
      } catch (err) {
        await test('服务端生命周期：stderr 有启动/退出日志，stdin 关闭后退出码 0', function () {
          throw err;
        });
      }
    } else {
      await test('服务端生命周期：stdin 关闭后退出码 0', function () {
        assert.strictEqual(exitCode, 0, 'server 退出码应为 0，实际 ' + exitCode);
      });
    }
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch (err) {
      /* 清理失败不影响结论 */
    }
  }

  info('SUITES=1 PASS=' + passed + ' FAIL=' + failed);
  return failed ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    process.stderr.write('FATAL ' + (err && err.stack ? err.stack : String(err)) + '\n');
    process.exit(2);
  });
