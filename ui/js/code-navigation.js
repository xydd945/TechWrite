/* Project symbols are built on demand in a cancellable worker, independent of
   the compiler. No workspace-provided executable or script is ever launched. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const {wb,el,btn,row,label,field,note,handle,project,virtual}=SF.lab;
  const panel='lab-symbols',current=SF.codeDesk.current;
  const sv=/\.(?:v|vh|sv|svh|svt|sva|vqm)$/i;
  const local=state=>!!state?.root&&!state.temp&&!state.remote;
  const key=path=>path.replace(/\\/g,'/').replace(/^\/\/\?\//,'').replace(/^[A-Z]:/,d=>d.toLowerCase());
  let session=null,job=0,active=null,ui=null,saved=null,request=0,changed=0;
  function reset(){
    ++job;session?.dispose();session=null;
  }
  function worker(){
    const port=new Worker('js/design-symbols.js',{name:'RTL symbols'}),pending=new Map();
    let uid=0;
    port.onmessage=({data})=>{
      const task=pending.get(data.id);pending.delete(data.id);
      if(!task)return;
      if(data.error)task.reject(Error(data.error));else task.resolve(data.result);
    };
    const dispose=(reason='分析已取消')=>{
      port.terminate();
      for(const item of pending.values())item.reject(Error(reason));
      pending.clear();
    };
    port.onerror=e=>{dispose(e.message||'源码分析器启动失败');session=null;};
    const ask=(op,...params)=>new Promise((resolve,reject)=>{
      pending.set(++uid,{resolve,reject});port.postMessage({id:uid,op,params:op==='build'?params[0]:params});
    });
    return {ask,dispose};
  }
  async function snapshot(){
    const state=await SF.api.workspaceSnapshot();
    const paths=state.files.filter(f=>sv.test(f.path));
    return {root:state.root,skipped:state.skipped,paths,version:JSON.stringify(paths.map(f=>[f.path,f.stamp]))};
  }
  async function index(force=false){
    const root=project();
    if(!root)throw Error('请先打开本地工作区');
    const token=job;
    const files=await snapshot();
    if(key(files.root)!==key(root)||token!==job||project()!==root)throw Error('工程内容已切换');
    if(!force&&session?.root===root&&session?.version===files.version&&session.rev===changed)return session.ready;
    reset();
    const own=job;
    const s=session={...worker(),root,version:files.version,rev:changed,skipped:files.skipped};
    const task=SF.jobs?.start({title:'RTL 符号',owner:'code.symbols',panel,stage:'读取源码',processed:0,total:files.paths.length,
      unit:'文件',cancel:()=>{if(session===s)reset();}});
    s.ready=(async()=>{
      const overlays=new Map(Array.from(SF.appActions.searchBuffers(),([k,v])=>[key(k),v]));
      const docs=new Array(files.paths.length);let next=0,read=0;
      async function load(){
        while(next<files.paths.length){
          if(job!==own)throw Error('分析已取消');
          const i=next++,path=files.paths[i].path;
          const text=overlays.get(key(path))??await SF.api.readDoc(path);
          docs[i]={path,text};task?.update({processed:++read});
        }
      }
      await Promise.all(Array.from({length:Math.min(6,docs.length)},load));
      if(job!==own||s.rev!==changed||project()!==root)throw Error('分析期间文件有更新，请重试');
      task?.update({stage:'建立索引',processed:null,total:null});
      s.summary=await s.ask('build',docs);
      if(session!==s)throw Error('分析已切换');
      task?.done();return s;
    })().catch(err=>{if(session===s){task?.fail(err);reset();}else task?.invalidate();throw err;});
    return s.ready;
  }
  function position(state){
    const text=state.value,at=state.offset;
    return {line:state.editor?.lineOf(at)??text.slice(0,at).split('\n').length-1,
      column:at-text.lastIndexOf('\n',at-1)-1};
  }
  function goto(ref){
    return SF.appActions.openDocAtLine(ref.path,ref.line,{column:ref.column,width:ref.length??ref.name?.length??0});
  }
  function renderLine(n){
    const ref=active.refs[n],box=btn('',null,()=>select(n),'lab-hit');
    box.ondblclick=handle(()=>goto(ref));
    box.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();handle(()=>goto(ref))();}};
    const title=SF.basename(ref.path)+'  '+(ref.line+1)+':'+(ref.column+1);
    box.setAttribute('aria-label',title+' '+ref.role);box.title=ref.path;
    box.append(row(el('small','',title),el('span','lab-hit-role',[ref.role,ref.instance].filter(Boolean).join(' · '))));
    const code=el('code');
    code.append(ref.text.slice(0,ref.column).trimStart(),el('mark','',ref.before));
    if(ref.before!==ref.after)code.append(' → ',el('ins','',ref.after));
    code.append(ref.text.slice(ref.column+ref.length));
    box.append(code);
    return box;
  }
  function select(n){
    const r=active.refs[n];
    ui.list.select(n,false);
    wb.inspect({source:panel,kind:active.kind,title:active.target.module+'.'+active.target.name,
      fields:{'文件':SF.basename(r.path),'行':r.line+1,'作用域':r.scope,'类型':r.role,'原文':r.text},
      rtl:r,signal:active.target.name,actions:[{label:'转到源码',action:()=>goto(r)}]});
  }
  function present(data,rename=false){
    active=data;
    wb.open(panel,{referencePanel:'editor',direction:'right'});
    const {target,refs,issues,changes}=data;
    ui.heading.textContent=target.module+(target.moduleName?'':'.'+target.name);
    ui.detail.textContent=[data.kind,data.dir,data.packed,new Set(refs.map(x=>x.path)).size+' 文件',refs.length+' 处'].filter(Boolean).join(' · ');
    ui.name.value=data.next||'';ui.name.placeholder=target.name;
    ui.preview.disabled=!!issues.length||data.readOnly;
    ui.apply.disabled=!changes.length||!!issues.length;
    ui.apply.textContent=changes.length?'应用到 '+changes.length+' 个文件':'应用更改';
    ui.note.textContent=issues.length?issues.join('。'):changes.length?
      '应用前会在每个文件旁创建 .bak 备份，并核对原文。':'单击查看属性，双击打开源码。输入新名称后可预览每处变化。';
    ui.note.dataset.error=String(!!issues.length);
    ui.list.set(refs.length,true);wb.refresh();
    if(rename)requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(active===data&&ui?.name?.isConnected){
        ui.name.focus({preventScroll:true});ui.name.select();
      }
    }));
    return data;
  }
  async function find(rename=false,definition=false){
    const state=current(),id=++request;
    if(state?.remote&&sv.test(state.path)&&SF.remoteWorkspace?.primary()){
      if(rename)throw Error('远端跨文件重命名尚无原子回滚，当前只提供定义和引用定位');
      const pos=position(state),m=SF.remoteWorkspace.primary();
      const files=await SF.remoteWorkspace.scan();
      const selected=files.find(f=>SF.remoteWorkspace.tabPath(f.path)===state.path);
      if(!selected)throw Error('该文件不在当前远端目录中');
      await SF.remoteWorkspace.sources(files);
      if(id!==request||m!==SF.remoteWorkspace.primary()||state.path!==current()?.path)return;
      const port=worker();
      try{
        await port.ask('build',files.map(f=>({path:f.path,text:f.text})));
        const target=await port.ask('resolve',selected.path,pos.line,pos.column);
        const data=await port.ask('collect',target);
        if(id!==request||m!==SF.remoteWorkspace.primary()||state.path!==current()?.path)return;
        if(definition)return goto(data.refs[0]);
        return present({...data,root:state.root,rev:changed,changes:[],readOnly:true});
      }finally{port.dispose()}
    }
    if(!local(state))throw Error('请打开工程源码后再查找');
    const pos=position(state);
    if(SF.languageTools?.linked(state.language)){
      const data=await SF.languageTools.references(state,pos,{rename,definition});
      if(id!==request)return;
      if(data?.refs?.length){
        if(definition&&data.refs.length===1)return goto(data.refs[0]);
        return present({...data,root:state.root,rev:changed},rename);
      }
    }
    if(!sv.test(state.path))return fallback(state,rename);
    const s=await index();
    const target=await s.ask('resolve',state.path,pos.line,pos.column);
    const data=await s.ask('collect',target);
    if(id!==request||s!==session||state.path!==current()?.path||s.rev!==changed)return;
    if(definition)return goto(data.refs[0]);
    if(s.skipped)data.issues.push('有 '+s.skipped+' 个条目无法读取，不能保证重命名完整');
    return present({...data,root:s.root,rev:s.rev,version:s.version},rename);
  }
  function stale(data){
    if(!data||data.root!==project()||data.rev!==changed)throw Error('源码或工作区已变化，请重新查找引用');
  }
  async function preview(name){
    const q=active,id=++request;stale(q);
    if(q.readOnly||q.issues.length)throw Error(q.issues[0]||'当前结果仅可浏览');
    const next=name.trim();
    const plan=q.languageTarget?await SF.languageTools.rename(q,next):await (await index()).ask('collect',q.target,next);
    if(id!==request)return;
    stale(q);
    return present({...q,...plan,next});
  }
  async function apply(){
    const q=active;
    stale(q);
    if(!q.changes.length||q.issues.length||ui.name.value.trim()!==q.next)throw Error('请先核对更名预览');
    if(!q.languageTarget&&(await snapshot()).version!==q.version)throw Error('工程文件已变化，请重新查找');
    stale(q);
    const backups=await SF.appActions.applySourceEdits(q.root,q.changes);
    saved={root:q.root,changes:q.changes.map(({path,expected,content})=>({path,expected:content,content:expected}))};
    clearView();
    if(ui)ui.note.textContent='已修改 '+backups.length+' 个文件。各文件的备份已保存在同目录，可从更多菜单撤销本次应用。';
    wb.status('已重命名 '+q.target.name+' → '+q.next);
    wb.refresh();return backups;
  }
  async function undo(){
    const old=saved;
    if(!old||old.root!==project())throw Error('当前工程没有可撤销的重命名');
    await SF.appActions.applySourceEdits(old.root,old.changes);saved=null;clearView();
    wb.status('已撤销上一次重命名');
    if(ui)ui.note.textContent='已恢复上一次重命名前的内容。';
    wb.refresh();
  }
  async function fallback(state,rename){
    const {value,offset}=state;
    const name=(value.slice(0,offset).match(/[a-zA-Z_]\w*$/)?.[0]||'')+(value.slice(offset).match(/^\w+/)?.[0]||'');
    if(!name)throw Error('请选择要查找的名称');
    if(rename)throw Error('此语言的语义重命名需要先连接语言服务器');
    const rev=changed,root=project();
    const re=state.language==='vhdl'?/\.vhdl?$|\.vho$/i:/^(?:c|cpp)$/.test(state.language)?
      /\.(?:cpp|cc|c|h|cxx|hpp|hh)$/i:state.language==='tcl'?/\.(?:xdc|sdc|tcl|qsf)$/i:
      state.language==='makefile'?/(?:makefile$|\.mk$|\.mak$)/i:new RegExp('\\.'+SF.extname(state.path).replace(/[^\w]/g,'')+'$','i');
    const candidates=(await SF.api.workspaceSnapshot()).files.filter(x=>re.test(x.path));
    const refs=[],pattern=new RegExp('\\b'+name+'\\b',state.language==='vhdl'?'gi':'g');
    const overlays=SF.appActions.searchBuffers();
    for(const {path} of candidates){
      const text=overlays.get(path)??await SF.api.readDoc(path);
      let start=0,line=0;
      for(const m of text.matchAll(pattern)){
        let idx;
        while((idx=text.indexOf('\n',start))>=0&&idx<m.index){start=idx+1;line++;}
        refs.push({path,line,column:m.index-start,text:text.slice(start,idx===-1?undefined:idx),role:'同名文本',
          before:m[0],after:m[0],length:m[0].length,scope:state.label});
      }
      if(rev!==changed||root!==project())throw Error('查找已取消');
    }
    return present({target:{module:state.label,name},refs,root,rev,kind:'文本查找',readOnly:true,changes:[],
      issues:['按相同语言查找文本。连接语言服务器后可查询语义引用。']});
  }
  function clearView(){
    active=null;reset();
    if(!ui)return;
    ui.list.set(0,true);ui.heading.textContent='工程符号';ui.detail.textContent='Shift+F12 · 查找引用';
    ui.note.textContent='将光标放在标识符上，使用 F2 预览重命名。';
    ui.name.value='';ui.name.placeholder='新名称';ui.preview.disabled=ui.apply.disabled=true;
  }
  function mount(node,{signal}){
    const name=field('新名称',''),heading=el('h2','wb-object'),detail=el('div','wb-kicker');
    const info=note(''),list=el('div','lab-hits');
    const run=fn=>handle(fn,e=>{info.textContent=SF.lab.reason(e);info.dataset.error='true';});
    const previewButton=btn('预览',null,run(()=>preview(name.value)));
    const applyButton=btn('应用更改',null,run(async()=>{
      applyButton.disabled=true;
      try{await apply();}finally{applyButton.disabled=!active?.changes?.length;}
    }),'wb-accent');
    name.oninput=()=>{applyButton.disabled=!active?.changes?.length||name.value.trim()!==active.next;};
    name.onkeydown=e=>{if(e.key==='Enter'&&!previewButton.disabled)previewButton.click();};
    const toolbar=row(name,previewButton,applyButton);toolbar.classList.add('lab-pad');
    node.append(detail,heading,toolbar,info,list);
    ui={heading,detail,name,preview:previewButton,apply:applyButton,note:info,list:virtual(list,renderLine,60)};
    if(!active)clearView();
    signal.addEventListener('abort',()=>{ui?.list.dispose();ui=null;active=null;reset();},{once:true});
  }
  const can=()=>local(current())||!!(current()?.remote&&sv.test(current().path)&&SF.remoteWorkspace?.primary());
  wb.define({id:panel,title:'工程符号',group:'nav',glyph:'search',mount,disposeOnClose:true,
    actions:()=>[
      {id:'symbols.lookup',label:'查找引用',hint:'Shift+F12',action:()=>find(),core:1,glyph:'search',disabled:!can(),reason:'请先打开本地源码'},
      {id:'symbols.rename',label:'预览重命名',hint:'F2',action:()=>find(true),core:2,glyph:'editor',disabled:!local(current()),reason:'请先打开本地源码'},
      {id:'symbols.undo',label:'撤销上次跨文件重命名',action:undo,glyph:'undo',disabled:saved?.root!==project(),reason:'当前工程没有可撤销的更改'}
    ]});
  wb.provide('editor',()=>current()?[
    {id:'code.rename',label:'重命名符号…',hint:'F2',action:handle(()=>find(true)),disabled:!local(current())||(!sv.test(current().path)&&!SF.languageTools?.linked(current().language)),reason:'需要本地 HDL 源码或已连接的语言服务'},
    {id:'code.definition',label:'转到定义',hint:'F12',action:handle(()=>find(false,true)),disabled:!can(),reason:'请先打开本地源码'}
  ]:[]);
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||!e.target.closest?.('#code-source')||!can())return;
    if(e.key!=='F12'&&e.key!=='F2')return;
    const def=e.key==='F12'&&!e.shiftKey;
    e.preventDefault();e.stopPropagation();
    const state=current();
    find(e.key==='F2',def).catch(err=>{
      if(def&&!state.remote&&state.path===current()?.path){
        const name=state.value.slice(0,state.offset).match(/[\w$]*$/)[0]+state.value.slice(state.offset).match(/^[\w$]*/)[0];
        const d=SF.slang?.definition(name);
        if(d?.path&&d.line){handle(()=>goto({path:d.path,line:d.line-1,column:(d.col||1)-1,name}))();return;}
      }
      SF.toast(SF.lab.reason(err));
    });
  },true);
  document.getElementById('code-source').addEventListener('input',()=>{++changed;});
  document.addEventListener('sf:workspace-changed',()=>{++request;++changed;saved=null;clearView();});
  document.addEventListener('sf:workspace-location',()=>{++request;++changed;saved=null;clearView();reset()});
  document.addEventListener('sf:source-committed',()=>{++changed;reset();});
  wb.follow('editor',evt=>{
    if(evt.intent==='locate'&&evt.rtl?.path&&Number.isInteger(evt.rtl.line))return goto(evt.rtl);
  });
  SF.codeNavigation={find,preview,apply,undo,goto,position,summary:async()=>(await index()).summary,
    machines:async()=>(await index()).ask('machines'),
    lookup:async target=>(await index()).ask('collect',target),cancel:()=>{++request;clearView();}};
})(window.SF);
