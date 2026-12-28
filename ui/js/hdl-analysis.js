// Analysis shared by the HDL IDE inspector and the editor language service.
// Navigation and result identity always refer to the exact source snapshot.
(function (SF) {
  'use strict';
  const {native,key,same}=SF.hdlFiles;
  let current=null,pending=null,rev=0,listener=null;
  let job=null;
  let status={phase:'idle',message:'选择源文件后展开设计'};
  const stop=()=>new DOMException('分析已取消','AbortError');
  function set(phase,message='') {
    if(phase==='running')job?.update({stage:message});
    else if(job){
      const old=job;job=null;
      if(phase==='error')old.fail(message);
      else if(phase==='ok')old.done();
      else old.invalidate(message||'设计已更新');
    }
    status={phase,message};
    listener?.(status,current);
  }
  function invalidate() {
    ++rev;
    if (pending) SF.hdlEngine.cancel('analyze');
    current=null;pending=null;
    set('idle','工程已更新，点击分析');
  }
  function dirty() {
    // Reuse the warmed runtime during a burst of edits. The next request gets
    // the freshest snapshot, even for a replacement of exactly the same size.
    ++rev;
    pending=null;
    if (current || status.phase==='running') set('dirty','内容已变更');
  }
  function cancel() {
    ++rev;
    SF.hdlEngine.cancel('analyze');
    pending=null;
    set('cancelled','分析已取消');
  }
  function pathWithin(path) {
    const root=SF.appActions?.getWorkspaceRoot?.()||'';
    return root&&key(path).startsWith(key(root).replace(/\/+$/,'')+'/');
  }
  async function sources(path,text) {
    const add=path&&typeof text==='string';
    const outside=add&&!pathWithin(path);
    const files=outside?[]:await SF.hdl.sources();
    if (!add) return files;
    const i=files.findIndex(f=>f.path&&key(path)===key(f.path));
    if (i>=0) {
      files[i]={...files[i],text};
    } else {
      const p=path.replace(/\\/g,'/'),name=p.slice(p.lastIndexOf('/')+1);
      const root=SF.appActions?.getWorkspaceRoot?.()||'';
      const rel=outside?name:p.slice(root.replace(/[\\/]+$/,'').length+1);
      const existing=files.findIndex(f=>!f.path && key(f.rel)===key(rel));
      if (existing>=0) files.splice(existing,1);
      files.push({name,path:outside?path:native(path),rel,text});
    }
    return files;
  }
  // Keep source text out of the view. The editor only needs a map for the
  // current module and its reachable definitions.
  function editor(result,path) {
    const file=result.files.findIndex(f=>key(f.path)===key(path));
    const symbols=[],byName=new Map(),modules=Object.create(null),instances=new Map();
    function add(s) {
      const prior=byName.get(s.name);
      if (prior?.file===file || prior && s.file!==file) return;
      byName.set(s.name,s);
      if (s.file===file) symbols.push(s);
    }
    for (const item of result.modules) {
      const m={...item,path:result.files[item.file]?.path||''};
      modules[m.name]=m;
      symbols.push({...m,kind:m.kind==='package'?'Package':'Module',ty:''});
    }
    for (const node of result.nodes) {
      if (node.at?.file===file && node.type!==node.name && modules[node.type]) {
        instances.set(node.name,modules[node.type]);
        add({name:node.name,...node.at,kind:'Instance',ty:node.type,path});
      }
      for (const sym of node.signals) {
        add({...sym,ty:sym.type,path:result.files[sym.file]?.path||'',scope:node.type});
      }
    }
    return {diags:result.diagnostics.filter(d=>d.file===file || d.file==null),
      modules,symbols,byName,instances};
  }
  async function analyze(path='',text,force=false) {
    const ticket=++rev;
    job=SF.jobs?.start({title:'HDL 层级',owner:'hdl.structure',version:ticket,panel:'hdl',
      cancel:()=>{if(rev===ticket&&job?.signal.aborted)cancel();},retry:()=>open(true)});
    if (force) SF.hdlFiles.reset();
    set('running','读取工程…');
    try {
      const files=await sources(path,text);
      if (ticket!==rev) throw stop();
      if (!files.length) {
        current=null;
        set('idle','先在工程页加入源文件');
        return null;
      }
      // Resolve all available roots for cross-file completion. Top selection
      // only affects synthesis. A change of focus must not hide diagnostics.
      if (!force&&current&&same(files,current.files)) {
        set('ok');
        return current;
      }
      if (!pending||!same(files,pending.files)||force) {
        pending={files,promise:SF.hdlEngine.analyze(files,'')};
      }
      set('running','展开 '+files.length+' 份源文件…');
      const answer=await pending.promise;
      if (ticket!==rev) throw stop();
      pending=null;
      current={...answer,files};
      set('ok');
      return current;
    } catch(err) {
      if (ticket!==rev) throw stop();
      pending=null;
      if (err.name==='AbortError') set('cancelled','分析已取消');
      else set('error',err.message||String(err));
      throw err;
    }
  }
  function open(force=false) {
    if(typeof Worker==='undefined'){set('error','此环境不支持后台解析');return;}
    if (!force&&status.phase==='running') return;
    analyze('',undefined,force).catch(()=>{});
  }
  SF.hdlDesign={analyze,editor,sources,open,dirty,invalidate,cancel,
    result:()=>current,status:()=>status,
    listen(fn){listener=fn;fn(status,current);}
  };
})(window.SF);
