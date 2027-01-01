/* The catalog contains descriptors only. Source/bundle rollback lives in
   IndexedDB. Plugin workers never receive arbitrary native invoke access. */
(function(SF){
  'use strict';
  const {el,btn}=SF.workbench, versionKey='digwriter.panel-catalog.1';
  const records=new Map(),services=new Map(),pending=new Set(),watchers=new Map();
  let db,manager,message;
  const handle=id=>'ext-'+id;
  const checked=m=>SF.panelPackage.manifest({format:'digwriter.panel/1',manifest:m});
  const alive=p=>records.get(p.meta.id)===p&&p.enabled;
  function database(){
    if(!window.indexedDB)throw Error('当前运行环境不能持久化插件');
    return db??=new Promise((resolve,reject)=>{
      const request=indexedDB.open('digwriter-panel-sdk',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('packages');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>resolve(request.result);
    });
  }
  async function record(id,next){
    const storage=await database();
    return new Promise((resolve,reject)=>{
      const tx=storage.transaction('packages',next===undefined?'readonly':'readwrite'),store=tx.objectStore('packages');
      const req=next===undefined?store.get(id):next===null?store.delete(id):store.put(next,id);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=tx.onerror=()=>reject(tx.error||Error('插件包保存失败'));
    });
  }
  async function persist(id,info,data,before){
    const index=Array.from(records.values(),p=>p.meta).filter(m=>m.id!==id);
    if(info)index.push(info);
    await record(id,data);
    try{localStorage.setItem(versionKey,JSON.stringify(index));}
    catch(err){await record(id,before??null);throw err;}
  }
  function report(text,error=false){
    if(message){message.textContent=text;message.dataset.error=String(error);}
    if(error || !manager?.isConnected)SF.toast?.(text);
  }
  function permission(p,key){
    if(!alive(p)||!p.meta.permissions.includes(key))throw Error('未授权 · '+key);
  }
  function dispatch(p,runtime,data){
    const staging=p.candidate?.runtime===runtime?p.candidate:null;
    if(!staging && (!alive(p)||runtime!==p.live))throw Error('插件已停用');
    const check=key=>{
      if(!staging)return permission(p,key);
      if(!staging.meta.permissions.includes(key))throw Error('未授权 · '+key);
    };
    if(staging&&data.type==='fatal')return;
    if(data.type==='fatal'){
      p.live=null;
      if(p.node)p.node.replaceChildren(el('p','wb-placeholder',data.message),btn('重试',null,()=>start(p).catch(e=>report(e.message,true))));
      report(p.meta.title+' · '+data.message,true);
      return;
    }
    if(data.type==='status'){if(staging)return;SF.workbench.status(p.meta.title+' · '+String(data.text).slice(0,160));return;}
    if(data.service==='storage'){
      check('storage');
      const key=data.params?.key;
      if(typeof key!=='string'||!/^[a-z0-9._-]{1,80}$/i.test(key))throw Error('无效的存储键');
      const name='digwriter.panel-state.'+p.meta.id+':'+key;
      if(data.method==='get')return JSON.parse(staging?.writes.get(name)??localStorage.getItem(name)??'null');
      if(data.method==='set'){
        const text=JSON.stringify(data.params.value);
        if(!text||text.length>65536)throw Error('插件偏好只能保存小型 JSON 设置');
        if(staging)staging.writes.set(name,text);
        else localStorage.setItem(name,text);
        return true;
      }
      throw Error('未知的偏好操作');
    }
    check('service:'+data.service);
    if(staging)throw Error('插件激活完成后才能调用服务');
    const service=services.get(data.service);
    if(!service || !Object.hasOwn(service,data.method)||typeof service[data.method]!=='function')throw Error('当前设备不提供这个操作');
    return service[data.method](data.params,{plugin:p.meta.id,signal:p.abort.signal});
  }
  function attach(p){
    if(!p.node||!p.live)return;
    if(p.node.ownerDocument!==document){p.live.showIn(p.node);return;}
    const frame=p.live.frame;
    if(p.node.contains(frame))return;
    if(!p.node.moveBefore)throw Error('请更新 WebView2 以便保持插件面板状态');
    p.node.moveBefore(frame,null);
    for(const child of [...p.node.children])if(child!==frame)child.remove();
  }
  async function instantiate(p,spec){
    let runtime;
    runtime=await SF.panelRuntime.create(spec,data=>dispatch(p,runtime,data));
    return runtime;
  }
  async function start(p) {
    if(!alive(p))throw Error('插件已停用');
    if(p.live){attach(p);return p.live;}
    if(!p.loading) {
      const signal=p.abort.signal;
      p.loading=(async()=>{
        const stored=await record(p.meta.id);
        if(!stored)throw Error('插件包不可用，请重新安装');
        const spec=SF.panelPackage.parse(stored.active);
        if(JSON.stringify(spec.manifest)!==JSON.stringify(p.meta))throw Error('插件包与清单不一致，请重新检查权限');
        const runtime=await instantiate(p,spec);
        if(!alive(p)||signal.aborted){runtime.dispose();throw Error('加载已取消');}
        p.live=runtime;attach(p);
        await runtime.activate();return runtime;
      })().finally(()=>{if(!signal.aborted)p.loading=null;});
    }
    return p.loading;
  }
  function stop(p){
    p.abort.abort();p.live?.dispose();p.live=null;p.loading=null;
    p.abort=new AbortController();
  }
  async function run(p,id) {
    if(!alive(p))throw Error('插件已停用');
    SF.workbench.open(handle(p.meta.id));
    const runtime=await start(p);
    return runtime.call('command',id);
  }
  function addView(p){
    if(p.unregister||!p.enabled)return;
    const id=handle(p.meta.id);
    p.unregister=SF.workbench.define({id,title:p.meta.title,glyph:'remote',preserveFrame:true,disposeOnClose:true,
      mount(node,{signal}){
        p.node=node;node.append(el('p','wb-placeholder','正在载入 '+p.meta.title+'…'));
        signal.addEventListener('abort',()=>{p.node=null;stop(p);},{once:true});
        return start(p);
      },
      actions:()=>p.meta.commands.map((cmd,i)=>({id:'plugin.'+p.meta.id+'.'+cmd.id,label:cmd.title,
        core:i<5?i+1:0,glyph:'run',action:()=>run(p,cmd.id)}))
    });
    p.off=SF.workbench.follow(id,event=>{
      if(p.live && alive(p) && p.meta.permissions.includes('selection')){
        const {kind,title,status,time,source,intent}=event;
        p.live.call('selection','',{kind,title,status,time,source,intent}).catch(()=>{});
      }
    });
  }
  function disable(p){
    p.off?.();p.off=null;
    p.unregister?.();p.unregister=null;p.node=null;
    stop(p);
  }
  function announce(p){
    const m=p.meta;
    const result=SF.plugins.register({id:m.id,title:m.title,version:m.version,desc:m.description,
      contributes:{commands:m.commands.map(c=>({...c,run:()=>run(p,c.id).catch(e=>report(e.message,true))})),
        panels:[{id:handle(m.id),title:m.title}],decoders:m.decoders}});
    if(!result)throw Error('插件标识与其他扩展冲突 · '+m.id);
    p.enabled=result.enabled;
    if(p.enabled)addView(p);else disable(p);
  }
  function plugin(meta){return {meta,abort:new AbortController(),enabled:true};}
  function grantsChanged(meta,approved){
    return meta.permissions.some(p=>!approved.includes(p));
  }
  async function install(source, approved=[], options={}) {
    const spec=SF.panelPackage.parse(source),meta=spec.manifest,id=meta.id;
    const old=records.get(id);
    if(!old&&SF.plugins.list().some(p=>p.id===id))throw Error('已存在同名扩展');
    if(pending.has(id))throw Error('插件正在更新');
    if(grantsChanged(meta,approved))throw Error('需要确认插件请求的权限');
    if(options.development && (!old||grantsChanged(meta,old.meta.permissions)))throw Error('权限有变化，已暂停自动更新');
    pending.add(id);
    const p=old||plugin(meta);
    let candidate;
    try{
      const before=await record(id);
      // Instantiate first. A syntax error or missing handler cannot evict the
      // working panel, unregister its commands, or overwrite its package.
      candidate=await instantiate(p,spec);
      // Activation is part of staging. Keep the old version fully usable
      // until the new worker and its state transaction have both succeeded.
      const writes=new Map(),saved=new Map();
      p.candidate={runtime:candidate,meta,writes};
      if(p.enabled)await candidate.activate();
      try{
        for(const [key,value] of writes){
          saved.set(key,localStorage.getItem(key));localStorage.setItem(key,value);
        }
        await persist(id,meta,{active:spec,previous:before?.active||null},before);
      }catch(err){
        for(const [key,value] of saved){
          if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);
        }
        throw err;
      }
      p.candidate=null;
      if(old){
        SF.plugins.unregister(id);stop(p);p.meta=meta;
        SF.workbench.retitle(handle(id),meta.title);
      }
      records.set(id,p);
      p.live=candidate;
      announce(p);
      if(p.enabled)attach(p);
      if(!options.development)unwatch(id);
      repaint();return meta;
    }catch(err){if(candidate && candidate!==p.live)candidate.dispose();throw err;}
    finally{p.candidate=null;pending.delete(id);}
  }
  async function remove(id,internal=false) {
    const p=records.get(id);
    if(!p)return;
    if(!internal&&pending.has(id))throw Error('插件正在更新');
    unwatch(id);
    await persist(id,null,null,await record(id));
    disable(p);records.delete(id);SF.plugins.unregister(id);repaint();
  }
  function service(name,methods){
    if(!/^[a-z][a-z0-9.-]{0,49}$/.test(name) || services.has(name))throw Error('重复或无效服务');
    services.set(name,methods);
    return ()=>services.delete(name);
  }
  function decoders(){
    const list=[];
    for(const p of records.values())if(p.enabled&&p.meta.permissions.includes('protocol.decode')){
      for(const d of p.meta.decoders)list.push({...d,id:'plugin.'+p.meta.id+'.'+d.id,source:p.meta.title,
        async decode(input){
          permission(p,'protocol.decode');
          const runtime=await start(p);
          const result=await runtime.call('decode',d.id,input);
          if(!Array.isArray(result))throw Error('解码器必须返回记录数组');
          return result;
        }});
    }
    return list;
  }
  const describe=p=>({storage:'保存本插件的局部状态',selection:'接收工作台选择摘要','protocol.decode':'读取送入解码器的数据'})[p]||'访问服务 '+p.slice(8);
  function approve(meta,action){
    return new Promise(resolve=>{
      const dialog=el('dialog','wb-settings');
      dialog.setAttribute('aria-label',action+'插件');
      const finish=value=>{dialog.close();dialog.remove();resolve(value);};
      dialog.append(el('strong','',action+' · '+meta.title+' '+meta.version),el('p','',meta.description),
        el('div','wb-kicker','权限范围'));
      for(const key of meta.permissions)dialog.append(el('p','',describe(key)));
      if(!meta.permissions.length)dialog.append(el('p','','无额外接口权限'));
      dialog.append(el('p','','请只安装来源可信的代码。开发监看仅在本次运行生效，新增权限需再次确认。'));
      const footer=el('footer');
      const cancel=btn('取消',null,()=>finish(false));cancel.autofocus=true;
      footer.append(cancel,btn(action,null,()=>finish(true),'wb-accent'));dialog.append(footer);
      dialog.oncancel=e=>{e.preventDefault();finish(false);};
      document.body.append(dialog);dialog.showModal();cancel.focus();
    });
  }
  function unwatch(id){
    const live=watchers.get(id);
    if(live){clearInterval(live.timer);watchers.delete(id);}
  }
  function watch(id,read,last) {
    unwatch(id);
    const watch={last,running:false};
    watch.timer=setInterval(async()=>{
      if(watch.running||document.hidden||!records.get(id)?.enabled||pending.has(id))return;
      watch.running=true;
      try{
        const text=await read();
        if(watchers.get(id)!==watch || text===watch.last)return;
        const spec=SF.panelPackage.parse(text);
        if(spec.manifest.id!==id||grantsChanged(spec.manifest,records.get(id).meta.permissions)){
          unwatch(id);repaint();throw Error('插件标识或授权已变化，监看已暂停');
        }
        await install(spec,records.get(id).meta.permissions,{development:true});
        watch.last=text;report('已热重载 · '+spec.manifest.title);
      }catch(err){
        if(watch.error!==err.message)report(err.message,true);
        watch.error=err.message;
      }finally{watch.running=false;}
    },900);
    watchers.set(id,watch);repaint();
    return ()=>unwatch(id);
  }
  async function importPackage(read,dev){
    const text=await read(),spec=SF.panelPackage.parse(text),m=spec.manifest;
    if(!await approve(m,dev?'载入并监看':records.has(m.id)?'更新':'安装'))return;
    await install(spec,m.permissions);
    if(dev)watch(m.id,read,text);
    report(m.title+' · '+m.version+' 已就绪');
    if(records.get(m.id).enabled)SF.workbench.open(handle(m.id));
  }
  async function choose(development=false){
    if(window.showOpenFilePicker){
      const [file]=await window.showOpenFilePicker({types:[{description:'DigWriter panel',accept:{'application/json':['.dwpanel']}}]});
      if(file)await importPackage(async()=>(await file.getFile()).text(),development);
    }else if(development){
      const path=await window.__TAURI__?.dialog?.open({multiple:false,directory:false,filters:[{name:'工作区插件',extensions:['dwpanel']}]});
      if(typeof path==='string')await importPackage(()=>SF.api.readTextFile(path),true);
    }else{
      const input=el('input');input.type='file';input.accept='.dwpanel';
      input.onchange=()=>{const file=input.files[0];if(file)guard(()=>importPackage(()=>file.text(),false));};
      input.click();
    }
  }
  function guard(run){
    return Promise.resolve().then(run).catch(err=>{if(err.name!=='AbortError')report(err.message||String(err),true);});
  }
  async function versions(id) {
    const data=await record(id);
    return [data?.active,data?.previous].filter(Boolean).map(item=>checked(item.manifest).version);
  }
  async function rollback(id,approval) {
    const item=(await record(id))?.previous;
    if(!item)throw Error('尚无上一版');
    if(approval && !await approve(item.manifest,'回退'))return;
    return install(item,item.manifest.permissions);
  }
  function repaint(){
    document.dispatchEvent(new CustomEvent('sf:decoders-changed'));
    SF.workbench.refresh();
    if(!manager)return;
    const list=el('div','wb-packages');
    for(const p of records.values()){
      const m=p.meta,id=m.id;
      const row=el('section','wb-package');
      const header=el('header'),control=el('input');
      control.type='checkbox';control.checked=p.enabled;
      control.setAttribute('aria-label','启用 '+m.title);
      control.onchange=()=>SF.plugins.setEnabled(id,control.checked);
      const choice=el('label','choice-line');
      choice.append(control,el('strong','',m.title));
      header.append(choice,el('code','',m.version));
      row.append(header,el('p','',m.description),el('small','',m.permissions.map(describe).join(' · ')||'无额外权限'));
      const tools=el('div','wb-buttons');
      if(p.enabled)tools.append(btn('打开面板',null,()=>SF.workbench.open(handle(id)),'wb-accent'));
      if(watchers.has(id))tools.append(btn('停止监看',null,()=>{unwatch(id);repaint();}));
      tools.append(btn('回退',null,()=>guard(()=>rollback(id,true))),btn('卸载',null,()=>{
        if(window.confirm('卸载插件「'+m.title+'」及其版本？'))guard(()=>remove(id));
      }));
      row.append(tools);list.append(row);
    }
    if(!records.size)list.append(el('p','wb-placeholder','选择一个 .dwpanel 包。安装后可从工程菜单或命令搜索打开。'));
    manager.querySelector('.wb-packages')?.remove();manager.append(list);
  }
  SF.workbench.define({id:'lab-extensions',title:'面板插件',glyph:'annex',keywords:'扩展 SDK extension plugin',
    mount(node){
      manager=node;
      const bar=el('div','wb-buttons');
      bar.append(btn('安装或更新',null,()=>guard(()=>choose()),'wb-accent'),btn('开发监看',null,()=>guard(()=>choose(true))));
      message=el('p','wb-note','仅载入可信的本地面板包。');
      node.append(bar,message);repaint();
      return ()=>{manager=message=null;};
    },
    actions:()=>[
      {id:'extensions.install',label:'安装或更新插件',glyph:'plus',core:1,action:()=>guard(()=>choose())},
      {id:'extensions.watch',label:'开发监看',glyph:'refresh',core:2,action:()=>guard(()=>choose(true))}
    ]});
  document.addEventListener('sf:plugins-changed',e=>{
    const p=records.get(e.detail?.id);
    if(!p||e.detail.removed)return;
    p.enabled=!!e.detail.enabled;
    if(p.enabled)addView(p);else {unwatch(p.meta.id);disable(p);}
    repaint();
  });
  try {
    const index=JSON.parse(localStorage.getItem(versionKey)||'[]');
    for(const item of index)try{
      const meta=checked(item);
      if(records.has(meta.id))continue;
      const p=plugin(meta);records.set(meta.id,p);announce(p);
    }catch(error){console.warn('Invalid extension descriptor',error.message);}
  }catch{}
  SF.extensions={install,remove,versions,decoders,service,watch,unwatch,
    parkView(id){
      const p=records.get(id.slice(4));
      if(!id.startsWith('ext-')||!p||!p.node)return null;
      p.live?.park();return ()=>attach(p);
    },rollback:id=>rollback(id,true),
    list:()=>Array.from(records.values(),p=>structuredClone({...p.meta,enabled:p.enabled})),
    open:id=>records.get(id)?.enabled&&SF.workbench.open(handle(id)),
    run:(id,command)=>run(records.get(id),command)};
})(window.SF);
