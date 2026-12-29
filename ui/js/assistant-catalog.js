/* The shipped catalogue is text metadata only. Model data comes from an
   explicit selection in the local file picker. No remote scripts or URLs. */
(function(SF){
  'use strict';
  const {btn,el,field,label,note,modal,handle}=SF.lab;
  let request;
  function index(){
    return request??=fetch('assets/assistant/imuncle-index.json',{credentials:'omit'}).then(r=>{
      if(!r.ok)throw Error('本地模型目录不可用');
      return r.json();
    }).catch(e=>{request=null;throw e});
  }
  function browse(){
    const version=field('模型版本','all',[['all','全部版本'],['2','Cubism 2'],['3','Cubism 3']]);
    const matches=field('本地匹配','all',[['all','全部目录'],['yes','本地同路径'],['no','未匹配']]);
    const bar=el('div','avatar-index-toolbar');
    bar.append(version,matches);
    let catalog=null;
    async function load(refresh){
      try{catalog=await index()}catch(e){catalog={error:e.message}}
      refresh();
    }
    function draw(list,summary,query,records){
      if(!catalog||catalog.error){summary.textContent=catalog?.error||'正在读取本机目录…';return}
      const byPath=new Map();
      for(const r of records){
        if(!r.origin)continue;
        const parts=r.origin.split('/');
        for(let start=0;start<parts.length-1;start++)byPath.set(parts.slice(start).join('/'),r.name);
      }
      const body=document.createDocumentFragment();
      let count=0,total=0;
      for(const row of catalog.entries){
        if(version.value!=='all'&&String(row.version)!==version.value)continue;
        if(query&&![row.name,row.folder,...row.files].some(s=>s.toLowerCase().includes(query)))continue;
        const local=row.files.map(file=>{
          const path=row.folder+'/'+file;
          return row.version===2?byPath.get(path):undefined;
        });
        const hits=local.filter(Boolean).length;
        if((matches.value==='yes'&&!hits)||(matches.value==='no'&&hits))continue;
        const details=el('details','avatar-index-entry'),head=el('summary');
        const tag=el('span','avatar-version','Cubism '+row.version);
        const status=el('small','',row.version===3?'仅索引':hits?'同路径 '+hits:'未匹配');
        if(hits)status.classList.add('matched');
        head.append(tag,el('strong','',row.name),el('small','',row.files.length+' 份配置'),status);
        details.append(head);
        details.ontoggle=()=>{
          if(!details.open||details.childElementCount>1)return;
          const text=el('div','avatar-index-details');
          text.append(el('code','',(row.version===3?'live2d_3/model/':'model/')+row.folder+'/'));
          row.files.forEach((file,i)=>text.append(el('div','',file+(local[i]?'  ·  本地同路径  '+local[i]:''))));
          details.append(text);
        };
        body.append(details);count++;total+=row.files.length;
      }
      if(!count)body.append(note('没有匹配的目录，试试其他关键词或版本。'));
      summary.textContent=count+' 个目录 · '+total+' 份候选配置 · 快照 '+catalog.revision.slice(0,8);
      list.append(body);
    }
    return {bar,load,draw,version,matches};
  }
  function batch(refresh){
    const zip=field('选择 ZIP','',null,{type:'file',accept:'.zip'});
    const folder=field('选择本地目录','',null,{type:'file',webkitdirectory:true,multiple:true});
    const hint=note('请选择你有权使用的模型。将按配置逐个存入本机，不切换当前精灵。单个 ZIP 上限 64 MiB，较大的集合请选择目录。');
    const message=note(''),list=el('div','avatar-catalog'),rows=el('div','avatar-catalog-head');
    message.setAttribute('role','status');
    let pack,options=[],sequence=0,controller;
    const cancel=btn('停止导入',null,()=>controller?.abort());
    const all=btn('全选',null,()=>{for(const {box} of options)box.checked=true;count()});
    const none=btn('全不选',null,()=>{for(const {box} of options)box.checked=false;count()});
    const tools=el('div','avatar-catalog-head');tools.append(all,none,cancel);
    const dlg=modal('批量导入本地模型',{wide:true,apply:'导入所选',submit:async()=>{
      const selected=options.filter(o=>o.box.checked).map(o=>o.item);
      if(!pack||!selected.length)throw Error('请选择至少一个 Cubism 2 配置');
      const request=new AbortController();controller=request;
      setBusy(true);
      try{
        const result=await SF.assistantModel.preload(pack,selected,{
          signal:request.signal,progress(item,stats){
            const n=stats.added+stats.skipped+stats.errors.length;
            message.textContent='导入 '+(n+1)+' / '+selected.length+'　'+item.path;
          }
        });
        await refresh();
        message.textContent=(result.cancelled?'已停止':'导入完成')+' · 新增 '+result.added+' · 已存在 '+result.skipped+' · 失败 '+result.errors.length;
        list.replaceChildren();
        for(const err of result.errors)list.append(note(err.path+' · '+err.reason,true));
        if(!result.errors.length)list.append(note('已保留当前精灵。可在本地模型列表中选择「使用」，首次启用时会校验并加载运行库。'));
        pack=null;options=[];tools.hidden=true;folder.value=zip.value='';
        dlg.confirm.hidden=true;
        return false;
      }finally{setBusy(false)}
    }});
    rows.append(label(folder),label(zip));
    dlg.body.append(hint,rows,tools,message,list);
    cancel.hidden=tools.hidden=true;dlg.confirm.disabled=true;
    function setBusy(active){
      cancel.hidden=!active;
      for(const input of [zip,folder,all,none,...options.map(o=>o.box)])input.disabled=active;
    }
    function count(){
      const selected=options.filter(o=>o.box.checked).length;
      const skipped=pack.roots.length-options.length;
      dlg.confirm.disabled=!selected;
      message.textContent='已选 '+selected+' / '+options.length+(skipped?'　另有 '+skipped+' 份 Cubism 3 配置，当前仅索引':'');
    }
    async function scan(input,other){
      const n=++sequence;
      other.value='';list.replaceChildren();tools.hidden=true;pack=null;options=[];
      dlg.confirm.disabled=true;dlg.confirm.hidden=false;dlg.confirm.textContent='导入所选';
      if(!input.files.length){message.textContent='';return}
      message.textContent='正在扫描配置…';
      try{
        const result=await SF.assistantModel.scan(input.files);
        if(n!==sequence||!dlg.dialog.open)return;
        pack=result;
        for(const item of pack.roots){
          if(item.version!==2)continue;
          const box=field(item.path,true,null,{type:'checkbox'});
          const line=el('label','avatar-pick');line.append(box,el('span','',item.path));
          list.append(line);box.onchange=count;options.push({item,box});
        }
        tools.hidden=!options.length;count();
        if(!pack.roots.length)message.textContent='没有找到可识别的模型配置。';
      }catch(e){if(n===sequence)message.textContent=e.message}
    }
    folder.onchange=()=>scan(folder,zip);zip.onchange=()=>scan(zip,folder);
    dlg.show(folder);
  }
  SF.avatarCatalog={browse,batch};
})(window.SF);
