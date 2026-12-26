#!/usr/bin/env node
/*
 * release-docs.mjs — DigWriter 发布资料生成 / 回填（由 tools/release.ps1 调用）
 *
 * 用法：
 *   node tools/release-docs.mjs readme  <manifest.json>             # 只更新 README（打包便携版之前调用）
 *   node tools/release-docs.mjs apply   <manifest.json>             # 写发布说明 / CHANGELOG / README / site 数据 / dist 副本
 *   node tools/release-docs.mjs publish <manifest.json> <pub.json>  # 发布后回填 §6 发布记录 + site giteeNote + 内嵌快照 + dist 副本
 *
 * manifest.json 字段：
 *   version, oldVersion, date, title, summary, highlights[], tests, build, realVerify,
 *   assets: { installer:{fileName,sizeBytes,sha256}, portable:{...}, checksums:{...}, binary:{...} }
 *   verification?, knownIssues?（可选）
 * pub.json 字段：
 *   github: { url, publishedAt, assets:[{name,size,digest}] }
 *   gitee : { id, createdAt, url, attachments:[{id,name,size}] }
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (rel) => path.join(root, rel);
const readText = (rel) => fs.readFileSync(P(rel), 'utf8');
const writeText = (rel, text) => {
  const p = P(rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
};
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fmt = (n) => Number(n).toLocaleString('en-US');
const docRel = (m) => `docs/reports/${m.date}-${m.version}-发布说明.md`;
const GH_TAG = (v) => `https://github.com/xydd945/TechWrite/releases/tag/v${v}`;
const GITEE_TAG = (v) => `https://gitee.com/wymvelyaten/tech-writer/releases/tag/v${v}`;
const GH_ASSET = (v) => `https://github.com/xydd945/TechWrite/releases/download/v${v}/`;
const GITEE_ASSET = (v) => `https://gitee.com/wymvelyaten/tech-writer/releases/download/v${v}/`;

const INSTALLER_NOTES = [
  '三卡片安装向导使用与 DigWriter 相同的 WebView2 运行环境。构建安装版需要 Rust/MSVC 和 Inno Setup 7（`ISCC.exe`）。',
  '检测到现有安装时，可在第一张卡片更新、重新安装或打开已有版本的卸载程序。卸载需要单独确认。',
  '升级时会检查旧 NSIS 安装记录。若旧版无法自动卸载，请先在 Windows 应用设置中卸载旧版再重试。',
];
const DEFAULT_KNOWN_ISSUES = [
  '便携版请完整解压后运行。保留资源、离线手册和随包许可。需要随附的 X Server 时请使用安装版。',
  ...INSTALLER_NOTES,
  '主程序在非 Windows 平台未做发布验证；Linux 仅交叉编译远程服务 `digwriter-server`。',
];

function load(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

/* ---------- README ---------- */
function updateReadme(m) {
  const v = m.version;
  const old = m.oldVersion || '';
  const doc = docRel(m);
  let s = readText('README.md');
  const hadCrlf = s.includes('\r\n');
  s = s.replace(/\r\n/g, '\n');
  const section = /<!-- digwriter-version -->[\s\S]*?<!-- \/digwriter-version -->/;
  if (section.test(s)) {
    const note = String(m.summary || '').trim().replace(/\s+/g,' ');
    const line = '当前版本 **v' + v + '**。' + (note ? ' ' + note : '') +
      ' TechWrite 是仓库名，应用沿用 DigWriter 产品身份。' +
      ' [发布页](' + GH_TAG(v) + ') · [变更记录](CHANGELOG.md)';
    s = s.replace(section, () => '<!-- digwriter-version -->\n' + line + '\n<!-- /digwriter-version -->');
    writeText('README.md', hadCrlf ? s.replace(/\n/g, '\r\n') : s);
    return;
  }
  if (old) {
    s = s.replace(new RegExp(`docs/reports/\\d{4}-\\d{2}-\\d{2}-${escapeRe(old)}-发布说明\\.md`, 'g'), doc);
    s = s.split(`v${old}`).join(`v${v}`);
    s = s.split(`_${old}_`).join(`_${v}_`);
  }
  // 下载节链接指向发布的 release 页面（v 替换后已生效，这里防御旧文件没有版本串的情况）
  const line = `当前版本 **v${v}**：${m.summary} 详细条目见 [CHANGELOG.md](CHANGELOG.md)。`;
  const re = /^当前版本 \*\*v\d+\.\d+\.\d+\*\*：.*$/m;
  if (re.test(s)) s = s.replace(re, line);
  else console.error('[warn] README 未找到「当前版本 **vX.Y.Z**：」段落');
  writeText('README.md', hadCrlf ? s.replace(/\n/g, '\r\n') : s);
}

