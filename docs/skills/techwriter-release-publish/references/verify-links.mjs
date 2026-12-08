// verify-links.mjs —— 发布后校验双平台 6 条直链（本机实测：6/6 HTTP 200 且 Content-Length 逐字节一致）
// 用法：node verify-links.mjs <version> <owner/repo> <giteeOwner/repo> <distDir>
// 例：node verify-links.mjs 1.32.0 xydd945/TechWrite wymvelyaten/tech-writer dist
import fs from 'fs';
import path from 'path';

const [ver, ghRepo, giteeRepo, distDir] = process.argv.slice(2);
if (!ver || !ghRepo || !giteeRepo) {
  console.error('usage: node verify-links.mjs <version> <ghOwner/repo> <giteeOwner/repo> [distDir]');
  process.exit(2);
}
const dir = distDir || 'dist';
const files = [`TechWriter_${ver}_x64-setup.exe`, `TechWriter_${ver}_x64-portable.zip`, `SHA256SUMS-${ver}.txt`];
const expect = {};
for (const f of files) expect[f] = fs.statSync(path.join(dir, f)).size;

const bases = [
  ['github', `https://github.com/${ghRepo}/releases/download/v${ver}/`],
  ['gitee', `https://gitee.com/${giteeRepo}/releases/download/v${ver}/`],
];

let all = true;
for (const [label, base] of bases) {
  for (const f of files) {
    try {
      const r = await fetch(base + f, { method: 'HEAD', redirect: 'follow' });
      const len = r.headers.get('content-length');
      const ok = r.status === 200 && String(len) === String(expect[f]);
      all = all && ok;
      console.log(`${label} ${f} http=${r.status} len=${len} expect=${expect[f]} => ${ok ? 'OK' : 'MISMATCH'}`);
    } catch (e) {
      all = false;
      console.log(`${label} ${f} ERROR ${e.message}`);
    }
  }
}
console.log('ALL_OK=' + all);
process.exit(all ? 0 : 1);
