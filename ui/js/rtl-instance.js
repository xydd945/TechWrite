/* The source is often the file under the pointer, while the insertion
 * target is the live editor. Never activate a different tab to obtain text. */
(function(SF){
  'use strict';
  const {wb,el,btn,field,virtual,modal,handle,reason}=SF.lab;
  const app=SF.appActions;
  const extVh=/\.(?:vhd|vhdl|vho)$/i,extSv=/\.(?:v|sv|vh|svh|svt|sva|vqm)$/i;
  const dialect=path=>extSv.test(path)?'sv':extVh.test(path)?'vhdl':'';
  const isRtl=path=>!!path&&!!dialect(path);
  const key=p=>SF.hdlFiles.key(p);
  const fold=s=>s.trim().toLowerCase();
  const labelOf=f=>f?.path||f?.name||'';
  const short=f=>f.name||SF.basename(f.path);
  const nav=()=>SF.surfaces?.here()||document;
  const role={input:'IN',output:'OUT',inout:'I/O',ref:'REF',parameter:'P',generic:'G',in:'IN',out:'OUT',buffer:'BUF',linkage:'LINK'};
  let shown;
  function fileRef(path){
    const live=SF.remoteWorkspace?.tabPath(path)||path;
    return {path:live,name:SF.basename(live)};
  }
  function projectFiles(){
    return SF.hdlWorkflow?.selected?.()||SF.hdl?.getSources?.()||[];
  }
  function items(first){
    const all=new Map();
    for(const f of [first,...app.documentTabs().map(t=>fileRef(t.path)),...projectFiles()]){
      const path=labelOf(f);
      if(!isRtl(path))continue;
      const id=key(path);
      if(!all.has(id))all.set(id,f);
    }
    return all;
  }
  async function read(f){
    const path=f.path;
    if(!path&&typeof f.text==='string')return f.text;
    if(!path)throw Error('未找到 RTL 源文件');
    const tab=app.documentTabs().find(t=>key(t.path)===key(path));
    if(tab){
      const text=await app.comparisonText(tab.path);
      if(typeof text==='string')return text;
      throw Error('源码标签已关闭或已切换');
    }
    if(SF.remoteWorkspace?.owns(path)){
      const row={path};await SF.remoteWorkspace.sources([row]);return row.text;
    }
    return await SF.api.readDoc(path);
  }
  function capture(){
    const ctx=app.mapContext();
    if(ctx.kind!=='code'||!isRtl(ctx.path)||SF.dock?.isPanelVisible?.('editor')===false)return null;
    const state=app.codeState();
    if(!state||state.path!==ctx.path)return null;
    const text=state.editor?.textDocument;
    const {value,offset,end}=state;
    const line=text?.lineAt(offset).number??value.slice(0,offset).split('\n').length;
    const unit=SF.codeDesk?.style?.()?.unit||'    ';
    const valid=()=>{
      const now=app.mapContext();
      return now.tab===ctx.tab&&now.path===state.path&&now.kind==='code'&&
        (text?state.host.editor?.textDocument===text:state.host.value===value)&&
        state.host.selectionStart===offset&&state.host.selectionEnd===end;
    };
    return {path:state.path,host:state.host,value,offset,end,unit,line,valid};
  }
  function insert(target,code){
    if(!target?.valid())throw Error('目标或光标位置已改变，请关闭窗口后重新例化');
    const {host,value,offset,end}=target;
    const start=value.lastIndexOf('\n',offset-1)+1;
    const prefix=value.slice(start,offset);
    const indent=prefix.match(/^[\t ]*/)[0];
    const next=value.indexOf('\n',end);
    const tail=value.slice(end,next<0?value.length:next);
    const middle=offset===end;
    const before=middle&&prefix.trim()?'\n'+indent:'';
    const after=middle&&tail.trim()?'\n'+(offset===start?'':indent):'';
    const content=before+code.replace(/\n/g,'\n'+indent)+after;
    host.setRangeText(content,offset,end,'end');
    host.dispatchEvent(new CustomEvent('input',{bubbles:true,detail:{from:offset}}));
    const caret=offset+content.length-after.length;
    if(host.editor)host.editor.reveal(caret);
    else host.setSelectionRange(caret,caret);
    app.retainDocument?.(target.path);
  }
  const titled=(caption,control)=>{
    const node=el('label','ri-field');
    node.append(el('span','',caption),control);return node;
  };
  function open(input,preferred){
    if(shown?.open){shown.focus();return}
    const first=typeof input==='string'?fileRef(input):input;
    if(!first||!isRtl(labelOf(first)))throw Error('请先选择一个 RTL 文件');
    const doc=nav(),target=capture(),root=app.getWorkspaceRoot();
    let list;
    let source=first,worker=null,job=null,sequence=0,timer=0,units=[],selected=0,multi=false,result=null;
    let visible=[],mapping=[],checked=new Set(),edits=new Map(),parent='',inserted=false;
    const indent=target?.unit||'    ';
    const dlg=modal('RTL 例化',{owner:doc,wide:true,apply:target&&target.end>target.offset?'替换选区':'插入光标处',submit:()=>{
      if(!result?.code||result.recursive||!target)throw Error('请先选择有效的例化和插入目标');
      if(!canInsert())throw Error('目标文件或光标位置已改变，请关闭窗口后重新例化');
      insert(target,result.code);inserted=true;
    }});
    const {dialog,head,body,foot,confirm}=dlg;
    shown=dialog;dialog.classList.add('ri-dialog');
    const caption=el('div','ri-caption'),badge=el('span','ri-badge');
    caption.append(head.firstElementChild,badge);head.prepend(caption);
    const top=el('div','ri-top'),sourceButton=btn('选择 RTL 源文件',null,()=>browse(),'ri-file');
    const sourceText=el('span'),sourceHint=el('small');
    sourceButton.replaceChildren(SF.glyph.icon('code'),sourceText,sourceHint,SF.glyph.icon('downSmall'));
    const comments=field('标注端口类型',false,null,{type:'checkbox'});
    const toggle=el('label','ri-toggle');toggle.append(comments,el('span','','标注类型'));
    comments.onchange=()=>schedule(0);
    top.append(sourceButton,toggle);
    const grid=el('div','ri-grid'),sidebar=el('section','ri-modules');
    const moduleBar=el('div','ri-bar'),summary=el('strong'),many=btn('多选',null,()=>{
      multi=!multi;checked=new Set(units[selected]?.error?[]:[selected]);showSelection();schedule(0);
    },'ri-subtle');
    moduleBar.append(summary,many);
    const query=field('筛选模块','',null,{type:'search',placeholder:'筛选模块'});
    const moduleRows=el('div','ri-module-list');
    const selectedAll=btn('全选',null,()=>{
      if(checked.size===units.filter(u=>!u.error).length)checked.clear();
      else units.forEach((m,i)=>{if(!m.error)checked.add(i)});
      showSelection();schedule(0);
    },'ri-subtle');
    sidebar.append(moduleBar,query,moduleRows,selectedAll);
    const settings=el('section','ri-settings'),unitBar=el('div','ri-bar'),unitTitle=el('strong','ri-unit');
    const reset=btn('重置此模块',null,()=>{edits.delete(selected);editModule()},'ri-subtle');
    unitBar.append(unitTitle,reset);
    const instance=field('实例名','',null,{spellcheck:false,autocomplete:'off'});
    const params=field('参数映射','literal',[['literal','填入常量默认值'],['inherit','使用模块默认值'],['same','同名参数']]);
    const ports=field('端口连接','same',[['same','同名连接'],['open','留空连接']]);
    const prefix=field('连接前缀','',null,{placeholder:'可选，例如 adc_',spellcheck:false});
    const paramField=titled('参数',params),portField=titled('端口',ports),prefixField=titled('前缀',prefix);
    const tools=el('div','ri-controls');tools.append(portField,prefixField);
    const filter=field('查找端口或参数','',null,{type:'search',placeholder:'查找端口或参数'});
    const entries=el('div','ri-entries'),noHits=el('div','ri-empty');
    const settingControls=el('div','ri-options');
    settingControls.append(titled('实例名',instance),paramField,tools,filter);
    settings.append(unitBar,settingControls,entries,noHits);
    const preview=el('section','ri-preview'),codeBar=el('div','ri-bar'),counts=el('small');
    codeBar.append(el('strong','','代码预览'),counts);
    const code=el('pre','ri-code');
    code.tabIndex=0;code.setAttribute('aria-label','例化代码预览');
    const warning=el('div','ri-warning');
    warning.setAttribute('role','status');
    preview.append(codeBar,code,warning);
    grid.append(sidebar,settings,preview);
    const fallback=el('div','ri-empty ri-status');fallback.setAttribute('role','status');
    const tip=el('span','ri-target');
    const copy=btn('复制代码',null,()=>{
      if(result?.code)app.copyText(result.code,'已复制例化代码',null,doc);
    },'ri-copy');
    foot.replaceChild(tip,foot.firstChild);foot.insertBefore(copy,confirm);
    body.append(top,grid,fallback);
    function config(i=selected){
      if(!edits.has(i))edits.set(i,{id:i,instance:units[i].suggest,params:{},ports:{},paramMode:'literal',portMode:'same',prefix:''});
      return edits.get(i);
    }
    const moduleList=virtual(moduleRows,n=>{
      const i=visible[n],m=units[i];
      const line=el('div','ri-unit-row');
      if(multi){
        const box=field('选择 '+m.name+' 第 '+m.line+' 行',checked.has(i),null,{type:'checkbox',disabled:!!m.error});
        box.onchange=()=>{
          if(box.checked){checked.add(i);selected=i}
          else checked.delete(i);
          showSelection();if(box.checked)editModule();else schedule(0);
        };
        line.append(box);
      }
      const button=btn(m.name,null,()=>{
        selected=i;
        if(!multi)checked.clear();
        if(!m.error)checked.add(i);
        showSelection();editModule();
      },'ri-module');
      button.dataset.line=m.line;button.dataset.unit=i;
      button.title=m.name+' · 第 '+m.line+' 行'+(m.error?' · '+m.error:'');
      button.setAttribute('aria-pressed',String(i===selected));
      button.replaceChildren(el('strong','',m.name),el('small','',m.error?'接口异常 · L'+m.line:'L'+m.line+'  ·  '+m.ports.length+' 端口'));
      if(m.error)button.dataset.error='true';
      line.append(button);return line;
    },52);
    function showSelection(reveal=false){
      summary.textContent=(multi?checked.size+' / ':'')+units.length+(sourceLanguage()==='vhdl'?' 个实体':' 个模块');
      many.setAttribute('aria-pressed',String(multi));many.textContent=multi?'单选':'多选';
      selectedAll.hidden=!multi;
      selectedAll.textContent=checked.size===units.filter(m=>!m.error).length?'清空选择':'全选可用项';
      moduleList.refresh();
      if(reveal)moduleList.select(visible.indexOf(selected));
    }
    function modules(){
      const q=fold(query.value);
      visible=[];
      units.forEach((m,i)=>{if(!q||m.name.toLowerCase().includes(q)||String(m.line)===q)visible.push(i)});
      moduleList.set(visible.length,true);
      moduleRows.dataset.empty=visible.length?'':'没有匹配项';
      showSelection(true);
    }
    query.oninput=modules;
    function initial(p,a,parameter){
      if(parameter){
        if(!p.value||a.paramMode==='same')return p.name;
        return a.paramMode==='literal'?p.initial:'';
      }
      return a.portMode==='open'?'':a.prefix+p.name;
    }
    const mappingList=virtual(entries,n=>{
      const {p,index,param}=mapping[n],edit=config();
      const values=param?edit.params:edit.ports;
      const value=Object.hasOwn(values,index)?values[index]:initial(p,edit,param);
      const item=el('label','ri-binding');
      const tag=el('span','ri-role',role[p.dir]||(p.alias?'EXT':'IO'));
      tag.dataset.dir=p.dir;
      const text=el('span','ri-formal');
      const spec=[p.type,p.unpacked].filter(Boolean).join(' ');
      text.append(el('strong','',p.name));
      if(spec)text.append(el('small','',spec));
      text.title=[p.dir,spec,p.name,p.value&&'= '+p.value].filter(Boolean).join(' ');
      const input=field((param?'参数 ':'端口 ')+p.name,value,null,{spellcheck:false,autocomplete:'off',
        placeholder:param?(p.value?'默认 · '+p.value:'必填'):sourceLanguage()==='vhdl'?'open':'未连接'});
      input.dataset.formal=p.name;
      // Bulk changes only affect untouched fields. Returning to the proposed
      // value explicitly re-enables automatic mapping for this row.
      input.classList.toggle('ri-manual',Object.hasOwn(values,index));
      input.oninput=()=>{
        if(input.value===initial(p,edit,param))delete values[index];else values[index]=input.value;
        input.classList.toggle('ri-manual',Object.hasOwn(values,index));schedule();
      };
      item.append(tag,text,input);return item;
    },48);
    function bindings(){
      const m=units[selected],q=fold(filter.value);
      mapping=[];
      function add(p,index,param){
        if(!q||[p.name,p.type,p.dir].some(s=>s?.toLowerCase().includes(q)))mapping.push({p,index,param});
      }
      m.params.forEach((p,i)=>add(p,i,true));
      m.ports.forEach((p,i)=>add(p,i,false));
      mappingList.set(mapping.length,true);
      noHits.textContent=m.error||(!mapping.length?(q?'没有匹配的参数或端口':'没有可配置的接口'):'');
      noHits.hidden=!noHits.textContent;
      entries.hidden=!noHits.hidden;
    }
    function editModule(){
      const m=units[selected],edit=config();
      unitTitle.textContent=m.name;unitTitle.title=m.name+' · 第 '+m.line+' 行';
      settingControls.hidden=!!m.error;
      instance.value=edit.instance;
      params.value=edit.paramMode;ports.value=edit.portMode;prefix.value=edit.prefix;
      paramField.hidden=!m.params.length;tools.hidden=!m.ports.length;
      prefix.disabled=ports.value==='open';
      filter.value='';filter.hidden=m.params.length+m.ports.length<7;
      bindings();schedule(0);
    }
    instance.oninput=()=>{config().instance=instance.value;schedule()};
    params.title=ports.title='只更改未手动编辑的连接。「重置此模块」可清除所有手动映射。';
    params.onchange=()=>{config().paramMode=params.value;bindings();schedule(0)};
    ports.onchange=()=>{
      config().portMode=ports.value;prefix.disabled=ports.value==='open';bindings();schedule(0);
    };
    prefix.oninput=()=>{config().prefix=prefix.value;mappingList.refresh();schedule()};
    filter.oninput=bindings;
    function sourceLanguage(){return dialect(labelOf(source))}
    function canInsert(){
      return target&&app.getWorkspaceRoot()===root&&dialect(target.path)===sourceLanguage()&&target.valid();
    }
    function ready(data){
      result=data;
      const note=!target?'未打开目标 RTL 文件':dialect(target.path)!==sourceLanguage()?'目标语言与例化语言不兼容':
        !canInsert()?'目标或光标已改变':data?.recursive?'当前模块 '+parent+' 不能例化自身':'';
      tip.textContent=note||('插入到 '+SF.basename(target.path)+' · 第 '+target.line+' 行');
      tip.title=target?.path||tip.textContent;
      confirm.disabled=!data?.code||!!note;
      confirm.title=note||confirm.textContent;
      copy.disabled=!data?.code;
      copy.classList.toggle('wb-accent',!!note);
    }
    function schedule(delay=65){
      clearTimeout(timer);
      const id=++sequence;
      ready(null);
      const m=units[selected];
      if(!checked.size){render({error:m.error||'请先选择要例化的模块'});return}
      timer=setTimeout(()=>{
        if(!dialog.open||id!==sequence)return;
        const items=Array.from(checked).sort((a,b)=>a-b).map(i=>config(i));
        worker.postMessage({id,op:'render',items,options:{indent,comments:comments.checked}});
      },delay);
    }
    function render(data){
      const top=code.scrollTop,left=code.scrollLeft;
      const text=data.code||'';
      const tip=data.error||data.warnings?.join(' · ')||'';
      warning.hidden=!tip;warning.textContent=tip;warning.dataset.error=String(!!data.error);
      counts.textContent=text?checked.size+' 个实例 · '+data.count+' 个端口':'';
      // Small previews share the editor palette. Large generated wrappers
      // stay one text node instead of allocating thousands of highlight spans.
      if(text&&text.length<=16000){
        code.innerHTML=SF.highlightCode(text,sourceLanguage()==='vhdl'?'vhdl':'systemverilog');
      }else code.textContent=text;
      code.scrollTop=top;code.scrollLeft=left;
      ready(data);
    }
    function stop(){
      sequence++;clearTimeout(timer);
      worker?.terminate();worker=null;
      job?.invalidate();job=null;
    }
    async function load(f,selection){
      stop();
      // Resizing the hidden preview may still schedule a virtual repaint.
      // Retire both row counts before discarding the previous signature.
      moduleList.set(0,true);mappingList.set(0,true);visible=[];mapping=[];
      const id=sequence;source=f;units=[];edits.clear();checked.clear();multi=false;
      ready(null);query.value='';code.textContent='';
      grid.hidden=true;fallback.hidden=false;fallback.textContent='正在读取接口…';
      sourceText.textContent=short(f);
      sourceHint.textContent=f.path?SF.dirname(f.path):'工程内置';
      sourceButton.title=labelOf(f);
      const language=sourceLanguage();
      badge.textContent=language==='vhdl'?'VHDL':/\.sv/i.test(short(f))?'SystemVerilog':'Verilog';
      function fail(error){
        if(id!==sequence||!dialog.open)return;
        job?.fail(error);job=null;stop();
        grid.hidden=true;fallback.hidden=false;fallback.textContent=reason(error);
      }
      try{
        if(!window.Worker)throw Error('当前环境无法启动 RTL 解析器');
        job=SF.jobs?.start({title:'RTL 例化',stage:'读取接口',panel:'editor',file:short(f),independent:true,
          cancel:()=>{if(id===sequence)dlg.close()}});
        const same=!!(target&&f.path&&key(f.path)===key(target.path));
        const text=same?target.value:await read(f);
        if(id!==sequence||!dialog.open)return;
        if(root!==app.getWorkspaceRoot())throw Error('工作区已切换，请重新选择文件');
        job?.update({stage:'识别模块、参数和端口'});
        const port=worker=new Worker('js/rtl-instance-core.js',{name:'RTL interface'});
        port.onerror=event=>{
          if(port!==worker)return;
          if(id===sequence)fail(Error(event.message||'无法启动 RTL 解析器'));
          else render({error:'生成失败，请重新选择源文件'});
        };
        port.onmessage=({data})=>{
          if(port!==worker||!dialog.open||data.id!==sequence)return;
          if(data.id!==id){render(data);return}
          if(data.error){fail(Error(data.error));return}
          job?.done();job=null;
          units=data.units;selected=data.preferred;parent=data.parent;
          if(!units[selected].error)checked.add(selected);
          sidebar.hidden=units.length===1;
          query.hidden=units.length<6;grid.hidden=false;fallback.hidden=true;
          modules();editModule();
          if(units.length===1){instance.focus();instance.select()}
        };
        const targetInfo=target&&dialect(target.path)===language?{text:same?null:target.value,offset:target.offset}:null;
        port.postMessage({op:'inspect',id,text,dialect:language,caret:same?target.offset:null,preferred:selection,target:targetInfo});
      }catch(error){fail(error)}
    }
    function browse(){
      list||=items(first);
      const picker=modal('选择 RTL 源文件',{owner:doc});
      picker.dialog.classList.add('ri-picker');
      const search=field('按文件名或路径筛选','',null,{type:'search',placeholder:'按文件名或路径筛选'});
      const rows=el('div','ri-files'),status=el('small','ri-picker-status');
      const choose=entry=>{
        picker.close();
        if(key(labelOf(source))!==key(labelOf(entry))||!units.length)load(entry);
        else sourceButton.focus();
      };
      let visible=[],searchTimer=0;
      const display=virtual(rows,n=>{
        const f=visible[n],button=btn(short(f),null,()=>choose(f),'ri-file-entry');
        button.title=labelOf(f);
        button.replaceChildren(el('strong','',short(f)),el('small','',f.path||'工程内置'));
        return button;
      },46);
      const displayRows=()=>{
        const q=fold(search.value);
        visible=Array.from(list.values()).filter(f=>!q||labelOf(f).toLowerCase().includes(q));
        display.set(visible.length,true);
        status.textContent=visible.length+' 个文件';
      };
      const more=btn('查找工作区文件',null,handle(async()=>{
        more.disabled=true;
        try{
          const path=source.path;
          let other;
          if(SF.remoteWorkspace?.owns(path)){
            const {m}=SF.remoteWorkspace.resolve(path);
            const names=await SF.remoteWorkspace.query(m,'files');
            other=names.map(name=>'remote://'+m.id+m.root.replace(/\/+$/,'')+'/'+name);
          }else{
            const snapshot=await SF.api.workspaceSnapshot();
            if(key(snapshot.root)!==key(root))throw Error('工作区已切换');
            other=snapshot.files.map(f=>f.path);
          }
          if(!picker.dialog.open||!dialog.open)return;
          for(const name of other)if(isRtl(name)&&!list.has(key(name)))list.set(key(name),fileRef(name));
          displayRows();search.focus();
        }catch(e){status.textContent=reason(e)}
        finally{more.disabled=false}
      }));
      const bar=el('div','ri-bar');bar.append(search,more);
      picker.body.append(bar,rows,status);
      search.oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(displayRows,60)};
      search.onkeydown=e=>{
        if(e.isComposing)return;
        if(e.key==='Enter'&&visible.length){e.preventDefault();choose(visible[0])}
        else if(e.key==='ArrowDown'){e.preventDefault();rows.querySelector('button')?.focus()}
      };
      const closePicker=()=>picker.close();
      picker.dialog.addEventListener('close',()=>{
        clearTimeout(searchTimer);display.dispose();dialog.removeEventListener('close',closePicker);
      },{once:true});
      dialog.addEventListener('close',closePicker,{once:true});
      picker.show(search);displayRows();
    }
    const close=()=>dlg.close();
    document.addEventListener('sf:workspace-changed',close);
    document.addEventListener('sf:workspace-location',close);
    dialog.addEventListener('close',()=>{
      stop();mappingList.dispose();moduleList.dispose();
      document.removeEventListener('sf:workspace-changed',close);
      document.removeEventListener('sf:workspace-location',close);
      if(shown===dialog)shown=null;
      if(inserted)target.host.focus();
    },{once:true});
    dlg.show(sourceButton);
    load(first,preferred);
  }
  function command(path,preferred){
    if(!isRtl(typeof path==='string'?path:labelOf(path)))return null;
    return {id:'code.rtl-instance',label:'生成 RTL 例化…',glyph:'code',action:handle(()=>open(path,preferred))};
  }
  function context(target){
    const node=target.closest?.('#rtl-tree .rtl-node[data-rtl-unit]');
    if(node){
      const {rtlUnit:name,rtlFile,rtlLine}=node.dataset;
      const f=SF.hdlDesign?.result()?.files[Number(rtlFile)];
      if(f)return command(f,{name,line:Number(rtlLine)});
    }
    const row=target.closest?.('#hdl-proj-files [data-hdl-proj-row]');
    if(row){
      const source=row.dataset.rtlPath||SF.hdl?.getSources?.().find(f=>!f.path&&f.name===row.dataset.hdlProjRow);
      if(source)return command(source);
    }
    const symbol=target.closest?.('.outline-symbol[data-rtl-unit]');
    if(symbol)return command(app.activeDocument(),{name:symbol.dataset.rtlUnit,line:Number(symbol.dataset.rtlLine)});
    return null;
  }
  wb.provide('editor',()=>{
    const current=app.activeDocument();
    return isRtl(current)?[command(current)]:[];
  });
  SF.rtlInstance={isRtl,open:handle(open),command,context};
})(window.SF);
