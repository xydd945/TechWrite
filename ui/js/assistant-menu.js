/* Dedicated avatar menu. Commands run through the workbench action menu so
   keyboard navigation, dismissal and focus restoration match other surfaces. */
(function(SF){
  'use strict';
  const {btn,el,field,label,note,modal,handle}=SF.lab;
  const skins=[['core','灵核'],['lumi','Lumi (New)'],['custom','自定义图片']];
  function attach(ball,controls){
    const {prefs,live,lumi,settings,refresh,desktop,toggle,hide,motionState,toggleMotion,systemMotion}=controls;
    const library=SF.assistantModel;
    const activeId=()=>ball.dataset.style==='live2d'?live?.current():null;
    const setStyle=style=>{prefs.style=style;refresh()};
    const pack=SF.avatarPack;
    let switching=false,installed;
    function openPack(){
      return SF.assistantGallery.open({activeId,useModel,motionState,systemMotion});
    }
    // Read metadata while idle. Opening the app never starts 252 renderers.
    const init=()=>pack.catalog().then(result=>{installed=result}).catch(()=>{});
    if(window.requestIdleCallback)window.requestIdleCallback(init,{timeout:2500});else setTimeout(init,1200);
    async function useModel(id,prepared){
      if(id===activeId())return;
      if(switching)throw Error('正在切换模型，请稍候');
      switching=true;ball.setAttribute('aria-busy','true');
      try{
        if(prepared)await live.apply(prepared);else await live.load(null,id);
        setStyle('live2d');
      }finally{
        switching=false;ball.removeAttribute('aria-busy');
      }
    }
    function manage(showIndex=false){
      const view=modal('精灵模型库',{wide:true});
      view.dialog.classList.add('av-manager');
      const source=SF.avatarCatalog.browse();
      const tabs=el('div','avatar-catalog-head');
      const localTab=btn('本地模型',null,()=>changeTab(false));
      const indexTab=btn(installed?'预载模型库 · '+installed.rows.length:'imuncle/live2d',null,handle(()=>{
        if(installed){view.close();return openPack()}
        changeTab(true);
      }));
      const info=note('此页预载目录信息，不含角色资源。同路径只表示配置位置匹配。选择完整的目录或 ZIP 即可预览。');
      tabs.append(localTab,indexTab);
      const search=field('查找模型','',null,{type:'search',placeholder:'搜索名称或文件名'});
      const list=el('div','avatar-catalog'),summary=note('');
      const add=btn('导入模型…',null,()=>{view.close();settings('live2d')});
      const header=el('div','avatar-catalog-head');
      let records=[],browsing=false,selected=null,suspended=false;
      const batch=btn('批量导入…',null,()=>{
        suspended=true;preview.clear();selected=null;
        SF.avatarCatalog.batch(async()=>{changeTab(false);await load()},{
          motionState,systemMotion,resume(){suspended=false;draw()}
        });
      });
      const layout=el('div','av-library-main');
      const apply=btn('使用此模型',null,handle(async()=>{
        const bundle=preview.value();
        if(!bundle||bundle.id!==selected||switching)return;
        await SF.avatarPreview.during(view,apply,'正在切换模型…',()=>useModel(selected,bundle));
        await load();
      }),'wb-accent');
      function update(bundle){
        const active=!!selected&&selected===activeId();
        apply.textContent=active?'正在使用':'使用此模型';
        apply.setAttribute('aria-label',apply.textContent);apply.title=apply.textContent;
        apply.disabled=!bundle||bundle.id!==selected||active;
      }
      const preview=SF.avatarPreview.create(view,{motionState,systemMotion,onChange:update});
      preview.root.append(apply);
      function inspect(item){
        for(const row of list.children){
          const on=!!item&&row.dataset.localId===item.id;
          row.classList.toggle('previewing',on);
          row.querySelector('button.avatar-info')?.setAttribute('aria-pressed',String(on));
        }
        if(!item||suspended){
          selected=null;
          preview.clear(records.length?'选择模型预览':'导入后可在这里预览');
        }else if(selected!==item.id){
          selected=item.id;
          preview.show({id:item.id,name:item.name});
        }else{
          const title=preview.root.querySelector('strong');
          title.title=title.textContent=item.name;update(preview.value());
        }
      }
      header.append(search,add,batch);
      layout.append(list,preview.root);
      view.body.append(tabs,header,source.bar,info,layout,summary);
      function changeTab(index){
        browsing=index;list.scrollTop=0;
        indexTab.setAttribute('aria-pressed',String(index));localTab.setAttribute('aria-pressed',String(!index));
        source.bar.hidden=info.hidden=!index;
        preview.root.hidden=index;layout.classList.toggle('browsing',index);
        if(index){selected=null;preview.clear()}
        search.value='';search.placeholder=index?'查找目录、名称或配置文件…':'搜索名称或文件名';
        if(index)source.load(draw);
        draw();search.focus();
      }
      source.version.onchange=source.matches.onchange=draw;
      const load=handle(async()=>{records=(await library.list()).items;draw()});
      function edit(item){
        const input=field('模型名称',item.name,null,{maxLength:64});
        const dialog=modal('重命名模型',{submit:async()=>{
          await library.rename(item.id,input.value);search.value='';await load();
        }});
        dialog.body.append(label(input));dialog.show(input);input.select();
      }
      async function remove(item){
        if(!ball.ownerDocument.defaultView.confirm('从本机移除「'+item.name+'」？原始模型文件不受影响。'))return;
        const active=item.id===activeId();
        await library.remove(item.id);
        if(active)setStyle('core');
        await load();
      }
      function draw(){
        list.replaceChildren();
        const keyword=search.value.trim().toLowerCase();
        if(browsing){source.draw(list,summary,keyword,records);return}
        const found=records.filter(r=>(r.name+' '+r.file+' '+(r.origin||'')).toLowerCase().includes(keyword));
        const mb=SF.avatarPreview.mb;
        summary.textContent=records.length+' 个本地模型 · 资源 '+mb(records.reduce((s,r)=>s+r.bytes,0));
        if(!found.length)list.append(note(keyword?'没有匹配的模型':'导入模型后，即可从精灵右键菜单直接切换。'));
        for(const item of found){
          const row=el('div','avatar-entry'),info=btn('预览 '+item.name,null,()=>inspect(item),'avatar-info');
          row.dataset.localId=item.id;info.title=item.origin||item.file;
          const active=item.id===activeId();
          row.classList.toggle('active',active);
          info.replaceChildren(el('strong','',item.name+(active?' · 使用中':'')),el('small','','Cubism '+(item.version||2)+' · '+item.file+' · '+mb(item.bytes)));
          row.append(info,btn('重命名','edit',()=>edit(item)),btn('移除','trash',handle(()=>remove(item))));
          list.append(row);
        }
        inspect(found.find(r=>r.id===selected)||found.find(r=>r.id===activeId())||found[0]);
      }
      search.oninput=()=>{list.scrollTop=0;draw()};view.show(search);changeTab(showIndex);load();
    }
    async function menu(event){
      event.preventDefault();event.stopPropagation();
      const {clientX:x,clientY:y}=event;
      const records=window.indexedDB?(await library.list().catch(()=>({items:[]}))).items:[];
      if(ball.hidden||!ball.isConnected)return;
      if(!installed)try{installed=await pack.catalog()}catch(error){SF.toast(String(error?.message||error))}
      const active=activeId(),currentPack=pack.lookUp(active),motion=motionState();
      const actionModel=currentPack||live?.actions?.();
      const builtin=skins.filter(([id])=>id==='core'||id==='custom'&&prefs.image);
      const item=(id,label,glyph,action,extra={})=>({id:'assistant.'+id,label,glyph,action:handle(action),...extra});
      const importModel=item('live2d','导入 Live2D 模型…','down',()=>settings('live2d'));
      const gallery=item('catalog','预载模型库…','figures',openPack,{count:installed?.rows.length});
      const packed=pack.switchList();
      const available=records.length+(installed?.rows.length||0);
      const missing=item('packHelp','加载预载模型包…','files',()=>{
        const help=modal('加载预载 Live2D 模型',{text:'Windows 安装版已含五个预载角色和 Lumi。缺少内置资源时，可重装修复。'});
        help.body.append(note('把本机的 DigWriter-Avatars.dwpack 放到 dig-writer.exe 旁，可供便携版直接使用。若安装版已有同名个人包，将优先使用个人包。'));
        help.show();
      });
      const choices=[
        {title:'预载 Live2D',items:installed?[
          ...packed.map(r=>item('pack.'+r.id,r.name,'agent',()=>useModel(r.id),{checked:r.id===active,title:r.config})),
          ...(installed.rows.length>packed.length?[gallery]:[])
        ]:[missing]},
        {title:'本地 Live2D',items:records.map(r=>item('model.'+r.id,r.name,'agent',()=>useModel(r.id),{checked:r.id===active,title:r.file}))},
        ...(installed?.lumi!=null?[{title:'本机模型',items:[item('style.lumi','Lumi (New)','agent',()=>setStyle('lumi'),{checked:ball.dataset.style==='lumi'})]}]:[]),
        {title:'内置外观',items:builtin.map(([id,name])=>item('style.'+id,name,'agent',()=>setStyle(id),{checked:ball.dataset.style===id}))}
      ];
      const current=currentPack?.name||records.find(r=>r.id===active)?.name||builtin.find(([id])=>id===ball.dataset.style)?.[1]||(ball.dataset.style==='lumi'?'Lumi (New)':'灵核');
      const groups=[
        {title:'AI 精灵 · '+current,glyph:'agent',items:[
          item('open',SF.orb.visible()?'收起对话':'打开完整对话','agent',toggle),
          item('engineering','工程助手…','code',()=>SF.engineering.open('skills',ball.ownerDocument)),
          item('new','新会话','plus',()=>{SF.agent.open();SF.agent.newSession()})
        ]},
        {items:[
          {id:'assistant.switch',label:'切换模型',glyph:'figures',childrenGroups:choices,count:available},
          ...(installed?[gallery]:[]),
          importModel,item('library','管理模型…','files',()=>manage()),
          ...(!installed?[item('catalog','模型目录…','outline',()=>manage(true))]:[])
        ]},
        {items:[
          ...(actionModel?[{id:'assistant.packActions',label:'模型动作',glyph:'run',
            disabled:!motion.level,reason:motion.reason,
            children:[item('gesture','点头','agent',()=>live.play('click',0)),...SF.assistantGallery.actions(actionModel).map((a,i)=>
              item('action.'+i,a.label,'run',()=>live.play(a.type,a.index),{title:a.title}))]}]:[]),
          ...(currentPack?[item('favorite',pack.saved().favorites?.includes(active)?'取消收藏':'收藏当前模型','pin',()=>pack.favorite(active))]:[]),
          ...(ball.dataset.style==='lumi'?[{id:'assistant.actions',label:'Lumi 动作',glyph:'agent',
            disabled:!motion.level,reason:motion.reason,
            title:motion.reason||'选择 Lumi 表情和动作',
            children:[['nod','点头'],['tilt','歪头'],['breeze','微风'],['hop','轻跳'],['talk','说话']].map(([id,text])=>
              item('lumi.'+id,text,'run',()=>lumi.play(id)))}]:[]),
          item('motion',motion.level?'暂停动效':systemMotion?.matches?'开启动效（仅精灵）':'恢复动效',motion.level?'pause':'run',()=>{
            toggleMotion();refresh();
          },{title:motion.reason||'暂停待机动作和视线跟随',hint:motion.limited?'系统已减弱动态':''}),
          item('lock','锁定精灵位置','lock',()=>{prefs.positionLocked=!prefs.positionLocked;refresh()},{checked:!!prefs.positionLocked}),
          item('reset','恢复右下角位置','locate',()=>{
            delete prefs.x;delete prefs.y;refresh();
          },{disabled:!!prefs.positionLocked,title:prefs.positionLocked?'请先解除位置锁定':''}),
          item('float','桌面常驻','window',desktop),
          item('config','外观和快捷键…','settings',()=>settings()),
          item('hide','隐藏精灵','close',hide,{hint:'可从「视图」菜单重新显示'})
        ]}
      ];
      const root=el('div','dw-menu');root.setAttribute('aria-label','AI 精灵菜单');
      ball.ownerDocument.body.append(root);
      SF.actionMenu.show({root,x,y,zone:'assistant',trigger:ball,groups,onClose:()=>root.remove()});
    }
    ball.oncontextmenu=handle(menu);
  }
  SF.assistantMenu={attach,skins};
})(window.SF);
