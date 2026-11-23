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

  var WRAP_KEY = 'sf-desk-regmap-wrap-v1';
  var SPLIT_KEY = 'sf-desk-regmap-split-v1';
  var SPLIT_CHOICES = [1, 2, 4, 8];
  var wrapMode = null;
  var defaultSplitBytes = 4;
  try {
    var storedWrap = localStorage.getItem(WRAP_KEY);
    if (storedWrap === '1') wrapMode = true;
    else if (storedWrap === '0') wrapMode = false;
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

  function getWrapMode() { return wrapMode; }
  function shouldWrap(width) {
    if (wrapMode === true) return true;
    if (wrapMode === false) return false;
    return true;
  }
  function setWrapMode(mode) {
    wrapMode = mode === true ? true : (mode === false ? false : null);
    try {
      if (wrapMode == null) localStorage.removeItem(WRAP_KEY);
      else localStorage.setItem(WRAP_KEY, wrapMode ? '1' : '0');
    } catch (e) {}
  }
  function maxRegisterWidth(group) {
    var max = 1;
    (group.tables || []).forEach(function (table) {
      (table.registers || []).forEach(function (register) {
        max = Math.max(max, integer(register.width, 32, 1, 128));
      });
    });
    return max;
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
  function rulerNode(high, low, offset) {
    var ruler = el('div', 'regmap-ruler');
    var count = high - low + 1;
    var shift = offset || 0;
    ruler.style.gridTemplateColumns = 'repeat(' + count + ', minmax(12px, 1fr))';
    for (var bit = high; bit >= low; bit--) {
      ruler.appendChild(el('span', 'regmap-bitnum', String(bit + shift)));
    }
    return ruler;
  }
  function segmentNode(segment, compact, offset) {
    var span = el('div', 'regmap-seg');
    span.style.flex = String(segment.high - segment.low + 1);
    var shift = offset || 0;
    var bits = bitLabel(segment.high + shift, segment.low + shift);
    var title;
    if (segment.type === 'field') {
      var field = segment.field;
      span.classList.add('acc-' + accessClass(field.access));
      if (segment.index != null) span.setAttribute('data-reg-field', String(segment.index));
      var name = field.name || '未命名';
      var pieces = [name + ' [' + bits + ']'];
      if (field.access) pieces.push('访问：' + field.access);
      if (field.reset) pieces.push('复位：' + field.reset);
      if (field.description) pieces.push(field.description);
      title = pieces.join('\n');
      if (compact) {
        span.appendChild(el('span', 'regmap-seg-name', name));
        span.appendChild(el('span', 'regmap-seg-bits', bits));
      }
    } else if (segment.type === 'empty') {
      span.classList.add('acc-empty');
      title = '未定义位域 [' + bits + ']';
      if (compact) {
        span.appendChild(el('span', 'regmap-seg-name', '未定义'));
        span.appendChild(el('span', 'regmap-seg-bits', bits));
      }
    } else {
      span.classList.add('acc-rsvd');
      title = '保留位 [' + bits + ']';
      if (compact) {
        span.appendChild(el('span', 'regmap-seg-name', 'RSVD'));
        span.appendChild(el('span', 'regmap-seg-bits', bits));
      }
    }
    span.title = title;
    return span;
  }
  function lanesForRange(segments, high, low, compact, offset) {
    var lanes = el('div', 'regmap-lanes');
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
      }, compact, offset));
    });
    if (!lanes.childNodes.length) {
      lanes.appendChild(segmentNode({ type: 'empty', high: high, low: low }, compact, offset));
    }
    return lanes;
  }
  var labelMeasureContext = null;
  var labelMeasureElement = null;
  function measureLabelText(value) {
    var text = String(value || '');
    if (document.body) {
      if (!labelMeasureElement) {
        labelMeasureElement = document.createElement('span');
        labelMeasureElement.className = 'regmap-label-measure';
        labelMeasureElement.style.cssText =
          'position:absolute;left:-10000px;top:-10000px;visibility:hidden;pointer-events:none;';
        document.body.appendChild(labelMeasureElement);
      }
      labelMeasureElement.textContent = text;
      return Math.ceil(labelMeasureElement.getBoundingClientRect().width + 4);
    }
    if (!labelMeasureContext) {
      try {
        var canvas = document.createElement('canvas');
        labelMeasureContext = canvas.getContext('2d');
      } catch (e) {}
    }
    var width = 60;
    if (labelMeasureContext) {
      labelMeasureContext.font = '600 10px "Segoe UI","Microsoft YaHei",sans-serif';
      width = labelMeasureContext.measureText(text).width;
    }
    return Math.ceil(width + 14);
  }
  function leaderLabels(width, segments, baseWidth, offset) {
    var LABEL_ROW = 20;
    var area = el('div', 'regmap-label-area');
    var bitWidth = baseWidth / width;
    var shift = offset || 0;
    var items = [];
    segments.forEach(function (segment) {
      if (segment.type !== 'field' || !segment.field) return;
      var centerBit = (segment.high + segment.low) / 2;
      var x = (width - 0.5 - centerBit) * bitWidth;
      var name = segment.field.name || '未命名';
      var bits = bitLabel(segment.high + shift, segment.low + shift);
      items.push({
        segment: segment,
        index: segment.index,
        x: x,
        name: name,
        bits: bits,
        labelWidth: measureLabelText(name + ' ' + bits)
      });
    });
    if (!items.length) return area;
    var rows = [];
    var LABEL_GAP = 6;
    /* 同一层内左右不重叠即可；引线从位域直落，穿到上方标签时由标签底色遮住，
       不再让文字被引线划开（标签是 z-index 更高的不透明小块）。 */
    items.forEach(function (item) {
      var half = item.labelWidth / 2;
      var center = Math.max(half, Math.min(baseWidth - half, item.x));
      var left = center - half;
      var right = center + half;
      var row = 0;
      while (true) {
        if (!rows[row]) rows[row] = [];
        var fits = rows[row].every(function (other) {
          return right + LABEL_GAP < other.left || left - LABEL_GAP > other.right;
        });
        if (fits) break;
        row += 1;
      }
      rows[row].push({ left: left, right: right });
      item.center = center;
      item.row = row;
    });
    var height = rows.length * LABEL_ROW + 3;
    area.style.height = height + 'px';
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'regmap-leaders');
    svg.setAttribute('viewBox', '0 0 ' + baseWidth + ' ' + height);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', String(height));
    items.forEach(function (item) {
      var top = item.row * LABEL_ROW + 4;
      var cls = 'acc-' + accessClass(item.segment.field.access);
      var d = 'M' + item.x.toFixed(1) + ',0 V' + Math.max(1, top - 1);
      var hit = document.createElementNS(svgNS, 'path');
      hit.setAttribute('d', d);
      hit.setAttribute('class', 'regmap-leader-hit');
      if (item.index != null) hit.setAttribute('data-reg-field', String(item.index));
      svg.appendChild(hit);
      var path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'regmap-leader ' + cls);
      if (item.index != null) path.setAttribute('data-reg-field', String(item.index));
      svg.appendChild(path);
      var dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', item.x.toFixed(1));
      dot.setAttribute('cy', '1');
      dot.setAttribute('r', '1.5');
      dot.setAttribute('class', 'regmap-leader-dot ' + cls);
      if (item.index != null) dot.setAttribute('data-reg-field', String(item.index));
      svg.appendChild(dot);
    });
    area.appendChild(svg);
    items.forEach(function (item) {
      var label = el('div', 'regmap-label');
      label.style.left = (item.center / baseWidth * 100) + '%';
      label.style.top = (item.row * LABEL_ROW + 4) + 'px';
      if (item.index != null) label.setAttribute('data-reg-field', String(item.index));
      label.appendChild(el('span', 'regmap-label-name', item.name));
      label.appendChild(el('span', 'regmap-label-bits', item.bits));
      var title = item.name + ' [' + item.bits + ']';
      if (item.segment.field.access) title += '\n访问：' + item.segment.field.access;
      if (item.segment.field.reset) title += '\n复位：' + item.segment.field.reset;
      if (item.segment.field.description) title += '\n' + item.segment.field.description;
      label.title = title;
      area.appendChild(label);
    });
    return area;
  }
  function splitRegisterGraphic(register, width, options) {
    var chunkBits = options.splitBits || getDefaultSplitBytes() * 8;
    if (chunkBits < 8 || chunkBits > 64) chunkBits = 32;
    var wrap = options.wrap == null ? shouldWrap(width) : !!options.wrap;
    var wrapper = el('div', 'regmap-graphic regmap-split-graphic' + (wrap ? ' has-labels' : ''));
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
        wrap: wrap,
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
        wrap: options.wrap,
        splitBits: splitBits
      });
    }
    var parsed = fieldSegments(register, registerWidth);
    var width = parsed.width;
    var segments = parsed.segments;
    var bitOffset = options.bitOffset || 0;
    var wrap = options.wrap == null ? shouldWrap(width) : !!options.wrap;
    var compact = !wrap;
    var wrapper = el('div', 'regmap-graphic' + (wrap ? ' has-labels' : ''));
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
    var baseWidth = compact ? Math.max(360, width * 18) :
      Math.max(360, Math.min(900, width * (width > 32 ? 14 : 18)));
    inner.style.minWidth = baseWidth + 'px';
    inner.appendChild(rulerNode(width - 1, 0, bitOffset));
    inner.appendChild(lanesForRange(segments, width - 1, 0, compact, bitOffset));
    if (!compact) inner.appendChild(leaderLabels(width, segments, baseWidth, bitOffset));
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
    block.appendChild(registerGraphic(register, { splitBits: splitBits }));
    return block;
  }

  function renderFigure(group) {
    group = normalizeGroup(group);
    var figure = document.createElement('figure');
    figure.className = 'regmap';
    figure.id = 'regmap-group-' + domId(group.id);
    figure.setAttribute('data-regmap-group-id', group.id);
    figure.setAttribute('data-regmap-src', JSON.stringify(serializeGroup(group), null, 2));
    figure.setAttribute('data-regmap-max-width', String(maxRegisterWidth(group)));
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
    var maxWidth = maxRegisterWidth(group);
    var wrapToggle = el('button', 'regmap-wrap-toggle',
      shouldWrap(maxWidth) ? '单行显示' : '折行显示');
    wrapToggle.type = 'button';
    wrapToggle.title = '切换位域名称折行/单行显示';
    wrapToggle.setAttribute('data-regmap-wrap-toggle', '1');
    head.appendChild(wrapToggle);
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
      if (!table.registers.length) {
        section.appendChild(el('div', 'regmap-empty', '该表还没有寄存器。'));
      } else {
        var splitBits = tableSplitBytes(table) * 8;
        table.registers.forEach(function (register) {
          section.appendChild(registerNode(register, table.id, splitBits));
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

  function toggleWrap(root) {
    var scope = root || document;
    var figure = scope.querySelector ? scope.querySelector('figure.regmap') : null;
    var width = figure ? parseInt(figure.getAttribute('data-regmap-max-width'), 10) || 32 : 32;
    var effective = shouldWrap(width);
    setWrapMode(!effective);
    refreshFigures(scope);
    return !effective;
  }

  function renderGroupHtml(group, keepSource) {
    var holder = document.createElement('div');
    var figure = renderFigure(group);
    SF.$$('.regmap-wrap-toggle', figure).forEach(function (button) {
      if (button.parentNode) button.parentNode.removeChild(button);
    });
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
    return '<!DOCTYPE html>\n<html lang="zh-CN" data-theme="' + esc(opts.theme || 'paper') + '">\n' +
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
  function toCode(groups, kind) {
    if (kind === 'c-struct') return toCStruct(groups);
    if (kind === 'c-macro') return toCMacros(groups);
    if (kind === 'v-struct') return toVerilogStruct(groups);
    if (kind === 'v-macro') return toVerilogMacros(groups);
    return '';
  }

  function bindRegmapHoverGlobal() {
    if (window.__regmapHoverBound) return;
    window.__regmapHoverBound = true;

    function setFocus(graphic, index) {
      if (!graphic) return;
      var normalized = index == null ? null : String(index);
      if (graphic.__regFocus === normalized) return;
      graphic.__regFocus = normalized;
      graphic.classList.toggle('has-focus', normalized != null);
      var nodes = graphic.querySelectorAll('[data-reg-field]');
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].classList.toggle('is-active',
          normalized != null && nodes[i].getAttribute('data-reg-field') === normalized);
      }
    }
    function closestNode(node, selector) {
      return node && node.closest ? node.closest(selector) : null;
    }
    document.addEventListener('mouseover', function (event) {
      var graphic = closestNode(event.target, '.regmap-graphic');
      if (!graphic) return;
      var field = closestNode(event.target, '[data-reg-field]');
      setFocus(graphic, field ? field.getAttribute('data-reg-field') : null);
    });
    document.addEventListener('mouseout', function (event) {
      var graphic = closestNode(event.target, '.regmap-graphic');
      if (!graphic) return;
      var related = event.relatedTarget;
      if (related && graphic.contains(related)) {
        var field = closestNode(related, '[data-reg-field]');
        setFocus(graphic, field ? field.getAttribute('data-reg-field') : null);
      } else {
        setFocus(graphic, null);
      }
    });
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
    refreshFigures: refreshFigures,
    toggleWrap: toggleWrap,
    shouldWrap: shouldWrap,
    getWrapMode: getWrapMode,
    setWrapMode: setWrapMode,
    getDefaultSplitBytes: getDefaultSplitBytes,
    setDefaultSplitBytes: setDefaultSplitBytes,
    tableSplitBytes: tableSplitBytes,
    maxRegisterWidth: maxRegisterWidth,
    countRegisters: countRegisters,
    toMarkdown: toMarkdown,
    toHtml: toHtml,
    parseRegisterText: parseRegisterText,
    bitsRange: bitsRange
  };
})();