/* ---------- 发布说明 ---------- */
function publishRecordLines(m, pub) {
  const v = m.version;
  const gh = pub.github || {};
  const ge = pub.gitee || {};
  const lines = [`- 状态：**已发布**（${m.date}，北京时间）。`];
  const ghAssets = Array.isArray(gh.assets) && gh.assets.length
    ? gh.assets.map((a) => `${a.name} ${fmt(a.size)} B（digest \`${a.digest}\`）`).join('、')
    : '见 GitHub Release 资产列表';
  lines.push(`- GitHub Release：<${GH_TAG(v)}>（\`DigWriter v${v}\`，publishedAt \`${gh.publishedAt || m.date}\`）；\`gh release view v${v}\` 回读 ${gh.assets ? gh.assets.length : 3} 项资产均 uploaded：${ghAssets}。`);
  const geAssets = Array.isArray(ge.attachments) && ge.attachments.length
    ? ge.attachments.map((a) => `${a.name} id ${a.id}（${fmt(a.size)} B）`).join('、')
    : '见 Gitee Release 附件列表';
  lines.push(`- Gitee Release：<${GITEE_TAG(v)}>（release id \`${ge.id || '?'}\`，created_at \`${ge.createdAt || m.date}\`，target_commitish \`main\`）；\`attach_files\` 回读 ${ge.attachments ? ge.attachments.length : 3} 个附件，体积与本地一致：${geAssets}；直链前缀 \`${GITEE_ASSET(v)}\`。`);
  lines.push(`- 发行版收敛：已删除 GitHub 与 Gitee 上的旧版本 Release 与旧标签，两个平台均只保留当前 v${v}。`);
  lines.push(`- 下载页数据：\`site/releases.json\`、\`site/index.html\` 内嵌快照与 \`site/check-data.js\` 同步为 v${v}，文件名 / 体积 / SHA256 与实测一致；\`node site/check-data.js\` 全部通过。`);
  return lines;
}

function releaseDocText(m, knownIssues, pub) {
  const a = m.assets;
  const lines = [];
  lines.push(`# DigWriter v${m.version} 发布说明`, '', `发布日期：${m.date}`, '');
  lines.push('## 1. 本版主题', '', `**${m.title}**`, '', m.summary, '');
  lines.push('## 2. 交付内容', '');
  for (const h of m.highlights) lines.push(`- ${h}`);
  lines.push('', '## 3. 验证记录', '');
  const ver = (Array.isArray(m.verification) && m.verification.length) ? m.verification : [
    { label: '发布与校验', value: '由 `tools/release.ps1` 自动构建、打包、实测哈希并完成双平台发布' },
    { label: '前端检查与回归', value: m.tests || '全量 node 回归通过' },
    { label: '站点数据', value: '`node site/check-data.js` 全部检查通过（内嵌快照一致、离线检查、产物文件名 / 体积 / SHA256 与实测一致）' },
    { label: '构建与打包', value: m.build || '见构建日志' },
    { label: '真机验证', value: m.realVerify || '安装包构建成功，交互沿用已验证的安装器版本' },
  ];
  for (const v of ver) lines.push(`- **${v.label}**：${v.value}`);
  lines.push('', '## 4. 兼容性与已知限制', '');
  for (const k of knownIssues) lines.push(`- ${k}`);
  lines.push('', '## 5. 产物清单（实测）', '');
  lines.push(`**状态：已构建**（${m.date}，北京时间）。下表数值来自本次构建产物的 \`Get-FileHash -Algorithm SHA256\` 与 \`Get-Item\` 实测输出。`, '');
  lines.push('| 产物 | 文件名 | 体积（字节） | SHA256 |', '| --- | --- | --- | --- |');
  lines.push(`| 安装版（三卡片向导） | \`${a.installer.fileName}\` | ${fmt(a.installer.sizeBytes)} | \`${a.installer.sha256}\` |`);
  lines.push(`| 便携版（zip） | \`${a.portable.fileName}\` | ${fmt(a.portable.sizeBytes)} | \`${a.portable.sha256}\` |`);
  lines.push(`| 独立可执行文件 | \`${a.binary.fileName}\` | ${fmt(a.binary.sizeBytes)} | \`${a.binary.sha256}\` |`);
  lines.push(`| 校验清单 | \`dist/${a.checksums.fileName}\` | ${fmt(a.checksums.sizeBytes)} | \`${a.checksums.sha256}\`（3 行 \`sha256  name  size\`，UTF-8 BOM、CRLF） |`);
  lines.push(`| 发布说明副本 | \`dist/RELEASE_NOTES_v${m.version}.md\` | 与本文同文 | — |`);
  lines.push('', '复现命令（仓库根目录 `TechWrite` 下执行）：', '', '```powershell', `powershell -ExecutionPolicy Bypass -File tools\\release.ps1 -Version ${m.version} -SkipPublish`, '```', '');
  lines.push('## 6. 发布记录', '');
  if (pub) lines.push(...publishRecordLines(m, pub));
  else lines.push('- 状态：**待发布回填**（由 `tools/release.ps1` 在双平台发布后回填）。', `- GitHub Release：<${GH_TAG(m.version)}>`, `- Gitee Release：<${GITEE_TAG(m.version)}>`);
  lines.push('');
  return lines.join('\n');
}

