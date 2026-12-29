// Remote folders are virtual roots of the existing file tree. A path is
// resolved using its own session, never the terminal's most recent host.
(function(SF){
  'use strict';
  const document=SF.surfaces?.uiDocument||window.document;
  const $=id=>document.getElementById(id);
  const {el,btn,modal,handle,field,label,note,row,virtual}=SF.lab;
  const api=SF.api;
  const local=()=>tree?.getRoot()||'';
  const app=()=>SF.appActions;
  const safe=fn=>handle(fn);
  const enter=(node,fn)=>node.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();fn()}});
  const link=(text,action,css='')=>btn(text,null,safe(action),'ws-link '+css);
  const err=e=>SF.toast(String(e?.message||e));
  const join=(dir,name)=>dir.replace(/\/+$/,'')+'/'+name;
  const parent=p=>p.slice(0,p.lastIndexOf('/'))||'/';
  const inside=(root,p)=>p===root||p.startsWith(root==='/'?'/':root+'/');
  function normalize(value){
    const input=String(value||'').trim();
    if(!input.startsWith('/')||/[\0\r\n\\]/.test(input))throw Error('请输入 Linux 绝对路径');
    const parts=[];
    for(const part of input.split('/')){
      if(!part||part==='.')continue;
      if(part==='..')parts.pop();else parts.push(part);
    }
    return '/'+parts.join('/');
  }
  const endpoint=c=>JSON.stringify([c.host,c.port||22,c.user,c.fingerprint]);
  const roots=[],entries=new Map(),opening=new Map();
  let tree,topButton,active=null,mixed=false,stayLocal=false,pickerSeq=0,contextSeq=0,applySeq=0,watcher;
  const primary=()=>active;
  const pathOf=(m,p)=>'remote://'+m.id+p;
  const owns=p=>typeof p==='string'&&p.startsWith('remote://');
  function resolve(path){
    const match=/^remote:\/\/([^/]+)(\/.*)$/.exec(path);
    const m=match&&roots.find(r=>(r.id===match[1]||r.sessionId===match[1])&&inside(r.root,match[2]));
    if(!m||/[\0\r\n\\]/.test(match[2])||match[2].split('/').includes('..'))throw Error('远端目录已卸载或路径无效');
    return {m,p:match[2]};
  }
  function connection(m){
    const c=m&&SF.remote.sessionInfo(m.sessionId);
    if(!c?.connected||endpoint(c)!==m.identity)throw Error('远端连接已断开，请从左下角重连');
    return c;
  }
  function recent(){
    const list=SF.lab.read('ssh-folders.v1',[]);
    return Array.isArray(list)?list.filter(item=>typeof item?.path==='string'&&item.path.startsWith('/')):[];
  }
  function remember(m){
    if(SF.sessions?.enabled?.()===false)return;
    const previous=recent().filter(r=>r.identity!==m.identity||r.path!==m.root);
    SF.lab.save('ssh-folders.v1',[{identity:m.identity,path:m.root,label:m.label},...previous].slice(0,12));
  }
  async function listing(c,dir){
    // The authenticated SFTP channel is available in both connection modes.
    // It preserves Linux case and exposes comparable size and mtime units.
    const list=await api.sshListDir(c.sessionId,dir);
    if(!Array.isArray(list))throw Error('未收到远端目录');
    return list.filter(f=>f.name&&f.name!=='.'&&f.name!=='..'&&!/[\\/\0\r\n]/.test(f.name)).map(f=>({
      name:f.name,ext:SF.extname(f.name)||'',is_dir:!!(f.isDir??f.is_dir),size:Number(f.size)||0,
      mtime:Number(f.mtime)||0,absolute:join(dir,f.name)
    }));
  }
  function mapRows(m,rows){
    return rows.map(f=>{
      const path=pathOf(m,f.absolute),item={...f,path,title:m.label+' · '+f.absolute};
      entries.set(path,item);return item;
    });
  }
  async function list(path){
    const {m,p}=resolve(path),c=connection(m),rows=await listing(c,p);
    if(m.sessionId!==c.sessionId)throw Error('会话已切换');
    return mapRows(m,rows);
  }
  function sync(){
    if(!topButton)return;
    const connected=active&&SF.remote.sessionInfo(active.sessionId)?.connected;
    topButton.classList.toggle('offline',!!active&&!connected);
    topButton.querySelector('span').textContent=active?(connected?'SSH · ':'离线 · ')+(active.name||active.host):'本地';
    topButton.title=active?active.label+' · '+active.root+'　切换工作区':'连接到主机或打开远端目录';
  }
  function invalidate(){
    contextSeq++;
    SF.workspaceIndex?.cancel();
    SF.workspaceSearch?.close?.();
    SF.git?.onWorkspaceChanged?.();
    SF.hdlFiles?.reset();
    SF.hdlDesign?.invalidate?.();
    document.dispatchEvent(new CustomEvent('sf:workspace-location',{detail:{remote:!!active}}));
    sync();
  }
  async function apply(rows=null,show=true){
    const turn=++applySeq;
    const remote=active||roots[0];
    entries.clear();
    const group=mixed||roots.length>1;
    let first=rows;
    const nodes=roots.map(m=>({path:pathOf(m,m.root),name:(SF.basename(m.root)||'/')+'  ·  '+m.label,title:m.label+' · '+m.root,is_dir:true,mount:true,ext:'SSH'}));
    if(mixed&&local())nodes.push({path:local(),name:SF.basename(local())+'  ·  本地',title:local(),is_dir:true,mount:true,ext:'LOCAL'});
    const project=!roots.length?null:{
      name:group?'工作区':SF.basename(remote.root)||'/',
      path:group?nodes.length+' 个目录':remote.root,title:group?nodes.map(n=>n.title).join('\n'):remote.label+' · '+remote.root,
      owns,list,roots:group?nodes.filter(n=>n.mount).map(n=>n.path):[],
      entries:async()=>{
        if(group)return nodes;
        if(first){const data=first;first=null;return mapRows(remote,data)}
        return list(pathOf(remote,remote.root));
      },
      base:path=>owns(path)?pathOf(resolve(path).m,resolve(path).m.root):local(),
      open:safe(open)
    };
    invalidate();
    await tree.project(project);
    if(turn!==applySeq)return;
    if(show){SF.dock.revealPanel('files');if(SF.dock.contentMode())SF.deskNav.select('files')}
    if(active)await bindFlow(active,turn);
    else if(SF.hdlWorkflow?.state().remote&&!SF.hdlWorkflow.state().busy)await SF.hdlWorkflow.local?.();
    scheduleWatch();
  }
  async function bindFlow(m,turn){
    const flow=SF.hdlWorkflow;
    if(!flow||flow.state().busy||active!==m)return;
    const found=[...entries.values()].filter(f=>owns(f.path)&&f.path===pathOf(m,join(m.root,f.name))&&!f.is_dir);
    const rule=['GNUmakefile','makefile','Makefile'].map(n=>found.find(f=>f.name===n)).find(Boolean);
    if(rule&&turn===applySeq&&active===m&&!flow.state().busy){
      const s=flow.state();
      if(s.remote?.sessionId!==m.sessionId||s.directory!==m.root||s.file!==rule.name)
        await flow.loadRemote(connection(m),rule.absolute);
    }
  }
  async function mount(c,path,options={}){
    if(!tree||!c?.connected)throw Error('请先连接主机');
    if(!c.fingerprint)throw Error('缺少已验证的主机身份');
    const seq=++pickerSeq,dir=normalize(path);
    if(options.add&&roots.some(r=>r.sessionId===c.sessionId&&r.root!==dir&&(inside(r.root,dir)||inside(dir,r.root))))throw Error('该目录与已挂载目录重叠，请选择同一主机上的其他目录');
    if(options.window)return api.invoke('open_workspace_window',{intent:{profile:c.profile,directory:dir}});
    const rows=await listing(c,dir);
    if(seq!==pickerSeq||!SF.remote.sessionInfo(c.sessionId).connected)return false;
    const old=roots.find(r=>r.identity===endpoint(c)&&r.root===dir);
    const next={...c,id:old?.id||c.sessionId,identity:endpoint(c),root:dir,cursor:dir};
    if(!options.add){roots.length=0;mixed=false}
    else if(!roots.length)mixed=true;
    const index=roots.indexOf(old);
    if(index>=0)roots.splice(index,1,next);else roots.push(next);
    active=next;stayLocal=false;remember(next);
    try{await apply(rows,options.show!==false)}catch(e){err(e)}
    return true;
  }
  async function localOnly(){
    ++pickerSeq;roots.length=0;active=null;mixed=false;stayLocal=true;
    await apply();
  }
  async function localFolder(){
    const dir=await api.pickFolder();if(!dir)return;
    if(await app().switchWorkspace(dir))await localOnly();
  }
  function connected(c,oldId,options={}){
    const key=endpoint(c);
    SF.remoteRuns?.connected(c);
    if(!tree||!c.connected||!c.cwd?.startsWith('/'))return;
    const previously=roots.filter(m=>m.identity===key&&(!oldId||m.sessionId===oldId));
    if(previously.length){
      for(const m of previously){Object.assign(m,c);m.identity=key;}
      return apply(null,false).catch(err);
    }else if(!options.automatic&&options.foreground){
      const dir=c.cwd===c.home?recent().find(it=>it.identity===key)?.path||c.cwd:c.cwd;
      return mount(c,dir,{show:!c.profile?.openShell}).catch(async e=>{
        if(dir!==c.cwd){SF.toast('最近目录不可用，返回登录目录');return mount(c,c.cwd,{show:!c.profile?.openShell}).catch(err)}
        err(e);
      });
    }
  }
  function offline(id){
    if(roots.some(m=>m.sessionId===id)){sync()}
  }
  function disconnected(id){offline(id)}
  function terminalCwd(id){const m=active?.sessionId===id?active:roots.find(r=>r.sessionId===id);return m?.cursor||m?.root}
  function baseInput(m,path){
    const conn=connection(m);
    return {sessionId:conn.sessionId,remotePath:path,mode:conn.mode,label:m.label+':'+path};
  }
  function tabPath(path){
    if(!owns(path))return path;
    try{const {m,p}=resolve(path);return app().liveRemoteTab(m.sessionId,p)?.path||path}catch{return path}
  }
  function reveal(remote){
    const m=roots.find(m=>m.sessionId===remote.sessionId&&inside(m.root,remote.path));
    if(!m)return;
    changeActive(m);m.cursor=parent(remote.path);
    tree.reveal(pathOf(m,remote.path)).catch(err);
  }
  async function binary(m,p,item){
    const c=connection(m),chunks=[],part=1024*1024;
    if(!item)throw Error('请先刷新文件树');
    const task=SF.jobs?.start({title:'读取 '+item.name,panel:'files',total:item.size,unit:'B'});
    try{
      for(let i=0;i<item.size;i+=part){
        if(task?.signal?.aborted||connection(m).sessionId!==c.sessionId)throw Error('已取消读取');
        const buf=await api.invoke('ssh_workspace_range',{sessionId:c.sessionId,path:p,offset:i,length:Math.min(item.size-i,part),size:item.size,mtime:item.mtime});
        chunks.push(buf);task?.update({processed:i+buf.byteLength});
      }
      task?.done();
      return new Blob(chunks,{type:/\.pdf$/i.test(p)?'application/pdf':'image/'+(item.ext==='jpg'?'jpeg':item.ext)});
    }catch(e){task?.fail(e);throw e}
  }
  async function text(m,p){
    const sessionId=connection(m).sessionId;
    const doc=await api.sshReadFile(sessionId,p);
    if(sessionId!==m.sessionId)throw Error('会话已变化');
    const bom=doc.content.startsWith('\uFEFF'),eol=doc.content.match(/\r\n?|\n/)?.[0]||'\n';
    return {...doc,content:doc.content.slice(bom?1:0).replace(/\r\n?/g,'\n'),bom,eol};
  }
  async function read(path,options){
    const {m,p}=resolve(path),item=entries.get(path);
    m.cursor=parent(p);
    changeActive(m);
    const existing=app().liveRemoteTab(m.sessionId,p);
    if(existing&&(existing.dirty||existing.pendingSave||existing.blobUrl||existing.kind==='html'||app().activeDocument()===existing.path)){await app().activateDocument(existing.path);return true}
    const c=connection(m);
    if(/\.fsdb$/i.test(p)){SF.traceAdapter.convert(p,c);return true}
    if(/\.(vcd|fst)$/i.test(p)){
      if(c.mode!=='agent')throw Error('远端 VCD / FST 需要工作区服务，纯 SFTP 可右键下载');
      await SF.traceRemote.open(c,p);return true;
    }
    const info=baseInput(m,p);
    if(/\.(pdf|png|jpe?g|gif|webp|bmp)$/i.test(p)){
      const entry=item||(await listing(c,parent(p))).find(f=>f.absolute===p);
      info.blob=await binary(m,p,entry);
    }else if(!/\.html?$/i.test(p))Object.assign(info,await text(m,p));
    if(!roots.includes(m)||!connection(m).connected)return false;
    info.preview=!!options?.preview;return app().openRemoteDoc(info);
  }
  function open(path,options){
    if(opening.has(path))return opening.get(path);
    const task=read(path,options).finally(()=>opening.delete(path));
    opening.set(path,task);return task;
  }
  function changeActive(next){
    if(active===next||(!next&&!mixed))return;
    active=next;stayLocal=!next;invalidate();
    if(next)bindFlow(next,applySeq).catch(err);
    else if(SF.hdlWorkflow.state().remote&&!SF.hdlWorkflow.state().busy)SF.hdlWorkflow.local().catch(err);
  }
  function chosen(path,folder=false){
    if(!roots.length)return;
    if(!owns(path)){if(mixed)changeActive(null);return}
    const {m,p}=resolve(path);changeActive(m);m.cursor=folder?p:parent(p);
  }
  function cwd(){return active?.cursor||active?.root}
  function checkName(raw){
    const value=raw.trim();
    if(!value||value==='.'||value==='..'||/[\\/\x00-\x1f]/.test(value))throw Error('请输入不含路径分隔符的名称');
    return value;
  }
  async function mutate(m,operation,path,dest=null){
    const c=connection(m);
    if(!inside(m.root,path)||path===m.root||dest&&!inside(m.root,dest))throw Error('目标超出工作区');
    if(['rename','remove'].includes(operation)&&app().remoteBusy(c.sessionId,path))throw Error('请先关闭相关文件标签，保护未保存的修改');
    await api.invoke('ssh_workspace_edit',{sessionId:c.sessionId,root:m.root,path,operation,dest});
    if(!roots.includes(m))return;
    await tree.refresh();
    if(operation!=='remove')await tree.reveal(pathOf(m,dest||path));
    if(operation==='new')await open(pathOf(m,path));
  }
  function create(dir=cwd(),m=active,folder=false,rename=''){
    if(!m)throw Error('请先打开远端目录');
    const value=field('名称',rename?SF.basename(rename):'',null,{placeholder:folder?'rtl':'module.sv'});
    const dialog=modal(rename?'重命名':folder?'新建文件夹':'新建文件',{text:m.label+' · '+dir,apply:rename?'重命名':'创建',
      submit:()=>{const next=join(dir,checkName(value.value));return mutate(m,rename?'rename':folder?'mkdir':'new',rename||next,rename?next:null)}});
    dialog.body.append(label(value));enter(value,()=>dialog.confirm.click());dialog.show(value);value.select();
  }
  function remove(m,p,dir){
    const d=modal(dir?'删除空目录':'删除远端文件',{text:m.label+' · '+p+'。删除后无法从本地回收站恢复。',apply:'确认删除',submit:()=>mutate(m,'remove',p)});
    d.show();
  }
  async function download(m,p){
    const c=connection(m),dir=await api.pickFolder();if(!dir)return;
    const transfer=api.sshDownload(c.sessionId,p,dir);
    SF.jobs?.track?.(transfer,{title:'下载文件',file:SF.basename(p),panel:'files',independent:true});
    const file=await transfer;
    SF.toast('已下载到 '+file);
  }
  async function upload(m,dir,paths){
    const c=connection(m);
    if(!paths)paths=await api.invoke('plugin:dialog|open',{options:{directory:false,multiple:true,title:'上传文件到 '+dir}});
    if(!paths)return;
    const target=new Set((await listing(c,dir)).map(x=>x.name));
    for(const source of [].concat(paths)){
      const name=checkName(SF.basename(source));
      if(target.has(name))throw Error('同名文件已存在，未覆盖 '+name);
      const transfer=api.sshUpload(c.sessionId,source,join(dir,name));
      SF.jobs?.track?.(transfer,{title:'上传文件',file:name,panel:'files',independent:true});
      await transfer;target.add(name);
    }
    await tree.refresh();
  }

  async function drop(files,target){
    const node=target.closest?.('.tree-row'),uri=node?.dataset.path;
    if(uri&&!owns(uri))return SF.toast('请将文件拖入远端目录，或先切回本地');
    const {m,p}=uri?resolve(uri):{m:active,p:cwd()};
    const dir=node&&node.dataset.dir!=='1'?parent(p):p;
    const c=connection(m);
    if(!confirm('上传 '+files.length+' 个文件到 '+m.label+' · '+dir+'？'))return;
    const taken=new Set((await listing(c,dir)).map(f=>f.name));
    try{
      for(const f of files){
        const name=checkName(f.name);
        if(taken.has(name))throw Error('文件已存在，未覆盖 '+name);
        const bytes=new Uint8Array(await f.arrayBuffer());
        let payload='';for(let i=0;i<bytes.length;i+=24576)payload+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
        const transfer=api.sshUploadBytes(c.sessionId,name,payload,join(dir,name));
        SF.jobs?.track?.(transfer,{title:'上传文件',file:name,panel:'files',independent:true});
        await transfer;taken.add(name);
      }
    }finally{await tree.refresh()}
  }
  async function quick(){
    const m=active;if(!m)return [];
    const files=await query(m,'files');
    if(m!==active)return [];
    return files.map(rel=>({name:SF.basename(rel),detail:rel,kind:'SSH',meta:m.name||m.label,open:safe(()=>open(pathOf(m,join(m.root,rel))))}));
  }
  function context(target,action,group){
    const row=target.closest?.('#file-tree .tree-row');
    const uri=row?.dataset.path;
    if(uri&&!owns(uri))return null;
    if(!uri&&!active)return null;
    const {m,p}=uri?resolve(uri):{m:active,p:cwd()};
    const folder=!uri||row.dataset.dir==='1',dir=folder?p:parent(p);
    m.cursor=dir;
    const item=(id,title,run,glyph,extra={})=>action(title,safe(run),{id:'ssh-tree.'+id,glyph,...extra});
    const results=[];
    if(!folder)results.push(item('open','打开',()=>open(uri),'open'));
    if(!folder&&SF.hdlWorkflow.isMakefile(p)){
      results.push(item('flow','载入 Makefile 作为流程',async()=>{
        await SF.hdlWorkflow.loadRemote(connection(m),p);
        if(!SF.dock.verificationMode())SF.dock.selectDesk('hdl');
      },'run'));
    }
    if(folder)results.push(item('new','新建文件…',()=>create(dir,m),'code'),item('mkdir','新建文件夹…',()=>create(dir,m,true),'files'));
    results.push(item('terminal','在此处打开终端',()=>SF.terminal.openRemote(connection(m).sessionId,{cwd:dir}),'terminal'));
    if(folder)results.push(item('root','在当前窗口打开',()=>mount(connection(m),dir),'files'),
      item('window','在新窗口打开',()=>mount(connection(m),dir,{window:true}),'open'),
      item('scan','分析此目录的 HDL 层级',async()=>{await mount(connection(m),dir);SF.dock.selectDesk('hdl');await SF.hdlWorkflow.scan()},'hdl'));
    if(folder)results.push(item('upload','上传文件…',()=>upload(m,dir),'forward'));
    else results.push(item('download','下载到本地…',()=>download(m,p),'save'));
    results.push(item('copy','复制远端路径',()=>navigator.clipboard.writeText(p),'copy'));
    if(uri&&p!==m.root)results.push(item('rename','重命名…',()=>create(parent(p),m,folder,p),'edit'),
      item('remove',folder?'删除空目录…':'删除…',()=>remove(m,p,folder),'close',{danger:true}));
    results.push(item('refresh','刷新文件树',()=>tree.refresh(),'refresh'));
    return [group(m.label,results)];
  }
  function browse(c=active&&connection(active)||SF.remote.sessionInfo(),start=null,options={}){
    if(!c?.connected)return hub();
    let dir=start||(active?.sessionId===c.sessionId?active.root:c.cwd||c.home);
    const path=field('远端路径',dir,null,{spellcheck:false});
    const mode=field('打开方式',options.add?'add':'here',[['here','当前窗口'],['window','新窗口'],['add','添加到工作区']]);
    const hint=note(''),list=el('div','rw-picker'),toolbar=el('div','rw-picker-path');
    const dialog=modal('打开远端目录 · '+c.label,{wide:true,apply:'打开目录',submit:async()=>{
      const directory=normalize(path.value);
      return mount(c,directory,{window:mode.value==='window',add:mode.value==='add'});
    }});
    let rows=[],ticket=0;
    const grid=virtual(list,i=>{
      const file=rows[i],b=link(file.name,async()=>{
        if(file.is_dir)return visit(file.absolute);
        if(!roots.some(r=>r.sessionId===c.sessionId&&inside(r.root,file.absolute))){
          if(!await mount(c,dir))return;
        }
        const r=roots.find(r=>r.sessionId===c.sessionId&&inside(r.root,file.absolute));
        if(r){dialog.close();await open(pathOf(r,file.absolute))}
      },'rw-pick-item');
      b.prepend(SF.glyph.icon(file.is_dir?'files':'code'));b.title=file.absolute;
      if(file.is_dir)b.append(SF.glyph.icon('forward'));
      return b;
    },31);
    const visit=async next=>{
      const seq=++ticket;
      hint.textContent='正在读取目录…';
      try{
        const clean=normalize(next),items=await listing(c,clean);
        if(seq!==ticket||!dialog.dialog.open)return;
        dir=path.value=clean;rows=items;grid.set(rows.length,true);hint.textContent=rows.length+' 项　·　点击文件可直接打开';
      }catch(e){if(seq===ticket)hint.textContent=String(e?.message||e)}
    };
    toolbar.append(btn('上一级','parent',()=>visit(parent(dir))),path,btn('转到目录','forward',()=>visit(path.value)));
    dialog.body.append(toolbar,list,hint,label(mode),link('打开本地文件夹…',async()=>{dialog.close();await localFolder()}));
    dialog.dialog.addEventListener('close',()=>{ticket++;grid.dispose()},{once:true});
    enter(path,()=>visit(path.value));
    dialog.show(path);visit(dir);
  }
  async function hub(){
    const d=modal('工作区位置',{wide:true}),list=el('div','rw-locations');
    const add=(text,detail,run,tag='')=>{
      const b=link(text,async()=>{d.close();await run()},'rw-location');
      b.append(el('small','',detail));
      if(tag)b.append(el('strong','',tag));list.append(b);
    };
    const sessions=SF.remote.listSessions().filter(c=>c.connected);
    if(active){
      add('切回本地文件',local(),localOnly);
      add('在新窗口打开当前目录',active.root,()=>mount(connection(active),active.root,{window:true}));
      add('在此打开终端',active.cursor||active.root,()=>SF.terminal.openRemote(connection(active).sessionId,{cwd:active.cursor||active.root}));
      add(mixed?'隐藏本地目录':'加入本地目录',local(),async()=>{mixed=!mixed;await apply()});
    }
    if(roots.length&&!active)add('只显示本地目录',local(),localOnly);
    for(const c of sessions){
      add(c.label,c.cwd,()=>browse(c),c.mode==='agent'?'SSH':'SFTP');
      const last=recent().filter(r=>r.identity===endpoint(c));
      for(const r of last.slice(0,4))add(SF.basename(r.path)||'/',r.path,()=>mount(c,r.path),'最近');
      add('添加远端目录…',c.label,()=>browse(c,null,{add:true}),'＋');
    }
    if(roots.length>1)for(const m of roots)add('从侧栏移除 '+(SF.basename(m.root)||'/'),m.label,async()=>{
      roots.splice(roots.indexOf(m),1);if(active===m)active=roots[0];await apply();
    });
    add('连接新主机…','SSH / SFTP',()=>SF.remote.addProfile(),'＋');
    add('管理远端连接','主机、端口、X11、断开与重新连接',()=>SF.remote.showSessions());
    add('打开本地文件夹…',local(),localFolder);
    d.body.append(list);d.show();
    const hosts=await api.sshProfileList();
    if(!d.dialog.open)return;
    for(const p of hosts||[]){
      if(sessions.some(c=>p.id&&c.profile?.id===p.id))continue;
      add(p.name||p.host,p.user+'@'+p.host,()=>SF.remote.connectProfile(p),'连接');
    }
  }
  function scheduleWatch(){
    clearTimeout(watcher);
    if(!roots.length)return;
    watcher=setTimeout(async()=>{
      const seq=applySeq;
      try{
        if(!document.hidden&&active&&$('file-tree')?.getClientRects().length){
          const m=active,c=connection(m),dirs=Array.from(new Set([m.root,m.cursor])).filter(Boolean);
          for(const dir of dirs){
            const rows=await listing(c,dir);
            if(applySeq!==seq||m!==active)break;
            const old=[...entries.values()].filter(e=>parent(e.absolute)===dir&&e.path.startsWith('remote://'+m.id+'/'));
            if((old.length||dir===m.root)&&(old.length!==rows.length||rows.some(f=>{
              const prev=entries.get(pathOf(m,f.absolute));
              return !prev||prev.mtime!==f.mtime||prev.size!==f.size||prev.is_dir!==f.is_dir;
            }))){
              entries.clear();await tree.refresh();break;
            }
          }
        }
      }catch{/* The session owns disconnect/retry reporting. Keep the tree visible. */}
      finally{if(seq===applySeq)scheduleWatch()}
    },6500);
  }
  async function query(m,operation,args={}){
    const c=connection(m),directory=m.root;
    const answer=await api.invoke('ssh_workspace_query',{sessionId:c.sessionId,directory,operation,args});
    if(c.sessionId!==m.sessionId||!roots.includes(m))throw Error('远端目录已切换');
    return answer;
  }
  async function scan(){
    const m=active;
    if(!m)throw Error('未选择远端目录');
    let files;
    try{files=await query(m,'hdl')}
    catch(e){
      // SFTP-only installations may not provide a Python interpreter.
      if(!String(e).includes('Python 3'))throw e;
      const pending=[m.root];files=[];
      while(pending.length){
        const list=await listing(connection(m),pending.pop());
        if(active!==m)throw Error('目录已切换');
        for(const f of list){
          if(f.is_dir&&!['.git','.digwriter','node_modules'].includes(f.name))pending.push(f.absolute);
          else if(!f.is_dir&&/\.s?vh?$/i.test(f.name))files.push(f.absolute.slice(m.root.replace(/\/$/,'').length+1));
        }
      }
    }
    return files.map(rel=>({path:pathOf(m,join(m.root,rel)),rel,name:SF.basename(rel)}));
  }
  async function sources(rows){
    let next=0;
    await Promise.all(Array.from({length:Math.min(6,rows.length)},async()=>{
      while(next<rows.length){
        const row=rows[next++],{m,p}=resolve(row.path);
        const overlay=app().remoteOverlay(m.sessionId,p);
        row.text=overlay??(await text(m,p)).content;
      }
    }));
  }
  async function search(queryText,options){
    const seq=contextSeq;
    const items=await Promise.all(roots.map(async m=>{
      const answer=await query(m,'search',{query:queryText,mode:options.mode,limit:options.limit,offset:options.offset,filter:options.filter});
      return {...answer,files:answer.files.map(file=>({...file,name:(roots.length>1||mixed?m.label+' · ':'')+file.path,
        path:pathOf(m,join(m.root,file.path)),total:file.matches.length}))};
    }));
    if(contextSeq!==seq)throw Error('目录已切换');
    return {root:roots.length===1?pathOf(roots[0],roots[0].root):'',files:items.flatMap(r=>r.files),
      total:items.reduce((n,r)=>n+r.total,0),truncated:items.some(r=>r.truncated),
      filesScanned:items.reduce((n,r)=>n+r.filesScanned,0),skippedFiles:items.reduce((n,r)=>n+r.skippedFiles,0)};
  }
  async function git(operation,args={}){
    const m=active;
    if(!m)throw Error('活动工作区已变更');
    const target=SF.git?.target?.();
    if(operation!=='git_repo_info'&&(!target||target.remoteId!==m.id))throw Error('请先刷新当前远端 Git 状态');
    return query(m,operation,{...target,...args}).then(result=>{
      if(m!==active)throw Error('活动工作区已切换');
      return operation==='git_repo_info'?{...result,remoteId:m.id}:result;
    });
  }
  function bind(workspace){
    tree=workspace;
    topButton=btn('连接远程工作区','remote',safe(hub),'rw-host');
    topButton.id='rw-host';
    topButton.append(el('span','','本地'));
    $('studio-foot')?.prepend(topButton);
    $('ws-host').onclick=safe(hub);
    const surface=$('file-tree');
    let drag=null;
    surface.addEventListener('dragstart',e=>{
      const path=e.target.closest('.tree-row')?.dataset.path;
      if(!owns(path))return;
      drag=resolve(path);e.dataTransfer.effectAllowed='move';
      e.dataTransfer.setData('application/x-digwriter-remote-item','move');
    });
    surface.addEventListener('dragend',()=>{drag=null});
    surface.addEventListener('dragover',e=>{
      if(!drag)return;
      const target=e.target.closest('.tree-row[data-dir="1"]');
      if(target&&owns(target.dataset.path)){e.preventDefault();e.dataTransfer.dropEffect='move'}
    });
    surface.addEventListener('drop',safe(async e=>{
      const target=e.target.closest('.tree-row[data-dir="1"]');
      if(!drag||!target)return;
      e.preventDefault();e.stopPropagation();
      const from=drag;drag=null;
      if(!owns(target.dataset.path))throw Error('跨主机请使用下载和上传');
      const {m,p}=resolve(target.dataset.path);
      if(m!==from.m||inside(from.p,p))throw Error('请在同一挂载目录内移动，不能移入自身');
      const dest=join(p,SF.basename(from.p));
      if(dest===from.p||!confirm('移动 '+from.p+' 到 '+dest+'？'))return;
      await mutate(m,'rename',from.p,dest);
    }));
    $('remote-workspace-open').onclick=safe(()=>{const c=SF.remote.sessionInfo();return mount(c,c.cwd)});
    document.addEventListener('keydown',e=>{
      if(!active||e.defaultPrevented||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=='o'||document.querySelector('dialog[open]'))return;
      e.preventDefault();e.stopPropagation();safe(()=>browse())();
    },true);
    document.addEventListener('sf:remote-session',sync);
    document.addEventListener('sf:workspace-changed',()=>{
      roots.length=0;active=null;mixed=false;contextSeq++;applySeq++;clearTimeout(watcher);sync();
    });
    if(api.available)api.invoke('workspace_intent').then(async intent=>{
      if(!intent?.profile)return;
      await SF.workspaceReady;
      await SF.remote.connectProfile(intent.profile,null,intent.directory);
    }).catch(()=>{});
  }
  function fromTerminal(sessionId,path){
    const m=roots.find(r=>r.sessionId===sessionId&&inside(r.root,path));
    if(!m||path.includes('/../'))return;
    tree.reveal(pathOf(m,path)).catch(err);
  }
  SF.remoteWorkspace={fromTerminal,bind,chosen,connected,disconnected,offline,owns,primary,resolve,open,tabPath,reveal,browse,hub,localOnly,localFolder,create,mount,
    context,quick,drop:safe(drop),terminalCwd,explicitLocal:()=>stayLocal,query,scan,sources,search,git,mixed:()=>mixed,roots:()=>roots.map(m=>({...m})),endpoint};
})(window.SF);
