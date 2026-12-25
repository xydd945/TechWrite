/* DigWriter — 寄存器地址映射视图（v1.31.0）与文档寄存器折叠。
 *
 * 本文件只做两件与 UI 弱耦合的事：
 *  1) buildAddressMap(groups)：把 SF.regmap.load() 的组数据结构算成
 *     「按地址排序的块 + 组间空隙 + 地址重叠 + 地址未知分组」，纯函数、无 DOM，
 *     供侧栏「地址映射」视图绘制，也供 Node 静态回归直接断言。
 *  2) enhanceDocRegisters(root, opts)：给文档渲染出的 `.regmap-register` 注入
 *     折叠按钮并套用持久化状态（默认折叠字段表与位域图），
 *     app.js 只负责在 renderDoc/renderPreview 之后调用它。
 *
 * 地址解析口径：寄存器 offset 是「相对表基地址」的偏移，不能当成绝对地址；
 * 组没有任何可解析基地址（组 base 与所有表 base 都缺失）时归入「地址未知」，
 * 不画进地址空间（与 app.js 列表树里按 0 起算的 overlap 提示不是同一口径）。
 */
if (typeof window !== 'undefined') {
  window.SF = window.SF || {};
}

(function () {
  'use strict';

  var COLLAPSE_KEY = 'sf-desk-reg-collapsed';
  var FOLD_GRAPHIC_KEY = 'sf-desk-reg-fold-graphic';
  var VIEW_KEY = 'sf-desk-reg-view';
  var VIEW_LIST = 'list';
  var VIEW_MAP = 'map';

  /* 折叠字段表时是否连位域图一起收起：默认关闭（位域图保持可见），可在设置里勾选。 */
  function readGraphicFold(storage) {
    try {
      return (storage || window.localStorage).getItem(FOLD_GRAPHIC_KEY) === '1';
    } catch (e) {
      return false;
    }
  }
  function applyGraphicFold(storage) {
    var on = readGraphicFold(storage);
    try {
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.toggle('reg-fold-graphic', on);
      }
    } catch (e) { /* ignore */ }
    return on;
  }
  function setGraphicFold(on, storage) {
    try {
      (storage || window.localStorage).setItem(FOLD_GRAPHIC_KEY, on ? '1' : '0');
    } catch (e) { /* ignore */ }
    return applyGraphicFold(storage);
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function normalizeAddress(value) {
    return String(value == null ? '' : value)
      .trim()
      .replace(/_/g, '')
      .replace(/[–—−]/g, '-');
  }

  /* "0x4000_0000" / "1073741824" → 数字；解析不到返回 NaN。 */
  function parseAddressNumber(value) {
    var text = normalizeAddress(value);
    if (!text) return NaN;
    var hex = /^(-?)0x([0-9a-f]+)$/i.exec(text);
    if (hex) return (hex[1] ? -1 : 1) * parseInt(hex[2], 16);
    if (/^-?\d+$/.test(text)) return parseInt(text, 10);
    return NaN;
  }

  /* "0x0-0x1f" / "0x100" → {start,end}；解析不到返回 null。 */
  function parseAddressSpan(value) {
    var text = normalizeAddress(value);
    if (!text) return null;
    var pair = /^(-?(?:0x[0-9a-f]+|\d+))\s*-\s*(-?(?:0x[0-9a-f]+|\d+))$/i.exec(text);
    if (pair) {
      var first = parseAddressNumber(pair[1]);
      var second = parseAddressNumber(pair[2]);
      if (isFinite(first) && isFinite(second)) {
        return { start: Math.min(first, second), end: Math.max(first, second) };
      }
      return null;
    }
    var single = parseAddressNumber(text);
    return isFinite(single) ? { start: single, end: single } : null;
  }

  /* 单个寄存器占用的绝对地址区间（offset/range 相对 base；无 range 时按位宽折字节）。 */
  function registerInterval(register, base, defaultWidth) {
    if (!register) return null;
    var offset = parseAddressNumber(register.offset);
    var range = register.range ? parseAddressSpan(register.range) : null;
    if (!isFinite(offset) && range) offset = range.start;
    if (!isFinite(offset)) return null;
    var add = isFinite(base) ? base : 0;
    var start = offset;
    var end = offset;
    if (range) {
      start = range.start;
      end = range.end;
    }
    if (start === end && !register.range) {
      var bits = parseInt(register.width, 10) || parseInt(defaultWidth, 10) || 32;
      end = offset + Math.max(1, Math.ceil(bits / 8)) - 1;
    }
    return { start: add + Math.min(start, end), end: add + Math.max(start, end) };
  }

  /* 与 regmap.js 生成的 data-regmap-group-key / data-regmap-table-key 完全一致。 */
  function groupKeyOf(group) {
    return 'reggroup:' + String(group && group.name || '寄存器组').replace(/[{}]/g, '');
  }
  function tableKeyOf(group, table) {
    return 'regtab:' + String(group && group.name || '') + '/' +
      String(table && table.name || '').replace(/[{}]/g, '');
  }

  function formatAddress(number) {
    if (!isFinite(number)) return '—';
    if (number < 0) return '-0x' + (-number).toString(16).toUpperCase();
    return '0x' + number.toString(16).toUpperCase();
  }

  function tableBlock(group, table, groupBase, groupWidth) {
    var tableBase = parseAddressNumber(table.base);
    var absoluteBase = isFinite(tableBase) ? tableBase : groupBase;
    var baseKnown = isFinite(absoluteBase);
    var registers = table.registers || [];
    var start = Infinity;
    var end = -Infinity;
    var knownRegisters = 0;
    registers.forEach(function (register) {
      var interval = registerInterval(register, absoluteBase, groupWidth);
      if (!interval) return;
      knownRegisters += 1;
      start = Math.min(start, interval.start);
      end = Math.max(end, interval.end);
      if (isFinite(absoluteBase)) {
        start = Math.min(start, absoluteBase);
        end = Math.max(end, absoluteBase);
      }
    });
    var addressKnown = baseKnown && registers.length > 0;
    return {
      key: tableKeyOf(group, table),
      id: table.id || '',
      name: table.name || '未命名寄存器表',
      base: baseKnown ? absoluteBase : NaN,
      baseKnown: baseKnown,
      start: isFinite(start) ? start : (baseKnown ? absoluteBase : null),
      end: isFinite(end) ? end : (baseKnown ? absoluteBase : null),
      span: isFinite(start) && isFinite(end) ? end - start + 1 : 0,
      registerCount: registers.length,
      knownRegisterCount: knownRegisters,
      addressKnown: addressKnown
    };
  }

  function groupBlock(group, index) {
    var groupBase = parseAddressNumber(group.base);
    var groupWidth = parseInt(group.width, 10) || 32;
    var tables = (group.tables || []).map(function (table) {
      return tableBlock(group, table, groupBase, groupWidth);
    });
    var anyTableBase = (group.tables || []).some(function (table) {
      return isFinite(parseAddressNumber(table.base));
    });
    var start = Infinity;
    var end = -Infinity;
    var registerCount = 0;
    var tableCount = (group.tables || []).length;
    tables.forEach(function (table) {
      registerCount += table.registerCount;
      if (table.start == null) return;
      start = Math.min(start, table.start);
      end = Math.max(end, table.end);
    });
    var baseKnown = isFinite(groupBase) || anyTableBase;
    /* 组 base 只是「没有自己 base 的表」的默认值：不要额外算进块范围，
       否则表都写了自身 base 时会出现一段没有寄存器的幽灵地址。 */
    if (!isFinite(start) && isFinite(groupBase)) {
      start = groupBase;
      end = groupBase;
    }
    if (!baseKnown || !isFinite(start) || !isFinite(end)) {
      return {
        known: false,
        id: group.id || '',
        key: groupKeyOf(group),
        name: group.name || '未命名寄存器组',
        index: index,
        reason: baseKnown ? '没有可解析的寄存器地址' : '缺少可解析的基地址',
        tableCount: tableCount,
        registerCount: registerCount
      };
    }
    var size = parseAddressNumber(group.size);
    var sizeSpan = group.size ? parseAddressSpan(group.size) : null;
    if (isFinite(groupBase) && sizeSpan && !isFinite(size)) {
      /* 组 size 也支持「地址范围」写法（如 0x000-0x0FF，相对组基地址） */
      start = Math.min(start, groupBase + sizeSpan.start);
      end = Math.max(end, groupBase + sizeSpan.end);
    } else if (isFinite(groupBase) && isFinite(size) && size > 0) {
      start = Math.min(start, groupBase);
      end = Math.max(end, groupBase + size - 1);
    }
    return {
      known: true,
      id: group.id || '',
      key: groupKeyOf(group),
      name: group.name || '未命名寄存器组',
      index: index,
      base: isFinite(groupBase) ? groupBase : start,
      start: start,
      end: end,
      span: end - start + 1,
      registerCount: registerCount,
      tableCount: tableCount,
      tables: tables,
      overlap: false,
      overlapWith: []
    };
  }

  function intervalsOverlap(a, b) {
    return !!(a && b && a.start <= b.end && b.start <= a.end);
  }

  /* 核心纯函数：见文件头注释。返回结构稳定，测试依赖字段名。 */
  function buildAddressMap(groups) {
    var list = Array.isArray(groups) ? groups : [];
    var blocks = [];
    var unknown = [];
    var totalRegisters = 0;
    list.forEach(function (group, index) {
      var block = groupBlock(group || {}, index);
      totalRegisters += block.registerCount || 0;
      if (block.known) blocks.push(block);
      else unknown.push(block);
    });
    blocks.sort(function (a, b) {
      if (a.start !== b.start) return a.start - b.start;
      if (a.end !== b.end) return a.end - b.end;
      return a.index - b.index;
    });
    var gaps = [];
    var cursor = null;
    blocks.forEach(function (block, i) {
      if (cursor !== null && block.start > cursor + 1) {
        gaps.push({
          start: cursor + 1,
          end: block.start - 1,
          size: block.start - cursor - 1,
          afterIndex: i - 1,
          beforeIndex: i
        });
      }
      cursor = cursor === null ? block.end : Math.max(cursor, block.end);
    });
    var hasOverlap = false;
    blocks.forEach(function (block, i) {
      for (var j = i + 1; j < blocks.length; j++) {
        var other = blocks[j];
        if (other.start > block.end) break; // Sorted by start; all later blocks are disjoint.
        if (!intervalsOverlap(block, other)) continue;
        hasOverlap = true;
        block.overlap = true;
        other.overlap = true;
        if (block.overlapWith.indexOf(other.name) < 0) block.overlapWith.push(other.name);
        if (other.overlapWith.indexOf(block.name) < 0) other.overlapWith.push(block.name);
      }
    });
    var min = blocks.length ? blocks[0].start : NaN;
    var max = blocks.length ? blocks[blocks.length - 1].end : NaN;
    blocks.forEach(function (block) { max = Math.max(max, block.end); });
    return {
      blocks: blocks,
      gaps: gaps,
      unknown: unknown,
      min: min,
      max: max,
      span: isFinite(min) && isFinite(max) ? max - min + 1 : 0,
      hasOverlap: hasOverlap,
      registerCount: totalRegisters,
      knownRegisterCount: blocks.reduce(function (sum, block) {
        return sum + block.registerCount;
      }, 0),
      unknownRegisterCount: unknown.reduce(function (sum, group) {
        return sum + group.registerCount;
      }, 0)
    };
  }

  /* ---------- 折叠状态的键与存储（纯函数，便于测试） ---------- */

  function collapseKey(path, groupKey, registerKey) {
    return String(path == null ? '' : path) + '::' +
      String(groupKey == null ? '' : groupKey) + '::' +
      String(registerKey == null ? '' : registerKey);
  }

  /* 只存「展开」的键；默认折叠 = 键不存在。 */
  function readCollapsedStore(storage) {
    var raw = '';
    try { raw = storage ? storage.getItem(COLLAPSE_KEY) : ''; } catch (e) { raw = ''; }
    if (!raw) return {};
    try {
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function writeCollapsedStore(storage, map) {
    try {
      if (storage) storage.setItem(COLLAPSE_KEY, JSON.stringify(map || {}));
    } catch (e) { /* 存储不可用时仅本会话生效 */ }
  }

  function isRegisterCollapsed(map, key) {
    return !(map && hasOwn(map, key) && map[key]);
  }

  function setRegisterCollapsed(map, key, collapsed) {
    var next = {};
    if (map) {
      for (var k in map) {
        if (hasOwn(map, k)) next[k] = map[k];
      }
    }
    if (collapsed) delete next[key];
    else next[key] = 1;
    return next;
  }

  function readRegView(storage) {
    try {
      return storage && storage.getItem(VIEW_KEY) === VIEW_MAP ? VIEW_MAP : VIEW_LIST;
    } catch (e) {
      return VIEW_LIST;
    }
  }

  function writeRegView(storage, view) {
    try {
      if (storage) storage.setItem(VIEW_KEY, view === VIEW_MAP ? VIEW_MAP : VIEW_LIST);
    } catch (e) { /* ignore */ }
  }

  /* ---------- 文档渲染的 .regmap-register 折叠增强 ---------- */

  function registerSummary(block) {
    var fields = block.querySelectorAll('.regmap-fields tbody tr').length;
    /* 逐个 .regmap-tag 精确匹配，不能对 .regmap-tags 整体 textContent 正则：
       「范围 0x00-0x03」+「32 位」会连成「…0x0332 位」，位宽被读成 332。 */
    var width = 0;
    Array.prototype.forEach.call(block.querySelectorAll('.regmap-tags .regmap-tag'), function (tag) {
      var match = /^(\d+)\s*位$/.exec(String(tag.textContent || '').trim());
      if (match) width = parseInt(match[1], 10) || 0;
    });
    var parts = [];
    parts.push(fields ? fields + ' 字段' : '无位域');
    parts.push(width ? width + ' 位' : '位宽未知');
    return parts.join(' · ');
  }

  /* 只在内容变化时写 DOM：app.js 的 MutationObserver 依赖「重复 enhance 不产生子节点变更」，
     否则观察 → 增强 → 观察 会形成循环。 */
  function setText(node, value) {
    if (node && node.textContent !== value) node.textContent = value;
  }
  function setAttr(node, name, value) {
    if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
  }

  function paintBlock(block, button, summary, collapsed, graphicFold) {
    if (block.classList.contains('is-collapsed') !== !!collapsed) {
      block.classList.toggle('is-collapsed', !!collapsed);
    }
    setText(button, collapsed ? '▸' : '▾');
    setAttr(button, 'aria-expanded', collapsed ? 'false' : 'true');
    var extra = graphicFold ? '与位域图' : '';
    var action = (collapsed ? '展开字段表' : '折叠字段表') + extra;
    setAttr(button, 'aria-label', action);
    setAttr(button, 'title', action + (extra ? '' : '（位域图保持可见；在设置中可改为一起收起）'));
    if (summary) setText(summary, registerSummary(block));
  }

  /* 对 root 内每个 .regmap-register 注入折叠按钮并套状态；幂等，可重复调用。
     opts.path      文档路径（持久化键的一部分）
     opts.storage   localStorage 兼容对象（默认 window.localStorage）
     opts.onToggle  (key, collapsed) => void，可选 */
  function enhanceDocRegisters(root, opts) {
    if (!root || !root.querySelectorAll) return { count: 0, keys: [] };
    opts = opts || {};
    var storage = opts.storage;
    if (!storage) {
      try { storage = window.localStorage; } catch (e) { storage = null; }
    }
    var store = readCollapsedStore(storage);
    applyGraphicFold(storage);
    var graphicFold = readGraphicFold(storage);
    var path = opts.path == null ? '' : opts.path;
    var blocks = root.querySelectorAll('.regmap-register');
    var keys = [];
    Array.prototype.forEach.call(blocks, function (block, index) {
      var figure = block.closest ? block.closest('figure.regmap') : null;
      var groupKey = figure ? figure.getAttribute('data-regmap-group-key') || '' : '';
      var registerKey = block.getAttribute('data-regmap-register-key') ||
        block.parentElement?.getAttribute('data-regmap-register-key') || block.id ||
        ('reg-' + index);
      var key = collapseKey(path, groupKey, registerKey);
      block.setAttribute('data-sf-reg-collapse-key', key);
      keys.push(key);

      var head = block.querySelector('.regmap-reg-head');
      var button = head ? head.querySelector('.regmap-reg-toggle') : null;
      if (head && !button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'regmap-reg-toggle';
        button.setAttribute('contenteditable', 'false');
        button.setAttribute('data-regmap-role', 'collapse');
        head.insertBefore(button, head.firstChild);
      }
      var summary = null;
      Array.prototype.forEach.call(block.children, function (child) {
        if (child.classList && child.classList.contains('regmap-reg-summary')) summary = child;
      });
      if (!summary) {
        summary = document.createElement('div');
        summary.className = 'regmap-reg-summary';
        summary.setAttribute('contenteditable', 'false');
        if (head && head.parentNode === block) head.parentNode.insertBefore(summary, head.nextSibling);
        else block.insertBefore(summary, block.firstChild);
      }
      if (button && !button.getAttribute('data-sf-reg-bound')) {
        button.setAttribute('data-sf-reg-bound', '1');
        button.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          var current = readCollapsedStore(storage);
          var nextCollapsed = !block.classList.contains('is-collapsed');
          var next = setRegisterCollapsed(current, key, nextCollapsed);
          writeCollapsedStore(storage, next);
          paintBlock(block, button, summary, nextCollapsed, graphicFold);
          if (typeof opts.onToggle === 'function') opts.onToggle(key, nextCollapsed);
        });
      }
      paintBlock(block, button, summary, isRegisterCollapsed(store, key), graphicFold);
    });
    return { count: blocks.length, keys: keys };
  }

  var api = {
    COLLAPSE_KEY: COLLAPSE_KEY,
    VIEW_KEY: VIEW_KEY,
    VIEW_LIST: VIEW_LIST,
    VIEW_MAP: VIEW_MAP,
    normalizeAddress: normalizeAddress,
    parseAddressNumber: parseAddressNumber,
    parseAddressSpan: parseAddressSpan,
    registerInterval: registerInterval,
    groupKeyOf: groupKeyOf,
    tableKeyOf: tableKeyOf,
    formatAddress: formatAddress,
    buildAddressMap: buildAddressMap,
    collapseKey: collapseKey,
    readCollapsedStore: readCollapsedStore,
    writeCollapsedStore: writeCollapsedStore,
    isRegisterCollapsed: isRegisterCollapsed,
    setRegisterCollapsed: setRegisterCollapsed,
    FOLD_GRAPHIC_KEY: FOLD_GRAPHIC_KEY,
    isGraphicFolded: readGraphicFold,
    setGraphicFold: setGraphicFold,
    applyGraphicFold: applyGraphicFold,
    readRegView: readRegView,
    writeRegView: writeRegView,
    enhanceDocRegisters: enhanceDocRegisters
  };

  /* 启动即应用设置：body.reg-fold-graphic 决定「折叠时是否连位域图一起收起」。 */
  if (typeof document !== 'undefined') {
    try { applyGraphicFold(); } catch (e) { /* ignore */ }
  }

  if (typeof window !== 'undefined') {
    window.SF = window.SF || {};
    window.SF.regmapMap = api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
