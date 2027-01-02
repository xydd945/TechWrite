#!/usr/bin/env node
/*
 * site/ 发布数据自检（开发用，不参与页面运行）
 *
 * 用法：node site/check-data.js
 *
 * 校验内容：
 *   1. site/releases.json 是合法 JSON，结构完整；
 *   2. 版本号唯一、按日期从新到旧、meta.latest 在列表内；
 *   3. 最新版本 v2.4.0 条目存在，构建状态与发布说明一致（已发布），3 项产物的文件名/体积/SHA256
 *      必须等于本文件登记的实测值；已上传的产物，其 GitHub 与 Gitee 直链必须是该 tag 下的正式资产地址，
 *      且 published 托管入口与版本号一致；发行版收敛为只保留当前 v2.4.0 一个条目（旧版本已从两端清理）；
 *   4. 任何 SHA256 必须是 64 位小写十六进制，任何体积必须是正整数（空值表示未测量）；
 *   5. index.html 的内嵌快照与 releases.json 内容一致（页面在 file:// 下的同源回退）；
 *   6. references 里登记的文件在仓库中真实存在；
 *   7. site/ 下的 html/css/js 不含任何外部资源引用与网络地址（离线可用）；
 *      例外：<a> 超链接与发布数据快照里的 Release 下载地址属于「点击后才离开页面」的链接，
 *      不参与页面加载，不计为外部资源。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const siteDir = __dirname;
const rootDir = path.dirname(siteDir);

const checks = [];
const problems = [];

function pass(name, detail) {
  checks.push({ name, detail });
}

function fail(name, detail) {
  problems.push(name + (detail ? '：' + detail : ''));
}

function readSite(rel) {
  return fs.readFileSync(path.join(siteDir, rel), 'utf8');
}

/* 与键顺序无关的规范化序列化，用于比较两份 JSON 内容 */
function canon(value) {
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value)
      .sort()
      .forEach((key) => {
        out[key] = canon(value[key]);
      });
    return out;
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canon(value));
}

const ALLOWED_STATUS = ['pending-build', 'available', 'tagged', 'untagged'];
const SEMVER = /^\d+\.\d+\.\d+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;

let data = null;
let jsonText = '';
try {
  jsonText = readSite('releases.json');
  data = JSON.parse(jsonText);
  pass('releases.json JSON 合法', Buffer.byteLength(jsonText, 'utf8') + ' 字节');
} catch (err) {
  fail('releases.json 无法解析', err.message);
}

const html = readSite('index.html');
const appJs = readSite('app.js');
const css = readSite('style.css');

