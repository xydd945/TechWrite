/* 图谱边的语义分类（纯计算，无 DOM 依赖，便于单测）。
   三类：
   - structure  父节点 ↔ 直接子节点（文档结构 / 结构边）
   - cross-level 同一文档内，但不是直接父子（跨级、旁系、手动连接）
   - cross-doc  两端属于不同文档或外部节点（文件 / URL / 外部文档）
   端点对象由调用方归一化成 { id, parentId, type, docPath, headingLevel }。 */
(function (SF) {
  'use strict';
  var KIND = { structure: 'structure', crossLevel: 'cross-level', crossDoc: 'cross-doc' };

  function classify(edge, a, b) {
    if (!edge) return KIND.structure;
    if (edge.tree || edge.contain || edge.structural) return KIND.structure;
    if (!a || !b) return KIND.structure;
    var ap = a.parentId || '';
    var bp = b.parentId || '';
    if (ap && ap === b.id) return KIND.structure;
    if (bp && bp === a.id) return KIND.structure;
    if (a.docPath && b.docPath && a.docPath === b.docPath) return KIND.crossLevel;
    if (!a.docPath || !b.docPath) return KIND.crossLevel;
    return KIND.crossDoc;
  }

  function levelSpan(a, b) {
    var la = Number(a && (a.headingLevel || a.level)) || 0;
    var lb = Number(b && (b.headingLevel || b.level)) || 0;
    return Math.abs(la - lb);
  }

  SF.edgeKind = {
    KIND: KIND,
    classify: classify,
    levelSpan: levelSpan
  };
})(window.SF = window.SF || {});
