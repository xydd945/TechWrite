(function(SF){
  'use strict';
  const {el,btn,row,label,note,field,modal,signalField}=SF.lab;
  const w=SF.scope,sd=SF.sampleData;
  const labels=[['hann','Hann'],['rect','矩形'],['hamming','Hamming'],['blackman','Blackman'],
    ['blackmanHarris','Blackman–Harris'],['flatTop','Flat Top']];
  const quote=name=>'"'+name+'"';
  function defaults(name){
    const input=w.info(),list=input.signals;
    const chosen=w.names();
    const channel=name||chosen[0]||list.find(s=>s.bits>1)?.name||list[0]?.name;
    const example=channel==='adc.tdata';
    const mapping=SF.protocolMap.guess('axis',list).find(s=>!s.missing.length&&s.mapping.tdata===channel)?.mapping;
    const clock=mapping?.clk||list.find(s=>s.bits===1&&/(?:clk|clock)$/i.test(s.name))?.name;
    const tests=mapping?[mapping.tvalid,mapping.tready,mapping.reset_n].filter(Boolean).map(n=>[n,true]):[];
    const pair=SF.measures.book().frequency();
    const native=input.native&&SF.traceNative.active();
    const from=pair?.from??native?.first??Math.ceil(input.from);
    const to=pair?.to??(native?native.progress.last:Math.floor(input.to));
    const real=list.find(s=>s.name===channel);
    return {from:String(from),to:String(to),follow:!!pair,
      sampling:{clock,tests,edge:'rising',period:clock?null:1},
      channels:real?[sd.channel(list,channel,'',real.encoding||((real.signed||example)?'signed':'unsigned'),real.fraction||0)]:[],
      settings:{length:0,rate:example?125000000:input.seconds&&!clock&&!tests.length?1/input.seconds:null,
        removeDc:true,harmonics:5,window:'hann',guard:null}};
  }
  function setup(name,previous,overlay=false){
    const now=w.info(),signals=now.signals;
    if(!now.count||!signals.length)throw Error('请先打开波形或载入 ADC 示例');
    const def=previous||defaults(name),{settings:s,channels:c,sampling:m}=def;
    const num=(name,value,options)=>field(name,value,null,{type:'number',step:1,min:0,...options});
    const band=(key,input)=>{
      const pick=signalField(key+' 通道',input?.name,signals);
      const bits=signals.find(x=>x.name===input?.name)?.bits;
      const slice=field('位段',input&&bits!==input.width?(input.width+input.lsb-1)+':'+input.lsb:'',null,{placeholder:'全部，如 15:0'});
      const type=field('编码',input?.encoding||'signed',[['signed','有符号补码'],['unsigned','无符号整数'],['float','IEEE 754']]);
      const frac=num('定点小数位',input?.fraction||0);
      type.onchange=()=>{frac.disabled=type.value==='float';if(frac.disabled)frac.value=0;};
      type.onchange();
      const wrap=row(pick.control,label(slice),label(type),label(frac));wrap.classList.add('freq-band');
      return {wrap,field:pick.input,get:()=>sd.channel(signals,pick.input.value,slice.value,type.value,Number(frac.value))};
    };
    const real=band('I',c[0]),imag=band('Q',c[1]);
    const mode=field('信号类型',c.length===2?'iq':'real',[['real','实数 · 单边频谱'],['iq','复数 IQ · 双边频谱']]);
    const method=field('取样方式',m.clock?'edge':'period',[['edge','时钟边沿'],['period','等时间间隔']]);
    const clk=signalField('时钟信号',m.clock,signals,{bit:true});
    const edge=field('边沿',m.edge||'rising',[['rising','上升沿'],['falling','下降沿'],['both','双边沿']]);
    const period=num('间隔 · '+now.unit,m.period||1,{min:1});
    const test=field('条件',m.tests.map(([pin,high])=>(high?'':'!')+quote(pin)).join(' && '),null,{placeholder:'例如 valid && ready，留空始终采样'});
    const hz=num('原始采样率 Hz',s.rate||'',{step:'any',placeholder:'填 ADC 采样率',min:0});
    const inputSpan=field('取样区间',def.follow?'pair':'range',[['range','指定范围'],['view','当前视口'],['pair','跟随 FFT 游标对']]);
    const start=field('起始刻度',String(def.from)),end=field('结束刻度',String(def.to));
    const wnd=field('窗函数',s.window,labels),dc=field('去直流',s.removeDc,null,{type:'checkbox'});
    const length=num('FFT 点数',s.length||'',{placeholder:'自动填充至 2 的幂'});
    const harmonics=num('最高谐波阶数',s.harmonics||5,{min:1,max:64});
    const guard=num('峰两侧合并频点',s.guard??'',{placeholder:'按窗函数设置'});
    const center=num('指定基波 Hz',s.tone??'',{step:'any',min:'',placeholder:'自动寻峰'});
    const keep=field('叠加到当前频谱',overlay,null,{type:'checkbox'});
    const pulse=row(clk.control,label(edge)),spacing=label(period),hint=note('');
    const view=SF.hdl.waveView(),first=now.native?SF.traceNative.active().first:BigInt(Math.ceil(now.from));
    const last=now.native?BigInt(SF.traceNative.active().progress.last):BigInt(Math.floor(now.to));
    function update(){
      imag.wrap.hidden=mode.value!=='iq';pulse.hidden=method.value!=='edge';spacing.hidden=!pulse.hidden;
      start.readOnly=end.readOnly=inputSpan.value!=='range';
      const pair=SF.measures.book().frequency();
      if(inputSpan.value==='pair'){
        start.value=pair?.from?.toString()??'';end.value=pair?.to?.toString()??'';
      }else if(inputSpan.value==='view'){
        start.value=String(now.base+BigInt(Math.max(0,Math.ceil(view.a))));
        end.value=String(now.base+BigInt(Math.min(Math.floor(now.to),Math.floor(view.b))));
      }
      hint.textContent=inputSpan.value==='pair'&&!pair?'请在测量面板先将两条游标与 FFT 关联。':
        method.value==='edge'||test.value.trim()?'只取满足条件的样本。总线有停顿时仍按原始 ADC 采样率计算频率。':
        '固定间隔按原始时间刻度读取最后已知值。FFT 点数大于样本数时以零补齐。';
    }
    function guessRate(){
      if(method.value==='period'&&!test.value.trim()&&now.seconds>0&&period.valueAsNumber>0)hz.value=String(1/(now.seconds*period.valueAsNumber));
      update();
    }
    mode.onchange=inputSpan.onchange=update;
    method.onchange=period.onchange=guessRate;test.oninput=update;
    const dlg=modal('频谱分析',{wide:true,apply:'计算频谱',submit(){
      if(now.id!==w.info().id)throw Error('波形记录已切换，请重新选择');
      update();
      if(!/^\d+$/.test(start.value)||!/^\d+$/.test(end.value)||BigInt(start.value)<first||BigInt(end.value)>last||BigInt(end.value)<BigInt(start.value))
        throw Error('请输入已记录的时刻范围，或在测量面板配对游标');
      if([hz,period,length,harmonics,center,guard].some(n=>n.value&&!n.checkValidity())||!(Number(hz.value)>0))throw Error('请输入有效的采样率、点数和频谱设置');
      const channels=[real.get()];if(mode.value==='iq')channels.push(imag.get());
      const sampling={clock:method.value==='edge'?clk.input.value:null,edge:edge.value,period:method.value==='edge'?null:Number(period.value),
        tests:sd.conditions(test.value,signals)};
      SF.spectrum.run({channels,sampling,follow:inputSpan.value==='pair',from:start.value,to:end.value,
        settings:{length:Number(length.value),rate:Number(hz.value),guard:guard.value?Number(guard.value):null,
          window:wnd.value,removeDc:dc.checked,harmonics:Number(harmonics.value),tone:center.value?Number(center.value):null}},{overlay:keep.checked}).catch(()=>{});
    }});
    dlg.dialog.classList.add('freq-settings');
    dlg.body.append(row(label(mode),label(inputSpan),label(start),label(end)),real.wrap,imag.wrap,
      row(label(method),pulse,spacing),label(test),row(label(hz),label(length),label(wnd)),
      row(label(center),label(harmonics),label(guard)),row(label(dc),label(keep)),hint);
    update();dlg.show(real.field);
  }
  SF.spectralSetup={setup,defaults,labels};
})(window.SF);
