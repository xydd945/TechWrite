#!/usr/bin/env node
/* 本地终端「启动即退出（退出码 1）」回归（v1.32.1）
 *
 * 现象（真机反馈）：装 1.32.0 的机器上打开本地终端（cmd / PowerShell），
 * 瞬间显示「[进程已退出，退出码 1]」，几乎没有任何输出。
 *
 * 两层修复（本测试只做静态接线断言；真机行为需 GUI 复验）：
 *   1) PowerShell 的 UTF-8 初始化脚本改为逐句 try/catch：控制台句柄不可用时
 *      `[Console]::OutputEncoding = …` 会抛 IOException，`-Command` 启动期异常会让
 *      PowerShell 直接退出 1。加固后最坏只退回非 UTF-8，不再带走 shell。
 *   2) 前端兜底：本地终端在 3s 内、零输出、非 0 退出时，自动改用另一个白名单 shell
 *      重开一次（cmd ↔ PowerShell），只兜底一次；退出提示同时给出 shell 名与切换建议。
 *
 * 运行：node tools/test-local-term-fallback.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const terminalJs = read('ui/js/terminal.js');
const localTermRs = read('src-tauri/src/local_term.rs');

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
    console.error('       ' + (err && err.message ? err.message : String(err)));
  }
}

test('local_term.rs：PowerShell UTF-8 初始化逐句 try/catch', function () {
  const m = localTermRs.match(/const POWERSHELL_UTF8_INIT: &str =\s*\n?\s*"([^"]*)"/);
  assert.ok(m, '缺少 POWERSHELL_UTF8_INIT');
  const init = m[1];
  assert.strictEqual((init.match(/catch\{\}/g) || []).length, 2, '两句都必须有 catch{} 兜底');
  assert.ok(init.indexOf('[Console]::OutputEncoding') >= 0, '仍应设置输出编码');
  assert.ok(init.indexOf('$OutputEncoding') >= 0, '仍应设置 $OutputEncoding');
  assert.ok(init.indexOf('InputEncoding') < 0, '不要碰 InputEncoding（ConPTY 下更易失败）');
  assert.ok(/fn powershell_init_never_kills_shell_on_console_handle_errors/.test(localTermRs),
    '缺少对应 Rust 单测');
});

test('terminal.js：本地终端记录输出字节 / 打开时刻 / 兜底标记', function () {
  assert.ok(/async function openLocal\(shell, opts\)/.test(terminalJs), 'openLocal 未接收 opts');
  assert.ok(/entry\.bytes = 0;/.test(terminalJs), '未初始化 entry.bytes');
  assert.ok(/entry\.openedAt = Date\.now\(\);/.test(terminalJs), '未记录 entry.openedAt');
  assert.ok(/entry\.fallbackTried = !!\(opts && opts\.noFallback\);/.test(terminalJs),
    '未按 noFallback 初始化兜底标记');
  assert.ok(/entry\.bytes = \(entry\.bytes \|\| 0\) \+ bytes\.length;/.test(terminalJs),
    'data 事件未累计输出字节');
});

test('terminal.js：零输出快速退出 → 自动换另一个白名单 shell 且只兜底一次', function () {
  assert.ok(/var quick = entry\.openedAt && \(Date\.now\(\) - entry\.openedAt\) < 3000;/.test(terminalJs),
    '缺少 3s 快速退出判定');
  assert.ok(/var silent = !\(entry\.bytes > 0\);/.test(terminalJs), '缺少零输出判定');
  assert.ok(/!entry\.fallbackTried && quick && silent/.test(terminalJs), '兜底条件不完整');
  assert.ok(/entry\.fallbackTried = true;/.test(terminalJs), '兜底前未置标记（可能无限重开）');
  assert.ok(/openLocal\(alternateShell, \{ noFallback: true \}\)/.test(terminalJs),
    '未用 noFallback 重开另一个 shell');
  assert.ok(/closeEntry\(entry\)\.then\(/.test(terminalJs), '重开前未关闭失败的终端');
  const vm = require('node:vm');
  const labels = terminalJs.match(/var linuxHost=[^\n]+;\s+var SHELL_TITLE = [^\n]+;/)[0];
  const fallback = terminalJs.match(/var shellName = [^\n]+;\s+var alternateShell = [^\n]+;\s+var otherName = [^\n]+;/)[0];
  for(const [platform,primary,backup] of [['Win32','PowerShell','cmd'],['Linux x86_64','Bash','sh']]){
    for(const [shell,current,next,expected] of [['powershell',primary,backup,'cmd'],['cmd',backup,primary,'powershell']]){
      const c={navigator:{platform},entry:{shell}};
      vm.runInNewContext(labels+'\n'+fallback,c);
      assert.equal(c.shellName,current);assert.equal(c.otherName,next);
      assert.equal(c.alternateShell,expected);
    }
  }
  assert.ok(/可在终端菜单改用/.test(terminalJs), '退出提示缺少切换建议');
});

test('terminal.js：远程终端不会被本地兜底逻辑重开', function () {
  assert.ok(/kind === 'local' && entry\.kind === 'local'/.test(terminalJs),
    '兜底必须同时限定事件来源与终端类型');
});

console.log('\nPASS=' + passed + ' FAIL=' + failed);
process.exit(failed ? 1 : 0);