if (data) {
  const releases = Array.isArray(data.releases) ? data.releases : null;
  if (!releases) {
    fail('releases 数组缺失');
  } else {
    pass('版本条目数', releases.length + ' 个');

    /* 2. 版本号唯一 / 日期顺序 / meta.latest */
    const versions = releases.map((item) => item.version);
    const dup = versions.filter((version, index) => versions.indexOf(version) !== index);
    if (dup.length) fail('版本号重复', dup.join('、'));
    else pass('版本号唯一', versions.join(' / '));

    const latest = data.meta && data.meta.latest;
    if (!latest) fail('meta.latest 缺失');
    else if (versions.indexOf(latest) === -1) fail('meta.latest 不在 releases 中', latest);
    else pass('meta.latest', latest);

    if (versions.length && versions[0] !== latest) {
      fail('releases 未按最新在前排序', '首项为 ' + versions[0] + '，meta.latest 为 ' + latest);
    } else {
      pass('最新版本排在首位', versions[0]);
    }

    let dateOrderOk = true;
    for (let i = 1; i < releases.length; i += 1) {
      if (String(releases[i - 1].date) < String(releases[i].date)) {
        dateOrderOk = false;
        fail('日期顺序错误', releases[i - 1].version + ' 早于 ' + releases[i].version);
      }
    }
    if (dateOrderOk) pass('发布日期从新到旧');

    /* 逐条字段检查 */
    releases.forEach((release) => {
      const id = 'v' + release.version;
      if (!SEMVER.test(String(release.version))) fail(id + ' 版本号格式非法', release.version);
      if (!ISO_DATE.test(String(release.date))) fail(id + ' 日期格式非法', release.date);
      if (ALLOWED_STATUS.indexOf(release.status) === -1) fail(id + ' 状态非法', release.status);
      if (!release.statusLabel) fail(id + ' 缺少 statusLabel');
      if (!release.summary || String(release.summary).trim().length < 10) fail(id + ' 摘要过短或缺失');
      if (!Array.isArray(release.highlights) || !release.highlights.length) {
        fail(id + ' 缺少 highlights');
      } else {
        release.highlights.forEach((line, index) => {
          if (typeof line !== 'string' || line.trim().length < 8) fail(id + ' highlights[' + index + '] 无效');
        });
      }

      if (!Array.isArray(release.assets)) {
        fail(id + ' assets 不是数组');
      } else if (release.status === 'pending-build') {
        if (!release.assets.length) fail(id + ' 待构建却未登记产物');
        release.assets.forEach((asset) => {
          if (asset.status !== 'pending-build') fail(id + ' 产物状态应为待构建', asset.kind);
          if (asset.sha256 !== null) fail(id + ' 待构建却写了 SHA256（疑似编造）', asset.kind);
          if (asset.sizeBytes !== null) fail(id + ' 待构建却写了体积（疑似编造）', asset.kind);
          if (asset.url !== null) fail(id + ' 待构建却给了下载地址', asset.kind);
          if (!asset.fileName) fail(id + ' 产物缺少文件名', asset.kind);
        });
      } else if (release.status === 'available') {
        if (!release.assets.length) fail(id + ' 已构建却未登记产物');
        release.assets.forEach((asset) => {
          if (asset.status !== 'available') fail(id + ' 产物状态应为已构建', asset.kind);
          if (!asset.fileName) fail(id + ' 产物缺少文件名', asset.kind);
          if (asset.fileNameConfidence !== 'confirmed') fail(id + ' 已构建的文件名应为实测确认', asset.kind);
          if (!SHA256.test(String(asset.sha256))) fail(id + ' 已构建必须给出 64 位小写 SHA256', asset.kind);
          if (typeof asset.sizeBytes !== 'number' || !isFinite(asset.sizeBytes) || asset.sizeBytes <= 0) {
            fail(id + ' 已构建必须给出正整数体积', asset.kind);
          }
          if (asset.url !== null && asset.url !== undefined) {
            const expected =
              'https://github.com/xydd945/TechWrite/releases/download/v' + release.version + '/' + asset.fileName;
            if (String(asset.url) !== expected) {
              fail(id + ' 下载直链不是该 tag 下的正式资产地址', asset.kind + ' → ' + asset.url);
            }
          }
          if (asset.giteeParts !== undefined) {
          const parts=asset.giteeParts;
          if (!['installer','portable'].includes(asset.kind) || asset.giteeUrl!=null || !Array.isArray(parts) ||
              parts.length<2 || parts.length>999 || parts.some((p,i)=>
                p.name!==asset.fileName+'.'+String(i+1).padStart(3,'0') ||
                p.url!=='https://gitee.com/wymvelyaten/tech-writer/releases/download/v'+release.version+'/'+p.name ||
                !Number.isSafeInteger(p.size) || p.size<1 || !p.id || !SHA256.test(p.sha256)) ||
              parts.reduce((sum,p)=>sum+p.size,0)!==asset.sizeBytes) {
            fail(id+' Gitee 分卷清单错误',asset.fileName);
          }
        }
        if (asset.giteeUrl !== null && asset.giteeUrl !== undefined) {
            const expectedGitee =
              'https://gitee.com/wymvelyaten/tech-writer/releases/download/v' + release.version + '/' + asset.fileName;
            if (String(asset.giteeUrl) !== expectedGitee) {
              fail(id + ' Gitee 直链不是该 tag 下的正式资产地址', asset.kind + ' → ' + asset.giteeUrl);
            }
          }
        });
        /* 有直链就必须登记托管入口，且入口地址必须与版本号对得上，避免编造发布页。 */
        if (release.assets.some((asset) => asset.url)) {
          const published = release.published;
          const tagUrl = 'https://github.com/xydd945/TechWrite/releases/tag/v' + release.version;
          if (!published) {
            fail(id + ' 有下载直链却缺少 published 托管信息');
          } else {
            if (published.github !== tagUrl) fail(id + ' published.github 与版本号不一致', String(published.github));
            if (published.gitee === undefined) fail(id + ' published 缺少 gitee 字段（无 Release 时应显式写 null）');
            if (published.gitee && published.gitee !== 'https://gitee.com/wymvelyaten/tech-writer/releases/tag/v' + release.version) {
              fail(id + ' published.gitee 与版本号不一致', String(published.gitee));
            }
          }
        }
      } else if (release.assets.length) {
        fail(id + ' 历史版本不应登记未核实产物');
      }
      if (release.status !== 'pending-build' && !release.assetNote) {
        fail(id + ' 缺少 assetNote 说明');
      }

      (release.references || []).forEach((ref) => {
        if (!ref.path) {
          fail(id + ' references 缺少 path');
          return;
        }
        const target = path.join(rootDir, ref.path.split('/').join(path.sep));
        if (!fs.existsSync(target)) fail(id + ' 引用了不存在的文件', ref.path);
      });
    });
    pass('逐条字段、引用的文件存在性已检查');

    /* The tag records measured build outputs. Only enable public links
       after the publication step validates both sets of remote assets. */
    const HOSTED = false;
    const CURRENT = '3.11.0';
    const CURRENT_TAG = 'v' + CURRENT;
    const GH_ASSET = 'https://github.com/xydd945/TechWrite/releases/download/' + CURRENT_TAG + '/';
    const GITEE_ASSET = 'https://gitee.com/wymvelyaten/tech-writer/releases/download/' + CURRENT_TAG + '/';
                                                                                                                    const EXPECTED_ASSETS = [
      { kind: 'installer', fileName: 'DigWriter_3.11.0_x64-setup.exe', sizeBytes: 136407040, sha256: '5fe882f73b865053d8fe8f722a1a3e52f286abe09718ccbc514496a7b6cc5a1e', uploaded: HOSTED },
      { kind: 'portable', fileName: 'DigWriter_3.11.0_x64-portable.zip', sizeBytes: 118532283, sha256: '356c56f7e4dfe5139dd82884f3b62a19049fbd0cf00f26b8cbba2b5f18ded10e', uploaded: HOSTED },
      { kind: 'checksums', fileName: 'SHA256SUMS-v3.11.0.txt', sizeBytes: 317, sha256: '83d894936e2043ffd2837efa118168772fd3a1be402509a786b1e764b1dd18a8', uploaded: HOSTED }
    ];

    if (latest !== String(releases[0].version)) {
      fail('meta.latest 应等于首个版本条目 ' + String(releases[0].version), String(latest));
    } else {
      pass('meta.latest 与首条一致', String(latest));
    }
    if (String(data.meta && data.meta.generatedAt) !== String(releases[0].date)) {
      fail('meta.generatedAt 应等于首条发布日期 ' + String(releases[0].date), String(data.meta && data.meta.generatedAt));
    } else {
      pass('meta.generatedAt 与首条日期一致', String(data.meta && data.meta.generatedAt));
    }

    const current = releases.filter((item) => item.version === CURRENT)[0];
    if (!current) {
      fail('缺少 v' + CURRENT + ' 条目');
    } else if (current.status !== 'available' || current.statusLabel !== (HOSTED?'已发布':'已构建')) {
      fail('v' + CURRENT + ' 构建状态与发布说明不一致', current.status + ' / ' + current.statusLabel);
    } else if (current.gitTag !== CURRENT_TAG) {
      fail('v' + CURRENT + ' 已发布却未登记正确的 gitTag', String(current.gitTag));
    } else if (String(current.date) !== '2027-01-02') {
      fail('v' + CURRENT + ' 发布日期与发布说明不一致', String(current.date));
    } else if (!Array.isArray(current.assets) || current.assets.length !== EXPECTED_ASSETS.length) {
      fail('v' + CURRENT + ' 产物条数异常', String(current.assets && current.assets.length));
    } else {
      const before = problems.length;
      EXPECTED_ASSETS.forEach((expected) => {
        const asset = current.assets.filter((item) => item.fileName === expected.fileName)[0];
        if (!asset) {
          fail('v' + CURRENT + ' 缺少产物', expected.fileName);
          return;
        }
        if (asset.kind !== expected.kind) fail('v' + CURRENT + ' 产物类型与预期不符', expected.fileName + ' → ' + asset.kind);
        if (asset.status !== 'available') fail('v' + CURRENT + ' 产物状态应为已构建', expected.fileName);
        if (String(asset.sha256) !== expected.sha256) {
          fail('v' + CURRENT + ' SHA256 与实测值不一致', expected.fileName + ' → ' + String(asset.sha256));
        }
        if (asset.sizeBytes !== expected.sizeBytes) {
          fail('v' + CURRENT + ' 体积与实测值不一致', expected.fileName + ' → ' + String(asset.sizeBytes));
        }
        if (expected.uploaded) {
          if (String(asset.url) !== GH_ASSET + expected.fileName) {
            fail('v' + CURRENT + ' GitHub 直链不是该 tag 下的正式资产地址', expected.fileName + ' → ' + String(asset.url));
          }
          if (current.published?.giteeChecksumsOnly === true && expected.kind !== 'checksums') {
            if (asset.giteeUrl !== null || asset.giteeParts || asset.giteeIncomplete || !asset.giteeNote?.includes('未托管'))
              fail('未托管的包不能展示镜像下载链接', expected.fileName);
          } else if (asset.giteeIncomplete) {
            const part=asset.giteeIncomplete.first;
            if(asset.kind!=='portable'||asset.giteeIncomplete.reason!=='quota'||asset.giteeUrl!==null||asset.giteeParts||
               part?.name!==expected.fileName+'.001'||!Number.isSafeInteger(part.size)||part.size<=0||
               part.size>=expected.sizeBytes||!SHA256.test(part.sha256)||!String(asset.giteeNote).includes('不完整'))
              fail('便携镜像状态或已上传首卷无效',expected.fileName);
          } else if (!asset.giteeParts && String(asset.giteeUrl) !== GITEE_ASSET + expected.fileName) {
            fail('v' + CURRENT + ' Gitee 直链不是该 tag 下的正式资产地址', expected.fileName + ' → ' + String(asset.giteeUrl));
          }
          } else if (asset.url != null || asset.giteeUrl != null || asset.giteeParts) {
          fail('v' + CURRENT + ' 未上传的产物不应有下载直链', expected.fileName + ' → ' + String(asset.url));
        }
      });
      const published = current.published || {};
        if(!HOSTED && current.published!=null)fail('待发布版本不应标记为已托管',CURRENT);
      if (HOSTED && String(published.github) !== 'https://github.com/xydd945/TechWrite/releases/tag/' + CURRENT_TAG) {
        fail('v' + CURRENT + ' published.github 与版本号不一致', String(published.github));
      }
      if (HOSTED && String(published.gitee) !== 'https://gitee.com/wymvelyaten/tech-writer/releases/tag/' + CURRENT_TAG) {
        fail('v' + CURRENT + ' published.gitee 与版本号不一致', String(published.gitee));
      }
      if (problems.length === before) {
        pass(
          'v' + CURRENT + ' 发布状态',
            (HOSTED?'已发布':'已构建')+' v'+CURRENT+'，共 '+EXPECTED_ASSETS.length+' 项产物，名称、字节数和 SHA-256 均与清单匹配'
        );
      }
    }

    // Keep verified rollback links when history retention is requested.
    if (String(releases[0].version) !== CURRENT) {
      fail('站点首项与当前构建不符',versions.join('、'));
    } else if (releases.slice(1).some(r=>r.status==='available' &&
        (!r.published?.github || !r.assets.every(a=>a.url && a.sha256 && a.sizeBytes>0)))) {
      fail('历史版本缺少可核对的下载信息',versions.join('、'));
    } else {
      pass('当前版本与历史版本',versions.join('、'));
    }

    /* 4. 全局哈希与体积纪律 */
    let assetCount = 0;
    let hashed = 0;
    releases.forEach((release) => {
      (release.assets || []).forEach((asset) => {
        assetCount += 1;
        if (asset.sha256 !== null && asset.sha256 !== undefined) {
          hashed += 1;
          if (!SHA256.test(String(asset.sha256))) fail('SHA256 不是 64 位小写十六进制', asset.fileName);
        }
        if (asset.sizeBytes !== null && asset.sizeBytes !== undefined) {
          if (typeof asset.sizeBytes !== 'number' || !isFinite(asset.sizeBytes) || asset.sizeBytes <= 0) {
            fail('体积不是正整数', asset.fileName);
          }
        }
      });
    });
    pass('哈希/体积纪律', assetCount + ' 个产物条目，其中 ' + hashed + ' 个带真实 SHA256');
  }
}

