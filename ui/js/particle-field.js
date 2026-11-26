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

  SF.particleField = {
    REPEL: REPEL,
    getForce: getForce,
    buildBuckets: buildBuckets,
    forEachPair: forEachPair
  };
})();
