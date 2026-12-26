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
  var session = null;
  var baselineReady = false;
  var dirty = false;
  var saveTimer = null;

  function el(id) { return document.getElementById(id); }

  function show() {
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
  }

  function dispose() {
    if (session && !session.dispose()) return false;
    if (!session && dirty) return false;
    stopAutosave();
    ++opening;
    session=null;
    dirty=baselineReady=false;
    setPath('');
    if (modal) {
      modal.classList.add('hidden');
      modal.setAttribute('aria-hidden','true');
    }
    try { sim?.setSimRunning(false); } catch (e) {}
    if (frame) frame.inert=true;
    return true;
  }

  async function hide() {
    const seq=opening;
    return await save(true) && seq===opening && dispose();
  }

  function setPath(path) {
    currentPath = path || '';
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
      // Start empty. Otherwise CircuitJS asynchronously loads an example
      // that can finish *after* the first user netlist has been imported.
      frame.src = src + (src.includes('?') ? '&' : '?') + 'cct=%20&running=false';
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

  async function importText(text) {
    if (!sim) return Promise.reject(new Error('电路仿真尚未就绪'));
    /* 先清掉 CircuitJS 自带的示例电路 / 上一张电路：空 .cir 就是空白画布，
       绝不把默认电路「注入」回来；非空文件也保证是整张替换而不是叠加。 */
    try { sim.setSimRunning(false); } catch (e) {}
    // CircuitJS 117 has no clearCircuit(). Its non-retaining import of an
    // empty string resets the canvas, including before a model-library import.
    if (typeof sim.clearCircuit==='function') sim.clearCircuit();
    else await sim.importCircuit('',false);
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
      if (dirty || (last !== null && now === last) || tries >= 12) {
        if (!dirty) session?.baseline(now);
        baselineReady=true;
        return;
      }
      last=now;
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
      win.addEventListener('keydown',event=>{
        if (!session || frame?.inert || !(event.ctrlKey || event.metaKey) ||
            event.shiftKey || event.altKey || event.key?.toLowerCase()!=='s') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        save(false);
      },true);
      ['pointerdown', 'keydown', 'wheel', 'input', 'change', 'paste', 'drop'].forEach(function (type) {
        win.addEventListener(type, function () {
          if (frame?.inert) return;
          if (!baselineReady) {
            session?.baseline(safeExport());
            baselineReady=true;
          }
          edited();
        },true);
      });
    } catch (err) {}
  }

  function attachSession(raw) {
    const seq=opening;
    session=SF.engineeringFile({
      name:'电路', path:currentPath, raw, baseline:safeExport(), serialize:exportText, backup:true,
      changed:value=>{
        if (seq!==opening) return;
        dirty=value;
        SF.appActions?.engineeringDirty?.(currentPath,value);
      }
    });
  }
  function edited() {
    if (session) session.edited();
    else dirty=true;
  }

  async function open(path) {
    if (!window.SF || !SF.api || !SF.api.readTextFile) {
      if (window.SF && SF.toast) SF.toast('请通过桌面端打开电路文件');
      return;
    }
    if (session || dirty) {
      if (session?.path===path) {show();return true;}
      if (!await hide()) return false;
    }
    var seq = ++opening;
    show();
    setPath(path);
    baselineReady = false;
    ensureFrame();
    frame.inert=true;
    frame.style.visibility='hidden';
    var load = Promise.resolve();
    if (path) {
      load = SF.api.readTextFile(path);
    } else {
      pendingText = '';
    }
    return Promise.all([whenReady(), load]).then(function (result) {
      if (seq !== opening) return;
      var text = path ? result[1] : '';
      pendingText = null;
      return importText(text).then(function () {
        if (seq!==opening) return;
        /* 不立刻取基线：CircuitJS 载入是「先建元素、再做一轮规范化」的两段式，
           import 返回时 exportCircuit() 还不是终态；马上取基线会让 2 秒后的
           自动保存把规范化结果当成用户改动写回 .cir。
           这里先清空基线让 autosaveTick 直接跳过，等导出稳定后再落基线。 */
        dirty=false;
        if (path) attachSession(text);
        bindUserEdits();
        frame.style.visibility='';
        frame.inert=false;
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

  async function openNew() {
    if (!window.SF || !SF.api || !SF.api.writeTextFile) {
      if (window.SF && SF.toast) SF.toast('请通过桌面端打开电路仿真');
      return;
    }
    if ((session || dirty) && !await hide()) return false;
    const seq=++opening;
    show();
    setPath('');
    baselineReady = false;
    ensureFrame();
    frame.inert=true;
    return whenReady().then(function () {
      if (seq!==opening) return;
      /* 新建电路 = 空白画布：不注入任何默认网表/示例电路。 */
      return importText('');
    }).then(function () {
      if (seq!==opening) return;
      bindUserEdits();
      frame.inert=false;
      frame.style.visibility='';
      dirty=false;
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

  function autosaveTick() {
    if (!session || !dirty || !baselineReady) return;
    // Explicit saves generate preview assets. Background writes touch the netlist only.
    return session.flush(false);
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

  async function saveAs() {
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
    const seq=opening;
    if (frame) frame.inert=true;
    try {
      if (session?.pending && !await session.flush()) return false;
      const disk=await SF.api.readOptionalText(target);
      if (seq!==opening) return false;
      if (disk===null) await SF.api.createTextFile(target,text);
      else {
        if (!window.confirm('文件已存在，覆盖 '+target+'？')) return false;
        await SF.api.writeDoc(target,text,disk);
      }
      if (seq!==opening) return false;
      ++opening;
      setPath(target);
      dirty=false;
      attachSession(text);
      startAutosave();
      if (SF.toast) SF.toast('已保存 '+target);
      await afterSave();
      return true;
    } catch(err) {
      SF.toast('保存失败：'+String(err.message||err));
      return false;
    } finally {
      if (frame && (seq===opening || currentPath===target)) frame.inert=false;
    }
  }

  async function save(silent) {
    if (!currentPath) return dirty || !silent ? !!await saveAs() : true;
    if (!session) return !dirty;
    if (!dirty) {
      if (!silent && SF.toast) SF.toast('没有需要保存的改动');
      return true;
    }
    const active=session;
    if (!await active.flush() || session!==active) return false;
    if (!silent && SF.toast) SF.toast('电路已保存');
    await afterSave();
    return session===active && active.flush();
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
    var targetPath = currentPath, seq=opening;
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
      if (seq!==opening) return;
      if (exampleEl) exampleEl.value = '';
      return importText(text).then(function () {
        if (seq!==opening) return;
        /* 已经打开 .cir 时，示例必须写回原文件；否则关闭再打开会回到旧网表。 */
        if (!targetPath) {
          setPath('');
          dirty=true;
          stopAutosave();
          if (SF.toast) SF.toast('已载入示例：' + name);
          return;
        }
        if (!session) throw Error('电路文件未载入');
        edited();
        return session.flush().then(function (ok) {
          if (!ok || seq!==opening) return;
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

    if (saveBtn) saveBtn.addEventListener('click', function () { save(false); });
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
      beginMove(expected){
        const finish=session?.beginMove(expected);
        if (!finish)return null;
        return next=>{finish(next);if (next)setPath(next);};
      },
      open: open,
      openNew: openNew,
      close: hide,
      dispose: dispose,
      get path() { return currentPath; },
      ready: function () { return !!session && baselineReady; },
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
