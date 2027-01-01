/* The desk uses the same sparse rows, native value queries, measurement
   book and transaction tracks as the HDL viewer. No dense signal copies. */
(function(SF){
  'use strict';
  const w=SF.scope,{host,svg,td,info}=w,{el,btn,handle}=SF.lab;
  const get=id=>document.getElementById(id);
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const groups=[
    ['时钟与输入',['adc_clk','rst_n','adc_valid']],
    ['寄存器接口',['csr_wr','csr_addr','csr_wdata','enable','source']],
    ['采样通路',['sample_valid','sample','count','irq','adc_data']]
  ];
  const dataKey='desk-atlas';
  const desk=()=>SF.dock.contentMode();
  function atlas(){
    if(info().count||SF.traceNative?.active()||SF.simSession?.active())return;
    const widths={adc_clk:1,rst_n:1,adc_valid:1,csr_wr:1,csr_addr:13,csr_wdata:32,enable:1,source:2,
      sample_valid:1,sample:16,count:32,irq:1,adc_data:16};
    const writes=new Map([[120,[0,5]],[160,[64,1]],[224,[0,3]],[344,[0,1]],[392,[64,0]],[464,[0,0]]]);
    let ctrl=0,mask=0,count=0,sample=0,seed=246;
    const rows=[];
    for(let i=0;i<512;i++){
      const t=i*8,phase=i*Math.PI/256;
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const adc_data=Math.round(32768+23100*Math.sin(32*phase+.25)+4700*Math.sin(86*phase)+
        1600*Math.cos(133*phase)+1150*(seed/4294967296-.5));
      const tx=writes.get(t%512),adc_valid=+(i%9<6&&i%13!==0),enabled=!!(ctrl&1)&&!!adc_valid;
      if(enabled){sample=(ctrl>>1)===1?0x55aa:(ctrl>>1)===2?count:adc_data;count++;}
      if(tx){if(tx[0]===0)ctrl=tx[1];else mask=tx[1];}
      rows.push({t,adc_clk:1,rst_n:+(t>=24),adc_valid,csr_wr:+!!tx,csr_addr:tx?.[0]||0,csr_wdata:tx?.[1]||0,
        enable:ctrl&1,source:ctrl>>1,sample_valid:+enabled,sample,count,irq:+!!(mask&&enabled),adc_data});
      rows.push({t:t+4,adc_clk:0});
    }
    rows.push({t:4096,adc_clk:1});
    const data=td.series(rows,widths,{scope:'atlas_top',seconds:1e-9,unit:'ns',name:'Atlas · 模拟采样'});
    Object.assign(data,{initial:{a:0,b:400},origin:dataKey,from:0,to:4096,
      initialSignals:['adc_clk','rst_n','adc_valid','csr_wdata','enable','adc_data'].map(k=>'atlas_top.'+k)});
    SF.workbench.open('hdl');SF.hdl.show('wave',{transient:true});w.source.open(data);
    Object.assign(SF.hdl.laneOpts('atlas_top.adc_data'),{analog:true,radix:'dec'});
    for(const id of ['source','count'])SF.hdl.laneOpts('atlas_top.'+id).radix='dec';
    for(const [title,keys] of groups)SF.collections.create(title,keys.map(k=>'atlas_top.'+k));
    SF.measures.create(120n);SF.measures.create(220n);
    const mapping={clk:'adc_clk',reset_n:'rst_n',wr:'csr_wr',addr:'csr_addr',data:'csr_wdata'};
    const bits={};
    for(const [id,key] of Object.entries(mapping)){bits[id]=widths[key];mapping[id]='atlas_top.'+key;}
    SF.tracks.add({protocol:'csr',instance:'atlas_top',widths:bits,mapping,options:{registers:SF.samples.registers}},
      {reveal:false}).catch(e=>SF.toast(e.message));
    w.paintSoon();
  }
  function size(model,opts,H){
    model.top=40;
    // Default geometry is independent of manually sized rows.
    let weight=0;
    for(const g of model.groups)weight+=g.count*(g.kind==='analog'?2.55:1);
    const extra=SF.collections.get().length*26+(SF.tracks.enabled()?SF.tracks.list().filter(t=>!t.hidden).length*33:0);
    const h=clamp(Math.floor((H-model.top-extra-8)/Math.max(1,weight)),26,54);
    let y=model.top;
    for(const g of model.groups){
      if(!opts[g.signal.name]?.height)g.step=g.kind==='analog'?Math.round(h*2.55):h;
      g.top=y;g.bottom=y+=g.count*g.step;
    }
    model.height=y+8;
  }
  function tone(signal,kind){
    const name=signal.reference||signal.name.split('.').pop();
    if(/irq|fault|err/i.test(name))return 'pink';
    if(/source|state|mode/i.test(name))return 'gold';
    if(/^csr_|(?:^|_)(wr|addr|wdata|rdata)/i.test(name))return 'violet';
    if(/clk|clock|reset|rst|enable/i.test(name)||kind==='analog')return 'mint';
    return kind==='bus'&&!/sample|count|data/i.test(name)?'violet':'sky';
  }
  function color(node,sig,kind,palette){
    if(palette!=='classic')return;
    const key=tone(sig,kind);
    node.style.stroke='var(--desk-'+key+')';
    if(kind==='bus'){node.style.fill='var(--desk-'+key+')';node.style.fillOpacity='.055';}
  }
  function prepare(f,wave,read){
    host.style.setProperty('--wave-label',f.labelW+'px');
    f.read=read;f.readings=[];f.record=info();f.nameWidth=f.labelW<157?f.labelW:f.labelW-Math.min(102,Math.floor(f.labelW*.4));
    const header=svg(f.svg,'g',{class:'desk-ruler','pointer-events':'none'});
    if(f.nameWidth<f.labelW){
      svg(header,'line',{x1:f.nameWidth,x2:f.nameWidth,y1:0,y2:f.top,stroke:'var(--line)'});
      svg(header,'text',{x:f.nameWidth+9,y:24,fill:'var(--desk-a)'},'A');
      svg(header,'text',{x:f.nameWidth+24,y:24,fill:'var(--ink-soft)'},'读数');
    }
    const hit=svg(header,'rect',{x:0,y:0,width:f.labelW-5,height:f.top-3,fill:'transparent',
      'pointer-events':'all','data-scope-command':'desk-header',cursor:'pointer'});
    hit.addEventListener('click',e=>{
      if(e.clientX-host.getBoundingClientRect().left>f.nameWidth)SF.contentDesk.openTool('lab-measure');
      else SF.workbench.invoke('hdl','wave.signals');
    });
    if(!f.record.native&&wave.trace?.origin===dataKey)f.analog=wave.signals.find(s=>s.name==='atlas_top.adc_data');
  }
  function lane(f,row,sig,label){
    const y=(row.top+row.bottom)/2-f.offset,l=row.lane;
    const key=tone(sig,l.kind),ink=SF.waveStyle?.line(SF.hdl._opts()[sig.name],l.kind)||'var(--desk-'+key+')',narrow=f.nameWidth<120;
    label.setAttribute('x',narrow?8:30);label.setAttribute('y',y+4);
    if(f.record.origin===dataKey)label.textContent=l.name.replace(/^atlas_top\./,'');
    if(!narrow){
      const d=l.kind==='bit'?'M10 3h4v-6h5v6h4':l.kind==='analog'?'M10 0q3-9 6 0t7 0':'M10 -3h13v6H10z';
      svg(f.plot,'path',{d,transform:'translate(0 '+y+')',fill:'none',stroke:ink,'stroke-width':1.25});
    }
    if(f.nameWidth>=f.labelW)return;
    const value=svg(f.plot,'text',{'text-anchor':'end',x:f.labelW-10,y:y+4,fill:ink,class:'desk-readout'});
    f.readings.push({sig,l,value});
  }
  function analog(f,line,points,y,row){
    if(!points)return;
    const key='desk-signal-'+row.lane.sig;
    const grad=svg(f.plot,'linearGradient',{id:key,x1:'0',x2:'0',y1:'0',y2:'1'});
    const tone=SF.waveStyle?.line(SF.hdl._opts()[f.record.signals[row.lane.sig].name],'analog')||'var(--desk-mint)';
    for(const [offset,alpha] of [[0,.25],[1,0]])svg(grad,'stop',{offset,'stop-color':tone,'stop-opacity':alpha});
    if(f.record.origin===dataKey){
      // Linear interpolation only for the equally spaced analogue demo.
      const sig=f.analog,samples=sig?.net;
      if(samples&&sig.name===row.lane.name){
        const a=Math.max(0,td.lower(samples.at,f.v.a)-1),b=Math.min(samples.at.length,td.upper(samples.at,f.v.b)+1);
        const path=[];
        for(let i=a;i<b;i++){
          const x=clamp((samples.at[i]-f.v.a)*f.dx,0,f.plotW)+f.labelW;
          path.push((i===a?'M':'L')+x+' '+(y-parseInt(samples.values[i],2)/65535*(row.bottom-row.top-10)));
        }
        points=path.join(' ');line.setAttribute('d',points);
      }
    }
    if(points.indexOf('M',1)<0&&f.record.origin===dataKey){
      svg(f.plot,'path',{d:points+' L'+(f.labelW+f.plotW)+' '+y+' H'+f.labelW+'Z',fill:'url(#'+key+')'});
      line.style.stroke='var(--desk-mint)';
    }
  }
  let request=0,frame=null;
  function readouts(f,book,drag){
    if(!f.readings)return;
    const a=book.points.get('A'),b=book.points.get('B'),tick=drag?.id==='A'?drag.at:a?.t??f.record.base;
    const at=Number(tick-f.record.base);
    for(const text of f.svg.querySelectorAll('.hdl-wave-tick-label')){
      const x=+text.getAttribute('x');
      text.style.visibility=[...book.points.values()].some(p=>Math.abs(x-f.labelW-(Number(p.t-f.record.base)-f.v.a)*f.dx)<67)?'hidden':'';
    }
    let band=f.svg.querySelector('.desk-range');
    if(a&&b){
      if(!band){band=svg(f.svg,'rect',{class:'desk-range',fill:'var(--desk-b)','fill-opacity':.048,'pointer-events':'none'});f.svg.prepend(band);}
      const x=p=>f.labelW+clamp((Number(p.t-f.record.base)-f.v.a)*f.dx,0,f.plotW);
      band.setAttribute('x',Math.min(x(a),x(b)));band.setAttribute('width',Math.abs(x(b)-x(a)));
      band.setAttribute('y',f.top);band.setAttribute('height',Math.max(0,f.H-f.top));
    }else band?.remove();
    function paint(words){
      for(const {l,sig,value} of f.readings){
        let raw=words?.[sig.name];
        if(!f.record.native){
          const bits=f.read(l.sig,at);
          raw=bits?Array.from(bits).reverse().join(''):'';
        }
        const label=raw?(l.kind==='bit'?raw[raw.length-1-Math.max(0,l.bit)]||'x':td.format(raw,l.radix)):'—';
        if(value.__word===label)continue;
        value.__word=label;
        const max=Math.max(3,Math.floor((f.labelW-f.nameWidth-14)/6.8));
        value.textContent=label.length>max?'…'+label.slice(1-max):label;
        svg(value,'title',{},sig.name+' = '+label);
      }
    }
    if(!f.record.native){paint();return;}
    const names=Array.from(new Set(f.readings.map(r=>r.sig.name)));
    const token=++request;
    if(drag||!names.length){paint();return;}
    const {known,pending}=SF.traceNative.readout(names,tick);
    paint(known);
    pending?.then(words=>{
      if(token===request&&f.svg.isConnected)paint(words);
    }).catch(()=>{});
  }
  function complete(f){
    const same=f.scrolling&&frame&&frame.record.id===f.record.id&&frame.labelW===f.labelW&&
      frame.v.a===f.v.a&&frame.v.b===f.v.b&&frame.record.to===f.record.to;
    frame=f;
    host.title='滚轮上下浏览信号，Ctrl + 滚轮缩放时间。左键拖框放大，Esc 取消，双击全览。Shift 拖动或滚轮平移，选中信号后 Shift + 滚轮调行高。单击放置 A，Shift 单击放置 B。';
    if(!same)overview();
  }
  function dragOn(node,e,move,end){
    const win=node.ownerDocument.defaultView;
    e.preventDefault();node.setPointerCapture?.(e.pointerId);
    function stop(ev){
      win.removeEventListener('pointermove',move,true);
      for(const name of ['pointerup','pointercancel','blur'])win.removeEventListener(name,stop,true);
      end?.(ev);
    }
    win.addEventListener('pointermove',move,true);
    for(const name of ['pointerup','pointercancel','blur'])win.addEventListener(name,stop,true);
  }
  function pan(e,plot,v,total){
    const id=info().id,top=host.scrollTop,span=v.b-v.a;
    let moved=false,pending=0,last=v.a;
    const apply=()=>{pending=0;if(id===info().id)SF.hdl.setWaveView(last,last+span);};
    dragOn(host,e,ev=>{
      if(moved||Math.abs(ev.clientX-e.clientX)+Math.abs(ev.clientY-e.clientY)>4){
        moved=true;
        last=clamp(v.a-(ev.clientX-e.clientX)*span/plot.width,0,Math.max(0,total-span));
        if(!pending)pending=requestAnimationFrame(apply);
        if(id===info().id)host.scrollTop=top+e.clientY-ev.clientY;
      }
    },ev=>{
      if(id!==info().id||ev.type!=='pointerup')return;
      if(moved){
        if(pending){cancelAnimationFrame(pending);apply();}
        return;
      }
      place(e,v);
    });
  }
  function place(e,v){
    w.tap(e);
    const key=e.shiftKey?'B':'A',book=SF.measures.book(),t=info().base+BigInt(Math.round(w.source.timeAt(e.clientX)));
    if(key==='B'&&!book.points.size)SF.measures.place('A',info().base+BigInt(Math.round(v.a)));
    SF.measures.place(key,t);
  }
  const wrap=el('div','desk-overview'),range=el('span'),canvas=el('canvas');
  wrap.append(range,canvas);host.after(wrap);
  canvas.title='拖动时间窗 · 双击全览';canvas.setAttribute('aria-label','波形时间概览');
  function overview(){
    if(!desk()||!frame||!host.isConnected||!info().active)return;
    const {v,labelW,record,analog}=frame;
    wrap.style.setProperty('--desk-label',labelW+'px');
    const W=canvas.clientWidth,H=canvas.clientHeight,ratio=canvas.ownerDocument.defaultView.devicePixelRatio||1;
    if(!W||!H)return;
    if(canvas.width!==Math.round(W*ratio)||canvas.height!==Math.round(H*ratio)){
      canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);
    }
    const c=canvas.getContext('2d');if(!c)return;
    SF.plotSurface.begin(c,ratio);
    const total=Math.max(1,record.to),style=getComputedStyle(host),ink=style.getPropertyValue('--accent');
    range.textContent=td.scaled(v.b-v.a,record.seconds)+'   /   '+td.scaled(total,record.seconds);
    range.title=(record.origin===dataKey?'内置模拟数据 · ':'')+range.textContent;
    c.strokeStyle=style.getPropertyValue('--desk-sky');c.lineWidth=1;c.globalAlpha=.58;c.beginPath();
    if(analog?.net){
      const data=analog.net;
      for(let i=0;i<data.at.length;i++){
        const x=data.at[i]*W/total,y=H-5-parseInt(data.values[i],2)*(H-10)/65535;
        if(i===0)c.moveTo(x,y);else c.lineTo(x,y);
      }
    }else{
      // A ruler for unscanned or remote ranges, never invented activity.
      for(let i=0;i<=80;i++){const x=i*W/80,h=i%10?3:9;c.moveTo(x,H/2-h);c.lineTo(x,H/2+h);}
    }
    c.stroke();
    const x=v.a*W/total,dx=Math.max(2,(v.b-v.a)*W/total);
    c.fillStyle=ink;c.globalAlpha=.13;c.fillRect(x,3,dx,H-6);
    c.globalAlpha=.95;c.strokeStyle=ink;c.strokeRect(x,3,dx,H-6);
    for(const left of [x,x+dx])c.fillRect(left-1,H/2-6,3,12);
  }
  canvas.onpointerdown=e=>{
    if(!frame)return;
    const r=canvas.getBoundingClientRect(),{v,record}=frame,total=Math.max(1,record.to),span=v.b-v.a;
    const t=(e.clientX-r.left)*total/r.width,slop=5*total/r.width;
    const side=Math.abs(t-v.a)<slop?-1:Math.abs(t-v.b)<slop?1:0;
    const a=t<v.a||t>v.b?clamp(t-span/2,0,Math.max(0,total-span)):v.a;
    const move=ev=>{
      if(info().id!==record.id)return;
      const dt=(ev.clientX-e.clientX)*total/r.width,s=clamp(a+dt,0,Math.max(0,total-span));
      if(side<0)SF.hdl.setWaveView(clamp(v.a+dt,0,v.b-1),v.b);
      else if(side>0)SF.hdl.setWaveView(v.a,clamp(v.b+dt,v.a+1,total));
      else SF.hdl.setWaveView(s,s+span);
    };
    if(!side)move(e);dragOn(canvas,e,move);
  };
  canvas.ondblclick=()=>SF.hdl.resetWaveView();
  w.when('bind',()=>{frame=null;request++;});
  async function rtl(name=w.names().at(-1)||(info().origin===dataKey?'atlas_top.csr_wdata':'')){
    if(!name){SF.toast('请先点击一行信号');return;}
    if(SF.workbench.locked('editor')){SF.toast('源码编辑区已锁定');return;}
    SF.deskPair.close();
    if(!SF.dock.contentSplit())SF.dock.arrangeContent('left');
    if(info().origin===dataKey){
      const key=name.split('.').pop();
      const file=['csr_wr','csr_addr','csr_wdata','enable','source','irq'].includes(key)?'atlas_csr.sv':
        ['sample_valid','sample','count'].includes(key)?'capture_lane.sv':'atlas_top.sv';
      return SF.appActions.openAtlasSource(file,key);
    }
    await SF.debugLink.locateRtl(name);
  }
  const extras=el('div','desk-wave-actions');
  for(const [id,title,icon,run] of [
    ['rtl','RTL 定义','code',()=>rtl()],['tx','事务','scopeDecode',()=>SF.contentDesk.openTool('lab-transactions')],
    ['measure','测量','scopeMeasure',()=>SF.contentDesk.openTool('lab-measure')],
    ['fft','FFT','scopeSpectrum',()=>SF.contentDesk.openTool('lab-spectrum')]]){
    const b=btn(title,icon,handle(run));b.id='desk-wave-'+id;b.append(el('span','',title));extras.append(b);
  }
  get('wave-deck').append(extras);
  function empty(){frame=null;range.textContent='';canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height)}
  SF.deskWave={size,prepare,lane,color,analog,readouts,complete,pan,place,rtl,atlas,empty};
})(window.SF);
