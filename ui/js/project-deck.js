/* The project is a source list plus a selected build flow. Loading a flow is
   read-only. Running it remains a separate, explicitly confirmed action. */
(function(SF){
  'use strict';
  const document=SF.surfaces?.uiDocument||globalThis.document;
  const {wb,el,btn,modal,field,label,row,note,handle,virtual}=SF.lab;
  const flow=SF.hdlWorkflow,get=id=>document.getElementById(id),bar=get('project-deck');
  if(!bar||!flow)return;
  const menus=bar.querySelector('.project-menus'),runner=bar.querySelector('.project-run');
  const badge=get('project-flow'),filter=get('hdl-proj-filter');
  const consoleId='lab-make-output';
  const active=()=>SF.hdlPanels?.ready()?SF.dock.isPanelVisible('lab-flow'):!get('hdl-pane-project').classList.contains('hidden');
  const state=()=>flow.state();
  const join=(base,file)=>SF.hdlFiles.native(base.replace(/[\\/]+$/,'')+'/'+file);
  const group=(...items)=>({items:items.flat().filter(Boolean)});
  const output=()=>SF.layoutStudio?SF.verification.showResults(2):wb.open(consoleId,{referencePanel:'hdl',direction:'below'});
  const show=()=>{if(!SF.hdlPanels)wb.open('hdl');SF.hdl.show('project');};
  const openFile=handle(path=>flow.load(path));
  let owner=null,redraw=0,menuShape='';
  function preview(name,text){
    const dlg=modal(name,{wide:true});
    const code=el('pre','project-preview',text);
    code.tabIndex=0;code.setAttribute('aria-label',name);dlg.body.append(code);dlg.show(code);
  }
  async function pickFile(){
    const path=await SF.api.invoke('plugin:dialog|open',{options:{directory:false,multiple:false,title:'载入 Makefile 作为工程流程'}});
    if(typeof path==='string')await flow.load(path);
  }
  async function chooseDirectory(){
    const dir=await SF.api.pickFolder();if(!dir)return;
    const config=await SF.api.invoke('hdl_info',{directory:dir});
    if(!config.files.length)throw Error('所选目录中没有可用的 Makefile');
    if(config.files.length===1)return flow.load(join(config.directory,config.files[0]));
    const file=field('工程流程文件',config.files[0],config.files);
    const dlg=modal('选择 Makefile',{text:config.directory,apply:'载入',submit:()=>flow.load(join(config.directory,file.value))});
    dlg.body.append(label(file));dlg.show(file);
  }
  function showFlow(){
    const s=state();
    const dlg=modal(s.builtin?'内置 Makefile · Verilator / Yosys':s.file,{wide:true});
    const code=el('pre','project-preview',flow.preview());
    code.id='flow-code';code.tabIndex=0;
    const msg=note(s.builtin?'schematic 使用随包的本地 Yosys。其他目标调用 GNU Make。导出后在命令行运行需要相应工具。':'工作目录 · '+s.directory);
    const actions=row();
    if(s.builtin)actions.append(btn('导出到工程…',null,handle(async()=>{await flow.create();dlg.close();})));
    else actions.append(btn('在编辑器中打开',null,()=>{dlg.close();editFile(s);}));
    dlg.body.append(msg,code,actions);dlg.show(code);
  }
  function editFile(s){
    if(s.remote)return SF.verification.openSource(s,{path:s.file,row:1,column:1});
    const file=join(s.directory,s.file);
    return SF.appActions.withVisibleEditor(()=>SF.appActions.openDocByPath(file));
  }
  function properties(){
    const top=get('hdl-top'),device=get('hdl-device'),scan=!!flow.selected();
    const names=get('flow-top');
    const picker=field('顶层模块',scan?names.value:top.value,scan?[...names.options].map(o=>[o.value,o.textContent]):null,
      {placeholder:'自动识别',spellcheck:false});
    const family=field('综合目标',device.value,[...device.options].map(o=>[o.value,o.textContent]));
    const dlg=modal('设计属性',{text:'顶层设置用于设计分析、内置 Makefile 和交互式综合。外部 Makefile 保留自身的参数。',apply:'应用',submit(){
      const control=scan?names:top;
      if(control.value!==picker.value.trim()){
        control.value=picker.value.trim();control.dispatchEvent(new Event('change'));
      }
      if(family.value!==device.value){device.value=family.value;device.dispatchEvent(new Event('change'));}
      changed();
    }});
    dlg.body.append(label(picker),label(family));dlg.show(picker);
  }
  function toggleFilter(on=filter.hidden){
    filter.hidden=!on;
    get('project-find').setAttribute('aria-pressed',String(on));
    if(on){filter.focus();filter.select();}
    else{
      filter.value='';filter.dispatchEvent(new Event('input'));
      get('project-find').focus({preventScroll:true});
    }
  }
  function tools(){
    const s=state();
    const dlg=modal('流程与工具链',{wide:true});
    const info=el('dl','wb-props');
    for(const [key,v] of [['工作目录',s.directory||'请先打开工作区'],['Makefile',s.builtin?'内置模板':s.file],
      ['当前目标',s.target||'未选择'],['GNU Make',s.config?.make||'未检测到'],['Verilator',s.config?.verilator||'未检测到'],['Yosys','随应用提供 · 本地 WASM · schematic']]){
      info.append(el('dt','',key),el('dd','',v));
    }
    dlg.body.append(info,note('外部工程可使用 VCS、Icarus 或其他工具。加载流程只读取文件，不会执行配方。'));
    if(s.warnings?.length)dlg.body.append(note('未能读取 '+s.warnings.join('、'),true));
    dlg.show();
  }
  function targetList(runAfter=false){
    const s=state();
    const query=field('查找或输入 Make 目标','',null,{type:'search',placeholder:s.builtin?'查找目标':'查找或输入动态目标'});
    const choice=el('div','project-targets'),status=note(''),ownerFile=s.file,dir=s.directory;
    let visible=s.rules,index=Math.max(0,visible.findIndex(v=>v.name===s.target));
    const dlg=modal(runAfter?'运行其他目标':'选择 Make 目标',{wide:true,apply:runAfter?'确认运行…':'设为当前目标',submit(){
      if(state().file!==ownerFile||state().directory!==dir)throw Error('工程流程已变化，请重新选择');
      const name=visible[index]?.name||query.value.trim();
      if(!name)throw Error('请填写目标名称');
      flow.pickTarget(name,!s.builtin);
      if(runAfter)return flow.run(name);
    }});
    const view=virtual(choice,i=>{
      const rule=visible[i];
      const node=el('button','project-target');
      node.type='button';node.title=[rule.source,rule.help,rule.deps].filter(Boolean).join(' · ');
      node.append(el('code','',rule.name),el('span','',rule.help||rule.deps||rule.source||'Make 目标'));
      node.onclick=()=>{index=i;view.select(i);};
      node.ondblclick=()=>{index=i;dlg.confirm.click();};
      return node;
    },36);
    function render(){
      view.set(visible.length);view.select(index);
      status.textContent=visible.length?visible.length+' 个目标 · 双击确认':'没有静态匹配'+(s.builtin?'':'，可填写动态目标名称');
    }
    query.oninput=()=>{
      const text=query.value.trim().toLowerCase();
      visible=s.rules.filter(r=>(r.name+' '+(r.help||'')).toLowerCase().includes(text));
      const exact=visible.findIndex(r=>r.name.toLowerCase()===text);
      index=visible.length?Math.max(0,exact):-1;render();
    };
    query.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Enter'){e.preventDefault();dlg.confirm.click();}
      if(['ArrowUp','ArrowDown'].includes(e.key)&&visible.length){
        e.preventDefault();index=(index+visible.length+(e.key==='ArrowUp'?-1:1))%visible.length;view.select(index);
      }
    };
    dlg.body.append(query,choice,status);dlg.dialog.addEventListener('close',()=>view.dispose(),{once:true});
    dlg.show(query);render();
  }
  function sourceCount(){return flow.selected()?.length??SF.hdl.sourceCount();}
  function perform(action){return handle(async()=>{await action();changed();});}
  function commands(){
    const s=state(),ready=s.ready&&!s.busy,hasFolder=!!s.root&&SF.api.available;
    const cmd=(id,title,glyph,action,enabled=true,reason='',more={})=>({id:'flow.'+id,label:title,glyph,action:perform(action),disabled:!enabled,reason,...more});
    const busy=s.busy?'请先停止当前执行':'请先载入有效流程';
    const why=s.error||(!hasFolder?'请在桌面端打开本地工作区':!ready?busy:
      !flow.localYosys(s)&&!s.config?.make?'未找到 GNU Make':s.builtin&&!flow.localYosys(s)&&!s.config.verilator?'未找到 Verilator':
      s.builtin&&!sourceCount()?'请先加入源文件':!s.target?'请先选择目标':'');
    return [
      cmd('load','载入 Makefile…','files',pickFile,SF.api.available&&!s.busy,'请先停止构建，或在桌面版打开'),
      cmd('directory','从目录选择流程…','parent',chooseDirectory,hasFolder&&!s.busy,'请打开本地工作区并停止构建'),
      cmd('default','使用内置 Makefile','hdl',()=>flow.builtin(),!s.busy,busy,{checked:s.builtin&&!s.error}),
      cmd('refresh','刷新流程与目标','refresh',flow.refresh,!s.busy,busy),
      cmd('preview','查看 Makefile…','code',showFlow,!!s.ready,busy),
      cmd('edit','编辑当前 Makefile','edit',()=>editFile(s),!!s.ready&&!s.builtin,'请先载入工程文件，或导出内置模板'),
      cmd('export','导出内置 Makefile…','save',flow.create,hasFolder&&!s.busy,'需要本地工作区并停止构建'),
      cmd('tools','流程与工具链…','settings',tools),
      cmd('targets','选择目标…','outline',()=>targetList(false),ready,busy),
      cmd('run','运行 '+(s.target||'当前目标')+'…','run',()=>flow.run(),!why,why,{hint:'Ctrl+Shift+Enter'}),
      cmd('other','查找并运行目标…','search',()=>targetList(true),ready&&(s.builtin||!!s.config?.make),'需要可用的 Make 和流程'),
      cmd('stop','停止 Make 任务','pause',flow.stop,s.busy,'没有正在执行的目标'),
      cmd('output','查看工程输出','terminal',output),
      cmd('add','添加源文件…','scopeAdd',()=>{show();get('hdl-add-set').click();},s.mode==='project','请先切回工程模式'),
      cmd('filelist','生成 filelist','files',()=>SF.hdl.writeFilelist(),!!SF.hdl.sourceCount(),'请先加入源文件'),
      cmd('undo','恢复源文件清单','back',()=>get('hdl-undo-list').click(),!get('hdl-undo-list').hidden&&s.mode==='project','没有可恢复的清单'),
      cmd('filter','筛选源文件','search',()=>{show();toggleFilter(true);},s.mode==='project','请切回工程模式',{hint:'Ctrl+F'}),
      cmd('properties','顶层与综合目标…','tune',properties),
      cmd('scan','扫描工作区 .sv 文件','search',()=>flow.scan(),hasFolder,'在本地工作区扫描顶层和实例'),
      cmd('project','返回工程清单','outline',()=>flow.mode('project'),s.mode==='scan','已经是工程模式'),
      cmd('settings','HDL IDE 设置','settings',()=>get('hdl-settings').click())
    ];
  }
  const categories=[['source','源码','code'],['file','流程','hdl'],['run','运行','run'],['view','视图','zoom']];
  function build(){
    const map=new Map(wb.menuItems('hdl').map(x=>[x.id,x])),s=state();
    const getById=id=>map.get(id);
    const set=ids=>ids.split(' ').map(getById).filter(Boolean);
    const examples=Array.from(get('hdl-example').options).filter(o=>o.value).map(o=>({
      id:'flow.example.'+o.value,label:o.textContent,action:()=>SF.hdl.loadExample(o.value,true)
    }));
    const rules=s.rules.slice(0,24).map((rule,i)=>({
      id:'flow.target.'+i,label:rule.name,glyph:'code',checked:rule.name===s.target,
      title:[rule.help,rule.deps&&'依赖 '+rule.deps,rule.source].filter(Boolean).join(' · '),
      disabled:s.busy||!s.ready,action:perform(()=>flow.pickTarget(rule.name))
    }));
    const recentFiles=flow.stored()?.recent;
    const recent=(Array.isArray(recentFiles)?recentFiles:[]).filter(p=>typeof p==='string').map(p=>({label:p,action:()=>openFile(join(s.root,p)),glyph:'clock',disabled:s.busy}));
    const local=s.available.map(f=>({label:f,glyph:'files',checked:s.file===f,disabled:s.busy,action:()=>openFile(join(s.directory,f))}));
    const branch=(id,label,glyph,items)=>items.length?{id:'flow.'+id,label,glyph,children:items}:null;
    const targets=[group(rules),group(set('flow.targets flow.other'))];
    return {
      source:[group(set('flow.add flow.filter'),branch('examples','载入示例','hdl',examples)),
        group(set('flow.scan flow.project')),group(set('flow.filelist flow.undo hdl.clear'))],
      file:[group(set('flow.load flow.default'),branch('near','同目录文件','files',local),branch('recent','最近流程','clock',recent)),
        group(set('flow.directory flow.refresh flow.preview flow.edit flow.export')),group(set('flow.tools'))],
      run:[group(set('flow.run flow.stop'),{id:'flow.recipes',label:'选择 Make 目标',glyph:'outline',childrenGroups:targets}),
        group(set('flow.other flow.output')),group(set('wave.sessions wave.sim.connect wave.sim.attach wave.sim.template'))],
      view:[group(set('flow.properties hdl.tab-design hdl.tab-graph hdl.tab-wave')),
        group(set('flow.settings wb.properties wb.window wb.adjust'))],
      targets,mode:[group(set('flow.scan flow.project flow.properties'))]
    };
  }
  function combined(){
    const items=build();
    return [group(categories.map(([id,label,glyph])=>({id:'flow.branch.'+id,label,glyph,childrenGroups:items[id]}))),
      group({id:'flow.search',label:'搜索命令…',glyph:'search',hint:'Ctrl+Shift+P',action:()=>SF.cmdPalette.open()})];
  }
  function popup(trigger,kind,keyboard=false){
    if(owner===trigger&&SF.actionMenu.isOpen()){SF.actionMenu.hide(true);return;}
    SF.actionMenu.hide();owner=trigger;
    const box=trigger.getBoundingClientRect(),menu=el('div','dw-menu project-popup');
    trigger.ownerDocument.body.append(menu);trigger.setAttribute('aria-expanded','true');
    const close=()=>{trigger.setAttribute('aria-expanded','false');menu.remove();owner=null;};
    const groups=kind==='all'?combined():build()[kind];
    const cycle=trigger.parentElement===menus?n=>move(trigger,n,true):null;
    if(!SF.actionMenu.show({root:menu,groups,x:box.left,y:box.bottom+3,panel:'hdl',zone:'project-flow',keyboard,
      trigger,onClose:close,onCycle:cycle}))close();
  }
  function move(item,direction,open){
    const list=Array.from(menus.children),next=list[(list.indexOf(item)+list.length+direction)%list.length];
    if(next&&item!==next){next.focus({preventScroll:true});if(open)popup(next,next.dataset.projectMenu,true);}
  }
  const more=(b,name)=>{
    b.dataset.projectMenu=name;b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');
    b.onclick=e=>{e.stopPropagation();popup(b,name,e.detail===0);};
  };
  function fill(compact){
    menus.replaceChildren(...(compact?[['all','工程']]:categories).map(([id,title])=>{
      const b=el('button','',title);b.type='button';b.setAttribute('role','menuitem');more(b,id);
      if(compact)b.append(SF.glyph.icon('downSmall'));
      b.onpointerenter=e=>{if(e.pointerType==='mouse'&&owner?.parentElement===menus&&owner!==b)popup(b,id);};
      b.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        if(e.key==='Home'||e.key==='End')menus.children[e.key==='Home'?0:menus.children.length-1]?.focus();
        else if(e.key==='ArrowDown'||e.key==='ArrowUp')popup(b,id,true);
        else move(b,e.key==='ArrowLeft'?-1:1,false);
      };
      return b;
    }));
  }
  const run=btn('运行当前目标','run',()=>wb.invoke('hdl',state().busy?'flow.stop':'flow.run'));
  run.id='project-run';const targetName=el('span');run.append(targetName);
  const choose=el('button');choose.type='button';choose.append(SF.glyph.icon('downSmall'));choose.title='切换 Make 目标';
  choose.setAttribute('aria-label',choose.title);more(choose,'targets');
  runner.append(run,choose);
  const flowLabel=el('span');
  badge.append(SF.glyph.icon('files'),flowLabel,SF.glyph.icon('downSmall'));more(badge,'file');
  get('hdl-pane-project').querySelector('.project-mark').append(SF.glyph.icon('hdl'));
  const find=get('project-find');find.append(SF.glyph.icon('search'));find.onclick=()=>toggleFilter();
  const scan=get('project-scan-mode');more(scan,'mode');
  get('project-output').onclick=output;
  filter.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();toggleFilter(false);}};
  get('hdl-pane-project').addEventListener('keydown',e=>{
    if(!active()||e.isComposing||!(e.ctrlKey||e.metaKey))return;
    if(e.shiftKey&&e.key==='Enter'){
      e.preventDefault();e.stopImmediatePropagation();if(!state().busy)wb.invoke('hdl','flow.run');
    }else if(e.key.toLowerCase()==='f'&&!flow.selected()){
      e.preventDefault();e.stopImmediatePropagation();toggleFilter(true);
    }
  },true);
  function paint(){
    redraw=0;
    const s=state(),loose=s.mode==='scan';
    const next=(bar.clientWidth||600)<370?'compact':'wide';
    if(next!==menuShape){menuShape=next;fill(next==='compact');}
    const name=s.root?.replace(/[\\/]+$/,'').split(/[\\/]/).at(-1);
    const caption=get('project-name');
    caption.textContent=name||(SF.api.available?'HDL 工程':'HDL 示例');caption.title=s.root;
    const relative=s.builtin?'':(s.directory+'/'+s.file).slice(s.root.replace(/[\\/]+$/,'').length+1);
    flowLabel.textContent=s.error?'选择 Makefile…':s.builtin?'内置 Makefile · Verilator / Yosys':relative||s.file;
    badge.title=s.error||[s.builtin?'内置流程':s.directory+'/'+s.file,s.rules.length+' 个目标',s.stale?'文件已修改，请刷新流程':''].filter(Boolean).join(' · ');
    badge.dataset.warning=String(!!s.error||s.stale);
    const top=flow.top()??get('hdl-top').value.trim();
    get('project-top').textContent='TOP  '+(top||'自动');
    get('project-top').title='综合顶层 · '+(top||'自动识别');
    const current=commands().find(x=>x.id===(s.busy?'flow.stop':'flow.run'));
    const icon=s.busy?'pause':'run';
    if(run.dataset.icon!==icon){run.firstChild.replaceWith(SF.glyph.icon(icon));run.dataset.icon=icon;}
    run.disabled=current.disabled;run.title=current.disabled?current.reason:current.label+(s.busy?'':' · Ctrl+Shift+Enter');
    targetName.textContent=s.busy?'停止':s.loading?'加载中':s.error?'未载入':s.target||'选择目标';
    run.setAttribute('aria-label',current.label);
    choose.disabled=s.busy||s.loading||!!s.error;
    runner.dataset.running=String(s.busy);
    const results=get('project-output');
    results.title=get('flow-state').textContent||'查看工程输出';
    scan.textContent=loose?'扫描模式 ▾':'工程模式 ▾';
    const summary=get('project-scan-summary');summary.hidden=!loose;
    if(loose)summary.textContent='工作区扫描 · '+(get('flow-scan-state').textContent||'未扫描')+'。在“视图 → 设计结构”查看层级和信号。';
  }
  function changed(){
    SF.contentDesk?.syncFlow?.();
    if(!redraw)redraw=requestAnimationFrame(paint);
  }
  function opened(){
    changed();
    if(active()&&SF.dock?.isPanelVisible?.('hdl'))handle(()=>flow.ensure())();
  }
  function tab(id){
    if(id==='project')opened();else{if(owner)SF.actionMenu.hide();changed();}
  }
  function profile(){
    return {key:'hdl.project',defaults:['wb.lock'],title:'工程页 · 常用操作',
      items:()=>new Map([...wb.actions('hdl')].filter(([k,v])=>!v.danger&&/^(flow|hdl|wb)\./.test(k)))};
  }
  function all(b,keyboard){popup(b,'all',keyboard);}
  wb.define({id:consoleId,title:'工程输出',group:'tools',glyph:'terminal',mount(node){
    const log=get('hdl-flow-console');node.append(log);log.hidden=false;
  },actions:()=>[
    {id:'make-output.stop',label:'停止 Make 任务',glyph:'pause',action:flow.stop,disabled:!state().busy,reason:'当前没有构建任务',core:1},
    {id:'make-output.copy',label:'复制输出',glyph:'copy',action:()=>navigator.clipboard.writeText(get('flow-log').textContent),core:2},
    {id:'make-output.project',label:'返回工程',glyph:'hdl',action:show,core:3}
  ]});
  SF.projectDeck={active,changed,opened,tab,preview,openFile,output,profile,build,combined,all,popup};
  wb.provide('hdl',commands);
  if(window.ResizeObserver)new ResizeObserver(changed).observe(bar);
  document.addEventListener('sf:dock-panel-shown',e=>{if(e.detail?.id==='hdl')opened();});
  document.addEventListener('sf:workspace-changed',opened);
  document.addEventListener('DOMContentLoaded',opened);
  opened();
})(window.SF);
