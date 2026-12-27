/* Unified node graph: document root, anchors, notes and H1/H2 headings are nodes.
   Explicit connections are stored in a sidecar JSON next to the Markdown. */
window.SF = window.SF || {};
window.SF.nodegraph = (function () {
  'use strict';
  var SF = window.SF;
  var TYPE_LABEL = { doc: '文档', anchor: '静态节点', note: '动态节点', heading: '标题', url: '网址', file: '文件' };
  /* 图谱配色方案：节点/连线的类型色统一从这里取，并同步写入 CSS 变量，
     外部样式和主题只要覆盖 --graph-type-* 就能接管实际渲染颜色。 */
  /* 配色按语义角色区分：层级节点（文档/标题）跟随主题的专属色系，
     笔记蓝、引用紫、锚点青、文件灰蓝、链接湖蓝彼此拉开；六套主题各有一套
     层级分支色，换主题时层级节点也会明显变色。 */
        var GRAPH_PALETTES = {
    paper: {
      label: '纸墨', types: {
        doc: '#123a45', heading: '#8a4a1f', anchor: '#0f766e', note: '#1d4ed8', cite: '#7c3aed', file: '#475569', url: '#0e7490', list: '#4d6b3f', misc: '#64748b'
      },
      branch: ['#8a5a2b', '#7a4a8a', '#2f6f8f', '#a34d2a', '#4f7a3a', '#8a3a5a', '#a2621d', '#5a5a8a', '#2f7a6a', '#a35a2a', '#6a4a7a', '#8f6a3a']
    },
    ocean: {
      label: '深海', types: {
        doc: '#0b3954', heading: '#2f5d7c', anchor: '#0a6f8a', note: '#1556b0', cite: '#6d28d9', file: '#486581', url: '#0279b7', list: '#52796f', misc: '#64748b'
      },
      branch: ['#2f5d7c', '#366a8b', '#274e6b', '#3d7799', '#22445f', '#447995', '#1d3d55', '#48778e', '#2a6f6a', '#4b76a9', '#1f6f8f', '#3a5f9a']
    },
    neon: {
      label: '霓虹', types: {
        doc: '#1e1b4b', heading: '#c026d3', anchor: '#0b7e58', note: '#326dcf', cite: '#944bd9', file: '#64748b', url: '#047c90', list: '#4f7a0d', misc: '#656f7d'
      },
      branch: ['#c026d3', '#a21caf', '#db2777', '#9333ea', '#e11d48', '#7c3aed', '#cd354f', '#6d28d9', '#0e7490', '#b45309', '#4d7c0f', '#077a96']
    },
    forest: {
      label: '森林', types: {
        doc: '#14342b', heading: '#2f6b3f', anchor: '#0b6b4f', note: '#1a4fa0', cite: '#7c3aed', file: '#52606d', url: '#0e7490', list: '#4d7c0f', misc: '#6b7280'
      },
      branch: ['#2f6b3f', '#357a46', '#285c37', '#3a7f4a', '#224d2f', '#3e814d', '#1c4228', '#448051', '#2f6f4f', '#3a6f2a', '#256a5a', '#4f7a3a']
    },
    ember: {
      label: '余烬', types: {
        doc: '#431407', heading: '#b45309', anchor: '#0f6f5f', note: '#2447a8', cite: '#a21caf', file: '#57534e', url: '#077a96', list: '#9a6903', misc: '#78716c'
      },
      branch: ['#b45309', '#c2410c', '#9a3412', '#ae5f05', '#a16207', '#92400e', '#7c2d12', '#c54a0a', '#a3320b', '#8a6a1f', '#b03a2e', '#9a5a0a']
    },
    graphite: {
      label: '石墨', types: {
        doc: '#1f2937', heading: '#4b5563', anchor: '#0c6b78', note: '#2563eb', cite: '#8055e2', file: '#64748b', url: '#077a96', list: '#6b7280', misc: '#71717a'
      },
      branch: ['#4b5563', '#374151', '#6b7280', '#334155', '#52525b', '#71717a', '#3f3f46', '#656f7d', '#475f6b', '#5b4b6b', '#3f5f4b', '#6b5b3f']
    },
    candy: {
      label: '多彩', types: {
        doc: '#1f3a68', heading: '#a8391f', anchor: '#0e7c66', note: '#4b2fc8', cite: '#8a2bbf', file: '#4a5568', url: '#0f6f8f', list: '#4b6a2a', misc: '#6b5b7a'
      },
      branch: ['#a8391f', '#8a2bbf', '#2b6fb0', '#0e7c66', '#a2621d', '#7a2f6a', '#2f6f2a', '#9a3a5a', '#4a5fc0', '#8f5a1a', '#2f7a8a', '#6a4a9a']
    },
    aurora: {
      label: '极光', types: {
        doc: '#123a52', heading: '#8a3a7a', anchor: '#0a7a6a', note: '#2f4fd0', cite: '#6a3ac0', file: '#46586b', url: '#0b6f9a', list: '#3f6b3a', misc: '#5c6b80'
      },
      branch: ['#8a3a7a', '#0e7a6a', '#2545c8', '#0b6f9a', '#6a3ac0', '#2f6f4a', '#a03a5a', '#3a5f8a', '#7a4a2a', '#2a6a7a', '#5a3a8a', '#3f6a2a']
    }
  };
  var NODE_SHAPE_NAMES = ['rect', 'diamond', 'circle', 'triangle'];
  var nodeShapeSettings = { note: 'diamond', cite: 'circle', basic: 'triangle' };
  var edgeMatrixCustom = false;
  var edgeColorScheme = 'semantic';
  var EDGE_SEMANTIC_KEY = 'sf-nodegraph-edge-semantic';
  var edgeSemantic = true;
  try { edgeSemantic = localStorage.getItem(EDGE_SEMANTIC_KEY) !== '0'; } catch (e0) {}
  var EDGE_COLOR_SCHEMES = [
    { key: 'semantic', label: '语义跟随' },
    { key: 'hierarchy', label: '层级暖冷' },
    { key: 'cool', label: '冷色系' },
    { key: 'mono', label: '单色梯度' },
    { key: 'vivid', label: '高对比' },
    { key: 'muted', label: '柔雾低饱和' }
  ];
  function normalizeEdgeSchemeName(value) {
    var name = String(value || '');
    for (var i = 0; i < EDGE_COLOR_SCHEMES.length; i++) {
      if (EDGE_COLOR_SCHEMES[i].key === name) return name;
    }
    return 'semantic';
  }
  var graphPalette = 'paper';
  /* 每个节点的自定义颜色：node id -> #rrggbb；持久化在文档 sidecar 的 colors 里。 */
  var nodeColorOverrides = Object.create(null);
  /* 标题层级配色：H1–H6 全局覆盖；未设置时跟随分支色。 */
  var headingLevelColors = Object.create(null);
  var HEADING_COLOR_KEY = 'sf-nodegraph-heading-colors';
  function paletteSpec() {
    return GRAPH_PALETTES[graphPalette] || GRAPH_PALETTES.paper;
  }
  function paletteTypeColor(type) {
    var types = paletteSpec().types;
    return types[type] || types.misc || '#6b7280';
  }
  function applyPaletteVars() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    var types = paletteSpec().types;
    var style = document.documentElement.style;
    if (!style || typeof style.setProperty !== 'function') return;
    Object.keys(types).forEach(function (key) {
      style.setProperty('--graph-type-' + key, types[key]);
    });
    style.setProperty('--graph-branch-1', paletteSpec().branch[0]);
  }
  function mixHex(a, b, t) {
    function parse(hex) {
      var s = String(hex || '').replace('#', '');
      if (s.length === 3) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
      var num = parseInt(s, 16);
      return isFinite(num) ? [(num >> 16) & 255, (num >> 8) & 255, num & 255] : [128, 128, 128];
    }
    var ca = parse(a), cb = parse(b);
    var out = '#';
    for (var i = 0; i < 3; i += 1) {
      var v = Math.round(ca[i] + (cb[i] - ca[i]) * Math.max(0, Math.min(1, t)));
      out += (v < 16 ? '0' : '') + v.toString(16);
    }
    return out;
  }
  function normalizeShapeName(value, fallback) {
    return NODE_SHAPE_NAMES.indexOf(value) >= 0 ? value : fallback;
  }
  function normalizeHexColor(value) {
    var text = String(value == null ? '' : value).trim();
    if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(text)) {
      return ('#' + text.charAt(1) + text.charAt(1) + text.charAt(2) + text.charAt(2) + text.charAt(3) + text.charAt(3)).toLowerCase();
    }
    return '#64748b';
  }
  function displayNodeType(n) {
    if (!n) return '';
    if (n.type === 'doc' && n.xref && n.xrefTargetType) return n.xrefTargetType;
    return n.type;
  }
  function nodeShapeOf(n) {
    if (!n) return 'rect';
    var type = displayNodeType(n);
    if (type === 'doc' || type === 'heading') return 'rect';
    if (type === 'note') return normalizeShapeName(nodeShapeSettings.note, 'diamond');
    if (type === 'cite') return normalizeShapeName(nodeShapeSettings.cite, 'circle');
    return normalizeShapeName(nodeShapeSettings.basic, 'triangle');
  }
  function nodeColor(n) {
    if (!n) return '#7a7264';
    if (n.missing) return '#9f1239';
    if (n.type === 'heading' && headingLevelColors[n.headingLevel]) return headingLevelColors[n.headingLevel];
    /* 跨文档目标节点按目标类型取色：标题目标用主题的标题色（没有分支），
       笔记/锚点/引用等用各自的类型色，不再一律冒充文档。 */
    if (n.type === 'heading' && n.branchColor) return n.branchColor;
    if (n.type === 'doc' && n.xref) return paletteTypeColor(displayNodeType(n));
    return paletteTypeColor(n.type);
  }
  function nodeFillColor(n, isDoc, isRoot) {
    if (!n) return '#fbfcfc';
    if (n.missing) return '#fbecef';
    var base = nodeColor(n);
    var custom = n.type === 'heading' && !!headingLevelColors[n.headingLevel];
    /* 其他文档节点：透明纸色 + 虚线边框，与当前文档根节点明确区分。 */
    if (isDoc) return isRoot ? base : mixHex(base, '#ffffff', 0.1);
    if (n.type === 'heading') {
      var headingTint = custom ? 0.45 : (Number(n.headingLevel) <= 2 ? 0.82 : 0.87);
      return mixHex(base, '#fbf8f1', headingTint);
    }
    /* 非层级节点：更高饱和的类型色，和暖色标题一眼分开。 */
    return mixHex(base, '#ffffff', 0.72);
  }

  // A palette colour may be a good stroke on paper and almost disappear
  // inside the tinted node. Keep the accent and adjust only its foreground.
  const nodeInkCache=new Map();
  function nodeInk(fill,preferred) {
    const key=fill+'|'+preferred;
    const cached=nodeInkCache.get(key);
    if (cached) return cached;
    function channel(v) {
      const s=(v&255)/255;
      return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
    }
    function brightness(hex) {
      const rgb=parseInt(normalizeHexColor(hex).slice(1),16);
      return .05+.2126*channel(rgb>>16)+.7152*channel(rgb>>8)+.0722*channel(rgb);
    }
    const bg=brightness(fill);
    const limit=bg*bg>1.05*.05?'#000000':'#ffffff';
    let ink=preferred;
    for (let step=1;step<=10;step++) {
      const value=brightness(ink)/bg;
      if (value>=4.5 || value<=1/4.5) break;
      ink=mixHex(preferred,limit,step/10);
    }
    if (nodeInkCache.size>=512) nodeInkCache.clear();
    nodeInkCache.set(key,ink);
    return ink;
  }

  function init(options) {
    var canvas = options.canvas;
    var wrap = options.wrap;
    var statusEl = options.statusEl;
    var badgeEl = options.badgeEl;
    var api = options.api || SF.api;
    var ctx = canvas.getContext('2d');
    var webglCanvas = options.webglCanvas || document.getElementById('kb-webgl');
    var minimapCanvas = document.getElementById('kb-minimap');
    var minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

    var nodes = [];
    var nodeMap = Object.create(null);
    var edges = [];
    var edgeKeys = new Set(), documentNodes = new Map(), knownDocuments = new Set();
    function docIdentity(path) { return canonicalRefPath(path).toLowerCase(); }
    var rootId = '';
    var docPath = '';
    var sidecarPath = '';
    var sidecar = { version: 1, links: [], files: [], positions: {}, colors: {}, hidden: [], hiddenEdges: [], expandedNodes: [], authors: {} };
    var sidecarDoc = '';
    var loadSeq = 0;
    var workspaceGraph = null;
    var workspaceGraphLoading = null;
    var workspaceGraphLoadingPath = '';
    var workspaceGraphPath = '';
    var viewBaseLinks = [];
    var view = { x: 0, y: 0, scale: 1 };
    var width = 0, height = 0, dpr = 1;
    var hover = null;
    var buttons = [];
    var pressed = null;
    var drag = null;
    var nodeDrag = null;
    var childrenFollow = true;
    try {
      var savedChildrenFollow = localStorage.getItem('sf-nodegraph-children-follow');
      if (savedChildrenFollow === '0') childrenFollow = false;
      else if (savedChildrenFollow === '1') childrenFollow = true;
    } catch (e) {}
    var interactionEnabled = true;
    try {
      var savedInteraction = localStorage.getItem('sf-nodegraph-interaction');
      if (savedInteraction === '0') interactionEnabled = false;
      else if (savedInteraction === '1') interactionEnabled = true;
    } catch (e2) {}
    /* 图谱运动只有两种状态：field=粒子力场常驻微动，still=完全静止。
       旧版本用 interactionEnabled / fieldEnabled 两个开关表达，这里做一次迁移。 */
    var motionMode = 'field';
    try {
      var savedMotion = localStorage.getItem('sf-nodegraph-motion-mode');
      if (savedMotion === 'still' || savedMotion === 'field') {
        motionMode = savedMotion;
      } else if (localStorage.getItem('sf-nodegraph-field-enabled') === '0' ||
                 savedInteraction === '0') {
        motionMode = 'still';
      }
    } catch (e4) {}
    var repelEnabled = true;
    var repelStrength = 0.6;
    var repelRadius = 160;
    var elasticEnabled = true;
    var elasticStrength = 0.55;
    var elasticRest = 180;
    var elasticHops = 2;
    var edgeElasticVersion = 0;
    var inertiaGain = 0.45;
    var attractStrength = 0.18;
    try {
      var savedAttract = localStorage.getItem('sf-nodegraph-attract');
      if (savedAttract !== null && savedAttract !== '') {
        attractStrength = forceNumberOr(savedAttract, attractStrength, 0, 1);
      }
    } catch (e3) {}
    var FORCE_FRICTION = 0.9;
    /* 力场数值上限：0.9 阻尼会把持续力放大 10 倍，必须同时限制净力、
       速度和单帧位移，否则近距离斥力会累积成“弹飞”。 */
    var FORCE_NET_LIMIT = 5;
    var FORCE_SPEED_LIMIT = 8;
    var FORCE_STEP_LIMIT = 10;
    var REPEL_STEP_LIMIT = 4.5;
    var NODE_COLLISION_GAP = 5;
    var forceMotion = null;
    var forceMotionRaf = 0;
    var dragForceRaf = 0;
    var forceFrameId = 0;
    var initialSettleRaf = 0;
    var initialSettleTick = 0;
    var initialSettleActive = false;
    var initialSettleView = null;
    /* 星形展开后的自由松弛：不锚定旧坐标，让全图在力场里跑到静止。 */
    var FREE_SETTLE_MAX_FRAMES = 600;
    var FREE_SETTLE_STABLE_SPEED = 0.06;
    var FREE_SETTLE_STABLE_FRAMES = 14;
    var FREE_SETTLE_NET_LIMIT = 18;
    var FREE_SETTLE_GAIN = 0.6;
    var FREE_SETTLE_STEP_LIMIT = 7;
    var freeSettleRaf = 0;
    var freeSettleState = null;
    /* 粒子力场（常驻微动）：力核与邻域网格移植自 SandboxScience 的 ParticleLifeCpu.vue。 */
    var FIELD_GAIN = 0.9;
    var FIELD_MAX_SPEED = 3.2;
    var FIELD_MAX_STEP = 5;
    var FIELD_MAX_ACCEL = 1.6;
    var FIELD_MAX_ANCHOR_OFFSET = 150;
    var FIELD_STEP_MS = 33;
    var fieldEnabled = true;
    var fieldPreset = 'clusters';
    var fieldSame = 0.35;
    var fieldCross = -0.05;
    var fieldReach = 3.4;
    var fieldFriction = 0.42;
    var fieldAnchor = 0.014;
    var fieldBreath = 8;
    var fieldState = null;
    var fieldRaf = 0;
    var fieldRetry = 0;
    var fieldLastTime = 0;
    /* 分组作用矩阵：行=施力方分组，列=受力方分组。矩阵可以非对称，
       这样“捕食链”一类预设才能让生态持续流动。 */
    var FIELD_PRESET_NAMES = ['clusters', 'balanced', 'cohesive', 'dispersed', 'hierarchy', 'rings',
      'checker', 'chain', 'predator', 'mosaic', 'quiet'];
    var fieldMatrixPreset = 'clusters';
    var FIELD_USER_PRESET_KEY = 'sf-nodegraph-field-presets-v1';
    var fieldMatrixKeys = [];
    var fieldMatrix = null;
    /* 分支叠加层：same/diff 两个加成值，叠在基础矩阵的作用值上。 */
    var fieldBranchMatrix = new Float32Array(2);
    /* 层级连线样式：taper=线宽随层级递减，uniform=粗细一致。 */
    var edgeStyle = 'taper';
    var minimapEnabled = true;
    var minimapMap = null;
    var minimapDragging = false;
    /* 层级边宽度：基础线宽可配，每深一层按 ratio 做指数衰减。 */
    var edgeBaseWidth = 3.8;
    var edgeTaperRatio = 0.6;
    /* 连线关系矩阵：行=起点节点类型，列=终点节点类型；值=这条边的颜色。 */
    var edgeMatrixKeys = [];
    var edgeMatrixColors = null;
    var edgeMatrixVersion = 0;
    function forceNumberOr(value, fallback, min, max) {
      if (value === null || typeof value === 'undefined' || value === '') return fallback;
      var num = Number(value);
      if (!isFinite(num)) return fallback;
      return Math.max(min, Math.min(max, num));
    }
    try {
      repelEnabled = localStorage.getItem('sf-nodegraph-repel-enabled') !== '0';
      repelStrength = forceNumberOr(localStorage.getItem('sf-nodegraph-repel-strength'), repelStrength, 0.1, 2);
      repelRadius = forceNumberOr(localStorage.getItem('sf-nodegraph-repel-radius'), repelRadius, 60, 400);
      elasticEnabled = localStorage.getItem('sf-nodegraph-elastic-enabled') !== '0';
      elasticStrength = forceNumberOr(localStorage.getItem('sf-nodegraph-elastic-strength'), elasticStrength, 0.05, 2);
      elasticRest = forceNumberOr(localStorage.getItem('sf-nodegraph-elastic-rest'), elasticRest, 40, 600);
      elasticHops = Math.round(forceNumberOr(localStorage.getItem('sf-nodegraph-elastic-hops'), elasticHops, 1, 3));
      inertiaGain = forceNumberOr(localStorage.getItem('sf-nodegraph-inertia'), inertiaGain, 0, 1);
      fieldEnabled = localStorage.getItem('sf-nodegraph-field-enabled') !== '0';
      fieldPreset = localStorage.getItem('sf-nodegraph-field-preset') || fieldPreset;
      fieldSame = forceNumberOr(localStorage.getItem('sf-nodegraph-field-same'), fieldSame, 0, 1);
      fieldCross = forceNumberOr(localStorage.getItem('sf-nodegraph-field-cross'), fieldCross, -0.6, 0.6);
      fieldReach = forceNumberOr(localStorage.getItem('sf-nodegraph-field-reach'), fieldReach, 2, 6);
      fieldFriction = forceNumberOr(localStorage.getItem('sf-nodegraph-field-friction'), fieldFriction, 0.1, 0.8);
      fieldAnchor = forceNumberOr(localStorage.getItem('sf-nodegraph-field-anchor'), fieldAnchor, 0, 0.08);
      fieldBreath = forceNumberOr(localStorage.getItem('sf-nodegraph-field-breath'), fieldBreath, 0, 30);
      var savedEdgeStyle = localStorage.getItem('sf-nodegraph-edge-style');
      if (savedEdgeStyle === 'uniform' || savedEdgeStyle === 'taper') edgeStyle = savedEdgeStyle;
      var savedMinimap = localStorage.getItem('sf-nodegraph-minimap');
      if (savedMinimap === '0') minimapEnabled = false;
      else if (savedMinimap === '1') minimapEnabled = true;
      edgeBaseWidth = forceNumberOr(localStorage.getItem('sf-nodegraph-edge-width'), edgeBaseWidth, 1.2, 8);
      edgeTaperRatio = forceNumberOr(localStorage.getItem('sf-nodegraph-edge-decay'), edgeTaperRatio, 0.3, 0.95);
      var savedPalette = localStorage.getItem('sf-nodegraph-palette');
      if (savedPalette && GRAPH_PALETTES[savedPalette]) graphPalette = savedPalette;
      try {
        var headingColorData = JSON.parse(localStorage.getItem(HEADING_COLOR_KEY) || '{}');
        for (var hc = 1; hc <= 6; hc++) {
          if (headingColorData && /^#[0-9a-f]{6}$/i.test(String(headingColorData[hc] || ''))) {
            headingLevelColors[hc] = String(headingColorData[hc]).toLowerCase();
          }
        }
      } catch (eHc) { /* 忽略损坏的层级配色 */ }
      var shapeText = localStorage.getItem('sf-nodegraph-node-shapes');
      if (shapeText) {
        try {
          var shapeData = JSON.parse(shapeText);
          if (shapeData) {
            nodeShapeSettings.note = normalizeShapeName(shapeData.note, nodeShapeSettings.note);
            nodeShapeSettings.cite = normalizeShapeName(shapeData.cite, nodeShapeSettings.cite);
            nodeShapeSettings.basic = normalizeShapeName(shapeData.basic, nodeShapeSettings.basic);
          }
        } catch (eShape) {}
      }
      var savedScheme = null;
      try { savedScheme = localStorage.getItem('sf-nodegraph-edge-scheme'); } catch (e3b) { savedScheme = null; }
      if (savedScheme) edgeColorScheme = normalizeEdgeSchemeName(savedScheme);
      var rawEdgeMatrix = null;
      try { rawEdgeMatrix = JSON.parse(localStorage.getItem('sf-nodegraph-edge-matrix-colors') || 'null'); } catch (e6) { rawEdgeMatrix = null; }
      if (rawEdgeMatrix && Array.isArray(rawEdgeMatrix.keys) && Array.isArray(rawEdgeMatrix.colors) &&
          rawEdgeMatrix.colors.length === rawEdgeMatrix.keys.length && rawEdgeMatrix.colors.every(function (row) {
            return Array.isArray(row) && row.length === rawEdgeMatrix.keys.length;
          })) {
        edgeMatrixKeys = rawEdgeMatrix.keys.map(String);
        edgeMatrixColors = rawEdgeMatrix.colors.map(function (row) { return row.map(normalizeHexColor); });
        edgeMatrixCustom = rawEdgeMatrix.custom === true;
      } else {
        try {
          var legacyMatrix = JSON.parse(localStorage.getItem('sf-nodegraph-edge-matrix') || 'null');
          if (legacyMatrix && Array.isArray(legacyMatrix.keys)) {
            edgeMatrixKeys = legacyMatrix.keys.map(String);
            edgeMatrixCustom = false;
          }
        } catch (e7) {}
      }
      var savedMatrixPreset = localStorage.getItem('sf-nodegraph-field-matrix-preset');
      var hasSavedMatrixPreset = savedMatrixPreset === 'custom' ||
        (!!savedMatrixPreset && (FIELD_PRESET_NAMES.indexOf(savedMatrixPreset) >= 0 || !!fieldGetUserPreset(savedMatrixPreset)));
      fieldMatrixPreset = hasSavedMatrixPreset ? savedMatrixPreset : 'clusters';
      var rawMatrix = null;
      try { rawMatrix = JSON.parse(localStorage.getItem('sf-nodegraph-field-matrix') || 'null'); } catch (e5) { rawMatrix = null; }
      var baseKeys = (SF.particleField && SF.particleField.FIELD_BASE_GROUPS)
        ? SF.particleField.FIELD_BASE_GROUPS.map(function (group) { return group.key; })
        : ['doc', 'heading', 'anchor', 'note', 'cite', 'file', 'url', 'misc'];
      fieldMatrixKeys = baseKeys.slice();
      /* 没有保存过预设的用户按新的默认“层级聚落”重建，避免继续沿用旧默认矩阵。 */
      fieldMatrix = fieldLoadMatrix(hasSavedMatrixPreset ? rawMatrix : null, baseKeys);
      try { fieldSaveMatrix(); } catch (e6) {}
      interactionEnabled = motionMode === 'field';
      fieldEnabled = motionMode === 'field';
    } catch (e) {}
    applyPaletteVars();
    var moved = false;
    var lastPointer = { x: 0, y: 0 };
    var docsCache = null;
    var sharedXrefs = [];
    var sharedLinks = [];
    var sharedXrefSeq = 0;
    var edgeDeleteTarget = null;
    var linkNode = null;
    var headingLevels = { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true };
    var FILE_LAYOUTS = { left: 1, right: 1, bottom: 1, orbit: 1 };
    var fileLayout = 'left';
    try {
      var savedFileLayout = localStorage.getItem('sf-nodegraph-file-layout');
      if (savedFileLayout && FILE_LAYOUTS[savedFileLayout]) fileLayout = savedFileLayout;
    } catch (e) {}
    try {
      var savedLevels = JSON.parse(localStorage.getItem('sf-nodegraph-heading-levels-v2') || 'null');
      if (savedLevels && typeof savedLevels === 'object') {
        for (var lv = 1; lv <= 6; lv++) {
          if (savedLevels[lv] === false) headingLevels[lv] = false;
        }
      }
    } catch (e) {}
    var headingByDomId = Object.create(null);
    var expanded = Object.create(null);
    var collapsedHeadings = Object.create(null);
    var showStatic = true;
    var showDynamic = true;
    var focusOnly = false;
    var outAdj = Object.create(null);
    var inAdj = Object.create(null);
    var focusNodes = Object.create(null);
    var focusKey = '';
    var focusEdges = Object.create(null);
    var hoverEdge = null;
    var pressedEdge = null;
    var deleteTargetId = '';
    try {
      showStatic = localStorage.getItem('sf-graph-show-static') !== '0';
      showDynamic = localStorage.getItem('sf-graph-show-dynamic') !== '0';
      focusOnly = localStorage.getItem('sf-graph-focus-only') === '1';
    } catch (e) {}
    var docsLoading = false;
    var drawPending = 0;

    function basename(path) {
      return String(path || '').replace(/\\/g, '/').split('/').pop() || '';
    }
    function dirname(path) {
      var p = String(path || '').replace(/\\/g, '/');
      var i = p.lastIndexOf('/');
      return i >= 0 ? p.slice(0, i) : '';
    }
    function hash(str) {
      var h = 2166136261;
      str = String(str || '');
      for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36);
    }
    function shortText(s, max) {
      s = String(s || '').replace(/\s+/g, ' ').trim();
      return s.length > max ? s.slice(0, max) + '…' : s;
    }
    function nodeById(id) { return nodeMap[id] || null; }
    function currentThemeColor(name, fallback) {
      try {
        var value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return value || fallback;
      } catch (e) { return fallback; }
    }

    /* ---------- document nodes ---------- */

    function addNode(node) {
      if (!node || !node.id || nodeMap[node.id]) return nodeMap[node.id] || null;
      if (node.type === 'doc' && !node.xref && node.path) documentNodes.set(docIdentity(node.path), node);
      nodeMap[node.id] = node;
      nodes.push(node);
      return node;
    }
    function headingVisible(desc) {
      if (!desc || !desc.visible) return false;
      /* H1–H2 默认展开，但允许在节点悬浮按钮/右键菜单中显式折叠。
         折叠某个标题后，它下面的所有标题都隐藏；标题本身仍可见。
         H3–H6 仍按原来的“父标题展开后才显示”规则。 */
      var ancestorId = desc.parentId;
      while (ancestorId && ancestorId !== rootId) {
        var ancestor = headingByDomId[ancestorId.indexOf('heading:') === 0 ? ancestorId.slice(8) : ancestorId];
        if (!ancestor) break;
        if (collapsedHeadings[ancestor.domId]) return false;
        ancestorId = ancestor.parentId;
      }
      if (desc.level <= 3 || explorer?.active) return true;
      var pid = desc.parentId;
      if (!pid || pid === rootId) return false;
      var parent = headingByDomId[pid.indexOf('heading:') === 0 ? pid.slice(8) : pid];
      if (!parent || !headingVisible(parent)) return false;
      return !!expanded[parent.domId];
    }
    function headingHasChild(desc) {
      if (!desc) return false;
      var ids = Object.keys(headingByDomId);
      for (var i = 0; i < ids.length; i++) {
        var child = headingByDomId[ids[i]];
        if (child.parentId === desc.id) return true;
      }
      return false;
    }
    function headingIsCollapsed(desc) {
      if (!desc) return false;
      if (desc.level <= 2) return !!collapsedHeadings[desc.domId];
      return !expanded[desc.domId];
    }
    function toggleHeadingExpanded(id) {
      var n = nodeById(id);
      var desc = n && n.type === 'heading' ? headingByDomId[n.heading] : null;
      if (!desc) { toast('这不是标题节点'); return false; }
      if (!headingHasChild(desc)) { toast('这个标题没有子标题'); return false; }
      if (desc.level <= 2) collapsedHeadings[desc.domId] = !collapsedHeadings[desc.domId];
      else expanded[desc.domId] = !expanded[desc.domId];
      refresh(false, true);
      toast(headingIsCollapsed(desc) ? '已收起子标题' : '已展开子标题');
      return true;
    }
    // Root authorship arrives asynchronously. It is presentation data,
    // independent of the document hierarchy, link topology and positions.
    function refreshAuthor(path,meta) {
      const node=nodeById(rootId);
      if (!node?.root || node.path!==path) return;
      const author=meta?.lastEditor||meta?.createdBy;
      node.authorId=author?.id||'';
      node.authorName=author?.name||'';
      node.authorInitials=author?.initials||'';
      node.authorColor=author?.color||'';
    }
    function buildContentNodes() {
      var path = options.getCurrentPath();
      docPath = path || '';
      var rootTitle = basename(path) || '未命名文档';
      rootId = 'doc:' + (path || 'untitled');
      var docMeta = options.getDocMeta ? options.getDocMeta() : null;
      var docAuthor = docMeta && (docMeta.lastEditor || docMeta.createdBy);
      addNode({
        id: rootId, type: 'doc', title: rootTitle, path: path || '',
        root: true, passive: true, level: 0, x: 0, y: 0, links: [],
        authorId: docAuthor ? docAuthor.id : '', authorName: docAuthor ? docAuthor.name : '',
        authorInitials: docAuthor ? docAuthor.initials : '', authorColor: docAuthor ? docAuthor.color : ''
      });

      var doc = options.getDoc();
      if (!doc) return;
      headingByDomId = Object.create(null);
      var headStack = [];
      const known=options.getRenderedHeadings?.();
      (known || SF.$$('h1,h2,h3,h4,h5,h6', doc)).forEach(function (row,index) {
        const h=known?row.el:row;
        var id = h.id || ('h-' + hash((h.textContent || '') + ':' + index));
        /* 标题原本可能没有 id：补上稳定 id，图谱里的“到源节点/到目的节点”
           才能用 getElementById 在正文里定位。 */
        if (!h.id) h.id = id;
        var title = known ? row.text : (SF.outline?.headingText ? SF.outline.headingText(h) : String(h.textContent || '')).replace(/\s+/g, ' ').replace(/\{no-term\}|\{无术语\}/g, '').trim();
        if (!title) return;
        var level = parseInt(h.tagName.charAt(1), 10);
        var desc = {
          id: 'heading:' + id, domId: id, level: level, title: title,
          visible: headingLevels[level] !== false, parentId: rootId
        };
        while (headStack.length && headStack[headStack.length - 1].level >= level) headStack.pop();
        desc.parentId = headStack.length ? headStack[headStack.length - 1].id : rootId;
        headStack.push(desc);
        headingByDomId[id] = desc;
        if (!headingVisible(desc)) return;
        addNode({
          id: desc.id, type: 'heading', title: title, heading: id, passive: true,
          headingLevel: level, level: 1, x: 0, y: 0, links: []
        });
      });
      if (showStatic) SF.$$('a.sf-anchor[data-anchor-id]', doc).forEach(function (a) {
        var id = a.getAttribute('data-anchor-id') || a.id;
        if (!id) return;
        var key = 'anchor:' + id;
        var stored = sidecar.authors && sidecar.authors[key] ? sidecar.authors[key] : {};
        var author = {
          id: a.getAttribute('data-author-id') || stored.id || '',
          name: a.getAttribute('data-author-name') || stored.name || '',
          initials: a.getAttribute('data-author-initials') || stored.initials || '',
          color: a.getAttribute('data-author-color') || stored.color || '',
          createdAt: Number(a.getAttribute('data-author-created')) || Number(stored.createdAt) || 0
        };
        if (author.id) {
          if (!sidecar.authors) sidecar.authors = {};
          sidecar.authors[key] = author;
        }
        addNode({
          id: key, type: 'anchor', title: a.getAttribute('data-anchor-label') || id,
          anchorId: id, anchor: id, active: true, level: 1, x: 0, y: 0, links: [],
          authorId: author.id,
          authorName: author.name,
          authorInitials: author.initials,
          authorColor: author.color,
          createdAt: author.createdAt
        });
      });
      var anns = options.getAnnotations ? options.getAnnotations() : [];
      if (showDynamic) (anns || []).forEach(function (a) {
        if (!a || a.type !== 'note' || !a.note || !a.note.trim()) return;
        addNode({
          id: 'note:' + a.id, type: 'note', title: a.quote || a.note, quote: a.quote || '', note: a.note, annotId: a.id, active: true,
          quote: a.quote || '', level: 1, x: 0, y: 0, links: [],
          authorId: a.authorId || '', authorName: a.authorName || '',
          authorInitials: a.authorInitials || '', authorColor: a.authorColor || '',
          createdAt: a.created || 0,
          lastEditorId: a.lastEditorId || '', lastEditorName: a.lastEditorName || ''
        });
      });
      buildFileNodes();
    }
    function filePath(path) {
      return String(path || '').replace(/\\/g, '/');
    }
    function tidyWorkspacePath(path) {
      return filePath(path).replace(/\/+/g, '/');
    }
    function workspaceRootPath() {
      return tidyWorkspacePath(options.getRoot ? options.getRoot() : '').replace(/\/+$/, '');
    }
    function workspaceRelative(path) {
      var p = tidyWorkspacePath(path);
      var root = workspaceRootPath();
      if (root && p.toLowerCase().indexOf(root.toLowerCase() + '/') === 0) {
        return p.slice(root.length + 1);
      }
      return p;
    }
    function resolveWorkspacePath(path) {
      var p = tidyWorkspacePath(path);
      if (/^[A-Za-z]:\//.test(p) || p.charAt(0) === '/') return p;
      var root = workspaceRootPath();
      if (!root) return p;
      var parts = (root + '/' + p).split('/');
      var out = [];
      parts.forEach(function (part) {
        if (!part || part === '.') return;
        if (part === '..') out.pop();
        else out.push(part);
      });
      return out.join('/');
    }
    function canonicalRefPath(path) {
      return workspaceRelative(resolveWorkspacePath(path));
    }
    function isHiddenNodeId(id) {
      return !!(id && Array.isArray(sidecar.hidden) && sidecar.hidden.indexOf(id) >= 0);
    }
    function hideNodeId(id) {
      if (!id) return;
      if (!Array.isArray(sidecar.hidden)) sidecar.hidden = [];
      if (sidecar.hidden.indexOf(id) < 0) sidecar.hidden.push(id);
    }
    function unhideNodeId(id) {
      if (!id || !Array.isArray(sidecar.hidden)) return;
      sidecar.hidden = sidecar.hidden.filter(function (x) { return x !== id; });
    }
    function parseXrefId(id) {
      id = String(id || '');
      if (id.indexOf('xref:') !== 0) return null;
      var rest = id.slice(5);
      var cut = rest.indexOf('#');
      if (cut <= 0 || cut >= rest.length - 1) return null;
      return { path: rest.slice(0, cut), nodeId: rest.slice(cut + 1) };
    }
    function xrefNodeLabel(path, nodeId) {
      var base = basename(path);
      var tail = nodeId && nodeId.indexOf(':') >= 0 ? nodeId.slice(nodeId.indexOf(':') + 1) : '';
      if (nodeId.indexOf('note:') === 0) {
        return base + ' › 笔记 ' + shortText(tail, 18);
      }
      if (nodeId.indexOf('anchor:') === 0) {
        return base + ' › 锚点 ' + shortText(tail, 18);
      }
      /* 标题目标必须把标题文本放出来，否则同一文档的两个标题会显示成
         两个完全相同的“文档名 · 标题”节点。 */
      return tail ? base + ' › ' + shortText(tail, 30) : base + ' · 标题';
    }
    function xrefTargetTypeOf(nodeId) {
      var s = String(nodeId || '');
      if (s.indexOf('note:') === 0) return 'note';
      if (s.indexOf('anchor:') === 0) return 'anchor';
      if (s.indexOf('heading:') === 0) return 'heading';
      if (s.indexOf('cite:') === 0) return 'cite';
      if (s.indexOf('file:') === 0) return 'file';
      return 'doc';
    }
    function xrefTargetTitle(nodeId) {
      var s = String(nodeId || '');
      var tail = s.indexOf(':') >= 0 ? s.slice(s.indexOf(':') + 1) : s;
      if (!tail) return '外部目标';
      if (s.indexOf('note:') === 0) return '笔记 ' + shortText(tail, 20);
      if (s.indexOf('anchor:') === 0) return '锚点 ' + shortText(tail, 20);
      if (s.indexOf('cite:') === 0) return '引用 ' + shortText(tail, 20);
      if (s.indexOf('file:') === 0) return shortText(tail, 28);
      return shortText(tail, 30);
    }
    function docNodeForPath(absPath) {
      return documentNodes.get(docIdentity(absPath)) || null;
    }
    function addXrefNode(refPath, nodeId) {
      if (!refPath || !nodeId) return null;
      var abs = resolveWorkspacePath(refPath);
      /* 指向当前文档自身的 xref 应落到本文档节点上，而不是造一个
         指向本文档根节点的占位节点；这样也能正确形成自环。 */
      var currentRel = canonicalRefPath(docPath).toLowerCase();
      if (currentRel && canonicalRefPath(abs).toLowerCase() === currentRel) {
        var local = nodeById(nodeId);
        if (!local && nodeId.indexOf('heading:') === 0) {
          var desc = headingByDomId[nodeId.slice(8)];
          if (desc) {
            var visible = nearestVisibleAncestor(desc);
            if (visible) local = nodeById(visible);
          }
        }
        if (local) return local;
        var root = nodeById(rootId);
        if (root) return root;
      }
      /* 外部文档根只保留一个 hub；但链接实际指向非根目标时，
         该目标必须有独立节点，并由一条结构边挂到文档根 hub 上。 */
      return addExternalTargetNode(refPath, nodeId);
    }
    function externalTargetNodeId(abs, nodeId) {
      var rel = workspaceRelative(abs) || canonicalRefPath(abs);
      return rel && nodeId ? 'xref:' + rel + '#' + nodeId : '';
    }
    function addExternalTargetNode(refPath, nodeId) {
      var abs = resolveWorkspacePath(refPath);
      if (!abs || !nodeId) return null;
      /* 目标节点必须能连到文档根；如果旧 sidecar 把这个 hub 隐藏了，
         不能因此让目标节点也消失。 */
      if (isHiddenNodeId('doc:' + abs)) unhideNodeId('doc:' + abs);
      var hub = addDocNode(abs);
      if (!hub) return null;
      var id = externalTargetNodeId(abs, nodeId);
      if (!id || isHiddenNodeId(id)) return null;
      if (nodeMap[id]) {
        addEdge({
          id: 'struct:' + id,
          from: hub.id,
          to: { kind: 'node', id: id },
          auto: true, structural: true, active: true
        });
        return nodeMap[id];
      }
      var targetType = xrefTargetTypeOf(nodeId);
      var n = addNode({
        id: id, type: 'doc', title: xrefTargetTitle(nodeId),
        path: abs, xref: true, xrefNodeId: nodeId, xrefTargetType: targetType,
        docLabel: basename(abs), headingLevel: targetType === 'heading' ? 2 : 1,
        target: true, attachTo: hub.id, passive: true, missing: false,
        level: 3, x: hub.x + 220, y: hub.y, links: []
      });
      /* 目标节点到所属文档根的结构边；不属于正文 sidecar，不参与删除。 */
      addEdge({
        id: 'struct:' + id,
        from: hub.id,
        to: { kind: 'node', id: id },
        auto: true, structural: true, active: true
      });
      return n;
    }
    function nodeRefOf(n) {
      if (!n) return '';
      if (n.type === 'url') return n.url;
      if (n.type === 'file') return workspaceRelative(n.path);
      var path = n.type === 'doc' ? (n.path || docPath) : docPath;
      var rel = workspaceRelative(path);
      if (!rel) return '';
      var nodeId = '';
      if (n.type === 'note') nodeId = 'note:' + n.annotId;
      else if (n.type === 'anchor') nodeId = 'anchor:' + n.anchorId;
      else if (n.type === 'heading') nodeId = 'heading:' + n.heading;
      else if (n.type === 'doc' && n.xrefNodeId) nodeId = n.xrefNodeId;
      return nodeId ? rel + '#' + nodeId : rel;
    }
    function parseNodeReference(text) {
      text = String(text || '').trim();
      if (!text) return null;
      if (/^https?:|^mailto:/i.test(text)) return null;
      var refPath = text;
      var nodeId = '';
      var cut = text.indexOf('#');
      if (cut >= 0) {
        refPath = text.slice(0, cut);
        nodeId = text.slice(cut + 1);
      }
      try {
        refPath = decodeURIComponent(refPath);
        nodeId = decodeURIComponent(nodeId);
      } catch (e) {}
      if (nodeId && !/^(note|anchor|heading):/.test(nodeId)) return null;
      var abs = refPath ? resolveWorkspacePath(refPath) : filePath(docPath);
      if (!abs) return null;
      return { path: abs, nodeId: nodeId };
    }
    /* ---------- workspace-shared cross-document nodes ---------- */

    function addSharedXrefNodes() {
      var currentRel = canonicalRefPath(docPath).toLowerCase();
      sharedXrefs.forEach(function (ref) {
        if (!ref || !ref.path || !ref.nodeId) return;
        /* 当前文档自己的目标节点已经由正文构建；不要再造一个同名的
           跨文档占位节点，否则目标文档会同时出现本地节点和占位节点。 */
        if (currentRel && canonicalRefPath(ref.path).toLowerCase() === currentRel) return;
        addXrefNode(ref.path, ref.nodeId);
      });
    }
    function collectSharedRefs(raw, ownerPath, found, links, linkSeen) {
      var data;
      try { data = JSON.parse(raw); } catch (e) { return; }
      if (!data || typeof data !== 'object') return;
      var ownerRel = canonicalRefPath(ownerPath);
      if (!ownerRel) return;
      /* 旧版本或手动拖动过的跨文档占位节点可能只留下 positions，没有
         对应的 links 记录。仍把它们汇总为共享节点，避免升级后节点消失；
         它们没有来源边，只作为可点击的跨文档引用显示。 */
      if (data.positions && typeof data.positions === 'object') {
        Object.keys(data.positions).forEach(function (id) {
          var xr = parseXrefId(id);
          if (!xr) return;
          var xrPath = canonicalRefPath(xr.path);
          if (!xrPath || xrPath.toLowerCase() === ownerRel.toLowerCase()) return;
          found['xref:' + xrPath + '#' + xr.nodeId] = { path: xrPath, nodeId: xr.nodeId, orphan: true };
        });
      }
      if (!Array.isArray(data.links)) return;
      data.links.forEach(function (link) {
        if (!link) return;
        /* 先把 from 里可能存在的 xref 也加入共享节点集合（用于跨文档
           双向/链式连接）；正常本应用只会在 to 上写 xref。 */
        var fromXref = parseXrefId(link.from);
        if (fromXref) {
          var fromPath = canonicalRefPath(fromXref.path);
          if (fromPath && fromXref.nodeId) {
            found['xref:' + fromPath + '#' + fromXref.nodeId] = { path: fromPath, nodeId: fromXref.nodeId };
          }
        }
        if (!link.to || !link.from) return;
        var targetPath = '';
        var targetNodeId = '';
        if (link.to.kind === 'node') {
          var xr = parseXrefId(link.to.id);
          if (xr) {
            targetPath = canonicalRefPath(xr.path);
            targetNodeId = xr.nodeId;
          } else if (String(link.to.id || '').indexOf('doc:') === 0) {
            /* 选择“本文档节点列表”里的外部文档节点时，to 会写成
               {kind:'node', id:'doc:<绝对路径>'}；要和 kind:'doc' 一样
               算作跨文档连接。 */
            targetPath = canonicalRefPath(link.to.id.slice(4));
          } else {
            return;
          }
        } else if (link.to.kind === 'doc') {
          targetPath = canonicalRefPath(link.to.path);
        } else {
          return;
        }
        if (!targetPath) return;
        /* 指向本文档内部的连接不是跨文档连接，仍由 addExplicitLinks 处理。 */
        if (targetPath.toLowerCase() === ownerRel.toLowerCase()) return;
        if (targetNodeId) {
          found['xref:' + targetPath + '#' + targetNodeId] = { path: targetPath, nodeId: targetNodeId };
        }
        var key = ownerRel.toLowerCase() + '|' + String(link.id || hash(JSON.stringify(link)));
        if (linkSeen[key]) return;
        linkSeen[key] = true;
        links.push({
          key: key, owner: ownerRel, from: link.from,
          targetPath: targetPath, targetNodeId: targetNodeId
        });
      });
    }
    function scanSharedXrefs() {
      var seq = ++sharedXrefSeq;
      var scanApi = (window.SF && window.SF.api) ? window.SF.api : api;
      if (!scanApi || !scanApi.readTextFile) return Promise.resolve(sharedXrefs);
      /* nodes.json 不是可见文件类型，listDir 不会返回它；从所有 Markdown
         文档推导 sidecar 路径，这样不依赖文件树是否展示 JSON 文件。 */
      return scanDocs(true).then(function (docs) {
        var paths = [];
        var seen = Object.create(null);
        function add(path) {
          if (!path) return;
          var normalized = filePath(path);
          var key = normalized.toLowerCase();
          if (seen[key]) return;
          seen[key] = true;
          paths.push(normalized);
        }
        add(docPath);
        (docs || []).forEach(function (doc) { if (doc && doc.path) add(doc.path); });
        var found = Object.create(null);
        var links = [];
        var linkSeen = Object.create(null);
        return Promise.all(paths.map(function (path) {
          var sidecar = sidecarPathFor(path);
          if (!sidecar) return Promise.resolve();
          return Promise.resolve(scanApi.readTextFile(sidecar)).then(function (raw) {
            if (raw) collectSharedRefs(raw, path, found, links, linkSeen);
          }).catch(function () {});
        })).then(function () {
          if (seq !== sharedXrefSeq) return { refs: sharedXrefs, links: sharedLinks };
          sharedXrefs = Object.keys(found).map(function (id) { return found[id]; });
          sharedLinks = links;
          return { refs: sharedXrefs, links: sharedLinks };
        });
      }).catch(function () { return { refs: sharedXrefs, links: sharedLinks }; });
    }

    function addFileNode(path) {
      path = filePath(path);
      if (!path) return null;
      /* Markdown 始终是外部文档节点，不能因为入口是“文件”就退化成
         file 节点，否则同一文档会出现 doc/file 两个节点。 */
      if (/\.(md|markdown)$/i.test(path)) return addDocNode(path);
      var id = 'file:' + path;
      if (isHiddenNodeId(id)) return null;
      if (nodeMap[id]) return nodeMap[id];
      return addNode({
        id: id, type: 'file', title: basename(path), path: path,
        passive: true, level: 2, x: 0, y: 0, links: []
      });
    }
    function buildFileNodes() {
      (sidecar.files || []).forEach(function (path) {
        /* Markdown 文件在语义上是“外部文档节点”，和通过“建立链接”
           自动生成的文档节点保持同一种类型、样式和布局。非 Markdown
           文件仍是文件节点。 */
        if (/\.(md|markdown)$/i.test(String(path || ''))) {
          var abs = resolveWorkspacePath(path);
          if (abs) unhideNodeId('doc:' + abs);
          addDocNode(filePath(path));
        } else {
          unhideNodeId('file:' + filePath(path));
          addFileNode(path);
        }
      });
    }
    function isDetachedNode(n) {
      return !!n && (n.type === 'file' || (n.type === 'doc' && !n.root));
    }

    function resolveHref(href) {
      href = String(href || '').trim();
      if (!href) return null;
      if (/^https?:|^mailto:/i.test(href)) return { kind: 'url', url: href };
      if (href.charAt(0) === '#') {
        var id = href.slice(1);
        try { id = decodeURIComponent(id); } catch (e) {}
        if (nodeById('anchor:' + id)) return { kind: 'node', id: 'anchor:' + id };
        if (nodeById('heading:' + id)) return { kind: 'node', id: 'heading:' + id };
        var hidden = headingByDomId[id];
        if (hidden) {
          var visible = nearestVisibleAncestor(hidden);
          return visible ? { kind: 'node', id: visible, promoted: true } : null;
        }
        return null;
      }
      if (/\.md(?:#|$)/i.test(href)) {
        var hashAt = href.indexOf('#');
        var clean = hashAt >= 0 ? href.slice(0, hashAt) : href;
        var frag = hashAt >= 0 ? href.slice(hashAt + 1) : '';
        try {
          clean = decodeURIComponent(clean);
          frag = decodeURIComponent(frag);
        } catch (e) {}
        var base = dirname(docPath).replace(/\\/g, '/');
        var parts = (base + '/' + clean).replace(/\\/g, '/').split('/');
        var out = [];
        parts.forEach(function (part) {
          if (!part || part === '.') return;
          if (part === '..') out.pop();
          else out.push(part);
        });
        if (/^(note|anchor|heading):/.test(frag)) {
          return { kind: 'xref', path: out.join('/'), nodeId: frag };
        }
        return { kind: 'doc', path: out.join('/') };
      }
      return null;
    }
    function addEdge(edge) {
      if (!edge || !edge.from || !edge.to) return;
      /* 用户在图谱里手动隐藏的自动/引用边：重建时不再出现，但正文不受影响。 */
      if (edge.id && sidecar.hiddenEdges && sidecar.hiddenEdges.indexOf(edge.id) >= 0) return;
      var key = JSON.stringify([edge.from, edge.to.kind, edge.to.id || edge.to.url || edge.to.path || '']);
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key);
      edges.push(edge);
    }
    function addDocNode(path) {
      var abs = resolveWorkspacePath(path);
      if (!abs) return null;
      /* 当前文档始终是根节点，不再为它造一个外部文档节点。 */
      if (canonicalRefPath(abs).toLowerCase() === canonicalRefPath(docPath).toLowerCase()) {
        return nodeById(rootId);
      }
      /* 同一文档根只复用一个 doc 节点；具体 xref 目标另有独立身份。 */
      var existing = docNodeForPath(abs);
      if (existing) return existing;
      var id = 'doc:' + abs;
      if (isHiddenNodeId(id)) return null;
      if (nodeMap[id]) return nodeMap[id];
      var missing = false;
      if (docsCache || workspaceGraph) {
        missing = !knownDocuments.has(docIdentity(abs));
      }
      return addNode({
        id: id, type: 'doc', title: basename(abs), path: abs,
        passive: true, missing: missing, level: 2, x: 0, y: 0, links: []
      });
    }
    function addUrlNode(url) {
      var id = 'url:' + url;
      if (isHiddenNodeId(id)) return null;
      if (nodeMap[id]) return nodeMap[id];
      var label = url.replace(/^mailto:/i, '').replace(/^https?:\/\//i, '');
      return addNode({ id: id, type: 'url', title: shortText(label, 28), url: url, level: 2, x: 0, y: 0, links: [] });
    }
    /* 划词直接建立的 <a> 链接不在笔记 mark 内，也要派生为图谱边：
       源优先取链接所在/之前最近的标题节点，否则回到文档根。 */
    function nearestHeadingForLink(h) {
      if (!h || !h.id) return rootId;
      var desc = headingByDomId[h.id];
      var id = desc ? desc.id : 'heading:' + h.id;
      if (!nodeById(id)) return rootId;
      if (desc && desc.visible === false) return nearestVisibleAncestor(desc) || rootId;
      return id;
    }

    function addAutoLinks() {
      var anns = options.getAnnotations ? options.getAnnotations() : [];
      var doc = options.getDoc();
      if (!doc) return;
      var noteMarks = new Map();
      if (anns && anns.length) SF.$$('mark.annot[data-annot-id]', doc).forEach(function (mark) {
        var id = mark.getAttribute('data-annot-id');
        if (!noteMarks.has(id)) noteMarks.set(id, []);
        noteMarks.get(id).push(mark);
      });
      (anns || []).forEach(function (a) {
        if (!a || !a.type || a.type !== 'note') return;
        var marks = noteMarks.get(String(a.id)) || [];
        marks.forEach(function (mark) {
          var anchors = SF.$$('a[href]', mark);
          var parentLink = mark.closest ? mark.closest('a[href]') : null;
          if (parentLink) anchors.unshift(parentLink);
          anchors.forEach(function (link) {
            var target = resolveHref(link.getAttribute('href'));
            if (!target) return;
            var to = target;
            if (target.kind === 'xref') {
              var xn = addXrefNode(target.path, target.nodeId);
              if (!xn) return;
              to = { kind: 'node', id: xn.id };
            } else if (target.kind === 'doc') {
              var dn = addDocNode(target.path);
              if (!dn) return;
              to = { kind: 'node', id: dn.id };
            } else if (target.kind === 'url') {
              var un = addUrlNode(target.url);
              if (!un) return;
              to = { kind: 'node', id: un.id };
            }
            addEdge({ id: 'auto:' + a.id + ':' + hash(JSON.stringify(to)), from: 'note:' + a.id, to: to, auto: true, active: true, promoted: !!target.promoted });
          });
        });
      });
      /* 划词工具条直接生成的普通链接（不在笔记 mark 内）。 */
      // Document order gives the same containing/preceding heading in a single pass.
      var heading = null;
      const resolved=new Map();
      const hasNoteMarks=noteMarks.size || !!doc.querySelector('mark.annot');
      function destination(href) {
        if (resolved.has(href)) return resolved.get(href);
        const target=resolveHref(href);
        let result=null;
        if(target) {
          const node=target.kind==='xref'?addXrefNode(target.path,target.nodeId):
            target.kind==='doc'?addDocNode(target.path):target.kind==='url'?addUrlNode(target.url):null;
          if (target.kind==='node' || node) {
            const to=node?{kind:'node',id:node.id}:target;
            result={to,suffix:'|'+JSON.stringify(to),promoted:!!target.promoted};
          }
        }
        resolved.set(href,result);
        return result;
      }
      SF.$$('h1,h2,h3,h4,h5,h6,a[href]', doc).forEach(function (link) {
        if (link.tagName !== 'A' && link.localName !== 'a') { heading = link; return; }
        if (hasNoteMarks && link.closest && link.closest('mark.annot')) return;
        var dest = destination(link.getAttribute('href'));
        if (!dest) return;
        var from = nearestHeadingForLink(heading);
        if (!from) return;
        addEdge({ id:'auto-link:'+hash(from+dest.suffix),from:from,to:dest.to,auto:true,active:true,promoted:dest.promoted });
      });
    }
    function addExplicitLinks() {
      (sidecar.links || []).forEach(function (link) {
        if (!link || !link.from || !link.to) return;
        var promoted = false;
        var fromId = canonicalNodeId(link.from);
        if (!nodeById(fromId)) {
          /* 显式连接的来源也可能是 doc/xref/file/url 节点；旧数据里这些
             id 可能带相对路径，按规范身份重建。隐藏节点保持隐藏，
             只有用户新加连接时才通过 addExplicitLink() 恢复。 */
          if (fromId.indexOf('doc:') === 0) {
            var fromDoc = addDocNode(fromId.slice(4));
            if (fromDoc) fromId = fromDoc.id;
          } else if (fromId.indexOf('xref:') === 0) {
            var fromXr = parseXrefId(fromId);
            if (fromXr) {
              var fromXn = addXrefNode(fromXr.path, fromXr.nodeId);
              if (fromXn) fromId = fromXn.id;
            }
          } else if (fromId.indexOf('file:') === 0) {
            var fromFile = addFileNode(fromId.slice(5));
            if (fromFile) fromId = fromFile.id;
          } else if (fromId.indexOf('url:') === 0) {
            var fromUrl = addUrlNode(fromId.slice(4));
            if (fromUrl) fromId = fromUrl.id;
          } else if (fromId.indexOf('heading:') === 0) {
            var fromDesc = headingByDomId[fromId.slice(8)];
            if (fromDesc) { fromId = nearestVisibleAncestor(fromDesc); promoted = true; }
          }
        }
        if (!nodeById(fromId)) return;
        var to = link.to;
        if (to.kind === 'node' && to.id && String(to.id).indexOf('doc:') === 0) {
          /* 外部 doc 目标可能带 #heading/#note；先切到当前视图身份，
             否则 addDocNode 会把 "#target" 当成路径的一部分。 */
          to = { kind: 'node', id: viewNodeIdFromGlobal(to.id, docPath) };
        }
        if (to.kind === 'node' && !nodeById(to.id)) {
          if (to.id && to.id.indexOf('doc:') === 0) {
            var toDoc = addDocNode(to.id.slice(4));
            if (!toDoc) return;
            to = { kind: 'node', id: toDoc.id };
          } else if (to.id && to.id.indexOf('xref:') === 0) {
            var xr = parseXrefId(to.id);
            if (!xr) return;
            var xrn = addXrefNode(xr.path, xr.nodeId);
            if (!xrn) return;
            to = { kind: 'node', id: xrn.id };
          } else if (to.id && to.id.indexOf('file:') === 0) {
            var toFile = addFileNode(to.id.slice(5));
            if (!toFile) return;
            to = { kind: 'node', id: toFile.id };
          } else if (to.id && to.id.indexOf('url:') === 0) {
            var toUrl = addUrlNode(to.id.slice(4));
            if (!toUrl) return;
            to = { kind: 'node', id: toUrl.id };
          } else if (to.id && to.id.indexOf('heading:') === 0) {
            var toDesc = headingByDomId[to.id.slice(8)];
            if (!toDesc) return;
            to = { kind: 'node', id: nearestVisibleAncestor(toDesc) };
            promoted = true;
          } else return;
        }
        if (to.kind === 'node' && !nodeById(to.id)) return;
        if (to.kind === 'doc') {
          var dn = addDocNode(to.path);
          if (!dn) return;
          to = { kind: 'node', id: dn.id };
        } else if (to.kind === 'url') {
          var un = addUrlNode(to.url);
          if (!un) return;
          to = { kind: 'node', id: un.id };
        }
        var linkId = link.id || ('link:' + hash(JSON.stringify(link)));
        var edgeData = { id: linkId, linkId: linkId, from: fromId, to: to, auto: false, explicit: true, active: true, promoted: promoted };
        if (link.bend === 1 || link.bend === -1) edgeData.bend = link.bend;
        if (isFinite(link.curvature) && Number(link.curvature) > 0) edgeData.curvature = Number(link.curvature);
        addEdge(edgeData);
      });
    }
    function sharedLinkNode(path, nodeId, allowLocalRootFallback) {
      var rel = canonicalRefPath(path);
      if (!rel) return null;
      nodeId = String(nodeId || '');
      if (nodeId.indexOf('xref:') === 0) {
        var xr = parseXrefId(nodeId);
        if (!xr) return null;
        return sharedLinkNode(xr.path, xr.nodeId, allowLocalRootFallback);
      }
      if (nodeId.indexOf('doc:') === 0) {
        return sharedLinkNode(nodeId.slice(4), '', allowLocalRootFallback);
      }
      var currentRel = canonicalRefPath(docPath).toLowerCase();
      var local = rel.toLowerCase() === currentRel;
      if (local) {
        if (!nodeId) return rootId;
        var n = nodeById(nodeId);
        if (!n && nodeId.indexOf('heading:') === 0) {
          var desc = headingByDomId[nodeId.slice(8)];
          if (desc) {
            var visible = nearestVisibleAncestor(desc);
            if (visible && nodeById(visible)) return visible;
          }
        }
        if (n) return n.id;
        return allowLocalRootFallback ? rootId : null;
      }
      if (!nodeId) {
        var absDoc = resolveWorkspacePath(rel);
        if (!absDoc || isHiddenNodeId('doc:' + absDoc)) return null;
        var dn = addDocNode(absDoc);
        return dn ? dn.id : null;
      }
      if (nodeId.indexOf('file:') === 0) {
        var absFile = resolveWorkspacePath(nodeId.slice(5));
        if (!absFile || isHiddenNodeId('file:' + filePath(absFile))) return null;
        var fn = addFileNode(absFile);
        return fn ? fn.id : null;
      }
      if (!/^(note|anchor|heading):/.test(nodeId)) return null;
      var absXref = resolveWorkspacePath(rel);
      if (!absXref || isHiddenNodeId('xref:' + (canonicalRefPath(absXref) || filePath(rel)) + '#' + nodeId)) return null;
      var xn = addXrefNode(rel, nodeId);
      return xn ? xn.id : null;
    }
    /* 跨文档连接不仅要在来源文档出现；在每个文档里都画出同一条连接。
       来源文档已经有 addExplicitLinks 建立的显式边，这里按端点查重。 */
    function addSharedXrefEdges() {
      if (!sharedLinks.length) return;
      sharedLinks.forEach(function (link) {
        if (!link || !link.owner || !link.targetPath) return;
        var fromId = sharedLinkNode(link.owner, link.from, false);
        var toId = sharedLinkNode(link.targetPath, link.targetNodeId, true);
        if (!fromId || !toId) return;
        var duplicate = edges.some(function (e) {
          return e.from === fromId && e.to && e.to.id === toId;
        });
        if (duplicate) return;
        addEdge({
          id: 'shared:' + hash(link.key + '|' + fromId + '|' + toId),
          from: fromId, to: { kind: 'node', id: toId },
          auto: true, shared: true, active: true
        });
      });
    }
    function nearestVisibleAncestor(desc) {
      var pid = desc ? desc.parentId : rootId;
      while (pid && pid !== rootId) {
        var domId = pid.indexOf('heading:') === 0 ? pid.slice(8) : pid;
        var parent = headingByDomId[domId];
        if (!parent) return rootId;
        /* 注意：desc.visible 只表示层级开关；折叠的 H4 可能仍 visible=true 但没有
           画布节点。必须用 headingVisible() 判断实际可见性，否则静态/动态节点
           会挂到一个不存在的父节点上，变成孤立节点。 */
        if (parent.visible && headingVisible(parent)) return parent.id;
        pid = parent.parentId;
      }
      return rootId;
    }
    function assignTreeParents() {
      var root = nodeById(rootId);
      if (!root) return;
      root.parentId = null;
      root.promoted = false;
      var currentDesc = null;
      var doc = options.getDoc();
      if (doc) {
        SF.$$('h1,h2,h3,h4,h5,h6,a.sf-anchor[data-anchor-id],mark.annot-note[data-annot-id]', doc).forEach(function (el) {
          var node = null;
          if (/^H[1-6]$/.test(el.tagName)) {
            var desc = headingByDomId[el.id];
            if (!desc) return;
            currentDesc = desc;
            node = nodeById(desc.id);
            if (!node) return;
            var visibleParent = nearestVisibleAncestor(desc);
            node.parentId = visibleParent;
            node.promoted = desc.parentId !== visibleParent;
            return;
          }
          if (el.classList && el.classList.contains('sf-anchor')) {
            node = nodeById('anchor:' + (el.getAttribute('data-anchor-id') || el.id));
          } else if (el.classList && el.classList.contains('annot-note')) {
            node = nodeById('note:' + el.getAttribute('data-annot-id'));
            if (node && node.parentId) return;
          }
          if (!node) return;
          if (currentDesc) {
            if (currentDesc.visible && headingVisible(currentDesc) && nodeById(currentDesc.id)) {
              node.parentId = currentDesc.id;
              node.promoted = false;
            } else {
              node.parentId = nearestVisibleAncestor(currentDesc);
              node.promoted = true;
            }
          } else {
            node.parentId = rootId;
            node.promoted = false;
          }
        });
      }
      nodes.forEach(function (n) {
        if (n.id === rootId) return;
        if (n.type === 'file') {
          /* 文件节点始终独立，不挂到文档根节点；需要时由显式连接建立边。 */
          n.parentId = null;
          n.promoted = false;
          return;
        }
        if (n.type === 'doc' && !n.root) {
          /* 外部文档节点只通过用户主动建立的显式连接与本文档相连；
             不能自动挂到根节点/标题层级上，否则会凭空生成树边。 */
          n.parentId = null;
          n.promoted = false;
          return;
        }
        if (n.type === 'cite') {
          n.parentId = null;
          n.promoted = false;
          return;
        }
        if (!n.parentId || !nodeById(n.parentId)) n.parentId = rootId;
        if (typeof n.promoted !== 'boolean') n.promoted = false;
      });
      /* 网址节点挂在第一个指向它的节点下面。 */
      var inbound = new Map();
      edges.forEach(function (e) {
        if (e.shared || !e.to || !e.to.id || e.from === e.to.id || inbound.has(e.to.id)) return;
        inbound.set(e.to.id, e);
      });
      nodes.forEach(function (n) {
        if (n.id === rootId || n.type !== 'url') return;
        var incoming = inbound.get(n.id);
        n.parentId = incoming && nodeById(incoming.from) ? incoming.from : rootId;
        if (n.parentId === n.id) n.parentId = rootId;
        n.promoted = false;
      });
    }
    function buildChildren() {
      nodes.forEach(function (n) { n.children = []; });
      nodes.forEach(function (n) {
        if (n.id === rootId || !n.parentId) return;
        var parent = nodeById(n.parentId);
        if (parent && parent !== n) parent.children.push(n);
      });
    }
    /* 拖动父节点时，收集它当前可见的全部后代；按层展开后的子节点也一起移动。 */
    function descendantsOf(n) {
      var out = [];
      var seen = Object.create(null);
      var stack = n && n.children ? n.children.slice() : [];
      while (stack.length) {
        var child = stack.pop();
        if (!child || seen[child.id]) continue;
        seen[child.id] = true;
        out.push(child);
        if (child.children && child.children.length) {
          stack = stack.concat(child.children);
        }
      }
      return out;
    }
    function addTreeEdges() {
      buildChildren();
      edges.forEach(function (e) {
        var child = !e.tree && e.auto && e.to && nodeById(e.to.id);
        if (child && child.id !== rootId && child.parentId === e.from && nodeById(e.from)) e.treeDuplicate = true;
      });
      nodes.forEach(function (n) {
        if (n.id === rootId || !n.parentId) return;
        if (!nodeById(n.parentId)) return;
        edges.push({ id: 'tree:' + n.id, from: n.parentId, to: { kind: 'node', id: n.id }, tree: true, active: false, promoted: !!n.promoted });
      });
    }
    function assignBranches() {
      var branchPalette = paletteSpec().branch;
      var root = nodeById(rootId);
      if (!root) return;
      root.branchColor = paletteTypeColor('doc');
      root.children.forEach(function (n, i) {
        paint(n, branchPalette[i % branchPalette.length]);
      });
      function paint(n, color) {
        n.branchColor = color;
        n.children.forEach(function (k) { paint(k, color); });
      }
    }
    var citationContext = [];
    var citationSignature = '';
    var citationsPending = false;
    function citationSignatureOf(list) {
      return list.map(function (cite) {
        return cite && cite.key
          ? [cite.key, cite.id || '', cite.title || '', cite.source || ''].join('\u001f')
          : '';
      }).join('\u001e');
    }
    // Dockview keeps inactive tabs mounted and measurable. Geometry alone
    // cannot tell us whether it is safe to run the particle loop.
    function panelShown() { return options.panelVisible?.() !== false; }
    function graphVisible() {
      if (!panelShown()) return false;
      return explorer && explorer.active ? explorer.visible : canvas.clientWidth > 0 && canvas.clientHeight > 0;
    }
    /* 引用上下文未变化时不重建整张图谱；图谱面板收起时只记录上下文，
       等下次 load()/显示时再重建，避免打开参考文献侧栏时白做一次全图布局与重绘。 */
    function setCitations(list,defer) {
      var next = Array.isArray(list) ? list.slice() : [];
      var signature = citationSignatureOf(next);
      citationContext = next;
      if (signature === citationSignature) return;
      citationSignature = signature;
      citationsPending = true;
      if (defer || !nodes.length || !graphVisible()) return;
      build();
      resize();
    }
    function addCitationNodes() {
      if (!citationContext.length) return;
      var root = nodeById(rootId);
      if (!root) return;
      var seen = Object.create(null);
      citationContext.forEach(function (cite) {
        if (!cite || !cite.key) return;
        var key = String(cite.key);
        var lower = key.toLowerCase();
        if (seen[lower]) return;
        seen[lower] = true;
        var id = 'ref:' + (cite.id || key);
        if (isHiddenNodeId(id)) return;
        var node = nodeMap[id] || addNode({
          id: id, type: 'cite', title: '[@' + key + '] ' + (cite.title || ''),
          passive: true, level: 2, x: 0, y: 0, links: [], citationKey: key
        });
        if (!node) return;
        node.parentId = null;
        var from = cite.source && nodeById(cite.source) ? cite.source : root.id;
        node.citationSource = from;
        addEdge({
          id: 'citation:' + id,
          from: from,
          to: { kind: 'node', id: id },
          auto: true,
          citation: true,
          active: true
        });
      });
    }

    // The first rendered child is a weak ownership key. Evicting a tab DOM also
    // releases its graph. Only reuse complete, unedited views with identical inputs.
    let projections=new WeakMap();
    function build(reuse) {
      stopFreeSettle(false);
      stopInitialSettle(false);
      stopField(false);
      pixiSpatial=null;pixiSpatialDirty=true;pixiSpatialSuspended=false;
      visibleGraphNodes=[];visibleEdges=[];hover=null;hoverEdge=null;pixiOverlaySig='';
      const material=options.getDoc()?.firstElementChild;
      const input=options.getGraphInput?.();
      const cacheable=explorer?.active && material && input!=null;
      const key=cacheable?JSON.stringify([options.getCurrentPath(),headingLevels,expanded,collapsedHeadings,
        showStatic,showDynamic,citationSignature,options.getAnnotations?.()]):'';
      const saved=cacheable && reuse && projections.get(material);
      if (saved && saved.key===key && saved.input===input) {
        ({nodes,nodeMap,edges,edgeKeys,documentNodes,knownDocuments,rootId,headingByDomId,outAdj,inAdj}=saved);
        focusKey='';
        refreshAuthor(docPath,options.getDocMeta?.());
        finishBuild(saved.index);
        return;
      }
      nodes = []; nodeMap = Object.create(null); edges = [];
      edgeKeys=new Set();
      documentNodes=new Map();
      knownDocuments=new Set();
      (docsCache || []).forEach(function (d) { knownDocuments.add(docIdentity(d.path)); });
      if (workspaceGraph && workspaceGraph.docs) Object.keys(workspaceGraph.docs).forEach(function (key) {
        knownDocuments.add(docIdentity(key));
      });
      focusKey = '';
      docPath = options.getCurrentPath() || '';
      buildContentNodes();
      addAutoLinks();
      addExplicitLinks();
      addCitationNodes();
      assignTreeParents();
      addTreeEdges();
      assignBranches();
      nodes.forEach(function (n) {
        if (n.id !== rootId) n.level = n.level || 1;
        n.links = [];
      });
      outAdj = Object.create(null);
      inAdj = Object.create(null);
      edges.forEach(function (e) {
        var a = nodeById(e.from), b = nodeById(e.to && e.to.id);
        if (a) a.links.push(e);
        if (b && b !== a) b.links.push(e);
        if (a) (outAdj[e.from] = outAdj[e.from] || []).push(e);
        if (b) (inAdj[e.to.id] = inAdj[e.to.id] || []).push(e);
      });
      finishBuild();
      if(cacheable && nodes.length>=128) projections.set(material,{
        key,input,nodes,nodeMap,edges,edgeKeys,documentNodes,knownDocuments,rootId,headingByDomId,outAdj,inAdj,
        index:explorer.inspect().network
      });
    }
    const routeToggle=document.getElementById('kb-bundle');
    let combineRoutes=true, allRoutes=[];
    try { combineRoutes=localStorage.getItem('sf-graph-bundle')!=='0'; } catch {}
    if (routeToggle) {
      routeToggle.checked=combineRoutes;
      routeToggle.addEventListener('change',()=>{
        combineRoutes=routeToggle.checked;
        try {localStorage.setItem('sf-graph-bundle',combineRoutes?'1':'0');} catch {}
        scheduleDraw();
      });
    }
    function groupRoutes() {
      allRoutes=[];
      const groups=new Map();
      for (const e of edges) {
        e._route=null;
        if(!e.auto || e.tree || e.treeDuplicate || e.explicit || e.shared || e.citation) continue;
        const a=nodeById(e.from),b=nodeById(e.to?.id);
        if (!a?.parentId || a.type!=='heading' || !b || b.type!=='doc' || b.root || b.xref) continue;
        const owner=nodeById(a.parentId);
        if(!owner) continue;
        const id=JSON.stringify([a.parentId,a.headingLevel,b.id]);
        if(!groups.has(id)) groups.set(id,{owner,end:b,links:[]});
        groups.get(id).links.push(e);
      }
      for(const route of groups.values()) {
        if(route.links.length<8) continue;
        route.stem={...route.links[0],_bow:0,_lane:0,_trunk:true};
        route.joint={x:0,y:0,w:0,h:0};
        route.shift=((allRoutes.length%4)-1.5)*12;
        allRoutes.push(route);
        for(const edge of route.links) edge._route=route;
      }
    }
    function prepareLanes() {
      groupRoutes();
      /* 同一对节点之间的多条边分配车道，避免两条边完全重合。 */
      var lanes = Object.create(null);
      edges.forEach(function (e) {
        if (!e.to || !e.to.id) return;
        var key = [e.from, e.to.id].sort().join('|');
        (lanes[key] = lanes[key] || []).push(e);
      });
      Object.keys(lanes).forEach(function (key) {
        var list = lanes[key];
        list.forEach(function (e, i) { e._lane = i - (list.length - 1) / 2; });
      });
      /* 给非树边一个稳定的弯曲偏移，避免不同端点、同一端口的边局部重合。 */
      edges.forEach(function (e) {
        if (e.tree) return;
        var edgeHash = parseInt(hash(String(e.id || '')), 36);
        e._bow = ((edgeHash % 9) - 4) * 5;
      });
    }
    function finishBuild(cached) {
      citationsPending = false;
      if (badgeEl) badgeEl.textContent = String(nodes.length);
      if (statusEl) {
        var explicit = edges.filter(function (e) { return !e.auto && !e.tree && !e.contain; }).length;
        statusEl.textContent = nodes.length + ' 节点 · ' + edges.length + ' 关系';
        statusEl.title = statusEl.textContent + ' · 手动连接 ' + explicit + ' · 根节点 ' +
          (nodeById(rootId) ? nodeById(rootId).title : '—');
      }
      purgeViews(false);
      detailedReady=false;
      allRoutes=[];
      if (explorer) {
        explorer.attach(nodes,edges,docPath,cached);
        if (explorer.active) return;
      }
      prepareDetails();
    }
    var detailedReady=false;
    function prepareDetails() {
      if (detailedReady || !nodes.length) return;
      detailedReady=true;
      prepareLanes();
      layout();
      fieldRebuild();
      startField();
    }

    /* ---------- layout / draw ---------- */

    function nodeIcon(n) {
      if (n.missing) return '⚠ ';
      var type = displayNodeType(n);
      if (type === 'file') {
        var ext = (String(n.path || '').split('.').pop() || '').toLowerCase();
        if (ext === 'md' || ext === 'markdown') return 'M ';
        if (ext === 'pdf') return 'P ';
        if (/^(png|jpe?g|gif|svg|webp|bmp)$/.test(ext)) return '▧ ';
        if (/^(csv|xlsx?|ods)$/.test(ext)) return '▦ ';
        if (/^(json|ya?ml|toml|ini)$/.test(ext)) return '{} ';
        if (/^(c|h|cpp|hpp|rs|js|ts|py|java|go|cs|sh|ps1)$/.test(ext)) return '</> ';
        return '▤ ';
      }
      if (type === 'cite') return '❝ ';
      return type === 'note' ? '✎ ' : (type === 'anchor' ? '⚓ ' :
        (type === 'heading' ? ('H' + (n.headingLevel || 1) + ' ') : (type === 'url' ? '↗ ' : '')));
    }
    function nodeStyle(n) {
      var type = displayNodeType(n);
      if (type === 'doc') {
        /* 其他文档节点与本文档根节点保持同一形状/尺寸，只通过填充色区分类别。 */
        return { font: 14, weight: 700, h: 48, radius: 9, border: 0, bar: 0 };
      }
      if (type === 'heading') {
        var level = Math.max(1, Math.min(6, n.headingLevel || 1));
        var fonts = [0, 13.5, 12.5, 11.8, 11.2, 10.8, 10.4];
        var weights = [0, 700, 600, 600, 500, 500, 500];
        var heights = [0, 40, 38, 36, 34, 33, 32];
        /* 层级用左侧竖条表达：H1 最粗、H6 最细；H6 不再画外框。 */
        var bars = [0, 6, 5, 4, 3, 2, 1.5];
        var borders = [0, 2, 1.7, 1.4, 1.1, 0.9, 0];
        return {
          font: fonts[level], weight: weights[level], h: heights[level],
          radius: level <= 2 ? 8 : 6,
          border: borders[level],
          bar: bars[level],
          level: level
        };
      }
      if (n.type === 'cite') {
        return { font: 11, weight: 600, h: 34, radius: 8, border: 1.2, bar: 3, cite: true };
      }
      return { font: 11, weight: 600, h: 34, radius: 7, border: 1, bar: 3 };
    }
    function measureNode(n) {
      n.style = nodeStyle(n);
      n.style.shape = nodeShapeOf(n);
      n.icon = nodeIcon(n);
      n.label = String(n.title || '').replace(/\s+/g, ' ');
      var shape = n.style.shape;
      if (shape !== 'rect') {
        /* 菱形/圆形/三角形只显示类型图标，固定外框尺寸，避免被文字宽度拉成横条。 */
        if (shape === 'diamond') { n.w = 44; n.h = 44; }
        else if (shape === 'circle') { n.w = 40; n.h = 40; }
        else { n.w = 50; n.h = 46; }
        return;
      }
      ctx.save();
      ctx.font = n.style.weight + ' ' + n.style.font + 'px "Segoe UI","Microsoft YaHei",sans-serif';
      var labelWidth = ctx.measureText(n.icon + n.label).width + 30;
      n.w = Math.max(74, labelWidth);
      n.h = n.style.h;
      ctx.restore();
    }
    function layoutFileNodes() {
      var detached = nodes.filter(isDetachedNode);
      if (!detached.length) return;
      var gap = 18;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      nodes.forEach(function (n) {
        if (isDetachedNode(n)) return;
        minX = Math.min(minX, n.x - n.w / 2);
        maxX = Math.max(maxX, n.x + n.w / 2);
        minY = Math.min(minY, n.y - n.h / 2);
        maxY = Math.max(maxY, n.y + n.h / 2);
      });
      if (!isFinite(minX) || !isFinite(maxX)) return;
      var maxW = 0, maxH = 0;
      detached.forEach(function (n) {
        maxW = Math.max(maxW, n.w);
        maxH = Math.max(maxH, n.h);
      });
      if (fileLayout === 'left' || fileLayout === 'right') {
        if(detached.length>=96) {
          const ncols=Math.max(1,Math.ceil(Math.sqrt(detached.length*(maxH+gap)*1.25/(maxW+gap))));
          const rows=Math.ceil(detached.length/ncols);
          for(let i=0;i<detached.length;i++) {
            const n=detached[i],dx=42+maxW*.5+Math.floor(i/rows)*(maxW+gap);
            n.x=fileLayout==='left'?minX-dx:maxX+dx;
            n.y=(i%rows-(rows-1)*.5)*(maxH+gap);
          }
          return;
        }
        var totalH = 0;
        detached.forEach(function (n) { totalH += n.h; });
        totalH += gap * (detached.length - 1);
        var cursorY = -totalH / 2;
        detached.forEach(function (n) {
          if (fileLayout === 'left') n.x = minX - 42 - n.w / 2;
          else n.x = maxX + 42 + n.w / 2;
          n.y = cursorY + n.h / 2;
          cursorY += n.h + gap;
        });
        return;
      }
      if (fileLayout === 'bottom') {
        var cols = Math.max(1, Math.ceil(Math.sqrt(detached.length*(maxH+24)*1.6/(maxW+34))));
        var cellW = maxW + 34, cellH = maxH + 24;
        var gridW = cols * cellW - 34;
        var startX = -gridW / 2 + cellW / 2;
        var startY = maxY + 46 + cellH / 2;
        detached.forEach(function (n, i) {
          var col = i % cols, row = Math.floor(i / cols);
          n.x = startX + col * cellW;
          n.y = startY + row * cellH;
        });
        return;
      }
      /* orbit：以根节点为中心环绕，半径避开树布局范围。 */
      var extent = Math.max(
        Math.abs(minX), Math.abs(maxX), Math.abs(minY), Math.abs(maxY),
        Math.max(maxW, maxH) / 2
      );
      var radius = Math.max(190, extent + Math.max(maxW, maxH) / 2 + 56);
      detached.forEach(function (n, i) {
        var angle = -Math.PI / 2 + (i * Math.PI * 2) / detached.length;
        n.x = Math.cos(angle) * radius;
        n.y = Math.sin(angle) * radius;
      });
    }
    function applyNodePositions() {
      var positions = sidecar && sidecar.positions;
      if (!positions) return;
      nodes.forEach(function (n) {
        var p = positions[n.id];
        if (p && isFinite(p.x) && isFinite(p.y)) {
          n.x = Number(p.x);
          n.y = Number(p.y);
        }
      });
    }
    function layoutTargetNodes() {
      var groups = Object.create(null);
      nodes.forEach(function (n) {
        if (!n.target || !n.attachTo || !nodeById(n.attachTo)) return;
        if (!groups[n.attachTo]) groups[n.attachTo] = [];
        groups[n.attachTo].push(n);
      });
      Object.keys(groups).forEach(function (hubId) {
        var hub = nodeById(hubId);
        if (!hub) return;
        var list = groups[hubId].sort(function (a, b) {
          return String(a.title || '').localeCompare(String(b.title || ''));
        });
        var gap = 16;
        var totalH = 0;
        list.forEach(function (n) { totalH += n.h; });
        totalH += gap * (list.length - 1);
        /* 外部文档 hub 通常在正文左侧；目标节点放在 hub 的外侧，
           并保留结构边 hub → target。 */
        var outward = hub.x <= 0 ? -1 : 1;
        var x = hub.x + outward * (hub.w / 2 + 54 + Math.max.apply(null, list.map(function (n) { return n.w / 2; })));
        var cursorY = hub.y - totalH / 2;
        list.forEach(function (n) {
          n.x = x;
          n.y = cursorY + n.h / 2;
          cursorY += n.h + gap;
        });
      });
    }
    function layoutCitationNodes() {
      var groups = Object.create(null);
      nodes.forEach(function (n) {
        if (n.type !== 'cite') return;
        var src = n.citationSource && nodeById(n.citationSource) ? n.citationSource : rootId;
        (groups[src] = groups[src] || []).push(n);
      });
      Object.keys(groups).forEach(function (srcId) {
        var src = nodeById(srcId);
        if (!src) return;
        var list = groups[srcId].sort(function (a, b) {
          return String(a.title || '').localeCompare(String(b.title || ''));
        });
        var x = src.x + src.w / 2 + 80;
        var total = 0;
        list.forEach(function (n) { total += n.h + 14; });
        var y = src.y - total / 2 + 8;
        list.forEach(function (n) {
          n.x = x;
          n.y = y + n.h / 2;
          y += n.h + 14;
        });
      });
    }

    function layout() {
      width = wrap.clientWidth || canvas.clientWidth || 300;
      height = wrap.clientHeight || canvas.clientHeight || 300;
      var root = nodeById(rootId);
      if (!root) return;
      nodes.forEach(measureNode);
      buildChildren();
      var rowGap = 46;
      var maxW = [];
      function collectDepth(n, depth) {
        n.depth = depth;
        maxW[depth] = Math.max(maxW[depth] || 0, n.w);
        n.children.forEach(function (k) { collectDepth(k, depth + 1); });
      }
      collectDepth(root, 0);
      var xByDepth = [0];
      for (var d = 1; d < maxW.length; d++) {
        xByDepth[d] = xByDepth[d - 1] + (maxW[d - 1] || 100) / 2 + 64 + (maxW[d] || 100) / 2;
      }
      function leafCount(n) {
        if (!n.children || !n.children.length) return 1;
        var sum = 0;
        n.children.forEach(function (k) { sum += leafCount(k); });
        return sum || 1;
      }
      var totalLeaves = 0;
      root.children.forEach(function (k) { totalLeaves += leafCount(k); });
      var cursor = -Math.max(1, totalLeaves) * rowGap / 2;
      function place(n) {
        n.x = xByDepth[Math.min(n.depth, xByDepth.length - 1)] || 0;
        if (!n.children || !n.children.length) {
          n.y = cursor;
          cursor += rowGap;
          return;
        }
        var start = cursor;
        n.children.forEach(place);
        n.y = (start + cursor - rowGap) / 2;
      }
      root.x = 0;
      root.y = 0;
      root.children.forEach(place);
      const stretched=totalLeaves*rowGap>3*(xByDepth.at(-1)+maxW.at(-1));
      if(stretched && !Object.keys(sidecar.positions||{}).length) SF.graphIndex?.tileTree(root,totalLeaves);
      layoutFileNodes();
      layoutTargetNodes();
      layoutCitationNodes();
      /* 记录树形布局的基准位置。手动拖动/初始松弛会覆盖 n.x/n.y，
         但重置布局应回到这里，而不是回到被保存的拖动位置。 */
      nodes.forEach(function (n) {
        n._layoutX = n.x;
        n._layoutY = n.y;
      });
      applyNodePositions();
      fit(true);
    }
    function fit(silent) {
      if (explorer && explorer.active) { if(!silent) explorer.fit(); return; }
      width = wrap.clientWidth || canvas.clientWidth || 300;
      height = wrap.clientHeight || canvas.clientHeight || 300;
      if (!nodes.length) return;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      nodes.forEach(function (n) {
        minX = Math.min(minX, n.x - n.w / 2);
        maxX = Math.max(maxX, n.x + n.w / 2);
        minY = Math.min(minY, n.y - n.h / 2);
        maxY = Math.max(maxY, n.y + n.h / 2);
      });
      var pad = Math.max(8,Math.min(58,width*.065,height*.065));
      var bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      var scale = Math.min((width - pad * 2) / bw, (height - pad * 2) / bh, 1.15) * 0.95;
      scale = Math.max(0.06, Math.min(1.6, scale));
      view.scale = scale;
      view.x = width / 2 - ((minX + maxX) / 2) * scale;
      view.y = height / 2 - ((minY + maxY) / 2) * scale;
      if(!silent) draw();
    }
    function stopInitialSettle(save) {
      if (initialSettleRaf) cancelAnimationFrame(initialSettleRaf);
      initialSettleRaf = 0;
      if (!initialSettleActive) return;
      initialSettleActive = false;
      nodes.forEach(function (n) {
        n._settleVX = 0;
        n._settleVY = 0;
      });
      if (save) {
        nodes.forEach(rememberNodePosition);
        saveSidecar();
      }
    }
    function applyInitialElasticity() {
      if (!elasticEnabled) return;
      var rest = Math.max(40, Number(elasticRest) || 180);
      for (var i = 0; i < edges.length; i++) {
        var e = edges[i];
        if (!e || !e.active || e.treeDuplicate) continue;
        var a = nodeById(e.from);
        var b = e.to ? nodeById(e.to.id) : null;
        if (!a || !b || a === b) continue;
        var dx = b.x - a.x, dy = b.y - a.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d <= rest * 1.02 || d < 0.001) continue;
        var step = Math.min(3.2, (d - rest) * elasticStrength * 0.11);
        if (step < 0.05) continue;
        var ux = dx / d, uy = dy / d;
        a.x += ux * step;
        a.y += uy * step;
        b.x -= ux * step;
        b.y -= uy * step;
      }
    }
    function initialSettleStep() {
      initialSettleRaf = 0;
      if (!initialSettleActive) return;
      if (dragBusyNow()) { initialSettleRaf = requestAnimationFrame(initialSettleStep); return; }
      initialSettleTick++;
      var radius = Math.max(60, Math.min(repelRadius, 180));
      var maxSpeed = 0;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var fx = (n._settleX - n.x) * 0.018;
        var fy = (n._settleY - n.y) * 0.018;
        if (repelEnabled && repelStrength > 0) {
          for (var j = 0; j < nodes.length; j++) {
            var other = nodes[j];
            if (!other || other === n) continue;
            var dx = other.x - n.x, dy = other.y - n.y;
            var d = Math.sqrt(dx * dx + dy * dy);
            if (d < 0.001) {
              var angle = (i * 2.399963) % (Math.PI * 2);
              dx = Math.cos(angle) * 0.1;
              dy = Math.sin(angle) * 0.1;
              d = 0.1;
            }
            /* 初始松弛也要按边界间隙判定：宽标签左右紧贴时，
               两个节点的中心距可能已经超过 radius，但视觉边缘仍然重叠。 */
            var half = (Math.max(Number(n.w) || 0, Number(n.h) || 0) +
                        Math.max(Number(other.w) || 0, Number(other.h) || 0)) / 2;
            var gap = Math.max(0, d - half);
            if (gap > radius) continue;
            var ratio = radius / Math.max(gap, 8);
            var step = Math.min(8, repelStrength * ratio * ratio * 1.15);
            fx -= (dx / d) * step;
            fy -= (dy / d) * step;
          }
        }
        var forceMag = Math.sqrt(fx * fx + fy * fy);
        if (forceMag > 24) {
          fx *= 24 / forceMag;
          fy *= 24 / forceMag;
        }
        /* 初次松弛不使用速度积分，避免子节点在“斥力—弹性—碰撞”之间来回震荡。 */
        var settleDX = fx * 0.55;
        var settleDY = fy * 0.55;
        var settleMove = Math.abs(settleDX) + Math.abs(settleDY);
        if (settleMove > 4) {
          settleDX *= 4 / settleMove;
          settleDY *= 4 / settleMove;
          settleMove = 4;
        }
        n.x += settleDX;
        n.y += settleDY;
        n._settleVX = settleDX;
        n._settleVY = settleDY;
        var speed = settleMove;
        if (speed > maxSpeed) maxSpeed = speed;
        if (pixiSpatial && !pixiSpatialSuspended) pixiSpatialReindexNode(n);
      }
      applyInitialElasticity();
      for (var si = 0; si < nodes.length; si++) {
        var sn = nodes[si];
        var sv = Math.abs(Number(sn._settleVX) || 0) + Math.abs(Number(sn._settleVY) || 0);
        if (sv > maxSpeed) maxSpeed = sv;
      }
      if (nodes.length <= 500) resolveNodeOverlaps(nodes, null);
      scheduleDraw();
      if (maxSpeed > 0.05 && initialSettleTick < 300) {
        initialSettleRaf = requestAnimationFrame(initialSettleStep);
        return;
      }
      stopInitialSettle(true);
      if (initialSettleView) {
        view.x = initialSettleView.x;
        view.y = initialSettleView.y;
        view.scale = initialSettleView.scale;
        initialSettleView = null;
      }
      draw();
    }
    function startInitialSettle(force) {
      stopInitialSettle(false);
      stopFreeSettle(false);
      if (fieldActive()) return;
      if (motionMode !== 'field' && !force) return;
      if (!interactionEnabled && !force) return;
      if (nodes.length < 2 || nodes.length > 2000) return;
      if (!repelEnabled && !elasticEnabled) return;
      if (!pixiSpatial || pixiSpatialDirty) {
        try { pixiSpatialBuild(); } catch (err) { /* Canvas 回退不需要索引 */ }
      }
      initialSettleActive = true;
      initialSettleTick = 0;
      initialSettleView = { x: view.x, y: view.y, scale: view.scale };
      nodes.forEach(function (n) {
        n._settleX = n.x;
        n._settleY = n.y;
        n._settleVX = 0;
        n._settleVY = 0;
      });
      initialSettleRaf = requestAnimationFrame(initialSettleStep);
    }
    function resetLayoutAndSettle() {
      stopDragForceLoop();
      stopForceMotion(true);
      stopInitialSettle(false);
      stopFreeSettle(false);
      if (!nodes.length) {
        toast('当前没有可重置的节点');
        return;
      }
      nodes.forEach(function (n) {
        if (isFinite(Number(n._layoutX))) n.x = Number(n._layoutX);
        if (isFinite(Number(n._layoutY))) n.y = Number(n._layoutY);
        n._fvx = 0;
        n._fvy = 0;
        n._settleVX = 0;
        n._settleVY = 0;
        forgetNodePosition(n.id);
      });
      pixiSpatialDirty = true;
      fit();
      /* 粒子力场模式下重置后直接开始相互作用；静止模式只做一次静态落位。 */
      if (fieldActive()) {
        fieldRebuild();
        startField();
      }
    }
    function starBurstChildren(id, mode) {
      var root = nodeById(id);
      if (!root) return;
      buildChildren();
      if (!root.children || !root.children.length) {
        toast('该节点没有子节点');
        return;
      }
      var descendants = descendantsOf(root);
      if (!descendants.length) {
        toast('该节点没有子节点');
        return;
      }
      stopDragForceLoop();
      stopForceMotion(false);
      stopInitialSettle(false);
      stopFreeSettle(false);
      stopField(false);

      function subtreeLeaves(n) {
        if (!n.children || !n.children.length) return 1;
        var sum = 0;
        n.children.forEach(function (k) { sum += subtreeLeaves(k); });
        return Math.max(1, sum);
      }
      function placeChildren(parent, px, py, startAngle, span, depth) {
        var kids = parent.children || [];
        if (!kids.length) return;
        var total = 0;
        kids.forEach(function (k) { total += subtreeLeaves(k); });
        total = Math.max(1, total);
        var need = 0;
        var totalLeaves = 0;
        kids.forEach(function (k) {
          need += (Number(k.w) || 80) + 54;
          totalLeaves += subtreeLeaves(k);
        });
        totalLeaves = Math.max(1, totalLeaves);
        var ring = Math.max(132, need / (Math.PI * 2), ((Number(parent.w) || 80) + 120) / 2 + 70);
        /* 每个子节点分到的角度按子树叶子数分配；这里再按“该子节点
           自己的宽度 / 分到的角度”反推最小半径，避免宽标签被挤到
           相邻分支上。不再用 620 硬上限，否则子节点多时必然重叠。 */
        kids.forEach(function (k) {
          var share = (Math.PI * 2) * subtreeLeaves(k) / totalLeaves;
          if (share > 0.0001) {
            ring = Math.max(ring, ((Number(k.w) || 80) + 54) / share);
          }
        });
        var cursor = startAngle;
        kids.forEach(function (child) {
          var share = span * subtreeLeaves(child) / total;
          var angle = cursor + share / 2;
          child.x = px + Math.cos(angle) * ring;
          child.y = py + Math.sin(angle) * ring;
          child._fvx = 0;
          child._fvy = 0;
          child._settleVX = 0;
          child._settleVY = 0;
          rememberNodePosition(child);
          if (depth < 64) {
            /* 只让后代继续向外展开，避免递归回到中心。 */
            placeChildren(child, child.x, child.y, angle - share * 0.46, share * 0.92, depth + 1);
          }
          cursor += share;
        });
      }
      function subtreeExtent(n, down) {
        var own = down ? (Number(n.w) || 74) : (Number(n.h) || 30);
        var kids = n.children || [];
        if (!kids.length) return own + 30;
        var sum = 0;
        kids.forEach(function (k) { sum += subtreeExtent(k, down); });
        return Math.max(own + 30, sum);
      }
      function placeTree(parent, down, depth) {
        var kids = parent.children || [];
        if (!kids.length || depth > 64) return;
        var total = 0;
        kids.forEach(function (k) { total += subtreeExtent(k, down); });
        var cursor = (down ? parent.x : parent.y) - total / 2;
        kids.forEach(function (k) {
          var extent = subtreeExtent(k, down);
          var mid = cursor + extent / 2;
          if (down) {
            k.x = mid;
            k.y = parent.y + (Number(parent.h) || 30) / 2 + (Number(k.h) || 30) / 2 + 88;
          } else {
            k.x = parent.x + (Number(parent.w) || 74) / 2 + (Number(k.w) || 74) / 2 + 96;
            k.y = mid;
          }
          k._fvx = 0;
          k._fvy = 0;
          k._settleVX = 0;
          k._settleVY = 0;
          rememberNodePosition(k);
          placeTree(k, down, depth + 1);
          cursor += extent;
        });
      }
      function placeGrid(gridRoot, list) {
        var items = list.slice().sort(function (a, b) {
          var da = Number(a.depth) || 0, db = Number(b.depth) || 0;
          if (da !== db) return da - db;
          return String(a.id).localeCompare(String(b.id));
        });
        var maxW = 74, maxH = 30;
        items.forEach(function (n) {
          maxW = Math.max(maxW, Number(n.w) || 74);
          maxH = Math.max(maxH, Number(n.h) || 30);
        });
        /* 棋盘展开：按正方形方阵排列，行列间距取同一格边长。 */
        var cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
        var cell = Math.max(maxW, maxH) + 46;
        var x0 = gridRoot.x - (cols - 1) * cell / 2;
        var y0 = gridRoot.y + (Number(gridRoot.h) || 30) / 2 + 120;
        items.forEach(function (n, i) {
          n.x = x0 + (i % cols) * cell;
          n.y = y0 + Math.floor(i / cols) * cell;
          n._fvx = 0;
          n._fvy = 0;
          n._settleVX = 0;
          n._settleVY = 0;
          rememberNodePosition(n);
        });
      }
      function placeSpiral(spiralRoot, list) {
        var maxDim = 74;
        list.forEach(function (n) { maxDim = Math.max(maxDim, Number(n.w) || 74, Number(n.h) || 30); });
        var spacing = maxDim * 0.92 + 26;
        list.forEach(function (n, i) {
          var radius = spacing * Math.sqrt(i + 1);
          var angle = i * 2.399963229728653 - Math.PI / 2;
          n.x = spiralRoot.x + Math.cos(angle) * radius;
          n.y = spiralRoot.y + Math.sin(angle) * radius;
          n._fvx = 0;
          n._fvy = 0;
          n._settleVX = 0;
          n._settleVY = 0;
          rememberNodePosition(n);
        });
      }
      var burstMode = String(mode || 'star');
      if (burstMode === 'tree' || burstMode === 'treeDown') {
        placeTree(root, burstMode === 'treeDown', 1);
      } else if (burstMode === 'grid') {
        placeGrid(root, descendants);
      } else if (burstMode === 'spiral') {
        placeSpiral(root, descendants);
      } else {
        burstMode = 'star';
        placeChildren(root, root.x, root.y, -Math.PI / 2, Math.PI * 2, 1);
      }
      /* 星形布局是直接改坐标，可能仍有分支边缘重叠；先重建索引，
         再做两轮碰撞分离，确保“展开即不重叠”。 */
      pixiSpatialDirty = true;
      try { pixiSpatialBuild(); } catch (err) { /* Canvas 回退不需要索引 */ }
      resolveNodeOverlaps(nodes, null);
      resolveNodeOverlaps(nodes, null);
      pixiSpatialDirty = true;
      nodes.forEach(rememberNodePosition);
      fit();
      scheduleDraw();
      saveSidecar();
      var burstLabels = { star: '星形', tree: '向右树形', treeDown: '向下树形', grid: '棋盘', spiral: '螺旋' };
      toast('已按' + (burstLabels[burstMode] || '星形') + '展开 ' + descendants.length + ' 个后代节点');
      /* 粒子力场接管后所有节点继续自由作用；静止模式到此为止，
         只保留静态落位和重新取景。 */
      if (fieldActive()) {
        fieldRebaseAnchors();
        startField();
      }
    }

    function freeSettleBuckets(cell) {
      /* 每帧临时建一张均匀网格：斥力只检查相邻 3×3 格，
         节点较多时避免每帧做全量两两比较。 */
      var map = Object.create(null);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n) continue;
        var key = Math.floor((Number(n.x) || 0) / cell) + ':' + Math.floor((Number(n.y) || 0) / cell);
        var bucket = map[key];
        if (!bucket) bucket = map[key] = [];
        bucket.push(n);
      }
      return map;
    }

    function freeSettleRepulsion() {
      var radius = Math.max(60, Math.min(Number(repelRadius) || 160, 400));
      if (!(radius > 1) || !(repelStrength > 0)) return;
      var maxHalf = 0;
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (!node) continue;
        var half = Math.max(Number(node.w) || 0, Number(node.h) || 0) / 2;
        if (half > maxHalf) maxHalf = half;
      }
      /* 格子边长覆盖“斥力半径 + 两个最大节点半宽”，
         这样任意一对可能互相排斥的节点一定落在 3×3 邻域内。 */
      var cell = radius + maxHalf * 2 + NODE_COLLISION_GAP;
      var buckets = freeSettleBuckets(cell);
      for (var a = 0; a < nodes.length; a++) {
        var first = nodes[a];
        if (!first) continue;
        var cx = Math.floor((Number(first.x) || 0) / cell);
        var cy = Math.floor((Number(first.y) || 0) / cell);
        for (var ox = -1; ox <= 1; ox++) {
          for (var oy = -1; oy <= 1; oy++) {
            var bucket = buckets[(cx + ox) + ':' + (cy + oy)];
            if (!bucket) continue;
            for (var bi = 0; bi < bucket.length; bi++) {
              var second = bucket[bi];
              if (!second || second === first) continue;
              /* 无序对只处理一次：两端各承受一半斥力，动量对称。 */
              if (first.id >= second.id) continue;
              var dx = second.x - first.x, dy = second.y - first.y;
              var d = Math.sqrt(dx * dx + dy * dy);
              var bounds = (Math.max(Number(first.w) || 0, Number(first.h) || 0) +
                            Math.max(Number(second.w) || 0, Number(second.h) || 0)) / 2;
              var gap = Math.max(0, d - bounds);
              if (gap > radius) continue;
              var ux, uy;
              if (d < 0.001) {
                /* 中心完全重合时也要有确定方向，避免除零和随机抖动。 */
                var angle = ((first.id + '|' + second.id).length % 24) / 24 * Math.PI * 2;
                ux = Math.cos(angle);
                uy = Math.sin(angle);
              } else {
                ux = dx / d;
                uy = dy / d;
              }
              var ratio = radius / Math.max(gap, 8);
              var step = Math.min(REPEL_STEP_LIMIT, repelStrength * ratio * ratio * 1.6);
              if (step < 0.2) continue;
              var share = step * 0.5;
              addNodeForce(first, -ux * share, -uy * share);
              addNodeForce(second, ux * share, uy * share);
            }
          }
        }
      }
    }

    function freeSettleSprings() {
      var rest = Math.max(40, Math.min(600, Number(elasticRest) || 180));
      var minEdge = Math.max(40, Math.min(110, rest * 0.38));
      var maxEdge = rest * 1.45;
      var seen = Object.create(null);
      for (var i = 0; i < edges.length; i++) {
        var e = edges[i];
        if (!e) continue;
        var a = nodeById(e.from);
        var b = e.to && e.to.id ? nodeById(e.to.id) : null;
        if (!a || !b || a === b) continue;
        /* 同一对节点可能既有层级边又有自动边，只保留一份弹力。 */
        var key = a.id < b.id ? a.id + '\u0000' + b.id : b.id + '\u0000' + a.id;
        if (seen[key]) continue;
        seen[key] = true;
        var dx = b.x - a.x, dy = b.y - a.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        var ux = d > 0.001 ? dx / d : 1;
        var uy = d > 0.001 ? dy / d : 0;
        var pull = 0;
        if (d < minEdge) {
          /* 短边被压扁时用二次势垒把两端推开。 */
          var penetration = (minEdge - d) / minEdge;
          pull = -Math.min(10, 16 * penetration * penetration);
        } else if (d > maxEdge) {
          /* 长边像弹簧一样拉回；上限避免“一步跨屏”。 */
          pull = Math.min(24, (d - maxEdge) * Math.max(0.05, elasticStrength) * 0.34);
        }
        if (Math.abs(pull) < 0.08) continue;
        var share = pull * 0.5;
        addNodeForce(a, ux * share, uy * share);
        addNodeForce(b, -ux * share, -uy * share);
      }
    }

    function finishFreeSettle() {
      freeSettleState = null;
      nodes.forEach(function (n) {
        if (!n) return;
        n._fvx = 0;
        n._fvy = 0;
        n._fsx = 0;
        n._fsy = 0;
        n._spx = 0;
        n._spy = 0;
        rememberNodePosition(n);
      });
      /* 松弛把图撑开后重新取景，避免节点停在视口外。 */
      fit();
      scheduleDraw();
      saveSidecar();
      if (pixiSpatialSuspended) pixiSpatialDirty = true;
    }

    /* 位移松弛后再做一次有上限的重叠分离，并按单帧总位移统一限幅，
       既能把重叠推干净，也不会在最后一帧跳一大步。 */
    function freeSettlePostStep() {
      var maxHalf = 0;
      for (var i = 0; i < nodes.length; i++) {
        var n0 = nodes[i];
        if (n0) maxHalf = Math.max(maxHalf, Math.max(Number(n0.w) || 0, Number(n0.h) || 0) / 2);
      }
      var cell = Math.max(48, maxHalf * 2 + NODE_COLLISION_GAP + 2);
      var buckets = freeSettleBuckets(cell);
      for (var i2 = 0; i2 < nodes.length; i2++) {
        var a = nodes[i2];
        if (!a) continue;
        var bx = Math.floor(a.x / cell);
        var by = Math.floor(a.y / cell);
        for (var gx = bx - 1; gx <= bx + 1; gx++) {
          for (var gy = by - 1; gy <= by + 1; gy++) {
            var list = buckets[gx + ':' + gy];
            if (!list) continue;
            for (var k = 0; k < list.length; k++) {
              var b = list[k];
              if (!b || a.id >= b.id) continue;
              var ox = (a.w + b.w) / 2 + NODE_COLLISION_GAP - Math.abs(a.x - b.x);
              var oy = (a.h + b.h) / 2 + NODE_COLLISION_GAP - Math.abs(a.y - b.y);
              if (ox <= 0 || oy <= 0) continue;
              var push = Math.min(1.2, Math.min(ox, oy) * 0.35);
              if (ox < oy) {
                var dirx = a.x < b.x ? -1 : 1;
                a._spx = (a._spx || 0) + dirx * push;
                b._spx = (b._spx || 0) - dirx * push;
              } else {
                var diry = a.y < b.y ? -1 : 1;
                a._spy = (a._spy || 0) + diry * push;
                b._spy = (b._spy || 0) - diry * push;
              }
            }
          }
        }
      }
      var maxSpeed = 0;
      for (var i3 = 0; i3 < nodes.length; i3++) {
        var n = nodes[i3];
        if (!n) continue;
        var dx = (n._fsx || 0) + (n._spx || 0);
        var dy = (n._fsy || 0) + (n._spy || 0);
        var move = Math.abs(dx) + Math.abs(dy);
        if (move > FREE_SETTLE_STEP_LIMIT) {
          var scale = FREE_SETTLE_STEP_LIMIT / move;
          dx *= scale;
          dy *= scale;
          move = FREE_SETTLE_STEP_LIMIT;
        }
        n.x += dx - (n._fsx || 0);
        n.y += dy - (n._fsy || 0);
        n._fvx = dx;
        n._fvy = dy;
        n._fsx = 0;
        n._fsy = 0;
        n._spx = 0;
        n._spy = 0;
        if (move > maxSpeed) maxSpeed = move;
        if (pixiSpatial && !pixiSpatialSuspended) pixiSpatialReindexNode(n);
      }
      return maxSpeed;
    }

    function freeSettleStep() {
      freeSettleRaf = 0;
      var state = freeSettleState;
      if (!state) return;
      if (dragBusyNow()) { freeSettleRaf = requestAnimationFrame(freeSettleStep); return; }
      state.frames += 1;
      forceFrameId += 1;
      if (repelEnabled) freeSettleRepulsion();
      if (elasticEnabled) freeSettleSprings();
      /* 最后 90 帧逐步收力，让动画平滑停住而不是被硬上限突然截断。 */
      var ease = Math.min(1, Math.max(0, (FREE_SETTLE_MAX_FRAMES - state.frames) / 90));
      var maxSpeed = 0;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n) continue;
        var fx = nodeForceX(n), fy = nodeForceY(n);
        var forceLen = Math.sqrt(fx * fx + fy * fy);
        if (forceLen > FREE_SETTLE_NET_LIMIT) {
          fx = fx / forceLen * FREE_SETTLE_NET_LIMIT;
          fy = fy / forceLen * FREE_SETTLE_NET_LIMIT;
        }
        /* 用位移松弛而不是速度积分：没有惯性，天然不会在平衡点来回震荡。 */
        var dx = fx * FREE_SETTLE_GAIN;
        var dy = fy * FREE_SETTLE_GAIN;
        var move = Math.abs(dx) + Math.abs(dy);
        if (move > FREE_SETTLE_STEP_LIMIT) {
          dx *= FREE_SETTLE_STEP_LIMIT / move;
          dy *= FREE_SETTLE_STEP_LIMIT / move;
          move = FREE_SETTLE_STEP_LIMIT;
        }
        dx *= ease;
        dy *= ease;
        move *= ease;
        n._fsx = dx;
        n._fsy = dy;
        n.x += dx;
        n.y += dy;
        n._fvx = dx;
        n._fvy = dy;
        if (move > maxSpeed) maxSpeed = move;
        if (pixiSpatial && !pixiSpatialSuspended) pixiSpatialReindexNode(n);
      }
      maxSpeed = Math.max(maxSpeed, freeSettlePostStep());
      if (maxSpeed > FREE_SETTLE_STABLE_SPEED) state.still = 0;
      else state.still += 1;
      scheduleDraw();
      if (state.frames < FREE_SETTLE_MAX_FRAMES && state.still < FREE_SETTLE_STABLE_FRAMES) {
        freeSettleRaf = requestAnimationFrame(freeSettleStep);
        return;
      }
      finishFreeSettle();
    }

    function startFreeSettle() {
      stopFreeSettle(false);
      if (!nodes.length || nodes.length > 2000) return false;
      if (!repelEnabled && !elasticEnabled) return false;
      if (!(repelStrength > 0) && !(elasticStrength > 0)) return false;
      stopInitialSettle(false);
      stopForceMotion(false);
      stopDragForceLoop();
      forceFrameId += 1;
      nodes.forEach(function (n) {
        if (!n) return;
        n._fvx = 0;
        n._fvy = 0;
      });
      freeSettleState = { frames: 0, still: 0 };
      freeSettleRaf = requestAnimationFrame(freeSettleStep);
      return true;
    }

    function stopFreeSettle(save) {
      if (freeSettleRaf) cancelAnimationFrame(freeSettleRaf);
      freeSettleRaf = 0;
      if (!freeSettleState) return;
      freeSettleState = null;
      nodes.forEach(function (n) {
        if (!n) return;
        n._fvx = 0;
        n._fvy = 0;
      });
      if (save) {
        nodes.forEach(rememberNodePosition);
        saveSidecar();
      }
    }
    /* ---------- 粒子力场：常驻微动（力核移植自 SandboxScience，AGPL-3.0） ---------- */

    function fieldActive() {
      if (explorer && explorer.active) return false;
      return fieldEnabled && interactionEnabled &&
        !!(typeof window !== 'undefined' && window.SF && window.SF.particleField);
    }

    /* 分组维度：按节点类型，而不是按章节。
       这样矩阵的每一行/列对应一类节点，所有节点都被覆盖；
       章节归属仍由分支色体现，互不干扰。 */
    var FIELD_GROUP_ORDER = ['doc', 'heading', 'anchor', 'note', 'cite', 'file', 'url', 'misc'];

    function fieldGroupKey(node) {
      if (!node) return 'misc';
      var type = node.type;
      if (type === 'doc' || type === 'heading' || type === 'anchor' ||
        type === 'note' || type === 'cite' || type === 'file' || type === 'url') return type;
      return 'misc';
    }

    function fieldGroupLabel(key) {
      if (key === 'doc') return '文档';
      if (key === 'heading') return '标题';
      if (key === 'anchor') return '锚点';
      if (key === 'note') return '笔记';
      if (key === 'cite') return '引用';
      if (key === 'file') return '文件';
      if (key === 'url') return '链接';
      return '其他';
    }

    function fieldGroups() {
      var counts = Object.create(null);
      nodes.forEach(function (n) {
        var key = fieldGroupKey(n);
        counts[key] = (counts[key] || 0) + 1;
      });
      var out = [];
      FIELD_GROUP_ORDER.forEach(function (key) {
        if (!counts[key]) return;
        out.push({ key: key, label: fieldGroupLabel(key), count: counts[key] });
      });
      return out;
    }

    /* 基础矩阵：按节点类型（标题层级合并为「层级」一组），固定 8 组。
       分支（同分支/异分支）是叠加在基础矩阵上的一层加成，不替换基础矩阵。 */
    var FIELD_BASE_KEYS = (window.SF && SF.particleField && SF.particleField.FIELD_BASE_GROUPS)
      ? SF.particleField.FIELD_BASE_GROUPS.map(function (group) { return group.key; })
      : ['doc', 'heading', 'anchor', 'note', 'cite', 'file', 'url', 'misc'];
    var FIELD_RELATION_KEYS = (window.SF && SF.particleField && SF.particleField.FIELD_RELATIONS)
      ? SF.particleField.FIELD_RELATIONS.map(function (rel) { return rel.key; })
      : ['same', 'diff'];

    function fieldForceKey(node) {
      if (SF.particleField && SF.particleField.baseGroupOf) return SF.particleField.baseGroupOf(node);
      return 'misc';
    }
    function fieldForceGroups() {
      var counts = Object.create(null);
      nodes.forEach(function (n) {
        var key = fieldForceKey(n);
        counts[key] = (counts[key] || 0) + 1;
      });
      return FIELD_BASE_KEYS.map(function (key) {
        var group = (SF.particleField && SF.particleField.FIELD_BASE_GROUPS || []).filter(function (g) { return g.key === key; })[0];
        return { key: key, label: group ? group.label : key, count: counts[key] || 0 };
      });
    }
    function fieldBranchOf(node, branchLevel) {
      if (SF.particleField && SF.particleField.branchKeyOf) {
        return SF.particleField.branchKeyOf(node, nodeById, rootId, branchLevel);
      }
      return 'doc';
    }
    /* 分支层级自适应：取最浅的、至少出现两个标题的层级。
       例如一个 H1 下多个 H2 按 H2 分（A/B/C 各一岛），多个 H1 的文档按 H1 分。 */
    function fieldBranchLevel() {
      var counts = [0, 0, 0, 0, 0, 0, 0];
      var maxLevel = 0;
      var maxCount = 0;
      nodes.forEach(function (n) {
        if (!n || n.type !== 'heading') return;
        var lv = parseInt(n.headingLevel, 10);
        if (!isFinite(lv) || lv < 1 || lv > 6) return;
        counts[lv] += 1;
        if (counts[lv] > maxCount) { maxCount = counts[lv]; maxLevel = lv; }
      });
      for (var lv0 = 1; lv0 <= 6; lv0++) {
        if (counts[lv0] >= 2) return lv0;
      }
      return maxLevel || 1;
    }

    /* 基础矩阵预设：8 组（文档/层级/锚点/笔记/引用/文件/链接/其他），i=施力，j=受力。 */
    function fieldPresetValue(name, i, j, g) {
      var diag = i === j;
      var dist = Math.abs(i - j);
      if (name === 'clusters') return diag ? 0.1 : 0;
      if (name === 'balanced') return diag ? 0.35 : -0.05;
      if (name === 'cohesive') return diag ? 0.55 : 0.06;
      if (name === 'dispersed') return diag ? 0.16 : -0.32;
      if (name === 'hierarchy') {
        if (diag) return 0.42;
        if (i === 0 && j === 1) return 0.25;
        if (i === 1 && j === 0) return 0.15;
        if (i === 1 && j >= 2 && j <= 6) return 0.16;
        if (j === 1 && i >= 2 && i <= 6) return 0.1;
        return -0.18;
      }
      if (name === 'rings') return diag ? 0.45 : (dist === 1 ? 0.14 : -0.2);
      if (name === 'checker') return diag ? 0.35 : ((i + j) % 2 ? 0.16 : -0.16);
      if (name === 'chain') {
        if (diag) return 0.3;
        if (j === i + 1) return 0.28;
        if (j === i - 1) return 0.05;
        return -0.12;
      }
      if (name === 'predator') {
        if (diag) return 0.3;
        if (j === (i + 1) % g) return 0.32;
        if (j === (i - 1 + g) % g) return -0.28;
        return -0.04;
      }
      if (name === 'mosaic') {
        if (diag) return 0.34;
        var seed = (((i + 1) * 73856093) ^ ((j + 1) * 19349663)) >>> 0;
        return (seed % 1000) / 1000 * 0.75 - 0.3;
      }
      if (name === 'quiet') return diag ? 0.18 : -0.02;
      return diag ? 0.35 : -0.05;
    }

    /* 分支叠加层预设：同分支 / 异分支的加成；非聚落预设不加成。 */
    function fieldPresetBranch(name) {
      if (name === 'clusters') return [0.45, -0.25];
      return [0, 0];
    }

    /* 用户自定义力场预设：矩阵、分支叠加、四个参数一起快照。 */
    function fieldReadUserPresets() {
      try {
        var data = JSON.parse(localStorage.getItem(FIELD_USER_PRESET_KEY) || '{}');
        if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
        return data;
      } catch (e) { return {}; }
    }
    function fieldWriteUserPresets(map) {
      try { localStorage.setItem(FIELD_USER_PRESET_KEY, JSON.stringify(map || {})); } catch (e) {}
    }
    function fieldUserPresetId(name) {
      return 'user:' + encodeURIComponent(String(name || '').trim());
    }
    function fieldGetUserPreset(id) {
      if (!id || String(id).indexOf('user:') !== 0) return null;
      return fieldReadUserPresets()[id] || null;
    }
    function fieldPresetExists(name) {
      if (!name) return false;
      if (name === 'custom') return true;
      if (FIELD_PRESET_NAMES.indexOf(name) >= 0) return true;
      return !!fieldGetUserPreset(name);
    }
    function fieldListUserPresets() {
      var map = fieldReadUserPresets();
      return Object.keys(map).map(function (id) {
        return { id: id, name: String(map[id].name || id), createdAt: Number(map[id].createdAt) || 0 };
      }).sort(function (a, b) { return a.createdAt - b.createdAt; });
    }
    function fieldSaveUserPreset(name) {
      var label = String(name || '').trim().slice(0, 40);
      if (!label) return '';
      var id = fieldUserPresetId(label);
      var map = fieldReadUserPresets();
      map[id] = {
        name: label,
        keys: fieldMatrixKeys.slice(),
        matrix: fieldMatrix ? Array.prototype.slice.call(fieldMatrix) : [],
        branch: [fieldBranchMatrix[0], fieldBranchMatrix[1]],
        params: fieldParamsInfo(),
        createdAt: Date.now()
      };
      fieldWriteUserPresets(map);
      fieldMatrixPreset = id;
      fieldSaveMatrix();
      return id;
    }
    function fieldApplyUserPreset(id) {
      var preset = fieldGetUserPreset(id);
      if (!preset) return false;
      var keys = Array.isArray(preset.keys) && preset.keys.length ? preset.keys.slice() : FIELD_BASE_KEYS.slice();
      var g = keys.length;
      if (!Array.isArray(preset.matrix) || preset.matrix.length !== g * g) return false;
      fieldMatrixKeys = keys;
      fieldMatrix = new Float32Array(g * g);
      for (var i = 0; i < g * g; i++) {
        var n = Number(preset.matrix[i]);
        fieldMatrix[i] = isFinite(n) ? Math.max(-1.2, Math.min(1.2, n)) : 0;
      }
      var branch = Array.isArray(preset.branch) ? preset.branch : [0, 0];
      fieldBranchMatrix = new Float32Array([
        isFinite(Number(branch[0])) ? Math.max(-1.2, Math.min(1.2, Number(branch[0]))) : 0,
        isFinite(Number(branch[1])) ? Math.max(-1.2, Math.min(1.2, Number(branch[1]))) : 0
      ]);
      fieldApplyParams(preset.params, true);
      fieldMatrixPreset = id;
      fieldSaveMatrix();
      if (fieldState) fieldUpdateMatrix();
      if (fieldActive()) startField();
      return true;
    }
    function fieldDeleteUserPreset(id) {
      var map = fieldReadUserPresets();
      if (!map[id]) return false;
      delete map[id];
      fieldWriteUserPresets(map);
      if (fieldMatrixPreset === id) {
        fieldMatrixPreset = 'clusters';
        fieldMatrixKeys = FIELD_BASE_KEYS.slice();
        fieldMatrix = fieldBuildPreset('clusters', fieldMatrixKeys);
        fieldBranchMatrix = new Float32Array([0.45, -0.25]);
        fieldSaveMatrix();
        if (fieldState) fieldUpdateMatrix();
      }
      return true;
    }

    function fieldBuildPreset(name, keys) {
      var g = keys.length;
      var out = new Float32Array(g * g);
      for (var i = 0; i < g; i++) {
        for (var j = 0; j < g; j++) {
          out[i * g + j] = Math.max(-1.2, Math.min(1.2, fieldPresetValue(name, i, j, g)));
        }
      }
      return out;
    }

    /* 载入矩阵：v4 基础矩阵 + 分支叠加；旧版矩阵由 migrateBaseMatrix 折叠迁移，
       中间版本的 2×2 关系矩阵只迁到分支叠加层，基础矩阵回到预设。 */
    function fieldLoadMatrix(raw, keys) {
      var preset = FIELD_PRESET_NAMES.indexOf(fieldMatrixPreset) >= 0 ? fieldMatrixPreset : 'clusters';
      var userPreset = fieldGetUserPreset(fieldMatrixPreset);
      var base = (userPreset && Array.isArray(userPreset.matrix) && userPreset.matrix.length === keys.length * keys.length)
        ? new Float32Array(userPreset.matrix)
        : fieldBuildPreset(preset, keys);
      var branchPreset = userPreset && Array.isArray(userPreset.branch)
        ? userPreset.branch
        : fieldPresetBranch(preset);
      fieldBranchMatrix = new Float32Array([Number(branchPreset[0]) || 0, Number(branchPreset[1]) || 0]);
      if (!raw || !Array.isArray(raw.keys) || !Array.isArray(raw.values)) return base;
      var rawKeys = raw.keys.map(String);
      var isRelationOnly = rawKeys.length === 2 && rawKeys[0] === 'same' && rawKeys[1] === 'diff';
      if (isRelationOnly) {
        /* 中间版本的 2×2 只在自定义时迁到叠加层；内置预设用预设分支值，
           避免把旧版本里同分支/异分支都写成 0.55 的错误矩阵带进来。 */
        if (fieldMatrixPreset === 'custom') {
          var overlay = (SF.particleField && SF.particleField.migrateRelationMatrix)
            ? SF.particleField.migrateRelationMatrix(rawKeys, raw.values)
            : null;
          if (overlay) {
            if (isFinite(Number(overlay.same))) fieldBranchMatrix[0] = Math.max(-1.2, Math.min(1.2, Number(overlay.same)));
            if (isFinite(Number(overlay.diff))) fieldBranchMatrix[1] = Math.max(-1.2, Math.min(1.2, Number(overlay.diff)));
          }
        }
        return base;
      }
      var g = keys.length;
      var same = raw.v === 4 && raw.keys.length === g;
      if (same) {
        for (var k = 0; k < g; k++) {
          if (String(raw.keys[k]) !== keys[k]) { same = false; break; }
        }
      }
      if (same && raw.values.length === g * g) {
        var out = new Float32Array(g * g);
        for (var i = 0; i < g * g; i++) {
          var num = Number(raw.values[i]);
          out[i] = isFinite(num) ? Math.max(-1.2, Math.min(1.2, num)) : base[i];
        }
        if (raw.branch && typeof raw.branch === 'object') {
          var bs = Number(raw.branch.same), bd = Number(raw.branch.diff);
          if (isFinite(bs)) fieldBranchMatrix[0] = Math.max(-1.2, Math.min(1.2, bs));
          if (isFinite(bd)) fieldBranchMatrix[1] = Math.max(-1.2, Math.min(1.2, bd));
        }
        return out;
      }
      if (fieldMatrixPreset !== 'custom') return base;
      var migrated = (SF.particleField && SF.particleField.migrateBaseMatrix)
        ? SF.particleField.migrateBaseMatrix(rawKeys, raw.values, keys)
        : null;
      if (!migrated) return base;
      var legacy = new Float32Array(g * g);
      for (var r = 0; r < g; r++) {
        for (var c = 0; c < g; c++) {
          var value = migrated[r][c];
          var n = Number(value);
          legacy[r * g + c] = (value == null || !isFinite(n))
            ? base[r * g + c]
            : Math.max(-1.2, Math.min(1.2, n));
        }
      }
      return legacy;
    }

    /* 每个预设同时给出矩阵与四项物理参数，切换预设时滑杆跟着回填，避免两套数值打架。 */
    var FIELD_PRESET_PARAMS = {
      clusters: { reach: 3.4, friction: 0.42, anchor: 0.014, breath: 8 },
      balanced: { reach: 3.2, friction: 0.35, anchor: 0.012, breath: 12 },
      cohesive: { reach: 2.9, friction: 0.42, anchor: 0.014, breath: 12 },
      dispersed: { reach: 3.6, friction: 0.32, anchor: 0.01, breath: 16 },
      hierarchy: { reach: 3.0, friction: 0.38, anchor: 0.02, breath: 9 },
      rings: { reach: 3.1, friction: 0.36, anchor: 0.014, breath: 13 },
      checker: { reach: 3.2, friction: 0.34, anchor: 0.012, breath: 14 },
      chain: { reach: 2.9, friction: 0.4, anchor: 0.02, breath: 10 },
      predator: { reach: 3.5, friction: 0.3, anchor: 0.01, breath: 18 },
      mosaic: { reach: 3.2, friction: 0.35, anchor: 0.012, breath: 15 },
      quiet: { reach: 3.0, friction: 0.55, anchor: 0.03, breath: 4 }
    };

    function fieldApplyParams(params, persist) {
      if (!params) return false;
      var changed = false;
      if (isFinite(Number(params.reach))) {
        var reach = forceNumberOr(params.reach, fieldReach, 2, 6);
        if (reach !== fieldReach) { fieldReach = reach; changed = true; }
      }
      if (isFinite(Number(params.friction))) {
        var friction = forceNumberOr(params.friction, fieldFriction, 0.1, 0.8);
        if (friction !== fieldFriction) { fieldFriction = friction; changed = true; }
      }
      if (isFinite(Number(params.anchor))) {
        var anchor = forceNumberOr(params.anchor, fieldAnchor, 0, 0.08);
        if (anchor !== fieldAnchor) { fieldAnchor = anchor; changed = true; }
      }
      if (isFinite(Number(params.breath))) {
        var breath = forceNumberOr(params.breath, fieldBreath, 0, 30);
        if (breath !== fieldBreath) { fieldBreath = breath; changed = true; }
      }
      if (persist) {
        try {
          localStorage.setItem('sf-nodegraph-field-reach', String(fieldReach));
          localStorage.setItem('sf-nodegraph-field-friction', String(fieldFriction));
          localStorage.setItem('sf-nodegraph-field-anchor', String(fieldAnchor));
          localStorage.setItem('sf-nodegraph-field-breath', String(fieldBreath));
        } catch (err) { /* 存储不可用时只影响下次启动 */ }
      }
      return changed;
    }

    function fieldParamsInfo() {
      return {
        reach: fieldReach,
        friction: fieldFriction,
        anchor: fieldAnchor,
        breath: fieldBreath
      };
    }

    function fieldSaveMatrix() {
      try {
        localStorage.setItem('sf-nodegraph-field-matrix-preset', fieldMatrixPreset);
        localStorage.setItem('sf-nodegraph-field-matrix', JSON.stringify({
          v: 4,
          keys: fieldMatrixKeys,
          values: fieldMatrix ? Array.prototype.slice.call(fieldMatrix) : [],
          branch: { same: fieldBranchMatrix[0], diff: fieldBranchMatrix[1] }
        }));
      } catch (err) { /* 存储不可用时只影响下次启动的矩阵 */ }
    }

    function fieldEnsureMatrix(keys) {
      var g = keys.length;
      var same = !!fieldMatrix && fieldMatrix.length === g * g && fieldMatrixKeys.length === g;
      if (same) {
        for (var i = 0; i < g; i++) {
          if (fieldMatrixKeys[i] !== keys[i]) { same = false; break; }
        }
      }
      if (!same) {
        fieldMatrixKeys = keys.slice();
        if (!fieldPresetExists(fieldMatrixPreset)) fieldMatrixPreset = 'clusters';
        fieldMatrix = fieldBuildPreset(fieldMatrixPreset, keys);
        fieldSaveMatrix();
      }
    }

    function fieldMatrixInfo() {
      if (!nodes.length) {
        return {
          preset: fieldMatrixPreset, groups: [], keys: [], values: [],
          params: fieldParamsInfo(), totalNodes: 0, relation: true
        };
      }
      var keys = FIELD_BASE_KEYS.slice();
      fieldEnsureMatrix(keys);
      var groups = fieldForceGroups();
      var g = keys.length;
      var rows = [];
      for (var i = 0; i < g; i++) {
        var row = [];
        for (var j = 0; j < g; j++) row.push(Math.round(fieldMatrix[i * g + j] * 1000) / 1000);
        rows.push(row);
      }
      return {
        preset: fieldMatrixPreset, groups: groups, keys: keys, values: rows,
        branch: { same: Math.round(fieldBranchMatrix[0] * 1000) / 1000, diff: Math.round(fieldBranchMatrix[1] * 1000) / 1000 },
        branchGroups: FIELD_RELATION_KEYS.map(function (key) { return { key: key, label: key === 'same' ? '同分支' : '异分支' }; }),
        params: fieldParamsInfo(), totalNodes: nodes.length, relation: false
      };
    }

    function fieldSetPreset(name) {
      if (FIELD_PRESET_NAMES.indexOf(name) < 0) return false;
      fieldMatrixPreset = name;
      fieldApplyParams(FIELD_PRESET_PARAMS[name], true);
      fieldMatrixKeys = FIELD_BASE_KEYS.slice();
      fieldMatrix = fieldBuildPreset(name, fieldMatrixKeys);
      var overlay = fieldPresetBranch(name);
      fieldBranchMatrix = new Float32Array([overlay[0], overlay[1]]);
      fieldSaveMatrix();
      if (fieldState) fieldUpdateMatrix();
      if (fieldActive()) startField();
      return true;
    }

    function fieldSetMatrix(values, keys) {
      if (!Array.isArray(values) || !values.length) return false;
      var baseKeys = FIELD_BASE_KEYS.slice();
      var g = baseKeys.length;
      var incomingKeys = Array.isArray(keys) && keys.length ? keys.map(String) : [];
      var fixedRows = values.length === g;
      if (fixedRows) {
        for (var r0 = 0; r0 < g; r0++) {
          if (!Array.isArray(values[r0]) || values[r0].length !== g) { fixedRows = false; break; }
        }
      }
      var rows;
      if (fixedRows) {
        rows = values;
      } else {
        var migrated = (SF.particleField && SF.particleField.migrateBaseMatrix)
          ? SF.particleField.migrateBaseMatrix(incomingKeys, values, baseKeys)
          : null;
        if (!migrated) return false;
        rows = migrated;
      }
      var preset = FIELD_PRESET_NAMES.indexOf(fieldMatrixPreset) >= 0 ? fieldMatrixPreset : 'clusters';
      var base = fieldBuildPreset(preset, baseKeys);
      var flat = new Float32Array(g * g);
      for (var i = 0; i < g; i++) {
        var row = rows[i];
        for (var j = 0; j < g; j++) {
          var raw = Array.isArray(row) ? row[j] : null;
          var num = Number(raw);
          flat[i * g + j] = (raw == null || !isFinite(num))
            ? base[i * g + j]
            : Math.max(-1.2, Math.min(1.2, num));
        }
      }
      fieldMatrixKeys = baseKeys;
      fieldMatrix = flat;
      fieldMatrixPreset = 'custom';
      fieldSaveMatrix();
      if (fieldState) fieldUpdateMatrix();
      if (fieldActive()) startField();
      return true;
    }

    function fieldSetBranch(same, diff) {
      var s = Number(same);
      var d = Number(diff);
      fieldBranchMatrix = new Float32Array([
        isFinite(s) ? Math.max(-1.2, Math.min(1.2, s)) : 0,
        isFinite(d) ? Math.max(-1.2, Math.min(1.2, d)) : 0
      ]);
      fieldSaveMatrix();
      if (fieldState) fieldUpdateMatrix();
      if (fieldActive()) startField();
      return true;
    }

    /* 默认边色：起点色与终点色各取一半，同级取本类型色；树边略微压暗。 */
    function edgeDefaultColor(fromType, toType) {
      var a = paletteTypeColor(fromType);
      var b = paletteTypeColor(toType);
      var base = fromType === toType ? a : mixHex(a, b, 0.55);
      return mixHex(base, '#1f2937', 0.08);
    }
    /* 边色方案：由当前主题派生，避免死色值；每格按起点/终点类型取样。 */
    function edgeSchemeColor(name, fromType, toType) {
      var a = paletteTypeColor(fromType);
      var b = paletteTypeColor(toType);
      var fi = Math.max(0, FIELD_GROUP_ORDER.indexOf(fromType));
      var ti = Math.max(0, FIELD_GROUP_ORDER.indexOf(toType));
      if (name === 'hierarchy') {
        var warm = mixHex(a, '#b45309', (fromType === 'heading' || fromType === 'doc') ? 0.5 : 0.14);
        return mixHex(warm, b, 0.34);
      }
      if (name === 'cool') {
        var coolA = mixHex(a, '#0e7490', 0.55);
        var coolB = mixHex(b, '#0369a1', 0.45);
        return mixHex(coolA, coolB, 0.5);
      }
      if (name === 'mono') {
        var baseMono = paletteTypeColor('heading');
        var t = 0.12 + 0.62 * (ti / Math.max(1, FIELD_GROUP_ORDER.length - 1));
        return mixHex(baseMono, mixHex(paletteTypeColor('doc'), '#ffffff', t), 0.5);
      }
      if (name === 'vivid') {
        var vivid = ['#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777'];
        return mixHex(vivid[fi % vivid.length], vivid[ti % vivid.length], 0.42);
      }
      if (name === 'muted') {
        return mixHex(edgeDefaultColor(fromType, toType), '#efe9df', 0.5);
      }
      return edgeDefaultColor(fromType, toType);
    }
    function edgeColorMatrixBuild(keys, oldKeys, oldColors) {
      var g = keys.length;
      var colors = [];
      for (var i = 0; i < g; i++) {
        var row = [];
        for (var j = 0; j < g; j++) {
          var color = '';
          if (oldColors && oldKeys && oldKeys.length) {
            var oi = oldKeys.indexOf(keys[i]);
            var oj = oldKeys.indexOf(keys[j]);
            if (oi >= 0 && oj >= 0 && oldColors[oi] && oldColors[oi][oj]) color = oldColors[oi][oj];
          }
          row.push(normalizeHexColor(color || edgeSchemeColor(edgeColorScheme, keys[i], keys[j])));
        }
        colors.push(row);
      }
      return colors;
    }
    function edgeColorMatrixFresh(keys) {
      return keys.map(function (fromType) {
        return keys.map(function (toType) { return edgeSchemeColor(edgeColorScheme, fromType, toType); });
      });
    }
    function edgeMatrixSave() {
      try {
        localStorage.setItem('sf-nodegraph-edge-matrix-colors', JSON.stringify({
          keys: edgeMatrixKeys,
          colors: edgeMatrixColors || [],
          custom: edgeMatrixCustom === true
        }));
      } catch (e) {}
    }
    /* 标题层级配色：H1–H6 六个颜色，全局覆盖；未设置时跟随分支色。 */
    var HEADING_COLOR_SCHEMES = [
      { id: 'branch', label: '跟随分支色', colors: [] },
      { id: 'level', label: '层级暖冷', colors: ['', '#5a3a1e', '#7a5a38', '#8f6f4c', '#a18563', '#b39a7a', '#c2ab8d'] },
      { id: 'cool', label: '冷色', colors: ['', '#1e3a5f', '#2f5d7c', '#3d7799', '#5b93b0', '#7aabc3', '#9bc3d5'] },
      { id: 'warm', label: '暖色', colors: ['', '#5c2e16', '#8a4b24', '#b45309', '#c2711c', '#d18b3a', '#dfa65c'] },
      { id: 'morandi', label: '莫兰迪', colors: ['', '#5b5f66', '#7b7a70', '#8f8a7c', '#9a9488', '#aaa396', '#b8b1a3'] },
      { id: 'vivid', label: '高对比', colors: ['', '#7f1d1d', '#b45309', '#ca8a04', '#15803d', '#0e7490', '#6d28d9'] }
    ];
    function headingColorsSave() {
      try { localStorage.setItem(HEADING_COLOR_KEY, JSON.stringify(headingLevelColors)); } catch (e) {}
    }
    function headingColorEntries() {
      var out = [];
      for (var level = 1; level <= 6; level++) {
        out.push({
          level: level,
          label: 'H' + level,
          color: headingLevelColors[level] || '',
          defaultColor: paletteTypeColor('heading')
        });
      }
      return out;
    }
    function setHeadingColor(level, color) {
      var lv = Math.max(1, Math.min(6, parseInt(level, 10) || 1));
      var hex = String(color || '').trim();
      if (hex && !/^#[0-9a-f]{6}$/i.test(hex)) return false;
      if (hex) headingLevelColors[lv] = hex.toLowerCase();
      else delete headingLevelColors[lv];
      headingColorsSave();
      scheduleDraw();
      return true;
    }
    function applyHeadingColorScheme(name) {
      var scheme = null;
      for (var i = 0; i < HEADING_COLOR_SCHEMES.length; i++) {
        if (HEADING_COLOR_SCHEMES[i].id === name) { scheme = HEADING_COLOR_SCHEMES[i]; break; }
      }
      if (!scheme) return false;
      headingLevelColors = Object.create(null);
      if (scheme.colors.length) {
        for (var level = 1; level <= 6; level++) {
          if (scheme.colors[level]) headingLevelColors[level] = scheme.colors[level];
        }
      }
      headingColorsSave();
      scheduleDraw();
      return true;
    }
    function headingColorSchemes() {
      return HEADING_COLOR_SCHEMES.slice();
    }

    function edgeMatrixEnsure(keys) {
      var next = (keys || []).slice();
      if (!next.length) return;
      var same = edgeMatrixKeys.length === next.length;
      if (same) {
        for (var k = 0; k < next.length; k++) { if (edgeMatrixKeys[k] !== next[k]) { same = false; break; } }
      }
      if (same && edgeMatrixColors) return;
      var oldKeys = edgeMatrixKeys.slice();
      var oldColors = edgeMatrixColors;
      edgeMatrixKeys = next;
      edgeMatrixColors = edgeColorMatrixBuild(next, oldKeys, oldColors);
      edgeMatrixVersion++;
      edgeMatrixSave();
    }
    function edgeMatrixCurrentKeys() {
      return fieldGroups().map(function (item) { return item.key; });
    }
    function edgeMatrixInfo() {
      var keys = edgeMatrixCurrentKeys();
      if (keys.length) edgeMatrixEnsure(keys);
      if (!edgeMatrixColors || !edgeMatrixKeys.length) {
        return { groups: fieldGroups(), keys: edgeMatrixKeys.slice(), colors: [], custom: edgeMatrixCustom === true };
      }
      return {
        groups: fieldGroups(),
        keys: edgeMatrixKeys.slice(),
        colors: edgeMatrixColors.map(function (row) { return row.slice(); }),
        custom: edgeMatrixCustom === true
      };
    }
    function edgeMatrixSet(colors, keys) {
      if (!Array.isArray(colors) || !colors.length) return false;
      var incoming = Array.isArray(keys) && keys.length ? keys.map(String) : edgeMatrixKeys.slice();
      var g = incoming.length;
      if (!g || colors.length !== g) return false;
      var next = [];
      for (var i = 0; i < g; i++) {
        var row = colors[i];
        if (!Array.isArray(row) || row.length !== g) return false;
        next.push(row.map(normalizeHexColor));
      }
      edgeMatrixKeys = incoming;
      edgeMatrixColors = next;
      edgeMatrixCustom = true;
      edgeMatrixVersion++;
      edgeMatrixSave();
      draw();
      return true;
    }
    function edgeMatrixReset() {
      var keys = edgeMatrixCurrentKeys();
      edgeMatrixColors = keys.length ? edgeColorMatrixFresh(keys) : null;
      edgeMatrixCustom = false;
      edgeMatrixVersion++;
      edgeMatrixSave();
      draw();
      return true;
    }
    function edgeSchemeInfo() {
      return {
        current: edgeColorScheme,
        list: EDGE_COLOR_SCHEMES.map(function (item) { return { key: item.key, label: item.label }; })
      };
    }
    function setEdgeColorScheme(name) {
      var next = normalizeEdgeSchemeName(name);
      var changed = next !== edgeColorScheme;
      edgeColorScheme = next;
      try { localStorage.setItem('sf-nodegraph-edge-scheme', edgeColorScheme); } catch (e) {}
      var keys = edgeMatrixCurrentKeys();
      if (keys.length) {
        edgeMatrixColors = edgeColorMatrixFresh(keys);
        edgeMatrixCustom = false;
        edgeMatrixVersion++;
        edgeMatrixSave();
      }
      if (changed) draw();
      return true;
    }
    function edgeColorFor(e) {
      if (!e) return '#64748b';
      var a = nodeById(e.from);
      var b = e.to && e.to.id ? nodeById(e.to.id) : null;
      var fromType = edgeMatrixTypeOf(a);
      var toType = edgeMatrixTypeOf(b);
      if (edgeMatrixColors && edgeMatrixKeys.length) {
        var i = edgeMatrixKeys.indexOf(fromType);
        var j = edgeMatrixKeys.indexOf(toType);
        if (i >= 0 && j >= 0 && edgeMatrixColors[i] && edgeMatrixColors[i][j]) return edgeMatrixColors[i][j];
      }
      return edgeDefaultColor(fromType, toType);
    }
    /* ---------- 分级连线：结构 / 同文档跨级 / 跨文档 ---------- */
    function semanticEndpoint(n) {
      if (!n) return null;
      var doc = n.path || '';
      if (!doc) {
        if (n.type === 'url' && n.url) doc = 'url:' + n.url;
        else doc = options.getCurrentPath ? String(options.getCurrentPath() || '') : '';
      }
      return {
        id: n.id || '',
        parentId: n.parentId || '',
        type: n.type || '',
        docPath: doc,
        headingLevel: n.headingLevel || n.level || 0
      };
    }
    function edgeSemanticKind(e) {
      if (!edgeSemantic || !SF.edgeKind || !e) return '';
      var a = nodeById(e.from);
      var b = e.to && e.to.id ? nodeById(e.to.id) : null;
      return SF.edgeKind.classify(e, semanticEndpoint(a), semanticEndpoint(b));
    }
    function edgeSemanticStyle(e, active) {
      var kind = edgeSemanticKind(e);
      if (!kind) return null;
      var a = nodeById(e.from);
      var b = e.to && e.to.id ? nodeById(e.to.id) : null;
      var span = SF.edgeKind ? SF.edgeKind.levelSpan(semanticEndpoint(a), semanticEndpoint(b)) : 0;
      var st = {
        kind: kind, color: '#c9c2b8', width: 1.2, alpha: 0.55,
        dash: 0, gap: 0, arrow: false
      };
      if (kind === 'cross-level') {
        st.color = '#b26a2c';
        st.width = span >= 2 ? 2.8 : 2.4;
        st.alpha = 1;
        st.arrow = true;
      } else if (kind === 'cross-doc') {
        st.color = '#2f7d8c';
        st.width = 2.2;
        st.alpha = 0.95;
        st.dash = 6;
        st.gap = 4;
        st.arrow = true;
      }
      if (active) {
        st.width = Math.max(st.width, 2.6) + 0.4;
        st.alpha = 1;
      }
      return st;
    }
    function edgeSemanticLabel(kind) {
      if (kind === 'structure') return '结构边';
      if (kind === 'cross-level') return '同文档跨级';
      if (kind === 'cross-doc') return '跨文档/外链';
      return '';
    }
    function graphPaletteInfo() {
      var list = Object.keys(GRAPH_PALETTES).map(function (key) {
        return { key: key, label: GRAPH_PALETTES[key].label };
      });
      return { current: graphPalette, list: list };
    }
    function graphSetPalette(name) {
      if (!GRAPH_PALETTES[name]) return false;
      graphPalette = name;
      try { localStorage.setItem('sf-nodegraph-palette', graphPalette); } catch (e) {}
      assignBranches();
      applyPaletteVars();
      /* 未手动改过边色时，跟随当前边色方案与主题重新生成默认矩阵。 */
      if (!edgeMatrixCustom) {
        var schemeKeys = edgeMatrixCurrentKeys();
        edgeMatrixColors = schemeKeys.length ? edgeColorMatrixFresh(schemeKeys) : null;
        edgeMatrixVersion++;
        edgeMatrixSave();
      }
      draw();
      return true;
    }
    function fieldUpdateMatrix() {
      var st = fieldState;
      if (!st) return;
      var G = st.keys.length;
      fieldEnsureMatrix(st.keys);
      st.matrix = (fieldMatrix && fieldMatrix.length === G * G)
        ? new Float32Array(fieldMatrix)
        : fieldBuildPreset(fieldMatrixPreset, st.keys);
      st.branchMatrix = new Float32Array(fieldBranchMatrix);
    }

    function fieldRecalcBranchHomes(st, fromAnchors) {
      if (!st || !st.branch || !st.branchHomeX) return;
      var G = st.branchHomeX.length;
      if (!G) return;
      var counts = new Float64Array(G);
      var sumX = new Float64Array(G);
      var sumY = new Float64Array(G);
      var sumR = new Float64Array(G);
      for (var i = 0; i < st.count; i++) {
        var b = st.branch[i];
        counts[b] += 1;
        sumX[b] += fromAnchors ? st.anchorX[i] : st.x[i];
        sumY[b] += fromAnchors ? st.anchorY[i] : st.y[i];
        sumR[b] += st.radius[i];
      }
      for (var g = 0; g < G; g++) {
        var n = counts[g] || 1;
        st.branchHomeX[g] = sumX[g] / n;
        st.branchHomeY[g] = sumY[g] / n;
        var avgR = sumR[g] / n;
        st.branchRadius[g] = (SF.particleField && SF.particleField.clusterRadius)
          ? SF.particleField.clusterRadius(counts[g], avgR, NODE_COLLISION_GAP)
          : Math.max(70, Math.sqrt(n) * (avgR * 1.4 + NODE_COLLISION_GAP));
      }
    }

    function fieldRebuild() {
      stopField(false);
      fieldState = null;
      if (!nodes.length) return;
      var count = nodes.length;
      var st = {
        count: count,
        list: nodes,
        x: new Float32Array(count),
        y: new Float32Array(count),
        vx: new Float32Array(count),
        vy: new Float32Array(count),
        ax: new Float32Array(count),
        ay: new Float32Array(count),
        anchorX: new Float32Array(count),
        anchorY: new Float32Array(count),
        hw: new Float32Array(count),
        hh: new Float32Array(count),
        radius: new Float32Array(count),
        group: new Int32Array(count),
        branch: new Int32Array(count),
        keys: [],
        phase: null,
        matrix: null,
        branchMatrix: null,
        groups: 0,
        time: 0,
        maxRadius: 0,
        index: Object.create(null),
        edgeA: [],
        edgeB: [],
        edgeRest: [],
        adj: []
      };
      for (var i = 0; i < count; i++) {
        var node = nodes[i];
        st.index[node.id] = i;
        st.x[i] = node.x;
        st.y[i] = node.y;
        st.anchorX[i] = node.x;
        st.anchorY[i] = node.y;
        st.hw[i] = Math.max(10, node.w || 74) * 0.5;
        st.hh[i] = Math.max(8, node.h || 30) * 0.5;
        var radius = Math.max(st.hw[i], st.hh[i]);
        st.radius[i] = radius;
        if (radius > st.maxRadius) st.maxRadius = radius;
      }
      /* 基础矩阵按类型（标题层级合并为「层级」）；分支只作为叠加层。 */
      st.keys = FIELD_BASE_KEYS.slice();
      var groupIndex = Object.create(null);
      for (var ki = 0; ki < st.keys.length; ki++) groupIndex[st.keys[ki]] = ki;
      var branchIndex = Object.create(null);
      var branchKeys = [];
      var branchLevel = fieldBranchLevel();
      st.branchLevel = branchLevel;
      for (var ni = 0; ni < count; ni++) {
        st.group[ni] = groupIndex[fieldForceKey(nodes[ni])] || 0;
        var branchKey = fieldBranchOf(nodes[ni], branchLevel);
        if (branchIndex[branchKey] == null) {
          branchIndex[branchKey] = branchKeys.length;
          branchKeys.push(branchKey);
        }
        st.branch[ni] = branchIndex[branchKey];
      }
      var G = Math.max(1, branchKeys.length);
      /* 每个分支的目标区域：初始布局质心 + 由节点数/大小估算的目标半径。
         节点只在超出目标盘时被拉回，盘内交给局部排斥，避免塌成一个点。 */
      st.branchHomeX = new Float32Array(G);
      st.branchHomeY = new Float32Array(G);
      st.branchRadius = new Float32Array(G);
      fieldRecalcBranchHomes(st, false);
      var phase = new Float32Array(G);
      for (var g = 0; g < G; g++) {
        var key = branchKeys[g] || 'doc', h = 0;
        for (var c = 0; c < key.length; c++) h = (h * 33 + key.charCodeAt(c)) % 10000;
        phase[g] = (h / 10000) * Math.PI * 2;
      }
      st.phase = phase;
      st.groups = G;
      for (var ai0 = 0; ai0 < count; ai0++) st.adj.push([]);
      var seenPair = Object.create(null);
      edges.forEach(function (edge) {
        if (!edge || !edge.to || edge.to.kind !== 'node') return;
        var fromId = typeof edge.from === 'string' ? edge.from : (edge.from && edge.from.id);
        var toId = edge.to.id;
        var a = st.index[fromId], b = st.index[toId];
        if (a == null || b == null || a === b) return;
        var lo = Math.min(a, b), hi = Math.max(a, b);
        var pair = lo + ':' + hi;
        if (seenPair[pair]) return;
        seenPair[pair] = 1;
        var ei = st.edgeA.length;
        st.edgeA.push(a);
        st.edgeB.push(b);
        st.edgeRest.push((st.radius[a] + st.radius[b] + NODE_COLLISION_GAP) * 1.5);
        st.adj[a].push(ei);
        st.adj[b].push(ei);
      });
      fieldState = st;
      fieldUpdateMatrix();
    }

    /* 拖动开始时记下每条边当时的长度，作为“橡皮筋”的自然长度：
       之后节点被拖开多少，边的另一端就先跟多少，而不是等超过静止边长才受力。 */
    function captureTetherBase() {
      var st = fieldState;
      if (!nodeDrag || !st) return;
      var base = new Float32Array(st.edgeA.length);
      for (var i = 0; i < st.edgeA.length; i++) {
        var a = nodes[st.edgeA[i]], b = nodes[st.edgeB[i]];
        var dx = b.x - a.x, dy = b.y - a.y;
        base[i] = Math.sqrt(dx * dx + dy * dy);
      }
      nodeDrag.tetherBase = base;
    }

    function fieldStep(dt) {
      var st = fieldState;
      if (!st || !st.count) return;
      var count = st.count;
      var x = st.x, y = st.y, vx = st.vx, vy = st.vy, ax = st.ax, ay = st.ay;
      var i;
      for (i = 0; i < count; i++) { ax[i] = 0; ay[i] = 0; }

      var pinned = null;
      if (nodeDrag && nodeDrag.node) {
        pinned = Object.create(null);
        var pinNode = function (node) {
          if (!node) return;
          var idx = st.index[node.id];
          if (idx != null) pinned[idx] = true;
        };
        pinNode(nodeDrag.node);
        (nodeDrag.followers || []).forEach(pinNode);
        var forced = nodeDrag.forced || {};
        Object.keys(forced).forEach(function (id) { pinNode(forced[id]); });
        for (i = 0; i < count; i++) {
          if (!pinned[i]) continue;
          st.x[i] = nodes[i].x;
          st.y[i] = nodes[i].y;
          st.anchorX[i] = nodes[i].x;
          st.anchorY[i] = nodes[i].y;
          vx[i] = 0;
          vy[i] = 0;
        }
      }

      st.time += dt;
      var t = st.time;
      var G = st.keys.length, matrix = st.matrix, phase = st.phase, branchMatrix = st.branchMatrix;
      var breathAmp = fieldBreath / 100;
      var zoom = view.scale || 1;
      var breathScale = zoom < 0.9 ? 1 : Math.max(0.15, 1 - (zoom - 0.9) * 3);
      var cell = (st.maxRadius * 2 + NODE_COLLISION_GAP) * Math.max(2, fieldReach);

      SF.particleField.forEachPair(x, y, cell, count, function (a, b) {
        var dx = x[b] - x[a];
        var dy = y[b] - y[a];
        var dist = Math.sqrt(dx * dx + dy * dy);
        var contact = st.radius[a] + st.radius[b] + NODE_COLLISION_GAP;
        var rmax = contact * fieldReach;
        if (dist > rmax) return;
        var ux, uy;
        if (dist < 0.001) {
          var angle = ((a * 37 + b * 61) % 628) / 100;
          ux = Math.cos(angle);
          uy = Math.sin(angle);
          dist = 0.001;
        } else {
          ux = dx / dist;
          uy = dy / dist;
        }
        var ga = st.group[a], gb = st.group[b];
        /* 基础矩阵仍按类型作用；同分支不再两两吸引，改由下面的分支质心弹簧负责。 */
        var same = st.branch[a] === st.branch[b];
        var overlay = branchMatrix ? (same ? 0 : branchMatrix[1]) : 0;
        var ruleAB = Math.max(-1.2, Math.min(1.2, (matrix ? matrix[ga * G + gb] : 0) + overlay));
        var ruleBA = Math.max(-1.2, Math.min(1.2, (matrix ? matrix[gb * G + ga] : 0) + overlay));
        var birthPhase = phase ? (phase[st.branch[a]] || 0) + (phase[st.branch[b]] || 0) : 0;
        var breath = 1 + breathAmp * breathScale * Math.sin(t * 0.035 + birthPhase * 0.5);
        var forceA = SF.particleField.getForce(ruleAB * breath, contact, rmax, dist) * FIELD_GAIN;
        var forceB = SF.particleField.getForce(ruleBA * breath, contact, rmax, dist) * FIELD_GAIN;
        ax[a] += ux * forceA;
        ay[a] += uy * forceA;
        ax[b] -= ux * forceB;
        ay[b] -= uy * forceB;
      });

      for (i = 0; i < st.edgeA.length; i++) {
        var ai = st.edgeA[i], bi = st.edgeB[i];
        var ex = x[bi] - x[ai], ey = y[bi] - y[ai];
        var ed = Math.sqrt(ex * ex + ey * ey);
        if (ed < 0.001) continue;
        var spring = (ed - st.edgeRest[i]) * 0.012;
        if (spring > 0.45) spring = 0.45;
        else if (spring < -0.45) spring = -0.45;
        var uex = ex / ed, uey = ey / ed;
        ax[ai] += uex * spring;
        ay[ai] += uey * spring;
        ax[bi] -= uex * spring;
        ay[bi] -= uey * spring;
      }

      /* 分支质心弹簧：节点超出本分支目标盘才被拉回，盘内保持自由排布。
         力有上限，避免节点多的分支产生无限大的向心合力。 */
      if (branchMatrix && branchMatrix[0] > 0.001 && st.branchHomeX) {
        var centerPull = Math.max(0, branchMatrix[0]);
        for (i = 0; i < count; i++) {
          if (pinned && pinned[i]) continue;
          var br = st.branch[i];
          var targetR = st.branchRadius[br] || 120;
          var hx = st.branchHomeX[br], hy = st.branchHomeY[br];
          var cdx = hx - x[i], cdy = hy - y[i];
          var cd = Math.sqrt(cdx * cdx + cdy * cdy);
          if (cd <= targetR) continue;
          var centerForce = (cd - targetR) * (0.0015 + centerPull * 0.006);
          if (centerForce > 0.4) centerForce = 0.4;
          ax[i] += cdx / cd * centerForce;
          ay[i] += cdy / cd * centerForce;
        }
      }

      /* 拖动节点时，沿相连的边把拖拽力传给邻近节点（BFS，按层衰减）。
         参考 demos/energy-link 的“能量连线”关系与 force-graph 的 link force：
         被拖的一端固定，另一端按边的伸长量受力，于是整条连接像橡皮筋一样被拽动。 */
      if (pinned) {
        /* 以抓取瞬间的边长作为“自然长度”：拖动多少，邻近节点先跟多少，
           再靠弹簧系数与限幅形成橡皮筋式的滞后，而不是等到超过静止边长才受力。 */
        if (!nodeDrag.tetherBase || nodeDrag.tetherBase.length !== st.edgeA.length) {
          nodeDrag.tetherBase = new Float32Array(st.edgeA.length);
          for (i = 0; i < st.edgeA.length; i++) {
            var ba = st.edgeA[i], bb = st.edgeB[i];
            var bdx = x[bb] - x[ba], bdy = y[bb] - y[ba];
            nodeDrag.tetherBase[i] = Math.sqrt(bdx * bdx + bdy * bdy);
          }
        }
        var tetherHops = Math.max(1, Math.round(elasticHops || 2));
        var tetherDepth = Object.create(null);
        var tetherQueue = [];
        Object.keys(pinned).forEach(function (id) {
          tetherDepth[id] = 0;
          tetherQueue.push(Number(id));
        });
        for (var tq = 0; tq < tetherQueue.length; tq++) {
          var cur = tetherQueue[tq];
          var curDepth = tetherDepth[cur];
          if (curDepth >= tetherHops) continue;
          var inc = st.adj[cur] || [];
          for (var qi = 0; qi < inc.length; qi++) {
            var ei = inc[qi];
            var ea = st.edgeA[ei], eb = st.edgeB[ei];
            var other = ea === cur ? eb : (eb === cur ? ea : -1);
            if (other < 0 || tetherDepth[other] != null) continue;
            tetherDepth[other] = curDepth + 1;
            tetherQueue.push(other);
            if (pinned[other]) continue;
            var rx = x[other] - x[cur], ry = y[other] - y[cur];
            var rd = Math.sqrt(rx * rx + ry * ry);
            if (rd < 0.001) continue;
            var stretch = rd - nodeDrag.tetherBase[ei];
            if (stretch > -0.5 && stretch < 0.5) continue;
            var tetherPull = stretch * 0.26 / (curDepth + 1);
            if (tetherPull > 1.5) tetherPull = 1.5;
            else if (tetherPull < -1.5) tetherPull = -1.5;
            var tux = rx / rd, tuy = ry / rd;
            ax[other] -= tux * tetherPull;
            ay[other] -= tuy * tetherPull;
          }
        }
      }

      for (i = 0; i < count; i++) {
        if (pinned && pinned[i]) continue;
        var ox = st.anchorX[i] - x[i];
        var oy = st.anchorY[i] - y[i];
        var offset = Math.sqrt(ox * ox + oy * oy);
        if (offset > FIELD_MAX_ANCHOR_OFFSET) {
          var extra = (offset - FIELD_MAX_ANCHOR_OFFSET) * 0.06;
          ax[i] += ox / offset * extra;
          ay[i] += oy / offset * extra;
        }
        ax[i] += ox * fieldAnchor;
        ay[i] += oy * fieldAnchor;
      }
      if (hover) {
        var hoverIndex = st.index[hover.id];
        if (hoverIndex != null) {
          ax[hoverIndex] *= 0.35;
          ay[hoverIndex] *= 0.35;
        }
      }

      var damp = Math.pow(1 - fieldFriction, dt);
      for (i = 0; i < count; i++) {
        if (pinned && pinned[i]) continue;
        var fx = ax[i], fy = ay[i];
        var fmag = Math.sqrt(fx * fx + fy * fy);
        if (fmag > FIELD_MAX_ACCEL) { fx = fx / fmag * FIELD_MAX_ACCEL; fy = fy / fmag * FIELD_MAX_ACCEL; }
        var nvx = (vx[i] + fx * dt) * damp;
        var nvy = (vy[i] + fy * dt) * damp;
        var speed = Math.sqrt(nvx * nvx + nvy * nvy);
        if (speed > FIELD_MAX_SPEED) { nvx = nvx / speed * FIELD_MAX_SPEED; nvy = nvy / speed * FIELD_MAX_SPEED; }
        var sdx = nvx * dt, sdy = nvy * dt;
        var step = Math.abs(sdx) + Math.abs(sdy);
        if (step > FIELD_MAX_STEP) { sdx *= FIELD_MAX_STEP / step; sdy *= FIELD_MAX_STEP / step; nvx = sdx / dt; nvy = sdy / dt; }
        vx[i] = nvx; vy[i] = nvy;
        x[i] += sdx; y[i] += sdy;
      }

      var collisionCell = st.maxRadius * 2 + NODE_COLLISION_GAP;
      SF.particleField.forEachPair(x, y, collisionCell, count, function (a, b) {
        var dx = x[b] - x[a], dy = y[b] - y[a];
        var ox = (st.hw[a] + st.hw[b] + NODE_COLLISION_GAP) - Math.abs(dx);
        if (ox <= 0) return;
        var oy = (st.hh[a] + st.hh[b] + NODE_COLLISION_GAP) - Math.abs(dy);
        if (oy <= 0) return;
        var push = Math.min(1.1, Math.min(ox, oy) * 0.3);
        if (ox < oy) {
          var px = push * 0.5 * (dx < 0 ? -1 : 1);
          if (!pinned || !pinned[a]) x[a] -= px;
          if (!pinned || !pinned[b]) x[b] += px;
        } else {
          var py = push * 0.5 * (dy < 0 ? -1 : 1);
          if (!pinned || !pinned[a]) y[a] -= py;
          if (!pinned || !pinned[b]) y[b] += py;
        }
      });

      for (i = 0; i < count; i++) {
        var item = nodes[i];
        item.x = x[i];
        item.y = y[i];
        item._fvx = vx[i];
        item._fvy = vy[i];
        if (pixiSpatial && !pixiSpatialSuspended) pixiSpatialReindexNode(item);
      }
    }

    function scheduleFieldRetry() {
      if (fieldRetry) return;
      fieldRetry = setTimeout(function () {
        fieldRetry = 0;
        startField();
      }, 700);
    }

    function fieldFrame(now) {
      fieldRaf = 0;
      if (!fieldActive() || !fieldState || !panelShown()) return;
      // Keep positions and velocities intact. resize() restarts the clock
      // after the split settles, without integrating the whole drag interval.
      if (deferResizeIfBusy()) return;
      if (!canvas.clientWidth || !canvas.clientHeight || document.hidden) {
        scheduleFieldRetry();
        return;
      }
      if (!fieldLastTime) fieldLastTime = now;
      var dtMs = now - fieldLastTime;
      if (dtMs < FIELD_STEP_MS) {
        fieldRaf = requestAnimationFrame(fieldFrame);
        return;
      }
      fieldLastTime = now;
      fieldStep(Math.max(0.5, Math.min(2, dtMs / 16.667)));
      scheduleDraw();
      fieldRaf = requestAnimationFrame(fieldFrame);
    }

    function startField() {
      if (!fieldActive() || !fieldState || !panelShown()) return false;
      if (!canvas.clientWidth || !canvas.clientHeight) {
        scheduleFieldRetry();
        return false;
      }
      if (fieldRaf) return true;
      fieldLastTime = 0;
      fieldRaf = requestAnimationFrame(fieldFrame);
      return true;
    }

    function stopField(save) {
      if (fieldRaf) cancelAnimationFrame(fieldRaf);
      fieldRaf = 0;
      if (fieldRetry) { clearTimeout(fieldRetry); fieldRetry = 0; }
      if (!fieldState) return;
      for (var i = 0; i < fieldState.count; i++) {
        fieldState.vx[i] = 0;
        fieldState.vy[i] = 0;
      }
      if (save) {
        nodes.forEach(rememberNodePosition);
        saveSidecar();
      }
    }

    function fieldRebaseAnchors(onlyNodes) {
      var st = fieldState;
      if (!st || st.count !== nodes.length) return;
      var only = null;
      if (Array.isArray(onlyNodes)) {
        only = Object.create(null);
        onlyNodes.forEach(function (node) {
          if (node) only[node.id] = true;
        });
      }
      for (var i = 0; i < st.count; i++) {
        var node = nodes[i];
        st.x[i] = node.x;
        st.y[i] = node.y;
        st.vx[i] = 0;
        st.vy[i] = 0;
        /* 只有用户真正拖动/跟随的节点才重设锚点；被橡皮筋带动的邻居保留旧锚点，
           松手后回弹，避免一次次拖动把整棵树越拉越紧。 */
        if (!only || only[node.id]) {
          st.anchorX[i] = node.x;
          st.anchorY[i] = node.y;
        }
      }
      fieldRecalcBranchHomes(st, true);
    }
    function toScreen(n) {
      return {
        x: view.x + n.x * view.scale,
        y: view.y + n.y * view.scale,
        w: n.w * view.scale,
        h: n.h * view.scale
      };
    }
    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    /* 按节点形状追加子路径（不 beginPath）；供 even-odd 裁剪收集轮廓。 */
    function shapeSubpath(shape, cx, cy, w, h, r) {
      var hw = w / 2, hh = h / 2;
      if (shape === 'diamond') {
        ctx.moveTo(cx, cy - hh);
        ctx.lineTo(cx + hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx - hw, cy);
        ctx.closePath();
        return;
      }
      if (shape === 'circle') {
        ctx.moveTo(cx + hw, cy);
        ctx.ellipse(cx, cy, hw, hh, 0, 0, Math.PI * 2);
        ctx.closePath();
        return;
      }
      if (shape === 'triangle') {
        ctx.moveTo(cx, cy - hh);
        ctx.lineTo(cx + hw, cy + hh);
        ctx.lineTo(cx - hw, cy + hh);
        ctx.closePath();
        return;
      }
      roundRectSubpath(cx - hw, cy - hh, w, h, r);
    }
    function shapePath(shape, cx, cy, w, h, r) {
      ctx.beginPath();
      shapeSubpath(shape, cx, cy, w, h, r);
    }
    /* 只追加子路径、不重置当前路径；供 even-odd 裁剪一次收集所有节点轮廓。 */
    function roundRectSubpath(x, y, w, h, r) {
      var rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
    function sampleCubic(x0, y0, x1, y1, x2, y2, x3, y3, steps) {
      var pts = [];
      for (var i = 0; i <= steps; i++) {
        var t = i / steps, u = 1 - t;
        pts.push({
          x: u*u*u*x0 + 3*u*u*t*x1 + 3*u*t*t*x2 + t*t*t*x3,
          y: u*u*u*y0 + 3*u*u*t*y1 + 3*u*t*t*y2 + t*t*t*y3
        });
      }
      return pts;
    }
    function nodeScreenBox(n) {
      var hw = Math.max(6, n.w * view.scale / 2);
      var hh = Math.max(6, n.h * view.scale / 2);
      var radius = n.style && n.style.radius ? n.style.radius : 0;
      return {
        x: view.x + n.x * view.scale,
        y: view.y + n.y * view.scale,
        hw: hw, hh: hh,
        r: Math.max(0, Math.min(radius, hw, hh))
      };
    }
    function roundedBoxSdf(px, py, hw, hh, r) {
      var qx = Math.abs(px) - (hw - r);
      var qy = Math.abs(py) - (hh - r);
      var outside = Math.sqrt(Math.max(qx, 0) * Math.max(qx, 0) + Math.max(qy, 0) * Math.max(qy, 0));
      return Math.min(Math.max(qx, qy), 0) + outside - r;
    }
    /* 节点形状的隐式方程：<0 在内部，0 是边界；用于命中测试和边锚点求交。 */
    function shapeSdf(shape, px, py, hw, hh, r) {
      if (shape === 'diamond') return Math.abs(px) / hw + Math.abs(py) / hh - 1;
      if (shape === 'circle') return Math.sqrt((px / hw) * (px / hw) + (py / hh) * (py / hh)) - 1;
      if (shape === 'triangle') {
        var norm = Math.sqrt(4 * hh * hh + hw * hw);
        /* 顶点朝上：(0,-hh)、(hw,hh)、(-hw,hh)；两条斜边方程取负号保证内部 < 0。 */
        return Math.max(
          (2 * hh * px - hw * py - hw * hh) / norm,
          (-2 * hh * px - hw * py - hw * hh) / norm,
          py - hh
        );
      }
      return roundedBoxSdf(px, py, hw, hh, r);
    }
    /* 以节点中心为起点朝对端作射线，二分找到形状边界，再沿法线外移 gap。 */
    function shapeBoundaryPoint(shape, box, towardX, towardY, gap) {
      var dx = towardX - box.x, dy = towardY - box.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      var ux = len > 0.01 ? dx / len : 1;
      var uy = len > 0.01 ? dy / len : 0;
      var lo = 0;
      var hi = Math.max(box.hw, box.hh) * 2 + 60;
      for (var i = 0; i < 32; i++) {
        var mid = (lo + hi) / 2;
        if (shapeSdf(shape, ux * mid, uy * mid, box.hw, box.hh, box.r) < 0) lo = mid;
        else hi = mid;
      }
      var bx = ux * (lo + hi) / 2, by = uy * (lo + hi) / 2;
      var eps = Math.max(0.5, Math.sqrt(bx * bx + by * by) * 0.01);
      var gx = shapeSdf(shape, bx + eps, by, box.hw, box.hh, box.r) -
               shapeSdf(shape, bx - eps, by, box.hw, box.hh, box.r);
      var gy = shapeSdf(shape, bx, by + eps, box.hw, box.hh, box.r) -
               shapeSdf(shape, bx, by - eps, box.hw, box.hh, box.r);
      var gl = Math.sqrt(gx * gx + gy * gy);
      if (gl > 1e-6) { gx /= gl; gy /= gl; } else { gx = ux; gy = uy; }
      return { x: box.x + bx + gx * gap, y: box.y + by + gy * gap };
    }
    function nodeContainsPoint(shape, sx, sy, w, h, r, px, py) {
      return shapeSdf(shape, px - sx, py - sy, Math.max(4, w / 2), Math.max(4, h / 2), r) <= 0;
    }
    /* 边端点贴着节点边框滑动：按节点形状求交，再沿法线外移 gap。 */
    var EDGE_ANCHOR_GAP = 3;
    function nodeAnchorPoint(n, towardX, towardY) {
      var box = nodeScreenBox(n);
      return shapeBoundaryPoint(nodeShapeOf(n), box, towardX, towardY, EDGE_ANCHOR_GAP);
    }
    function edgeBendSign(e) {
      return e && e.bend === -1 ? -1 : 1;
    }
    function cubicPoint(p0, p1, p2, p3, t) {
      var u = 1 - t;
      return {
        x: u*u*u*p0.x + 3*u*u*t*p1.x + 3*u*t*t*p2.x + t*t*t*p3.x,
        y: u*u*u*p0.y + 3*u*u*t*p1.y + 3*u*t*t*p2.y + t*t*t*p3.y
      };
    }
    function splitCubic(p0, p1, p2, p3, t) {
      function lerp(a, b) {
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
      var a = lerp(p0, p1);
      var b = lerp(p1, p2);
      var c = lerp(p2, p3);
      var d = lerp(a, b);
      var e = lerp(b, c);
      var f = lerp(d, e);
      return {
        left: [p0, a, d, f],
        right: [f, e, c, p3]
      };
    }
    function insideNodeBox(box, p) {
      /* 留 0.8px 余量，端点略在描边外，避免箭头/线条被节点填充盖住。 */
      return roundedBoxSdf(p.x - box.x, p.y - box.y, box.hw, box.hh, box.r) <= 0.8;
    }
    /* 贝塞尔两端都从节点中心附近开始；先采样找到曲线第一次离开源节点、
       最后一次进入目标节点的参数 t，再用 de Casteljau 裁出中间段。 */
    function clipCubicToNodes(a, b, p0, p1, p2, p3) {
      var boxA = nodeScreenBox(a);
      var boxB = nodeScreenBox(b);
      var steps = 24;
      var t0 = null, t1 = null;
      for (var i = 1; i <= steps; i++) {
        var t = i / steps;
        var p = cubicPoint(p0, p1, p2, p3, t);
        if (!insideNodeBox(boxA, p)) {
          var lo = (i - 1) / steps, hi = t;
          for (var j = 0; j < 18; j++) {
            var mid = (lo + hi) / 2;
            if (insideNodeBox(boxA, cubicPoint(p0, p1, p2, p3, mid))) lo = mid;
            else hi = mid;
          }
          t0 = hi;
          break;
        }
      }
      for (var k = steps - 1; k >= 0; k--) {
        var u = k / steps;
        var q = cubicPoint(p0, p1, p2, p3, u);
        if (!insideNodeBox(boxB, q)) {
          var lo2 = u, hi2 = (k + 1) / steps;
          for (var m = 0; m < 18; m++) {
            var mid2 = (lo2 + hi2) / 2;
            if (insideNodeBox(boxB, cubicPoint(p0, p1, p2, p3, mid2))) hi2 = mid2;
            else lo2 = mid2;
          }
          t1 = hi2;
          break;
        }
      }
      if (t0 === null || t1 === null || !(t0 < t1) || t1 <= 0.0001) return null;
      var byEnd = splitCubic(p0, p1, p2, p3, t1);
      var left = byEnd.left;
      var ratio = t0 / t1;
      var clipped = splitCubic(left[0], left[1], left[2], left[3], ratio).right;
      return { p0: clipped[0], p1: clipped[1], p2: clipped[2], p3: clipped[3] };
    }
    function recordCurve(e,x0,y0,x1,y1,x2,y2,x3,y3) {
      const values=e._shape || (e._shape=new Float64Array(8));
      values[0]=x0;values[1]=y0;values[2]=x1;values[3]=y1;
      values[4]=x2;values[5]=y2;values[6]=x3;values[7]=y3;
      e._drawn=true;
    }
    function pointSamples(e) {
      if(!e._drawn) return null;
      if(!e._pts) e._pts=sampleCubic(...e._shape,e.from===e.to?.id?18:16);
      return e._pts;
    }
    function edgeAt(p) {
      var best = null, bestDist = 6;
      visibleEdges.forEach(function (e) {
        const r=e._shape;
        if (!e._drawn || Math.min(r[0],r[2],r[4],r[6])>p.x+bestDist ||
            Math.max(r[0],r[2],r[4],r[6])<p.x-bestDist ||
            Math.min(r[1],r[3],r[5],r[7])>p.y+bestDist ||
            Math.max(r[1],r[3],r[5],r[7])<p.y-bestDist) return;
        pointSamples(e);
        for (var i = 1; i < e._pts.length; i++) {
          var a = e._pts[i - 1], b = e._pts[i];
          var dx = b.x - a.x, dy = b.y - a.y;
          var len = dx*dx + dy*dy;
          var t = len ? ((p.x - a.x)*dx + (p.y - a.y)*dy) / len : 0;
          t = Math.max(0, Math.min(1, t));
          var qx = a.x + t*dx, qy = a.y + t*dy;
          var d = Math.sqrt((p.x-qx)*(p.x-qx) + (p.y-qy)*(p.y-qy));
          if (d < bestDist) { bestDist = d; best = e; }
        }
      });
      return best;
    }
    function edgeElasticStraighten(e, a, b) {
      if (!elasticEnabled || !e || e.tree || a === b) return 0;
      var base = Number(e._elasticBase);
      if (!isFinite(base) || base <= 0) return 0;
      var dx = b.x - a.x, dy = b.y - a.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var start = base * 1.02;
      var end = base * 1.45;
      if (end <= start || dist <= start) return 0;
      return Math.max(0, Math.min(1, (dist - start) / (end - start)));
    }
    function edgeMatrixTypeOf(node) {
      var type = displayNodeType(node);
      return type || 'misc';
    }
    function edgeTaperFactor(n) {
      if (edgeStyle !== 'taper' || !n) return 1;
      var depth = Number(n.depth);
      if (!isFinite(depth) || depth <= 0) depth = Number(n.headingLevel) || 1;
      /* 指数衰减：每深一层乘以 edgeTaperRatio（默认 0.6），下限 12%。 */
      return Math.max(0.12, Math.pow(edgeTaperRatio, Math.max(0, depth - 1)));
    }
    function edgeWidthFor(e, active, b) {
      var base = edgeBaseWidth;
      var w = active
        ? base * 1.5
        : (e.promoted ? base * 0.75 : Math.max(0.9, base * Math.min(1, view.scale + 0.35)));
      w *= edgeTaperFactor(b);
      return Math.max(0.35, w);
    }
    // Crop distant Bézier hulls before dashing. Subdivision retains the
    // exact cubic, including links whose two endpoints lie off-screen.
    function strokeCurve(pen,x0,y0,x1,y1,x2,y2,x3,y3) {
      if(pen.curve) return pen.curve(x0,y0,x1,y1,x2,y2,x3,y3);
      const margin=18;
      const span=Math.max(Math.abs(x0-x3),Math.abs(y0-y3),Math.abs(x1-x2),Math.abs(y1-y2));
      pen.beginPath();
      if(span<Math.max(width,height,900)*2.5) {
        pen.moveTo(x0,y0);pen.bezierCurveTo(x1,y1,x2,y2,x3,y3);
        pen.stroke();return true;
      }
      var active=false,last=null;
      function visit(a,b,c,d,depth) {
        const left=Math.min(a.x,b.x,c.x,d.x),top=Math.min(a.y,b.y,c.y,d.y);
        const right=Math.max(a.x,b.x,c.x,d.x),bottom=Math.max(a.y,b.y,c.y,d.y);
        if(left>width+margin||right< -margin||top>height+margin||bottom< -margin) return;
        if(depth<28 && Math.max(right-left,bottom-top)>Math.max(320,width,height)) {
          const p=splitCubic(a,b,c,d,.5);
          visit(...p.left,depth+1);visit(...p.right,depth+1);
        } else {
          if(a!==last) pen.moveTo(a.x,a.y);
          pen.bezierCurveTo(b.x,b.y,c.x,c.y,d.x,d.y);
          active=true;last=d;
        }
      }
      visit({x:x0,y:y0},{x:x1,y:y1},{x:x2,y:y2},{x:x3,y:y3},0);
      if(active) pen.stroke();
      return active;
    }
    function drawEdge(e,ctx,start,end) {
      var a = start || nodeById(e.from), b = end || nodeById(e.to && e.to.id);
      if (!a || !b) return;
      var sx = view.x + a.x * view.scale, sy = view.y + a.y * view.scale;
      var tx = view.x + b.x * view.scale, ty = view.y + b.y * view.scale;
      var active = focusEdges[e.id] === true;
      var dimmed = hover && !active;
      if (a === b) {
        /* 自环边：普通两节点曲线在 from === to 时退化到节点边框上，必须
           单独画一段从节点右侧绕出的回环，否则“指向自己的边”不可见。 */
        var hw = Math.max(12, a.w * view.scale / 2);
        var hh = Math.max(10, a.h * view.scale / 2);
        var lane = (e._lane || 0) * 9;
        var out = Math.max(34, Math.min(150, (hw + hh) * 0.72 + 28)) + Math.abs(lane) * 0.8;
        var x0 = sx + hw + 1;
        var yA = sy - hh * 0.34;
        var yB = sy + hh * 0.34;
        var c1x = x0 + out, c1y = sy - hh - out * 0.92;
        var c2x = x0 + out, c2y = sy + hh + out * 0.92;
        ctx.save();
        ctx.globalAlpha = dimmed ? 0.14 : (e.explicit ? 1 : 0.72);
        ctx.strokeStyle = edgeColorFor(e);
        ctx.lineWidth = active ? 2.6 : (e.explicit ? 1.9 : 1.1);
        ctx.setLineDash(e.explicit ? [] : [4, 4]);
        if(!strokeCurve(ctx,x0,yA,c1x,c1y,c2x,c2y,x0,yB)) {ctx.restore();return;}
        recordCurve(e,x0,yA,c1x,c1y,c2x,c2y,x0,yB);
        ctx.setLineDash([]);
        if (e.explicit || e.auto) {
          var loopAngle = Math.atan2(yB - c2y, x0 - c2x);
          if(ctx.arrow) {ctx.arrow(x0,yB,loopAngle);ctx.restore();return;}
          ctx.fillStyle = edgeColorFor(e);
          ctx.beginPath();
          ctx.moveTo(x0, yB);
          ctx.lineTo(x0 - Math.cos(loopAngle - 0.42) * 8, yB - Math.sin(loopAngle - 0.42) * 8);
          ctx.lineTo(x0 - Math.cos(loopAngle + 0.42) * 8, yB - Math.sin(loopAngle + 0.42) * 8);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        return;
      }
      /* 所有边都从节点边框出发，端点随两节点相对位置沿圆角边框滑动。 */
      var isTreeEdge = !!e.tree;
      var pa = start ? {x:sx,y:sy} : nodeAnchorPoint(a, tx, ty);
      var pb = end ? {x:tx,y:ty} : nodeAnchorPoint(b, sx, sy);
      var sx1 = pa.x, sy1 = pa.y, tx1 = pb.x, ty1 = pb.y;
      var dx = tx1 - sx1, dy = ty1 - sy1;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var ux = dist > 0.001 ? dx / dist : 1;
      var uy = dist > 0.001 ? dy / dist : 0;
      var lane = (e._lane || 0) * 9;
      var c1x, c1y, c2x, c2y;
      if (isTreeEdge) {
        /* 树边保留“中间竖直、两端水平”的 S 形走线。 */
        var midx = (sx1 + tx1) / 2;
        c1x = midx; c1y = sy1;
        c2x = midx; c2y = ty1;
      } else {
        var bow = isFinite(e._bow) ? Number(e._bow) : 0;
        if (e.explicit) {
          /* 手动连接默认有可见弯曲；右键可翻转方向、调整曲率。 */
          var base = (isFinite(e.curvature) && Number(e.curvature) > 0)
            ? Number(e.curvature)
            : Math.max(20, Math.min(52, dist * 0.12));
          bow = edgeBendSign(e) * base;
        }
        if(start || end) bow=0;
        else bow *= 1 - edgeElasticStraighten(e, a, b);
        var offset = lane + bow;
        var k = Math.max(12, Math.min(220, dist * 0.32));
        c1x = sx1 + ux * k - uy * offset;
        c1y = sy1 + uy * k + ux * offset;
        c2x = tx1 - ux * k - uy * offset;
        c2y = ty1 - uy * k + ux * offset;
      }
      ctx.save();
      var sem = edgeSemanticStyle(e, active);
      if (sem) {
        /* 语义模式：编号/关系决定颜色与线型，不再依赖连线矩阵。 */
        ctx.globalAlpha = dimmed ? 0.14 : sem.alpha;
        ctx.strokeStyle = sem.color;
        ctx.lineWidth = sem.width;
        ctx.setLineDash(sem.dash ? [sem.dash, sem.gap] : []);
      } else {
        ctx.globalAlpha = dimmed ? (isTreeEdge ? 0.16 : 0.14) : (isTreeEdge ? 0.9 : 1);
        /* 边色统一由连线关系矩阵决定；虚线/透明只表达连接类型。 */
        ctx.strokeStyle = edgeColorFor(e);
        ctx.lineWidth = isTreeEdge
          ? edgeWidthFor(e, active, b)
          : Math.max(0.4, active ? 2.6 : (e.explicit ? 1.9 : 1.1));
        if (isTreeEdge) {
          if (e.promoted) ctx.setLineDash([5, 4]);
          else ctx.setLineDash([]);
        } else {
          ctx.setLineDash(e.explicit ? [] : [4, 4]);
        }
      }
      if(e._trunk) ctx.lineWidth*=1.35;
      if(!strokeCurve(ctx,sx1,sy1,c1x,c1y,c2x,c2y,tx1,ty1)) {ctx.restore();return;}
      recordCurve(e,sx1,sy1,c1x,c1y,c2x,c2y,tx1,ty1);
      ctx.setLineDash([]);
      var drawArrow = sem ? sem.arrow : (!isTreeEdge && (e.explicit || e.auto));
      if (drawArrow && !end) {
        var angle = Math.atan2(ty1 - c2y, tx1 - c2x);
        if(ctx.arrow) {ctx.arrow(tx1,ty1,angle);ctx.restore();return;}
        ctx.fillStyle = sem ? sem.color : edgeColorFor(e);
        ctx.beginPath();
        ctx.moveTo(tx1, ty1);
        ctx.lineTo(tx1 - Math.cos(angle - 0.42) * 8, ty1 - Math.sin(angle - 0.42) * 8);
        ctx.lineTo(tx1 - Math.cos(angle + 0.42) * 8, ty1 - Math.sin(angle + 0.42) * 8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    /* ---------- PixiJS / WebGL renderer ---------- */
    var pixiApp = null;
    var pixiWorld = null;
    var curveBatch=null,curveUnsupported=false;
    var pixiOverlaySig='',sceneFrame=0,curveCanvas=null;
    var visibleGraphNodes=[],visibleEdges=[];
    var pixiNodeLayer = null;
    var pixiNodeViews = Object.create(null);
    var pixiReady = false;
    var pixiFailed = false;
    var pixiLoading = false;
    var pixiSpatial = null;
    var pixiSpatialDirty = false;
    var pixiSpatialSuspended = false;
    var pixiQuerySeq = 0;
    var PIXI_SPATIAL_CELL = 512;

    function pixiColor(value, fallback, fallbackAlpha) {
      var color = fallback == null ? 0x415a77 : fallback;
      var alpha = fallbackAlpha == null ? 1 : fallbackAlpha;
      var text = String(value == null ? '' : value).trim();
      if (text.charAt(0) === '#') {
        var hex = text.slice(1);
        if (hex.length === 3) hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
        if (/^[0-9a-f]{6}$/i.test(hex)) color = parseInt(hex, 16);
        return { color: color, alpha: alpha };
      }
      var m = text.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
      if (m) {
        color = (parseInt(m[1], 10) << 16) | (parseInt(m[2], 10) << 8) | parseInt(m[3], 10);
        if (m[4] != null) alpha = Number(m[4]);
      }
      return { color: color, alpha: alpha };
    }

    function pixiInit() {
      if (pixiReady || pixiFailed) return pixiReady;
      if (!window.PIXI && SF.features && webglCanvas) {
        if (!pixiLoading && canvas.offsetParent !== null) {
          pixiLoading = true;
          SF.features.load('graph').then(function () {
            pixiFailed = !window.PIXI;
            if (canvas.isConnected) scheduleDraw();
          }, function () { pixiFailed = true; });
        }
        return false;
      }
      if (!window.PIXI || !webglCanvas) { pixiFailed = true; return false; }
      try {
        var pw = Math.max(1, width || wrap.clientWidth || 1);
        var ph = Math.max(1, height || wrap.clientHeight || 1);
        dpr = window.devicePixelRatio || 1;
        pixiApp = new PIXI.Application({
          view: webglCanvas,
          width: pw,
          height: ph,
          backgroundAlpha: 0,
          antialias: true,
          autoDensity: true,
          resolution: Math.max(1, dpr),
          autoStart: false,
          powerPreference: 'high-performance'
        });
        pixiApp.ticker.stop();
        pixiApp.stage.eventMode = 'none';
        pixiWorld = new PIXI.Container();
        pixiNodeLayer = new PIXI.Container();
        pixiWorld.addChild(pixiNodeLayer);
        pixiApp.stage.addChild(pixiWorld);
        pixiApp.renderer.resize(pw, ph);
        pixiReady = true;
        webglCanvas.style.display = 'block';
        return true;
      } catch (err) {
        pixiReady = false;
        pixiFailed = true;
        if (webglCanvas) webglCanvas.style.display = 'none';
        if (pixiApp) {
          try { pixiApp.destroy(true); } catch (e) {}
        }
        pixiApp = null;
        return false;
      }
    }

    function pixiDpr() {
      return Math.max(1, window.devicePixelRatio || 1);
    }
    function pixiResize() {
      if (!pixiReady) return;
      try {
        var w = Math.max(1, width || wrap.clientWidth || 1);
        var h = Math.max(1, height || wrap.clientHeight || 1);
        var nextDpr = pixiDpr();
        if (pixiApp.renderer.resolution !== nextDpr) pixiApp.renderer.resolution = nextDpr;
        if(pixiApp.renderer.screen.width!==w || pixiApp.renderer.screen.height!==h ||
            pixiApp.renderer.view.width!==Math.round(w*nextDpr)) pixiApp.renderer.resize(w,h);
      } catch (e) {}
    }

    function pixiViewportGraphBounds(marginPx) {
      var scale = Math.max(0.01, view.scale || 1);
      var m = (marginPx == null ? 140 : marginPx) / scale;
      return {
        x0: (-view.x) / scale - m,
        y0: (-view.y) / scale - m,
        x1: (width - view.x) / scale + m,
        y1: (height - view.y) / scale + m
      };
    }

    function pixiSpatialKeys(minX, minY, maxX, maxY) {
      var cell = PIXI_SPATIAL_CELL;
      var x0 = Math.floor(minX / cell);
      var y0 = Math.floor(minY / cell);
      var x1 = Math.floor(maxX / cell);
      var y1 = Math.floor(maxY / cell);
      var keys = [];
      for (var x = x0; x <= x1; x++) {
        for (var y = y0; y <= y1; y++) keys.push(x + ',' + y);
      }
      return keys;
    }

    function pixiSpatialAddNode(n) {
      if (!pixiSpatial) return;
      var keys = pixiSpatialKeys(
        n.x - n.w / 2, n.y - n.h / 2, n.x + n.w / 2, n.y + n.h / 2
      );
      keys.forEach(function (key) {
        var arr = pixiSpatial.nodes.get(key);
        if (!arr) { arr = []; pixiSpatial.nodes.set(key, arr); }
        arr.push(n);
      });
      n._pixiSpatialCells = keys;
      n._cellX=Math.floor((n.x-n.w/2)/PIXI_SPATIAL_CELL);n._cellY=Math.floor((n.y-n.h/2)/PIXI_SPATIAL_CELL);
      n._cellRight=Math.floor((n.x+n.w/2)/PIXI_SPATIAL_CELL);n._cellBottom=Math.floor((n.y+n.h/2)/PIXI_SPATIAL_CELL);
    }

    function pixiSpatialRemoveNode(n) {
      if (!pixiSpatial || !n._pixiSpatialCells) return;
      n._pixiSpatialCells.forEach(function (key) {
        var arr = pixiSpatial.nodes.get(key);
        if (!arr) return;
        var at = arr.indexOf(n);
        if (at >= 0) arr.splice(at, 1);
        if (!arr.length) pixiSpatial.nodes.delete(key);
      });
      n._pixiSpatialCells = null;
    }

    function pixiSpatialReindexNode(n) {
      if (!pixiSpatial) return;
      const cell=PIXI_SPATIAL_CELL;
      if(n._cellX===Math.floor((n.x-n.w/2)/cell) && n._cellY===Math.floor((n.y-n.h/2)/cell) &&
          n._cellRight===Math.floor((n.x+n.w/2)/cell) && n._cellBottom===Math.floor((n.y+n.h/2)/cell)) return;
      pixiSpatialRemoveNode(n);
      pixiSpatialAddNode(n);
    }

    function pixiSpatialBuild() {
      if(nodes.length<200) {pixiSpatial=null;return;}
      var spatial = {
        nodes: new Map(),
        adjacency: Object.create(null),
        explicitEdges: []
      };
      pixiSpatial = spatial;
      nodes.forEach(function (n,i) { n._graphIndex=i;pixiSpatialAddNode(n); });
      edges.forEach(function (e) {
        var a = nodeById(e.from), b = nodeById(e.to && e.to.id);
        if (!a || !b) return;
        (spatial.adjacency[a.id] = spatial.adjacency[a.id] || []).push(e);
        if (b !== a) (spatial.adjacency[b.id] = spatial.adjacency[b.id] || []).push(e);
        if (e.explicit) spatial.explicitEdges.push(e);
      });
      pixiSpatialDirty = false;
    }

    function pixiUseSpatial() {
      return !!(pixiSpatial && !pixiSpatialSuspended && nodes.length > 200);
    }

    function pixiSpatialQueryNodes(bounds) {
      var out = [];
      var token = ++pixiQuerySeq;
      var cell = PIXI_SPATIAL_CELL;
      var x0 = Math.floor(bounds.x0 / cell);
      var y0 = Math.floor(bounds.y0 / cell);
      var x1 = Math.floor(bounds.x1 / cell);
      var y1 = Math.floor(bounds.y1 / cell);
      for (var x = x0; x <= x1; x++) {
        for (var y = y0; y <= y1; y++) {
          var arr = pixiSpatial.nodes.get(x + ',' + y);
          if (!arr) continue;
          for (var i = 0; i < arr.length; i++) {
            var n = arr[i];
            if (n._pixiQueryToken === token) continue;
            n._pixiQueryToken = token;
            out.push(n);
          }
        }
      }
      return out;
    }

    function pixiEdgeInViewport(e, a, b, bounds) {
      var pad = Math.max(a.w || 0, b.w || 0, a.h || 0, b.h || 0) / 2 + 220;
      pad += Math.abs(Number(e._lane) || 0) * 9;
      pad += Math.abs(Number(e._bow) || 0);
      pad += Math.abs(Number(e.curvature) || 0);
      var minX = Math.min(a.x, b.x) - pad;
      var maxX = Math.max(a.x, b.x) + pad;
      var minY = Math.min(a.y, b.y) - pad;
      var maxY = Math.max(a.y, b.y) + pad;
      return !(maxX < bounds.x0 || minX > bounds.x1 || maxY < bounds.y0 || minY > bounds.y1);
    }

    function pixiEnsureNode(n) {
      var p = pixiNodeViews[n.id];
      if (p) return p;
      var container = new PIXI.Container();
      var bg = new PIXI.Graphics();
      var label = new PIXI.Text('', {
        fontFamily: '"Segoe UI","Microsoft YaHei",sans-serif',
        fontSize: 12,
        fontWeight: '600',
        fill: 0xffffff,
        align: 'center'
      });
      label.anchor.set(0.5);
      label.resolution = Math.min(3, Math.max(1.5, (window.devicePixelRatio || 1) * 2));
      container.addChild(bg);
      container.addChild(label);
      pixiNodeLayer.addChild(container);
      p = { container: container, bg: bg, label: label, sig: '', labelSig: '' };
      pixiNodeViews[n.id] = p;
      return p;
    }

    function pixiNodeStyle(n, p) {
      var isRoot = n.id === rootId;
      var isXref = !!n.xref;
      var isDoc = displayNodeType(n) === 'doc';
      var color = nodeColor(n);
      var style = n.style || nodeStyle(n);
      var fill = nodeFillColor(n, isDoc, isRoot);
      var textColor = nodeInk(fill, isRoot && !n.missing ? '#fffaf0' : color);
      var borderAlpha = n.type === 'heading' && style.level <= 2 ? 0.72 : (isDoc && !isRoot ? 0.62 : 0.5);
      return {
        isRoot: isRoot, isDoc: isDoc, isXref: isXref, color: color, fill: fill, textColor: textColor,
        style: style, borderAlpha: borderAlpha
      };
    }

    function pixiShapePath(g, shape, w, h, r) {
      if (shape === 'diamond') g.drawPolygon([0, -h / 2, w / 2, 0, 0, h / 2, -w / 2, 0]);
      else if (shape === 'circle') g.drawEllipse(0, 0, w / 2, h / 2);
      else if (shape === 'triangle') g.drawPolygon([0, -h / 2, w / 2, h / 2, -w / 2, h / 2]);
      else g.drawRoundedRect(-w / 2, -h / 2, w, h, r);
    }
    function pixiDrawNodeBg(n, p, st) {
      var g = p.bg;
      var style = st.style;
      var w = n.w, h = n.h, r = Math.max(0, style.radius || 0);
      var shape = style.shape || nodeShapeOf(n);
      var color = pixiColor(st.color, 0x415a77, 1).color;
      g.clear();
      if (!st.isDoc) {
        g.beginFill(0x3c2d1e, 0.10);
        pixiShapePath(g, shape, w, h, r);
        g.endFill();
      }
      g.beginFill(pixiColor(st.fill, 0xfbfcfc, 1).color, 1);
      pixiShapePath(g, shape, w, h, r);
      g.endFill();
      if (!st.isDoc && style.border) {
        g.lineStyle({ width: Math.max(0.4, style.border / Math.max(0.01, view.scale)), color: color, alpha: st.borderAlpha, join: 'round' });
        pixiShapePath(g, shape, w, h, r);
      } else if (st.isDoc && !st.isRoot) {
        g.lineStyle({ width: Math.max(0.5, 1.2 / Math.max(0.01, view.scale)), color: color, alpha: 0.62 });
        pixiShapePath(g, shape, w, h, r);
      }
      if (st.isXref) {
        /* 来自其他文档的节点：右上角加一个小角标，弥补 Pixi 不能用虚线边框。 */
        g.beginFill(color, 0.82);
        g.drawCircle(w / 2 - 4 / Math.max(0.4, view.scale), -h / 2 + 4 / Math.max(0.4, view.scale), Math.max(1.6, 2.4 / Math.max(0.4, view.scale)));
        g.endFill();
      }
      if (!st.isDoc && style.bar && shape === 'rect') {
        g.beginFill(color, 1);
        g.drawRoundedRect(-w / 2 + 3, -h / 2 + 4, style.bar, Math.max(2, h - 8), 1.5);
        g.endFill();
      }
      if (hover === n) {
        g.lineStyle({ width: 2 / Math.max(0.01, view.scale), color: color, alpha: 1, join: 'round' });
        pixiShapePath(g, shape, w + 4, h + 4, r + 2);
      }
    }

    function pixiUpdateNode(n) {
      var s = toScreen(n);
      n._s = s;
      var existing = pixiNodeViews[n.id];
      var p = existing || pixiEnsureNode(n);
      var st = pixiNodeStyle(n, p);
      var shape = st.style.shape || nodeShapeOf(n);
      var sig = [
        n.id, n.title, n.icon, n.missing ? 1 : 0, n.w, n.h, shape,
        st.style.font, st.style.weight, st.style.radius, st.style.border, st.style.bar,
        st.color, st.fill, st.textColor, hover === n ? 1 : 0,
        Math.round(view.scale * 1000)
      ].join('|');
      if (p.sig !== sig) {
        pixiDrawNodeBg(n, p, st);
        p.sig = sig;
      }
      var labelSig = [n.icon, n.label, st.style.font, st.style.weight, st.textColor, shape, n.w, n.h].join('|');
      if (p.labelSig !== labelSig) {
        if (shape !== 'rect') {
          /* 非矩形节点只保留类型图标，避免文字把图形撑变形。 */
          p.label.text = String(n.icon || '•').trim() || '•';
          p.label.style.fontSize = Math.max(1, Math.min(n.w, n.h) * 0.4);
          p.label.style.fontWeight = '600';
          p.label.y = shape === 'triangle' ? n.h * 0.08 : 0;
        } else {
          p.label.text = String(n.icon || '') + String(n.label || '');
          p.label.style.fontSize = Math.max(1, st.style.font);
          p.label.style.fontWeight = String(st.style.weight);
          p.label.y = 0;
        }
        p.label.style.fill = pixiColor(st.textColor, 0x415a77, 1).color;
        p.labelSig = labelSig;
      }
      /* 大图缩到总览比例时，上千个文字精灵是主要开销；文字在这个比例下
         已经不可读，只在悬停/聚焦节点上保留，放大后自动恢复。 */
      p.label.visible = !(nodes.length >= 1200 && view.scale < 0.18 && hover !== n);
      p.container.position.set(n.x, n.y);
      p.container.alpha = (hover && !focusNodes[n.id]) ? 0.18 : 1;
      p.container.visible = true;
    }

    // Curves are rasterised by WebView2 into a separate backing canvas at
    // device resolution. The old Graphics path allocated a WebGL sub-path
    // per dash, including kilometres of invisible edges outside the view.
    function paintEdges(pen) {
      const bounds=pixiViewportGraphBounds(30);
      const layers=[[],[],[]];
      pen.lineCap='round';pen.lineJoin='round';
      for(const route of allRoutes) {
        const owner=route.owner,b=route.end,joint=route.joint;
        route.show=combineRoutes && !route.links.some(e=>focusEdges[e.id]===true);
        if(!route.show) continue;
        joint.x=owner.x+(b.x<owner.x?-1:1)*(owner.w/2+28);
        joint.y=owner.y+route.shift;
        if(pixiEdgeInViewport(route.stem,joint,b,bounds)) drawEdge(route.stem,pen,joint,null);
      }
      for(const e of edges) {
        e._pts=null;e._drawn=false;
        if(e.treeDuplicate) continue;
        const a=nodeById(e.from),b=e._route?.show?e._route.joint:nodeById(e.to?.id);
        if(!a || !b || !pixiEdgeInViewport(e,a,b,bounds)) continue;
        layers[e.explicit?2:e.tree?1:0].push(e);
      }
      visibleEdges=[];
      pen.lineCap='round';pen.lineJoin='round';
      for(const list of layers) for(const edge of list) {
        drawEdge(edge,pen,null,edge._route?.show?edge._route.joint:null);
        if(edge._drawn) visibleEdges.push(edge);
      }
    }
    function paintCurveLayer(batchOnly) {
      if((edges.length>=128 || nodes.length>=240) && !curveUnsupported && SF.graphCurves) {
        if(!curveBatch) {
          const layer=document.createElement('canvas');
          layer.setAttribute('aria-hidden','true');
          layer.id='kb-curves-gl';
          layer.style.pointerEvents='none';
          try {
            curveBatch=new SF.graphCurves.Batch(layer,pixiColor,scheduleDraw);
            webglCanvas.before(layer);
          } catch { curveUnsupported=true; }
        }
        if(curveBatch && !curveBatch.lost) {
          if(curveCanvas) curveCanvas.style.display='none';
          curveBatch.canvas.style.display='';
          curveBatch.begin(width,height,pixiDpr(),currentThemeColor('--paper','#fbf8f1'));
          paintEdges(curveBatch);
          curveBatch.end();
          return true;
        }
      }
      if(batchOnly) return false;
      if(curveBatch && curveBatch.canvas.style.display!=='none') {
        curveBatch.canvas.style.display='none';curveBatch.release();
      }
      if(!curveCanvas) {
        curveCanvas=document.createElement('canvas');
        curveCanvas.id='kb-curves';
        curveCanvas.setAttribute('aria-hidden','true');
        curveCanvas.style.pointerEvents='none';
        webglCanvas.before(curveCanvas);
      }
      curveCanvas.style.display='';
      const ratio=pixiDpr();
      const w=Math.round(width*ratio),h=Math.round(height*ratio);
      if(curveCanvas.width!==w || curveCanvas.height!==h) {
        curveCanvas.width=w;curveCanvas.height=h;
      }
      const pen=curveCanvas.getContext('2d');
      pen.setTransform(ratio,0,0,ratio,0,0);
      pen.fillStyle=currentThemeColor('--paper','#fbf8f1');
      pen.fillRect(0,0,width,height);
      paintEdges(pen);
    }
    function visibleNodes() {
      const bounds=pixiViewportGraphBounds(24);
      if(!fieldActive() && nodes.length>220 && (pixiSpatialDirty || !pixiSpatial)) pixiSpatialBuild();
      const cells=(bounds.x1-bounds.x0)*(bounds.y1-bounds.y0)/(PIXI_SPATIAL_CELL*PIXI_SPATIAL_CELL);
      const indexed=pixiUseSpatial() && cells<nodes.length*.6;
      const source=indexed?pixiSpatialQueryNodes(bounds):nodes;
      const visible=source.filter(n=>n.x+n.w/2>=bounds.x0 && n.x-n.w/2<=bounds.x1 &&
        n.y+n.h/2>=bounds.y0 && n.y-n.h/2<=bounds.y1);
      if(indexed) visible.sort((a,b)=>a._graphIndex-b._graphIndex);
      return visible;
    }
    function releaseView(id) {
      var p=pixiNodeViews[id];
      if(!p) return;
      delete pixiNodeViews[id];
      if(p.container?.parent) p.container.parent.removeChild(p.container);
      p.container?.destroy({children:true,texture:true,baseTexture:true});
    }
    function purgeViews(all) {
      for(const id of Object.keys(pixiNodeViews)) {
        if(all||!nodeMap[id]) releaseView(id);
      }
    }
    function pixiSyncNodes() {
      var frame=++sceneFrame, retained=0;
      visibleGraphNodes=visibleNodes();
      for(const n of visibleGraphNodes) {
        pixiUpdateNode(n);
        pixiNodeViews[n.id].frame=frame;
      }
      for(const id of Object.keys(pixiNodeViews)) {
        var p=pixiNodeViews[id];
        if(p.frame===frame) continue;
        if(!nodeMap[id] || frame-p.frame>45 || ++retained>240) releaseView(id);
        else p.container.visible=false;
      }
    }

    function pixiDrawOverlay() {
      dpr = pixiDpr();
      var hs = hover ? (hover.id + ':' + hover.x + ',' + hover.y + ',' + hover.w + ',' + hover.h) : '';
      var sig = [width, height, dpr, view.x, view.y, view.scale, hs,
        nodes.length, document.body.className].join('|');
      if (sig === pixiOverlaySig) return;
      pixiOverlaySig = sig;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      buttons = [];
      if (!nodes.length) { drawEmpty(); return; }
      drawToolbar();
      drawEmpty();
    }

    // Large scenes share a single WebGL buffer. Draw text in screen space on
    // the existing transparent canvas, without allocating one texture per label.
    function paintBatchedNodes() {
      dpr=pixiDpr();
      if (webglCanvas) webglCanvas.style.visibility='hidden';
      if (canvas.width!==Math.round(width*dpr) || canvas.height!==Math.round(height*dpr)) {
        canvas.width=Math.round(width*dpr);
        canvas.height=Math.round(height*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,width,height);
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.setLineDash([]);
      const gpu=curveBatch.glyphs,s=view.scale;
      const fonts=new Map();
      visibleGraphNodes=visibleNodes();
      gpu.reserve(visibleGraphNodes.length);
      let currentFont='',currentColor='',currentAlpha=1;
      ctx.globalAlpha=currentAlpha;
      for(const n of visibleGraphNodes) {
        const st=pixiNodeStyle(n),style=st.style,shape=style.shape||nodeShapeOf(n);
        const p=n._s=toScreen(n);
        const border=st.isDoc?(st.isRoot?0:1.2):style.border;
        const dim=hover && !focusNodes[n.id] ? .18 : 1;
        gpu.add(p,style,shape,s,curveBatch.color(st.color),curveBatch.color(st.fill),st.borderAlpha,border,dim);
        const fontSize=shape==='rect'?style.font:Math.min(n.w,n.h)*.4;
        const fontKey=fontSize*1000+style.weight;
        let font=fonts.get(fontKey);
        if(!font) {
          font=(shape==='rect'?style.weight:600)+' '+Math.max(.1,fontSize*s)+'px "Segoe UI","Microsoft YaHei",sans-serif';
          fonts.set(fontKey,font);
        }
        if(font!==currentFont) ctx.font=currentFont=font;
        if(st.textColor!==currentColor) ctx.fillStyle=currentColor=st.textColor;
        if(dim!==currentAlpha) ctx.globalAlpha=currentAlpha=dim;
        ctx.fillText(shape==='rect'?n.icon+n.label:(n.icon.trim()||'•'),p.x,p.y+(shape==='triangle'?p.h*.08:0));
        if(st.isXref) {
          ctx.save();ctx.fillStyle=st.color;
          ctx.beginPath();ctx.arc(p.x+p.w/2-4*s,p.y-p.h/2+4*s,Math.max(1.6,2.4*s),0,2*Math.PI);ctx.fill();ctx.restore();
        }
        if(hover===n) {
          ctx.save();ctx.lineWidth=2;ctx.strokeStyle=st.color;
          shapePath(shape,p.x,p.y,p.w+4,p.h+4,style.radius*s+2);
          ctx.stroke();ctx.restore();
        }
      }
      gpu.render(curveBatch,dpr);
      ctx.globalAlpha=1;
      pixiOverlaySig='';
      drawToolbar();
      drawEmpty();
    }
    function drawPixi() {
      if (!pixiReady || !width || !height) return;
      if (!pixiApp) return;
      if (pixiApp.renderer.screen.width !== Math.round(width) ||
          pixiApp.renderer.screen.height !== Math.round(height) ||
          pixiApp.renderer.resolution !== pixiDpr()) {
        pixiResize();
      }
      computeFocus();
      paintCurveLayer();
      pixiSyncNodes();
      pixiWorld.position.set(view.x, view.y);
      pixiWorld.scale.set(view.scale);
      try {
        pixiApp.render();
      } catch (e) {
        pixiReady = false;
        pixiFailed = true;
        if (webglCanvas) webglCanvas.style.display = 'none';
        drawCanvas();
        return;
      }
      pixiDrawOverlay();
    }

    function drawNode(n) {
      var s = toScreen(n);
      var color = nodeColor(n);
      var isRoot = n.id === rootId;
      var isXref = !!n.xref;
      var isDoc = displayNodeType(n) === 'doc';
      var style = n.style || nodeStyle(n);
      var shape = nodeShapeOf(n);
      var radius = Math.max(0, style.radius || 0) * view.scale;
      var nodeDimmed = hover && !focusNodes[n.id];
      var baseAlpha = nodeDimmed ? 0.18 : 1;
      var fill = nodeFillColor(n, isDoc, isRoot);
      ctx.save();
      ctx.globalAlpha = baseAlpha;
      ctx.shadowColor = 'rgba(60,45,30,.12)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      shapePath(shape, s.x, s.y, s.w, s.h, radius);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      var border = isDoc ? (isRoot ? 0 : 1.2) : (style.border != null ? style.border : 1);
      ctx.lineWidth = border;
      ctx.strokeStyle = color;
      ctx.globalAlpha = baseAlpha * (isDoc ? (isRoot ? 1 : 0.6) : (n.type === 'heading' && style.level <= 2 ? 0.72 : 0.5));
      if (border) {
        var dashed = n.missing || isXref || (isDoc && !isRoot);
        if (dashed) ctx.setLineDash(n.missing && !isDoc ? [5, 3] : [5, 4]);
        shapePath(shape, s.x, s.y, s.w, s.h, radius);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = baseAlpha;
      if (!isDoc && style.bar && shape === 'rect') {
        ctx.fillStyle = color;
        const scale=view.scale;
        roundRect(s.x - s.w / 2 + 3*scale, s.y - s.h / 2 + 4*scale, style.bar*scale, Math.max(.1,s.h - 8*scale), 1.5*scale);
        ctx.fill();
      }
      if (isXref) {
        /* 右上角小角标：提示这个节点来自其他文档。 */
        ctx.globalAlpha = baseAlpha * 0.82;
        ctx.fillStyle = color;
        ctx.font = '700 ' + Math.max(6, 10 * view.scale) + 'px "Segoe UI","Microsoft YaHei",sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText('↗', s.x + s.w / 2 - 3, s.y - s.h / 2 + 2);
        ctx.globalAlpha = baseAlpha;
      }
      if (hover === n) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        shapePath(shape, s.x, s.y, s.w + 4, s.h + 4, radius + 2);
        ctx.stroke();
      }
      if (n.authorInitials) {
        var badge = Math.max(7, 13 * view.scale);
        var bx = s.x + s.w / 2;
        var by = s.y - s.h / 2;
        ctx.globalAlpha = baseAlpha;
        ctx.beginPath();
        ctx.arc(bx, by, badge, 0, Math.PI * 2);
        ctx.fillStyle = n.authorColor || '#8b8b8b';
        ctx.fill();
        ctx.fillStyle = nodeInk(n.authorColor || '#8b8b8b','#ffffff');
        ctx.font = '600 ' + Math.max(5, badge) + 'px "Segoe UI","Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(n.authorInitials).slice(0, 2), bx, by + 0.5);
      }
      ctx.fillStyle = nodeInk(fill, isRoot && !n.missing ? '#fffaf0' : color);
      if (shape !== 'rect') {
        /* 非矩形节点只画类型图标，不放标题文字，保证图形比例稳定。 */
        var glyph = String(n.icon || '•').trim() || '•';
        var glyphSize = Math.max(0.1, Math.min(s.w, s.h) * 0.4);
        ctx.font = '600 ' + glyphSize + 'px "Segoe UI","Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glyph, s.x, s.y + (shape === 'triangle' ? s.h * 0.08 : 0));
        ctx.restore();
        n._s = s;
        return;
      }
      /* 文字与节点框使用同一个 view.scale，保证缩放时比例锁定。 */
      var fontSize = Math.max(0.1, style.font * view.scale);
      ctx.font = style.weight + ' ' + fontSize + 'px "Segoe UI","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.icon + n.label, s.x, s.y);
      ctx.restore();
      n._s = s;
    }
    function drawToolbar() {
      buttons = [];
      if (!hover) return;
      var s = hover._s || toScreen(hover);
      var bx = s.x + s.w / 2 - 4;
      var by = s.y - s.h / 2 - 25;
      if (by < 4) by = s.y + s.h / 2 + 5;
      function button(label, x, action, danger) {
        ctx.save();
        roundRect(x, by, 22, 22, 5);
        ctx.fillStyle = danger ? '#9f1239' : '#fbfcfc';
        ctx.fill();
        ctx.strokeStyle = danger ? '#9f1239' : 'rgba(65,90,119,.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = danger ? '#fff' : '#243642';
        ctx.font = '600 14px "Segoe UI",sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + 11, by + 11);
        ctx.restore();
        buttons.push({ x: x, y: by, w: 22, h: 22, action: action });
      }
      var isRoot = hover.id === rootId;
      var canLink = hover.type === 'note' || hover.type === 'anchor';
      var headingDesc = hover.type === 'heading' ? headingByDomId[hover.heading] : null;
      var hasChildHeadings = false;
      if (headingDesc) {
        hasChildHeadings = headingHasChild(headingDesc);
      }
      var x = bx - 24;
      if (headingDesc && hasChildHeadings) {
        button(headingIsCollapsed(headingDesc) ? '▸' : '▾', x, 'expand', false);
        x -= 24;
      }
      if (canLink) {
        button('+', x, 'add', false);
        x -= 24;
      }
      if (!isRoot) button('×', bx, 'delete', true);
    }
    function drawTooltip() {
      if (!hover && !hoverEdge) return;
      /* 鼠标已经移到 +/× 上时不要再用浮动层遮住按钮。 */
      if (buttonAt(lastPointer)) return;
      var lines;
      if (hoverEdge) {
        var ea = nodeById(hoverEdge.from);
        var eb = nodeById(hoverEdge.to && hoverEdge.to.id);
        var edgeKindText = edgeSemanticLabel(edgeSemanticKind(hoverEdge));
        lines = [(hoverEdge.explicit ? '主动连接' : (hoverEdge.tree ? '层级连接' : '被动连接')) +
          (edgeKindText ? ' · ' + edgeKindText : '') + ' · ' +
          (ea ? ea.title : hoverEdge.from) + ' → ' + (eb ? eb.title : '')];
        if (hoverEdge.explicit) lines.push('点击边可删除连接，节点保留');
      } else {
        lines = [TYPE_LABEL[hover.type] + ' · ' + hover.title];
        var seen = Object.create(null);
        edges.forEach(function (e) {
          if (e.from !== hover.id && (!e.to || e.to.id !== hover.id)) return;
          var other = nodeById(e.from === hover.id ? (e.to && e.to.id) : e.from);
          if (!other || other === hover) return;
          var key = other.id;
          if (seen[key]) return;
          seen[key] = true;
          lines.push((e.from === hover.id ? '→ ' : '← ') + other.title);
        });
        if (hover.type === 'doc' && hover.path && !hover.root) lines.push(hover.path);
        if (hover.type === 'file' && hover.path) lines.push(hover.path);
        if (hover.type === 'url') lines.push(hover.url);
      }
      if (lines.length > 9) {
        var rest = lines.length - 9;
        lines = lines.slice(0, 9);
        lines.push('… 另有 ' + rest + ' 个连接');
      }
      ctx.save();
      ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
      var w = 0;
      lines.forEach(function (line) { w = Math.max(w, ctx.measureText(shortText(line, 64)).width); });
      w = Math.min(width - 16, w + 18);
      var h = lines.length * 18 + 12;
      var x = Math.min(width - w - 8, Math.max(8, lastPointer.x + 14));
      var y = Math.min(height - h - 8, Math.max(8, lastPointer.y + 14));
      roundRect(x, y, w, h, 5);
      ctx.fillStyle = 'rgba(52,45,36,.94)';
      ctx.fill();
      ctx.fillStyle = '#f7f1e4';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach(function (line, i) {
        ctx.fillText(shortText(line, 64), x + 9, y + 7 + i * 18);
      });
      ctx.restore();
    }
    function drawEmpty() {
      if (nodes.length > 1) return;
      ctx.save();
      ctx.fillStyle = currentThemeColor('--ink-faint', 'rgba(112,104,90,.75)');
      ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (!docPath && !(options.getDoc && options.getDoc().textContent.trim())) {
        ctx.fillText('打开一份 Markdown 文档后生成节点图谱', width / 2, height / 2);
      } else {
        ctx.fillText('当前文档还没有节点 / 笔记 / H1–H6 标题', width / 2, height / 2 + 34);
      }
      ctx.restore();
    }
    function computeFocus() {
      var key = (hoverEdge ? 'e:' + hoverEdge.id : (hover ? 'n:' + hover.id : '')) + '|' + (focusOnly ? 1 : 0);
      if (focusKey === key) return;
      focusKey = key;
      focusNodes = Object.create(null);
      focusEdges = Object.create(null);
      if (hoverEdge) {
        focusEdges[hoverEdge.id] = true;
        focusNodes[hoverEdge.from] = true;
        if (hoverEdge.to && hoverEdge.to.id) focusNodes[hoverEdge.to.id] = true;
        if (focusOnly) return;
        if (hoverEdge.to && hoverEdge.to.id) walk(hoverEdge.to.id, outAdj);
        walk(hoverEdge.from, inAdj);
        return;
      }
      if (!hover) return;
      focusNodes[hover.id] = true;
      if (focusOnly) return;
      function walk(start, adj) {
        var seen = Object.create(null);
        var queue = [start];
        seen[start] = true;
        for (var head=0;head<queue.length;head++) {
          var id=queue[head];
          var list = adj[id] || [];
          list.forEach(function (e) {
            focusEdges[e.id] = true;
            var next = e.from === id ? (e.to && e.to.id) : e.from;
            if (!next || seen[next]) return;
            seen[next] = true;
            focusNodes[next] = true;
            queue.push(next);
          });
        }
      }
      walk(hover.id, outAdj);
      walk(hover.id, inAdj);
    }
    var perfLastDrawMs = 0;
    function perfNow() {
      return (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    }
    function draw() {
      if (!panelShown() || deferResizeIfBusy()) return;
      if (explorer && explorer.active) { explorer.draw(); return; }
      if (!width || !height) return;
      var drawStarted = perfNow();
      try {
        if ((edges.length>=128 || nodes.length>=240) && webglCanvas && SF.graphCurves && !curveUnsupported) {
          computeFocus();
          if(paintCurveLayer(true)) {
            paintBatchedNodes();
            drawMinimap();
            return;
          }
        }
        // Full-resolution canvas avoids setting up a scene graph and a GPU
        // texture per label for a handful of nodes. Reuse an existing Pixi
        // renderer if a larger document has already paid that cost.
        if (!pixiReady && nodes.length<=48 && edges.length<=72) {
          drawCanvas();
          drawMinimap();
          return;
        }
        if (webglCanvas && webglCanvas.style.visibility) webglCanvas.style.visibility='';
        if (!pixiReady && !pixiFailed) {
          pixiInit();
          if (pixiReady) pixiResize();
        }
        if (pixiReady) { drawPixi(); drawMinimap(); return; }
        drawCanvas();
        drawMinimap();
      } finally {
        perfLastDrawMs = perfNow() - drawStarted;
      }
    }
    function minimapBounds() {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      nodes.forEach(function (n) {
        var hw = (Number(n.w) || 74) / 2, hh = (Number(n.h) || 30) / 2;
        if (n.x - hw < minX) minX = n.x - hw;
        if (n.y - hh < minY) minY = n.y - hh;
        if (n.x + hw > maxX) maxX = n.x + hw;
        if (n.y + hh > maxY) maxY = n.y + hh;
      });
      if (!isFinite(minX) || !isFinite(minY)) return null;
      return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
    }
    function drawMinimap() {
      if (!minimapCanvas || !minimapCtx) return;
      if (!minimapEnabled || nodes.length < 2 || width<420 || height<260) {
        minimapCanvas.style.display = 'none';
        minimapMap = null;
        return;
      }
      minimapCanvas.style.display = 'block';
      var mw = minimapCanvas.clientWidth || 176;
      var mh = minimapCanvas.clientHeight || 122;
      var mdpr = window.devicePixelRatio || 1;
      var pw = Math.round(mw * mdpr), ph = Math.round(mh * mdpr);
      if (minimapCanvas.width !== pw || minimapCanvas.height !== ph) {
        minimapCanvas.width = pw;
        minimapCanvas.height = ph;
      }
      var c = minimapCtx;
      c.setTransform(mdpr, 0, 0, mdpr, 0, 0);
      c.clearRect(0, 0, mw, mh);
      var bounds = minimapBounds();
      if (!bounds) return;
      var pad = 10;
      var bw = Math.max(1, bounds.maxX - bounds.minX);
      var bh = Math.max(1, bounds.maxY - bounds.minY);
      var s = Math.min((mw - pad * 2) / bw, (mh - pad * 2) / bh);
      if (!isFinite(s) || s <= 0) s = 0.01;
      var ox = (mw - bw * s) / 2 - bounds.minX * s;
      var oy = (mh - bh * s) / 2 - bounds.minY * s;
      c.beginPath();
      if (c.roundRect) c.roundRect(0.5, 0.5, mw - 1, mh - 1, 9);
      else c.rect(0.5, 0.5, mw - 1, mh - 1);
      c.fillStyle = currentThemeColor('--paper','#fbf8f1');
      c.fill();
      c.strokeStyle = currentThemeColor('--line','#9faeb6');
      c.lineWidth = 1;
      c.stroke();
      c.save();
      c.beginPath();
      if (c.roundRect) c.roundRect(0.5, 0.5, mw - 1, mh - 1, 9);
      else c.rect(0.5, 0.5, mw - 1, mh - 1);
      c.clip();
      /* 连线：先画一层很淡的骨架，树边略深，让缩略图能看出结构 */
      c.lineWidth = 0.7;
      edges.forEach(function (e) {
        if (!e || !e.to || e.to.kind !== 'node') return;
        var a = nodeById(e.from), b = nodeById(e.to.id);
        if (!a || !b || a === b) return;
        var semMini = edgeSemanticStyle(e, false);
        c.strokeStyle = semMini ? semMini.color : (e.tree ? 'rgba(65,90,119,.34)' : (e.promoted ? 'rgba(154,123,79,.3)' : 'rgba(110,104,90,.2)'));
        c.beginPath();
        c.moveTo(a.x * s + ox, a.y * s + oy);
        c.lineTo(b.x * s + ox, b.y * s + oy);
        c.stroke();
      });
      /* 节点：给一个最小尺寸，缩小后仍能看出分布 */
      nodes.forEach(function (n) {
        var w = Math.max(2.4, (Number(n.w) || 74) * s);
        var h = Math.max(2, (Number(n.h) || 30) * s);
        c.fillStyle = nodeColor(n);
        c.globalAlpha = n.type === 'doc' ? 0.9 : 0.78;
        c.fillRect(n.x * s + ox - w / 2, n.y * s + oy - h / 2, w, h);
      });
      c.globalAlpha = 1;
      /* 视口：淡填充 + 细边，裁剪到地图范围内，避免只剩两条竖线 */
      var wx = (-view.x / view.scale) * s + ox;
      var wy = (-view.y / view.scale) * s + oy;
      var ww = (width / view.scale) * s;
      var wh = (height / view.scale) * s;
      var vx0 = Math.max(1.5, wx);
      var vy0 = Math.max(1.5, wy);
      var vx1 = Math.min(mw - 1.5, wx + ww);
      var vy1 = Math.min(mh - 1.5, wy + wh);
      if (vx1 - vx0 > 3 && vy1 - vy0 > 3) {
        c.fillStyle = 'rgba(18,51,63,.06)';
        c.fillRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
        c.strokeStyle = currentThemeColor('--accent','#307d95');
        c.lineWidth = 1.2;
        c.strokeRect(vx0 + 0.5, vy0 + 0.5, Math.max(0, vx1 - vx0 - 1), Math.max(0, vy1 - vy0 - 1));
      }
      c.restore();
      minimapMap = { s: s, ox: ox, oy: oy, mw: mw, mh: mh };
    }
    function minimapPanTo(clientX, clientY) {
      if (!minimapMap || !minimapCanvas) return;
      var r = minimapCanvas.getBoundingClientRect();
      var mx = (clientX - r.left) * (minimapMap.mw / (r.width || minimapMap.mw));
      var my = (clientY - r.top) * (minimapMap.mh / (r.height || minimapMap.mh));
      var worldX = (mx - minimapMap.ox) / minimapMap.s;
      var worldY = (my - minimapMap.oy) / minimapMap.s;
      view.x = width / 2 - worldX * view.scale;
      view.y = height / 2 - worldY * view.scale;
      scheduleDraw();
    }
    function bindMinimap() {
      if (!minimapCanvas) return;
      minimapCanvas.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        minimapDragging = true;
        try { minimapCanvas.setPointerCapture(ev.pointerId); } catch (e) {}
        minimapPanTo(ev.clientX, ev.clientY);
      });
      minimapCanvas.addEventListener('pointermove', function (ev) {
        if (!minimapDragging) return;
        ev.preventDefault();
        ev.stopPropagation();
        minimapPanTo(ev.clientX, ev.clientY);
      });
      var endDrag = function (ev) {
        minimapDragging = false;
        try { minimapCanvas.releasePointerCapture(ev.pointerId); } catch (e) {}
      };
      minimapCanvas.addEventListener('pointerup', endDrag);
      minimapCanvas.addEventListener('pointercancel', endDrag);
      minimapCanvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    }
    function drawCanvas() {
      if (!width || !height) return;
      if(curveCanvas) curveCanvas.style.display='none';
      if(curveBatch) curveBatch.canvas.style.display='none';
      dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      /* 取不到 --paper（主题还没套上、或 localStorage 里是旧主题 id）时不要退到固定的浅纸色，
         否则暗色主题下整块画布会闪成白板；留透明让 .kb-canvas-wrap 的底色透出来。 */
      var canvasPaper = currentThemeColor('--paper', '');
      computeFocus();
      if (canvasPaper) {
        ctx.fillStyle = canvasPaper;
        ctx.fillRect(0, 0, width, height);
      }
      if (!nodes.length) { drawEmpty(); return; }
      paintEdges(ctx);
      visibleGraphNodes=visibleNodes();
      visibleGraphNodes.forEach(drawNode);
      drawToolbar();
      drawEmpty();
    }
    function scheduleDraw() {
      if (drawPending) return;
      drawPending = requestAnimationFrame(function () { drawPending = 0; draw(); });
    }

    /* ---------- geometry / events ---------- */

    function localPoint(event) {
      var r = canvas.getBoundingClientRect();
      var sx = r.width / (canvas.clientWidth || r.width || 1);
      var sy = r.height / (canvas.clientHeight || r.height || 1);
      return { x: (event.clientX - r.left) / (sx || 1), y: (event.clientY - r.top) / (sy || 1) };
    }
    function nodeAt(p) {
      for (var i = visibleGraphNodes.length - 1; i >= 0; i--) {
        var n = visibleGraphNodes[i];
        var s = toScreen(n);
        var shape = nodeShapeOf(n);
        if (p.x < s.x - s.w / 2 || p.x > s.x + s.w / 2 ||
            p.y < s.y - s.h / 2 || p.y > s.y + s.h / 2) continue;
        if (shape === 'rect') return n;
        var radius = (n.style && n.style.radius ? n.style.radius : 0) * view.scale;
        if (nodeContainsPoint(shape, s.x, s.y, s.w, s.h, Math.max(0, radius), p.x, p.y)) return n;
      }
      return null;
    }
    var hoverNotifyId = '';
    function notifyNodeHover(node, force) {
      if (typeof options.onNodeHover !== 'function') return;
      var template = node ? {
        id: node.id,
        type: node.type,
        title: node.title,
        headingLevel: node.headingLevel,
        path: node.path || '',
        url: node.url || ''
      } : null;
      var nextId = template ? template.id : '';
      if (!force && nextId === hoverNotifyId) return;
      hoverNotifyId = nextId;
      try { options.onNodeHover(template); } catch (e) {}
    }
    function buttonAt(p) {
      for (var i = buttons.length - 1; i >= 0; i--) {
        var b = buttons[i];
        if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b;
      }
      return null;
    }
    /* 节点与工具按钮之间有一段空隙；鼠标穿过空隙时不能立刻清掉 hover，
       否则 + 刚出现就消失，根本没机会点。 */
    function insideHoverZone(p) {
      if (!hover) return false;
      if (buttonAt(p)) return true;
      var s = hover._s || toScreen(hover);
      var bx = s.x + s.w / 2 - 4;
      var by = s.y - s.h / 2 - 25;
      if (by < 4) by = s.y + s.h / 2 + 5;
      var left = Math.min(s.x - s.w / 2, bx - 76) - 10;
      var right = Math.max(s.x + s.w / 2, bx + 22) + 10;
      var top = Math.min(s.y - s.h / 2, by) - 10;
      var bottom = Math.max(s.y + s.h / 2, by + 22) + 10;
      return p.x >= left && p.x <= right && p.y >= top && p.y <= bottom;
    }
    function nodeLinkCount(n) {
      var count = 0;
      edges.forEach(function (e) {
        if (e.contain) return;
        if (e.from === n.id || (e.to && e.to.id === n.id)) count += 1;
      });
      return count;
    }
    function rememberNodePosition(n) {
      if (!n) return;
      if (!sidecar.positions || typeof sidecar.positions !== 'object') sidecar.positions = {};
      sidecar.positions[n.id] = {
        x: Math.round((Number(n.x) || 0) * 100) / 100,
        y: Math.round((Number(n.y) || 0) * 100) / 100
      };
    }
    function forgetNodePosition(id) {
      if (!sidecar.positions || !id) return;
      delete sidecar.positions[id];
    }

    function activate(n) {
      if (!n) return;
      if (n.type === 'note') { if (options.jumpNote) options.jumpNote(n.annotId); return; }
      if (n.type === 'anchor') { if (options.jumpAnchor) options.jumpAnchor(n.anchorId); return; }
      if (n.type === 'heading') {
        // Resolve on demand. Detached preview trees must be collectible even
        // when the last graph stays visible after closing a large document.
        if ((options.getCurrentPath()||'')!==docPath) return;
        const root=options.getDoc?.();
        if (!root || !n.heading) return;
        const heading=root.getElementById?.(n.heading) ||
          (window.CSS?.escape ? root?.querySelector('#'+CSS.escape(n.heading)) :
            SF.$$('h1,h2,h3,h4,h5,h6',root).find(el=>el.id===n.heading));
        if (heading && options.jumpHeading) options.jumpHeading(heading);
        else if (heading) heading.scrollIntoView({behavior:SF.motion.behavior(),block:'start'});
        return;
      }
      if (n.type === 'url') { if (options.openExternal) options.openExternal(n.url); return; }
      if (n.type === 'file') {
        if (n.missing) { toast('文件不存在：' + n.path); return; }
        if (options.openFile) options.openFile(n.path);
        else if (options.openDoc && /\.md$/i.test(n.path)) options.openDoc(n.path);
        return;
      }
      if (n.type === 'doc' && !n.root) {
        if (n.missing) { toast('文档不存在：' + n.path); return; }
        if (options.openDoc) options.openDoc(n.path);
      }
    }
    function edgePointsIntoCurrentDoc(edge) {
      if (!edge || !edge.from) return false;
      /* 只有“来源是本文档”的连接才是全局删除；来源在外部的边（包括
         外部文档之间的边）都只影响当前视图，按隐藏处理。 */
      var sourceGlobal = globalNodeIdFromView(edge.from, docPath);
      var sourceDoc = graphDocOfGlobal(sourceGlobal);
      if (!sourceDoc) {
        var sourceNode = nodeById(edge.from);
        if (sourceNode && (sourceNode.type === 'file' || sourceNode.type === 'url')) {
          return false;
        }
        return true;
      }
      return !sameDocPath(sourceDoc, docPath);
    }
    function centralLinkForEdge(edge) {
      if (!workspaceGraph || !edge) return null;
      if (edge.linkId) {
        for (var i = 0; i < workspaceGraph.links.length; i++) {
          if (workspaceGraph.links[i] && workspaceGraph.links[i].id === edge.linkId) return workspaceGraph.links[i];
        }
      }
      var toId = edge.to && edge.to.id ? String(edge.to.id).toLowerCase() : '';
      for (var j = 0; j < workspaceGraph.links.length; j++) {
        var view = graphViewLink(workspaceGraph.links[j], docPath);
        if (!view) continue;
        var viewTo = view.to && view.to.id ? String(view.to.id).toLowerCase() : '';
        if (String(view.from || '').toLowerCase() === String(edge.from || '').toLowerCase() && viewTo === toId) {
          return workspaceGraph.links[j];
        }
      }
      return null;
    }
    function removeEdge(edge) {
      if (!edge || !edge.explicit) return;
      var hideOnly = edgePointsIntoCurrentDoc(edge);
      var linkId = edge.linkId || '';
      var graphLink = centralLinkForEdge(edge);
      var entry = graphViewFor(workspaceGraph, docPath, true);
      var graphLinkId = graphLink ? graphLink.id : linkId;
      if (graphLinkId && entry) {
        if (hideOnly) {
          if (entry.view.hiddenEdges.indexOf(graphLinkId) < 0) entry.view.hiddenEdges.push(graphLinkId);
          if (!Array.isArray(sidecar.hiddenEdges)) sidecar.hiddenEdges = [];
          if (sidecar.hiddenEdges.indexOf(graphLinkId) < 0) sidecar.hiddenEdges.push(graphLinkId);
        } else if (graphLink) {
          workspaceGraph.links = workspaceGraph.links.filter(function (item) { return item !== graphLink; });
          entry.view.hiddenEdges = entry.view.hiddenEdges.filter(function (id) { return id !== graphLinkId; });
          if (Array.isArray(sidecar.hiddenEdges)) {
            sidecar.hiddenEdges = sidecar.hiddenEdges.filter(function (id) { return id !== graphLinkId; });
          }
        }
      }
      var before = sidecar.links.length;
      (sidecar.links || []).forEach(function (link) {
        if (!link) return;
        if (linkId) {
          if (link.id === linkId) { link.__remove = true; return; }
          /* 有 id 的新数据只按 id 精确删除；没有 id 的旧数据才继续按端点
             回退，否则同端点有多条连接时可能误删。 */
          if (link.id) return;
        }
        /* 兼容旧边/旧数据：按解析后的源/目标节点身份比较，而不是拼字符串。 */
        var linkFrom = linkFromNodeId(link);
        if (linkFrom.indexOf('heading:') === 0 && !nodeById(linkFrom)) {
          var fromDesc = headingByDomId[linkFrom.slice(8)];
          if (fromDesc) linkFrom = nearestVisibleAncestor(fromDesc);
        }
        var fromMatches = linkFrom === edge.from ||
          linkFrom.toLowerCase() === String(edge.from || '').toLowerCase();
        var toId = edge.to && edge.to.id ? edge.to.id : '';
        var targetMatches = !toId || linkTargetNodeId(link).toLowerCase() === String(toId).toLowerCase();
        if (fromMatches && targetMatches) link.__remove = true;
      });
      sidecar.links = sidecar.links.filter(function (link) { return !link.__remove; });
      if (sidecar.links.length === before) { toast('没有找到对应的连接记录'); return; }
      saveSidecar();
      toast(hideOnly ? '已从当前视图隐藏这条入边，不会修改来源文档' : '连接已全局删除，节点保留');
      refresh(false, true);
    }
    function edgeKindOf(e) {
      if (!e) return '';
      if (e.tree) return 'tree';
      if (e.citation) return 'citation';
      if (e.structural) return 'structural';
      if (e.shared) return 'shared';
      if (e.explicit) return 'explicit';
      return 'auto';
    }
    function edgeInfoById(edgeId) {
      var e = null;
      edges.forEach(function (item) { if (item.id === edgeId) e = item; });
      if (!e) return null;
      var a = nodeById(e.from);
      var b = e.to && e.to.id ? nodeById(e.to.id) : null;
      var kind = edgeKindOf(e);
      return {
        id: e.id,
        kind: kind,
        tree: kind === 'tree',
        explicit: kind === 'explicit',
        auto: !!e.auto,
        citation: kind === 'citation',
        shared: kind === 'shared',
        from: e.from,
        fromTitle: a ? a.title : e.from,
        to: (e.to && e.to.id) || '',
        toTitle: b ? b.title : '',
        deletable: kind !== 'tree' && kind !== 'structural'
      };
    }
    function hideEdgeById(edgeId) {
      var e = null;
      edges.forEach(function (item) { if (item.id === edgeId) e = item; });
      if (!e || e.tree || e.structural) return false;
      if (!Array.isArray(sidecar.hiddenEdges)) sidecar.hiddenEdges = [];
      if (sidecar.hiddenEdges.indexOf(e.id) < 0) sidecar.hiddenEdges.push(e.id);
      saveSidecar();
      build();
      resize();
      toast('已从图谱隐藏这条连接，正文内容不变');
      return true;
    }
    function restoreHiddenEdges() {
      if (!Array.isArray(sidecar.hiddenEdges) || !sidecar.hiddenEdges.length) return 0;
      var count = sidecar.hiddenEdges.length;
      sidecar.hiddenEdges = [];
      saveSidecar();
      build();
      resize();
      return count;
    }
    function hiddenEdgeCount() {
      return Array.isArray(sidecar.hiddenEdges) ? sidecar.hiddenEdges.length : 0;
    }
    function hiddenNodeCount() {
      return Array.isArray(sidecar.hidden) ? sidecar.hidden.length : 0;
    }
    /* 批量清理只改图谱可见性，不动正文；被隐藏的节点/连接会记在 sidecar 里。 */
    function bulkHideNodes(types) {
      if (!Array.isArray(types)) types = [types];
      var count = 0;
      nodes.forEach(function (n) {
        if (!n || n.id === rootId) return;
        if (types.indexOf(n.type) < 0) return;
        if (isHiddenNodeId(n.id)) return;
        hideNodeId(n.id);
        count++;
      });
      if (!count) return 0;
      saveSidecar();
      build();
      resize();
      return count;
    }
    function bulkHideEdges(kinds) {
      if (!Array.isArray(kinds)) kinds = [kinds];
      if (!Array.isArray(sidecar.hiddenEdges)) sidecar.hiddenEdges = [];
      var count = 0;
      edges.forEach(function (e) {
        if (!e || e.tree || e.structural) return;
        if (kinds.indexOf(edgeKindOf(e)) < 0) return;
        if (sidecar.hiddenEdges.indexOf(e.id) >= 0) return;
        sidecar.hiddenEdges.push(e.id);
        count++;
      });
      if (!count) return 0;
      saveSidecar();
      build();
      resize();
      return count;
    }
    function restoreHiddenNodes() {
      if (!Array.isArray(sidecar.hidden) || !sidecar.hidden.length) return 0;
      var count = sidecar.hidden.length;
      sidecar.hidden = [];
      saveSidecar();
      build();
      resize();
      return count;
    }
    function graphBulkStats() {
      var stats = { notes: 0, cites: 0, links: 0, hiddenNodes: hiddenNodeCount(), hiddenEdges: hiddenEdgeCount() };
      nodes.forEach(function (n) {
        if (n.type === 'note') stats.notes++;
        else if (n.type === 'cite') stats.cites++;
      });
      edges.forEach(function (e) {
        if (e.tree || e.structural) return;
        var kind = edgeKindOf(e);
        if (kind === 'auto' || kind === 'explicit' || kind === 'shared') stats.links++;
      });
      return stats;
    }
    function askDeleteNode(n) {
      if (!n) return;
      if (n.id === rootId) { toast('不能删除当前文档根节点'); return; }
      deleteTargetId = n.id;
      var text = document.getElementById('node-delete-text');
      var sharedOnly = (n.type === 'file' || n.type === 'doc' || n.type === 'url') && !nodeIsDeclared(n);
      if (text) {
        text.textContent = sharedOnly
          ? '确定隐藏「' + (n.title || n.id) + '」？只影响当前文档图谱，不会修改其他文档或正文链接。'
          : '确定删除「' + (n.title || n.id) + '」？删除后相关链接会一起移除。';
      }
      var modal = document.getElementById('node-delete-editor');
      if (modal) modal.classList.remove('hidden');
    }
    function closeDeleteNode() {
      deleteTargetId = '';
      var modal = document.getElementById('node-delete-editor');
      if (modal) modal.classList.add('hidden');
    }
    function confirmDeleteNode() {
      var n = nodeById(deleteTargetId);
      closeDeleteNode();
      if (n) deleteNode(n);
    }
    function askDeleteEdge(edge) {
      if (!edge || !edge.explicit) return;
      edgeDeleteTarget = edge;
      var hideOnly = edgePointsIntoCurrentDoc(edge);
      var text = document.getElementById('edge-delete-text');
      if (text) {
        text.textContent = hideOnly
          ? '这条边由其他文档指向本文档。确定只在当前文档隐藏它？不会修改来源文档。'
          : '确定删除这条连接？从本文档指出的连接会从工作区图中全局删除。';
      }
      var modal = document.getElementById('edge-delete-editor');
      if (modal) modal.classList.remove('hidden');
    }
    function closeDeleteEdge() {
      edgeDeleteTarget = null;
      var modal = document.getElementById('edge-delete-editor');
      if (modal) modal.classList.add('hidden');
    }
    function confirmDeleteEdge() {
      var edge = edgeDeleteTarget;
      closeDeleteEdge();
      if (edge) removeEdge(edge);
    }
    function explicitEdgeById(id) {
      var wanted = String(id || '');
      var found = null;
      edges.forEach(function (e) {
        if (!found && e.explicit && String(e.id) === wanted) found = e;
      });
      return found;
    }
    function edgeGeometryLink(e) {
      if (!e) return null;
      var link = null;
      (sidecar.links || []).forEach(function (item) {
        if (!link && item && String(item.id) === String(e.id)) link = item;
      });
      return link;
    }
    function persistEdgeGeometry(e) {
      var link = edgeGeometryLink(e);
      if (!link) return false;
      if (e.bend === 1 || e.bend === -1) link.bend = e.bend;
      if (isFinite(e.curvature) && Number(e.curvature) > 0) link.curvature = Number(e.curvature);
      saveSidecar();
      draw();
      return true;
    }
    function flipEdgeBend(id) {
      var e = explicitEdgeById(id);
      if (!e) return false;
      var current = e.bend === -1 ? -1 : 1;
      e.bend = -current;
      if (!(isFinite(e.curvature) && Number(e.curvature) > 0)) e.curvature = 40;
      return persistEdgeGeometry(e);
    }
    function setEdgeCurvature(id, value) {
      var e = explicitEdgeById(id);
      if (!e) return false;
      var n = Number(value);
      if (!isFinite(n)) return false;
      e.curvature = Math.max(8, Math.min(240, n));
      if (e.bend !== 1 && e.bend !== -1) e.bend = 1;
      return persistEdgeGeometry(e);
    }
    function sameNodeIdentity(a, b) {
      return String(a || '').toLowerCase() === String(b || '').toLowerCase();
    }
    function linkTouchesNode(link, id) {
      if (!link || !id) return false;
      return sameNodeIdentity(linkFromNodeId(link), id) ||
        sameNodeIdentity(linkTargetNodeId(link), id);
    }
    function linkOwnedLocally(link) {
      if (!link || !link.id || !workspaceGraph) return true;
      for (var i = 0; i < workspaceGraph.links.length; i++) {
        var g = workspaceGraph.links[i];
        if (g && g.id === link.id) return sameDocPath(g.owner, docPath);
      }
      return true;
    }
    function hasLocalLink(n) {
      return (sidecar.links || []).some(function (link) {
        return link && linkTouchesNode(link, n.id) && linkOwnedLocally(link);
      });
    }
    function nodeIsDeclared(n) {
      if (!n) return false;
      if (n.id === rootId) return true;
      if (n.type === 'file') {
        var fp = canonicalRefPath(n.path).toLowerCase();
        if ((sidecar.files || []).some(function (path) {
          return canonicalRefPath(path).toLowerCase() === fp;
        })) return true;
        return hasLocalLink(n);
      }
      if (n.type === 'doc') {
        if (!n.xref) {
          var dp = canonicalRefPath(n.path).toLowerCase();
          if ((sidecar.files || []).some(function (path) { return canonicalRefPath(path).toLowerCase() === dp; })) return true;
        }
        return hasLocalLink(n);
      }
      if (n.type === 'url') return hasLocalLink(n);
      return true;
    }
    function removeSidecarLinksForNode(n) {
      var removedIds = Object.create(null);
      sidecar.links = (sidecar.links || []).filter(function (link) {
        if (!linkTouchesNode(link, n.id)) return true;
        /* 自指连接不在删除节点时顺带处理，避免误伤本文档中的自指关系；
           需要删除时由用户直接点这条边确认。 */
        if (sameNodeIdentity(linkFromNodeId(link), linkTargetNodeId(link))) return true;
        if (link.id) removedIds[link.id] = true;
        return false;
      });
      if (!workspaceGraph) return;
      var entry = graphViewFor(workspaceGraph, docPath, true);
      workspaceGraph.links = (workspaceGraph.links || []).filter(function (link) {
        if (!link) return false;
        if (removedIds[link.id]) return false;
        var view = graphViewLink(link, docPath);
        if (!view) return true;
        var from = String(view.from || '').toLowerCase();
        var to = view.to && view.to.id ? String(view.to.id).toLowerCase() : '';
        var node = String(n.id || '').toLowerCase();
        return !(from === node || to === node);
      });
      if (entry) {
        entry.view.hiddenEdges = (entry.view.hiddenEdges || []).filter(function (id) {
          return !removedIds[id];
        });
      }
    }
    function deleteNode(n) {
      if (!n) return;
      if (n.id === rootId) { toast('不能删除当前文档根节点'); return; }
      /* 只由其他文档的共享连接生成的占位节点，不在当前文档的 sidecar 中
         声明；删除时只记录本地隐藏，不修改来源文档。自动 Markdown 链接
         同理，不改正文。 */
      if ((n.type === 'file' || n.type === 'doc' || n.type === 'url') && !nodeIsDeclared(n)) {
        hideNodeId(n.id);
        saveSidecar();
        refresh(false, true);
        toast('已从当前图谱隐藏；不会修改其他文档或正文链接');
        return;
      }
      if (n.type === 'file') {
        sidecar.files = (sidecar.files || []).filter(function (path) {
          return canonicalRefPath(path).toLowerCase() !== canonicalRefPath(n.path).toLowerCase();
        });
        removeSidecarLinksForNode(n);
        hideNodeId(n.id);
        forgetNodePosition(n.id);
        saveSidecar();
        return refresh(false, true);
      }
      if (n.type === 'doc' && n.xref) {
        removeSidecarLinksForNode(n);
        hideNodeId(n.id);
        forgetNodePosition(n.id);
        saveSidecar();
        return refresh(false, true);
      }
      if (n.type === 'doc' && !n.root) {
        if (/\.(md|markdown)$/i.test(String(n.path || ''))) {
          sidecar.files = (sidecar.files || []).filter(function (path) {
            return canonicalRefPath(path).toLowerCase() !== canonicalRefPath(n.path).toLowerCase();
          });
        }
        removeSidecarLinksForNode(n);
        hideNodeId(n.id);
        forgetNodePosition(n.id);
        saveSidecar();
        return refresh(false, true);
      }
      if (n.type === 'url') {
        removeSidecarLinksForNode(n);
        hideNodeId(n.id);
        forgetNodePosition(n.id);
        saveSidecar();
        return refresh(false, true);
      }
      if (options.deleteNode && options.deleteNode(n)) {
        removeSidecarLinksForNode(n);
        forgetNodePosition(n.id);
        saveSidecar();
        refresh(false, true);
        return;
      }
      toast('删除节点失败');
    }
    function toast(text) {
      if (SF.toast) SF.toast(text);
    }

    function rememberForcedNode(nodeDrag, n) {
      if (!nodeDrag || !n) return;
      if (!nodeDrag.forced) nodeDrag.forced = Object.create(null);
      nodeDrag.forced[n.id] = n;
    }
    function adjacencyForNode(id) {
      if (pixiSpatial && pixiSpatial.adjacency && pixiSpatial.adjacency[id]) return pixiSpatial.adjacency[id];
      var out = [];
      edges.forEach(function (e) {
        if (e.from === id || (e.to && e.to.id === id)) out.push(e);
      });
      return out;
    }
    function otherNodeOfEdge(e, id) {
      var otherId = e.from === id ? (e.to && e.to.id) : e.from;
      return otherId ? nodeById(otherId) : null;
    }
    function seedElasticBases(node) {
      if (!elasticEnabled || !node) return;
      adjacencyForNode(node.id).forEach(function (e) {
        if (isFinite(Number(e._elasticBase))) return;
        var other = otherNodeOfEdge(e, node.id);
        if (!other) return;
        var dx = other.x - node.x, dy = other.y - node.y;
        e._elasticBase = Math.sqrt(dx * dx + dy * dy);
      });
    }
    function nodeIsRendered(n) {
      /* 视口裁剪已移除：当前文档里所有节点都参与力场与碰撞。 */
      return !!n;
    }
    function nodeCollisionBox(n) {
      return {
        x: n.x, y: n.y,
        hw: Math.max(6, Number(n.w) || 12) / 2,
        hh: Math.max(6, Number(n.h) || 12) / 2
      };
    }
    function nodeCollisionCandidates(n) {
      if (pixiSpatial && !pixiSpatialSuspended) {
        return pixiSpatialQueryNodes({
          x0: n.x - 700, y0: n.y - 300,
          x1: n.x + 700, y1: n.y + 300
        });
      }
      return nodes;
    }
    function rememberCollisionNode(n, nodeDrag, extra) {
      rememberForcedNode(nodeDrag, n);
      if (extra && extra.indexOf(n) < 0) extra.push(n);
      if (pixiSpatial && !pixiSpatialSuspended) pixiSpatialReindexNode(n);
    }
    function separateNodePair(a, b, nodeDrag, extra) {
      if (!a || !b || a === b) return false;
      var ab = nodeCollisionBox(a), bb = nodeCollisionBox(b);
      var dx = b.x - a.x, dy = b.y - a.y;
      var overlapX = ab.hw + bb.hw + NODE_COLLISION_GAP - Math.abs(dx);
      var overlapY = ab.hh + bb.hh + NODE_COLLISION_GAP - Math.abs(dy);
      if (overlapX <= 0 || overlapY <= 0) return false;
      var fixedA = !!(nodeDrag && nodeDrag.node === a);
      var fixedB = !!(nodeDrag && nodeDrag.node === b);
      if (fixedA && fixedB) return false;
      var sx = dx === 0 ? (a.id < b.id ? 1 : -1) : (dx > 0 ? 1 : -1);
      var sy = dy === 0 ? (a.id < b.id ? 1 : -1) : (dy > 0 ? 1 : -1);
      if (overlapX < overlapY) {
        var mx = overlapX + 0.1;
        if (fixedA) b.x += sx * mx;
        else if (fixedB) a.x -= sx * mx;
        else { a.x -= sx * mx / 2; b.x += sx * mx / 2; }
      } else {
        var my = overlapY + 0.1;
        if (fixedA) b.y += sy * my;
        else if (fixedB) a.y -= sy * my;
        else { a.y -= sy * my / 2; b.y += sy * my / 2; }
      }
      if (!fixedA) rememberCollisionNode(a, nodeDrag, extra);
      if (!fixedB) rememberCollisionNode(b, nodeDrag, extra);
      return true;
    }
    function resolveNodeOverlaps(moving, nodeDrag, extra) {
      if (!moving || !moving.length) return;
      var working = moving.slice();
      var unique = Object.create(null);
      for (var pass = 0; pass < 4; pass++) {
        var seen = Object.create(null);
        for (var i = 0; i < working.length; i++) {
          var a = working[i];
          if (!a || unique[a.id] || !nodeIsRendered(a)) continue;
          unique[a.id] = true;
          var list = nodeCollisionCandidates(a);
          for (var j = 0; j < list.length; j++) {
            var b = list[j];
            if (!b || b === a || !nodeIsRendered(b)) continue;
            var pair = a.id < b.id ? a.id + '\u0000' + b.id : b.id + '\u0000' + a.id;
            if (seen[pair]) continue;
            seen[pair] = true;
            separateNodePair(a, b, nodeDrag, extra);
          }
        }
        if (extra) {
          for (var k = 0; k < extra.length && working.length < 256; k++) {
            if (extra[k] && working.indexOf(extra[k]) < 0) working.push(extra[k]);
          }
        }
        unique = Object.create(null);
      }
    }
    function addNodeForce(n, fx, fy) {
      if (!n || !isFinite(fx) || !isFinite(fy)) return;
      if (n._forceFrame !== forceFrameId) {
        n._forceFrame = forceFrameId;
        n._forceX = 0;
        n._forceY = 0;
      }
      n._forceX += fx;
      n._forceY += fy;
    }
    function nodeForceX(n) {
      return n && n._forceFrame === forceFrameId ? (Number(n._forceX) || 0) : 0;
    }
    function nodeForceY(n) {
      return n && n._forceFrame === forceFrameId ? (Number(n._forceY) || 0) : 0;
    }
    function integrateForces(list, dragged) {
      if (!list || !list.length) return;
      var seen = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (!n || n === dragged || seen[n.id]) continue;
        seen[n.id] = true;
        var fx = nodeForceX(n);
        var fy = nodeForceY(n);
        var fLen = Math.sqrt(fx * fx + fy * fy);
        if (fLen > FORCE_NET_LIMIT) {
          fx = fx / fLen * FORCE_NET_LIMIT;
          fy = fy / fLen * FORCE_NET_LIMIT;
        }
        var vx = (Number(n._fvx) || 0) * FORCE_FRICTION + fx;
        var vy = (Number(n._fvy) || 0) * FORCE_FRICTION + fy;
        if (Math.abs(vx) + Math.abs(vy) < 0.02) {
          n._fvx = 0;
          n._fvy = 0;
          continue;
        }
        var vLen = Math.sqrt(vx * vx + vy * vy);
        if (vLen > FORCE_SPEED_LIMIT) {
          vx = vx / vLen * FORCE_SPEED_LIMIT;
          vy = vy / vLen * FORCE_SPEED_LIMIT;
        }
        vx = Math.max(-FORCE_STEP_LIMIT, Math.min(FORCE_STEP_LIMIT, vx));
        vy = Math.max(-FORCE_STEP_LIMIT, Math.min(FORCE_STEP_LIMIT, vy));
        n._fvx = vx;
        n._fvy = vy;
        n.x += vx;
        n.y += vy;
        if (pixiSpatial && !pixiSpatialSuspended) pixiSpatialReindexNode(n);
      }
    }
    function applyRepulsionForce(nodeDrag) {
      if (!repelEnabled || pixiSpatialSuspended) return;
      var dragged = nodeDrag.node;
      var radius = repelRadius;
      if (!(radius > 1)) return;
      /* 半径按“节点边界间隙”计算，而不是只看中心距：
         两节点视觉上贴边时，中心距可能大于半径。查询框按半个节点外扩。 */
      var pad = Math.max(Number(dragged.w) || 0, Number(dragged.h) || 0) / 2;
      var list = pixiSpatial ? pixiSpatialQueryNodes({
        x0: dragged.x - radius - pad, y0: dragged.y - radius - pad,
        x1: dragged.x + radius + pad, y1: dragged.y + radius + pad
      }) : nodes;
      if (!list.length) return;
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (!n || n === dragged || !nodeIsRendered(n)) continue;
        var dx = n.x - dragged.x, dy = n.y - dragged.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        var half = (Math.max(Number(n.w) || 0, Number(n.h) || 0) +
                    Math.max(Number(dragged.w) || 0, Number(dragged.h) || 0)) / 2;
        var gap = Math.max(0, d - half);
        if (gap > radius) continue;
        /* 磁力近似：平方反比，边界间隙越近斥力越强；限幅避免数值爆炸。 */
        var ratio = radius / Math.max(gap, 8);
        var step = Math.min(REPEL_STEP_LIMIT, repelStrength * ratio * ratio * 1.6);
        if (step < 0.2) continue;
        var ux = dx / d, uy = dy / d;
        if (!isFinite(ux) || !isFinite(uy) || (Math.abs(ux) + Math.abs(uy) < 0.001)) {
          /* 中心重合时仍需给出确定的分离方向。 */
          ux = 1; uy = 0;
        }
        addNodeForce(n, ux * step, uy * step);
        rememberForcedNode(nodeDrag, n);
      }
    }
    function applyElasticityForce(nodeDrag) {
      if (!elasticEnabled) return;
      var dragged = nodeDrag.node;
      if (!dragged) return;
      var maxMoved = 100000;
      var maxScanned = 100000;
      var perNodeLimit = 100000;
      var queue = [{ node: dragged, depth: 0 }];
      var seen = Object.create(null);
      seen[dragged.id] = true;
      var movedCount = 0, scanned = 0;
      while (queue.length && movedCount < maxMoved && scanned < maxScanned) {
        var item = queue.shift();
        if (!item || item.depth >= elasticHops) continue;
        var list = adjacencyForNode(item.node.id);
        for (var i = 0; i < list.length && i < perNodeLimit && movedCount < maxMoved && scanned < maxScanned; i++) {
          var e = list[i];
          scanned++;
          var other = otherNodeOfEdge(e, item.node.id);
          if (!other || other === item.node) continue;
          if (seen[other.id] || !nodeIsRendered(other)) continue;
          var dx = other.x - item.node.x, dy = other.y - item.node.y;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (!isFinite(Number(e._elasticBase))) e._elasticBase = d;
          var ux = d > 0.001 ? dx / d : 1;
          var uy = d > 0.001 ? dy / d : 0;
          /* 短边刚性：距离小于最小边长时，用二次势垒把两端推开。 */
          var minEdge = Math.max(40, Math.min(110, elasticRest * 0.38));
          if (d < minEdge) {
            var penetration = (minEdge - d) / minEdge;
            var push = Math.min(12, 18 * penetration * penetration);
            if (push < 0.08) continue;
            addNodeForce(other, ux * push, uy * push);
            rememberForcedNode(nodeDrag, other);
            seen[other.id] = true;
            movedCount++;
            continue;
          }
          var threshold = Math.max(elasticRest, Number(e._elasticBase) * 1.45);
          if (d <= threshold) continue;
          var step = Math.min(18, (d - threshold) * elasticStrength * 0.22 / (item.depth + 1));
          if (step < 0.2) continue;
          addNodeForce(other, -ux * step, -uy * step);
          rememberForcedNode(nodeDrag, other);
          seen[other.id] = true;
          movedCount++;
          if (item.depth + 1 < elasticHops) queue.push({ node: other, depth: item.depth + 1 });
        }
      }
    }
    function applyAttractionForce(list, nodeDrag) {
      if (!interactionEnabled || !(attractStrength > 0) || !list || !list.length) return;
      var seen = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (!n || seen[n.id] || !n.parentId) continue;
        if (nodeDrag && n === nodeDrag.node) continue;
        var parent = nodeById(n.parentId);
        if (!parent || parent === n) continue;
        seen[n.id] = true;
        var dx = parent.x - n.x, dy = parent.y - n.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (!(d > 0.5)) continue;
        /* 近距离保留斥力/碰撞的分离区，避免吸引力把节点重新拉进重叠。 */
        var minAttract = Math.max(48, ((n.w || 120) + (parent.w || 120)) * 0.5 + 16);
        if (d <= minAttract) continue;
        /* 平滑起步、饱和的弱吸引：远处才生效，近处接近 0。 */
        var span = 220;
        var t = Math.min(1, Math.max(0, (d - minAttract) / span));
        t = t * t * (3 - 2 * t);
        var step = Math.min(1.5, attractStrength * 0.9 * t);
        if (step < 0.08) continue;
        var ux = dx / d, uy = dy / d;
        addNodeForce(n, ux * step, uy * step);
        if (nodeDrag) rememberForcedNode(nodeDrag, n);
      }
    }
    function dragAffectedList(nodeDrag) {
      var out = [];
      var seen = Object.create(null);
      function add(n) {
        if (!n || seen[n.id]) return;
        seen[n.id] = true;
        out.push(n);
      }
      (nodeDrag.followers || []).forEach(add);
      Object.keys(nodeDrag.forced || {}).forEach(function (id) { add(nodeDrag.forced[id]); });
      /* 保险：本帧只要有净力的节点都必须进入积分列表，
         避免某个力忘了 rememberForcedNode 时节点被静默跳过。 */
      nodes.forEach(function (n) {
        if (n && n._forceFrame === forceFrameId) add(n);
      });
      return out;
    }
    function applyDragForces(nodeDrag) {
      if (!interactionEnabled || !nodeDrag || !nodeDrag.node) return;
      forceFrameId++;
      /* 三种力只累加净力，不直接改坐标；最后统一积分得到轨迹。 */
      applyAttractionForce(dragAffectedList(nodeDrag), nodeDrag);
      applyElasticityForce(nodeDrag);
      applyRepulsionForce(nodeDrag);
      integrateForces(dragAffectedList(nodeDrag), nodeDrag.node);
    }
    function forceMotionFrame() {
      forceMotionRaf = 0;
      if (!forceMotion || !forceMotion.nodes) return;
      if (dragBusyNow()) { forceMotionRaf = requestAnimationFrame(forceMotionFrame); return; }
      forceMotion.frames = (forceMotion.frames || 0) + 1;
      var moving = false;
      var list = forceMotion.nodes;
      forceFrameId++;
      applyAttractionForce(list, null);
      integrateForces(list, null);
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (!n) continue;
        if (Math.abs(Number(n._fvx) || 0) + Math.abs(Number(n._fvy) || 0) > 0.02) moving = true;
      }
      var extra = [];
      resolveNodeOverlaps(list, null, extra);
      extra.forEach(function (n) {
        if (list.indexOf(n) < 0) list.push(n);
      });
      if (extra.length) moving = true;
      if (forceMotion.frames > 1200) moving = false;
      scheduleDraw();
      if (moving) {
        forceMotionRaf = requestAnimationFrame(forceMotionFrame);
        return;
      }
      list.forEach(rememberNodePosition);
      saveSidecar();
      forceMotion = null;
      if (pixiSpatialSuspended) pixiSpatialDirty = true;
    }
    function startForceMotion(list) {
      if (fieldActive()) return;
      if (!interactionEnabled || !list || !list.length) return;
      if (!repelEnabled && !elasticEnabled) return;
      if (forceMotionRaf) cancelAnimationFrame(forceMotionRaf);
      forceMotionRaf = 0;
      forceMotion = { nodes: list.slice() };
      forceMotionRaf = requestAnimationFrame(forceMotionFrame);
    }
    function stopForceMotion(save) {
      if (forceMotionRaf) cancelAnimationFrame(forceMotionRaf);
      forceMotionRaf = 0;
      if (forceMotion && forceMotion.nodes) {
        if (save) {
          forceMotion.nodes.forEach(rememberNodePosition);
          saveSidecar();
        }
        forceMotion.nodes.forEach(function (n) {
          if (n) { n._fvx = 0; n._fvy = 0; }
        });
      }
      forceMotion = null;
      if (pixiSpatialSuspended) pixiSpatialDirty = true;
    }
    function dragForceStep() {
      dragForceRaf = 0;
      if (!nodeDrag || !moved) return;
      applyDragForces(nodeDrag);
      var colliding = [nodeDrag.node].concat(nodeDrag.followers || []);
      Object.keys(nodeDrag.forced || {}).forEach(function (id) {
        var forcedNode = nodeDrag.forced[id];
        if (forcedNode && colliding.indexOf(forcedNode) < 0) colliding.push(forcedNode);
      });
      resolveNodeOverlaps(colliding, nodeDrag);
      scheduleDraw();
      dragForceRaf = requestAnimationFrame(dragForceStep);
    }
    function startDragForceLoop() {
      if (fieldActive()) { startField(); return; }
      if (!dragForceRaf) dragForceRaf = requestAnimationFrame(dragForceStep);
    }
    function stopDragForceLoop() {
      if (dragForceRaf) cancelAnimationFrame(dragForceRaf);
      dragForceRaf = 0;
    }

    function bindEvents() {
      canvas.addEventListener('mousemove', function (event) {
        var p = localPoint(event);
        lastPointer = p;
        if (nodeDrag) {
          var ndx = p.x - drag.x, ndy = p.y - drag.y;
          if (Math.abs(p.x - nodeDrag.startX) + Math.abs(p.y - nodeDrag.startY) > 2) moved = true;
          var scale = view.scale || 1;
          var gdx = ndx / scale, gdy = ndy / scale;
          nodeDrag.node.x += gdx;
          nodeDrag.node.y += gdy;
          (nodeDrag.followers || []).forEach(function (child) {
            child.x += gdx;
            child.y += gdy;
          });
          var movedCount = 1 + (nodeDrag.followers ? nodeDrag.followers.length : 0);
          if (pixiSpatial && !pixiSpatialSuspended) {
            if (movedCount <= 600) {
              pixiSpatialReindexNode(nodeDrag.node);
              (nodeDrag.followers || []).forEach(pixiSpatialReindexNode);
            } else {
              pixiSpatialSuspended = true;
            }
          }
          startDragForceLoop();
          drag = { x: p.x, y: p.y };
          hover = nodeDrag.node;
          notifyNodeHover(null);
          scheduleDraw();
          return;
        }
        if (drag) {
          var dx = p.x - drag.x, dy = p.y - drag.y;
          if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
          view.x += dx; view.y += dy;
          drag = { x: p.x, y: p.y };
          scheduleDraw();
          return;
        }
        var bh = buttonAt(p);
        var n = nodeAt(p);
        /* 悬浮按钮所在的“节点到按钮”区域优先于边命中：否则一条穿过
           按钮区域的边会把 hover 清掉，标题的展开/折叠按钮刚出现就消失。 */
        var inHoverZone = insideHoverZone(p);
        var ed = (n || inHoverZone) ? null : edgeAt(p);
        if (bh || ed) canvas.style.cursor = 'pointer';
        else if (n) canvas.style.cursor = 'grab';
        else canvas.style.cursor = 'grab';
        if (bh) {
          if (hoverEdge) { hoverEdge = null; scheduleDraw(); }
          return;
        }
        if (ed) {
          hover = null; hoverEdge = ed; notifyNodeHover(null); scheduleDraw();
          return;
        }
        hoverEdge = null;
        var next = n || (inHoverZone ? hover : null);
        if (next !== hover) { hover = next; scheduleDraw(); }
        else if (n) { hover = n; scheduleDraw(); }
        notifyNodeHover(hover);
      });
      canvas.addEventListener('mousedown', function (event) {
        if (event.button !== 0) return;
        stopFreeSettle(true);
        stopInitialSettle(true);
        stopForceMotion(true);
        stopDragForceLoop();
        if (fieldActive()) startField();
        var p = localPoint(event);
        var bh = buttonAt(p);
        if (bh) {
          event.preventDefault();
          if (bh.action === 'add') openLinkEditor(hover);
          else if (bh.action === 'expand') {
            if (hover) toggleHeadingExpanded(hover.id);
          } else if (bh.action === 'delete') {
            askDeleteNode(hover);
          }
          return;
        }
        var n = nodeAt(p);
        pressed = n;
        var followers = n && childrenFollow && !interactionEnabled ? descendantsOf(n) : [];
        var followerSet = Object.create(null);
        followers.forEach(function (child) { followerSet[child.id] = true; });
        var directSet = Object.create(null);
        if (n) {
          var directEdges = adjacencyForNode(n.id);
          if (directEdges.length <= 2000) {
            directEdges.forEach(function (e) {
              var other = otherNodeOfEdge(e, n.id);
              if (other) directSet[other.id] = true;
            });
          }
        }
        nodeDrag = n ? {
          node: n,
          followers: followers,
          followerSet: followerSet,
          directSet: directSet,
          forced: Object.create(null),
          startX: p.x,
          startY: p.y
        } : null;
        if (nodeDrag && fieldActive()) captureTetherBase();
        seedElasticBases(n);
        pressedEdge = n ? null : edgeAt(p);
        moved = false;
        drag = { x: p.x, y: p.y };
        canvas.style.cursor = 'grabbing';
        if (!n) { hover = null; notifyNodeHover(null); }
        draw();
      });
      window.addEventListener('mouseup', function (event) {
        if (!drag) return;
        stopDragForceLoop();
        var p = localPoint(event);
        var n = pressed;
        var ed = pressedEdge;
        var draggedNode = nodeDrag && nodeDrag.node;
        if (moved && nodeDrag && nodeDrag.node) {
          var finishList = [nodeDrag.node].concat(nodeDrag.followers || []);
          Object.keys(nodeDrag.forced || {}).forEach(function (id) {
            var forcedNode = nodeDrag.forced[id];
            if (forcedNode && finishList.indexOf(forcedNode) < 0) finishList.push(forcedNode);
          });
          var finishExtra = [];
          resolveNodeOverlaps(finishList, nodeDrag, finishExtra);
          finishExtra.forEach(function (forcedNode) {
            if (forcedNode) rememberForcedNode(nodeDrag, forcedNode);
          });
        }
        var draggedFollowers = nodeDrag && nodeDrag.followers ? nodeDrag.followers.slice() : [];
        var draggedForced = nodeDrag && nodeDrag.forced ? Object.keys(nodeDrag.forced).map(function (id) {
          return nodeDrag.forced[id];
        }) : [];
        var wasMoved = moved;
        drag = null; nodeDrag = null; pressed = null; pressedEdge = null; moved = false;
        canvas.style.cursor = n ? 'grab' : 'grab';
        if (wasMoved && draggedNode) {
          rememberNodePosition(draggedNode);
          draggedFollowers.forEach(rememberNodePosition);
          draggedForced.forEach(rememberNodePosition);
          saveSidecar();
          if (fieldActive()) {
            /* 粒子力场接管：松手后节点回到力场里继续作用。 */
            fieldRebaseAnchors([draggedNode].concat(draggedFollowers));
            startField();
          } else if (interactionEnabled) {
            var motionSet = [];
            var motionSeen = Object.create(null);
            function addMotion(node) {
              if (!node || motionSeen[node.id]) return;
              motionSeen[node.id] = true;
              motionSet.push(node);
            }
            addMotion(draggedNode);
            draggedFollowers.forEach(addMotion);
            draggedForced.forEach(addMotion);
            nodes.forEach(function (item) {
              if (Math.abs(Number(item._fvx) || 0) + Math.abs(Number(item._fvy) || 0) > 0.01) addMotion(item);
            });
            startForceMotion(motionSet);
          }
        } else if (!wasMoved && n) activate(n);
        else if (!wasMoved && ed) {
          if (typeof options.onEdgeClick === 'function') {
            options.onEdgeClick(ed, event);
          } else if (ed.citation) {
            toast('引用关系不能直接删除，请在正文或“当前引用”中解除');
          } else if (ed.explicit) {
            askDeleteEdge(ed);
          } else if (ed.shared) {
            toast('这是其他文档建立的跨文档连接，请在来源文档中删除');
          } else {
            toast(ed.tree ? '层级连接由文档结构决定，删除标题才会删除这条边' : '自动连接请修改正文中的链接');
          }
        } else if (!wasMoved && !n) { hover = null; notifyNodeHover(null); }
        if (pixiSpatialSuspended) {
          pixiSpatialSuspended = false;
          pixiSpatialDirty = true;
        }
        draw();
      });
      canvas.addEventListener('mouseleave', function () {
        hover = null;
        hoverEdge = null;
        notifyNodeHover(null, true);
        draw();
      });
      canvas.addEventListener('wheel', function (event) {
        event.preventDefault();
        var p = localPoint(event);
        var old = view.scale;
        var factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        var next = Math.max(0.06, Math.min(3, old * factor));
        view.x = p.x - (p.x - view.x) * (next / old);
        view.y = p.y - (p.y - view.y) * (next / old);
        view.scale = next;
        scheduleDraw();
      }, { passive: false });
      canvas.addEventListener('dblclick', function () { fit(); });
    }

    /* ---------- sidecar and link editor ---------- */

    function sidecarPathFor(path) {
      if (!path) return '';
      return String(path).replace(/\.[^./\\]+$/, '') + '.nodes.json';
    }
    function workspaceGraphFile() {
      var root = workspaceRootPath();
      return root ? root + '/.digwriter/graph.json' : '';
    }
    function emptyWorkspaceGraph() {
      return { version: 2, docs: {}, links: [], views: {} };
    }
    function graphDocAbs(path) {
      var abs = resolveWorkspacePath(path);
      return abs ? filePath(abs) : '';
    }
    function sameDocPath(a, b) {
      var ra = canonicalRefPath(a).toLowerCase();
      var rb = canonicalRefPath(b).toLowerCase();
      return !!ra && ra === rb;
    }
    function graphFindKey(map, path) {
      if (!map || !path) return '';
      if(Object.hasOwn(map,path)) return path;
      var wanted = canonicalRefPath(path).toLowerCase();
      var keys = Object.keys(map);
      for (var i = 0; i < keys.length; i++) {
        if (canonicalRefPath(keys[i]).toLowerCase() === wanted) return keys[i];
      }
      return '';
    }
    function graphDocOfGlobal(id) {
      id = String(id || '');
      if (id.indexOf('doc:') !== 0) return '';
      var rest = id.slice(4);
      var cut = rest.indexOf('#');
      return cut >= 0 ? rest.slice(0, cut) : rest;
    }
    function graphViewFor(graph, path, create) {
      var key = graphFindKey(graph.views || {}, path) || graphDocAbs(path);
      if (!key) return null;
      var view = graph.views[key];
      if (!view && create) {
        view = { positions: {}, hidden: [], hiddenEdges: [], files: [], expandedNodes: [] };
        graph.views[key] = view;
      }
      if (!view) return null;
      if (!view.positions || typeof view.positions !== 'object') view.positions = {};
      if (!Array.isArray(view.hidden)) view.hidden = [];
      if (!Array.isArray(view.hiddenEdges)) view.hiddenEdges = [];
      if (!Array.isArray(view.files)) view.files = [];
      if (!Array.isArray(view.expandedNodes)) view.expandedNodes = [];
      if (!view.authors || typeof view.authors !== 'object' || Array.isArray(view.authors)) view.authors = {};
      return { key: key, view: view };
    }
    function graphAddDoc(graph, path) {
      var abs = graphDocAbs(path);
      if (!abs) return '';
      if (!graph.docs[abs]) graph.docs[abs] = { path: abs, title: basename(abs) };
      return abs;
    }
    const linkIndexes=new WeakMap();
    function graphAddLink(graph, link, owner) {
      if (!graph || !link || !link.from || !link.to) return null;
      var id = link.id || ('l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      var from = link.from;
      var to = link.to;
      var graphLink = { ...link, id: id, owner: owner || '', from: from, to: to };
      ['authorId', 'authorName', 'authorInitials', 'authorColor', 'createdAt',
        'lastEditorId', 'lastEditorName', 'lastEditorInitials', 'lastEditorColor', 'updatedAt'
      ].forEach(function (key) {
        if (link[key] != null) graphLink[key] = link[key];
      });
      if (link.bend === 1 || link.bend === -1) graphLink.bend = link.bend;
      if (isFinite(link.curvature) && Number(link.curvature) > 0) graphLink.curvature = Number(link.curvature);
      let index=linkIndexes.get(graph.links);
      const pair=l=>JSON.stringify([l.from,l.to.kind,l.to.kind==='url'?l.to.url:l.to.id]);
      if (!index || index.count!==graph.links.length) {
        index={ids:new Map(),pairs:new Map(),count:graph.links.length};
        for(const l of graph.links) { index.ids.set(l.id,l);index.pairs.set(pair(l),l); }
        linkIndexes.set(graph.links,index);
      }
      const old=index.ids.get(id);
      if(old) {
        if (link.bend===1 || link.bend===-1) old.bend=link.bend;
        if (isFinite(link.curvature) && Number(link.curvature)>0) old.curvature=Number(link.curvature);
        return old;
      }
      const key=pair(link);
      if (index.pairs.has(key)) return index.pairs.get(key);
      index.ids.set(id,graphLink);index.pairs.set(key,graphLink);index.count++;
      graph.links.push(graphLink);
      return graphLink;
    }
    function migrateLegacyNodeId(id, ownerPath) {
      id = String(id || '');
      if (!id) return '';
      var ownerAbs = graphDocAbs(ownerPath);
      if (id.indexOf('doc:') === 0) {
        var docRest = id.slice(4);
        var docCut = docRest.indexOf('#');
        var absDoc = resolveWorkspacePath(docCut >= 0 ? docRest.slice(0, docCut) : docRest);
        if (!absDoc) return id;
        var docHash = docCut >= 0 ? docRest.slice(docCut + 1) : '';
        return 'doc:' + filePath(absDoc) + (docHash ? '#' + docHash : '');
      }
      if (id.indexOf('xref:') === 0) {
        var xr = parseXrefId(id);
        if (!xr) return id;
        var absX = resolveWorkspacePath(xr.path);
        if (!absX) return id;
        if (sameDocPath(absX, ownerAbs)) return 'doc:' + ownerAbs + '#' + xr.nodeId;
        /* 外部非根目标保留精确身份；同文档根 hub 只用于指向文档根的链接。 */
        return 'doc:' + filePath(absX) + '#' + xr.nodeId;
      }
      if (id.indexOf('file:') === 0) {
        var absFile = resolveWorkspacePath(id.slice(5));
        if (absFile && /\.(md|markdown)$/i.test(absFile)) return 'doc:' + filePath(absFile);
        return absFile ? 'file:' + filePath(absFile) : id;
      }
      if (/^(heading|note|anchor):/.test(id)) return ownerAbs ? 'doc:' + ownerAbs + '#' + id : id;
      return id;
    }
    function migrateLegacyTarget(to, ownerPath) {
      if (!to) return null;
      if (to.kind === 'url') return { kind: 'url', url: to.url };
      if (to.kind === 'doc') {
        var abs = resolveWorkspacePath(to.path);
        return abs ? { kind: 'node', id: 'doc:' + filePath(abs) } : null;
      }
      if (to.kind !== 'node') return null;
      var id = migrateLegacyNodeId(to.id, ownerPath);
      return id ? { kind: 'node', id: id } : null;
    }
    function normalizeWorkspaceGraph(data) {
      var graph = { ...data,...emptyWorkspaceGraph() };
      if (!data || typeof data !== 'object') return graph;
      if (data.docs && typeof data.docs === 'object' && !Array.isArray(data.docs)) {
        Object.keys(data.docs).forEach(function (key) {
          var item = data.docs[key];
          var abs = graphDocAbs(item && item.path ? item.path : key);
          if (abs) graph.docs[abs] = { ...item, path: abs, title: (item && item.title) || basename(abs) };
        });
      }
      if (Array.isArray(data.links)) {
        data.links.forEach(function (link) {
          if (!link || !link.from || !link.to) return;
          graphAddLink(graph, link, link.owner || '');
        });
      }
      if (data.views && typeof data.views === 'object' && !Array.isArray(data.views)) {
        Object.keys(data.views).forEach(function (key) {
          var abs = graphDocAbs(key);
          var view = data.views[key];
          if (!abs || !view) return;
          graph.views[abs] = {
            ...view,
            positions: view.positions && typeof view.positions === 'object' ? view.positions : {},
            hidden: Array.isArray(view.hidden) ? view.hidden : [],
            hiddenEdges: Array.isArray(view.hiddenEdges) ? view.hiddenEdges : [],
            files: Array.isArray(view.files) ? view.files : [],
            expandedNodes: Array.isArray(view.expandedNodes) ? view.expandedNodes : []
          };
        });
      }
      return graph;
    }
    async function readLegacySidecar(path) {
      const raw=await SF.api.readGraph(sidecarPathFor(path));
      if(raw==null) return null;
      const parsed=JSON.parse(raw.replace(/^\uFEFF/,''));
      if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) throw Error('旧版图谱格式无效');
      return parsed;
    }
    function migrateWorkspaceGraph() {
      return SF.api.workspaceSnapshot(true).then(async snapshot=>{
        if(filePath(snapshot.root).replace(/\/+$/, '').toLowerCase()!==filePath(workspaceRootPath()).toLowerCase()) throw Error('工作区已改变');
        const known=new Set(snapshot.files.filter(i=>/\.nodes\.json$/i.test(i.path)).map(i=>filePath(i.path).toLowerCase()));
        const paths=new Set(snapshot.files.filter(i=>/\.(md|markdown)$/i.test(i.path)).map(i=>filePath(i.path)));
        if(docPath) paths.add(graphDocAbs(docPath));
        const rows=Array.from(paths,owner=>({owner,data:null}));
        const old=rows.filter(r=>known.has(filePath(sidecarPathFor(r.owner)).toLowerCase()));
        let index=0;
        async function read() {
          while(index<old.length) {
            const row=old[index++];
            row.data=await readLegacySidecar(row.owner);
          }
        }
        await Promise.all(Array.from({length:Math.min(4,old.length)},read));
        return rows;
      }).then(function (rows) {
        var graph = emptyWorkspaceGraph();
        rows.forEach(function (row) {
          var owner = row.owner;
          var data = row.data;
          graphAddDoc(graph, owner);
          if (!data) return;
          var view = graphViewFor(graph, owner, true).view;
          view.colors=data.colors||{};
          view.authors=data.authors||{};
          if (Array.isArray(data.expandedNodes)) view.expandedNodes=data.expandedNodes.slice();
          if (Array.isArray(data.hiddenEdges)) view.hiddenEdges=data.hiddenEdges.slice();
          (data.files || []).forEach(function (path) {
            var abs = resolveWorkspacePath(path);
            if (!abs) return;
            if (/\.(md|markdown)$/i.test(abs)) graphAddDoc(graph, abs);
            var stored = filePath(abs);
            if (view.files.indexOf(stored) < 0) view.files.push(stored);
          });
          (data.links || []).forEach(function (link) {
            if (!link || !link.from || !link.to) return;
            var from = migrateLegacyNodeId(link.from, owner);
            var to = migrateLegacyTarget(link.to, owner);
            if (from) graphAddDoc(graph, graphDocOfGlobal(from));
            if (to && to.kind === 'node') graphAddDoc(graph, graphDocOfGlobal(to.id));
            if (from && to) graphAddLink(graph, { ...link, from: from, to: to }, owner);
          });
          if (data.positions && typeof data.positions === 'object') {
            Object.keys(data.positions).forEach(function (id) {
              var pos = data.positions[id];
              if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) return;
              var mapped = id;
              if (id.indexOf('xref:') === 0) {
                var xr = parseXrefId(id);
                var xrAbs = xr ? resolveWorkspacePath(xr.path) : '';
                mapped = xrAbs ? externalTargetNodeId(xrAbs, xr.nodeId) : id;
              } else if (id.indexOf('file:') === 0 && /\.(md|markdown)$/i.test(id)) {
                mapped = 'doc:' + filePath(resolveWorkspacePath(id.slice(5)));
              }
              if (mapped && !view.positions[mapped]) view.positions[mapped] = { x: Number(pos.x), y: Number(pos.y) };
            });
          }
          (data.hidden || []).forEach(function (id) {
            if (typeof id !== 'string' || !id) return;
            var mapped = id;
            if (id.indexOf('xref:') === 0) {
              var xr2 = parseXrefId(id);
              var xr2Abs = xr2 ? resolveWorkspacePath(xr2.path) : '';
              mapped = xr2Abs ? externalTargetNodeId(xr2Abs, xr2.nodeId) : id;
            } else if (id.indexOf('file:') === 0 && /\.(md|markdown)$/i.test(id)) {
              mapped = 'doc:' + filePath(resolveWorkspacePath(id.slice(5)));
            }
            /* 旧数据里隐藏的 doc/xref 往往是“同一外部文档的重复占位”。
               迁移到单 hub 后不能再把整个外部文档隐藏，否则该文档的
               入边/出边会一起消失；外部 hub 迁移时恢复显示。 */
            if (mapped.indexOf('doc:') === 0) {
              var mappedDoc = graphDocOfGlobal(mapped);
              if (mappedDoc && !sameDocPath(mappedDoc, owner)) return;
            }
            if (view.hidden.indexOf(mapped) < 0) view.hidden.push(mapped);
          });
        });
        return graph;
      });
    }
    var workspaceStore = null;
    function graphAlert(message) {
      const panel=document.getElementById('kb-panel');
      if (!panel) {toast(message);return;}
      let notice=panel.querySelector('.ge-notice');
      if(!message) { notice?.remove();return; }
      if(!notice) {
        notice=document.createElement('div');
        notice.className='ge-notice';
        notice.setAttribute('role','alert');
        const msg=document.createElement('span'), save=document.createElement('button');
        save.type='button';
        save.textContent='另存图谱副本';
        save.onclick=async()=>{
          const store=workspaceStore;
          if(!store || !workspaceGraph || store.path!==workspaceGraphFile()) return;
          const file=store.path.replace(/graph\.json$/, 'graph.recovery-'+Date.now()+'-'+crypto.randomUUID()+'.json');
          const contents=JSON.stringify(workspaceGraph,null,2)+'\n';
          try {
            await SF.api.writeDoc(file,contents);
            if (workspaceStore===store && contents===JSON.stringify(workspaceGraph,null,2)+'\n') store.modified=false;
            toast('图谱副本已保存到 .digwriter/'+basename(file));
          } catch { toast('副本保存失败，请检查工作区写入权限'); }
        };
        notice.append(msg,save);
        panel.insertBefore(notice,panel.querySelector('.ge-bar'));
      }
      notice.firstChild.textContent=message;
    }
    function loadWorkspaceGraph(force) {
      const file=workspaceGraphFile();
      if (!file) return Promise.resolve(emptyWorkspaceGraph());
      if (workspaceGraphLoading) {
        if (workspaceGraphLoadingPath===file) return workspaceGraphLoading;
        return workspaceGraphLoading.then(()=>loadWorkspaceGraph(true));
      }
      if (!force && workspaceGraph && workspaceGraphPath.toLowerCase()===file.toLowerCase()) {
        return Promise.resolve(workspaceGraph);
      }
      const store=new SF.GraphStore(file,SF.api,graphAlert);
      graphAlert('');
      workspaceGraphLoadingPath=file;
      workspaceGraphLoading=Promise.resolve(workspaceStore?.flush()).then(()=>{
        if (file!==workspaceGraphFile()) return emptyWorkspaceGraph();
        return store.load(normalizeWorkspaceGraph,migrateWorkspaceGraph,emptyWorkspaceGraph);
      }).then(graph=>{
        if (file!==workspaceGraphFile()) return emptyWorkspaceGraph();
        workspaceStore=store;
        workspaceGraph=graph;
        workspaceGraphPath=file;
        docsCache=Object.keys(graph.docs).map(path=>({path,title:basename(path)}));
        return graph;
      }).finally(()=>{
        workspaceGraphLoading=null;
        workspaceGraphLoadingPath='';
      });
      return workspaceGraphLoading;
    }
    function writeWorkspaceGraph(graph) {
      projections=new WeakMap();
      if (!workspaceStore || workspaceGraphFile()!==workspaceStore.path || workspaceGraph!==graph)
        return Promise.resolve(false);
      return workspaceStore.save(graph);
    }
    async function flushGraph() {
      if (workspaceGraphLoading) await workspaceGraphLoading;
      return !workspaceStore || workspaceStore.flush();
    }
    function viewNodeIdFromGlobal(id, currentPath) {
      id = String(id || '');
      if (!id) return '';
      if (id.indexOf('doc:') === 0) {
        var rest = id.slice(4);
        var cut = rest.indexOf('#');
        var abs = cut >= 0 ? rest.slice(0, cut) : rest;
        var nodeId = cut >= 0 ? rest.slice(cut + 1) : '';
        if (sameDocPath(abs, currentPath)) return nodeId || rootId;
        if (nodeId) {
          var rel = workspaceRelative(abs) || canonicalRefPath(abs);
          if (rel) return 'xref:' + rel + '#' + nodeId;
        }
        return 'doc:' + abs;
      }
      return id;
    }
    function globalNodeIdFromView(id, ownerPath) {
      id = String(id || '');
      if (!id) return '';
      var ownerAbs = graphDocAbs(ownerPath);
      if (id.indexOf('doc:') === 0) {
        var docRest = id.slice(4);
        var docCut = docRest.indexOf('#');
        var absDoc = resolveWorkspacePath(docCut >= 0 ? docRest.slice(0, docCut) : docRest);
        var docNodeId = docCut >= 0 ? docRest.slice(docCut + 1) : '';
        if (absDoc && sameDocPath(absDoc, ownerAbs)) {
          return 'doc:' + ownerAbs + (docNodeId ? '#' + docNodeId : '');
        }
        return absDoc ? 'doc:' + filePath(absDoc) + (docNodeId ? '#' + docNodeId : '') : id;
      }
      if (id.indexOf('xref:') === 0) {
        var xr = parseXrefId(id);
        if (!xr) return '';
        var absX = resolveWorkspacePath(xr.path);
        if (!absX) return '';
        if (sameDocPath(absX, ownerAbs)) return 'doc:' + ownerAbs + '#' + xr.nodeId;
        /* 外部非根目标保留精确身份；同文档根 hub 只用于指向文档根的链接。 */
        return 'doc:' + filePath(absX) + '#' + xr.nodeId;
      }
      if (id.indexOf('file:') === 0) {
        var absFile = resolveWorkspacePath(id.slice(5));
        if (absFile && /\.(md|markdown)$/i.test(absFile)) return 'doc:' + filePath(absFile);
        return absFile ? 'file:' + filePath(absFile) : id;
      }
      if (/^(heading|note|anchor):/.test(id)) return 'doc:' + ownerAbs + '#' + id;
      return id;
    }
    function viewTargetFromGlobal(to, currentPath) {
      if (!to) return null;
      if (to.kind === 'url') return { kind: 'url', url: to.url };
      if (to.kind !== 'node') return null;
      var id = viewNodeIdFromGlobal(to.id, currentPath);
      return id ? { kind: 'node', id: id } : null;
    }
    function graphViewLink(link, currentPath) {
      if (!link || !link.from || !link.to) return null;
      var from = viewNodeIdFromGlobal(link.from, currentPath);
      var to = viewTargetFromGlobal(link.to, currentPath);
      if (!from || !to) return null;
      var viewLink = { id: link.id, from: from, to: to };
      if (link.bend === 1 || link.bend === -1) viewLink.bend = link.bend;
      if (isFinite(link.curvature) && Number(link.curvature) > 0) viewLink.curvature = Number(link.curvature);
      return viewLink;
    }
    function graphLinkTouchesDoc(link, path) {
      if (!link) return false;
      return sameDocPath(graphDocOfGlobal(link.from), path) ||
        (link.to && link.to.kind === 'node' && sameDocPath(graphDocOfGlobal(link.to.id), path));
    }
    function graphLinkShouldHide(link, currentPath) {
      if (!link || !link.to) return false;
      var fromDoc = graphDocOfGlobal(link.from);
      var toDoc = graphDocOfGlobal(link.to.id);
      /* 指向本文档的边：只在本视图中隐藏；从本文档指出去的边：全局删除。
         外部文档之间的边不删除来源，仅在当前视图隐藏。 */
      if (toDoc && sameDocPath(toDoc, currentPath)) return true;
      if (fromDoc) return !sameDocPath(fromDoc, currentPath);
      /* URL/file 之类没有所属文档的 source：按边的 owner 判断。
         当前文档创建的连接仍然是“指出去”，不能误降级为只隐藏。 */
      return !sameDocPath(link.owner, currentPath);
    }
    function buildViewSidecar(graph, path) {
      var currentPath = graphDocAbs(path);
      var entry = graphViewFor(graph, currentPath, true);
      var view = entry ? entry.view : { positions: {}, hidden: [], hiddenEdges: [] };
      var hiddenEdges = Object.create(null);
      (view.hiddenEdges || []).forEach(function (id) { if (id) hiddenEdges[id] = true; });
      var links = [];
      var linkIds = Object.create(null);
      function addViewLink(link) {
        if (!link || hiddenEdges[link.id] || linkIds[link.id]) return;
        var viewLink = graphViewLink(link, currentPath);
        if (!viewLink) return;
        linkIds[link.id] = true;
        links.push(viewLink);
      }
      graph.links.forEach(function (link) {
        if (graphLinkTouchesDoc(link, currentPath)) addViewLink(link);
      });
      /* 右键“展开邻居”只展开被点中的节点，而不是整张图多一跳。 */
      var expanded = Object.create(null);
      (view.expandedNodes || []).forEach(function (id) {
        if (id) expanded[id] = true;
      });
      /* 展开文档 hub 时，该文档内的具体目标节点是 hub 的邻居：只按
         节点 id 匹配会漏掉这些“目标 → 目标”的边，所以额外按所属文档
         展开；展开某个目标节点时仍只展开它自己的边。 */
      var expandedHubs = Object.create(null);
      Object.keys(expanded).forEach(function (id) {
        var global = globalNodeIdFromView(id, currentPath);
        if (/^doc:[^#]+$/.test(global)) expandedHubs[global] = true;
      });
      if (Object.keys(expanded).length) {
        graph.links.forEach(function (link) {
          if (!link || linkIds[link.id]) return;
          var fromView = viewNodeIdFromGlobal(link.from, currentPath);
          var toView = link.to && link.to.kind === 'node'
            ? viewNodeIdFromGlobal(link.to.id, currentPath) : '';
          var fromDoc = 'doc:' + graphDocOfGlobal(link.from);
          var toDoc = link.to && link.to.kind === 'node'
            ? 'doc:' + graphDocOfGlobal(link.to.id) : '';
          if (expanded[fromView] || (toView && expanded[toView]) ||
              expandedHubs[fromDoc] || (toDoc && expandedHubs[toDoc])) {
            addViewLink(link);
          }
        });
      }
      var positions = {};
      Object.keys(view.positions || {}).forEach(function (id) {
        var pos = view.positions[id];
        if (pos && isFinite(pos.x) && isFinite(pos.y)) positions[id] = { x: Number(pos.x), y: Number(pos.y) };
      });
      return {
        version: 1,
        links: links,
        files: (view.files || []).slice(),
        positions: positions,
        colors: Object.assign({}, view.colors || {}),
        hidden: (view.hidden || []).slice(),
        hiddenEdges: (view.hiddenEdges || []).slice(),
        expandedNodes: (view.expandedNodes || []).slice(),
        authors: Object.assign({}, view.authors || {})
      };
    }
    function loadSidecar(path) {
      sidecarDoc = path || '';
      sidecarPath = sidecarPathFor(path);
      return loadWorkspaceGraph().then(function (graph) {
        if (sidecarDoc !== (path || '')) return;
        sidecar = buildViewSidecar(graph || emptyWorkspaceGraph(), path || '');
        nodeColorOverrides = Object.assign(Object.create(null), sidecar.colors || {});
        viewBaseLinks = (sidecar.links || []).map(function (link) {
          return { id: link.id, from: link.from, to: link.to && { kind: link.to.kind, id: link.to.id, url: link.to.url } };
        });
      });
    }
    function exportViewState() {
      try { return JSON.parse(JSON.stringify(sidecar || {})); } catch (e) { return null; }
    }
    function importViewState(state) {
      if (!state || typeof state !== 'object') return false;
      try {
        sidecar = JSON.parse(JSON.stringify(state));
        nodeColorOverrides = Object.assign(Object.create(null), sidecar.colors || {});
        viewBaseLinks = (sidecar.links || []).map(function (link) {
          return { id: link.id, from: link.from, to: link.to && { kind: link.to.kind, id: link.to.id, url: link.to.url } };
        });
        saveSidecar();
        return refresh(false, true);
      } catch (e) { return false; }
    }

    function saveSidecar() {
      if (!workspaceGraph) return;
      var currentPath = graphDocAbs(docPath);
      var entry = graphViewFor(workspaceGraph, currentPath, true);
      if (!entry) return;
      var view = entry.view;
      var current = sidecar.links || [];
      current.forEach(function (link) {
        if (!link) return;
        if (!link.id) link.id = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      });
      const savedLinks=new Map(workspaceGraph.links.map(link=>[link.id,link]));
      current.forEach(function (link) {
        if (!link || !link.from || !link.to) return;
        var from = globalNodeIdFromView(link.from, currentPath);
        var to = link.to.kind === 'url'
          ? { kind: 'url', url: link.to.url }
          : { kind: 'node', id: globalNodeIdFromView(link.to.id, currentPath) };
        if (!from || !to || (to.kind === 'node' && !to.id)) return;
        graphAddDoc(workspaceGraph, graphDocOfGlobal(from));
        if (to.kind === 'node') graphAddDoc(workspaceGraph, graphDocOfGlobal(to.id));
        var existing = savedLinks.get(link.id);
        if (existing) {
          /* 继承进来的共享边只更新端点；owner 仍属于最初声明它的文档，
             否则保存别的视图会把入边的归属改掉。 */
          existing.from = from;
          existing.to = to;
          if (link.bend === 1 || link.bend === -1) existing.bend = link.bend;
          if (isFinite(link.curvature) && Number(link.curvature) > 0) existing.curvature = Number(link.curvature);
        } else {
          var added = { ...link, id: link.id, owner: currentPath, from: from, to: to };
          if (link.bend === 1 || link.bend === -1) added.bend = link.bend;
          if (isFinite(link.curvature) && Number(link.curvature) > 0) added.curvature = Number(link.curvature);
          workspaceGraph.links.push(added);
          savedLinks.set(added.id,added);
        }
      });
      view.hidden = (sidecar.hidden || []).slice();
      view.hiddenEdges = (sidecar.hiddenEdges || []).slice();
      view.expandedNodes = (sidecar.expandedNodes || []).slice();
      view.colors = Object.assign({}, sidecar.colors || {});
      var positions = {};
      Object.keys(sidecar.positions || {}).forEach(function (id) {
        var pos = sidecar.positions[id];
        if (pos && isFinite(pos.x) && isFinite(pos.y)) positions[id] = { x: Number(pos.x), y: Number(pos.y) };
      });
      view.positions = positions;
      view.files = (sidecar.files || []).map(function (path) { return filePath(path); }).filter(Boolean);
      view.authors = Object.assign({}, sidecar.authors || {});
      workspaceGraph.views[entry.key] = view;
      viewBaseLinks = current.map(function (link) {
        return { id: link.id, from: link.from, to: link.to && { kind: link.to.kind, id: link.to.id, url: link.to.url } };
      });
      writeWorkspaceGraph(workspaceGraph);
    }
    function addExplicitLink(fromId, target) {
      unhideLinkTarget(target);
      var link = { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), from: fromId, to: target };
      if (window.SF.collab) window.SF.collab.stamp(link);
      sidecar.links.push(link);
      saveSidecar();
      return refresh(false, true);
    }
    /* 只校验剪贴板文本能否作为链接目标，不创建节点/边。 */
    function inspectLinkText(text) {
      text = String(text == null ? '' : text).trim();
      if (!text) return { ok: false, reason: '剪贴板为空' };
      if (/^(https?:|mailto:)/i.test(text)) {
        return { ok: true, kind: 'url', label: text };
      }
      var parsed = parseNodeReference(text);
      if (!parsed || !parsed.path) {
        return { ok: false, reason: '剪贴板中没有可识别的节点链接路径' };
      }
      return {
        ok: true,
        kind: parsed.nodeId ? 'node' : 'file',
        label: parsed.nodeId || parsed.path,
        path: parsed.path,
        nodeId: parsed.nodeId || ''
      };
    }
    function addLinkFromText(fromId, text) {
      return ensureGraphForCurrentDoc().then(function () {
        return addLinkFromTextNow(fromId, text);
      });
    }
    function addLinkFromTextNow(fromId, text) {
      var from = nodeById(fromId);
      if (!from) { toast('节点不存在'); return Promise.resolve(false); }
      text = String(text == null ? '' : text).trim();
      if (!text) { toast('剪贴板为空'); return Promise.resolve(false); }
      var target = null;
      if (/^(https?:|mailto:)/i.test(text)) {
        target = { kind: 'url', url: text };
      } else {
        var parsed = parseNodeReference(text);
        if (!parsed) { toast('剪贴板中没有可识别的节点链接路径'); return Promise.resolve(false); }
        var targetNode = parsed.nodeId
          ? addXrefNode(parsed.path, parsed.nodeId)
          : (/\.(md|markdown)$/i.test(parsed.path) ? addDocNode(parsed.path) : addFileNode(parsed.path));
        if (!targetNode) { toast('无法解析剪贴板中的文档路径'); return Promise.resolve(false); }
        target = { kind: 'node', id: targetNode.id };
      }
      var fromCanon = canonicalNodeId(fromId);
      var toCanon = target.kind === 'node' ? canonicalNodeId(target.id) : 'url:' + target.url;
      if (target.kind === 'node' && sameNodeIdentity(fromCanon, toCanon)) {
        toast('不能连接到自身');
        return Promise.resolve(false);
      }
      var duplicate = (sidecar.links || []).some(function (link) {
        if (!link || !sameNodeIdentity(linkFromNodeId(link), fromCanon)) return false;
        if (target.kind === 'url') return link.to && link.to.kind === 'url' && link.to.url === target.url;
        return sameNodeIdentity(canonicalNodeId(linkTargetNodeId(link)), toCanon);
      });
      if (duplicate) { toast('已存在相同的链接'); return Promise.resolve(false); }
      return addExplicitLink(fromId, target).then(function () {
        toast('已从当前节点链接到剪贴板内容');
        return true;
      });
    }
    /* 反向：剪贴板中的节点/网址作为起点，链入当前节点。 */
    function addLinkFromTextToNode(toId, text) {
      return ensureGraphForCurrentDoc().then(function () {
        return addLinkFromTextToNodeNow(toId, text);
      });
    }
    function addLinkFromTextToNodeNow(toId, text) {
      var to = nodeById(toId);
      if (!to) { toast('节点不存在'); return Promise.resolve(false); }
      text = String(text == null ? '' : text).trim();
      if (!text) { toast('剪贴板为空'); return Promise.resolve(false); }
      var sourceNode = null;
      if (/^(https?:|mailto:)/i.test(text)) {
        sourceNode = addUrlNode(text);
      } else {
        var parsed = parseNodeReference(text);
        if (!parsed) { toast('剪贴板中没有可识别的节点链接路径'); return Promise.resolve(false); }
        sourceNode = parsed.nodeId
          ? addXrefNode(parsed.path, parsed.nodeId)
          : (/\.(md|markdown)$/i.test(parsed.path) ? addDocNode(parsed.path) : addFileNode(parsed.path));
      }
      if (!sourceNode) { toast('无法解析剪贴板中的文档路径'); return Promise.resolve(false); }
      var fromCanon = canonicalNodeId(sourceNode.id);
      var toCanon = canonicalNodeId(toId);
      if (sameNodeIdentity(fromCanon, toCanon)) {
        toast('不能连接到自身');
        return Promise.resolve(false);
      }
      var duplicate = (sidecar.links || []).some(function (link) {
        if (!link || !sameNodeIdentity(linkFromNodeId(link), fromCanon)) return false;
        return sameNodeIdentity(canonicalNodeId(linkTargetNodeId(link)), toCanon);
      });
      if (duplicate) { toast('已存在相同的链接'); return Promise.resolve(false); }
      return addExplicitLink(sourceNode.id, { kind: 'node', id: toId }).then(function () {
        toast('已从剪贴板链入当前节点');
        return true;
      });
    }
    function nodeIdForTarget(to) {
      if (!to) return '';
      if (to.kind === 'url') return 'url:' + to.url;
      if (to.kind === 'doc') {
        var absDoc = resolveWorkspacePath(to.path);
        if (!absDoc) return '';
        if (canonicalRefPath(absDoc).toLowerCase() === canonicalRefPath(docPath).toLowerCase()) return rootId;
        return 'doc:' + absDoc;
      }
      if (to.kind !== 'node') return '';
      var id = String(to.id || '');
      if (!id) return '';
      if (id.indexOf('doc:') === 0) {
        /* 全局 doc id 可能带 #heading/note/anchor；外部目标必须保留目标身份，
           不能无条件折叠成 doc hub。 */
        return viewNodeIdFromGlobal(id, docPath);
      }
      if (id.indexOf('file:') === 0) {
        var absFile = resolveWorkspacePath(id.slice(5));
        if (absFile && /\.(md|markdown)$/i.test(absFile)) {
          if (canonicalRefPath(absFile).toLowerCase() === canonicalRefPath(docPath).toLowerCase()) return rootId;
          return 'doc:' + absFile;
        }
        return id;
      }
      if (id.indexOf('xref:') === 0) {
        var xr = parseXrefId(id);
        if (!xr) return id;
        var absX = resolveWorkspacePath(xr.path);
        if (!absX) return id;
        var relX = canonicalRefPath(absX);
        /* 指向当前文档的 xref 在图中落到本地节点上。 */
        if (relX.toLowerCase() === canonicalRefPath(docPath).toLowerCase()) {
          var local = nodeById(xr.nodeId);
          if (local) return local.id;
          if (xr.nodeId.indexOf('heading:') === 0) {
            var desc = headingByDomId[xr.nodeId.slice(8)];
            if (desc) {
              var visible = nearestVisibleAncestor(desc);
              if (visible) return visible;
            }
          }
          return rootId;
        }
        /* 外部文档根仍是单 hub，但具体非根目标要有独立节点。 */
        return externalTargetNodeId(absX, xr.nodeId) || id;
      }
      return id;
    }
    function linkTargetNodeId(link) {
      return link ? nodeIdForTarget(link.to) : '';
    }
    /* 旧版 sidecar 可能把 doc/xref/file 的 id 存成不同大小写或相对路径；
       删除节点/旧边时统一换算成当前图中的规范身份，避免“找不到”。 */
    function canonicalNodeId(id) {
      id = String(id || '');
      if (id.indexOf('doc:') === 0) {
        return viewNodeIdFromGlobal(id, docPath);
      }
      if (id.indexOf('file:') === 0) {
        var absFile = resolveWorkspacePath(id.slice(5));
        if (absFile && /\.(md|markdown)$/i.test(absFile)) {
          if (canonicalRefPath(absFile).toLowerCase() === canonicalRefPath(docPath).toLowerCase()) return rootId;
          return 'doc:' + absFile;
        }
        return id;
      }
      if (id.indexOf('xref:') === 0) {
        /* 旧的 xref 边在中央图中归一到 doc hub；当前文档 xref 落到本地节点。 */
        return nodeIdForTarget({ kind: 'node', id: id });
      }
      /* 非 Markdown 文件节点的 id 仍按 sidecar 里保存的路径原样使用；
         Markdown 统一换算成 doc 身份，避免旧 file: 链接和 doc 节点脱节。 */
      return id;
    }
    function linkFromNodeId(link) {
      return link ? canonicalNodeId(link.from) : '';
    }
    function unhideLinkTarget(to) {
      if (!to) return;
      unhideNodeId(nodeIdForTarget(to));
      if (to.kind === 'node' && to.id && to.id.indexOf('xref:') === 0) {
        var xr = parseXrefId(to.id);
        if (xr) {
          var abs = resolveWorkspacePath(xr.path);
          if (abs) unhideNodeId('xref:' + canonicalRefPath(abs) + '#' + xr.nodeId);
        }
        unhideNodeId(String(to.id));
      } else if (to.kind === 'doc') {
        var absDoc = resolveWorkspacePath(to.path);
        if (absDoc) unhideNodeId('doc:' + absDoc);
      }
    }
    function linkTargetText(link) {
      if (!link || !link.to) return '';
      if (link.to.kind === 'url') return link.to.url;
      var n = nodeById(linkTargetNodeId(link));
      if (n) return n.title;
      if (link.to.kind === 'doc') return basename(link.to.path);
      if (link.to.kind === 'node' && link.to.id && link.to.id.indexOf('xref:') === 0) {
        var xr = parseXrefId(link.to.id);
        if (xr) return xrefNodeLabel(xr.path, xr.nodeId);
      }
      return link.to.id || '';
    }
    function explicitLinksOf(n) {
      if (!n) return [];
      var nodeId = canonicalNodeId(n.id);
      return (sidecar.links || []).filter(function (link) {
        if (!link) return false;
        return sameNodeIdentity(canonicalNodeId(link.from), nodeId) ||
          sameNodeIdentity(linkTargetNodeId(link), nodeId);
      });
    }
    function refreshLinkList() {
      var listEl = document.getElementById('node-link-list');
      if (!listEl || !linkNode) return;
      listEl.innerHTML = '';
      var links = explicitLinksOf(linkNode);
      if (!links.length) {
        var empty = document.createElement('div');
        empty.className = 'node-link-empty';
        empty.textContent = '还没有连接。用下面的表单添加。';
        listEl.appendChild(empty);
      }
      links.forEach(function (link) {
        var row = document.createElement('div');
        row.className = 'node-link-row';
        var linkNodeId = canonicalNodeId(linkNode.id);
        var dir = sameNodeIdentity(canonicalNodeId(link.from), linkNodeId) ? '→ ' : '← ';
        var label = document.createElement('span');
        label.textContent = dir + linkTargetText(link);
        row.appendChild(label);
        if (link.authorName) {
          var authorEl = document.createElement('span');
          authorEl.className = 'node-link-author';
          authorEl.textContent = link.authorName;
          row.appendChild(authorEl);
        }
        var del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.title = '删除连接';
        del.addEventListener('click', function () {
          sidecar.links = sidecar.links.filter(function (x) { return x !== link; });
          saveSidecar();
          refresh().then(refreshLinkList);
        });
        row.appendChild(del);
        listEl.appendChild(row);
      });
    }
    async function scanDocs(force) {
      if (docsCache && !force) return docsCache;
      const root=workspaceRootPath();
      if (!root || !SF.api?.workspaceSnapshot) return [];
      try {
        const snapshot=await SF.api.workspaceSnapshot();
        if(root!==workspaceRootPath()) return [];
        const docs=snapshot.files.filter(item=>/\.(md|markdown)$/i.test(item.path))
          .map(({path})=>({path:filePath(path),title:basename(path)}));
        if(docs.length) docsCache=docs;
        return docs;
      } catch { return []; }
    }
    function contextMenuAt(event) {
      var n = event ? nodeAt(localPoint(event)) : null;
      hover = n;
      notifyNodeHover(n);
      draw();
      return n;
    }
    function edgeContextMenuAt(event) {
      var edge = event ? edgeAt(localPoint(event)) : null;
      if (!edge) return null;
      hover = null;
      hoverEdge = edge;
      notifyNodeHover(null);
      draw();
      return edge;
    }

    /* ---------- workspace file picker ---------- */
    var filePickerFiles = [];
    var filePickerSelected = Object.create(null);
    var filePickerSeq = 0;
    var filePickerState = 'idle';
    var filePickerError = '';
    var filePickerRoot = '';
    var filePickerSearchTimer = null;
    async function scanWorkspaceFiles(knownRoot) {
      const snapshot=await SF.api.workspaceSnapshot(true);
      if(filePath(snapshot.root).replace(/\/+$/,'').toLowerCase()!==knownRoot.toLowerCase()) throw Error('工作区已切换');
      const files=snapshot.files.filter(item=>!/\.nodes\.json$/i.test(item.path))
        .map(item=>({path:filePath(item.path),name:basename(item.path),search:item.path.replace(/\\/g,'/').toLowerCase()}));
      return {files,errors:snapshot.skipped ? ['skipped'] : []};
    }
    function filePickerRelative(path) {
      var p = filePath(path);
      var root = filePickerRoot;
      if (root) {
        var prefix = root.charAt(root.length - 1) === '/' ? root : root + '/';
        if (p.toLowerCase() === root.toLowerCase()) return basename(p);
        if (p.toLowerCase().indexOf(prefix.toLowerCase()) === 0) return p.slice(prefix.length);
      }
      return p;
    }
    function updateFilePickerFooter(shown, visibleSelected) {
      var statusEl = document.getElementById('node-file-status');
      var addEl = document.getElementById('node-file-add');
      var retryEl = document.getElementById('node-file-retry');
      var count = Object.keys(filePickerSelected).length;
      var retryable = filePickerState === 'error' || (filePickerState === 'ready' && !!filePickerError);
      if (retryEl) retryEl.classList.toggle('hidden', !retryable);
      if (statusEl) {
        if (filePickerState === 'scanning') {
          statusEl.textContent = '正在扫描工作区…';
        } else if (filePickerState === 'error') {
          statusEl.textContent = '扫描失败：' + (filePickerError || '无法读取工作区');
        } else {
          var text = shown + ' / ' + filePickerFiles.length + ' 个文件 · 已选 ' + count;
          if (count > (visibleSelected || 0)) text += '（含筛选外）';
          if (filePickerError) text += ' · ' + filePickerError;
          statusEl.textContent = text;
        }
      }
      if (addEl) {
        addEl.disabled = filePickerState !== 'ready' || !count;
        addEl.textContent = filePickerState === 'scanning' ? '扫描中…' : (count ? '添加 ' + count + ' 个节点' : '添加节点');
      }
    }
    function renderFilePicker() {
      const container=document.getElementById('node-file-list');
      if (!container) return;
      const modal=document.getElementById('node-file-editor');
      modal?.setAttribute('aria-busy',String(filePickerState==='scanning'));
      const q=document.getElementById('node-file-search')?.value.trim().replace(/\\/g,'/').toLowerCase();
      const found=q?filePickerFiles.filter(item=>item.search.includes(q)):filePickerFiles;
      let selected=found.reduce((n,f)=>n+Number(!!filePickerSelected[f.path]),0);
      updateFilePickerFooter(found.length,selected);
      container.replaceChildren();
      container.onscroll=container.onkeydown=null;
      if (!found.length) {
        const empty=document.createElement('div');
        empty.className='graph-file-empty';
        empty.textContent=filePickerState==='scanning'?'正在扫描工作区…':
          filePickerState==='error'?'扫描失败，'+(filePickerError||'无法读取工作区'):q?'没有匹配的文件':'工作区里没有可添加的文件';
        container.append(empty);
        return;
      }
      const height=34;
      const space=document.createElement('div');
      space.style.cssText='position:relative;height:'+(height*found.length)+'px';
      container.append(space);
      container.scrollTop=0;
      const live=new Map();
      function mount() {
        const start=Math.max(0,Math.floor(container.scrollTop/height)-6);
        const end=Math.min(found.length,Math.ceil((container.scrollTop+container.clientHeight)/height)+6);
        for(const [idx,row] of live) if ((idx<start || idx>=end) && !row.contains(document.activeElement)) {
          row.remove();live.delete(idx);
        }
        let next=null;
        for(let idx=end-1;idx>=start;idx--) {
          if (live.has(idx)) { next=live.get(idx);continue; }
          const item=found[idx];
          const row=document.createElement('label');
          row.className='graph-file-row';
          row.title=item.path;
          row.style.cssText='position:absolute;left:0;right:0;top:'+height*idx+'px;height:'+height+'px;box-sizing:border-box';
          const box=document.createElement('input');
          box.type='checkbox';
          box.dataset.idx=idx;
          box.setAttribute('aria-label',item.path);
          box.checked=!!filePickerSelected[item.path];
          box.onchange=()=>{
            if (box.checked) { filePickerSelected[item.path]=true; selected++; }
            else { delete filePickerSelected[item.path]; selected--; }
            updateFilePickerFooter(found.length,selected);
          };
          const name=document.createElement('span'), dir=document.createElement('span');
          name.className='graph-file-name';name.textContent=item.name;
          dir.className='graph-file-dir';dir.textContent=dirname(filePickerRelative(item.path))||'.';
          row.append(box,name,dir);
          space.insertBefore(row,next);
          next=row;live.set(idx,row);
        }
      }
      let raf=0;
      container.onscroll=()=>{if(!raf) raf=requestAnimationFrame(()=>{raf=0;if(space.isConnected)mount();});};
      container.onkeydown=e=>{
        if (!e.target.dataset.idx || !['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
        e.preventDefault();e.stopPropagation();
        const idx=e.key==='Home'?0:e.key==='End'?found.length-1:+e.target.dataset.idx+(e.key==='ArrowUp'?-1:1);
        if(idx<0 || idx>=found.length) return;
        if(!live.has(idx)) { container.scrollTop=idx*height;mount(); }
        live.get(idx)?.firstChild.focus();
      };
      mount();
    }
    function startFilePickerScan() {
      var seq = ++filePickerSeq;
      filePickerState = 'scanning';
      filePickerError = '';
      filePickerRoot = '';
      filePickerFiles = [];
      renderFilePicker();
      var knownRoot = options.getRoot ? options.getRoot() : '';
      var liveApi = (window.SF && window.SF.api) ? window.SF.api : api;
      var start;
      try {
        start = knownRoot ? Promise.resolve(knownRoot) : (liveApi && liveApi.workspaceRoot ? Promise.resolve(liveApi.workspaceRoot()) : Promise.resolve(''));
      } catch (err) {
        start = Promise.reject(err);
      }
      start.then(function (root) {
        if (seq !== filePickerSeq) return null;
        root = filePath(root || '').replace(/\/+$/, '');
        if (!root) {
          filePickerState = 'error';
          filePickerError = '未找到工作区目录';
          renderFilePicker();
          return null;
        }
        filePickerRoot = root;
        return scanWorkspaceFiles(root).then(function (result) {
          if (seq !== filePickerSeq) return;
          filePickerFiles = (result.files || []).sort(function (a, b) { return a.path.localeCompare(b.path); });
          if (result.errors && result.errors.length) {
            filePickerError = filePickerFiles.length ? '部分目录读取失败' : '无法读取工作区目录';
          } else {
            filePickerError = '';
          }
          filePickerState = (!filePickerFiles.length && filePickerError) ? 'error' : 'ready';
          renderFilePicker();
        });
      }).catch(function (err) {
        if (seq !== filePickerSeq) return;
        filePickerState = 'error';
        filePickerError = String((err && err.message) || err || '未知错误');
        renderFilePicker();
      });
    }
    function openFilePicker() {
      if (!docPath) { toast('请先打开一个 Markdown 文档'); return; }
      var modal = document.getElementById('node-file-editor');
      if (!modal) return;
      var input = document.getElementById('node-file-search');
      if (input) input.value = '';
      filePickerSelected = Object.create(null);
      filePickerFiles = [];
      filePickerRoot = '';
      filePickerState = 'scanning';
      filePickerError = '';
      var backdrop = document.getElementById('node-file-backdrop');
      if (backdrop) backdrop.classList.remove('hidden');
      modal.classList.remove('hidden');
      if (input) input.focus();
      startFilePickerScan();
    }
    function closeFilePicker() {
      filePickerSeq += 1;
      if (filePickerSearchTimer) {
        clearTimeout(filePickerSearchTimer);
        filePickerSearchTimer = null;
      }
      var modal = document.getElementById('node-file-editor');
      if (modal) modal.classList.add('hidden');
      const list=document.getElementById('node-file-list');
      if(list){list.onscroll=list.onkeydown=null;list.replaceChildren();}
      filePickerFiles=[];
      var backdrop = document.getElementById('node-file-backdrop');
      if (backdrop) backdrop.classList.add('hidden');
    }
    function addFileNodes(paths) {
      var added = [];
      if (!Array.isArray(sidecar.files)) sidecar.files = [];
      var files = new Set(sidecar.files);
      var known = new Set((docsCache || []).map(function (d) { return docIdentity(d.path); }));
      (paths || []).forEach(function (path) {
        path = filePath(path);
        if (!path) return;
        if (!files.has(path)) {
          files.add(path);
          sidecar.files.push(path);
          added.push(path);
          if (workspaceGraph && /\.(md|markdown)$/i.test(path)) {
            graphAddDoc(workspaceGraph, path);
            var key = docIdentity(path);
            if (docsCache && !known.has(key)) {
              known.add(key);
              docsCache.push({ path: path, title: basename(path) });
            }
          }
        }
      });
      if (!added.length) { toast('选中的文件已经在图谱中'); return; }
      saveSidecar();
      return refresh().then(function () {
        toast('已添加 ' + added.length + ' 个节点');
      });
    }
    function addSelectedFileNodes() {
      var paths = Object.keys(filePickerSelected);
      if (!paths.length) return;
      closeFilePicker();
      addFileNodes(paths);
    }
    function bindFilePicker() {
      var modal = document.getElementById('node-file-editor');
      if (!modal) return;
      var closeBtn = document.getElementById('node-file-close');
      var cancelBtn = document.getElementById('node-file-cancel');
      var addBtn = document.getElementById('node-file-add');
      var retryBtn = document.getElementById('node-file-retry');
      var search = document.getElementById('node-file-search');
      var backdrop = document.getElementById('node-file-backdrop');
      if (closeBtn) closeBtn.addEventListener('click', closeFilePicker);
      if (cancelBtn) cancelBtn.addEventListener('click', closeFilePicker);
      if (addBtn) addBtn.addEventListener('click', addSelectedFileNodes);
      if (retryBtn) retryBtn.addEventListener('click', startFilePickerScan);
      if (backdrop) backdrop.addEventListener('click', closeFilePicker);
      if (search) search.addEventListener('input', function () {
        if (filePickerSearchTimer) clearTimeout(filePickerSearchTimer);
        filePickerSearchTimer = setTimeout(function () {
          filePickerSearchTimer = null;
          renderFilePicker();
        }, 120);
      });
      modal.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') {
          event.stopPropagation();
          closeFilePicker();
          return;
        }
        if (event.key !== 'Tab') return;
        var focusables = modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === modal)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });
    }
    let targetSeq=0;
    function populateTargets() {
      const sequence=++targetSeq;
      if (!linkNode) return;
      var kindEl = document.getElementById('node-link-kind');
      var targetEl = document.getElementById('node-link-target');
      var urlEl = document.getElementById('node-link-url');
      var refEl = document.getElementById('node-link-ref');
      if (!kindEl || !targetEl || !urlEl) return;
      var kind = kindEl.value;
      targetEl.innerHTML = '';
      const search=document.getElementById('node-link-search');
      const nav=document.getElementById('node-link-pages');
      if(search) { search.hidden=true;search.value='';search.oninput=null; }
      if(nav) nav.hidden=true;
      function populate(items,empty) {
        if(!items.length){targetEl.add(new Option(empty,''));return;}
        const multiple=items.length>100;
        if (search)search.hidden=!multiple;
        let active=items,page=0;
        function show() {
          targetEl.replaceChildren();
          const start=page*100;
          for(const item of active.slice(start,start+100)) {
            const option=new Option(item.label,item.id);
            option.title=item.path||item.label;targetEl.add(option);
          }
          if(!active.length) targetEl.add(new Option('没有匹配的节点',''));
          if(nav){
            nav.hidden=active.length<=100;
            nav.children[1].textContent=(page+1)+' / '+Math.ceil(active.length/100);
            nav.firstElementChild.disabled=page===0;
            nav.lastElementChild.disabled=start+100>=active.length;
          }
        }
        if(nav) {
          nav.firstElementChild.onclick=()=>{page--;show();};
          nav.lastElementChild.onclick=()=>{page++;show();};
        }
        if(search && multiple) search.oninput=()=>{
          const q=search.value.trim().toLowerCase();
          active=q?items.filter(item=>(item.label+' '+item.id).toLowerCase().includes(q)):items;
          page=0;show();
        };
        show();
      }
      var targetWrap = document.getElementById('node-link-target-wrap');
      var urlWrap = document.getElementById('node-link-url-wrap');
      var refWrap = document.getElementById('node-link-ref-wrap');
      if (targetWrap) targetWrap.classList.toggle('hidden', kind === 'url' || kind === 'ref');
      if (urlWrap) urlWrap.classList.toggle('hidden', kind !== 'url');
      if (refWrap) refWrap.classList.toggle('hidden', kind !== 'ref');
      targetEl.classList.remove('hidden');
      urlEl.classList.remove('hidden');
      if (kind === 'url') return;
      if (kind === 'ref') {
        if (refEl) refEl.value = '';
        return;
      }
      if (kind === 'doc') {
        targetEl.innerHTML = '<option value="">加载文档列表…</option>';
        scanDocs().then(function (docs) {
          if (kindEl.value !== 'doc' || sequence!==targetSeq || !linkNode) return;
          targetEl.innerHTML='';
          const current=canonicalRefPath(docPath);
          populate(docs.filter(d=>canonicalRefPath(d.path)!==current)
            .map(d=>({id:d.path,label:workspaceRelative(d.path),path:d.path})),'没有其他 Markdown 文档');
        });
        return;
      }
      populate(nodes.filter(n=>n.id!==linkNode.id && n.type!=='url')
        .map(n=>({id:n.id,label:(TYPE_LABEL[n.type]||'节点')+' · '+n.title,path:n.path})),'本文档没有其他节点');
    }
    function openLinkEditor(n) {
      if (!n) return;
      linkNode = n;
      var modal = document.getElementById('node-link-editor');
      var source = document.getElementById('node-link-source');
      var title = document.getElementById('node-link-title');
      if (!modal) return;
      if (source) source.textContent = TYPE_LABEL[n.type] + '：' + n.title;
      if (title) title.textContent = '节点连接';
      var kindEl = document.getElementById('node-link-kind');
      if (kindEl) kindEl.value = 'node';
      populateTargets();
      refreshLinkList();
      modal.classList.remove('hidden');
      var targetEl = document.getElementById('node-link-target');
      if (targetEl) targetEl.focus();
    }
    function closeLinkEditor() {
      var modal = document.getElementById('node-link-editor');
      if (modal) modal.classList.add('hidden');
      linkNode = null;
    }
    function createLinkedNode(type) {
      if (!linkNode || !options.createNode) return;
      var targetId = options.createNode(type);
      if (!targetId) return;
      addExplicitLink(linkNode.id, { kind: 'node', id: targetId }).then(function () {
        refreshLinkList();
      });
    }

    function addLinkFromEditor() {
      if (!linkNode) return;
      var kindEl = document.getElementById('node-link-kind');
      var targetEl = document.getElementById('node-link-target');
      var urlEl = document.getElementById('node-link-url');
      var refEl = document.getElementById('node-link-ref');
      var kind = kindEl ? kindEl.value : 'node';
      var target = null;
      if (kind === 'url') {
        var url = (urlEl && urlEl.value || '').trim();
        if (!/^(https?:|mailto:)/i.test(url)) { toast('网址需以 http://、https:// 或 mailto: 开头'); return; }
        target = { kind: 'url', url: url };
      } else if (kind === 'ref') {
        var parsed = parseNodeReference(refEl && refEl.value);
        if (!parsed) { toast('请粘贴有效的节点链接路径'); return; }
        var refNode = parsed.nodeId ? addXrefNode(parsed.path, parsed.nodeId) : addDocNode(parsed.path);
        if (!refNode) { toast('无法解析该文档路径'); return; }
        target = { kind: 'node', id: refNode.id };
      } else if (kind === 'doc') {
        if (!targetEl || !targetEl.value) { toast('请选择其他文档'); return; }
        target = { kind: 'doc', path: targetEl.value };
      } else {
        if (!targetEl || !targetEl.value) { toast('请选择目标节点'); return; }
        target = { kind: 'node', id: targetEl.value };
      }
      if (target.kind === 'node' && target.id === linkNode.id) { toast('不能连接到自身'); return; }
      addExplicitLink(linkNode.id, target).then(function () {
        refreshLinkList();
        if (urlEl) urlEl.value = '';
        if (refEl) refEl.value = '';
      });
    }

    function refresh(force, preserveView) {
      const preparing=options.prepareGraph?.();
      if (preparing) {
        const seq=loadSeq;
        return preparing.then(function () { if (seq===loadSeq) return refreshPrepared(force,preserveView); });
      }
      return refreshPrepared(force,preserveView);
    }
    function refreshPrepared(force, preserveView) {
      if (force) { docsCache = null; projections=new WeakMap(); }
      var oldView = { scale: view.scale, x: view.x, y: view.y };
      build();
      if (preserveView && oldView.scale) {
        view.scale = oldView.scale;
        view.x = oldView.x;
        view.y = oldView.y;
      }
      resize();
      return Promise.resolve();
    }
    var resizeRaf = 0;
    var resizeFitPending = false;
    function resize(forceFit) {
      if (!panelShown() || deferResizeIfBusy()) return;
      if (drawPending) { cancelAnimationFrame(drawPending); drawPending = 0; }
      if (citationsPending && sidecarDoc===docPath && options.getCurrentPath()===docPath) build(true);
      if (explorer && explorer.active) { explorer.resize(); explorer.draw(); return; }
      var oldW = width, oldH = height;
      width = wrap.clientWidth || canvas.clientWidth || 0;
      height = wrap.clientHeight || canvas.clientHeight || 0;
      if (!width || !height) return;
      /* 面板最大化/还原时 WebView 会在极短时间内连续触发 resize；
         每次都重建 4K canvas 并 fit() 会造成明显卡顿。只在尺寸真正变化时重建，
         并把 ResizeObserver 的连续回调合并到下一帧。 */
      dpr = pixiReady ? pixiDpr() : (window.devicePixelRatio || 1);
      var cw = Math.round(width * dpr);
      var ch = Math.round(height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      if (pixiReady) pixiResize();
      if (!nodes.length) { draw(); return; }
      if (forceFit || oldW !== width || oldH !== height) fit();
      else draw();
      if (fieldActive()) startField();
    }
    function scheduleResize(forceFit) {
      if (forceFit) resizeFitPending = true;
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(function () {
        resizeRaf = 0;
        var shouldFit = resizeFitPending;
        resizeFitPending = false;
        resize(shouldFit);
      });
    }
    function load(path) {
      stopFreeSettle(false);
      stopInitialSettle(false);
      stopField(false);
      docPath = path || '';
      rootId = 'doc:' + docPath;
      var seq = ++loadSeq;
      return Promise.all([loadSidecar(docPath),options.prepareGraph?.()]).then(async function () {
        if (seq !== loadSeq) return;
        if (options.getRenderedHeadings?.()?.length>=1000 && !projections.has(options.getDoc()?.firstElementChild)) {
          if (window.scheduler?.yield) await window.scheduler.yield();
          else await new Promise(resolve=>setTimeout(resolve,0));
          if (seq!==loadSeq || options.getCurrentPath()!==path) return;
        }
        sidecarDoc = docPath;
        build(true);
        resize();
        if (fieldActive()) startField();
      }).catch(function (err) {
        if (window.console && console.error) console.error('nodegraph load failed', err);
        throw err;
      });
    }
    async function rescan() {
      if (!await flushGraph()) {
        toast('还有未保存的图谱修改，请先另存图谱副本');
        return false;
      }
      const key=options.getCurrentPath()||'';
      const epoch=loadSeq;
      projections=new WeakMap();
      await loadWorkspaceGraph(true);
      if(epoch!==loadSeq || key!==(options.getCurrentPath()||'')) return false;
      await scanDocs(true);
      if(epoch!==loadSeq || key!==(options.getCurrentPath()||'')) return false;
      await load(key);
      return true;
    }
    function resetView() { fit(); }

    canvas.style.cursor = 'grab';
    bindEvents();
    bindMinimap();
    bindFilePicker();
    var explorer = SF.graphExplorer && SF.graphExplorer(wrap,{
      visible:panelShown,
      open:activate, link:openLinkEditor, hover:notifyNodeHover,
      switch:function (enabled) {
        if (enabled) {
          stopDragForceLoop();stopForceMotion(false);
          stopFreeSettle(false);stopInitialSettle(false);stopField(false);
          purgeViews(true);
          curveBatch?.release();
          build();
        } else {
          projections=new WeakMap();
          build();
          resize();
        }
      }
    });
    /* 拖分隔条 / 面板伸缩 / 连续拉窗口期间只记待办：每帧 ResizeObserver 会通知
       图谱面板尺寸变化，原先每帧都走 resize() → pixiResize() 重建 WebGL 画布后备
       缓冲 + fit() + draw()，在 PixiJS 渲染模式下主线程被 resizeView 占满（拖动掉帧
       的主因）。收尾（sf:sash-drag-end 或 class 移除后的空闲重试）合并成一次。 */
    var resizePending = false;
    var resizeRetryTimer = 0;
    function dragBusyNow() {
      var cl = document.body && document.body.classList;
      return !!(cl && (cl.contains('sash-dragging') || cl.contains('dock-dragging') ||
        cl.contains('window-resizing')));
    }
    function finishResize() {
      if (!resizePending || dragBusyNow()) return;
      if (resizeRetryTimer) { clearTimeout(resizeRetryTimer); resizeRetryTimer = 0; }
      resizePending = false;
      if (panelShown() && canvas.offsetParent !== null) scheduleResize(true);
    }
    function deferResizeIfBusy() {
      if (!dragBusyNow()) return false;
      resizePending = true;
      if (!resizeRetryTimer) {
        resizeRetryTimer = window.setTimeout(function () {
          resizeRetryTimer = 0;
          if (dragBusyNow()) { deferResizeIfBusy(); return; }
          finishResize();
        }, 140);
      }
      return true;
    }
    document.addEventListener('sf:sash-drag-end', finishResize);
    var ro = window.ResizeObserver ? new ResizeObserver(function () {
      if (canvas.offsetParent === null) return;
      if (deferResizeIfBusy()) return;
      scheduleResize(true);
    }) : null;
    if (ro) ro.observe(wrap);
    window.addEventListener('resize', function () {
      if (canvas.offsetParent === null) return;
      if (deferResizeIfBusy()) return;
      scheduleResize(true);
    });
    /* 切主题后重画一次，否则画布还留着上一套配色。 */
    document.addEventListener('sf-theme', function () {
      if (canvas.offsetParent !== null) scheduleResize(true);
    });
    (function bindModal() {
      var deleteCancel = document.getElementById('node-delete-cancel');
      if (deleteCancel) deleteCancel.addEventListener('click', closeDeleteNode);
      var deleteConfirm = document.getElementById('node-delete-confirm');
      if (deleteConfirm) deleteConfirm.addEventListener('click', confirmDeleteNode);
      var edgeCancel = document.getElementById('edge-delete-cancel');
      if (edgeCancel) edgeCancel.addEventListener('click', closeDeleteEdge);
      var edgeConfirm = document.getElementById('edge-delete-confirm');
      if (edgeConfirm) edgeConfirm.addEventListener('click', confirmDeleteEdge);
      var close = document.getElementById('node-link-cancel');
      if (close) close.addEventListener('click', closeLinkEditor);
      var add = document.getElementById('node-link-add');
      if (add) add.addEventListener('click', addLinkFromEditor);
      var newNode = document.getElementById('node-new-note');
      if (newNode) newNode.addEventListener('click', function () { createLinkedNode('note'); });
      var newAnchor = document.getElementById('node-new-anchor');
      if (newAnchor) newAnchor.addEventListener('click', function () { createLinkedNode('anchor'); });
      var kind = document.getElementById('node-link-kind');
      if (kind) kind.addEventListener('change', populateTargets);
      var modal = document.getElementById('node-link-editor');
      document.addEventListener('keydown', function (event) {
        if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
        if (event.key === 'Escape') {
          var delModal = document.getElementById('node-delete-editor');
          if (delModal && !delModal.classList.contains('hidden')) { closeDeleteNode(); return; }
          var edgeModal = document.getElementById('edge-delete-editor');
          if (edgeModal && !edgeModal.classList.contains('hidden')) { closeDeleteEdge(); return; }
        }
        if (event.key === 'Escape' && modal && !modal.classList.contains('hidden')) closeLinkEditor();
      });
    })();

    function ensureGraphForCurrentDoc() {
      var path = options.getCurrentPath() || '';
      if (path !== docPath || !nodes.length || sidecarDoc !== path) return load(path);
      return Promise.resolve();
    }
    function enableNodeType(id) {
      if (id.indexOf('note:') === 0) {
        showDynamic = true;
        try { localStorage.setItem('sf-graph-show-dynamic', '1'); } catch (e) {}
      } else if (id.indexOf('anchor:') === 0) {
        showStatic = true;
        try { localStorage.setItem('sf-graph-show-static', '1'); } catch (e) {}
      } else if (id.indexOf('heading:') === 0) {
        var el = document.getElementById(id.slice(8));
        var level = el ? parseInt(el.tagName.slice(1), 10) : 0;
        if (level >= 1 && level <= 6) headingLevels[level] = true;
      }
    }
    function focusNode(id, attempt) {
      attempt = attempt || 0;
      return ensureGraphForCurrentDoc().then(function () {
        var n = nodeById(id);
        if (!n) {
          enableNodeType(id);
          build();
          n = nodeById(id);
        }
        if (!n && attempt < 8) {
          return new Promise(function (resolve) {
            setTimeout(function () { resolve(focusNode(id, attempt + 1)); }, 120);
          });
        }
        if (!n) { toast('思维导图中没有这个节点'); return false; }
        if (explorer && explorer.active) { explorer.focus(id); return true; }
        resize();
        var scale = Math.max(0.85, Math.min(1.2, view.scale || 1));
        view.scale = scale;
        view.x = width / 2 - n.x * scale;
        view.y = height / 2 - n.y * scale;
        hover = n;
        notifyNodeHover(n);
        draw();
        return true;
      });
    }
    function clearNodeLinks(id) {
      return ensureGraphForCurrentDoc().then(function () {
        var before = (sidecar.links || []).length;
        sidecar.links = (sidecar.links || []).filter(function (link) {
          if (!link) return false;
          /* 自指连接不属于“清空这个节点的连接”的范围。 */
          if (sameNodeIdentity(linkFromNodeId(link), linkTargetNodeId(link))) return true;
          if (link.from === id) return false;
          return linkTargetNodeId(link) !== id;
        });
        if (sidecar.links.length === before) {
          toast('这个节点还没有可删除的连接');
          return false;
        }
        saveSidecar();
        return refresh(false, true).then(function () {
          toast('已清空这个节点的连接');
          return true;
        });
      });
    }

    function isNodeExpanded(id) {
      var key = canonicalNodeId(id) || id;
      return !!(sidecar && Array.isArray(sidecar.expandedNodes) && sidecar.expandedNodes.indexOf(key) >= 0);
    }
    function toggleNodeExpanded(id) {
      var key = canonicalNodeId(id) || id;
      return loadWorkspaceGraph().then(function () {
        if (sidecarDoc !== docPath) return loadSidecar(docPath);
      }).then(function () {
        var entry = graphViewFor(workspaceGraph, docPath, true);
        if (!entry) return false;
        var list = entry.view.expandedNodes || [];
        var at = list.indexOf(key);
        if (at >= 0) list.splice(at, 1);
        else list.push(key);
        entry.view.expandedNodes = list;
        return writeWorkspaceGraph(workspaceGraph).then(function (ok) {
          if (!ok) return false;
          return loadSidecar(docPath).then(function () { return refresh(false, true); });
        });
      });
    }
    function headingExpandInfo(id) {
      var n = nodeById(id);
      var desc = n && n.type === 'heading' ? headingByDomId[n.heading] : null;
      if (!desc) return null;
      return { hasChildren: headingHasChild(desc), collapsed: headingIsCollapsed(desc) };
    }
    function clearDetachedPositions() {      if (!sidecar.positions) return;
      Object.keys(sidecar.positions).forEach(function (id) {
        if (id.indexOf('file:') === 0) delete sidecar.positions[id];
        else if (id.indexOf('doc:') === 0 && id !== rootId) delete sidecar.positions[id];
        else if (id.indexOf('xref:') === 0) delete sidecar.positions[id];
      });
    }
    function nodeShapeInfo() {
      return {
        note: nodeShapeSettings.note,
        cite: nodeShapeSettings.cite,
        basic: nodeShapeSettings.basic,
        options: NODE_SHAPE_NAMES.slice()
      };
    }
    function nodeShapesSave() {
      try { localStorage.setItem('sf-nodegraph-node-shapes', JSON.stringify(nodeShapeSettings)); } catch (e) {}
    }
    function setNodeShapes(next) {
      if (!next || typeof next !== 'object') return false;
      var changed = false;
      ['note', 'cite', 'basic'].forEach(function (key) {
        if (typeof next[key] !== 'string') return;
        var shape = normalizeShapeName(next[key], nodeShapeSettings[key]);
        if (shape !== nodeShapeSettings[key]) { nodeShapeSettings[key] = shape; changed = true; }
      });
      if (!changed) return true;
      nodeShapesSave();
      nodes.forEach(function (n) {
        n.style.shape = nodeShapeOf(n);
        measureNode(n);
      });
      draw();
      return true;
    }
    function applySettings(options) {
      options = options || {};
      var motionChanged = false;
      var motionTarget = null;
      if (options.motionMode === 'field' || options.motionMode === 'still') motionTarget = options.motionMode;
      else if (options.fieldEnabled === false || options.interactionEnabled === false) motionTarget = 'still';
      else if (options.fieldEnabled === true) motionTarget = 'field';
      if (motionTarget && motionTarget !== motionMode) {
        motionMode = motionTarget;
        interactionEnabled = motionMode === 'field';
        fieldEnabled = motionMode === 'field';
        try { localStorage.setItem('sf-nodegraph-motion-mode', motionMode); } catch (e0) {}
        try { localStorage.setItem('sf-nodegraph-interaction', interactionEnabled ? '1' : '0'); } catch (e0) {}
        try { localStorage.setItem('sf-nodegraph-field-enabled', fieldEnabled ? '1' : '0'); } catch (e0) {}
        motionChanged = true;
      }
      var visibilityChanged = false, headingChanged = false, layoutChanged = false, focusChanged = false;
      if (typeof options.staticVisible === 'boolean' && options.staticVisible !== showStatic) {
        showStatic = options.staticVisible;
        try { localStorage.setItem('sf-graph-show-static', showStatic ? '1' : '0'); } catch (e) {}
        visibilityChanged = true;
      }
      if (typeof options.dynamicVisible === 'boolean' && options.dynamicVisible !== showDynamic) {
        showDynamic = options.dynamicVisible;
        try { localStorage.setItem('sf-graph-show-dynamic', showDynamic ? '1' : '0'); } catch (e) {}
        visibilityChanged = true;
      }
      if (options.headingLevels) {
        for (var lv = 1; lv <= 6; lv++) {
          if (typeof options.headingLevels[lv] !== 'boolean') continue;
          var current = headingLevels[lv] !== false;
          if (options.headingLevels[lv] !== current) {
            headingLevels[lv] = options.headingLevels[lv];
            headingChanged = true;
          }
        }
        if (headingChanged) {
          try { localStorage.setItem('sf-nodegraph-heading-levels-v2', JSON.stringify(headingLevels)); } catch (e) {}
        }
      }
      if (options.fileLayout && FILE_LAYOUTS[options.fileLayout] && options.fileLayout !== fileLayout) {
        fileLayout = options.fileLayout;
        try { localStorage.setItem('sf-nodegraph-file-layout', fileLayout); } catch (e) {}
        clearDetachedPositions();
        layoutChanged = true;
      }
      if (typeof options.focusOnly === 'boolean' && options.focusOnly !== focusOnly) {
        focusOnly = options.focusOnly;
        try { localStorage.setItem('sf-graph-focus-only', focusOnly ? '1' : '0'); } catch (e) {}
        focusChanged = true;
      }
      if (typeof options.childrenFollow === 'boolean' && options.childrenFollow !== childrenFollow) {
        childrenFollow = options.childrenFollow;
        try { localStorage.setItem('sf-nodegraph-children-follow', childrenFollow ? '1' : '0'); } catch (e) {}
      }
      if (!motionChanged && typeof options.interactionEnabled === 'boolean' && options.interactionEnabled !== interactionEnabled) {
        interactionEnabled = options.interactionEnabled;
        try { localStorage.setItem('sf-nodegraph-interaction', interactionEnabled ? '1' : '0'); } catch (e) {}
        if (!interactionEnabled) {
          stopFreeSettle(true);
          stopInitialSettle(true);
          stopForceMotion(true);
          stopDragForceLoop();
          stopField(true);
        }
      }
      var forceChanged = false;
      if (typeof options.repelEnabled === 'boolean' && options.repelEnabled !== repelEnabled) {
        repelEnabled = options.repelEnabled;
        try { localStorage.setItem('sf-nodegraph-repel-enabled', repelEnabled ? '1' : '0'); } catch (e) {}
      }
      if (isFinite(Number(options.repelStrength))) {
        repelStrength = forceNumberOr(options.repelStrength, repelStrength, 0.1, 2);
        try { localStorage.setItem('sf-nodegraph-repel-strength', String(repelStrength)); } catch (e) {}
      }
      if (isFinite(Number(options.repelRadius))) {
        repelRadius = forceNumberOr(options.repelRadius, repelRadius, 60, 400);
        try { localStorage.setItem('sf-nodegraph-repel-radius', String(repelRadius)); } catch (e) {}
      }
      if (typeof options.elasticEnabled === 'boolean' && options.elasticEnabled !== elasticEnabled) {
        elasticEnabled = options.elasticEnabled;
        try { localStorage.setItem('sf-nodegraph-elastic-enabled', elasticEnabled ? '1' : '0'); } catch (e) {}
        edgeElasticVersion++;
        forceChanged = true;
      }
      if (isFinite(Number(options.elasticStrength))) {
        elasticStrength = forceNumberOr(options.elasticStrength, elasticStrength, 0.05, 2);
        try { localStorage.setItem('sf-nodegraph-elastic-strength', String(elasticStrength)); } catch (e) {}
      }
      if (isFinite(Number(options.elasticRest))) {
        var nextRest = forceNumberOr(options.elasticRest, elasticRest, 40, 600);
        if (nextRest !== elasticRest) {
          elasticRest = nextRest;
          edgeElasticVersion++;
          forceChanged = true;
        }
        try { localStorage.setItem('sf-nodegraph-elastic-rest', String(elasticRest)); } catch (e) {}
      }
      if (isFinite(Number(options.elasticHops))) {
        elasticHops = Math.round(forceNumberOr(options.elasticHops, elasticHops, 1, 3));
        try { localStorage.setItem('sf-nodegraph-elastic-hops', String(elasticHops)); } catch (e) {}
      }
      if (isFinite(Number(options.inertiaGain))) {
        inertiaGain = forceNumberOr(options.inertiaGain, inertiaGain, 0, 1);
        try { localStorage.setItem('sf-nodegraph-inertia', String(inertiaGain)); } catch (e) {}
      }
      if (isFinite(Number(options.attractStrength))) {
        attractStrength = forceNumberOr(options.attractStrength, attractStrength, 0, 1);
        try { localStorage.setItem('sf-nodegraph-attract', String(attractStrength)); } catch (e) {}
      }
      var fieldChanged = false;
      if (!motionChanged && typeof options.fieldEnabled === 'boolean' && options.fieldEnabled !== fieldEnabled) {
        fieldEnabled = options.fieldEnabled;
        try { localStorage.setItem('sf-nodegraph-field-enabled', fieldEnabled ? '1' : '0'); } catch (e) {}
        fieldChanged = true;
      }
      var presetName = typeof options.fieldPreset === 'string' ? options.fieldPreset : '';
      var usePresetParams = FIELD_PRESET_NAMES.indexOf(presetName) >= 0;
      var presetChanged = usePresetParams && presetName !== fieldMatrixPreset;
      if (presetName && presetName !== fieldPreset) {
        fieldPreset = presetName;
        try { localStorage.setItem('sf-nodegraph-field-preset', fieldPreset); } catch (e) {}
      }
      /* 预设切换才回填默认参数；之后滑杆值始终覆盖并持久化。
         之前这里用 usePresetParams 跳过滑杆，导致改完参数点保存又被预设重置。 */
      var matrixChanged = false;
      if (presetChanged) {
        matrixChanged = fieldSetPreset(presetName);
        fieldChanged = true;
      }
      var sliderBase = [fieldReach, fieldFriction, fieldAnchor, fieldBreath];
      if (isFinite(Number(options.fieldSame))) {
        fieldSame = forceNumberOr(options.fieldSame, fieldSame, 0, 1);
        try { localStorage.setItem('sf-nodegraph-field-same', String(fieldSame)); } catch (e) {}
      }
      if (isFinite(Number(options.fieldCross))) {
        fieldCross = forceNumberOr(options.fieldCross, fieldCross, -0.6, 0.6);
        try { localStorage.setItem('sf-nodegraph-field-cross', String(fieldCross)); } catch (e) {}
      }
      if (isFinite(Number(options.fieldReach))) {
        fieldReach = forceNumberOr(options.fieldReach, fieldReach, 2, 6);
        try { localStorage.setItem('sf-nodegraph-field-reach', String(fieldReach)); } catch (e) {}
      }
      if (isFinite(Number(options.fieldFriction))) {
        fieldFriction = forceNumberOr(options.fieldFriction, fieldFriction, 0.1, 0.8);
        try { localStorage.setItem('sf-nodegraph-field-friction', String(fieldFriction)); } catch (e) {}
      }
      if (isFinite(Number(options.fieldAnchor))) {
        fieldAnchor = forceNumberOr(options.fieldAnchor, fieldAnchor, 0, 0.08);
        try { localStorage.setItem('sf-nodegraph-field-anchor', String(fieldAnchor)); } catch (e) {}
      }
      if (isFinite(Number(options.fieldBreath))) {
        fieldBreath = forceNumberOr(options.fieldBreath, fieldBreath, 0, 30);
        try { localStorage.setItem('sf-nodegraph-field-breath', String(fieldBreath)); } catch (e) {}
      }
      if (sliderBase[0] !== fieldReach || sliderBase[1] !== fieldFriction ||
          sliderBase[2] !== fieldAnchor || sliderBase[3] !== fieldBreath) {
        fieldChanged = true;
      }
      if (!presetChanged) {
        if (Array.isArray(options.fieldMatrix) && options.fieldMatrix.length) {
          matrixChanged = fieldSetMatrix(options.fieldMatrix, options.fieldMatrixKeys);
        } else if (presetName === 'custom' && fieldMatrixPreset !== 'custom' && fieldMatrix) {
          fieldMatrixPreset = 'custom';
          fieldSaveMatrix();
          matrixChanged = true;
        }
      }
      var styleChanged = false;
      if (options.edgeStyle === 'taper' || options.edgeStyle === 'uniform') {
        if (options.edgeStyle !== edgeStyle) { edgeStyle = options.edgeStyle; styleChanged = true; }
        try { localStorage.setItem('sf-nodegraph-edge-style', edgeStyle); } catch (e) {}
      }
      if (typeof options.minimapEnabled === 'boolean') {
        if (options.minimapEnabled !== minimapEnabled) { minimapEnabled = options.minimapEnabled; styleChanged = true; }
        try { localStorage.setItem('sf-nodegraph-minimap', minimapEnabled ? '1' : '0'); } catch (e) {}
      }
      if (typeof options.edgeWidth === 'number' && isFinite(options.edgeWidth)) {
        var nextEdgeWidth = Math.max(1.2, Math.min(8, options.edgeWidth));
        if (nextEdgeWidth !== edgeBaseWidth) { edgeBaseWidth = nextEdgeWidth; styleChanged = true; }
        try { localStorage.setItem('sf-nodegraph-edge-width', String(edgeBaseWidth)); } catch (e) {}
      }
      if (typeof options.edgeDecay === 'number' && isFinite(options.edgeDecay)) {
        var nextEdgeDecay = Math.max(0.3, Math.min(0.95, options.edgeDecay));
        if (nextEdgeDecay !== edgeTaperRatio) { edgeTaperRatio = nextEdgeDecay; styleChanged = true; }
        try { localStorage.setItem('sf-nodegraph-edge-decay', String(edgeTaperRatio)); } catch (e) {}
      }
      if (typeof options.palette === 'string' && GRAPH_PALETTES[options.palette] && options.palette !== graphPalette) {
        graphPalette = options.palette;
        try { localStorage.setItem('sf-nodegraph-palette', graphPalette); } catch (e) {}
        assignBranches();
        applyPaletteVars();
        /* 未手改过边色时，换配色后默认边色一起更新。 */
        if (!edgeMatrixCustom) {
          var paletteKeys = edgeMatrixCurrentKeys();
          edgeMatrixColors = paletteKeys.length ? edgeColorMatrixFresh(paletteKeys) : null;
          edgeMatrixVersion++;
          edgeMatrixSave();
        }
        styleChanged = true;
      }
      var edgeColors = options.edgeMatrixColors || (Array.isArray(options.edgeMatrix) ? options.edgeMatrix : null);
      if (Array.isArray(edgeColors) && edgeColors.length) {
        if (edgeMatrixSet(edgeColors, options.edgeMatrixKeys)) styleChanged = true;
      }
      if (options.nodeShapes && typeof options.nodeShapes === 'object') {
        if (setNodeShapes(options.nodeShapes)) styleChanged = true;
      }
      if (typeof options.edgeScheme === 'string' && options.edgeScheme) {
        if (setEdgeColorScheme(options.edgeScheme)) styleChanged = true;
      }
      if (fieldChanged) {
        if (fieldActive()) {
          fieldUpdateMatrix();
          startField();
        } else {
          stopField(true);
        }
      }
      if (motionChanged) {
        if (motionMode === 'still') {
          stopField(true);
          stopFreeSettle(true);
          stopInitialSettle(true);
          stopForceMotion(true);
          stopDragForceLoop();
        } else if (nodes.length) {
          fieldRebuild();
          startField();
        }
        draw();
      }
      if (options.repelEnabled === false && options.elasticEnabled === false) { stopForceMotion(true); stopFreeSettle(true); }
      if (layoutChanged) saveSidecar();
      if (visibilityChanged || headingChanged || layoutChanged) return refresh();
      if (focusChanged || forceChanged || styleChanged || matrixChanged) draw();
      return true;
    }
    var api = {
      load: load,
      refreshAuthor:refreshAuthor,
      refresh: refresh,
      resize: resize,
      resetView: resetView,
      resetLayoutAndSettle: resetLayoutAndSettle,
      setCitations: setCitations,
      starBurstChildren: starBurstChildren,
      headingExpandInfo: headingExpandInfo,
      toggleHeadingExpanded: toggleHeadingExpanded,
      isNodeExpanded: isNodeExpanded,
      toggleNodeExpanded: toggleNodeExpanded,
      setHeadingLevel: function (level, value) {
        headingLevels[level] = !!value;
        try { localStorage.setItem('sf-nodegraph-heading-levels-v2', JSON.stringify(headingLevels)); } catch (e) {}
        return refresh();
      },
      applySettings: applySettings,
      forceSettings: function () {
        return {
          motionMode: motionMode,
          interactionEnabled: interactionEnabled,
          repelEnabled: repelEnabled,
          repelStrength: repelStrength,
          repelRadius: repelRadius,
          elasticEnabled: elasticEnabled,
          elasticStrength: elasticStrength,
          elasticRest: elasticRest,
          elasticHops: elasticHops,
          inertiaGain: inertiaGain,
          attractStrength: attractStrength,
          fieldEnabled: fieldEnabled,
          fieldPreset: fieldPreset,
          fieldSame: fieldSame,
          fieldCross: fieldCross,
          fieldReach: fieldReach,
          fieldFriction: fieldFriction,
          fieldAnchor: fieldAnchor,
          fieldBreath: fieldBreath,
          fieldMatrixPreset: fieldMatrixPreset,
          edgeStyle: edgeStyle,
          edgeWidth: edgeBaseWidth,
          edgeDecay: edgeTaperRatio,
          edgeMatrix: edgeMatrixInfo(),
          palette: graphPalette,
          palettes: graphPaletteInfo().list,
          nodeShapes: nodeShapeInfo(),
          edgeScheme: edgeSchemeInfo(),
          minimapEnabled: minimapEnabled
        };
      },
      fieldGroups: fieldGroups,
      fieldForceGroups: fieldForceGroups,
      fieldForceKeys: FIELD_BASE_KEYS,
      fieldMatrixInfo: fieldMatrixInfo,
      setFieldPreset: fieldSetPreset,
      setFieldMatrix: fieldSetMatrix,
      setFieldBranch: fieldSetBranch,
      userFieldPresets: fieldListUserPresets,
      saveUserFieldPreset: fieldSaveUserPreset,
      applyUserFieldPreset: fieldApplyUserPreset,
      deleteUserFieldPreset: fieldDeleteUserPreset,
      exportViewState: exportViewState,
      importViewState: importViewState,
      headingColorSchemes: headingColorSchemes,
      headingColorEntries: headingColorEntries,
      setHeadingColor: setHeadingColor,
      applyHeadingColorScheme: applyHeadingColorScheme,
      edgeMatrixInfo: edgeMatrixInfo,
      setEdgeMatrix: edgeMatrixSet,
      edgeMatrixReset: edgeMatrixReset,
      nodeShapesInfo: nodeShapeInfo,
      setNodeShapes: setNodeShapes,
      edgeSchemeInfo: edgeSchemeInfo,
      setEdgeColorScheme: setEdgeColorScheme,
      edgeSemanticEnabled: function () { return !!edgeSemantic; },
      setEdgeSemantic: function (enabled) {
        edgeSemantic = !!enabled;
        try { localStorage.setItem(EDGE_SEMANTIC_KEY, edgeSemantic ? '1' : '0'); } catch (e) {}
        draw();
        return edgeSemantic;
      },
      paletteInfo: graphPaletteInfo,
      setPalette: graphSetPalette,
      setEdgeWidth: function (value) {
        var num = Number(value);
        if (!isFinite(num)) return false;
        edgeBaseWidth = Math.max(1.2, Math.min(8, num));
        try { localStorage.setItem('sf-nodegraph-edge-width', String(edgeBaseWidth)); } catch (e) {}
        draw();
        return true;
      },
      setEdgeDecay: function (value) {
        var num = Number(value);
        if (!isFinite(num)) return false;
        edgeTaperRatio = Math.max(0.3, Math.min(0.95, num));
        try { localStorage.setItem('sf-nodegraph-edge-decay', String(edgeTaperRatio)); } catch (e) {}
        draw();
        return true;
      },
      setEdgeStyle: function (value) {
        if (value !== 'taper' && value !== 'uniform') return false;
        edgeStyle = value;
        try { localStorage.setItem('sf-nodegraph-edge-style', edgeStyle); } catch (e) {}
        draw();
        return true;
      },
      setMinimapEnabled: function (value) {
        minimapEnabled = !!value;
        try { localStorage.setItem('sf-nodegraph-minimap', minimapEnabled ? '1' : '0'); } catch (e) {}
        draw();
        return minimapEnabled;
      },
      startInteraction: function () {
        if (motionMode !== 'field') return false;
        if (fieldActive()) {
          startField();
          return true;
        }
        return false;
      },
      headingLevelVisible: function (level) { return headingLevels[level] !== false; },
      fileLayout: function () { return fileLayout; },
      childrenFollow: function () { return childrenFollow; },
      setChildrenFollow: function (value) {
        childrenFollow = !!value;
        try { localStorage.setItem('sf-nodegraph-children-follow', childrenFollow ? '1' : '0'); } catch (e) {}
        return childrenFollow;
      },
      setFileLayout: function (value) {
        if (!FILE_LAYOUTS[value]) value = 'left';
        fileLayout = value;
        try { localStorage.setItem('sf-nodegraph-file-layout', fileLayout); } catch (e) {}
        clearDetachedPositions();
        saveSidecar();
        return refresh();
      },
      staticVisible: function () { return showStatic; },
      dynamicVisible: function () { return showDynamic; },
      focusOnly: function () { return focusOnly; },
      setStaticVisible: function (value) {
        showStatic = !!value;
        try { localStorage.setItem('sf-graph-show-static', showStatic ? '1' : '0'); } catch (e) {}
        return refresh();
      },
      setDynamicVisible: function (value) {
        showDynamic = !!value;
        try { localStorage.setItem('sf-graph-show-dynamic', showDynamic ? '1' : '0'); } catch (e) {}
        return refresh();
      },
      setFocusOnly: function (value) {
        focusOnly = !!value;
        try { localStorage.setItem('sf-graph-focus-only', focusOnly ? '1' : '0'); } catch (e) {}
        draw();
      },
      setShowHeadings: function (value) {
        for (var lv = 1; lv <= 6; lv++) headingLevels[lv] = !!value;
        try { localStorage.setItem('sf-nodegraph-heading-levels-v2', JSON.stringify(headingLevels)); } catch (e) {}
        return refresh();
      },
      showHeadings: function () {
        for (var lv = 1; lv <= 6; lv++) { if (headingLevels[lv] !== false) return true; }
        return false;
      },
      getNodeDetails: function (id) {
        if (docPath !== (options.getCurrentPath() || '')) return null;
        /* 图谱面板没打开时也要拿到最新的入边/出边，供编辑窗悬浮窗使用。 */
        var n = nodeById(id);
        if (!n || !api.isVisible()) build();
        n = nodeById(id);
        if (!n) return null;
        var rows = [];
        (n.links || []).forEach(function (e) {
          if (e.from !== id && (!e.to || e.to.id !== id)) return;
          var outgoing = e.from === id;
          var otherId = outgoing ? (e.to && e.to.id) : e.from;
          var other = nodeById(otherId);
          rows.push({
            edgeId: e.id,
            direction: outgoing ? 'out' : 'in',
            otherId: otherId,
            otherTitle: other ? (other.type === 'note' ? (other.quote || other.title) : other.title) : (otherId || ''),
            otherType: other ? other.type : '',
            kind: e.tree ? 'passive' : (e.auto ? 'auto' : 'active'),
            deletable: !!e.explicit
          });
        });
        rows.sort(function (a, b) { return a.direction === b.direction ? 0 : (a.direction === 'out' ? -1 : 1); });
        return {
          id: n.id, type: n.type, title: n.title,
          displayType: displayNodeType(n),
          xrefTargetType: n.xrefTargetType || '',
          docLabel: n.docLabel || '',
          isXref: !!n.xref,
          displayTitle: n.type === 'note' ? (n.quote || n.title) : n.title,
          active: !!n.active, note: n.note || '', edges: rows,
          authorId: n.authorId || '', authorName: n.authorName || '',
          authorInitials: n.authorInitials || '', authorColor: n.authorColor || '',
          createdAt: n.createdAt || 0,
          lastEditorId: n.lastEditorId || '', lastEditorName: n.lastEditorName || '',
          lastEditorInitials: n.lastEditorInitials || '', lastEditorColor: n.lastEditorColor || '',
          updatedAt: n.updatedAt || 0
        };
      },
      openLinkEditorById: function (id) {
        return ensureGraphForCurrentDoc().then(function () {
          var n = nodeById(id);
          if (!n) { enableNodeType(id); build(); n = nodeById(id); }
          if (n) openLinkEditor(n);
        });
      },
      focusNode: focusNode,
      clearNodeLinks: clearNodeLinks,
      inspectLinkText: inspectLinkText,
      addLinkFromText: addLinkFromText,
      addLinkFromTextToNode: addLinkFromTextToNode,
      removeEdgeById: function (edgeId) {
        var e = null;
        edges.forEach(function (item) { if (item.id === edgeId) e = item; });
        if (!e) return false;
        if (e.explicit) {
          removeEdge(e);
          return true;
        }
        if (e.tree || e.structural) return false;
        return hideEdgeById(edgeId);
      },
      edgeInfoById: edgeInfoById,
      restoreHiddenEdges: restoreHiddenEdges,
      hiddenEdgeCount: hiddenEdgeCount,
      hiddenNodeCount: hiddenNodeCount,
      bulkHideNodes: bulkHideNodes,
      bulkHideEdges: bulkHideEdges,
      restoreHiddenNodes: restoreHiddenNodes,
      graphBulkStats: graphBulkStats,
      flipEdgeBend: flipEdgeBend,
      setEdgeCurvature: setEdgeCurvature,
      edgeContextMenuAt: edgeContextMenuAt,
      deleteNodeById: function (id) {
        var n = nodeById(id);
        if (!n) { build(); n = nodeById(id); }
        if (!n) return false;
        deleteNode(n);
        return true;
      },
      askDeleteNodeById: function (id) {
        return ensureGraphForCurrentDoc().then(function () {
          var n = nodeById(id);
          if (!n) { enableNodeType(id); build(); n = nodeById(id); }
          if (!n) return false;
          askDeleteNode(n);
          return true;
        });
      },
      contextMenuAt: contextMenuAt,
      nodeRef: function (id) {
        var n = nodeById(id);
        if (!n && docPath !== (options.getCurrentPath() || '')) build();
        n = nodeById(id);
        return n ? nodeRefOf(n) : '';
      },
      openFilePicker: openFilePicker,
      closeFilePicker: closeFilePicker,
      addFileNodes: addFileNodes,
      saveView: saveSidecar,
      flush: flushGraph,
      rescan: rescan,
      openLinkEditor: openLinkEditor,
      closeLinkEditor: closeLinkEditor,
      scanDocs: scanDocs,
      explorer: explorer,
      isVisible: graphVisible,
      perfStats: function () {
        if (explorer && explorer.active) return Object.assign({mode:'overview',objects:0,nodes:nodes.length,edges:edges.length,field:false},explorer.stats());
        return { drawMs:perfLastDrawMs,merged:combineRoutes?allRoutes.length:0,batch:curveBatch?.count||0,layer:curveBatch?.canvas.offsetWidth?'gl':'canvas',glyphs:curveBatch?.canvas.offsetWidth?curveBatch.glyphs.count:0,objects:Object.keys(pixiNodeViews).length,visibleNodes:visibleGraphNodes.length,
          visibleEdges:visibleEdges.length,nodes:nodes.length,edges:edges.length,field:!!fieldRaf };
      },
      debugState: function () {
        return {
          nodes: nodes.map(function (n) {
            return { id: n.id, type: n.type, title: n.title, x: n.x, y: n.y,
              w: n.w, h: n.h, r: (n.style && n.style.radius) || 0,
              screen: toScreen(n), links: (n.links || []).length };
          }),
          edges: edges.map(function (e) {
            return { id: e.id, from: e.from, to: e.to, auto: !!e.auto, contain: !!e.contain, tree: !!e.tree,
              pts: pointSamples(e) ? e._pts.map(function (p) { return { x: p.x, y: p.y }; }) : null };
          }),
          view: { x: view.x, y: view.y, scale: view.scale },
          fileLayout: fileLayout
        };
      }
    };
    SF.nodegraph.current = api;
    return api;
  }

  return { init: init };
})();
