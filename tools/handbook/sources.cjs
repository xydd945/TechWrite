'use strict';

// One allow-list for the offline book, portable archive and link checks.
// A local checkout may contain additional projects, logs and personal settings.
const fs = require('node:fs');
const path = require('node:path');
const { posix } = path;
const JSZip = require('../../ui/vendor/drawio/js/jszip/jszip.min.js');
const { verify } = require('../workbench/media/collect.cjs');
const root = path.resolve(__dirname, '../..');
const guide = 'docs/guide/';
const demo = 'docs/example/Atlas/';
const media = 'docs/images/guide/';
const brand = 'ui/assets/digwriter.svg';
const evidence = 'docs/engineering/bench/';
const version = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Unexpected desktop version');
const chapters = [
  ['home', '工作台概览', '开始使用', 'README.md'],
  ['index', '按任务查找', '', guide+'README.md'],
  ['getting-started', '安装和首次使用'],
  ['workspace', '面板与工程检索'],
  ['document-map','文件大纲与缩略图','','docs/engineering/document-map.md'],
  ['dual-workbench','旧版双工作台与波形手势'],
  ['pdf', 'PDF 电路图', '阅读与设计'],
  ['writing', 'Markdown 写作'],
  ['registers', '寄存器与地址空间'],
  ['hdl', 'HDL IDE'],
  ['graph', '知识图谱'],
  ['tools', '计算、绘图与电路'],
  ['terminals', '远程连接与终端', '联调与交付'],
  ['devices', '网络、串口与 PCIe'],
  ['assistant', 'AI 助手'],
  ['engineering-assistant','工作台控制与工程助手'],
  ['collaboration', '版本、恢复与交付'],
  ['extensions', '工程数据与插件'],
  ['shortcuts', '快捷键', '查阅与开发'],
  ['troubleshooting', '常见问题'],
  ['development', '架构与构建'],
  ['validation', '实测与验收', '', 'docs/engineering/验收.md'],
  ['eng-preview','工程预览与复测范围','','docs/engineering/engineering-preview.md'],
  ['historical','历史性能对照','','docs/engineering/performance-history.md'],
  ['changes', '本次变更', '附录', 'CHANGELOG.md'],
  ['setup', '安装向导', '', 'docs/reports/2026-12-26-安装向导.md'],
  ['architecture', '工作台升级记录', '', 'docs/engineering/工作台升级.md'],
  ['unified-studio','统一工作台','','docs/engineering/unified-studio.md'],
  ['dual-validation','双工作台验证记录','','docs/engineering/dual-workbench.md'],
  ['benchmarks', '复现实验', '', 'tools/workbench/README.md'],
  ['toolchain', 'HDL 工具链', '', 'docs/engineering/HDL工具链.md'],
  ['identity', '品牌资产', '', 'docs/engineering/品牌资产.md'],
  ['hdl-dependencies', 'HDL 离线依赖', '', 'ui/vendor/hdl/README.md'],
  ['eda', 'ZiroEDA 示例来源', '', 'docs/engineering/EDA资源.md'],
  ['licenses', '第三方声明', '', 'THIRD_PARTY_NOTICES.md'],
].map(([id,name,group,file])=>({id,name,group,file:file||guide+id+'.md'}));

const lessons = [
  'Atlas.md', 'Board.pdf', 'BlockDiagram.drawio', 'Divider.cir', 'Figures.md',
  'Registers.md', 'Review.md', 'Timing.md', 'check.cjs',
  'rtl/atlas_csr.sv', 'rtl/atlas_top.sv', 'rtl/capture_lane.sv'
].map(file=>demo+file);

