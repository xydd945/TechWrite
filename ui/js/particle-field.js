/*!
 * particle-field.js — 粒子生命（particle life）力场内核
 *
 * 移植并改写自 SandboxScience 的 components/particle-life/ParticleLifeCpu.vue：
 *   https://github.com/DicSo92/SandboxScience
 * 原作者：DicSo92；许可证：AGPL-3.0（见 licenses/SandboxScience-AGPL-3.0.txt）
 *
 * 保留原项目的力核 getForce 与 3×3 邻域网格思路，去掉 Vue 组件、GPU 与
 * 粒子生命周期相关的部分。TechWriter 的节点、边、锚点与积分策略在
 * ui/js/nodegraph.js 的 field* 函数里。
 *
 * 本文件作为 TechWriter 的一部分按 AGPL-3.0 发布。
 */
(function () {
  'use strict';
  var SF = window.SF = window.SF || {};

  var REPEL = 1;

  /* 粒子生命的力核：d < 最小半径时线性排斥，d > 最大半径时无作用，
     两者之间是一条斜率为 ruleFactor 的倒 V 形吸引。 */
  function getForce(ruleFactor, minRadius, maxRadius, distance) {
    if (distance < minRadius) {
      return (REPEL / Math.max(minRadius, 0.0001)) * distance - REPEL;
    }
    if (distance > maxRadius) return 0;
    var mid = (minRadius + maxRadius) * 0.5;
    var span = mid - minRadius;
    if (span <= 0.0001) return ruleFactor;
    var slope = ruleFactor / span;
    return -(slope * Math.abs(distance - mid)) + ruleFactor;
  }

  function buildBuckets(xs, ys, cellSize, count) {
    var map = new Map();
    var size = Math.max(1, cellSize);
    var n = count == null ? xs.length : count;
    for (var i = 0; i < n; i++) {
      var key = Math.floor(xs[i] / size) + ':' + Math.floor(ys[i] / size);
      var bucket = map.get(key);
      if (!bucket) {
        bucket = [];
        map.set(key, bucket);
      }
      bucket.push(i);
    }
    return map;
  }

  /* 每组偏移只取相邻格的一半，配合格内 i<j，任意两点只被计算一次。 */
  var NEIGHBOR_OFFSETS = [[0, 1], [1, -1], [1, 0], [1, 1]];

  function forEachPair(xs, ys, cellSize, count, callback) {
    var buckets = buildBuckets(xs, ys, cellSize, count);
    buckets.forEach(function (list, key) {
      var parts = key.split(':');
      var gx = Number(parts[0]);
      var gy = Number(parts[1]);
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) callback(list[i], list[j]);
      }
      for (var o = 0; o < NEIGHBOR_OFFSETS.length; o++) {
        var other = buckets.get((gx + NEIGHBOR_OFFSETS[o][0]) + ':' + (gy + NEIGHBOR_OFFSETS[o][1]));
        if (!other) continue;
        for (var a = 0; a < list.length; a++) {
          for (var b = 0; b < other.length; b++) callback(list[a], other[b]);
        }
      }
    });
  }

  /* 基础矩阵分组：类型（标题层级合并为「层级」一组），作为原有作用矩阵。 */
  var FIELD_BASE_GROUPS = [
    { key: 'doc', label: '文档', baseType: 'doc' },
    { key: 'heading', label: '层级', baseType: 'heading' },
    { key: 'anchor', label: '锚点', baseType: 'anchor' },
    { key: 'note', label: '笔记', baseType: 'note' },
    { key: 'cite', label: '引用', baseType: 'cite' },
    { key: 'file', label: '文件', baseType: 'file' },
    { key: 'url', label: '链接', baseType: 'url' },
    { key: 'misc', label: '其他', baseType: 'misc' }
  ];
  var FIELD_BASE_MAP = Object.create(null);
  FIELD_BASE_GROUPS.forEach(function (group) { FIELD_BASE_MAP[group.key] = group; });

  function baseGroupOf(node) {
    if (!node) return 'misc';
    var type = node.type;
    if (type === 'heading') return 'heading';
    if (type === 'doc' || type === 'anchor' || type === 'note' ||
        type === 'cite' || type === 'file' || type === 'url') return type;
    return 'misc';
  }

  /* 分支质心聚落：一个分支的目标区域半径。
     节点越多、单个节点越大，目标盘越大；避免所有节点被拉到一个点。 */
  function clusterRadius(count, avgRadius, gap) {
    var n = Math.max(1, Number(count) || 1);
    var r = Math.max(10, Number(avgRadius) || 10);
    var g = Math.max(0, Number(gap) || 0);
    return Math.max(70, Math.min(420, Math.sqrt(n) * (r * 1.4 + g)));
  }

  /* 分支作用叠加层：同分支 / 异分支两个加成值，叠在基础矩阵之上。 */
  var FIELD_RELATIONS = [
    { key: 'same', label: '同分支' },
    { key: 'diff', label: '异分支' }
  ];

  function branchKeyOf(node, getNode, rootId, branchLevel) {
    if (!node) return 'doc';
    if (node.type === 'doc' || node.type === 'file' || node.type === 'url') return 'doc';
    var target = parseInt(branchLevel, 10);
    if (isFinite(target) && target >= 1) {
      /* 自适应分支层级：找到最近的同级标题作为分支根；不在该层级下的节点归文档。 */
      var hit = node;
      var hop = 0;
      while (hit) {
        if (hit.type === 'heading' && parseInt(hit.headingLevel, 10) === target) return hit.id;
        if (!hit.parentId || hit.parentId === rootId) break;
        hit = getNode ? getNode(hit.parentId) : null;
        if (++hop > 64) break;
      }
      return 'doc';
    }
    var cur = node;
    var guard = 0;
    while (cur && cur.parentId && cur.parentId !== rootId) {
      var parent = getNode ? getNode(cur.parentId) : null;
      if (!parent) break;
      cur = parent;
      if (++guard > 64) break;
    }
    if (!cur || !cur.id) return 'doc';
    if (cur === node && node.type !== 'heading') return 'doc';
    return cur.id;
  }

  /* 旧基础矩阵 → 8 组类型矩阵：标题层级带（h12/h34/h56）折叠到 heading，
     同一目标格取所有来源格的平均值；无法映射的格子返回 null 交给调用方补默认值。 */
  function migrateBaseMatrix(oldKeys, oldValues, baseKeys) {
    var groups = Array.isArray(baseKeys) && baseKeys.length ? baseKeys : FIELD_BASE_GROUPS.map(function (g) { return g.key; });
    var rows = [];
    var i, j;
    for (i = 0; i < groups.length; i++) rows.push(new Array(groups.length).fill(null));
    if (!Array.isArray(oldKeys) || !oldKeys.length || !Array.isArray(oldValues) || !oldValues.length) return rows;
    var n = oldKeys.length;
    var flat = null;
    if (Array.isArray(oldValues[0])) {
      if (oldValues.length !== n) return rows;
      flat = [];
      for (i = 0; i < n; i++) {
        if (!Array.isArray(oldValues[i]) || oldValues[i].length !== n) return rows;
        for (j = 0; j < n; j++) flat.push(oldValues[i][j]);
      }
    } else {
      if (oldValues.length !== n * n) return rows;
      flat = oldValues;
    }
    var sums = [], counts = [];
    for (i = 0; i < groups.length; i++) { sums.push(new Array(groups.length).fill(0)); counts.push(new Array(groups.length).fill(0)); }
    var oldToBase = Object.create(null);
    for (i = 0; i < n; i++) {
      var key = String(oldKeys[i]);
      if (key === 'h12' || key === 'h34' || key === 'h56') key = 'heading';
      oldToBase[i] = groups.indexOf(key) >= 0 ? groups.indexOf(key) : groups.indexOf('misc');
    }
    for (i = 0; i < n; i++) {
      for (j = 0; j < n; j++) {
        var value = Number(flat[i * n + j]);
        if (!isFinite(value)) continue;
        var bi = oldToBase[i], bj = oldToBase[j];
        if (bi < 0 || bj < 0) continue;
        sums[bi][bj] += value;
        counts[bi][bj] += 1;
      }
    }
    for (i = 0; i < groups.length; i++) {
      for (j = 0; j < groups.length; j++) {
        if (counts[i][j]) rows[i][j] = sums[i][j] / counts[i][j];
      }
    }
    return rows;
  }

  /* 旧矩阵 → 分支叠加：已是 2×2 关系矩阵时取对角线；旧层级/类型矩阵取对角/非对角均值。 */
  function migrateRelationMatrix(oldKeys, oldValues) {
    if (!Array.isArray(oldKeys) || !oldKeys.length || !Array.isArray(oldValues) || !oldValues.length) return null;
    var n = oldKeys.length;
    var flat = null;
    var i, j;
    if (Array.isArray(oldValues[0])) {
      if (oldValues.length !== n) return null;
      flat = [];
      for (i = 0; i < n; i++) {
        if (!Array.isArray(oldValues[i]) || oldValues[i].length !== n) return null;
        for (j = 0; j < n; j++) flat.push(oldValues[i][j]);
      }
    } else {
      if (oldValues.length !== n * n) return null;
      flat = oldValues;
    }
    if (n === 2 && String(oldKeys[0]) === 'same' && String(oldKeys[1]) === 'diff') {
      return { same: Number(flat[0]), diff: Number(flat[3]) };
    }
    var diag = 0, diagCount = 0, off = 0, offCount = 0;
    for (i = 0; i < n; i++) {
      for (j = 0; j < n; j++) {
        var value = Number(flat[i * n + j]);
        if (!isFinite(value)) continue;
        if (i === j) { diag += value; diagCount++; }
        else { off += value; offCount++; }
      }
    }
    return {
      same: diagCount ? diag / diagCount : null,
      diff: offCount ? off / offCount : null
    };
  }

  SF.particleField = {
    REPEL: REPEL,
    getForce: getForce,
    buildBuckets: buildBuckets,
    forEachPair: forEachPair,
    FIELD_BASE_GROUPS: FIELD_BASE_GROUPS,
    baseGroupOf: baseGroupOf,
    FIELD_RELATIONS: FIELD_RELATIONS,
    branchKeyOf: branchKeyOf,
    clusterRadius: clusterRadius,
    migrateBaseMatrix: migrateBaseMatrix,
    migrateRelationMatrix: migrateRelationMatrix
  };
})();