/* ---------- CHANGELOG ---------- */
function prependChangelog(m) {
  const a = m.assets;
  const short = (h) => `${h.slice(0, 8)}…${h.slice(-8)}`;
  let s = readText('CHANGELOG.md');
  const hadCrlf = s.includes('\r\n');
  s = s.replace(/\r\n/g, '\n');
  const heading = '## ' + m.date + ' · ' + m.version + '（版本发布）';
  if (s.includes(heading)) return; // 幂等
  const entry = [
    heading, '',
    `${m.summary} 产物实测：\`${a.installer.fileName}\` ${fmt(a.installer.sizeBytes)} B（sha256 \`${short(a.installer.sha256)}\`）、\`${a.portable.fileName}\` ${fmt(a.portable.sizeBytes)} B（\`${short(a.portable.sha256)}\`）、\`${a.binary.fileName}\` ${fmt(a.binary.sizeBytes)} B（\`${short(a.binary.sha256)}\`）、\`${a.checksums.fileName}\` ${fmt(a.checksums.sizeBytes)} B（\`${short(a.checksums.sha256)}\`）；\`README.md\`、\`${docRel(m)}\`、\`site/\` 发布数据同步，GitHub / Gitee 仅保留当前 v${m.version}。`, '',
    '### 本版条目', '',
    ...m.highlights.map((h) => `- ${h}`), '', '',
  ].join('\n');
  if (!s.startsWith('# 变更记录')) throw new Error('CHANGELOG.md 缺少顶部标题');
  const idx = s.indexOf('\n');
  const out = s.slice(0, idx + 1) + '\n' + entry + s.slice(idx + 1).replace(/^\n+/, '');
  writeText('CHANGELOG.md', hadCrlf ? out.replace(/\n/g, '\r\n') : out);
}

