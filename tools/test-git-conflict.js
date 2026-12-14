'use strict';
/* Git 冲突解决功能测试（2026-12-14）
 *
 * 覆盖：
 *   1. 静态接线：git.rs 命令 / main.rs 注册 / api.js 方法 / index.html 容器 / git.css 样式 / git.js 动作
 *   2. 纯函数：冲突种类文案、union 文本拼接
 *   3. 真实仓库端到端：UU 冲突 → ours / theirs / union / delete 策略 → merge --continue / --abort
 *      以及 deleted-by-us、二进制冲突两侧取值的边界行为
 *
 * 说明：Tauri 命令本身需要 GUI 宿主，这里用等价 git 命令验证流程语义
 * （git_conflict_state / resolve / continue / abort 的实现与之一一对应）。
 * 临时仓库统一 core.autocrlf=false，避免换行转换干扰内容断言。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const results = [];

function check(name, fn) {
  try {
    fn();
    results.push(['PASS', name]);
  } catch (err) {
    results.push(['FAIL', name + ' :: ' + ((err && err.message) || err)]);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/* ---------- 1. 静态接线 ---------- */
check('git.rs 定义 4 个冲突命令', () => {
  const src = read('src-tauri/src/git.rs');
  [
    'pub async fn git_conflict_state',
    'pub async fn git_conflict_resolve',
    'pub async fn git_conflict_continue',
    'pub async fn git_conflict_abort'
  ].forEach((needle) => assert.ok(src.includes(needle), '缺少 ' + needle));
});

check('main.rs 注册 4 个冲突命令', () => {
  const src = read('src-tauri/src/main.rs');
  [
    'git::git_conflict_state',
    'git::git_conflict_resolve',
    'git::git_conflict_continue',
    'git::git_conflict_abort'
  ].forEach((needle) => assert.ok(src.includes(needle), '缺少 ' + needle));
});

check('api.js 暴露 4 个冲突方法', () => {
  const src = read('ui/js/api.js');
  [
    'gitConflictState:',
    'gitConflictResolve:',
    'gitConflictContinue:',
    'gitConflictAbort:'
  ].forEach((needle) => assert.ok(src.includes(needle), '缺少 ' + needle));
  assert.ok(/gitConflictResolve:\s*function\s*\(path,\s*strategy\)/.test(src), 'gitConflictResolve 参数应为 (path, strategy)');
});

check('index.html 有冲突容器', () => {
  assert.ok(read('ui/index.html').includes('id="git-conflict"'), '缺少 #git-conflict');
});

check('git.css 有冲突样式', () => {
  const css = read('ui/css/git.css');
  ['.git-conflict {', '.git-conflict-head', '.git-conflict-side pre', '.git-conflict-actions', '.git-conflict.hidden']
    .forEach((needle) => assert.ok(css.includes(needle), '缺少 ' + needle));
});

check('git.js 渲染与动作齐全', () => {
  const src = read('ui/js/git.js');
  ['function renderConflict', 'async function resolveConflict', 'async function continueConflict', 'async function abortConflict']
    .forEach((needle) => assert.ok(src.includes(needle), '缺少 ' + needle));
  ['data-act="ours"', 'data-act="theirs"', 'data-act="union"', 'data-act="delete"']
    .forEach((needle) => assert.ok(src.includes(needle), '缺少按钮 ' + needle));
  assert.ok(src.includes('api.gitConflictResolve(file.path, strategy)'), '解决动作应走 gitConflictResolve');
  assert.ok(/state\.conflict\s*=\s*results\[4\]/.test(src), 'refresh 应读取冲突状态');
});

/* ---------- 2. 纯函数（从源码抽取，保证测试跟实现同步） ---------- */
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '未找到函数 ' + name);
  let depth = 0;
  const open = src.indexOf('{', start);
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('函数体不完整：' + name);
}

