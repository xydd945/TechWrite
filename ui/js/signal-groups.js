/* Signal collections reorder the visible rows, never a recorded column.
   Each signal belongs to at most one collection within a recording. */
(function(SF){
  'use strict';
  const w=SF.scope,{wb,field,el,row,btn,modal,label,handle,read,save,project}=SF.lab;
  const colors=['#29ad99','#6a94e6','#cb8940','#a583dc','#d57490'];
  const height=26;
  let storage='',sections=[],members=new Map(),rank=new Map();
  function rebuild(){
    members=new Map();
    for(const section of sections)for(const name of section.pins)members.set(name,section);
  }
  function restore(){
    const trace=w.info(),version=trace.native&&SF.traceNative.active()?.version;
    storage=project()&&trace.origin!=='desk-atlas'&&!trace.stream&&trace.signals.length?
      'collections.'+project()+'|'+(version||trace.name+'|'+trace.signals[0].name+'|'+trace.signals.length):'';
    const prefs=storage?read(storage,{}):{};
    sections=[];members.clear();rank.clear();
    if(!Array.isArray(prefs?.groups)||!prefs.groups.length)return;
    const widths=new Map(trace.signals.map(s=>[s.name,s.bits]));
    for(const group of Array.isArray(prefs?.groups)?prefs.groups:[]){
      if(!Array.isArray(group?.pins)||typeof group.title!=='string')continue;
      const pins=new Set();
      for(const item of group.pins){
        if(Array.isArray(item)&&widths.has(item[0])&&widths.get(item[0])===item[1]&&!members.has(item[0]))pins.add(item[0]);
      }
      if(!pins.size)continue;
      const section={id:crypto.randomUUID(),title:group.title,pins,closed:!!group.closed,
        color:colors.includes(group.color)?group.color:colors[sections.length%colors.length]};
      for(const pin of pins)members.set(pin,section);
      sections.push(section);
    }
    if(Array.isArray(prefs?.order))rank=new Map(prefs.order.filter(n=>widths.has(n)).map((n,i)=>[n,i]));
  }
  function commit(paint=true){
    sections=sections.filter(g=>g.pins.size);
    rebuild();
    if(!sections.length)rank.clear();
    if(storage){
      const widths=new Map(w.info().signals.map(s=>[s.name,s.bits]));
      save(storage,sections.length?{groups:sections.map(g=>({title:g.title,color:g.color,closed:g.closed,
        pins:Array.from(g.pins,name=>[name,widths.get(name)])})),order:[...rank.keys()]}:null);
    }
    if(paint)w.paintSoon();wb.refresh();
  }
  function detach(pins){
    for(const name of pins)members.get(name)?.pins.delete(name);
  }
  function create(title,pins=w.names(),color=colors[sections.length%colors.length],target=null){
    title=String(title).trim();
    if(!title)throw Error('请给信号组命名');
    if(sections.some(g=>g!==target&&g.title===title))throw Error('名称已被其他信号组使用');
    if(!pins.length)throw Error('请先选择一条或多条信号');
    const names=new Set(w.info().signals.map(s=>s.name));
    if(pins.some(k=>!names.has(k)))throw Error('信号目录已改变');
    detach(pins);
    const section=target||{id:crypto.randomUUID(),pins:new Set(),closed:false};
    if(!target)sections.push(section);
    section.title=title;section.color=colors.includes(color)?color:colors[0];
    for(const name of pins)section.pins.add(name);
    section.closed=false;commit();
    return section;
  }
  function toggle(section){
    section.closed=!section.closed;commit();
  }
  function remove(section){section.pins.clear();commit();}
  function edit(section=null,pins=w.names()){
    const id=w.info().id;
    const chooser=field('加入信号组','',[['','创建信号组'],...sections.map(g=>[g.id,g.title])]);
    const name=field('组名',section?.title||'');
    const tint=field('标记颜色',section?.color||colors[sections.length%colors.length],
      colors.map((c,i)=>[c,['青绿','蓝色','琥珀','紫色','玫红'][i]]));
    const dlg=modal(section?'编辑信号组':'信号分组',{text:section?section.pins.size+' 路信号，解散后仍可单独浏览。':
      '已选择 '+pins.length+' 路信号。可用 Ctrl 多选，Shift 连选。',submit(){
      if(id!==w.info().id)throw Error('波形已切换');
      create(name.value,section?[...section.pins]:pins,tint.value,section||sections.find(v=>v.id===chooser.value));
    }});
    chooser.onchange=()=>{
      const chosen=sections.find(v=>v.id===chooser.value);
      name.value=chosen?.title||'';
      if(chosen)tint.value=chosen.color;
    };
    if(!section&&sections.length)dlg.body.append(label(chooser));
    dlg.body.append(row(label(name),label(tint)));
    if(section)dlg.body.append(row(btn('选中成员',null,()=>{select(section);dlg.close();}),
      btn('解散组',null,()=>{remove(section);dlg.close();})));
    dlg.show(name);
  }
  function select(g){
    const pins=Array.from(g.pins);w.selectMany(pins);w.source.showLanes(pins);
  }
  function reveal(pins){
    let changed=false;
    for(const name of pins){
      const section=members.get(name);
      if(section?.closed){section.closed=false;changed=true;}
    }
    if(changed)commit(false);
  }
  function layout(model,top){
    if(!sections.length)return;
    const lines=model.groups,order=rank.size?lines.slice().sort((a,b)=>(rank.get(a.signal.name)??Infinity)-(rank.get(b.signal.name)??Infinity)):lines;
    const items=[],map=new Map();
    for(const box of order){
      const g=members.get(box.signal.name);
      if(!g){items.push(box);continue;}
      if(!map.has(g)){const block={g,boxes:[]};items.push(block);map.set(g,block);}
      map.get(g).boxes.push(box);
    }
    const row=[],headers=[];let y=top+(model.protocolHeight||0),count=0;
    function push(box){
      const h=box.bottom-box.top;
      box.top=y;box.bottom=y+=h;count+=box.count;row.push(box);
    }
    for(const item of items){
      if(item.boxes){
        headers.push({y,g:item.g,count:item.boxes.length});
        y+=height;
        if(!item.g.closed||model.filtering)for(const box of item.boxes)push(box);
      }else push(item);
    }
    model.groups=row;model.rows=count;model.height=y+SF.hdlWave.BOTTOM;
    model.headers=headers;
  }
  function paint(frame){
    const {model,offset,top,plot,H,W,labelW}=frame;if(!model.headers)return;
    for(const {y,g,count} of model.headers){
      const start=y-offset;if(start+height<top||start>=H)continue;
      const group=w.svg(plot,'g',{'data-collection':g.id,role:'button',tabindex:'0',class:'wave-section',
        'aria-label':g.title+' · '+count+' 路','aria-expanded':String(!g.closed||model.filtering)});
      const expanded=!g.closed||model.filtering;
      w.svg(group,'rect',{x:1,y:start+2,width:W-3,height:height-4,rx:4,fill:g.color,'fill-opacity':.105});
      w.svg(group,'rect',{x:2,y:start+4,width:3,height:height-8,rx:1.5,fill:g.color});
      w.svg(group,'path',{d:expanded?'M12 '+(start+10)+' l4 4 4 -4':'M14 '+(start+9)+' l4 4 -4 4',
        fill:'none',stroke:g.color,'stroke-width':1.6,'stroke-linecap':'round','stroke-linejoin':'round'});
      const max=Math.max(3,Math.floor((W-116)/8));
      w.svg(group,'text',{x:28,y:start+17,fill:'var(--ink)'},g.title.length>max?g.title.slice(0,max-1)+'…':g.title);
      w.svg(group,'text',{x:W-50,y:start+17,'text-anchor':'end',fill:'var(--ink-soft)'},count.toLocaleString()+' 路');
      const button=w.svg(group,'g',{'data-section-edit':g.id});
      w.svg(button,'rect',{x:W-40,y:start,width:34,height,fill:'transparent'});
      w.svg(button,'text',{x:W-27,y:start+16,fill:'var(--ink-soft)'},'•••');
      w.svg(group,'title',{},g.title+' · 单击展开或收起，右击管理');
    }
  }
  function move(name,list,k){
    if(!sections.length)return false;
    const next=list[k+1],prev=list[k-1],left=members.get(prev),right=members.get(next),prior=members.get(name);
    if(!prior&&!left&&!right&&!rank.size)return false;
    const target=left===right?left:prior===left||prior===right?prior:null;
    if(target!==prior){
      prior?.pins.delete(name);
      target?.pins.add(name);
    }
    // Re-sort visible slots only. Filtered and collapsed members retain
    // their order; samples and pending edit rows are never permuted.
    const all=w.info().signals.map(s=>s.name);
    if(rank.size)all.sort((a,b)=>(rank.get(a)??Infinity)-(rank.get(b)??Infinity));
    const shown=new Set(list);
    let i=0;
    rank=new Map(all.map((n,index)=>[shown.has(n)?list[i++]:n,index]));
    commit();
    return true;
  }
  const hit=e=>sections.find(s=>e.target.closest?.('[data-collection]')?.dataset.collection===s.id);
  for(const type of ['pointerdown','click','dblclick','contextmenu','keydown']){
    w.host.addEventListener(type,e=>{
      if(!sections.length)return;
      const group=hit(e);if(!group)return;
      if(type==='keydown'&&!['Enter',' '].includes(e.key))return;
      e.stopImmediatePropagation();e.preventDefault();
      if(type==='contextmenu'||type==='click'&&e.target.closest('[data-section-edit]'))edit(group);
      else if(type==='click'&&e.detail!==2||type==='keydown')toggle(group);
    },true);
  }
  w.when('menu:groups',({sig,menu,item,selected})=>{
    if(!sig)return;
    const existing=members.get(sig.name);
    menu.prepend(item('分组所选信号…',false,handle(()=>edit(null,selected))));
    if(existing)menu.prepend(item('移出信号组',false,()=>{detach(selected);commit();}),
      item('选择组内全部信号',false,()=>select(existing)));
  });
  w.when('bind',restore);w.when('measure',layout);w.when('paint',paint);
  w.when('lane',(f,r,sig)=>{
    const collection=members.get(sig.name);if(!collection)return;
    w.svg(f.plot,'rect',{x:2,y:r.top-f.offset,width:2,height:r.bottom-r.top,fill:collection.color,opacity:.65,'pointer-events':'none'});
  });
  wb.provide('hdl',()=>[
    {id:'wave.group',label:'分组所选信号…',action:handle(()=>edit()),glyph:'folder',disabled:!w.names().length,reason:'请先选择信号'},
    {id:'wave.expandCollections',label:'展开全部信号组',action:()=>{for(const s of sections)s.closed=false;commit();},disabled:!sections.length,reason:'还没有信号组'},
    {id:'wave.collapseCollections',label:'收起全部信号组',action:()=>{for(const s of sections)s.closed=true;commit();},disabled:!sections.length,reason:'还没有信号组'}
  ]);
  SF.collections={get:()=>sections,create,edit,select,toggle,remove,move,reveal};
})(window.SF);
