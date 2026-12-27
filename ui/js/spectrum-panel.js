(function(SF){
  'use strict';
  const {wb,el,btn,row,note,handle,reason,download}=SF.lab;
  const w=SF.scope,calc=SF.spectralEngine,setup=SF.spectralSetup;
  const {chart,format,hz,bin,colors,db}=SF.spectralChart;
  const id='lab-spectrum',state={lines:[],markers:[],active:null,zoom:null,units:'db',span:135,harmonics:true};
  const current=()=>state.lines.find(r=>r.id===state.active)||state.lines.at(-1);
  let ui,request,error='',timer=0,nextColor=0,version=0;
  const show=()=>wb.open(id,{referencePanel:'hdl',direction:'below'});
  function announce(e){
    if(e?.name==='AbortError')return;
    error=reason(e);if(ui){ui.status.textContent=error;ui.status.dataset.error='true';}
  }
  async function remove(line,sync=true){
    if(!line)return;
    const index=state.lines.indexOf(line);if(index<0)return;
    state.lines.splice(index,1);
    if(line.id===state.active)state.active=state.lines.at(-1)?.id;
    state.markers=state.markers.filter(m=>m.id!==line.id);
    if(!state.lines.length)state.zoom=null;
    if(sync)render();
    return calc.release(line.id);
  }
  function stop(){
    clearTimeout(timer);
    if(request){request.controller.abort();request.job.invalidate('已停止频谱分析');request=null;}
    version++;
  }
  function clear(){
    stop();const old=state.lines.slice();
    state.zoom=state.active=null;state.markers=[];error='';
    old.forEach(s=>remove(s,false));render();
  }
  function full(){
    state.zoom=null;ui?.chart.schedule();
  }
  function setActive(line){
    if(!line)return;
    state.active=line.id;line.hidden=false;render();
  }
  async function run(config,{overlay=false,replace=null,background=false}={}){
    if(!SF.api.available)throw Error('频谱分析需要桌面程序');
    if(!background)show();
    stop();error='';
    const v=version,controller=new AbortController();
    const entry=request={controller,config};
    const job=entry.job=SF.jobs.start({owner:'spectrum.'+v,title:'频谱分析',stage:'准备样本',file:config.name||config.channels?.[0]?.name||'采样',
      panel:id,cancel:()=>{controller.abort();if(request===entry){request=null;version++;render();}},
      retry:()=>run(config,{overlay,replace}),locate:show});
    render();
    try{
      const line=await calc.compute(config,controller.signal,job);
      if(v!==version||controller.signal.aborted){
        await calc.release(line.id);throw new DOMException('已取消','AbortError');
      }
      const index=state.lines.indexOf(replace);
      line.color=index>=0?replace.color:!overlay||!state.lines.length?colors[0]:colors[(++nextColor)%colors.length];
      line.sourceId=w.info().id;
      if(index>=0){
        state.lines[index]=line;calc.release(replace.id);
        state.markers=state.markers.filter(m=>m.id!==replace.id);
        if(state.active===replace.id)state.active=line.id;
      }else{
        if(!overlay){state.lines.slice().forEach(r=>remove(r,false));state.markers=[];nextColor=0;}
        state.lines.push(line);state.active=line.id;state.zoom=null;
      }
      job.done();return line;
    }catch(e){
      if(e.name==='AbortError')job.invalidate('频谱已关闭');
      else{job.fail(e);if(request===entry)announce(e);}
      throw e;
    }finally{
      if(request===entry){request=null;render();}
    }
  }
  function mark(frequency){
    const line=current();if(!line)return;
    if(line.hidden)throw Error('当前频谱已隐藏');
    return calc.point(line,frequency).then(p=>{
      if(!p||!state.lines.includes(line))return;
      state.markers.push({...p,id:line.id,color:line.color});
      wb.status(hz(p.hz,9)+' · '+format(p.amplitude,7)+' · '+format(db(p.amplitude),5)+' dB');
      render();
      return p;
    });
  }
  function peak(rank=0){
    const line=current();if(!line)return;
    const k=rank?line.info.peaks[rank]:line.info.peak;
    if(k==null)throw Error('未检测到明确峰值');
    const at=bin(line,k);
    const span=Math.max((state.zoom?.[1]-state.zoom?.[0]||line.info.rate)*.04,line.info.step*12);
    ui?.chart.zoom(at-span,at+span);
    return mark(at);
  }
  function showSource(config={}){
    const entry=current();
    if(!config.name&&entry?.config&&entry.sourceId===w.info().id)return setup.setup(null,entry.config,!!config.overlay);
    return setup.setup(config.name,null,!!config.overlay);
  }
  function example(iq=true){
    const data=SF.sampleData.fixture({iq});
    w.open(data);
    for(const pin of data.signals)if(pin.bits>1)Object.assign(SF.hdl.laneOpts(pin.name),{analog:true,radix:'signed',height:56});
    SF.hdl.setWaveView(0,Math.min(data.to,1200));
    const spec=setup.defaults('adc.tdata');
    if(iq)spec.channels.push(SF.sampleData.channel(data.signals,'adc.q','','signed'));
    spec.settings.length=2048;
    return run(spec);
  }
  function confirm(){
    const d=SF.lab.modal('载入条件采样示例',{apply:'载入并分析',text:'用确定性 ADC 波形替换当前记录，包含 AXI 反压、基波、二次谐波和已知杂散。请先保留需要的记录。',submit:()=>{example().catch(announce);}});
    d.show();
  }
  async function exportFile(){
    const line=current();if(!line)return;
    const name='DigWriter-Spectrum-'+String(line.info.count)+'.csv';
    let sink,job;const controller=new AbortController();
    try{
      if(typeof window.showSaveFilePicker==='function'){
        const file=await window.showSaveFilePicker({suggestedName:name,types:[{description:'频谱 CSV',accept:{'text/csv':['.csv']}}]});
        sink=await file.createWritable();
      }
      job=SF.jobs.start({title:'导出频谱',file:name,panel:id,owner:'fft-export',cancel:()=>controller.abort()});
      const pieces=[];
      for await(const part of calc.exportCsv(line,controller.signal,(processed,total)=>job.update({processed,total,unit:'点'}))){
        if(sink)await sink.write(part);else pieces.push(new Blob([part]));
      }
      if(controller.signal.aborted)throw new DOMException('已取消','AbortError');
      if(sink)await sink.close();
      else download(name,new Blob(pieces,{type:'text/csv;charset=utf-8'}));
      job.done();
    }catch(e){
      if(sink)await sink.abort().catch(()=>{});
      if(e.name==='AbortError'){job?.invalidate('已取消');return;}
      job?.fail(e);throw e;
    }
  }
  function stats(line,node){
    const {info}=line,m=info.metrics;
    const ranges=[['SNR',m.snr,'dB','基波功率与非谐波噪声功率之比'],['SFDR',m.sfdr,'dBc','最大非基波谱线与主峰间的幅度差'],
      ['THD',m.thd,'dBc','谐波功率与基波功率之比，使用负分贝表示'],['SINAD',m.sinad,'dB','基波与噪声及失真之比'],
      ['ENOB',m.enob,'bit','由 SINAD 折算，假定满幅正弦输入']];
    const measurements=[['主峰',info.peak==null?'—':hz(bin(line,info.peak),6),'','最强非直流分量，或指定基波'],...ranges];
    for(const [key,value,unit,tip] of measurements){
      const cell=el('div','freq-reading');
      const v=typeof value==='string'?value:value==null?'—':value.toFixed(2);
      cell.append(el('small','',key),el('strong','',v));
      if(unit&&value!=null)cell.append(el('span','',unit));
      cell.title=tip;node.append(cell);
    }
  }
  function render(){
    if(!ui)return;
    const line=current(),{legend,metrics,place,plot,status,markers,tools,aside}=ui;
    legend.replaceChildren();metrics.replaceChildren();markers.replaceChildren();
    const btnTask=(name,fn)=>btn(name,null,handle(fn,announce),'freq-button');
    for(const data of state.lines){
      const item=el('div','freq-pill');
      item.classList.toggle('is-active',line===data);
      item.style.setProperty('--series',data.color);
      const enabled=btn(data.hidden?'显示频谱':'隐藏频谱',null,()=>{data.hidden=!data.hidden;render();},'freq-toggle');
      enabled.textContent='';enabled.setAttribute('aria-pressed',String(!data.hidden));
      const kind=data.info.complex?'I/Q':'实数';
      const windowType=setup.labels.find(x=>x[0]===data.config?.settings.window);
      const title=btn([data.title,kind,windowType?.[1]].filter(Boolean).join(' · '),null,()=>setActive(data),'freq-name');
      title.title=data.title+' · '+hz(data.info.rate)+' · '+data.info.count.toLocaleString()+' 点';
      item.append(enabled,title,btn('移除频谱','close',()=>remove(data),'freq-remove'));
      legend.append(item);
    }
    place.hidden=!!line;plot.hidden=tools.hidden=aside.hidden=!line;
    if(!line){
      place.replaceChildren(el('strong','','选择波形或采样数据'),note('从总线有效握手、时钟边沿或固定间隔取样，支持实数和复数 IQ。'),
        row(btnTask('选择信号…',()=>showSource()),btnTask('载入 ADC 示例',confirm)));
    }else{
      const i=line.info;
      stats(line,metrics);
      tools.replaceChildren(
        btnTask('新建…',()=>showSource({name:w.names()[0]})),btnTask('叠加…',()=>showSource({overlay:true})),
        btnTask(state.units==='db'?'切到线性':'切到 dB',()=>{state.units=state.units==='db'?'linear':'db';render();}),
        btnTask('寻峰',()=>peak()),btnTask('全览',full),
        el('span','freq-summary',i.count.toLocaleString()+' 样本  ·  '+i.points.toLocaleString()+' 点  ·  Δf '+hz(i.step,5)));
      const chip=el('span','freq-format',(i.complex?'IQ':'实数')+' · '+hz(i.rate)+' · '+(setup.labels.find(a=>a[0]===line.config?.settings.window)?.[1]||'FFT'));
      aside.replaceChildren(chip,el('span','', '合并 ±'+i.metrics.guard+' 点'));
      if(i.precision)aside.append(el('span','freq-caution','超 53 位 · 低位可能舍入'));
      if(i.metrics.crowded)aside.append(el('span','freq-caution','谐波窗重叠 · ADC 指标仅供参考'));
      if(line.config?.follow)aside.append(el('span','freq-caution','跟随测量游标'));
      if(state.markers.length){
        state.markers.forEach((m,k)=>{
          const pin=btnTask('M'+(k+1)+'  '+hz(m.hz,7)+'  '+(state.units==='db'?format(db(m.amplitude))+' dB':format(m.amplitude))+'  ×',
            ()=>{state.markers.splice(k,1);render();});
          pin.title='移除此游标';pin.style.setProperty('--series',m.color);markers.append(pin);
        });
        if(state.markers.length>=2){
          const [a,b]=state.markers.slice(-2);
          markers.append(el('code','','Δ '+hz(Math.abs(b.hz-a.hz),7)));
        }
      }
    }
    markers.hidden=!state.markers.length;
    status.textContent=error||(request?'正在获取样本并计算频谱…':line?
      '单击添加游标 · 拖动缩放 · Shift 拖动平移 · 双击全览':'');
    status.dataset.error=String(!!error);status.hidden=!status.textContent;
    ui.chart.schedule();wb.refresh();
  }
  function mount(node,{signal}){
    const tools=el('div','freq-controls'),place=el('div','freq-empty'),plot=el('div','freq-plot');
    const legend=el('div','freq-legend'),metrics=el('div','freq-readings'),markers=el('div','freq-pins');
    const status=note(''),aside=el('div','freq-meta');
    node.append(tools,legend,place,plot,markers,metrics,aside,status);
    ui={legend,tools,place,plot,markers,metrics,status,aside,chart:chart(plot,state,{
      inspect:handle(mark,announce),changed:()=>wb.refresh(),report:announce})};
    signal.addEventListener('abort',()=>{ui?.chart.dispose();ui=null;},{once:true});
    render();
  }
  const actions=()=>{
    const inactive=!current(),missing=!w.info().count;
    const item=(id,label,fn,glyph,rank)=>({id:'fft.'+id,label,glyph,core:rank,action:handle(fn,announce),
      disabled:inactive,reason:'请先生成频谱'});
    return [
      {id:'fft.configure',label:'采样与频谱设置…',glyph:'tune',core:1,action:handle(()=>showSource(),announce),disabled:missing,reason:'请先打开波形'},
      {id:'fft.example',label:'载入 ADC 条件采样示例',glyph:'hdl',core:missing?2:0,action:confirm},
      item('compare','叠加频谱…',()=>showSource({overlay:true}),'add',2),
      item('peak','定位基波',()=>peak(),'zoom',3),item('fit','全览频谱',full,'hdl',4),
      item('csv','导出完整频谱 CSV…',exportFile,'files',5),
      {...item('harmonics','标记谐波',()=>{state.harmonics=!state.harmonics;render();}),checked:state.harmonics},
      item('zoom','放大频谱',()=>ui?.chart.around(.5)),item('out','缩小频谱',()=>ui?.chart.around(2)),
      item('range','切换动态范围 · '+state.span+' dB',()=>{state.span=state.span===135?180:state.span===180?80:135;render();}),
      item('markers','清除频谱游标',()=>{state.markers=[];render();}),
      item('clear','关闭所有频谱',clear)
    ];
  };
  function reopen(){
    if(wb.locked(id)||!w.info().count)return;
    const source=current();
    if(!source?.config||source.sourceId!==w.info().id)return;
    const range=source.config.follow?SF.measures.book().frequency():null;
    if(source.config.follow&&!range)return;
    const config={...source.config,...range&&{from:String(range.from),to:String(range.to)}};
    stop();timer=setTimeout(()=>{
      if(state.lines.includes(source)&&!wb.locked(id))
        run(config,{replace:source,background:true}).catch(()=>{});
    },120);
  }
  w.when('change',reopen);
  w.when('measures',({fft})=>{
    const prior=current()?.config;
    if(!prior?.follow)return;
    if(!fft){prior.follow=false;render();return;}
    if(String(fft.from)!==prior.from||String(fft.to)!==prior.to)reopen();
  });
  w.when('fft-target',()=>{
    if(current()?.config&&!wb.locked(id)){current().config.follow=true;reopen();}
    else wb.status('已绑定 FFT 区间。新建频谱时使用游标对。');
  });
  w.when('bind',()=>{if(!wb.locked(id))clear();else stop();});
  document.addEventListener('sf:workspace-changed',clear);
  w.when('menu:analysis',({sig,menu,item})=>{
    if(sig)menu.append(item('分析此信号的频谱…',false,handle(()=>setup.setup(sig.name))));
  });
  wb.define({id,title:'FFT 频谱',group:'data',glyph:'hdl',mount,actions,onClose(){
    setTimeout(()=>{if(!SF.screens?.has(id)&&!SF.dock.isPanelOpen(id))clear();},0);
  }});
  wb.provide('hdl',()=>[
    {id:'wave.fft',label:'FFT 频谱分析…',action:handle(()=>showSource({name:w.names()[0]})),glyph:'scopeSpectrum',
      disabled:!w.info().count,reason:'请先采集或打开波形'},
    {id:'wave.fft.demo',label:'载入 ADC 频谱示例',action:confirm,glyph:'hdl'}
  ]);
  SF.spectrum={show,setup:setup.setup,run,mark,peak,full,example,clear,remove,current,lines:()=>state.lines.slice(),
    markers:()=>state.markers.slice(),range:()=>ui?.chart.windowOf(),exportFile,
    fromSamples:(samples,rate,name,options={})=>run({samples,complex:!!options.complex,name,settings:{rate,
      window:options.window||'hann',length:options.length||0,harmonics:5,removeDc:options.removeDc!==false}},{overlay:options.overlay})};
})(window.SF);
