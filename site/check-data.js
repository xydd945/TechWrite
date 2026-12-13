#!/usr/bin/env node
/*
 * site/ 发布数据自检（开发用，不参与页面运行）
 *
 * 用法：node site/check-data.js
 *
 * 校验内容：
 *   1. site/releases.json 是合法 JSON，结构完整；
 *   2. 版本号唯一、按日期从新到旧、meta.latest 在列表内；
 *   3. 历史版本 v1.31.3 条目存在，构建状态与发布说明一致（已发布），4 项产物的文件名/体积/SHA256
 *      必须等于本文件登记的实测值；已上传的产物，其 GitHub 与 Gitee 直链必须是该 tag 下的正式资产地址（历史版本批量清理后允许 Gitee 直链归档，但必须带 giteeNote 归档说明；当前版本仍严格要求双直链），
 *      且 published 托管入口与版本号一致；v1.16.0 历史条目与其下载直链必须保留（旧版本仍可访问）；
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

    /* 3. 最新版本 v1.30.0：与发布说明 §3/§4、dist/SHA256SUMS-v1.30.0.txt 及 GitHub/Gitee Release 回读结果一致。
       下列每项数值都是实测值（Get-Item / Get-FileHash / gh release view / HEAD 请求），改数据必须同步核对，禁止占位或估算。 */
    const CURRENT = '1.31.3';
    const CURRENT_TAG = 'v' + CURRENT;
    const GH_ASSET = 'https://github.com/xydd945/TechWrite/releases/download/' + CURRENT_TAG + '/';
    const GITEE_ASSET = 'https://gitee.com/wymvelyaten/tech-writer/releases/download/' + CURRENT_TAG + '/';
    const EXPECTED_ASSETS = [
      { kind: 'installer', fileName: 'TechWriter_1.31.3_x64-setup.exe', sizeBytes: 36615047, sha256: '667a5e7f5d1fa27a9b2a5ce55942fe88412811d4af650926e131bf8d34da6d0f', uploaded: true },
      { kind: 'portable', fileName: 'TechWriter_1.31.3_x64-portable.zip', sizeBytes: 42621315, sha256: '986d8ef6492c9054424771fdfb38796c7cd248bd5a3faceca220f376e6e01474', uploaded: true },
      { kind: 'checksums', fileName: 'SHA256SUMS-v1.31.3.txt', sizeBytes: 284, sha256: 'edc3440c32181dbc641810f7f4e4535003bb56d1a73554dc02cfeaac8a63eb68', uploaded: true },
      { kind: 'binary', fileName: 'tech-writer.exe', sizeBytes: 36876288, sha256: 'c18e88a9303c8747919598acfd2c853b9d134ac65bebdfeb0c089be5262bb620', uploaded: false }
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
    } else if (current.status !== 'available' || current.statusLabel !== '已发布') {
      fail('v' + CURRENT + ' 构建状态与发布说明不一致', current.status + ' / ' + current.statusLabel);
    } else if (current.gitTag !== CURRENT_TAG) {
      fail('v' + CURRENT + ' 已发布却未登记正确的 gitTag', String(current.gitTag));
    } else if (String(current.date) !== '2026-12-08') {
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
          if (String(asset.giteeUrl) !== GITEE_ASSET + expected.fileName) {
            fail('v' + CURRENT + ' Gitee 直链不是该 tag 下的正式资产地址', expected.fileName + ' → ' + String(asset.giteeUrl));
          }
        } else if (asset.url !== null && asset.url !== undefined) {
          fail('v' + CURRENT + ' 未上传的产物不应有下载直链', expected.fileName + ' → ' + String(asset.url));
        }
      });
      const published = current.published || {};
      if (String(published.github) !== 'https://github.com/xydd945/TechWrite/releases/tag/' + CURRENT_TAG) {
        fail('v' + CURRENT + ' published.github 与版本号不一致', String(published.github));
      }
      if (String(published.gitee) !== 'https://gitee.com/wymvelyaten/tech-writer/releases/tag/' + CURRENT_TAG) {
        fail('v' + CURRENT + ' published.gitee 与版本号不一致', String(published.gitee));
      }
      if (problems.length === before) {
        pass(
          'v' + CURRENT + ' 发布状态',
          '已发布（tag ' + CURRENT_TAG + '；' + EXPECTED_ASSETS.length + ' 项产物的文件名/体积/SHA256 与实测一致；' +
            '安装版/便携版/SHA256SUMS 带 GitHub 与 Gitee 双直链）'
        );
      }
    }

    /* 3.2 上一版本仍可访问：v1.26.0 的发布信息与 GitHub 直链必须保留；
       Gitee 二进制允许在批量清理后归档（giteeUrl=null + giteeNote 说明），其它断言保持严格 */
    const previousRelease = releases.filter((item) => item.version === '1.26.0')[0];
    if (!previousRelease) {
      fail('缺少 v1.26.0 历史条目（上一版本应继续可下载）');
    } else if (
      previousRelease.status !== 'available' ||
      !Array.isArray(previousRelease.assets) ||
      previousRelease.assets.length !== 4
    ) {
      fail(
        'v1.26.0 历史条目被改动',
        String(previousRelease.status) + ' / ' + String(previousRelease.assets && previousRelease.assets.length) + ' 项产物'
      );
    } else if (!previousRelease.assets.some((asset) => asset.url)) {
      fail('v1.26.0 GitHub 直链缺失（历史条目应保留 GitHub 下载）');
    } else if (
      previousRelease.assets.some((asset) => !asset.giteeUrl) &&
      !previousRelease.assets.some((asset) => asset.giteeNote && String(asset.giteeNote).indexOf('已归档') !== -1)
    ) {
      fail('v1.26.0 Gitee 归档说明缺失（giteeUrl 为空时必须带 giteeNote）');
    } else {
      pass('v1.26.0 历史条目保留', '已发布；4 项产物含实测 SHA256/体积；GitHub 直链仍在，Gitee 二进制已归档并登记 giteeNote');
    }

    /* 3.3 旧版本仍可访问：v1.16.0 的发布信息与 GitHub 直链必须保留；
       Gitee 二进制允许在批量清理后归档（giteeUrl=null + giteeNote 说明），其它断言保持严格 */
    const previous = releases.filter((item) => item.version === '1.16.0')[0];
    if (!previous) {
      fail('缺少 v1.16.0 历史条目（旧版本应继续可下载）');
    } else if (previous.status !== 'available' || !Array.isArray(previous.assets) || previous.assets.length !== 3) {
      fail('v1.16.0 历史条目被改动', String(previous.status) + ' / ' + String(previous.assets && previous.assets.length) + ' 项产物');
    } else if (!previous.assets.some((asset) => asset.url)) {
      fail('v1.16.0 GitHub 直链缺失（历史条目应保留 GitHub 下载）');
    } else if (
      previous.assets.some((asset) => !asset.giteeUrl) &&
      !previous.assets.some((asset) => asset.giteeNote && String(asset.giteeNote).indexOf('已归档') !== -1)
    ) {
      fail('v1.16.0 Gitee 归档说明缺失（giteeUrl 为空时必须带 giteeNote）');
    } else {
      pass('v1.16.0 历史条目保留', '已发布；3 项产物含实测 SHA256/体积；GitHub 直链仍在，Gitee 二进制已归档并登记 giteeNote');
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
  const urlRef = /url\s*\(\s*['"]?(?!data:)[^)]*\)/gi;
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
