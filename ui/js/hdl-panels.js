// Each live view owns a single DOM subtree. Dockview moves the owner,
// never a cloned editor, renderer or simulator.
(function(SF){
 'use strict';
 const {el,btn,field,handle,note,row,label,modal,wb,virtual}=SF.lab;
 const d=SF.dock,$=id=>SF.surfaces?.uiDocument?.getElementById(id)||document.getElementById(id);
 const map={project:'lab-flow',design:'lab-design',graph:'lab-schematic',wave:'hdl'};
 const leaf=(id,title,glyph,mount,group='tools')=>wb.define({id,title,glyph,mount,group});
 let ready=false,objectHost,objects,path='',activeNode,selected=new Set(),refreshId=0;
 function focus(tab){
   const id=map[tab];if(!id||d.isPanelVisible(id))return;
   wb.open(id);
 }
 function openNode(id,node,...items){
   node.classList.add('hdl-panel','studio-hdl',id);node.append(...items);
 }
 function setup(){
   ready=true;
   $('hdl-pane-wave').classList.remove('hidden');
   for(const id of ['hdl-pane-project','hdl-pane-design','hdl-pane-graph','rtl-inspector']){
     const node=$(id);node.classList.remove('hidden');$('dock-hold').append(node);
   }
   const head=$('hdl-panel').querySelector('.hdl-head');
   head.classList.add('wave-settings');
   const files=el('details','flow-order');
   files.append(el('summary','','编译顺序与源文件'),document.querySelector('.project-sources'),$('hdl-proj-files'),$('hdl-proj-empty'));
   $('hdl-pane-design').append(files);
   $('hdl-panel').setAttribute('aria-label','波形');
   $('hdl-panel').querySelector('.hdl-tabs')?.remove();
 }
 function showValues(){
   if(!objectHost||!d.isPanelVisible('lab-objects'))return;
   const version=++refreshId,q=SF.scope,at=q.cursor(),info=q.info();
   const cells=[...objectHost.querySelectorAll('.hdl-object-value')];
   const map=signalMap(info.signals);
   const names=[];
   for(const cell of cells){
     const possible=resolve(map,cell.dataset.signal);
     cell.dataset.bound=possible.length===1?possible[0]:'';
     cell.textContent=possible.length>1?'多匹配':'—';
     if(cell.dataset.bound)names.push(cell.dataset.bound);
   }
   if(!names.length||!info.count)return;
   handle(async()=>{
     const snap=info.native?null:q.snapshot(names);
     const values=info.native?await SF.traceNative.values(names,at):null;
     if(version!==refreshId||info.id!==q.info().id)return;
     for(const cell of cells){
       const key=cell.dataset.bound;if(!key)continue;
       const word=snap?snap.read(key,at):values[key];
       if(word!=null){cell.textContent=q.td.format(word);cell.title=key+' · '+word}
     }
   })();
 }
 let cache=null,lastSignals;
 function signalMap(signals){
   if(signals===lastSignals&&cache)return cache;
   lastSignals=signals;cache=new Map();
   for(const sig of signals){
     const full=sig.name.replace(/\s*\[\d+(?::\d+)?\]$/,'');
     const key=full.split('.').at(-1);
     if(!cache.has(key))cache.set(key,[]);
     cache.get(key).push({name:sig.name,full});
   }
   return cache;
 }
 function resolve(index,name){
   const options=index.get(name)||[],target=path+'.'+name;
   const exact=options.filter(v=>v.full===target||v.full.endsWith('.'+target));
   const parts=path.split('.');
   const within=parts.length>1?options.filter(v=>v.full.endsWith('.'+parts.slice(1).join('.')+'.'+name)):[];
   const choices=exact.length?exact:within.length?within:options.filter(v=>!v.full.includes('.')||options.length>1);
   return choices.map(v=>v.name);
 }
 function addSignals(){
   if(!selected.size)throw Error('请先在对象列表勾选信号');
   const index=signalMap(SF.scope.info().signals),out=[],fields=[],unmatched=[];
   for(const key of selected){
     const names=resolve(index,key);
     if(!names.length)unmatched.push(key);
     else if(names.length===1)out.push(names[0]);
     else fields.push(field(key,'',[['','跳过此信号'],...names]));
   }
   function commit(){
     const all=out.concat(fields.map(f=>f.value).filter(Boolean));
     if(!all.length)throw Error('当前波形未记录这些信号，请先加载对应记录');
     focus('wave');SF.scope.source.showLanes(all);SF.scope.selectMany(all);
     if(unmatched.length)SF.toast('未记录 '+unmatched.join('、'));
   }
   if(!fields.length)return commit();
   const dlg=modal('区分同名信号',{text:path,apply:'加入波形',submit:commit});
   dlg.body.append(...fields.map(f=>label(f)));dlg.show(fields[0]);
 }
 function instance(full,node){
   if(path!==full||node!==activeNode)selected.clear();
   path=full;activeNode=node;
   if(objects)objects.textContent=path||'请选择实例';
   schedule();
 }
 let frame=0;
 function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;showValues()})}
 function decorate(root,signal){
   if(signal.kind?.includes('Parameter')||!signal.name)return;
   const tick=el('input','hdl-object-tick');tick.type='checkbox';tick.checked=selected.has(signal.name);
   tick.setAttribute('aria-label','选择 '+signal.name);
   tick.onchange=()=>tick.checked?selected.add(signal.name):selected.delete(signal.name);
   tick.onclick=e=>e.stopPropagation();
       root.draggable=true;
    root.ondragstart=e=>{e.dataTransfer.setData('application/x-digwriter-wave',path+'.'+signal.name);e.dataTransfer.setData('text/plain',path+'.'+signal.name)};
    const value=el('code','hdl-object-value','—');value.dataset.signal=signal.name;
   root.prepend(tick);root.append(value);
   root.ondblclick=e=>{if(!e.target.closest('button,input')){tick.checked=true;selected.add(signal.name);handle(addSignals)()}};
   schedule();
 }
 leaf(map.project,'流程','run',node=>{
   openNode('workspace-flow',node,$('hdl-pane-project'));
   SF.verification.attachFlow(node);
   node.addEventListener('keydown',e=>{
     if(e.defaultPrevented||e.isComposing||e.altKey||e.key!=='Enter'||!(e.ctrlKey||e.metaKey))return;
     e.preventDefault();e.stopPropagation();
     if(!SF.hdlWorkflow.state().busy)handle(()=>SF.hdlWorkflow.run())();
   });
   SF.projectDeck.changed();
 },'nav');
 leaf(map.design,'设计结构','hdl',node=>{
   openNode('workspace-design',node,$('hdl-pane-design'));
   SF.hdlDesign.open();
 },'nav');
 leaf(map.graph,'HDL 原理图','hdl',node=>{
   openNode('workspace-schematic',node,$('hdl-pane-graph'));
 });
 leaf('lab-objects','对象','outline',node=>{
   objectHost=node;objects=el('span','object-scope',path||'请选择实例');
   const bar=el('div','objects-head');
   bar.append(objects,btn('加入波形',null,handle(addSignals),'wb-accent'));
   openNode('workspace-objects',node,bar,$('rtl-inspector'));
   const hint=note('在设计结构中选择实例，查看端口、信号和参数。');
   node.append(hint);schedule();
 },'data');
 leaf('lab-search','搜索','search',(node,{signal})=>{
   const q=field('工程搜索','',null,{placeholder:'查找文件、信号或正文…',type:'search'}),list=el('div','studio-search-list');
   const status=note('输入关键词搜索工作区');
   let matches=[],version=0,timer;
   const rows=virtual(list,i=>{
     const {file,hit}=matches[i];
     return btn(file.name+' · '+(hit.page?'第 '+hit.page+' 页':hit.line)+'　'+hit.text,null,()=>SF.workspaceSearch.openInEditor(file.path,hit),'studio-search-hit');
   },34);
   q.oninput=()=>{
     const token=++version;clearTimeout(timer);
     timer=setTimeout(handle(async()=>{
       const result=q.value.trim()?await SF.workspaceSearch.search(q.value,{mode:'words',limit:500}):{files:[]};
       if(token!==version||signal.aborted)return;
       matches=result.files.flatMap(file=>file.matches.map(hit=>({file,hit})));
       rows.set(matches.length,true);status.textContent=result.error||matches.length+' 处匹配';
     }),180);
   };
   signal.addEventListener('abort',()=>{clearTimeout(timer);rows.dispose()});
   node.append(row(q,btn('高级搜索','search',()=>SF.workspaceSearch.open(q.value))),status,list);
 },'nav');
 leaf('lab-address','地址空间','registers',node=>{
   node.classList.add('studio-address');
   const host=$('reg-map');
   node.append(host);host.classList.remove('hidden');
   SF.appActions.refreshAddress?.();
 },'data');
 function selectedView(id){
   if(!ready)return;
   const which=Object.keys(map).find(k=>map[k]===id);
   if(which)SF.hdl.show(which,{transient:true,fromPanel:true});
   if(id==='lab-objects')schedule();
   if(id==='lab-address')SF.appActions.refreshAddress?.();
 }
 document.addEventListener('DOMContentLoaded',setup);
 document.addEventListener('sf:dock-panel-shown',e=>selectedView(e.detail?.id));
 SF.scope.when('selection',pins=>{
   if(pins.length===1&&((d.isPanelVisible('lab-objects')&&!wb.locked('lab-objects'))||(d.isPanelVisible('lab-design')&&!wb.locked('lab-design'))))SF.hdlDesign.matchSignal?.(pins[0]);
 });
 for(const event of ['selection','time','bind','sample'])SF.scope.when(event,schedule);
 SF.hdlPanels={ready:()=>ready,focus,instance,decorate,addSignals};
})(window.SF);
