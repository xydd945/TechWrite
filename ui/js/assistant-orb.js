/* Window-level assistant. The same chat controller, draft, references and
   event subscriptions move with the dialogue, never with a dock preset. */
(function(SF){
 'use strict';
 const {el,btn,field,label,note,row,modal,handle,read,save}=SF.lab;
 const bounds=SF.assistantBounds;
 let fixed=null,side=null,activeDrag='';
 const prefKey='assistant.orb.v1';
 const prefs={diameter:46,snap:28,motion:1,style:'auto',hotkey:'Ctrl+I',...read(prefKey,{})};
 // Migrate retired skins and the former default. Never discard an imported
 // model, a custom picture, a user-selected orb or a later explicit choice.
 if(!['core','live2d','custom','auto','lumi'].includes(prefs.style)||
    prefs.style==='lumi'&&!prefs.liveDefault)prefs.style='auto';
 prefs.liveDefault=true;
 delete prefs.left;delete prefs.top;delete prefs.opacity;
 let defaultId=null;
 const holder=el('div','orb-root'),home=el('div','orb-home'),panel=el('section','orb-dialog'),dock=SF.dock;
 let ball,live,lumi,chat,shown=false,quick=false,anchor,pinned=false,returnFocus,quiet,clickTimer,dragged=false,previous,unread=false;
 const owner=()=>holder.ownerDocument;
 const resident=()=>!!SF.screens?.has('agent');
 const remember=()=>save(prefKey,prefs);
 const systemMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 const strength=value=>Number(value)===2?2:1;
 // Legacy motion=0 was an explicit user pause. All other existing profiles
 // retain the system's accessibility preference until the user opts in.
 prefs.motion=Number(prefs.motion)===0?0:strength(prefs.motion);
 function motionState(){
   const policy=!prefs.motion?'off':prefs.alwaysAnimate?'always':'system';
   const limited=policy==='system'&&!!systemMotion?.matches;
   const level=limited?0:prefs.motion;
   const reason=limited?'系统已启用“减少动态效果”':!level?'精灵动效已关闭':'';
   return {policy,limited,level,reason};
 }
 function toggleMotion(){
   if(motionState().level){
     prefs.lastMotion=prefs.motion;prefs.motion=0;
   }else{
     if(systemMotion?.matches)prefs.alwaysAnimate=true;
     prefs.motion=strength(prefs.motion||prefs.lastMotion);
   }
 }
 function syncMotion(){
   if(!ball)return;
   place();state(phase);
 }
 systemMotion?.addEventListener?.('change',syncMotion);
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
   ball.title=['AI 助手',names[value],prefs.hotkey,motionState().reason].filter(Boolean).join(' · ');
   ball.setAttribute('aria-label',ball.title);
   panel.querySelector('.orb-status').textContent=names[value];
 }
 function margins(style){
   if(style==='lumi')return {x:0,y:6,bottom:30};
   if(style!=='live2d')return {x:10,y:10,bottom:42};
   const {hOffset,vOffset}=SF.liveAssistant.options.display;
   return {x:hOffset,y:0,bottom:32+vOffset};
 }
 // The dock and the assistant have independent layout. Observe only fixed
 // action strips, not the contents of virtualized rows or document pages.
 const keepClear=new Set();
 let placementFrame=0;
 function placeSoon(){
   if(placementFrame)return;
   placementFrame=requestAnimationFrame(()=>{placementFrame=0;place()});
 }
 const reserveObserver=window.ResizeObserver&&new ResizeObserver(placeSoon);
 function reserve(target,signal){
   if(!target||keepClear.has(target)||signal?.aborted)return;
   keepClear.add(target);reserveObserver?.observe(target);placeSoon();
   signal?.addEventListener('abort',()=>{
     reserveObserver?.unobserve(target);keepClear.delete(target);placeSoon();
   },{once:true});
 }
 function place(){
   if(!ball)return;
   const w=owner().documentElement.clientWidth,h=owner().documentElement.clientHeight;
   const automatic=prefs.style==='auto';
   const requested=prefs.style==='live2d'||automatic&&!!defaultId,cfg=SF.liveAssistant?.options;
   const mobile=requested&&cfg&&!cfg.mobile.show&&/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
   ball.hidden=!!prefs.hidden||resident()||!!mobile;
   const {level,policy}=motionState();
   holder.dataset.motionPolicy=policy;
   live?.update(requested&&!ball.hidden,level,automatic?defaultId:null);
   const usingLumi=prefs.style==='lumi';
   if(lumi){
     const scaleLumi=Math.max(.1,Math.min(prefs.diameter/46,w/SF.lumi.width,(h-36)/SF.lumi.height));
     lumi.update(usingLumi&&!ball.hidden,level,SF.lumi.width*scaleLumi,SF.lumi.height*scaleLumi);
   }
   const style=requested&&live?.ready()?'live2d':usingLumi&&lumi?.ready()?'lumi':
     prefs.style==='custom'&&prefs.image?'custom':'core';
   const packed=style==='live2d'&&live?.fitted();
   ball.classList.toggle('avatar-packed',packed);
   const companion=style==='live2d'||style==='lumi',gap=margins(packed?'lumi':style);
   const {width:baseW,height:baseH}=style==='lumi'||packed?SF.lumi:cfg?.display||{width:120,height:300};
   const scale=Math.max(.1,Math.min(prefs.diameter/46,(w-2*gap.x)/baseW,(h-gap.y-gap.bottom)/baseH));
   const bw=companion?baseW*scale:prefs.diameter,bh=companion?baseH*scale:prefs.diameter;
   let left=gap.x+(prefs.x??1)*Math.max(0,w-bw-2*gap.x);
   let top=gap.y+(prefs.y??1)*Math.max(0,h-bh-gap.y-gap.bottom);
   // An edge-snapped assistant should not intercept the marker lane. Leave
   // saved coordinates and manually positioned or locked avatars untouched.
   if(!ball.hidden&&!prefs.positionLocked&&!activeDrag&&!(shown&&prefs.offset)&&(prefs.x??1)===1){
     left=SF.mapRail?.clearance(owner(),left,top,bw,bh)??left;
     if((prefs.y??1)===1){
       const boxes=[];
       for(const target of keepClear){
         if(!target.isConnected||target.ownerDocument!==owner()||target.closest('[hidden],[inert]')||
            target.checkVisibility?.({visibilityProperty:true})===false)continue;
         const rect=target.getBoundingClientRect();
         if(rect.width&&rect.height)boxes.push(rect);
       }
       top=bounds.aboveControls(left,top,bw,bh,boxes,gap.y);
     }
   }
   Object.assign(ball.style,{left:left+'px',top:top+'px',width:bw+'px',height:bh+'px'});
   ball.dataset.style=style;ball.dataset.motion=String(level);
   if(resident()){panel.style.cssText='inset:0;width:100%;height:100%';return}
   if(panel.classList.contains('full')){panel.style.cssText='inset:8px;width:auto;height:auto';return}
   if(activeDrag&&activeDrag!=='ball')return;
   const size={width:quick?450:prefs.width||496,height:quick?353:prefs.height||610};
   const orb={left,top,width:bw,height:bh};
   if(pinned&&fixed){
     drawPanel(bounds.fit(w,h,fixed));return;
   }
   if(quick&&anchor){
     const y=anchor.y+size.height>h&&anchor.y>size.height?anchor.y-size.height-28:anchor.y;
     drawPanel(bounds.fit(w,h,{...size,left:anchor.x,top:y}));return;
   }
   if(prefs.offset){
     const rect=bounds.fit(w,h,{left:left+prefs.offset.x,top:top+prefs.offset.y,...size});
     if(rect.left+rect.width<=left||rect.left>=left+bw||rect.top+rect.height<=top||rect.top>=top+bh){
       drawPanel(rect);return;
     }
   }
   const box=bounds.attach(w,h,orb,size,{side});
   side=box.side;drawPanel(box);
 }
 function drawPanel({left,top,width,height}){
   Object.assign(panel.style,{inset:'auto',left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
 }
 function wake(){
   if(!ball)return;
   clearTimeout(quiet);
   quiet=setTimeout(()=>{
     if(!shown&&!prefs.positionLocked&&!ball.matches(':hover')&&prefs.snap){
       prefs.x=(prefs.x??1)>.5?1:0;place();
     }
   },prefs.snap*1000);
 }
 function drag(node,kind){
   node.addEventListener('pointerdown',e=>{
     if(e.button!==0||activeDrag||kind==='panel'&&e.target.closest('button,input,select'))return;
     const edge=kind==='resize'?e.target.closest('[data-edge]')?.dataset.edge:'';
     if(kind==='resize'&&!edge)return;
     if(kind!=='ball'&&(resident()||panel.classList.contains('full')||kind==='panel'&&pinned))return;
     e.preventDefault();
     dragged=false;
     if(kind==='ball'&&prefs.positionLocked)return;
     const moving=kind==='ball'?ball:panel,doc=owner();
     const a=moving.getBoundingClientRect(),startX=e.clientX,startY=e.clientY;
     const b=ball.getBoundingClientRect(),w=doc.documentElement.clientWidth,h=doc.documentElement.clientHeight;
     const gap=margins(ball.classList.contains('avatar-packed')?'lumi':ball.dataset.style);
     let frame=0,last=null,box,orb=b;
     function position(left,top){
       prefs.x=clamp((left-gap.x)/Math.max(1,w-b.width-2*gap.x),0,1);
       prefs.y=clamp((top-gap.y)/Math.max(1,h-b.height-gap.y-gap.bottom),0,1);
     }
     activeDrag=kind;
     node.setPointerCapture(e.pointerId);
     function update(){
       frame=0;
       if(!last)return;
       const dx=last.clientX-startX,dy=last.clientY-startY;
       if(kind==='ball'){
         position(a.left+dx,a.top+dy);
         if(quick&&!pinned){quick=false;anchor=null;panel.classList.remove('quick')}
         place();
       }else{
         if(kind==='resize'){
           quick=false;anchor=null;panel.classList.remove('quick');
           box=bounds.resize(w,h,a,edge,dx,dy);
         }else{
           box=bounds.fit(w,h,{left:a.left+dx,top:a.top+dy,width:a.width,height:a.height});
           if(quick)anchor={x:box.left,y:box.top};
         }
         if(!pinned&&!prefs.positionLocked&&!ball.hidden){
           const left=kind==='panel'?b.left+box.left-a.left:b.left;
           const top=kind==='panel'?b.top+box.top-a.top:b.top;
           orb=bounds.follow(w,h,box,{left,top,width:b.width,height:b.height},gap);
           position(orb.left,orb.top);
           ball.style.left=orb.left+'px';ball.style.top=orb.top+'px';
         }
         drawPanel(box);
       }
     }
     node.onpointermove=v=>{
       if(!dragged&&Math.hypot(v.clientX-startX,v.clientY-startY)<3)return;
       dragged=true;last=v;
       if(!frame)frame=requestAnimationFrame(update);
     };
     node.onlostpointercapture=()=>{
       if(frame){cancelAnimationFrame(frame);update()}
       node.onpointermove=node.onlostpointercapture=null;activeDrag='';
       if(dragged){
         if(box){
           if(kind==='resize'){prefs.width=Math.round(box.width);prefs.height=Math.round(box.height)}
           if(pinned)fixed=box;
           else if(!quick){
             prefs.offset={x:box.left-orb.left,y:box.top-orb.top};
           }
         }
         remember();
       }
       wake();
     };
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
 function importModel(){
   const dialog=modal('导入 Live2D 模型',{owner:owner(),submit:async()=>{
     await imports.apply(live);
     prefs.style='live2d';updateIcon();setVisible(true);state(phase);wake();
   }});
   dialog.dialog.classList.add('av-import-dialog');
   const imports=SF.avatarPreview.importer(dialog,{motionState,systemMotion,direct:true});
   dialog.body.append(imports.root);
   dialog.show();imports.enable(true);imports.selectFolder.focus();
 }
 function settings(choice){
   if(choice==='live2d')return importModel();
   const parked=ball.hidden&&(resident()||prefs.hidden);
   const parkedId=prefs.style==='auto'?defaultId:prefs.style==='live2d'?SF.avatarPack.saved().selected:null;
   const packed=SF.avatarPack.lookUp(live?.current()||(parked&&parkedId));
   const selected=parked&&prefs.style!=='auto'?prefs.style:ball.dataset.style||'core';
   const models=SF.avatarPack.switchList();
   const style=field('外观',packed?.id||selected,[
     ...models.map(r=>[r.id,'预载 · '+r.name]),['live2d','Live2D · 本地模型'],
     ...SF.assistantMenu.skins.filter(([id])=>id!=='lumi'||lumi?.ready()||SF.avatarPack.hasLumi())]);
   const diameter=field('尺寸基准（46 为原始大小）',prefs.diameter,null,{type:'number',min:30,max:92});
   const delay=field('闲置吸附（秒，0 关闭）',prefs.snap,null,{type:'number',min:0,max:1800});
   const policy=field('精灵动效',motionState().policy,[['system','跟随系统'],['always','始终开启'],['off','关闭']]);
   const motion=field('动效强度',strength(prefs.motion||prefs.lastMotion),[['1','柔和'],['2','增强']]);
   const motionNote=note('');
   function explain(){
     const reduced=policy.value==='system'&&systemMotion?.matches;
     motion.disabled=policy.value==='off'||reduced;
     motionNote.textContent=reduced?'系统已启用“减少动态效果”，精灵暂停待机动作和视线跟随。选择“始终开启”只影响本应用。':
       policy.value==='off'?'已暂停精灵动作和视线跟随。':policy.value==='always'?'仅对精灵开启动效，不修改系统设置。':'跟随系统动态效果设置，当前为开启。';
   }
   policy.onchange=explain;explain();
   const key=field('快速提问',prefs.hotkey,[['Ctrl+I','Ctrl+I · Markdown 中用 Ctrl+Shift+I'],['Ctrl+Shift+I','Ctrl+Shift+I'],['Alt+I','Alt+I'],['off','关闭']]);
   const hidden=field('隐藏悬浮球',!!prefs.hidden,null,{type:'checkbox'});
   const upload=field('自定义 PNG、WebP 或 GIF 图片','',null,{type:'file',accept:'image/png,image/webp,image/gif'});
   const dialog=modal('助手外观和快捷键',{owner:owner(),submit:async()=>{
     const preset=SF.avatarPack.isPack(style.value);
     const selectedStyle=style.value;
     if(preset)await live.load(null,selectedStyle);
     else if(selectedStyle==='live2d')await imports.apply(live);
     const file=upload.files[0];
     if(file&&!preset&&style.value!=='live2d'){
       if(file.size>1024*1024||!['image/png','image/webp','image/gif'].includes(file.type))throw Error('请选择不超过 1 MiB 的 PNG、WebP 或 GIF');
       const reader=new FileReader();
       prefs.image=await new Promise((ok,no)=>{reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(file)});
       style.value='custom';
     }
     if(style.value==='custom'&&!prefs.image)throw Error('请先选择本地图片');
     Object.assign(prefs,{diameter:clamp(+diameter.value,30,92),snap:clamp(+delay.value,0,1800),style:preset?'live2d':style.value,
       motion:policy.value==='off'?0:strength(motion.value),lastMotion:strength(motion.value),
       alwaysAnimate:policy.value==='always',hotkey:key.value});
     updateIcon();setVisible(!hidden.checked);state(phase);wake();
   }});
   const imports=SF.avatarPreview.importer(dialog,{
     motionState:()=>({level:policy.value==='off'||policy.value==='system'&&systemMotion?.matches?0:1}),
     systemMotion,currentId:()=>live?.current(),
     onErase(){
       if(prefs.style==='live2d'&&!SF.avatarPack.isPack(live?.current())){
         prefs.style='core';remember();place();
       }
       style.value=SF.avatarPack.lookUp(live?.current())?.id||'core';style.onchange();
     }
   });
   const general=row(label(diameter),label(delay),label(key));
   const localNote=note('仅控制助手的显示范围。不会捕获其他窗口内容，也不会自动发送引用。');
   dialog.body.append(row(label(style),label(policy),label(motion)),motionNote,imports.root,general,label(upload),label(hidden),localNote);
   policy.onchange=()=>{explain();imports.preview.syncMotion()};
   systemMotion?.addEventListener?.('change',explain);
   SF.avatarPreview.onClose(dialog,()=>systemMotion?.removeEventListener?.('change',explain));
   style.onchange=()=>{
     const local=style.value==='live2d';
     localNote.hidden=local;
     upload.parentElement.hidden=local||SF.avatarPack.isPack(style.value);
     imports.enable(local,true);
   };
   dialog.show(style);style.onchange();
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
   live=SF.liveAssistant?.attach(ball,place);
   lumi=SF.lumi?.attach(ball,place);
   ball.addEventListener('click',()=>{
     if(dragged){dragged=false;return}
     lumi?.play('hop');
     clearTimeout(clickTimer);clickTimer=setTimeout(()=>shown?close():SF.agent.open(),200);
   });
   ball.ondblclick=()=>{clearTimeout(clickTimer);SF.agent.open();SF.agent.newSession()};
   ball.onmouseenter=wake;
   SF.assistantMenu.attach(ball,{prefs,live,lumi,settings,desktop,motionState,toggleMotion,systemMotion,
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
   const pin=control('固定对话框位置','pin',()=>{
     pinned=!pinned;
     fixed=pinned?panel.getBoundingClientRect():null;
     pin.setAttribute('aria-pressed',String(pinned));
     pin.title=pinned?'恢复跟随精灵':'固定对话框位置';
     pin.setAttribute('aria-label',pin.title);
     panel.classList.toggle('pinned',pinned);place();
   });
   const full=btn('完整对话',null,()=>{quick=false;panel.classList.remove('quick');place()},'orb-continue');
   header.append(el('strong','','DigWriter AI'),status,full,pin,
     control('桌面常驻 / 返回应用','window',desktop),
     control('最大化或还原','expand',()=>{if(resident())SF.screens.maxAssistant();else{panel.classList.toggle('full');place()}}),
     control('外观设置','settings',settings),control('收起','downSmall',close));
   const grip=el('div','orb-resize');
   for(const edge of ['n','s','e','w','nw','ne','sw','se']){
     const hit=el('div','orb-handle');hit.dataset.edge=edge;
     hit.style.cursor=edge+'-resize';grip.append(hit);
   }
   grip.ondblclick=()=>{
     delete prefs.width;delete prefs.height;delete prefs.offset;
     if(pinned)pin.click();
     remember();place();
   };
   panel.append(header,chat,grip);panel.hidden=true;
   holder.append(ball,panel);drag(ball,'ball');drag(header,'panel');drag(grip,'resize');
   window.addEventListener('resize',place);
   for(const name of ['sf:dock-panel-shown','sf:panels-changed','sf:sash-drag-end','sf:workspace-changed']){
     document.addEventListener(name,placeSoon);
   }
   for(const n of document.querySelectorAll('#kb-minimap,.ge-tools,#wave-foot,.desk-overview'))reserve(n);
   window.addEventListener('keydown',keydown,true);
   document.addEventListener('pointerdown',e=>{if(quick&&!pinned&&!holder.contains(e.target)&&!e.target.closest('dialog'))close()},true);
   updateIcon();state('idle');place();wake();
   if(prefs.style==='auto')SF.avatarPack.catalog().then(catalog=>{
     if(prefs.style!=='auto'||!catalog?.rows.length)return;
     const usable=catalog.rows.filter(row=>!row.missing?.length);
     const pick=usable.find(row=>row.folder.toLowerCase()==='izumi')||
       usable.find(row=>row.folder.toLowerCase()==='shizuku')||usable[0];
     if(pick){defaultId=pick.id;place()}
   }).catch(()=>{/* The orb remains available if an optional pack fails validation. */});
 }
 function dropSignal(event,sig){
   if(!sig||ball.hidden||event.type!=='pointerup'||owner()!==event.target.ownerDocument)return false;
   const p=ball.getBoundingClientRect();
   if(event.clientX<p.left||event.clientX>p.right||event.clientY<p.top||event.clientY>p.bottom)return false;
   if(!ball.contains(owner().elementFromPoint(event.clientX,event.clientY)))return false;
   ask(waveData(sig));return true;
 }
 SF.orb={place,reserve,open,close,dropSignal,settings,ask,quickAsk,group,suggestions,waveData,desktop,state,visible:()=>shown,enabled:()=>!prefs.hidden,
   toggleVisible:()=>setVisible(!!prefs.hidden),slot:()=>({host:home,body:home,title:'DigWriter AI',close:()=>{}}),
   rehome(){home.append(holder);if(chat&&chat.parentElement!==panel)panel.insertBefore(chat,panel.lastChild);place()},inWindow(win,signal){win.addEventListener('keydown',keydown,{capture:true,signal});place()}};
 document.addEventListener('DOMContentLoaded',build);
})(window.SF);
