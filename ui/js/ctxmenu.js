/* 智能右键菜单策略层（纯逻辑，不碰 DOM）。
   输入：各场景 builder 产出的分组 [{title, items:[{label, action, id?, when?, rank?, disabled?, children?}]}]
   输出：{ main, more }，主菜单只放当前场景最可能用到的条目，其余收进「更多操作」。
   约定：
   - when(ctx) === false：结构上不适用，彻底移除（不进“更多”）。
   - disabled：此刻不可用，进“更多”（不在主菜单置灰）。
   - rank: 1（默认）可进主菜单；rank: 2 固定在“更多”；可为 function(ctx)。
   - id：稳定标识，用于去重与使用频次统计；缺省由 label 生成。 */
(function (root) {
  'use strict';
  var SMART_KEY = 'sf-desk-ctx-smart';
  var USAGE_KEY = 'sf-desk-ctx-usage-v1';
  var MAX_GROUPS = 3;
  var MAX_ITEMS = 14;
  var MAX_USAGE_KEYS = 200;
  var PROMOTE_AT = 3;

  function store() {
    try { return root.localStorage || null; } catch (e) { return null; }
  }
  function readRaw(key) {
    var s = store();
    if (!s) return null;
    try { return s.getItem(key); } catch (e) { return null; }
  }
  function writeRaw(key, value) {
    var s = store();
    if (!s) return;
    try {
      if (value == null) s.removeItem(key);
      else s.setItem(key, value);
    } catch (e) {}
  }

  function smartEnabled() { return readRaw(SMART_KEY) !== '0'; }
  function setSmartEnabled(on) { writeRaw(SMART_KEY, on ? '1' : '0'); }

  function slug(text) {
    var s = String(text == null ? '' : text).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '');
    return s || 'item';
  }
  function cloneItem(item) {
    var out = {};
    for (var k in item) {
      if (Object.prototype.hasOwnProperty.call(item, k)) out[k] = item[k];
    }
    return out;
  }

  function loadUsage() {
    var raw = readRaw(USAGE_KEY);
    if (!raw) return { v: 1, zones: {} };
    try {
      var data = JSON.parse(raw);
      if (!data || data.v !== 1 || !data.zones || typeof data.zones !== 'object') return { v: 1, zones: {} };
      return data;
    } catch (e) {
      return { v: 1, zones: {} };
    }
  }
  function saveUsage(data) {
    var zones = data.zones || {};
    var keys = [];
    Object.keys(zones).forEach(function (zone) {
      Object.keys(zones[zone] || {}).forEach(function (id) { keys.push([zone, id]); });
    });
    if (keys.length > MAX_USAGE_KEYS) {
      keys.sort(function (a, b) {
        return (zones[a[0]][a[1]] || 0) - (zones[b[0]][b[1]] || 0);
      });
      keys.slice(0, keys.length - MAX_USAGE_KEYS).forEach(function (k) {
        delete zones[k[0]][k[1]];
      });
    }
    writeRaw(USAGE_KEY, JSON.stringify({ v: 1, zones: zones }));
  }
  function usageCount(zone, id) {
    var zones = loadUsage().zones;
    var z = zones[zone];
    return (z && z[id]) || 0;
  }
  function noteUse(zone, id) {
    if (!zone || !id) return;
    var data = loadUsage();
    var z = data.zones[zone] || (data.zones[zone] = {});
    z[id] = (z[id] || 0) + 1;
    saveUsage(data);
  }
  function resetUsage() { writeRaw(USAGE_KEY, null); }

  function rankOf(item, ctx) {
    var rank;
    try { rank = typeof item.rank === 'function' ? item.rank(ctx) : item.rank; } catch (e) { rank = 1; }
    return rank >= 2 || item.danger ? 2 : 1;
  }
  function isEnabled(item) { return !item.disabled; }

  function normalize(groups, ctx) {
    var out = [];
    var seen = Object.create(null);
    (groups || []).forEach(function (group) {
      if (!group || !group.items) return;
      var items = [];
      group.items.forEach(function (raw) {
        if (!raw) return;
        var visible = true;
        if (typeof raw.when === 'function') {
          try { visible = !!raw.when(ctx); } catch (e) { visible = true; }
        }
        if (!visible) return;
        var item = cloneItem(raw);
        var id = item.id || slug(item.label);
        if (seen[id]) return;
        seen[id] = true;
        item.id = id;
        items.push(item);
      });
      if (items.length) out.push({ title: group.title || '', items: items });
    });
    return out;
  }

  function orderByUsage(items, zone) {
    if (!zone) return items;
    var usage = loadUsage().zones[zone] || {};
    var decorated = items.map(function (item, index) {
      return { item: item, index: index, count: usage[item.id] || 0 };
    });
    decorated.sort(function (a, b) {
      var pa = a.count >= PROMOTE_AT ? 1 : 0;
      var pb = b.count >= PROMOTE_AT ? 1 : 0;
      if (pa !== pb) return pb - pa;
      if (pa && pb && a.count !== b.count) return b.count - a.count;
      return a.index - b.index;
    });
    return decorated.map(function (d) { return d.item; });
  }

  function countItems(groups) {
    var n = 0;
    (groups || []).forEach(function (g) { n += (g.items || []).length; });
    return n;
  }

  /* 主入口：分组 → 主菜单 / 更多操作。 */
  function apply(groups, ctx) {
    ctx = ctx || {};
    var zone = ctx.zone || '';
    var normalized = normalize(groups, ctx);
    if (!smartEnabled()) {
      return {
        main: normalized,
        more: [],
        stats: { smart: false, total: countItems(normalized), main: countItems(normalized), more: 0 }
      };
    }

    var main = [];
    var more = [];
    var mainItems = 0;
    var mainGroups = 0;

    normalized.forEach(function (group) {
      var primary = [];
      var secondary = [];
      group.items.forEach(function (item) {
        if (!isEnabled(item) || rankOf(item, ctx) === 2) secondary.push(item);
        else primary.push(item);
      });
      if (!primary.length) {
        if (secondary.length) more.push({ title: group.title, items: secondary });
        return;
      }
      primary = orderByUsage(primary, zone);
      if (mainGroups >= MAX_GROUPS) {
        more.push({ title: group.title, items: primary.concat(secondary) });
        return;
      }
      var room = Math.max(0, MAX_ITEMS - mainItems);
      var take = primary.slice(0, room);
      var rest = primary.slice(take.length);
      if (take.length) {
        main.push({ title: group.title, items: take });
        mainItems += take.length;
        mainGroups += 1;
      }
      var overflow = rest.concat(secondary);
      if (overflow.length) more.push({ title: group.title, items: overflow });
    });

    /* 主菜单为空时，从“更多”里兜底提升最多 3 个可用条目，避免出现空白菜单。 */
    if (!main.length && more.length) {
      var promoted = 0;
      for (var gi = 0; gi < more.length && promoted < 3; gi++) {
        var group = more[gi];
        var picked = [];
        for (var ii = 0; ii < group.items.length && promoted < 3; ii++) {
          if (!isEnabled(group.items[ii]) || group.items[ii].danger) continue;
          picked.push(group.items[ii]);
          promoted += 1;
        }
        if (!picked.length) continue;
        main.push({ title: group.title, items: picked });
        var pickedSet = picked.slice();
        group.items = group.items.filter(function (item) { return pickedSet.indexOf(item) < 0; });
      }
      more = more.filter(function (g) { return g.items.length > 0; });
    }

    return {
      main: main,
      more: more,
      stats: { smart: true, total: countItems(normalized), main: countItems(main), more: countItems(more) }
    };
  }

  var when = {
    hasSelection: function (ctx) { return !!(ctx && ctx.hasSelection); },
    editable: function (ctx) { return !!(ctx && ctx.editable); },
    fileKind: function () {
      var kinds = Array.prototype.slice.call(arguments);
      return function (ctx) { return !!ctx && kinds.indexOf(ctx.fileKind) >= 0; };
    },
    nodeType: function () {
      var types = Array.prototype.slice.call(arguments);
      return function (ctx) { return !!ctx && !!ctx.node && types.indexOf(ctx.node.type) >= 0; };
    },
    edgeKind: function () {
      var kinds = Array.prototype.slice.call(arguments);
      return function (ctx) { return !!ctx && !!ctx.edge && kinds.indexOf(ctx.edge.kind) >= 0; };
    },
    panelItem: function (kind) {
      return function (ctx) { return !!ctx && ctx.panelItem === kind; };
    }
  };

  root.SF = root.SF || {};
  root.SF.ctxmenu = {
    MAX_GROUPS: MAX_GROUPS,
    MAX_ITEMS: MAX_ITEMS,
    PROMOTE_AT: PROMOTE_AT,
    apply: apply,
    smartEnabled: smartEnabled,
    setSmartEnabled: setSmartEnabled,
    noteUse: noteUse,
    usageCount: usageCount,
    resetUsage: resetUsage,
    when: when
  };
})(typeof window !== 'undefined' ? window : globalThis);