const notices = [
  'ui/assets/engineering/mattpocock-skills.LICENSE.txt','ui/assets/engineering/affaan-m-ECC.LICENSE.txt',
  'ui/assets/engineering/DietrichGebert-ponytail.LICENSE.txt','licenses/engineering-skills-MIT.txt',
  'LICENSE','ui/vendor/editor/LICENSES.txt','ui/vendor/editor/DOMPurify-LICENSE.txt',
  'licenses/pcap-runtime.txt','licenses/device-runtime.txt','licenses/wave-runtime.txt','licenses/ziroeda/LICENSE','licenses/ziroeda/NOTICE.md','licenses/ziroeda/kicad-libraries.md',
  'ui/vendor/ocr/LICENSE','ui/vendor/ocr/THIRD-PARTY.txt','ui/vendor/xterm/LICENSE',
  'ui/vendor/hdl/yosys2digitaljs.LICENSE.txt','ui/vendor/hdl/digitaljs/LICENSE',
  'ui/vendor/hdl/digitaljs/main.js.LICENSE.txt','ui/vendor/hdl/digitaljs/285.main.js.LICENSE.txt',
  ...['SandboxScience-AGPL-3.0','mermaid-MIT','wavedrom-MIT','circuitjs-GPL-2.0','elkjs-EPL',
      'fmt-MIT','getrandom-MIT','portable-pty-MIT','wry-MIT','subtle-BSD-3-Clause','reqwest-MIT','slang-MIT','sv-elab-ISC','yosys-ISC'].map(name=>'licenses/'+name+'.txt')
];
const samplePanel = [
  ...['atlas-graph.json','atlas-evidence.json','DESIGN.md'].map(f=>'docs/example/Engineering/'+f),
  'sdk/hdl/Makefile',
  'sdk/devices/README.md','sdk/devices/pcie_adapter.py','sdk/devices/pcie-link.jsonl',
  'sdk/trace/README.md','sdk/trace/reference.py','sdk/trace/atlas.json',
  'sdk/simulation/README.md','sdk/simulation/model.cpp','sdk/simulation/session.py','sdk/simulation/Makefile','sdk/simulation/debug_dut.sv',
  'sdk/README.md','sdk/digwriter.d.ts','sdk/atlas-monitor/atlas-monitor.dwpanel',
  'sdk/atlas-monitor/main.ts','sdk/atlas-monitor/panel.json','sdk/atlas-monitor/panel.html','sdk/atlas-monitor/panel.css',
  'tools/studio/pack.mjs','tools/studio/package.json','tools/studio/package-lock.json','ui/js/panel-package.js'
];
const protocolFiles = ['tb_capture.sv','records.json','capture.vcd','capture.fst'].map(f=>'docs/example/Protocols/'+f)
  .concat(['monitor.sv','monitor.vcd'].map(f=>'docs/example/StateMachine/'+f));
const artwork = [
  brand,'site/digwriter.svg','src-tauri/icons/icon.png','src-tauri/icons/icon-source.png','src-tauri/icons/icon.ico'
];

function read(file) {
  if(!file || /[\\:\x00]/.test(file) || file.startsWith('/') || posix.normalize(file)!==file || file.startsWith('../'))
    throw Error('Unexpected local file '+file);
  const p = path.join(root,file);
  const rel = path.relative(root,fs.realpathSync(p));
  if (path.isAbsolute(rel) || rel.startsWith('..') || !fs.lstatSync(p).isFile()) throw Error('Unsafe input '+file);
  return fs.readFileSync(p);
}

function resolveLink(file,href) {
  if (/^https?:\/\//i.test(href)) {
    const url = new URL(href);
    if (url.username || url.password) throw Error('Unexpected credentials in '+file);
    return {url:url.href};
  }
  const [raw, ...hash] = href.split('#');
  const link = decodeURIComponent(raw);
  const target = link ? posix.join(posix.dirname(file),link) : file;
  if (/[:\\?\x00]/.test(link) || link.startsWith('/') || !target || target.startsWith('../'))
    throw Error('Unexpected link in '+file+' '+href);
  return {file:target,anchor:decodeURIComponent(hash.join('#'))};
}

