/* TechWriter — 内嵌科学计算器。
 *
 * 计算器本体来自 ui/vendor/scicalc（MIT，零依赖，已本地化 Font Awesome 与样式），
 * 通过同源 iframe 装进模态框，离线可用；应用只负责打开/关闭与复制结果。
 */
window.SF = window.SF || {};
window.SF.calc = (function () {
  'use strict';

  var modal = null;
  var frame = null;

  function byId(id) { return document.getElementById(id); }

  function ensure() {
    if (!modal) modal = byId('calc-modal');
    if (!frame) frame = byId('calc-frame');
  }

  function isOpen() {
    ensure();
    return !!(modal && !modal.classList.contains('hidden'));
  }

  function open() {
    ensure();
    if (!modal) return;
    if (frame && !frame.dataset.loaded) {
      frame.dataset.loaded = '1';
      frame.src = frame.getAttribute('data-src') || 'vendor/scicalc/index.html';
    }
    modal.classList.remove('hidden');
    setTimeout(function () {
      try { if (frame && frame.contentWindow) frame.contentWindow.focus(); } catch (e) {}
    }, 30);
  }

  function close() {
    ensure();
    if (modal) modal.classList.add('hidden');
  }

  function resultText() {
    ensure();
    try {
      var doc = frame && frame.contentDocument;
      var el = doc && doc.getElementById('output-result');
      return el ? String(el.textContent || '').trim() : '';
    } catch (e) {
      return '';
    }
  }

  function copyResult() {
    var text = resultText();
    if (!text) {
      if (window.SF && SF.toast) SF.toast('计算器还没有结果');
      return;
    }
    var done = function () {
      if (window.SF && SF.toast) SF.toast('已复制结果：' + text);
    };
    var fallback = function () {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        done();
      } catch (e) {
        if (window.SF && SF.toast) SF.toast('复制失败，请手动选择结果');
      }
      document.body.removeChild(area);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  function bind() {
    ensure();
    var openBtn = byId('btn-calc');
    if (openBtn) openBtn.addEventListener('click', open);
    var closeBtn = byId('calc-close');
    if (closeBtn) closeBtn.addEventListener('click', close);
    var copyBtn = byId('calc-copy');
    if (copyBtn) copyBtn.addEventListener('click', copyResult);
    if (modal) {
      modal.addEventListener('click', function (event) {
        if (event.target === modal) close();
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || !isOpen()) return;
      event.stopPropagation();
      close();
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }

  return { open: open, close: close, isOpen: isOpen, resultText: resultText, copyResult: copyResult };
})();
