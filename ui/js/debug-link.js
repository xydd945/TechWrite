/* Debug navigation uses full paths and explicit instance/address context.
   A preview never scrolls another document, nor does it move a cursor. */
(function(SF){
  'use strict';
  const {wb,el,btn,row,modal,note,virtual,handle,field,project}=SF.lab;
  const wave=SF.scope,tracks=SF.tracks;
  let generation=0;
  function choose(title,items,render,open,{force=false,empty='没有匹配项'}={}){
    if(!items.length){SF.toast(empty);return;}
    if(items.length===1&&!force)return open(items[0]);
    const dlg=modal(title,{wide:true,text:'存在多个候选项。按实例、时间或路径确认需要定位的对象。'});
    const filter=field('筛选匹配项','',null,{type:'search',placeholder:'筛选实例、时间、符号或路径…'});
    const node=el('div','scope-picker');
    let values=items;
    const list=virtual(node,i=>{
      const item=values[i];
      return btn(render(item),null,handle(()=>{dlg.close();return open(item);}), 'scope-option');
    },33);
    filt();
    function filt(){
      const q=filter.value.trim().toLowerCase();
      values=q?items.filter(v=>render(v).toLowerCase().includes(q)):items;
      list.set(values.length,true);
    }
    filter.oninput=filt;
    dlg.body.append(filter,node);
    dlg.dialog.addEventListener('close',()=>list.dispose(),{once:true});
    dlg.show(filter);filt();
  }
  const registerRefs=(t,r)=>SF.bus.registerRefs(t.spec,r);
  const session=evt=>tracks.list().find(t=>t.id===evt.trackId);
  function locateRegister(t,r){
    if(wb.locked('registers'))return;
    const refs=registerRefs(t,r);
    if(!refs.length)return;
    return choose('匹配的寄存器',refs,x=>[x.name,x.absolute,x.path&&SF.basename(x.path)].filter(Boolean).join(' · '),
      ref=>SF.registerSpace.follow(ref));
  }
  function moveTransaction(pair){
    if(wb.locked('hdl')){SF.toast('波形视图已锁定');return;}
    const {t,i}=pair;
    if(!tracks.list().includes(t))return;
    tracks.openList(t,i);tracks.select(t,i,'locate','registers');
  }
  const describeHit=({t,r})=>[t.spec.instance,SF.traceData.scaled(r.start,wave.info().seconds),r.label,r.fields.data].join(' · ');
  async function fromRegister(ref){
    const hits=[],paged=[];
    for(const t of tracks.list()){
      if(t.paged){
        if(t.spec.protocol==='csr')paged.push(t);
        continue;
      }
      for(let i=0;i<t.rows.length;i++){
        const r=t.rows[i];
        if(SF.bus.matches(t.spec,r,ref))hits.push({t,r,i});
      }
    }
    const title=(ref.name||ref.absolute)+' · 匹配事务';
    if(!paged.length)return choose(title,hits,describeHit,moveTransaction,{empty:'当前解码轨道内没有此寄存器的传输'});
    const dlg=modal(title,{wide:true});
    const controller=new AbortController(),status=note('正在核对各总线实例…'),picker=el('div','scope-picker');
    dlg.body.append(status,picker);dlg.show();
    let count=hits.length;
    const segments=[];
    const list=virtual(picker,j=>{
      if(j<hits.length)return btn(describeHit(hits[j]),null,()=>{dlg.close();moveTransaction(hits[j]);},'scope-option');
      const part=segments.find(b=>j>=b.first&&j<b.end);if(!part)return;
      const {t,reader}=part,i=part.items.at(j-part.first);
      const button=btn('读取传输 '+(i+1)+'…',null,()=>{
        if(reader===t.paged){dlg.close();moveTransaction({t,i});}
      },'scope-option');
      reader.read(i).then(r=>{if(r&&reader===t.paged)button.textContent=describeHit({t,r});})
        .catch(e=>{button.disabled=true;button.textContent=SF.lab.reason(e);});
      return button;
    },33);
    dlg.dialog.addEventListener('close',()=>{controller.abort();list.dispose();},{once:true});
    try{
      for(const t of paged){
        const reader=t.paged;if(!reader)continue;
        const items=await reader.find({ref},controller.signal,(n,total)=>{
          status.textContent=t.spec.instance+' · '+n.toLocaleString()+' / '+total.toLocaleString();
        });
        if(controller.signal.aborted||reader!==t.paged)return;
        segments.push({t,reader,items,first:count,end:count+items.length});count+=items.length;
      }
      if(count===1){
        const one=hits[0]||segments.find(v=>v.items.length);
        dlg.close();moveTransaction(hits[0]||{t:one.t,i:one.items.at(0)});return;
      }
      status.textContent=count?count.toLocaleString()+' 笔传输，选择实例和时刻':'当前解码轨道内没有此寄存器的传输';
      list.set(count,true);
    }catch(e){if(!controller.signal.aborted)status.textContent=SF.lab.reason(e);}
  }
  function sources(design,name){
    const parts=name.replace(/\[\d+(?::\d+)?\]$/,'').split('.'),leaf=parts.pop();
    const scope=parts.at(-1);
    const exact=new Set(design.filter(m=>m.name===scope).map(m=>m.name));
    for(const m of design)for(const inst of m.instances)if(inst.name===scope)exact.add(inst.type);
    const candidates=design.flatMap(m=>m.symbols.filter(x=>x.name===leaf).map(x=>({...x,module:m.name})));
    const matches=candidates.filter(x=>exact.has(x.module));
    return matches.length?matches:candidates;
  }
  const describe=r=>[r.instance,r.module||r.scope,r.name||r.role,SF.basename(r.path)+' '+(r.line+1),r.text?.trim()].filter(Boolean).join(' · ');
  function goto(item){
    if(wb.locked('editor')){SF.toast('源码编辑区已锁定');return;}
    return SF.codeNavigation.goto(item);
  }
  async function locateRtl(name,includeRefs=false){
    if(wave.info().origin==='desk-atlas'&&!includeRefs)return SF.deskWave.rtl(name);
    const root=project(),design=await SF.codeNavigation.summary();
    if(root!==project())return;
    return choose(name+' · 选择模块',sources(design,name),describe,async target=>{
      if(!includeRefs)return goto(target);
      const info=await SF.codeNavigation.lookup(target);
      return choose(name+' · 驱动、使用与连接',info.refs,describe,goto,{force:true});
    },{empty:'当前工程中没有可确定的声明'});
  }
  async function sourceForTransaction(t,r,explicit=false){
    if(wb.locked('editor'))return;
    if(wave.info().origin==='desk-atlas'){
      if(explicit)return SF.deskWave.rtl('atlas_top.csr_wdata');
      return;
    }
    const refs=registerRefs(t,r).map(x=>x.source).filter(x=>x?.module&&x.name);
    if(!refs.length&&explicit){
      return choose('定位参与本次传输的信号',[...t.signals],x=>x,name=>locateRtl(name,true));
    }
    if(!refs.length)return;
    const pulse=++generation,root=project();
    let design;
    try{design=await SF.codeNavigation.summary();}catch(e){if(explicit)throw e;return;}
    if(wb.locked('editor')||root!==project()||pulse!==generation||!tracks.list().includes(t))return;
    const matches=refs.flatMap(x=>design.filter(m=>m.name===x.module)
      .flatMap(m=>m.symbols.filter(y=>y.name===x.name).map(y=>({...y,module:m.name}))));
    if(!matches.length&&!explicit)return;
    return choose('寄存器的 RTL 定义',matches,describe,goto);
  }
  function fromCode(){
    const state=SF.codeDesk.current();if(!state)return;
    const name=state.value.slice(0,state.offset).match(/[\w$]*$/)[0]+state.value.slice(state.offset).match(/^[\w$]*/)[0];
    if(!name)throw Error('请将光标放在标识符上');
    const matches=wave.info().signals.filter(s=>s.name.split('.').at(-1).replace(/\[\d+\]$/,'')===name);
    if(!matches.length)return fromRegister({name});
    return choose('选择波形实例',matches,s=>s.name+' · '+s.bits+' bit',s=>{
      if(wb.locked('hdl'))return SF.toast('波形视图已锁定');
      wb.open('hdl');SF.hdl.show('wave');wave.source.showLanes([s.name]);wave.pick(s.name);
    });
  }
  wb.follow('registers',evt=>{
    const t=session(evt);
    if(evt.intent==='locate'&&t&&evt.transaction)return locateRegister(t,evt.transaction);
  });
  wb.follow('editor',evt=>{
    generation++;
    const t=session(evt);
    if(evt.intent==='locate'&&t&&evt.transaction)return sourceForTransaction(t,evt.transaction);
  });
  wave.when('details',({node,t,r})=>{
    const buttons=row(btn('定位 RTL',null,handle(()=>sourceForTransaction(t,r,true))));
    if(registerRefs(t,r).length)buttons.prepend(btn('查看寄存器',null,handle(()=>locateRegister(t,r))));
    node.append(buttons);
  });
  wave.when('menu:source',({sig,menu,item})=>{
    if(!sig)return;
    menu.append(item('转到 RTL 定义',false,handle(()=>locateRtl(sig.name))),
      item('查看驱动、使用和实例连接',false,handle(()=>locateRtl(sig.name,true))));
  });
  wb.provide('editor',()=>SF.codeDesk.current()?[{id:'code.wave',label:'在波形或事务中定位',glyph:'hdl',action:handle(fromCode),
    disabled:!wave.info().count,reason:'请先打开或采集波形'}]:[]);
  SF.debugLink={fromCode,fromRegister,locateRtl,sources};
})(window.SF);
