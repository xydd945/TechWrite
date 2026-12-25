/* DigWriter — 渲染视图按标题层级折叠。
 *
 * 把 #preview 的直接子标题及其后续内容包成：
 *   <section class="sf-collapse" data-level="2">
 *     <h2>…<button class="sf-collapse-toggle">▾</button></h2>
 *     <div class="sf-collapse-body">…内容 / 更深层 section…</div>
 *   </section>
 * 折叠时只隐藏 body，标题保持可见；状态按文档路径 + 标题 id 记忆。
 */
window.SF = window.SF || {};
window.SF.previewCollapse = (function () {
  'use strict';

  var HEADING_RE = /^H[1-6]$/;

  function isCollapsed(section) {
    return !!(section && section.classList && section.classList.contains('sf-collapsed'));
  }

  function buttonOf(section) {
    return section ? section.querySelector('.sf-collapse-toggle') : null;
  }

  function setCollapsed(section, collapsed, opts) {
    if (!section) return;
    section.classList.toggle('sf-collapsed', !!collapsed);
    var btn = buttonOf(section);
    if (btn) {
      btn.textContent = collapsed ? '▸' : '▾';
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      btn.setAttribute('aria-label', collapsed ? '展开本节' : '折叠本节');
    }
    var key = section.getAttribute('data-sf-collapse-key');
    if (key && opts && opts.collapsed && opts.collapsed.add) {
      if (collapsed) opts.collapsed.add(key);
      else opts.collapsed.delete(key);
    }
  }

  function toggle(section, collapsed, opts) {
    if (typeof collapsed === 'undefined') collapsed = !isCollapsed(section);
    setCollapsed(section, collapsed, opts);
  }

  function enhance(root, opts) {
    if (!root || !root.childNodes) return [];
    opts = opts || {};
    if (!opts.collapsed || typeof opts.collapsed.add !== 'function' || typeof opts.collapsed.has !== 'function') {
      opts.collapsed = new Set();
    }
    var existing = root.querySelectorAll(':scope > .sf-collapse');
    if (existing.length) {
      return Array.prototype.slice.call(root.querySelectorAll('.sf-collapse'));
    }
    var nodes = Array.prototype.slice.call(root.childNodes);
    var stack = [];
    var seq = 0;
    nodes.forEach(function (node) {
      if (node.nodeType === 1 && HEADING_RE.test(node.tagName)) {
        var level = Number(node.tagName.charAt(1));
        while (stack.length && stack[stack.length - 1].level >= level) stack.pop();

        var section = document.createElement('section');
        section.className = 'sf-collapse';
        section.setAttribute('data-level', String(level));
        var body = document.createElement('div');
        body.className = 'sf-collapse-body';

        var parentBody = stack.length ? stack[stack.length - 1].body : null;
        if (parentBody) parentBody.appendChild(section);
        else root.insertBefore(section, node);

        section.appendChild(node);
        section.appendChild(body);

        seq += 1;
        var key = (opts.keyPrefix || '') + '::' + (node.id || ('h' + level + '-' + seq));
        section.setAttribute('data-sf-collapse-key', key);

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sf-collapse-toggle';
        btn.textContent = '▾';
        btn.setAttribute('aria-expanded', 'true');
        btn.setAttribute('aria-label', '折叠本节');
        btn.setAttribute('contenteditable', 'false');
        btn.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          toggle(section, !isCollapsed(section), opts);
        });
        node.insertBefore(btn, node.firstChild);

        stack.push({ level: level, section: section, body: body });
      } else if (stack.length) {
        stack[stack.length - 1].body.appendChild(node);
      }
    });

    root.setAttribute('data-sf-collapse-ready', '1');
    var sections = Array.prototype.slice.call(root.querySelectorAll('.sf-collapse'));
    sections.forEach(function (section) {
      if (root.id === 'doc' && sections.length >= 64 && !section.querySelector('section.sf-collapse')) {
        section.lastElementChild.classList.add('dw-reading-leaf');
      }
      var key = section.getAttribute('data-sf-collapse-key');
      if (key && opts.collapsed.has(key)) setCollapsed(section, true, opts);
    });
    return sections;
  }

  function foldAll(root, opts) {
    if (!root) return 0;
    opts = opts || {};
    if (!opts.collapsed || typeof opts.collapsed.add !== 'function' || typeof opts.collapsed.has !== 'function') {
      opts.collapsed = new Set();
    }
    var sections = Array.prototype.slice.call(root.querySelectorAll('.sf-collapse'));
    sections.forEach(function (section) { setCollapsed(section, true, opts); });
    return sections.length;
  }

  function unfoldAll(root, opts) {
    if (!root) return 0;
    opts = opts || {};
    if (!opts.collapsed || typeof opts.collapsed.add !== 'function' || typeof opts.collapsed.has !== 'function') {
      opts.collapsed = new Set();
    }
    var sections = Array.prototype.slice.call(root.querySelectorAll('.sf-collapse'));
    sections.forEach(function (section) { setCollapsed(section, false, opts); });
    return sections.length;
  }

  function sectionFor(el) {
    if (!el || !el.closest) return null;
    return el.closest('.sf-collapse');
  }

  return {
    enhance: enhance,
    foldAll: foldAll,
    unfoldAll: unfoldAll,
    toggle: toggle,
    setCollapsed: setCollapsed,
    isCollapsed: isCollapsed,
    sectionFor: sectionFor
  };
})();
