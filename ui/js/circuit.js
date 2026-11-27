/* Digital circuit diagrams from `~~~circuit` YAML fenced blocks.
   Static SVG only: no simulation, no drag editing. Source of truth stays YAML. */
window.SF = window.SF || {};
window.SF.circuit = (function () {
  'use strict';

  var SF = window.SF;
  var FENCE_LANGUAGE = 'circuit';
  var FENCE_RE = /(^|\s)language-circuit(\s|$)/i;
  var MAX_SOURCE = 256 * 1024;
  var MAX_INSTANCES = 300;
  var MAX_NETS = 1000;
  var STUB = 14;
  var PAD = 28;
  var NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

  /* Built-in symbols. Ports are described in local box coordinates.
     `side` drives the pin edge; `offset` is 0..1 along that edge. */
  var BUILTINS = {
    and2: {
      size: [64, 56], shape: 'and',
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.3 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.7 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    or2: {
      size: [64, 56], shape: 'or',
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.3 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.7 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    xor2: {
      size: [64, 56], shape: 'xor',
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.3 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.7 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    nand2: {
      size: [64, 56], shape: 'and', bubble: true,
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.3 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.7 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    nor2: {
      size: [64, 56], shape: 'or', bubble: true,
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.3 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.7 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    not: {
      size: [56, 40], shape: 'not', bubble: true,
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.5 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    mux2: {
      size: [62, 84], shape: 'mux',
      ports: [
        { name: 'd0', dir: 'in', side: 'left', offset: 0.25 },
        { name: 'd1', dir: 'in', side: 'left', offset: 0.75 },
        { name: 'sel', dir: 'in', side: 'bottom', offset: 0.5 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    mux4: {
      size: [74, 108], shape: 'mux',
      ports: [
        { name: 'd0', dir: 'in', side: 'left', offset: 0.15 },
        { name: 'd1', dir: 'in', side: 'left', offset: 0.38 },
        { name: 'd2', dir: 'in', side: 'left', offset: 0.62 },
        { name: 'd3', dir: 'in', side: 'left', offset: 0.85 },
        { name: 'sel', dir: 'in', side: 'bottom', offset: 0.5, width: 2 },
        { name: 'y', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    adder: {
      size: [72, 72], shape: 'circle', mark: '+',
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.25 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.5 },
        { name: 'cin', dir: 'in', side: 'left', offset: 0.75 },
        { name: 'sum', dir: 'out', side: 'right', offset: 0.35 },
        { name: 'cout', dir: 'out', side: 'right', offset: 0.7 }
      ]
    },
    multiplier: {
      size: [72, 72], shape: 'circle', mark: '×',
      ports: [
        { name: 'a', dir: 'in', side: 'left', offset: 0.3 },
        { name: 'b', dir: 'in', side: 'left', offset: 0.7 },
        { name: 'p', dir: 'out', side: 'right', offset: 0.5 }
      ]
    },
    dff: {
      size: [76, 92], shape: 'box',
      ports: [
        { name: 'd', dir: 'in', side: 'left', offset: 0.25 },
        { name: 'clk', dir: 'in', side: 'left', offset: 0.55 },
        { name: 'en', dir: 'in', side: 'bottom', offset: 0.3 },
        { name: 'rst', dir: 'in', side: 'bottom', offset: 0.7 },
        { name: 'q', dir: 'out', side: 'right', offset: 0.3 },
        { name: 'qn', dir: 'out', side: 'right', offset: 0.7 }
      ]
    }
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function txt(value, max) {
    var result = String(value == null ? '' : value).trim();
    if (max && result.length > max) result = result.slice(0, max);
    return result;
  }

  function token(value, label) {
    var result = txt(value, 80);
    if (!NAME_RE.test(result)) throw new Error(label + ' 必须匹配 ' + NAME_RE);
    return result;
  }

  function number(value, fallback, min, max) {
    var n = Number(value);
    if (!isFinite(n)) n = fallback;
    if (min != null && n < min) n = min;
    if (max != null && n > max) n = max;
    return n;
  }

  function int(value, fallback, min, max) {
    return Math.round(number(value, fallback, min, max));
  }

  function vec(value, fallback) {
    if (value == null) return (fallback || [0, 0]).slice();
    if (!Array.isArray(value) || value.length < 2) throw new Error('坐标必须是 [x, y]');
    return [number(value[0], 0), number(value[1], 0)];
  }

  function size(value, fallback) {
    var v = vec(value, fallback || [64, 56]);
    if (v[0] < 8 || v[1] < 8) throw new Error('组件尺寸不能小于 8px');
    return v;
  }

  function list(value, label) {
    if (value == null) return [];
    if (!Array.isArray(value)) throw new Error(label + ' 必须是数组');
    return value;
  }

  function objectMap(value, label) {
    if (value == null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' 必须是映射');
    return value;
  }

  function snap(value, grid) {
    if (!grid) return value;
    return Math.round(value / grid) * grid;
  }

  function normalizePort(raw, owner) {
    raw = raw || {};
    var name = token(raw.name || raw.id, owner + '.port.name');
    var dir = txt(raw.dir || raw.direction || 'in', 10).toLowerCase();
    if (dir !== 'in' && dir !== 'out') throw new Error(owner + '.' + name + '.dir 必须是 in/out');
    var side = txt(raw.side, 10).toLowerCase();
    if (!side) side = dir === 'in' ? 'left' : 'right';
    if (['left', 'right', 'top', 'bottom'].indexOf(side) < 0) {
      throw new Error(owner + '.' + name + '.side 必须是 left/right/top/bottom');
    }
    var offset = number(raw.offset, 0.5, 0, 1);
    var width = int(raw.width, 1, 1, 128);
    var at = raw.at == null ? null : vec(raw.at);
    return {
      name: name, dir: dir, side: side, offset: offset,
      width: width, label: txt(raw.label, 80), at: at
    };
  }

  function normalizeModule(name, raw) {
    raw = raw || {};
    var ports = list(raw.ports, 'modules.' + name + '.ports').map(function (p) {
      return normalizePort(p, 'modules.' + name);
    });
    if (!ports.length) throw new Error('模块 ' + name + ' 至少需要一个端口');
    var seen = {};
    ports.forEach(function (p) {
      if (seen[p.name]) throw new Error('模块 ' + name + ' 端口重复：' + p.name);
      seen[p.name] = true;
    });
    return {
      name: name, size: size(raw.size, [120, 80]), ports: ports,
      label: txt(raw.label, 100)
    };
  }

  function normalizeInstance(raw, modules, groups) {
    raw = raw || {};
    var id = token(raw.id, 'instance.id');
    var moduleName = raw.module == null ? '' : token(raw.module, id + '.module');
    var typeName = raw.type == null ? '' : token(raw.type, id + '.type');
    if (!!moduleName === !!typeName) throw new Error('实例 ' + id + ' 必须且只能写 module 或 type');
    var spec;
    if (moduleName) {
      spec = modules[moduleName];
      if (!spec) throw new Error('实例 ' + id + ' 引用不存在的模块 ' + moduleName);
    } else {
      spec = BUILTINS[typeName];
      if (!spec) throw new Error('实例 ' + id + ' 引用不存在的内置类型 ' + typeName);
    }
    var group = raw.group == null ? '' : token(raw.group, id + '.group');
    if (group && !groups[group]) throw new Error('实例 ' + id + ' 引用不存在的组 ' + group);
    var sizeValue = raw.size == null ? spec.size : size(raw.size, spec.size);
    var rotate = int(raw.rotate, 0, 0, 360);
    if ([0, 90, 180, 270].indexOf(rotate) < 0) throw new Error('实例 ' + id + '.rotate 只能是 0/90/180/270');
    var mirror = txt(raw.mirror, 2).toLowerCase();
    if (mirror && mirror !== 'x' && mirror !== 'y') throw new Error('实例 ' + id + '.mirror 只能是 x/y');
    var at = vec(raw.at, [0, 0]);
    var ports = (spec.ports || []).map(function (p) {
      return normalizePort(p, (moduleName || typeName) + '.' + id);
    });
    return {
      id: id, type: typeName, module: moduleName,
      spec: spec, size: sizeValue, at: at, group: group,
      rotate: rotate, mirror: mirror, label: txt(raw.label, 100),
      symbol: txt(raw.symbol, 10).toLowerCase(), ports: ports
    };
  }

  function normalizePortTop(raw) {
    raw = raw || {};
    var id = token(raw.id, 'ports.id');
    var dir = txt(raw.dir || raw.direction || 'in', 10).toLowerCase();
    if (dir !== 'in' && dir !== 'out') throw new Error('端口 ' + id + '.dir 必须是 in/out');
    var side = txt(raw.side, 10).toLowerCase();
    if (!side) side = dir === 'in' ? 'left' : 'right';
    if (['left', 'right'].indexOf(side) < 0) side = dir === 'in' ? 'left' : 'right';
    return {
      id: id, dir: dir, side: side, at: vec(raw.at, [0, 0]),
      width: int(raw.width, 1, 1, 128), label: txt(raw.label, 80)
    };
  }

  function normalizeBundle(raw, id) {
    raw = raw || {};
    var dir = txt(raw.dir || raw.direction || 'in', 10).toLowerCase();
    if (dir !== 'in' && dir !== 'out') throw new Error('总线 ' + id + '.dir 必须是 in/out');
    return {
      id: id, dir: dir, at: vec(raw.at, [0, 0]),
      width: int(raw.width, 1, 1, 128), label: txt(raw.label, 80),
      side: txt(raw.side, 10).toLowerCase() || (dir === 'in' ? 'left' : 'right')
    };
  }

  function normalizeNet(raw, index) {
    raw = raw || {};
    var from = txt(raw.from, 120);
    var to = raw.to == null ? [] : (Array.isArray(raw.to) ? raw.to : [raw.to]);
    to = to.map(function (x) { return txt(x, 120); }).filter(Boolean);
    if (!from || !to.length) throw new Error('nets[' + index + '] 需要 from 和 to');
    var route = raw.route == null ? null : list(raw.route, 'nets[' + index + '].route').map(function (p) {
      return vec(p);
    });
    return {
      from: from, to: to, width: raw.width == null ? null : int(raw.width, 1, 1, 128),
      label: txt(raw.label, 80), route: route
    };
  }

  function normalize(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('顶层必须是 YAML 映射');
    }
    if (data.version != null && Number(data.version) !== 1) {
      throw new Error('只支持 version: 1');
    }
    var canvasRaw = objectMap(data.canvas, 'canvas');
    var grid = number(canvasRaw.grid, 10, 0, 100);
    var canvas = {
      width: canvasRaw.width == null ? null : number(canvasRaw.width, 900, 120, 5000),
      height: canvasRaw.height == null ? null : number(canvasRaw.height, 520, 120, 5000),
      grid: grid
    };

    var modules = {};
    Object.keys(objectMap(data.modules, 'modules')).forEach(function (name) {
      var id = token(name, 'modules 名称');
      modules[id] = normalizeModule(id, data.modules[name]);
    });

    var groups = {};
    Object.keys(objectMap(data.groups, 'groups')).forEach(function (name) {
      var id = token(name, 'groups 名称');
      var g = data.groups[name] || {};
      groups[id] = {
        id: id, at: vec(g.at, [0, 0]), label: txt(g.label, 100),
        box: g.box !== false
      };
    });

    var bundles = {};
    Object.keys(objectMap(data.bundles, 'bundles')).forEach(function (name) {
      var id = token(name, 'bundles 名称');
      bundles[id] = normalizeBundle(data.bundles[name], id);
    });

    var seen = {};
    var instances = list(data.instances, 'instances').map(function (raw) {
      var inst = normalizeInstance(raw, modules, groups);
      if (seen[inst.id]) throw new Error('ID 重复：' + inst.id);
      seen[inst.id] = true;
      return inst;
    });
    if (instances.length > MAX_INSTANCES) throw new Error('组件数量超过上限 ' + MAX_INSTANCES);

    var ports = list(data.ports, 'ports').map(normalizePortTop);
    ports.forEach(function (p) {
      if (seen[p.id]) throw new Error('ID 重复：' + p.id);
      seen[p.id] = true;
    });

    Object.keys(bundles).forEach(function (id) {
      if (seen[id]) throw new Error('ID 重复：' + id);
      seen[id] = true;
    });

    var nets = list(data.nets, 'nets').map(normalizeNet);
    if (nets.length > MAX_NETS) throw new Error('连线数量超过上限 ' + MAX_NETS);

    var model = {
      version: 1, canvas: canvas, modules: modules, groups: groups,
      bundles: bundles, instances: instances, ports: ports, nets: nets,
      title: txt(data.title, 120)
    };
    validate(model);
    return model;
  }

  function validate(model) {
    var instances = {};
    model.instances.forEach(function (inst) { instances[inst.id] = inst; });
    var ports = {};
    model.ports.forEach(function (p) { ports[p.id] = p; });
    var bundles = model.bundles;

    function endpoint(value) {
      var dot = value.indexOf('.');
      if (dot > 0) {
        var id = value.slice(0, dot);
        var port = value.slice(dot + 1);
        var inst = instances[id];
        if (!inst) throw new Error('连线端点不存在：' + value);
        var found = null;
        inst.ports.forEach(function (p) { if (p.name === port) found = p; });
        if (!found) throw new Error('连线端点不存在：' + value);
        return true;
      }
      if (!ports[value] && !bundles[value]) throw new Error('连线端点不存在：' + value);
      return true;
    }

    model.instances.forEach(function (inst) {
      var names = {};
      inst.ports.forEach(function (p) {
        if (names[p.name]) throw new Error('实例 ' + inst.id + ' 端口重复：' + p.name);
        names[p.name] = true;
      });
    });
    model.nets.forEach(function (net) {
      endpoint(net.from);
      net.to.forEach(endpoint);
    });
  }

  function parse(source) {
    source = String(source == null ? '' : source);
    if (!source.trim()) throw new Error('电路源码为空');
    if (source.length > MAX_SOURCE) throw new Error('电路源码超过 ' + Math.round(MAX_SOURCE / 1024) + 'KB');
    var yaml = window.jsyaml || (typeof jsyaml !== 'undefined' ? jsyaml : null);
    if (!yaml || typeof yaml.load !== 'function') throw new Error('YAML 解析器未加载');
    var data;
    try {
      data = yaml.load(source, { schema: yaml.CORE_SCHEMA, filename: 'circuit' });
    } catch (e) {
      throw new Error('YAML 解析失败：' + (e.reason || e.message || String(e)));
    }
    if (data == null) throw new Error('电路源码为空');
    return prepare(normalize(data));
  }

  /* ---------- geometry ---------- */

  function sideVector(side) {
    if (side === 'left') return { x: -1, y: 0 };
    if (side === 'right') return { x: 1, y: 0 };
    if (side === 'top') return { x: 0, y: -1 };
    return { x: 0, y: 1 };
  }

  function localPin(port, w, h) {
    var side = port.side || (port.dir === 'out' ? 'right' : 'left');
    var x, y;
    if (port.at) {
      x = port.at[0]; y = port.at[1];
    } else if (side === 'left') {
      x = 0; y = port.offset * h;
    } else if (side === 'right') {
      x = w; y = port.offset * h;
    } else if (side === 'top') {
      x = port.offset * w; y = 0;
    } else {
      x = port.offset * w; y = h;
    }
    return { x: x, y: y, side: side, out: sideVector(side) };
  }

  function rotatePoint(x, y, cx, cy, angle) {
    var rad = angle * Math.PI / 180;
    var dx = x - cx, dy = y - cy;
    return {
      x: cx + dx * Math.cos(rad) - dy * Math.sin(rad),
      y: cy + dx * Math.sin(rad) + dy * Math.cos(rad)
    };
  }

  function rotateVec(x, y, angle) {
    var rad = angle * Math.PI / 180;
    return {
      x: x * Math.cos(rad) - y * Math.sin(rad),
      y: x * Math.sin(rad) + y * Math.cos(rad)
    };
  }

  function transformLocal(inst, point) {
    var w = inst.size[0], h = inst.size[1];
    var x = point.x, y = point.y;
    if (inst.mirror === 'x') x = w - x;
    if (inst.mirror === 'y') y = h - y;
    var p = rotatePoint(x, y, w / 2, h / 2, inst.rotate || 0);
    return { x: p.x + inst.absAt[0], y: p.y + inst.absAt[1] };
  }

  function transformDirection(inst, out) {
    var x = out.x, y = out.y;
    if (inst.mirror === 'x') x = -x;
    if (inst.mirror === 'y') y = -y;
    return rotateVec(x, y, inst.rotate || 0);
  }

  function instanceAt(inst) {
    var base = inst.group ? modelGroups[inst.group].at : [0, 0];
    return [base[0] + inst.at[0], base[1] + inst.at[1]];
  }

  var modelGroups = {};

  function prepare(model) {
    modelGroups = model.groups;
    var grid = model.canvas.grid;
    model.instances.forEach(function (inst) {
      inst.at = [snap(inst.at[0], grid), snap(inst.at[1], grid)];
      inst.absAt = instanceAt(inst);
      inst.portMap = {};
      inst.ports.forEach(function (p) { inst.portMap[p.name] = p; });
    });
    return model;
  }

  function pinPoint(inst, port) {
    var local = localPin(port, inst.size[0], inst.size[1]);
    var socket = transformLocal(inst, local);
    var dir = transformDirection(inst, local.out);
    var tip = { x: socket.x + dir.x * STUB, y: socket.y + dir.y * STUB };
    return { socket: socket, tip: tip, dir: dir, width: port.width, label: port.label || port.name, side: local.side };
  }

  function endpointPoint(model, ref) {
    var dot = ref.indexOf('.');
    if (dot > 0) {
      var id = ref.slice(0, dot);
      var pname = ref.slice(dot + 1);
      var inst = model.instances.filter(function (x) { return x.id === id; })[0];
      var port = inst && inst.portMap[pname];
      if (!port) throw new Error('连线端点不存在：' + ref);
      var pin = pinPoint(inst, port);
      return { x: pin.tip.x, y: pin.tip.y, width: port.width, out: pin.dir, ref: ref };
    }
    var port = model.ports.filter(function (x) { return x.id === ref; })[0];
    if (port) {
      var out = port.dir === 'in' ? { x: 1, y: 0 } : { x: -1, y: 0 };
      return { x: port.at[0], y: port.at[1], width: port.width, out: out, ref: ref };
    }
    var bundle = model.bundles[ref];
    if (bundle) {
      var bout = bundle.dir === 'in' ? { x: 1, y: 0 } : { x: -1, y: 0 };
      return { x: bundle.at[0], y: bundle.at[1], width: bundle.width, out: bout, ref: ref };
    }
    throw new Error('连线端点不存在：' + ref);
  }

  function pathPoints(start, end, net) {
    if (net.route && net.route.length) {
      var route = net.route.map(function (p) { return { x: p[0], y: p[1] }; });
      var startStub = { x: start.x + start.out.x * STUB, y: start.y + start.out.y * STUB };
      var endStub = { x: end.x + end.out.x * STUB, y: end.y + end.out.y * STUB };
      return dedupe([start, startStub].concat(route).concat([endStub, end]));
    }
    var a = { x: start.x + start.out.x * STUB, y: start.y + start.out.y * STUB };
    var b = { x: end.x + end.out.x * STUB, y: end.y + end.out.y * STUB };
    var points = [start, a];
    if (Math.abs(a.x - b.x) < 0.5) {
      points.push({ x: a.x, y: b.y });
    } else if (Math.abs(a.y - b.y) < 0.5) {
      points.push({ x: b.x, y: a.y });
    } else if (Math.abs(start.out.x) > 0.5) {
      var mx = (a.x + b.x) / 2;
      points.push({ x: mx, y: a.y }, { x: mx, y: b.y });
    } else {
      var my = (a.y + b.y) / 2;
      points.push({ x: a.x, y: my }, { x: b.x, y: my });
    }
    points.push(b, end);
    return dedupe(points);
  }

  function dedupe(points) {
    var out = [];
    points.forEach(function (p) {
      var last = out[out.length - 1];
      if (!last || Math.abs(last.x - p.x) > 0.01 || Math.abs(last.y - p.y) > 0.01) out.push(p);
    });
    return out;
  }

  function dPath(points) {
    return points.map(function (p, i) {
      return (i ? 'L' : 'M') + round(p.x) + ' ' + round(p.y);
    }).join(' ');
  }

  function round(n) { return Math.round(n * 100) / 100; }

  function midPoint(points) {
    if (!points.length) return { x: 0, y: 0 };
    var best = points[0], bestD = -1;
    var total = 0;
    for (var i = 1; i < points.length; i++) {
      total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    var target = total / 2, acc = 0;
    for (var j = 1; j < points.length; j++) {
      var d = Math.hypot(points[j].x - points[j - 1].x, points[j].y - points[j - 1].y);
      if (acc + d >= target) {
        var t = d ? (target - acc) / d : 0;
        best = { x: points[j - 1].x + (points[j].x - points[j - 1].x) * t, y: points[j - 1].y + (points[j].y - points[j - 1].y) * t };
        bestD = 0;
        break;
      }
      acc += d;
    }
    return bestD === 0 ? best : points[Math.floor(points.length / 2)];
  }

  function labelForPort(p) {
    if (p.label) return p.label;
    return p.width > 1 ? p.name + '[' + (p.width - 1) + ':0]' : p.name;
  }

  /* ---------- SVG symbols ---------- */

  function symbolShape(inst, spec) {
    var w = inst.size[0], h = inst.size[1];
    var style = inst.symbol || '';
    if (style === 'box') return '<rect x="0" y="0" width="' + w + '" height="' + h + '" rx="4"/>';
    if (style === 'circle') {
      var r = Math.min(w, h) / 2;
      return '<circle cx="' + (w / 2) + '" cy="' + (h / 2) + '" r="' + r + '"/>';
    }
    var shape = spec.shape;
    if (shape === 'circle') {
      var cr = Math.min(w, h) / 2;
      var mark = spec.mark === '×' ? '×' : '+';
      var plus = mark === '+' ? '<path class="circuit-mark" d="M' + (w / 2 - 12) + ' ' + (h / 2) + ' h24 M' + (w / 2) + ' ' + (h / 2 - 12) + ' v24"/>' : '';
      var cross = mark === '×' ? '<path class="circuit-mark" d="M' + (w / 2 - 9) + ' ' + (h / 2 - 9) + ' l18 18 M' + (w / 2 + 9) + ' ' + (h / 2 - 9) + ' l-18 18"/>' : '';
      return '<circle cx="' + (w / 2) + '" cy="' + (h / 2) + '" r="' + cr + '"/>' + plus + cross;
    }
    if (shape === 'box') {
      var clock = '';
      if (inst.type === 'dff') {
        clock = '<path class="circuit-clock" d="M0 ' + (h * 0.52) + ' l9 -7 v14 z"/>';
      }
      return '<rect x="0" y="0" width="' + w + '" height="' + h + '" rx="4"/>' + clock;
    }
    if (shape === 'mux') {
      var inset = h * 0.18;
      return '<path d="M0 0 L' + (w * 0.56) + ' 0 L' + w + ' ' + inset + ' L' + w + ' ' + (h - inset) +
        ' L' + (w * 0.56) + ' ' + h + ' L0 ' + h + ' Z"/>';
    }
    if (shape === 'not') {
      var bubble = spec.bubble !== false ? '<circle class="circuit-bubble" cx="' + (w - 8) + '" cy="' + (h / 2) + '" r="4"/>' : '';
      return '<path d="M0 0 L' + (w - 12) + ' ' + (h / 2) + ' L0 ' + h + ' Z"/>' + bubble;
    }
    if (shape === 'and') {
      var rr = h / 2;
      var bubble2 = spec.bubble ? '<circle class="circuit-bubble" cx="' + (w - 4) + '" cy="' + (h / 2) + '" r="4"/>' : '';
      return '<path d="M0 0 H' + (w - rr) + ' A' + rr + ' ' + rr + ' 0 0 1 ' + (w - rr) + ' ' + h + ' H0 Z"/>' + bubble2;
    }
    if (shape === 'or' || shape === 'xor') {
      var bubble3 = spec.bubble ? '<circle class="circuit-bubble" cx="' + (w - 4) + '" cy="' + (h / 2) + '" r="4"/>' : '';
      var back = shape === 'xor' ? '<path class="circuit-xor-back" d="M0 0 Q-7 ' + (h / 2) + ' 0 ' + h + '"/>' : '';
      return '<path d="M0 0 Q' + (w * 0.45) + ' 0 ' + w + ' ' + (h / 2) + ' Q' + (w * 0.45) + ' ' + h + ' 0 ' + h +
        ' Q' + (w * 0.22) + ' ' + (h / 2) + ' 0 0 Z"/>' + bubble3 + back;
    }
    return '<rect x="0" y="0" width="' + w + '" height="' + h + '" rx="4"/>';
  }

  function transformString(inst) {
    var w = inst.size[0], h = inst.size[1];
    var parts = ['translate(' + round(inst.absAt[0]) + ' ' + round(inst.absAt[1]) + ')'];
    if (inst.rotate) parts.push('rotate(' + inst.rotate + ' ' + round(w / 2) + ' ' + round(h / 2) + ')');
    if (inst.mirror === 'x') parts.push('translate(' + w + ' 0) scale(-1 1)');
    if (inst.mirror === 'y') parts.push('translate(0 ' + h + ') scale(1 -1)');
    return parts.join(' ');
  }

  function renderInstance(inst) {
    var spec = inst.spec || BUILTINS[inst.type] || { shape: 'box', ports: [] };
    var out = [];
    out.push('<g class="circuit-inst" data-instance="' + esc(inst.id) + '">');
    out.push('<g transform="' + transformString(inst) + '">' + symbolShape(inst, spec) + '</g>');
    var labelX = inst.absAt[0] + inst.size[0] / 2;
    var labelY = inst.absAt[1] + inst.size[1] / 2;
    var label = inst.label || (inst.module ? inst.module : '');
    if (label) {
      out.push('<text class="circuit-name" x="' + round(labelX) + '" y="' + round(labelY + 4) + '" text-anchor="middle">' + esc(label) + '</text>');
    }
    inst.ports.forEach(function (p) {
      var pin = pinPoint(inst, p);
      var sx = pin.socket.x, sy = pin.socket.y, tx = pin.tip.x, ty = pin.tip.y;
      out.push('<line class="circuit-pin' + (p.width > 1 ? ' circuit-bus' : '') + '" x1="' + round(sx) + '" y1="' + round(sy) + '" x2="' + round(tx) + '" y2="' + round(ty) + '"/>');
      var lx = sx - pin.dir.x * 6, ly = sy - pin.dir.y * 6;
      var anchor = pin.dir.x < 0 ? 'start' : (pin.dir.x > 0 ? 'end' : 'middle');
      var dy = pin.dir.y < 0 ? -3 : (pin.dir.y > 0 ? 9 : 3);
      out.push('<text class="circuit-pin-label" x="' + round(lx) + '" y="' + round(ly + dy) + '" text-anchor="' + anchor + '">' + esc(labelForPort(p)) + '</text>');
    });
    out.push('</g>');
    return out.join('');
  }

  function renderTopPort(p) {
    var out = [];
    out.push('<g class="circuit-port" data-port="' + esc(p.id) + '">');
    var x = p.at[0], y = p.at[1];
    out.push('<circle class="circuit-port-dot" cx="' + round(x) + '" cy="' + round(y) + '" r="4"/>');
    var anchor = p.side === 'right' ? 'start' : 'end';
    var lx = p.side === 'right' ? x + 9 : x - 9;
    out.push('<text class="circuit-port-label" x="' + round(lx) + '" y="' + round(y + 4) + '" text-anchor="' + anchor + '">' + esc(labelForPort({ name: p.id, label: p.label, width: p.width })) + '</text>');
    out.push('</g>');
    return out.join('');
  }

  function renderBundle(b) {
    var out = [];
    out.push('<g class="circuit-bundle" data-bundle="' + esc(b.id) + '">');
    var x = b.at[0], y = b.at[1];
    out.push('<line class="circuit-bus-line" x1="' + round(x) + '" y1="' + round(y - 12) + '" x2="' + round(x) + '" y2="' + round(y + 12) + '"/>');
    out.push('<circle class="circuit-port-dot" cx="' + round(x) + '" cy="' + round(y) + '" r="3"/>');
    var anchor = b.side === 'right' ? 'start' : 'end';
    var lx = b.side === 'right' ? x + 9 : x - 9;
    out.push('<text class="circuit-port-label" x="' + round(lx) + '" y="' + round(y + 4) + '" text-anchor="' + anchor + '">' + esc(labelForPort({ name: b.label || b.id, label: b.label, width: b.width })) + '</text>');
    out.push('</g>');
    return out.join('');
  }

  function groupBounds(model, group) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    model.instances.forEach(function (inst) {
      if (inst.group !== group.id) return;
      minX = Math.min(minX, inst.absAt[0]);
      minY = Math.min(minY, inst.absAt[1]);
      maxX = Math.max(maxX, inst.absAt[0] + inst.size[0]);
      maxY = Math.max(maxY, inst.absAt[1] + inst.size[1]);
    });
    if (!isFinite(minX)) return null;
    return { x: minX - 16, y: minY - 16, w: maxX - minX + 32, h: maxY - minY + 32 };
  }

  function renderGroup(model, group) {
    var b = groupBounds(model, group);
    if (!b) return '';
    var out = ['<g class="circuit-group" data-group="' + esc(group.id) + '">'];
    if (group.box) out.push('<rect class="circuit-group-box" x="' + round(b.x) + '" y="' + round(b.y) + '" width="' + round(b.w) + '" height="' + round(b.h) + '" rx="8"/>');
    if (group.label) out.push('<text class="circuit-group-label" x="' + round(b.x + 8) + '" y="' + round(b.y + 15) + '">' + esc(group.label) + '</text>');
    out.push('</g>');
    return out.join('');
  }

  function renderNet(model, net, index) {
    var start = endpointPoint(model, net.from);
    var ends = net.to.map(function (ref) { return endpointPoint(model, ref); });
    var out = [];
    ends.forEach(function (end, i) {
      var points = pathPoints(start, end, net);
      var width = net.width || Math.max(start.width || 1, end.width || 1);
      var cls = 'circuit-wire' + (width > 1 ? ' circuit-bus' : '');
      out.push('<path class="' + cls + '" data-net="' + esc('n' + index) + '" d="' + dPath(points) + '" style="stroke-width:' + wireWidth(width) + '"/>');
      if (net.label && i === 0) {
        var mid = midPoint(points);
        out.push('<text class="circuit-net-label" x="' + round(mid.x) + '" y="' + round(mid.y - 6) + '" text-anchor="middle">' + esc(net.label) + '</text>');
      }
    });
    if (ends.length > 1) {
      out.push('<circle class="circuit-junction" cx="' + round(start.x) + '" cy="' + round(start.y) + '" r="3"/>');
    }
    return out.join('');
  }

  function wireWidth(width) {
    if (!width || width <= 1) return 1.5;
    return Math.min(5, 1.5 + (width - 1) * 0.55);
  }

  function measure(model) {
    var maxX = 0, maxY = 0, minX = 0, minY = 0;
    function take(x, y) {
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
    }
    model.instances.forEach(function (inst) {
      take(inst.absAt[0], inst.absAt[1]);
      take(inst.absAt[0] + inst.size[0], inst.absAt[1] + inst.size[1]);
    });
    model.ports.forEach(function (p) { take(p.at[0], p.at[1]); });
    Object.keys(model.bundles).forEach(function (id) {
      var b = model.bundles[id];
      take(b.at[0], b.at[1]);
    });
    var width = model.canvas.width;
    var height = model.canvas.height;
    if (!width) width = Math.max(360, maxX + PAD);
    if (!height) height = Math.max(240, maxY + PAD);
    return { width: width, height: height };
  }

  function renderSvg(sourceOrModel) {
    var model = typeof sourceOrModel === 'string' ? parse(sourceOrModel) : prepare(sourceOrModel);
    var dim = measure(model);
    var width = dim.width, height = dim.height;
    var out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" class="circuit-svg" viewBox="0 0 ' + round(width) + ' ' + round(height) + '" role="img" aria-label="' + esc(model.title || '数字电路图') + '">');
    out.push('<title>' + esc(model.title || '数字电路图') + '</title>');
    Object.keys(model.groups).forEach(function (id) { out.push(renderGroup(model, model.groups[id])); });
    model.nets.forEach(function (net, i) { out.push(renderNet(model, net, i)); });
    model.instances.forEach(function (inst) { out.push(renderInstance(inst)); });
    model.ports.forEach(function (p) { out.push(renderTopPort(p)); });
    Object.keys(model.bundles).forEach(function (id) { out.push(renderBundle(model.bundles[id])); });
    out.push('</svg>');
    return { svg: out.join(''), width: width, height: height, model: model };
  }

  function errorFigure(source, message) {
    var figure = document.createElement('figure');
    figure.className = 'circuit circuit-error';
    figure.setAttribute('contenteditable', 'false');
    figure.setAttribute('data-circuit-src', source);
    var notice = document.createElement('div');
    notice.className = 'circuit-error-message';
    notice.textContent = '电路图渲染失败：' + message;
    figure.appendChild(notice);
    var pre = document.createElement('pre');
    pre.className = 'circuit-source';
    pre.textContent = source;
    figure.appendChild(pre);
    return figure;
  }

  function renderFigure(source, options) {
    var keepSource = !options || options.keepSource !== false;
    var figure = document.createElement('figure');
    figure.className = 'circuit';
    figure.setAttribute('contenteditable', 'false');
    if (keepSource) figure.setAttribute('data-circuit-src', source);
    try {
      var result = renderSvg(source);
      figure.innerHTML = result.svg;
      return figure;
    } catch (e) {
      return errorFigure(source, e && e.message ? e.message : String(e));
    }
  }

  function renderIn(root) {
    if (!root) return;
    var codes = [];
    SF.$$('pre > code', root).forEach(function (code) {
      if (FENCE_RE.test(code.className || '')) codes.push(code);
    });
    codes.forEach(function (code) {
      var pre = code.parentNode;
      if (!pre || !pre.parentNode) return;
      var figure = renderFigure(code.textContent || '');
      pre.parentNode.replaceChild(figure, pre);
    });
  }

  function refresh(root) {
    if (!root) return;
    SF.$$('figure.circuit', root).forEach(function (figure) {
      var source = figure.getAttribute('data-circuit-src');
      if (!source) return;
      try {
        var next = renderFigure(source);
        if (figure.parentNode) figure.parentNode.replaceChild(next, figure);
      } catch (e) { /* keep old figure */ }
    });
  }

  function template() {
    return [
      'version: 1',
      'canvas: { width: 720, height: 360, grid: 10 }',
      'instances:',
      '  - { id: u1, type: and2, at: [120, 100] }',
      '  - { id: u2, type: and2, at: [360, 100] }',
      'ports:',
      '  - { id: x, dir: in, at: [40, 128], label: x }',
      '  - { id: y, dir: out, at: [600, 128], label: y }',
      'nets:',
      '  - from: x',
      '    to: [u1.a]',
      '  - from: u1.y',
      '    to: [u2.a]',
      '  - from: u2.y',
      '    to: [y]'
    ].join('\n');
  }

  return {
    FENCE_LANGUAGE: FENCE_LANGUAGE,
    parse: parse,
    validate: function (model) { prepare(model); return true; },
    renderSvg: function (source) { return renderSvg(source).svg; },
    renderFigure: renderFigure,
    renderIn: renderIn,
    refresh: refresh,
    refreshAll: function () { refresh(document); },
    template: template
  };
})();