/* 5. 内嵌快照与 releases.json 一致 */
const inlineMatch = html.match(/<script type="application\/json" id="releases-inline">([\s\S]*?)<\/script>/);
if (!inlineMatch) {
  fail('index.html 缺少 id="releases-inline" 的内嵌快照');
} else if (data) {
  let inline = null;
  try {
    inline = JSON.parse(inlineMatch[1]);
  } catch (err) {
    fail('内嵌快照无法解析', err.message);
  }
  if (inline) {
    if (canonicalJson(inline) === canonicalJson(data)) {
      pass('内嵌快照与 releases.json 一致', Buffer.byteLength(inlineMatch[1], 'utf8') + ' 字节');
    } else {
      fail('内嵌快照与 releases.json 不一致（内容漂移）', '请重新生成 index.html');
    }
  }
}

/* 6. 页面确实读取 releases.json（数据驱动） */
if (appJs.indexOf("'" + 'releases' + '.json' + "'") !== -1) {
  pass('app.js 读取 releases.json');
} else {
  fail('app.js 未引用 releases.json');
}
if (/<script src="app\.js"><\/script>/.test(html)) {
  pass('index.html 引用了本地 app.js');
} else {
  fail('index.html 未引用本地 app.js');
}
if (/<link rel="stylesheet" href="style\.css">/.test(html)) {
  pass('index.html 引用了本地 style.css');
} else {
  fail('index.html 未引用本地 style.css');
}