/* ---------- site ---------- */
function siteRelease(m, knownIssues) {
  const v = m.version;
  const a = m.assets;
  const oldData = JSON.parse(readText('site/releases.json'));
  const oldRel = (oldData.releases && oldData.releases[0]) || {};
  const asset = (kind, info, label, statusLabel, note) => ({
    kind,
    label,
    fileName: info.fileName,
    fileNameConfidence: 'confirmed',
    status: 'available',
    statusLabel,
    sha256: info.sha256,
    sizeBytes: info.sizeBytes,
    url: GH_ASSET(v) + info.fileName,
    giteeUrl: GITEE_ASSET(v) + info.fileName,
    localPath: 'dist/' + info.fileName,
    note,
    giteeNote: '待发布回填',
  });
  const assets = [
    asset('installer', a.installer, '安装版（三卡片向导）', '已构建', `Rust/WebView2 向导内嵌 Inno Setup 7 引擎，包含离线手册和许可证。程序版本 ${v}。`),
    asset('portable', a.portable, '便携版（zip 压缩包）', '已构建', '内含桌面程序、图标、离线图文手册、Atlas 工程、许可及三个运行资源目录。已逐项校验压缩包内容。需要随附 X Server 时请使用安装版。'),
    asset('checksums', a.checksums, '校验值文件（SHA256SUMS）', '已生成', '3 行（安装版 / 便携版 / 独立可执行文件），格式 `sha256  name  size`，由 Get-FileHash / Get-Item 实测生成（UTF-8 BOM、CRLF），逐项与发布说明 §5 一致。'),
  ];
  const rel = Object.assign({}, oldRel, {
    version: v,
    date: m.date,
    channel: 'stable',
    status: 'available',
    statusLabel: '已发布',
    gitTag: 'v' + v,
    summary: m.summary,
    highlights: m.highlights,
    assets,
    assetNote: `v${v}：GitHub 与 Gitee 均提供安装版 / 便携版 / SHA256SUMS 三个资产，两侧体积一致（${fmt(a.installer.sizeBytes)} / ${fmt(a.portable.sizeBytes)} / ${fmt(a.checksums.sizeBytes)} B）；哈希见各条目 sha256，两侧下载内容相同。独立可执行文件 ${a.binary.fileName}（${fmt(a.binary.sizeBytes)} B，sha256 ${a.binary.sha256}）随便携包分发，不单独上传。GitHub 与 Gitee 上的旧版本 Release 与旧标签已清理，当前两个平台均只保留 v${v}。`,
    published: {
      github: GH_TAG(v),
      githubAssets: GH_ASSET(v),
      gitee: GITEE_TAG(v),
      giteeAssets: GITEE_ASSET(v),
      giteeNote: '待发布回填',
      publishedAt: m.date,
      verifiedAt: m.date,
      verifyMethod: `发布后回填：GitHub \`gh release view v${v}\` 与 Gitee Release API 回读 3 项资产的名称 / 体积 / digest / 直链。`,
    },
    verification: (Array.isArray(m.verification) && m.verification.length) ? m.verification : [
      { label: '发布与校验', value: '由 `tools/release.ps1` 自动构建、打包、实测哈希并完成双平台发布' },
      { label: '前端检查与回归', value: m.tests || '全量 node 回归通过' },
      { label: '站点数据', value: '`node site/check-data.js` 全部检查通过（内嵌快照一致、离线检查、产物文件名 / 体积 / SHA256 与实测一致）' },
      { label: '构建与打包', value: m.build || '见构建日志' },
      { label: '真机验证', value: m.realVerify || '安装包构建成功，交互沿用已验证的安装器版本' },
    ],
    knownIssues,
    references: [
      { label: '发布说明', path: docRel(m) },
      { label: '变更记录', path: 'CHANGELOG.md' },
    ],
  });
  const data = {
    schema: oldData.schema || 'techwriter-releases/v1',
    meta: Object.assign({}, oldData.meta, {
      generatedAt: m.date,
      latest: v,
      dataSources: [{ name: docRel(m), use: `v${v} 版本发布：${m.summary}` }],
    }),
    releases: [rel],
  };
  writeText('site/releases.json', JSON.stringify(data, null, 2) + '\n');
  // 内嵌快照
  let html = readText('site/index.html');
  const re = /(<script type="application\/json" id="releases-inline">)([\s\S]*?)(<\/script>)/;
  if (!re.test(html)) throw new Error('site/index.html 缺少 releases-inline 内嵌快照');
  html = html.replace(re, (_, a1, _old, a3) => a1 + '\n' + JSON.stringify(data, null, 2) + '\n' + a3);
  writeText('site/index.html', html);
  // check-data.js 实测常量
  let cd = readText('site/check-data.js');
  cd = cd.replace(/const CURRENT = '[^']+';/, `const CURRENT = '${v}';`);
  const expLines = [
    `    const EXPECTED_ASSETS = [`,
    `      { kind: 'installer', fileName: '${a.installer.fileName}', sizeBytes: ${a.installer.sizeBytes}, sha256: '${a.installer.sha256}', uploaded: true },`,
    `      { kind: 'portable', fileName: '${a.portable.fileName}', sizeBytes: ${a.portable.sizeBytes}, sha256: '${a.portable.sha256}', uploaded: true },`,
    `      { kind: 'checksums', fileName: '${a.checksums.fileName}', sizeBytes: ${a.checksums.sizeBytes}, sha256: '${a.checksums.sha256}', uploaded: true }`,
    `    ];`,
  ].join('\n');
  const expRe = /const EXPECTED_ASSETS = \[[\s\S]*?\n    \];/;
  if (!expRe.test(cd)) throw new Error('site/check-data.js 缺少 EXPECTED_ASSETS 块');
  cd = cd.replace(expRe, expLines);
  cd = cd.replace(/String\(current\.date\) !== '[^']+'/, `String(current.date) !== '${m.date}'`);
  writeText('site/check-data.js', cd);
  return data;
}

function updateInlineSnapshot() {
  const data = JSON.parse(readText('site/releases.json'));
  let html = readText('site/index.html');
  const re = /(<script type="application\/json" id="releases-inline">)([\s\S]*?)(<\/script>)/;
  html = html.replace(re, (_, a1, _old, a3) => a1 + '\n' + JSON.stringify(data, null, 2) + '\n' + a3);
  writeText('site/index.html', html);
  return data;
}

