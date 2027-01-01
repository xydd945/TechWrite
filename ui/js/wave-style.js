/* Display preferences only. Global defaults live in the local profile.
 * Per-net overrides travel in the existing per-record display options. */
(function(SF){
  'use strict';
  const {wb,el,field,modal,row,label,btn,note,read,save}=SF.lab;
  const scope=SF.scope,key='wave.appearance.v1',host=scope.host;
  const fields=[
    ['bit','数字信号','#64d7b5'],['bus','总线','#b79dfa'],['analog','模拟曲线','#4ba5eb'],
    ['name','信号名称','#d1dfed'],['value','总线数值','#c4d8e8'],['grid','网格线','#405363'],
    ['background','背景','#0f1924'],['selection','选中行','#5cdabe']
  ];
  const hex=v=>typeof v==='string'&&/^#[a-f\d]{6}$/i.test(v)?v.toLowerCase():'';
  function clean(raw){
    const out={};
    for(const [id] of fields)if(hex(raw?.[id]))out[id]=hex(raw[id]);
    if(Number.isInteger(raw?.font)&&raw.font>=9&&raw.font<=26)out.font=raw.font;
    if(Number.isFinite(raw?.weight)&&raw.weight>=.5&&raw.weight<=4)out.weight=raw.weight;
    return out;
  }
  let config=clean(read(key)),generation=0;
  const listeners=new Set();
  const size=(fallback=12)=>config.font||fallback;
  const line=(opt,kind)=>hex(opt?.waveInk)||config[kind]||'';
  const notify=()=>{
    generation++;
    host.toggleAttribute('data-wave-background',!!config.background);
    for(const [id] of fields){
      const prop='--wave-custom-'+id;
      if(config[id])host.style.setProperty(prop,config[id]);else host.style.removeProperty(prop);
      host.toggleAttribute('data-ink-'+id,!!config[id]);
    }
    const area=host.closest('.wave-area')||host;
    if(config.font)area.style.setProperty('--wave-name-size',Math.min(config.font,20)+'px');else area.style.removeProperty('--wave-name-size');
    for(const fn of listeners)fn();
    scope.paintSoon();wb.refresh();
  };
  function paint(node,opts,kind){
    const color=line(opts,kind);
    if(color){
      node.style.stroke=color;
      if(kind==='bus'){node.style.fill=color;node.style.fillOpacity='.065';}
    }
    if(config.weight)node.style.strokeWidth=String(config.weight);
  }
  function paintName(node,opts){
    if(config.font){
      node.style.fontSize=config.font+'px';
      node.setAttribute('y',Number(node.getAttribute('y'))-4+config.font*.34);
    }
    const c=hex(opts?.waveInk)||config.name;
    if(c)node.style.fill=c;
  }
  // One color control, shared by the global editor and multi-signal override.
  function colorField(title,initial,fallback,change){
    const wrap=el('div','wave-swatch'),caption=el('span','',title);
    const color=field(title,initial||fallback,null,{type:'color'});
    const text=field(title+' HEX',initial||'',null,{placeholder:'自动',spellcheck:false,maxLength:7});
    const reset=btn('恢复'+title+'默认色','restore',()=>set(''));
    const set=v=>{
      color.value=v||fallback;text.value=v;
      text.setCustomValidity('');wrap.dataset.custom=String(!!v);change(v);
    };
    color.oninput=()=>set(color.value);
    text.oninput=()=>{
      const raw=text.value.trim(),c=hex(raw.startsWith('#')?raw:'#'+raw);
      text.setCustomValidity(raw&&!c?'请输入六位 HEX 色值':'');
      if(!raw||c){color.value=c||fallback;wrap.dataset.custom=String(!!raw);change(c);}
    };
    text.onchange=()=>{if(text.validity.valid)set(text.value?color.value:'');};
    wrap.dataset.custom=String(!!initial);
    wrap.append(caption,color,text,reset);
    return {wrap,set,valid:()=>text.reportValidity(),focus:()=>text.focus()};
  }
  function preview(parent){
    const svg=scope.svg(parent,'svg',{viewBox:'0 0 540 116',class:'wave-style-preview','aria-label':'波形样式预览'});
    for(const x of [168,224,280,336,392,448,504])scope.svg(svg,'path',{d:'M'+x+' 4v108',stroke:'var(--preview-grid, var(--line))'});
    ['clk','data[15:0]','adc_in'].forEach((n,i)=>scope.svg(svg,'text',{x:12,y:23+i*36,'dominant-baseline':'middle',fill:'var(--preview-name,var(--ink))',class:'wave-preview-name'},n));
    const p=(d,id,def)=>scope.svg(svg,'path',{d,fill:'none',stroke:'var(--preview-'+id+',var(--'+def+'))','stroke-linejoin':'round',class:'wave-preview-line'});
    scope.svg(svg,'rect',{x:0,y:42,width:540,height:34,fill:'var(--preview-selection,var(--accent))',opacity:.13});
    p('M168 33h28V12h28v21h28V12h28v21h28V12h28v21h28V12h28v21h28V12h28v21h28V12h28v21h26','bit','accent');
    p('M168 49H273L287 69H385L399 49H530M168 69H273L287 49H385L399 69H530','bus','term-purple');
    ['0003','A74C','001F'].forEach((v,i)=>scope.svg(svg,'text',{x:202+i*118,y:63,fill:'var(--preview-value,var(--ink))','font-size':12},v));
    p('M168 96q28-29 56 0t56 0t56 0t56 0t56 0t56 0t26 -10','analog','term-blue');
    return value=>{
      for(const [id] of fields)svg.style.setProperty('--preview-'+id,value[id]||'');
      svg.style.setProperty('--wave-demo-size',(value.font||12)+'px');
      svg.style.setProperty('--wave-demo-weight',String(value.weight||1.5));
    };
  }
  function appearance(owner=host.ownerDocument,paletteInput={}){
    const draft={...config};
    for(const type of ['bit','bus','analog'])if(hex(paletteInput[type]))draft[type]=hex(paletteInput[type]);
    const font=field('信号名称字号 (px)',size(),null,{type:'number',min:9,max:26,step:1});
    const weight=field('线宽 (px)',config.weight||1.5,null,{type:'number',min:.5,max:4,step:.25});
    const controls=[];
    const dlg=modal('波形外观',{wide:true,owner,apply:'应用',submit:()=>{
      if(!font.reportValidity()||!weight.reportValidity()||!controls.every(c=>c.valid()))return false;
      const value=clean(draft);
      if(!save(key,value))return false;
      config=value;notify();
    },reset:()=>{
      for(const control of controls)control.set('');
      delete draft.font;delete draft.weight;font.value=12;weight.value=1.5;update(draft);
    }});
    const update=preview(dlg.body);
    font.required=weight.required=true;
    font.oninput=()=>{if(font.validity.valid){draft.font=+font.value;update(draft);}};
    weight.oninput=()=>{if(weight.validity.valid){draft.weight=+weight.value;update(draft);}};
    const palette=el('div','wave-color-grid');
    for(const [id,title,fallback] of fields){
      const control=colorField(title,draft[id],fallback,v=>{draft[id]=v;update(draft);});
      controls.push(control);palette.append(control.wrap);
    }
    dlg.body.append(row(label(font),label(weight)),palette,note('自动色跟随主题或配色方案。右键信号可单独指定颜色，优先于这里的设置。'));
    update(draft);dlg.show(font);
  }
  function tint(names=scope.names(),opts=SF.hdl._opts(),owner=host.ownerDocument,valid=()=>SF.hdl._opts()===opts){
    if(!names.length)return;
    const first=hex(opts[names[0]]?.waveInk),mixed=names.some(n=>hex(opts[n]?.waveInk)!==first);
    let next=mixed?undefined:first;
    const control=colorField('信号颜色',next,'#57d4bc',value=>{next=value;});
    const dlg=modal('信号颜色 · '+names.length.toLocaleString()+' 路',{owner,apply:'应用',
      text:names.length===1?names[0]:'更改所选信号的线条及名称颜色'+(mixed?'。当前有多种颜色':''),
      submit:()=>{
        if(!control.valid())return false;
        if(!valid())throw Error('波形记录已切换，请重新选择信号');
        if(next===undefined)return;
        for(const name of names){
          if(!Object.hasOwn(opts,name))continue;
          if(next)opts[name].waveInk=next;else delete opts[name].waveInk;
        }
        notify();
      },reset:()=>control.set('')});
    const chips=el('div','wave-color-chips');
    for(const c of ['#38d9b2','#00b4ff','#818cf8','#b58df3','#e483c2','#ff726d','#f1ac45','#e0d05c','#82cc74','#97b1cf']){
      const b=btn(c,null,()=>control.set(c));b.textContent='';b.style.setProperty('--color',c);chips.append(b);
    }
    dlg.body.append(chips,control.wrap,note('仅更改当前记录的显示。恢复默认后将跟随波形配色。'));
    dlg.show();control.focus();
  }
  const tintItem=(names,opts,target,valid)=>({id:'wave.tint',label:'信号颜色…',glyph:'tune',action:()=>tint(names,opts,target.ownerDocument,valid)});
  wb.provide('hdl',()=>[
    {id:'wave.appearance',label:'波形外观与字号…',glyph:'tune',action:()=>appearance()},
    {id:'wave.tint',label:'信号颜色…',glyph:'tune',action:()=>tint(),disabled:!scope.names().length,reason:'请先单击信号或按 Ctrl+A'}
  ]);
  function color(names,value){
    const ink=hex(value),opts=SF.hdl._opts();
    if(!ink||!names.length||names.some(n=>!Object.hasOwn(opts,n)))throw Error('请选择有效的信号与六位 HEX 颜色');
    for(const n of names)opts[n].waveInk=ink;
    notify();
  }
  SF.waveStyle={size,line,paint,paintName,tint,tintItem,appearance,color,current:()=>config,revision:()=>generation,
    listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
  if(Object.keys(config).length)notify();
})(window.SF);
