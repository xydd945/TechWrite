/* Register map blocks: parse, render, edit helpers and exports.
   Source of truth lives in Markdown fenced blocks:

   ~~~regmap
   { "id": "...", "name": "SPI", "base": "0x40000000", "tables": [ ... ] }
   ~~~
*/
window.SF = window.SF || {};
window.SF.regmap = (function () {
  'use strict';

  var SF = window.SF;
  var FENCE_LANGUAGE = 'regmap';
  var uidSeq = 0;

  function uid(prefix) {
    uidSeq += 1;
    return prefix + Date.now().toString(36) + uidSeq.toString(36) +
      Math.random().toString(36).slice(2, 5);
  }

  function text(value, max) {
    var result = String(value == null ? '' : value).trim();
    if (max && result.length > max) result = result.slice(0, max);
    return result;
  }

  function address(value) {
    var result = text(value, 80)
      .replace(/[–—−]/g, '-')
      .replace(/\u3000/g, ' ')
      .replace(/\s*-\s*/g, '-')
      .replace(/\s*\.\.\s*/g, '-');
    return result.replace(/^0X/, '0x');
  }

  function integer(value, fallback, min, max) {
    var n = parseInt(String(value == null ? '' : value).replace(/[^\d-]/g, ''), 10);
    if (!isFinite(n)) n = fallback;
    if (min != null && n < min) n = min;
    if (max != null && n > max) n = max;
    return n;
  }

  function normalizeField(raw) {
    raw = raw || {};
    var bits = text(raw.bits || raw.range || raw.bit || '', 40);
    var width = integer(raw.width, 0, 0, 128);
    if (!width && bits) {
      var derived = bitsRange(bits);
      if (derived) width = derived.high - derived.low + 1;
    }
    return {
      bits: bits,
      width: width,
      name: text(raw.name || raw.field || '', 80),
      access: text(raw.access || raw.rw || '', 20).toUpperCase(),
      reset: text(raw.reset || raw.default || '', 40),
      description: text(raw.description || raw.desc || raw.comment || '', 500)
    };
  }

  function normalizeRegister(raw) {
    raw = raw || {};
    var offset = address(raw.offset || raw.addr || raw.address || '');
    var range = address(raw.range || raw.addressRange || raw.addr_range || '');
    if (!range && /-/.test(offset)) {
      range = offset;
      offset = offset.split('-')[0];
    }
    var fields = Array.isArray(raw.fields) ? raw.fields.map(normalizeField) : [];
    var width = integer(raw.width, 0, 1, 128);
    if (!width) {
      var widthRange = bitsRange(raw.bits);
      if (widthRange) width = widthRange.high + 1;
    }
    if (!width) width = 32;
    return {
      name: text(raw.name || raw.register || raw.reg || raw.regName || '', 80),
      offset: offset,
      range: range,
      width: width,
      access: text(raw.access || raw.rw || 'RW', 20).toUpperCase(),
      reset: text(raw.reset || raw.default || '', 40),
      description: text(raw.description || raw.desc || raw.comment || '', 600),
      fields: fields.filter(function (field) { return field.bits || field.name; })
    };
  }

  function normalizeTable(raw) {
    raw = raw || {};
    var registers = [];
    if (Array.isArray(raw.registers)) registers = raw.registers;
    else if (Array.isArray(raw.entries)) registers = raw.entries;
    var splitBytes = parseInt(raw.splitBytes, 10);
    if (SPLIT_CHOICES.indexOf(splitBytes) < 0) splitBytes = 0;
    return {
      id: text(raw.id, 80) || uid('rt'),
      name: text(raw.name || raw.title || '寄存器表', 100),
      base: address(raw.base || raw.address || ''),
      description: text(raw.description || raw.desc || '', 600),
      splitBytes: splitBytes,
      registers: registers.map(normalizeRegister)
        .filter(function (register) { return register.name || register.offset; })
    };
  }

  function normalizeGroup(raw) {
    raw = raw || {};
    var tables = [];
    if (Array.isArray(raw.tables)) tables = raw.tables.map(normalizeTable);
    else if (Array.isArray(raw.registers)) {
      tables = [normalizeTable({
        name: text(raw.tableName || raw.name || '寄存器表', 100),
        description: raw.description || '',
        registers: raw.registers
      })];
    }
    return {
      id: text(raw.id, 80) || uid('rg'),
      name: text(raw.name || raw.group || raw.title || '寄存器组', 100),
      base: address(raw.base || raw.baseAddress || raw.address || ''),
      size: address(raw.size || raw.range || raw.addressRange || ''),
      width: integer(raw.width || raw.defaultWidth || 32, 32, 1, 128),
      description: text(raw.description || raw.desc || '', 800),
      tables: tables
    };
  }

  function serializeField(field) {
    return {
      bits: field.bits,
      width: field.width,
      name: field.name,
      access: field.access,
      reset: field.reset,
      description: field.description
    };
  }

  function serializeRegister(register) {
    return {
      name: register.name,
      offset: register.offset,
      range: register.range,
      width: register.width,
      access: register.access,
      reset: register.reset,
      description: register.description,
      fields: register.fields.map(serializeField)
    };
  }

  function serializeTable(table) {
    var data = {
      id: table.id,
      name: table.name,
      base: table.base,
      description: table.description,
      registers: table.registers.map(serializeRegister)
    };
    if (table.splitBytes) data.splitBytes = table.splitBytes;
    return data;
  }

  function serializeGroup(group) {
    return {
      id: group.id,
      name: group.name,
      base: group.base,
      size: group.size,
      width: group.width,
      description: group.description,
      tables: group.tables.map(serializeTable)
    };
  }

  function newGroup(name) {
    return normalizeGroup({ id: uid('rg'), name: name || '寄存器组', width: 32, tables: [] });
  }

  function newTable(name) {
    return normalizeTable({ id: uid('rt'), name: name || '寄存器表', registers: [] });
  }

  function newRegister() {
    return normalizeRegister({ name: '', offset: '', width: 32, access: 'RW', fields: [] });
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function parseBlockData(content) {
    var source = text(content);
    if (!source) return null;
    try { return JSON.parse(source); } catch (e) { return null; }
  }

  function parseBlocks(markdown) {
    var lines = String(markdown == null ? '' : markdown).split('\n');
    var blocks = [];
    var i = 0;
    while (i < lines.length) {
      var open = lines[i].match(/^\s*(`{3,}|~{3,})\s*regmap(?:\s+.*)?$/i);
      if (!open) { i += 1; continue; }
      var fence = open[1];
      var marker = fence.charAt(0);
      var close = new RegExp('^\\s*' + escapeRegExp(marker) + '{' + fence.length + ',}\\s*$');
      var start = i;
      var content = [];
      i += 1;
      while (i < lines.length && !close.test(lines[i])) {
        content.push(lines[i]);
        i += 1;
      }
      var end = i < lines.length ? i : lines.length - 1;
      blocks.push({
        start: start,
        end: end,
        content: content.join('\n'),
        data: parseBlockData(content.join('\n'))
      });
      i += 1;
    }
    return blocks;
  }

  function load(markdown) {
    var source = String(markdown == null ? '' : markdown);
    if (source.indexOf('regmap') < 0) return [];
    var blocks = parseBlocks(source);
    var groups = [];
    blocks.forEach(function (block) {
      if (!block.data) return;
      var data = block.data;
      if (Array.isArray(data)) {
        groups.push(normalizeGroup({
          name: '寄存器组',
          tables: [{ name: '寄存器表', registers: data }]
        }));
        return;
      }
      groups.push(normalizeGroup(data));
    });
    var seenGroups = Object.create(null);
    groups.forEach(function (group) {
      if (seenGroups[group.id]) group.id = uid('rg');
      seenGroups[group.id] = true;
      var seenTables = Object.create(null);
      group.tables.forEach(function (table) {
        if (seenTables[table.id]) table.id = uid('rt');
        seenTables[table.id] = true;
      });
    });
    return groups;
  }

  function blockText(group) {
    return '~~~regmap\n' + JSON.stringify(serializeGroup(group), null, 2) + '\n~~~';
  }

  function insertBlock(groups) {
    return groups.map(blockText).join('\n\n');
  }

  function rewrite(markdown, groups) {
    var md = String(markdown == null ? '' : markdown);
    var list = (groups || []).map(normalizeGroup);
    var blocks = parseBlocks(md);
    if (!blocks.length) {
      if (!list.length) return md;
      var base = md.replace(/\s+$/, '');
      var heading = /(^|\n)##\s+寄存器定义\s*(\n|$)/.test(md) ? '' : '## 寄存器定义\n\n';
      return (base ? base + '\n\n' : '') + heading + insertBlock(list) + '\n';
    }
    var lines = md.split('\n');
    for (var i = blocks.length - 1; i >= 0; i--) {
      var replacement = [];
      if (i < list.length) {
        replacement = blockText(list[i]).split('\n');
        if (i === blocks.length - 1 && list.length > blocks.length) {
          replacement.push('');
          for (var extra = blocks.length; extra < list.length; extra++) {
            replacement = replacement.concat(blockText(list[extra]).split('\n'));
            if (extra < list.length - 1) replacement.push('');
          }
        }
      }
      lines.splice.apply(lines, [blocks[i].start, blocks[i].end - blocks[i].start + 1].concat(replacement));
    }
    return lines.join('\n');
  }

  function countRegisters(groups) {
    var total = 0;
    (groups || []).forEach(function (group) {
      (group.tables || []).forEach(function (table) {
        total += (table.registers || []).length;
      });
    });
    return total;
  }

  function bitsRange(value) {
    var source = text(value, 60)
      .replace(/^\[|\]$/g, '')
      .replace(/\s+/g, '')
      .replace(/^bit/i, '');
    var match = source.match(/^(\d+)(?::|\.\.|-)(\d+)$/);
    if (match) {
      var a = parseInt(match[1], 10);
      var b = parseInt(match[2], 10);
      return { high: Math.max(a, b), low: Math.min(a, b) };
    }
    match = source.match(/^(\d+)$/);
    if (match) {
      var bit = parseInt(match[1], 10);
      return { high: bit, low: bit };
    }
    return null;
  }

  function accessClass(value) {
    var name = text(value, 30).toUpperCase();
    if (!name || /RSVD|RESERVED|RES|保留/.test(name)) return 'rsvd';
    if (/W1C|WRC|RC|RS|WS/.test(name)) return 'special';
    if (/^RW|READ.?WRITE/.test(name)) return 'rw';
    if (/^RO|^R$|READ/.test(name)) return 'ro';
    if (/^WO|^W$|WRITE/.test(name)) return 'wo';
    return 'other';
  }

  function el(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  function bitLabel(high, low) {
    return high === low ? String(high) : high + ':' + low;
  }

  var SPLIT_KEY = 'sf-desk-regmap-split-v1';
  var SPLIT_CHOICES = [1, 2, 4, 8];
  var defaultSplitBytes = 4;
  try {
    var storedSplit = parseInt(localStorage.getItem(SPLIT_KEY), 10);
    if (SPLIT_CHOICES.indexOf(storedSplit) >= 0) defaultSplitBytes = storedSplit;
  } catch (e) {}

  function getDefaultSplitBytes() { return defaultSplitBytes; }
  function setDefaultSplitBytes(bytes) {
    var value = parseInt(bytes, 10);
    if (SPLIT_CHOICES.indexOf(value) < 0) value = 4;
    defaultSplitBytes = value;
    try { localStorage.setItem(SPLIT_KEY, String(value)); } catch (e) {}
    return defaultSplitBytes;
  }
  function tableSplitBytes(table) {
    var value = table && parseInt(table.splitBytes, 10);
    if (SPLIT_CHOICES.indexOf(value) >= 0) return value;
    return defaultSplitBytes;
  }
  function fieldSegments(register, width) {
    var fields = [];
    (register.fields || []).forEach(function (field, fieldIndex) {
      var range = bitsRange(field.bits);
      if (!range) return;
      fields.push({
        high: range.high,
        low: range.low,
        field: field,
        index: field._hoverIndex != null ? field._hoverIndex : fieldIndex
      });
    });
    var maxHigh = width - 1;
    fields.forEach(function (item) { if (item.high > maxHigh) maxHigh = item.high; });
    width = Math.min(128, Math.max(width, maxHigh + 1));
    fields.sort(function (a, b) {
      return b.high - a.high || b.low - a.low;
    });
    var segments = [];
    var cursor = width - 1;
    fields.forEach(function (item) {
      if (item.low > cursor) return;
      if (item.high > cursor) item.high = cursor;
      if (item.low > item.high) return;
      if (item.high < cursor) segments.push({ type: 'gap', high: cursor, low: item.high + 1 });
      segments.push({
        type: 'field',
        high: item.high,
        low: item.low,
        field: item.field,
        index: item.index
      });
      cursor = item.low - 1;
    });
    if (cursor >= 0) segments.push({ type: 'gap', high: cursor, low: 0 });
    if (!segments.length) segments.push({ type: 'empty', high: width - 1, low: 0 });
    return { width: width, segments: segments };
  }

  /* ---------- D2：位域重叠 / 超宽校验（只读） ----------
     独立于 fieldSegments()/fieldCoverage() 的裁剪结果，仅新增提示：
     1) 重叠：两个字段位域相交 → 报出交集范围（同一对字段只报一次）；
     2) 超宽：字段位高 >= 寄存器 width → 越过最高位 width-1。
     返回按字段声明顺序排列的问题列表；无问题时 issues 为空数组。 */
  function fieldIssues(register) {
    var width = integer(register && register.width, 32, 1, 128);
    var items = [];
    ((register && register.fields) || []).forEach(function (field, fieldIndex) {
      var range = bitsRange(field.bits);
      if (!range) return;
      items.push({ high: range.high, low: range.low, field: field, index: fieldIndex });
    });
    var issues = [];
    items.forEach(function (item, position) {
      if (item.high >= width) {
        issues.push({
          type: 'overflow', field: item.field,
          high: item.high, low: item.low, width: width
        });
      }
      for (var next = position + 1; next < items.length; next++) {
        var other = items[next];
        var high = Math.min(item.high, other.high);
        var low = Math.max(item.low, other.low);
        if (low <= high) {
          issues.push({
            type: 'overlap', field: item.field, other: other.field,
            high: high, low: low
          });
        }
      }
    });
    return { width: width, issues: issues };
  }

  function fieldIssueText(issue) {
    var name = text(issue.field.name, 80) || '未命名字段';
    if (issue.type === 'overflow') {
      return '字段 ' + name + ' 的 bit[' + bitLabel(issue.high, issue.low) +
        '] 超出寄存器宽度 ' + issue.width;
    }
    var other = text(issue.other.name, 80) || '未命名字段';
    return '字段 ' + name + ' 与 ' + other + ' 重叠于 bit[' +
      bitLabel(issue.high, issue.low) + ']';
  }

  /* 一条徽标汇总该寄存器的全部问题：最多展开 3 条，其余以「等 N 处」收尾。
     无问题时返回 null（不产生任何 DOM，零视觉变化）。 */
  function warnBadge(register) {
    var report = fieldIssues(register);
    if (!report.issues.length) return null;
    var types = [];
    report.issues.forEach(function (issue) {
      if (types.indexOf(issue.type) < 0) types.push(issue.type);
    });
    var badge = el('div', 'regmap-warn');
    /* 空格分隔的类型列表：纯重叠 = "overlap"，纯超宽 = "overflow"，混合则两者都有。 */
    badge.setAttribute('data-sf-regmap-warn', types.join(' '));
    badge.setAttribute('data-sf-regmap-warn-count', String(report.issues.length));
    badge.appendChild(el('span', 'regmap-warn-label', '位域警告'));
    var shown = report.issues.slice(0, 3).map(fieldIssueText);
    if (report.issues.length > 3) shown.push('等 ' + (report.issues.length - 3) + ' 处');
    badge.appendChild(el('span', 'regmap-warn-text', shown.join('；')));
    return badge;
  }

  /* ---------- D3（v1.17）：寄存器地址区间重叠校验（只读） ----------
     只比较同一 table 内的寄存器；解析失败的寄存器（占位符/非地址）直接跳过，
     不参与比较、不产生任何提示。无重叠时调用方拿到 null（零 DOM 变化）。
     与位域徽标（data-sf-regmap-warn="overlap/overflow"）互不吞并。 */
  function addressNumber(value) {
    var raw = String(value == null ? '' : value).trim().replace(/_/g, '');
    if (!raw) return null;
    if (/^0x[0-9a-f]+$/i.test(raw)) return parseInt(raw.slice(2), 16);
    if (/^\d+$/.test(raw)) return parseInt(raw, 10);
    return null;
  }

  /* 区间口径：有 range 取两端；只有 offset 取 [offset, offset + ceil(width/8) - 1]。 */
  function addressSpan(register) {
    if (!register) return null;
    var range = address(register.range || register.addressRange || register.addr_range || '');
    var offset = address(register.offset || register.addr || register.address || '');
    if (!range && /-/.test(offset)) {
      range = offset;
      offset = offset.split('-')[0];
    }
    if (range) {
      var parts = range.split('-');
      if (parts.length !== 2) return null;
      var start = addressNumber(parts[0]);
      var end = addressNumber(parts[1]);
      if (start == null || end == null) return null;
      return { low: Math.min(start, end), high: Math.max(start, end) };
    }
    var base = addressNumber(offset);
    if (base == null) return null;
    /* 与 normalizeRegister 一致：width 缺失或 0 一律按 32 位（4 字节）推导。 */
    var width = integer(register.width, 0, 0, 128) || 32;
    var bytes = Math.max(1, Math.ceil(width / 8));
    return { low: base, high: base + bytes - 1 };
  }

  function addressHex(value) {
    var hex = Math.abs(value).toString(16);
    if (hex.length < 2) hex = '0' + hex;
    return (value < 0 ? '-0x' : '0x') + hex;
  }

  function addressSpanText(register) {
    var span = addressSpan(register);
    if (!span) return '';
    return '(' + addressHex(span.low) + '-' + addressHex(span.high) + ')';
  }

  /* 纯函数：给定 table，返回按声明顺序排列的重叠问题列表（同一对只报一次）。 */
  function addressIssues(table) {
    var registers = (table && (table.registers || table.entries)) || [];
    var items = [];
    registers.forEach(function (register) {
      var span = addressSpan(register);
      if (!span) return;
      items.push({ register: register, low: span.low, high: span.high });
    });
    var issues = [];
    items.forEach(function (item, position) {
      for (var next = position + 1; next < items.length; next++) {
        var other = items[next];
        var low = Math.max(item.low, other.low);
        var high = Math.min(item.high, other.high);
        if (low <= high) {
          issues.push({
            type: 'addr-overlap',
            register: item.register, other: other.register,
            low: low, high: high
          });
        }
      }
    });
    return issues;
  }

  function addressIssueText(issue) {
    var firstName = text(issue && issue.register && issue.register.name, 80) || '未命名寄存器';
    var secondName = text(issue && issue.other && issue.other.name, 80) || '未命名寄存器';
    return '寄存器 ' + firstName + addressSpanText(issue.register) +
      ' 与 ' + secondName + addressSpanText(issue.other) +
      ' 地址区间重叠于 ' + addressHex(issue.low) + '-' + addressHex(issue.high);
  }

  /* 表级徽标：最多展开 3 条，其余以「等 N 处」收尾；无问题时返回 null。 */
  function addressBadge(table) {
    var issues = addressIssues(table);
    if (!issues.length) return null;
    var badge = el('div', 'regmap-warn');
    badge.setAttribute('data-sf-regmap-warn', 'addr-overlap');
    badge.setAttribute('data-sf-regmap-warn-count', String(issues.length));
    badge.appendChild(el('span', 'regmap-warn-label', '地址警告'));
    var shown = issues.slice(0, 3).map(addressIssueText);
    if (issues.length > 3) shown.push('等 ' + (issues.length - 3) + ' 处');
    badge.appendChild(el('span', 'regmap-warn-text', shown.join('；')));
    return badge;
  }

  /* ---------- D3（v1.21.0）：寄存器地址越界（超出所属组 size，只读） ----------
     口径写死（不另解释）：
       1) 声明范围只来自「所属寄存器组的 size」：`A-B` → [A,B]，单值 `N` → [0,N]
          （单值理解为末偏移，与区间高端同义）；缺失或解析失败 → 整组跳过，零 DOM 变化。
       2) 寄存器区间取组内相对偏移：有 range 取两端，否则 [offset, offset+ceil(width/8)-1]。
       3) 越界判据 span.low < rangeLow || span.high > rangeHigh，每个寄存器最多一条。
     表的 base 与组的 base 不参与比较（不做绝对地址换算）。 */
  function rangeIssues(group, table) {
    var tables = (group && Array.isArray(group.tables)) ? group.tables : null;
    if (!tables) {
      group = normalizeGroup(group);
      tables = group.tables || [];
    }
    var issues = [];
    var sizeText = address(group && group.size);
    if (!sizeText) return issues;
    var range = null;
    var parts = sizeText.split('-');
    if (parts.length === 1) {
      var end = addressNumber(parts[0]);
      if (end != null) range = { low: 0, high: end };
    } else if (parts.length === 2) {
      var start = addressNumber(parts[0]);
      var stop = addressNumber(parts[1]);
      if (start != null && stop != null) range = { low: Math.min(start, stop), high: Math.max(start, stop) };
    }
    if (!range) return issues;
    var wanted = table ? String(table.id || '') : '';
    tables.forEach(function (item) {
      if (wanted && String(item.id || '') !== wanted) return;
      (item.registers || []).forEach(function (register) {
        var span = addressSpan(register);
        if (!span) return;
        if (span.low >= range.low && span.high <= range.high) return;
        issues.push({
          type: 'addr-out-of-range',
          table: item,
          register: register,
          low: span.low,
          high: span.high,
          rangeLow: range.low,
          rangeHigh: range.high
        });
      });
    });
    return issues;
  }

  function rangeIssueText(issue) {
    var name = text(issue && issue.register && issue.register.name, 80) || '未命名寄存器';
    return '寄存器 ' + name + addressSpanText(issue.register) +
      ' 超出声明范围 ' + addressHex(issue.rangeLow) + '-' + addressHex(issue.rangeHigh);
  }

  /* 表级徽标：位置与既有 addr-overlap 徽标完全相同（表地址行之后、第一个寄存器块之前），
     用不同的 label 文案「范围警告」区分，不新增 CSS；最多展开 3 条，其余「等 N 处」收尾。 */
  function rangeBadge(group, table) {
    var issues = rangeIssues(group, table);
    if (!issues.length) return null;
    var badge = el('div', 'regmap-warn');
    badge.setAttribute('data-sf-regmap-warn', 'addr-out-of-range');
    badge.setAttribute('data-sf-regmap-warn-count', String(issues.length));
    badge.appendChild(el('span', 'regmap-warn-label', '范围警告'));
    var shown = issues.slice(0, 3).map(rangeIssueText);
    if (issues.length > 3) shown.push('等 ' + (issues.length - 3) + ' 处');
    badge.appendChild(el('span', 'regmap-warn-text', shown.join('；')));
    return badge;
  }

  function rulerNode(high, low, offset) {
    var ruler = el('div', 'regmap-ruler');
    var count = high - low + 1;
    var shift = offset || 0;
    /* 0 最小宽度的等分列：标尺与位域行必须使用同一套列定义。 */
    ruler.style.gridTemplateColumns = 'repeat(' + count + ', minmax(0, 1fr))';
    for (var bit = high; bit >= low; bit--) {
      ruler.appendChild(el('span', 'regmap-bitnum', String(bit + shift)));
    }
    return ruler;
  }
  function segmentNode(segment, offset) {
    var span = el('div', 'regmap-seg');
    /* 位域段跨过的列数等于位宽，与标尺逐位对齐（不要用 flex 比例）。 */
    span.style.gridColumn = 'span ' + (segment.high - segment.low + 1);
    var shift = offset || 0;
    var bits = bitLabel(segment.high + shift, segment.low + shift);
    var name = '';
    if (segment.type === 'field') {
      var field = segment.field;
      span.classList.add('acc-' + accessClass(field.access));
      if (segment.index != null) span.setAttribute('data-reg-field', String(segment.index));
      name = field.name || '未命名';
    } else if (segment.type === 'empty') {
      span.classList.add('acc-empty');
      name = '未定义';
    } else {
      span.classList.add('acc-rsvd');
      name = 'RSVD';
    }
    /* 名称默认画在位域框内；鼠标悬浮时另用折线引出完整名称（见 bindRegmapHoverGlobal）。
       不再设置原生 title，避免系统提示框盖住折线标注。 */
    span.setAttribute('data-reg-full', name + ' [' + bits + ']');
    span.appendChild(el('span', 'regmap-seg-name', name));
    span.appendChild(el('span', 'regmap-seg-bits', bits));
    return span;
  }
  function lanesForRange(segments, high, low, offset) {
    var lanes = el('div', 'regmap-lanes');
    var count = high - low + 1;
    /* 与标尺共用同一套等分列，位域边界严格落在刻度分隔线上。 */
    lanes.style.gridTemplateColumns = 'repeat(' + count + ', minmax(0, 1fr))';
    segments.forEach(function (segment) {
      var top = Math.min(segment.high, high);
      var bottom = Math.max(segment.low, low);
      if (bottom > top) return;
      lanes.appendChild(segmentNode({
        type: segment.type,
        high: top,
        low: bottom,
        field: segment.field,
        index: segment.index
      }, offset));
    });
    if (!lanes.childNodes.length) {
      lanes.appendChild(segmentNode({ type: 'empty', high: high, low: low }, offset));
    }
    return lanes;
  }

  /* 悬浮引出层：默认不占版面，只有悬浮某个位域时绘制「竖线 + 横线」折线并显示完整名称。 */
  function fieldCallout() {
    var box = el('div', 'regmap-callout');
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'regmap-callout-line');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '26');
    var path = document.createElementNS(svgNS, 'path');
    path.setAttribute('class', 'regmap-callout-path');
    path.setAttribute('d', '');
    svg.appendChild(path);
    box.appendChild(svg);
    box.appendChild(el('div', 'regmap-callout-label'));
    return box;
  }
  function splitRegisterGraphic(register, width, options) {
    var chunkBits = options.splitBits || getDefaultSplitBytes() * 8;
    if (chunkBits < 8 || chunkBits > 64) chunkBits = 32;
    var wrapper = el('div', 'regmap-graphic regmap-split-graphic');
    var head = el('div', 'regmap-graphic-head');
    head.appendChild(el('span', 'regmap-graphic-name', register.name || '未命名寄存器'));
    var position = register.range || register.offset || '';
    head.appendChild(el('span', 'regmap-graphic-meta',
      (position ? position + ' · ' : '') + width + ' 位 · 每 ' + (chunkBits / 8) +
      ' 字节 · 分 ' + Math.ceil(width / chunkBits) + ' 行'));
    wrapper.appendChild(head);
    var high = width - 1;
    while (high >= 0) {
      var low = Math.max(0, high - (chunkBits - 1));
      var chunk = el('div', 'regmap-split-chunk');
      chunk.appendChild(el('div', 'regmap-split-head', '位 ' + bitLabel(high, low)));
      var sub = {
        name: register.name,
        offset: register.offset,
        range: register.range,
        width: high - low + 1,
        access: register.access,
        reset: register.reset,
        description: register.description,
        fields: []
      };
      (register.fields || []).forEach(function (field, fieldIndex) {
        var range = bitsRange(field.bits);
        if (!range) return;
        var top = Math.min(range.high, high);
        var bottom = Math.max(range.low, low);
        if (bottom > top) return;
        var hoverIndex = field._hoverIndex != null ? field._hoverIndex : fieldIndex;
        sub.fields.push({
          bits: bitLabel(top - low, bottom - low),
          width: top - bottom + 1,
          name: field.name + ((top !== range.high || bottom !== range.low) ? ' (续)' : ''),
          access: field.access,
          reset: field.reset,
          description: field.description,
          _hoverIndex: hoverIndex
        });
      });
      chunk.appendChild(registerGraphic(sub, {
        noSplit: true,
        hideHead: true,
        bitOffset: low
      }));
      wrapper.appendChild(chunk);
      high = low - 1;
    }
    return wrapper;
  }
  function registerGraphic(register, options) {
    options = options || {};
    var registerWidth = integer(register.width, 32, 1, 128);
    var splitBits = options.splitBits != null ? options.splitBits : getDefaultSplitBytes() * 8;
    if (registerWidth > splitBits && !options.noSplit) {
      return splitRegisterGraphic(register, registerWidth, {
        splitBits: splitBits
      });
    }
    var parsed = fieldSegments(register, registerWidth);
    var width = parsed.width;
    var segments = parsed.segments;
    var bitOffset = options.bitOffset || 0;
    var wrapper = el('div', 'regmap-graphic');
    if (!options.hideHead) {
      var head = el('div', 'regmap-graphic-head');
      head.appendChild(el('span', 'regmap-graphic-name', register.name || '未命名寄存器'));
      var position = register.range || register.offset || '';
      head.appendChild(el('span', 'regmap-graphic-meta',
        (position ? position + ' · ' : '') + width + ' 位'));
      wrapper.appendChild(head);
    }

    var scroll = el('div', 'regmap-bit-scroll');
    var inner = el('div', 'regmap-bit-inner');
    /* 名称直接画在位域框内，位宽再窄也只显示截断名；完整名称由悬浮折线引出。 */
    var baseWidth = Math.max(360, Math.min(900, width * (width > 32 ? 14 : 18)));
    inner.style.minWidth = baseWidth + 'px';
    inner.appendChild(rulerNode(width - 1, 0, bitOffset));
    inner.appendChild(lanesForRange(segments, width - 1, 0, bitOffset));
    inner.appendChild(fieldCallout());
    scroll.appendChild(inner);
    wrapper.appendChild(scroll);
    return wrapper;
  }

  function registerNode(register, tableId, splitBits) {
    var block = el('div', 'regmap-register');
    var head = el('div', 'regmap-reg-head');
    head.appendChild(el('span', 'regmap-offset', register.offset || '—'));
    head.appendChild(el('span', 'regmap-reg-name', register.name || '未命名寄存器'));
    var tags = el('span', 'regmap-tags');
    if (register.range) tags.appendChild(el('span', 'regmap-tag', '范围 ' + register.range));
    tags.appendChild(el('span', 'regmap-tag', (register.width || 32) + ' 位'));
    if (register.access) tags.appendChild(el('span', 'regmap-tag', register.access));
    if (register.reset) tags.appendChild(el('span', 'regmap-tag', '复位 ' + register.reset));
    head.appendChild(tags);
    block.appendChild(head);
    if (register.description) {
      block.appendChild(el('p', 'regmap-reg-desc', register.description));
    }
    if (register.fields && register.fields.length) {
      var table = el('table', 'regmap-fields');
      var thead = document.createElement('thead');
      var hr = document.createElement('tr');
      ['位域', '名称', '访问', '复位', '描述'].forEach(function (label) {
        hr.appendChild(el('th', '', label));
      });
      thead.appendChild(hr);
      table.appendChild(thead);
      var tbody = document.createElement('tbody');
      register.fields.forEach(function (field) {
        var tr = document.createElement('tr');
        tr.className = 'acc-' + accessClass(field.access);
        tr.appendChild(el('td', 'regmap-field-bits', field.bits || ''));
        tr.appendChild(el('td', 'regmap-field-name', field.name || ''));
        tr.appendChild(el('td', '', field.access || ''));
        tr.appendChild(el('td', '', field.reset || ''));
        tr.appendChild(el('td', '', field.description || ''));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      block.appendChild(table);
    } else {
      block.appendChild(el('div', 'regmap-no-fields', '未定义位域，可在侧栏编辑寄存器表补充。'));
    }
    /* D2：位域重叠/超宽徽标，位于寄存器标题与位域条之间；无问题时没有这个节点。 */
    var warning = warnBadge(register);
    if (warning) block.appendChild(warning);
    block.appendChild(registerGraphic(register, { splitBits: splitBits }));
    return block;
  }

  function renderFigure(group) {
    group = normalizeGroup(group);
    var figure = document.createElement('figure');
    figure.className = 'regmap';
    figure.id = 'regmap-group-' + domId(group.id);
    figure.setAttribute('data-regmap-group-id', group.id);
    figure.setAttribute('data-regmap-group-key', 'reggroup:' + String(group.name || '寄存器组').replace(/[{}]/g, ''));
    figure.setAttribute('data-regmap-src', JSON.stringify(serializeGroup(group), null, 2));
    figure.setAttribute('contenteditable', 'false');

    var head = el('div', 'regmap-head');
    var main = el('div', 'regmap-head-main');
    main.appendChild(el('span', 'regmap-badge', '寄存器组'));
    main.appendChild(el('span', 'regmap-title', group.name));
    head.appendChild(main);
    var meta = el('div', 'regmap-meta');
    if (group.base) meta.appendChild(el('span', 'regmap-meta-item', '基地址 ' + group.base));
    if (group.size) meta.appendChild(el('span', 'regmap-meta-item', '范围 ' + group.size));
    if (group.width) meta.appendChild(el('span', 'regmap-meta-item', '默认位宽 ' + group.width + ' 位'));
    meta.appendChild(el('span', 'regmap-meta-item',
      group.tables.length + ' 个表 · ' + countRegisters([group]) + ' 个寄存器'));
    head.appendChild(meta);
    figure.appendChild(head);

    if (group.description) figure.appendChild(el('p', 'regmap-desc', group.description));

    var legend = el('div', 'regmap-legend');
    [['acc-rw', 'RW'], ['acc-ro', 'RO'], ['acc-wo', 'WO'], ['acc-special', '特殊'],
      ['acc-rsvd', '保留']].forEach(function (item) {
      var span = el('span', 'regmap-legend-item');
      span.appendChild(el('i', 'regmap-dot ' + item[0]));
      span.appendChild(document.createTextNode(item[1]));
      legend.appendChild(span);
    });
    figure.appendChild(legend);

    if (!group.tables.length) {
      figure.appendChild(el('div', 'regmap-empty', '该寄存器组还没有寄存器表。'));
      return figure;
    }

    group.tables.forEach(function (table) {
      var section = el('section', 'regmap-table');
      section.id = 'regmap-table-' + domId(table.id);
      section.setAttribute('data-regmap-table-id', table.id);
      section.setAttribute('data-regmap-table-key', 'regtab:' + String(group.name || '') + '/' + String(table.name || '').replace(/[{}]/g, ''));
      var tableHead = el('div', 'regmap-table-head');
      tableHead.appendChild(el('h4', '', table.name));
      var tableAddress = table.base || group.base;
      if (tableAddress) tableHead.appendChild(el('span', 'regmap-table-base', '地址 ' + tableAddress));
      tableHead.appendChild(el('span', 'regmap-table-count', table.registers.length + ' 个寄存器'));
      if (table.splitBytes) {
        tableHead.appendChild(el('span', 'regmap-table-split',
          '按 ' + table.splitBytes + ' 字节拆分'));
      }
      section.appendChild(tableHead);
      if (table.description) section.appendChild(el('p', 'regmap-table-desc', table.description));
      /* D3：地址区间重叠提示（表级，位于地址行之后、第一个寄存器块之前；无重叠零 DOM） */
      var addressWarning = addressBadge(table);
      if (addressWarning) section.appendChild(addressWarning);
      /* D3（v1.21.0）：超出组 size 的越界提示。同一插入点，固定排在重叠徽标之后，互不吞并。 */
      var rangeWarning = rangeBadge(group, table);
      if (rangeWarning) section.appendChild(rangeWarning);
      if (!table.registers.length) {
        section.appendChild(el('div', 'regmap-empty', '该表还没有寄存器。'));
      } else {
        var splitBits = tableSplitBytes(table) * 8;
        var registerNameCounts = Object.create(null);
        var registerIndex = 0;
        table.registers.forEach(function (register) {
          registerIndex += 1;
          var baseName = String(register.name || '未命名寄存器').replace(/[{}]/g, '');
          registerNameCounts[baseName] = (registerNameCounts[baseName] || 0) + 1;
          var suffix = registerNameCounts[baseName] > 1 ? '-' + registerNameCounts[baseName] : '';
          var block = registerNode(register, table.id, splitBits);
          block.id = 'regmap-reg-' + domId(group.id) + '-' + domId(table.id) + '-' + registerIndex;
          block.setAttribute('data-regmap-register-key', 'reg:' + baseName + suffix);
          block.setAttribute('data-regmap-register-name', baseName);
          block.setAttribute('data-regmap-group-id', group.id);
          block.setAttribute('data-regmap-table-id', table.id);
          section.appendChild(block);
        });
      }
      figure.appendChild(section);
    });
    return figure;
  }

  function domId(value) {
    return String(value || '').replace(/[^\w-]/g, '_');
  }

  function renderIn(root) {
    if (!root) return;
    var codes = [];
    SF.$$('pre > code', root).forEach(function (code) {
      if (/(^|\s)language-regmap(\s|$)/i.test(code.className || '')) codes.push(code);
    });
    codes.forEach(function (code) {
      var pre = code.parentNode;
      var group;
      try {
        var data = JSON.parse(code.textContent || '');
        if (Array.isArray(data)) {
          data = { name: '寄存器组', tables: [{ name: '寄存器表', registers: data }] };
        }
        group = normalizeGroup(data);
      } catch (e) {
        if (pre && pre.classList) pre.classList.add('regmap-invalid');
        return;
      }
      if (!pre || !pre.parentNode) return;
      var figure = renderFigure(group);
      pre.parentNode.replaceChild(figure, pre);
    });
  }

  function refreshFigures(root) {
    if (!root) return;
    SF.$$('figure.regmap', root).forEach(function (figure) {
      var source = figure.getAttribute('data-regmap-src');
      if (!source) return;
      try {
        var group = normalizeGroup(JSON.parse(source));
        var next = renderFigure(group);
        if (figure.parentNode) figure.parentNode.replaceChild(next, figure);
      } catch (e) {}
    });
  }

  function renderGroupHtml(group, keepSource) {
    var holder = document.createElement('div');
    var figure = renderFigure(group);
    if (!keepSource) figure.removeAttribute('data-regmap-src');
    holder.appendChild(figure);
    return holder.innerHTML;
  }

  /* ---------- import from pasted code / tables ---------- */

  function splitCsvLine(line) {
    var cells = [], value = '', quoted = false;
    var source = String(line || '');
    for (var i = 0; i < source.length; i++) {
      var ch = source.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (source.charAt(i + 1) === '"') { value += '"'; i += 1; }
          else quoted = false;
        } else value += ch;
        continue;
      }
      if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(value); value = ''; }
      else value += ch;
    }
    cells.push(value);
    return cells.map(function (cell) { return cell.trim(); });
  }

  function splitTableRow(line) {
    var trimmed = String(line || '').trim();
    if (!trimmed) return [];
    if (trimmed.indexOf('|') >= 0) {
      if (trimmed.charAt(0) === '|') trimmed = trimmed.slice(1);
      if (trimmed.charAt(trimmed.length - 1) === '|') trimmed = trimmed.slice(0, -1);
      return trimmed.split('|').map(function (cell) { return cell.trim(); });
    }
    if (trimmed.indexOf('\t') >= 0) {
      return trimmed.split('\t').map(function (cell) { return cell.trim(); });
    }
    return splitCsvLine(trimmed);
  }

  function isSeparatorRow(cells) {
    return cells.length > 0 && cells.every(function (cell) {
      return /^:?-{2,}:?$/.test(String(cell || '').replace(/\s+/g, ''));
    });
  }

  function headerKey(cell) {
    return String(cell || '').trim().toLowerCase()
      .replace(/[\s_\-()（）/]/g, '');
  }

  function regColumnMap(header) {
    var map = {
      reg: -1, name: -1, field: -1, offset: -1, range: -1, width: -1,
      access: -1, reset: -1, bits: -1, desc: -1
    };
    header.forEach(function (cell, index) {
      var key = headerKey(cell);
      if (key === '寄存器' || key === 'register' || key === 'reg') map.reg = index;
      else if (key === '位域名' || key === '字段' || key === '字段名' || key === 'field' || key === 'fieldname' || key === 'bitfield') map.field = index;
      else if (key === '名称' || key === '寄存器名' || key === 'name' || key === 'registername') map.name = index;
      else if (key === '偏移' || key === '地址' || key === 'offset' || key === 'addr' || key === 'address') map.offset = index;
      else if (key === '地址范围' || key === '范围' || key === 'range' || key === 'addressrange') map.range = index;
      else if (key === '位宽' || key === 'width' || key === 'size') map.width = index;
      else if (key === '访问' || key === '权限' || key === 'access' || key === 'rw') map.access = index;
      else if (key === '复位' || key === '复位值' || key === 'reset' || key === 'default') map.reset = index;
      else if (key === '位域' || key === '位' || key === 'bits' || key === 'bit' || key === 'bitrange') map.bits = index;
      else if (key === '描述' || key === '说明' || key === 'description' || key === 'desc' || key === 'comment') map.desc = index;
    });
    return map;
  }

  function isRegisterHeader(cells) {
    var map = regColumnMap(cells);
    var hits = 0;
    Object.keys(map).forEach(function (key) { if (map[key] >= 0) hits += 1; });
    return hits >= 2;
  }

  function valueAt(row, index) {
    if (index == null || index < 0) return '';
    return String(row[index] == null ? '' : row[index]).trim();
  }

  function parseAddressValue(value) {
    var source = text(value, 80).replace(/_/g, '');
    var match = source.match(/^(?:0x|0X)([0-9a-fA-F]+)$/);
    if (match) return parseInt(match[1], 16);
    match = source.match(/^(\d+)$/);
    if (match) return parseInt(match[1], 10);
    return null;
  }

  function rowsToRegisters(rows) {
    if (!rows.length) return [];
    var header = rows[0];
    var map = regColumnMap(header);
    var registers = [];
    var byKey = Object.create(null);

    rows.slice(1).forEach(function (row) {
      if (!row || !row.length || isSeparatorRow(row)) return;
      var regName = valueAt(row, map.reg) || valueAt(row, map.name);
      var name = valueAt(row, map.name);
      var offset = address(valueAt(row, map.offset));
      var range = address(valueAt(row, map.range));
      var width = integer(valueAt(row, map.width), 32, 1, 128);
      var access = text(valueAt(row, map.access), 20).toUpperCase();
      var reset = text(valueAt(row, map.reset), 40);
      var bits = text(valueAt(row, map.bits), 40);
      var description = text(valueAt(row, map.desc), 500);
      var fieldName = valueAt(row, map.field);
      if (!fieldName && map.reg >= 0) fieldName = name;

      if (!regName && !offset) return;
      var registerName = regName || name || ('REG_' + offset.replace(/[^\w]/g, ''));
      var key = (registerName + '|' + offset + '|' + range).toLowerCase();
      var register = byKey[key];
      if (!register) {
        register = normalizeRegister({
          name: registerName,
          offset: offset,
          range: range,
          width: width,
          access: access || 'RW',
          reset: reset,
          description: bits ? '' : description,
          fields: []
        });
        byKey[key] = register;
        registers.push(register);
      } else {
        if (!register.width && width) register.width = width;
        if (!register.access && access) register.access = access;
        if (!register.reset && reset) register.reset = reset;
        if (!register.description && !bits && description) register.description = description;
      }
      if (bits) {
        register.fields.push(normalizeField({
          bits: bits,
          name: fieldName,
          access: access,
          reset: reset,
          description: description
        }));
      }
    });
    registers.forEach(function (register) {
      register.fields = register.fields.filter(function (field) {
        return field.bits || field.name;
      });
    });
    return registers.filter(function (register) { return register.name || register.offset; });
  }

  function parseVerilog(source) {
    var registers = [];
    var re = /(?:localparam|parameter)\s+(?:\[(\d+)\s*:\s*(\d+)\]\s+)?(?:logic\s+)?(?:\[[^\]]+\]\s+)?([A-Za-z_]\w*)\s*=\s*(?:(\d+)?'([hHbBdD]))?([0-9a-fA-F_xXzZ]+)\s*;/g;
    var match;
    while ((match = re.exec(source))) {
      var name = match[3];
      var msb = match[1] ? parseInt(match[1], 10) : null;
      var lsb = match[2] ? parseInt(match[2], 10) : null;
      var literalWidth = match[4] ? parseInt(match[4], 10) : null;
      var base = match[5] ? match[5].toLowerCase() : '';
      var rawValue = String(match[6] || '').replace(/_/g, '');
      if (!rawValue) continue;
      var hasHex = base === 'h' || /^0x/i.test(rawValue);
      if (!hasHex && !/REG|ADDR|OFFSET|ADDRESS/i.test(name)) continue;
      var value;
      if (base === 'h') value = parseInt(rawValue, 16);
      else if (base === 'b') value = parseInt(rawValue, 2);
      else if (base === 'd') value = parseInt(rawValue, 10);
      else if (/^0x/i.test(rawValue)) value = parseInt(rawValue.slice(2), 16);
      else value = parseInt(rawValue, 10);
      if (!isFinite(value)) continue;
      var width = literalWidth || (msb != null && lsb != null ? Math.abs(msb - lsb) + 1 : 32);
      registers.push(normalizeRegister({
        name: name,
        offset: '0x' + value.toString(16),
        width: width,
        access: /STATUS|ID|VERSION/i.test(name) ? 'RO' : 'RW',
        description: '从 Verilog 参数识别'
      }));
    }
    return registers;
  }

  function parseDefines(source) {
    var registers = [];
    var re = /^\s*#define\s+([A-Za-z_]\w*)\s+(?:\(\s*)?(0x[0-9a-fA-F_]+|\d+)/gm;
    var match;
    while ((match = re.exec(source))) {
      var name = match[1];
      var value = parseAddressValue(match[2]);
      if (value == null) continue;
      if (!/REG|ADDR|OFFSET|ADDRESS/i.test(name) && !/^0x/i.test(match[2])) continue;
      registers.push(normalizeRegister({
        name: name,
        offset: '0x' + value.toString(16),
        description: '从 C 宏识别'
      }));
    }
    return registers;
  }

  function parseFreeform(lines) {
    var registers = [];
    lines.forEach(function (line) {
      var match = line.match(/^\s*(0x[0-9a-fA-F_]+|\d+)\s*[\s,;:|–—-]+\s*([A-Za-z_]\w*)\s*(.*)$/);
      if (!match) return;
      var offset = address(match[1]);
      var name = match[2];
      var rest = match[3] || '';
      var width = 32;
      var widthMatch = rest.match(/\b(8|16|32|64|128)\s*(?:bit|位)?\b/i);
      if (widthMatch) width = parseInt(widthMatch[1], 10);
      var accessMatch = rest.match(/\b(RW|RO|WO|W1C|RC|RS|R|W)\b/);
      var access = accessMatch ? accessMatch[1].toUpperCase() : 'RW';
      var remaining = rest;
      if (widthMatch) remaining = remaining.replace(widthMatch[0], ' ');
      if (accessMatch) remaining = remaining.replace(accessMatch[0], ' ');
      var resetMatch = remaining.match(/\b(0x[0-9a-fA-F_]+|\d+)\b/);
      var reset = resetMatch ? resetMatch[1] : '';
      var description = remaining
        .replace(resetMatch ? resetMatch[0] : '', ' ')
        .replace(/^[\s,;:|–—-]+/, '')
        .trim();
      registers.push(normalizeRegister({
        name: name,
        offset: offset,
        width: width,
        access: access,
        reset: reset,
        description: description
      }));
    });
    return registers;
  }

  function parseRegisterText(source) {
    var raw = String(source == null ? '' : source).replace(/\r\n?/g, '\n');
    raw = raw.replace(/^\s*(`{3,}|~{3,})[^\n]*$/gm, '');
    var lines = raw.split('\n').map(function (line) { return line.trim(); })
      .filter(function (line) { return line && !/^\/\//.test(line); });
    if (!lines.length) return [];

    var header = splitTableRow(lines[0]);
    if (isRegisterHeader(header)) {
      var rows = lines.map(splitTableRow);
      var parsed = rowsToRegisters(rows);
      if (parsed.length) return parsed;
    }

    var delimited = lines.map(splitTableRow).filter(function (row) { return row.length > 1; });
    if (delimited.length === lines.length && delimited.length &&
      /^(0x|\d)/i.test(delimited[0][0] || '')) {
      var synthetic = ['偏移', '名称', '位宽', '访问', '复位', '描述'];
      var positional = rowsToRegisters([synthetic].concat(delimited));
      if (positional.length) return positional;
    }

    var registers = parseVerilog(raw);
    if (registers.length) return registers;
    registers = parseDefines(raw);
    if (registers.length) return registers;
    return parseFreeform(lines);
  }

  /* ---------- Markdown / HTML export ---------- */

  function mdCell(value) {
    return String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  }

  function toMarkdown(groups, options) {
    var opts = options || {};
    var lines = [];
    if (opts.title !== false) lines.push('# ' + (opts.title || '寄存器手册'), '');
    (groups || []).forEach(function (group) {
      lines.push('## ' + (group.name || '寄存器组'));
      if (group.base || group.size || group.width) {
        var meta = [];
        if (group.base) meta.push('基地址：`' + group.base + '`');
        if (group.size) meta.push('范围：`' + group.size + '`');
        if (group.width) meta.push('默认位宽：' + group.width + ' 位');
        lines.push('', meta.join(' · '));
      }
      if (group.description) lines.push('', group.description);
      (group.tables || []).forEach(function (table) {
        lines.push('', '### ' + (table.name || '寄存器表'));
        if (table.base) lines.push('', '地址：`' + table.base + '`');
        if (table.description) lines.push('', table.description);
        (table.registers || []).forEach(function (register) {
          var title = '#### ' + (register.name || '寄存器');
          if (register.offset) title += '（' + register.offset + '）';
          lines.push('', title);
          lines.push('', '| 项目 | 值 |', '| --- | --- |');
          if (register.offset) lines.push('| 偏移 | `' + mdCell(register.offset) + '` |');
          if (register.range) lines.push('| 地址范围 | `' + mdCell(register.range) + '` |');
          if (register.width) lines.push('| 位宽 | ' + register.width + ' |');
          if (register.access) lines.push('| 访问 | ' + mdCell(register.access) + ' |');
          if (register.reset) lines.push('| 复位值 | `' + mdCell(register.reset) + '` |');
          if (register.description) lines.push('| 描述 | ' + mdCell(register.description) + ' |');
          if (register.fields && register.fields.length) {
            lines.push('', '| 位域 | 位宽 | 名称 | 访问 | 复位 | 描述 |',
              '| --- | --- | --- | --- | --- | --- |');
            register.fields.forEach(function (field) {
              lines.push('| ' + [field.bits, field.width || '', field.name, field.access,
                field.reset, field.description].map(mdCell).join(' | ') + ' |');
            });
          }
        });
      });
    });
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  var PAGE_CSS = [
    'body{margin:0}',
    '.regmap-page-head{padding:44px 48px 18px;border-bottom:1px solid var(--line);background:var(--paper)}',
    '.regmap-page-head h1{margin:0;font-size:28px;letter-spacing:.02em}',
    '.regmap-page-head p{margin:8px 0 0;color:var(--ink-faint);font-size:12.5px}',
    '.regmap-page{display:flex;max-width:1400px;margin:0 auto;padding:28px 28px 80px;gap:28px}',
    '.regmap-toc{position:sticky;top:18px;align-self:flex-start;width:250px;flex:0 0 250px;',
    '  max-height:calc(100vh - 40px);overflow:auto;font-size:12.5px;line-height:1.7}',
    '.regmap-toc a{display:block;padding:3px 7px;border-radius:3px;color:var(--ink-soft);text-decoration:none}',
    '.regmap-toc a:hover{background:var(--accent-bg);color:var(--accent)}',
    '.regmap-toc .toc-table{padding-left:18px;color:var(--ink-faint)}',
    '.regmap-search{width:100%;box-sizing:border-box;margin:0 0 10px;padding:7px 9px;',
    '  border:1px solid var(--line);border-radius:3px;background:var(--paper);color:var(--ink);',
    '  font:12.5px/1.4 var(--font-serif)}',
    '.regmap-content{flex:1;min-width:0;max-width:1000px}',
    '.regmap-content .regmap{margin:0 0 34px}',
    '.regmap-empty-page{padding:40px;color:var(--ink-faint)}',
    '@media(max-width:900px){.regmap-page{display:block;padding:18px}.regmap-toc{position:static;width:auto;margin-bottom:18px}}',
    '@media print{.regmap-page-head{padding:0 0 12px}.regmap-page{display:block;padding:0;max-width:none}',
    '  .regmap-toc,.regmap-search{display:none}.regmap-content{max-width:none}',
    '  .regmap{break-inside:avoid}}'
  ].join('\n');

  function toHtml(groups, options) {
    var opts = options || {};
    var title = opts.title || '寄存器手册';
    var esc = SF.escapeHtml || function (value) { return String(value); };
    var toc = [];
    var content = [];
    (groups || []).forEach(function (group) {
      var gid = 'regmap-group-' + domId(group.id);
      toc.push('<a href="#' + esc(gid) + '">' + esc(group.name || '寄存器组') + '</a>');
      (group.tables || []).forEach(function (table) {
        var tid = 'regmap-table-' + domId(table.id);
        toc.push('<a class="toc-table" href="#' + esc(tid) + '">' + esc(table.name || '寄存器表') + '</a>');
      });
      content.push(renderGroupHtml(group, false));
    });
    var body = content.length ? content.join('\n') :
      '<div class="regmap-empty-page">本文档还没有寄存器定义。</div>';
    var exported = new Date().toLocaleString('zh-CN');
    return '<!DOCTYPE html>\n<html lang="zh-CN" data-theme="' + esc(opts.theme || (window.SF && SF.DEFAULT_THEME) || 'dark-modern') + '">\n' +
      '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + esc(title) + '</title>\n<style>\n' + (opts.css || '') + '\n' + PAGE_CSS + '\n</style></head>\n' +
      '<body class="regmap-page-body">\n' +
      '<header class="regmap-page-head"><h1>' + esc(title) + '</h1>' +
      '<p>共 ' + (groups || []).length + ' 个寄存器组 · ' + countRegisters(groups) +
      ' 个寄存器 · 导出于 ' + esc(exported) + '</p></header>\n' +
      '<main class="regmap-page"><nav class="regmap-toc">' +
      '<input id="regmap-search" class="regmap-search" type="search" placeholder="搜索寄存器或位域…">' +
      toc.join('') + '</nav><div class="regmap-content">' + body + '</div></main>\n' +
      '<script>\n' +
      '(function(){var input=document.getElementById("regmap-search");if(!input)return;' +
      'input.addEventListener("input",function(){var q=input.value.trim().toLowerCase();' +
      'Array.prototype.forEach.call(document.querySelectorAll(".regmap-table"),function(table){' +
      'var any=false;Array.prototype.forEach.call(table.querySelectorAll(".regmap-register"),function(reg){' +
      'var show=!q||reg.textContent.toLowerCase().indexOf(q)>=0;reg.style.display=show?"":"none";' +
      'if(show)any=true;});table.style.display=any?"":"none";});' +
      'Array.prototype.forEach.call(document.querySelectorAll(".regmap"),function(group){' +
      'var tables=group.querySelectorAll(".regmap-table");var any=false;' +
      'Array.prototype.forEach.call(tables,function(t){if(t.style.display!=="none")any=true;});' +
      'group.style.display=any?"":"none";});});})();\n' +
      hoverScript() + '\n' +
      '</script>\n</body></html>\n';
  }

  /* ---------- C / Verilog code export ---------- */
  function ident(value, fallback) {
    var name = String(value == null ? '' : value)
      .replace(/[^\w]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!name) name = fallback || 'REG';
    if (/^\d/.test(name)) name = 'R_' + name;
    return name;
  }
  function uniqueName(base, used) {
    var name = base || 'REG';
    var candidate = name;
    var n = 2;
    while (used[candidate.toLowerCase()]) {
      candidate = name + '_' + n;
      n += 1;
    }
    used[candidate.toLowerCase()] = true;
    return candidate;
  }
  var CODE_KEYWORDS = {
    int: 1, char: 1, short: 1, long: 1, float: 1, double: 1, void: 1,
    struct: 1, union: 1, enum: 1, typedef: 1, const: 1, static: 1, volatile: 1,
    signed: 1, unsigned: 1, register: 1, return: 1, if: 1, else: 1, for: 1,
    while: 1, do: 1, switch: 1, case: 1, default: 1, break: 1, continue: 1,
    logic: 1, wire: 1, reg: 1, input: 1, output: 1, inout: 1, module: 1,
    endmodule: 1, always: 1, assign: 1, bit: 1, byte: 1, packed: 1
  };
  function safeFieldName(value, fallback) {
    var name = ident(value, fallback).toLowerCase();
    if (CODE_KEYWORDS[name]) name += '_f';
    return name;
  }
  function codeNumber(value) {
    var text = String(value == null ? '' : value).replace(/_/g, '').trim();
    if (!text) return null;
    text = text.split('-')[0];
    var match = text.match(/^0x([0-9a-f]+)$/i);
    if (match) return parseInt(match[1], 16);
    match = text.match(/^(\d+)$/);
    if (match) return parseInt(match[1], 10);
    return null;
  }
  function cNumber(value, bits) {
    var width = bits > 32 ? 64 : 32;
    var hex = value.toString(16).padStart(width / 4, '0');
    return width > 32 ? 'UINT64_C(0x' + hex + ')' : '0x' + hex + 'u';
  }
  function vNumber(value, bits) {
    var width = bits > 64 ? 128 : (bits > 32 ? 64 : 32);
    var hex = value.toString(16).padStart(width / 4, '0');
    return width + "'h" + hex;
  }
  function cHexString(value, regWidth) {
    var number = codeNumber(value);
    if (number == null) return null;
    return cNumber(number, regWidth);
  }
  function vHexString(value, regWidth) {
    var number = codeNumber(value);
    if (number == null) return null;
    return vNumber(number, regWidth);
  }
  function fieldCoverage(register) {
    var width = Math.max(1, Math.min(128, parseInt(register.width, 10) || 32));
    var items = [];
    (register.fields || []).forEach(function (field, index) {
      var range = bitsRange(field.bits);
      if (!range) return;
      var high = Math.min(range.high, width - 1);
      var low = Math.max(range.low, 0);
      if (low > high) return;
      items.push({ high: high, low: low, field: field, index: index });
    });
    items.sort(function (a, b) { return a.low - b.low || a.high - b.high; });
    var segments = [];
    var cursor = 0;
    items.forEach(function (item) {
      if (item.low > cursor) {
        segments.push({ type: 'gap', low: cursor, high: item.low - 1 });
      }
      var low = Math.max(item.low, cursor);
      if (low <= item.high) {
        segments.push({
          type: 'field', low: low, high: item.high,
          field: item.field, index: item.index
        });
      }
      cursor = Math.max(cursor, item.high + 1);
    });
    if (cursor < width) segments.push({ type: 'gap', low: cursor, high: width - 1 });
    return { width: width, segments: segments };
  }
  function buildCodeModel(groups) {
    var usedPrefixes = Object.create(null);
    return (groups || []).map(function (group, groupIndex) {
      var groupKey = ident(group.name, 'GROUP_' + (groupIndex + 1));
      var groupBase = codeNumber(group.base);
      var model = {
        name: group.name,
        key: groupKey,
        base: groupBase,
        width: group.width || 32,
        tables: []
      };
      (group.tables || []).forEach(function (table, tableIndex) {
        var tableKey = ident(table.name, 'TABLE_' + (tableIndex + 1));
        var tableBase = codeNumber(table.base);
        if (tableBase == null) tableBase = groupBase;
        var tableModel = {
          name: table.name,
          key: tableKey,
          base: tableBase,
          registers: []
        };
        (table.registers || []).forEach(function (register, registerIndex) {
          var registerKey = ident(register.name, 'REG_' + (registerIndex + 1));
          var prefix = uniqueName(groupKey + '_' + tableKey + '_' + registerKey, usedPrefixes);
          var coverage = fieldCoverage(register);
          tableModel.registers.push({
            name: register.name || registerKey,
            key: registerKey,
            prefix: prefix.toUpperCase(),
            typeName: prefix.toLowerCase(),
            offset: codeNumber(register.offset),
            width: coverage.width,
            access: register.access || '',
            reset: register.reset || '',
            description: register.description || '',
            coverage: coverage,
            fields: coverage.segments.filter(function (segment) {
              return segment.type === 'field';
            })
          });
        });
        model.tables.push(tableModel);
      });
      return model;
    });
  }
  function cTypeForWidth(width) {
    if (width <= 8) return 'uint8_t';
    if (width <= 16) return 'uint16_t';
    if (width <= 32) return 'uint32_t';
    return 'uint64_t';
  }
  function registerComment(register, table, group) {
    var lines = [
      group.name + ' / ' + table.name + ' / ' + register.name,
      'offset ' + (register.offset == null ? '—' : '0x' + register.offset.toString(16)) +
        ', width ' + register.width + ' bit' +
        (register.width === 1 ? '' : 's') +
        (register.access ? ', access ' + register.access : '') +
        (register.reset ? ', reset ' + register.reset : '')
    ];
    if (register.description) lines.push(register.description);
    return lines.join('\n');
  }
  function cChunkBitsLines(register, chunkIndex, low, high, usedFields) {
    var lines = [];
    register.coverage.segments.forEach(function (segment) {
      var top = Math.min(segment.high, high);
      var bottom = Math.max(segment.low, low);
      if (bottom > top) return;
      var localHigh = top - low;
      var localLow = bottom - low;
      var segmentWidth = localHigh - localLow + 1;
      var fieldName;
      var note = ' /* [' + top + ':' + bottom + ']';
      if (segment.type === 'field') {
        fieldName = safeFieldName(segment.field.name,
          'FIELD_' + segment.low + '_' + segment.high);
        if (top !== segment.high || bottom !== segment.low) {
          fieldName += '_c' + chunkIndex;
        }
        fieldName = uniqueName(fieldName, usedFields);
        if (segment.field.access) note += ' ' + segment.field.access;
        if (segment.field.reset) note += ' reset ' + segment.field.reset;
      } else {
        fieldName = 'rsvd_c' + chunkIndex + '_' + localLow + '_' + localHigh;
      }
      note += ' */';
      lines.push('    uint64_t ' + fieldName + ' : ' + segmentWidth + ';' + note);
    });
    return lines;
  }
  function toCStruct(groups) {
    var model = buildCodeModel(groups);
    var lines = [
      '/* Generated by SpaceFibre Desk. Do not edit manually. */',
      '/* Bitfield declaration order is LSB -> MSB and assumes a little-endian compiler. */',
      '/* Verify bitfield layout with your toolchain before using it for MMIO access. */',
      '#ifndef SPACEFIBRE_REGMAP_H',
      '#define SPACEFIBRE_REGMAP_H',
      '',
      '#include <stdint.h>',
      ''
    ];
    model.forEach(function (group) {
      lines.push('/* ===== ' + group.name + ' ===== */');
      group.tables.forEach(function (table) {
        table.registers.forEach(function (register) {
          var usedFields = Object.create(null);
          var comment = registerComment(register, table, group)
            .split('\n').map(function (line) { return '   ' + line; }).join('\n');
          lines.push('/*\n' + comment + '\n*/');
          if (register.width <= 64) {
            lines.push('typedef struct {');
            register.coverage.segments.forEach(function (segment) {
              var segmentWidth = segment.high - segment.low + 1;
              var fieldName;
              var note = ' /* [' + segment.high + ':' + segment.low + ']';
              if (segment.type === 'field') {
                fieldName = uniqueName(
                  safeFieldName(segment.field.name,
                    'FIELD_' + segment.low + '_' + segment.high),
                  usedFields
                );
                if (segment.field.access) note += ' ' + segment.field.access;
                if (segment.field.reset) note += ' reset ' + segment.field.reset;
              } else {
                fieldName = 'rsvd_' + segment.low + '_' + segment.high;
              }
              note += ' */';
              lines.push('    ' + cTypeForWidth(register.width) + ' ' + fieldName +
                ' : ' + segmentWidth + ';' + note);
            });
            lines.push('} ' + register.typeName + '_bits_t;');
            lines.push('typedef union {');
            lines.push('    ' + cTypeForWidth(register.width) + ' raw;');
            lines.push('    ' + register.typeName + '_bits_t bits;');
            lines.push('} ' + register.typeName + '_t;');
            lines.push('');
            return;
          }
          var chunkCount = Math.ceil(register.width / 64);
          var chunks = [];
          for (var c = 0; c < chunkCount; c++) {
            var low = c * 64;
            var high = Math.min(register.width - 1, low + 63);
            chunks.push({ low: low, high: high });
            lines.push('typedef struct {');
            cChunkBitsLines(register, c, low, high, usedFields).forEach(function (line) {
              lines.push(line);
            });
            lines.push('} ' + register.typeName + '_c' + c + '_bits_t;');
          }
          lines.push('typedef union {');
          lines.push('    uint64_t raw[' + chunkCount + ']; ' +
            '/* raw[0] = bits 63:0, raw[1] = bits 127:64 (little-endian) */');
          lines.push('    struct {');
          chunks.forEach(function (chunk, index) {
            lines.push('        ' + register.typeName + '_c' + index +
              '_bits_t c' + index + ';');
          });
          lines.push('    } bits;');
          lines.push('} ' + register.typeName + '_t;');
          lines.push('');
        });
      });
    });
    lines.push('#endif /* SPACEFIBRE_REGMAP_H */');
    return lines.join('\n') + '\n';
  }
  function toCMacros(groups) {
    var model = buildCodeModel(groups);
    var lines = [
      '/* Generated by SpaceFibre Desk. Do not edit manually. */',
      '#ifndef SPACEFIBRE_REGMAP_MACROS_H',
      '#define SPACEFIBRE_REGMAP_MACROS_H',
      '',
      '#include <stdint.h>',
      ''
    ];
    model.forEach(function (group) {
      var groupKey = group.key.toUpperCase();
      lines.push('/* ===== ' + group.name + ' ===== */');
      if (group.base != null) {
        lines.push('#define ' + groupKey + '_BASE ' + cNumber(group.base, 32));
      }
      group.tables.forEach(function (table) {
        var tableKey = groupKey + '_' + table.key.toUpperCase();
        if (table.base != null) {
          lines.push('#define ' + tableKey + '_BASE ' + cNumber(table.base, 32));
        }
        table.registers.forEach(function (register) {
          lines.push('');
          lines.push('/* ' + group.name + ' / ' + table.name + ' / ' + register.name + ' */');
          lines.push('#define ' + register.prefix + '_WIDTH ' + register.width);
          if (register.offset != null) {
            lines.push('#define ' + register.prefix + '_OFFSET ' +
              cNumber(register.offset, 32));
          }
          if (table.base != null && register.offset != null) {
            lines.push('#define ' + register.prefix + '_ADDR (' +
              tableKey + '_BASE + ' + register.prefix + '_OFFSET)');
          }
          var reset = register.width <= 64 ? cHexString(register.reset, register.width) : null;
          if (reset) lines.push('#define ' + register.prefix + '_RESET ' + reset);
          if (register.width > 64 && register.reset) {
            lines.push('/* reset ' + register.reset + ' spans multiple 64-bit words */');
          }
          var usedFields = Object.create(null);
          register.fields.forEach(function (segment) {
            var fieldName = uniqueName(
              safeFieldName(segment.field.name, 'FIELD_' + segment.low + '_' + segment.high),
              usedFields
            ).toUpperCase();
            var fieldWidth = segment.high - segment.low + 1;
            lines.push('#define ' + register.prefix + '_' + fieldName + '_POS ' + segment.low);
            lines.push('#define ' + register.prefix + '_' + fieldName + '_WIDTH ' + fieldWidth);
            if (register.width <= 64) {
              var bits = register.width > 32 ? 64 : 32;
              var mask = ((BigInt(1) << BigInt(fieldWidth)) - BigInt(1)) << BigInt(segment.low);
              var maskHex = mask.toString(16).padStart(bits / 4, '0');
              var maskLiteral = bits > 32 ? 'UINT64_C(0x' + maskHex + ')' : '0x' + maskHex + 'u';
              lines.push('#define ' + register.prefix + '_' + fieldName + '_MSK ' + maskLiteral);
              var fieldReset = cHexString(segment.field.reset, register.width);
              if (fieldReset) {
                lines.push('#define ' + register.prefix + '_' + fieldName +
                  '_RESET ' + fieldReset);
              }
            } else {
              var loWidth = Math.max(0, Math.min(segment.high, 63) - segment.low + 1);
              var hiStart = Math.max(segment.low, 64);
              var hiWidth = Math.max(0, segment.high - hiStart + 1);
              var loMask = loWidth > 0 ?
                (((BigInt(1) << BigInt(loWidth)) - BigInt(1)) << BigInt(segment.low)) :
                BigInt(0);
              var hiMask = hiWidth > 0 ?
                (((BigInt(1) << BigInt(hiWidth)) - BigInt(1)) << BigInt(hiStart - 64)) :
                BigInt(0);
              lines.push('#define ' + register.prefix + '_' + fieldName + '_MSK_LO ' +
                cNumber(loMask, 64));
              lines.push('#define ' + register.prefix + '_' + fieldName + '_MSK_HI ' +
                cNumber(hiMask, 64));
              if (segment.field.reset) {
                lines.push('/* ' + fieldName + ' reset ' + segment.field.reset +
                  ' spans multiple words */');
              }
            }
          });
        });
      });
    });
    lines.push('');
    lines.push('#endif /* SPACEFIBRE_REGMAP_MACROS_H */');
    return lines.join('\n') + '\n';
  }
  function toVerilogStruct(groups) {
    var model = buildCodeModel(groups);
    var lines = [
      '// Generated by SpaceFibre Desk. Do not edit manually.',
      '`ifndef SPACEFIBRE_REGMAP_SV',
      '`define SPACEFIBRE_REGMAP_SV',
      ''
    ];
    model.forEach(function (group) {
      lines.push('// ===== ' + group.name + ' =====');
      group.tables.forEach(function (table) {
        table.registers.forEach(function (register) {
          var usedFields = Object.create(null);
          var comment = registerComment(register, table, group)
            .split('\n').map(function (line) { return '// ' + line; }).join('\n');
          lines.push(comment);
          lines.push('typedef struct packed {');
          register.coverage.segments.slice().reverse().forEach(function (segment) {
            var fieldWidth = segment.high - segment.low + 1;
            var fieldName;
            if (segment.type === 'field') {
              fieldName = uniqueName(
                safeFieldName(segment.field.name, 'FIELD_' + segment.low + '_' + segment.high),
                usedFields
              );
            } else {
              fieldName = 'rsvd_' + segment.low + '_' + segment.high;
            }
            var decl = fieldWidth > 1 ?
              'logic [' + (fieldWidth - 1) + ':0] ' + fieldName + ';' :
              'logic ' + fieldName + ';';
            var note = ' // [' + segment.high + ':' + segment.low + ']';
            if (segment.type === 'field') {
              if (segment.field.access) note += ' ' + segment.field.access;
              if (segment.field.reset) note += ' reset ' + segment.field.reset;
            }
            lines.push('    ' + decl + note);
          });
          lines.push('} ' + register.typeName + '_t;');
          lines.push('');
        });
      });
    });
    lines.push('`endif // SPACEFIBRE_REGMAP_SV');
    return lines.join('\n') + '\n';
  }
  function toVerilogMacros(groups) {
    var model = buildCodeModel(groups);
    var lines = [
      '// Generated by SpaceFibre Desk. Do not edit manually.',
      '`ifndef SPACEFIBRE_REGMAP_VH',
      '`define SPACEFIBRE_REGMAP_VH',
      ''
    ];
    model.forEach(function (group) {
      var groupKey = group.key.toUpperCase();
      lines.push('// ===== ' + group.name + ' =====');
      if (group.base != null) {
        lines.push('`define ' + groupKey + '_BASE ' + vNumber(group.base, 32));
      }
      group.tables.forEach(function (table) {
        var tableKey = groupKey + '_' + table.key.toUpperCase();
        if (table.base != null) {
          lines.push('`define ' + tableKey + '_BASE ' + vNumber(table.base, 32));
        }
        table.registers.forEach(function (register) {
          lines.push('');
          lines.push('// ' + group.name + ' / ' + table.name + ' / ' + register.name);
          lines.push('`define ' + register.prefix + '_WIDTH ' + register.width);
          if (register.offset != null) {
            lines.push('`define ' + register.prefix + '_OFFSET ' +
              vNumber(register.offset, 32));
          }
          if (table.base != null && register.offset != null) {
            lines.push('`define ' + register.prefix + '_ADDR (`' + tableKey +
              '_BASE + `' + register.prefix + '_OFFSET)');
          }
          var reset = vHexString(register.reset, register.width);
          if (reset) lines.push('`define ' + register.prefix + '_RESET ' + reset);
          var usedFields = Object.create(null);
          register.fields.forEach(function (segment) {
            var fieldName = uniqueName(
              safeFieldName(segment.field.name, 'FIELD_' + segment.low + '_' + segment.high),
              usedFields
            ).toUpperCase();
            var fieldWidth = segment.high - segment.low + 1;
            var bits = register.width > 64 ? 128 : (register.width > 32 ? 64 : 32);
            var mask = ((BigInt(1) << BigInt(fieldWidth)) - BigInt(1)) << BigInt(segment.low);
            var maskHex = mask.toString(16).padStart(bits / 4, '0');
            lines.push('`define ' + register.prefix + '_' + fieldName + '_POS ' + segment.low);
            lines.push('`define ' + register.prefix + '_' + fieldName + '_WIDTH ' + fieldWidth);
            lines.push('`define ' + register.prefix + '_' + fieldName + '_MSK ' +
              bits + "'h" + maskHex);
            var fieldReset = vHexString(segment.field.reset, register.width);
            if (fieldReset) {
              lines.push('`define ' + register.prefix + '_' + fieldName +
                '_RESET ' + fieldReset);
            }
          });
        });
      });
    });
    lines.push('');
    lines.push('`endif // SPACEFIBRE_REGMAP_VH');
    return lines.join('\n') + '\n';
  }
  /* ---------- UVM RAL 子集导出（v1.27.0） ----------
     只读生成：数据模型复用 buildCodeModel，遍历顺序 组 → 表 → 寄存器 → 字段，
     同一输入两次生成逐字节相同（无时间戳、无随机量）。
     口径：access 白名单之外的字段按 RW 输出并在文件头记录原值；保留段（RSVD* / gap）
     不建 uvm_reg_field；宽度严格 > 64 位的寄存器在文件头提示 UVM_REG_DATA_WIDTH
     （64 位是 UVM 默认宽度，不出 NOTE，避免淹没真正的越界警告）。 */
  var UVM_FIELD_ACCESS = {
    RW: 1, RO: 1, WO: 1, W1C: 1, W1S: 1, W1T: 1, W0C: 1, W0S: 1, W0T: 1,
    RC: 1, RS: 1, WRC: 1, WRS: 1, WC: 1, WS: 1, WSRC: 1, WCRS: 1,
    W1SRC: 1, W1CRS: 1, W0SRC: 1, W0CRS: 1
  };

  function uvmStem(value) {
    var name = ident(value, 'regmap').toLowerCase();
    return name || 'regmap';
  }

  function uvmHex(value) {
    var number = typeof value === 'number' && isFinite(value) ? value : 0;
    return "'h" + number.toString(16);
  }

  function uvmRegisterAccess(register) {
    var access = String(register && register.access || '').trim().toUpperCase();
    if (access === 'RO') return 'RO';
    if (access === 'WO') return 'WO';
    return 'RW';
  }

  function uvmFieldAccess(field, register) {
    var own = String(field && field.access || '').trim().toUpperCase();
    if (own) return own;
    return String(register && register.access || '').trim().toUpperCase();
  }

  function uvmResetLiteral(value) {
    var number = codeNumber(value);
    if (number == null) return { text: "'h0", missing: true };
    return { text: "'h" + number.toString(16), missing: false };
  }

  function toUvmRal(groups, options) {
    var model = buildCodeModel(groups);
    var stem = uvmStem(options && options.stem);
    var header = [
      '// Generated by SpaceFibre Desk. Do not edit manually.',
      '// UVM RAL subset export. Review access / reset mapping before use.'
    ];
    var wideNotes = [];
    var unknownValues = [];
    var unknownCounts = Object.create(null);
    var unknownTotal = 0;
    var packageBody = [];
    var usedBlocks = Object.create(null);

    model.forEach(function (group, groupIndex) {
      var rawGroup = (groups || [])[groupIndex] || {};
      var blockKey = uniqueName(
        ident(rawGroup.id || group.key, 'REG_BLOCK_' + (groupIndex + 1)).toLowerCase(),
        usedBlocks
      );
      var registerLines = [];
      var buildLines = [];
      var usedRegisters = Object.create(null);
      var hasFields = false;

      group.tables.forEach(function (table) {
        table.registers.forEach(function (register) {
          var regKey = uniqueName(register.key, usedRegisters);
          registerLines.push('    uvm_reg ' + regKey + ';');
          buildLines.push('      // ' + group.name + ' / ' + table.name + ' / ' + register.name);
          buildLines.push('      ' + regKey + ' = uvm_reg::type_id::create("' +
            String(register.key).toUpperCase() + '");');
          buildLines.push('      ' + regKey + '.configure(this, null, "");');
          buildLines.push('      ' + regKey + '.build();');

          var reserved = [];
          var fieldLines = [];
          register.coverage.segments.forEach(function (segment) {
            var rangeText = '[' + segment.high + ':' + segment.low + ']';
            if (segment.type === 'gap') { reserved.push(rangeText); return; }
            var fieldName = String(segment.field && segment.field.name || '').trim();
            if (/^RSVD/i.test(fieldName)) { reserved.push(rangeText); return; }

            var access = uvmFieldAccess(segment.field, register);
            var accessOk = !!UVM_FIELD_ACCESS[access];
            if (access && !accessOk) {
              if (!unknownCounts[access]) {
                unknownCounts[access] = 0;
                unknownValues.push(access);
              }
              unknownCounts[access] += 1;
              unknownTotal += 1;
            }
            var reset = uvmResetLiteral(segment.field && segment.field.reset);
            var fieldWidth = segment.high - segment.low + 1;
            var fieldLabel = fieldName || ('FIELD_' + segment.low);
            fieldLabel = fieldLabel.replace(/["\\]/g, '_');
            fieldLines.push('      f = uvm_reg_field::type_id::create("' + fieldLabel + '");');
            fieldLines.push('      f.configure(' + regKey + ', ' + fieldWidth + ', ' +
              segment.low + ', "' + (accessOk ? access : 'RW') + '", 0, ' + reset.text +
              ', 1, 1, 1);' + (reset.missing ? ' // reset 未声明，按 0 输出' : ''));
            hasFields = true;
          });
          if (reserved.length) {
            buildLines.push('      // reserved: ' + reserved.join(', '));
          }
          fieldLines.forEach(function (line) { buildLines.push(line); });
          if (register.width > 64) {
            wideNotes.push('// NOTE: ' + String(register.key).toUpperCase() + ' 宽 ' +
              register.width + ' 位，需 UVM_REG_DATA_WIDTH >= ' + register.width);
          }
          if (register.offset == null) {
            buildLines.push('      // offset 未声明');
          } else if (group.base == null) {
            buildLines.push('      // add_reg 待补（default_map 未建立）：' + regKey + ', ' +
              uvmHex(register.offset) + ', "' + uvmRegisterAccess(register) + '"');
          } else {
            buildLines.push('      default_map.add_reg(' + regKey + ', ' +
              uvmHex(register.offset) + ', "' + uvmRegisterAccess(register) + '");');
          }
        });
      });

      var groupLines = [];
      groupLines.push('  class ' + blockKey + '_reg_block extends uvm_reg_block;');
      registerLines.forEach(function (line) { groupLines.push(line); });
      groupLines.push('');
      groupLines.push('    function new(string name = "' + blockKey + '_reg_block");');
      groupLines.push('      super.new(name, UVM_NO_COVERAGE);');
      groupLines.push('    endfunction');
      groupLines.push('');
      groupLines.push('    virtual function void build();');
      if (hasFields) groupLines.push('      uvm_reg_field f;');
      if (group.base == null) {
        groupLines.push('      // base 未声明，default_map 需手工补');
      } else {
        var busBytes = Math.max(1, Math.round((group.width || 32) / 8));
        groupLines.push('      default_map = create_map("", ' + uvmHex(group.base) + ', ' +
          busBytes + ', UVM_LITTLE_ENDIAN, 0);');
      }
      buildLines.forEach(function (line) { groupLines.push(line); });
      groupLines.push('    endfunction');
      groupLines.push('  endclass');
      packageBody.push(groupLines.join('\n'));
    });

    if (unknownTotal) {
      var listed = unknownValues.slice(0, 3).map(function (value) {
        return '"' + value + '"';
      }).join('、');
      header.push('// access 未识别 → RW：' + listed +
        (unknownValues.length > 3 ? ' 等' : '') + '（共 ' + unknownTotal + ' 处）');
    }
    wideNotes.forEach(function (note) { header.push(note); });

    var lines = header.slice();
    lines.push('');
    lines.push('package ' + stem + '_ral_pkg;');
    lines.push('  import uvm_pkg::*;');
    lines.push('  `include "uvm_macros.svh"');
    lines.push('');
    packageBody.forEach(function (body) {
      lines.push(body);
      lines.push('');
    });
    lines.push('endpackage');
    return lines.join('\n') + '\n';
  }

  /* ---------- SystemRDL 2.0 片段导出（v1.32.0 D.2） ----------
     数据模型复用 buildCodeModel()（:1462-1508），不新建解析；遍历顺序 组 → 表 → 寄存器 → 字段，
     同一输入两次生成逐字节相同（无时间戳、无随机量），与 UVM RAL（:1824-1992）同口径。
     映射口径（规格 §D.2 写死，不自由发挥）：
       组     → `addrmap <组 key 大写> { … }`，组名与基址写进注释；
       寄存器 → `reg { regwidth = …; [desc = "…";] field { … } } <REG名> @ 0x<offset>;`；
       位域   → 区间取 coverage.segments（保留位 RSVD* 与空隙不建 field，位位置由 [hi:lo] 表达）；
       复位   → `reset = 0x…;`（只有字段自带 reset 才写，不猜）；
       access → RDL_FIELD_ACCESS 白名单，未识别按 sw=rw;hw=r; 生成 + 该 field 行尾注释原值 +
                文件头汇总「未识别 access：<原值> × <处数>」；
       缺 offset / 缺 base / 缺字段名 → 只写注释，不猜值、不丢位。
     不做（规格 §D.2「不做」）：regfile 层次实例化 / mem / constraint / UDP / hdl_path / IP-XACT / 反向导入。 */
  var RDL_FIELD_ACCESS = {
    RW: { sw: 'rw', hw: 'r', prop: '' },
    RO: { sw: 'r', hw: 'rw', prop: '' },
    WO: { sw: 'w', hw: 'r', prop: '' },
    W1C: { sw: 'rw', hw: 'r', prop: 'woclr;' },
    W1S: { sw: 'rw', hw: 'r', prop: 'woset;' },
    W1T: { sw: 'rw', hw: 'r', prop: 'wot;' },
    W0C: { sw: 'rw', hw: 'r', prop: 'wzc;' },
    W0S: { sw: 'rw', hw: 'r', prop: 'wzs;' },
    W0T: { sw: 'rw', hw: 'r', prop: 'wzt;' }
  };
  /* 描述文本进 RDL 字符串字面量：去引号/反斜杠/换行，压成一行。 */
  function rdlText(value) {
    return String(value == null ? '' : value)
      .replace(/["\\]/g, ' ')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function rdlHex(number) {
    return '0x' + (typeof number === 'number' && isFinite(number) ? number : 0).toString(16);
  }
  /* 字段 access：自己声明的优先，缺省继承寄存器（与 UVM RAL :1853 同口径）。 */
  function rdlFieldAccess(field, register) {
    var own = String(field && field.access || '').trim().toUpperCase();
    if (own) return own;
    return String(register && register.access || '').trim().toUpperCase();
  }
  function toSystemRdl(groups, options) {
    var model = buildCodeModel(groups);
    var version = rdlText(options && options.version);
    var header = [
      '// Generated by TechWriter' + (version ? ' ' + version : '') +
        ' · SystemRDL 2.0 片段（不含顶层实例化）',
      '// 只读导出：数据来自文档里的 regmap 块；改寄存器请改源文档后重新导出。',
      '// 保留位（RSVD*）与位域空隙不建 field，位位置由各 field 的 [hi:lo] 表达。'
    ];
    var unknownValues = [];
    var unknownCounts = Object.create(null);
    var unknownTotal = 0;
    var body = [];
    var usedAddrmaps = Object.create(null);

    model.forEach(function (group, groupIndex) {
      var rawGroup = (groups || [])[groupIndex] || {};
      var addrKey = uniqueName(
        ident(rawGroup.id || group.key, 'ADDRMAP_' + (groupIndex + 1)).toUpperCase(),
        usedAddrmaps
      );
      body.push('addrmap ' + addrKey + ' {');
      body.push('    // 组：' + rdlText(group.name || addrKey));
      body.push('    // 基址：' + (group.base == null ? '未声明' : rdlHex(group.base)));
      var usedRegs = Object.create(null);
      var emittedRegs = 0;

      group.tables.forEach(function (table) {
        var tableBaseNote = table.base == null ? 'base 未声明'
          : 'base ' + rdlHex(table.base);
        body.push('    // 表：' + rdlText(table.name || '未命名表') + '（' + tableBaseNote + '）');
        table.registers.forEach(function (register) {
          var regKey = uniqueName(register.key, usedRegs);
          var usedFields = Object.create(null);
          var fieldLines = [];
          var reserved = [];

          register.coverage.segments.forEach(function (segment) {
            var rangeText = '[' + segment.high + ':' + segment.low + ']';
            if (segment.type === 'gap') { reserved.push(rangeText); return; }
            var rawName = String(segment.field && segment.field.name || '').trim();
            if (!rawName) {
              /* 缺字段名：不猜名字，但位区间必须留在产物里（不丢位）。 */
              fieldLines.push('        // 位域 ' + rangeText + ' 缺字段名：未生成 field');
              return;
            }
            if (/^RSVD/i.test(rawName)) { reserved.push(rangeText); return; }
            var access = rdlFieldAccess(segment.field, register);
            var spec = RDL_FIELD_ACCESS[access];
            var accessNote = '';
            if (!spec) {
              if (access) {
                if (!unknownCounts[access]) {
                  unknownCounts[access] = 0;
                  unknownValues.push(access);
                }
                unknownCounts[access] += 1;
                unknownTotal += 1;
                accessNote = ' // access: ' + access + '（未识别，按 RW 处理）';
              }
              spec = RDL_FIELD_ACCESS.RW;
            }
            var fieldName = uniqueName(
              safeFieldName(rawName, 'FIELD_' + segment.low + '_' + segment.high),
              usedFields
            );
            var resetNumber = codeNumber(segment.field && segment.field.reset);
            fieldLines.push('        field {');
            fieldLines.push('            sw = ' + spec.sw + ';');
            fieldLines.push('            hw = ' + spec.hw + ';');
            if (spec.prop) fieldLines.push('            ' + spec.prop);
            if (resetNumber != null) fieldLines.push('            reset = ' + rdlHex(resetNumber) + ';');
            fieldLines.push('        } ' + fieldName + '[' + segment.high + ':' + segment.low + '];' +
              accessNote);
          });

          if (reserved.length) {
            body.push('    // ' + regKey + ' reserved：' + reserved.join('、'));
          }
          body.push('    // 寄存器：' + rdlText(register.name || regKey) +
            (register.access ? '（access ' + register.access + '）' : ''));
          body.push('    reg {');
          body.push('        regwidth = ' + register.width + ';');
          var desc = rdlText(register.description);
          if (desc) body.push('        desc = "' + desc + '";');
          fieldLines.forEach(function (line) { body.push(line); });
          body.push('    } ' + regKey +
            (register.offset == null ? ';' : ' @ ' + rdlHex(register.offset) + ';'));
          if (register.offset == null) {
            body.push('    // ' + regKey + ' offset 未声明：未写 @ 地址（不猜值）');
          }
          emittedRegs += 1;
        });
      });
      if (!emittedRegs) body.push('    // 本组没有可导出的寄存器（tables 为空）');
      body.push('};');
      body.push('');
    });

    if (unknownTotal) {
      var listed = unknownValues.slice(0, 3).join('、');
      header.push('// 未识别 access：' + listed + (unknownValues.length > 3 ? ' 等' : '') +
        ' × ' + unknownTotal + '（按 sw=rw;hw=r; 生成，该 field 行尾有原值注释）');
    }
    var lines = header.slice();
    lines.push('');
    if (!model.length) lines.push('// regmap 为空：没有可导出的 addrmap');
    body.forEach(function (line) { lines.push(line); });
    return lines.join('\n').replace(/\n+$/, '') + '\n';
  }

  /* ---------- WaveDrom `reg` 源码导出（v1.33.0 D.1） ----------
     产物是一个 JSON 数组，一个元素 = 一个寄存器，按文档出现顺序：
       [{ "name": …, "reg": [{ "bits": N, "name": …, "attr": … }…],
          "config": { "bits": <寄存器位宽>, "lanes": 1 } }]
     规则（需求规格 §D.1「输出契约」写死，改动即破坏契约）：
       ● bits = high - low + 1，段按位号降序（高位在前）；
       ● RSVD* / 缺字段名 / 位域空隙合并成一条 { bits, name: 'RSVD' }，不带 attr 键；
       ● attr 透传 regmap 的 access（字段自己声明的优先，缺省继承寄存器，与 rdlFieldAccess 同口径），
         无 access 时省略该键；
       ● config.bits = register.width（模型自带），config.lanes 固定 1；
       ● 数值一律十进制整数、不加引号；末尾一个 \n；不写 type 字段
         （WaveDrom 的 type 语义本轮未核实，不编造 —— 需求规格 §F.2-7）。
     纯字符串生成：不读文件、不碰 invoke / localStorage；同一输入两次输出字节相等（幂等）。
     options 与其它 toCode 分支同签名，本产物无处安放版本号，故不写入产物。 */
  function toWaveDromReg(groups, options) {
    var model = buildCodeModel(groups);
    var registers = [];
    model.forEach(function (group) {
      group.tables.forEach(function (table) {
        table.registers.forEach(function (register) {
          var segments = register.coverage.segments;
          var fields = [];
          for (var i = segments.length - 1; i >= 0; i -= 1) {
            var segment = segments[i];
            var bits = segment.high - segment.low + 1;
            if (!(bits > 0)) continue;
            var rawName = segment.type === 'field' && segment.field
              ? String(segment.field.name == null ? '' : segment.field.name).trim()
              : '';
            /* 空隙 / 缺字段名 / RSVD* 一律并进最近的 RSVD 段（不丢位：合计仍等于寄存器位宽）。 */
            if (!rawName || /^RSVD/i.test(rawName)) {
              var last = fields[fields.length - 1];
              if (last && last.name === 'RSVD') last.bits += bits;
              else fields.push({ bits: bits, name: 'RSVD' });
              continue;
            }
            var item = { bits: bits, name: rawName };
            var access = String(
              (segment.field && segment.field.access) || register.access || ''
            ).trim().toUpperCase();
            if (access) item.attr = access;
            fields.push(item);
          }
          registers.push({
            name: register.name,
            reg: fields,
            config: { bits: register.width, lanes: 1 }
          });
        });
      });
    });
    return JSON.stringify(registers, null, 2) + '\n';
  }

  function toCode(groups, kind, options) {
    if (kind === 'c-struct') return toCStruct(groups);
    if (kind === 'c-macro') return toCMacros(groups);
    if (kind === 'v-struct') return toVerilogStruct(groups);
    if (kind === 'v-macro') return toVerilogMacros(groups);
    if (kind === 'uvm-ral') return toUvmRal(groups, options);
    if (kind === 'systemrdl') return toSystemRdl(groups, options);
    if (kind === 'wavedrom-reg') return toWaveDromReg(groups, options);
    return '';
  }

  function bindRegmapHoverGlobal() {
    if (window.__regmapHoverBound) return;
    window.__regmapHoverBound = true;

    /* 鼠标位置换算到 .regmap-bit-inner 的布局坐标：rect 在 CSS zoom 下是缩放后的，
       除以「rect 宽 / offsetWidth」得到与 style 像素一致的位置。 */
    function pointerLayoutX(graphic, clientX) {
      var inner = graphic.querySelector('.regmap-bit-inner');
      if (!inner || clientX == null || !isFinite(clientX)) return null;
      var rect = inner.getBoundingClientRect();
      var width = inner.offsetWidth;
      var scale = width > 0 ? rect.width / width : 1;
      if (!isFinite(scale) || scale <= 0.01) scale = 1;
      return (clientX - rect.left) / scale;
    }

    /* 悬浮引出：从鼠标所在的「位」向下引一小段折线，再根据左右空间水平指向完整名称。
       标签宽度用实际排版测量，放不下就换到另一侧，两端都贴边时收缩横段长度。
       所有坐标都取布局像素（offsetLeft/offsetWidth、scrollLeft/clientWidth），
       这样即使界面被 CSS zoom 或原生缩放放大，也不会出现「再放大一次」的偏移。 */
    function updateCallout(graphic, index) {
      var box = graphic.querySelector('.regmap-callout');
      if (!box) return;
      var label = box.querySelector('.regmap-callout-label');
      var path = box.querySelector('.regmap-callout-path');
      if (!label || !path) return;
      if (index == null) {
        box.classList.remove('is-on');
        path.setAttribute('d', '');
        return;
      }
      var list = graphic.querySelectorAll('.regmap-seg[data-reg-field]');
      var seg = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i].getAttribute('data-reg-field') === index) { seg = list[i]; break; }
      }
      var inner = graphic.querySelector('.regmap-bit-inner');
      var scroll = graphic.querySelector('.regmap-bit-scroll');
      if (!seg || !inner || !scroll) { box.classList.remove('is-on'); path.setAttribute('d', ''); return; }
      var full = seg.getAttribute('data-reg-full') || '';
      var accMatch = String(seg.className).match(/\bacc-[a-z]+\b/);
      var acc = accMatch ? ' ' + accMatch[0] : '';

      box.classList.add('is-on');
      label.textContent = full;
      label.style.visibility = 'hidden';
      label.style.left = '0px';
      label.style.top = '0px';
      label.className = 'regmap-callout-label is-on' + acc;

      var labelWidth = label.offsetWidth || 90;
      var labelHeight = label.offsetHeight || 18;
      var RUN = 22;
      var LINE_Y = 13;

      /* 位域在 .regmap-bit-inner 中的布局坐标（不受滚动与缩放影响）。 */
      var segLeft = seg.offsetLeft;
      var segWidth = seg.offsetWidth;
      var segCenter = segLeft + segWidth / 2;
      /* 锚点优先取鼠标所在的位；键盘/程序触发时退回位域中心。 */
      var anchor = segCenter;
      if (graphic.__regPointerX != null && isFinite(graphic.__regPointerX)) {
        anchor = graphic.__regPointerX;
      }
      if (anchor < segLeft + 1) anchor = segLeft + 1;
      if (anchor > segLeft + segWidth - 1) anchor = segLeft + segWidth - 1;
      /* 可见窗口：位域图在窄容器里会横向滚动，标注必须留在可见区域内。 */
      var viewLeft = scroll.scrollLeft;
      var viewWidth = scroll.clientWidth || scroll.offsetWidth || inner.offsetWidth;
      var viewRight = viewLeft + viewWidth;
      if (anchor < viewLeft + 2) anchor = viewLeft + 2;
      if (anchor > viewRight - 2) anchor = viewRight - 2;

      var dir = (anchor + RUN + labelWidth + 6 <= viewRight) ? 1
        : ((anchor - RUN - labelWidth - 6 >= viewLeft) ? -1
          : (anchor < viewLeft + viewWidth / 2 ? 1 : -1));
      var left = dir > 0 ? anchor + RUN + 4 : anchor - RUN - 4 - labelWidth;
      var minLeft = viewLeft + 2;
      var maxLeft = viewRight - labelWidth - 2;
      if (maxLeft < minLeft) {
        /* 标签比可见区域还宽时贴住可见区左侧，先保证名称开头可见。 */
        minLeft = maxLeft = viewLeft + 2;
      }
      left = Math.max(minLeft, Math.min(maxLeft, left));
      var xEnd = dir > 0 ? left - 4 : left + labelWidth + 4;
      /* 横段终点也不能越过可见区域，避免折线被滚动容器裁掉。 */
      if (xEnd < viewLeft + 2) xEnd = viewLeft + 2;
      if (xEnd > viewRight - 2) xEnd = viewRight - 2;

      label.style.left = left + 'px';
      label.style.top = Math.max(0, LINE_Y - labelHeight / 2) + 'px';
      label.style.visibility = '';
      path.setAttribute('class', 'regmap-callout-path' + acc);
      path.setAttribute('d', 'M' + anchor.toFixed(1) + ',0 V' + LINE_Y + ' H' + xEnd.toFixed(1));
    }

    function setFocus(graphic, index, clientX) {
      if (!graphic) return;
      graphic.__regPointerX = pointerLayoutX(graphic, clientX);
      var normalized = index == null ? null : String(index);
      if (graphic.__regFocus === normalized) {
        updateCallout(graphic, normalized);
        return;
      }
      graphic.__regFocus = normalized;
      graphic.classList.toggle('has-focus', normalized != null);
      var nodes = graphic.querySelectorAll('[data-reg-field]');
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].classList.toggle('is-active',
          normalized != null && nodes[i].getAttribute('data-reg-field') === normalized);
      }
      updateCallout(graphic, normalized);
    }
    function closestNode(node, selector) {
      return node && node.closest ? node.closest(selector) : null;
    }
    document.addEventListener('mouseover', function (event) {
      var graphic = closestNode(event.target, '.regmap-graphic');
      if (!graphic) return;
      var field = closestNode(event.target, '[data-reg-field]');
      setFocus(graphic, field ? field.getAttribute('data-reg-field') : null, event.clientX);
    });
    /* 在宽位域里左右移动时，引出线跟着鼠标所在的那一位走。 */
    var pointerRaf = 0;
    document.addEventListener('mousemove', function (event) {
      var graphic = closestNode(event.target, '.regmap-graphic');
      if (!graphic) return;
      var field = closestNode(event.target, '[data-reg-field]');
      if (!field) return;
      var index = field.getAttribute('data-reg-field');
      graphic.__regPointerX = pointerLayoutX(graphic, event.clientX);
      if (graphic.__regFocus !== index) return;
      if (pointerRaf) return;
      pointerRaf = requestAnimationFrame(function () {
        pointerRaf = 0;
        if (graphic.__regFocus != null) updateCallout(graphic, graphic.__regFocus);
      });
    });
    document.addEventListener('mouseout', function (event) {
      var graphic = closestNode(event.target, '.regmap-graphic');
      if (!graphic) return;
      var related = event.relatedTarget;
      if (related && graphic.contains(related)) {
        var field = closestNode(related, '[data-reg-field]');
        setFocus(graphic, field ? field.getAttribute('data-reg-field') : null, event.clientX);
      } else {
        setFocus(graphic, null, null);
      }
    });
    /* 位域图横向滚动后，正在显示的引出标注要重新贴着可见区域定位，
       否则标签会被滚动容器裁到视口外（放大界面后位域图变窄时最常见）。 */
    document.addEventListener('scroll', function (event) {
      var scroller = event.target;
      if (!scroller || !scroller.classList || !scroller.classList.contains('regmap-bit-scroll')) return;
      var graphic = closestNode(scroller, '.regmap-graphic');
      if (!graphic || graphic.__regFocus == null) return;
      updateCallout(graphic, graphic.__regFocus);
    }, true);
  }

  function bindHover() {
    bindRegmapHoverGlobal();
  }

  function hoverScript() {
    return '(' + bindRegmapHoverGlobal.toString() + ')();';
  }

  return {
    FENCE_LANGUAGE: FENCE_LANGUAGE,
    load: load,
    rewrite: rewrite,
    parseBlocks: parseBlocks,
    blockText: blockText,
    normalizeGroup: normalizeGroup,
    normalizeTable: normalizeTable,
    normalizeRegister: normalizeRegister,
    newGroup: newGroup,
    newTable: newTable,
    newRegister: newRegister,
    serializeGroup: serializeGroup,
    renderIn: renderIn,
    renderFigure: renderFigure,
    renderGroupHtml: renderGroupHtml,
    renderRegisterGraphic: registerGraphic,
    bindHover: bindHover,
    hoverScript: hoverScript,
    toCode: toCode,
    toCStruct: toCStruct,
    toCMacros: toCMacros,
    toVerilogStruct: toVerilogStruct,
    toVerilogMacros: toVerilogMacros,
    toUvmRal: toUvmRal,
    toSystemRdl: toSystemRdl,
    toWaveDromReg: toWaveDromReg,
    refreshFigures: refreshFigures,
    getDefaultSplitBytes: getDefaultSplitBytes,
    setDefaultSplitBytes: setDefaultSplitBytes,
    tableSplitBytes: tableSplitBytes,
    countRegisters: countRegisters,
    toMarkdown: toMarkdown,
    toHtml: toHtml,
    parseRegisterText: parseRegisterText,
    bitsRange: bitsRange,
    fieldIssues: fieldIssues,
    addressIssues: addressIssues,
    addressIssueText: addressIssueText,
    rangeIssues: rangeIssues,
    rangeIssueText: rangeIssueText,
    rangeBadge: rangeBadge
  };
})();