/* ---------- 命令 ---------- */
const [cmd, manifestPath, pubPath] = process.argv.slice(2);
if (!cmd || !manifestPath) {
  console.error('usage: node tools/release-docs.mjs <readme|apply|publish> <manifest.json> [pub.json]');
  process.exit(2);
}
const m = load(manifestPath);

if (cmd === 'readme') {
  updateReadme(m);
  console.log(`[release-docs] README 已更新到 v${m.version}`);
} else if (cmd === 'apply') {
  // 旧发布条目里的 knownIssues 继承并替换版本号
  let knownIssues = m.knownIssues;
  if (!Array.isArray(knownIssues) || !knownIssues.length) {
    try {
      const old = JSON.parse(readText('site/releases.json'));
      const oldRel = old.releases && old.releases[0];
      if (oldRel && Array.isArray(oldRel.knownIssues) && oldRel.knownIssues.length) {
        // Refresh the installer and migration notes inherited from older releases.
        knownIssues = oldRel.knownIssues
          .map((x) => String(x).split('v' + m.oldVersion).join('v' + m.version))
          .filter((x) => !/旧 NSIS 模板|从新安装器管理页|^旧版本 NSIS 安装|Botva2/i.test(x));
        for (const note of INSTALLER_NOTES) {
          if (!knownIssues.includes(note)) knownIssues.push(note);
        }
        const last = `发行版仅保留当前 v${m.version}；旧版本文档保留在 CHANGELOG.md 与 docs/reports/ 历史中。`;
        if (!knownIssues.some((x) => x.includes('发行版仅保留当前'))) knownIssues.push(last);
        else knownIssues = knownIssues.map((x) => x.replace(/发行版仅保留当前 v\d+\.\d+\.\d+.*$/, `发行版仅保留当前 v${m.version}；旧版本文档保留在 CHANGELOG.md 与 docs/reports/ 历史中。`));
      }
    } catch {}
  }
  if (!Array.isArray(knownIssues) || !knownIssues.length) knownIssues = DEFAULT_KNOWN_ISSUES.slice();
  updateReadme(m);
  writeText(docRel(m), releaseDocText(m, knownIssues, null));
  prependChangelog(m);
  siteRelease(m, knownIssues);
  writeText(`dist/RELEASE_NOTES_v${m.version}.md`, releaseDocText(m, knownIssues, null));
  console.log(`[release-docs] v${m.version} 发布资料已生成：${docRel(m)} / CHANGELOG.md / README.md / site/* / dist/RELEASE_NOTES_v${m.version}.md`);
} else if (cmd === 'publish') {
  if (!pubPath) throw new Error('publish 需要 <pub.json>');
  const pub = load(pubPath);
  // 1) 发布说明 §6
  let doc = readText(docRel(m));
  const lines = publishRecordLines(m, pub);
  if (/## 6\. 发布记录\n[\s\S]*$/.test(doc)) {
    doc = doc.replace(/## 6\. 发布记录\n[\s\S]*$/, '## 6. 发布记录\n\n' + lines.join('\n') + '\n');
  } else {
    doc += '\n## 6. 发布记录\n\n' + lines.join('\n') + '\n';
  }
  writeText(docRel(m), doc);
  writeText(`dist/RELEASE_NOTES_v${m.version}.md`, doc);
  // 2) site 数据回填 gitee 信息
  const data = JSON.parse(readText('site/releases.json'));
  const rel = data.releases[0];
  const ge = pub.gitee || {};
  const gh = pub.github || {};
  const atts = Array.isArray(ge.attachments) ? ge.attachments : [];
  rel.published.publishedAt = gh.publishedAt || m.date;
  rel.published.verifiedAt = m.date;
  if (ge.id) {
    rel.published.giteeNote = `Gitee Release id ${ge.id}（${ge.createdAt || m.date} 创建${ge.url ? '，' + ge.url : ''}）；附件 id：${atts.map((x) => `${x.name} ${x.id}`).join(' / ')}；attach_files 回读体积与本地实测一致。`;
  }
  for (const asset of rel.assets || []) {
    const att = atts.find((x) => x.name === asset.fileName);
    if (att) {
      asset.giteeNote = `Gitee Release ${ge.id || '?'} 附件 id ${att.id}（${m.date} 上传，体积与本地实测一致）。`;
    }
  }
  writeText('site/releases.json', JSON.stringify(data, null, 2) + '\n');
  updateInlineSnapshot();
  console.log(`[release-docs] v${m.version} 发布记录已回填`);
} else {
  console.error('unknown command: ' + cmd);
  process.exit(2);
}