const mark=readSite('digwriter.svg').replace(/\r\n/g,'\n');
if (mark===readSite('../ui/assets/digwriter.svg').replace(/\r\n/g,'\n') &&
    html.includes('href="digwriter.svg"') && html.includes('src="digwriter.svg"') &&
    !/<(?:script|image|foreignObject)|\bhref=|url\(/i.test(mark)) {
  pass('页面图标与桌面程序使用相同的本地 SVG');
} else {
  fail('品牌图标丢失或不一致');
}

/* 7. 离线：site/ 下 html/css/js 不含任何网络地址或外部资源 */
const NEEDLE = 'ht' + 'tp';
const files = fs
  .readdirSync(siteDir)
  .filter((name) => /\.(html|css|js)$/i.test(name) && name !== path.basename(__filename));

/* 剔除 <a> 超链接与发布数据快照：它们是用户点击后才跳转的链接，不参与页面加载。 */
function linkFreeText(name, source) {
  if (!/\.html$/i.test(name)) return source;
  return source
    .replace(/<script type="application\/json" id="releases-inline">[\s\S]*?<\/script>/gi, '')
    .replace(/<a\b[^>]*>/gi, '<a>');
}

let external = [];
files.forEach((name) => {
  const text = linkFreeText(name, readSite(name));
  const lower = text.toLowerCase();
  if (lower.indexOf(NEEDLE) !== -1) external.push(name + ' 含网络地址片段');
  const urlRef = /\burl\s*\(\s*['"]?(?!data:)[^)]*\)/gi;
  const found = text.match(urlRef) || [];
  found.forEach((hit) => {
    if (hit.indexOf('data:') === -1 && hit.indexOf('#') === -1) external.push(name + ' 含 url() 资源：' + hit);
  });
});

/* 外部 script / link */
const attrPattern = new RegExp('<(' + 'script|link|img|iframe)[^>]*\\b(' + 'sr' + 'c|href)="([^"]+)"', 'gi');
let attr;
while ((attr = attrPattern.exec(html)) !== null) {
  const value = attr[3];
  if (value.indexOf('data:') === 0 || value.charAt(0) === '#') continue;
  if (value.indexOf('//') !== -1 || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    external.push('index.html 引用了外部地址：' + value);
  }
}
if (css.indexOf('@import') !== -1) external.push('style.css 使用了 @import');

if (external.length) {
  external.forEach((item) => fail('离线检查', item));
} else {
  pass('离线检查', files.length + ' 个文件无网络地址、无外部 script/style/字体/图片');
}

/* 输出 */
checks.forEach((item) => {
  console.log(['[ok]', item.name, item.detail ? '— ' + item.detail : ''].join(' ').trim());
});

if (problems.length) {
  console.log('');
  problems.forEach((item) => console.log('[失败] ' + item));
  console.log('\n共 ' + problems.length + ' 项失败');
  process.exit(1);
}

console.log('\n全部 ' + checks.length + ' 项检查通过');
