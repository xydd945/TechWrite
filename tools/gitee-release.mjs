#!/usr/bin/env node
/*
 * gitee-release.mjs — Gitee Releases API 辅助脚本（DigWriter 发布脚本调用）
 *
 * 令牌来源：环境变量 GITEE_TOKEN，或环境变量 GITEE_TOKEN_FILE / 参数 --tokenfile <path>
 * （文件内容为一行 32 位 hex 令牌；令牌只保存在内存里，不打印、不写盘、不进日志）。
 *
 * 用法：
 *   node tools/gitee-release.mjs create  <owner/repo> <tag> <notesFile> <name> [--tokenfile f]
 *   node tools/gitee-release.mjs upload  <owner/repo> <releaseId> <file...> [--tokenfile f]
 *   node tools/gitee-release.mjs list    <owner/repo> <releaseId> [--tokenfile f]
 *   node tools/gitee-release.mjs body    <owner/repo> <releaseId> <notesFile> <name> <tag> [--tokenfile f]
 *   node tools/gitee-release.mjs prune   <owner/repo> <keepTag> [--tokenfile f]
 * 所有成功输出均为单行 JSON（stdout），错误输出到 stderr 并以非 0 退出。
 */
import fs from 'fs';
import path from 'path';
import {createHash} from 'node:crypto';

const API = 'https://gitee.com/api/v5/repos';

