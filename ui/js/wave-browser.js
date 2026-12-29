/* One signal browser per wave surface. A record owns its visible rows;
 * selecting candidate names here never changes the analysis selection. */
(function(SF){
  'use strict';
  if(!SF.scope||!SF.waveRoster)return;
  const {el,btn,field,virtual,read,save}=SF.lab;
  const {Hierarchy,DEFAULT_COUNT,label}=SF.waveRoster;
  const scope=SF.scope,src=scope.source;
  const prefKey='wave.browser.v1';
  const prefs=read(prefKey,{})||{};
  const memory=new WeakMap(),trees=new WeakMap();
  let unique=0;
  const count=n=>n.toLocaleString('en-US');
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  function mount(area,{change,locate,comparison=false,restore,valid=()=>true}){
    const uid='wave-library-'+(++unique);
    const icon=name=>SF.glyph.icon(name);
    const browser=el('section','wave-library');
    browser.id=uid;browser.setAttribute('aria-label','波形信号库');
    const bar=el('div','wl-head'),tabs=el('div','wl-tabs');
    const searchBox=el('label','wl-search');
    const search=field('搜索模块或信号','',null,{type:'search',placeholder:'搜索模块或信号',spellcheck:false,autocomplete:'off'});
    const list=el('div','wl-list'),message=el('div','wl-message');
    const bottom=el('div','wl-foot'),action=btn('加入所选',null,()=>apply(selection()),'wl-apply');
    const reset=btn('恢复推荐信号','restore',()=>{if(valid()){clearChoice();restore();sync(board)}},'wl-reset');
    const pending=btn('待选',null,()=>tab(false)),active=btn('浏览中',null,()=>tab(true));
    const jumpTab=btn('查看浏览中',null,()=>tab(!state.shown),'wl-jump');
    const fold=btn('折叠所有模块','fold',foldAll);
    const close=btn('收起信号库','left',()=>setOpen(false));
    const grip=el('div','wl-grip'),backdrop=el('div','wl-curtain');
    const addLabel=el('span','','待选'),watchLabel=el('span','','浏览中');
    const badge=el('span','wl-quantity'),watchBadge=el('span','wl-quantity');
    pending.replaceChildren(addLabel,badge);active.replaceChildren(watchLabel,watchBadge);
    bar.append(icon('deskBranch'),el('strong','','信号库'),fold,close);
    tabs.append(pending,active);
    searchBox.append(icon('search'),search);
    list.tabIndex=0;list.setAttribute('role','tree');
    list.setAttribute('aria-multiselectable','true');
    list.setAttribute('aria-label','模块与信号');
    list.title='双击或按 Enter 加入，Ctrl / Shift 多选，按空格切换选择';
    grip.tabIndex=0;grip.setAttribute('role','separator');grip.setAttribute('aria-orientation','vertical');
    grip.title='调整信号库宽度，双击还原';grip.setAttribute('aria-label','信号库宽度');
    bottom.append(action,reset);message.setAttribute('role','status');
    browser.append(bar,tabs,searchBox,list,message,bottom);
    browser.hidden=grip.hidden=backdrop.hidden=true;
    area.prepend(backdrop,browser,grip);
    let board,version=-1,tree,state,projection,rows=[],cursor=-1,anchor=-1;
    let compact=false,overlay=false,disposed=false,forceOpen=null,width=0;
    let pendingWork=0,typing=0,organizing=null;
    function stopWork(){clearTimeout(pendingWork);organizing?.invalidate();organizing=null;}
    const picked=new Set(),virtualList=virtual(list,row,28);
    function visible(){return !browser.hidden}
    function clearChoice(){
      picked.clear();anchor=cursor=-1;
      list.removeAttribute('aria-activedescendant');
    }
    function refreshButtons(){
      badge.textContent=count(board.length-board.size);watchBadge.textContent=count(board.size);
      pending.setAttribute('aria-pressed',String(!state.shown));
      active.setAttribute('aria-pressed',String(state.shown));
      browser.classList.toggle('wl-showing',state.shown);
      const n=picked.size||projection?.all.length||0;
      const verb=state.shown?'移出':'加入';
      const which=picked.size?'所选':state.query.trim()?'匹配':'全部';
      const suggest=!state.shown&&!picked.size&&!state.query.trim()&&n>32;
      action.textContent=suggest?'双击或拖入波形':verb+which+(n?' · '+count(n):'');
      action.setAttribute('aria-label',suggest?'双击或拖入波形':verb+which);
      action.title=(state.shown?'从浏览列表移出，保留原始记录':'加入当前波形')+' · '+count(n)+' 路';
      if(suggest)action.title='按住 Ctrl 或 Shift 多选，Ctrl+A 全选匹配项';
      action.classList.toggle('wl-suggestion',suggest);
      action.disabled=!n||suggest;fold.disabled=!projection?.all.length;
      list.setAttribute('aria-label',state.shown?'浏览中的信号':'待选信号');
    }
    function collapsed(){return state.query.trim()?state.searchClosed:state.closed}
    function updateRows(resetScroll=false){
      const closed=collapsed();
      rows=projection.rows(closed);
      const allClosed=rows.length>0&&rows.every(r=>typeof r!=='number'&&closed.has(r.key));
      fold.title=allClosed?'展开所有模块':'折叠所有模块';
      fold.setAttribute('aria-label',fold.title);
      fold.replaceChildren(icon(allClosed?'expand':'fold'));
      message.hidden=!!rows.length;
      if(!rows.length){
        if(projection.other){
          const note=state.query.trim()?count(projection.other)+' 路匹配信号'+(state.shown?'仍在待选列表':'已在浏览中'):
            state.shown?'尚未加入信号':'全部信号已加入';
          jumpTab.textContent=state.shown?'查看待选信号':'查看浏览列表';
          jumpTab.setAttribute('aria-label',jumpTab.textContent);jumpTab.title=jumpTab.textContent;
          message.replaceChildren(el('span','',note),jumpTab);
        }else message.textContent='没有匹配的模块或信号';
      }
      list.hidden=!rows.length;
      refreshButtons();
      virtualList.set(rows.length,resetScroll);
      if(cursor>=rows.length)cursor=rows.length-1;
      virtualList.select(cursor,false);
    }
    function refresh(resetScroll=false){
      clearTimeout(typing);typing=0;
      list.removeAttribute('aria-busy');
      if(!board||!tree||tree.ready!==board.length||!visible())return;
      projection=tree.project(board,state.shown,state.query);
      updateRows(resetScroll);
    }
    function foldAll(){
      if(!projection)return;
      const closed=collapsed();
      if(rows.every(r=>typeof r!=='number'&&closed.has(r.key)))closed.clear();
      else for(const node of tree.nodes)closed.add(node.key);
      clearChoice();updateRows(true);
    }
    function expand(node,open){
      const closed=collapsed();
      if(open??closed.has(node.key))closed.delete(node.key);else closed.add(node.key);
      updateRows();
    }
    function selection(){
      return picked.size?[...picked]:projection?.all||[];
    }
    function apply(indices){
      if(!valid()||typing||!indices.length||!projection)return;
      const names=indices.map(i=>board.signals[i].name);
      const operation=state.shown?'remove':'add';
      const pos=cursor;
      clearChoice();
      change(names,operation);sync(board);
      if(list.tabIndex===0&&list.ownerDocument.activeElement===list&&rows.length)focusRow(clamp(pos,0,rows.length-1));
    }
    function tab(shown){
      if(!board||state.shown===shown)return;
      state.shown=shown;clearChoice();refresh(true);
    }
    function row(index){
      const data=rows[index],group=typeof data!=='number';
      const module=group?data:tree.parent[data];
      const depth=module.depth+(group?0:1);
      const item=el('div','wl-row '+(group?'wl-module':'wl-signal'));
      item.id=uid+'-'+index;
      item.style.setProperty('--level',String(Math.min(depth,6)));
      item.setAttribute('role','treeitem');item.setAttribute('aria-level',String(depth+1));
      const verb=state.shown?'移出':'加入';
      const command=btn(verb+(group?'整组':'信号'),state.shown?'minus':'plus',event=>{
        event.stopPropagation();
        if(event.detail>1)return;
        apply(group?projection.under(data):[data]);
      },'wl-row-action');
      command.tabIndex=-1;
      if(group){
        const open=!collapsed().has(module.key);
        const size=count(projection.counts[module.index]);
        const name=module.path||module.name;
        item.setAttribute('aria-expanded',String(open));
        item.dataset.module=name;item.title=name+' · '+size+' 路';
        item.append(icon(open?'downSmall':'forward'),icon('hdl'),el('span','wl-symbol',module.name),el('small','',size));
        command.title=verb+(state.query.trim()?'该模块的匹配项':'整个模块')+' · '+size+' 路';
      }else{
        const sig=board.signals[data];
        item.title=sig.name+' · '+sig.bits+' 位';
        item.dataset.signal=sig.name;
        item.classList.toggle('wl-bus',sig.bits>1);
        item.setAttribute('aria-selected',String(picked.has(data)));
        item.draggable=!state.shown;
        const glyph=icon(sig.bits>1?'registers':'deskWave');
        item.append(glyph,el('span','wl-symbol',label(sig)),el('small','',sig.bits+' b'));
        command.title=verb+' '+sig.name;
      }
      command.setAttribute('aria-label',command.title);
      item.append(command);return item;
    }
    function focusRow(n){
      cursor=n;
      virtualList.select(n);
      list.setAttribute('aria-activedescendant',uid+'-'+n);
    }
    function choose(n,e){
      if(n<0||n>=rows.length)return;
      focusRow(n);
      const item=rows[n];
      if(typeof item!=='number'){expand(item);return}
      const toggle=e.ctrlKey||e.metaKey;
      if(!toggle)picked.clear();
      if(e.shiftKey&&anchor>=0){
        for(let i=Math.min(anchor,n);i<=Math.max(anchor,n);i++)if(typeof rows[i]==='number')picked.add(rows[i]);
      }else{
        if(toggle&&picked.has(item))picked.delete(item);else picked.add(item);
        anchor=n;
      }
      for(const node of list.querySelectorAll('.wl-signal'))node.setAttribute('aria-selected',String(picked.has(rows[Number(node.dataset.row)])));
      refreshButtons();
    }
    const rowAt=e=>Number(e.target.closest('.wl-row')?.dataset.row);
    list.dataset.ownContextMenu='';
    list.addEventListener('contextmenu',e=>{
      const id=rows[rowAt(e)];
      if(typeof id!=='number'||!valid())return;
      const ids=picked.has(id)?[...picked]:[id];
      const names=ids.map(i=>board.signals[i].name);
      SF.waveDeck.nameMenu(e,names,list,[{id:'lane.toggle-browse',label:state.shown?'移出浏览列表':'加入浏览列表',
        glyph:state.shown?'minus':'scopeAdd',action:()=>{if(valid())apply(ids)}}]);
    });
    list.addEventListener('click',e=>{
      const n=rowAt(e);if(!Number.isInteger(n)||e.detail>1)return;
      list.focus({preventScroll:true});choose(n,e);
    });
    function enter(n){
      const item=rows[n];
      if(item==null)return;
      if(typeof item!=='number'){expand(item);return}
      if(state.shown){
        locate(board.signals[item].name);
        if(compact)setOpen(false);
      }
      else apply(picked.has(item)?[...picked]:[item]);
    }
    list.ondblclick=e=>{
      const n=rowAt(e);
      if(!e.target.closest('button')&&typeof rows[n]==='number')enter(n);
    };
    list.onkeydown=e=>{
      if(!rows.length||e.isComposing||typing)return;
      const item=rows[cursor];
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        const next=clamp(cursor+(e.key==='ArrowDown'?1:-1),0,rows.length-1);
        if(e.shiftKey&&typeof rows[next]==='number')choose(next,e);else focusRow(next);
      }else if(e.key==='Home'||e.key==='End')focusRow(e.key==='Home'?0:rows.length-1);
      else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        if(item!=null&&typeof item!=='number')expand(item,e.key==='ArrowRight');
      }else if(e.key==='Enter'){
        if(picked.size>1)apply([...picked]);else enter(cursor);
      }else if(e.key===' ')choose(cursor,{ctrlKey:true});
      else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){
        for(const i of projection.all)picked.add(i);
        virtualList.refresh();refreshButtons();
      }else if(e.key==='Delete'&&state.shown)apply(picked.size?[...picked]:typeof item==='number'?[item]:[]);
      else return;
      e.preventDefault();e.stopPropagation();
    };
    search.oninput=()=>{
      clearTimeout(typing);state.query=search.value;state.searchClosed.clear();clearChoice();
      if(board.length>5000){
        list.setAttribute('aria-busy','true');typing=setTimeout(()=>refresh(true),70);action.disabled=fold.disabled=true;
      }
      else refresh(true);
    };
    search.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Escape'&&search.value){
        e.stopPropagation();e.preventDefault();search.value='';search.oninput();
      }else if(e.key==='Enter'||e.key==='ArrowDown'){
        e.preventDefault();e.stopPropagation();refresh(true);
        const n=rows.findIndex(r=>typeof r==='number');
        if(n<0)return;
        if(e.key==='Enter'&&projection.all.length===1)enter(n);
        else{list.focus();focusRow(n)}
      }
    };
    browser.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return;
      e.stopPropagation();e.preventDefault();
      if(picked.size){clearChoice();virtualList.select(-1,false);virtualList.refresh();refreshButtons()}
      else setOpen(false);
    });
    // Only accept a drag originating in this exact library and recording.
    let drag=null;
    list.ondragstart=e=>{
      const id=rows[rowAt(e)];if(state.shown||typeof id!=='number'||!e.dataTransfer)return;
      drag={board,indices:picked.has(id)?[...picked]:[id]};
      e.dataTransfer.setData('application/x-digwriter-candidate',uid);
      e.dataTransfer.effectAllowed='copy';
    };
    const stage=area.querySelector('.wave-stage');
    function endDrag(){stage.classList.remove('wl-drop');drag=null}
    list.ondragend=endDrag;
    stage.ondragover=e=>{
      if(!drag||drag.board!==board)return;
      e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';stage.classList.add('wl-drop');
    };
    stage.ondragleave=e=>{if(!stage.contains(e.relatedTarget))stage.classList.remove('wl-drop')};
    stage.ondrop=e=>{
      if(!drag||drag.board!==board)return;
      e.preventDefault();e.stopPropagation();const ids=drag.indices;endDrag();apply(ids);
    };

    function build(){
      stopWork();
      if(!visible()||!board||disposed)return;
      tree=trees.get(board);
      if(!tree){tree=new Hierarchy(board.signals);trees.set(board,tree)}
      function next(){
        if(disposed||!visible())return;
        const start=performance.now();
        while(!tree.grow(1024)){
          if(performance.now()-start>5){
            message.hidden=false;message.textContent='正在整理模块 · '+Math.floor(100*tree.ready/board.length)+'%';
            organizing??=SF.jobs?.start({title:'信号库',stage:'整理模块',total:board.length,unit:'路',foreground:false});
            organizing?.update({processed:tree.ready});
            pendingWork=setTimeout(next,0);return;
          }
        }
        if(!state.closed){
          state.closed=new Set();
          if(tree.nodes.length>10){
            // Open the path to the first signal; don't expand thousands of
            // repeated module instances or create DOM for offscreen rows.
            for(const n of tree.nodes)if(n.depth>0||tree.roots.length>10)state.closed.add(n.key);
            for(let n=tree.parent[0];n;n=n.parent)state.closed.delete(n.key);
          }
        }
        refresh(false);
        organizing?.done();organizing=null;
        list.scrollTop=state.scroll;
      }
      next();
    }
    function size(value,commit=false){
      const max=Math.max(174,Math.min(440,Math.round(width*.45)));
      const next=clamp(Math.round(value||width*.23),Math.min(208,max),max);
      area.style.setProperty('--wl-width',next+'px');
      grip.setAttribute('aria-valuemin',String(Math.min(208,max)));
      grip.setAttribute('aria-valuemax',String(max));grip.setAttribute('aria-valuenow',String(next));
      if(commit){prefs.width=value?next:0;save(prefKey,prefs)}
    }
    function layout(){
      if(disposed)return;
      const narrow=width<710;
      if(narrow!==compact){overlay=false;compact=narrow}
      const open=!!board?.length&&(compact?overlay:forceOpen??(comparison?false:prefs.open??board.length>DEFAULT_COUNT));
      area.classList.toggle('wl-overlay',compact&&open);
      area.classList.toggle('wl-open',open);
      if(open)size(prefs.width);
      backdrop.hidden=!open||!compact;grip.hidden=!open||compact;
      if(visible()!==open){
        if(!open&&state)state.scroll=list.scrollTop;
        browser.hidden=!open;
        if(open)build();
        else{stopWork();clearTimeout(typing);endDrag()}
      }
      if(!comparison)SF.workbench.refresh();
    }
    function setOpen(show,focus=false){
      if(!board?.length)return;
      if(compact)overlay=show;
      else{
        forceOpen=show;
        if(!comparison){prefs.open=show;save(prefKey,prefs)}
      }
      layout();
      if(focus&&show){search.focus();search.select()}
      else if(!show)stage.querySelector('.hdl-wave,.pair-canvas')?.focus({preventScroll:true});
    }
    backdrop.onclick=()=>setOpen(false);
    function sync(next){
      if(disposed||!next||next===board&&version===next.version)return;
      const fresh=board!==next;
      if(fresh){
        if(state&&visible())state.scroll=list.scrollTop;
        stopWork();clearTimeout(typing);typing=0;endDrag();
        clearChoice();projection=null;rows=[];tree=null;
        virtualList.set(0,true);
        state=memory.get(next.opts);
        if(!state){
          state={query:'',shown:false,scroll:0,closed:null,searchClosed:new Set()};
          memory.set(next.opts,state);
        }
        search.value=state.query;overlay=false;
      }
      board=next;version=next.version;
      area.dataset.displayed=String(board.size);
      area.dataset.total=String(board.length);
      if(fresh){
        refreshButtons();
        const wasVisible=visible();
        layout();
        if(visible()&&wasVisible)build();
      }else{
        clearChoice();
        if(visible())refresh();else refreshButtons();
      }
    }
    let resizeFrame=0;
    grip.onpointerdown=e=>{
      if(e.button!==0)return;
      e.preventDefault();grip.setPointerCapture(e.pointerId);
      const left=area.getBoundingClientRect().left;
      let last=browser.offsetWidth;
      grip.onpointermove=event=>{
        last=event.clientX-left;
        if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;size(last)});
      };
      grip.onlostpointercapture=()=>{
        cancelAnimationFrame(resizeFrame);resizeFrame=0;
        grip.onpointermove=grip.onlostpointercapture=null;
        size(last,true);
      };
    };
    grip.ondblclick=()=>size(0,true);
    grip.onkeydown=e=>{
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault();size(browser.offsetWidth+(e.key==='ArrowLeft'?-12:12),true);
      }else if(e.key==='Home'){e.preventDefault();size(0,true)}
    };
    width=area.clientWidth;compact=width<710;
    const observer=window.ResizeObserver&&new ResizeObserver(([entry])=>{
      const w=Math.round(entry.contentRect.width);
      if(!w||w===width)return;
      width=w;layout();
    });
    observer?.observe(area);
    return {
      sync,visible,open:()=>setOpen(true,true),toggle:()=>setOpen(!visible(),true),
      dispose(){
        disposed=true;
        if(state&&visible())state.scroll=list.scrollTop;
        stopWork();clearTimeout(typing);cancelAnimationFrame(resizeFrame);
        observer?.disconnect();virtualList.dispose();endDrag();
      }
    };
  }

  const area=document.getElementById('wave-area');
  if(!area)return;
  const main=mount(area,{
    change:(names,op)=>src.changeLanes(names,op),
    locate:name=>{src.showLanes([name]);scope.pick(name,'single',false)},
    restore:()=>src.resetLanes()
  });
  function sync(list){main.sync(list)}
  SF.waveBrowser={sync,mount,open:main.open,toggle:main.toggle,visible:main.visible};
  scope.when('bind',()=>sync(src.roster()));
  if(scope.info().signals.length)sync(src.roster());
})(window.SF);
