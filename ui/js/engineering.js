/* The engineering desk is a local, opt-in source of one-turn references.
 * Nothing here starts a tool, reads a project or calls a model at startup. */
(function(SF){
  'use strict';
  const {el,btn,field,label,row,note,modal,reason}=SF.lab;
  const data=globalThis.DWEngineering,views=new Map();
  const routes=[
    ['skills','工程技能','code'],['memory','项目记忆','outline'],['links','代码关系','kb'],
    ['evidence','分析证据','search'],['design','设计规范','figures'],['tasks','协作任务','terminal']
  ];
  let current,scope,opened;
  const root=()=>SF.appActions?.getWorkspaceRoot?.()||'';
  const local=()=>!!root()&&!SF.remoteWorkspace?.primary?.();
  const warn=(msg,owner=document)=>owner.defaultView.confirm(msg);
  const section=(tag,css,text)=>el(tag,'eng-'+css,text);
  const panel=css=>section('div',css);
  const button=(text,fn,primary=false)=>btn(text,null,fn,primary?'wb-accent':'');
  function item(title,sub,handler,active=false){
    const n=button(title,handler);n.className='eng-row';n.setAttribute('aria-pressed',String(active));
    n.replaceChildren(el('strong','',title));if(sub)n.append(el('small','',sub));
    return n;
  }
  function state(){
    const key=root();
    if(!scope||scope.root!==key){
      if(scope)reset();
      scope={root:key,resources:new Map(),jobs:[],programs:new Map(),designs:[],drafts:{},memoryId:''};
    }
    return scope;
  }
  function reset(){
    if(!scope)return;
    const old=scope;scope=null;
    for(const reader of old.resources.values())reader.close();
    for(const task of old.jobs)task.cancel?.();
    if(opened?.dlg.dialog.open)opened.dlg.dialog.close();
  }
  document.addEventListener('sf:workspace-changed',()=>{if(scope&&scope.root!==root())reset();});
  function mount(view='skills',owner=SF.surfaces?.here?.()||document){
    if(!views.has(view))return;
    if(opened?.dlg.dialog.open){opened.go(view);return;}
    const s=state();
    const dlg=modal('工程助手',{wide:true,owner}),tabs=panel('tabs'),area=panel('page');
    const badge=section('span','badge',root().split(/[\\/]/).at(-1)||'未打开工程');
    const status=section('span','feedback','本机处理 · 引用后仍需手动发送');
    dlg.dialog.classList.add('eng-hub');dlg.head.insertBefore(badge,dlg.head.lastChild);
    status.setAttribute('role','status');
    dlg.foot.firstChild.replaceWith(status);
    dlg.body.append(tabs,area);
    let clean=()=>{},sequence=0;
    function go(page){
      clean();current=page;
      tabs.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===page)));
      const id=++sequence,dispose=[];
      const valid=()=>dlg.dialog.open&&sequence===id&&s===scope&&s.root===root();
      const tell=(message,error=false)=>{
        if(!valid())return;
        status.textContent=message;status.title=message;status.dataset.error=String(error);
      };
      const guard=fn=>async(...args)=>{
        if(!valid())return;
        try{return await fn(...args);}catch(e){if(e?.name!=='AbortError')tell(reason(e),true);}
      };
      const buttonSafe=(text,fn,primary)=>button(text,guard(fn),primary);
      const attach=(title,text,question='',meta={})=>{
        if(!valid())return;
        if(!s.root)throw Error('请先打开工程');
        const flags=data.exposure(text);
        if(flags.length&&!warn('选中内容可能包含'+flags.join('、')+'。仅加入待审阅引用，继续吗？',owner))return;
        if(SF.agent?.busy?.())throw Error('请等当前回答结束后再添加引用');
        if(!SF.agent?.open())throw Error('无法打开助手');
        SF.agent.stage({...meta,root:s.root,title,text});
        if(question)SF.agent.fill(question);
        dlg.close();
      };
      const split=()=>{
        const left=panel('side'),right=panel('article');
        area.append(left,right);return {left,right};
      };
      area.replaceChildren();area.dataset.view=page;
      tell('本机处理 · 引用后仍需手动发送');
      clean=()=>{for(const fn of dispose)fn();};
      guard(views.get(page))({s,owner,valid,guard,area,dlg,tell,go,attach,split,button:buttonSafe,onLeave:fn=>dispose.push(fn)});
    }
    for(const [key,title,glyph] of routes){
      const b=button(title,()=>go(key));b.dataset.view=key;
      const icon=SF.glyph?.icon(glyph);if(icon)b.prepend(icon);
      tabs.append(b);
    }
    opened={dlg,go};
    dlg.dialog.addEventListener('close',()=>{
      ++sequence;clean();if(opened?.dlg===dlg)opened=null;
    },{once:true});
    dlg.show();go(view);
  }
  let catalog;
  async function readCatalog(){
    if(!catalog){
      const source=await fetch('assets/engineering/index.json');
      if(!source.ok)throw Error('无法读取随包技能清单');
      catalog=await source.json();
      if(!Array.isArray(catalog)||!catalog.every(m=>/^[a-z][a-z0-9-]+$/.test(m.id)&&/^[0-9a-f]{64}$/.test(m.sha256))){
        catalog=null;throw Error('技能清单无效');
      }
    }
    return catalog;
  }
  async function loadSkill(id){
    const meta=(await readCatalog()).find(m=>m.id===id);
    if(!meta)throw Error('未找到此技能');
    const res=await fetch('assets/engineering/'+meta.id+'.json');
    if(!res.ok)throw Error('无法读取技能');
    const text=(await res.text()).replace(/\r\n/g,'\n');
    const stamp=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    if(Array.from(new Uint8Array(stamp),v=>v.toString(16).padStart(2,'0')).join('')!==meta.sha256)
      throw Error('技能文件校验失败，请检查安装来源');
    const {doc,links}=JSON.parse(text);
    const body=[doc.replace(/^---\n[\s\S]*?\n---\n+/,'').trim(),
      ...links.map(l=>'## '+l.file+'\n\n'+l.body.trim())].join('\n\n');
    return {...meta,body};
  }
  views.set('skills',async({s,split,area,valid,guard,tell,attach,button,owner,dlg,go})=>{
    const {left,right}=split(),query=field('筛选技能','',null,{type:'search',placeholder:'名称、作者或任务'}),list=panel('list');
    left.append(query,list);
    const records=await readCatalog();if(!valid())return;
    let selected=s.skill||records[0].id,seq=0;
    function filter(){
      const term=query.value.trim().toLowerCase();
      const matches=records.filter(r=>[r.id,r.title,r.description,r.repo].join(' ').toLowerCase().includes(term));
      list.replaceChildren(...matches.map(r=>item(r.title,r.repo.split('/')[0]+'  /  '+r.id,guard(()=>choose(r.id)),selected===r.id)));
      if(!matches.length)list.append(note('没有匹配的工程技能'));
      return matches;
    }
    async function choose(id){
      const turn=++seq;selected=s.skill=id;filter();
      right.replaceChildren(note('校验本地内容…'));
      const r=await loadSkill(id);if(!valid()||turn!==seq)return;
      const title=r.title+' · '+r.id;
      const origin='https://github.com/'+r.repo+'/blob/'+r.rev+'/'+r.source;
      const body=section('pre','text',r.body);
      const source=section('p','source',r.repo+' · '+r.rev.slice(0,10)+' · '+r.license);
      source.title=origin;
      const save=button('加入技能库',async()=>{
        const name='dw-'+id;
        if(!warn('将已审阅的正文写入本机技能库 '+name+'。工具模式启动后可发现该技能，不安装脚本，也不覆盖同名内容。',owner))return;
        save.disabled=true;
        try{
          await SF.api.invoke('skill_save',{name,description:r.description,body:r.body+'\n\n来源 '+origin,createOnly:true});
          tell('已添加 '+name+'。在技能库查看，运行中的 DSH 会话下次启动后加载。');
          save.textContent='已添加';SF.agent?.refreshSkills?.(name);
        }catch(e){save.disabled=false;throw e;}
      });
      const use=button('用于本轮',()=>attach(title,r.body,
        '请采用「'+r.title+'」的方法完成下面的任务。只使用适用的步骤，执行命令前需获得授权。\n'),true);
      const copy=button('复制来源',async()=>{await owner.defaultView.navigator.clipboard.writeText(origin);tell('已复制固定版本的来源链接');});
      const dsh=button('DSH 工具模式',()=>{dlg.close();SF.agent.open();SF.agent.toolMode();});
      const inspect=data.estimate(r.body);
      right.replaceChildren(section('h3','title',r.title),source,note(r.description),row(use,save,copy,dsh),body);
      tell('已校验 SHA-256 · '+inspect.bytes.toLocaleString()+' B · 正文和附录均可审阅');
      right.scrollTop=0;
    }
    query.oninput=guard(async()=>{const m=filter();if(m.length&&!m.some(x=>x.id===selected))await choose(m[0].id);
      else if(!m.length){seq++;selected='';right.replaceChildren(note('请调整关键词'));}});
    await choose(selected);
  });
  views.set('memory',async({s,owner,valid,guard,tell,attach,split,button,onLeave})=>{
    const {left,right}=split();
    const memory=(op,more={})=>SF.api.invoke('engineering_memory',{workspace:s.root,memo:{op,...more}});
    if(!local()){
      right.append(note('项目记忆仅对已打开的本地工作区启用。远端资料不会自动保存。'));return;
    }
    const filter=field('查找项目记忆','',null,{type:'search',placeholder:'搜索标题或正文'});
    const list=panel('list');let notes=[],focus,dirty=false;
    const title=field('记忆标题','',null,{placeholder:'例如 AXI 时钟约束',maxLength:120});
    const body=field('记忆正文','',null,{rows:10,placeholder:'只记录经过核实的决定、依据和适用范围，不存放密钥。'});
    const affirm=()=>!dirty||warn('放弃当前尚未保存的记忆更改？',owner);
    const add=button('新建记忆',()=>{if(affirm())edit();});
    const save=button('保存到本机',async()=>{
      const flags=data.exposure(title.value+'\n'+body.value);
      if(flags.length)throw Error('请先移除'+flags.join('、')+'，再保存记忆');
      save.disabled=true;title.readOnly=body.readOnly=true;
      try{
        const change=await memory('save',{title:title.value,content:body.value,id:focus?.id||'',revision:focus?.revision||0});
        dirty=false;s.drafts.memo=null;await load(change.id);tell('已保存在本机，发送时仍需选择这条记忆');
      }finally{if(valid()){save.disabled=!!focus?.locked;title.readOnly=body.readOnly=!!focus?.locked;}}
    },true);
    const del=button('删除',async()=>{
      if(!focus||!warn('删除本工程记忆「'+focus.title+'」？',owner))return;
      await memory('delete',{id:focus.id,revision:focus.revision});dirty=false;s.drafts.memo=null;await load();tell('已删除该条记忆');
    });
    const use=button('引用到本轮',()=>attach('项目记忆 · '+(title.value||'草稿'),body.value));
    function draw(){
      const term=filter.value.trim().toLowerCase();
      list.replaceChildren(...notes.filter(n=>(n.title+' '+(n.content||'')).toLowerCase().includes(term))
        .map(n=>item(n.title,new Date(n.updated).toLocaleString(),()=>{if(affirm())edit(n);},n.id===focus?.id)));
      if(!list.childElementCount)list.append(note(term?'没有匹配项':'还没有保存的记忆'));
    }
    function edit(entry,restore){
      focus=entry||null;s.memoryId=entry?.id||'';dirty=!!restore;
      title.value=restore?.title??entry?.title??'';body.value=restore?.content??entry?.content??'';
      del.hidden=!entry;save.disabled=use.disabled=title.readOnly=body.readOnly=!!entry?.locked;
      if(!restore)s.drafts.memo=null;draw();
    }
    function remember(){
      dirty=true;s.drafts.memo={title:title.value,content:body.value,base:focus};
    }
    title.oninput=body.oninput=remember;filter.oninput=draw;
    left.append(add,filter,list);
    right.append(section('h3','title','项目记忆'),note('仅按当前工程保存，Windows 使用当前用户保护。记忆不会自动进入模型上下文。'),
      label(title),label(body),row(save,use,del));
    async function load(id){
      notes=await memory('list');
      if(!valid())return;
      const draft=s.drafts.memo;
      if(draft)edit(draft.base,draft);else edit(notes.find(n=>n.id===id)||notes[0]);
    }
    save.disabled=use.disabled=title.readOnly=body.readOnly=true;del.hidden=true;add.disabled=true;
    await load(s.memoryId);if(valid())add.disabled=false;
  });
  function commands(){
    return routes.map(([id,label,glyph])=>({id:'engineering.'+id,glyph,label,run:()=>mount(id)}));
  }
  SF.engineering={
    open:mount,commands,views,state,reset,loadSkill,readCatalog,local,root,
    data,section,panel,item,button,warn
  };
})(window.SF);
