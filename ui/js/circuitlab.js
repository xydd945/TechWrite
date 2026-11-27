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

  function el(id) { return document.getElementById(id); }

  function show() {
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
  }

  function hide() {
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    try { if (sim) sim.setSimRunning(false); } catch (e) {}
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
    if (!text) return Promise.resolve();
    return Promise.resolve(sim.importCircuit(text, false)).then(function () {
      try { sim.setSimRunning(false); } catch (e) {}
    });
  }

  function open(path) {
    if (!window.SF || !SF.api || !SF.api.readTextFile) {
      if (window.SF && SF.toast) SF.toast('请通过桌面端打开电路文件');
      return;
    }
    var seq = ++opening;
    show();
    setPath(path);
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
    ensureFrame();
    whenReady().then(function () {
      return importText('$ 1 5.0E-6 10 50 5.0 50\n');
    }).catch(function (err) {
      if (SF.toast) SF.toast('新建电路失败：' + (err && err.message ? err.message : err));
    });
  }

  function exportText() {
    if (!sim) throw new Error('电路仿真尚未就绪');
    return String(sim.exportCircuit() || '');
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
      if (SF.toast) SF.toast('已保存 ' + target);
      if (SF.appActions && SF.appActions.refreshWorkspace) SF.appActions.refreshWorkspace();
    }).catch(function (err) {
      if (SF.toast) SF.toast('保存失败：' + (err && err.message ? err.message : err));
    });
  }

  function save() {
    if (!currentPath) { saveAs(); return; }
    var text;
    try { text = exportText(); } catch (err) {
      if (SF.toast) SF.toast(err.message);
      return;
    }
    SF.api.writeTextFile(currentPath, text).then(function () {
      if (SF.toast) SF.toast('电路已保存');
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

  function snapshot() {
    if (!sim) return;
    getSvg().then(function (svg) {
      var target;
      if (currentPath) target = currentPath.replace(/\.cir$/i, '') + '.svg';
      else target = resolvePath('circuits/circuit-' + Date.now() + '.svg');
      return SF.api.writeTextFile(target, svg).then(function () {
        if (SF.toast) SF.toast('快照已保存 ' + target);
        if (SF.appActions && SF.appActions.refreshWorkspace) SF.appActions.refreshWorkspace();
      });
    }).catch(function (err) {
      if (SF.toast) SF.toast('快照失败：' + (err && err.message ? err.message : err));
    });
  }

  function init() {
    modal = el('circuit-lab');
    frame = el('circuit-lab-frame');
    pathEl = el('circuit-lab-path');
    if (!modal || !frame) return;

    var close = el('circuit-lab-close');
    var saveBtn = el('circuit-lab-save');
    var saveasBtn = el('circuit-lab-saveas');
    var snapBtn = el('circuit-lab-snapshot');
    var newBtn = el('btn-circuit-new');

    if (close) close.addEventListener('click', hide);
    if (saveBtn) saveBtn.addEventListener('click', save);
    if (saveasBtn) saveasBtn.addEventListener('click', saveAs);
    if (snapBtn) snapBtn.addEventListener('click', snapshot);
    if (newBtn) newBtn.addEventListener('click', openNew);
    modal.addEventListener('click', function (event) {
      if (event.target === modal) hide();
    });

    window.SF = window.SF || {};
    SF.circuitLab = { open: open, openNew: openNew, close: hide, save: save, saveAs: saveAs, snapshot: snapshot };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
