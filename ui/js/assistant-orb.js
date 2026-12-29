/* Window-level assistant. The same chat controller, draft, references and
   event subscriptions move with the dialogue, never with a dock preset. */
(function(SF){
 'use strict';
 const {el,btn,field,label,note,row,modal,handle,read,save}=SF.lab;
 const prefKey='assistant.orb.v1';
 const prefs={diameter:46,opacity:80,snap:28,motion:1,style:'lumi',hotkey:'Ctrl+I',...read(prefKey,{})};
 // Adopt the new default once. Explicit custom models and later skin choices survive upgrades.
 if(!prefs.lumiAvailable&&prefs.style==='character')prefs.style='lumi';
 prefs.lumiAvailable=true;
 const holder=el('div','orb-root'),home=el('div','orb-home'),panel=el('section','orb-dialog'),dock=SF.dock;
 let ball,character,live,lumi,chat,shown=false,quick=false,anchor,pinned=false,returnFocus,quiet,clickTimer,dragged=false,previous,unread=false;
 const owner=()=>holder.ownerDocument;
 const resident=()=>!!SF.screens?.has('agent');
 const remember=()=>save(prefKey,prefs);
 const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
 const names={idle:'待机',thinking:'正在思考',stream:'正在回答',task:'执行任务',waiting:'等待确认',complete:'回答完成',error:'请求失败'};
 let phase='idle';
 function state(value){
   if(!names[value])return;
   if(value==='complete'&&phase==='error')return;
   phase=value;if(!ball)return;
   if(value==='complete'&&!shown)unread=true;
   live?.state(value);
   ball.dataset.state=value;ball.classList.toggle('unread',unread);
   ball.title='AI 助手 · '+names[value]+' · '+prefs.hotkey;
   ball.setAttribute('aria-label',ball.title);
   panel.querySelector('.orb-status').textContent=names[value];
 }
 function margins(style){
   if(style==='lumi')return {x:0,y:6,bottom:30};
   if(style!=='live2d')return {x:10,y:10,bottom:42};
   const {hOffset,vOffset}=SF.liveAssistant.options.display;
   return {x:hOffset,y:0,bottom:32+vOffset};
 }
 function place(){
   if(!ball)return;
   const w=owner().documentElement.clientWidth,h=owner().documentElement.clientHeight;
   const requested=prefs.style==='live2d',cfg=SF.liveAssistant?.options;
   const mobile=requested&&cfg&&!cfg.mobile.show&&/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
   ball.hidden=!!prefs.hidden||resident()||!!mobile;
   const level=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?0:prefs.motion;
   live?.update(requested&&!ball.hidden,level);
   const usingLumi=prefs.style==='lumi'||(requested&&live?.failed());
   if(lumi){
     const scaleLumi=Math.max(.1,Math.min(prefs.diameter/46,w/SF.lumi.width,(h-36)/SF.lumi.height));
     lumi.update(usingLumi&&!ball.hidden,level,SF.lumi.width*scaleLumi,SF.lumi.height*scaleLumi);
   }
   let style=usingLumi?'lumi':prefs.style;
   if((usingLumi&&!lumi?.ready())||(requested&&!usingLumi&&!live?.ready()))style='character';
   if(style==='character'&&!character)style='core';
   const packed=style==='live2d'&&SF.avatarPack.isPack(live?.current());
   ball.classList.toggle('avatar-packed',packed);
   const companion=['character','live2d','lumi'].includes(style),gap=margins(packed?'lumi':style);
   const {width:baseW,height:baseH}=style==='lumi'||packed?SF.lumi:cfg?.display||{width:120,height:300};
   const scale=Math.max(.1,Math.min(prefs.diameter/46,(w-2*gap.x)/baseW,(h-gap.y-gap.bottom)/baseH));
   const bw=companion?baseW*scale:prefs.diameter,bh=companion?baseH*scale:prefs.diameter;
   let left=gap.x+(prefs.x??1)*Math.max(0,w-bw-2*gap.x);
   const top=gap.y+(prefs.y??1)*Math.max(0,h-bh-gap.y-gap.bottom);
   // An edge-snapped assistant should not intercept the marker lane. Leave
   // saved coordinates and manually positioned or locked avatars untouched.
   if(!ball.hidden&&!prefs.positionLocked&&(prefs.x??1)===1){
     left=SF.mapRail?.clearance(owner(),left,top,bw,bh)??left;
   }
   Object.assign(ball.style,{left:left+'px',top:top+'px',width:bw+'px',height:bh+'px'});
   ball.style.setProperty('--orb-alpha',String(prefs.opacity/100));
   ball.dataset.style=style;ball.dataset.motion=String(prefs.motion);
   if(cfg)ball.style.setProperty('--live-hover',String(cfg.react.opacityOnHover));
   const corner=quick?anchor:null;
   if(resident()){panel.style.cssText='inset:0;width:100%;height:100%';return}
   if(panel.classList.contains('full')){panel.style.cssText='inset:8px;width:auto;height:auto';return}
   const width=clamp(quick?450:prefs.width||480,300,w-16),height=clamp(quick?353:prefs.height||630,210,h-18);
   const x=corner?.x??prefs.left??(companion?(left>w/2?left-width-8:left+bw+8):(left>w/2?left+bw-width:left));
   let y=corner?.y??prefs.top??(companion?top+bh-height:(top>h/2?top-height-8:top+bh+8));
   if(corner&&y+height>h&&y>height)y-=height+28;
   Object.assign(panel.style,{inset:'auto',left:clamp(x,8,w-width-8)+'px',top:clamp(y,8,h-height-8)+'px',width:width+'px',height:height+'px'});
 }
 function wake(){
   if(!ball)return;
   ball.classList.remove('quiet');clearTimeout(quiet);
   quiet=setTimeout(()=>{
     if(!shown&&!prefs.positionLocked&&!ball.matches(':hover')&&prefs.snap){
       prefs.x=(prefs.x??1)>.5?1:0;ball.classList.add('quiet');place();
     }
   },prefs.snap*1000);
 }
 function drag(node,kind){
   node.addEventListener('pointerdown',e=>{
     if(e.button!==0||(kind==='panel'&&e.target.closest('button,input,select')))return;
     if(kind==='ball'){
       e.preventDefault(); // Keep the source selection until open() captures it.
       if(prefs.positionLocked)return;
     }
     const moving=kind==='ball'?ball:panel;
     if(kind!=='ball'&&(resident()||pinned))return;
     const a=moving.getBoundingClientRect(),origin=[e.clientX,e.clientY];
     dragged=false;node.setPointerCapture(e.pointerId);
     node.onpointermove=v=>{
       const dx=v.clientX-origin[0],dy=v.clientY-origin[1];
       if(!dragged&&Math.hypot(dx,dy)<4)return;
       dragged=true;
       if(kind==='ball'){
         const gap=margins(ball.classList.contains('avatar-packed')?'lumi':ball.dataset.style);
         prefs.x=clamp((a.left+dx-gap.x)/Math.max(1,innerWidth-a.width-2*gap.x),0,1);
         prefs.y=clamp((a.top+dy-gap.y)/Math.max(1,innerHeight-a.height-gap.y-gap.bottom),0,1);
       }else if(kind==='resize'){
         quick=false;panel.classList.remove('quick');
         prefs.width=clamp(a.width+dx,336,innerWidth-16);prefs.height=clamp(a.height+dy,240,innerHeight-16);
         prefs.left=a.left;prefs.top=a.top;
       }else{
         prefs.left=a.left+dx;prefs.top=a.top+dy;if(quick)anchor={x:prefs.left,y:prefs.top};
       }
       place();
     };
     node.onlostpointercapture=()=>{node.onpointermove=null;if(dragged)remember();wake()};
   });
 }
 function open(options={}){
   if(!chat)return false;
   if(chat.parentElement!==panel)panel.insertBefore(chat,panel.lastChild);
   if(!shown&&!holder.contains(document.activeElement))returnFocus=document.activeElement;
   shown=true;unread=false;
   quick=!!options.quick&&!resident();anchor=options.anchor;
   panel.classList.toggle('quick',quick);panel.hidden=false;
   holder.hidden=false;chat.classList.remove('hidden');
   ball.setAttribute('aria-expanded','true');state(phase==='complete'?'idle':phase);place();
   if(resident())SF.screens.focus('agent');
   else document.dispatchEvent(new CustomEvent('sf:dock-panel-shown',{detail:{id:'agent'}}));
   return true;
 }
 function close(){
   if(!shown)return true;
   if(resident()){SF.screens.collapseAssistant();return true}
   shown=quick=false;panel.hidden=true;panel.classList.remove('quick','full');ball.setAttribute('aria-expanded','false');
   place();wake();
   if(returnFocus?.isConnected&&returnFocus.getClientRects().length)returnFocus.focus({preventScroll:true});
   returnFocus=null;return true;
 }
 async function desktop(){
   if(resident()){SF.screens.collect('agent');place();return}
   if(!SF.screens.can())throw Error('桌面常驻需要桌面应用窗口支持');
   open();await SF.screens.detach('agent');place();
 }
 function setVisible(on){
   if(!on&&resident())SF.screens.collect('agent');
   prefs.hidden=!on;if(!on)close();place();remember();
 }
 function settings(choice){
   const packed=SF.avatarPack.lookUp(live?.current());
   const selected=prefs.style==='lumi'&&!SF.avatarPack.hasLumi()?'character':prefs.style;
   const style=field('外观',choice==='live2d'?'live2d':selected,[['live2d',packed?'预载 · '+packed.name:'Live2D · 本地模型'],...SF.assistantMenu.skins.filter(([id])=>id!=='lumi'||lumi?.ready()||SF.avatarPack.hasLumi())]);
   const diameter=field('尺寸基准（46 为原始大小）',prefs.diameter,null,{type:'number',min:30,max:92});
   const opacity=field('透明度（%）',prefs.opacity,null,{type:'number',min:25,max:100});
   const delay=field('闲置吸附（秒，0 关闭）',prefs.snap,null,{type:'number',min:0,max:1800});
   const motion=field('动效强度',prefs.motion,[['0','关闭'],['1','柔和'],['2','增强']]);
   const key=field('快速提问',prefs.hotkey,[['Ctrl+I','Ctrl+I · Markdown 中用 Ctrl+Shift+I'],['Ctrl+Shift+I','Ctrl+Shift+I'],['Alt+I','Alt+I'],['off','关闭']]);
   const hidden=field('隐藏悬浮球',!!prefs.hidden,null,{type:'checkbox'});
   const upload=field('自定义 PNG、WebP 或 GIF 图片','',null,{type:'file',accept:'image/png,image/webp,image/gif'});
   const archive=field('模型 ZIP','',null,{type:'file',accept:'.zip'}),
     folder=field('或选择模型目录','',null,{type:'file',webkitdirectory:true,multiple:true});
   const current=note('选择包含 .model.json、.moc 和贴图的 Cubism 2 模型。');
   const privacy=note('预载模型可直接离线使用。另行导入的模型首次启用时需从 unpkg.com 获取并校验 L2Dwidget 3.1.4，模型文件保存在本机。');
   const imports=el('div','orb-import');
   const erase=btn('清除本地模型和运行库',null,handle(async()=>{
     if(!owner().defaultView.confirm('清除本机导入的 Live2D 模型和缓存的运行库？预载包、原始文件和对话记录不受影响。'))return;
     await SF.assistantModel.clear();
     erase.hidden=true;
     if(prefs.style==='live2d'&&!SF.avatarPack.isPack(live?.current())){prefs.style='lumi';remember();place()}
     current.textContent='模型缓存已清除';
     style.value=SF.avatarPack.hasLumi()?'lumi':'character';style.onchange();
   }));
   erase.hidden=true;
   imports.append(current,label(archive),label(folder),privacy,erase);
   archive.onchange=()=>{if(archive.files.length)folder.value=''};
   folder.onchange=()=>{if(folder.files.length)archive.value=''};
   style.onchange=()=>{imports.hidden=style.value!=='live2d';upload.parentElement.hidden=style.value==='live2d'};
   const dialog=modal('助手外观和快捷键',{submit:async()=>{
     if(style.value==='live2d'){
       if(!live)throw Error('Live2D 组件未载入，请重新打开应用');
       const files=archive.files.length?archive.files:folder.files;
       if(files.length||!live.ready()){
         current.textContent='正在校验资源并等待模型首帧…';
         try{await live.load(files)}
         catch(e){current.textContent='未更改已有模型。';throw e}
       }
     }
     const file=upload.files[0];
     if(file&&style.value!=='live2d'){
       if(file.size>1024*1024||!['image/png','image/webp','image/gif'].includes(file.type))throw Error('请选择不超过 1 MiB 的 PNG、WebP 或 GIF');
       const reader=new FileReader();
       prefs.image=await new Promise((ok,no)=>{reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(file)});
       style.value='custom';
     }
     if(style.value==='custom'&&!prefs.image)throw Error('请先选择本地图片');
     Object.assign(prefs,{diameter:clamp(+diameter.value,30,92),opacity:clamp(+opacity.value,25,100),snap:clamp(+delay.value,0,1800),style:style.value,motion:+motion.value,hotkey:key.value});
     updateIcon();setVisible(!hidden.checked);state(phase);wake();
   }});
   dialog.body.append(row(label(style),label(motion)),row(label(diameter),label(opacity)),label(delay),label(key),label(upload),imports,label(hidden),
     note('仅控制助手的显示范围。不会捕获其他窗口内容，也不会自动发送引用。'));
   style.onchange();
   if(window.indexedDB)SF.assistantModel?.list().then(data=>{
     erase.hidden=!data.items.length;
     const last=data.items.find(item=>item.id===data.active);
     if(last&&!archive.files.length&&!folder.files.length)current.textContent='上次使用 · '+last.name+'　导入新模型将保留原模型。';
   }).catch(()=>{});
   dialog.show(style);
 }
 function updateIcon(){
   const img=ball.querySelector('img');
   img.hidden=!(prefs.style==='custom'&&/^data:image\/(png|webp|gif);base64,/.test(prefs.image||''));
   if(!img.hidden)img.src=prefs.image;
 }
 function ask(data,prompt='',at){
   if(!chat)return;
   const source=owner().activeElement;
   if(!holder.contains(source))returnFocus=source;
   SF.agent.open();
   if(at)open({quick:true,anchor:at});
   if(data?.text?.trim())SF.agent.stage(data);
   if(prompt)SF.agent.fill(prompt);
   chat.querySelector('#agent-input').focus();
 }
 function capture(){
   const code=SF.appActions?.codeState?.(),selection=window.getSelection(),active=document.activeElement;
   if(code&&code.host.selectionStart!==code.host.selectionEnd&&
      (active===code.host||active?.closest('#workspace'))){
     const from=code.host.selectionStart,to=code.host.selectionEnd;
     return {path:code.path,text:code.value.slice(from,to),kind:'code',selection:true,temporary:code.remote||code.temp,
       hit:{kind:'hdl',line:code.value.slice(0,from).split('\n').length,column:from-code.value.lastIndexOf('\n',from-1)-1,width:to-from}};
   }
   if(active?.matches('textarea,input')&&active.selectionEnd>active.selectionStart&&active.type!=='password'){
     return {path:SF.appActions.activeDocument(),text:active.value.slice(active.selectionStart,active.selectionEnd),selection:true};
   }
   if(selection&&!selection.isCollapsed){
     const page=selection.anchorNode?.parentElement?.closest('[data-page]')?.dataset.page;
     return {text:selection.toString(),selection:true,path:SF.appActions.activeDocument(),hit:page?{kind:'pdf',page:Number(page)}:null};
   }
   return null;
 }
 function quickAsk(){
   const data=capture(),box=window.getSelection()?.rangeCount?window.getSelection().getRangeAt(0).getBoundingClientRect():null;
   const rect=box?.width?box:document.activeElement?.getBoundingClientRect();
   ask(data,'',data?{x:rect?.left||innerWidth*.4,y:(rect?.bottom||innerHeight*.4)+8}:null);
 }
 function keydown(e){
   if(e.defaultPrevented||e.isComposing||e.target.closest?.('dialog,.xterm'))return;
   if(e.key==='Escape'&&shown){
     if(chat.querySelector('.agent-settings:not(.hidden),.agent-skills:not(.hidden),.agent-sessions:not(.hidden)'))return;
     if(quick||holder.contains(e.target)){close();e.preventDefault();e.stopPropagation()}return;
   }
   if(e.key.toLowerCase()!=='i'||e.target.closest?.('#agent-panel,input:not(#code-source)'))return;
   const key=(e.altKey?'Alt+':'')+(e.ctrlKey||e.metaKey?'Ctrl+':'')+(e.shiftKey?'Shift+':'')+'I';
   const md=e.target.closest?.('#doc,#source,.md-source-editor')||document.body.classList.contains('kind-md')&&e.target.closest?.('#workspace');
   if(key!==(md&&prefs.hotkey==='Ctrl+I'?'Ctrl+Shift+I':prefs.hotkey))return;
   e.preventDefault();e.stopPropagation();quickAsk();
 }
 function waveData(sig){
   const w=SF.scope.info(),names=sig?[sig.name]:SF.scope.names();
   const cursors=SF.measures?.book?.()?.order?.()||[];
   const text=[w.name,names.join('\n'),'当前刻度 '+SF.scope.cursor()+' · '+w.unit,...cursors.map(c=>c.id+' '+String(c.t))].join('\n');
   return {title:'波形 · '+(names[0]||w.name),text,kind:'wave',temporary:true};
 }
 function suggestions(kind,ref){
   const choices={code:['解释 RTL','检查潜在问题','生成 Testbench','生成 SVA','分析时钟域'],pdf:['解释选区','翻译选区','分析电路连接','提取器件参数','查找相关设计'],
     wave:['分析时序','检查握手','查找异常跳变','结合 RTL 解释波形'],log:['解释编译错误','分析 UVM_ERROR','提出修复建议','对比运行输出']};
   return (choices[kind]||[]).map((s,i)=>({id:'assistant.'+kind+i,label:s,glyph:'agent',action:handle(async()=>{
     const data=typeof ref==='function'?await ref():ref;
     if(!data?.text)throw Error('请先选择要引用的内容');
     ask(data,s+'。');
   })}));
 }
 function group(target){
   const code=target.closest('#code-source,.code-editor,.code-shell,#workspace')&&SF.appActions?.codeState?.();
   const pdf=target.closest('.textLayer,.pdf-frame,.pdf-page,#viewer-pane')&&document.body.classList.contains('kind-pdf');
   if(!code&&!pdf)return;
   const selected=capture();
   return suggestions(code?'code':'pdf',()=>selected||SF.appActions.assistantSource('current'));
 }
 function build(){
   chat=document.getElementById('agent-panel');if(!chat)return;
   holder.id='assistant-float';home.append(holder);document.body.append(home);
   ball=btn('AI 助手',null,()=>{},'assistant-ball');ball.id='assistant-ball';ball.dataset.ownContextMenu='';ball.textContent='';
   ball.innerHTML='<span class="orb-core"><i></i><b></b></span><span class="orb-ring"></span><span class="orb-dot"></span><img hidden alt="">';
   try{character=SF.createCompanion?.(ball)}catch(error){console.warn('Companion unavailable',error)}
   live=SF.liveAssistant?.attach(ball,place);
   lumi=SF.lumi?.attach(ball,place);
   ball.addEventListener('click',()=>{
     if(dragged){dragged=false;return}
     lumi?.play('hop');
     clearTimeout(clickTimer);clickTimer=setTimeout(()=>shown?close():SF.agent.open(),200);
   });
   ball.ondblclick=()=>{clearTimeout(clickTimer);SF.agent.open();SF.agent.newSession()};
   ball.onmouseenter=wake;
   SF.assistantMenu.attach(ball,{prefs,live,lumi,settings,desktop,
     toggle:()=>shown?close():SF.agent.open(),hide:()=>setVisible(false),
     refresh(){updateIcon();remember();state(phase);place();wake()}
   });
   let treeFile='';
   document.addEventListener('dragstart',e=>{
     const t=e.target.closest?.('.tree-row[data-dir="0"]');treeFile=t?.dataset.path||'';
     if(treeFile)e.dataTransfer.setData('text/x-digwriter-ref','file');
   },true);
   document.addEventListener('dragend',()=>{treeFile=''},true);
   for(const type of ['dragover','drop'])ball.addEventListener(type,handle(async e=>{
     e.preventDefault();e.stopPropagation();
     if(type==='dragover'){e.dataTransfer.dropEffect='copy';return}
     const files=Array.from(e.dataTransfer.files);
     if(treeFile&&e.dataTransfer.getData('text/x-digwriter-ref')==='file'){
       const path=treeFile;treeFile='';
       if(!/\.(svh?|vh?|md|txt|vhd|vhdl|log|py|tcl|xdc|sdc|c|h|cpp|csv|json|mk)$/i.test(path)&&!SF.codeStyle.makefile(path))throw Error('请选择文本文件，PDF 请选中页面文字引用');
       let text=SF.appActions.searchBuffers().get(path);
       if(text==null&&SF.remoteWorkspace.owns(path)){
         const {m,p}=SF.remoteWorkspace.resolve(path);
         text=SF.appActions.remoteOverlay(m.sessionId,p)??(await SF.api.sshReadFile(m.sessionId,p)).content;
       }else if(text==null)text=await SF.api.readTextFile(path);
       ask({path,text,temporary:SF.remoteWorkspace.owns(path)});
     }else if(files.length){
       for(const file of files){
         if(!/\.(?:svh?|vh?|vhd|vhdl|md|txt|c|h|cpp|py|log|tcl|json|csv|xdc|sdc|mk)$/i.test(file.name)&&file.name!=='Makefile')throw Error('请拖入文本文件，PDF 请选中页面文字引用');
         ask({title:file.name,temporary:true,text:await file.text()});
       }
     }else if(e.dataTransfer.getData('application/x-digwriter-wave'))ask(waveData({name:e.dataTransfer.getData('application/x-digwriter-wave')}));
     else ask({title:'拖入选区',text:e.dataTransfer.getData('text/plain'),temporary:true});
   }));
   const header=el('header','orb-bar');
   function control(title,icon,fn){return btn(title,icon,handle(fn),'orb-command')}
   const status=el('span','orb-status','待机');
   const pin=control('固定位置','pin',()=>{pinned=!pinned;pin.setAttribute('aria-pressed',String(pinned));panel.classList.toggle('pinned',pinned)});
   const full=btn('完整对话',null,()=>{quick=false;panel.classList.remove('quick');place()},'orb-continue');
   header.append(el('strong','','DigWriter AI'),status,full,pin,
     control('桌面常驻 / 返回应用','window',desktop),
     control('最大化或还原','expand',()=>{if(resident())SF.screens.maxAssistant();else{panel.classList.toggle('full');place()}}),
     control('外观设置','settings',settings),control('收起','downSmall',close));
   const grip=el('div','orb-resize');
   panel.append(header,chat,grip);panel.hidden=true;
   holder.append(ball,panel);drag(ball,'ball');drag(header,'panel');drag(grip,'resize');
   window.addEventListener('resize',place);
   window.addEventListener('keydown',keydown,true);
   document.addEventListener('pointerdown',e=>{if(quick&&!pinned&&!holder.contains(e.target)&&!e.target.closest('dialog'))close()},true);
   updateIcon();state('idle');place();wake();
 }
 function dropSignal(event,sig){
   if(!sig||ball.hidden||event.type!=='pointerup'||owner()!==event.target.ownerDocument)return false;
   const p=ball.getBoundingClientRect();
   if(event.clientX<p.left||event.clientX>p.right||event.clientY<p.top||event.clientY>p.bottom)return false;
   if(!ball.contains(owner().elementFromPoint(event.clientX,event.clientY)))return false;
   ask(waveData(sig));return true;
 }
 SF.orb={place,open,close,dropSignal,settings,ask,quickAsk,group,suggestions,waveData,desktop,state,visible:()=>shown,enabled:()=>!prefs.hidden,
   toggleVisible:()=>setVisible(!!prefs.hidden),slot:()=>({host:home,body:home,title:'DigWriter AI',close:()=>{}}),
   rehome(){home.append(holder);if(chat&&chat.parentElement!==panel)panel.insertBefore(chat,panel.lastChild);place()},inWindow(win,signal){win.addEventListener('keydown',keydown,{capture:true,signal});place()}};
 document.addEventListener('DOMContentLoaded',build);
})(window.SF);
