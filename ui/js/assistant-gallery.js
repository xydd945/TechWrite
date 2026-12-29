/* The gallery owns at most one preview renderer. An explicit application
   switches the live assistant; previews do not alter its model or draft. */
(function(SF){
  'use strict';
  const {btn,el,field,modal,handle}=SF.lab;
  const pack=SF.avatarPack;
  function actions(row){
    const labels={idle:'待机',home:'回到主页',login:'问候',mail:'来信',happy:'开心',smile:'微笑',
      nod:'点头',wave:'挥手',tap_head:'摸头',flick_head:'点头',touch_head:'摸头',thanking:'感谢',complete:'完成',
      mission_complete:'任务完成',morning:'早上好',afternoon:'下午好',evening:'晚上好'};
    const result=[],seen=new Set();
    for(const [index,clip] of row.model.motions.entries()){
      const tag=clip.file.toLowerCase().replace(/\.(motion3\.json|mtn)$/,'');
      const group=clip.group.toLowerCase();
      const key=Object.hasOwn(labels,tag)?tag:Object.hasOwn(labels,group)?group:/^main_\d+$/.test(tag)?tag:null;
      if(seen.has(clip.id))continue;
      if(!key){
        if(row.external){
          seen.add(clip.id);
          result.push({index,type:'motion',label:[clip.group,tag].filter(Boolean).join(' · ')||'动作 '+(index+1),title:clip.file});
        }
        continue;
      }
      seen.add(clip.id);
      result.push({index,type:'motion',label:labels[key]||'互动 '+tag.split('_').pop(),title:clip.file});
    }
    for(const [index,exp] of row.model.expressions.entries()){
      result.push({index,type:'expression',label:'表情 · '+(exp.name||index+1)});
    }
    return result;
  }
  async function open({activeId,useModel,motionState,systemMotion}){
    let paused=!motionState().level;
    const data=await pack.catalog();
    if(!data){SF.toast('未找到本地预载资源包');return}
    const view=modal('预载模型',{wide:true});
    view.dialog.classList.add('avatar-gallery');
    const bar=el('div','av-toolbar'),grid=el('div','av-grid'),main=el('div','av-main');
    const details=el('section','av-preview'),stage=el('div','av-stage');
    const name=el('strong','av-name'),meta=el('div','av-meta'),file=el('div','av-file');
    const status=el('div','av-status'),count=el('span','av-count'),caption=el('div','av-caption');
    const message=el('div','av-message');
    status.setAttribute('role','status');message.setAttribute('role','status');
    const search=field('搜索预载模型','',null,{type:'search',placeholder:'搜索名称、服装或配置文件…'});
    const version=field('渲染版本','all',[['all','全部版本'],['2','Cubism 2'],['3','Cubism 3']]);
    const filters=el('div','av-filters');
    const motion=field('试播动作','',[]);
    function motionChanged(){
      paused=!motionState().level;
      motion.hidden=paused||motion.options.length<=1;
      if(!motion.disabled)preview?.send({type:'pause',value:paused});
    }
    const star=btn('收藏模型',null,()=>{if(selected){pack.favorite(selected.id);draw(false)}});
    const apply=btn('使用此模型',null,handle(async()=>{
      if(!selected||busy)return;
      const row=selected;
      busy=true;apply.disabled=true;apply.textContent='正在切换…';
      try{
        await useModel(row.id);view.close();
      }catch(e){
        status.textContent=String(e?.message||e);busy=false;
        apply.disabled=false;apply.textContent='重新尝试';
      }
    }),'wb-accent');
    const versions=field('模型配置','',[]);
    const all=data.rows,firstByGroup=new Set(),primary=[],variants=[],families=new Map();
    const family=row=>row.version+'/'+row.folder;
    for(const row of all){
      const key=family(row);
      if(!firstByGroup.has(key)){firstByGroup.add(key);primary.push(row);families.set(key,[])}
      else variants.push(row);
      families.get(key).push(row);
    }
    // Show the first skin of each family before extra outfits in the gallery.
    const leading=pack.quick().concat(primary.filter(r=>r.folder==='tororo'));
    const ordered=Array.from(new Set([...leading,...primary,...variants]));
    const cards=new Map(),urls=new Map(),pending=new Set();
    let selected=null,preview=null,token=0,mode='all',busy=false,closed=false,reading=false;
    async function thumbnails(){
      if(reading||closed)return;
      reading=true;
      try{
        while(pending.size&&!closed){
          const batch=Array.from(pending).slice(0,20);
          for(const id of batch)pending.delete(id);
          const ids=batch.map(id=>data.byId.get(id).thumb);
          const buffers=await pack.fetchParts(ids);
          if(closed)return;
          for(const id of batch){
            const row=data.byId.get(id);
            if(!urls.has(id))urls.set(id,URL.createObjectURL(new Blob([buffers.get(row.thumb)],{type:'image/png'})));
            const image=cards.get(id)?.querySelector('img');
            if(image)image.src=urls.get(id);
          }
        }
      }catch{message.textContent='部分缩略图不可用，请检查本地模型包。'}
      finally{reading=false}
    }
    const observer=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries){
        const id=target.dataset.avatar;
        if(isIntersecting&&!urls.has(id))pending.add(id);
        else pending.delete(id);
      }
      thumbnails();
    },{root:grid,rootMargin:'140px'});
    function mark(){
      const favorites=new Set(pack.saved().favorites);
      for(const [id,item] of cards){
        item.setAttribute('aria-pressed',String(selected?.id===id));
        item.classList.toggle('chosen',id===activeId());
        item.querySelector('.av-star').hidden=!favorites.has(id);
      }
      const on=favorites.has(selected?.id);
      star.textContent=on?'★ 已收藏':'☆ 收藏';
      star.setAttribute('aria-pressed',String(on));
      star.setAttribute('aria-label',on?'取消收藏':'收藏模型');
    }
    async function show(row){
      if(!row||busy||closed)return;
      const gen=++token;
      preview?.dispose();preview=null;
      selected=row;details.hidden=false;mark();
      name.textContent=row.name;name.title=row.name;
      meta.textContent='Cubism '+row.version+'  ·  '+(row.bytes/1048576).toFixed(2)+' MiB';
      file.textContent=row.config;file.title=row.folder+'/'+row.config;
      const familyRows=families.get(family(row));
      versions.hidden=familyRows.length<2;
      SF.lab.options(versions,familyRows.map((r,i)=>[r.id,'配置 '+(i+1)+' · '+(r.version===3?r.name:r.config)]),row.id);
      const choices=actions(row);
      motion.hidden=paused||!choices.length;motion.disabled=true;
      SF.lab.options(motion,[['','试播动作'],...choices.map((m,i)=>[String(i),m.label])],'');
      motion.onchange=()=>{
        if(motion.value==='')return;
        const action=choices[Number(motion.value)];
        if(action)preview?.send(action);
        motion.value='';
      };
      apply.disabled=true;apply.textContent=activeId()===row.id?'正在使用':'使用此模型';
      status.textContent='正在读取本机资源…';
      try{
        const bundle=await pack.prepare(row.id);
        if(gen!==token||closed)return;
        const next=SF.liveAssistant.spawn(stage,bundle,()=>{
          if(gen===token){status.textContent='预览已中断，请重新选择';apply.disabled=true}
        });
        preview=next;
        await next.ready;
        if(gen!==token||closed)return;
        next.activate();
        if(paused)next.send({type:'pause',value:true});
        motion.disabled=false;apply.disabled=activeId()===row.id;
        status.textContent=row.note||(row.missing?.length?'部分可选资源缺失，已跳过':'');
        status.title=row.note||(row.missing||[]).join('\n');
      }catch(e){
        if(gen===token&&!closed){status.textContent=String(e?.message||e);status.title=''}
      }
    }
    for(const type of ['mousemove','mouseleave','click'])stage.addEventListener(type,e=>{
      if(!preview||paused)return;
      const r=(stage.querySelector('iframe.ready')||stage).getBoundingClientRect();
      preview.send({type,x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height});
    });
    function card(row){
      const item=btn('预览 '+row.name,null,()=>show(row),'av-card');
      item.dataset.avatar=row.id;item.textContent='';item.title=row.name+' · '+row.config;
      const img=el('img');img.alt='';img.decoding='async';img.draggable=false;
      const badge=el('span','av-star','★');badge.hidden=true;
      item.append(img,el('span','av-tile-name',row.name),badge,el('small','','C'+row.version));
      return item;
    }
    const groups=[['all','全部'],['saved','收藏'],['recent','最近使用']];
    function draw(reset=true){
      const prefs=pack.saved();
      const q=search.value.toLowerCase().trim();
      const pool=mode==='all'?ordered:(mode==='saved'?prefs.favorites:prefs.recent)?.map(pack.lookUp).filter(Boolean)||[];
      const visible=pool.filter(row=>(version.value==='all'||row.version===Number(version.value))&&
        (!q||[row.name,row.config,row.folder].some(t=>t.toLowerCase().includes(q))));
      for(const button of filters.children)button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
      observer.disconnect();pending.clear();cards.clear();
      const fragment=document.createDocumentFragment();
      for(const row of visible){
        const item=card(row);cards.set(row.id,item);fragment.append(item);
        if(urls.has(row.id))item.querySelector('img').src=urls.get(row.id);
        else if(row.thumb!=null)observer.observe(item);
      }
      if(!visible.length)fragment.append(el('p','av-empty',q?'找不到匹配的模型':mode==='saved'?'点击预览旁的星标可收藏模型':'此分组暂无模型'));
      grid.replaceChildren(fragment);if(reset)grid.scrollTop=0;
      count.textContent=visible.length+' / '+all.length+' 套配置';
      mark();
      if(!selected||!cards.has(selected.id)){
        const last=activeId()||prefs.selected;
        const next=visible.find(row=>row.id===last)||visible[0];
        if(next)show(next);
        else{
          token++;preview?.dispose();preview=null;selected=null;
          details.hidden=true;
        }
      }
    }
    for(const [id,title] of groups){
      const control=btn(title,null,()=>{mode=id;draw()});
      control.dataset.mode=id;filters.append(control);
    }
    versions.onchange=()=>show(pack.lookUp(versions.value));
    let timer;
    search.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>draw(),130)};
    version.onchange=()=>draw();
    grid.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
      const items=Array.from(cards.values()),at=items.indexOf(e.target.closest('button'));
      if(at<0)return;
      const columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[e.key];
      e.preventDefault();items[at+step]?.focus();
    });
    bar.append(search,version,filters);
    caption.append(name,star);
    details.append(stage,caption,meta,file,versions,motion,status,apply);
    main.append(grid,details);
    view.body.append(bar,main);
    view.foot.prepend(count,message);
    systemMotion?.addEventListener?.('change',motionChanged);
    SF.avatarPreview.onClose(view,()=>{
      systemMotion?.removeEventListener?.('change',motionChanged);
      closed=true;++token;clearTimeout(timer);
      observer.disconnect();preview?.dispose();
      for(const url of urls.values())URL.revokeObjectURL(url);
    });
    view.show(search);draw();
  }
  SF.assistantGallery={open,actions};
})(window.SF);
