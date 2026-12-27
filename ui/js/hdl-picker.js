(function (SF) {
  'use strict';
  const el=(name,cls,str)=>{
    const e=document.createElement(name);
    if (cls) e.className=cls;
    if (str!=null) e.textContent=str;
    return e;
  };
  const opener=document.getElementById('hdl-add-set');
  if (!opener) return;
  opener.onclick=async()=>{
    if (!SF.api?.workspaceSnapshot) return;
    const root=SF.appActions.getWorkspaceRoot();
    const dialog=el('dialog','rtl-picker');
    dialog.setAttribute('aria-label','从工作区添加 HDL 源文件');
    const head=el('header'),title=el('strong','','选择源文件');
    const close=el('button','hdl-btn','取消');
    close.onclick=()=>dialog.close();
    const query=el('input');query.type='search';query.autofocus=true;
    query.placeholder='搜索目录或文件，例如 RTL/stages';
    query.setAttribute('aria-label',query.placeholder);
    const toolbar=el('div','rtl-picker-tools'),toggle=el('button','hdl-btn','全选匹配项');
    const count=el('span','','正在读取工作区…');
    const viewport=el('div','rtl-picker-list'),space=el('div','rtl-content');
    const accept=el('button','hdl-btn hdl-btn-primary','添加到工程');
    accept.disabled=toggle.disabled=true;
    viewport.append(space);
    head.append(title,close);
    toolbar.append(toggle,count,accept);
    dialog.append(head,query,toolbar,viewport);
    opener.ownerDocument.body.append(dialog);
    dialog.showModal();
    let all=[],rows=[],selected=new Set(),raf=0,revision=0;
    const height=33;
    const observer=new ResizeObserver(draw);
    observer.observe(viewport);
    dialog.onclose=()=>{
      observer.disconnect();cancelAnimationFrame(raf);dialog.remove();
      (opener.ownerDocument.querySelector('#project-deck button')||opener).focus({preventScroll:true});
    };
    function update() {
      count.textContent=selected.size+' 已选 · '+rows.length+' 匹配';
      accept.disabled=!selected.size;
      toggle.disabled=!rows.length;
      toggle.textContent=rows.length&&rows.every(f=>selected.has(f.path))?'取消匹配项':'全选匹配项';
    }
    function draw() {
      raf=0;
      const first=Math.max(0,Math.floor(viewport.scrollTop/height)-4);
      const end=Math.min(rows.length,first+Math.ceil(viewport.clientHeight/height)+8);
      const fragment=document.createDocumentFragment();
      for (let i=first;i<end;i++) {
        const row=rows[i],item=el('label'),box=el('input');
        const label=el('span','',row.rel);
        box.type='checkbox';box.checked=selected.has(row.path);
        box.onchange=()=>{if (box.checked) selected.add(row.path);else selected.delete(row.path);update();};
        item.title=row.rel;
        item.style.top=(i*height)+'px';
        item.style.height=height+'px';
        item.append(box,label);
        fragment.append(item);
      }
      if (!rows.length && revision) fragment.append(el('p','',all.length?'没有匹配的源文件':'工作区没有尚未加入的 HDL 文件'));
      space.replaceChildren(fragment);
    }
    function filter() {
      const q=query.value.trim().replace(/\\/g,'/').toLowerCase();
      rows=all.filter(f=>!q||f.lower.includes(q));
      viewport.scrollTop=0;
      space.style.height=(rows.length*height)+'px';
      draw();update();
    }
    viewport.onscroll=()=>{if(!raf) raf=requestAnimationFrame(draw);};
    query.oninput=filter;
    toggle.onclick=()=>{
      const remove=rows.every(f=>selected.has(f.path));
      for (const f of rows) if(remove) selected.delete(f.path);else selected.add(f.path);
      update();draw();
    };
    accept.onclick=()=>{
      if (root!==SF.appActions.getWorkspaceRoot()) {dialog.close();return;}
      const res=SF.hdl.addFiles(all.filter(f=>selected.has(f.path)).map(f=>f.path));
      dialog.close();
      SF.toast?.('已加入 '+res.added+' 个源文件');
    };
    try {
      const data=await SF.api.workspaceSnapshot();
      if (!dialog.open || root!==SF.appActions.getWorkspaceRoot()) return;
      const existing=new Set(SF.hdl.projectFiles().map(SF.hdlFiles.key));
      for (const f of data.files) {
        if (!/\.s?vh?$/i.test(f.path)) continue;
        const rel=f.path.slice(data.root.length).replace(/\\/g,'/').replace(/^\/+/,'');
        const lower=rel.toLowerCase();
        if (!existing.has(lower)) all.push({path:f.path,rel,lower});
      }
      revision++;
      filter();
    } catch(e) {
      count.textContent=e.message||String(e);
    }
  };
})(window.SF);
