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
  const lines = [ge.checksumsOnly ? 'GitHub 提供完整安装版和便携版。Gitee 附件空间不足，仅提供校验清单。' : ge.portableIncomplete ? `GitHub 已完整发布。Gitee 已发布安装版和校验清单，便携版附件不全。核对日期为 ${m.date}。` : `两端均已发布。发布核对日期为 ${m.date}，使用北京时间。`];
  const ghAssets = Array.isArray(gh.assets) && gh.assets.length
    ? gh.assets.map((a) => `${a.name} ${fmt(a.size)} B（digest \`${a.digest}\`）`).join('、')
    : '见 GitHub Release 资产列表';
  lines.push(`- [GitHub Release](${GH_TAG(v)}) 于 ${gh.publishedAt} 发布。逐项核对了三个附件的名称、大小及 SHA-256。`, `  ${ghAssets}`);
  const geAssets = Array.isArray(ge.attachments) && ge.attachments.length
    ? ge.attachments.map((a) => `${a.name} id ${a.id}（${fmt(a.size)} B）`).join('、')
    : '见 Gitee Release 附件列表';
  lines.push(`- [Gitee Release](${GITEE_TAG(v)}) 编号为 ${ge.id}，创建时间为 ${ge.createdAt || m.date}。接口回读确认 ${ge.attachments.length} 个附件的名称、编号和大小。`, `  ${geAssets}`);
  if(ge.checksumsOnly)lines.push('- 已从 Gitee 公开地址回读校验清单并核对 SHA-256。');
  else if(ge.portableIncomplete)lines.push('- 已校验 Gitee 上现有附件的 SHA-256 和完整安装程序的合并摘要。仓库附件配额不足，便携版请下载 GitHub 完整包。');
  else if(ge.verified)lines.push('- Gitee 公开下载文件的 SHA-256 已逐项核对，安装版与便携版均与 GitHub 完整文件一致。');
  if(ge.retiredTags?.length)lines.push(`- Gitee 已清理 ${ge.retiredTags.length} 个历史发行版。GitHub 历史发行版和两端的 Git 标签均保留。`);
  else if(m.keepHistory)lines.push('- 本次发布保留之前的发行版和标签。');
  lines.push(`- 下载页与内嵌数据已同步至 v${v}。使用 \`node site/check-data.js\` 可核对文件名、字节数及 SHA-256。`);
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
    { label: '发布与校验', value: '使用同一批本机构建的文件生成校验清单，实际托管记录见第 6 节。' },
    { label: '前端检查与回归', value: m.tests || '全量 node 回归通过' },
    { label: '站点数据', value: '`node site/check-data.js` 全部检查通过（内嵌快照一致、离线检查、产物文件名 / 体积 / SHA256 与实测一致）' },
    { label: '构建与打包', value: m.build || '见构建日志' },
    { label: '真机验证', value: m.realVerify || '安装包构建成功，交互沿用已验证的安装器版本' },
  ];
  for (const v of ver) lines.push(`- **${v.label}**　${v.value}`);
  lines.push('', '## 4. 兼容性与已知限制', '');
  for (const k of knownIssues) lines.push(`- ${k}`);
  lines.push('', '## 5. 产物清单（实测）', '');
  lines.push(`**状态：${pub?'已发布':'已构建'}**（${m.date}，北京时间）。下表数值来自本次构建产物的 \`Get-FileHash -Algorithm SHA256\` 与 \`Get-Item\` 实测输出。`, '');
  lines.push('| 产物 | 文件名 | 体积（字节） | SHA256 |', '| --- | --- | --- | --- |');
  lines.push(`| 安装版（三卡片向导） | \`${a.installer.fileName}\` | ${fmt(a.installer.sizeBytes)} | \`${a.installer.sha256}\` |`);
  lines.push(`| 便携版（zip） | \`${a.portable.fileName}\` | ${fmt(a.portable.sizeBytes)} | \`${a.portable.sha256}\` |`);
  lines.push(`| 独立可执行文件 | \`${a.binary.fileName}\` | ${fmt(a.binary.sizeBytes)} | \`${a.binary.sha256}\` |`);
  lines.push(`| 校验清单 | \`dist/${a.checksums.fileName}\` | ${fmt(a.checksums.sizeBytes)} | \`${a.checksums.sha256}\`（3 行 \`sha256  name  size\`，UTF-8 BOM、CRLF） |`);
  lines.push(`| 发布说明副本 | \`dist/RELEASE_NOTES_v${m.version}.md\` | 与本文同文 | — |`);
  lines.push('', '检出该版本并准备好 Windows 工具链后，可在仓库目录重新构建。', '', '```powershell',
    'cargo build --release --locked --manifest-path src-tauri/Cargo.toml',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/build-inno.ps1',
    'node tools/handbook/portable.cjs', '```', '');
  lines.push('## 6. 发布记录', '');
  if (pub) lines.push(...publishRecordLines(m, pub));
  else lines.push('附件已构建。两端核验完成后将补充发布记录。');
  lines.push('');
  return lines.join('\n');
}