function buildInternals() {
  const src = read('ui/js/git.js');
  const from = src.indexOf('var CONFLICT_LABEL');
  const to = src.indexOf('function conflictKindLabel');
  assert.ok(from >= 0 && to > from, '未找到冲突常量块');
  const constBlock = src.slice(from, to);
  const body =
    constBlock + '\n' +
    extractFunction(src, 'conflictKindLabel') + '\n' +
    extractFunction(src, 'unionMerge') + '\n' +
    'return { conflictKindLabel: conflictKindLabel, unionMerge: unionMerge };';
  return new Function(body)();
}

check('冲突种类文案', () => {
  const { conflictKindLabel } = buildInternals();
  const expect = {
    'both-modified': '双方都修改',
    'both-added': '双方都新增',
    'both-deleted': '双方都删除',
    'deleted-by-us': '我们删除 · 他们修改',
    'deleted-by-them': '他们删除 · 我们修改',
    'added-by-us': '我们新增 · 他们也新增',
    'added-by-them': '他们新增 · 我们也新增'
  };
  Object.keys(expect).forEach((kind) => {
    assert.strictEqual(conflictKindLabel(kind), expect[kind], kind);
  });
  assert.strictEqual(conflictKindLabel('nonsense'), '未知冲突');
});

check('union 拼接', () => {
  const { unionMerge } = buildInternals();
  assert.strictEqual(unionMerge('a\n', 'b\n'), 'a\nb\n');
  assert.strictEqual(unionMerge('a', 'b'), 'a\nb');
  assert.strictEqual(unionMerge('', 'b'), 'b');
  assert.strictEqual(unionMerge('a', ''), 'a');
  assert.strictEqual(unionMerge(null, 'x'), 'x');
  assert.strictEqual(unionMerge(undefined, undefined), '');
});

/* ---------- 3. 真实仓库端到端 ---------- */
function git(dir, args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function gitRaw(dir, args) {
  return execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
}

function gitFails(dir, args) {
  try {
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return null;
  } catch (err) {
    return String((err && (err.stderr || err.stdout || err.message)) || '');
  }
}

function porcelain(dir) {
  return git(dir, ['status', '--porcelain']).replace(/\r/g, '').trim();
}

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-git-conflict-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'TechWriter Test']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'base\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'base']);
  return dir;
}

function commitFeat(dir, content, file) {
  const name = file || 'file.txt';
  git(dir, ['checkout', '-b', 'feat']);
  fs.writeFileSync(path.join(dir, name), content);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'feat']);
}

function commitMain(dir, content, file) {
  const name = file || 'file.txt';
  git(dir, ['checkout', 'main']);
  fs.writeFileSync(path.join(dir, name), content);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'ours']);
}

function mergeConflict(dir) {
  const err = gitFails(dir, ['merge', '--no-ff', 'feat']);
  assert.ok(err !== null, '期望 merge 产生冲突');
  return err;
}

function withRepo(fn) {
  const dir = makeRepo();
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function continueMerge(dir) {
  git(dir, ['-c', 'core.editor=true', 'merge', '--continue']);
}

check('UU 冲突：状态码与三方内容', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  commitMain(dir, 'ours\n');
  mergeConflict(dir);
  assert.strictEqual(porcelain(dir), 'UU file.txt');
  assert.strictEqual(git(dir, ['show', ':2:file.txt']), 'ours\n');
  assert.strictEqual(git(dir, ['show', ':3:file.txt']), 'theirs\n');
  assert.strictEqual(git(dir, ['show', ':1:file.txt']), 'base\n');
  assert.ok(git(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).trim().length >= 7, 'MERGE_HEAD 应可解析');
}));

check('ours 策略：写回 :2: 后 add 消除冲突并完成合并', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  commitMain(dir, 'ours\n');
  mergeConflict(dir);
  fs.writeFileSync(path.join(dir, 'file.txt'), git(dir, ['show', ':2:file.txt']));
  git(dir, ['add', '-A']);
  assert.strictEqual(porcelain(dir), '', '解决后不应再有冲突条目');
  continueMerge(dir);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'file.txt'), 'utf8'), 'ours\n');
  assert.strictEqual(fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD')), false, '合并应已结束');
}));

