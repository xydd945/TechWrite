/* One disposable sandbox per open preview. A preview only reads model
   data. The caller owns both persistence and activation. */
(function(SF){
  'use strict';
  const {el,btn,field,options,handle}=SF.lab;
  const lib=SF.assistantModel;
  const mb=n=>(n/1048576).toFixed(n<1048576?2:1)+' MiB';
  const localSource=b=>b?.source||b?.model;
  function text(button,value){
    button.textContent=value;
    button.setAttribute('aria-label',value);button.title=value;
  }
  function onClose(view,fn){
    const owner=view.dialog.ownerDocument.defaultView;
    function done(){
      owner?.removeEventListener('pagehide',done);
      view.dialog.removeEventListener('close',done);
      fn();
    }
    view.dialog.addEventListener('close',done);
    owner?.addEventListener('pagehide',done);
  }
  function create(view,{motionState,systemMotion,onChange=()=>{}}={}){
    const root=el('section','av-local'),stage=el('div','av-stage'),head=el('div','av-local-head');
    root.setAttribute('aria-label','模型预览');
    const placeholder=el('div','av-local-empty'),icon=el('span','av-local-symbol');
    icon.append(SF.glyph.icon('agent'));
    const message=el('span'),name=el('strong'),meta=el('div','av-local-meta');
    const controls=el('div','av-local-controls'),clips=field('试播模型动作','',[]);
    const info=el('details','av-local-info'),summary=el('summary'),issues=el('div');
    const alert=el('div','av-local-alert');
    const retry=btn('重新预览',null,()=>show(last,{download:retry.dataset.download==='true'}));
    const pause=btn('暂停预览',null,()=>{manual=paused();syncMotion()});
    const close=()=>{clear();systemMotion?.removeEventListener('change',syncMotion)};
    const available=()=>!!view.dialog.open&&root.isConnected;
    const paused=()=>manual==null?!(motionState?.().level??1):!manual;
    let serial=0,live=null,request=null,bundle=null,last=null,manual=null,choices=[];
    message.setAttribute('role','status');meta.setAttribute('role','status');
    alert.setAttribute('role','status');
    placeholder.append(icon,message);stage.append(placeholder);
    head.append(el('span','','模型预览'),pause);
    info.append(summary,issues);
    controls.append(clips,retry);
    root.append(head,stage,name,meta,alert,controls,info);

    function syncMotion(){
      if(!live||!bundle)return;
      const stop=paused();
      live.send({type:'pause',value:stop});
      text(pause,stop?'播放预览':'暂停预览');
      pause.setAttribute('aria-pressed',String(!stop));
      clips.disabled=stop;
      clips.title=stop?'先播放预览，再试播动作':'在预览区域试播，不影响当前精灵';
    }
    function clear(hint='选择一个模型查看效果'){
      ++serial;
      request?.abort();request=null;
      live?.dispose();live=null;bundle=null;last=null;choices=[];
      name.hidden=meta.hidden=controls.hidden=info.hidden=pause.hidden=alert.hidden=true;
      info.open=false;issues.replaceChildren();
      root.dataset.phase='empty';root.setAttribute('aria-busy','false');
      placeholder.hidden=false;message.textContent=hint;
      onChange(null);
    }
    function failure(error,source){
      clear('暂时无法预览');last=source;
      root.dataset.phase='error';
      alert.hidden=false;alert.textContent=String(error?.message||error);
      const network=error?.code==='WIDGET_REQUIRED';
      retry.dataset.download=String(network);
      text(retry,network?'下载兼容组件并预览':'重新预览');
      clips.hidden=true;retry.hidden=false;controls.hidden=!source;
    }
    async function show(source,{download=false}={}){
      if(!available())return;
      clear(download?'正在下载并校验兼容组件…':'正在检查资源…');
      last=source;request=new AbortController();
      const gen=serial,signal=request.signal;
      const current=()=>available()&&serial===gen&&!signal.aborted;
      root.setAttribute('aria-busy','true');root.dataset.phase='loading';
      try{
        const prepared=await lib.prepare(null,source.id,{...source,signal,download});
        if(!current())return;
        message.textContent='正在绘制首帧…';
        const model=localSource(prepared),row=lib.renderData(model);
        const scene=SF.liveAssistant.spawn(stage,prepared,e=>{if(current())failure(e,source)});
        live=scene;
        stage.classList.toggle('legacy-avatar',!prepared.pack);
        await scene.ready;
        if(!current())return;
        scene.activate();bundle=prepared;
        name.hidden=meta.hidden=pause.hidden=false;placeholder.hidden=true;
        name.textContent=name.title=source.name||model.title||model.name;
        const warnings=model.warnings||[];
        const bytes=[...model.assets.values()].reduce((n,b)=>n+b.size,0);
        meta.textContent='Cubism '+(model.version||2)+' · '+row.textures.length+' 张贴图 · '+row.motions.length+' 个动作 · '+row.expressions.length+' 个表情 · '+mb(bytes);
        meta.title=model.origin||model.name;
        choices=prepared.pack?SF.assistantGallery.actions({model:row,external:true}):[];
        options(clips,[['','试播动作与表情'],...choices.map((c,i)=>[String(i),c.label])],'');
        retry.hidden=true;controls.hidden=clips.hidden=!choices.length;
        const matched=model.matched||0,skipped=warnings.length-matched;
        info.hidden=false;info.classList.toggle('issues',skipped>0);
        summary.textContent='资源清单 · '+(model.assets.size+1)+' 个文件';
        if(warnings.length){
          summary.textContent=[matched?'已匹配 '+matched+' 条路径':'',skipped?'跳过 '+skipped+' 项可选资源':''].filter(Boolean).join('，')+' · 查看详情';
          for(const item of warnings)issues.append(el('div','av-warning',item));
        }
        const fileList=el('div','av-files');
        for(const key of [model.name,...model.assets.keys()])fileList.append(el('div','',key));
        issues.append(fileList);
        root.setAttribute('aria-busy','false');root.dataset.phase='ready';
        syncMotion();onChange(bundle);
      }catch(error){if(current())failure(error,source)}
    }
    clips.onchange=()=>{
      if(clips.value!==''&&!paused())live?.send(choices[Number(clips.value)]);
      clips.value='';
    };
    for(const type of ['mousemove','mouseleave','click'])stage.addEventListener(type,e=>{
      if(!bundle||!live||paused())return;
      const box=stage.querySelector('.dw-live-frame.ready')?.getBoundingClientRect();
      if(box?.width&&box.height)live.send({type,x:(e.clientX-box.left)/box.width,y:(e.clientY-box.top)/box.height});
    });
    systemMotion?.addEventListener('change',syncMotion);
    onClose(view,close);
    clear();
    return {root,show,clear,error:e=>failure(e,null),value:()=>bundle,syncMotion};
  }

  async function during(view,control,status,operation){
    const {dialog,head,body,foot}=view;
    const before=control.textContent;
    const keep=e=>e.preventDefault();
    dialog.addEventListener('cancel',keep);
    dialog.setAttribute('aria-busy','true');
    for(const block of [head,body,foot])block.inert=true;
    text(control,status);
    try{return await operation()}
    finally{
      dialog.removeEventListener('cancel',keep);
      dialog.removeAttribute('aria-busy');
      for(const block of [head,body,foot])block.inert=false;
      text(control,before);
    }
  }
  function importer(view,{motionState,systemMotion,currentId,onErase,direct=false}){
    const root=el('div','orb-import'),left=el('div','av-inputs');
    const directory=field('或选择模型目录','',null,{type:'file',webkitdirectory:true,multiple:true});
    const archive=field('模型 ZIP','',null,{type:'file',accept:'.zip'});
    const saved=field('已导入的模型','',[]),config=field('模型配置','',[]);
    const path=el('div','av-picked'),header=el('div','av-tools');
    const localBox=SF.lab.label(saved),configBox=SF.lab.label(config);
    const help=el('details','av-guide');
    const notice=el('div','av-pick-action');
    const remember=btn('仅导入',null,handle(async()=>{
      const next=preview.value();
      if(!next||next.id||busy)return;
      lock(true);
      try{
        const id=await during(view,remember,'正在保存…',()=>lib.storeLocal(localSource(next),next.pack?undefined:next.code));
        if(!view.dialog.open||next!==preview.value())return;
        next.id=id;
        await refresh(id);
        directory.value=archive.value='';pack=null;configBox.hidden=true;
        path.textContent='已保存到本地模型库，当前精灵未更换。';
      }finally{lock(false)}
    }));
    remember.title='存入本机模型库，保持当前精灵不变';
    const erase=btn('清除本地模型和运行库',null,handle(async()=>{
      if(busy||!view.dialog.ownerDocument.defaultView.confirm('清除本机导入的 Live2D 模型和缓存的运行库？预载包、原始文件和对话记录不受影响。'))return;
      lock(true);
      try{
        await lib.clear();reset();await refresh();
        onErase();
      }finally{lock(false)}
    }));
    let open=false,pack=null,scanRequest=null,busy=false,rows=[],generation=0;
    const preview=create(view,{motionState,systemMotion,onChange:bundle=>{
      if(open)buttons(bundle);
    }});
    function buttons(bundle){
      view.confirm.disabled=busy||!bundle;
      text(view.confirm,bundle?.id?'使用此模型':'导入并使用');
      remember.disabled=busy||!bundle;
      remember.hidden=!!bundle?.id||!open;
    }
    function lock(value){
      busy=value;left.inert=value;preview.root.inert=value;
      view.foot.querySelectorAll('button').forEach(b=>{b.disabled=value});
      if(open)buttons(preview.value());
    }
    function pick(input,title,glyph){
      const control=btn(title,glyph,()=>input.click(),'av-file-button');
      control.append(el('span','',title));
      input.hidden=true;
      return control;
    }
    const selectFolder=pick(directory,'选择目录','files'),selectZip=pick(archive,'选择 ZIP','down');
    header.append(selectFolder,selectZip,directory,archive);
    path.setAttribute('role','status');
    help.append(el('summary','','一个模型需要哪些文件？'),
      el('p','','同一个模型的入口、本体和全部贴图必须配套。选择包含这些文件的文件夹或 ZIP，保留子目录结构。'),
      el('code','','旧格式　model.json 或 *.model.json + *.moc'),
      el('code','','新格式　*.model3.json + *.moc3'),
      el('p','','贴图按入口中的 textures 或 FileReferences.Textures 逐张查找。动作、表情、物理和姿态文件可选。只有 .cmo3 工程文件时，请先从 Cubism Editor 导出运行用模型。'),
      el('p','','共享资源在上一级目录时，请选包含它们的完整目录。单个 ZIP 和单份模型资源分别限 64 MiB，大型合集请选择目录。'));
    const privacy=el('small','av-local-hint','仅在本机解析，不会上传模型或执行压缩包中的脚本。');
    notice.append(el('span','','本地模型'),erase);
    help.open=direct;
    left.append(notice,header,path,configBox,localBox,help,privacy);
    root.append(left,preview.root);
    view.foot.prepend(remember);
    erase.hidden=localBox.hidden=configBox.hidden=remember.hidden=root.hidden=true;
    function reset(){
      generation++;scanRequest?.abort();scanRequest=null;
      directory.value=archive.value=saved.value='';pack=null;configBox.hidden=true;
      path.textContent='选择完整模型目录或 ZIP，确认预览后再使用。';
      preview.clear();
    }
    function choose(){
      if(!open||!pack||!config.value)return;
      preview.show({pack,root:config.value});
    }
    function local(){
      const id=saved.value;
      reset();
      const item=rows.find(r=>r.id===id);
      if(!item)return;
      saved.value=id;path.textContent=item.origin||item.file;
      preview.show({id,name:item.name});
    }
    async function refresh(id){
      const data=await lib.list();
      if(!open)return;
      rows=data.items;
      localBox.hidden=!rows.length;erase.hidden=direct||!rows.length;
      options(saved,[['','从本地模型库选择…'],...rows.map(r=>[r.id,r.name])],id||'');
      return data.active;
    }
    async function scan(input,other){
      if(!open||busy||!input.files?.length)return;
      const files=Array.from(input.files);
      // Retain our File objects so reselecting the same ZIP after a repair
      // also produces a change event.
      input.value=other.value=saved.value='';pack=null;configBox.hidden=true;
      const gen=++generation;
      scanRequest?.abort();scanRequest=new AbortController();
      const signal=scanRequest.signal;
      preview.clear('正在查找模型入口…');
      path.textContent='正在扫描 '+files.length+' 个文件…';
      try{
        const result=await lib.scan(files,{signal});
        if(signal.aborted||!open||gen!==generation)return;
        if(!result.roots.length)throw Error(lib.inputHint);
        pack=result;
        const roots=pack.roots;
        options(config,roots.map(r=>[r.path,r.path]),roots[0].path);
        configBox.hidden=roots.length===1;
        path.textContent=roots.length===1?roots[0].path:roots.length+' 个可选配置，切换下方入口即可预览。';
        choose();
      }catch(e){
        if(!signal.aborted&&open&&gen===generation){
          path.textContent='未载入新模型，当前精灵保持不变。';preview.error(e);
        }
      }
    }
    async function enable(value,preferSaved=false){
      if(value===open)return;
      open=value;root.hidden=!open;
      view.dialog.classList.toggle('with-model',open);
      reset();
      if(!open){
        remember.hidden=true;text(view.confirm,'应用');view.confirm.disabled=false;return;
      }
      buttons(null);
      const gen=generation;
      try{
        const previous=await refresh();
        if(!open||gen!==generation||!preferSaved)return;
        const id=currentId()||previous;
        if(rows.some(r=>r.id===id)){saved.value=id;local();}
      }catch(e){if(open&&generation===gen)preview.error(e)}
    }
    config.onchange=choose;saved.onchange=local;
    directory.onchange=()=>scan(directory,archive);
    archive.onchange=()=>scan(archive,directory);
    onClose(view,()=>{open=false;scanRequest?.abort();pack=null});
    async function apply(live){
      const bundle=preview.value();
      if(!bundle)throw Error('请等待预览成功后再使用模型');
      await during(view,view.confirm,'正在切换模型…',()=>live.apply(bundle));
    }
    return {root,enable,preview,selectFolder,apply};
  }
  SF.avatarPreview={create,importer,mb,during,onClose};
})(window.SF);
