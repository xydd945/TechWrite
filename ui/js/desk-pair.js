/* A second viewport belongs to its document group. The primary editor
   remains the only writer, including while a tab is being exchanged. */
(function(SF){
  'use strict';
  const {btn,el,virtual,handle}=SF.lab,app=SF.appActions,dock=SF.dock;
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  const textTabs=()=>app.documentTabs().filter(t=>t.kind==='md'||t.kind==='code');
  let current=null,epoch=0,ratio=.5;
  function close(){
    epoch++;
    if(!current)return;
    const p=current;current=null;
    p.abort.abort();p.dispose?.();
    p.host.classList.remove('desk-paired','pair-left');
    p.host.style.removeProperty('--pair-size');
    p.surface.remove();p.grip.remove();
    SF.contentDesk.sync();
  }
  function mount(kind,key,title,side,swap){
    close();
    const host=document.querySelector('.dock-host-'+(kind==='doc'?'editor':'hdl'));
    if(!host)return;
    const surface=el('section','desk-reference'),grip=el('div','pair-grip'),head=el('div','pair-head');
    const entry=current={kind,key,host,surface,grip,side,abort:new AbortController()};
    const label=el('strong','',title);label.title=title;
    const exchange=btn(kind==='doc'?'切换至可编辑区域':'交换波形位置','split',handle(swap));
    const status=el('small','',kind==='doc'?'只读对照':'');
    head.append(label,status,exchange,btn('合并分屏','close',close));surface.append(head);
    host.classList.add('desk-paired');
    host.classList.toggle('pair-left',side==='left');
    function resize(){host.style.setProperty('--pair-size',ratio*100+'%');}
    resize();
    grip.onpointerdown=e=>{
      grip.setPointerCapture(e.pointerId);
      const rect=host.getBoundingClientRect();
      grip.onpointermove=ev=>{
        const v=(ev.clientX-rect.left)/rect.width;
        ratio=clamp(side==='left'?v:1-v,.22,.78);resize();
      };
      grip.onlostpointercapture=()=>{grip.onpointermove=null;};
    };
    grip.ondblclick=()=>{ratio=.5;resize();};
    host.append(surface,grip);
    SF.contentDesk.sync();return entry;
  }
  const canCompare=path=>{
    const tabs=textTabs();return tabs.length>1&&tabs.some(t=>t.path===path);
  };
  const documentPair=handle(async(path,side='right')=>{
    const tabs=textTabs(),other=tabs.find(t=>t.path!==path&&t.path===app.activeDocument())||tabs.find(t=>t.path!==path);
    const target=tabs.find(t=>t.path===path);
    if(!target||!other)return;
    const token=++epoch;
    app.retainDocument(path);app.retainDocument(other.path);
    if(dock.contentSplit())dock.arrangeContent('center');
    if(await app.activateDocument(other.path)===false||token!==epoch||app.activeDocument()!==other.path)return;
    const text=await app.comparisonText(path);
    if(text==null||token!==epoch||path===app.activeDocument())return;
    const entry=mount('doc',path,target.title,side,()=>documentPair(app.activeDocument(),side));
    if(!entry)return;
    const body=el('div','pair-source'),wrap=el('div','paired-map-body');
    wrap.append(body);entry.surface.append(wrap);
    const starts=[0],lang=app.documentLanguage(path);
    // Only line offsets are kept. Chunk the scan for very large source files.
    let at=0;
    while((at=text.indexOf('\n',at))!==-1){
      starts.push(++at);
      if(starts.length%50000===0){
        await new Promise(r=>requestAnimationFrame(r));
        if(entry!==current)return;
      }
    }
    const list=virtual(body,i=>{
      const row=el('div','pair-line'),code=el('code'),value=text.slice(starts[i],starts[i+1]===undefined?text.length:starts[i+1]-1);
      if(value.length<4000&&lang)code.innerHTML=SF.highlightCode(value,lang);
      else code.textContent=value;
      row.append(el('span','',String(i+1)),code);
      row.ondblclick=handle(async()=>{
        await documentPair(app.activeDocument(),side);
        if(app.activeDocument()===path)await app.openDocAtLine(path,i);
      });
      return row;
    },23);
    const release=SF.overview?.pair(wrap,body,text,starts,target.kind==='md'?'markdown':lang,path,where=>list.select(where.line));
    body.tabIndex=0;
    const stopFind=SF.find?.registerSurface?.(body,()=>SF.find.readonlyTarget(body,{
      kind:'comparison',text:()=>text,
      anchor:()=>starts[Math.max(0,Math.min(starts.length-1,Math.floor(starts.length*(body.scrollTop+body.clientHeight/2)/Math.max(1,body.scrollHeight))))]||0,
      reveal(offset){list.select(SF.documentIndex.upper(starts,offset,x=>x))}
    }));
    entry.dispose=()=>{stopFind?.();release?.();list.dispose()};list.set(starts.length,true);
  });
  function waveform(id,side='right'){
    const recording=SF.traceNative.compare(id);
    if(!recording)return;
    if(dock.contentSplit())dock.arrangeContent('center');
    dock.revealPanel('hdl');SF.hdl.show('wave');
    const entry=mount('wave',id,recording.name,side,()=>{
      const before=SF.traceNative.active()?.id;
      if(SF.traceNative.activate(id)){
        close();
        if(before)waveform(before,side);
      }
    });
    if(!entry)return;
    connectWave(entry,recording,()=>entry===current);
  }
  const independent=new Map();
  function detached(id,external=false){
    const record=SF.traceNative.compare(id);
    if(!record)return SF.toast('请先选中另一份已完成索引的波形');
    const panel='lab-record-'+id.toLowerCase().replace(/[^a-z0-9-]/g,'');
    if(!independent.has(id)){
      const release=SF.workbench.define({id:panel,title:record.name,glyph:'deskWave',mount(node){
        node.classList.add('wave-independent');
        const head=el('div','pair-head');
        head.append(el('strong','',record.name),el('small','','独立测量'));
        node.append(head);
        const entry={surface:node};
        connectWave(entry,record,()=>independent.has(id));
        return ()=>entry.dispose?.();
      }});
      independent.set(id,{panel,release});
    }
    SF.workbench.open(panel,{referencePanel:'hdl',direction:'right'});
    if(external)handle(()=>SF.screens.detach(panel))();
  }
  function connectWave(entry,recording,currentView){
    const canvas=el('canvas','pair-canvas'),status=entry.surface.querySelector('small');
    const area=el('div','wave-area'),stage=el('div','wave-stage');
    stage.append(canvas);area.append(stage);entry.surface.append(area);
    canvas.title='滚轮上下浏览信号，Ctrl + 滚轮缩放时间。左键拖框放大，Esc 取消，双击全览。Shift 拖动平移，Shift 滚轮平移或调高选中信号。单击放置 A，Shift 单击放置 B。';
    canvas.tabIndex=0;
    const {signals,opts,extent,seconds,base,book}=recording;
    const board=recording.roster||new SF.waveRoster.Roster(signals,opts);
    let lines=[],starts=[],disposed=false;
    const format=t=>SF.traceData.scaled(t,seconds);
    const alive=()=>!disposed&&currentView()&&recording.valid();
    let scroll=0,scheduled=0,reading=false,queued=false,cache,geometry;
    const selected=new Set();
    const rowHeight=s=>Math.max(opts[s.name]?.height||32,(SF.waveStyle?.size()||12)+6);
    const unsubscribeStyle=SF.waveStyle?.listen(()=>{indexRows();schedule();});
    function indexRows(){
      lines=board.indices.map(i=>signals[i]).filter(s=>Number.isInteger(s.id));
      starts=new Float64Array(lines.length+1);
      for(let i=0;i<lines.length;i++)starts[i+1]=starts[i]+rowHeight(lines[i]);
      for(const s of selected)if(!board.has(board.index(s.name)))selected.delete(s);
      canvas.dataset.selectedCount=String(selected.size);
    }
    function locate(name){
      const i=lines.findIndex(s=>s.name===name);if(i<0)return;
      selected.clear();selected.add(lines[i]);scroll=starts[i];schedule();
    }
    function change(names,action){
      if(!alive())return;
      board.change(names,action);
      if(action==='add'&&names.length)locate(names[0]);
      if(action==='replace')scroll=0;
    }
    const browser=SF.waveBrowser?.mount(area,{comparison:true,change,locate,valid:alive,
      restore:()=>change(SF.waveRoster.initial(signals),'replace')});
    const open=btn('对比波形信号库','scopeAdd',()=>browser?.toggle(),'wl-open-toggle');
    status.after(open);
    const unsubscribe=board.listen(()=>{
      cache=null;indexRows();browser?.sync(board);schedule();
    });
    indexRows();browser?.sync(board);
    const selectAll=()=>{selected.clear();for(const s of lines)selected.add(s);schedule();};
    canvas.onkeydown=e=>{
      if(e.defaultPrevented||e.isComposing)return;
      if(e.key==='Escape'){selected.clear();schedule();}
      else if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='a')selectAll();
      else return;
      e.preventDefault();e.stopPropagation();
    };
    const local=t=>Number(t-base);
    function schedule(){
      canvas.dataset.selectedCount=String(selected.size);
      if(!scheduled&&alive())scheduled=requestAnimationFrame(()=>{scheduled=0;draw();});
    }
    function draw(){
      if(!alive())return;
      const width=canvas.clientWidth,height=canvas.clientHeight;
      if(width<3||height<3)return;
      const {a,b}=recording.view,span=b-a;if(!(span>0))return;
      const label=Math.min(Math.max(203,(SF.waveStyle?.size()||12)*15),width*.39),dx=(width-label)/span;
      const maxScroll=Math.max(0,starts[lines.length]-Math.max(1,height-33));
      scroll=clamp(scroll,0,maxScroll);
      const rows=[],bounds=[];
      let lo=0,hi=lines.length;
      while(lo<hi){const m=(lo+hi)>>>1;if(starts[m+1]<=scroll)lo=m+1;else hi=m}
      for(let i=lo;i<lines.length;i++){
        const top=33+starts[i]-scroll;if(top>=height)break;
        const sig=lines[i],h=rowHeight(sig);
        rows.push(sig);bounds.push({sig,top,h});
      }
      const ids=rows.map(r=>r.id),ratio=canvas.ownerDocument.defaultView.devicePixelRatio||1;
      const version=board.version;
      const signature=[version,width,ratio,a,b].join(':');
      const coverage=cache?.signature===signature?cache.columns:null;
      const ready=!!coverage&&ids.every(id=>coverage.has(id));
      const pixels=Math.min(65536,Math.ceil(width*ratio));
      if(ids.length&&!reading){
        const candidates=[];
        if(maxScroll&&!rows.some(sig=>sig.dir==='derived')){
          for(let i=lo-1;i>=0&&starts[i+1]>scroll-2*height;i--)
            candidates.push({signal:lines[i],distance:scroll-starts[i+1]});
          for(let i=lo+rows.length;i<lines.length&&starts[i]<scroll+3*height;i++)
            candidates.push({signal:lines[i],distance:starts[i]-scroll-height+33});
        }
        const band=SF.hdlWave.signalBand(ids,candidates,coverage,height,pixels,span);
        if(!ready||band.refresh){
          reading=true;
          recording.read(band.ids,a,b,pixels).then(columns=>{
            if(!alive()||version!==board.version)return;
            // Remember useful data even if the user kept scrolling while
            // it was in flight. Only draw against a current signature.
            cache={columns,signature};
          },e=>{
            if(alive())status.textContent=SF.lab.reason(e);
          }).finally(()=>{
            reading=false;
            if(queued||!ready&&cache?.signature===signature&&cache.columns!==coverage){
              queued=false;schedule();
            }
          });
        }
      }else if(reading&&!ready)queued=true;
      if(ids.length&&!ready)return;
      geometry={a,b,label,dx,bounds,maxScroll};
      canvas.dataset.firstSignal=rows[0]?.name||'';
      const c=canvas.getContext('2d');if(!c)return;
      const pw=Math.round(width*ratio),ph=Math.round(height*ratio);
      if(canvas.width!==pw)canvas.width=pw;
      if(canvas.height!==ph)canvas.height=ph;
      SF.plotSurface.begin(c,ratio);
      const style=getComputedStyle(canvas),ink=name=>style.getPropertyValue('--'+name).trim();
      const custom=SF.waveStyle?.current()||{};
      if(custom.background){c.fillStyle=custom.background;c.fillRect(0,0,width,height);}
      const x=t=>label+(t-a)*dx;
      c.font='12px Consolas, monospace';c.textBaseline='middle';
      c.fillStyle=custom.background||ink('desk-head');c.fillRect(0,0,label,height);
      c.fillStyle=ink('ink-soft');c.fillText('浏览中 · '+lines.length,12,17);
      if(!lines.length)c.fillText('从上方信号库加入波形',12,63);
      const step=Math.max(1,Math.round(span/Math.max(1,Math.floor((width-label)/90))));
      for(let i=0;i<(width-label)/60+2;i++){
        const t=Math.ceil(a/step)*step+i*step;if(t>b)break;
        c.fillStyle=custom.grid||ink('line');c.fillRect(x(t),33,1,height);
        c.fillStyle=ink('ink-soft');c.fillText(format(t),x(t)+3,17);
      }
      c.fillStyle=ink('line');c.fillRect(label-1,0,1,height);
      c.save();c.beginPath();c.rect(0,33,width,Math.max(0,height-33));c.clip();
      for(let i=0;i<rows.length;i++){
        const {sig,top,h}=bounds[i],net=cache.columns.get(sig.id),y=top+h/2,half=SF.hdlWave.busHalf(h);
        const color=SF.waveStyle?.line(opts[sig.name],sig.bits===1?'bit':'bus');
        if(selected.has(sig)){c.fillStyle=custom.selection?custom.selection+'30':ink('accent-bg');c.fillRect(0,top,width,h);}
        c.save();c.fillStyle=SF.waveStyle?.line(opts[sig.name],'name')||ink('ink');c.font=(custom.font||12)+'px Consolas, monospace';
        c.beginPath();c.rect(0,top,label-5,h);c.clip();
        if(c.measureText(sig.name).width>label-16){c.textAlign='right';c.fillText(sig.name,label-9,y)}
        else c.fillText(sig.name,10,y);
        c.restore();
        if(!net?.at?.length)continue;
        const trace={...sig,net};c.strokeStyle=color||ink(sig.bits===1?'desk-mint':'desk-violet');
        c.lineWidth=custom.weight||1.4;c.fillStyle=custom.value||c.strokeStyle;
        if(sig.bits===1)c.stroke(new Path2D(SF.vcd.bitPath(trace,0,a,b,label,dx,y-half,y+half,ratio)));
        else SF.vcd.runs(trace,a,b,(left,right)=>{
          const u=x(left),v=x(right),s=Math.min((v-u)*.3,6);
          c.beginPath();c.moveTo(u,y);c.lineTo(u+s,y-half);c.lineTo(v-s,y-half);c.lineTo(v,y);
          c.lineTo(v-s,y+half);c.lineTo(u+s,y+half);c.closePath();c.stroke();
          if(v-u>29){
            const text=SF.traceData.format(SF.vcd.word(trace,left),opts[sig.name]?.radix||'hex');
            if(c.measureText(text).width<v-u-14)c.fillText(text,u+8,y);
          }
        });
      }
      c.restore();
      if(maxScroll){
        const trackH=height-33,thumb=Math.min(trackH,Math.max(20,trackH*trackH/starts[lines.length]));
        c.fillStyle=ink('ink-soft');c.globalAlpha=.5;c.fillRect(width-5,33+(trackH-thumb)*scroll/maxScroll,3,thumb);c.globalAlpha=1;
      }
      const cursors=book?.order()||[];
      for(const point of cursors){
        const pos=x(local(point.t));if(pos<label||pos>width)continue;
        c.fillStyle=ink(point.id==='A'?'desk-a':'desk-b');c.fillRect(pos,24,1,height);
        c.fillRect(pos-10,4,20,21);c.fillStyle=ink('desk-marker-text');c.fillText(point.id,pos-4,14);
      }
      status.textContent=cursors.slice(0,2).map(p=>p.id+' '+format(local(p.t))).join('　')||format(span);
    }
    function range(a,span){
      span=clamp(span,Math.min(4,extent),extent);a=clamp(a,0,Math.max(0,extent-span));
      recording.view={a,b:a+span};schedule();
    }
    let cancelZoom=null;
    canvas.onwheel=e=>{
      e.preventDefault();if(!geometry||cancelZoom)return;
      const {a,b,label,dx}=geometry;
      const {kind,delta}=SF.hdlWave.wheel(e);
      if(kind==='none')return;
      if(kind==='scroll'){
        const pixels=delta*(e.deltaMode===1?32:e.deltaMode===2?canvas.clientHeight-33:1);
        const next=clamp(scroll+pixels,0,geometry.maxScroll);
        if(next!==scroll){scroll=next;schedule()}
        return;
      }
      if(kind!=='zoom'){
        if(selected.size&&kind==='shift'&&e.offsetY>=33){
          for(const sig of selected)(opts[sig.name]??={}).height=SF.hdlWave.resizeHeight(rowHeight(sig),delta);
          indexRows();schedule();
        }else range(a+Math.sign(delta)*(b-a)*.15,b-a);
        return;
      }
      const scale=delta>0?1.25:.8;
      range(a+Math.max(0,e.offsetX-label)/dx*(1-scale),(b-a)*scale);
    };
    canvas.dataset.ownContextMenu='';
    canvas.oncontextmenu=e=>{
      const sig=geometry?.bounds.find(r=>e.offsetY>=r.top&&e.offsetY<r.top+r.h)?.sig;
      if(sig&&alive()){
        if(!selected.has(sig)){selected.clear();selected.add(sig);schedule();}
        const keys=[...selected].map(s=>s.name);
        SF.waveDeck.nameMenu(e,keys,canvas,[{id:'wave.selectAdded',label:'全选已添加的信号',hint:'Ctrl+A',action:selectAll},
          SF.waveStyle.tintItem(keys,opts,canvas,alive),{id:'wave.appearance',label:'波形外观与字号…',action:()=>SF.waveStyle.appearance(canvas.ownerDocument)}]);
      }
    };
    canvas.onpointerdown=e=>{
      if(!geometry||e.button!==0||cancelZoom)return;
      canvas.focus({preventScroll:true});
      if(e.offsetX<geometry.label){
        const sig=geometry.bounds.find(r=>e.offsetY>=r.top&&e.offsetY<r.top+r.h)?.sig;
        const toggle=e.ctrlKey||e.metaKey,already=selected.has(sig);
        if(!toggle)selected.clear();
        if(sig&&!(toggle&&already))selected.add(sig);else if(already)selected.delete(sig);
        schedule();return;
      }
      const {a,b,label,dx}=geometry,start=e.clientX;
      if(!e.shiftKey){
        const r=canvas.getBoundingClientRect();
        cancelZoom=SF.hdlWave.boxZoom(e,{
          host:canvas,container:stage,left:r.left+label,width:r.width-label,
          top:r.top-stage.getBoundingClientRect().top+33,height:Math.max(0,r.height-33),
          view:{a,b},format,done:()=>{cancelZoom=null;},
          commit:(first,last)=>{
            if(!alive())return;
            const v=SF.hdl.waveMath.select(extent,{a,b},first,last);
            range(v.a,v.b-v.a);
          },
          tap:()=>{
            if(!book||!alive())return;
            book.place('A',base+BigInt(Math.round(clamp(a+(start-r.left-label)/dx,0,extent))));
            schedule();
          }
        });
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      let moved=false;
      canvas.onpointermove=ev=>{if(Math.abs(ev.clientX-start)>3)moved=true;if(moved)range(a-(ev.clientX-start)/dx,b-a);};
      canvas.onpointerup=()=>{
        if(!moved&&book&&alive()){
          const key=e.shiftKey?'B':'A',t=base+BigInt(Math.round(clamp(a+(e.offsetX-label)/dx,0,extent)));
          if(key==='B'&&!book.points.size)book.place('A',base);
          book.place(key,t);
          schedule();
        }
      };
      canvas.onlostpointercapture=()=>{canvas.onpointerup=canvas.onpointermove=null;};
    };
    canvas.ondblclick=()=>{if(!lines.length)browser?.open();else range(0,extent)};
    const ro=new ResizeObserver(schedule);ro.observe(canvas);
    entry.dispose=()=>{disposed=true;unsubscribeStyle?.();unsubscribe();browser?.dispose();cancelZoom?.();ro.disconnect();cancelAnimationFrame(scheduled);};schedule();
  }
  function sync(){
    for(const [id,item] of independent)if(!SF.traceNative.compare(id)){
      independent.delete(id);item.release();
    }
    if(!current)return;
    const {kind,key,host}=current;
    if(!dock.contentMode()||!host.isConnected||dock.contentSplit()||
      (kind==='doc'?!dock.isPanelVisible('editor'):!dock.isPanelVisible('hdl')||!SF.scope.info().active)||
      (kind==='doc'?app.activeDocument()===key||!canCompare(key):!SF.traceNative.compare(key)))close();
  }
  document.addEventListener('sf:workspace-changed',close);
  SF.deskPair={detached,snapshot:()=>current&&({kind:current.kind,key:current.key,side:current.side}),
    resume(item){
      if(!item||current||!dock.contentMode()||dock.contentSplit())return;
      if(item.kind==='wave'&&dock.isPanelVisible('hdl'))waveform(item.key,item.side);
      if(item.kind==='doc'&&dock.isPanelVisible('editor')&&app.activeDocument()!==item.key)documentPair(item.key,item.side);
    },wave:waveform,document:documentPair,canCompare,sync,close,active:()=>!!current};
})(window.SF);
