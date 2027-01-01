(function (SF) {
  'use strict';
  const { Network, types, kinds, title } = SF.graphIndex;
  const choice = 'sf-graph-viewport';
  SF.graphExplorer = function (host, hooks) {
    const panel = host.closest('#kb-panel');
    if (!panel || !window.ResizeObserver) return null;
    const bar = document.createElement('div');
    bar.className='ge-bar';
    bar.innerHTML='<div class="ge-tabs" role="group" aria-label="图谱视图">'+
      '<button type="button" data-mode="lens">概览</button><button type="button" data-mode="full">画布</button></div>'+
      '<span class="ge-count"></span><button type="button" class="ge-reload" title="重新读取正文节点与连接" aria-label="刷新">↻</button><button class="ge-expand" type="button" title="最大化或还原面板">⛶</button>';
    const header=panel.querySelector('.panel-head');
    const actions=header?.querySelector('.panel-actions');
    if (actions) {
      bar.insertBefore(actions,bar.querySelector('.ge-expand'));
      header.hidden=true;
    }
    const code=document.createElement('button');
    code.type='button';code.className='ge-code';code.textContent='代码关系';
    code.title='打开 Graphify 代码关系，追踪依赖路径';
    code.onclick=()=>SF.engineering.open('links',bar.ownerDocument);
    bar.querySelector('.ge-tabs').append(code);
    panel.insertBefore(bar,panel.querySelector('.kb-tools') || host);
    const root=document.createElement('div');
    root.className='ge-main';
    root.innerHTML=[
      '<div class="ge-controls">',
      '<label><span aria-hidden="true">⌕</span><input type="search" spellcheck="false" placeholder="搜索节点或路径" aria-label="搜索图谱节点"></label>',
      '<select class="ge-type" aria-label="按节点类型筛选"></select>',
      '<select class="ge-kind" aria-label="按关系类型筛选"></select>',
      '<button class="ge-toggle" title="显示或隐藏节点列表" type="button">列表</button></div>',
      '<div class="ge-body">',
      '<div class="ge-viewport">',
      '<div class="ge-trail"><button type="button" class="ge-home">全部</button><span></span><button type="button" class="ge-back">上一级</button></div>',
      '<canvas class="ge-canvas" aria-label="关系图，可滚轮缩放、拖动平移或通过列表选择节点" tabindex="0"></canvas>',
      '<div class="ge-no-data" hidden>没有匹配的节点</div>',
      '<div class="ge-tools"><button type="button" class="ge-less" aria-label="缩小">−</button>',
      '<button type="button" class="ge-fit" title="缩放适配">100%</button><button type="button" class="ge-more" aria-label="放大">+</button></div>',
      '<div class="ge-key"></div></div>',
      '<div class="ge-inspector">',
      '<div class="ge-info"><span class="ge-category"></span><strong></strong><div class="ge-detail"></div></div>',
      '<div class="ge-actions"><button type="button" class="ge-open">定位</button><button type="button" class="ge-link">建立连接</button>'+
        '<button type="button" class="ge-pin">设为起点</button></div>',
      '<div class="ge-filters"><select aria-label="查看邻居" class="ge-hops"><option value="">全图</option><option value="1">一跳邻居</option><option value="2">两跳邻居</option></select>',
      '<select aria-label="关系方向" class="ge-direction"><option value="">双向</option><option value="in">入向</option><option value="out">出向</option></select></div>',
      '<div class="ge-path" hidden><button type="button" title="退出追踪">×</button><span></span></div>',
      '<div class="ge-subtitle"><span></span><button type="button" class="ge-reset">清除选择</button></div>',
      '<div class="ge-list" role="list" aria-label="图谱节点"></div>',
      '<div class="ge-pages"><button type="button">上一页</button><span></span><button type="button">下一页</button></div>',
      '</div></div>'
    ].join('');
    panel.insertBefore(root,host);
    const $ = s => root.querySelector(s);
    const barInfo=bar.querySelector('.ge-count');
    const field=$('input'), list=$('.ge-list'), pager=$('.ge-pages');
    const type=$('.ge-type'), kind=$('.ge-kind'), hops=$('.ge-hops'), dir=$('.ge-direction');
    const canvas=$('.ge-canvas'), fit=$('.ge-fit');
    SF.orb?.reserve?.($('.ge-tools'));
    const insert=(s,values,label)=>{
      s.add(new Option(label,''));
      for (const [id,text] of Object.entries(values)) s.add(new Option(text,id));
    };
    insert(type,types,'全部类型'); insert(kind,kinds,'全部关系');
    let network, projection, route, data, results=[], chosen='', origin='', pathKey='';
    let active=true, location=[], page=0, searchFrame=0;
    const pageSize=48;
    try { active=localStorage.getItem(choice)!=='full'; } catch {}
    function previewCell(cell,spot) {
      if(!cell){hooks.hover(null,true);return;}
      const view=projection;
      spot.valid=()=>active && view===projection;
      if(cell.rows.length>1)spot.group={title:cell.title,rows:cell.rows,expand:()=>select(cell)};
      hooks.hover(cell.rows.length>1?{id:cell.id}:cell.node,true,spot);
    }
    const lens = SF.graphLens(canvas, { visible:hooks.visible,select,hover:previewCell,open:hooks.open,zoom:text=>{ if (fit.textContent!==text) fit.textContent=text; } });
    function compact() { return root.clientWidth < 722; }
    function listOpen(open) {
      root.classList.toggle('ge-show',open);
      root.classList.toggle('ge-hide',!open);
      $('.ge-toggle').setAttribute('aria-pressed',String(open));
    }
    function changeMode(enabled, initial) {
      active=enabled;
      panel.classList.toggle('ge-active',active);
      for (const btn of bar.querySelectorAll('[data-mode]')) btn.setAttribute('aria-pressed',String((btn.dataset.mode==='lens')===active));
      if (!initial) {
        try { localStorage.setItem(choice,active?'lens':'full'); } catch {}
        hooks.switch(active);
        if (active) { lens.resize(); lens.request(); }
      }
    }
    function attach(nodes,edges,key,index) {
      const keep=pathKey===key && network;
      if (!keep) reset();
      pathKey=key;
      barInfo.textContent=nodes.length.toLocaleString()+' 节点 · '+edges.length.toLocaleString()+' 关系';
      if (!active) {
        if(network) {lens.clear();list.replaceChildren();}
        network=projection=route=data=null;results=[];return;
      }
      network=index||new Network(nodes,edges);
      if (!network.byId.has(chosen)) chosen='';
      if (!network.byId.has(origin)) origin='';
      if (location.length && !location.at(-1).ids.some(id=>network.byId.has(id))) location=[];
      project(!!keep);
    }
    function reset() {
      location=[];chosen=origin=field.value=hops.value=kind.value=type.value=dir.value='';
      results=[];
      page=0;
    }
    function project(keep) {
      if (!network) return;
      const distances=chosen && hops.value && !origin ? network.around(chosen,+hops.value,kind.value,dir.value):null;
      route=origin && chosen && origin!==chosen ? network.trace(origin,chosen,kind.value,dir.value) : null;
      const members=location.at(-1)?.ids;
      projection=network.project({ members,distances,kind:kind.value,path:route,type:route?'':type.value });
      lens.scene(projection,keep);
      $('.ge-no-data').hidden=!!projection.cells.length;
      const trail=$('.ge-trail');
      trail.hidden=!location.length && !distances && !route;
      trail.querySelector('span').textContent=route ? '最短路径 · '+route.arcs.length+' 跳' : distances ?
        hops.options[hops.selectedIndex].text+' · '+distances.size+' 节点' : location.map(i=>i.name).join('   ›   ');
      $('.ge-back').hidden=!location.length;
      const keys=new Set(projection.links.map(l=>l.kind));
      const legend=$('.ge-key');
      legend.replaceChildren();
      for (const [key,label] of Object.entries(kinds)) if (keys.has(key)) {
        const item=document.createElement('span');
        item.dataset.kind=key; item.textContent=label; legend.appendChild(item);
      }
      barInfo.textContent=projection.size.toLocaleString()+' 节点 · '+projection.count.toLocaleString()+' 关系';
      update();
    }
    function choose(id, center, fromList) {
      if (!network) return;
      if (id && !network.byId.has(id)) return;
      chosen=id;
      if (!chosen || fromList) field.value='';
      if (!chosen) { origin=hops.value=''; hooks.hover(null); }
      if (id && !projection.owner.has(id)) { location=[]; if(type.value!==network.byId.get(id).type) type.value=''; }
      if (id && fromList && !origin && projection.owner.get(id)?.rows.length>1 && !hops.value) hops.value='1';
      if (!chosen || origin || hops.value || !projection.owner.has(id) || route) project();
      else update();
      if (id && center && !route && !hops.value) lens.focus(projection.owner.get(id));
      if (id && fromList && compact()) listOpen(false);
      else if (id && !fromList && compact()) listOpen(true);
      if (id) hooks.hover(null);
    }
    function select(cell) {
      if (cell?.rows.length>1) {
        location.push({ ids:cell.rows.map(n=>n.id), name:cell.title });
        chosen=origin=hops.value=field.value='';
        project();
      } else choose(cell?.id||'',false,false);
    }
    function selected() { return network?.byId.get(chosen); }
    function update() {
      if (!network || !projection) return;
      const n=selected(), pinned=network.byId.get(origin);
      const neighbors=network.adjacent(chosen,kind.value,dir.value);
      $('.ge-category').textContent=n? (types[n.type]||'节点')+'  /  '+neighbors.length+' 条关系':'知识图谱';
      $('.ge-info strong').textContent=n?title(n):'探索文档关系';
      const detail=$('.ge-detail');
      detail.textContent=n ? n.path || n.url || n.note || n.docLabel || (n.parentId && network.byId.has(n.parentId) ?
        '上级 · '+title(network.byId.get(n.parentId)):'') :
        '选择节点查看关联。点击节点组逐级展开，双击单个节点定位原文。';
      detail.title=detail.textContent;
      $('.ge-actions').hidden=!n;
      $('.ge-filters').hidden=!n;
      $('.ge-open').disabled=!!n?.root;
      $('.ge-pin').textContent=pinned?'取消追踪':'设为起点';
      $('.ge-path').hidden=!pinned;
      $('.ge-reset').hidden=!n && !field.value && !kind.value && !type.value && !location.length;
      hops.disabled=!!pinned;
      if (pinned) $('.ge-path span').textContent=title(pinned)+(origin===chosen?' · 请选择目标节点':route?
        ' → '+title(n)+' · '+route.arcs.length+' 跳':' · 当前方向和筛选下无路径');
      const query=field.value.trim();
      const search=!!query || (!!pinned && !route);
      let caption;
      if (search) {
        results=network.search(query,type.value,kind.value);
        data=results;
        caption=query?'搜索结果':'选择终点';
      } else if (route) {
        data=route.ids.map(id=>network.byId.get(id));
        caption='最短路径';
      } else if (n) {
        data=neighbors;
        caption='关联节点';
      } else {
        data=Array.from(projection.owner.keys(),id=>network.byId.get(id));
        if (kind.value) data=data.filter(n=>network.adjacent(n.id,kind.value).length);
        caption=location.length?'组内节点':'全部节点';
      }
      $('.ge-subtitle span').textContent=caption+' · '+data.length;
      lens.mark(chosen,query ? results : null);
      page=0;
      rows();
    }
    function hoverRow(event){
      const row=event.target.closest?.('.ge-row[data-id]');
      if(!row || (event.relatedTarget?.nodeType&&row.contains(event.relatedTarget)))return;
      if(event.relatedTarget?.closest?.('#hover-card') && (event.type==='mouseout'||event.type==='focusout'))return;
      if(event.type==='mouseout'||event.type==='focusout'){hooks.hover(null,true);return;}
      if(event.type==='focusin'&&!row.matches(':focus-visible'))return;
      const node=network?.byId.get(row.dataset.id);
      if(!node || event.buttons)return;
      const view=projection;
      hooks.hover(node,true,{source:row,rect:row,valid:()=>active&&view===projection});
    }
    for(const event of ['mouseover','mouseout','focusin','focusout'])list.addEventListener(event,hoverRow);
    function rows() {
      if (!data) return;
      list.replaceChildren();
      const slice=data.slice(page*pageSize,(page+1)*pageSize);
      for (const [i,item] of slice.entries()) {
        const n=item.arc?network.byId.get(item.id):item;
        const btn=document.createElement('button');
        btn.type='button'; btn.dataset.id=n.id;
        btn.setAttribute('aria-label',title(n));
        btn.className='ge-row';
        if(n.id===chosen) btn.setAttribute('aria-current','true');
        const tag=document.createElement('span');
        tag.textContent=item.arc ? (item.dir==='out'?'→ ':'← ')+kinds[item.arc.kind] : types[n.type]||types.misc;
        tag.dataset.kind=item.arc?.kind || (n.type==='heading'?'tree':'cross');
        if(route && !field.value.trim()) {
          const step=page*pageSize+i;
          const edge=route.arcs[step-1];
          tag.textContent=step===0?'起点':step===route.ids.length-1?'终点':String(step)+' 跳';
          if(edge){
            tag.dataset.kind=edge.kind;
            tag.textContent+=(edge.to===n.id?' → ':' ← ')+kinds[edge.kind];
          }
        }
        const name=document.createElement('span');name.textContent=title(n);
        btn.append(tag,name);
        list.append(btn);
      }
      list.scrollTop=0;
      pager.hidden=data.length<=pageSize;
      pager.querySelector('span').textContent=(page+1)+' / '+Math.ceil(data.length/pageSize);
      pager.firstChild.disabled=page===0;
      pager.lastChild.disabled=(page+1)*pageSize>=data.length;
    }
    list.addEventListener('click',e=>{
      const btn=e.target.closest('[data-id]');
      if (btn) choose(btn.dataset.id,true,true);
    });
    pager.firstChild.onclick=()=>{page--;rows();};
    pager.lastChild.onclick=()=>{page++;rows();};
    $('input').addEventListener('input',()=>{
      if (compact() || root.classList.contains('ge-hide')) listOpen(true);
      if (!searchFrame) searchFrame=requestAnimationFrame(()=>{searchFrame=0;update();});
    });
    root.addEventListener('keydown',e=>{
      if (e.isComposing) return;
      if (e.key==='Escape') {
        if (field.value) {field.value='';update();}
        else if (compact() && root.classList.contains('ge-show')) listOpen(false);
        else choose('',false,false);
      } else if (e.key==='/' && e.target!==field) field.focus();
      else if (e.target===field && e.key==='Enter') {update();list.firstChild?.click();}
      else if (e.key==='ArrowDown' && e.target===field) list.firstChild?.focus();
      else if (list.contains(e.target) && e.key==='ArrowDown') e.target.nextElementSibling?.focus();
      else if (list.contains(e.target) && e.key==='ArrowUp') (e.target.previousElementSibling||field).focus();
      else return;
      e.stopPropagation();e.preventDefault();
    });
    for (const input of [kind,hops,dir]) input.onchange=()=>project();
    type.onchange=()=>{chosen=origin=hops.value='';location=[];project();};
    $('.ge-toggle').onclick=()=>listOpen(!$('.ge-inspector').offsetWidth);
    $('.ge-open').onclick=()=>{if(selected()) hooks.open(selected());};
    $('.ge-link').onclick=()=>{if(selected()) hooks.link(selected());};
    $('.ge-path button').onclick=()=>{origin='';project();};
    $('.ge-pin').onclick=()=>{origin=origin?'':chosen;field.value=hops.value='';project();if(origin)field.focus();};
    $('.ge-back').onclick=()=>{location.pop();chosen=origin=hops.value='';project();};
    $('.ge-reset').onclick=$('.ge-home').onclick=()=>{reset();project();hooks.hover(null);};
    $('.ge-more').onclick=()=>lens.zoom(1.3);
    $('.ge-less').onclick=()=>lens.zoom(1/1.3);
    fit.onclick=lens.fit;
    bar.querySelector('.ge-reload').onclick=()=>document.getElementById('btn-kb-rescan')?.click();
    bar.querySelector('.ge-expand').onclick=()=>SF.dock?.toggleGroupMax('kb');
    bar.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{
      const value=b.dataset.mode==='lens';
      if (value!==active) changeMode(value,false);
    });
    changeMode(active,true);
    return { attach,fit:lens.fit,resize:lens.resize,draw:lens.request,stats:lens.stats,
      get active(){ return active; }, get visible(){ return !!canvas.offsetWidth; },
      focus(id) {choose(id,true,true);},
      target(event) {
        if(!active || !network || !event)return null;
        const row=event.target.closest?.('.ge-row[data-id]');
        const cell=event.target===canvas?lens.at(event):null;
        const node=row?network.byId.get(row.dataset.id):cell?.node;
        const group=cell?.rows?.length>1;
        if(!node && !group)return null;
        const current=network,view=projection;
        const wrap=fn=>()=>{ if(active && current===network && projection===view)fn(); };
        return { title:group?cell.title:title(node),group,root:!!node?.root,
          select:wrap(()=>group?select(cell):choose(node.id,true,false)),
          open:wrap(()=>hooks.open(node)),link:wrap(()=>hooks.link(node)) };
      },
      inspect(){return { projection, network, chosen, route, location, view:lens.view };} };
  };
})(window.SF);
