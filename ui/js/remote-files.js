/* Session-owned remote browser. Only the visible connection paints the shared
   panel. Navigation commits on successful replies, never on request start. */
(function (SF) {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const $ = id => document.getElementById(id);
  const str = value => value == null ? '' : String(value);
  const esc = value => SF.escapeHtml(str(value));
  const message = err => str(err?.message || err);
  let byName,date;
  const TEXT_EXT = /\.(md|markdown|mdown|txt|v|sv|vh|svh|c|cpp|cc|h|hpp|rs|py|js|mjs|ts|json|ya?ml|toml|ini|cfg|log|csv|tex|sql|sh|ps1|bat|vhd|vhdl|xdc|sdc|sva|svt|tcl|do|f|mk|mak|editorconfig|xml|html?|css)$/i;
  const isText = name => TEXT_EXT.test(name) || /^(GNUmakefile|Makefile|Dockerfile|\.gitignore)$/i.test(name);
  function baseName(path) {
    var clean = str(path).replace(/[\\/]+$/, '');
    var idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    return idx >= 0 ? clean.slice(idx + 1) : clean;
  }
  function parentOf(path) {
    var clean = str(path).replace(/[\\/]+$/, '');
    if (!clean) return '/';
    if (/^[A-Za-z]:$/.test(clean)) return clean + '\\';
    var idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    if (idx < 0) return clean;
    if (idx === 0) return '/';
    var parent = clean.slice(0, idx);
    if (/^[A-Za-z]:$/.test(parent)) return parent + '\\';
    return parent;
  }
  function joinRemote(dir, name) {
    var base = str(dir).replace(/[\\/]+$/, '');
    var sep = dir.indexOf('\\') >= 0 && dir.indexOf('/') < 0 ? '\\' : '/';
    return base + sep + name;
  }
  function fmtSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      try {
        var reader = new window.FileReader();
        reader.onload = function () {
          var result = str(reader.result);
          var comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = function () { reject(new Error('读取本地文件失败')); };
        reader.readAsDataURL(file);
      } catch (err) { reject(err); }
    });
  }
  function filesFromTransfer(transfer) {
    var files = [];
    if (!transfer) return files;
    try {
      if (transfer.files && transfer.files.length) {
        for (var i = 0; i < transfer.files.length; i += 1) files.push(transfer.files[i]);
      }
    } catch (err) {}
    if (!files.length && transfer.items) {
      try {
        for (var j = 0; j < transfer.items.length; j += 1) {
          var item = transfer.items[j];
          if (item && item.kind === 'file') {
            var f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      } catch (err2) {}
    }
    return files.filter(function (f) { return f && f.name; });
  }
  function entryOf(raw, dir) {
    var item = raw || {};
    var isDir = item.isDir != null ? !!item.isDir : !!item.is_dir;
    var name = str(item.name || baseName(item.path));
    return {
      name: name,
      path: str(item.path || joinRemote(dir, name)),
      isDir: isDir,
      size: Number(item.size) || 0,
      mtime: Number(item.mtime) || 0
    };
  }

  const snapshot = conn => ({
    path: conn.cwd, filter: conn.filter || '', scroll: conn.scroll || 0,
    cursor: conn.cursor || 0, selected: conn.view?.[conn.cursor || 0]?.path
  });
  function history(conn) {
    return conn.nav || (conn.nav={back:[],next:[]});
  }
  function remember(conn, from, direction) {
    const nav=history(conn);
    const stack=direction==='back'?nav.next:nav.back;
    if (direction) nav[direction].pop();
    else nav.next.length=0;
    stack.push(from);
    if (stack.length>80) stack.shift();
  }

  function project(conn, keep) {
    const query=(conn.filter || '').trim().toLowerCase();
    const list=query?conn.entries.filter(item=>item.name.toLowerCase().includes(query)):conn.entries;
    // Both transports already return folders first, ascending by name.
    const order=conn.sort || 'name';
    conn.view=order==='name'?list:list.slice().sort((a,b)=>{
      if (a.isDir!==b.isDir) return Number(b.isDir)-Number(a.isDir);
      if (order==='time' && a.mtime!==b.mtime) return b.mtime-a.mtime;
      if (order==='size' && a.size!==b.size) return b.size-a.size;
      byName??=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
      return (order==='reverse'?-1:1)*byName.compare(a.name,b.name);
    });
    conn.cursor=Math.min(conn.cursor || 0,Math.max(0,list.length-1));
    if (keep && conn.view[conn.cursor]?.path!==keep) {
      const index=conn.view.findIndex(item=>item.path===keep);
      if (index>=0) conn.cursor=index;
    }
    conn.folders=0;
    for (const item of list) if (item.isDir) conn.folders++;
  }

  SF.createRemoteFiles=function ({current,active,icon,visible}) {
    const panel=$('remote-panel'), tree=$('remote-tree'), cwd=$('remote-cwd'), filter=$('remote-filter');
    const count=$('remote-file-count'),sort=$('remote-sort'),trail=$('remote-trail');
    const address=$('remote-address'),edit=$('remote-path-edit'),error=$('remote-file-error');
    const api=SF.api;
    let owner, painted, start=-1, end=-1, frame=0, rowHeight=31, selected=-1;
    const isCurrent=conn=>active(conn)&&conn===current();
    function noteScroll() {
      if(owner && tree.clientHeight && tree.scrollTop>=0) {
        owner.scroll=tree.scrollTop;positioned=tree.scrollTop>0;
      }
    }
    function select(conn, index) {
      if (selected!==index) {
        $('remote-item-'+selected)?.setAttribute('aria-selected','false');
        $('remote-item-'+index)?.setAttribute('aria-selected','true');
        selected=index;
      }
      const view=windows.get(conn);
      if(view)view.selected=index;
      conn.cursor=index;
      if(index>=start && index<end)tree.setAttribute('aria-activedescendant','remote-item-'+index);
      else tree.removeAttribute('aria-activedescendant');
    }
    function row(item,index,total) {
      const type=item.isDir?'files':/\.(?:svh?|vh?|vhdl?)$/i.test(item.name)?'hdl':isText(item.name)?'editor':'code';
      date??=new Intl.DateTimeFormat(undefined,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
      const stamp=item.mtime>0 && item.mtime<8e12?date.format(item.mtime*1000):'';
      const description=[item.path,item.isDir?'目录':fmtSize(item.size),stamp].filter(Boolean).join('  ·  ');
      return '<div class="remote-row'+(item.isDir?' is-dir':'')+'" tabindex="-1" role="option" aria-selected="false"'+
        ' id="remote-item-'+index+'" data-index="'+index+'" aria-posinset="'+(index+1)+'" aria-setsize="'+total+'"'+
        ' data-path="'+esc(item.path)+'" data-name="'+esc(item.name)+'" data-dir="'+(item.isDir?'1':'0')+'">'+
        '<span class="remote-icon rm-'+type+'">'+icon(type)+'</span>'+
        '<span class="remote-name" dir="auto" title="'+esc(description)+'">'+esc(item.name)+'</span>'+
        '<span class="rm-mtime">'+esc(stamp)+'</span>'+
        '<span class="remote-size">'+(item.isDir?icon('arrow'):fmtSize(item.size))+'</span>'+
        '<button type="button" tabindex="-1" class="remote-dl rm-icon-btn" title="下载到本地 (Shift+Enter)" aria-label="下载 '+esc(item.name)+'">'+icon('down')+'</button>'+
        '</div>';
    }
    // Keep only three screenfuls of nodes, never a DOM copy of a directory.
    // Adjacent scroll ranges share their overlapping rows. Session switches
    // can reattach an intact window, without rebuilding its controls or SVGs.
    const windows=new Map();
    let viewportHeight=560, measured=false, positioned=false, alignFrame=0;
    function metrics(){
      const old=rowHeight;
      rowHeight=Math.max(31,Math.ceil((parseFloat(getComputedStyle(tree).fontSize)||13)*1.5)+11)+(SF.panelOptions?.step('remote')||0);
      if(!measured || old!==rowHeight){
        measured=true;
        tree.style.setProperty('--remote-row-height',rowHeight+'px');
      }
      if(owner && old!==rowHeight)owner.scroll=Math.round((owner.scroll||0)*rowHeight/old);
    }
    function alignTrail(){
      if(!window.requestAnimationFrame||alignFrame)return;
      alignFrame=requestAnimationFrame(()=>{
        alignFrame=0;
        if(!address.hidden){
          const left=trail.scrollWidth-trail.clientWidth;
          trail.classList.toggle('is-clipped',left>0);
          trail.scrollLeft=Math.max(0,left);
        }
      });
    }
    function mount(conn,rows,first,last) {
      let view=windows.get(conn);
      windows.delete(conn);
      const html=(a,b)=>rows.slice(a,b).map((item,i)=>row(item,i+a,rows.length)).join('');
      if(!view || view.rows!==rows || first>=view.end || last<=view.start){
        const root=document.createElement('div');
        root.innerHTML='<div aria-hidden="true"></div><div>'+html(first,last)+'</div><div aria-hidden="true"></div>';
        view={root,rows,selected:-1};
      }else{
        const content=view.root.children[1];
        for(let n=view.start;n<first;n++)content.firstElementChild.remove();
        for(let n=view.end;n>last;n--)content.lastElementChild.remove();
        if(first<view.start)content.insertAdjacentHTML('afterbegin',html(first,view.start));
        if(last>view.end)content.insertAdjacentHTML('beforeend',html(view.end,last));
        if(view.selected<first || view.selected>=last)view.selected=-1;
      }
      view.start=first;view.end=last;
      view.root.firstElementChild.style.height=first*rowHeight+'px';
      view.root.lastElementChild.style.height=(rows.length-last)*rowHeight+'px';
      windows.set(conn,view);
      if(windows.size>3)windows.delete(windows.keys().next().value);
      if(tree.firstElementChild!==view.root)tree.replaceChildren(view.root);
      selected=view.selected;
    }
    function draw(reset=false) {
      const conn=current();
      if (!conn || owner!==conn) return;
      if(!conn.view) project(conn);
      const rows=conn.view;
      if (!rows.length) {
        if (painted===rows && !reset) return;
        windows.delete(conn);
        painted=rows;start=end=selected=-1;
        tree.removeAttribute('aria-activedescendant');
        const empty=conn.loading?'正在读取目录…':conn.dirError?'无法读取目录':conn.filter?'没有匹配的文件':'此目录为空';
        tree.innerHTML='<div class="rm-blank">'+icon(conn.filter?'search':'files')+'<span>'+empty+'</span>'+
          (conn.filter?'<button type="button" class="rm-plain" data-reset>清除筛选</button>':'')+'</div>';
        return;
      }
      const large=rows.length>100;
      if(!measured)metrics();
      const scroll=reset?conn.scroll||0:tree.scrollTop;
      // A resize or a hidden tab can leave the last observed height stale.
      // Only consult layout when restoring a nonzero position.
      const measuredHeight=reset && scroll?tree.clientHeight:viewportHeight;
      const height=measuredHeight||viewportHeight;
      const limit=rows.length*rowHeight-(measuredHeight||rowHeight)+4;
      const offset=Math.max(0,Math.min(scroll,limit));
      const first=large?Math.max(0,Math.floor(offset/rowHeight)-8):0;
      const last=large?Math.min(rows.length,first+Math.ceil(height/rowHeight)+17):rows.length;
      if(reset || painted!==rows || first!==start || last!==end) {
        mount(conn,rows,first,last);
        start=first;end=last;painted=rows;
        if(reset&&(offset || positioned))tree.scrollTop=offset;
      }
      positioned=offset>0;
      select(conn,conn.cursor||0);
    }
    function scheduleRows() {
      if(frame || !owner || !window.requestAnimationFrame)return;
      frame=requestAnimationFrame(()=>{frame=0;draw();});
    }
    function renderRows(conn) {
      if(current()!==conn)return;
      if(!conn.view)project(conn);
      const total=conn.view.length;
      const summary=conn.filter?total+' / '+conn.entries.length+' 项':conn.folders+' 个文件夹 · '+(total-conn.folders)+' 个文件';
      count.textContent=conn.loading?'读取中…':summary;
      count.title=summary;
      count.dataset.short=conn.loading?'读取中…':conn.filter?total+'/'+conn.entries.length:total+' 项';
      if (painted!==conn.view || !total) draw(true);
    }

    function breadcrumbs(conn) {
      const parts=[];
      let dir=conn.cwd;
      while(dir){
        const parent=parentOf(dir);
        parts.unshift([dir,baseName(dir)||dir]);
        if(parent===dir)break;
        dir=parent;
      }
      trail.innerHTML=parts.map(([path,name],i)=>(
        '<button type="button" class="rm-crumb" data-to="'+esc(path)+'" title="'+esc(path)+'" '+
        (i===parts.length-1?'aria-current="location"':'')+'>'+esc(name)+'</button>'
      )).join(icon('arrow'));
      trail.title='编辑路径 (Ctrl+L)';
      alignTrail();
    }
    function showPath(conn, editing, focus=false) {
      conn.editingPath=editing;
      if(!editing) conn.draftPath=null;
      address.hidden=editing;
      edit.hidden=!editing;
      cwd.value=conn.draftPath??conn.cwd;
      if(editing && focus){cwd.focus();cwd.select();}
      else if(!editing)alignTrail();
    }
    function controls(conn) {
      if(conn!==current())return;
      const on=active(conn),nav=history(conn);
      $('remote-back').disabled=!on || !nav.back.length;
      $('remote-next').disabled=!on || !nav.next.length;
      $('remote-up').disabled=!on || parentOf(conn.cwd)===conn.cwd;
      $('remote-home-dir').disabled=!on || !conn.home || conn.home===conn.cwd;
      for (const id of ['remote-cwd','remote-go','remote-edit-path','remote-download']) $(id).disabled=!on;
      trail.inert=!on;
      tree.inert=!on;
      tree.setAttribute('aria-busy',String(!!conn.loading));
      error.hidden=!conn.dirError || !on;
      error.querySelector('span').textContent=conn.dirError||'';
      renderTransfer(conn);
    }
    function render(conn) {
      if(owner!==conn) {
        owner=conn;painted=null;
        tree.removeAttribute('aria-activedescendant');
        if(!conn) {
          tree.replaceChildren();trail.replaceChildren();cwd.value=filter.value='';
          return;
        }
        filter.value=conn.filter || '';
        sort.value=conn.sort || 'name';
        breadcrumbs(conn);
        showPath(conn,!!conn.editingPath);
      }
      if(!conn)return;
      controls(conn);
      renderRows(conn);
    }

    async function loadDir(path,conn=current(),direction='') {
      if(!active(conn))return;
      path=path||conn.home;
      const epoch=++conn.loadEpoch;
      const same=()=>active(conn)&&epoch===conn.loadEpoch;
      const before=conn.draftPath;
      const restore=direction?history(conn)[direction].at(-1):null;
      conn.loading=true;
      conn.dirError=null;
      conn.pendingPath=path;
      renderIfActive(conn);
      try {
        const list=conn.mode==='sftp'?await api.sshListDir(conn.sessionId,path):await api.remoteFsList(conn.sessionId,path);
        if(!same())return;
        const next=(Array.isArray(list)?list:[]).map(raw=>entryOf(raw,path));
        const changed=path!==conn.cwd;
        if(owner===conn)noteScroll();
        const from=snapshot(conn);
        if(changed && conn.loaded)remember(conn,from,direction);
        const view=changed?restore:(restore||from);
        conn.filter=view?.filter||'';
        conn.cursor=view?.cursor||0;
        conn.scroll=view?.scroll||0;
        windows.delete(conn);
        conn.entries=next;
        conn.cwd=path;
        conn.loaded=true;
        conn.listedAt=Date.now();
        project(conn,view?.selected);
        const finishEdit=conn.draftPath===before && (changed || !conn.editingPath || path===str(before).trim());
        if(finishEdit){conn.editingPath=false;conn.draftPath=null;}
        if(conn===current()){
          filter.value=conn.filter;
          if(changed || !trail.children.length)breadcrumbs(conn);
          if(finishEdit)showPath(conn,false);
        }
        conn.retry=null;
        return true;
      } catch(err) {
        if(!same())return;
        conn.retry={path,direction};
        conn.dirError='无法打开 '+path+' · '+message(err);
        if(conn===current() && !conn.editingPath)cwd.value=conn.cwd;
      } finally {
        if(same()){
          conn.loading=false;
          conn.pendingPath=null;
          renderIfActive(conn);
        }
      }
    }
    function renderIfActive(conn){if(conn===current())render(conn);}
    function refresh(conn=current()) { return loadDir(conn?.cwd,conn); }
    function move(direction){
      const conn=current();
      const target=conn && history(conn)[direction].at(-1);
      if(target)loadDir(target.path,conn,direction);
    }
    function editPath(){
      const conn=current();
      if(active(conn))showPath(conn,true,true);
    }
    function gotoPath(){
      const conn=current();
      if(!active(conn))return;
      if(!cwd.value.trim()){cwd.focus();return;}
      conn.draftPath=cwd.value;
      loadDir(cwd.value.trim());
    }
    function setFilter(){
      const conn=current();
      if(!conn)return;
      conn.filter=filter.value;
      conn.scroll=conn.cursor=0;
      project(conn);
      renderRows(conn);
    }
    function focusRow(index){
      const conn=current(),top=index*rowHeight;
      conn.cursor=index;
      if(top<tree.scrollTop)tree.scrollTop=top;
      else if(top+rowHeight+4>tree.scrollTop+tree.clientHeight)tree.scrollTop=top+rowHeight+4-tree.clientHeight;
      draw();
      $('remote-item-'+index)?.scrollIntoView?.({block:'nearest'});
      noteScroll();
    }
    function activate(item,download) {
      if(!item || !active(current()))return;
      if(download)downloadEntry(item);
      else if(item.isDir)loadDir(item.path);
      else openRemote(item);
    }
    function treeKey(event) {
      const conn=current(),rows=conn?.view;
      if(!active(conn)||!rows?.length||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return;
      const i=conn.cursor, page=Math.max(1,Math.floor(tree.clientHeight/rowHeight)-1);
      const moves={ArrowDown:i+1,ArrowUp:i-1,PageUp:i-page,PageDown:i+page,Home:0,End:rows.length-1};
      const k=event.key;
      if(k==='Enter'||(k==='ArrowRight' && rows[i]?.isDir))activate(rows[i],event.shiftKey);
      else if(Object.hasOwn(moves,k))focusRow(Math.max(0,Math.min(rows.length-1,moves[k])));
      else if(k==='Backspace'||k==='ArrowLeft')$('remote-up').click();
      else if(k==='/'){filter.focus();filter.select();}
      else return;
      event.preventDefault();event.stopPropagation();
    }
    function onTreeClick(event) {
      if (event.target.closest('[data-reset]')) {
        filter.value='';setFilter();filter.focus();return;
      }
      const el=event.target.closest('.remote-row'),conn=current();
      if(!el||!isCurrent(conn)||owner!==conn)return;
      const index=Number(el.dataset.index),item=conn.view[index];
      if(!item || item.path!==el.dataset.path)return;
      select(conn,index);
      tree.focus({preventScroll:true});
      activate(item,event.target.closest('.remote-dl'));
    }
    $('remote-back').onclick=()=>move('back');
    $('remote-next').onclick=()=>move('next');
    $('remote-up').onclick=()=>loadDir(parentOf(current()?.cwd));
    $('remote-home-dir').onclick=()=>loadDir(current()?.home);
    $('remote-edit-path').onclick=editPath;
    $('remote-go').onclick=gotoPath;
    $('remote-path-cancel').onclick=()=>{
      showPath(current(),false);$('remote-edit-path').focus();
    };
    $('remote-retry-dir').onclick=()=>{
      const conn=current(),retry=conn?.retry;
      if(retry)loadDir(retry.path,conn,retry.direction);
    };
    trail.onclick=event=>{
      const button=event.target.closest('[data-to]');
      if(!button || button.dataset.to===current()?.cwd)editPath();
      else loadDir(button.dataset.to);
    };
    cwd.oninput=()=>{if(current())current().draftPath=cwd.value;};
    cwd.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Enter')gotoPath();
      else if(event.key==='Escape')$('remote-path-cancel').click();
      else return;
      event.preventDefault();event.stopPropagation();
    };
    panel.addEventListener('keydown',event=>{
      if(event.isComposing||event.shiftKey||event.defaultPrevented)return;
      const library=event.target.closest('#remote-library');
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='f' && (library||visible())){
        const input=library?$('remote-search'):filter;
        event.preventDefault();event.stopPropagation();input.focus();input.select();return;
      }
      if(!visible() || !active(current()) || library)return;
      if(event.ctrlKey||event.metaKey) {
        if(event.key.toLowerCase()==='l')editPath();
        else return;
      } else if(event.altKey) {
        if(event.key==='ArrowLeft')move('back');
        else if(event.key==='ArrowRight')move('next');
        else if(event.key==='ArrowUp')$('remote-up').click();
        else return;
      } else if(event.key==='F5')refresh();
      else return;
      event.preventDefault();event.stopPropagation();
    },true);
    filter.oninput=setFilter;
    filter.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){filter.value='';setFilter();tree.focus();}
      else if(event.key==='ArrowDown' || event.key==='Enter'){
        tree.focus();
        if(event.key==='Enter')treeKey(event);
      }else return;
      event.preventDefault();event.stopPropagation();
    };
    sort.onchange=()=>{
      const conn=current();
      if(!conn)return;
      conn.sort=sort.value;
      conn.cursor=conn.scroll=0;
      project(conn);
      renderRows(conn);
    };
    tree.addEventListener('click',onTreeClick);
    tree.addEventListener('keydown',treeKey);
    tree.addEventListener('scroll',()=>{
      noteScroll();
      if(owner?.view?.length>100)scheduleRows();
    },{passive:true});
    document.addEventListener('sf:panel-options',event=>{
      if(event.detail?.id==='remote'){
        noteScroll();
        metrics();
        draw(true);
      }
    });
    if(window.ResizeObserver)new ResizeObserver(entries=>{
      const {width,height}=entries[0].contentRect;
      if(width>0&&height>0){
        viewportHeight=Math.round(height)+4;
        filter.placeholder=width<280?'筛选':'筛选当前目录';
        alignTrail();
        scheduleRows();
      }
    }).observe(tree);

    function renderTransfer(conn) {
      if(conn!==current())return;
      $('remote-upload').disabled=!active(conn)||!!conn.upload;
      const output=$('remote-transfer');
      output.textContent=conn.upload || conn.download || conn.reading || '';
      output.hidden=!output.textContent;
    }
    async function openRemote(entry) {
      const conn=current();
      if(!active(conn) || conn.opening===entry.path)return;
      if(/\.fsdb$/i.test(entry.name)&&SF.traceAdapter){
        SF.traceAdapter.convert(entry.path,SF.remote.sessionInfo(conn.sessionId));return;
      }
      if(/\.(vcd|fst)$/i.test(entry.name)&&conn.mode==='agent'&&SF.traceRemote){
        conn.opening=entry.path;conn.reading='正在打开远端波形…';renderTransfer(conn);
        try{await SF.traceRemote.open(conn,entry.path);}
        catch(e){if(isCurrent(conn))SF.toast('按需读取失败 · '+message(e)+'。可点下载后本地导入。');}
        finally{conn.opening=conn.reading='';renderTransfer(conn);}
        return;
      }
      if(/\.html?$/i.test(entry.name)){
        await SF.appActions.openRemoteDoc({sessionId:conn.sessionId,remotePath:entry.path,mode:conn.mode,
          label:conn.user+'@'+conn.host+':'+entry.path});
        return;
      }
      if(!isText(entry.name)) {
        SF.toast('该类型暂不支持在线编辑，请用右侧下载按钮在本地打开');
        return;
      }
      conn.opening=entry.path;
      conn.reading='正在读取 '+entry.name;
      renderTransfer(conn);
      try {
        // Use the authenticated SFTP channel for both modes. Keep the
        // original revision, BOM and line endings for conflict-safe saves.
        const doc=await api.sshReadFile(conn.sessionId,entry.path);
        if (!isCurrent(conn)) return;
        const bom=doc.content.startsWith('\uFEFF');
        const eol=doc.content.match(/\r\n|\r|\n/)?.[0]||'\n';
        const content=doc.content.slice(bom?1:0).replace(/\r\n?/g,'\n');
        await SF.appActions.openRemoteDoc({
          sessionId:conn.sessionId,remotePath:entry.path,mode:conn.mode,content,bom,eol,
          revision:doc.revision,mtime:doc.mtime,size:doc.size,label:conn.user+'@'+conn.host+':'+entry.path
        });
      } catch(err){
        if(isCurrent(conn))SF.toast('打开失败 · '+message(err));
      } finally {
        if(conn.opening===entry.path){conn.opening=conn.reading='';renderTransfer(conn);}
      }
    }
    async function downloadEntry(entry){
      const conn=current();
      if(!active(conn))return;
      if(conn.download)return SF.toast('此会话已有下载任务');
      conn.download='选择本地目录…';renderTransfer(conn);
      try{
        const dir=await api.pickFolder();
        if(!dir || !isCurrent(conn))return;
        conn.download='下载中 · '+(entry.name||entry.path);
        renderTransfer(conn);
        const file=await api.sshDownload(conn.sessionId,entry.path,dir);
        SF.toast('已下载到 '+file);
      }catch(err){SF.toast('下载失败 · '+message(err));}
      finally{conn.download='';renderTransfer(conn);}
    }
    async function upload(files, localPath) {
      const conn=current();
      if(!active(conn) || !files?.length)return;
      if(conn.upload)return SF.toast('此会话已有上传任务');
      const dir=conn.cwd || conn.home;
      let done=0;
      try {
        for(const file of files) {
          if(!file?.name)continue;
          if(!active(conn))throw Error('连接已关闭');
          const target=joinRemote(dir,file.name);
          conn.upload='上传 '+(done+1)+' / '+files.length+' · '+file.name;
          renderTransfer(conn);
          if(localPath)await api.sshUpload(conn.sessionId,localPath,target);
          else {
            const b64=await fileToBase64(file);
            if(!active(conn))throw Error('连接已关闭');
            await api.sshUploadBytes(conn.sessionId,file.name,b64,target);
          }
          done++;
        }
        SF.toast('已上传 '+done+' 个文件到 '+conn.name+' · '+dir);
      } catch(err){
        SF.toast('上传失败 · '+message(err));
      } finally {
        conn.upload='';renderTransfer(conn);
        // Never supersede a newer navigation or jump back to the upload path.
        if(done && active(conn) && conn.cwd===dir && !conn.loading) await refresh(conn);
      }
    }
    $('remote-upload').onclick=async()=>{
      const conn=current(),dir=conn?.cwd;
      if(!active(conn))return;
      try{
        const pick=await window.__TAURI__?.dialog?.open({multiple:false,directory:false,title:'选择上传文件'});
        const file=Array.isArray(pick)?pick[0]:pick;
        if(file && isCurrent(conn) && conn.cwd===dir)await upload([{name:baseName(file)}],file);
      }catch(err){SF.toast('无法选择文件 · '+message(err));}
    };
    $('remote-download').onclick=()=>{
      const conn=current();
      if(active(conn))downloadEntry({path:conn.cwd,name:baseName(conn.cwd)});
    };

    const hint=$('remote-drop-hint');
    const accepts=event=>visible()&&active(current())&&!event.target.closest('#remote-library');
    function leave() {
      panel.classList.remove('is-dragging');
      hint.classList.add('hidden');
    }
    for (const name of ['dragenter','dragover']) panel.addEventListener(name,event=>{
      if(!accepts(event) || !Array.from(event.dataTransfer?.types||[]).includes('Files'))return;
      event.preventDefault();event.stopPropagation();
      try{event.dataTransfer.dropEffect='copy';}catch{}
      panel.classList.add('is-dragging');
      hint.lastChild.textContent='上传至 '+current().name+' · '+current().cwd;
      hint.classList.remove('hidden');
    });
    panel.addEventListener('dragleave',event=>{if(!panel.contains(event.relatedTarget))leave();});
    for(const type of ['drop','paste'])panel.addEventListener(type,event=>{
      leave();
      if(!accepts(event) || (type==='paste' && event.target.closest('input,textarea,[contenteditable="true"]')))return;
      const files=filesFromTransfer(event.dataTransfer||event.clipboardData);
      if(!files.length)return;
      event.preventDefault();event.stopPropagation();
      upload(files);
    });
    return {render, loadDir, refresh, upload, leave, noteScroll, editPath, release:conn=>windows.delete(conn)};
  };
})(window.SF=window.SF||{});
