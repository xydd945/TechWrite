/*
 * DigWriter 发布页渲染脚本（纯本地，无外部依赖）
 *
 * 数据来源优先级：
 *   1) 非 file:// 打开时：直接读取同目录 releases.json（唯一数据源）；
 *   2) file:// 打开时：浏览器安全策略禁止脚本读取本地 JSON，改用 index.html 内的同源快照；
 *      快照与 releases.json 内容一致，由 site/check-data.js 校验。
 *
 * 约束：不打印致命错误到控制台，任何失败都以页面内提示呈现；不加载任何外部资源。
 */
(function () {
  'use strict';

  var DATA_FILE = 'releases.json';
  var INLINE_ID = 'releases-inline';

  /* 历史版本链接用的短名称：只用于已登记真实托管地址的产物 */
  var KIND_LABEL = {
    installer: '安装版',
    portable: '便携版',
    checksums: '校验值',
    binary: '可执行文件'
  };

  var state = {
    source: 'none',
    latestVersion: null,
    versionCount: 0,
    status: 'loading',
    rendered: false,
    problems: []
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function el(tag, className, value) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined && value !== null) node.textContent = String(value);
    return node;
  }

  function append(parent) {
    for (var i = 1; i < arguments.length; i += 1) {
      var child = arguments[i];
      if (child) parent.appendChild(child);
    }
    return parent;
  }

  function badge(status, label) {
    return el('span', 'badge badge-' + (status || 'unknown'), label || status || '未知');
  }

  function formatSize(bytes) {
    if (typeof bytes !== 'number' || !isFinite(bytes) || bytes <= 0) return null;
    if (bytes < 1024) return bytes + ' B';
    var kb = bytes / 1024;
    if (kb < 1024) return kb.toFixed(1) + ' KB';
    return (kb / 1024).toFixed(2) + ' MB';
  }

  function readInlineSnapshot() {
    var holder = byId(INLINE_ID);
    if (!holder) return null;
    try {
      return JSON.parse(holder.textContent);
    } catch (err) {
      state.problems.push('内嵌快照解析失败');
      return null;
    }
  }

  function loadFromJsonFile() {
    return fetch(DATA_FILE, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('状态码 ' + res.status);
      return res.json();
    });
  }

  function renderNotice(message, tone) {
    var box = byId('notice');
    if (!box) return;
    clear(box);
    if (!message) {
      box.hidden = true;
      return;
    }
    box.className = 'notice notice-' + (tone || 'info');
    box.appendChild(el('span', 'notice-icon', tone === 'warn' ? '!' : 'i'));
    box.appendChild(el('span', 'notice-text', message));
    box.hidden = false;
  }

  function renderChips(data) {
    var latest = data.meta && data.meta.latest;
    var latestRelease = findRelease(data.releases, latest);
    var chipLatest = byId('chip-latest');
    if (chipLatest) {
      chipLatest.textContent = '最新版本 v' + latest + (latestRelease ? ' · ' + latestRelease.statusLabel : '');
      chipLatest.className = 'chip chip-strong';
    }
    var chipCount = byId('chip-count');
    if (chipCount) chipCount.textContent = '共 ' + data.releases.length + ' 个版本';
    var chipSource = byId('chip-source');
    if (chipSource) {
      chipSource.textContent = state.source === 'file'
        ? '数据源：releases.json'
        : '数据源：内嵌同源快照（file:// 限制）';
    }
  }

  function findRelease(list, version) {
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].version === version) return list[i];
    }
    return null;
  }

  function metaLine(release) {
    var parts = ['发布日期 ' + release.date];
    if (release.channel) parts.push(release.channel === 'stable' ? '稳定渠道' : release.channel);
    parts.push(release.gitTag ? 'git tag ' + release.gitTag : '尚无 git tag');
    return parts.join(' · ');
  }

  function downloadLink(url,text) {
    const a=el('a','asset-link',text);
    a.href=url;
    a.target='_blank';
    a.rel='noreferrer noopener';
    return a;
  }

  // Render inline filenames and links to independently hosted release
  // assets. Reuse the verified repository path, including for older packs.
  function highlightItem(line,release) {
    const item=el('li'),source=String(line);
    const base=(release.published?.githubAssets||'').replace(/v\d+\.\d+\.\d+\/$/,'');
    const syntax=/`([^`\n]+)`|\[([^\]\n]+)\]\(([^()\s]+)\)/g;
    let at=0;
    for(const part of source.matchAll(syntax)){
      item.append(source.slice(at,part.index));
      if(part[1])item.append(el('code',null,part[1]));
      else if(base&&part[3].startsWith(base)&&
              /^v\d+\.\d+\.\d+\/[\w.-]+$/.test(part[3].slice(base.length)))
        item.append(downloadLink(part[3],part[2]));
      else item.append(part[2]);
      at=part.index+part[0].length;
    }
    item.append(source.slice(at));
    return item;
  }

  async function fileHash(file) {
    const bytes=await file.arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }

  function volumeControls(asset) {
    const volumes=asset.giteeParts,kind=asset.kind==='portable'?'便携版':'安装版';
    const panel=el('section','volume-controls');
    const group=el('div','volume-links');
    append(panel,el('h4',null,'从 Gitee 获取完整'+kind),
      el('p',null,'下载这一组的所有分卷，再一起选中它们。浏览器在本地合并和校验，文件不会上传。'));
    for (const p of volumes) {
      const code=p.name.slice(-3);
      const link=downloadLink(p.url,'分卷 '+code+' · '+(p.size/1048576).toFixed(2).replace(/\.00$/,'')+' MiB');
      link.title=p.name;
      group.appendChild(link);
    }
    const open=el('button','volume-pick','选择分卷并校验');
    open.type='button';
    const input=el('input','volume-input');
    input.type='file';
    input.multiple=true;
    input.hidden=true;
    input.accept=volumes.map(p=>'.'+p.name.slice(-3)).join(',');
    const status=el('p','volume-status');
    status.setAttribute('role','status');
    const save=el('a','volume-save','保存完整'+kind);
    save.hidden=true;
    save.download=asset.fileName;
    function release() {
      if(save.hasAttribute('href'))URL.revokeObjectURL(save.href);
      save.removeAttribute('href');
      save.hidden=true;
    }
    window.addEventListener('pagehide',release);
    open.onclick=()=>input.click();
    input.addEventListener('change',async()=>{
      if(open.disabled)return;
      const files=Array.from(input.files);
      input.value='';
      if(!files.length)return;
      release();
      if(files.length!==volumes.length || files.reduce((n,f)=>n+f.size,0)!==asset.sizeBytes) {
        status.textContent='需要本版本全部 '+volumes.length+' 个分卷，请核对文件数量和大小。';
        return;
      }
      open.disabled=true;
      status.textContent='正在核对各分卷的 SHA-256…';
      try {
        const ordered=[];
        for(const file of files){
          const hash=await fileHash(file);
          const index=volumes.findIndex((p,i)=>!ordered[i] && p.size===file.size && p.sha256===hash);
          if(index===-1) throw Error('volume');
          ordered[index]=file;
        }
        const blob=new Blob(ordered,{type:'application/octet-stream'});
        if(blob.size!==asset.sizeBytes || await fileHash(blob)!==asset.sha256)throw Error('merged');
        save.href=URL.createObjectURL(blob);
        save.hidden=false;
        status.textContent='校验通过，合并后的 SHA-256 与完整文件一致。';
      } catch {
        release();
        status.textContent='校验失败。请确认文件属于同一版本且下载完整，再重新选择。';
      } finally {open.disabled=false;}
    });
    append(group,open,input,save);
    append(panel,group,status);
    if(!window.crypto?.subtle){
      open.disabled=true;
      status.textContent='此浏览器不支持本地摘要校验。请按发布说明中的命令合并并核对。';
    }
    return panel;
  }

  function assetTable(release) {
    var table = el('table', 'assets');
    var caption = el('caption', 'sr-only', 'v' + release.version + ' 产物清单');
    append(table, caption);

    var thead = el('thead');
    var headRow = el('tr');
    ['产物', '文件名', '下载', '状态', 'SHA256', '体积'].forEach(function (name) {
      headRow.appendChild(el('th', null, name));
    });
    append(thead, headRow);
    append(table, thead);

    var tbody = el('tbody');
    (release.assets || []).forEach(function (asset) {
      var row = el('tr');
      row.appendChild(el('td', 'cell-kind', asset.label || asset.kind));

      var nameCell = el('td', 'cell-file');
      nameCell.appendChild(el('code', null, asset.fileName || '—'));
      if (asset.fileNameConfidence === 'expected') {
        nameCell.appendChild(el('span', 'hint-inline', '（文件名按既有命名规则预期，构建后以实际输出为准）'));
      }
      if (asset.note) nameCell.appendChild(el('span', 'cell-note', asset.note));
      row.appendChild(nameCell);

      /* 只有登记了真实托管地址（url）才渲染下载链接；未上传的产物显示占位文字，
         避免页面给出不存在的直链。 */
      var linkCell = el('td', 'cell-download');
      if (asset.url) {
        var link = el('a','asset-link','GitHub');
        link.setAttribute('href', asset.url);
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noreferrer noopener');
        linkCell.appendChild(link);
      }
      if (asset.giteeUrl) {
        var gitee = el('a', 'asset-link', 'Gitee');
        gitee.setAttribute('href', asset.giteeUrl);
        gitee.setAttribute('target', '_blank');
        gitee.setAttribute('rel', 'noreferrer noopener');
        linkCell.appendChild(document.createTextNode(' '));
        linkCell.appendChild(gitee);
      }
      if(asset.giteeParts)linkCell.appendChild(el('span','cell-note','Gitee 分卷见上方'));
      if(asset.giteeIncomplete)linkCell.appendChild(el('span','cell-note','Gitee 缺卷，请使用 GitHub 完整包'));
      if (!asset.url && !asset.giteeUrl) {
        linkCell.appendChild(el('span', 'muted', asset.status === 'pending-build' ? '待构建' : '未上传'));
      }
      row.appendChild(linkCell);

      var statusCell = el('td');
      statusCell.appendChild(badge(asset.status, asset.statusLabel));
      row.appendChild(statusCell);

      var hashCell = el('td', 'cell-mono');
      if (asset.sha256) {
        hashCell.appendChild(el('code', 'hash', asset.sha256));
      } else if (asset.status === 'pending-build') {
        hashCell.appendChild(el('span', 'muted', '待构建后计算'));
      } else {
        hashCell.appendChild(el('span', 'muted', '未记录'));
      }
      row.appendChild(hashCell);

      var sizeCell = el('td', 'cell-mono');
      var size = formatSize(asset.sizeBytes);
      if (size) {
        sizeCell.appendChild(el('span', null, size));
      } else if (asset.status === 'pending-build') {
        sizeCell.appendChild(el('span', 'muted', '待构建后测量'));
      } else {
        sizeCell.appendChild(el('span', 'muted', '未记录'));
      }
      row.appendChild(sizeCell);

      append(tbody, row);
    });
    append(table, tbody);
    return table;
  }

  function definitionList(items) {
    var dl = el('dl', 'facts');
    items.forEach(function (item) {
      append(dl, el('dt', null, item.label), el('dd', null, item.value));
    });
    return dl;
  }

  function renderLatest(data, release) {
    var host = byId('latest-body');
    if (!host) return;
    clear(host);
    host.className = '';

    var card = el('article', 'card card-latest');

    var head = el('div', 'card-head');
    var titleWrap = el('div');
    append(titleWrap,
      el('p', 'kicker', '最新版本'),
      append(el('h3', 'card-title'),
        el('span', 'version', 'v' + release.version),
        badge(release.status, release.statusLabel)),
      el('p', 'meta-line', metaLine(release)));
    append(head, titleWrap);
    append(card, head);

    append(card, el('p', 'summary', release.summary));

    const downloads=el('div','download-bar');
    for(const asset of release.assets || []) {
      if(asset.url)downloads.appendChild(downloadLink(asset.url,asset.kind==='installer'?'下载安装版 · Windows x64':KIND_LABEL[asset.kind]));
    }
    if(downloads.children.length)append(card,downloads);
    for(const asset of release.assets||[])if(asset.giteeParts)append(card,volumeControls(asset));

    if (release.highlights && release.highlights.length) {
      append(card, el('h4', null, '变更摘要'));
      var ul = el('ul', 'highlights');
      release.highlights.forEach(function (line) {
        ul.appendChild(highlightItem(line,release));
      });
      append(card, ul);
    }

    append(card, el('h4', null, '产物与校验值'));
    if (release.assets && release.assets.length) {
      var tableWrap = el('div', 'table-wrap');
      tableWrap.appendChild(assetTable(release));
      append(card, tableWrap);
    } else {
      append(card, el('p', 'hint', '本版本没有登记的产物条目。'));
    }
    if (release.assetNote) append(card, el('p', 'hint', release.assetNote));

    if (release.verification && release.verification.length) {
      append(card, el('h4', null, '验收与验证'));
      append(card, definitionList(release.verification.map(function (item) {
        return { label: item.label, value: item.value };
      })));
    }

    if (release.knownIssues && release.knownIssues.length) {
      append(card,el('h4',null,'兼容性与已知限制'));
      var issueList = el('ul', 'issues');
      release.knownIssues.forEach(function (issue) {
        var li = el('li');
        if(typeof issue==='string'){
          append(li,el('p','issue-text',issue));
          issueList.appendChild(li);
          return;
        }
        append(li,
          el('span', 'issue-id', issue.id),
          el('span', 'issue-sev', '严重度：' + issue.severity),
          el('span', 'issue-block', issue.blocking ? '阻断' : '非阻断'),
          el('span', 'issue-loc', issue.location),
          el('p', 'issue-text', issue.summary));
        issueList.appendChild(li);
      });
      append(card, issueList);
    }

    if (release.references && release.references.length) {
      append(card, el('h4', null, '可核对文件'));
      var refs = el('ul', 'refs');
      release.references.forEach(function (ref) {
        var li = el('li');
        append(li, el('span', 'ref-label', ref.label + '：'), el('code', null, ref.path));
        refs.appendChild(li);
      });
      append(card, refs);
    }

    append(host, card);
  }

  function renderHistory(data) {
    var host = byId('history-body');
    if (!host) return;
    clear(host);

    var latest = data.meta && data.meta.latest;
    var seen = 0;
    data.releases.forEach(function (release) {
      if (release.version === latest) return;
      seen += 1;

      var card = el('article', 'card rel');
      var head = el('header', 'rel-head');
      var left = el('div', 'rel-title');
      append(left, el('h3', null, 'v' + release.version), badge(release.status, release.statusLabel));
      var right = el('div', 'rel-side');
      append(right, el('span', 'rel-date', release.date));
      if (release.gitTag) append(right, el('code', 'rel-tag', release.gitTag));
      append(head, left, right);
      append(card, head);

      append(card, el('p', 'summary', release.summary));

      if (release.highlights && release.highlights.length) {
        var ul = el('ul', 'highlights compact');
        release.highlights.forEach(function (line) {
          ul.appendChild(highlightItem(line,release));
        });
        append(card, ul);
      }
      if (release.assetNote) append(card, el('p', 'hint', release.assetNote));

      /* 已发布的历史版本：把核验过的 Release 直链继续暴露出来，避免旧版本随「最新版本」换代而失去入口。 */
      var downloadLinks = (release.assets || []).filter(function (asset) {
        return asset.url || asset.giteeUrl || asset.giteeParts;
      });
      if (downloadLinks.length) {
        var linksLine = el('p', 'rel-links');
        linksLine.appendChild(el('span', 'rel-links-label', '下载：'));
        downloadLinks.forEach(function (asset) {
          var shortLabel = KIND_LABEL[asset.kind] || asset.fileName;
          if (asset.url) {
            var ghLink = el('a', 'asset-link', shortLabel + ' · GitHub');
            ghLink.setAttribute('href', asset.url);
            ghLink.setAttribute('target', '_blank');
            ghLink.setAttribute('rel', 'noreferrer noopener');
            linksLine.appendChild(ghLink);
          }
          if(asset.giteeParts){
            for(const p of asset.giteeParts)
              linksLine.appendChild(downloadLink(p.url,shortLabel+' · Gitee '+p.name.slice(-3)));
          }
          if (asset.giteeUrl) {
            var giteeLink = el('a', 'asset-link', shortLabel + ' · Gitee');
            giteeLink.setAttribute('href', asset.giteeUrl);
            giteeLink.setAttribute('target', '_blank');
            giteeLink.setAttribute('rel', 'noreferrer noopener');
            linksLine.appendChild(giteeLink);
          }
        });
        append(card, linksLine);
      }

      append(host, card);
    });

    if (!seen) {
      append(host, el('p', 'hint', '没有历史版本记录。'));
    }
  }

  function renderAbout(data) {
    var host = byId('about-body');
    if (!host) return;
    clear(host);

    var meta = data.meta || {};
    var conventions = meta.conventions || {};

    var grid = el('div', 'about-grid');

    var sourceCard = el('article', 'card');
    append(sourceCard, el('h3', null, '数据来源'));
    var list = el('ul', 'sources');
    (meta.dataSources || []).forEach(function (item) {
      var li = el('li');
      append(li, el('code', 'source-name', item.name), el('span', 'source-use', item.use));
      list.appendChild(li);
    });
    append(sourceCard, list);
    append(sourceCard, el('p', 'hint', '数据文件：site/' + DATA_FILE + ' · 生成日期：' + (meta.generatedAt || '未记录')));

    var ruleCard = el('article', 'card');
    append(ruleCard, el('h3', null, '填写约定'));
    var rules = [
      { label: '哈希与体积', value: conventions.hashPolicy },
      { label: '文件名', value: conventions.fileNamePolicy },
      { label: '离线', value: conventions.offlinePolicy },
      { label: '状态含义', value: conventions.statusPolicy }
    ].filter(function (rule) {
      return rule.value;
    });
    append(ruleCard, definitionList(rules));

    append(grid, sourceCard, ruleCard);
    append(host, grid);
  }

  function render(data) {
    var releases = (data && data.releases) || [];
    var latestVersion = (data.meta && data.meta.latest) || (releases[0] && releases[0].version);
    var latestRelease = findRelease(releases, latestVersion);

    renderChips(data);
    if (latestRelease) {
      renderLatest(data, latestRelease);
    } else {
      var host = byId('latest-body');
      if (host) {
        clear(host);
        host.appendChild(el('p', 'hint', '数据中未找到 meta.latest 对应的版本条目。'));
      }
    }
    renderHistory(data);
    renderAbout(data);

    state.latestVersion = latestVersion;
    state.versionCount = releases.length;
    state.status = 'ready';
    state.rendered = true;
    document.documentElement.setAttribute('data-data-source', state.source);
    document.documentElement.setAttribute('data-rendered', 'true');
    window.__TW_SITE__ = state;
  }

  function fail(message) {
    state.status = 'error';
    state.problems.push(message);
    var host = byId('latest-body');
    if (host) {
      clear(host);
      host.appendChild(el('p', 'hint', '未能渲染发布数据。'));
    }
    renderNotice(message, 'warn');
    document.documentElement.setAttribute('data-rendered', 'false');
    window.__TW_SITE__ = state;
  }

  function start() {
    var inline = readInlineSnapshot();
    var isFile = window.location && window.location.protocol === 'file:';

    if (isFile) {
      state.source = 'inline-file';
      if (!inline) {
        fail('以 file:// 打开，但内嵌快照不可用；无法渲染发布数据。');
        return;
      }
      render(inline);
      renderNotice(
        '当前以 file:// 直接打开：浏览器安全策略禁止脚本读取本地 JSON，页面改用与 ' + DATA_FILE +
        ' 内容一致的内嵌同源快照（可用 node site/check-data.js 复核两者是否一致）。' +
        '把 site/ 交给任意静态站点服务后，本页会直接读取 ' + DATA_FILE + '。',
        'info'
      );
      return;
    }

    state.source = 'file';
    loadFromJsonFile().then(function (data) {
      render(data);
      renderNotice('', 'info');
    }).catch(function (err) {
      if (inline) {
        state.source = 'inline-fallback';
        render(inline);
        renderNotice('读取 ' + DATA_FILE + ' 失败（' + (err && err.message ? err.message : '未知原因') +
          '），已回退到内嵌同源快照。', 'warn');
      } else {
        fail('读取 ' + DATA_FILE + ' 失败，且没有可用的内嵌快照。');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
