/* Per-buffer editor policy and tools. A late config read may only affect its own binding. */
(function(SF){
  'use strict';
  const {wb,el,btn,field,row,label,note,modal,read,save,handle}=SF.lab;
  const policy=SF.codeStyle,button=document.getElementById('code-indent');
  const current=()=>SF.appActions?.codeState?.();
  const hdl=/^(verilog|systemverilog)$/;
  const preset={
    systemverilog:{
      ff:'always_ff @(posedge ${clk}) begin\n\t${next}\nend',
      sva:'assert property (@(posedge ${clk}) disable iff (!${rst_n}) ${request} |=> ${ack});',
      uvm:'class ${name} extends uvm_sequence_item;\n\t`uvm_object_utils(${name})\n\tfunction new(string name = "${name}");\n\t\tsuper.new(name);\n\tendfunction\nendclass'
    },
    verilog:{always:'always @(posedge ${clk}) begin\n\t${next}\nend'},
    vhdl:{process:'process (${clk})\nbegin\n\tif rising_edge(${clk}) then\n\t\t${next}\n\tend if;\nend process;'},
    c:{loop:'for (int i = 0; i < ${count}; ++i) {\n\t${body}\n}'},
    cpp:{loop:'for (auto &${v} : ${range}) {\n\t${body}\n}'},
    python:{main:'if __name__ == "__main__":\n\tmain()'},
    bash:{loop:'for f in ${set}; do\n\t${cmd}\ndone'},
    tcl:{clock:'create_clock -name ${name} -period ${period} [get_ports ${port}]'},
    makefile:{recipe:'${target}: ${files}\n\t${command}'}
  };
  const shortcuts={selectNextOccurrence:'Mod-d',addCursorAbove:'Mod-Alt-ArrowUp',addCursorBelow:'Mod-Alt-ArrowDown',
    copyLineUp:'Alt-Shift-ArrowUp',copyLineDown:'Alt-Shift-ArrowDown',moveLineUp:'Alt-ArrowUp',moveLineDown:'Alt-ArrowDown',
    deleteLine:'Mod-Shift-k',toggleComment:'Mod-/',toggleFold:'Mod-Shift-['};
  let active=null,prefs=read('code.preferences',{}),bindings=read('code.keys',{}),bank=read('code.snippets',{});
  const keys=ctx=>({file:'file:'+ctx.path,workspace:'root:'+ctx.root,language:'lang:'+ctx.language});
  const snippets=language=>({...preset[language],...bank[language]});
  function apply(a=active){
    if(!a||a!==active||a.ctx.path!==current()?.path)return;
    const {ctx,config,detected}=a,k=keys(ctx);
    const style=a.style=policy.resolve({path:ctx.path,config,detected,
      language:prefs[k.language],workspace:prefs[k.workspace],file:prefs[k.file]});
    ctx.editor?.configure({...style,make:policy.makefile(ctx.path),bindings});
    if(!ctx.editor)ctx.host.style.tabSize=style.tab;
    button.textContent=(style.style==='tab'?'Tab':'空格 · '+style.size)+'   ↦ '+style.tab;
    button.title=style.origin+' · Tab 显示宽度 '+style.tab+' · 配置缩进与空白标记';
    wb.refresh();
  }
  function leave(){
    active=null;
    SF.languageTools?.activate(null);
    wb.refresh();
  }
  function bind(){
    const state=current();
    if(!state)return leave();
    const {value,...ctx}=state;
    const a=active={ctx,config:{},detected:policy.detect(value)};
    apply(a);
    SF.languageTools?.activate(ctx);
    if(ctx.temp||ctx.remote||!ctx.root||!SF.api?.available)return;
    a.ready=policy.editorconfig(ctx.root,ctx.path,SF.api.readOptionalText).then(values=>{
      if(a===active&&Object.keys(values).length){a.config=values;apply(a);}
    }).catch(err=>{if(a===active)button.title+=' · 无法读取 .editorconfig '+SF.lab.reason(err);});
  }
  function settings(){
    const a=active;if(!a)return;
    const {ctx}=a,k=keys(ctx);
    const scope=field('生效范围','file',[['file','当前文件'],['workspace','此工作区'],['language',ctx.label+' · 所有工程']]);
    const style=field('缩进字符','',[['','自动'],['space','空格'],['tab','真实 Tab']]);
    const number={type:'number',step:1,min:1,max:64,placeholder:'自动'};
    const size=field('每级空格',null,null,number),tab=field('Tab 显示宽度',null,null,number);
    const marks=field('空格和 Tab 标记','',[['','继承'],['on','显示'],['off','隐藏']]);
    function show(raw){
      style.value=raw?.style||'';size.value=raw?.size||'';tab.value=raw?.tab||'';
      marks.value=raw?.visible===false?'off':raw?.visible===true?'on':'';
    }
    scope.onchange=()=>show(prefs[k[scope.value]]);scope.onchange();
    const dlg=modal('源码 · 缩进与显示',{text:SF.basename(ctx.path)+' · '+a.style.origin+'。显示设置不改写已有字符。',
      reset:()=>show(null),submit:()=>{
        if(a!==active)throw Error('活动文件已切换，请重新打开设置');
        if(!tab.checkValidity()||!size.checkValidity())throw Error('宽度须为 1 到 64 的整数');
        const item={};
        if(style.value)item.style=style.value;
        if(size.value)item.size=+size.value;
        if(tab.value)item.tab=+tab.value;
        if(marks.value)item.visible=marks.value==='on';
        const next={...prefs},key=k[scope.value];
        if(Object.keys(item).length)next[key]=item;else delete next[key];
        if(!save('code.preferences',next))return false;
        prefs=next;apply(a);
      }});
    dlg.body.append(label(scope),row(label(style),label(size)),row(label(tab),label(marks)),
      note('当前文件设置优先。Makefile 默认保留真实 Tab。普通源码优先使用 .editorconfig，再读取工作区和语言偏好。'));
    dlg.show(scope);
  }
  function snippetMenu(){
    if(!active)return;
    const a=active,{language,editor,label:lang}=a.ctx;
    const list=el('div','lab-snippets');
    const name=field('缩写','',null,{placeholder:'例如 rst'}),code=field('片段内容','',null,{rows:7,spellcheck:false});
    const dlg=modal('代码片段 · '+lang,{text:'Tab 跳至下一处占位符。相同名称的占位符会一起修改。',wide:true});
    function draw(){
      list.replaceChildren();
      for(const [key,value] of Object.entries(snippets(language))){
        list.append(btn(key,null,()=>{name.value=key;code.value=value;}));
      }
    }
    function change(remove){
      const key=name.value.trim();
      if(!/^[a-z0-9_$.-]+$/i.test(key)||(!remove&&!code.value)){SF.toast('输入片段缩写和内容');return;}
      const byLang={...bank[language]};
      if(remove)delete byLang[key];else byLang[key]=code.value;
      const next={...bank,[language]:byLang};
      if(save('code.snippets',next)){bank=next;draw();if(remove)code.value=snippets(language)[key]||'';}
    }
    draw();
    dlg.body.append(list,label(name),label(code,'例如 signal_${index} <= ${value};'),
      row(btn('保存片段',null,()=>change(false)),btn('移除自定义',null,()=>change(true)),btn('插入',null,()=>{
        if(!code.value||active!==a||!editor)return;
        dlg.close();editor.snippet(code.value);
      },'wb-accent')));
    dlg.show(name);
  }
  function keysMenu(){
    const text=field('按键映射',JSON.stringify({...shortcuts,...bindings},null,2),null,{rows:14,spellcheck:false});
    const dlg=modal('源码 · 快捷键',{text:'Mod 对应 Ctrl，在 macOS 上对应 ⌘。使用空字符串解除此处定义的覆盖。',wide:true,
      reset:()=>{text.value=JSON.stringify(shortcuts,null,2);},submit(){
        const next=JSON.parse(text.value),seen=new Set();
        for(const [id,key] of Object.entries(next)){
          if(!Object.hasOwn(shortcuts,id)||typeof key!=='string'||(key&&!/^(?:(?:Ctrl|Mod|Cmd|Alt|Shift)-)*(?:[a-zA-Z0-9]|[\/\[\](),.=]|F(?:[1-9]|1[0-2])|Arrow(?:Left|Right|Up|Down))$/.test(key)))throw Error('请检查 '+id+' 的按键名称');
          if(key&&seen.has(key))throw Error('按键重复 '+key);
          seen.add(key);
        }
        if(save('code.keys',next)){bindings=next;apply();}else return false;
      }});
    dlg.body.append(label(text));dlg.show(text);
  }
  async function complete(pos,query,manual){
    const state=current();
    if(!state)return [];
    if(hdl.test(state.language)&&!manual&&!SF.languageTools?.linked?.(state.language))return [];
    const items=Object.entries(snippets(state.language)).map(([label,template])=>({label,template,type:'snippet',detail:'片段'}));
    const remote=await SF.languageTools?.suggest(state,pos);
    if(remote?.length)return [...remote,...items];
    const context=state.value.slice(Math.max(0,pos-32000),pos);
    const words=new Set(context.match(/[a-zA-Z_$][\w$]{2,}/g));
    words.delete(query);
    return [...items,...Array.from(words,label=>({label,type:'text'}))];
  }
  button.addEventListener('click',settings);
  wb.provide('editor',()=>{
    if(!active||!current())return [];
    return [{id:'code.indent',label:'缩进与空白标记…',action:settings,glyph:'tune',core:1},
      {id:'code.snippets',label:'代码片段…',action:snippetMenu,glyph:'code',core:2},
      {id:'code.keys',label:'源码快捷键…',action:keysMenu,glyph:'editor'},
      {id:'code.fold',label:'折叠或展开当前区块',hint:bindings.toggleFold||shortcuts.toggleFold,glyph:'outline',
        action:()=>current()?.editor?.action('toggleFold')},
      {id:'code.symbols',label:'工程符号与引用',hint:'Shift+F12',glyph:'search',core:3,
        action:handle(()=>SF.codeNavigation?.find(false)),disabled:!SF.codeNavigation,reason:'符号工具未加载'}];
  });
  SF.codeDesk={bind,leave,current,settings,complete,style:()=>active?.style,ready:()=>active?.ready,
    refresh:()=>apply(),snippetMenu};
})(window.SF);
