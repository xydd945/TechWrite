/* Drag table column borders in the rendered Markdown editor. */
window.SF = window.SF || {};
window.SF.tableResize = (function () {
  'use strict';

  var STORE_PREFIX = 'digwriter.table-widths:';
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

  function storageKey(table, index) {
    return STORE_PREFIX + docKey() + '#' + (index == null ? tableIndex(table) : index) + '#' + headerSig(table);
  }

  function readWidths(table, index) {
    try {
      var raw = localStorage.getItem(storageKey(table, index));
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

  function colgroupOf(table) {
    return table.querySelector(':scope > colgroup');
  }

  function ensureColgroup(table, count) {
    var group = colgroupOf(table);
    if (!group) {
      group = document.createElement('colgroup');
      /* 打标记：复位时只移除本模块创建的 colgroup，文档自带的保留。 */
      group.setAttribute('data-sf-colgroup', '1');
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
    /* 固定布局只在写入了列宽时启用，双击复位后移除，回到自动列宽。 */
    table.classList.add('sf-colwidths');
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

  /* 双击手柄：该表格恢复自动列宽，并删掉记忆值（刷新后仍是自动列宽）。
     只清理本模块写下的痕迹（colgroup 列宽、sf-colwidths 固定布局、内联 tableLayout），
     手柄本身与其定位类 sf-resizable 保留，复位后仍可再次拖动。 */
  function resetTable(table) {
    if (!table || table.nodeName !== 'TABLE') return;
    try { localStorage.removeItem(storageKey(table)); } catch (e) {}
    var group = colgroupOf(table);
    if (group) {
      Array.prototype.forEach.call(group.children, function (col) { col.style.width = ''; });
      if (group.getAttribute('data-sf-colgroup') === '1' && group.parentNode) {
        group.parentNode.removeChild(group);
      }
    }
    table.style.tableLayout = '';
    table.classList.remove('sf-colwidths');
    table.classList.remove('sf-resizing');
    document.body.classList.remove('sf-col-resizing');
    if (dragging && dragging.table === table) dragging = null;
    /* 读一次布局强制重排，保证紧接着的拖动按“自动列宽”后的真实宽度计算。 */
    void table.offsetWidth;
    table.classList.add('sf-resetting');
    window.setTimeout(function () { table.classList.remove('sf-resetting'); }, 520);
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
      widths: widths, handle: handle, pointerId: event.pointerId, moved: false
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
    if (delta) dragging.moved = true;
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
    var moved = dragging.moved;
    try { handle.releasePointerCapture(dragging.pointerId); } catch (e) {}
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onEnd);
    handle.removeEventListener('pointercancel', onEnd);
    if (moved) {
      var widths = headerCells(table).map(function (cell) { return cell.getBoundingClientRect().width; });
      writeWidths(table, widths);
    }
    table.classList.remove('sf-resizing');
    document.body.classList.remove('sf-col-resizing');
    dragging = null;
  }

  function addHandles(table, indexInDoc) {
    if (!table || table.nodeName !== 'TABLE') return;
    var cells = headerCells(table);
    if (!cells.length) return;
    table.classList.add('sf-resizable');
    cells.forEach(function (cell, index) {
      if (index >= cells.length - 1) return;
      if (cell.querySelector('.sf-col-resize')) return;
      var handle = document.createElement('span');
      handle.className = 'sf-col-resize';
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-label', '拖动调整列宽；双击恢复自动列宽');
      handle.title = '拖动调整列宽；双击恢复自动';
      handle.addEventListener('pointerdown', function (event) {
        startDrag(event, table, index, handle);
      });
      handle.addEventListener('dblclick', function (event) {
        event.preventDefault();
        event.stopPropagation();
        resetTable(table);
      });
      cell.appendChild(handle);
    });
    var saved = readWidths(table, indexInDoc);
    if (saved) applyRatios(table, saved);
  }

  /* 兜底：手柄可能被 figure/overflow 裁剪或压在别的层下面，
     这时在表头右边界 6px 内按下也能进入列宽拖拽。 */
  function bindEdgeDrag(root) {
    if (!root || root.__sfColEdgeBound) return;
    root.__sfColEdgeBound = true;
    root.addEventListener('pointerdown', function (event) {
      if (event.button !== 0 || event.defaultPrevented) return;
      var target = event.target;
      if (!target || !target.closest) return;
      if (target.closest('.sf-col-resize')) return;
      var th = target.closest('th');
      if (!th) return;
      var table = th.closest('table');
      if (!table || !table.classList.contains('sf-resizable')) return;
      var cells = headerCells(table);
      var index = cells.indexOf(th);
      if (index < 0 || index >= cells.length - 1) return;
      var rect = th.getBoundingClientRect();
      if (!rect || Math.abs(event.clientX - rect.right) > 6) return;
      startDrag(event, table, index, th);
    }, true);
  }

  function enhance(root, replacedBody) {
    if (!root) return;
    // The stored address includes the table's ordinal in the whole document. Reuse
    // a single traversal, including when rendering a detached replacement section.
    var tables = root.querySelectorAll('table');
    var offset = 0;
    if (tables.length && replacedBody) {
      var prior = replacedBody.querySelector('table');
      if (prior) offset = tableIndex(prior);
    }
    for (var i = 0; i < tables.length; i++) addHandles(tables[i], offset + i);
    bindEdgeDrag(root);
  }

  return { enhance: enhance, reset: resetTable };
})();
