(function () {
  'use strict';

  var frame = null;
  var pathEl = null;
  var modal = null;
  var sim = null;
  var currentPath = '';
  var readyWaiters = [];
  var pendingText = null;
  var opening = 0;
  var exampleEl = null;
  var exampleIndexLoaded = false;
  var savedText = '';
  var baselineReady = false;
  var dirty = false;
  /* 每打开一个 .cir，首次写回前先留一份 .bak，防止再出现"全没了"。 */
  var backedUp = false;
  var backupPath = '';
  var writing = false;
  var saveTimer = null;

  function el(id) { return document.getElementById(id); }

  function show() {
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
  }

  function hide() {
    if (!modal) return;
    /* 关闭前补一次静默保存，避免丢掉最后一次修改。 */
    autosaveTick();
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    try { if (sim) sim.setSimRunning(false); } catch (e) {}
  }

  function setPath(path) {
    currentPath = path || '';
    backedUp = false;
    backupPath = '';
    if (pathEl) {
      pathEl.textContent = currentPath || '未命名.cir';
      pathEl.title = currentPath || '';
    }
  }

  function ensureFrame() {
    if (!frame) frame = el('circuit-lab-frame');
    if (!frame) throw new Error('电路仿真窗口不存在');
    if (!frame.src || frame.src === 'about:blank') {
      var src = frame.getAttribute('data-src') || 'circuitjs/circuitjs.html';
      frame.src = src;
    }
    return frame;
  }

  function resolvePath(path) {
    var p = String(path || '').trim();
    if (!p) return '';
    if (/^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p)) return p.replace(/\\/g, '/');
    var root = '';
    if (window.SF && SF.appActions && SF.appActions.getWorkspaceRoot) {
      root = SF.appActions.getWorkspaceRoot();
    } else if (window.SF && SF.workspace && SF.workspace.getRoot) {
      root = SF.workspace.getRoot();
    }
    if (!root) return p.replace(/\\/g, '/');
    return String(root).replace(/[\\/]+$/, '') + '/' + p.replace(/^[\\/]+/, '');
  }

  function whenReady() {
    if (sim) return Promise.resolve(sim);
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      readyWaiters.push({ resolve: resolve, reject: reject });
      var timer = setInterval(function () {
        try {
          var w = frame && frame.contentWindow;
          if (w && w.CircuitJS1) {
            clearInterval(timer);
            sim = w.CircuitJS1;
            var waiters = readyWaiters.splice(0);
            waiters.forEach(function (item) { item.resolve(sim); });
          }
        } catch (e) {}
        if (Date.now() - started > 20000) {
          clearInterval(timer);
          var waiters = readyWaiters.splice(0);
          waiters.forEach(function (item) { item.reject(new Error('电路仿真加载超时')); });
        }
      }, 80);
    });
  }

  function importText(text) {
    if (!sim) return Promise.reject(new Error('电路仿真尚未就绪'));
    /* 先清掉 CircuitJS 自带的示例电路 / 上一张电路：空 .cir 就是空白画布，
       绝不把默认电路「注入」回来；非空文件也保证是整张替换而不是叠加。 */
    try { sim.setSimRunning(false); } catch (e) {}
    try { sim.clearCircuit(); } catch (e) {}
    var body = String(text == null ? '' : text);
    if (!body.trim()) return Promise.resolve();
    return Promise.resolve(sim.importCircuit(body, false)).then(function () {
      try { sim.setSimRunning(false); } catch (e) {}
    });
  }

  /* 采样到「连续两次导出一致」才把基线定下来（至少间隔 250 ms，最多约 3 s 兜底）。 */
  function captureBaseline(seq) {
    var last = null;
    var tries = 0;
    function sample() {
      if (seq !== opening) return;
      var now = safeExport();
      tries += 1;
      if (last !== null && now === last) { savedText = now; dirty = false; baselineReady = true; return; }
      last = now;
      if (tries >= 12) { savedText = now; dirty = false; baselineReady = true; return; }
      setTimeout(sample, 250);
    }
    setTimeout(sample, 250);
  }

  /* 只有用户真的在画布上操作过才置脏；单纯载入、仿真跑动都不算改动。 */
  function circuitDocument() {
    try {
      if (sim && sim.canvas && sim.canvas.ownerDocument) return sim.canvas.ownerDocument;
      if (sim && sim.canvasElement && sim.canvasElement.ownerDocument) return sim.canvasElement.ownerDocument;
      var frames = document.querySelectorAll('iframe');
      for (var i = 0; i < frames.length; i++) {
        if (/circuitjs/i.test(frames[i].src || '')) return frames[i].contentDocument;
      }
    } catch (err) {}
    return null;
  }

  function bindUserEdits() {
    try {
      var doc = circuitDocument();
      if (!doc || doc.__sfCircuitDirtyBound) return;
      doc.__sfCircuitDirtyBound = true;
      var win = doc.defaultView || doc;
      ['pointerdown', 'keydown', 'wheel', 'input', 'change', 'paste', 'drop'].forEach(function (type) {
        win.addEventListener(type, function () { dirty = true; }, true);
      });
    } catch (err) {}
  }

  function open(path) {
    if (!window.SF || !SF.api || !SF.api.readTextFile) {
      if (window.SF && SF.toast) SF.toast('请通过桌面端打开电路文件');
      return;
    }
    var seq = ++opening;
    show();
    setPath(path);
    baselineReady = false;
    ensureFrame();
    var load = Promise.resolve();
    if (path) {
      load = SF.api.readTextFile(path);
    } else {
      pendingText = '';
    }
    Promise.all([whenReady(), load]).then(function (result) {
      if (seq !== opening) return;
      var text = path ? result[1] : '';
      pendingText = null;
      return importText(text).then(function () {
        /* 不立刻取基线：CircuitJS 载入是「先建元素、再做一轮规范化」的两段式，
           import 返回时 exportCircuit() 还不是终态；马上取基线会让 2 秒后的
           自动保存把规范化结果当成用户改动写回 .cir。
           这里先清空基线让 autosaveTick 直接跳过，等导出稳定后再落基线。 */
        savedText = '';
        dirty = false;
        bindUserEdits();
        if (path) {
          startAutosave();
          /* 非空文件：等 CircuitJS 规范化稳定后落基线；空文件：直接空画布 + 立即可写。 */
          if (String(text == null ? '' : text).trim()) captureBaseline(seq);
          else baselineReady = true;
        } else {
          stopAutosave();
          baselineReady = true;
        }
        if (path) SF.toast('已载入 ' + path.split(/[\\/]/).pop());
      });
    }).catch(function (err) {
      if (seq !== opening) return;
      if (SF.toast) SF.toast('打开电路失败：' + (err && err.message ? err.message : err));
    });
  }

  function openNew() {
    if (!window.SF || !SF.api || !SF.api.writeTextFile) {
      if (window.SF && SF.toast) SF.toast('请通过桌面端打开电路仿真');
      return;
    }
    ++opening;
    show();
    setPath('');
    baselineReady = false;
    ensureFrame();
    whenReady().then(function () {
      /* 新建电路 = 空白画布：不注入任何默认网表/示例电路。 */
      return importText('');
    }).then(function () {
      savedText = '';
      dirty = false;
      baselineReady = true;
      stopAutosave();
    }).catch(function (err) {
      if (SF.toast) SF.toast('新建电路失败：' + (err && err.message ? err.message : err));
    });
  }

  function exportText() {
    if (!sim) throw new Error('电路仿真尚未就绪');
    return String(sim.exportCircuit() || '');
  }

  function safeExport() {
    try { return exportText(); } catch (err) { return ''; }
  }

  /* 首次写回前把旧内容存成 `<file>.cir.bak`（每个路径只做一次）。 */
  function backupCurrentFile() {
    if (backedUp || !currentPath || !SF.api || !SF.api.readTextFile) return Promise.resolve();
    backedUp = true;
    backupPath = currentPath + '.bak';
    return SF.api.readTextFile(currentPath).then(function (old) {
      return SF.api.writeTextFile(backupPath, String(old == null ? '' : old));
    }).catch(function () {});
  }

  /* 侧栏里的「保存」按钮已随电路面板一起移除，这里做静默自动保存：
     只在网表内容变化时写回 .cir，不重写分析/预览产物（那些仍由显式保存触发）。 */
  function autosaveTick() {
    if (!currentPath || !sim || writing || !dirty || !baselineReady) return;
    if (!SF.api || !SF.api.writeTextFile) return;
    var text = safeExport();
    if (!text) return;
    if (text === savedText) { dirty = false; return; }
    writing = true;
    backupCurrentFile().then(function () {
      return SF.api.writeTextFile(currentPath, text);
    }).then(function () {
      writing = false;
      savedText = text;
      dirty = false;
    }).catch(function () {
      writing = false;
    });
  }

  function startAutosave() {
    if (saveTimer) clearInterval(saveTimer);
    saveTimer = setInterval(autosaveTick, 2000);
  }

  function stopAutosave() {
    if (saveTimer) { clearInterval(saveTimer); saveTimer = null; }
  }

  function afterSave() {
    writeAnalysis().catch(function (err) {
      if (SF.toast) SF.toast('分析数据生成失败：' + (err && err.message ? err.message : err));
    });
    return writeArtifacts().catch(function (err) {
      /* 预览失败不阻断 .cir 保存 */
      if (SF.toast) SF.toast('预览生成失败：' + (err && err.message ? err.message : err));
      return false;
    });
  }

  function saveAs() {
    var text;
    try { text = exportText(); } catch (err) {
      if (SF.toast) SF.toast(err.message);
      return;
    }
    var base = currentPath ? currentPath.split(/[\\/]/).pop() : 'circuit-' + Date.now() + '.cir';
    var input = window.prompt('保存为（相对工作区路径）', 'circuits/' + base);
    if (input == null) return;
    var target = resolvePath(input);
    if (!/\.cir$/i.test(target)) target += '.cir';
    SF.api.writeTextFile(target, text).then(function () {
      setPath(target);
      savedText = text;
      startAutosave();
      if (SF.toast) SF.toast('已保存 ' + target);
      return afterSave();
    }).catch(function (err) {
      if (SF.toast) SF.toast('保存失败：' + (err && err.message ? err.message : err));
    });
  }

  function save(silent) {
    if (!currentPath) { if (!silent) saveAs(); return; }
    /* 没有用户改动就不写盘：单纯打开/仿真不应产生文件变更。 */
    if (!dirty) { if (!silent && SF.toast) SF.toast('没有需要保存的改动'); return; }
    var text;
    try { text = exportText(); } catch (err) {
      if (SF.toast) SF.toast(err.message);
      return;
    }
    return backupCurrentFile().then(function () {
      return SF.api.writeTextFile(currentPath, text);
    }).then(function () {
      savedText = text;
      if (!silent && SF.toast) SF.toast('电路已保存');
      return afterSave();
    }).catch(function (err) {
      if (SF.toast) SF.toast('保存失败：' + (err && err.message ? err.message : err));
    });
  }

  function getSvg() {
    return new Promise(function (resolve, reject) {
      if (!sim) { reject(new Error('电路仿真尚未就绪')); return; }
      var old = sim.onsvgrendered;
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        sim.onsvgrendered = old;
        reject(new Error('生成快照超时'));
      }, 8000);
      sim.onsvgrendered = function (_sim, svg) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sim.onsvgrendered = old;
        resolve(String(svg || ''));
      };
      try { sim.getCircuitAsSVG(); } catch (err) {
        clearTimeout(timer);
        sim.onsvgrendered = old;
        reject(err);
      }
    });
  }

  function previewPath(ext) {
    if (!currentPath) return '';
    return currentPath.replace(/\.cir$/i, '') + '.' + ext;
  }

  function lightSvg(svg) {
    // CircuitJS exports the dark canvas background; previews should sit on paper.
    return String(svg || '')
      .replace(/fill="#ffffff"/g, 'fill="#111111"')
      .replace(/stroke="#ffffff"/g, 'stroke="#111111"')
      .replace(/<rect fill="#000000"/g, '<rect fill="#ffffff"');
  }

  function svgToPng(svg) {
    return new Promise(function (resolve, reject) {
      var blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var w = Math.max(320, img.naturalWidth || 1200);
          var h = Math.max(200, img.naturalHeight || 800);
          var scale = Math.min(2, 2400 / Math.max(w, h));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/png').split(',')[1]);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('PNG 渲染失败'));
      };
      img.src = url;
    });
  }

  function refreshCards() {
    if (SF.appActions && SF.appActions.refreshCircuitCard) {
      try { SF.appActions.refreshCircuitCard(currentPath); } catch (e) {}
    }
    if (SF.appActions && SF.appActions.refreshWorkspace) {
      try { SF.appActions.refreshWorkspace(); } catch (e) {}
    }
  }

  function writeArtifacts() {
    if (!currentPath || !SF.api || !SF.api.writeTextFile) return Promise.resolve();
    var svgPath = previewPath('svg');
    var pngPath = previewPath('png');
    var svgText = '';
    return getSvg().then(function (svg) {
      svgText = lightSvg(svg);
      if (!svgText) throw new Error('SVG 内容为空');
      return SF.api.writeTextFile(svgPath, svgText);
    }).then(function () {
      return svgToPng(svgText);
    }).then(function (data) {
      if (!SF.api.writeBinaryFile) throw new Error('当前版本不支持 PNG 写入');
      return SF.api.writeBinaryFile(pngPath, data);
    }).then(function () {
      refreshCards();
      return true;
    }).catch(function (err) {
      if (SF.toast) SF.toast('预览生成失败：' + (err && err.message ? err.message : err));
      refreshCards();
      return false;
    });
  }

  function elementSnapshot(item) {
    try {
      return {
        type: typeof item.getType === 'function' ? String(item.getType()) : null,
        info: Array.prototype.slice.call(item.getInfo() || []),
        voltageDiff: Number(item.getVoltageDiff()),
        current: Number(item.getCurrent()),
        posts: typeof item.getPostCount === 'function' ? Number(item.getPostCount()) : null
      };
    } catch (err) {
      return { error: String(err && err.message ? err.message : err) };
    }
  }

  function analysis() {
    if (!sim) return null;
    var elements = [];
    var nodes = [];
    var seen = {};
    try {
      var list = sim.getElements() || [];
      for (var i = 0; i < list.length && i < 3000; i++) {
        var item = list[i];
        var snap = elementSnapshot(item);
        elements.push(snap);
        try {
          if (item.getLabelName) {
            var name = item.getLabelName();
            if (name && !seen[name]) {
              seen[name] = 1;
              nodes.push({ name: String(name), voltage: Number(sim.getNodeVoltage(name)) });
            }
          }
        } catch (e) {}
      }
    } catch (err) {}
    var selected = null;
    try {
      var sel = sim.getSelectedElement ? sim.getSelectedElement() : null;
      if (!sel) {
        var all = sim.getElements() || [];
        for (var k = 0; k < all.length; k++) {
          if (all[k].selected) { sel = all[k]; break; }
        }
      }
      if (sel) selected = elementSnapshot(sel);
    } catch (e) {}
    var running = false;
    try { running = !!sim.isSimRunning(); } catch (e) {}
    return {
      path: currentPath,
      generatedAt: new Date().toISOString(),
      running: running,
      elements: elements,
      nodes: nodes,
      selected: selected
    };
  }

  function writeAnalysis() {
    if (!currentPath || !SF.api || !SF.api.writeTextFile) return Promise.resolve(false);
    var data = analysis();
    if (!data) return Promise.resolve(false);
    var target = currentPath.replace(/\.cir$/i, '') + '.analysis.json';
    return SF.api.writeTextFile(target, JSON.stringify(data, null, 2)).then(function () {
      return true;
    }).catch(function (err) {
      if (SF.toast) SF.toast('分析数据写入失败：' + (err && err.message ? err.message : err));
      return false;
    });
  }

  function insertCard() {
    if (!currentPath) {
      if (SF.toast) SF.toast('请先保存电路，再插入文档');
      return;
    }
    if (!SF.appActions || !SF.appActions.insertCircuitCard) {
      if (SF.toast) SF.toast('当前文档不支持插入电路卡片');
      return;
    }
    SF.appActions.insertCircuitCard(currentPath);
    hide();
  }

  function buildExampleMenu(groups) {
    if (!exampleEl || !groups || !groups.length) return;
    exampleEl.innerHTML = '';
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '示例电路…';
    exampleEl.appendChild(placeholder);
    groups.forEach(function (group) {
      var optgroup = document.createElement('optgroup');
      optgroup.label = group.title || '';
      (group.items || []).forEach(function (item) {
        if (!item || !item.file) return;
        var option = document.createElement('option');
        option.value = item.file;
        option.textContent = item.label || item.file;
        option.title = item.file;
        optgroup.appendChild(option);
      });
      exampleEl.appendChild(optgroup);
    });
  }

  function loadExampleIndex() {
    if (!exampleEl || exampleIndexLoaded) return;
    exampleIndexLoaded = true;
    fetch('circuitjs/circuitjs117/circuits/manifest.json').then(function (res) {
      if (!res.ok) throw new Error('示例索引不存在');
      return res.json();
    }).then(function (data) {
      if (data && data.groups) buildExampleMenu(data.groups);
    }).catch(function () {
      exampleIndexLoaded = false;
    });
  }

  function loadExample(name) {
    if (!name) return;
    var targetPath = currentPath;
    if (targetPath && !window.confirm('载入示例会替换当前电路，未保存的修改将丢失。继续？')) {
      if (exampleEl) exampleEl.value = '';
      return;
    }
    show();
    ensureFrame();
    fetch('circuitjs/circuitjs117/circuits/' + encodeURIComponent(name)).then(function (res) {
      if (!res.ok) throw new Error('示例文件不存在');
      return res.text();
    }).then(function (text) {
      if (exampleEl) exampleEl.value = '';
      return importText(text).then(function () {
        /* 已经打开 .cir 时，示例必须写回原文件；否则关闭再打开会回到旧网表。 */
        if (!targetPath) {
          setPath('');
          stopAutosave();
          if (SF.toast) SF.toast('已载入示例：' + name);
          return;
        }
        var next = safeExport();
        return SF.api.writeTextFile(targetPath, next).then(function () {
          savedText = next;
          startAutosave();
          if (SF.toast) SF.toast('已载入示例并写入 ' + targetPath.split(/[\\/]/).pop());
        });
      });
    }).catch(function (err) {
      if (SF.toast) SF.toast('载入示例失败：' + (err && err.message ? err.message : err));
    });
  }

  function snapshot() {
    if (!sim) return;
    if (!currentPath) {
      if (SF.toast) SF.toast('请先保存电路，再生成预览');
      return;
    }
    writeArtifacts().then(function (ok) {
      if (ok && SF.toast) SF.toast('预览已保存');
    });
  }

  function init() {
    modal = el('circuit-pane');
    frame = el('circuit-lab-frame');
    pathEl = el('circuit-lab-path');
    if (!modal || !frame) return;

    var saveBtn = el('circuit-lab-save');
    var saveasBtn = el('circuit-lab-saveas');
    var snapBtn = el('circuit-lab-snapshot');
    var insertBtn = el('circuit-lab-insert');
    var analysisBtn = el('circuit-lab-analysis');
    exampleEl = el('circuit-lab-example');

    if (saveBtn) saveBtn.addEventListener('click', save);
    if (saveasBtn) saveasBtn.addEventListener('click', saveAs);
    if (snapBtn) snapBtn.addEventListener('click', snapshot);
    if (insertBtn) insertBtn.addEventListener('click', insertCard);
    if (analysisBtn) analysisBtn.addEventListener('click', function () {
      writeAnalysis().then(function (ok) {
        if (!ok) return;
        if (SF.toast) SF.toast('分析数据已写入 .analysis.json');
      });
    });
    if (exampleEl) exampleEl.addEventListener('change', function () {
      loadExample(exampleEl.value);
    });
    loadExampleIndex();

    window.SF = window.SF || {};
    SF.circuitLab = {
      open: open,
      openNew: openNew,
      close: hide,
      save: save,
      saveAs: saveAs,
      snapshot: snapshot,
      analysis: analysis,
      insertCard: insertCard,
      buildExampleMenu: buildExampleMenu,
      loadExampleIndex: loadExampleIndex
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