// Package the current entry only. The full history and build-only tools stay
// in the repository. A text path is more useful offline than a dead link.
function distributedText(file,src) {
  if(file==='docs/engineering/dual-workbench.md')
    src=src.replace(/\[([^\]\n]+)\]\(\.\.\/\.\.\/(tools\/workbench\/(?:wave-input|dual-integration)\.cjs)\)/g,
      (_,title,name)=>title+'（源码仓库 `'+name+'`）');
  if(file==='CHANGELOG.md') {
    src=src.replace(/\[发布说明与校验值\]\(docs\/reports\/[\d.-]+-发布说明\.md\)/g,'发布附件与校验值请参阅发布页。');
    const first = src.indexOf('\n## ');
    const second = first<0 ? -1 : src.indexOf('\n## ',first+4);
    if (second>0) src = src.slice(0,second).trimEnd()+'\n\n完整历史请参阅源码仓库的 `CHANGELOG.md`。\n';
  }
  if(file.endsWith('品牌资产.md')||file==='THIRD_PARTY_NOTICES.md')
    src = src.replace(/\[([^\]\n]+)\]\((?:\.\.\/)*(tools\/(?:gen-digwriter-art\.py|patch-digitaljs\.cjs|patch-digital-worker\.cjs)|src-tauri\/Cargo\.lock)\)/g,
      (_,title,name)=>title+'（源码仓库 `'+name+'`）');
  return src;
}

function content() {
  const manifest = verify();
  const documents = new Map();
  const files = new Map();
  const results = new Set();
  for(const {file} of chapters) {
    const src = read(file).toString('utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
    const distributed = distributedText(file,src);
    documents.set(file,distributed);
    files.set(file,Buffer.from(distributed));
    for(const m of distributed.matchAll(/\]\((?:[^()\s]*\/)?bench\/([a-z\d-]+\.json)\)/g)) results.add(evidence+m[1]);
  }
  const assets = ['docs/example/rtl-instance/rtl_instance_demo.sv',media+'index.json',...manifest.map(m=>media+m.name),...artwork,...samplePanel,...protocolFiles,...notices,...lessons,...results];
  for(const file of assets) files.set(file,read(file));
  return {documents,files,manifest};
}

// Fixed entry timestamps keep consecutive builds of the example byte-identical.
async function pack(files,base='',prefix='') {
  const zip = new JSZip();
  for(const [file,bytes] of files) {
    if (!file.startsWith(base)) throw Error('Unexpected input '+file);
    const entry = prefix+file.slice(base.length);
    if (!entry || entry.startsWith('/') || /[\\:]/.test(entry) || posix.normalize(entry)!==entry || entry.startsWith('../'))
      throw Error('Unexpected archive path '+entry);
    zip.file(entry,bytes,{date:new Date('2026-01-01T00:00:00Z'),createFolders:false});
  }
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});
}
async function supplement(files) {
  const subset = names=>new Map(names.map(file=>[file,files.get(file)]));
  const atlas = await pack(subset(lessons),demo,'Atlas/');
  const legal = subset(['THIRD_PARTY_NOTICES.md',...notices]);
  // The licence-only download does not contain the full reader or guides.
  const compact = legal.get('THIRD_PARTY_NOTICES.md').toString('utf8')
    .replace('[HDL 构件说明](ui/vendor/hdl/README.md)','《DigWriter 使用手册》附录中的 HDL 离线依赖')
    .replace('[工作版来源与本地构建](docs/engineering/EDA资源.md)','《DigWriter 使用手册》附录中的 ZiroEDA 示例来源');
  legal.set('THIRD_PARTY_NOTICES.md',Buffer.from(compact));
  const copyright = await pack(legal);
  return {atlas,copyright};
}
module.exports={root,version,guide,demo,media,brand,evidence,chapters,lessons,notices,artwork,
  read,resolveLink,distributedText,content,pack,supplement};