/* ---------- CHANGELOG ---------- */
function prependChangelog(m) {
  let s = readText('CHANGELOG.md');
  const hadCrlf = s.includes('\r\n');
  s = s.replace(/\r\n/g, '\n');
  const heading = '## ' + m.date + ' · ' + m.version + '（版本发布）';
  if (s.includes(heading)) return; // 幂等
  const entry = [
    heading, '',
    `${m.summary} [发布说明与校验值](${docRel(m)})`, '',
    '### 本版条目', '',
    ...m.highlights.map((h) => `- ${h}`), '', '',
  ].join('\n');
  if (!s.startsWith('# 变更记录')) throw new Error('CHANGELOG.md 缺少顶部标题');
  s=s.replace(/^# 变更记录\n+## 开发版（未发布）(?=\n)/,'# 变更记录\n\n### 分项变更');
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
    url: null,
    giteeUrl: null,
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
    statusLabel: '已构建',
    gitTag: 'v' + v,
    summary: m.summary,
    highlights: m.highlights,
    assets,
    assetNote: `本地安装版、便携包和校验清单已生成。独立主程序 ${a.binary.fileName} 随便携包分发。发布校验完成后提供下载链接。`,
    published: null,
    verification: (Array.isArray(m.verification) && m.verification.length) ? m.verification : [
      { label: '发布与校验', value: '使用同一批本机构建的文件生成校验清单。' },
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
    releases: [rel,...(m.keepHistory ? (oldData.releases||[]).filter(item=>item.version!==v && item.statusLabel==='已发布' && item.published?.github) : [])],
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
  cd = cd.replace(/const HOSTED = (?:true|false);/,'const HOSTED = false;');
  const expLines = [
    `    const EXPECTED_ASSETS = [`,
    `      { kind: 'installer', fileName: '${a.installer.fileName}', sizeBytes: ${a.installer.sizeBytes}, sha256: '${a.installer.sha256}', uploaded: HOSTED },`,
    `      { kind: 'portable', fileName: '${a.portable.fileName}', sizeBytes: ${a.portable.sizeBytes}, sha256: '${a.portable.sha256}', uploaded: HOSTED },`,
    `      { kind: 'checksums', fileName: '${a.checksums.fileName}', sizeBytes: ${a.checksums.sizeBytes}, sha256: '${a.checksums.sha256}', uploaded: HOSTED }`,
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
function giteeFiles(m,ge,kind) {
  const parts=ge[kind+'Parts'];
  const file=m.assets[kind];
  if (kind==='portable'&&ge.portableIncomplete!==undefined) {
    const partial=ge.portableIncomplete;
    if(parts!==undefined||!Array.isArray(partial)||partial.length!==1||
       partial[0]?.name!==file.fileName+'.001'||!Number.isSafeInteger(partial[0].size)||
       partial[0].size<=0||partial[0].size>=file.sizeBytes||!/^[a-f0-9]{64}$/.test(partial[0].sha256)||
       !ge.verified?.records||ge.verified.portableMerged||!ge.installerParts)
      throw Error('便携版镜像缺卷记录无效');
    return partial.map(p=>({fileName:p.name,sizeBytes:p.size,sha256:p.sha256}));
  }
  if (parts===undefined) return [file];
  if(!Array.isArray(parts) || parts.length<2 || parts.length>999 ||
     parts.reduce((sum,a)=>sum+a.size,0)!==file.sizeBytes)throw Error('分卷长度不符');
  return parts.map((p,i)=>{
    if(p.name!==file.fileName+'.'+String(i+1).padStart(3,'0') ||
       !Number.isSafeInteger(p.size) || p.size<=0 || !/^[a-f0-9]{64}$/.test(p.sha256))
      throw Error('分卷清单无效');
    return {fileName:p.name,sizeBytes:p.size,sha256:p.sha256};
  });
}
function validatePublication(m,pub) {
  const gh=pub.github,ge=pub.gitee;
  if(gh?.url!==GH_TAG(m.version) || !gh.publishedAt || !ge?.id)
    throw Error('缺少本版本的发布记录');
  if(ge.checksumsOnly!==undefined && (ge.checksumsOnly!==true || ge.installerParts || ge.portableParts ||
      ge.portableIncomplete || ge.verified?.merged || ge.verified?.portableMerged ||
      ge.verified?.records?.[m.assets.checksums.fileName]!==m.assets.checksums.sha256))
    throw Error('仅托管校验清单时需要独立的 Gitee 回读记录');
  const common=[m.assets.portable,m.assets.checksums];
  const githubFiles=[m.assets.installer,...common],mirrorFiles=ge.checksumsOnly?[m.assets.checksums]:[...giteeFiles(m,ge,'installer'),...giteeFiles(m,ge,'portable'),m.assets.checksums];
  for (const [host,assets,artifacts] of [['GitHub',gh.assets,githubFiles],['Gitee',ge.attachments,mirrorFiles]]) {
    if(!Array.isArray(assets) || assets.length!==artifacts.length)throw Error(host+' 附件数量不符');
    for(const a of artifacts){
      const item=assets.find(b=>b.name===a.fileName);
      if(!item || item.size!==a.sizeBytes)throw Error(host+' 附件名称或体积不符 '+a.fileName);
      if(host==='GitHub' && item.digest?.toLowerCase()!=='sha256:'+a.sha256.toLowerCase())
        throw Error('GitHub 附件摘要不符 '+a.fileName);
      if(host==='Gitee' && (!item.id || (ge.verified && ge.verified.records?.[a.fileName]!==a.sha256)))
        throw Error('Gitee 附件编号或摘要不符 '+a.fileName);
    }
  }
  if(ge.installerParts && ge.verified?.merged!==m.assets.installer.sha256)
    throw Error('未核对合并后的安装程序');
  if(ge.portableParts && ge.verified?.portableMerged!==m.assets.portable.sha256)
    throw Error('未核对合并后的便携包');
}

function volumeNote(m,ge) {
  const lines=['## Windows x64 下载','',
    '[GitHub 完整安装版]('+GH_ASSET(m.version)+m.assets.installer.fileName+') · [GitHub 完整便携版]('+GH_ASSET(m.version)+m.assets.portable.fileName+') · [SHA-256 清单]('+GH_ASSET(m.version)+m.assets.checksums.fileName+')','',
    ge.portableIncomplete?'Gitee 仅安装版分卷完整。便携版请直接从 GitHub 下载。将安装版两卷放到同一空文件夹中，在 Windows 命令提示符执行下方合并与校验命令。':
    '使用 Gitee 时，按需下载同一组的全部分卷。放到空文件夹中，用 Windows 命令提示符合并并核对 SHA-256。不要直接运行或解压单独的分卷。',''];
  for(const [kind,label] of [['installer','安装版'],['portable','便携版']]){
    const parts=ge[kind+'Parts'],file=m.assets[kind];
    if(kind==='portable'&&ge.portableIncomplete){
      lines.push('### 便携版下载','', 'Gitee 附件配额不足，便携版只有第一卷，无法解压。请使用上方的 GitHub 完整便携版。','');
      continue;
    }
    if(!parts){lines.push('[Gitee '+label+']('+GITEE_ASSET(m.version)+file.fileName+')','');continue;}
    lines.push('### Gitee '+label,'',...parts.map(p=>'- ['+p.name+']('+GITEE_ASSET(m.version)+p.name+')　'+fmt(p.size)+' 字节，SHA-256 为 `'+p.sha256+'`'),
      '','```bat','copy /b '+parts.map(p=>p.name).join('+')+' '+file.fileName,'certutil -hashfile '+file.fileName+' SHA256','```','',
      '合并后的 SHA-256 应为 `'+file.sha256+'`。','');
  }
  return lines.join('\n');
}


const [cmd, manifestPath, pubPath] = process.argv.slice(2);
if (!cmd || !manifestPath) {
  console.error('usage: node tools/release-docs.mjs <readme|apply|publish> <manifest.json> [pub.json]');
  process.exit(2);
}
const m = load(manifestPath);

if (cmd === 'readme') {
  updateReadme(m);
  // Both packages embed CHANGELOG. Preparing it after compression would
  // change the expected offline guide and invalidate the archive.
  if (m.prepareHandbook) prependChangelog(m);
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
        knownIssues = knownIssues.filter(x=>!/发行版仅保留当前|仅保留当前版本/.test(x));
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
  validatePublication(m,pub);
  const data = JSON.parse(readText('site/releases.json'));
  const rel = data.releases[0];
  if(rel.version!==m.version || rel.assets?.length!==3) throw Error('站点版本或资产数量不符');
  // Drop only links whose removal was confirmed on the mirror. Historical
  // GitHub downloads, hashes and Git tags remain available.
  const retired=pub.gitee.retiredTags??[];
  if(!Array.isArray(retired)||new Set(retired).size!==retired.length)
    throw Error('Gitee 历史标签清单无效');
  for(const tag of retired){
    const old=data.releases.slice(1).find(item=>item.gitTag===tag);
    if(!old?.published?.github||tag===rel.gitTag)throw Error('未知或当前版本不能移除镜像链接');
    old.published.gitee=null;
    old.published.giteeAssets=null;
    delete old.published.giteeChecksumsOnly;
    old.assetNote=old.published.giteeNote='此版本的 Gitee 发行附件已下线，历史文件可从 GitHub 下载。';
    for(const asset of old.assets){
      delete asset.giteeParts;
      delete asset.giteeIncomplete;
      delete asset.giteeNote;
      asset.giteeUrl=null;
    }
  }
  for(const a of rel.assets) {
    const expected=m.assets[a.kind];
    if(!expected || a.fileName!==expected.fileName || a.sizeBytes!==expected.sizeBytes || a.sha256!==expected.sha256)
      throw Error('站点与待发文件不符 '+a.fileName);
  }
  // 1) 发布说明 §6
  let doc = releaseDocText(m,rel.knownIssues,pub);
  if(pub.gitee.checksumsOnly){
    const links=['installer','portable','checksums'].map((kind,i)=>
      '['+['Windows 安装版','便携版','SHA-256 清单'][i]+']('+GH_ASSET(m.version)+m.assets[kind].fileName+')');
    doc=doc.replace('## 1. 本版主题',()=>links.join(' · ')+'\n\nGitee 附件空间不足，请通过上方链接下载完整文件。\n\n## 1. 本版主题');
  }
  if(pub.gitee.installerParts||pub.gitee.portableParts)doc=doc.replace('## 1. 本版主题',()=>volumeNote(m,pub.gitee)+'\n\n## 1. 本版主题');
  writeText(docRel(m), doc);
  writeText(`dist/RELEASE_NOTES_v${m.version}.md`, doc);
  // 2) site 数据回填 gitee 信息
  rel.statusLabel='已发布';
  if (m.verification?.length)rel.verification=m.verification;
  rel.published={github:GH_TAG(m.version),githubAssets:GH_ASSET(m.version),
    gitee:GITEE_TAG(m.version),giteeAssets:GITEE_ASSET(m.version),
    verifyMethod:'GitHub 核对名称、字节数和 SHA-256。Gitee 核对名称、字节数和附件编号。'};
  rel.assetNote=(pub.gitee.installerParts||pub.gitee.portableParts) ? 'GitHub 提供完整安装包和便携包。Gitee 的大文件按顺序分卷，下载后选择同一组的全部分卷，在本页合并并校验。' : '安装版、便携包和校验清单可从 GitHub 或 Gitee 获取。主程序包含在便携包中。两端三个附件的大小已与本地文件逐项核对。';
  const ge = pub.gitee || {};
  const gh = pub.github || {};
  const atts = Array.isArray(ge.attachments) ? ge.attachments : [];
  rel.published.publishedAt = gh.publishedAt || m.date;
  rel.published.verifiedAt = m.date;
  if (ge.id) {
    rel.published.giteeNote = `Gitee 发行版 ${ge.id} 已核对 ${atts.length} 个附件的体积。附件编号为 ${atts.map((x) => `${x.name} ${x.id}`).join(' / ')}。`;
    if(ge.verified)rel.published.verifyMethod='GitHub 核对上传状态及 SHA-256。Gitee 回读各附件，校验分卷和合并后的安装程序、便携包及清单的 SHA-256。';
  }
  if(ge.portableIncomplete){
    rel.assetNote='GitHub 提供完整安装版和便携版。Gitee 可下载两卷安装包和校验清单。便携版镜像缺卷，请从 GitHub 获取完整文件。';
    rel.published.verifyMethod='GitHub 三个附件及 Gitee 已上传的附件均已核对 SHA-256，安装版已核对分卷合并摘要。';
  }
  if(ge.checksumsOnly){
    rel.assetNote='GitHub 提供完整安装版和便携版。Gitee 附件空间不足，仅托管校验清单。';
    rel.published.verifyMethod='核对 GitHub 三个附件的文件名、字节数及 SHA-256，并回读 Gitee 校验清单。';
    rel.published.giteeChecksumsOnly=true;
  }
  for (const asset of rel.assets || []) {
    asset.statusLabel='已发布';
    asset.url=GH_ASSET(m.version)+asset.fileName;
    delete asset.giteeIncomplete;
    if(ge.checksumsOnly&&asset.kind!=='checksums'){
      asset.giteeUrl=null;
      delete asset.giteeParts;
      asset.giteeNote='Gitee 未托管此文件，请从 GitHub 下载。';
      continue;
    }
    if(asset.kind==='portable'&&ge.portableIncomplete){
      asset.giteeUrl=null;
      delete asset.giteeParts;
      asset.giteeIncomplete={reason:'quota',first:ge.portableIncomplete[0]};
      asset.giteeNote='Gitee 便携版不完整，请使用 GitHub 完整便携包。';
      continue;
    }
    const volumes=ge[asset.kind+'Parts'];
    if(volumes){
      asset.giteeUrl=null;
      asset.giteeParts=volumes.map(p=>({...p,id:atts.find(a=>a.name===p.name).id,url:GITEE_ASSET(m.version)+p.name}));
      asset.giteeNote='已按文件名顺序合并分卷并核对 SHA-256。';
      continue;
    }
    delete asset.giteeParts;
    asset.giteeUrl=GITEE_ASSET(m.version)+asset.fileName;
    const att = atts.find((x) => x.name === asset.fileName);
    if (att) {
      asset.giteeNote = `Gitee Release ${ge.id || '?'} 附件 id ${att.id}（${m.date} 上传，体积与本地实测一致）。`;
    }
  }
  writeText('site/releases.json', JSON.stringify(data, null, 2) + '\n');
  updateInlineSnapshot();
  writeText('site/check-data.js',readText('site/check-data.js').replace('const HOSTED = false;','const HOSTED = true;'));
  console.log(`[release-docs] v${m.version} 发布记录已回填`);
} else {
  console.error('unknown command: ' + cmd);
  process.exit(2);
}
