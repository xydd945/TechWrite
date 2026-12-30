/* Lazy workspace file tree backed by Tauri commands. */
window.SF = window.SF || {};
window.SF.createWorkspace = function (options) {
  'use strict';

  var SF = window.SF;
  var api = SF.api;
  var treeEl = options.treeEl;
  var emptyEl = options.emptyEl;
  var nameEl = options.nameEl;
  var pathEl = options.pathEl;
  var onOpen = options.onOpen || function () {};

  var root = '';
  // A projection changes only the tree. Native commands keep their local scope.
  let provider=null;
  const listDir=path=>provider?.owns(path)?provider.list(path):api.listDir(path);
  var activePath = '', cursor = '', activeDir = '';
  var generation = 0, revealSerial = 0, sequence=0;
  const host=treeEl.closest('[data-tree-scroll]') || treeEl.closest('.side-panel') || treeEl;
  const stage=document.createElement('div');
  stage.className='tree-stage';
  const byPath=new Map(), open=new Set(), pending=new Map(), rendered=new Map(), positions=new Map();
  const spare=[], collapsed=new Set(), folded=new Map();
  let top=[], visible=[], frame=0, rowHeight=28, first=-1, last=-1, delayed='';
  treeEl.tabIndex=0;
  treeEl.setAttribute('role','tree');
  treeEl.setAttribute('aria-label','工作区文件');
  // Discard in-flight directory reads along with their original project.
  function invalidateTree() {
    ++generation;
    ++revealSerial;
    pending.clear();
    byPath.clear();
    positions.clear();
    top=visible=[];
    first=last=-1;
    folded.clear();
    collapsed.clear();
    delayed='';
  }


  var supported = {
    vcd:1, fst:1, fsdb:1, mk: 1, mak: 1, editorconfig: 1,
    md: 1, markdown: 1, mdown: 1, txt: 1, html: 1, htm: 1, csv: 1, tsv: 1,
    v: 1, sv: 1, vh: 1, svh: 1,
    c: 1, h: 1, cpp: 1, cc: 1, cxx: 1, hpp: 1, hh: 1,
    py: 1, pyw: 1, js: 1, mjs: 1, cjs: 1, jsx: 1, ts: 1, tsx: 1,
    rs: 1, go: 1, java: 1, kt: 1, kts: 1, cs: 1, rb: 1, php: 1, lua: 1, r: 1, m: 1,
    sh: 1, bash: 1, zsh: 1, ps1: 1, bat: 1, cmd: 1,
    sql: 1, json: 1, jsonc: 1, yaml: 1, yml: 1, toml: 1, ini: 1, conf: 1, cfg: 1,
    sdc: 1, xdc: 1, f: 1, qsf: 1, ucf: 1, svt: 1, sva: 1, vho: 1, vqm: 1,
    xml: 1, xsd: 1, css: 1, scss: 1, less: 1, tcl: 1, vhd: 1, vhdl: 1,
    cir: 1, drawio: 1, dio: 1,
    pdf: 1, png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, bmp: 1, svg: 1
  };

  function norm(p) { return String(p || '').replace(/\\/g, '/'); }
  function displayName(path) { return SF.basename(path) || path; }

  function cleanPath(path) {
    var value = String(path || '');
    if (/^\\\\\?\\UNC\\/i.test(value)) return '\\\\' + value.slice(8);
    if (/^\\\\\?\\/i.test(value)) return value.slice(4);
    return value;
  }
  function shorten(path, max) {
    var value = cleanPath(path);
    if (value.length <= max) return value;
    var tail = Math.floor(max * 0.58);
    return value.slice(0, max - tail - 1) + '…' + value.slice(-tail);
  }

  function setHeader() {
    if (nameEl) nameEl.textContent = root ? displayName(cleanPath(root)) : '工作区';
    if (pathEl) {
      // Keep the full path available on hover without exposing the user profile in the tree.
      var clean = cleanPath(root);
      var drive = /^[a-z]:/i.exec(clean);
      pathEl.textContent = root ? (drive ? drive[0] + '  /  …  /  ' + displayName(clean) :
        shorten(clean.replace(/^([\\/]{1,2})(?:home|Users)[\\/][^\\/]+/i, '~'), 46)) : '—';
      pathEl.title = cleanPath(root);
    }
    if (emptyEl) emptyEl.style.display = root ? 'none' : 'block';
  }

  var treeIcons = {
    folder:'M2 6V4h7l2 2h11v13H2ZM2 9h20',
    md:'M6 3h9l4 4v14H6ZM14 3v5h5M9 12h7M9 16h5',
    pdf:'M6 3h9l4 4v14H6ZM14 3v5h5M9 17c5-8 1-9 2-6s3 5 5 4-5-1-7 2',
    hdl:'M6 6h12v12H6ZM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3M9 9h6v6H9Z',
    code:'m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
    diagram:'M4 4h6v6H4ZM14 14h6v6h-6ZM7 10v7h7M14 4h6v6h-6Z',
    image:'M3 4h18v16H3ZM3 16l5-6 6 6 3-3 4 4M15 8h.1',
    file:'M6 3h9l4 4v14H6ZM14 3v5h5'
  };
  function iconFor(entry) {
    var ext = (entry.ext || '').toLowerCase();
    var kind = entry.is_dir ? 'folder' : /^(md|markdown|mdown)$/.test(ext) ? 'md' : ext === 'pdf' ? 'pdf' :
      /^(v|sv|svh|vh|vhdl?|xdc|sdc|vcd|fst|fsdb)$/.test(ext) ? 'hdl' :
      /^(c|cpp|h|hpp|js|ts|py|rs|tcl|json)$/.test(ext) ? 'code' :
      /^(cir|drawio|dio)$/.test(ext) ? 'diagram' : /^(png|svg|jpe?g|gif|webp|bmp)$/.test(ext) ? 'image' : 'file';
    return '<svg class="file-glyph glyph-' + kind + '" viewBox="0 0 24 24" aria-hidden="true"><path d="' + treeIcons[kind] + '"/></svg>';
  }

  // File entries live independently of the rendered viewport. Index only the
  // visible sequence on a folder change. Moving selection is a map lookup.
  const normalize=path=>norm(cleanPath(path));
  const windows=path=>/^(?:[a-z]:\/|\/\/)/i.test(path);
  function identify(path) {
    const key=normalize(path);
    if (byPath.has(key) || !windows(key)) return key;
    // The real directory entry has priority, even in case-sensitive NTFS
    // directories containing two files whose names differ only in case.
    return folded.get(key.toLowerCase()) || key;
  }
  function children(entries,parent) {
    const level=parent?parent.depth+1:0;
    return entries.map((item,i)=>{
      const path=normalize(item.path);
      if (windows(path)) {
        const lower=path.toLowerCase();
        folded.set(lower,folded.has(lower)?null:path);
      }
      const entry={
        item,path,parent,depth:level,order:i+1,total:entries.length,
        id:'tree-item-'+(++sequence),items:null
      };
      byPath.set(path,entry);
      return entry;
    });
  }
  function makeRow() {
    const row=document.createElement('div');
    row.setAttribute('role','treeitem');
    row.innerHTML='<span class="tree-caret"></span><span class="tree-icon"></span><span class="tree-name"></span><span class="tree-ext" aria-hidden="true"></span>';
    return row;
  }
  function bind(row,node) {
    const {item,depth,id,order,total}=node;
    const isDir=!!item.is_dir;
    row.id=id;
    row.dataset.path=item.path;
    row.title=item.title||item.path;
    row.draggable=!!(provider?.owns(item.path)&&!item.mount)||!!SF.orb&&!item.is_dir;
    row.classList.toggle('ssh-root',!!item.mount);
    if(item.mount)row.dataset.mount='1';else delete row.dataset.mount;
    row.dataset.dir=isDir?'1':'0';
    row.dataset.depth=String(depth);
    row.style.setProperty('--depth',String(depth));
    row.setAttribute('aria-level',depth+1);
    row.setAttribute('aria-posinset',order);
    row.setAttribute('aria-setsize',total);
    row.className='tree-row '+(isDir?'dir':'file')+
      (!isDir && !supported[(item.ext||'').toLowerCase()] && !SF.codeStyle?.makefile(item.name) && item.name!=='.editorconfig'?' unsupported':'');
    row.children[0].className=isDir?'tree-caret':'tree-caret empty';
    const icon=iconFor(item);
    if (row.__icon!==icon) {
      row.children[1].innerHTML=icon;
      row.__icon=icon;
    }
    row.children[2].textContent=item.name;
    row.children[3].hidden=item.mount?false:isDir||!item.ext;
    row.children[3].textContent=isDir?'':item.ext||'';
    if (!isDir) row.removeAttribute('aria-expanded');
  }
  function state(row,node) {
    const isActive=node.path===activePath;
    const expanded=open.has(node.path);
    row.classList.toggle('open',expanded);
    row.children[0].classList.toggle('open',expanded);
    row.classList.toggle('active',isActive);
    row.classList.toggle('tree-cursor',node.path===cursor);
    if (row.getAttribute('aria-selected')!==String(isActive)) row.setAttribute('aria-selected',isActive);
    if (node.item.is_dir) {
      const busy=pending.has(node.path);
      if (row.getAttribute('aria-expanded')!==String(expanded)) row.setAttribute('aria-expanded',expanded);
      if (row.getAttribute('aria-busy')!==String(busy)) row.setAttribute('aria-busy',busy);
    } else if (row.hasAttribute('aria-busy')) row.removeAttribute('aria-busy');
  }
  function offset() {
    return stage.offsetTop || 0;
  }
  function draw(force) {
    if (!visible.length || !stage.isConnected) return;
    const count=visible.length;
    const virtual=count>96;
    const at=virtual?Math.floor((host.scrollTop-offset())/rowHeight):0;
    const start=virtual?Math.max(0,Math.min(count-1,at)-7):0;
    const end=virtual?Math.min(count,Math.max(start,at)+Math.ceil((host.clientHeight||720)/rowHeight)+9):count;
    if (!force && start===first && end===last) return;
    first=start;last=end;
    for (const [key,row] of rendered) {
      const index=positions.get(key);
      if (index!==undefined && index>=start && index<end) continue;
      row.remove();
      if (spare.length<72) spare.push(row);
      rendered.delete(key);
    }
    // Retain rows common to both ranges. During normal scrolling only the
    // newly exposed rows need an icon, name, attributes or a DOM insertion.
    let insert=stage.firstChild;
    for (let i=start;i<end;i++) {
      const node=visible[i];
      let row=rendered.get(node.path);
      const fresh=!row || row.id!==node.id;
      if (fresh) {
        row=row || spare.pop() || makeRow();
        bind(row,node);
        rendered.set(node.path,row);
      }
      if (fresh || force) {
        const y=i*rowHeight+'px';
        if (row.style.top!==y) row.style.top=y;
        state(row,node);
      }
      if (insert!==row) stage.insertBefore(row,insert);
      insert=row.nextSibling;
    }
    syncCursor();
  }
  function syncCursor() {
    const focus=rendered.get(cursor);
    if (focus) {
      if (treeEl.getAttribute('aria-activedescendant')!==focus.id) treeEl.setAttribute('aria-activedescendant',focus.id);
    }
    else treeEl.removeAttribute('aria-activedescendant');
  }
  function queue() {
    if (frame || visible.length<=96) return;
    frame=window.requestAnimationFrame(()=>{frame=0;draw(false);});
  }
  function size() {
    stage.style.height=visible.length*rowHeight+'px';
  }
  function resetRows(message) {
    treeEl.removeAttribute('aria-busy');
    rendered.clear();
    spare.length=0;
    stage.replaceChildren();
    treeEl.replaceChildren();
    treeEl.removeAttribute('aria-activedescendant');
    if (message) {
      const info=document.createElement('div');
      info.className='tree-empty';
      info.textContent=message;
      treeEl.appendChild(info);
    }
  }
  function flatten() {
    visible=[];
    positions.clear();
    function append(list) {
      for (const item of list) {
        positions.set(item.path,visible.length);
        visible.push(item);
        if (item.items && open.has(item.path)) append(item.items);
      }
    }
    append(top);
    if (!visible.length) {resetRows('工作区为空，点击「新建」创建文档。');return;}
    if (!positions.has(cursor)) cursor=positions.has(activePath)?activePath:visible[0].path;
    if (stage.parentNode!==treeEl) treeEl.replaceChildren(stage);
    size();
    draw(true);
  }
  function focus(path,scroll=true) {
    const index=positions.get(path);
    if (index===undefined) return;
    const previous=cursor;
    cursor=path;
    const h=host.clientHeight;
    if (scroll && h>0) {
      const topOfRow=offset()+index*rowHeight;
      const y=host.scrollTop;
      if (topOfRow<y) host.scrollTop=topOfRow;
      else if (topOfRow+rowHeight>y+h) host.scrollTop=topOfRow+rowHeight-h;
      delayed='';
    } else if (scroll) delayed=path;
    if (previous!==path) rendered.get(previous)?.classList.remove('tree-cursor');
    if (scroll && h>0) draw(false);
    const anchor=rendered.get(path);
    if (anchor) state(anchor,visible[index]);
    syncCursor();
  }
  host.addEventListener('scroll',queue,{passive:true});
  if (window.ResizeObserver) {
    let layoutFrame=0;
    function syncRows(){
      layoutFrame=0;
      if (!host.clientHeight) return;
      const next=Number.parseFloat(getComputedStyle(ruler).height);
      if (!visible.length) {
        if(next>0)rowHeight=next;
        return;
      }
      const resized=next>0 && next!==rowHeight;
      if (resized) {
        const anchor=Math.max(0,(host.scrollTop-offset())/rowHeight);
        rowHeight=next;
        size();
        if (host.scrollTop>offset()) host.scrollTop=offset()+anchor*rowHeight;
      }
      if (delayed && positions.has(delayed)) focus(delayed);
      draw(resized);
    }
    // A taller row may introduce a scrollbar, changing observed width.
    // Finish geometry after the observer delivery instead of resizing its
    // own ancestor again during the same delivery.
    const observer=new ResizeObserver(()=>{
      if(!layoutFrame)layoutFrame=window.requestAnimationFrame(syncRows);
    });
    observer.observe(host);
    // The stage inherits the panel font. Its measuring element also
    // signals a settings change that leaves the panel rectangle untouched.
    const ruler=document.createElement('span');
    ruler.className='tree-ruler';
    ruler.setAttribute('aria-hidden','true');
    if (treeEl.parentElement && treeEl!==host) treeEl.parentElement.appendChild(ruler);
    observer.observe(ruler);
  }

  // Never evict visible entries or expanded descendants. Large collapsed
  // leaf directories can be read again on demand without losing tree state.
  function prune() {
    if (byPath.size<=20000) return;
    for (const node of collapsed) {
      if (!node.items || node.items.some(n=>n.items || pending.has(n.path))) continue;
      for (const item of node.items) {
        byPath.delete(item.path);
        if (windows(item.path)) folded.delete(item.path.toLowerCase());
        collapsed.delete(item);
      }
      node.items=null;
      collapsed.delete(node);
      if (byPath.size<=20000) break;
    }
  }
  async function expand(node,force=false,batch=false) {
    if (!node?.item.is_dir) return;
    const {path}=node;
    if (open.has(path) && !force) {
      open.delete(path);
      cursor=path;
      collapsed.add(node);
      prune();
      flatten();
      return;
    }
    open.add(path);
    collapsed.delete(node);
    if (node.items) {if (!batch) flatten();return;}
    if (pending.has(path)) {
      const row=rendered.get(path);
      if (row) state(row,node);
      return pending.get(path);
    }
    const epoch=generation;
    const task=listDir(node.item.path).then(entries=>{
      if (epoch!==generation || byPath.get(path)!==node) return;
      node.items=children(entries,node);
    }).catch(err=>{
      if (epoch!==generation) return;
      open.delete(path);
      SF.toast(String(err?.message || err));
    }).finally(()=>{
      if (pending.get(path)!==task) return;
      pending.delete(path);
      prune();
      if (!batch && positions.has(path)) flatten();
    });
    pending.set(path,task);
    const row=rendered.get(path);
    if (row) state(row,node);
    return task;
  }

  async function loadRoot(prepared) {
    const refresh=stage.isConnected && !!visible.length;
    const selected=activePath;
    invalidateTree();
    const epoch=generation;
    if (!root) {resetRows();setHeader();return;}
    if (refresh) treeEl.setAttribute('aria-busy','true');
    const task=SF.jobs?.start({title:'工作区',stage:refresh?'更新目录':'读取目录',owner:'tree.root',panel:'files'});
    try {
      const entries=Array.isArray(prepared)?prepared:provider?await provider.entries():await api.listDir(root);
      if (epoch!==generation) return;
      top=children(entries,null);
      // Refresh in place. Publishing an incomplete short list first would
      // reset scrollTop before the expanded folders can be filled.
      if (!refresh) flatten();
      // Reload expanded folders breadth first, including the ancestors of a
      // deep active file. Avoid starting an unbounded number of Tauri calls.
      let parents=top;
      while (epoch===generation && open.size) {
        const next=parents.filter(node=>node.item.is_dir && open.has(node.path) && !node.items);
        if (!next.length) break;
        for (let i=0;i<next.length;i+=4) {
          await Promise.all(next.slice(i,i+4).filter(n=>open.has(n.path)).map(n=>expand(n,true,true)));
          if (epoch!==generation) return;
        }
        if (!refresh) flatten();
        parents=next.flatMap(n=>n.items || []);
      }
      if (epoch!==generation) return;
      if (refresh) flatten();
      if (activePath && (activePath!==selected || !refresh)) focus(activePath);
    } catch (err) {
      if (epoch===generation){task?.fail(err);resetRows('无法读取工作区：'+String(err?.message || err));}
    } finally {
      if (epoch===generation){task?.done();treeEl.removeAttribute('aria-busy');}
      else task?.invalidate('已切换目录');
    }
  }

  async function setRoot(path,prepared) {
    provider=null;
    root=path || '';
    open.clear();
    activePath=activeDir=cursor='';
    host.scrollTop=0;
    resetRows();
    setHeader();
    await loadRoot(prepared);
  }
  async function reveal(path) {
    if (!root || !path) return;
    const serial=++revealSerial;
    const base=provider?.base(path)||root;
    const prefix=identify(base).replace(/\/+$/,'')+'/';
    const key=identify(path);
    if (!key.startsWith(prefix) && (!windows(key) || !key.toLowerCase().startsWith(prefix.toLowerCase()))) return;
    if(provider&&byPath.has(identify(base))&&!open.has(identify(base)))await expand(byPath.get(identify(base)),true);
    if(serial!==revealSerial)return;
    select(path);
    if (!positions.has(key)) {
      const parts=key.slice(prefix.length).split('/');
      let parent=prefix.slice(0,-1);
      parts.pop();
      for (const part of parts) {
        parent=identify(parent+'/'+part);
        const node=byPath.get(parent);
        if (!node) break;
        if (!open.has(parent) || !node.items) await expand(node,true);
        if (serial!==revealSerial || !open.has(parent)) return;
      }
      select(path);
    }
  }
  function setActive(path) {
    ++revealSerial;
    select(path);
  }
  function select(path) {
    const key=identify(path);
    const previous=activePath;
    activePath=key;
    const node=byPath.get(key);
    activeDir=node?.item.is_dir?node.item.path:SF.dirname(node?.item.path || path || '');
    if (previous!==key && rendered.has(previous) && byPath.has(previous))
      state(rendered.get(previous),byPath.get(previous));
    if (positions.has(key)) focus(key);
  }
  function launch(node,preview=false) {
    if (!node) return;
    if(provider)SF.remoteWorkspace.chosen(node.item.path,node.item.is_dir);
    if (node.item.is_dir) {expand(node);return;}
    const path=node.item.path;
    if(provider?.owns(path)){provider.open(path,{preview});return;}
    if (!supported[SF.extname(path)] && !SF.codeStyle?.makefile(path)) {SF.toast('暂不支持该文件类型');return;}
    onOpen(path,{preview});
  }
  treeEl.addEventListener('click',event=>{
    const row=event.target.closest?.('.tree-row');
    if (!row || !visible.length) return;
    const key=identify(row.dataset.path);
    focus(key,false);
    launch(byPath.get(key),event.detail===1&&!!SF.dock?.contentMode?.());
  });
  // One focus stop and an active descendant keep keyboard focus on the tree
  // even when the corresponding DOM row was recycled hundreds of rows away.
  treeEl.addEventListener('keydown',event=>{
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !visible.length) return;
    const i=positions.get(cursor)??0;
    const node=visible[i], page=Math.max(1,Math.floor(host.clientHeight/rowHeight)-1);
    let next=i;
    switch(event.key) {
      case 'ArrowDown': next++; break;
      case 'ArrowUp': next--; break;
      case 'Home': next=0; break;
      case 'End': next=visible.length-1; break;
      case 'PageUp': next-=page; break;
      case 'PageDown': next+=page; break;
      case 'ArrowRight':
        if (node.item.is_dir) {
          if (!open.has(node.path)) expand(node);
          else if (node.items?.length) next++;
        }
        break;
      case 'ArrowLeft':
        if (open.has(node.path)) expand(node);
        else if (node.parent) next=positions.get(node.parent.path);
        break;
      case ' ':
      case 'Enter': launch(node);break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (next!==i) focus(visible[Math.max(0,Math.min(visible.length-1,next))].path);
  });

  function clear() {
    invalidateTree();
    open.clear();
    root=activePath=activeDir=cursor='';
    resetRows();
    setHeader();
  }
  function setUnavailable(message) {
    clear();
    if (emptyEl) emptyEl.style.display='none';
    resetRows(message);
  }
  setHeader();
  return {
    setRoot,clear,refresh:loadRoot,reveal,setActive,setUnavailable,
    async project(next){
      provider=next;open.clear();activePath=cursor=activeDir='';host.scrollTop=0;
      setHeader();
      if(provider){
        nameEl.textContent=provider.name;
        pathEl.textContent=provider.path;pathEl.title=provider.title;
        for(const item of provider.roots||[])open.add(identify(item));
      }
      await loadRoot();
    },
    cursorItem:()=>positions.has(cursor)?byPath.get(cursor)?.item:null,
    getRoot:()=>root,
    getActiveDir:()=>{
      if (!root || !activeDir) return root;
      const dir=identify(activeDir), prefix=normalize(root).replace(/\/+$/,'');
      if (dir===prefix || dir.startsWith(prefix+'/')) return activeDir;
      return root;
    }
  };
};
