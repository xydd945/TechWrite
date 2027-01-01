/* Signal, timeline and drawing contract for the existing HDL waveform
   surface. Tools share its coordinate system and keep their own view locks. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const {wb,handle,field,modal,note,row,label,btn}=SF.lab;
  const source=SF.hdl.traceSource,td=SF.traceData;
  const host=document.getElementById('hdl-wave'),selected=new Set(),hooks=new Map();
  let anchor=null,rev=0,at=0,redraw=0;
  const info=()=>source.info();
  // The native reader has already indexed this catalog in bounded pages.
  // Reuse it for decoding and expression inputs, including hidden lanes.
  function lookup(data=info()){
    const reader=data.native&&SF.traceNative?.active();
    if(reader&&reader.id===data.native)return reader.byName;
    return new Map(data.signals.map(s=>[s.name,s]));
  }
  const snapshot=names=>td.index(source.snapshot(names));
  const names=()=>[...selected];
  function svg(node,tag,attrs,text){
    const part=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))if(v!=null)part.setAttribute(k,String(v));
    if(text!=null)part.textContent=text;node.append(part);return part;
  }
  const when=(name,callback)=>{
    if(!hooks.has(name))hooks.set(name,new Set());
    hooks.get(name).add(callback);return ()=>hooks.get(name)?.delete(callback);
  };
  function trigger(name,...args){
    if(!hooks.has(name))return;
    for(const fn of hooks.get(name)){
      try{
        const result=fn(...args);
        if(result?.then)result.catch(e=>SF.toast(SF.lab.reason(e)));
      }catch(e){console.error('Wave tool '+name,e);}
    }
  }
  function paintSoon(){
    if(!redraw)redraw=requestAnimationFrame(()=>{redraw=0;if(info().active)source.render();});
  }
  async function signalInfo(){
    const list=info().signals,choice=names(),g=list.find(s=>s.name===anchor)||list.find(s=>selected.has(s.name));
    if(!g)return;
    const id=info().id,when=at;
    const value=!info().count?null:info().native?(await SF.traceNative.values([g.name],at))[g.name]:snapshot([g.name]).read(g.name,at);
    if(info().id!==id||when!==at)return;
    wb.inspect({source:'hdl',kind:'波形信号',title:g.name,time:at,signal:g.name,signals:choice,
      fields:{'选择':choice.length,'位宽':g.bits,'时刻':td.scaled(at,info().seconds),'值':td.format(value),'完整位串':value??'—'},
      actions:[{label:'查看协议映射',action:()=>SF.tracks?.configure()},
        {label:'编辑采样记录…',action:()=>source.selectSignal(g.name)}]});
  }
  function pick(name,mode='single',inspect=true){
    if(!name)return;
    if(mode==='range'&&anchor){
      const visible=source.displayed?.();
      const list=visible?.includes(name)?visible:info().signals.map(s=>s.name),a=list.indexOf(anchor),b=list.indexOf(name);
      if(a<0||b<0)return;
      for(const item of list.slice(Math.min(a,b),Math.max(a,b)+1))selected.add(item);
    }else{
      if(mode==='single')selected.clear();
      if(mode==='toggle'&&selected.has(name))selected.delete(name);else selected.add(name);
      anchor=selected.has(name)?name:names().at(-1);
    }
    if(inspect)handle(signalInfo)();
    trigger('selection',names());paintSoon();wb.refresh();
  }
  function selectMany(pins){
    selected.clear();anchor=null;
    for(const name of pins){selected.add(name);anchor=name;}
    trigger('selection',names());paintSoon();wb.refresh();
  }
  function selectAdded(){
    const board=source.roster?.(),list=board?.names()||source.displayed?.()||[];
    selectMany(list);
    host.focus({preventScroll:true});
    return list.length;
  }
  // Do not consume Ctrl+A in the signal catalog, tool inputs or editor.
  host.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.altKey||e.shiftKey||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='a'||
       e.target?.closest?.('input,textarea,select,[contenteditable=true]'))return;
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)selectAdded();
  });
  const counter=document.createElement('span');
  counter.className='wave-picked-count';counter.hidden=true;
  counter.setAttribute('role','status');
  document.getElementById('wave-foot')?.prepend(counter);
  function countSelection(){
    counter.hidden=!selected.size;
    counter.textContent=selected.size?'已选 '+selected.size.toLocaleString()+' 路':'';
    host.dataset.selectedCount=String(selected.size);
  }
  when('selection',countSelection);when('bind',countSelection);
  function down(e,lane,signals){
    if(e.target?.closest?.('[data-track-hit],[data-scope-command]'))return true;
    if(SF.measures?.down(e))return true;
    if(!lane)return false;
    if(e.ctrlKey||e.metaKey||e.shiftKey){
      pick(signals[lane.sig]?.name,e.shiftKey?'range':'toggle');
      e.preventDefault();return true;
    }
    return false;
  }
  function context(menu,sig,event,item){
    if(sig&&!selected.has(sig.name))pick(sig.name,'single',false);
    const time=source.timeAt(event.clientX);
    const args={menu,item,sig,time,selected:names(),event};
    trigger('menu',args);
    for(const group of ['groups','source','analysis','decode','measure','control']){
      trigger('menu:'+group,{...args,menu:menu.section?.(group)||menu});
    }
  }
  function bind(serial){
    rev++;selected.clear();anchor=null;at=info().from;
    trigger('bind',serial);wb.refresh();
  }
  function tap(event){
    if(!event||event.type==='pointercancel')return;
    at=source.timeAt(event.clientX);
    const lane=SF.hdl.laneAt(event.clientY);
    if(lane)pick(info().signals[lane.sig]?.name);
    trigger('time',at);
  }
  function setTime(time){
    if(!Number.isFinite(time))return;
    at=Math.min(info().to,Math.max(info().from,time));
    trigger('time',at);paintSoon();
  }
  function decorate(frame,r,sig,text){
    if(selected.has(sig.name)){
      const h=r.bottom-r.top;
      svg(frame.plot,'rect',{class:'wave-selection-ink',x:0,y:r.top-frame.offset,width:frame.W,height:h,fill:'var(--accent)',opacity:.1,'pointer-events':'none'});
      text.classList.add('is-selected');
    }
    trigger('lane',frame,r,sig,text);
  }
  function open(data){
    wb.open('hdl');SF.hdl.show('wave');
    return source.open(data);
  }
  function demo(){
    const kinds=[['atlas','Atlas · 双通道、门控时钟和寄存器'],['adc','ADC · 反压与复数频谱'],...['axis','axil','axi','ahb','apb','wishbone','uart','spi','qspi','i2c','i2s','onewire']
      .map(id=>[id,SF.protocolMap.catalog.get(id).title]),
      ['tlp','PCIe · TLP'],['dllp','PCIe · DLLP'],['usb','USB 2.0 · DATA0'],['jesd','JESD204B · 对齐样本'],
      ['can','SocketCAN'],['canfd','SocketCAN FD'],['ethernet','Ethernet II / VLAN → IPv4 → UDP'],['modbusRtu','Modbus RTU'],['modbusTcp','Modbus TCP']];
    const choose=field('模拟信号','atlas',kinds);
    const dlg=modal('载入协议示例',{apply:'载入并检查映射',
      text:'用生成的波形替换当前记录。请先导出需要保留的编辑。不会启动硬件或访问网络。',submit:async()=>{
        const id=choose.value;
        if(id==='adc'){SF.spectrum.example().catch(e=>SF.toast(SF.lab.reason(e)));return;}
        const data=SF.samples.example(id);
        open(data);
        setTimeout(()=>SF.tracks.configure(null,id==='atlas'?'csr':id),0);
      }});
    dlg.body.append(label(choose),note('Atlas 在 120 ns 写入 5，UART 第二帧包含校验错误。高速接口提供已完成物理层处理的字节。'));
    dlg.show(choose);
  }
  function viaMenu(){
    const list=info().signals;
    if(!list.length)return demo();
    const filter=field('信号名称或实例','',null,{type:'search',placeholder:'筛选信号…'});
    const dlg=modal('选择波形信号',{apply:'显示选择',submit(){
      selected.clear();for(const name of choices)selected.add(name);
      anchor=names().at(-1);source.showLanes(names());
      trigger('selection',names());handle(signalInfo)();wb.refresh();v.dispose();
    }});
    const choices=new Set(selected),lines=SF.lab.el('div','scope-picker');
    const total=note(''),counter=()=>{total.textContent=choices.size+' 个已选 · '+filtered.length+' 个匹配';};
    let filtered=list;
    const v=SF.lab.virtual(lines,i=>{
      const sig=filtered[i],c=field(sig.name,choices.has(sig.name),null,{type:'checkbox'});
      c.onchange=()=>{if(c.checked)choices.add(sig.name);else choices.delete(sig.name);counter();};
      const node=SF.lab.el('label','scope-row');
      node.append(c,SF.lab.el('code','',sig.name),SF.lab.el('small','',sig.bits+' b'));return node;
    },30);
    filter.oninput=()=>{filtered=list.filter(s=>s.name.toLowerCase().includes(filter.value.trim().toLowerCase()));counter();v.set(filtered.length,true);};
    dlg.dialog.addEventListener('close',()=>v.dispose(),{once:true});
    dlg.body.append(filter,row(btn('全选匹配项',null,()=>{for(const s of filtered)choices.add(s.name);counter();v.refresh();}),
      btn('清空选择',null,()=>{choices.clear();counter();v.refresh();}),total),lines);
    dlg.show(filter);filter.oninput();
  }
  document.getElementById('scope-example').onclick=demo;
  const browse=()=>SF.waveBrowser?SF.waveBrowser.toggle():viaMenu();
  document.getElementById('scope-signals').onclick=browse;
  document.getElementById('scope-file').onclick=()=>document.getElementById('trace-input').click();
  wb.provide('hdl',()=>{
    const s=info(),wave=s.active,valid=s.count>0;
    return [
      {id:'wave.file',label:'打开波形记录…',glyph:'files',action:()=>{SF.hdl.show('wave');document.getElementById('scope-file').click();},core:wave&&!valid?1:0},
      {id:'wave.example',label:'载入模拟波形…',glyph:'hdl',action:demo,core:wave&&!valid?2:0},
      {id:'wave.signals',label:'信号库',glyph:'scopeAdd',action:browse,checked:!!SF.waveBrowser?.visible(),
        disabled:!s.signals.length,reason:'请先打开或采集波形',core:wave&&valid?2:0},
      {id:'wave.selectAdded',label:'全选已添加的信号',hint:'Ctrl+A',glyph:'scopeAdd',action:selectAdded,disabled:!valid,reason:'请先打开或采集波形'},
      {id:'wave.selectAnalysis',label:'选择分析信号…',glyph:'scopeMeasure',action:viaMenu,disabled:!valid,reason:'请先打开或采集波形'},
      {id:'wave.overview',label:'波形全览',glyph:'zoom',action:()=>SF.hdl.resetWaveView(),disabled:!valid,reason:'请先采集或打开波形',core:wave?4:0},
      {id:'wave.zoom',label:'放大波形',glyph:'scopeIn',action:()=>source.zoom(.5),disabled:!valid,reason:'请先采集或打开波形'},
      {id:'wave.sim',label:s.running?'暂停仿真':'继续仿真',glyph:s.running?'pause':'run',action:s.stream?handle(()=>SF.simSession.act(s.running?'pause':'resume')):s.running?source.stop:source.run,
        disabled:s.stream?!SF.simSession?.capability(s.running?'pause':'resume'):s.offline||!s.circuit,reason:'需要可控制的仿真',core:wave&&!s.offline&&(s.stream||s.circuit)?1:0}
    ];
  });
  SF.scope={source,host,td,info,lookup,when,trigger,svg,snapshot,bind,open,down,pick,selectMany,selectAdded,context,decorate,tap,paintSoon,demo,viaMenu,names,
    cursor:()=>at,setTime,revision:()=>rev,
    state:()=>{trigger('state');wb.refresh();},
    sample:t=>{trigger('sample',t);},
    changed:()=>{rev++;trigger('change');wb.refresh();},
    measure:(model,top)=>trigger('measure',model,top),paint:f=>trigger('paint',f),overlay:f=>trigger('overlay',f)};
})(window.SF);
