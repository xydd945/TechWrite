/* Inline, read-only mind map for top-level Markdown lists.
   The original list stays in the DOM (hidden) so Markdown serialization is lossless. */
window.SF = window.SF || {};
window.SF.listmap = (function () {
  'use strict';

  var WRAP_CLASS = 'sf-list-wrap';
  var MAP_CLASS = 'sf-mindmap';
  var HIDDEN_CLASS = 'sf-mm-hidden';
  var TOGGLE_CLASS = 'sf-mm-toggle';

  function isTopLevelList(el) {
    if (!el || (el.tagName !== 'UL' && el.tagName !== 'OL')) return false;
    if (el.closest('li')) return false;
    if (el.closest('figure,table,.' + MAP_CLASS + ',pre,.note,.regmap')) return false;
    if (el.closest('.' + WRAP_CLASS)) return false;
    return !!el.parentNode;
  }

  function directChildren(list, tag) {
    var out = [];
    for (var i = 0; i < list.children.length; i++) {
      if (list.children[i].tagName === tag) out.push(list.children[i]);
    }
    return out;
  }

  function directSubList(li) {
    for (var i = 0; i < li.children.length; i++) {
      var el = li.children[i];
      if (el.tagName === 'UL' || el.tagName === 'OL') return el;
    }
    return null;
  }

  function itemText(li) {
    var clone = li.cloneNode(true);
    var nested = clone.querySelectorAll('ul,ol');
    for (var i = 0; i < nested.length; i++) {
      if (nested[i].parentNode) nested[i].parentNode.removeChild(nested[i]);
    }
    var text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    return text || '（空列表项）';
  }

  function makeBox(label, num) {
    var box = document.createElement('div');
    box.className = 'sf-mm-box';
    if (num) {
      var n = document.createElement('span');
      n.className = 'sf-mm-num';
      n.textContent = num;
      box.appendChild(n);
    }
    var text = document.createElement('span');
    text.className = 'sf-mm-text';
    text.textContent = label;
    box.appendChild(text);
    return box;
  }

  function buildChildren(list, prefix, depth) {
    var branch = document.createElement('div');
    branch.className = 'sf-mm-branch';
    branch.setAttribute('data-depth', String(depth || 1));
    var items = directChildren(list, 'LI');
    var ordered = list.tagName === 'OL';
    var count = 0;
    items.forEach(function (li) {
      var num = '';
      if (ordered) {
        count += 1;
        num = prefix ? prefix + '.' + count : String(count);
      }
      var node = document.createElement('div');
      node.className = 'sf-mm-node';
      node.setAttribute('data-depth', String(depth || 1));
      node.appendChild(makeBox(itemText(li), num));
      var sub = directSubList(li);
      if (sub) {
        node.appendChild(buildChildren(sub, num || prefix, (depth || 1) + 1));
      }
      branch.appendChild(node);
    });
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'sf-mm-empty';
      empty.textContent = '空列表';
      branch.appendChild(empty);
    }
    return branch;
  }

  function buildMap(list) {
    var map = document.createElement('div');
    map.className = MAP_CLASS;
    map.setAttribute('contenteditable', 'false');
    map.setAttribute('data-sf-listmap', '1');
    var root = document.createElement('div');
    root.className = 'sf-mm-root';
    root.textContent = '列表';
    map.appendChild(root);
    map.appendChild(buildChildren(list, '', 1));
    return map;
  }

  function openMap(wrap, list, button) {
    if (wrap.classList.contains('is-map')) return;
    wrap.appendChild(buildMap(list));
    list.classList.add(HIDDEN_CLASS);
    wrap.classList.add('is-map');
    button.textContent = '列表';
    button.title = '切回普通列表编辑';
    button.setAttribute('aria-pressed', 'true');
  }

  function closeMap(wrap, list, button) {
    var map = wrap.querySelector('.' + MAP_CLASS);
    if (map) map.remove();
    list.classList.remove(HIDDEN_CLASS);
    wrap.classList.remove('is-map');
    button.textContent = '导图';
    button.title = '把此列表显示为思维导图（只读）';
    button.setAttribute('aria-pressed', 'false');
  }

  function selectionInside(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.anchorNode) return false;
    return el.contains(sel.anchorNode);
  }

  function wrapList(list) {
    var parent = list.parentNode;
    if (!parent) return;
    var wrap = document.createElement('div');
    wrap.className = WRAP_CLASS;
    wrap.setAttribute('data-sf-listmap-wrap', '1');
    parent.insertBefore(wrap, list);
    wrap.appendChild(list);

    var button = document.createElement('button');
    button.type = 'button';
    button.className = TOGGLE_CLASS;
    button.textContent = '导图';
    button.title = '把此列表显示为思维导图（只读）';
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('contenteditable', 'false');
    button.addEventListener('mousedown', function (event) { event.preventDefault(); });
    button.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (wrap.classList.contains('is-map')) closeMap(wrap, list, button);
      else openMap(wrap, list, button);
    });
    wrap.appendChild(button);
  }

  function enhance(root) {
    if (!root || !root.querySelectorAll) return;
    var lists = root.querySelectorAll('ul,ol');
    var top = [];
    for (var i = 0; i < lists.length; i++) {
      if (!isTopLevelList(lists[i])) continue;
      if (selectionInside(lists[i]) || lists[i].contains(document.activeElement)) continue;
      top.push(lists[i]);
    }
    top.forEach(wrapList);
  }

  return {
    enhance: enhance,
    buildMap: buildMap
  };
})();
