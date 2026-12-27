/* Memory views never fill an unobserved cell with zero. A row is a
   contiguous set of word addresses. Large address spaces keep BigInt page
   offsets and only one small grid of actual cells on the UI thread. */
(function(SF){
  'use strict';
  const {wb,el,btn,row,label,field,options,note,virtual,handle,modal,reason,signalField,download,file}=SF.lab;
  const w=SF.scope,md=SF.memoryData,io=SF.memorySource,n=SF.traceNative;
  const panel='lab-memory',names={capture:'直接采集',write:'写入推断',missing:'未记录',import:'文件导入'};
  const min=(x,y)=>x<y?x:y,max=(x,y)=>x>y?x:y;
  let shownColumns=8,ui,model,records=[],filtered=[],selected=null,sourceId=0,request,createTask;
  let range,arrays=[],epoch=0,version=0,delay=0;
  const show=()=>wb.open(panel,{referencePanel:'hdl',direction:'below'});
  const inputTime=()=>w.info().base+BigInt(Math.round(w.cursor()));
  const state={time:'probe',prior:'none',radix:'HEX',columns:8,style:'matrix',value:'',changes:false,held:null};
  const actual=key=>key==='none'?null:key==='probe'?inputTime():SF.measures.book().point(key).t;
  function moments(){
    if(wb.locked(panel)&&state.held)return state.held;
    const at=actual(state.time),reference=actual(state.prior);
    return state.held=[at,reference];
  }
  const size=()=>BigInt(Math.min(4096,Math.max(1,Math.floor(4194304/model.width))));
  const status=(text,err=false)=>{
    if(!ui)return;
    ui.note.hidden=!text;ui.note.textContent=text;ui.note.dataset.error=String(err);
  };
  const warn=e=>{if(e?.name!=='AbortError')status(reason(e),true);};
  const times=()=>{
    const pins=Array.from(SF.measures.book().points.values(),p=>[p.id,p.id+' · '+p.t]);
    if(state.time!=='probe'&&!pins.some(([id])=>id===state.time))state.time='probe';
    if(state.prior!=='none'&&!pins.some(([id])=>id===state.prior))state.prior='none';
    if(ui){
      options(ui.time,[['probe','当前探针'],...pins],state.time);
      options(ui.reference,[['none','不对比'],...pins],state.prior);
    }
  };
  function arraysForCurrent(){
    if(sourceId!==w.info().id||w.info().stream){sourceId=w.info().id;arrays=md.directArrays(w.info().signals);}
    if(ui){
      const items=arrays.map((g,i)=>[String(i),g.name+' · '+g.width+' b']);
      const key=model?.group?arrays.indexOf(model.group):-1;
      if(key<0)items.unshift(['-',model?.label||'选择数组']);
      options(ui.source,items,String(key<0?'-':key));
    }
    return arrays;
  }
  function reset(){
    epoch++;version++;clearTimeout(delay);finding?.abort();
    request?.abort();createTask?.abort();createTask=null;
    model?.close();model=null;selected=null;records=[];filtered=[];range=null;
    Object.assign(state,{time:'probe',prior:'none',held:null,value:'',changes:false});
    if(ui){ui.value.value='';ui.changes.checked=false;times();arraysForCurrent();render();}
  }
  async function replace(build){
    opening=true;try{show();}finally{opening=false;}
    const ticket=++epoch;
    createTask?.abort();const task=createTask=new AbortController();
    const job=SF.jobs.start({owner:'memory.model',title:'存储器',panel,stage:'建立快照索引',
      cancel:()=>task.abort(),locate:show});
    const prior=model;
    status('准备存储器索引…');
    try{
      const value=await build(task.signal,(processed,total)=>job.update({stage:'扫描写端口',unit:'刻度',processed,total}));
      if(task.signal.aborted||ticket!==epoch){value.close();throw new DOMException('已取消','AbortError');}
      if(value.first==null||value.last==null){value.close();throw Error('没有可关联的地址，请检查写使能和时钟');}
      model=value;prior?.close();
      selected=null;records=[];filtered=[];state.value='';state.changes=false;state.held=null;
      if(model.source==='import'){state.prior='none';state.time='probe';}
      if(ui){ui.value.value='';ui.changes.checked=false;}
      range={lo:value.first,hi:value.last,start:value.first};
      times();arraysForCurrent();render();
      await load(true);
      job.done();return model;
    }catch(e){
      if(e.name==='AbortError'){job.invalidate('已取消');if(ticket===epoch)status('索引已取消');}
      else{job.fail(e);if(ticket===epoch)warn(e);}
      throw e;
    }finally{if(createTask===task)createTask=null;}
  }
  const direct=g=>replace(()=>io.direct(g));
  const port=p=>replace((signal,progress)=>io.fromPort(p,signal,progress));
  const imported=(data,cfg)=>replace(signal=>io.imported(data,cfg,signal));
  function refresh(){
    clearTimeout(delay);delay=setTimeout(()=>{
      if(!ui||!model||wb.locked(panel)||model.source==='import')return;
      load().catch(warn);
    },40);
  }
  async function load(jump=false){
    if(!model||!range)return;
    const [current,prior]=moments();
    const ticket=++version;
    request?.abort();const abort=request=new AbortController();
    const lo=range.start,hi=min(range.hi,lo+size()-1n);
    const next=await io.read(model,lo,hi,current,prior,abort.signal);
    if(abort.signal.aborted||ticket!==version)return;
    records=next;
    if(jump||!next.some(r=>r.address===selected))selected=next.at(0)?.address??null;
    render(jump);
  }
  function setTimes(at='probe',reference='none'){
    state.time=at;state.prior=reference;state.held=null;times();return load();
  }
  async function go(address){
    if(!model)return;
    const a=md.integer(address);
    if(a<range.lo||a>range.hi)throw Error('目标地址不在当前范围内');
    state.value='';state.changes=false;
    if(ui){ui.value.value='';ui.changes.checked=false;}
    if(!records.length||a<records[0].address||a>records.at(-1).address){
      range.start=range.lo+(a-range.lo)/size()*size();
      await load(true);
    }
    selected=a;render();
    const i=filtered.findIndex(r=>r.address===a);
    if(i>=0)ui?.list.select(Math.floor(i/state.columns));
  }
  function select(cell){
    selected=cell.address;
    if(ui){ui.list.refresh();details(cell);}
    wb.inspect({source:panel,kind:'存储单元',title:model.label+' · '+md.hex(cell.address),
      signals:cell.name?[cell.name]:[],fields:{'地址':md.hex(cell.address),'二进制':cell.value||'未记录','来源':names[cell.origin],
        '最近写入':cell.event==null?'—':String(cell.event)}});
  }
  async function locate(cell){
    if(!cell)return;
    if(wb.locked('hdl'))throw Error('波形面板已锁定');
    let target=cell.origin==='write'?cell.event:null;
    if(cell.origin==='capture'){
      const time=moments()[0];
      if(w.info().native){
        target=await n.lastRecord(cell.name,time);
      }else{
        const pins=w.snapshot([cell.name]).signal(cell.name);
        const k=SF.traceData.upper(pins.net.at,Number(time))-1;
        if(k>=0)target=BigInt(pins.net.at[k]);
      }
      if(target!=null)wb.status('仅有数组值，定位最近一次记录的变化');
    }
    if(target==null)throw Error('这个地址没有可追踪的写入或值变化');
    if(!ui||model.source==='import'||wb.locked('hdl'))return;
    wb.open('hdl');SF.hdl.show('wave');
    const pins=cell.name?[cell.name]:[model.port.address,model.port.data,model.port.enable].filter(Boolean);
    w.source.showLanes(pins);
    const t=Number(target-w.info().base);
    if(w.info().native&&(!Number.isSafeInteger(t)||t<0)){
      const session=n.active();
      await n.absoluteWindow(max(session.first,target-16n),min(BigInt(session.progress.last),target+16n));
    }else w.source.locate(t);
    w.setTime(Number(target-w.info().base));
    if(pins[0])w.pick(pins[0]);
  }
  function details(cell){
    const place=ui.details;place.replaceChildren();
    if(!cell){place.append(note('选择单元查看位串与来源，双击定位最后一次有记录的写入。'));return;}
    const format=v=>v==null?'—':md.format(v,state.radix);
    const title=el('code','',cell.name||md.hex(cell.address));
    const origin=el('span','mem-origin',names[cell.origin]);origin.dataset.kind=cell.origin;
    const value=el('strong','',format(cell.value));
    const head=row(title,origin,value);
    if(cell.previous!==undefined&&state.prior!=='none')head.append(el('span','mem-was','原值 '+format(cell.previous)));
    if(cell.event!=null&&cell.origin==='write')head.append(btn('写入于 '+SF.traceData.scaled(Number(cell.event),w.info().seconds),null,handle(()=>locate(cell),warn)));
    if(cell.origin==='capture')head.append(btn('查找值变化',null,handle(()=>locate(cell),warn)));
    if(SF.simSession?.capability?.('memoryWrite')&&model.group)head.append(btn('在线改写…',null,handle(()=>SF.simSession.editMemory(model.group,cell),warn)));
    place.append(head);
    const bits=el('code','mem-bits',cell.value?.replace(/(.{8})(?=.)/g,'$1 ')||'没有记录');
    place.append(bits);
    if(cell.uncertain!=null)place.append(note('刻度 '+cell.uncertain+' 存在无法确定地址的写入。',true));
    else if(cell.value?.includes('?'))place.append(note('? 表示缺少这部分数据。'));
  }
  const widthHint=()=>state.radix==='HEX'?Math.ceil(model.width/4):state.radix==='BIN'?model.width:Math.ceil(model.width*.302)+1;
  function memoryRow(i){
    const start=i*shownColumns,group=filtered.slice(start,start+shownColumns),line=el('div','mem-row');
    if(!group.length)return line;
    line.append(el('code','mem-address',md.hex(group[0].address)));
    for(const cell of group){
      const value=cell.value,text=value==null?'—':md.format(value,state.radix);
      const item=btn(text,null,()=>select(cell),'mem-cell');
      item.dataset.origin=cell.origin;item.dataset.address=String(cell.address);
      item.title=[cell.name||md.hex(cell.address),names[cell.origin],value?'0b'+value:'',cell.changed?'相对参考有变化':''].filter(Boolean).join(' · ');
      item.setAttribute('aria-label',item.title);
      item.setAttribute('aria-pressed',String(cell.address===selected));
      item.classList.toggle('is-changed',!!cell.changed);
      if(value&&/[^01]/.test(value))item.classList.add('has-unknown');
      else if(value&&state.style==='heat'){
        const n=value.slice(0,16);const t=parseInt(n,2)/(2**n.length-1);
        item.style.setProperty('--heat',String(5+t*53)+'%');
      }
      item.ondblclick=handle(()=>locate(cell),warn);
      item.onkeydown=e=>{
        const offset=({ArrowLeft:-1,ArrowRight:1,ArrowUp:-shownColumns,ArrowDown:shownColumns})[e.key];
        if(e.key==='Enter'&&e.ctrlKey){e.preventDefault();handle(()=>locate(cell),warn)();}
        if(offset){
          const next=cell.address+BigInt(offset);if(next<range.lo||next>range.hi)return;
          e.preventDefault();handle(async()=>{await go(next);ui?.body.querySelector('[data-address="'+next+'"]')?.focus();},warn)();
        }
      };
      line.append(item);
    }
    return line;
  }
  function render(reset=false){
    if(!ui)return;
    const open=!!model;
    ui.empty.hidden=open;ui.legend.hidden=!open;ui.grid.hidden=ui.body.hidden=ui.footer.hidden=ui.details.hidden=ui.filter.hidden=!open;
    if(!open){ui.list.set(0);ui.details.replaceChildren();status('');return;}
    ui.time.hidden=ui.reference.hidden=ui.changes.closest('label').hidden=model.source==='import';
    ui.root.style.setProperty('--memory-columns',state.columns);
    const cellWidth=Math.max(52,Math.min(196,widthHint()*7.6+24));
    const addrWidth=Math.max(90,md.hex(range.hi).length*8+21);
    ui.root.style.setProperty('--memory-cell',cellWidth+'px');ui.root.style.setProperty('--memory-address',addrWidth+'px');
    ui.grid.replaceChildren(el('span','','字地址'));
    for(let j=0;j<state.columns;j++)ui.grid.append(el('span','','+'+j.toString(16).toUpperCase()));
    const q=state.value.replace(/[_\s]/g,'').toLowerCase().replace(state.radix==='BIN'?/^0b/:/^0x/,'');
    filtered=records.filter(cell=>(!state.changes||cell.changed)&&(!q||cell.value&&md.format(cell.value,state.radix).toLowerCase().includes(q)));
    ui.grid.hidden=!!(q||state.changes);
    if(ui.grid.hidden){
      ui.root.classList.add('is-filtered');
      shownColumns=1;
      ui.root.style.setProperty('--memory-columns',1);
    }else{shownColumns=state.columns;ui.root.classList.remove('is-filtered');}
    if(!filtered.some(r=>r.address===selected))selected=filtered[0]?.address??null;
    ui.list.set(Math.ceil(filtered.length/shownColumns),reset);
    details(filtered.find(r=>r.address===selected));
    if(!ui.address.matches(':focus'))ui.address.value=md.hex(selected??range.start);
    const src=model.info?.writes,unknown=model.info?.unknownAddress;
    const lines=[names[model.source],model.width+' bit',md.hex(range.start)+' – '+md.hex(min(range.start+size()-1n,range.hi)),
      src!=null?src.toLocaleString()+' 条记录':null,state.prior==='none'?null:records.filter(c=>c.changed).length+' 处变化',unknown?unknown+' 次未知地址':null,
      model.info?.replayFrom?'后续按需重放':null];
    ui.count.textContent=lines.filter(Boolean).join(' · ');
    ui.prev.disabled=range.start<=range.lo;ui.next.disabled=range.start+size()>range.hi;
    status(filtered.length?'':'没有符合条件的单元');
    wb.refresh();
  }
  function page(delta){
    const lo=range.start+BigInt(delta)*size();
    if(lo>=range.lo&&lo<=range.hi){range.start=lo;return load(true);}
  }
  let finding;
  async function search(text){
    const data=model,start=selected==null?range.lo:selected+1n,when=moments()[0];
    const value=md.parseWord(text,data.width,/^0[xob]/i.test(text)&&state.radix!=='HEX'||/^0x/i.test(text)?'AUTO':state.radix);
    finding?.abort();const holder=finding=new AbortController();
    const task=SF.jobs.start({owner:'memory.search',panel,title:'检索内存',stage:data.label,cancel:()=>holder.abort()});
    const {lo,hi}=range;
    try{
      let address=start<=hi?await data.find(value,start,hi,when,holder.signal):null;
      if(address==null&&start>lo&&!holder.signal.aborted)address=await data.find(value,lo,min(hi,start-1n),when,holder.signal);
      if(data!==model||holder.signal.aborted||when!==moments()[0])throw new DOMException('已取消','AbortError');
      if(address!=null)await go(address);
      else status('当前取样时刻与地址范围内未找到匹配值');
      task.done();return address;
    }catch(e){if(e.name==='AbortError')task.invalidate('检索已取消');else task.fail(e);throw e;}
    finally{if(finding===holder)finding=null;}
  }
  function searchDialog(){
    const target=field('查找完整存储字',state.value,null,{placeholder:state.radix==='HEX'?'例如 0x05':state.radix});
    const dlg=modal('检索内存数据',{apply:'查找下一个',text:'从当前选择继续，至地址范围末尾后回到开头。按当前显示进制匹配完整数值。',submit:()=>{
      if(!target.value.trim())throw Error('请填写数据值');
      search(target.value.trim()).catch(warn);
    }});
    dlg.body.append(label(target));dlg.show(target);
  }
  function rangeDialog(){
    const low=field('起始字地址',md.hex(range.lo)),high=field('结束字地址',md.hex(range.hi));
    const dlg=modal('地址范围',{text:'按存储字寻址。BIN 与 COE 导出以选区起始字为零。',submit:async()=>{
      const lo=md.integer(low.value),hi=md.integer(high.value);
      if(hi<lo)throw Error('地址范围倒置');
      range={lo,hi,start:lo};await load(true);
    }});
    dlg.body.append(row(label(low),label(high)));dlg.show(low);
  }
  function portDialog(){
    const ctx=w.info(),pins=ctx.signals;
    if(!ctx.count)throw Error('请先采集或打开波形');
    const old=model?.port,guess=SF.protocolMap.guess('csr',pins).find(p=>!p.missing.length)?.mapping;
    const choose=(title,defaultName,re,bit=false,optional=false)=>signalField(title,defaultName||
      pins.find(s=>(!bit||s.bits===1)&&re.test(s.name))?.name,pins,{bit,optional});
    const address=choose('字地址',old?.address||guess?.addr,/(?:addr|address|waddr)$/i);
    const data=choose('写数据',old?.data||guess?.data,/(?:wdata|data|din)$/i);
    const name=field('存储器名称',old?.name||'写端口');
    const clock=choose('采样时钟',old?.clock||guess?.clk,/(?:clk|clock)$/i,true);
    const enable=choose('写使能',old?.enable||guess?.wr,/(?:wr|wen|we)$/i,true);
    const resetN=choose('低有效复位',old?.resetN||guess?.reset_n,/^$/i,true,true);
    const ready=choose('就绪条件',old?.ready,/^$/,true,true);
    const mask=choose('字节使能',old?.mask||guess?.strb,/^$/,false,true);
    const edge=field('时钟边沿',old?.edge||'rising',[['rising','上升沿'],['falling','下降沿']]);
    const base=field('附加基地址',old?.base||'0x0');
    const dlg=modal('按端口重建内存',{wide:true,text:'请核对同一实例的写使能、地址和数据。只有选通条件全部为 1 的边沿产生写入。掩码低位控制低字节。',apply:'生成写入索引',submit:async()=>{
      if(ctx.id!==w.info().id)throw Error('记录已切换');
      const pick=(control,bits)=>{
        const k=control.input.value.trim();if(!k)return null;
        const pin=pins.find(p=>p.name===k);
        if(!pin||bits&&pin.bits!==bits)throw Error('信号或位宽无效 · '+k);
        return k;
      };
      const def={name:name.value,clock:pick(clock,1),enable:pick(enable,1),ready:pick(ready,1),resetN:pick(resetN,1),
        address:pick(address),data:pick(data),mask:pick(mask),edge:edge.value,base:String(md.integer(base.value))};
      if(!def.data||!def.address||!def.clock||!def.enable)throw Error('请填写时钟、使能、地址与数据');
      if(def.mask)pick(mask,Math.ceil(pins.find(p=>p.name===def.data).bits/8));
      port(def).catch(warn);
    }});
    dlg.body.append(row(label(name),label(base),label(edge)),row(clock.control,enable.control,resetN.control),row(address.control,data.control),row(ready.control,mask.control));
    dlg.show(clock.input);return dlg;
  }
  function importDialog(){
    file('.hex,.mem,.ihex,.bin,.mif,.coe,.csv',input=>{
      const size=field('字宽',String(model?.width||8),null,{type:'number',min:1}),base=field('附加基地址','0');
      const endian=field('字节顺序','little',[['little','低字节在前'],['big','高字节在前']]);
      const dlg=modal('导入内存图像',{text:input.name+' · 只读快照，不修改仿真器。',submit:()=>{
        const config={width:md.validWidth(+size.value),base:String(md.integer(base.value)),endian:endian.value};
        imported(input,config).catch(warn);
      }});
      dlg.body.append(row(label(size),label(base),label(endian)));dlg.show(size);
    });
  }

  async function* chunks(data,kind,lo,hi,endian,at,signal,progress){
    const channel=io.worker(),block=BigInt(io.batchSize(data));
    const cancel=()=>channel.close();signal?.addEventListener('abort',cancel,{once:true});
    try{
      for(let a=lo;a<=hi;a+=block){
        const b=min(hi,a+block-1n);
        const rows=await io.read(data,a,b,at,null,signal);
        const chunk=await channel.request('export',{kind,rows,width:data.width,options:{endian,origin:['bin','coe'].includes(kind)?a:0n}});
        if(signal?.aborted)throw new DOMException('已取消','AbortError');
        let part=chunk;
        if(kind==='mif'){
          part=a===lo?chunk.replace(/^DEPTH = \d+;/,'DEPTH = '+(hi+1n)+';'):chunk.split('CONTENT BEGIN\n')[1];
          if(b<hi)part=part.replace(/END;\n$/,'');
        }else if(kind==='coe'){
          if(a>lo)part=part.split('memory_initialization_vector=\n')[1];
          if(b<hi)part=part.replace(/;\n$/,',\n');
        }else if(kind==='csv'&&a>lo)part=part.slice(part.indexOf('\n')+1);
        yield part;
        progress?.(Number(b-lo+1n),Number(hi-lo+1n));
      }
    }finally{channel.close();signal?.removeEventListener('abort',cancel);}
  }
  function exportDialog(){
    const format=field('文件格式','csv',['CSV','HEX','BIN','COE','MIF'].map(s=>[s.toLowerCase(),s]));
    const low=field('起始字地址',md.hex(range.start)),high=field('结束字地址',md.hex(min(range.hi,range.start+size()-1n)));
    const endian=field('二进制顺序','little',[['little','低字节在前'],['big','高字节在前']]);
    const dlg=modal('导出内存快照',{text:'默认导出当前页。CSV 可无损保留未知位和来源标记，BIN 与 COE 会把起点重定位到 0。',apply:'导出',submit(){
      const hi=md.integer(high.value),lo=md.integer(low.value),source=model,time=moments()[0];
      if(hi<lo)throw Error('地址范围倒置');
      const kind=format.value,order=endian.value,file='DigWriter-memory-'+time+'.'+kind;
      (async()=>{
        const controller=new AbortController();
        const job=SF.jobs.start({title:'内存导出',owner:'memory.export',panel,file,cancel:()=>controller.abort()});
        let sink;
        try{
          if(window.showSaveFilePicker){
            const target=await window.showSaveFilePicker({suggestedName:file});
            sink=await target.createWritable();
          }
          const parts=[];
          for await(const part of chunks(source,kind,lo,hi,order,time,controller.signal,(processed,total)=>job.update({processed,total,unit:'字'}))){
            if(sink)await sink.write(part);
            else parts.push(new Blob([part]));
          }
          if(controller.signal.aborted)throw new DOMException('已取消','AbortError');
          if(sink)await sink.close();else download(file,new Blob(parts));
          job.done();
        }catch(e){
          if(sink)await sink.abort().catch(()=>{});
          if(e?.name==='AbortError')job.invalidate('已取消');else{job.fail(e);warn(e);}
        }
      })();
    }});
    dlg.body.append(row(label(format),label(endian)),row(label(low),label(high)));dlg.show(format);
  }
  function mount(root,{signal}){
    const source=field('选择数组','',[]),time=field('快照时刻','probe',[]),reference=field('对比时刻','none',[]);
    const radix=field('显示进制',state.radix,[['HEX','十六进制'],['BIN','二进制'],['UNS','无符号'],['DEC','有符号']]);
    const columns=field('每行存储字数',String(state.columns),[1,2,4,8,16,32].map(c=>[String(c),c+' 列']));
    const heat=btn('热力图',null,()=>{state.style=state.style==='heat'?'matrix':'heat';heat.setAttribute('aria-pressed',String(state.style==='heat'));render();});
    heat.setAttribute('aria-pressed',String(state.style==='heat'));
    const address=field('跳转到地址','',null,{placeholder:'地址，如 0x40'});
    const value=field('按值筛选当前页','',null,{type:'search',placeholder:'按值筛选本页…'});
    const changes=field('仅变化',false,null,{type:'checkbox'}),checkbox=el('label','mem-toggle');
    checkbox.append(changes,'仅变化');
    const tools=row(source,btn('写端口…',null,handle(portDialog,warn)),btn('导入…',null,importDialog));
    const filter=row(time,reference,radix,columns,heat,address,value,checkbox);
    const grid=el('div','mem-head'),body=el('div','mem-grid'),legend=el('div','mem-tags');
    for(const [key,title] of Object.entries(names)){const item=el('span','',title);item.dataset.kind=key;legend.append(item);}
    const details=el('div','mem-details');
    const prev=btn('上一页',null,handle(()=>page(-1),warn)),next=btn('下一页',null,handle(()=>page(1),warn)),count=el('span','');
    const footer=row(count,prev,next,btn('范围…',null,handle(rangeDialog,warn)),btn('导出…',null,handle(exportDialog,warn)));
    const empty=el('section','mem-empty');
    empty.append(el('strong','','存储器快照'),note('选择波形中的数组，绑定写端口，或导入已有内存图像。'),
      row(btn('从写端口重建…',null,handle(portDialog,warn)),btn('载入 Atlas 示例',null,()=>w.open(SF.samples.atlas()))));
    const message=note('');
    tools.classList.add('mem-tools');filter.classList.add('mem-filter');footer.classList.add('mem-footer');
    root.append(tools,filter,legend,message,empty,grid,body,details,footer);
    const list=virtual(body,memoryRow,32);
    ui={root,body,list,source,time,reference,grid,details,legend,filter,footer,changes,columns,prev,next,address,value,count,empty,note:message};
    body.addEventListener('scroll',()=>{grid.scrollLeft=body.scrollLeft;},{passive:true,signal});
    source.onchange=handle(()=>source.value==='-'?undefined:direct(arrays[+source.value]),warn);
    time.onchange=reference.onchange=handle(()=>setTimes(time.value,reference.value),warn);
    columns.onchange=()=>{state.columns=+columns.value;render(true);};
    radix.onchange=()=>{state.radix=radix.value;render();};
    changes.onchange=()=>{state.changes=changes.checked;render(true);};
    address.onkeydown=e=>{if(e.key==='Enter')handle(()=>go(address.value),warn)();};
    value.oninput=()=>{state.value=value.value;render(true);};
    value.onkeydown=e=>{
      if(e.key==='Enter'&&value.value.trim()){e.preventDefault();handle(()=>search(value.value.trim()),warn)();}
    };
    value.title='输入筛选本页，Enter 在整个地址范围查找完整值';
    signal.addEventListener('abort',()=>{list.dispose();ui=null;},{once:true});
    times();arraysForCurrent();render();
    if(!model&&!createTask&&arrays.length&&!opening)queueMicrotask(()=>{if(!model&&!createTask&&ui)direct(arrays[0]).catch(warn);});
  }
  let opening=false;
  function bound(){
    reset();
    if(!ui||(!SF.dock?.isPanelOpen(panel)&&!SF.screens?.has(panel)))return;
    arraysForCurrent();if(arrays.length)direct(arrays[0]).catch(warn);
  }
  w.when('bind',bound);w.when('time',()=>{if(state.time==='probe')refresh();});
  w.when('measures',()=>{times();refresh();});
  w.when('change',()=>{
    if(!ui)return;
    if(model?.source==='write'){const old=state.held;port(model.port).then(()=>{if(wb.locked(panel)&&old){state.held=old;return load();}}).catch(warn);}
    else refresh();
  });
  function sync(){
    if(model?.source==='write')return port(model.port);
    return load(true);
  }
  function actions(){
    return [
      {id:'memory.port',label:'绑定写端口…',glyph:'hdl',core:1,action:handle(portDialog,warn),disabled:!w.info().count,reason:'请先采集或打开波形'},
      {id:'memory.find',label:'按值查找下一个地址…',glyph:'search',core:2,action:searchDialog,disabled:!model,reason:'没有活动快照'},
      {id:'memory.range',label:'筛选地址范围…',glyph:'tune',core:2,action:rangeDialog,disabled:!model,reason:'请先选择数据来源'},
      {id:'memory.import',label:'导入存储器图像…',glyph:'folder',core:3,action:importDialog},
      {id:'memory.export',label:'导出快照…',glyph:'files',core:4,action:exportDialog,disabled:!model,reason:'没有活动快照'},
      {id:'memory.refresh',label:'重新读取内存',glyph:'refresh',action:handle(sync,warn),disabled:!model,reason:'没有活动快照'},
      {id:'memory.clear',label:'释放内存索引',action:reset,disabled:!model,reason:'没有活动快照'}
    ];
  }
  wb.define({id:panel,title:'存储器 · MDA',group:'data',glyph:'hdl',actions,mount,onClose(){
    setTimeout(()=>{if(!SF.screens?.has(panel)&&!SF.dock.isPanelOpen(panel)){reset();}},0);
  }});
  wb.provide('hdl',()=>[{id:'wave.memory',label:'存储器快照与写入追踪',glyph:'hdl',action:show}]);
  w.when('menu:analysis',({menu,item,sig})=>{
    if(!sig||!sig.name.endsWith(']'))return;
    const g=arraysForCurrent().find(g=>g.items.some(it=>it.name===sig.name));
    if(g)menu.append(item('查看整个存储数组',false,handle(()=>direct(g),warn)));
  });
  document.addEventListener('sf:workspace-changed',reset);
  document.addEventListener('sf:view-lock',e=>{if(e.detail.panel===panel&&!e.detail.locked)refresh();});
  SF.memory={show,port,imported,direct,go,load,times:setTimes,read:()=>records.slice(),current:()=>model,
    search,locate,portDialog,chunks,reset,arrays:arraysForCurrent};
})(window.SF);