check('theirs 策略：写回 :3:', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  commitMain(dir, 'ours\n');
  mergeConflict(dir);
  fs.writeFileSync(path.join(dir, 'file.txt'), git(dir, ['show', ':3:file.txt']));
  git(dir, ['add', '-A']);
  continueMerge(dir);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'file.txt'), 'utf8'), 'theirs\n');
}));

check('union 策略：两段内容都保留', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  commitMain(dir, 'ours\n');
  mergeConflict(dir);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'ours\ntheirs\n');
  git(dir, ['add', '-A']);
  continueMerge(dir);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'file.txt'), 'utf8'), 'ours\ntheirs\n');
}));

check('delete 策略：git rm -f 消除冲突', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  commitMain(dir, 'ours\n');
  mergeConflict(dir);
  git(dir, ['rm', '-f', '--quiet', '--ignore-unmatch', '--', 'file.txt']);
  // 合并中删除已暂存：状态是 "D  file.txt"，不再是 UU（前端只统计冲突条目）
  assert.strictEqual(porcelain(dir), 'D  file.txt');
  assert.ok(!porcelain(dir).includes('UU'));
  continueMerge(dir);
  assert.strictEqual(fs.existsSync(path.join(dir, 'file.txt')), false, '文件应被删除');
}));

check('abort：回到合并前状态', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  commitMain(dir, 'ours\n');
  const head = git(dir, ['rev-parse', 'HEAD']).trim();
  mergeConflict(dir);
  git(dir, ['merge', '--abort']);
  assert.strictEqual(porcelain(dir), '');
  assert.strictEqual(git(dir, ['rev-parse', 'HEAD']).trim(), head);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'file.txt'), 'utf8'), 'ours\n');
}));

check('deleted-by-us：:2: 不存在，只能 git rm 或写 theirs', () => withRepo((dir) => {
  commitFeat(dir, 'theirs\n');
  git(dir, ['checkout', 'main']);
  git(dir, ['rm', '--quiet', '--', 'file.txt']);
  git(dir, ['commit', '-m', 'ours deletes']);
  mergeConflict(dir);
  assert.strictEqual(porcelain(dir), 'DU file.txt');
  assert.ok(gitFails(dir, ['show', ':2:file.txt']) !== null, ':2: 应取不到内容');
  assert.strictEqual(git(dir, ['show', ':3:file.txt']), 'theirs\n');
  git(dir, ['rm', '-f', '--quiet', '--ignore-unmatch', '--', 'file.txt']);
  assert.strictEqual(porcelain(dir), '');
  continueMerge(dir);
  assert.strictEqual(fs.existsSync(path.join(dir, 'file.txt')), false);
}));

check('二进制冲突：:2: 含 NUL，前端应判 binary', () => withRepo((dir) => {
  fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from([0, 1, 2]));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'base bin']);
  commitFeat(dir, Buffer.from([0, 9, 9]), 'blob.bin');
  commitMain(dir, Buffer.from([0, 5, 5]), 'blob.bin');
  mergeConflict(dir);
  assert.strictEqual(porcelain(dir), 'UU blob.bin');
  const ours = gitRaw(dir, ['show', ':2:blob.bin']);
  const theirs = gitRaw(dir, ['show', ':3:blob.bin']);
  assert.ok(ours.includes(0), ':2: 应包含 NUL 字节');
  assert.ok(theirs.includes(0), ':3: 应包含 NUL 字节');
  fs.writeFileSync(path.join(dir, 'blob.bin'), ours);
  git(dir, ['add', '-A']);
  continueMerge(dir);
  assert.deepStrictEqual(Array.from(fs.readFileSync(path.join(dir, 'blob.bin'))), [0, 5, 5]);
}));

/* ---------- 输出 ---------- */
let failed = 0;
results.forEach(([status, name]) => {
  if (status === 'FAIL') failed++;
  console.log('[' + status + '] ' + name);
});
console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
