/* 表格结构编辑：插入/删除行与列（渲染视图里的 DOM 操作）。
   纯 DOM 实现，不依赖 app.js；由 app.js 的表格右键菜单调用，
   操作后交由既有保存管线（markDirty → markdownNow）序列化。 */
window.SF = window.SF || {};
window.SF.tableEdit = (function () {
  'use strict';

  function isElement(node) {
    return !!(node && node.nodeType === 1);
  }

  function tagOf(node) {
    return String((node && node.tagName) || '').toUpperCase();
  }

  function rowsOf(table) {
    if (!table || !table.rows) return [];
    return Array.prototype.slice.call(table.rows);
  }

  function cellsOf(tr) {
    if (!tr || !tr.children) return [];
    return Array.prototype.filter.call(tr.children, function (cell) {
      var tag = tagOf(cell);
      return tag === 'TD' || tag === 'TH';
    });
  }

  function isHeaderRow(tr) {
    if (!tr) return false;
    var parent = tr.parentNode;
    if (tagOf(parent) === 'THEAD') return true;
    var cells = cellsOf(tr);
    return cells.length > 0 && tagOf(cells[0]) === 'TH';
  }

  function columnCount(table) {
    var rows = rowsOf(table);
    var max = 0;
    rows.forEach(function (tr) {
      max = Math.max(max, cellsOf(tr).length);
    });
    return max;
  }

  /* 从被右键的节点定位到单元格与表格，供菜单判断“能不能删”。 */
  function locate(node) {
    var cell = isElement(node) ? node.closest('td,th') : null;
    if (!cell) return null;
    var table = cell.closest('table');
    var row = cell.parentNode;
    if (!table || !row) return null;
    var rows = rowsOf(table);
    return {
      table: table,
      row: row,
      cell: cell,
      rowIndex: rows.indexOf(row),
      colIndex: cellsOf(row).indexOf(cell),
      headerRow: isHeaderRow(row)
    };
  }

  function makeCell(tag) {
    var cell = document.createElement(tag);
    cell.appendChild(document.createElement('br'));
    return cell;
  }

  function canDeleteRow(table, rowIndex) {
    var rows = rowsOf(table);
    var row = rows[rowIndex];
    if (!row) return { ok: false, reason: '找不到这一行' };
    if (isHeaderRow(row)) return { ok: false, reason: '表头行不能删除' };
    var body = rows.filter(function (tr) { return !isHeaderRow(tr); });
    if (body.length <= 1) return { ok: false, reason: '至少保留一行数据' };
    return { ok: true };
  }

  function canDeleteColumn(table, colIndex) {
    if (columnCount(table) <= 1) return { ok: false, reason: '至少保留一列' };
    if (colIndex < 0) return { ok: false, reason: '找不到这一列' };
    return { ok: true };
  }

  /* after=true 插在目标行下方，false 插在上方。表头之上不插行。 */
  function insertRow(table, rowIndex, after) {
    var rows = rowsOf(table);
    if (!rows.length) return { ok: false, reason: '表格为空' };
    var target = rows[rowIndex];
    if (!target) return { ok: false, reason: '找不到这一行' };
    var width = columnCount(table);
    if (width <= 0) return { ok: false, reason: '表格没有列' };
    var at = rowIndex + (after ? 1 : 0);
    var headerIndex = rows.findIndex(isHeaderRow);
    if (headerIndex >= 0 && at <= headerIndex) at = headerIndex + 1;

    var tr = document.createElement('tr');
    for (var i = 0; i < width; i++) tr.appendChild(makeCell('td'));
    var anchor = rows[at] || null;
    var parent = (anchor && anchor.parentNode) || bodyOf(table) || table;
    parent.insertBefore(tr, anchor);
    return { ok: true, message: after ? '已在下方插入一行' : '已在上方插入一行' };
  }

  function deleteRow(table, rowIndex) {
    var check = canDeleteRow(table, rowIndex);
    if (!check.ok) return check;
    var row = rowsOf(table)[rowIndex];
    if (row && row.parentNode) row.parentNode.removeChild(row);
    return { ok: true, message: '已删除一行' };
  }

  /* after=true 插在目标列右侧，false 插在左侧。表头补 th，数据行补 td。 */
  function insertColumn(table, colIndex, after) {
    var rows = rowsOf(table);
    if (!rows.length) return { ok: false, reason: '表格为空' };
    var width = columnCount(table);
    if (width <= 0) return { ok: false, reason: '表格没有列' };
    var at = Math.max(0, Math.min(width, colIndex + (after ? 1 : 0)));
    rows.forEach(function (tr) {
      var cells = cellsOf(tr);
      if (!cells.length) return;
      var tag = isHeaderRow(tr) ? 'th' : 'td';
      var cell = makeCell(tag);
      var anchor = cells[at] || null;
      tr.insertBefore(cell, anchor);
    });
    return { ok: true, message: after ? '已在右侧插入一列' : '已在左侧插入一列' };
  }

  function deleteColumn(table, colIndex) {
    var check = canDeleteColumn(table, colIndex);
    if (!check.ok) return check;
    rowsOf(table).forEach(function (tr) {
      var cells = cellsOf(tr);
      var cell = cells[colIndex];
      if (cell && cell.parentNode) cell.parentNode.removeChild(cell);
    });
    return { ok: true, message: '已删除一列' };
  }

  function bodyOf(table) {
    for (var i = 0; i < table.children.length; i++) {
      if (tagOf(table.children[i]) === 'TBODY') return table.children[i];
    }
    return null;
  }

  return {
    locate: locate,
    isHeaderRow: isHeaderRow,
    columnCount: columnCount,
    canDeleteRow: canDeleteRow,
    canDeleteColumn: canDeleteColumn,
    insertRow: insertRow,
    deleteRow: deleteRow,
    insertColumn: insertColumn,
    deleteColumn: deleteColumn
  };
})();
