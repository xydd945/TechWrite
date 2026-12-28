/* Protocol tracks are rows of the existing waveform viewport. Timeline
   and transaction selection remain independent from measurement and edits. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const {wb,el,btn,field,label,row,note,virtual,read,save,handle,reason,project}=SF.lab;
  const wave=SF.scope,{host,source,td,info,svg,when,paintSoon}=wave;
  const api=SF.protocol,roles=SF.protocolMap,panel='lab-transactions';
  const tracks=new Map(),height=33;
  const status=document.getElementById('scope-status'),visibility=document.getElementById('scope-visibility');
  const list=()=>[...tracks.values()];
  const clock=t=>td.scaled(t,info().seconds);
  const storageKey=()=>project()&&info().origin!=='desk-atlas'?'track-display.'+project():null;
  let enabled=true,uid=0,presentation=null,choice=null,ui=null,session=0,timer=0,focus=null;
  const brief=(r,compact=false)=>{
    const f=r.fields||{},label=r.label||'事务';
    if(r.registers?.length===1)return r.registers[0].name+' '+td.format(td.bits(f.data,Math.max(8,Math.ceil((BigInt(f.data).toString(2).length)/8)*8)));
    if(f.address!=null&&f.data!=null)return (f.write?'W ':'R ')+f.address+' · '+f.data;
    if(f.pid)return f.pid+(f.bytes==null?'':' · '+f.bytes+' B');
    if(f.kind)return [f.kind,f.address??f.sequence].filter(x=>x!=null).join(' ');
    if(f.sample!=null)return '#'+(f.sequence??'')+' '+f.sample;
    if(f.samples?.length)return f.samples.slice(0,4).join(' ');
    if(f.data!=null)return typeof f.data==='number'?'0x'+f.data.toString(16).toUpperCase():String(f.data);
    return compact?label:[label,...Object.entries(f).slice(0,2).map(([k,v])=>k+' '+v)].join(' · ');
  };
  function title(spec){
    const name=api.def(spec.protocol)?.title?.split(' · ')[0]||spec.protocol;
    return spec.next?.id?name+' › '+(spec.next.options?.title||api.def(spec.next.id)?.title||SF.wire.title[spec.next.id]):name;
  }
  function state(){
    const all=list(),count=all.reduce((n,t)=>n+t.rows.length,0);
    visibility.textContent=enabled?'协议已显示':'协议已隐藏';
    visibility.setAttribute('aria-pressed',String(enabled));visibility.title=enabled?'隐藏所有协议轨道，保留结果':'重新显示所有协议轨道';
    const failed=all.find(t=>t.error);
    const busy=all.some(t=>t.busy);
    status.textContent=failed?'解码失败 · '+failed.error:busy?'正在解析…':all.length?all.length+' 轨 · '+count.toLocaleString()+' 笔':'';
    status.title=status.textContent;status.dataset.error=String(!!failed);
    document.getElementById('scope-records').textContent='事务'+(count?' '+count.toLocaleString():'');
    wb.refresh();
  }
  function refresh(){
    state();paintSoon();drawList();
  }
  function saveDisplay(){
    const key=storageKey();if(!key)return;
    const old=read(key,{});
    const hidden=new Set(old.hidden||[]);
    for(const t of tracks.values())if(t.hidden)hidden.add(t.id);else hidden.delete(t.id);
    save(key,{enabled,hidden:[...hidden]});
  }
  function visible(value=!enabled){enabled=!!value;saveDisplay();refresh();return enabled;}
  function hide(id,value){
    const lane=tracks.get(id);if(!lane)return;
    lane.hidden=value??!lane.hidden;saveDisplay();refresh();
  }
  function remove(id,forget=false){
    const t=tracks.get(id);if(!t)return;
    if(forget)api.store([t.spec],true);
    t.controller?.abort();t.reader?.abort();tracks.delete(id);
    if(presentation?.t===t)presentation=null;
    if(choice?.t===t)choice=null;
    if(focus===id)focus=null;
    refresh();
  }
  async function compute(t){
    if(t.busy){t.dirty=true;return;}
    if(t.controller!==t.reader)t.controller?.abort();
    const controller=t.controller=new AbortController(),owner=session;
    t.busy=true;t.error='';state();
    const task=SF.jobs?.start({title:'协议解码',stage:t.title,file:t.spec.instance,owner:'track.'+t.uid,panel:'lab-transactions',
      cancel:why=>{controller.abort();if(t.controller===controller&&tracks.get(t.id)===t){t.busy=false;t.paused=why==='已取消';refresh();}},
      retry:()=>{if(tracks.get(t.id)===t)return compute(t);}});
    t.paused=false;
    try{
      const names=Object.values(t.spec.mapping),native=info().native;
      const page=native&&!SF.traceAdapter?.readonly()&&SF.clockedTrack?.config(t.spec)?await SF.clockedTrack.open(t.spec,controller.signal,task,
        ()=>{
          if(t!==tracks.get(t.id)||owner!==session||controller!==t.reader)return;
          if(focus===t.id)ui?.list.refresh();
          if(enabled&&!t.hidden)paintSoon();
        },
        err=>{if(!controller.signal.aborted&&controller===t.reader){t.error=reason(err);state();}}
      ):null;
      if(controller.signal.aborted||owner!==session||tracks.get(t.id)!==t)return;
      if(page&&!page.eager){
        t.reader?.abort();t.reader=controller;t.paged=page;t.rows={length:page.length};t.starts=t.ends=[];task?.done();
        return t;
      }
      const raw=page?null:native?await SF.traceNative.range(names,0,undefined,controller.signal):source.snapshot(names);
      if(controller.signal.aborted||owner!==session)return;
      const rows=page?page.eager:await api.decode(raw,t.spec,controller.signal);
      if(controller.signal.aborted||owner!==session||tracks.get(t.id)!==t)return;
      const times=new Float64Array(rows.length),ends=new Float64Array(rows.length);
      let last=-Infinity;
      for(let i=0;i<rows.length;i++){
        const r=rows[i];r.end??=r.start;
        if(!td.validTime(r.start)||!td.validTime(r.end)||r.end<r.start||r.start<last)
          throw Error('波形解码器必须按时间返回有效的起止刻度');
        times[i]=last=r.start;ends[i]=Math.max(r.end,ends[i-1]??0);
      }
      t.reader?.abort();t.reader=null;t.paged=null;t.rows=rows;t.starts=times;t.ends=ends;task?.done();
    }catch(e){
      if(!controller.signal.aborted){task?.fail(e);t.error=reason(e);if(t.paged&&!t.paged.valid()){t.reader?.abort();t.paged=null;t.rows=[];t.starts=t.ends=[];}}
    }finally{
      if(controller.signal.aborted)task?.invalidate('轨道已关闭');
      if(t.controller===controller)t.busy=false;
      if(owner===session&&!controller.signal.aborted){
        for(const selection of [choice,presentation]){
          if(selection?.t!==t)continue;
          const record=get(t,selection.i);
          if(record&&record.start===selection.r?.start)selection.r=record;
          else if(selection===choice)choice=null;
          else presentation=null;
        }
        refresh();
        if(t.dirty){t.dirty=false;schedule();}
      }
    }
    return t;
  }
  async function add(spec,{remember=false,hidden=false,reveal=true}={}){
    const current=info(),lookup=new Map(current.signals.map(s=>[s.name,s]));
    const issues=roles.restore(spec,{lookup},api.def(spec.protocol));
    if(issues.length)throw Error(issues.join('，'));
    if(remember)api.store([spec]);
    const id=api.idOf(spec),prior=tracks.get(id);
    if(prior)remove(id);
    const t={id,spec,hidden,uid:++uid,signals:new Set(Object.values(spec.mapping)),title:title(spec),rows:[],starts:[],ends:[],error:'',busy:false};
    tracks.set(id,t);
    if(reveal){enabled=true;host.scrollTop=0;saveDisplay();}
    refresh();
    return compute(t);
  }
  function schedule(){
    if(timer||!tracks.size)return;
    const owner=session;
    timer=setTimeout(()=>{
      timer=0;
      if(owner===session)for(const t of tracks.values())if(!t.paused)compute(t);
    },140);
  }
  function clear(){
    session++;clearTimeout(timer);timer=0;
    for(const t of tracks.values()){t.controller?.abort();t.reader?.abort();}
    tracks.clear();choice=presentation=focus=null;
    const prefs=storageKey()?read(storageKey(),{}):{};
    enabled=prefs.enabled!==false;
    state();drawList();
  }
  async function restore(){
    clear();
    const data=info();
    if(!project()||!data.signals.length||data.origin==='desk-atlas')return;
    const trace={lookup:new Map(data.signals.map(s=>[s.name,s]))},items=api.templates();
    const prefs=read(storageKey(),{}),saved=session;
    // Untrusted project files cannot initiate plug-in decoding. An installed
    // plug-in requires another explicit selection after changing recordings.
    for(const spec of items){
      if(session!==saved)break;
      if(spec.protocol.startsWith('plugin.')||spec.next?.id?.startsWith('plugin.'))continue;
      if(roles.restore(spec,trace,api.def(spec.protocol)).length)continue;
      await add(spec,{hidden:prefs.hidden?.includes(api.idOf(spec)),reveal:false});
    }
  }
  when('bind',restore);when('sample',schedule);when('change',()=>{
    for(const t of tracks.values())if(t.busy){t.controller?.abort();t.busy=false;}
    schedule();
  });
  when('indexed',schedule);
  document.addEventListener('sf:workspace-changed',()=>{clear();paintSoon();});
  let selectionRequest=0;
  const get=(t,i)=>t?.paged?t.paged.get(i):t?.rows?.[i];
  const rank=(entries,i)=>{
    if(!entries)return i;
    if(entries.rank)return entries.rank(i);
    const j=td.lower(entries,i);
    return entries[j]===i?j:-1;
  };
  async function select(t,i,intent='preview',origin=panel){
    const pulse=++selectionRequest,stream=t.paged;
    let r=get(t,i);
    if(!r&&stream){
      try{r=await stream.read(i);}catch(e){if(e.name!=='AbortError')SF.toast(reason(e));return;}
    }
    if(!r||pulse!==selectionRequest||stream!==t.paged||t!==tracks.get(t.id))return;
    const summary=brief(r),stamp=clock(r.start),label=t.title+' · '+summary;
    const fields={'时间':stamp,'结束':clock(r.end),'实例':t.spec.instance,...r.fields};
    if(r.errors?.length)fields['异常']=r.errors.join(' · ');
    const event={source:origin,intent,kind:'协议事务',title:label,time:r.start,trackId:t.id,trackIndex:i,
      fields,signals:[...t.signals],transaction:r,mapping:t.spec.mapping,registers:r.registers||[],
      status:stamp+' · '+label,actions:[{label:'定位波形',action:()=>select(t,i,'locate')}]};
    if(origin==='hdl'||!wb.locked('hdl'))showOnWave(t,i,intent,r);
    if(origin===panel||!wb.locked(panel))showInList(t,i,r);
    wb.inspect(event);
  }
  function showOnWave(t,i,intent,r){
    presentation={t,i,r};
    if(intent==='locate'){
      wb.open('hdl');SF.hdl.show('wave');source.locate(r.start,r.end);
    }else paintSoon();
  }
  function showInList(t,i,r=get(t,i)){
    choice={t,i,r};
    if(!ui)return;
    if(focus!==t.id){focus=t.id;drawList(true);}
    const index=rank(ui.filtered,i);
    ui.list.select(index,index>=0);
    details();
  }
  function openList(t,index){
    const switched=t&&focus!==t.id;
    if(t)focus=t.id;
    wb.open(panel,{referencePanel:'hdl',direction:'below'});
    if(switched)drawList(true);
    if(t&&index!=null)showInList(t,index);
    else drawList();
  }
  function measure(model){
    const show=enabled?list().filter(t=>!t.hidden):[];
    model.tracks=show;
    if(!show.length)return;
    const n=show.length*height;
    model.protocolHeight=n;model.height+=n;
    for(const group of model.groups){group.top+=n;group.bottom+=n;}
  }
  when('measure',measure);
  function laneHeader(node,t,y,w){
    const zone=svg(node,'g',{'data-scope-command':'configure','data-track':t.uid,class:'scope-link',role:'button'});
    svg(zone,'title',{},t.title+' · '+t.spec.instance+'，点击配置协议');
    svg(zone,'rect',{x:0,y,width:w-1,height,fill:'var(--paper-2)'});
    const max=Math.max(3,Math.floor((w-32)/6.4));
    const short=s=>s.length>max?s.slice(0,max-1)+'…':s;
    svg(zone,'text',{x:6,y:y+13,class:'scope-track-label'},short(t.title));
    const name=t.spec.instance;
    svg(zone,'text',{x:6,y:y+26,class:'scope-instance'},name.length>max?'…'+name.slice(-Math.max(2,max-1)):name);
    const hide=svg(node,'g',{'data-scope-command':'hide','data-track':t.uid,class:'scope-link',role:'button'});
    svg(hide,'rect',{x:w-24,y:y+4,width:20,height:height-8,fill:'transparent'});
    svg(hide,'text',{x:w-20,y:y+21,class:'scope-x'},'×');
    svg(hide,'title',{},'隐藏此协议轨道，在事务面板可恢复');
  }
  function paint(f){
    const {plot,v,labelW,dx,offset,top,model,H,plotW}=f;
    if(!model.tracks?.length)return;
    const min=Math.max(0,Math.floor(offset/height)),max=Math.min(model.tracks.length,Math.ceil((offset+H-top)/height));
    for(let index=min;index<max;index++){
      const t=model.tracks[index],y=top+index*height-offset,xend=labelW+plotW;
      laneHeader(plot,t,y,labelW);
      svg(plot,'rect',{x:labelW,y,width:plotW,height:height-1,class:'scope-stripe'});
      if(!t.rows.length){
        svg(plot,'text',{x:labelW+8,y:y+21,class:t.error?'scope-bad':'scope-instance'},
          t.error|| (t.busy?'解码中…':'范围内没有传输'));continue;
      }
      let groups;
      if(t.paged)groups=t.paged.visible(v.a,v.b,dx);
      else{
        groups=[];
        let i=td.lower(t.ends,v.a),right=td.upper(t.starts,v.b);
        while(i<right){
          const r=t.rows[i],x=Math.max(labelW,labelW+(r.start-v.a)*dx);
          const cell=Math.max(0,Math.floor((x-labelW)/3));
          const next=t.starts[i+1]<(v.a+(cell+1)*3/dx)?Math.min(right,td.lower(t.starts,v.a+(cell+1)*3/dx)):i+1;
          groups.push({r,i,start:r.start,count:next-i});i=next;
        }
      }
      for(let k=0;k<groups.length;k++){
        const {i,count,start,loading}=groups[k],next=i+count;
        const r=groups[k].r||{start,end:start,label:loading?'正在读取…':count.toLocaleString()+' 笔',fields:{},errors:[]};
        const x=Math.max(labelW,labelW+(start-v.a)*dx);
        const isPoint=r.end===r.start;
        const bound=k+1<groups.length?labelW+(groups[k+1].start-v.a)*dx:xend;
        const end=Math.min(xend,Math.max(x+2.7,isPoint?Math.min(x+134,bound-2):labelW+(r.end-v.a)*dx));
        const width=Math.max(2,end-x-1);
        const selected=t===presentation?.t&&presentation.i>=i&&presentation.i<next;
        const group=svg(plot,'g',{'data-track-hit':loading?null:i,'data-track':t.uid,'data-count':count,role:'button',
          class:'scope-event'+(r.errors.length?' is-error':'')+(selected?' is-active':'')});
        svg(group,'rect',{x,y:y+4,width,height:height-9,rx:Math.min(5,width/3)});
        if(isPoint&&width>8)svg(group,'path',{d:'M'+(x+1)+' '+(y+4)+'v'+(height-9)});
        const title=brief(r,true);
        if(width>=22){
          const n=Math.floor((width-10)/6.7);
          svg(group,'text',{x:x+5,y:y+20},title.length>n?title.slice(0,Math.max(1,n-1))+'…':title);
        }
        svg(group,'title',{},clock(r.start)+' · '+brief(r)+(count>1?' · '+count+' 笔，双击放大':'')+
          (r.errors.length?'\n'+r.errors.join('，'):''));
      }
    }
  }
  when('paint',paint);
  when('lane',(f,row,sig,text)=>{
    if(!enabled||!presentation||presentation.t.hidden||!presentation.t.signals.has(sig.name))return;
    const r=presentation.r;if(!r)return;
    text.classList.add('scope-match');
    if(r.start>f.v.b||r.end<f.v.a)return;
    const left=f.labelW+Math.max(0,r.start-f.v.a)*f.dx,right=f.labelW+(Math.min(f.v.b,r.end)-f.v.a)*f.dx;
    svg(f.plot,'rect',{x:Math.max(f.labelW,left-2),y:row.top-f.offset,width:Math.max(4,right-left+3),
      height:row.bottom-row.top,class:'scope-highlight','pointer-events':'none'});
  });
  function hit(e){
    const cmd=e.target?.closest?.('[data-track],[data-track-hit]');
    if(!cmd)return;
    const t=list().find(x=>x.uid===Number(cmd.dataset.track));
    if(t)return {t,cmd,i:cmd.hasAttribute('data-track-hit')?Number(cmd.dataset.trackHit):null};
  }
  function configure(track,initial){return SF.protocolSetup.open(track,initial);}
  let lastClick=null;
  host.addEventListener('click',e=>{
    const h=hit(e);if(!h)return;
    e.stopPropagation();
    const {t,i,cmd}=h;
    if(i!=null){
      const now=performance.now();
      const again=lastClick?.t===t&&lastClick.i===i&&now-lastClick.ts<430;
      lastClick={t,i,ts:now};
      select(t,i,again||e.detail===2?'locate':'preview','hdl');
      if(again)lastClick=null;
    }else if(cmd.dataset.scopeCommand==='hide')hide(t.id,true);
    else configure(t);
  },true);
  host.addEventListener('dblclick',e=>{
    const h=hit(e);if(!h)return;
    e.stopPropagation();e.preventDefault();
    if(h.i!=null)select(h.t,h.i,'locate','hdl');
  },true);
  host.addEventListener('contextmenu',e=>{
    const h=hit(e);if(!h)return;
    e.stopImmediatePropagation();e.preventDefault();
    const {t,i}=h;
    if(i!=null)select(t,i,'preview','hdl');
    const items=[
      {label:'查看事务列表',action:()=>openList(t,i),id:'protocol.records'},
      {label:'修改信号映射…',action:()=>configure(t),id:'protocol.mapping'},
      {label:'隐藏这条协议轨道',action:()=>hide(t.id,true),id:'protocol.hide'},
      {label:'关闭这条解码轨道',action:()=>remove(t.id),id:'protocol.remove'}];
    SF.appActions.openContextMenu([{title:t.title,items}],e.clientX,e.clientY);
  },true);
  function details(){
    if(!ui)return;
    const f=document.createDocumentFragment(),t=choice?.t,r=choice?.r;
    if(!r||focus!==t.id)f.append(note('单击预览，双击定位。右键波形轨道可配置、隐藏或关闭。'));
    else{
      f.append(row(el('strong','',r.label),el('code','',clock(r.start)+' – '+clock(r.end))));
      if(r.errors.length)f.append(note(r.errors.join(' · '),true));
      const dl=el('dl','wb-props');
      for(const [k,v] of Object.entries(r.fields))if(v!=null)dl.append(el('dt','',k),el('dd','',typeof v==='object'?JSON.stringify(v):v));
      if(r.bytes?.length)dl.append(el('dt','','原始字节'),el('dd','',SF.wire.hex(r.bytes)));
      f.append(dl);
      const buttons=row(btn('定位波形',null,()=>select(t,choice.i,'locate')),btn('属性',null,()=>wb.open('lab-properties')));
      f.append(buttons);
      wave.trigger('details',{node:f,t,r,index:choice.i});
    }
    ui.detail.replaceChildren(f);
  }
  function focusLane(){return tracks.get(focus)||list()[0];}
  function renderRow(i){
    const t=focusLane(),index=ui.filtered?ui.filtered.at(i):i,r=get(t,index);
    if(!r)return btn('读取第 '+(index+1).toLocaleString()+' 笔…',null,()=>select(t,index),'scope-record is-loading');
    const button=btn(clock(r.start)+' '+brief(r),null,()=>select(t,index),'scope-record');
    button.replaceChildren(el('time','',clock(r.start)),el('span','',brief(r)),el('small','',r.errors.length?'异常':r.label));
    button.dataset.state=r.errors.length?'error':'ok';
    button.title=[r.label,brief(r),...r.errors].join(' · ');
    button.ondblclick=()=>select(t,index,'locate');
    button.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();select(t,index,'locate');}};
    return button;
  }
  function drawList(reset=false){
    if(!ui)return;
    const t=focusLane(),prev=focus;
    focus=t?.id||null;
    SF.lab.options(ui.track,list().map(l=>[String(l.uid),(l.hidden?'○ ':'')+l.title+' · '+l.spec.instance]),String(t?.uid));
    ui.track.disabled=!t;ui.hide.disabled=ui.close.disabled=ui.setup.disabled=!t;
    ui.hide.textContent=t?.hidden?'显示轨道':'隐藏轨道';
    const q=ui.search.value.trim().toLowerCase(),bad=ui.bad.checked;
    const filter=t&&(bad||q);
    ui.lookup?.abort();ui.lookup=null;ui.filtered=null;
    const commit=matches=>{
      ui.filtered=matches;
      const n=matches?.length??t?.rows.length??0;
      ui.caption.textContent=t?.error||(!t?'尚无解码记录。使用「添加协议」选择信号。':t.busy?'正在解析…':n.toLocaleString()+' 笔 · '+t.title);
      ui.caption.dataset.error=String(!!t?.error);
      ui.list.set(n,reset||prev!==focus);
      ui.list.select(t&&choice?.t===t?rank(matches,choice.i):-1,false);
      details();
    };
    if(filter&&t.paged){
      const task=ui.lookup=new AbortController(),rows=t.paged;
      ui.list.set(0);ui.caption.textContent='正在筛选传输…';
      rows.find({q,bad},task.signal,(done,total)=>{
        if(ui?.lookup===task)ui.caption.textContent='正在筛选 · '+done.toLocaleString()+' / '+total.toLocaleString();
      }).then(hits=>{
        if(ui?.lookup===task&&rows===t.paged&&rows.valid())commit(hits);
      }).catch(e=>{
        if(ui?.lookup===task&&e.name!=='AbortError'){ui.caption.textContent=reason(e);ui.caption.dataset.error='true';}
      });
      return;
    }
    if(filter){
      const entries=[];
      t.rows.forEach((r,i)=>{
        if(bad&&!r.errors.length)return;
        if(q&&!(brief(r)+' '+r.label+' '+JSON.stringify(r.fields)+' '+r.errors.join(' ')).toLowerCase().includes(q))return;
        entries.push(i);
      });
      commit(entries);
    }else commit(null);
  }
  function mount(node,{signal}){
    const track=field('协议轨道','',[]),search=field('过滤事务','',null,{type:'search',placeholder:'搜索地址、字段、值…'});
    const bad=field('仅异常',false,null,{type:'checkbox'});
    const check=el('label','scope-check');check.append(bad,'仅异常');
    const setup=btn('调整映射',null,()=>configure(focusLane())),hideButton=btn('隐藏轨道',null,()=>hide(focus));
    const close=btn('关闭轨道',null,()=>remove(focus));
    const head=row(track,search,check);head.classList.add('scope-record-head');
    const caption=note(''),list=el('div','scope-record-list'),detail=el('section','scope-detail'),body=el('div','scope-record-body');
    const buttons=row(btn('添加协议',null,()=>configure()),setup,hideButton,close);
    buttons.classList.add('scope-actions');
    body.append(list,detail);node.append(head,buttons,caption,body);
    ui={track,search,bad,setup,hide:hideButton,close,caption,detail,list:virtual(list,renderRow,32),filtered:null};
    track.onchange=()=>{focus=SF.tracks.list().find(t=>String(t.uid)===track.value)?.id;search.value='';drawList(true);};
    let delay;search.oninput=()=>{clearTimeout(delay);delay=setTimeout(()=>drawList(true),130);};
    bad.onchange=()=>drawList(true);
    drawList();
    signal.addEventListener('abort',()=>{clearTimeout(delay);ui?.lookup?.abort();ui?.list.dispose();ui=null;},{once:true});
  }
  function actions(){
    const ready=!!info().signals.length;
    return [{id:'protocol.add',label:'添加协议解码…',glyph:'add',action:()=>configure(),core:1},
      {id:'protocol.visible',label:enabled?'隐藏所有协议轨道':'显示所有协议轨道',checked:enabled,glyph:'hdl',action:()=>visible(),core:2},
      {id:'protocol.refresh',label:'重新解析波形',glyph:'refresh',action:()=>Promise.all(list().map(t=>compute(t))),core:3,
        disabled:!ready||!tracks.size,reason:'请先确认一组协议映射'},
      {id:'protocol.templates',label:'管理信号映射模板…',glyph:'tune',action:()=>SF.protocolSetup.templates()},
      {id:'protocol.fields',label:'自定义协议字段…',glyph:'editor',action:()=>SF.protocolSetup.fields()},
      {id:'protocol.close',label:'停止并关闭全部协议解码',glyph:'close',disabled:!tracks.size,reason:'没有活动的协议轨道',
        action:()=>{clear();paintSoon();}}];
  }
  wb.define({id:panel,title:'协议事务',group:'data',glyph:'hdl',mount,actions});
  wb.provide('hdl',()=>[
    {id:'wave.decode',label:'波形协议解码…',glyph:'scopeDecode',action:()=>{SF.hdl.show('wave');configure();},core:info().active?3:0},
    {id:'wave.transactions',label:'查看协议事务',glyph:'registers',action:()=>openList()},
    ...actions().filter(x=>x.id!=='protocol.add').map(x=>({...x,core:0}))
  ]);
  when('menu:decode',({menu,item,selected})=>{
    menu.append(item('解码所选信号…'+(selected.length?' · '+selected.length:''),false,()=>configure()),
      item('协议事务',false,()=>openList()),item('显示协议轨道',enabled,()=>visible()));
  });
  when('bind',()=>{lastClick=null;});
  document.getElementById('scope-decode').onclick=()=>configure();
  document.getElementById('scope-records').onclick=()=>openList();
  visibility.onclick=()=>visible();
  SF.tracks={add,list,select,remove,hide,visible,openList,configure,restore,clear,enabled:()=>enabled,chosen:()=>choice,
    refresh:()=>Promise.all(list().map(t=>compute(t)))};
  state();
})(window.SF);
