/* Global CSL reference library + Pandoc citations.
 *
 * The library itself lives in <workspace>/.digwriter/library.db (Rust side).
 * This module is the browser-side boundary:
 *   - loads items through refs_* commands;
 *   - turns [@key] / [@key, p. 12] into citeproc HTML;
 *   - emits a bibliography section on render only (never writes it to Markdown).
 */
(function () {
  'use strict';
  var SF = window.SF = window.SF || {};

  var STORAGE_STYLE = 'sf-ref-style';
  var STYLES = {
    'gb-t-7714-2015-numeric': {
      id: 'gb-t-7714-2015-numeric',
      label: 'GB/T 7714—2015',
      path: 'vendor/gb-t-7714-2015-numeric.csl',
      locale: 'zh-CN',
      title: '参考文献'
    },
    ieee: { id: 'ieee', label: 'IEEE', path: 'vendor/ieee.csl', locale: 'en-US', title: 'References' },
    apa: { id: 'apa', label: 'APA 7', path: 'vendor/apa.csl', locale: 'en-US', title: 'References' }
  };
  var STYLE_ORDER = ['gb-t-7714-2015-numeric', 'ieee', 'apa'];

  var state = {
    loaded: false,
    loading: null,
    items: [],
    byKey: Object.create(null),
    byId: Object.create(null),
    version: 0,
    error: '',
    libraries: [],
    activeLibraryId: '',
    styleId: readStoredStyle(),
    styleXml: Object.create(null),
    localeXml: Object.create(null)
  };

  function readStoredStyle() {
    try {
      var value = localStorage.getItem(STORAGE_STYLE);
      if (value && STYLES[value]) return value;
    } catch (e) {}
    return 'gb-t-7714-2015-numeric';
  }
  function storeStyle(id) {
    try { localStorage.setItem(STORAGE_STYLE, id); } catch (e) {}
  }
  function styleInfo() {
    return STYLES[state.styleId] || STYLES['gb-t-7714-2015-numeric'];
  }
  function styleOptions() {
    return STYLE_ORDER.map(function (id) { return STYLES[id]; });
  }
  function escape(text) {
    if (SF.escapeHtml) return SF.escapeHtml(String(text == null ? '' : text));
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function api() { return SF.api; }

  function sortItems(items) {
    items.sort(function (a, b) {
      var ay = Number(a && a.year) || 0;
      var by = Number(b && b.year) || 0;
      if (ay !== by) return by - ay;
      return String((a && a.citationKey) || '').localeCompare(String((b && b.citationKey) || ''));
    });
    return items;
  }

  function setItems(items, bump) {
    state.items = sortItems((items || []).filter(Boolean).slice());
    state.byKey = Object.create(null);
    state.byId = Object.create(null);
    state.items.forEach(function (item) {
      if (!item) return;
      var key = String(item.citationKey || '').trim();
      if (key) state.byKey[key.toLowerCase()] = item;
      if (item.id) state.byId[item.id] = item;
    });
    if (bump !== false) state.version++;
  }

  let workspaceRoot='', generation=0;
  function resetLibrary(root) {
    workspaceRoot=root;
    generation++;
    state.loaded=false;
    state.loading=null;
    state.libraries=[];
    state.activeLibraryId=state.error='';
    setItems([]);
  }
  function checkScope(token) {
    if (generation!==token) throw Error('已切换工作区，文献库操作已停止');
  }

  function ensureLoaded(force) {
    if (state.loaded && !force) return Promise.resolve(state.items);
    if (state.loading) return state.loading;
    var bridge = api();
    if (!bridge || !bridge.refsBootstrap || !bridge.refsList) {
      state.loaded = true;
      state.error = '文献库 API 不可用';
      return Promise.resolve(state.items);
    }
    // A late result (or error) must not replace the next workspace's
    // reference list, or clear its pending load.
    const token=generation;
    const task=Promise.resolve().then(async()=>{
      if (state.loading!==task) return [];
      await bridge.refsBootstrap();
      if (state.loading!==task) return [];
      const result=await bridge.refsLibraries?.();
      if (state.loading!==task) return [];
      const libs=result?.libraries?.length ? result.libraries : [{ id:'default', name:'默认文献库', count:0 }];
      const id=libs.some(lib=>lib.id===state.activeLibraryId) ? state.activeLibraryId : libs[0].id;
      const rows=await bridge.refsList('','',id);
      if (state.loading!==task) return [];
      state.libraries=libs;
      state.activeLibraryId=id;
      setItems(rows?.items || []);
      state.loaded=true;
      state.error='';
      return state.items;
    }).catch(err=>{
      if (generation!==token || state.loading!==task) return [];
      state.loaded=false;
      state.error=err?.message || String(err);
      state.version++;
      return state.items;
    }).finally(()=>{ if (state.loading===task) state.loading=null; });
    state.loading=task;
    return task;
  }

  function items() { return state.items.slice(); }
  function itemByKey(key) {
    return state.byKey[String(key || '').trim().toLowerCase()] || null;
  }
  function itemById(id) { return state.byId[id] || null; }
  function version() { return state.version; }
  function cacheToken() { return state.version + ':' + state.styleId; }
  function lastError() { return state.error; }

  function itemTitle(item) {
    if (!item) return '';
    return String(item.title || item.name || item.note || item.citationKey || '').trim();
  }
  function itemYear(item) {
    if (!item) return '';
    var issued = item.issued;
    if (issued && issued['date-parts'] && issued['date-parts'][0]) {
      var y = issued['date-parts'][0][0];
      if (y) return String(y);
    }
    return item.year ? String(item.year) : '';
  }
  function authorPart(author) {
    if (!author) return '';
    if (typeof author === 'string') return author.trim();
    if (author.literal) return String(author.literal).trim();
    var family = String(author.family || '').trim();
    var given = String(author.given || '').trim();
    if (family && given) return family + ', ' + given;
    return family || given;
  }
  function authorText(item) {
    if (!item) return '';
    var list = item.author;
    if (!Array.isArray(list)) return String(list || item.authors || '').trim();
    return list.map(authorPart).filter(Boolean).join('; ');
  }
  function itemMeta(item) {
    return [authorText(item), itemYear(item), item['container-title'] || item.container || '']
      .filter(Boolean).join(' · ');
  }

  function parseAuthors(value) {
    return String(value || '').split(/[;；]/).map(function (part) {
      var text = part.trim();
      if (!text) return null;
      var comma = text.indexOf(',');
      if (comma > 0) {
        return { family: text.slice(0, comma).trim(), given: text.slice(comma + 1).trim() };
      }
      return { family: text };
    }).filter(function (author) {
      return author && (author.family || author.given);
    });
  }
  function issueYear(value) {
    var year = parseInt(value, 10);
    if (!year || year < 0 || year > 3000) return null;
    return { 'date-parts': [[year]] };
  }
  function splitTags(value) {
    return String(value || '').split(/[，,]/).map(function (tag) { return tag.trim(); })
      .filter(Boolean);
  }
  function cleanKey(value) {
    return String(value || '').trim()
      .replace(/[^0-9A-Za-z_:.\-\u4e00-\u9fff]/g, '')
      .slice(0, 64);
  }
  function firstAscii(value) {
    var text = String(value || '').normalize ? String(value || '').normalize('NFKD') : String(value || '');
    var ascii = text.replace(/[\u0300-\u036f]/g, '').replace(/[^0-9A-Za-z]/g, '').toLowerCase();
    return ascii;
  }
  function makeKey(item, editingId) {
    var author = (item.author && item.author[0] && item.author[0].family) || '';
    var base = firstAscii(author) || 'ref';
    var year = itemYear(item).replace(/\D/g, '');
    var candidate = (base + year).slice(0, 48) || 'ref';
    var used = Object.create(null);
    state.items.forEach(function (other) {
      if (other && other.id !== editingId) used[String(other.citationKey || '').toLowerCase()] = true;
    });
    if (!used[candidate.toLowerCase()]) return candidate;
    for (var i = 2; i < 1000; i++) {
      var next = candidate + i;
      if (!used[next.toLowerCase()]) return next;
    }
    return 'ref' + Date.now();
  }

  function normalizeForSave(item) {
    var out = {};
    Object.keys(item || {}).forEach(function (key) { out[key] = item[key]; });
    out.type = String(out.type || 'document');
    out.title = String(out.title || '').trim();
    out.citationKey = cleanKey(out.citationKey) || makeKey(out, out.id || '');
    out.libraryId = out.libraryId || state.activeLibraryId || 'default';
    out.author = Array.isArray(out.author) ? out.author : [];
    if (out.tags && !Array.isArray(out.tags)) out.tags = splitTags(out.tags);
    return out;
  }

  function saveItem(item) {
    var bridge = api();
    if (!bridge || !bridge.refsUpsert) return Promise.reject(new Error('文献库 API 不可用'));
    var payload = normalizeForSave(item);
    const token=generation;
    return bridge.refsUpsert(payload).then(function (result) {
      checkScope(token);
      var saved = (result && result.item) || payload;
      var oldId = payload.id;
      var found = -1;
      for (var i = 0; i < state.items.length; i++) {
        if ((oldId && state.items[i].id === oldId) ||
            state.items[i].id === saved.id ||
            state.items[i].citationKey === saved.citationKey) {
          found = i;
          break;
        }
      }
      if (found >= 0) state.items[found] = saved;
      else state.items.push(saved);
      setItems(state.items);
      return saved;
    });
  }

  function removeItem(id) {
    var bridge = api();
    if (!bridge || !bridge.refsDelete) return Promise.reject(new Error('文献库 API 不可用'));
    const token=generation;
    return bridge.refsDelete(id).then(function () {
      checkScope(token);
      setItems(state.items.filter(function (item) { return item.id !== id; }));
    });
  }

  function splitCitationParts(value) {
    var parts = [];
    var start = 0;
    var text = String(value || '');
    for (var i = 0; i < text.length; i++) {
      if (text.charAt(i) === ';') {
        parts.push(text.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(text.slice(start));
    return parts;
  }

  var LOCATOR_LABELS = {
    p: 'page', pp: 'page', page: 'page', pages: 'page',
    ch: 'chapter', chapter: 'chapter',
    sec: 'section', section: 'section',
    fig: 'figure', figure: 'figure',
    para: 'paragraph', paragraph: 'paragraph',
    vol: 'volume', volume: 'volume',
    ed: 'edition', edition: 'edition'
  };
  function parseCitePart(part) {
    var text = String(part || '').trim();
    if (!text) return null;
    var match = /^([\s\S]*?)(-?)@([A-Za-z0-9_][A-Za-z0-9_:.\-\u4e00-\u9fff]*)([\s\S]*)$/.exec(text);
    if (!match) return null;
    var prefix = match[1].replace(/\s+$/, '');
    var suppress = match[2] === '-';
    var key = match[3];
    var rest = match[4] || '';
    var locator = '';
    var label = '';
    var suffix = '';
    if (rest) {
      var loc = /^\s*,\s*(?:(p{1,2}|pages?|page|chapters?|chapter|ch|sections?|section|sec|figures?|figure|fig|paragraphs?|paragraph|para|volumes?|volume|vol|editions?|edition|ed)\.?\s*)?([0-9][0-9A-Za-z.\-–—]*)([\s\S]*)$/i.exec(rest);
      if (loc) {
        label = LOCATOR_LABELS[String(loc[1] || 'p').toLowerCase()] || 'page';
        locator = loc[2];
        suffix = String(loc[3] || '').replace(/^\s*,?\s*/, '').trim();
      } else {
        suffix = rest.replace(/^\s*,\s*/, '').trim();
      }
    }
    return {
      key: key,
      prefix: prefix,
      suffix: suffix,
      locator: locator,
      label: label,
      suppressAuthor: suppress
    };
  }
  function parseCluster(content) {
    var cites = [];
    splitCitationParts(content).forEach(function (part) {
      var cite = parseCitePart(part);
      if (cite) cites.push(cite);
    });
    return cites;
  }

  function transformPlain(text, clusters) {
    var re = /\[([^\[\]\n]*@[^\[\]\n]*)\]/g;
    var out = '';
    var last = 0;
    var match;
    while ((match = re.exec(text))) {
      var at = match.index;
      if ((at > 0 && text.charAt(at - 1) === '!') ||
          (text.charAt(re.lastIndex) === '(')) {
        continue;
      }
      var cites = parseCluster(match[1]);
      if (!cites.length) continue;
      var token = '@@SFCITE' + clusters.length + '@@';
      clusters.push({ raw: match[0], cites: cites, token: token });
      out += text.slice(last, at) + token;
      last = re.lastIndex;
    }
    return out + text.slice(last);
  }

  function transformInline(text, clusters) {
    var re = /(`+)([\s\S]*?)\1/g;
    var out = '';
    var last = 0;
    var match;
    while ((match = re.exec(text))) {
      out += transformPlain(text.slice(last, match.index), clusters);
      out += match[0];
      last = re.lastIndex;
    }
    out += transformPlain(text.slice(last), clusters);
    return out;
  }

  /* 旧版把引用标记当作普通文本写回时，Turndown 会把方括号转义：
     \[@key\] 或 [@key\]。这里先还原成标准 [@key]，再交给 transformInline。 */
  function unescapeCitationMarkers(line) {
    return String(line == null ? '' : line)
      .replace(/\\\[(@[^\\\]\n]*?)\\\]/g, '[$1]')
      .replace(/(^|[^\\])\[(@[^\\\]\n]*?)\\\]/g, '$1[$2]')
      .replace(/\\\[(@[^\\\]\n]*?)\]/g, '[$1]');
  }

  function preprocess(md) {
    var clusters = [];
    var lines = String(md == null ? '' : md).split('\n');
    var out = [];
    var inFence = false;
    lines.forEach(function (line) {
      if (/^\s*(```+|~~~+)/.test(line)) {
        inFence = !inFence;
        out.push(line);
        return;
      }
      out.push(inFence ? line : transformInline(unescapeCitationMarkers(line), clusters));
    });
    return { md: out.join('\n'), clusters: clusters };
  }

  function loadText(path) {
    return fetch(path, { cache: 'force-cache' }).then(function (response) {
      if (!response.ok) throw new Error('无法加载 ' + path + ' (' + response.status + ')');
      return response.text();
    });
  }
  function loadStyleXml(info) {
    if (state.styleXml[info.id]) return Promise.resolve(state.styleXml[info.id]);
    return loadText(info.path).then(function (text) {
      state.styleXml[info.id] = text;
      return text;
    });
  }
  function loadLocaleXml(locale) {
    if (state.localeXml[locale]) return Promise.resolve(state.localeXml[locale]);
    var file = locale === 'zh-CN' ? 'vendor/locales-zh-CN.xml' : 'vendor/locales-en-US.xml';
    return loadText(file).then(function (text) {
      state.localeXml[locale] = text;
      return text;
    });
  }

  function cslItem(item) {
    var out = {};
    Object.keys(item || {}).forEach(function (key) { out[key] = item[key]; });
    out.id = item.id;
    return out;
  }

  function citationItem(cite, item) {
    var out = { id: item.id };
    if (cite.prefix) out.prefix = cite.prefix;
    if (cite.suffix) out.suffix = cite.suffix;
    if (cite.locator) out.locator = cite.locator;
    if (cite.label) out.label = cite.label;
    if (cite.suppressAuthor) out['suppress-author'] = true;
    return out;
  }

  function renderClusters(clusters, style) {
    var info = STYLES[style] || STYLES['gb-t-7714-2015-numeric'];
    if (!window.CSL && SF.features) {
      return SF.features.load('cite').then(function () {
        if (!window.CSL) throw new Error('citeproc-js 未加载');
        return renderClusters(clusters, style);
      });
    }
    if (!window.CSL || typeof window.CSL.Engine !== 'function') {
      return Promise.reject(new Error('citeproc-js 未加载'));
    }
    return Promise.all([loadStyleXml(info), loadLocaleXml(info.locale)]).then(function (parts) {
      var styleXml = parts[0];
      var localeXml = parts[1];
      var byId = Object.create(null);
      state.items.forEach(function (item) {
        if (item.id) byId[item.id] = cslItem(item);
      });
      var engine = new window.CSL.Engine({
        retrieveLocale: function () { return localeXml; },
        retrieveItem: function (id) { return byId[id]; }
      }, styleXml, info.locale);
      engine.setOutputFormat('html');

      var tokenHtml = Object.create(null);
      for (var i = 0; i < clusters.length; i++) {
        var cluster = clusters[i];
        var citationItems = [];
        var missing = [];
        cluster.cites.forEach(function (cite) {
          var item = itemByKey(cite.key);
          if (item) citationItems.push(citationItem(cite, item));
          else missing.push(cite.key);
        });
        var html = '';
        if (citationItems.length) {
          var id = 'c' + i;
          var updates = engine.appendCitationCluster({
            citationID: id,
            citationItems: citationItems,
            properties: { noteIndex: 1 }
          }, [], []);
          (updates || []).forEach(function (row) {
            if (row && row[2] === id) html = row[1];
          });
        }
        if (missing.length) {
          html += missing.map(function (key) {
            return '<span class="sf-cite-missing">[?' + escape(key) + ']</span>';
          }).join(' ');
        }
        tokenHtml[cluster.token] = '<span class="sf-pandoc-cite" data-cite-raw="' +
          escape(cluster.raw) + '" data-cite-keys="' +
          escape(cluster.cites.map(function (c) { return c.key; }).join(',')) + '">' +
          html + '</span>';
      }

      var bibliography = '';
      var bib = engine.makeBibliography();
      if (bib && bib[1] && bib[1].length) {
        bibliography = '<section class="sf-bibliography" data-sf-bib="1" contenteditable="false">' +
          '<div class="sf-bib-title">' + escape(info.title || '参考文献') + '</div>' +
          '<div class="csl-bib-body">' + bib[1].join('') + '</div></section>';
      }
      return { tokenHtml: tokenHtml, bibliography: bibliography };
    });
  }

  function postprocess(html, clusters) {
    return renderClusters(clusters, state.styleId).then(function (result) {
      var out = String(html == null ? '' : html);
      clusters.forEach(function (cluster) {
        var replacement = result.tokenHtml[cluster.token];
        if (replacement == null) return;
        out = out.split(cluster.token).join(replacement);
      });
      if (result.bibliography) out += result.bibliography;
      return out;
    });
  }

  function hasCitations(md) {
    return /\[[^\[\]\n]*@[A-Za-z0-9_][^\[\]\n]*\]/.test(String(md == null ? '' : md));
  }

  function renderMarkdown(md) {
    if (!hasCitations(md)) return SF.markdown.renderAsync(md);
    return ensureLoaded().then(function () {
      var parsed = preprocess(md);
      return SF.markdown.renderAsync(parsed.md).then(function (html) {
        if (!parsed.clusters.length) return html;
        return postprocess(html, parsed.clusters).catch(function (err) {
          state.error = err && err.message ? err.message : String(err);
          return html;
        });
      });
    });
  }

  function setStyle(id) {
    if (!STYLES[id] || id === state.styleId) return false;
    state.styleId = id;
    storeStyle(id);
    state.version++;
    return true;
  }

  function fillSelect(select) {
    if (!select) return;
    var current = select.value;
    select.innerHTML = '<option value="">（请选择文献）</option>';
    state.items.forEach(function (item) {
      var option = document.createElement('option');
      option.value = item.citationKey || '';
      option.textContent = (item.citationKey ? '[' + item.citationKey + '] ' : '') +
        itemTitle(item) + (itemYear(item) ? ' · ' + itemYear(item) : '');
      select.appendChild(option);
    });
    if (current) select.value = current;
  }

  function parseRis(raw) {
    var records = String(raw || '').replace(/\r\n/g, '\n').split(/\nER\s*-\s*/);
    var items = [];
    records.forEach(function (record) {
      if (!/(^|\n)TY\s{2}-/.test(record)) return;
      var fields = Object.create(null);
      var authors = [];
      record.split('\n').forEach(function (line) {
        var m = /^([A-Z0-9]{2})\s{2}-\s?(.*)$/.exec(line);
        if (!m) return;
        var key = m[1];
        var value = m[2].trim();
        if (key === 'AU' || key === 'A1') authors.push(value);
        else if (!fields[key]) fields[key] = value;
      });
      var typeMap = { JOUR: 'article-journal', BOOK: 'book', CHAP: 'chapter', CONF: 'paper-conference', THES: 'thesis', RPRT: 'report', STAND: 'standard' };
      items.push({
        type: typeMap[fields.TY] || 'document',
        title: fields.TI || fields.T1 || '',
        author: authors.map(function (name) {
          var comma = name.indexOf(',');
          return comma > 0 ? { family: name.slice(0, comma).trim(), given: name.slice(comma + 1).trim() } : { family: name };
        }),
        issued: issueYear(fields.PY || fields.Y1),
        'container-title': fields.JO || fields.J2 || fields.T2 || '',
        publisher: fields.PB || '',
        DOI: fields.DO || '',
        URL: fields.UR || '',
        note: fields.N1 || ''
      });
    });
    return items;
  }

  function parseBibtexValue(value) {
    return String(value || '').replace(/^\{|\}$/g, '').replace(/[{}]/g, '').trim();
  }
  function parseBibtex(raw) {
    var text = String(raw || '');
    var items = [];
    var re = /@(\w+)\s*\{([^,]*),([\s\S]*?)\n\}/g;
    var match;
    while ((match = re.exec(text))) {
      var kind = match[1].toLowerCase();
      if (kind === 'comment' || kind === 'string' || kind === 'preamble') continue;
      var body = match[3];
      var fields = Object.create(null);
      var fieldRe = /(\w+)\s*=\s*(\{[\s\S]*?\}|"[^"]*"|[^,\n]+)/g;
      var f;
      while ((f = fieldRe.exec(body))) fields[f[1].toLowerCase()] = parseBibtexValue(f[2]);
      var typeMap = { article: 'article-journal', book: 'book', inbook: 'chapter', incollection: 'chapter', inproceedings: 'paper-conference', conference: 'paper-conference', phdthesis: 'thesis', mastersthesis: 'thesis', techreport: 'report', standard: 'standard' };
      items.push({
        type: typeMap[kind] || 'document',
        title: fields.title || '',
        author: String(fields.author || '').split(/\s+and\s+/).map(function (name) {
          name = name.trim();
          if (!name) return null;
          var comma = name.indexOf(',');
          return comma > 0 ? { family: name.slice(0, comma).trim(), given: name.slice(comma + 1).trim() } : { family: name };
        }).filter(Boolean),
        issued: issueYear(fields.year),
        'container-title': fields.journal || fields.booktitle || '',
        publisher: fields.publisher || '',
        DOI: fields.doi || '',
        URL: fields.url || ''
      });
    }
    return items;
  }

  function parseImport(raw, filename) {
    var text = String(raw || '').trim();
    if (!text) return [];
    var name = String(filename || '').toLowerCase();
    if (name.endsWith('.json') || text.charAt(0) === '[' || text.charAt(0) === '{') {
      var parsed;
      try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
      if (parsed) {
        var list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : []);
        return list.map(function (item) {
          if (item && item.key && item.text && !item.title) {
            return { type: 'document', title: String(item.text), citationKey: String(item.key) };
          }
          return item;
        }).filter(Boolean);
      }
    }
    if (name.endsWith('.ris') || /(^|\n)TY\s{2}-/.test(text)) return parseRis(text);
    if (name.endsWith('.bib') || /@\w+\s*\{/.test(text)) return parseBibtex(text);
    return [];
  }

  function importText(raw, filename) {
    var itemsToSave = parseImport(raw, filename);
    if (!itemsToSave.length) return Promise.resolve({ added: 0, errors: [] });
    const token=generation;
    return ensureLoaded().then(function () {
      checkScope(token);
      var added = 0;
      var errors = [];
      var chain = Promise.resolve();
      itemsToSave.forEach(function (item) {
        chain = chain.then(function () {
          checkScope(token);
          var payload = normalizeForSave(item);
          if (!payload.title && !payload.author.length) return null;
          return saveItem(payload).then(function () { added++; })
            .catch(function (err) { errors.push((err && err.message) || String(err)); });
        });
      });
      return chain.then(function () { return { added: added, errors: errors }; });
    });
  }

  function exportJson() {
    return JSON.stringify(state.items, null, 2);
  }
  function risType(type) {
    var map = { 'article-journal': 'JOUR', book: 'BOOK', chapter: 'CHAP', 'paper-conference': 'CONF', thesis: 'THES', report: 'RPRT', standard: 'STAND', webpage: 'ELEC' };
    return map[type] || 'GEN';
  }
  function exportRis() {
    return state.items.map(function (item) {
      var lines = ['TY  - ' + risType(item.type)];
      (item.author || []).forEach(function (a) { lines.push('AU  - ' + authorPart(a)); });
      if (item.title) lines.push('TI  - ' + item.title);
      if (item['container-title']) lines.push('JO  - ' + item['container-title']);
      if (item.publisher) lines.push('PB  - ' + item.publisher);
      if (itemYear(item)) lines.push('PY  - ' + itemYear(item));
      if (item.DOI) lines.push('DO  - ' + item.DOI);
      if (item.URL) lines.push('UR  - ' + item.URL);
      lines.push('ER  - ', '');
      return lines.join('\n');
    }).join('\n');
  }
  function exportBibtex() {
    return state.items.map(function (item) {
      var type = /book/.test(item.type) ? 'book' : (/chapter/.test(item.type) ? 'incollection' : (/paper-conference/.test(item.type) ? 'inproceedings' : 'article'));
      var fields = [];
      fields.push('  title = {' + String(item.title || '').replace(/[{}]/g, '') + '}');
      if (authorText(item)) fields.push('  author = {' + authorText(item) + '}');
      if (itemYear(item)) fields.push('  year = {' + itemYear(item) + '}');
      if (item['container-title']) fields.push('  journal = {' + item['container-title'] + '}');
      if (item.publisher) fields.push('  publisher = {' + item.publisher + '}');
      if (item.DOI) fields.push('  doi = {' + item.DOI + '}');
      if (item.URL) fields.push('  url = {' + item.URL + '}');
      return '@' + type + '{' + (item.citationKey || item.id) + ',\n' + fields.join(',\n') + '\n}';
    }).join('\n\n');
  }

  function libraries() { return state.libraries.slice(); }
  function activeLibraryId() { return state.activeLibraryId || 'default'; }
  function activeLibrary() {
    var id = activeLibraryId();
    for (var i = 0; i < state.libraries.length; i++) {
      if (state.libraries[i].id === id) return state.libraries[i];
    }
    return null;
  }
  function setActiveLibrary(id) {
    state.activeLibraryId = id || 'default';
    state.loading=null;
    state.loaded = false;
    return ensureLoaded(true);
  }
  function createLibrary(name) {
    var bridge = api();
    if (!bridge || !bridge.refsLibraryCreate) return Promise.reject(new Error('文献库 API 不可用'));
    const token=generation;
    return bridge.refsLibraryCreate(name).then(function () {
      checkScope(token);
      state.loaded = false;
      return ensureLoaded(true);
    });
  }
  function removeLibrary(id) {
    var bridge = api();
    if (!bridge || !bridge.refsLibraryDelete) return Promise.reject(new Error('文献库 API 不可用'));
    const token=generation;
    return bridge.refsLibraryDelete(id).then(function () {
      checkScope(token);
      if (state.activeLibraryId === id) state.activeLibraryId = 'default';
      state.loaded = false;
      return ensureLoaded(true);
    });
  }
  function citationsInMarkdown(md) {
    var found = [];
    var seen = Object.create(null);
    var text = String(md || '');
    var re = /\[([^\]\n]*@[^\]\n]*)\]/g;
    var m;
    while ((m = re.exec(text))) {
      var keyRe = /-?@([A-Za-z0-9_:.\-\u4e00-\u9fff]+)/g;
      var k;
      while ((k = keyRe.exec(m[1]))) {
        var key = k[1];
        var lower = key.toLowerCase();
        if (!seen[lower]) {
          seen[lower] = { key: key, raw: m[0], index: m.index, count: 0 };
          found.push(seen[lower]);
        }
        seen[lower].count++;
      }
    }
    return found;
  }

  function citationMarker(key, locator) {
    var marker = '[@' + key;
    if (locator) {
      var value = String(locator).trim();
      if (/^\d/.test(value)) value = 'p. ' + value;
      marker += ', ' + value;
    }
    return marker + ']';
  }

  SF.refs = {
    ensureLoaded: ensureLoaded,
    items: items,
    itemByKey: itemByKey,
    itemById: itemById,
    version: version,
    cacheToken: cacheToken,
    lastError: lastError,
    itemTitle: itemTitle,
    itemYear: itemYear,
    authorText: authorText,
    itemMeta: itemMeta,
    parseAuthors: parseAuthors,
    issueYear: issueYear,
    splitTags: splitTags,
    makeKey: makeKey,
    cleanKey: cleanKey,
    saveItem: saveItem,
    removeItem: removeItem,
    importText: importText,
    exportJson: exportJson,
    exportRis: exportRis,
    exportBibtex: exportBibtex,
    parseImport: parseImport,
    preprocess: preprocess,
    postprocess: postprocess,
    hasCitations: hasCitations,
    renderMarkdown: renderMarkdown,
    styleInfo: styleInfo,
    styleOptions: styleOptions,
    styleId: function () { return state.styleId; },
    setStyle: setStyle,
    fillSelect: fillSelect,
    citationMarker: citationMarker,
    libraries: libraries,
    activeLibraryId: activeLibraryId,
    activeLibrary: activeLibrary,
    setActiveLibrary: setActiveLibrary,
    createLibrary: createLibrary,
    removeLibrary: removeLibrary,
    citationsInMarkdown: citationsInMarkdown,
    workspaceRoot: () => workspaceRoot,
    setWorkspace(root) { if (root!==workspaceRoot) resetLibrary(root); },
    reset() { resetLibrary(workspaceRoot); return ensureLoaded(true); }
  };
})();