function fail(msg) {
  // Never include an authentication parameter reflected in a service error.
  console.error(String(msg).replace(/(access_token[\\\s"'=:]+)[a-z0-9_-]+/gi, '$1***')
    .replace(/\b[0-9a-f]{32}\b/gi, '[redacted]'));
  process.exit(1);
}

function parseArgs(argv) {
  const args = [];
  let tokenFile = process.env.GITEE_TOKEN_FILE || '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tokenfile') {
      tokenFile = argv[++i] || '';
    } else if (a.startsWith('--tokenfile=')) {
      tokenFile = a.slice('--tokenfile='.length);
    } else {
      args.push(a);
    }
  }
  return { args, tokenFile };
}

function getToken(tokenFile) {
  let token = (process.env.GITEE_TOKEN || '').trim();
  if (!token && tokenFile) {
    const lines = fs.readFileSync(tokenFile, 'utf8').split(/\r?\n/).map((s) => s.trim());
    token = lines.find((s) => /^[0-9a-fA-F]{32}$/.test(s)) || '';
  }
  token = token.trim();
  if (!token) fail('missing GITEE_TOKEN (set env) or --tokenfile');
  return token;
}

async function api(method, url, token, { json, form, rawBody, headers, quotaReceipt } = {}) {
  const h = Object.assign({ 'User-Agent': 'DigWriter-Release/2026' }, headers || {});
  let body;
  if (json !== undefined) {
    h['Content-Type'] = 'application/json;charset=UTF-8';
    body = JSON.stringify(json);
  } else if (form !== undefined) {
    body = form;
  } else if (rawBody !== undefined) {
    body = rawBody;
  }
  const sep = url.includes('?') ? '&' : '?';
  const u = url + sep + 'access_token=' + encodeURIComponent(token);
  let res;
  try {
    res = await fetch(u, { method, headers: h, body, redirect: 'error', signal: AbortSignal.timeout(240_000) });
  } catch (e) {
    fail(`${method} ${redact(url)} network error: ${e && e.message ? e.message : e}`);
  }
  const text = await res.text();
  if (!res.ok) {
    // A quota response is actionable only after the checksum was accepted.
    // Authentication, transport and other validation failures remain fatal.
    if (quotaReceipt && res.status === 400) {
      const reason = parseJson(text, 'upload').message;
      if (typeof reason === 'string' && reason.includes('超出仓库附件配额')) return { quota: true };
    }
    fail(`${method} ${redact(url)} http=${res.status} body=${text.slice(0, 800)}`);
  }
  return { status: res.status, text };
}

function redact(u) {
  return String(u).replace(/(access_token=)[^&]+/, '$1***');
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch (e) {
    fail(`${label}: invalid JSON: ${text.slice(0, 500)}`);
  }
}

function notesBody(name, tag, notes) {
  const body = fs.readFileSync(notes, 'utf8').trim();
  const head = `# ` + name + `\n\n` + (body.startsWith('# ') ? body : `**${tag}**\n\n` + body);
  return body.startsWith('# ') ? body : head;
}

async function create(repo, tag, notes, name, token) {
  const body = notesBody(name, tag, notes);
  const { status, text } = await api('POST', `${API}/${repo}/releases`, token, {
    json: { access_token: token, tag_name: tag, name, body, prerelease: false, target_commitish: 'main' },
  });
  const j = parseJson(text, 'create');
  console.log(JSON.stringify({ op: 'create', http: status, id: j.id, tag_name: j.tag_name, name: j.name, created_at: j.created_at, html_url: j.html_url }));
}

async function upload(repo, releaseId, files, token, allowLimited) {
  const uploaded = [];
  for (const file of files) {
    const abs = path.resolve(file);
    const buf = fs.readFileSync(abs);
    const form = new FormData();
    form.append('access_token', token);
    form.append('file', new Blob([buf]), path.basename(abs));
    const quotaReceipt = allowLimited && uploaded.length === 1 &&
      /^SHA256SUMS-v\d+\.\d+\.\d+\.txt$/.test(path.basename(files[0]));
    const { status, text, quota } = await api('POST', `${API}/${repo}/releases/${releaseId}/attach_files`, token, { form, quotaReceipt });
    if (quota) {
      console.log(JSON.stringify({ op: 'upload', uploaded, limitedByQuota: true }));
      return;
    }
    const j = parseJson(text, 'upload ' + path.basename(abs));
    const att = Array.isArray(j) ? j[0] : j;
    uploaded.push({ status, id: att.id, name: att.name, size: att.size, browser_download_url: att.browser_download_url });
  }
  console.log(JSON.stringify({ op: 'upload', uploaded }));
}

async function list(repo, releaseId, token) {
  const { status, text } = await api('GET', `${API}/${repo}/releases/${releaseId}`, token);
  const j = parseJson(text, 'list');
  const att = await api('GET', `${API}/${repo}/releases/${releaseId}/attach_files?per_page=100`, token);
  const assets = parseJson(att.text, 'list-attach').map((a) => ({ id: a.id, name: a.name, size: a.size, browser_download_url: a.browser_download_url }));
  const bodySha256 = createHash('sha256').update(String(j.body||'').replaceAll('\r\n','\n').trim()).digest('hex');
  console.log(JSON.stringify({ op: 'list', bodySha256, http: status, id: j.id, tag_name: j.tag_name, name: j.name, created_at: j.created_at, target_commitish: j.target_commitish, html_url: j.html_url, assets }));
}

async function body(repo, releaseId, notes, name, tag, token) {
  const text = fs.readFileSync(notes, 'utf8').trim();
  const { status, text: resp } = await api('PATCH', `${API}/${repo}/releases/${releaseId}`, token, {
    json: { access_token: token, tag_name: tag, name, body: text, prerelease: false },
  });
  const j = parseJson(resp, 'body');
  console.log(JSON.stringify({ op: 'body', http: status, id: j.id, tag_name: j.tag_name, name: j.name }));
}

async function prune(repo, keepTag, token) {
  const { text } = await api('GET', `${API}/${repo}/releases?per_page=100`, token);
  const list = parseJson(text, 'prune-list');
  const removed = [];
  for (const r of list) {
    if (r.tag_name === keepTag) continue;
    const { status, text: resp } = await api('DELETE', `${API}/${repo}/releases/${r.id}`, token);
    removed.push({ id: r.id, tag_name: r.tag_name, http: status, body: String(resp).slice(0, 120) });
  }
  console.log(JSON.stringify({ op: 'prune', keep: keepTag, removed }));
}

const { args, tokenFile } = parseArgs(process.argv.slice(2));
const [cmd, ...rest] = args;
if (!cmd) {
  fail('usage: gitee-release.mjs <create|upload|list|body|prune> ... [--tokenfile <path>]');
}
const token = getToken(tokenFile);

switch (cmd) {
  case 'create': {
    const [repo, tag, notes, name] = rest;
    if (!repo || !tag || !notes || !name) fail('create needs <owner/repo> <tag> <notesFile> <name>');
    await create(repo, tag, notes, name, token);
    break;
  }
  case 'upload': {
    const [repo, releaseId, ...files] = rest;
    const allowLimited = files[0] === '--allow-checksum-mirror';
    if (allowLimited) files.shift();
    if (!repo || !releaseId || !files.length) fail('upload needs <owner/repo> <releaseId> <file...>');
    await upload(repo, releaseId, files, token, allowLimited);
    break;
  }
  case 'list': {
    const [repo, releaseId] = rest;
    if (!repo || !releaseId) fail('list needs <owner/repo> <releaseId>');
    await list(repo, releaseId, token);
    break;
  }
  case 'body': {
    const [repo, releaseId, notes, name, tag] = rest;
    if (!repo || !releaseId || !notes || !name || !tag) fail('body needs <owner/repo> <releaseId> <notesFile> <name> <tag>');
    await body(repo, releaseId, notes, name, tag, token);
    break;
  }
  case 'prune': {
    const [repo, keepTag] = rest;
    if (!repo || !keepTag) fail('prune needs <owner/repo> <keepTag>');
    await prune(repo, keepTag, token);
    break;
  }
  default:
    fail('unknown command: ' + cmd);
}
