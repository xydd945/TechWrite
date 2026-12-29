/* Makefile discovery is text-only. No -p/-n or shell expansion on open. */
(function(root){
  'use strict';
  const validTarget=s=>/^(?:[a-zA-Z0-9_]|\.[a-zA-Z0-9_])[\w.+/@-]*$/.test(s)&&!/^\.(?:DEFAULT|SUFFIXES|PRECIOUS|INTERMEDIATE|SECONDARY|SECONDEXPANSION|DELETE_ON_ERROR|IGNORE|LOW_RESOLUTION_TIME|SILENT|EXPORT_ALL_VARIABLES|NOTPARALLEL|ONESHELL|POSIX|WAIT)$/i.test(s);
  function recipes(text) {
    const rules=new Map();
    let define=0, phony=new Set(),at=0;
    for(const line of text.replace(/\\\r?\n[ \t]*/g,' ').split(/\r?\n/)) {
      ++at;if(line.startsWith('\t'))continue;
      if(/^\s*define\s/.test(line))define++;
      if(/^\s*endef\b/.test(line)){define=Math.max(0,define-1);continue;}
      if(define)continue;
      const match=/^\s*([^:#=]+?)\s*::?(?![:=])\s*([^;#]*)(?:;[^#]*)?(?:#\s*(.*))?$/.exec(line);
      if(!match)continue;
      if(match[1]==='.PHONY'){for(const item of match[2].split(/\s+/))phony.add(item);continue;}
      for(const name of match[1].trim().split(/\s+/)){
        if(!validTarget(name))continue;
        rules.set(name,{name,line:at,deps:match[2].trim(),help:(match[3]||'').replace(/^#\s*/,'')});
      }
    }
    for(const name of phony)if(/^[a-zA-Z0-9_][\w.+/@-]*$/.test(name)&&!rules.has(name))rules.set(name,{name});
    return [...rules.values()].map(r=>({...r,phony:phony.has(r.name)}));
  }
  function template(files,top,empty=false){
    if(top && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(top))throw Error('请使用普通顶层模块名，或直接编写 Makefile');
    const units=files.filter(path=>/\.(sv|v)$/i.test(path));
    if(!units.length&&!empty)throw Error('请先选择并保存 .sv 或 .v 源文件');
    const quote=path=>{
      const name=path.replace(/\\/g,'/');
      if(!/^[\p{L}\p{N}_. +/@-]+$/u.test(name)||name.startsWith('-')||name.split('/').includes('..'))
        throw Error('请在 Makefile 中手动填写特殊文件名 '+path);
      return '"'+name+'"';
    };
    const includes=[...new Set(files.filter(p=>/\.s?vh$/i.test(p)).map(p=>p.replace(/\\/g,'/').replace(/[^/]+$/,'')||'.'))];
    return [
      '# DigWriter HDL IDE · GNU Make','VERILATOR ?= verilator','YOSYS ?= yosys',top?'TOP ?= '+top:'TOP ?=',
      units.length?'SRC := '+units.map(quote).join(' '):'SRC := $(wildcard *.sv *.v)',
      ('INC := '+includes.map(p=>'-I'+quote(p)).join(' ')).trimEnd(),
      "FLAGS := --timing --trace $(if $(TOP),--top-module $(TOP)) $(INC)",
      "YOSYS_STEPS := proc; opt; fsm -nomap; memory -nomap; wreduce -memx; opt -full; techmap; opt -full; clean -purge",
      ".PHONY: lint model build sim schematic",
      "lint: ## 检查语法和设计告警",
      "\t$(VERILATOR) --lint-only $(FLAGS) $(SRC)",
      "model: ## 生成 C++ 模型",
      "\t$(VERILATOR) --cc $(FLAGS) $(SRC)",
      "build: ## 编译可执行仿真模型",
      "\t$(VERILATOR) --binary -j 2 $(FLAGS) -o dw_sim $(SRC)",
      "sim: build ## 运行测试平台",
      "\t./obj_dir/dw_sim",
      "schematic: ## Yosys · 生成 HDL 原理图",
      "\t$(YOSYS) -p 'read_verilog -sv $(INC) $(SRC); hierarchy $(if $(TOP),-top $(TOP),-auto-top); $(YOSYS_STEPS); write_json digwriter-netlist.json'",
      ""
    ].join('\n');
  }
  // A VCS compiler diagnostic can put its location on the following line.
  // Runtime Fatal can also be reported with a successful process exit.
  function diagnostics(text){
    const issues=[],seen=new Set();
    let vcsFatal=false;
    for(const line of text.replace(/\x1b\[[\d;]*m/g,'').split(/\r?\n/)){
      const vcs=/^\s*(?:(Fatal|Error|Warning|Info)(?:-\[[^\]]+\])?:?\s*)?"([^"]+\.s?vh?)",\s*(\d+)(?=[:\s,]|$)/i.exec(line);
      const normal=!vcs && /(?:^|:\s+)([^:\n"]+\.s?vh?):(\d+)(?::(\d+))?(?=[:\s]|$)/i.exec(line);
      if(!vcs && !normal)continue;
      if(vcs && /^fatal$/i.test(vcs[1]))vcsFatal=true;
      const path=(vcs?vcs[2]:normal[1]).trim().replace(/\\/g,'/').replace(/^(\.\/)+/,'');
      // A remote path outside the selected directory is not a local file.
      if(/[:\x00-\x1f]/.test(path) || path.split('/').some(p=>!p || !p.trim().replace(/\.+$/,'')))continue;
      const row=Number(vcs?vcs[3]:normal[2]),column=Number(normal?.[3]||1);
      if(!Number.isSafeInteger(row)||row<1||!Number.isSafeInteger(column)||column<1)continue;
      const key=path+':'+row+':'+column;
      if(seen.has(key))continue;
      seen.add(key);
      issues.push({path,row,column});
    }
    return {issues,vcsFatal};
  }
  if(typeof module==='object'&&module.exports){module.exports={recipes,template,diagnostics};return;}
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const SF=root.SF,$=id=>document.getElementById('flow-'+id);
  const workspace=()=>SF.appActions?.getWorkspaceRoot?.()||'';
  const norm=s=>String(s||'').replace(/\\/g,'/').replace(/\/+$/,'');
  const inside=(path,rootPath=workspace())=>{
    const base=norm(rootPath)+'/',name=norm(path);
    return (/^[a-z]:/i.test(base)?name.toLowerCase().startsWith(base.toLowerCase()):name.startsWith(base))&&
      !name.slice(base.length).split('/').some(p=>p==='..'||p==='.');
  };
  const relative=(path,base=workspace())=>norm(path).slice(norm(base).length+1);
  const makePath=(directory,file)=>norm(directory)+'/'+file;
  const invoke=(name,args)=>SF.api.invoke(name,args);
  const key=()=> 'make-flow.v1.'+workspace();
  const stored=()=>SF.lab?.read(key(),null);
  const changed=()=>{SF.verification?.changed();SF.projectDeck?.changed();SF.workbench?.refresh();};
  const report=(text,status='')=>{
    const line=$('state');if(!line)return;
    line.textContent=String(text?.message||text||'');line.dataset.status=status;
    $('outcome').textContent=line.textContent;
    $('outcome').dataset.status=status;
    document.getElementById('project-output').hidden=!line.textContent;
    changed();
  };
  const isMakefile=path=>/^(?:gnumakefile|makefile(?:\..+)?|[^/]+\.(?:mk|mak))$/i.test(norm(path).split('/').at(-1));
  const guard=fn=>async(...args)=>{try{return await fn(...args);}catch(e){SF.toast?.(e?.message||String(e));return false;}};
  let loose=null,generation=0,buildId='',revision=0,flow=null,pending=null,loadError='',stale=false;
  const selected=()=>loose?.root===workspace()?loose.files:null;
  const top=()=>selected()?$('top').value:document.getElementById('hdl-top').value.trim();
  function roots(answer){
    if(!answer||!selected())return;
    const names=answer.roots.map(i=>answer.nodes[i]).filter(n=>n.kind==='instance').map(n=>n.type),prev=$('top').value;
    $('top').replaceChildren(...names.map(n=>new Option(n,n)));
    if(names.includes(prev))$('top').value=prev;
    $('top').hidden=!names.length;
    $('scan-state').textContent=selected().length+' 文件 · '+names.length+' 个顶层';
    changed();
  }
  function mode(value){
    generation++;$('top').replaceChildren();
    loose=value==='scan'?{root:workspace(),files:[]}:null;
    $('top').hidden=true;$('scan-state').hidden=!loose;
    $('scan-state').textContent=loose?'仅读取工作区，不修改工程清单':'';
    document.getElementById('hdl-panel').classList.toggle('flow-loose',!!loose);
    SF.hdlDesign.invalidate();changed();
    SF.hdl?.show(loose?'design':'project');
  }
  async function scan(){
    if(!loose)mode('scan');
    const ticket=++generation,root=workspace();
    $('top').hidden=true;loose={root,files:[]};
    SF.hdlDesign.invalidate();$('scan-state').textContent='正在扫描…';changed();
    try{
      const remote=SF.remoteWorkspace?.primary();
      if(remote){
        const files=await SF.remoteWorkspace.scan();
        if(root!==workspace()||ticket!==generation||remote!==SF.remoteWorkspace.primary())return;
        loose={root,files,remote};$('scan-state').textContent=files.length?'正在分析远端 '+files.length+' 个文件':'未发现远端 HDL 源码';SF.hdl.show('design');return;
      }
      const snapshot=await SF.api.workspaceSnapshot();
      if(root!==workspace()||ticket!==generation)return;
      const files=snapshot.files.filter(f=>/\.svh?$/i.test(f.path)).map(f=>{
        const rel=relative(f.path,snapshot.root);
        return {name:rel.split('/').pop(),path:f.path,rel};
      });
      loose={root,files};$('scan-state').textContent=files.length?'正在分析 '+files.length+' 个文件':'没有找到 .sv 源文件';
      SF.hdl.show('design');
    }catch(e){if(ticket===generation)$('scan-state').textContent=String(e);}
    finally{changed();}
  }
  function input(){
    const list=selected()||SF.hdl.getSources();
    return {top:top(),files:list.map(f=>{
      if(f.path&&!inside(f.path))throw Error('请将工程源文件放在工作区内');
      return f.path?{name:relative(f.path)}:{name:f.name,text:f.text};
    })};
  }
  function preview(){
    if(!flow)return '';
    if(!flow.builtin)return flow.text;
    const {files,top}=input();
    const paths=files.map(f=>f.name);
    return paths.some(f=>/\.s?v$/i.test(f))?template(paths,top):flow.text;
  }
  const presets=()=>recipes(template([],'',true));
  const localYosys=(s,target=s?.target)=>!!s?.builtin&&!s.remote&&target==='schematic';
  function synthesisSteps(s){
    // Only the compiled-in template is interpreted in the virtual filesystem.
    // Project Makefiles, including an identically named target, stay with Make.
    const row=/^YOSYS_STEPS\s*:=\s*([^\r\n]+)/m.exec(s.text);
    if(!row)throw Error('内置 Makefile 缺少 YOSYS_STEPS');
    return row[1].split(';').map(v=>v.trim()).filter(Boolean);
  }
  function state(){
    const active=flow||{builtin:true,file:'',directory:norm(workspace()),target:'lint',rules:presets(),available:[],text:''};
    return {...active,plan:flow,root:workspace(),loading:!!pending,ready:!!flow&&!pending&&!loadError,
      error:loadError,busy:!!buildId,mode:selected()?'scan':'project',stale};
  }
  function remember(){
    if(!flow||flow.remote||!workspace()||!SF.lab)return;
    const previous=stored()||{},value=flow.builtin?'':relative(makePath(flow.directory,flow.file));
    const recent=(Array.isArray(previous.recent)?previous.recent:[]).filter(p=>p!==value&&typeof p==='string');
    if(value)recent.unshift(value);
    SF.lab.save(key(),{file:value,target:flow.target,recent:recent.slice(0,9)});
  }
  function setTarget(name,arbitrary=false){
    if(!flow||buildId||pending)throw Error('请等待流程就绪');
    if(!validTarget(name)||(!arbitrary||flow.builtin)&&!flow.rules.some(r=>r.name===name))throw Error('请输入有效的独立 Make 目标');
    flow.target=name;remember();changed();
  }
  async function readPlan(directory,file,ticket,remote){
    const expected=Object.create(null);
    const paths=new Set(),parts=new Map(),map=new Map(),warnings=[];
    const work=[file];let text='';
    while(work.length){
      const rel=work.shift(),full=makePath(directory,rel);
      if(paths.has(full)||!remote&&!inside(full))continue;
      paths.add(full);
      let body;
      try{
        if(remote){const doc=await SF.api.sshReadFile(remote.sessionId,full);body=doc.content;expected[rel]=doc.revision;}
        else body=await SF.api.readTextFile(SF.hdlFiles.native(full));
      }
      catch(e){if(rel===file)throw e;warnings.push(rel);continue;}
      if(ticket!==revision)return null;
      parts.set(full,body);
      if(rel===file)text=body;
      for(const rule of recipes(body)){
        const prev=map.get(rule.name);
        if(!prev||!prev.line||!prev.help&&rule.help)map.set(rule.name,{...rule,source:rel,phony:!!(prev?.phony||rule.phony)});
        else if(rule.phony)prev.phony=true;
      }
      // Only inspect literal includes inside this workspace. Never evaluate a
      // shell expression, expand make variables or run a discovery recipe.
      for(const line of body.split(/\r?\n/)){
        const m=/^ *-?include +([^#]+)/.exec(line);if(!m)continue;
        for(const p of m[1].trim().split(/\s+/)){
          if(!/^[\p{L}\p{N}_.+/-]+$/u.test(p)||p.startsWith('/')||p.split('/').includes('..'))continue;
          const child=p.replace(/^(\.\/)+/,'');if(child)work.push(child);
        }
      }
    }
    return {text,rules:[...map.values()],paths,parts,warnings,expected};
  }
  function variablesOf(parts){
    return SF.verificationData?.defaults([...parts.values()].join('\n'))||new Map();
  }
  function configure(values,background=true){
    if(!flow||buildId||pending)throw Error('请先等待流程就绪');
    flow.variables=SF.verificationData.parameters(values);flow.background=background;changed();
  }
  async function loadRemote(remote,path,preferred){
    if(buildId)throw Error('请等待当前构建结束');
    const conn=SF.remote.sessionInfo(remote?.sessionId);
    if(!conn?.connected||!remote?.sessionId)throw Error('请先连接远程会话');
    if(!workspace())throw Error('请先选择本地工作区用于关联运行记录');
    if(!path.startsWith('/')||!isMakefile(path)||path.split('/').includes('..'))throw Error('请填写 Linux 主机上的 Makefile 绝对路径');
    const owner=workspace(),ticket=++revision;
    const directory=path.slice(0,path.lastIndexOf('/'))||'/',file=path.slice(path.lastIndexOf('/')+1);
    const task=pending=readPlan(directory,file,ticket,conn);changed();
    SF.jobs?.track?.(task,{title:'远端工程流程',stage:'读取配方',file,owner:'flow.load'});
    try{
      const plan=await task;
      if(!plan||ticket!==revision||owner!==workspace())return false;
      const target=plan.rules.some(r=>r.name===preferred)?preferred:plan.rules[0]?.name||'';
      flow={...plan,owner,target,directory,file,builtin:false,background:true,remote:conn,available:[file],config:{make:'make',files:[file]},defaults:variablesOf(plan.parts),variables:{}};
      stale=false;loadError='';report('已载入远端流程 · '+conn.label);return true;
    }finally{if(pending===task){pending=null;changed()}}
  }
  async function apply(requested,preferred,manual=false){
    if(buildId)throw Error('请先停止当前构建');
    const ticket=++revision,owner=workspace(),path=norm(requested);
    const builtin=!path,folder=builtin?norm(owner):path.slice(0,path.lastIndexOf('/'));
    if(!builtin&&(!isMakefile(path)||!inside(path))){
      loadError='请选择工程中的 Makefile、GNUmakefile、Makefile.*、.mk 或 .mak';
      changed();throw Error(loadError);
    }
    const file=builtin?'':path.split('/').at(-1);
    const init=async()=>{
      const info=SF.api.available&&owner?await invoke('hdl_info',{directory:SF.hdlFiles.native(folder)}):null;
      const config=info||{directory:folder,files:[],make:null,verilator:null};
      if(ticket!==revision||owner!==workspace())return false;
      const directory=norm(config.directory);
      const exists=config.files.includes(file)||/^[A-Za-z]:/.test(directory)&&config.files.some(f=>f.toLowerCase()===file.toLowerCase());
      if(!builtin&&!exists)throw Error('没有找到 '+file+'。请选择其他流程或切回内置 Makefile。');
      const data=builtin?{text:config.builtin||template([], '',true),rules:config.builtin?recipes(config.builtin):presets(),paths:new Set(),warnings:[]}:
        await readPlan(directory,file,ticket);
      if(ticket!==revision||owner!==workspace()||!data)return false;
      const goal=/^ *\.DEFAULT_GOAL\s*(?::?=)\s*([a-zA-Z0-9_][\w.+/@-]*)/m.exec(data.text)?.[1];
      const target=[preferred,goal].find(v=>v&&data.rules.some(r=>r.name===v))||data.rules[0]?.name||'';
      flow={...data,builtin,file,directory,target,config,available:config.files,owner,variables:{},defaults:builtin?new Map():variablesOf(data.parts)};
      stale=false;loadError='';
      if(manual)remember();
      return true;
    };
    const task=pending=Promise.resolve().then(init);
    SF.jobs?.track?.(task,{title:'工程流程',stage:'读取配方',file:file||'内置 Makefile',owner:'flow.load'});
    changed();
    try{return await task;}
    catch(e){
      if(ticket!==revision||owner!==workspace())return false;
      if(!manual||!flow){loadError=String(e?.message||e);flow=null;report(loadError,'error');}
      throw e;
    }finally{if(pending===task){pending=null;changed();}}
  }
  function ensure(){
    if(pending)return pending;
    if(flow&&flow.owner===workspace())return Promise.resolve(true);
    if(loadError)return Promise.resolve(false);
    const saved=stored();
    return apply(typeof saved?.file==='string'&&saved.file?makePath(workspace(),saved.file):'',saved?.target);
  }
  function refresh(){
    if(flow?.remote)return loadRemote(flow.remote,makePath(flow.directory,flow.file),flow.target);
    const prior=flow||stored()||{};
    return apply(flow?flow.builtin?'':makePath(flow.directory,flow.file):prior.file?makePath(workspace(),prior.file):'',prior.target);
  }
  async function load(path,preferred){
    if(SF.remoteWorkspace?.owns(path)){const {m,p}=SF.remoteWorkspace.resolve(path);return loadRemote(m,p,preferred)}
    if(!path||!isMakefile(path))throw Error('请选择 Makefile、GNUmakefile、Makefile.*、.mk 或 .mak');
    if(!inside(path)){
      const dir=norm(path).slice(0,norm(path).lastIndexOf('/'));
      if(!dir||!confirm('此 Makefile 位于当前工作区外。切换工作区到所选目录？\n\n'+dir))return false;
      if(!await SF.appActions.switchWorkspace(SF.hdlFiles.native(dir)))return false;
    }
    const ok=await apply(path,preferred,true);
    if(ok){if(!SF.dock.verificationMode?.()){SF.dock.revealPanel('hdl');SF.hdl.show('project');}report('');}
    return ok;
  }
  async function folder(dir,target){
    const config=await invoke('hdl_info',{directory:SF.hdlFiles.native(norm(dir))});
    const file=config.files.find(f=>f==='Makefile')||config.files[0];
    if(!file)throw Error('此目录中没有 Makefile');
    return load(makePath(config.directory,file),target);
  }
  async function create(){
    const {files,top}=input();
    if(files.some(f=>f.text!=null))throw Error('请先保存示例或粘贴的源码，再导出独立的 Makefile');
    const path=makePath(workspace(),'Makefile');
    await invoke('write_text_file',{path:SF.hdlFiles.native(path),content:template(files.map(f=>f.name),top),createOnly:true});
    await load(path);
  }
  const limitKey='make-limit.v1';
  const policyKey=(owner,directory,file,target)=>'make-resources.v1.'+JSON.stringify([owner,directory,file,target]);
  function policyFor(active,target){
    const {owner,directory,file}=active;
    const selected=SF.lab.read(policyKey(owner,directory,file,target),null)||
      SF.lab.read(policyKey(owner,directory,'','*'),{});
    return {parallel:selected.parallel===true,resources:Array.isArray(selected.resources)?selected.resources:[]};
  }
  async function configureQueue(){
    const {field,label,modal,read,save}=SF.lab;
    const owner=workspace(),active=state(),target=active.target||'lint';
    const opts=policyFor({...active,owner},target);
    const limit=field('全局构建名额',read(limitKey,2),null,{type:'number',min:1,max:32,step:1});
    const scope=field('资源声明适用范围','target',[['target','当前配方 · '+target],['project','当前工程']]);
    const parallel=field('允许自定义流程与其他工程同时构建',opts.parallel,null,{type:'checkbox'});
    const resources=field('独占资源，逗号分隔',opts.resources.join(', '));
    resources.placeholder='board-01, shared-output';
    const dlg=modal('并行与排队',{text:'名额只统计 Make 进程。相同工程、目录重叠或独占同名资源时排队。未声明的自定义流程默认独占。修改资源对新任务生效。',submit:async()=>{
      if(workspace()!==owner||!limit.checkValidity()||!limit.value)throw Error('请检查工程和名额');
      const updated=resources.value.split(/[,，]/).map(s=>s.trim()).filter(Boolean);
      const changing=scope.value==='project'||parallel.checked!==opts.parallel||JSON.stringify(updated)!==JSON.stringify(opts.resources);
      if(changing&&[...records.values()].some(j=>j.live&&j.owner===owner&&j.stage.startsWith('等待'))){
        throw Error('请先取消本工程的排队任务，再更改资源声明');
      }
      await invoke('hdl_limit',{limit:Number(limit.value)});
      save(limitKey,Number(limit.value));
      if(!changing)return;
      const key=scope.value==='target'?policyKey(owner,active.directory,active.file,target):policyKey(owner,active.directory,'','*');
      save(key,{parallel:parallel.checked,resources:updated});
    }});
    dlg.body.append(label(limit),label(scope),label(parallel),label(resources));dlg.show(limit);
  }
  // Keep the WebView message pump running while the operator checks the
  // recipe. Native synchronous confirm() could stall subsequent async IPC.
  let reviewPending=false;
  function reviewBuild({target,directory,command,notice,builtin,yosys}){
    if(reviewPending)return Promise.resolve(false);
    const {modal,note,el}=SF.lab;
    return new Promise((resolve,reject)=>{
      let accepted=false;
      const simulate=yosys?SF.lab.field('完成后启动交互仿真',false,null,{type:'checkbox'}):null;
      const dialog=modal('确认构建 · '+target,{apply:'运行 '+target,
        text:yosys?'使用随应用提供的本地 Yosys，在隔离的内存文件系统中综合。不会改写工程文件。':builtin?'内置 Verilator 流程会读取磁盘上已保存的源码。':
          'Makefile 及其包含文件可以执行命令。请核对路径，只运行可信流程。',
        submit(){accepted=yosys?{simulate:simulate.checked}:true;}});
      dialog.dialog.classList.add('make-review');
      dialog.body.append(el('strong','make-location',directory),el('code','make-command',command),note(notice));
      if(simulate)dialog.body.append(SF.lab.label(simulate));
      dialog.dialog.addEventListener('close',()=>{reviewPending=false;resolve(accepted);},{once:true});
      reviewPending=true;
      try{dialog.show(dialog.foot.querySelector('button'));}
      catch(e){reviewPending=false;dialog.dialog.remove();reject(e);}
    });
  }
  async function run(target,{enqueue=false,variables,origin,automatic=false}={}){
    if(buildId&&!enqueue)throw Error('已有构建在运行，可从运行菜单追加排队');
    if(!await ensure()||!flow)throw Error(loadError||'请先选择 Makefile');
    const active=flow,owner=workspace();
    target=String(target||active.target).trim();
    if(!validTarget(target))throw Error('请输入单个有效目标名称');
    const yosys=localYosys(active,target);
    if(automatic&&!yosys)return false;
    if(!yosys&&!active.config.make)throw Error('未检测到 GNU Make，请配置工具链');
    if(yosys&&[...records.values()].some(j=>j.yosys&&j.live))throw Error('原理图正在生成，请先停止当前任务');
    const {file,directory,builtin,remote}=active;
    const location=SF.remoteWorkspace?.primary();
    if(location&&(!remote||location.sessionId!==remote.sessionId||!inside(directory,location.root)&&directory!==location.root))throw Error('请在当前远端文件夹中选择 Makefile，或切回本地工作区');
    const background=!!remote&&active.background!==false;
    if(remote&&SF.remoteRuns?.busy(remote,directory))throw Error('该目录中已有恢复的任务，请等待结束或停止后再运行');
    if(origin&&(origin.owner!==owner||origin.directory!==directory||origin.file!==file||origin.remote?.sessionId!==remote?.sessionId||origin.plan!==active))
      throw Error('流程已切换或重新载入，请核对当前参数后再运行');
    variables=SF.verificationData?.parameters(variables||active.variables)||{};
    let expected;
    const preset=builtin?input():null;
    const policy={owner,...policyFor(active,target),files:[]};
    if(builtin){
      if(!active.rules.some(r=>r.name===target))throw Error('内置 Makefile 没有这个目标');
      if(!yosys)preview();
      if(!preset.files.some(f=>/\.s?v$/i.test(f.name)))throw Error('请先加入 .sv 或 .v 文件');
      if(!yosys&&!active.config.verilator)throw Error('未找到 Verilator，请检查 HDL 工具链');
    }else{
      if(remote&&!SF.remote.sessionInfo(remote.sessionId).connected)throw Error('该远端会话已断开，请重新连接并载入流程');
      const plan=await readPlan(directory,file,revision,remote);
      if(active!==flow||!plan||owner!==workspace())return;
      expected=plan.expected;
      policy.files=[...plan.paths].map(p=>[relative(p,directory),plan.parts.get(p)??null]);
      if(stale||plan.parts.size!==active.parts.size||[...plan.parts].some(([name,text])=>active.parts.get(name)!==text)){await refresh();throw Error('流程文件已变更，请核对刷新后的配方再运行');}
    }
    const steps=yosys?synthesisSteps(active):null;
    if(yosys&&Object.keys(variables).some(k=>k!=='TOP'))throw Error('内置 schematic 只接受 TOP 参数。自定义命令请使用工程 Makefile。');
    const selectedTop=yosys?(variables.TOP||preset.top||''):null;
    const command=yosys?'内置 Makefile · schematic → Yosys (WASM) · '+(selectedTop||'自动顶层'):
      'make -f '+(builtin?'-':JSON.stringify(file))+' -- '+target+
      Object.entries(variables).map(([k,v])=>' '+k+'='+v).join('');
    const notice=yosys?preset.files.length+' 个源文件 · 读取当前源文件清单，无需外部 GNU Make 或 Verilator':remote?'远端 Linux · '+(background?'断线后保留，私有日志写入 /tmp，可重连查看':'跟随连接 · 断开时请求终止')+' · 独占执行':(builtin||policy.parallel?'允许跨工程并行':'独占执行')+(policy.resources.length?' · '+policy.resources.join('、'):'');
    const accepted=automatic?{}:await reviewBuild({target,directory:remote?remote.label+' · '+directory:directory,command,notice,builtin,yosys});
    if(!accepted)return false;
    const latestPolicy=policyFor(active,target);
    if(stale||policy.parallel!==latestPolicy.parallel||JSON.stringify(policy.resources)!==JSON.stringify(latestPolicy.resources))
      throw Error('流程或资源声明已更改，请重新确认');
    if(active!==flow||owner!==workspace()||buildId&&!enqueue)return false;
    if(!buildId&&!automatic)setTarget(target,true);
    const id=buildId=crypto.randomUUID(),log=yosys?{}:new window.__TAURI__.core.Channel();
    const parsed=SF.verificationData?.stream();
    const job={owner,id,target,directory,file,command,variables,remote,background,yosys,plan:active,started:Date.now(),cases:parsed?.cases||[],artifacts:[],live:true,stage:'正在执行',text:command+'\n',issues:[],listeners:new Set()};
    records.set(id,job);currentLog=id;
    SF.runLog?.write(job,'command',command+'\n');
    const begin=performance.now();
    $('issues').replaceChildren();
    paint(job);report('正在执行 '+target,'running');
    const task=SF.jobs?.start({title:yosys?'生成 HDL 原理图':SF.basename(owner)+' · 构建',stage:target,session:id,independent:true,file:file||'内置 Makefile',panel:yosys?'lab-flow':'hdl',
      cancel:()=>stop(id),locate:()=>inspect(job)});
    log.onmessage=msg=>{
      if(!job.live)return;
      const channel=typeof msg==='string'?'combined':msg.stream;
      msg=typeof msg==='string'?msg:msg.text;
      SF.runLog?.write(job,channel,msg);
      parsed?.push(msg);
      job.text=(job.text+msg).slice(-160000);
      if(!job.frame)job.frame=requestAnimationFrame(()=>paint(job));
    };
    let code;
    try{
      if(yosys){
        const result=await SF.hdl.generate({top:selectedTop,steps,automatic,backend:'worker',simulate:!!accepted.simulate,progress(update){
          if(!job.live||job.cancelled)return;
          task?.update(update);job.stage=update.stage;
          if(job.owner===workspace()&&currentLog===id){
            $('outcome').textContent=update.stage;
            const label=document.querySelector('.vf-targets [data-goal="schematic"] .vf-stage');
            if(label)label.textContent=update.stage;
          }
        }});
        if(job.cancelled)throw Error('已停止');
        code=0;job.exitCode=0;job.status='ok';
        job.stage='成功 · '+result.stats.devices+' 元件，'+result.stats.connectors+' 连线';
        log.onmessage({stream:'stdout',text:result.log+'\n'});
        task?.done();
        if(!automatic&&owner===workspace()&&SF.hdl.currentTab()==='project'&&SF.dock?.isPanelVisible?.('lab-flow'))SF.hdl.show('graph');
        return code;
      }
      const status=new window.__TAURI__.core.Channel();
      status.onmessage=stage=>{
        if(!job.live)return;
        if(stage==='DW_RUN_STARTED'){SF.remoteRuns?.track(job);stage='后台运行中';}
        job.stage=stage;task?.update({stage:target+' · '+stage});paint(job);
        if(job.owner===workspace()&&currentLog===id)report(target+' · '+stage,'running');
      };
      await invoke('hdl_limit',{limit:SF.lab.read(limitKey,2)});
      if(owner!==workspace())throw Error('提交前工程已切换，请重新确认');
      if(job.cancelled)throw Error('已停止');
      const before=await SF.verification?.snapshot(job);
      if(job.cancelled||owner!==workspace())throw Error('已停止');
      code=remote?await invoke('hdl_remote_run',{directory,file,target,id,log,sessionId:remote.sessionId,variables,expected,status,background}):
        await invoke('hdl_run',{directory:SF.hdlFiles.native(directory),file,preset,target,id,log,policy,status,variables});
      const summary=parsed?.finish();
      job.exitCode=code;
      job.artifacts=await SF.verification?.products(job,before,summary?.products)||[];
      const {issues,vcsFatal}=diagnostics(job.text);job.issues=issues;
      if(summary?.first)job.issues.unshift(summary.first);
      job.stage=code?'失败，Make 退出码 '+code:summary?.error?'失败 · '+summary.error:vcsFatal?'VCS 报告 Fatal，请检查 simv -exitstatus':'成功';
      job.status=code||summary?.error?'error':vcsFatal?'warning':'ok';
      if(code||vcsFatal||summary?.error)task?.fail(job.stage);else task?.done();
    }catch(err){
      if(yosys&&!(job.cancelled||err?.name==='AbortError'))log.onmessage({stream:'stderr',text:(SF.hdl._state().log||err.message)+'\n'});
      if(background&&String(err).includes('DW_RUN_DETACHED')){
        job.detached=true;job.stage='SSH 已断开，等待恢复';job.status='waiting';
        task?.invalidate(job.stage);SF.remoteRuns?.detached(job);
      }else if(job.cancelled||err?.name==='AbortError'||task?.signal.aborted||String(err).includes('已停止')){
        job.stage=remote?'已请求远端停止 · 请核对衍生进程':'已停止';job.status='cancelled';task?.invalidate(job.stage);
      }else{
        job.stage=String(err?.message||err);job.status='error';task?.fail(err);
        if(owner===workspace())throw err;
      }
    }finally{
      job.live=false;if(background&&!job.detached)SF.remoteRuns?.completed(job);job.duration=((performance.now()-begin)/1000).toFixed(2);
      if(job.frame)cancelAnimationFrame(job.frame);
      if(buildId===id)buildId=[...records.values()].reverse().find(j=>j.owner===workspace()&&j.live)?.id||'';
      SF.runLog?.write(job,'status',job.stage+' · '+job.duration+' s\n');
      paint(job);
      if(currentLog===id&&owner===workspace()){
        report(target+' · '+job.stage+' · '+job.duration+' s',job.status);
        renderIssues(job,$('issues'));
      }
      const archived=[...records.values()].filter(x=>!x.live&&!x.listeners.size);
      for(const old of archived.slice(0,-40))records.delete(old.id);
      changed();
    }
    return code;
  }
  const records=new Map();
  let currentLog='';
  function paint(job){
    job.frame=0;
    if(job.owner===workspace()&&job.id===currentLog){
      const stream=$('log'),follow=stream.scrollTop+stream.clientHeight>=stream.scrollHeight-16;
      stream.textContent=job.text;
      if(follow)stream.scrollTop=stream.scrollHeight;
    }
    SF.verification?.update(job);
    for(const fn of job.listeners)fn();
  }
  function renderIssues(job,node){
    node.replaceChildren();
    for(const {path,row,column} of job.issues){
      const link=document.createElement('button');
      link.type='button';link.textContent=path+':'+row;
      link.title=job.owner+' · '+path+' 第 '+row+' 行';
      link.onclick=guard(async()=>{
        if(job.remote)return SF.verification.openSource(job,{path,row,column});
        const full=SF.hdlFiles.native(makePath(job.directory,path));
        if(!inside(full,job.owner))throw Error('诊断路径不在原工程内');
        if(workspace()!==job.owner){
          if(!confirm('切回 '+job.owner+' 定位诊断？'))return;
          if(!await SF.appActions.switchWorkspace(job.owner))return;
        }
        if(workspace()!==job.owner)return;
        node.closest('dialog')?.close();
        await SF.appActions.withVisibleEditor(()=>SF.appActions.openDocAtLine(full,row-1,
          {kind:'hdl',column:column-1,width:1}));
      });
      node.append(link);
    }
  }
  function inspect(job){
    const {modal,note,btn}=SF.lab;
    const dlg=modal((job.yosys?'Yosys · ':'make ')+job.target,{wide:true,text:job.directory});
    const state=note(''),output=document.createElement('pre'),issues=document.createElement('div');
    output.className='desk-build-log';
    const cancel=btn('停止此任务',null,guard(()=>stop(job.id)));
    const refresh=()=>{
      const follow=output.scrollHeight-output.scrollTop-output.clientHeight<24;
      output.textContent=job.text;if(follow)output.scrollTop=output.scrollHeight;
      state.textContent=job.stage;cancel.disabled=!job.live;
      if(!job.live)renderIssues(job,issues);
    };
    dlg.body.append(state,output,issues,cancel);
    job.listeners.add(refresh);
    dlg.body.closest('dialog').addEventListener('close',()=>job.listeners.delete(refresh),{once:true});
    dlg.show(cancel);refresh();
  }
  function taskItems(){
    const groups=new Map();
    function group(owner){
      if(!groups.has(owner))groups.set(owner,[]);
      return groups.get(owner);
    }
    for(const job of [...records.values()].reverse()){
      const id=job.id;
      group(job.owner).push({id:'job-'+id,label:job.target+' · '+job.stage,sub:[
        {id:'log-'+id,label:'查看输出与诊断',run:()=>inspect(job)},
        {id:'stop-'+id,label:'停止此构建',enabled:job.live,title:job.live?'':'任务已结束',run:()=>stop(id)}]});
    }
    for(const session of SF.simSession?.sessions()||[]){
      const owner=session.owner,attached=session.options.method==='attach';
      group(owner).push({id:'sim-'+session.ctx.id,label:session.tape.record.name,sub:[
        {id:'sim-select',label:'查看仿真',enabled:owner===workspace(),title:'请先切回仿真工程',run:()=>SF.simSession.present(session)},
        {id:'sim-detach',label:attached?'断开附加':'结束仿真',run:guard(async()=>{
          if(!session.closed&&confirm('确认操作 '+owner+' 的仿真会话？'))await SF.simSession.disconnect(session,!attached);
        })}]});
    }
    for(const device of SF.deviceHub?.sessions()||[]){
      group(device.project).push({id:'device-'+device.id,label:device.name+' · 断开设备',enabled:!!device.streaming,
        title:device.streaming?'':'设备未连接',run:guard(()=>device.registered&&device.disconnect())});
    }
    const items=[{sep:true},{id:'make-queue',label:'并行与排队…',run:guard(configureQueue)}];
    if(buildId&&flow)items.push({id:'make-next',label:'追加到队列',sub:flow.rules.map(r=>({
      id:'enqueue-'+r.name,label:r.name,run:guard(()=>run(r.name,{enqueue:true}))}))});
    return items.concat([...groups].map(([owner,sub],i)=>({id:'jobs-'+i,label:SF.basename(owner)+' · '+sub.length+' 项任务',title:owner,sub})));
  }
  function stop(id=buildId){
    if(typeof id!=='string')id=buildId;
    const active=records.get(id);
    if(active?.resumed)return SF.remoteRuns.stop(active);
    if(active?.live){
      active.cancelled=true;
      if(active.yosys){SF.hdl.cancelSynth('已停止');return true}
      return invoke('hdl_stop',{id});
    }
  }
  function reset(){
    buildId=currentLog='';
    generation++;revision++;
    loose=flow=pending=null;stale=false;loadError='';
    $('top').replaceChildren();$('top').hidden=$('scan-state').hidden=true;
    $('scan-state').textContent='';$('log').textContent='';$('issues').replaceChildren();report('');
    document.getElementById('hdl-panel').classList.remove('flow-loose');
    SF.projectDeck?.opened();
  }
  document.addEventListener('sf:workspace-changed',()=>{
    const history=[...records.values()].reverse().filter(x=>x.owner===workspace());
    const latest=history.find(j=>j.live)||history[0];
    if(latest){
      currentLog=latest.id;if(latest.live)buildId=latest.id;
      paint(latest);renderIssues(latest,$('issues'));report(latest.target+' · '+latest.stage,latest.status);
    }
  });
  document.addEventListener('sf:workspace-location',()=>{generation++;if(loose){loose=null;$('top').hidden=$('scan-state').hidden=true;document.getElementById('hdl-panel')?.classList.remove('flow-loose');}changed()});
  function saved(path){if(path&&flow?.paths.has(norm(path))){stale=true;changed();}}
  SF.hdlWorkflow={adopt:job=>{records.set(job.id,job);changed();},changed,local:()=>{if(buildId)return;flow=null;loadError='';return ensure()},diagnostics,configure,loadRemote,renderIssues,configureQueue,taskItems,tasks:()=>[...records.values()],reset,selected,mode,scan,roots,selectBuild:folder,top:()=>selected()?top():null,recipes,template,
    state,ensure,load,folder,create,refresh,run,stop,preview,stored,isMakefile,saved,localYosys,
    autoSchematic:guard(async()=>{
      if(!buildId&&await ensure()&&flow?.builtin&&!buildId&&!SF.remoteWorkspace?.primary())
        return run('schematic',{automatic:true,variables:{}});
      return false;
    }),
    builtin:async()=>{const ok=await apply('','lint',true);if(ok)report('');return ok;},
    pickTarget:setTarget};
  $('top').onchange=()=>{SF.hdlDesign.focusTop?.($('top').value);changed();};
})(globalThis);
