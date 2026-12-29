/* Per-expression numeric policy and project-scoped declarative recipes.
   Paths in imported recipes are signal names, never files or commands. */
(function(SF){
  'use strict';
  const {wb,el,row,label,note,btn,field,options,signalField,modal,read,save,handle,project,reason,file,download}=SF.lab;
  const w=SF.scope,p=SF.logicPlan;
  const key=()=> 'trace.expr.v1.'+project();
  const templates=()=>read(key(),[]).filter(t=>t&&typeof t.name==='string'&&typeof t.expression==='string');
  const plainName=name=>name.split('.').at(-1).replace(/[^A-Za-z_0-9]/g,'_');
  function unique(seed,list){
    const names=list instanceof Map?list:new Set(list.map(s=>s.name));
    let name=seed,i=0;while(names.has(name))name=seed+'_'+(++i);return name;
  }
  function saveOne(value,remove=false){
    if(!project())throw Error('请先打开工程');
    const entries=templates().filter(t=>t.name!==value.name);
    if(!remove)entries.push(value);
    if(!save(key(),entries))throw Error('模板未能保存');
  }
  function parseAxes(text){
    if(!text.trim())return [];
    return text.trim().split(/[,\s，]+/).map(s=>{
      if(!/^\d+$/.test(s))throw Error('维度编号需要正整数');
      return Number(s)-1;
    });
  }
  const axisText=values=>values?.map(i=>i+1).join(', ')||'';
  async function suggest(signal){
    if(!project()||!SF.codeNavigation||signal.dir==='derived')return;
    const list=await SF.codeNavigation.summary();
    const matches=SF.debugLink.sources(list,signal.name);
    const packed=new Set(matches.map(r=>r.packed).filter(Boolean));
    if(packed.size!==1)return;
    const value=[...packed][0];
    try{return p.shape(value,signal.bits);}catch{}
    const ranges=value.match(/\[[^\]]+\]/g);
    if(!ranges?.length||ranges.join('')!==value)return;
    const dims=ranges.map(t=>{try{return p.shape(t)[0];}catch{return null;}});
    if(dims.filter(d=>!d).length!==1)return;
    const index=dims.indexOf(null),remaining=signal.bits/p.width(dims.filter(Boolean));
    if(!Number.isInteger(remaining)||remaining<1)return;
    const text=ranges[index].replace(/\s/g,'');
    if(/^\[\w+-1:0\]$/.test(text))dims[index]=[remaining-1,0];
    else if(/^\[0:\w+-1\]$/.test(text))dims[index]=[0,remaining-1];
    else return;
    return dims;
  }
  function configure(initial,arrange=false,preset=null){
    const ctx=w.info(),signals=ctx.signals;
    if(!ctx.count||!signals.length)throw Error('请打开或采集波形');
    const byName=w.lookup(ctx);
    const picked=w.names();
    const signal=byName.get(initial)||byName.get(picked[0])||signals.find(s=>s.bits>1)||signals[0];
    const seed=signal.name,root=project(),q=name=>JSON.stringify(name);
    const next=unique((arrange?'map_':'calc_')+plainName(seed),byName);
    const name=field('虚拟信号名',next);
    const expression=field('表达式',!arrange&&picked.length>1?'{'+picked.map(q).join(', ')+'}':q(seed),null,{rows:2,spellcheck:false});
    const select=signalField('原始或派生信号',seed,signals);
    const layout=field('输入维度','',null,{placeholder:'[3:0][1:0][15:0]'});
    const mode=field('计算模式','hdl',[['hdl','HDL'],['dsp','DSP']]);
    const policy=field('位宽策略','sv',[['sv','按表达式'],['grow','自动扩位'],['truncate','截断到目标'],['saturate','饱和到目标']]);
    const input=field('输入编码','auto',[['auto','沿用信号'],['unsigned','无符号'],['signed','有符号'],['float','IEEE 754']]);
    const format=field('结果编码','auto',[['auto','沿用表达式'],['unsigned','无符号'],['signed','有符号']]);
    const size=field('目标位宽','',null,{type:'number',min:1,placeholder:'自动'});
    const precision=field('DSP 精度','fixed',[['fixed','定点'],['float','浮点']]);
    const inputQ=field('输入小数位','',null,{type:'number',min:0,placeholder:'沿用'});
    const resultQ=field('结果小数位','',null,{type:'number',min:0,placeholder:'自动'});
    const dims=field('结果维度','',null,{placeholder:'留空沿用表达式'});
    const order=field('维度顺序','',null,{placeholder:'例如 2,1,3'});
    const flip=field('翻转维度','',null,{placeholder:'例如 2'});
    const swap=field('交换字节序',false,null,{type:'checkbox'});
    const remember=field('保存到工程模板',false,null,{type:'checkbox'});remember.disabled=!root;
    const template=field('信号模板','',[]),preview=el('section','logic-preview'),output=el('code',''),legend=note(''),message=note('');
    const shapeNote=note(''),dsp=row(label(precision),label(inputQ),label(resultQ));
    const shape=el('details','logic-map');shape.open=arrange;
    shape.append(el('summary','','重组与维度交换'),row(label(dims),label(order),label(flip),label(swap)),
      note('从左到右为第 1、2、3 维。翻转在交换前按原维度编号执行，最后可反转字节序。'));
    const layouts=Object.create(null);
    let editingSeed,update=0,timer=0,original='';
    const restore=()=>{
      options(template,[['','新表达式'],...templates().map(v=>[v.name,v.name])],original);
    };
    function config(){
      const src=Object.create(null);
      if(editingSeed&&layout.value.trim())layouts[editingSeed]=layout.value.trim();
      for(const [k,value] of Object.entries(layouts))if(value&&byName.has(k)&&expression.value.includes(k))src[k]=p.shape(value,byName.get(k).bits);
      const numeric=node=>node.disabled||node.value===''?undefined:node.valueAsNumber;
      const result={mode:mode.value,precision:precision.value,policy:policy.value,outputType:format.value,inputType:input.value,
        inputFraction:numeric(inputQ),fraction:numeric(resultQ),width:numeric(size),
        reshape:dims.value.trim(),axes:parseAxes(order.value),flip:parseAxes(flip.value),byteSwap:swap.checked,layout:src};
      if(result.policy==='truncate'&&!result.width)throw Error('请填写目标位宽');
      if(result.mode==='hdl'&&result.inputType==='float')throw Error('浮点输入请使用 DSP 模式');
      return result;
    }
    function compile(){
      if(ctx.id!==w.info().id||root!==project())throw Error('波形已切换，请重新选择');
      const settings=config();
      const plan=p.compile(expression.value,byName,settings);
      if(settings.flip.some(i=>i<0||i>=plan.dimensions.length))throw Error('翻转维度超出范围');
      return plan;
    }
    async function inspect(){
      const token=++update;
      try{
        const f=compile(),time=w.cursor();
        const values=f.sources.length?ctx.native?await SF.traceNative.values(f.sources,time):
          (()=>{const view=w.snapshot(f.sources);return Object.fromEntries(f.sources.map(name=>[name,view.read(name,time)]));})():{};
        if(token!==update||!dlg.dialog.open)return;
        const text=f.read(k=>values[k]),value=p.number(text,f.plan.at(-1));
        const formatted=SF.traceData.format(text,'hex');
        const numeric=f.bits>53&&f.encoding!=='float'&&!f.fraction?p.integer(text,f.signed)?.toString():Number.isFinite(value)?String(+value.toPrecision(13)):null;
        output.textContent=formatted+(numeric==null?'':'  ·  '+numeric);
        legend.textContent=[f.bits+' bit',f.encoding,f.fraction?'Q'+f.fraction:'',p.display(f.dimensions),
          '探针 '+SF.traceData.scaled(time,ctx.seconds)].filter(Boolean).join('  ·  ');
        message.textContent=f.notes.join('。');message.hidden=!message.textContent;preview.classList.remove('has-error');
        output.title=text;
      }catch(e){
        if(token!==update)return;
        output.textContent=reason(e);legend.textContent='';message.hidden=true;preview.classList.add('has-error');
      }
    }
    function refresh(){
      clearTimeout(timer);update++;
      dsp.hidden=mode.value!=='dsp';
      const fp=!dsp.hidden&&precision.value==='float';
      size.disabled=!fp&&policy.value==='grow';resultQ.disabled=fp||dsp.hidden;inputQ.disabled=dsp.hidden;
      format.disabled=fp;
      timer=setTimeout(inspect,90);
    }
    function choose(name){
      const sig=byName.get(name);
      if(!sig)return;
      editingSeed=name;
      layout.value=layouts[name]?p.display(p.shape(layouts[name],sig.bits)):p.display(p.shape(sig.dimensions,sig.bits));
      shapeNote.textContent=sig.bits+' 位 · '+(sig.dir==='derived'?'虚拟信号':'记录中的位宽');
      const initial=layout.value;
      if(!layouts[name])suggest(sig).then(found=>{
        if(!found||name!==editingSeed||layout.value!==initial||!dlg.dialog.open)return;
        layout.value=p.display(found);shapeNote.textContent=sig.bits+' 位 · 已匹配 RTL 维度';refresh();
      }).catch(()=>{});
      refresh();
    }
    function apply(t){
      if(!t||!t.options||typeof t.expression!=='string'||typeof t.name!=='string')throw Error('信号模板不完整');
      const cfg=t.options;original=t.name;
      const broken=Object.entries(t.widths||{}).filter(([n,bits])=>byName.get(n)?.bits!==bits);
      if(broken.length)throw Error('以下信号缺失或位宽变化，请先调整输入：'+broken.map(e=>e[0]).join('、'));
      for(const name of Object.keys(layouts))delete layouts[name];
      Object.assign(layouts,cfg.layout||{});
      name.value=unique(t.name,byName);expression.value=t.expression;
      mode.value=cfg.mode||'hdl';precision.value=cfg.precision||'fixed';policy.value=cfg.policy||'sv';
      format.value=cfg.outputType||'auto';input.value=cfg.inputType||'auto';
      inputQ.value=cfg.inputFraction??'';resultQ.value=cfg.fraction??'';size.value=cfg.width??'';
      dims.value=cfg.reshape||'';order.value=axisText(cfg.axes);flip.value=axisText(cfg.flip);swap.checked=!!cfg.byteSwap;
      shape.open=!!(dims.value||order.value||flip.value||swap.checked);
      select.input.value=Object.keys(t.widths||{})[0]||seed;
      choose(select.input.value);refresh();
    }
    function recipe(){
      const f=compile();
      if(!/^[A-Za-z_][\w$]*$/.test(name.value.trim()))throw Error('请填写有效的虚拟信号名');
      return {name:name.value.trim(),expression:f.expression,options:f.options,
        widths:Object.fromEntries(f.sources.map(k=>[k,byName.get(k).bits]))};
    }
    const load=handle(()=>file('.json',async f=>{
      const source=JSON.parse(await f.text());
      if(source.format!=='digwriter.expression/1')throw Error('信号模板版本不兼容');
      apply(source.recipe);remember.checked=!!root;
    }));
    const exportOne=handle(()=>{
      const value=recipe();
      download(value.name+'.logic.json',JSON.stringify({format:'digwriter.expression/1',recipe:value},null,2),'application/json');
    });
    const clear=btn('移除模板',null,handle(()=>{
      if(!template.value)return;
      saveOne({name:template.value},true);original='';restore();
    }));
    const dlg=modal(arrange?'信号重组':'虚拟信号',{wide:true,apply:'加入波形',async submit(){
      const r=recipe();
      if(byName.has(r.name))throw Error('请使用新的信号名');
      await w.source.derive(r.name,r.expression,r.options);
      if(remember.checked)saveOne(r);
    }});
    dlg.dialog.classList.add('logic-dialog');
    preview.append(legend,output,message);
    select.input.addEventListener('change',()=>choose(select.input.value));
    const insert=text=>{expression.setRangeText(text,expression.selectionStart,expression.selectionEnd,'end');expression.focus();refresh();};
    const insertPin=btn('插入信号',null,handle(()=>{
      const key=select.input.value;
      if(!byName.has(key))throw Error('请填写完整信号名');
      if(editingSeed!==key)choose(key);
      insert(q(key));
    }));
    const operators=el('div','lab-snippets');
    for(const op of [' + ',' - ',' * ',' & ',' | ',' ^ ',' == ',' ?  : ','[7:0]','{,}','$signed()'])operators.append(btn(op.trim(),null,()=>insert(op)));
    template.onchange=handle(()=>{if(template.value)apply(templates().find(t=>t.name===template.value));});
    const form=el('div','logic-fields');
    const chooser=SF.wavePicker.create(signals,dlg.dialog,sig=>{
      select.input.value=sig.name;
      if(editingSeed!==sig.name)choose(sig.name);
      if(expression.value===q(seed)&&expression.selectionStart===expression.selectionEnd)expression.select();
      insert(q(sig.name));
    });
    form.append(row(template,btn('导入…',null,load),btn('导出…',null,exportOne),clear),
      row(label(name),label(mode),label(policy)),row(select.control,label(layout),insertPin),shapeNote,
      label(expression),operators,row(label(input),label(format),label(size)),dsp,shape,preview,label(remember));
    dlg.body.append(chooser.root,form);
    restore();form.addEventListener('input',refresh);form.addEventListener('change',refresh);
    dlg.dialog.addEventListener('close',()=>{update++;clearTimeout(timer);},{once:true});
    dlg.show(expression);chooser.refresh();
    if(preset)apply(preset);else choose(seed);
    return dlg;
  }
  w.when('menu:analysis',({menu,item,sig})=>{
    if(!sig||SF.traceAdapter?.readonly())return;
    menu.append(item('创建虚拟信号…',false,handle(()=>configure(sig.name))),
      item('多维重组与字节序…',false,handle(()=>configure(sig.name,true))));
  });
  wb.provide('hdl',()=>{
    const disabled=!w.info().count||SF.traceAdapter?.readonly(),why=SF.traceAdapter?.readonly()?'外部格式只支持读取':'请打开或采集波形';
    return [{id:'wave.expression',label:'创建虚拟信号…',glyph:'hdl',action:handle(()=>configure()),disabled,reason:why},
      {id:'wave.arrange',label:'多维重组与字节序…',glyph:'tune',action:handle(()=>configure(null,true)),disabled,reason:why}];
  });
  SF.waveFormula={configure,templates,suggest};
})(window.SF);
