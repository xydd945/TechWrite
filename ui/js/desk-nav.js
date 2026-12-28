/* One narrow navigation region. The file tree keeps its original owner,
   the hierarchy and search share the application's existing indexes. */
(function(SF){
  'use strict';
  const {el,btn,virtual}=SF.lab;
  const get=id=>document.getElementById(id);
  let host,side,field,status,view,mode='files',rows=[],model=null,expanded=new Set(),job=0,timer=0;
  const drafts={hierarchy:'',find:''};
  const row=(name,meta,icon,action,depth=0)=>({name,meta,icon,action,depth});
  function render(index){
    const item=rows[index];
    if(!item)return;
    const b=btn(item.name+(item.meta?' · '+item.meta:''),item.icon,item.action,'desk-result');
    b.style.paddingLeft=Math.min(86,10+item.depth*13)+'px';
    b.append(el('span','',item.name));
    if(item.meta)b.append(el('small','',item.meta));
    if(item.toggle){
      b.setAttribute('aria-expanded',String(item.expanded));
      b.ondblclick=item.jump;
    }
    return b;
  }
  function fill(list,note,reset=true){
    rows=list;view.set(rows.length,reset);status.textContent=note;
  }
  function showSignal(name){
    SF.workbench.open('hdl');SF.hdl.show('wave');
    SF.scope.source.showLanes([name]);SF.scope.pick(name);
  }
  function hierarchy(reset=true){
    if(mode!=='hierarchy')return;
    const data=SF.hdlDesign.result(),q=field.value.trim().toLowerCase(),out=[];
    if(!data){
      const record=SF.scope.info();
      for(const s of record.signals)if(!q||s.name.toLowerCase().includes(q))
        out.push(row(s.name,s.bits+' bit','deskWave',()=>showSignal(s.name)));
      fill(out,record.count?'当前波形 · '+out.length+' 路':SF.hdlDesign.status().message||'选择工程源码后分析',reset);
      return;
    }
    if(model!==data){model=data;expanded=new Set(data.roots);}
    const stack=data.roots.map(id=>[id,0]).reverse();
    while(stack.length){
      const [id,depth]=stack.pop(),node=data.nodes[id];if(!node)continue;
      const title=node.name||node.type,open=expanded.has(id);
      const details=node.signals||[],children=node.children||[];
      const matching=!q||[title,node.type].join(' ').toLowerCase().includes(q);
      const signals=q?details.filter(s=>s.name.toLowerCase().includes(q)):details;
      const jump=()=>SF.hdlDesign.jump(node.def,node.type);
      if(matching||signals.length){
        const toggle=()=>{if(open)expanded.delete(id);else expanded.add(id);hierarchy(false);};
        const expandable=children.length||signals.length;
        out.push({...row(title,node.type!==title?node.type:'',expandable?(open||q?'downSmall':'forward'):'hdl',
          expandable&&!q?toggle:jump,depth),toggle,expanded:!!(open||q),jump});
        if(open||q)for(const signal of signals)out.push(row(signal.name,signal.dir||signal.kind,'deskWave',
          ()=>SF.hdlDesign.jump(signal,signal.name),depth+1));
      }
      if(open||q)for(let i=children.length-1;i>=0;i--)stack.push([children[i],depth+1]);
    }
    fill(out,'设计层级 · '+data.roots.length+' 个顶层',reset);
  }
  async function find(){
    const token=++job,q=field.value.trim(),list=[];
    const lower=q.toLowerCase();
    for(const doc of SF.appActions.documentTabs())if(doc.title.toLowerCase().includes(lower))
      list.push(row(doc.title,'已打开','files',()=>SF.appActions.activateDocument(doc.path)));
    if(q)for(const s of SF.scope.info().signals)if(s.name.toLowerCase().includes(lower))
      list.push(row(s.name,s.bits+' bit','deskWave',()=>showSignal(s.name)));
    fill(list,q?'正在检索工程…':'打开的文档');
    if(!q)return;
    try{
      const result=await SF.workspaceSearch.search(q,{mode:'words',limit:100});
      if(token!==job||mode!=='find')return;
      for(const file of result.files||[])for(const hit of file.matches){
        const where=hit.page?'p.'+hit.page:hit.line?'L'+hit.line:'';
        list.push(row(file.name+' '+where,(hit.text||'').trim(),'code',()=>SF.workspaceSearch.openInEditor(file.path,hit)));
      }
      fill(list,list.length+' 条结果 · 更多结果见全局搜索');
    }catch(e){if(token===job)fill(list,e.message||'工程搜索未就绪');}
  }
  function select(next){
    clearTimeout(timer);job++;
    if(mode!=='files')drafts[mode]=field.value;
    mode=next;host.dataset.deskNav=mode;side.hidden=mode==='files';
    for(const key of ['files','hierarchy','find'])get('desk-'+key).setAttribute('aria-pressed',String(mode===key));
    if(side.hidden)return;
    field.value=drafts[mode];field.placeholder=mode==='find'?'查找文件、信号、正文':'筛选实例和信号';
    field.setAttribute('aria-label',field.placeholder);
    if(mode==='find'){find();field.focus();field.select();}
    else{hierarchy();SF.hdlDesign.open();}
  }
  function mount(){
    host=get('files-panel');side=el('section','desk-nav-body');
    const header=el('div','desk-query');
    field=el('input');field.type='search';
    const more=btn('打开完整视图','more',()=>{
      if(mode==='find')SF.workspaceSearch.open(field.value);
      else{SF.workbench.open('hdl');SF.hdl.show('design');}
    });
    header.append(field,more);status=el('small','desk-message');
    const results=el('div','desk-results');
    side.append(header,status,results);host.append(side);
    view=virtual(results,render,29);
    field.oninput=()=>{clearTimeout(timer);job++;timer=setTimeout(mode==='find'?find:hierarchy,180);};
    field.onkeydown=e=>{if(e.key==='Escape')select('files');if(e.key==='Enter'&&rows.length&&!e.isComposing)rows[0].action();};
    get('ws-name').parentElement.title='打开工作区';
    get('ws-name').parentElement.onclick=()=>get('btn-open-folder').click();
    select('files');
    document.addEventListener('sf:workspace-changed',()=>{drafts.find=drafts.hierarchy='';select('files');model=null;});
    SF.scope.when('bind',()=>{if(mode==='hierarchy')hierarchy();});
  }
  const changed=()=>{if(mode==='hierarchy')requestAnimationFrame(()=>hierarchy(false));};
  SF.deskNav={mount,select,current:()=>mode,changed,refresh(){if(mode==='hierarchy'&&model!==SF.hdlDesign.result())changed();}};
})(window.SF);
