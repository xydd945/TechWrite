/* State charts, observed transitions and trace anomaly navigation. */
(function(SF){
  'use strict';
  const {wb,el,row,btn,note,label,field,handle,reason,modal,signalField,virtual}=SF.lab;
  const w=SF.scope,model=SF.fsmData,id='lab-fsm';
  const machines=new Map(),creating=new Map(),samples=new Map();
  let ui=null,active='',current=0n,serial=0,trigger=0,mode='states',timer=0,focus=0;
  const show=()=>wb.open(id,{referencePanel:'hdl',direction:'below'});
  const issue=e=>{if(e?.name!=='AbortError'){if(ui){ui.status.textContent=reason(e);ui.status.dataset.error='true';}else SF.toast(reason(e));}};
  const safe=fn=>handle(fn,issue);
  const clock=t=>w.info().seconds&&BigInt(t)<9007199254740992n?SF.traceData.scaled(Number(t),w.info().seconds):String(t)+' '+w.info().unit;
  const now=()=>w.info().base+BigInt(Math.round(w.cursor()));
  const selected=()=>machines.get(active);
  const textFor=(reading,raw)=>{
    const {pin,byCode}=reading;
    const width=reading.bits;
    if(raw==null)return null;
    const word=typeof raw==='string'?SF.traceData.bits(raw,width):Array.from(raw,x=>x===1?'1':x===0?'0':x==='z'?'z':'x').reverse().join('');
    return byCode.get(word)||null;
  };
  function release(pin){
    creating.get(pin)?.abort();creating.delete(pin);
    machines.get(pin)?.close();machines.delete(pin);samples.delete(pin);
    if(active===pin)active=machines.keys().next().value||'';
    draw();w.paintSoon();wb.refresh();
  }
  function clear(){
    if(!machines.size&&!creating.size)return;
    serial++;trigger++;clearTimeout(timer);timer=0;samples.clear();active='';
    for(const ctl of creating.values())ctl.abort();
    for(const m of machines.values())m.close();
    machines.clear();creating.clear();draw();w.paintSoon();
  }
  async function define(pin,definition,threshold=0n,open=true){
    const record=w.info(),s=record.signals.find(x=>x.name===pin);
    if(!s)throw Error('请指定已记录的状态信号');
    if(open)show();
    const own=serial,controller=new AbortController();
    creating.get(pin)?.abort();creating.set(pin,controller);
    const job=SF.jobs.start({title:'状态机分析',stage:'建立状态事件索引',panel:id,file:pin,owner:'state.'+pin,
      cancel:()=>controller.abort(),locate:show});
    try{
      const m=await SF.fsmSource.open(pin,definition,threshold,controller.signal,(processed,total)=>job.update({processed,total,unit:'刻度'}));
      if(own!==serial||controller.signal.aborted||record.id!==w.info().id){m.close();throw new DOMException('分析已取消','AbortError');}
      m.bits=s.bits;
      machines.get(pin)?.close();machines.set(pin,m);
      if(!active||open){active=pin;focus=0;}
      job.done();w.paintSoon();draw();
      await updateTime(now(),true);
      return m;
    }catch(e){
      if(e.name==='AbortError')job.invalidate('记录已切换');else{job.fail(e);issue(e);}
      throw e;
    }finally{if(creating.get(pin)===controller)creating.delete(pin);}
  }
  async function gotoTime(pin,tick){
    if(tick==null)throw Error('本次波形中没有记录这次状态或转移');
    if(wb.locked('hdl')){wb.status('波形视图已锁定');return;}
    wb.open('hdl');SF.hdl.show('wave');w.source.showLanes([pin]);
    const t=Number(tick-w.info().base);
    if(w.info().native&&(!Number.isSafeInteger(t)||t<0)){
      const src=SF.traceNative.active();
      await SF.traceNative.absoluteWindow(tick-24n<src.first?src.first:tick-24n,tick+24n>BigInt(src.progress.last)?BigInt(src.progress.last):tick+24n);
    }else w.source.locate(t);
    w.setTime(Number(tick-w.info().base));w.pick(pin);
  }
  function source(ref,tick){
    if(!ref)return gotoTime(active,tick);
    if(wb.locked('editor')){wb.status('源码视图已锁定');return;}
    return SF.codeNavigation.goto(ref);
  }
  function edgeSource(edge){
    if(edge.expected.length===0)return gotoTime(active,edge.first);
    if(edge.expected.length===1)return source(edge.expected[0].loc);
    const dlg=modal('选择转移条件',{text:'同一对状态存在不同条件，单看状态序列无法确定实际分支。'});
    for(const e of edge.expected)dlg.body.append(btn(e.guard,null,safe(()=>{dlg.close();return source(e.loc);}),'lab-hit'));
    dlg.show();
  }
  function inspect(s){
    const m=selected();if(!m)return;
    const isEdge=s.key!=null;
    const title=isEdge?pair(m,s):s.name;
    const fields=isEdge?{'转移次数':s.count,'源码条件':s.expected.map(e=>e.guard).join(' / ')||'仅实际记录'}:
      {'访问次数':s.count,'编码':s.code??'未定义','驻留时间':clock(s.dwell)};
    if(s.first!=null)fields['首次出现']=clock(s.first);
    wb.inspect({source:id,kind:isEdge?'状态转移':'状态',title,fields,signals:[m.pin],
      actions:[{label:'定位波形',action:safe(()=>gotoTime(m.pin,s.first))},{label:'定位 RTL',action:safe(()=>isEdge?edgeSource(s):source(s.loc,s.first))}]});
    ui.detail.textContent=[title,...Object.values(fields)].join(' · ');
    if(!isEdge&&m.summary.states.length>14){focus=s.id;graph();}
  }
  const pair=(m,s)=>m.summary.states.find(v=>v.id===s.from)?.name+' → '+m.summary.states.find(v=>v.id===s.to)?.name;
  function graph(){
    const m=selected();if(!ui||!m)return;
    ui.tint=SF.fsmGraph.draw(ui.map,m,{goto:safe(source),select:inspect,edge:safe(edgeSource),pivot:focus});
    ui.tint(m.current);
  }
  function labels(m){
    const current=m.current;
    if(!current)return '—';
    return (current.previous?current.previous.name+' → ':'')+current.name;
  }
  function tint(){
    if(!ui)return;
    for(const [pin,place] of ui.cards){
      const m=machines.get(pin);
      if(!m)continue;
      place.textContent=labels(m);
    }
    const m=selected();if(!m)return;
    const c=m.current;
    ui.tint?.(c);
    ui.stamp.textContent=clock(current)+(c?'  ·  '+c.name+'  ·  已停留 '+clock(c.elapsed):'  ·  未记录');
    ui.commands.disabled=!c;
    ui.list.refresh();
  }
  async function updateTime(tick,force=false){
    if(!machines.size||!force&&wb.locked(id))return;
    const t=BigInt(tick),ticket=++trigger;
    const entries=[...machines.values()];
    const values=await Promise.all(entries.map(m=>m.time(t)));
    if(ticket!==trigger)return;
    current=t;
    entries.forEach((m,i)=>m.current=values[i]);
    tint();w.paintSoon();
  }
  function listRow(i){
    const m=selected();if(!m)return;
    const item=el('button','fsm-line');
    item.type='button';
    if(mode==='alerts'){
      item.textContent='读取记录…';
      m.anomaly(i).then(v=>{
        if(!v)return;
        item.replaceChildren(el('code','',clock(v.at)),el('strong','',v.title),el('code','',v.run.code));
        item.title=v.title+' · '+clock(v.at);
        item.onclick=()=>{if(ui)ui.detail.textContent=v.title+' · '+v.run.name+' · '+v.run.code;};
        item.ondblclick=safe(()=>gotoTime(m.pin,v.at));
      }).catch(issue);
      return item;
    }
    const state=mode==='states',s=state?m.summary.states[i]:m.summary.edges[i];
    if(!s)return;
    const title=state?s.name:pair(m,s);
    const meaning=state?clock(s.dwell):s.expected.map(e=>e.guard).join(' / ')||'仅记录';
    const mark=state?s.code!=null?'0x'+BigInt(s.code).toString(16).toUpperCase():'?':s.expected.length?'RTL':'波形';
    item.classList.toggle('is-observed',s.count>0);
    item.classList.toggle('is-current',state?s.id===m.current?.id:s.from===m.current?.previous?.id&&s.to===m.current?.id);
    item.append(el('small','',mark),el('strong','',title),el('span','',meaning),el('code','',s.count.toLocaleString()+' 次'));
    item.title=[title,meaning,s.count?'双击定位源码或首次记录':'未观察到'].join(' · ');
    item.onclick=()=>inspect(s);
    item.ondblclick=safe(()=>state?source(s.loc,s.first):edgeSource(s));
    item.onkeydown=e=>{if(e.key==='Enter')item.ondblclick();};
    return item;
  }
  function draw(){
    if(!ui)return;
    const m=selected();ui.cards.clear();ui.tabs.replaceChildren();
    ui.empty.hidden=!!m;ui.main.hidden=ui.info.hidden=ui.modes.hidden=ui.detail.hidden=!m;
    if(!m){ui.map.replaceChildren();ui.list.set(0);ui.status.textContent='';return;}
    for(const machine of machines.values()){
      const button=btn(machine.pin,null,()=>{active=machine.pin;focus=0;draw();
        if(!wb.locked('hdl'))w.source.showLanes([machine.pin]);
      },'fsm-tab');
      button.setAttribute('aria-pressed',String(machine===m));
      const status=el('strong','',labels(machine));
      button.replaceChildren(el('small','',machine.pin),status);
      ui.cards.set(machine.pin,status);ui.tabs.append(button);
    }
    const {summary:s,definition:d}=m;
    const code={binary:'二进制',onehot:'独热码',gray:'格雷码',custom:'自定义'}[d.encoding];
    ui.count.textContent=[code,s.expected?'转移 '+s.covered+' / '+s.expected:'未指定 RTL 转移',s.alerts.toLocaleString()+' 个提示'].join(' · ');
    const entries={states:['状态',s.states.length],edges:['转移',s.edges.length],alerts:['异常',s.alerts]};
    ui.modes.replaceChildren();
    for(const [key,[title,n]] of Object.entries(entries)){
      const toggle=btn(title+' '+n,null,()=>{mode=key;draw();});
      toggle.setAttribute('aria-pressed',String(mode===key));ui.modes.append(toggle);
    }
    ui.detail.textContent='单击预览，双击定位 RTL 或首次观测时间';
    ui.list.set(entries[mode][1],true);
    ui.status.textContent=(d.notes?.length?d.notes.join(' · ')+'。':'')+'按源和目标状态对统计，未观察到不代表不可达。';
    ui.status.dataset.error='false';
    graph();tint();wb.refresh();
  }
  function configure(pin=active||w.names()[0],preset=null){
    if(!w.info().count)throw Error('请先打开波形或启动采样');
    const signals=w.info().signals;
    const candidate=pin||signals.find(s=>/(?:state|fsm)(?:_q)?$/i.test(s.name))?.name;
    const prior=machines.get(candidate),def=preset||prior?.definition;
    const control=signalField('状态信号',candidate,signals);
    const kind=field('编码方式',def?'custom':'binary',[['custom','编码 = 状态名'],['binary','自然二进制'],['onehot','独热码'],['gray','格雷码']]);
    const data=field('状态表',def?def.states.map(s=>s.code+' = '+s.name).join('\n'):'IDLE\nRUN\nDONE',null,{rows:7,spellcheck:false});
    const limit=field('停留提示阈值 · 原始刻度',String(prior?.threshold??0),null,{inputMode:'numeric'});
    const initial=data.value;
    const dlg=modal('状态机解码',{text:'每行一个状态。自动编码按输入顺序赋值，自定义可用 2、0b10 或 0x2。停留阈值填 0 可关闭。',apply:'解码状态',submit:()=>{
      const signal=signals.find(s=>s.name===control.input.value);if(!signal)throw Error('请选择有效的信号');
      const config=def&&data.value===initial&&kind.value==='custom'&&signal.name===candidate?def:model.manual(data.value,signal.bits,kind.value);
      if(!/^\d+$/.test(limit.value))throw Error('请输入非负整数阈值');
      define(signal.name,config,BigInt(limit.value)).catch(issue);
    }});
    dlg.body.append(control.control,row(label(kind),label(limit)),label(data),note('手工改写状态表会解除原始 RTL 转移绑定。'));
    dlg.show(control.input);
  }
  async function discover(){
    const stamp=w.info().id,signals=w.info().signals;
    if(!signals.length)throw Error('请先打开状态信号');
    const definitions=await SF.codeNavigation.machines(),design=await SF.codeNavigation.summary();
    if(stamp!==w.info().id)return;
    const items=model.candidates(design,definitions,signals);
    if(!items.length)throw Error('当前工程未识别到可匹配的状态声明，请手动添加映射');
    const frequency=new Map();
    for(const m of items)frequency.set(m.pin,(frequency.get(m.pin)||0)+1);
    const checks=[];
    const threshold=field('停留提示阈值 · 原始刻度','0',null,{inputMode:'numeric'});
    const dlg=modal('从 RTL 识别状态机',{wide:true,text:'检查实例路径和编码后再确认。完整匹配的实例默认勾选，请勿将同一信号绑定给多种定义。',apply:'识别所选实例',submit(){
      if(stamp!==w.info().id)throw Error('波形已改变');
      const chosen=items.filter((_,i)=>checks[i].checked);
      if(!chosen.length)throw Error('请选择状态机');
      if(!/^\d+$/.test(threshold.value))throw Error('请指定非负刻度');
      if(new Set(chosen.map(s=>s.pin)).size!==chosen.length)throw Error('同一信号有多个候选定义，请逐项确认');
      show();
      safe(async()=>{
        for(const m of chosen){
          if(w.info().id!==stamp)return;
          await define(m.pin,m.definition,BigInt(threshold.value),false);
        }
        if(!wb.locked('hdl'))w.source.showLanes(chosen.map(m=>m.pin));
      })();
    }});
    for(const item of items){
      const line=el('label','fsm-choice'),definition=item.definition;
      const checkbox=field(item.pin,item.match&&frequency.get(item.pin)===1,null,{type:'checkbox'});
      checks.push(checkbox);
      const detail=el('div');
      detail.append(el('code','',item.pin),note([definition.module,definition.encoding,definition.states.map(v=>v.name).join(' / '),
        item.match?'实例匹配':'仅名称匹配'].join(' · ')));
      line.append(checkbox,detail);dlg.body.append(line);
    }
    dlg.body.append(label(threshold));dlg.show(checks[0]);
  }
  async function example(){
    w.open(SF.samples.atlas());
    await define('atlas_top.u_lane.state',model.example(),80n);
    w.source.showLanes(['atlas_top.u_lane.state']);w.setTime(230);
    await updateTime(230n);
  }
  function sample(time){
    if(!machines.size||w.info().offline)return;
    for(const m of machines.values()){
      const raw=w.source.latest(m.pin);if(!raw)continue;
      let list=samples.get(m);if(!list)samples.set(m,list=[]);
      list.push([time,raw]);
    }
    if(!timer)timer=setTimeout(flush,100);
  }
  async function flush(){
    timer=0;
    const own=serial,sets=[...samples];samples.clear();
    for(const [m,rows] of sets){
      if(!rows.length||own!==serial||machines.get(m.pin)!==m)continue;
      try{m.summary=await m.append(rows);}catch(e){issue(e);}
    }
    if(own===serial&&!wb.locked(id)){draw();await updateTime(BigInt(Math.round(w.info().to)));}
  }
  function redraw(){
    for(const m of machines.values())define(m.pin,m.definition,m.threshold,false).catch(issue);
  }
  function mount(node,{signal}){
    const tabs=el('div','fsm-tabs'),map=el('div','fsm-graph');
    const count=el('span',''),stamp=el('code','');
    const commands=btn('定位当前',null,safe(()=>gotoTime(active,selected()?.current?.at)));
    const info=row(stamp,count,commands,btn('移除',null,()=>release(active)));info.classList.add('fsm-info');
    const states=el('div','fsm-rows'),list=virtual(states,listRow,34),main=el('div','fsm-main'),right=el('section','fsm-right');
    const modes=el('div','fsm-modes'),detail=el('div','fsm-detail'),status=note('');
    right.append(modes,states,detail);main.append(map,right);
    const empty=el('div','fsm-empty');
    empty.append(el('strong','','状态机分析'),note('从 RTL 确认实例与编码，或为离线记录添加状态名。'),
      row(btn('识别 RTL…',null,safe(discover),'wb-accent'),btn('手动映射…',null,safe(()=>configure())),
        btn('加载模拟状态',null,safe(confirmExample))));
    node.append(tabs,info,empty,main,status);
    ui={tabs,info,main,map,count,stamp,commands,list,modes,detail,empty,status,cards:new Map()};
    signal.addEventListener('abort',()=>{list.dispose();ui=null;},{once:true});draw();
  }
  function confirmExample(){
    const dlg=modal('载入状态机示例',{text:'用 Atlas 模拟波形替换当前记录。请先保留需要的编辑。',apply:'载入',submit:()=>{example().catch(issue);}});
    dlg.show();
  }
  function actions(){
    const present=!!w.info().count;
    const capable=SF.simSession?.capability?.('breakpoint')&&!w.info().offline;
    return [
      {id:'state.scan',label:'从 RTL 识别状态机…',action:safe(discover),glyph:'search',core:1,disabled:!present,reason:'请先打开波形'},
      {id:'state.map',label:'编辑状态映射…',action:safe(()=>configure()),glyph:'tune',core:2,disabled:!present,reason:'请先打开波形'},
      {id:'state.time',label:'定位本次状态进入时刻',action:safe(()=>gotoTime(active,selected()?.current?.at)),glyph:'zoom',core:3,disabled:!selected()?.current,reason:'当前时刻未记录状态'},
      {id:'state.break',label:'设置状态条件断点…',action:safe(()=>SF.simSession.stateBreak(selected())),glyph:'pause',core:capable?4:0,
        disabled:!capable||!selected(),reason:!capable?'需要支持条件暂停的仿真会话':'请确认状态机'},
      {id:'state.example',label:'载入状态机模拟示例',glyph:'hdl',action:confirmExample},
      {id:'state.close',label:'移除当前状态机',action:()=>release(active),disabled:!selected(),reason:'没有状态机'}
    ];
  }
  wb.define({id,title:'状态机 · FSM',group:'data',glyph:'hdl',mount,actions,onClose(){
    setTimeout(()=>{if(!SF.screens?.has(id)&&!SF.dock.isPanelOpen(id))clear();},0);
  }});
  wb.provide('hdl',()=>[{id:'wave.fsm',label:'分析状态机…',action:show,glyph:'hdl'}]);
  w.when('bind',clear);
  w.when('time',t=>updateTime(w.info().base+BigInt(Math.round(t))));
  w.when('change',redraw);w.when('indexed',redraw);w.when('sample',sample);
  w.when('overlay',ctx=>{
    if(!selected()?.current||wb.locked('hdl'))return;
    const t=Number(current-w.info().base);
    if(t<ctx.v.a||t>ctx.v.b)return;
    const x=ctx.labelW+(t-ctx.v.a)*ctx.dx;
    w.svg(ctx.svg,'line',{x1:x,x2:x,y1:ctx.top,y2:ctx.H,'pointer-events':'none',
      'stroke-dasharray':'3 4',stroke:'var(--term-ochre)','stroke-width':1.3,opacity:.85});
  });
  w.when('menu:analysis',({menu,item,sig})=>{
    if(!sig)return;
    menu.append(item('添加状态映射…',false,safe(()=>configure(sig.name))));
  });
  document.addEventListener('sf:view-lock',e=>{if(e.detail.panel===id&&!e.detail.locked)updateTime(now()).catch(issue);});
  document.addEventListener('sf:workspace-changed',clear);
  SF.fsm={define,example,configure,discover,release,list:()=>[...machines.values()],selected,show,clear,updateTime,
    label:(s,raw)=>{const m=s&&machines.get(s.name);return m?textFor(m,raw):null;}};
})(window.SF);
