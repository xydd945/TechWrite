/* One command registry serves the waveform menus, the palette, and the
   responsive toolbar. Keep a separate user layout for each session mode. */
(function(SF){
  'use strict';
  const document=SF.surfaces?.uiDocument||globalThis.document;
  const get=id=>document.getElementById(id),root=get('wave-deck');
  if(!root)return;
  const {wb,el,btn}=SF.lab,w=SF.scope,src=w.source;
  const menus=root.querySelector('.wave-menubar'),quick=root.querySelector('.wave-quick');
  const filter=get('hdl-wave-filter'),modeLabel=get('wave-foot').querySelector('.wave-mode');
  const layouts={
    start:['就绪','wave.file wave.example wave.sessions'],
    offline:['离线','wave.signals wave.zoom wave.overview wave.decode wave.measures'],
    running:['运行中','wave.sim wave.follow wave.sim.watch wave.probe.add'],
    paused:['已暂停','wave.sim wave.sim.step wave.sim.until wave.sim.watch wave.overview']
  };
  const active=()=>w.info().active;
  function mode(s){
    if(s.offline)return 'offline';
    if(s.circuit||s.stream)return s.running?'running':'paused';
    return s.count?'offline':'start';
  }
  function profile(){
    const id=mode(w.info()),[name,keys]=layouts[id];
    return {key:'wave.deck.'+id,title:'快捷工具条 · '+name,defaults:keys.split(' '),items:()=>choices()};
  }
  const choices=(list=wb.actions('hdl'))=>new Map([...list].filter(([id])=>/^(wave|trace|protocol)\./.test(id)&&!['trace.native','wave.clear','protocol.close','wave.customize'].includes(id)));
  function choose(kind){
    const box=get('hdl-wave-'+kind);
    return Array.from(box.options,o=>({
      id:'wave.'+kind+'.'+o.value,label:o.text,checked:box.value===o.value,
      action:()=>{box.value=o.value;box.dispatchEvent(new Event('change',{bubbles:true}));}
    }));
  }
  const noData='请先打开或采集波形';
  const edit=tab=>src.selectSignal(w.names().at(-1),tab);
  function find(){
    filter.parentElement.classList.add('is-open');
    filter.focus();filter.select();
  }
  wb.provide('hdl',()=>{
    const s=w.info(),valid=!!s.count,session=SF.simSession.active(),readOnly=SF.traceAdapter?.readonly();
    const reason=readOnly?'此读取器只提供只读波形':noData;
    const control=(id,label,glyph,action,enabled=valid,reason=noData)=>({id:'wave.'+id,label,glyph,action,disabled:!enabled,reason});
    return [
      control('filter','筛选可见信号…','scopeFilter',find,true),
      control('showAll','显示全部信号','expand',src.revealAll,s.signals.length>0),
      control('recommended','恢复推荐信号','restore',src.resetLanes,s.signals.length>0),
      control('empty','清空浏览列表','minus',()=>{src.changeLanes([],'replace');SF.waveBrowser.open()},!!src.roster?.()?.size,'浏览列表已空'),
      control('out','缩小波形','scopeOut',()=>src.zoom(2)),
      control('copy','复制波形为 PNG','copy',()=>get('hdl-wave-copy').click(),valid&&!get('hdl-wave-copy').disabled),
      control('edit','编辑采样记录…','edit',()=>edit('edit'),valid&&!readOnly,reason),
      control('derive','快速运算…','calc',()=>edit('derive'),valid&&!readOnly,reason),
      control('quickFFT','快速频谱…','scopeSpectrum',()=>edit('fft')),
      control('undo','撤销采样编辑','back',()=>src.history('undo'),src.canChange('undo'),'没有可撤销的编辑'),
      control('redo','重做采样编辑','forward',()=>src.history('redo'),src.canChange('redo'),'没有可重做的编辑'),
      control('reset','复位电路','refresh',()=>get('hdl-wave-reset').click(),!get('hdl-wave-reset').disabled,'需要带有复位输入的内置电路'),
      {...control('follow','跟随最新采样','scopeFollow',SF.simSession.toggleFollow,!!session&&!!s.stream&&!wb.locked('hdl'),
        wb.locked('hdl')?'请先解除波形视图锁定':'需要实时仿真会话'),checked:!!s.stream&&!!session?.follow&&!wb.locked('hdl')},
      control('live','返回内置仿真','hdl',()=>get('trace-live').click(),s.offline||s.stream,'当前处于内置仿真'),
      {...control('clear','清空内置采样…','trash',()=>{
        const dlg=SF.lab.modal('清空内置采样',{text:'所有已记录样本和未导出的编辑将被移除。',apply:'清空采样',
          submit:()=>{if(!w.info().offline&&!w.info().stream&&s.id===w.info().id)get('hdl-wave-clear').click();}});
        dlg.show();
      },valid&&!s.offline&&!s.stream,'只适用于内置仿真的采样'),danger:true},
      control('customize','自定义快捷工具条…','tune',()=>wb.configure('hdl'),true)
    ];
  });
  const categories=[['file','文件','files'],['signals','信号','scopeAdd'],['view','视图','zoom'],['analysis','分析','scopeSpectrum'],['sim','仿真','hdl']];
  const branch=(id,label,glyph,items)=>({id,label,glyph,children:items});
  const group=(...items)=>({items:items.flat().filter(Boolean)});
  function build(){
    const map=new Map(wb.menuItems('hdl').map(c=>[c.id,c]));
    const cmd=id=>map.get(id);
    const set=ids=>ids.split(' ').map(cmd).filter(Boolean);
    const remotes=set('trace.remote trace.reopen');
    const viewId=cmd('trace.close')&&!cmd('trace.close').disabled?'trace.close':'wave.live';
    const file=cmd('trace.native')||cmd('wave.file');
    return {
      file:[group(file,cmd('trace.legacy'),cmd('trace.adapter'),cmd('wave.example'),cmd('wave.fft.demo')),
        group([...map.values()].filter(c=>c.id.startsWith('trace.switch.'))),
        group(set('wave.copy wave.sim.export'),remotes,set('trace.cache trace.inventory')),
        group(cmd(viewId),cmd('wave.clear'))],
      signals:[group(set('wave.signals wave.filter wave.selectAdded wave.selectAnalysis wave.tint')),
        group(set('wave.showAll wave.recommended wave.empty')),
        group(set('wave.group wave.expandCollections wave.collapseCollections')),
        group(set('wave.expression wave.arrange wave.edit wave.undo wave.redo'))],
      view:[group(set('wave.zoom wave.out wave.overview trace.goto')),
        group(cmd('wave.appearance'),branch('wave.colors','波形配色','tune',choose('scheme')),
          {...branch('wave.units','横轴单位','clock',choose('unit')),disabled:!!(w.info().offline||w.info().stream),title:'内置仿真的刻度可按节拍换算。文件沿用记录单位。'},
          cmd('protocol.visible'),cmd('wb.lock')),
        group(set('wb.properties wb.window wave.customize'))],
      analysis:[group(set('wave.measures wave.probe.add wave.probe.pair wave.probe.clock')),
        group(set('wave.decode wave.transactions'),branch('wave.protocol','协议与模板','scopeDecode',set('protocol.visible protocol.refresh protocol.templates protocol.fields protocol.close'))),
        group(set('wave.fft wave.memory wave.fsm'),branch('wave.lab','快速分析','calc',set('wave.derive wave.quickFFT')))],
      sim:[group(set('wave.sessions wave.sim.connect wave.sim.attach wave.sim.template')),
        group(set('wave.sim wave.sim.step wave.sim.until wave.follow wave.reset')),
        group(set('wave.sim.watch wave.sim.breakpoint wave.sim.write wave.sim.force wave.sim.memoryWrite'))],
      other:[group([...map.values()].filter(a=>!(/^(wave|protocol|trace|wb)\./.test(a.id))))]
    };
  }
  function combined(includeHDL=false){
    const data=build();
    const items=categories.map(([id,label,glyph])=>({id:'wave.branch.'+id,label,glyph,childrenGroups:data[id]}));
    if(includeHDL&&data.other[0].items.length)items.push({id:'wave.hdl',label:'HDL IDE',glyph:'code',childrenGroups:data.other});
    return [group(items),group({id:'wave.find',label:'搜索命令…',glyph:'search',hint:'Ctrl+Shift+P',action:()=>SF.cmdPalette.open()},
      {id:'wave.customize',label:'自定义快捷工具条…',glyph:'tune',action:()=>wb.configure('hdl')})];
  }
  let current=null,overflow=[],signature='',lastWidth=0;
  function popup(trigger,groups,keyboard,cycle){
    if(current===trigger&&SF.actionMenu.isOpen()){SF.actionMenu.hide(true);return;}
    SF.actionMenu.hide();
    const box=trigger.getBoundingClientRect(),menu=el('div','dw-menu wave-popup');
    trigger.ownerDocument.body.append(menu);
    current=trigger;
    trigger.setAttribute('aria-expanded','true');
    const close=()=>{current=null;trigger.setAttribute('aria-expanded','false');menu.remove();};
    if(!SF.actionMenu.show({root:menu,groups,x:box.left,y:box.bottom+3,panel:'hdl',zone:'wave',keyboard,
      trigger,onClose:close,onCycle:cycle}))close();
  }
  function all(b,keyboard){popup(b,combined(true),keyboard);}
  function open(b,keyboard){
    const k=b.dataset.cat;
    popup(b,k==='all'?combined():build()[k],keyboard,delta=>switchTo(b,delta,true));
  }
  function switchTo(b,delta,show){
    const list=[...menus.children],next=list[(list.indexOf(b)+delta+list.length)%list.length];
    next?.focus({preventScroll:true});
    if(show&&next&&next!==b)open(next,true);
  }
  function fillMenus(compact){
    const items=compact?[['all','波形']]:categories;
    menus.replaceChildren(...items.map(([id,label])=>{
      const b=btn(label,null,e=>open(b,e.detail===0));
      b.dataset.cat=id;b.setAttribute('role','menuitem');b.setAttribute('aria-haspopup','menu');
      if(compact)b.append(SF.glyph.icon('downSmall'));
      b.onpointerenter=e=>{
        if(e.pointerType==='mouse'&&current?.parentElement===menus&&current!==b)open(b,false);
      };
      b.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        if(e.key==='Home'||e.key==='End')menus.children[e.key==='Home'?0:menus.children.length-1]?.focus();
        else if(e.key==='ArrowDown'||e.key==='ArrowUp')open(b,true);
        else switchTo(b,e.key==='ArrowLeft'?-1:1,false);
      };
      return b;
    }));
  }
  function state(){
    const id=mode(w.info());
    if(modeLabel.dataset.mode!==id){
      modeLabel.dataset.mode=id;modeLabel.textContent=layouts[id][0];wb.refresh();
    }
  }
  function paint(){
    if(!active())return;
    state();
    const width=lastWidth||root.clientWidth;
    if(!width)return;
    const compact=width<650;
    if(root.dataset.compact!==String(compact)){
      if(current)SF.actionMenu.hide();
      root.dataset.compact=String(compact);fillMenus(compact);
    }
    root.dataset.small=String(width<406);
    const p=profile(),items=p.items(),keys=wb.profileItems(p,items);
    const reserve=(compact?65:234)+(SF.dock?.contentMode?.()?(width<470?46:width<900?116:266):(width<406?0:142))+48;
    const slots=Math.max(0,Math.min(8,Math.floor((width-reserve)/30)));
    const visible=keys.slice(0,Math.max(0,slots-(slots<keys.length?1:0)));
    overflow=keys.slice(visible.length);
    const sig=JSON.stringify([p.key,overflow,visible.map(k=>{const a=items.get(k);return [k,a.label,a.glyph,a.checked,a.disabled,a.reason,a.hint];})]);
    if(sig===signature)return;
    signature=sig;
    if(current?.parentElement===quick)SF.actionMenu.hide();
    const buttons=visible.map(k=>{
      const a=items.get(k),b=btn(a.label,a.glyph,()=>wb.invoke('hdl',k));
      b.dataset.action=k;b.disabled=!!a.disabled;
      if(a.checked!=null)b.setAttribute('aria-pressed',String(a.checked));
      b.title=[a.label,a.hint,a.disabled?a.reason:''].filter(Boolean).join(' · ');
      return b;
    });
    if(overflow.length){
      const more=btn('更多快捷操作','more',e=>{
        const map=new Map(wb.menuItems('hdl').map(a=>[a.id,a]));
        popup(more,[group(overflow.map(k=>map.get(k))),group(map.get('wave.customize'))],e.detail===0);
      },'wave-overflow');
      more.setAttribute('aria-haspopup','menu');buttons.push(more);
    }
    const tune=btn('自定义快捷工具条','tune',()=>wb.configure('hdl'),'wave-tune');
    quick.replaceChildren(...buttons,tune);
  }
  root.oncontextmenu=e=>{
    if(e.target===filter)return;
    e.preventDefault();e.stopPropagation();wb.configure('hdl',e.target.closest('[data-action]')?.dataset.action);
  };
  filter.parentElement.prepend(SF.glyph.icon('search'));
  filter.onblur=()=>filter.parentElement.classList.remove('is-open');
  filter.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      e.stopPropagation();e.preventDefault();
      if(filter.value){filter.value='';filter.dispatchEvent(new Event('input'));}
      else w.host.focus();
    }
  });
  if(window.ResizeObserver)new ResizeObserver(([entry])=>{
    lastWidth=Math.round(entry.contentRect.width);wb.refresh();
  }).observe(root);
  let openedContext=null;
  function closeContext(){if(openedContext)SF.actionMenu.hide();}
  function copyName(names,doc){
    const many=names.length>1;
    return {id:'lane.copy-name',label:many?'复制所选 '+names.length+' 路信号名称':'复制信号名称',
      glyph:'copy',title:many?'每行一个完整层级名':names[0],
      action:()=>SF.appActions.copyText(names.join('\n'),many?'已复制 '+names.length+' 个信号名':'已复制信号名',null,doc)};
  }
  // The comparison and candidate lists own different recordings/selections.
  // Build the menu from the hit-tested surface, never the active main trace.
  function nameMenu(e,names,trigger,extra=[]){
    if(!names.length)return;
    e.preventDefault();e.stopPropagation();
    const doc=trigger.ownerDocument;
    const node=el('div','dw-menu wave-context');doc.body.append(node);
    const title=names.length===1?names[0]:'已选择 '+names.length+' 路信号';
    SF.actionMenu.show({root:node,panel:'hdl',zone:'wave-names',trigger,
      groups:[{title,items:[copyName(names,doc),...extra]}],
      x:e.clientX,y:e.clientY,onClose:()=>node.remove()});
  }
  function context(e,sig,name,opts,radices,patch){
    SF.actionMenu.hide();
    const parts={};
    const menu={
      section(key){
        const array=parts[key]??=[];
        return {append:(...items)=>array.push(...items),prepend:(...items)=>array.unshift(...items)};
      },
      append(...items){this.section('other').append(...items);},
      prepend(...items){this.section('other').prepend(...items);}
    };
    const item=(label,checked,action)=>({label,checked:checked||undefined,action});
    w.context(menu,sig,e,item);
    const commands=new Map(wb.menuItems('hdl').map(a=>[a.id,a]));
    const byId=id=>commands.get(id);
    const count=w.names().length,sub=(key,label,glyph,items=parts[key])=>items?.length&&branch('lane.'+key,label,glyph,items);
    const style=[{id:'lane.height',label:'恢复默认行高',glyph:'restore',action:()=>patch({height:null})}];
    const first=[];
    if(sig){
      first.push(copyName(count>1?w.names():[name||sig.name],w.host.ownerDocument));
      if(count<=1&&name&&name!==sig.name)first.push({...copyName([sig.name],w.host.ownerDocument),
        id:'lane.copy-bus',label:'复制总线名称'});
    }
    if(sig?.dir==='in'&&!w.info().offline&&!w.info().stream)first.push({
      id:'lane.drive',label:'驱动此输入…',glyph:'edit',action:()=>src.driveSignal(sig)
    });
    if(sig?.bits>1){
      first.push({id:'lane.bus',label:opts.bus?'展开各位':'折叠成总线',glyph:opts.bus?'expand':'fold',action:()=>patch({bus:!opts.bus})});
      first.push(sub('radix','显示进制','calc',radices.map(([value,label])=>({
        id:'lane.radix.'+value,label,checked:(opts.radix||'hex')===value,action:()=>patch({radix:value,bus:true})
      }))));
      style.unshift({id:'lane.analog',label:opts.analog?'改回数字波形':'转模拟波形',glyph:'hdl',action:()=>patch({analog:!opts.analog,bus:true})});
    }
    if(sig)first.push(byId('wave.tint'),sub('style','信号显示','tune',style),{id:'lane.hide',label:count>1?'移出所选 '+count+' 路':'隐藏此信号',glyph:'minus',title:'移出浏览列表，采样仍然保留',
      action:count>1?()=>src.changeLanes(w.names(),'remove'):()=>patch({hidden:true})});
    else first.push(byId('wave.signals'),byId('wave.showAll'),byId('wave.recommended'));
    const caption=sig?(count>1?'已选择 '+count+' 条信号':name||sig.name):'波形';
    const tools=parts.analysis||[];
    if(sig&&!SF.traceAdapter?.readonly())tools.unshift({id:'lane.edit',label:'编辑采样记录…',glyph:'edit',action:()=>src.selectSignal(sig.name)});
    const groups=[
      {title:caption,...group(count>1?parts.groups:[],first)},
      group(count<=1?sub('groups','信号组','files'):null,
        sub('measure','游标与选区','scopeMeasure'),sub('analysis','编辑与分析','scopeSpectrum',tools),
        sub('decode','协议解码','scopeDecode'),sub('source','追踪 RTL','code'),sub('control','仿真控制','run'),parts.other),
      group(byId('wave.selectAdded'),byId('wave.overview'),byId('wave.copy'),byId('wave.appearance'),sub('colors','波形配色','tune',choose('scheme')))
    ];
    if(sig)groups.push({items:[{id:'wave.definition',label:'按实例定位到 RTL',glyph:'code',action:()=>{
      if(!SF.hdlDesign.matchSignal(sig.name,true).length&&!wb.locked('editor'))SF.deskWave?.rtl(sig.name);
    }}]});
    if(SF.orb)groups.push({title:'AI 助手',items:SF.orb.suggestions('wave',()=>SF.orb.waveData(sig))});
    const node=openedContext=el('div','dw-menu wave-context');
    w.host.ownerDocument.body.append(node);
    SF.actionMenu.show({root:node,groups,panel:'hdl',zone:'wave-lane',trigger:w.host,
      x:e.clientX,y:e.clientY,keyboard:e.type==='keydown',
      onClose:()=>{openedContext=null;node.remove();}});
  }
  SF.waveDeck={active,profile,state,paint,combined,all,build,context,nameMenu,closeContext,hasContext:()=>!!openedContext};
  wb.refresh();
})(window.SF);
