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

  const pending=new WeakSet();
  function schedulePositions(section) {
    if (!section.isConnected) return;
    const root=section.closest('#doc,#preview');
    if(!root || pending.has(root))return;
    pending.add(root);
    queueMicrotask(()=>{
      pending.delete(root);
      root.dispatchEvent(new CustomEvent('sf:fold-change'));
    });
  }

  function setCollapsed(section, collapsed, opts) {
    if (!section) return;
    if (isCollapsed(section)!==!!collapsed) schedulePositions(section);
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

  const roots=new WeakMap();
  function bind(root,opts) {
    if(!roots.has(root)) root.addEventListener('click',function(event){
      const button=event.target.closest?.('.sf-collapse-toggle');
      if(!button || !root.contains(button)) return;
      const section=button.closest('section.sf-collapse');
      if(!section)return;
      event.preventDefault();
      event.stopPropagation();
      toggle(section,!isCollapsed(section),roots.get(root));
    });
    roots.set(root,opts);
  }
  // Keep selection, native find and print on real DOM. Contain layout at the
  // sibling level instead of registering 12,000 visibility observers.
  function* groupSections(sections) {
    let first=0;
    while(first<sections.length) {
      let end=first+1;
      const parent=sections[first].parentElement;
      while(end<sections.length && sections[end].parentElement===parent &&
        sections[end-1].nextElementSibling===sections[end]) {end++;if(!(end%1024))yield;}
      if(end-first>=12) {
        for(let i=first;i<end;i+=24) {
          const wrapper=document.createElement('div');
          wrapper.className='dw-page-block';
          parent.insertBefore(wrapper,sections[i]);
          let estimate=0;
          for(let j=i;j<Math.min(i+24,end);j++){
            const section=sections[j],body=section.lastElementChild;
            wrapper.appendChild(section);
            estimate+=isCollapsed(section)?58:64+Math.max(1,body.childElementCount)*51+
              (body.querySelector('figure,pre,table,.regmap')?200:0);
          }
          wrapper.style.setProperty('--block-size',estimate+'px');
          if (!((i-first)%192)) yield;
        }
      }
      first=end;
      if (!(first%512)) yield;
    }
  }
  function optionsFor(opts) {
    opts=opts||{};
    if (!opts.collapsed || typeof opts.collapsed.add!=='function' || typeof opts.collapsed.has!=='function')
      opts.collapsed=new Set();
    return opts;
  }
  function* assemble(root,opts,reading) {
    if(root.querySelector(':scope > .sf-collapse, :scope > .dw-page-block'))
      return Array.from(root.querySelectorAll('.sf-collapse'));
    const button=document.createElement('button');
    button.type='button';
    button.className='sf-collapse-toggle';
    button.textContent='▾';
    button.setAttribute('aria-expanded','true');
    button.setAttribute('aria-label','折叠本节');
    button.setAttribute('contenteditable','false');
    const stack=[],sections=[];
    let walked=0;
    // Snapshot only the next sibling. Reading a live childNodes collection
    // after every move makes flat, very long documents needlessly expensive.
    for (let node=root.firstChild;node;){
      const next=node.nextSibling;
      if (node.nodeType===1 && HEADING_RE.test(node.tagName)) {
        const level=Number(node.tagName[1]);
        while(stack.length && stack[stack.length-1].level>=level)stack.pop();
        const section=document.createElement('section');
        section.className='sf-collapse';
        section.setAttribute('data-level',String(level));
        const body=document.createElement('div');
        body.className='sf-collapse-body';
        const key=(opts.keyPrefix||'')+'::'+(node.id||('h'+level+'-'+(sections.length+1)));
        section.setAttribute('data-sf-collapse-key',key);
        node.insertBefore(button.cloneNode(true),node.firstChild);
        if(stack.length)stack[stack.length-1].body.appendChild(section);
        else root.insertBefore(section,node);
        section.append(node,body);
        if(opts.collapsed.has(key))setCollapsed(section,true,opts);
        stack.push({level,body});
        sections.push(section);
      } else if(stack.length) stack[stack.length-1].body.appendChild(node);
      node=next;
      if (!(++walked%128)) yield;
    }
    if(reading && sections.length>=64 && sections.length<480) {
      for (const section of sections) {
        if(!section.querySelector('section.sf-collapse'))section.lastElementChild.classList.add('dw-reading-leaf');
      }
    }
    if(reading && sections.length>=480) yield* groupSections(sections);
    root.setAttribute('data-sf-collapse-ready','1');
    return sections;
  }

  function enhance(root,opts) {
    if (!root?.childNodes) return [];
    opts=optionsFor(opts);
    bind(root,opts);
    const work=assemble(root,opts,root.id==='doc');
    let result;
    do {result=work.next();}while(!result.done);
    return result.value;
  }

  // Only detached, newly rendered content uses the asynchronous path. The
  // live editable root changes atomically after preparation succeeds.
  async function prepare(holder,opts,stale) {
    const work=assemble(holder,optionsFor(opts),true);
    let due=performance.now()+6;
    while(true) {
      if (stale()) return false;
      const result=work.next();
      if (result.done) return true;
      if(performance.now()>=due){
        if (window.scheduler?.yield) await window.scheduler.yield();
        else await new Promise(resolve=>setTimeout(resolve,0));
        due=performance.now()+6;
      }
    }
  }
  function adopt(root,opts) {
    bind(root,optionsFor(opts));
    root.setAttribute('data-sf-collapse-ready','1');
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

  // Open just the ancestors that hide the requested target. A jump to a
  // heading does not imply expanding the body of that heading itself.
  function reveal(element) {
    const root=element?.closest?.('#doc,#preview');
    if (!root)return;
    const options=roots.get(root);
    let body=element.closest('.sf-collapsed > .sf-collapse-body');
    while(body && root.contains(body)) {
      const section=body.parentElement;
      setCollapsed(section,false,options);
      body=section.closest('.sf-collapsed > .sf-collapse-body');
    }
  }

  function sectionFor(el) {
    if (!el || !el.closest) return null;
    return el.closest('.sf-collapse');
  }

  return {
    enhance: enhance,
    prepare:prepare, adopt:adopt,
    foldAll: foldAll,
    unfoldAll: unfoldAll,
    toggle: toggle,
    setCollapsed: setCollapsed,
    isCollapsed: isCollapsed,
    reveal: reveal,
    sectionFor: sectionFor
  };
})();
