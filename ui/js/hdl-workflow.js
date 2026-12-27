/* Makefile discovery is text-only. No -p/-n or shell expansion on open. */
(function(root){
  'use strict';
  function recipes(text) {
    const rules=new Map();
    let define=0, phony=new Set();
    for(const line of text.replace(/\\\r?\n[ \t]*/g,' ').split(/\r?\n/)) {
      if(line.startsWith('\t'))continue;
      if(/^\s*define\s/.test(line))define++;
      if(/^\s*endef\b/.test(line)){define=Math.max(0,define-1);continue;}
      if(define)continue;
      const match=/^\s*([^:#=]+?)\s*::?(?![:=])\s*([^;#]*)(?:;[^#]*)?(?:#\s*(.*))?$/.exec(line);
      if(!match)continue;
      if(match[1]==='.PHONY'){for(const item of match[2].split(/\s+/))phony.add(item);continue;}
      for(const name of match[1].trim().split(/\s+/)){
        if(!/^[a-zA-Z0-9_][\w.+/@-]*$/.test(name))continue;
        rules.set(name,{name,deps:match[2].trim(),help:(match[3]||'').replace(/^#\s*/,'')});
      }
    }
    for(const name of phony)if(/^[a-zA-Z0-9_][\w.+/@-]*$/.test(name)&&!rules.has(name))rules.set(name,{name});
    return [...rules.values()].map(r=>({...r,phony:phony.has(r.name)}));
  }
  function template(files,top){
    if(top && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(top))throw Error('请使用普通顶层模块名，或直接编写 Makefile');
    const units=files.filter(path=>/\.(sv|v)$/i.test(path));
    if(!units.length)throw Error('请先选择并保存 .sv 或 .v 源文件');
    const quote=path=>{
      const name=path.replace(/\\/g,'/');
      if(!/^[\p{L}\p{N}_. +/@-]+$/u.test(name)||name.startsWith('-')||name.split('/').includes('..'))
        throw Error('请在 Makefile 中手动填写特殊文件名 '+path);
      return '"'+name+'"';
    };
    const includes=[...new Set(files.filter(p=>/\.s?vh$/i.test(p)).map(p=>p.replace(/\\/g,'/').replace(/[^/]+$/,'')||'.'))];
    return [
      '# DigWriter HDL IDE · GNU Make','VERILATOR ?= verilator','TOP ?= '+top,
      'SRC := '+units.map(quote).join(' '),
      'FLAGS := --timing --trace $(if $(TOP),--top-module $(TOP)) '+includes.map(p=>'-I'+quote(p)).join(' '),
      '.PHONY: lint model build sim',
      'lint: ## 检查语法和设计告警','\t$(VERILATOR) --lint-only $(FLAGS) $(SRC)',
      'model: ## 生成 C++ 模型','\t$(VERILATOR) --cc $(FLAGS) $(SRC)',
      'build: ## 编译可执行仿真模型','\t$(VERILATOR) --binary -j 2 $(FLAGS) -o dw_sim $(SRC)',
      'sim: build ## 运行测试平台','\t./obj_dir/dw_sim',''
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
  const norm=s=>s.replace(/\\/g,'/').replace(/\/+$/,'');
  const invoke=(name,args)=>SF.api.invoke(name,args);
  const note=s=>{$('state').removeAttribute('data-status');$('state').textContent=String(s?.message||s);};
  const guard=fn=>async()=>{try{await fn();}catch(e){note(e);}};
  let loose=null, generation=0, buildId='', config=null,dir='',makeRevision=0,selection=0;
  const selected=()=>loose?.root===workspace()?loose.files:null;
  function roots(answer) {
    if(!answer||!selected())return;
    const names=answer.roots.map(i=>answer.nodes[i]).filter(n=>n.kind==='instance').map(n=>n.type);
    const prev=$('top').value;
    $('top').replaceChildren(...names.map(n=>new Option(n,n)));
    if(names.includes(prev))$('top').value=prev;
    $('top').hidden=!names.length;
    $('scan-state').textContent=selected().length+' 文件 · '+names.length+' 个顶层';
  }
  function mode(value){
    generation++;
    if (value==='project') $('top').replaceChildren();
    loose=value==='scan'?{root:workspace(),files:[]}:null;
    $('mode').value=value;$('top').hidden=true;
    $('scan').hidden=!loose;
    $('scan-state').textContent=loose?'仅读取工作区，不修改工程清单':'';
    document.getElementById('hdl-panel').classList.toggle('flow-loose',!!loose);
    SF.hdlDesign.invalidate();
    if(SF.hdl?.show)SF.hdl.show(loose?'design':'project');
  }
  async function scan(){
    if(!loose)mode('scan');
    const ticket=++generation,root=workspace();
    $('top').hidden=true;
    loose={root,files:[]};
    SF.hdlDesign.invalidate();
    $('scan-state').textContent='正在扫描…';
    $('scan').disabled=true;
    try{
      const snapshot=await SF.api.workspaceSnapshot();
      if(root!==workspace()||ticket!==generation)return;
      const files=snapshot.files.filter(f=>/\.svh?$/i.test(f.path)).map(f=>{
        const rel=norm(f.path).slice(norm(snapshot.root).length+1);
        return {name:rel.split('/').pop(),path:f.path,rel};
      });
      loose={root,files};
      $('scan-state').textContent=files.length?'正在分析 '+files.length+' 个文件':'没有找到 .sv 源文件';
      if(!files.length)return;
      SF.hdl.show('design');
    }catch(e){if(ticket===generation)$('scan-state').textContent=String(e);}
    finally{$('scan').disabled=false;}
  }
  async function chooseFile(){
    const token=++selection,target=$('file').value;
    $('targets').replaceChildren();$('code').textContent='';
    if(!target)return;
    const source=await SF.api.readTextFile(dir+'/'+target);
    if(token!==selection)return;
    $('code').textContent=source;
    const rows=recipes(source);
    for(const row of rows){
      const button=document.createElement('button');
      button.type='button';button.textContent=row.name;button.title=[row.help,row.deps].filter(Boolean).join(' · ')||row.name;
      button.onclick=()=>{$('target').value=row.name;$('target').focus();note(button.title);};
      $('targets').append(button);
    }
    $('target').value=rows[0]?.name||'';
    note(rows.length?rows.length+' 个目标 · 选择后点运行':'动态目标可直接输入名称');
  }
  async function discover(folder=dir||workspace()){
    const revision=++makeRevision;selection++;
    config=null;
    $('file').replaceChildren();$('targets').replaceChildren();$('target').value='';$('code').textContent='';
    $('where').textContent='';$('tools').textContent='正在检测…';note('');
    const result=await invoke('hdl_info',{directory:folder});
    if(revision!==makeRevision)return;
    config=result;dir=norm(config.directory);
    $('where').textContent=dir;$('where').title=dir;
    $('tools').textContent=[config.make?'GNU Make':'未找到 Make',config.verilator?'Verilator':'未找到 Verilator'].join('  ·  ');
    $('tools').title=[config.make,config.verilator].filter(Boolean).join('\n');
    $('file').replaceChildren(...config.files.map(f=>new Option(f,f)));
    if(config.files.length)await chooseFile();
    else note('目录中没有 Makefile，可生成或切换构建目录');
  }
  async function create(){
    const files=selected()||SF.hdl.getSources();
    if(files.some(f=>!f.path))throw Error('示例或粘贴的源码请先生成 filelist 落盘，或选择工作区源文件');
    const top=selected()?$('top').value:document.getElementById('hdl-top').value.trim();
    const paths=files.map(f=>norm(f.path).slice(norm(workspace()).length+1));
    await invoke('write_text_file',{path:norm(workspace())+'/Makefile',content:template(paths,top),createOnly:true});
    await discover(workspace());
    $('file').value='Makefile';await chooseFile();
  }
  async function run(){
    if(buildId)return;
    const target=$('target').value.trim(),file=$('file').value,directory=dir;
    if(!file||!config)throw Error('请先选择 Makefile');
    if(!/^[\w.][\w.+/@-]*$/.test(target))throw Error('请输入单个目标名称');
    if(!confirm('运行本地工程命令？\n\n'+directory+'\nmake -f '+file+' -- '+target+'\n\n将执行 Makefile 中的任意命令，使用磁盘上已保存的文件。请先确认来源可信。'))return;
    const id=buildId=crypto.randomUUID(),log=new window.__TAURI__.core.Channel();
    const stream=$('log');
    let chunks='',frame=0;
    stream.textContent='make -f '+file+' -- '+target+'\n';
    $('output').open=true;$('run').disabled=true;$('stop').hidden=false;
    $('issues').replaceChildren();
    function flush(){
      frame=0;
      const follow=stream.scrollTop+stream.clientHeight>=stream.scrollHeight-16;
      stream.textContent=(stream.textContent+chunks).slice(-160000);
      chunks='';
      if(follow)stream.scrollTop=stream.scrollHeight;
    }
    log.onmessage=msg=>{if(id===buildId){chunks+=msg;if(!frame)frame=requestAnimationFrame(flush);}};
    const begin=performance.now(),owner=workspace();
    note('正在执行 '+target);
    const task=SF.jobs?.start({title:'工程构建',stage:target,session:id,independent:true,file,panel:'hdl',
      cancel:()=>invoke('hdl_stop',{id}),locate:()=>{SF.dock.revealPanel('hdl');SF.hdl.show('project');$('output').open=true;}});
    let code;
    try{
      code=await invoke('hdl_run',{directory,file,target,id,log});
    }catch(err){
      if(task?.signal.aborted||String(err).includes('已停止')){task?.invalidate('已停止');note(target+' 已停止');}
      else{task?.fail(err);throw err;}
    }finally{
      if(frame)cancelAnimationFrame(frame);
      flush();
      buildId='';$('run').disabled=false;$('stop').hidden=true;
      const {issues,vcsFatal}=diagnostics(stream.textContent);
      if(code!=null){
        const result=code?'失败，Make 退出码 '+code:vcsFatal?'Make 返回 0，但 VCS 报告 Fatal。请检查 simv -exitstatus':'成功';
        if(code||vcsFatal)task?.fail(result);else task?.done();
        note(target+' · '+result+' · '+((performance.now()-begin)/1000).toFixed(2)+' s');
        $('state').dataset.status=code?'error':vcsFatal?'warning':'ok';
      }
      const fragment=document.createDocumentFragment();
      for(const {path,row,column} of issues){
        const link=document.createElement('button');
        link.type='button';
        link.textContent=path+':'+row;
        link.title='跳转到 '+path+' 第 '+row+' 行，第 '+column+' 列';
        link.onclick=guard(async()=>{
          if(workspace()!==owner)throw Error('工作区已切换，请重新构建');
          const full=SF.hdlFiles.native(directory+'/'+path);
          const opened=await SF.appActions.withVisibleEditor(()=>SF.appActions.openDocAtLine(full,row-1,
            {kind:'hdl',column:column-1,width:1}));
          if(opened===false)SF.toast?.('无法定位到 '+link.textContent);
        });
        fragment.append(link);
      }
      $('issues').replaceChildren(fragment);
    }
  }
  function reset(){
    ++generation;++makeRevision;++selection;config=null;dir='';loose=null;
    $('mode').value='project';$('build').open=false;$('scan').hidden=$('top').hidden=true;
    $('scan-state').textContent='';document.getElementById('hdl-panel').classList.remove('flow-loose');
  }
  let openingBuild=false;
  async function selectBuild(folder,target){
    if(buildId)throw Error('请等待或停止当前构建');
    SF.hdl.show('project');
    dir=norm(folder);
    if(!$('build').open){
      openingBuild=true;
      $('build').open=true;
    }
    await discover(dir);
    $('target').value=target;
    $('target').focus();
    $('run').scrollIntoView?.({block:'nearest'});
  }
  SF.hdlWorkflow={reset,selected,scan,roots,selectBuild,top:()=>selected()?$('top').value:null,recipes,template};
  $('mode').onchange=()=>mode($('mode').value);
  $('scan').onclick=scan;
  $('top').onchange=()=>SF.hdlDesign.focusTop?.($('top').value);
  $('build').ontoggle=guard(async()=>{
    if(openingBuild){openingBuild=false;return;}
    if($('build').open&&!buildId)await discover();
  });
  $('dir').onclick=guard(async()=>{const folder=await SF.api.pickFolder();if(folder)await discover(folder);});
  $('file').onchange=guard(chooseFile);
  $('refresh').onclick=guard(()=>discover());
  $('create').onclick=guard(create);
  $('run').onclick=guard(run);
  $('stop').onclick=guard(()=>invoke('hdl_stop',{id:buildId}));
})(globalThis);
