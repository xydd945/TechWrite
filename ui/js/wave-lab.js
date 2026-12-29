/* Recorded waveform transformations. Neither edited samples nor derived
   columns drive the circuit. Driving a pin remains an explicit action. */
(function(SF){
  'use strict';
  SF.createWaveLab=function({wave,render,stop,valueAt}){
    const math=SF.waveSignal,host=document.getElementById('wave-lab');
    if(!host)return null;
    const $=name=>host.querySelector('[data-lab="'+name+'"]');
    const undo=[],redo=[],derived=[];
    const picker=$('signal');
    let pickerSearch=null;
    function chooseSignal(){
      const field=$('signal');
      selected=field===picker?wave.signals[field.selectedIndex]:wave.signals[positions().get(field.value)];
      field.setCustomValidity?.(selected?'':'请输入完整信号名');
      abort();info(selected?.expression||(!selected?'没有匹配的信号':''));
    }
    function populate(){
      if(wave.signals.length>256&&SF.lab?.signalField){
        if(!pickerSearch){
          pickerSearch=SF.lab.signalField('分析信号','',()=>wave.signals);
          pickerSearch.input.dataset.lab='signal';
          pickerSearch.input.addEventListener('input',chooseSignal);
          pickerSearch.input.onchange=chooseSignal;
          pickerSearch.control.className='wave-edit-field';
        }
        if(picker.closest('.wave-edit-field')?.parentElement)picker.closest('.wave-edit-field').replaceWith(pickerSearch.control);
        return;
      }
      if(pickerSearch?.control.parentElement)pickerSearch.control.replaceWith(picker.closest('.wave-edit-field'));
      const list=document.createDocumentFragment();
      for(const sig of wave.signals)list.append(new Option(sig.name+' · '+sig.bits+' b',sig.name));
      picker.replaceChildren(list);
    }
    let selected,worker,cache,cacheLength,indices,columns,markers=false,busy=false;
    const anchorTimes=new Map();
    const lastIndex=()=>Math.max(0,(wave.trace?.available??wave.samples.length)-1);
    async function resolveMarker(index){
      const owner=wave.trace;
      if(!owner?.native||anchorTimes.has(index)||index<0||index>lastIndex())return;
      anchorTimes.set(index,null);
      try{
        const tick=await SF.traceNative.timeOf(index);
        if(owner===wave.trace){anchorTimes.set(index,tick);if(markers)render();}
      }catch{anchorTimes.delete(index);}
    }
    function positions(){
      if(columns!==wave.signals||indices?.size!==wave.signals.length){
        columns=wave.signals;
        indices=new Map(columns.map((s,i)=>[s.name,i]));
      }
      return indices;
    }
    function calculate(row,record){
      if(!derived.length)return;
      const pos=positions();
      for(const sig of derived){
        row[pos.get(sig.name)]=sig.formula.get(name=>record?valueAt(record,pos.get(name)):row[pos.get(name)]).map(b=>b===0||b===1?b:null);
      }
    }
    let rangePending=false;
    function range(){
      if(rangePending)throw Error("编辑区间没有就绪");
      const last=wave.samples.length?lastIndex():-1;
      const a=Number($('a').value||0),b=$('b').value===''?last:Number($('b').value);
      if(last<0||!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<a||b>last)
        throw Error('选区必须在 0 至 '+last+' 之间，且 A ≤ B');
      return [a,b];
    }
    function info(text){$('status').textContent=text;}
    function abort(){worker?.terminate();worker=null;$('spectrum').hidden=true;}
    function update(){
      if(!host.open)return;
      const replaced=cache!==wave.signals||cacheLength!==wave.signals.length;
      if(replaced){
        cache=wave.signals;cacheLength=wave.signals.length;populate();
        if(!wave.signals.includes(selected))selected=wave.signals[0];
      }
      const field=$('signal');
      if(selected&&field.value!==selected.name){field.value=selected.name;field.setCustomValidity?.('');}
      $('b').placeholder=String(Math.max(0,lastIndex()));
      $('undo').disabled=!undo.length;$('redo').disabled=!redo.length;
      $('delta').textContent='Δ '+(Number($('b').value||$('b').placeholder)-Number($('a').value||0))+' 点';
    }
    function reset(){
      unlockRange();abort();anchorTimes.clear();busy=false;undo.length=redo.length=derived.length=0;
      derived.push(...wave.signals.filter(s=>s.formula).sort((a,b)=>a.sequence-b.sequence));
      $('b').value='';$('a').value='0';markers=false;
      cache=columns=selected=null;info('');update();
    }
    function redraw(){abort();cache=null;update();render();}
    function mode(name){
      const viewOnly=SF.traceAdapter?.readonly();
      if(viewOnly)name='fft';
      for(const b of host.querySelectorAll('[data-mode]'))b.disabled=!!viewOnly&&b.dataset.mode!=='fft';
      for(const b of host.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===name));
      for(const part of host.querySelectorAll('[data-for]'))part.hidden=!part.dataset.for.split(' ').includes(name);
      info('');update();
    }
    for(const b of host.querySelectorAll('[data-mode]'))b.onclick=()=>mode(b.dataset.mode);
    const close=()=>{if(host.close)host.close();else host.open=false;};
    for(const key of ['close','done'])if($(key))$(key).onclick=close;
    function select(index,tab='edit'){
      selected=wave.signals[index]||selected||wave.signals[0];
      mode(tab);
      if(!host.open){if(host.showModal)host.showModal();else host.open=true;}
      update();
      $({edit:'values',derive:'expr',fft:'rate'}[tab])?.focus();
    }
    function action(key,fn){
      $(key).onclick=()=>{
        if(busy)return;
        try{
          info('');
          const result=fn();
          if(result?.then){
            const record=wave.samples;
            busy=true;
            result.catch(err=>{if(wave.samples===record)info(err.message||String(err));})
              .finally(()=>{if(wave.samples===record){busy=false;update();}});
          }
        }catch(err){info(err.message||String(err));}
      };
    }
    function commit(change){
      stop();change.apply();undo.push(change);redo.length=0;redraw();SF.scope?.changed();
    }
    function edit(){
      const [a,b]=range();
      if(!selected||selected.formula)throw Error('请选中一条原始信号，派生值会自动更新');
      if(wave.trace?.native){
        const words=$('values').value.trim().split(/[\s,]+/).map(n=>math.literal(n,selected.bits).reverse().join(''));
        const name=selected.name,owner=wave.trace;
        return SF.traceNative.write(name,a,b,words).then(()=>{
          if(owner!==wave.trace)return;
          undo.push({native:true});redo.length=0;redraw();
          info('已覆盖 '+(b-a+1)+' 个采样点，原文件未修改');
        });
      }
      const values=$('values').value.trim().split(/[\s,]+/).map(s=>
        math.literal(s,selected.bits).map(bit=>bit===0||bit===1?bit:null));
      const rows=wave.samples.slice(a,b+1),old=rows.map(r=>r.v?.[positions().get(selected.name)]);
      const sig=selected;
      function write(seq){
        const id=positions().get(sig.name);
        for(const s of [sig,...derived])if(s.net)s.patched=(s.patched||0)+(seq===old?-1:1);
        rows.forEach((row,i)=>{(row.v??=[])[id]=seq[i%seq.length];calculate(row.v,row);
          if(wave.samples.patches&&seq===old&&!row.v.some(value=>value!==undefined))row.v=undefined;
        });
      }
      commit({apply:()=>write(values),undo:()=>write(old)});
      info('已修改 '+rows.length+' 点，仅影响当前记录');
    }
    function background(formula){
      const source=SF.hdl.traceSource.snapshot(formula.sources);
      if(!window.Worker){
        const td=SF.traceData,idx=td.index(source),at=[],values=[];
        for(const t of new Set([idx.from,...td.changes(idx.signals)])){
          const v=formula.read(name=>idx.read(name,t));
          if(v!==values.at(-1)){at.push(t);values.push(v);}
        }
        return Promise.resolve({at,values});
      }
      return new Promise((resolve,reject)=>{
        const worker=new Worker('js/logic-worker.js',{name:'Derived trace'});
        const unbind=SF.scope.when('bind',cancel);
        const job=SF.jobs.start({owner:'wave.derive',panel:'hdl',title:'计算虚拟信号',stage:'表达式',cancel});
        function cancel(){finish(new DOMException('虚拟信号已取消','AbortError'));}
        function finish(error,net){
          unbind();worker.terminate();
          if(error){if(error.name==='AbortError')job.invalidate('记录已关闭');else job.fail(error);reject(error);}
          else{job.done();resolve(net);}
        }
        worker.onmessage=({data})=>{
          if(data.done!=null){job.update({processed:data.done,total:data.total,unit:'刻度'});return;}
          finish(data.error?Error(data.error):null,data.net);
        };
        worker.onerror=e=>finish(Error(e.message||'虚拟信号计算失败'));
        try{worker.postMessage({source,plan:formula.plan});}catch(e){finish(e);}
      });
    }
    async function derive(name=$('name').value.trim(),expression=$('expr').value.trim(),options={}){
      if(!/^[A-Za-z_][\w$]*$/.test(name)||positions().has(name))throw Error('请使用不重复的信号名，例如 check_1');
      const formula=SF.logicPlan.compile(expression,wave.trace?.native?SF.scope.lookup():wave.signals,options);
      const {bits,signed,fraction,encoding,dimensions}=formula;
      const sig={name,bits,signed,fraction,encoding,dimensions,dir:'derived',expression,sequence:derived.length};
      // Keep interpreter functions out of worker messages and IPC.
      Object.defineProperty(sig,'formula',{value:formula});
      Object.defineProperty(sig,'draftOptions',{value:JSON.parse(JSON.stringify(options))});
      const original=wave.samples,revision=SF.scope.revision();
      let activate;
      if(wave.trace?.native)activate=await SF.traceNative.define(sig);
      else if(wave.trace)sig.net=await background(formula);
      if(original!==wave.samples||revision!==SF.scope.revision()||positions().has(name))throw Error('波形已改变，请重新计算');
      commit({apply(){
        activate?.(true);wave.signals.push(sig);derived.push(sig);columns=null;
        wave.opts[name]={bus:true,radix:signed?'signed':'hex'};selected=sig;
        if(!wave.trace)for(const row of wave.samples)calculate(row.v??=[],row);
      },undo(){
        const i=wave.signals.indexOf(sig);
        if(i<0)return;
        wave.signals.splice(i,1);derived.pop();columns=null;
        (wave.samples.visitEdits||wave.samples.forEach).call(wave.samples,row=>row.v?.splice(i,1));
        activate?.(false);delete wave.opts[name];
      }});
      info(name+' = '+expression+' · '+formula.bits+' 位');
      SF.hdl.traceSource.showLanes([name]);SF.scope.pick(name,'single',false);
      return sig;
    }
    function spectrum({bins,step,peak}){
      const canvas=$('spectrum');canvas.hidden=false;
      const w=canvas.clientWidth||420,h=148,dpr=devicePixelRatio||1;
      canvas.width=w*dpr;canvas.height=h*dpr;
      const ctx=canvas.getContext('2d'),style=getComputedStyle(canvas);
      ctx.scale(dpr,dpr);ctx.strokeStyle=style.getPropertyValue('--line');
      for(let i=1;i<=4;i++){ctx.beginPath();ctx.moveTo(0,i*30);ctx.lineTo(w,i*30);ctx.stroke();}
      const max=Math.max(1e-12,bins[peak],bins[0]),width=Math.ceil(w);
      const columns=new Float64Array(width+1);
      bins.forEach((v,i)=>{const x=Math.round(i*w/(bins.length-1));columns[x]=Math.max(v,columns[x]);});
      ctx.fillStyle=style.getPropertyValue('--accent');
      columns.forEach((v,x)=>{if(v)ctx.fillRect(Math.min(x,w-2),120,1.6,-112*v/max);});
      ctx.fillStyle=style.getPropertyValue('--ink-2');ctx.font='11px monospace';
      ctx.fillText('0 Hz',2,139);ctx.textAlign='right';ctx.fillText((step*(bins.length-1)).toPrecision(6)+' Hz',w-2,139);
      const label=i=>(i*step).toPrecision(6)+' Hz · 幅值 '+bins[i].toPrecision(5);
      const summary=bins[peak]<1e-12?'无交流分量':'非直流峰值 '+label(peak);
      canvas.onpointermove=e=>info(label(Math.min(bins.length-1,Math.max(0,Math.round((bins.length-1)*e.offsetX/canvas.clientWidth)))));
      canvas.onpointerleave=()=>info(summary);
      info(summary);
    }
    function fft(){
      const [a,b]=range(),rate=Number($('rate').value);
      if(!selected)throw Error('请先选择信号');
      if(wave.trace?.native&&SF.spectrum){
        const owner=wave.trace;
        return Promise.all([SF.traceNative.timeOf(a),SF.traceNative.timeOf(b)]).then(([start,end])=>{
          if(owner!==wave.trace)return;
          const config=SF.spectralSetup.defaults(selected.name);
          config.from=String(start);config.to=String(end);config.follow=!!SF.measures.book().frequency();
          config.channels[0].encoding=$('signed').checked?'signed':config.channels[0].encoding;
          config.settings.window=$('window').value;
          if(rate>0&&$('rate').value!==$('rate').defaultValue)config.settings.rate=rate;
          close();SF.spectralSetup.setup(null,config);
        });
      }
      const signed=$('signed').checked,index=positions().get(selected.name);
      let actual=rate;
      if(wave.trace && b>a){
        const {times,seconds}=wave.trace;
        const step=times[a+1]-times[a];
        for(let i=a+2;i<=b;i++)if(times[i]-times[i-1]!==step)
          throw Error('VCD 事件时间不均匀，请选等间隔区间再做 FFT');
        if(seconds){actual=1/(step*seconds);$('rate').value=actual;}
      }
      const samples=new Float64Array(b-a+1);
      for(let i=a;i<=b;i++){
        const n=math.number(valueAt(wave.samples.at(i),index));
        samples[i-a]=n===null?NaN:Number(signed?BigInt.asIntN(selected.bits,n):n);
      }
      abort();info('正在计算频谱…');
      worker=new Worker('js/wave-signal.js');
      worker.onerror=()=>{abort();info('频谱计算失败');};
      worker.onmessage=event=>{
        const r=event.data;abort();
        if(r.error)info(r.error);else spectrum(r);
      };
      worker.postMessage({samples,rate:actual,hann:$('window').value==='hann'},[samples.buffer]);
    }
    function cursor(i){
      markers=true;
      const a=+$('a').value,b=+$('b').value;
      if(!$('b').value&&i>=a)$('b').value=i;
      else if(i<b){$('a').value=i;}
      else{$('a').value=i;$('b').value='';}
      redraw();
    }
    function annotate(svg,view,x,dx,height){
      if(!markers)return;
      const ns=svg.namespaceURI;
      for(const key of ['a','b']){
        const index=key==='b'&&!$('b').value?lastIndex():Number($(key).value);
        let location;
        if(wave.trace?.native){
          if(key==='b'&&!$('b').value)location=wave.trace.to;
          else{
            const at=anchorTimes.get(index);
            if(at==null){resolveMarker(index);continue;}
            location=Number(at-wave.trace.base);
          }
        }else location=wave.trace?wave.trace.times[index]:index;
        if(!Number.isFinite(location)||location<view.a||location>view.b)continue;
        const px=x+(location-view.a)*dx;
        const line=document.createElementNS(ns,'line');
        const color=key==='a'?'var(--term-ochre)':'var(--term-purple)';
        for(const [k,v]of Object.entries({x1:px,x2:px,y1:0,y2:height,stroke:color,'stroke-width':1.5,'pointer-events':'none'}))line.setAttribute(k,v);
        const label=document.createElementNS(ns,'text');label.setAttribute('x',px+3);label.setAttribute('y',14);
        label.setAttribute('fill',color);label.textContent=key.toUpperCase();
        svg.append(line,label);
      }
    }
    picker.onchange=chooseSignal;
    for(const key of ['a','b'])$(key).onchange=()=>{markers=true;redraw();};
    action('search-pin',()=>SF.wavePicker.popup(wave.signals,$('expr')));
    action('insert',()=>{if(selected){const f=$('expr');f.setRangeText(JSON.stringify(selected.name),f.selectionStart,f.selectionEnd,'end');f.focus();}});
    action('edit',edit);action('derive',derive);action('fft',fft);
    function history(op){
      const [source,target]=op==='undo'?[undo,redo]:[redo,undo];
      const item=source.at(-1),owner=wave.samples;if(!item)return;
      const transfer=()=>{
        if(wave.samples!==owner||source.at(-1)!==item)return;
        source.pop();target.push(item);redraw();
        if(!item.native)SF.scope?.changed();
      };
      if(item.native)return SF.traceNative.timeline(op).then(transfer);
      stop();if(op==='undo')item.undo();else item.apply();
      transfer();
    }
    action('undo',()=>history('undo'));action('redo',()=>history('redo'));
    host.ontoggle=()=>{update();render();};
    function prepareRange(){rangePending=true;$('edit').disabled=true;markers=false;}
    function unlockRange(){rangePending=false;$('edit').disabled=false;$('a').readOnly=$('b').readOnly=false;}
    function rangeAt(a,b,locked){
      unlockRange();$('a').readOnly=$('b').readOnly=locked;
      $('a').value=String(a);$('b').value=String(b);markers=false;update();
    }
    function saveState(){return {undo:undo.slice(),redo:redo.slice(),selected,markers,a:$('a').value,b:$('b').value};}
    function restoreState(s){
      if(!s)return;
      undo.splice(0,undo.length,...s.undo);redo.splice(0,redo.length,...s.redo);
      selected=s.selected;markers=s.markers;$('a').value=s.a;$('b').value=s.b;update();
    }
    return {derive,history,can:op=>(op==='undo'?undo:redo).length>0,select,reset,update,calculate,annotate,cursor,rangeAt,prepareRange,unlockRange,saveState,restoreState};
  };
})(window.SF);
