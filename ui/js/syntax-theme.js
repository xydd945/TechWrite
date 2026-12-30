/* A color scheme is a set of semantic token colors, not a workbench
   theme. CSS variables keep open buffers, selections and undo history intact. */
(function(SF){
  'use strict';
  const storageKey='sf-desk-syntax-theme',html=document.documentElement;
  const roles=['keyword','type','string','number','comment','meta','function','error'];
  const schemes=[
    {id:'auto',name:'跟随界面',description:'沿用当前工作台的代码配色'},
    {id:'ocean',name:'深海',description:'蓝色关键字，青绿类型',
      dark:'87bcff 54e2d1 c7e899 fabb79 93a9bc c4a5ff f9dd88 ff9292',
      light:'1450a1 00685c 36660d 985006 526880 7c4094 805400 af2638'},
    {id:'iris',name:'鸢尾',description:'紫色关键字，淡蓝函数',
      dark:'d0aaff 84dfd8 f7c29b f7a5cb a1a8c3 e3d375 8dc9ff ff8b98',
      light:'7032a3 046863 904414 a32160 62617d 765911 095d9c bc203d'},
    {id:'forest',name:'松林',description:'绿色关键字，柔和暖色',
      dark:'7cddb4 aac4ff f2d18c ffab82 98ab9f 97dfe7 c4e295 ff9b91',
      light:'046348 3a54a0 785210 96371e 526b5a 09687a 41600d b01f36'},
    {id:'sunset',name:'日落',description:'珊瑚色关键字，金色函数',
      dark:'ff9b88 8dd4ff a7e7c0 dfafff b1a3a4 f9b6cc ffdb83 ff839d',
      light:'a43121 005c92 0e6843 7540a2 706160 973a64 805607 b02246'},
    {id:'contrast',name:'高对比',description:'高亮青、黄和粉色标记',
      dark:'ffb4ee 74f2ff bcf885 ffe578 b8c9da ffa578 99c9ff ff8998',
      light:'850057 004687 005729 7b3400 424958 56218e 004d52 b0001c'}
  ];
  const samples={
    SystemVerilog:['sv','// 采集通道\nmodule capture #(parameter int WIDTH = 16) (\n  input logic clk, input logic [WIDTH-1:0] data\n);\n  always_ff @(posedge clk) sample <= data;\nendmodule'],
    'C++':['cpp','// 读取状态寄存器\nuint32_t read_status(uint32_t value) {\n    constexpr auto ready = 0x08;\n    return value & ready;\n}'],
    Python:['python','# 过滤未通过的测试\ndef failed(cases):\n    return [case for case in cases\n            if case["status"] != "PASS"]'],
    JavaScript:['js','// 统计传输字节\nfunction bytes(frames) {\n  return frames.reduce((n, f) => n + f.length, 0);\n}'],
    Shell:['bash','#!/bin/bash\n# 执行回归\nfor seed in 11 12 13; do\n  make sim SEED="$seed"\ndone']
  };
  const valid=id=>schemes.find(s=>s.id===id)||schemes[0];
  function saved(){
    try{return valid(localStorage.getItem(storageKey)).id}catch{return 'auto'}
  }
  let current=saved(),controls;
  function colors(s){
    if(!s.dark)return [];
    const mode=SF.themeKind(html.dataset.theme);
    return (mode==='light'?s.light:s.dark).split(' ').map(hex=>'#'+hex);
  }
  function apply(id){
    const scheme=valid(id),values=colors(scheme);
    current=scheme.id;
    roles.forEach((role,i)=>{
      const key='--syntax-'+role;
      if(values.length)html.style.setProperty(key,values[i]);else html.style.removeProperty(key);
    });
    if(current==='auto')delete html.dataset.syntax;
    else html.dataset.syntax=current;
    if(controls)controls.update();
  }
  function prepare(){
    if(!controls){
      const choices=document.getElementById('syntax-schemes');
      if(!choices)return;
      const language=document.getElementById('syntax-sample-lang');
      const sample=document.getElementById('syntax-sample');
      function preview(){
        const [lang,body]=samples[language.value]||samples.SystemVerilog;
        sample.innerHTML=SF.highlightCode(body,lang);
      }
      const el=(tag,css,text)=>{
        const n=document.createElement(tag);
        n.className=css;
        if(text)n.textContent=text;
        return n;
      };
      const items=schemes.map(s=>{
        const label=el('label','syntax-choice'),radio=el('input',''),dots=el('span','syntax-swatches');
        radio.type='radio';radio.name='syntax-theme';radio.value=s.id;
        radio.addEventListener('change',()=>{if(radio.checked)apply(s.id)});
        dots.setAttribute('aria-hidden','true');
        label.append(radio,el('strong','',s.name),dots,el('small','',s.description));
        choices.append(label);
        return {s,radio,dots};
      });
      language.replaceChildren(...Object.keys(samples).map(name=>new Option(name,name)));
      language.onchange=preview;
      controls={update(){
        for(const {s,radio,dots} of items){
          radio.checked=s.id===current;
          const shades=colors(s);
          dots.replaceChildren(...['term-purple','accent-link','term-green','term-ochre'].map((role,i)=>{
            const dot=el('i','');dot.style.backgroundColor=shades[i]||'var(--'+role+')';return dot;
          }));
        }
      }};
      preview();
    }
    apply(saved());
  }
  function commit(){
    if(!controls)return;
    try{
      if(current==='auto')localStorage.removeItem(storageKey);else localStorage.setItem(storageKey,current);
    }catch{SF.toast('高亮方案未能保存，请检查本地存储');}
  }
  function cancel(){if(current!==saved())apply(saved())}
  document.addEventListener('sf-theme',()=>apply(current));
  window.addEventListener('storage',e=>{
    if(e.key===storageKey&&document.getElementById('settings-editor')?.classList.contains('hidden'))apply(saved());
  });
  apply(current);
  SF.syntaxTheme={prepare,commit,cancel,current:()=>current};
})(window.SF);
