/* Drag table column borders in the rendered Markdown editor. */
window.SF = window.SF || {};
window.SF.tableResize = (function () {
  'use strict';

  var STORE_PREFIX = 'techwriter.table-widths:';
  var MIN_COL = 36;
  var dragging = null;

  function docKey() {
    var el = document.getElementById('doc-path');
    var path = el ? String(el.textContent || '').trim() : '';
    return path || 'untitled';
  }

  function headerSig(table) {
    var row = table.tHead && table.tHead.rows[0];
    if (!row && table.rows.length) row = table.rows[0];
    if (!row) return 'table';
    return Array.prototype.map.call(row.cells, function (cell) {
      return String(cell.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32);
    }).join('|');
  }

  function tableIndex(table) {
    var root = table.closest ? table.closest('#doc, #preview') : null;
    if (!root) return 0;
    var tables = Array.prototype.slice.call(root.querySelectorAll('table'));
    return Math.max(0, tables.indexOf(table));
  }

  function storageKey(table) {
    return STORE_PREFIX + docKey() + '#' + tableIndex(table) + '#' + headerSig(table);
  }

  function readWidths(table) {
    try {
      var raw = localStorage.getItem(storageKey(table));
      var list = raw ? JSON.parse(raw) : null;
      if (!Array.isArray(list)) return null;
      var cells = headerCells(table);
      if (!cells.length || list.length !== cells.length) return null;
      return list.map(function (n) { return Number(n) || 0; }).filter(function (n) { return n > 0; });
    } catch (e) { return null; }
  }

  function writeWidths(table, widths) {
    try { localStorage.setItem(storageKey(table), JSON.stringify(widths)); } catch (e) {}
  }

  function headerCells(table) {
    var row = table.tHead && table.tHead.rows[0];
    if (!row && table.rows.length) row = table.rows[0];
    return row ? Array.prototype.slice.call(row.cells) : [];
  }

  function ensureColgroup(table, count) {
    var group = table.querySelector(':scope > colgroup');
    if (!group) {
      group = document.createElement('colgroup');
      table.insertBefore(group, table.firstChild);
    }
    while (group.children.length < count) group.appendChild(document.createElement('col'));
    while (group.children.length > count) group.removeChild(group.lastElementChild);
    return group;
  }

  function applyRatios(table, ratios) {
    if (!ratios || !ratios.length) return;
    var sum = ratios.reduce(function (a, b) { return a + b; }, 0);
    if (!sum) return;
    table.classList.add('sf-resizable');
    table.style.tableLayout = 'fixed';
    var group = ensureColgroup(table, ratios.length);
    ratios.forEach(function (ratio, i) {
      group.children[i].style.width = ((ratio / sum) * 100).toFixed(4) + '%';
    });
  }

  function currentWidths(cells) {
    return cells.map(function (cell) {
      var rect = cell.getBoundingClientRect();
      return Math.max(MIN_COL, rect.width);
    });
  }

  function startDrag(event, table, index, handle) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    var cells = headerCells(table);
    if (!cells.length || index >= cells.length - 1) return;
    var widths = currentWidths(cells);
    dragging = {
      table: table, index: index, startX: event.clientX,
      widths: widths, handle: handle, pointerId: event.pointerId
    };
    table.classList.add('sf-resizing');
    document.body.classList.add('sf-col-resizing');
    try { handle.setPointerCapture(event.pointerId); } catch (e) {}
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  }

  function onMove(event) {
    if (!dragging) return;
    var delta = event.clientX - dragging.startX;
    var widths = dragging.widths.slice();
    var a = widths[dragging.index] + delta;
    var b = widths[dragging.index + 1] - delta;
    if (a < MIN_COL) { b -= MIN_COL - a; a = MIN_COL; }
    if (b < MIN_COL) { a -= MIN_COL - b; b = MIN_COL; }
    widths[dragging.index] = a;
    widths[dragging.index + 1] = b;
    applyRatios(dragging.table, widths);
  }

  function onEnd() {
    if (!dragging) return;
    var table = dragging.table;
    var handle = dragging.handle;
    try { handle.releasePointerCapture(dragging.pointerId); } catch (e) {}
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onEnd);
    handle.removeEventListener('pointercancel', onEnd);
    var widths = headerCells(table).map(function (cell) { return cell.getBoundingClientRect().width; });
    writeWidths(table, widths);
    table.classList.remove('sf-resizing');
    document.body.classList.remove('sf-col-resizing');
    dragging = null;
  }

  function addHandles(table) {
    if (!table || table.nodeName !== 'TABLE') return;
    var cells = headerCells(table);
    if (!cells.length) return;
    table.classList.add('sf-resizable');
    cells.forEach(function (cell, index) {
      if (index >= cells.length - 1) return;
      if (cell.querySelector('.sf-col-resize')) return;
      var handle = document.createElement('span');
      handle.className = 'sf-col-resize';
      handle.setAttribute('aria-hidden', 'true');
      handle.title = '拖动调整列宽';
      handle.addEventListener('pointerdown', function (event) {
        startDrag(event, table, index, handle);
      });
      cell.appendChild(handle);
    });
    var saved = readWidths(table);
    if (saved) applyRatios(table, saved);
  }

  function enhance(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('table'), addHandles);
  }

  return { enhance: enhance };
})();
