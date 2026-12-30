/* Browser drops expose files, not trustworthy native paths. Snapshot the
   handles during the event; walk folders asynchronously, including empty ones. */
(function(root,factory){
  const helpers=factory();
  if(typeof module==='object'&&module.exports)module.exports=helpers;
  else root.SF.remoteTree=helpers;
})(globalThis,function(){
  'use strict';
  const parent=p=>p.slice(0,p.lastIndexOf('/'))||'/';
  const join=(dir,name)=>dir.replace(/\/+$/,'')+'/'+name;
  const inside=(base,value)=>value===base||value.startsWith(base==='/'?'/':base+'/');
  const bytes=size=>size>=1073741824?(size/1073741824).toFixed(2)+' GiB':
    size>=1048576?(size/1048576).toFixed(1)+' MiB':size>=1024?(size/1024).toFixed(1)+' KiB':size+' B';
  function component(name){
    if(typeof name!=='string'||!name||name==='.'||name==='..'||/[\\/\x00-\x1f]/.test(name))
      throw Error('无效的文件名 · '+String(name));
    return name;
  }
  function suggest(name,taken,dir){
    if(!taken.has(name))return name;
    const at=dir?-1:name.lastIndexOf('.');
    const stem=at>0?name.slice(0,at):name,ext=at>0?name.slice(at):'';
    let n=1,result;
    do{result=stem+' - 副本'+(n===1?'':' ('+n+')')+ext;n++;}while(taken.has(result));
    return result;
  }
  function capture(data){
    const items=Array.from(data?.items||[]).filter(x=>x.kind==='file');
    const entries=items.map(item=>item.webkitGetAsEntry?.()||item.getAsEntry?.()||item.getAsFile?.());
    if(entries.some(Boolean)){
      if(entries.some(item=>!item))throw Error('部分拖入项目无法访问，请重新选择目录');
      return entries;
    }
    return Array.from(data?.files||data||[]);
  }
  async function expand(items,signal){
    const files=[],dirs=new Set(),roots=new Set(),paths=new Set(),stack=[];
    let size=0;
    function directory(path){
      if(paths.has(path))throw Error('文件与目录同名 · '+path);
      dirs.add(path);
    }
    for(const item of items)stack.push({item,base:''});
    while(stack.length){
      if(signal?.aborted)throw new DOMException('已停止上传','AbortError');
      const {item,base}=stack.pop();
      const parts=item.webkitRelativePath&&!base?item.webkitRelativePath.split('/').map(component):[component(item.name)];
      let current=base;
      for(const name of parts.slice(0,-1)){
        current=current?join(current,name):name;
        directory(current);
      }
      const path=current?join(current,parts.at(-1)):parts.at(-1);
      roots.add(path.split('/')[0]);
      if(item.isDirectory){
        directory(path);
        const reader=item.createReader();
        for(;;){
          const batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
          if(!batch.length)break;
          for(const entry of batch)stack.push({item:entry,base:path});
        }
      }else{
        const file=item.isFile?await new Promise((resolve,reject)=>item.file(resolve,reject)):item;
        if(!Number.isSafeInteger(file.size)||file.size<0||typeof file.slice!=='function')
          throw Error('无法读取拖入项目，请改用「上传文件夹」 · '+path);
        if(paths.has(path)||dirs.has(path))throw Error('重复的上传路径 · '+path);
        paths.add(path);files.push({file,path});size+=file.size;
      }
      if((files.length+dirs.size)%128===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    return {files,dirs:[...dirs],roots:[...roots],size};
  }
  async function uploadFile(api,scope,item,check,progress){
    check();
    const {file,path}=item;
    const id=await api.invoke('ssh_tree_upload_start',{...scope,path:join(scope.path,path),size:file.size});
    let committed=false;
    try{
      let offset=0;
      while(offset<file.size){
        check();
        const buffer=await file.slice(offset,offset+512*1024).arrayBuffer();
        check();
        const next=await api.invoke('ssh_tree_upload_chunk',buffer,{headers:{'x-dw-upload':id,'x-dw-offset':String(offset)}});
        if(!buffer.byteLength||next!==offset+buffer.byteLength)throw Error('上传位置不一致，已中止');
        offset=next;progress(offset);
      }
      check();
      const written=await api.invoke('ssh_tree_upload_finish',{id,commit:true});
      if(written!==file.size)throw Error('远端文件长度不一致');
      committed=true;
    }finally{
      if(!committed)await api.invoke('ssh_tree_upload_finish',{id,commit:false}).catch(()=>{});
    }
  }
  function attach({SF,resolve,connection,mounted,cwd,primary,owns,tree,listing,refresh,host,opening}){
    const {modal,field,label,note,handle}=SF.lab,api=SF.api;
    const doc=host.ownerDocument;
    let clipboard=null,marker=null;
    const busy=new Map();
    const ui=()=>host.ownerDocument;
    const identity=m=>({id:m.id,sessionId:m.sessionId,identity:m.identity,root:m.root});
    function pin(m,path){
      const current=identity(m);connection(m);
      if(!mounted(m)||!inside(current.root,path))throw Error('远端目录已卸载或目标超出工作区');
      const check=()=>{
        if(!mounted(m)||m.sessionId!==current.sessionId||m.identity!==current.identity||m.root!==current.root)
          throw Error('远端连接或挂载目录已改变，请重试');
        return connection(m);
      };
      return {check,m,path,dir:path,scope:{sessionId:current.sessionId,root:current.root,path}};
    }
    function destination(target){
      const row=target?.closest?.('.tree-row'),uri=row?.dataset?.path;
      if(uri&&!owns(uri))return null;
      if(uri){
        const {m,p}=resolve(uri);
        return pin(m,row.dataset.dir==='1'?p:parent(p));
      }
      return primary()?pin(primary(),cwd()):null;
    }
    function accepts(target){
      if(!target?.closest?.('#files-panel'))return false;
      const path=target.closest('.tree-row')?.dataset.path;
      return path?owns(path):!!primary();
    }
    function clearMarker(){
      if(marker)marker.classList.remove('rw-drop-target');
      marker=null;
    }
    function hint(target){
      const row=target?.closest?.('.tree-row');
      if(row!==marker){clearMarker();if(row){marker=row;marker.classList.add('rw-drop-target')}}
      try{
        const info=destination(target);return info?info.m.label+' · '+info.dir:'请拖入远端目录';
      }catch(e){return e.message}
    }
    function active(m,path){
      return Array.from(busy.values()).some(op=>op.m===m&&(inside(op.path,path)||inside(path,op.path)));
    }
    async function run(binding,title,fn,cancellable=false){
      const {m,path,check}=binding;
      check();
      if(active(m,path))throw Error('该目录已有操作进行中');
      const key=Symbol();busy.set(key,binding);
      const controller=new AbortController();
      const job=SF.jobs?.start({title,stage:'正在准备',file:SF.basename(path)||m.label,panel:'files',independent:true,
        cancel:cancellable?()=>controller.abort():undefined});
      const verify=()=>{
        if(controller.signal.aborted)throw new DOMException('已停止上传','AbortError');
        return check();
      };
      try{
        const result=await fn(verify,change=>job?.update(change),controller.signal);
        job?.done();return result;
      }catch(error){
        if(controller.signal.aborted)job?.invalidate('已停止上传');
        else job?.fail(error);
        throw error;
      }finally{busy.delete(key)}
    }
    const describe=info=>info.dirs+' 个目录，'+info.files+' 个文件'+(info.links?'，'+info.links+' 个符号链接':'')+' · '+bytes(info.bytes);
    function protect(m,p){
      if(p===m.root||!inside(m.root,p))throw Error('不能修改挂载根目录');
      if(opening(m,p)||SF.appActions.remoteBusy(m.sessionId,p))throw Error('请先关闭该路径下已打开的文档，保护未保存的修改');
    }
    function copy(m,p,folder){
      pin(m,p).check();
      if(p===m.root)throw Error('请复制挂载目录内的文件或子目录');
      clipboard={...identity(m),path:p,folder,name:SF.basename(p)};
      SF.toast('已复制「'+clipboard.name+'」，请在同一连接的远端目录中粘贴');
    }
    function canPaste(m){
      return !!clipboard&&m.identity===clipboard.identity&&m.sessionId===clipboard.sessionId;
    }
    function pasteHint(m){
      return !clipboard?'先在远端文件树中复制文件或文件夹':!canPaste(m)?'只能粘贴到原 SSH 连接下的挂载目录':'';
    }
    async function paste(m,dir){
      if(!canPaste(m))throw Error(pasteHint(m));
      const origin=clipboard;
      const {m:from,p}=resolve('remote://'+origin.id+origin.path);
      if(from.sessionId!==origin.sessionId||from.identity!==origin.identity||from.root!==origin.root)
        throw Error('来源已切换，请重新复制');
      // A copied folder is still the keyboard cursor. Pasting on that same
      // row creates a sibling, while a child folder stays out of bounds.
      if(m===from&&dir===p)dir=parent(p);
      if(inside(p,dir))throw Error('不能把目录粘贴到自身或其子目录');
      const source=pin(from,p),target=pin(m,dir);
      const [info,taken]=await run(target,'检查远端副本',()=>Promise.all([
        api.invoke('ssh_tree_plan',source.scope),listing(target.check(),dir)
      ]));
      if(info.links)throw Error('所选内容包含符号链接，请复制实际文件，避免越过挂载边界');
      source.check();target.check();
      const names=new Set(taken.map(x=>x.name)),suggested=suggest(origin.name,names,origin.folder);
      const name=field('副本名称',suggested);
      const dialog=modal('粘贴到远端',{owner:ui(),text:m.label+' · '+dir,apply:'粘贴',submit:async()=>{
        source.check();target.check();
        const file=component(name.value),dest=join(dir,file);
        if(names.has(file))throw Error('目标名称已存在，请修改副本名称');
        if(inside(p,dest))throw Error('不能把目录粘贴到自身或其子目录');
        await run(target,'复制远端文件',async(check,update)=>{
          check();source.check();update({stage:origin.name+' → '+file});
          await api.invoke('ssh_tree_copy',{...source.scope,dest,targetRoot:m.root,revision:info.revision});
        });
        await refresh(m,dest);SF.toast('已粘贴到 '+dest);
      }});
      dialog.body.append(note('来源 · '+p),note(describe(info)),label(name));
      if(suggested!==origin.name)dialog.body.append(note('已有同名项目，已为副本建议新名称。'));
      name.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();dialog.confirm.click()}});
      dialog.show(name);name.select();
    }
    async function remove(m,p){
      protect(m,p);
      const binding=pin(m,p);
      const info=await run(binding,'核对远端删除范围',()=>api.invoke('ssh_tree_plan',binding.scope));
      binding.check();protect(m,p);
      const dialog=modal(info.dirs?'删除远端文件夹':'删除远端文件',{owner:ui(),text:m.label+' · '+p,apply:'确认删除',submit:async()=>{
        binding.check();protect(m,p);
        try{
          binding.removing=true;
          await run(binding,'删除远端项目',async(check,update)=>{
            check();update({stage:'重新核对并删除'});
            await api.invoke('ssh_tree_remove',{...binding.scope,revision:info.revision});
          });
        }finally{await refresh(m)}
        if(clipboard&&clipboard.sessionId===m.sessionId&&inside(p,clipboard.path))clipboard=null;
        if(inside(p,m.cursor||m.root))m.cursor=parent(p);
        SF.toast('已删除 '+p);
      }});
      dialog.dialog.classList.add('rw-delete');
      dialog.body.append(note(describe(info)),note('永久删除所列范围内的内容，不会进入本地回收站。'+(info.links?'符号链接只移除链接本身。':''),true));
      dialog.show(dialog.foot.querySelector('button'));
    }
    async function upload(binding,items){
      if(!items.length)throw Error('没有可访问的文件，请用「上传文件夹」选择目录');
      const {m,dir,scope}=binding;
      const batch=await run(binding,'检查上传文件',async(check,update,signal)=>{
        const group=await expand(items,signal);
        check();update({stage:'核对目标目录'});
        const taken=new Set((await listing(check(),dir)).map(x=>x.name));
        const duplicate=group.roots.find(name=>taken.has(name));
        if(duplicate)throw Error('目标已存在，未上传任何内容 · '+duplicate);
        check();return group;
      },true);
      const {files,dirs,roots,size}=batch;
      let accepted=false;
      const dialog=modal('上传到远端',{owner:ui(),text:m.label+' · '+dir,apply:'开始上传',submit:()=>{
        binding.check();accepted=true;
      }});
      dialog.body.append(note(describe({dirs:dirs.length,files:files.length,bytes:size})),
        note(roots.slice(0,6).join('、')+(roots.length>6?' 等 '+roots.length+' 项':'')),
        note('保留目录结构，不覆盖已有文件。停止时保留已上传的文件和已建目录。'));
      const closed=new Promise(resolve=>dialog.dialog.addEventListener('close',resolve,{once:true}));
      dialog.show(dialog.foot.querySelector('button'));
      await closed;
      if(!accepted)return;
      let created=0,done=0,written=0;
      try{
        await run(binding,'上传到远端',async(check,update)=>{
          for(const path of dirs){
            check();update({stage:'创建目录 '+(created+1)+'/'+dirs.length+' · '+path});
            await api.invoke('ssh_workspace_edit',{...scope,path:join(dir,path),operation:'mkdir',dest:null});
            created++;
          }
          for(const item of files){
            const report=offset=>update({stage:(done+1)+'/'+files.length+' · '+item.path,
              processed:written+offset,total:size,unit:'bytes'});
            report(0);
            await uploadFile(api,scope,item,check,report);
            done++;written+=item.file.size;
          }
        },true);
      }catch(e){
        throw Error((e?.message||e)+' · 已完成 '+done+'/'+files.length+' 个文件、'+created+' 个目录');
      }finally{
        if((created||done)&&mounted(m)&&m.sessionId===scope.sessionId)await refresh(m,join(dir,roots[0]));
      }
      SF.toast('上传完成 · '+describe({dirs:created,files:done,bytes:written}));
    }
    function pick(m,dir,folder=false){
      const binding=pin(m,dir);
      const input=host.ownerDocument.createElement('input');
      input.type='file';input.multiple=true;
      if(folder)input.webkitdirectory=true;
      input.onchange=handle(()=>input.files.length&&upload(binding,capture(input.files)));
      input.click();
    }
    function drop(data,target){
      const binding=destination(target);
      clearMarker();
      if(!binding)throw Error('请将文件拖入远端目录');
      return upload(binding,capture(data));
    }
    function reset(sessionId){
      if(!sessionId||clipboard?.sessionId===sessionId)clipboard=null;
      clearMarker();
    }
    host.addEventListener('keydown',handle(e=>{
      if(e.defaultPrevented||e.isComposing||e.altKey||e.shiftKey||e.target.closest('input,button,select,textarea,[contenteditable]'))return;
      const item=tree.cursorItem?.();
      if(item&&!owns(item.path))return;
      const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
      const isCopy=mod&&key==='c',isPaste=mod&&key==='v',isRemove=!mod&&key==='delete';
      if(!(isCopy||isPaste||isRemove)||(isPaste&&!clipboard)||(!item&&!(isPaste&&primary())))return;
      const {m,p}=item?resolve(item.path):{m:primary(),p:cwd()};
      if(!isPaste&&p===m.root)return;
      e.preventDefault();e.stopPropagation();
      if(isCopy)return copy(m,p,item.is_dir);
      if(isPaste)return paste(m,!item||item.is_dir?p:parent(p));
      return remove(m,p);
    }));
    // Text copied in an editor should never paste an old remote file by mistake.
    (SF.surfaces?.uiDocument||doc).addEventListener('copy',()=>{clipboard=null},true);
    return {copy,paste,canPaste,pasteHint,remove,drop,pick,accepts,hint,clearMarker,reset,active,
      deleting:(m,p)=>Array.from(busy.values()).some(op=>op.removing&&op.m===m&&inside(op.path,p))};
  }
  return {attach,expand,capture,component,suggest,uploadFile};
});
