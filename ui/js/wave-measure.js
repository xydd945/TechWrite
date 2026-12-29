/* Cursor overlays stay in the waveform's coordinate system. Moving a
   handle only redraws the overlay; it does not ask Rust for another view. */
(function(SF){
  'use strict';
  const {wb,row,el,note,label,btn,field,handle,modal,reason}=SF.lab;
  const w=SF.scope,{info,td,source,svg,host}=w;
  const {Book,exact}=SF.measureModel;
  const panel='lab-measure';
  let lastReading='';
  let book=new Book(),ui,lastFrame=null,drag=null,frame=0,generation=0,before=null;
  const palette=['#198fab','#be8425','#9660cb','#209b73','#ca5265','#5189d6'];
  const color=p=>palette[p.index%palette.length];
  const fmt=t=>info().seconds&&t<9007199254740992n?td.scaled(Number(t),info().seconds,8):String(t)+' '+info().unit;
  const absolute=t=>info().base+BigInt(Math.round(t));
  function checked(t){
    if(!info().count)throw Error('请先加载或采集信号');
    const value=exact(t),s=info().native?SF.traceNative.active():null;
    if(value<(s?s.first:absolute(info().from))||value>(s?BigInt(s.progress.last):absolute(info().to)))
      throw Error('时刻在已记录范围之外');
    return value;
  }
  function jump(id){
    const p=book.point(id);
    if(wb.locked('hdl')){SF.toast('波形视图已锁定');return;}
    wb.open('hdl');SF.hdl.show('wave');
    const local=Number(p.t-info().base);
    if(info().native&&(!Number.isSafeInteger(local)||local<0)){
      const s=SF.traceNative.active(),last=BigInt(s.progress.last);
      return SF.traceNative.absoluteWindow(p.t-32n<s.first?s.first:p.t-32n,p.t+32n>last?last:p.t+32n)
        .then(()=>w.setTime(Number(p.t-info().base)));
    }
    source.locate(local);w.setTime(local);
  }
  function create(t=absolute(w.cursor())){
    const id=book.add(checked(t));
    update(id);w.setTime(Number(book.point(id).t-info().base));return id;
  }
  function move(id,t){
    book.move(id,checked(t));update(id);
    w.setTime(Number(book.point(id).t-info().base));
  }
  function place(id,t){
    book.place(id,checked(t));update(id);w.setTime(Number(book.point(id).t-info().base));
  }
  function remove(id){book.remove(id);update();}
  function clock(a,b,config){
    if(!info().signals.some(s=>s.name===config.signal&&s.bits===1))throw Error('请选择一条一位时钟');
    const key=book.clock(a,b,config);update();return key;
  }
  function interval(a,b,lock=true){
    book.select(a,b,lock);update();return before;
  }
  function spectrum(a,b){
    book.attach(a,b);update();w.trigger('fft-target',book.frequency());
  }
  function clearSelection(){book.edit=null;update();}
  function labelPair(s){return s.a+' → '+s.b;}
  function update(id){
    const token=++generation;
    if(id&&book.points.has(id)){
      const p=book.point(id);
      lastReading=id+' · '+fmt(p.t);wb.status(lastReading);
    }
    if(book.edit){
      const {from,to}=book.edit;
      before=source.selectRange(from,to,book.edit.locked,()=>token===generation)
        .catch(e=>{if(token===generation)wb.status('编辑区间 · '+reason(e));});
    }else{source.unlockRange?.();before=Promise.resolve();}
    rerender();refresh();wb.refresh();
    w.trigger('measures',{book,point:id,fft:book.frequency(),selection:book.edit});
  }
  function replace(next){
    cancelCount();
    if(lastReading&&document.getElementById('wb-status')?.textContent===lastReading)wb.status('');
    lastReading='';
    book=next||new Book();lastFrame=null;drag=null;generation++;
    update();
  }
  w.when('bind',()=>replace());
  w.when('change',()=>{if(ui)refresh();});
  function draw(ctx){
    lastFrame=ctx;
    const {svg:node,labelW,dx,v,top,H,W}=ctx;
    node.querySelector('[data-measurements]')?.remove();
    if(!book.points.size&&!book.edit){
      if(SF.dock?.contentMode?.())SF.deskWave?.readouts(ctx,book,null);
      return;
    }
    const group=svg(node,'g',{'data-measurements':'','pointer-events':'none'});
    const x=t=>labelW+(Number(t-info().base)-v.a)*dx;
    if(book.edit){
      const a=Math.max(labelW,x(book.edit.from)),b=Math.min(W,x(book.edit.to));
      if(b>=a)svg(group,'rect',{x:a,y:top,width:Math.max(1,b-a),height:Math.max(1,H-top),fill:'var(--accent)',opacity:.073});
    }
    // Nearby markers retain their lines. Stagger the handles to preserve
    // access when multiple cursors coincide at a single bus boundary.
    const right=[];
    for(const pin of book.order()){
      const t=drag?.id===pin.id?drag.at:pin.t;
      const xx=x(t);if(xx<labelW-1||xx>W+1)continue;
      const desk=SF.dock?.contentMode?.(),full=desk&&W-labelW>310;
      const caption=pin.id+(full?'  '+fmt(t):'');
      const width=14+caption.length*7;
      const ink=desk&&pin.index<2?['var(--desk-a)','var(--desk-b)'][pin.index]:color(pin);
      const left=Math.max(labelW,Math.min(xx-width*.5,W-width));
      let r=0;while(r<4&&right[r]>left-2)r++;
      const y=(desk?6:2)+r*17;right[r]=left+width;
      const g=svg(group,'g',{'data-cursor':pin.id,class:'probe-marker',role:'button',tabindex:'0',
        'aria-label':'游标 '+pin.id+' · '+fmt(t),'pointer-events':'all'});
      svg(g,'title',{},pin.id+' · '+fmt(t)+' · 拖动调整，方向键微调，Delete 移除');
      svg(g,'line',{x1:xx,x2:xx,y1:top-4,y2:H,stroke:ink,'stroke-width':pin.id===book.active?1.7:1.25,'pointer-events':'none'});
      svg(g,'rect',{x:left,y,width,height:desk?21:16,rx:4,fill:ink});
      if(desk&&r===0)svg(g,'path',{d:'M'+(xx-4)+' 26h8L'+xx+' 37Z',fill:ink});
      svg(g,'text',{x:left+width/2,y:y+(desk?14:11.5),'text-anchor':'middle',fill:desk&&pin.index<2?'var(--desk-marker-text)':'#fff','font-size':desk?11:10.5,'font-weight':700},caption);
    }
    if(SF.dock?.contentMode?.())SF.deskWave?.readouts(ctx,book,drag);
  }
  w.when('overlay',draw);
  w.when('state',()=>{if(!info().active)lastFrame=null;});
  function rerender(){if(lastFrame)draw(lastFrame);}
  function down(e){
    const marker=e.target.closest?.('[data-cursor]');
    if(marker){
      e.preventDefault();e.stopPropagation();
      const p=book.point(marker.dataset.cursor);
      book.active=p.id;drag={id:p.id,pointer:e.pointerId,at:p.t};
      try{host.setPointerCapture(e.pointerId);}catch{}
      return true;
    }
    if(!e.altKey||e.ctrlKey||e.shiftKey||e.metaKey)return false;
    e.preventDefault();
    handle(()=>create(absolute(source.timeAt(e.clientX))))();
    return true;
  }
  host.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.pointer)return;
    e.stopImmediatePropagation();
    const t=Math.max(info().from,Math.min(info().to,source.timeAt(e.clientX)));
    drag.at=absolute(t);
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(drag){rerender();lastReading=drag.id+' · '+fmt(drag.at);wb.status(lastReading);}});
  },true);
  function end(e){
    if(!drag||e.pointerId!==drag.pointer)return;
    e.stopImmediatePropagation();const old=drag;drag=null;
    try{host.releasePointerCapture(e.pointerId);}catch{}
    if(e.type==='pointerup')handle(()=>move(old.id,old.at))();else rerender();
  }
  host.addEventListener('pointerup',end,true);host.addEventListener('pointercancel',end,true);
  host.addEventListener('lostpointercapture',end,true);
  host.addEventListener('keydown',e=>{
    const pin=e.target.closest?.('[data-cursor]')?.dataset.cursor;
    if(!pin||!['Delete','ArrowRight','ArrowLeft','Enter'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Delete')return remove(pin);
    if(e.key==='Enter')return handle(()=>jump(pin))();
    const delta=(e.key==='ArrowLeft'?-1n:1n)*(e.shiftKey?10n:1n);
    handle(()=>move(pin,book.point(pin).t+delta))();
    requestAnimationFrame(()=>host.querySelector('[data-cursor="'+pin+'"]')?.focus({preventScroll:true}));
  });
  const pairActions=[['custom','保留一组测量'],['reference','设为参考游标'],['clock','按时钟数边沿'],['edit','设为编辑选区'],['fft','FFT 跟随这对游标']];
  function bindDialog(kind='custom',preferred){
    if(book.points.size<2)throw Error('使用 Alt + 单击添加至少两个游标');
    const entries=[...book.points.keys()],start=preferred||entries[0];
    const a=field('起点',start,entries),b=field('终点',entries.find(id=>id!==start),entries);
    const mode=field('用途',kind,pairActions);
    const clocks=info().signals.filter(s=>s.bits===1).map(s=>s.name);
    const signal=field('参考时钟',w.names().find(name=>clocks.includes(name))||clocks.find(name=>/clk|clock/i.test(name)),clocks);
    const edge=field('有效边沿','rising',[['rising','上升沿'],['falling','下降沿'],['both','双边沿']]);
    const hz=field('标称频率 (Hz)','',null,{type:'number',min:0,placeholder:'可选，如 100000000'});
    const lock=field('锁定编辑边界',true,null,{type:'checkbox'});
    const dlg=modal('配对与区间',{apply:'确认',submit:async()=>{
      const x=a.value,y=b.value;
      if(mode.value==='custom'){book.pair(x,y);update();}
      if(mode.value==='reference'){book.compare('reference',x);update();}
      if(mode.value==='clock')clock(x,y,{signal:signal.value,edge:edge.value,hz:Number(hz.value)});
      if(mode.value==='edit')await interval(x,y,lock.checked);
      if(mode.value==='fft')spectrum(x,y);
      show();
    }});
    const end=label(b),settings=row(label(signal),label(edge),label(hz)),opts=label(lock);
    const hint=note('');
    mode.onchange=()=>{
      end.hidden=mode.value==='reference';settings.hidden=mode.value!=='clock';opts.hidden=mode.value!=='edit';
      hint.textContent=({custom:'可同时保留多组任意配对。',reference:'显示相对起点的有符号时间差。',
        clock:'统计较早时刻之后至较晚时刻，包含结束边沿。未知电平不计作有效跳变。',
        edit:'锁定后，移动游标与追加采样都不会改变编辑选区。',fft:'跟随游标重新取样，不改变编辑选区。'})[mode.value];
    };
    dlg.body.append(row(label(mode),label(a),end),settings,opts,hint);
    mode.onchange();dlg.show(a);
  }
  function specify(id){
    const s=info(),input=field('时间刻度 · '+s.unit,String(id?book.point(id).t:absolute(w.cursor())),null,{inputMode:'numeric'});
    const dlg=modal(id?'移动游标 '+id:'添加测量游标',{submit(){
      if(id)move(id,input.value);else create(input.value);
    }});
    dlg.body.append(label(input,'整数刻度，按原始时间单位输入。'));
    dlg.show(input);input.select();
  }
  function mode(value,pin){
    book.compare(value,pin);update();
  }
  let counting;
  function cancelCount(){counting?.abort();counting=null;}
  async function count(group,signal){
    if(SF.traceAdapter?.readonly()){
      let n=0n;
      for await(const page of SF.traceNative.raw([group.signal],group.from,group.to,signal)){
        const pin=page.signals[0],net=pin.net;
        for(let i=1;i<net.ticks.length;i++){
          if(net.ticks[i]<=group.from)continue;
          const before=SF.traceWire.bit(net,i-1,0),after=SF.traceWire.bit(net,i,0);
          if((group.edge!=='falling'&&before==='0'&&after==='1')||(group.edge!=='rising'&&before==='1'&&after==='0'))n++;
        }
      }
      return n;
    }
    if(info().native)return SF.traceSampling.prepare({clock:group.signal,edge:group.edge,
      from:group.from,to:group.to,excludeStart:true}).count(signal);
    const sampler=w.snapshot([group.signal]).signal(group.signal);
    if(sampler.net.toggles||sampler.net.at.length<32768||!window.Worker)
      return BigInt(td.edgeCount(sampler,group.edge,Number(group.from),Number(group.to)));
    return new Promise((resolve,reject)=>{
      const worker=new Worker('js/measure-worker.js');
      function abort(){finish(new DOMException('测量已取消','AbortError'));}
      function finish(error,result){signal?.removeEventListener('abort',abort);worker.terminate();if(error)reject(error);else resolve(result);}
      worker.onmessage=e=>e.data.error?finish(Error(e.data.error)):finish(null,BigInt(e.data.result));
      worker.onerror=e=>finish(Error(e.message));
      signal?.addEventListener('abort',abort,{once:true});
      worker.postMessage({sampler,group});
    });
  }
  const edgeNames={rising:'上升沿',falling:'下降沿',both:'双边沿'};
  async function refreshCounts(node){
    cancelCount();counting=new AbortController();const {signal}=counting;
    const tasks=book.groups(info().seconds).map(g=>{
      const item=el('div','probe-readout');
      const heading=el('div','probe-heading'),name=el('span','',labelPair(g)+' · '+g.signal);name.title=g.signal;
      heading.append(name,btn('移除时钟测量','close',()=>{book.intervals.delete(g.key);update();}));
      const result=el('strong','','…'),actual=el('div','');
      actual.append(el('small','',edgeNames[g.edge]+'实测'),result);
      const nominal=el('div','');
      nominal.title=g.nominal==null?'需要标称频率与真实时间单位':String(g.hz)+' Hz';
      nominal.append(el('small','','标称周期'),el('strong','',g.nominal==null?'—':String(+g.nominal.toPrecision(8))));
      item.append(heading,actual,nominal);node.append(item);
      return async()=>{
        try{const n=await count(g,signal);if(!signal.aborted)result.textContent=n.toLocaleString();}
        catch(e){if(!signal.aborted){result.textContent='无法测量';result.title=reason(e);}}
      };
    });
    async function next(){while(tasks.length&&!signal.aborted)await tasks.shift()();}
    await Promise.all([next(),next()]);
  }
  function refresh(){
    if(!ui)return;
    const {grid,pins,empty,readings,clocks,extra,mode:choice}=ui;
    choice.value=book.mode;
    empty.hidden=!!book.points.size;
    grid.hidden=!book.points.size;
    pins.replaceChildren();readings.replaceChildren();clocks.replaceChildren();extra.replaceChildren();
    for(const p of book.order()){
      const line=el('div','probe-line'),mark=btn(p.id,null,()=>move(p.id,absolute(w.cursor())),'probe-id');
      mark.style.setProperty('--probe',color(p));mark.title='把 '+p.id+' 移到当前探针';
      const value=btn(fmt(p.t),null,()=>specify(p.id),'probe-time');
      value.title=String(p.t)+' '+info().unit+' · 编辑刻度';
      line.append(mark,value,btn('定位游标 '+p.id,'zoom',handle(()=>jump(p.id))),
        btn('移除游标 '+p.id,'close',()=>remove(p.id)));
      pins.append(line);
    }
    for(const span of book.spans()){
      const line=el('div','probe-pair'),id=labelPair(span);
      const v=span.delta<0n?'−'+fmt(-span.delta):fmt(span.delta);
      line.append(btn(id,null,()=>{if(!wb.locked('hdl'))source.locate(Number(span.from-info().base),Number(span.to-info().base));}),el('code','',v));
      if(book.mode==='custom')line.append(btn('移除配对 '+id,'close',()=>{book.unpair(span.a,span.b);update();}));
      readings.append(line);
    }
    if(book.edit){
      const text=book.edit.locked?'已锁定':'跟随中';
      const span=book.edit;
      const block=el('div','probe-context');
      block.append(el('small','','编辑区间 · '+text),el('code','',fmt(span.from)+' – '+fmt(span.to)),
        btn('解除选区',null,clearSelection));
      extra.append(block);
    }
    if(book.fft){
      const span=book.frequency();
      const block=el('div','probe-context');
      block.append(el('small','','FFT · '+labelPair(span)),el('code','',fmt(span.from)+' – '+fmt(span.to)),
        btn('停止跟随',null,()=>{book.fft=null;update();}));
      extra.append(block);
    }
    refreshCounts(clocks);
  }
  const show=()=>wb.open(panel,{referencePanel:'hdl',direction:'right'});
  function mount(node,{signal}){
    const modeField=field('测量方式','adjacent',[['adjacent','相邻间距'],['reference','相对参考'],['custom','手动配对']]);
    const grid=el('section','probe-grid'),pins=el('div','probe-pins'),readings=el('div','probe-readings');
    const clocks=el('div','probe-clocks'),extra=el('div','probe-extra');
    const empty=note('在波形上按住 Alt 单击，或输入精确刻度添加游标。拖动色标调整时间。');
    const controls=row(btn('添加游标',null,()=>specify(),'wb-accent'),btn('配对与区间…',null,handle(()=>bindDialog())));
    controls.classList.add('probe-controls');
    modeField.onchange=()=>{
      if(modeField.value==='reference'&&book.points.size>=2)bindDialog('reference');
      else if(modeField.value==='custom'&&!book.pairs.length&&book.points.size>=2)bindDialog('custom');
      else if(modeField.value!=='reference'||book.active)mode(modeField.value,book.active);
      modeField.value=book.mode;
    };
    grid.append(pins,modeField,readings,extra,clocks);node.append(controls,empty,grid);
    ui={mode:modeField,grid,pins,readings,extra,clocks,empty};
    signal.addEventListener('abort',()=>{cancelCount();ui=null;},{once:true});refresh();
  }
  w.when('menu:measure',({menu,item,time,event})=>{
    const id=event.target?.closest?.('[data-cursor]')?.dataset.cursor;
    menu.append(item('在此添加测量游标   Alt + 单击',false,handle(()=>create(absolute(time)))),
      item('测量与区间…',false,show));
    if(id)menu.append(item('移除游标 '+id,false,()=>remove(id)));
    if(book.points.size>=2)menu.append(item('在两条游标间锁定编辑选区…',false,()=>bindDialog('edit',id)),
      item('配对与时钟测量…',false,()=>bindDialog('clock',id)),
      item('FFT 跟随两条游标…',false,()=>bindDialog('fft',id)));
  });
  const actions=()=>[
    {id:'probe.add',label:'在当前探针添加游标',glyph:'add',action:handle(()=>create()),disabled:!info().count,reason:'请先加载波形',core:1},
    {id:'probe.pair',label:'配对与区间…',glyph:'tune',action:handle(()=>bindDialog()),disabled:book.points.size<2,reason:'请先添加两个游标',core:2},
    {id:'probe.clock',label:'测量时钟边沿…',glyph:'hdl',action:()=>bindDialog('clock'),disabled:book.points.size<2,reason:'请先添加两个游标',core:3},
    {id:'probe.adjacent',label:'相邻游标间距',action:()=>mode('adjacent')},
    {id:'probe.clear',label:'清除游标',action:()=>{for(const id of [...book.points.keys()])book.remove(id);update();},disabled:!book.points.size,reason:'没有游标'}
  ];
  wb.define({id:panel,title:'波形测量',group:'data',glyph:'hdl',mount,actions});
  wb.provide('hdl',()=>[{id:'wave.measures',label:'波形测量与游标',glyph:'scopeMeasure',action:show},...actions().slice(0,3).map(a=>({...a,id:'wave.'+a.id,core:0}))]);
  SF.measures={create,move,place,remove,mode,clock,count,interval,spectrum,clearSelection,show,bindDialog,down,restore:replace,
    book:()=>book,pair(a,b){book.pair(a,b);update();},cursor:()=>book.points.get(book.active)?.t??absolute(w.cursor()),ready:()=>before};
})(window.SF);
