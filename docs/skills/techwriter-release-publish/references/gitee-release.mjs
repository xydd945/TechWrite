// gitee-release.mjs —— Gitee Release 创建 / 附件上传 / 配额轮转 / 正文回填（本机实测 201/204/200）
//
// 为什么用它：本机 PS5.1 `Invoke-RestMethod` 报「基础连接已经关闭」，
// `curl.exe` 报 `schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS`；
// Node 24 自带 fetch/FormData/Blob，实测可用。
//
// 令牌来源（按顺序）：$env:GITEE_TOKEN → --tokenfile <path>（文件里一行 32 位 hex）
// 令牌只在本进程内存，脚本不打印、不落盘。
//
// 用法：
//   node gitee-release.mjs create   <owner/repo> <tag> <notesFile> <name>
//   node gitee-release.mjs upload   <owner/repo> <releaseId> <file...>
//   node gitee-release.mjs list     <owner/repo> <releaseId>
//   node gitee-release.mjs rotate   <owner/repo> <releaseId> <file...>   # 配额不足时：先列尾页附件、只删最老的同名 portable，再上传
//   node gitee-release.mjs body     <owner/repo> <releaseId> <notesFile> <name> [tag]   # PATCH 必须带 tag_name
import fs from 'fs';

const api = 'https://gitee.com/api/v5/repos';
const token = (() => {
  if (process.env.GITEE_TOKEN) return process.env.GITEE_TOKEN.trim();
  const i = process.argv.indexOf('--tokenfile');
  if (i > 0 && process.argv[i + 1]) {
    const m = fs.readFileSync(process.argv[i + 1], 'utf8').match(/^([0-9a-f]{32})\s*$/m);
    if (m) return m[1];
  }
  return null;
})();
if (!token) {
  console.error('no token: set GITEE_TOKEN or pass --tokenfile <path>');
  process.exit(2);
}
const mask = (s) => String(s).split(token).join('***');

const j = async (url, init = {}) => {
  const r = await fetch(url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
};

const [cmd, repo, arg1, ...rest] = process.argv.slice(2);
const base = `${api}/${repo}`;
const q = `access_token=${token}`;

if (cmd === 'create') {
  const [tag, notesFile, name] = [arg1, ...rest];
  const body = fs.readFileSync(notesFile, 'utf8');
  const r = await j(`${base}/releases`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ access_token: token, tag_name: tag, name, body, target_commitish: 'main', prerelease: false }),
  });
  console.log(`create http=${r.status} id=${r.json && r.json.id}`);
  if (!r.json || !r.json.id) console.log(mask(r.text).slice(0, 400));
  else console.log(JSON.stringify({ id: r.json.id, tag: r.json.tag_name }));
  process.exit(r.status === 201 ? 0 : 1);
}

if (cmd === 'upload') {
  const [releaseId, ...files] = [arg1, ...rest];
  let fail = 0;
  for (const f of files) {
    const buf = fs.readFileSync(f);
    const fd = new FormData();
    fd.append('access_token', token);
    fd.append('file', new Blob([buf]), f.split(/[\\/]/).pop());
    const r = await j(`${base}/releases/${releaseId}/attach_files`, { method: 'POST', body: fd });
    const ok = r.status === 201;
    if (!ok) fail = 1;
    console.log(`upload ${f} http=${r.status} size=${buf.length}${ok ? '' : ' body=' + mask(r.text).slice(0, 200)}`);
  }
  process.exit(fail);
}

if (cmd === 'list') {
  const r = await j(`${base}/releases/${arg1}/attach_files?${q}&per_page=100`);
  const arr = Array.isArray(r.json) ? r.json : [];
  let total = 0;
  for (const a of arr) { total += a.size || 0; console.log(`id=${a.id} ${a.name} size=${a.size}`); }
  console.log(`total=${total} (${(total / 1048576).toFixed(1)} MiB)`);
  process.exit(0);
}

if (cmd === 'rotate') {
  // 配额满（400 且 message 含「附件配额」）时的最小动作：删最老版本的便携包，安装版与 SHA256SUMS 保留
  const [releaseId, ...files] = [arg1, ...rest];
  const releases = (await j(`${base}/releases?${q}&per_page=100&page=1`)).json || [];
  const olds = [];
  for (const rel of releases) {
    const atts = (await j(`${base}/releases/${rel.id}/attach_files?${q}&per_page=100`)).json || [];
    for (const a of atts) if (/portable\.zip$/i.test(a.name)) olds.push({ rel: rel.tag_name, relId: rel.id, attId: a.id, name: a.name, size: a.size });
  }
  olds.sort((x, y) => (x.rel < y.rel ? -1 : 1)); // tag 字典序≈版本序
  const need = files.reduce((s, f) => s + fs.statSync(f).size, 0);
  let freed = 0;
  for (const o of olds) {
    if (freed >= need) break;
    const d = await j(`${base}/releases/${o.relId}/attach_files/${o.attId}?${q}`, { method: 'DELETE' });
    console.log(`delete ${o.rel} ${o.name} http=${d.status} freed=${o.size}`);
    if (d.status === 204) freed += o.size || 0;
  }
  console.log(`freed=${freed} need=${need}`);
  process.exit(freed >= need ? 0 : 1);
}

if (cmd === 'body') {
  const releaseId = arg1;
  const [notesFile, name] = rest;
  const body = fs.readFileSync(notesFile, 'utf8');
  // Gitee 的 PATCH /releases/:id 必须带 tag_name，缺了直接 400 {"messages":["tag_name is missing"]}。
  // 第 5 个参数可显式给 tag；不给就先读现有 release 把自己的 tag 拿回来。
  let tag = rest[2];
  if (!tag) {
    const cur = await j(`${base}/releases/${releaseId}?${q}`);
    tag = cur.json && cur.json.tag_name;
  }
  if (!tag) {
    console.error('no tag_name: pass it as the 5th argument');
    process.exit(2);
  }
  const r = await j(`${base}/releases/${releaseId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ access_token: token, tag_name: tag, name, body }),
  });
  console.log(`patch http=${r.status} id=${r.json && r.json.id} bodyLen=${r.json && r.json.body ? r.json.body.length : 0}`);
  process.exit(r.status === 200 ? 0 : 1);
}

console.error('usage: node gitee-release.mjs <create|upload|list|rotate|body> ...');
process.exit(2);
