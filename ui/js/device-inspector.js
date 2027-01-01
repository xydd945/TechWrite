/* A record points at the original bytes. Inspecting a field does not change
   capture state. Plots sample a specified lane, never the TCP arrival rate. */
(function(SF){
  'use strict';
  const {el,btn,wb,field,note,row,handle,label,modal}=SF.lab,D=SF.deviceData,wire=SF.wire;
  const str=x=>x===null?'—':typeof x==='object'?JSON.stringify(x):String(x);
  const tones=['--accent','--term-ochre','--term-purple','--term-blue','--term-red','--term-green'];
  function time(t){
    if(t==null)return '—';
    const ms=Number(t/1000000n);
    if(!Number.isSafeInteger(ms)||!Number.isFinite(new Date(ms).valueOf()))return String(t);
    return new Date(ms).toISOString().slice(11,23)+String((t/1000n)%1000n).padStart(3,'0');
  }
  function inspect(host,s,item){
    host.replaceChildren();
    if(!item){host.append(note('选择一条记录，查看字段和原始字节。'));return;}
    const info=s.inspect(item.index),bytes=item.bytes,head=el('div','io-detail-head');
    const copy=btn('复制 HEX','copy',handle(()=>navigator.clipboard.writeText(wire.hex(bytes))));
    head.append(el('strong','','#'+(item.index+1)+' · '+info.label),copy);
    const stamp=note(item.time==null?'没有原始时间戳':s.panel==='lab-pcie'?
      '记录时间 '+item.time+' ns · Δt '+(BigInt(item.time)-s.firstPacketTime)+' ns':
      item.time+' ns · UTC '+time(item.time)+String(item.time%1000n).padStart(3,'0'));
    const meta=note([s.kind==='capture'||s.kind==='offline'?item.source:'',item.peer&&item.peer!==s.id?item.peer:'',item.channel||'',item.bytes.length+' B',
      item.original>item.bytes.length?'原长 '+item.original+' B':''].filter(Boolean).join(' · '));
    host.append(head,stamp,meta);
    if(item.annotation)host.append(note(item.annotation));
    if(item.errors.length)host.append(note(item.errors.join(' · '),true));
    const box=el('div','io-bytes'),caption=el('span',''),fields=el('div','io-fields');
    const pages=Math.max(1,Math.ceil(bytes.length/256)),segments=[];
    let page=0,selected=null;
    const prev=btn('上一页','back',()=>{if(page>0){page--;paint();}});
    const next=btn('下一页','forward',()=>{if(page+1<pages){page++;paint();}});
    const choose=(entry,scroll=true)=>{
      selected=entry;
      if(entry?.range&&scroll)page=Math.floor(entry.range[0]/256);
      for(const b of segments)b.node.classList.toggle('is-selected',b===entry);
      paint();
    };
    function paint(){
      const first=page*256,until=Math.min(first+256,bytes.length);
      caption.textContent=pages>1?'字节 · '+(page+1)+' / '+pages:'原始字节';
      prev.hidden=next.hidden=pages===1;prev.disabled=!page;next.disabled=page===pages-1;
      const [from,length]=selected?.range||[-1,0],nodes=[];
      for(let j=first;j<until;j++){
        const at=j;
        const part=el('button','io-byte',bytes[j].toString(16).padStart(2,'0').toUpperCase());
        part.type='button';part.dataset.at=j;part.title='#'+j+' · '+bytes[j];
        if(j>=from&&j<from+length)part.classList.add('is-selected');
        part.onclick=()=>{
          const cell=segments.findLast(e=>e.range&&at>=e.range[0]&&at<e.range[0]+e.range[1]);
          if(cell){cell.node.closest('details').open=true;choose(cell,false);cell.node.scrollIntoView?.({block:'nearest'});}
          else choose({range:[at,1]},false);
        };
        nodes.push(part);
      }
      box.replaceChildren(...nodes);
    }
    function addLayer(layer){
      const area=el('details','io-layer');area.open=!!layer.errors?.length||!info.layers.includes(layer)||info.layers.indexOf(layer)>=info.layers.length-2;
      const head=el('summary','',layer.label||layer.protocol);
      if(layer.errors?.length)head.classList.add('is-error');
      area.append(head);
      for(const [name,value] of Object.entries(layer.fields||{})){
        const b=el('button','io-field'),range=layer.ranges?.[name];
        const cell={node:b,range};
        b.append(el('span','',name),el('code','',str(value)));
        b.title=name+' · '+str(value)+(range?' · '+range[0]+'–'+(range[0]+range[1]-1)+' B':'');
        b.onclick=()=>choose(cell);
        b.ondblclick=()=>{if(range&&[1,2,3,4].includes(range[1])){
          s.channels=[{name,offset:range[0],size:range[1],payload:false,little:false,signed:false}];
          s.channelDirection=item.direction||'';s.showPlot=true;SF.devicePanels.refresh(s.panel);
        }};
        area.append(b);segments.push(cell);
      }
      fields.append(area);
    }
    for(const layer of info.layers)addLayer(layer);
    host.append(fields);
    const plugin=[s.spec.parser,s.spec.payloadParser].find(k=>k?.startsWith('plugin.'));
    if(plugin){
      const run=btn('使用已选插件解析当前帧',null,handle(async()=>{
        run.disabled=true;
        try{
          const rows=await s.inspectExternal(item.index);
          if(!fields.isConnected)return;
          for(const part of rows)addLayer(part);
          run.textContent=rows.length+' 条插件解析结果';
        }catch(e){run.disabled=false;throw e;}
      }));
      host.append(run);
    }
    host.append(row(caption,prev,next),box);
    paint();
  }
  function projected(s,preview=false){
    const list=s.channels?.length?s.channels:[{name:'CH0',offset:0,size:1}];
    const direction=s.channelDirection??'rx',entries=[];
    for(let k=s.matches.length-1;k>=0;k--){
      const i=s.matches[k];
      if(direction&&s.items[i].direction&&s.items[i].direction!==direction)continue;
      entries.push(s.items[i]);
      if(preview&&entries.length>=4096)break;
    }
    return D.channels(entries.reverse(),list);
  }
  function plot(host,s){
    if(!s.showPlot){host.hidden=true;return;}
    host.hidden=false;
    const data=projected(s,true);
    let canvas=host.querySelector('canvas'),legend=host.querySelector('.io-legend');
    if(!canvas){
      canvas=el('canvas','io-chart');legend=el('div','io-legend');host.replaceChildren(canvas,legend);
    }
    const W=canvas.clientWidth,H=canvas.clientHeight;
    if(!W||!H)return;
    const win=canvas.ownerDocument.defaultView,dpr=win.devicePixelRatio||1;
    const css=win.getComputedStyle(canvas),color=key=>css.getPropertyValue(key).trim()||css.color;
    const width=Math.ceil(W*dpr),height=Math.ceil(H*dpr);
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
    ctx.lineWidth=1;ctx.strokeStyle=color('--line-soft');
    for(let x=0;x<W;x+=Math.max(32,W/16)){ctx.beginPath();ctx.moveTo(x,.5);ctx.lineTo(x,H);ctx.stroke();}
    for(let y=0;y<H;y+=H/4){ctx.beginPath();ctx.moveTo(0,y+.5);ctx.lineTo(W,y+.5);ctx.stroke();}
    legend.replaceChildren();
    if(!data.records.length){legend.append(note('没有匹配的通道样本'));return;}
    let lo=Infinity,hi=-Infinity;
    for(const c of data.channels){lo=Math.min(lo,c.stats.min);hi=Math.max(hi,c.stats.max);}
    const count=data.records.length;
    for(const [k,c] of data.channels.entries()){
      const ink=color(tones[k%tones.length]),label=el('span','',c.name+'  '+c.values.at(-1)+'  ·  '+c.stats.min+' … '+c.stats.max);
      label.style.color=ink;label.title='显示最近 '+count+' 条 · 平均 '+c.stats.avg.toPrecision(6)+' · RMS '+c.stats.rms.toPrecision(6);
      legend.append(label);ctx.beginPath();ctx.lineWidth=1.35;ctx.strokeStyle=ink;
      for(let i=0;i<count;i++){
        const x=i*W/Math.max(1,count-1),y=hi===lo?H/2:H-6-(c.values[i]-lo)*(H-12)/(hi-lo);
        if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      }
      ctx.stroke();
    }
    const index=e=>Math.max(0,Math.min(count-1,Math.round(e.offsetX*(count-1)/W)));
    canvas.onpointermove=e=>{const i=index(e);canvas.title='#'+(data.records[i].index+1)+' · '+data.channels.map(c=>c.name+' '+c.values[i]).join(' · ');};
    canvas.onclick=e=>s.select(data.records[index(e)].index);
  }
  function analyse(s,type){
    if(!s.channels?.length)return SF.deviceDialogs.channels(s);
    const data=projected(s);
    if(!data.records.length)throw Error('没有匹配当前方向、筛选和通道的帧');
    const rate=field('样本频率 Hz',s.rate||10000,null,{type:'number',min:0.000001,step:'any'});
    const source=field('数据通道','0',data.channels.map((x,i)=>[String(i),x.name]));
    const overlay=field('叠加在已有频谱上',false,null,{type:'checkbox'});
    const fft=type==='fft';
    const dlg=modal(fft?'送到 FFT 频谱':'送到波形图',{text:data.records.length+' 个样本。'+
      (s.metrics.missing?'序列包含缺口，分析按有效样本顺序排列，请确认采样率。':'')+
      (fft?'计算完整选择范围。':'将用所选通道替换当前波形，原始文件不变。'),
      apply:fft?'计算频谱':'打开波形',submit:async()=>{
        if(!rate.checkValidity()||!(+rate.value>0))throw Error('请检查采样率');
        s.rate=+rate.value;
        if(fft){
          const c=data.channels[+source.value];
          await SF.spectrum.fromSamples(Float64Array.from(c.values),s.rate,s.name+' · '+c.name,{overlay:overlay.checked});
        }else{
          const trace=D.toWave(data,s.rate,s.name);SF.scope.open(trace);
          const revision=SF.scope.info().id;
          s.waveRef={revision,records:data.records.map(r=>r.index)};
          wb.status('已打开 '+s.name+' · '+data.channels.length+' 条通道');
        }
      }});
    dlg.body.append(label(rate));
    if(fft)dlg.body.append(label(source),label(overlay));
    for(const c of data.channels)dlg.body.append(note(c.name+' · '+c.stats.min+' … '+c.stats.max+' · 平均 '+c.stats.avg.toPrecision(5)+' · RMS '+c.stats.rms.toPrecision(5)));
    dlg.show(rate);
  }
  SF.deviceInspector={inspect,plot,analyse,projected,time};
})(window.SF);
