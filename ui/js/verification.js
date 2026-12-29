// Live HDL verification workspace. Reuse the editor, hierarchy, build queue,
// native traces and the report reader; this module owns presentation only.
(function(SF){
  'use strict';
  const {el,btn,field,label,note,modal,row,handle,virtual}=SF.lab;
  const wb=SF.workbench,flow=SF.hdlWorkflow,data=SF.verificationData;
  const get=id=>document.getElementById(id);
  const resultsId='lab-verification',matrixId='lab-regression';
  const active=()=>!!SF.layoutStudio||SF.dock.verificationMode?.();
  const owner=()=>SF.appActions?.getWorkspaceRoot?.()||'';
  const local=(dir,name)=>SF.hdlFiles.native(dir.replace(/[\\/]+$/,'')+'/'+name);
  const join=(dir,name)=>dir.replace(/\/+$/,'')+'/'+name;
  const pathOf=(job,name)=>job.remote?join(job.directory,name):local(job.directory,name);
  const remoteOf=job=>{
    const remote=SF.remote.sessionInfo(job.remote.sessionId);
    if(!remote.connected||remote.fingerprint!==job.remote.fingerprint)throw Error('远端会话已断开或发生变化，请重新连接并载入流程');
    return remote;
  };
  const icon=(text,glyph,run,css='')=>{
    const button=btn(text,glyph,handle(run),css);
    if(glyph)button.append(el('span','',text));
    return button;
  };
  const tabNames=['运行记录','消息','输出','仿真产物'];
  let lastTarget,rail,results,body,buttons,matrix,mountKey,selected,comparison,tab=2,caseIndex=0;
  let pending=0,outputFrame=0,gridList,gridKey,gridTop,failedOnly=false,follow=true;
  const history=()=>flow.tasks().filter(j=>j.owner===owner()).reverse();
  const current=()=>{const all=history();return all.find(j=>j.id===selected)||all[0]};
  const view=(id,which)=>{wb.open(id);if(which)SF.hdl.show(which)};
  const split=()=>{view('hdl','wave');SF.dock.arrangeContent('right');};
  function showResults(index=2){
    tab=index;wb.open(resultsId);paintResults();
  }
  function toggle(){
    if(SF.dock.isPanelVisible(resultsId))SF.dock.closePanel(resultsId);
    else showResults(tab);
  }
  function openMatrix(job=current()){
    if(job&&job.owner===owner()&&job.id!==selected){selected=job.id;caseIndex=0;}
    wb.open(matrixId);paintMatrix(true);paintResults();
  }
  function select(job,index=tab){
    if(job.id!==selected){caseIndex=0;gridKey=null}
    if(index===2)SF.runLog?.filter(job.id);
    selected=job.id;tab=index;follow=true;paintResults();paintMatrix();renderRail();
  }
  function targetCommand(key){
    const item=wb.actions('hdl').get('flow.'+key);
    if(!item||item.disabled)throw Error(item?.reason||'当前操作不可用');
    return item.action();
  }
  async function remoteFlow(){
    const list=SF.remote.listSessions().filter(s=>s.connected);
    if(!list.length){wb.open('terminal');wb.open('remote');throw Error('请先在终端的远程侧栏连接 Linux 主机')}
    const s=flow.state(),session=field('已验证的 SSH 会话',s.remote?.sessionId||SF.remote.currentSessionId(),list.map(r=>[r.sessionId,r.label]));
    const path=field('远端 Makefile 绝对路径',s.remote?join(s.directory,s.file):'',null,{placeholder:'/home/user/atlas/Makefile'});
    const dlg=modal('载入远端 Makefile',{text:'通过当前 SSH 会话读取配方。运行时在该主机上使用 Bash 登录环境和 GNU Make，本地源码不会上传。',apply:'读取配方',
      submit:()=>flow.loadRemote(SF.remote.sessionInfo(session.value),path.value.trim())});
    dlg.body.append(label(session),label(path));dlg.show(path);
  }
  function configure(){
    const s=flow.state();
    if(!s.ready)throw Error(s.error||'请先载入流程');
    const target=field('Make 目标',s.target,null,{placeholder:'显式目标名称'});
    const background=s.remote?field('断线和退出后保留任务',s.background!==false,null,{type:'checkbox'}):null;
    const extra=field('其他变量，每行 NAME=value','',null,{rows:3,placeholder:'TEST=smoke_test\nSEED=123'});
    const hints=new Set([...s.defaults.keys(),...Object.keys(s.variables)]);
    const entries=new Map([...hints].map(k=>[k,field(k,s.variables[k]??'',null,{placeholder:s.defaults.get(k)||'由 Makefile 决定'})]));
    const command=el('code','make-command');
    function read(){
      const result=Object.create(null);
      for(const [k,v] of entries)if(v.value.trim())result[k]=v.value.trim();
      for(const line of extra.value.split(/\r?\n/)){
        if(!line.trim())continue;
        const i=line.indexOf('=');
        if(i<=0)throw Error('每行需要一个 NAME=value');
        result[line.slice(0,i).trim()]=line.slice(i+1).trim();
      }
      return data.parameters(result);
    }
    const dlg=modal('运行配置',{text:(s.remote?s.remote.label:'本地')+' · '+s.directory+' · '+(s.file||'内置 Makefile'),apply:'应用参数',submit(){
      if(flow.state().variables!==s.variables)throw Error('流程已切换，请重新打开配置');
      const vars=read();flow.pickTarget(target.value.trim(),true);flow.configure(vars,background?.checked);
    }});
    function preview(){
      try{command.textContent=['make','-f',s.file||'-','--',target.value,...Object.entries(read()).map(([k,v])=>k+'='+v)].join(' ');}
      catch(e){command.textContent=e.message}
    }
    dlg.body.append(label(target),...Array.from(entries.values(),x=>label(x)),label(extra),
      note('留空沿用配方默认值。仅填写非敏感的简单参数，参数将出现在本次会话的运行记录里。'),command);
    if(background)dlg.body.append(label(background,'仅适用于 Linux。任务及日志保留在远端私有临时目录，重启或系统清理后可能失效。'));
    dlg.body.oninput=preview;preview();dlg.show(target);
  }
  // Directory listings are hints. Open only explicit, validated workspace
  // paths and check the saved file version again before revisiting a result.
  async function inventory(job,names=[]){
    const remote=job.remote&&remoteOf(job);
    const result=new Map(),dirs=new Set(['']);
    for(const n of names)if(data.path(n)&&n.includes('/'))dirs.add(n.slice(0,n.lastIndexOf('/')));
    for(const dir of dirs){
      if(!remote&&owner()!==job.owner)break;
      const where=dir?pathOf(job,dir):job.directory;
      const list=remote?await SF.api.sshListDir(remote.sessionId,where):await SF.api.listDir(SF.hdlFiles.native(where));
      const paths=[];
      for(const f of list){
        if(f.is_dir||f.isDir||!data.path(f.name)||!data.kind(f.name))continue;
        const file=(dir?dir+'/':'')+f.name;
        if(remote)result.set(file,f.mtime+':'+f.size);
        else paths.push(file);
      }
      if(paths.length){
        const stamps=await SF.api.workspaceStamps(paths.map(n=>pathOf(job,n)));
        paths.forEach((n,i)=>{if(stamps[i])result.set(n,stamps[i])});
      }
    }
    return result;
  }
  async function snapshot(job){
    try{return await inventory(job)}
    catch(e){job.inventoryError=String(e?.message||e);return null}
  }
  async function products(job,before,names=[]){
    try{
      const after=await inventory(job,names),announced=new Set(names);
      return [...after].filter(([name,stamp])=>announced.has(name)||before&&!name.includes('/')&&before.get(name)!==stamp)
        .map(([name,stamp])=>({name,stamp,kind:data.kind(name),declared:announced.has(name)}));
    }catch(e){job.inventoryError=String(e?.message||e);return []}
  }
  async function openSource(job,issue){
    if(job.owner!==owner()||!data.path(issue.path))throw Error('源码不在当前工程');
    const path=pathOf(job,issue.path);
    if(job.remote){
      if(SF.remoteWorkspace?.primary()?.sessionId===job.remote.sessionId){
        return SF.appActions.openDocAtLine('remote://'+job.remote.sessionId+path,issue.row-1,{kind:'hdl',column:issue.column-1,width:1});
      }
      const conn=remoteOf(job),doc=await SF.api.sshReadFile(conn.sessionId,path);
      if(job.owner!==owner())return;
      await SF.appActions.openRemoteDoc({...doc,sessionId:conn.sessionId,remotePath:path,mode:conn.mode,label:conn.label+':'+path,
        bom:doc.content.startsWith('\uFEFF'),eol:doc.content.match(/\r\n?|\n/)?.[0]||'\n',content:doc.content.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')});
      return;
    }
    return SF.appActions.withVisibleEditor(()=>SF.appActions.openDocAtLine(path,issue.row-1,
      {kind:'hdl',column:issue.column-1,width:1}));
  }
  async function openProduct(job,item,tick){
    if(!item||job.owner!==owner()||!data.path(item.name))throw Error('该记录没有可访问的产物');
    const versions=await inventory(job,[item.name]);
    if(versions.get(item.name)!==item.stamp||owner()!==job.owner)throw Error('产物已更新或不可用，请从最新记录打开');
    const path=pathOf(job,item.name),remote=job.remote&&remoteOf(job);
    if(item.kind==='html'){
      if(remote)return SF.appActions.openRemoteDoc({sessionId:remote.sessionId,remotePath:path,mode:remote.mode,label:remote.label+':'+path});
      return SF.appActions.openDocByPath(path);
    }
    if(item.kind==='log'){
      const text=remote?(await SF.api.sshReadFile(remote.sessionId,path)).content:await SF.api.readTextFile(path);
      return SF.projectDeck.preview(item.name,text);
    }
    if(/\.fsdb$/i.test(path))return SF.traceAdapter.convert(path,remote,null,tick);
    const record=remote?await SF.traceRemote.open(remote,path):await SF.traceNative.open(path);
    if(tick!=null&&record){
      await SF.traceNative.waitComplete(record);
      if(SF.traceNative.active()!==record)return;
      const t=BigInt(tick),start=BigInt(record.first),end=BigInt(record.progress.last);
      if(t<start||t>end)throw Error('记录中的刻度超出波形范围');
      SF.traceNative.absoluteWindow(String(t-50n<start?start:t-50n),String(t+50n>end?end:t+50n));
    }
  }
  function repeat(job,item){
    const vars={...job.variables};
    const s=flow.state();
    if(job.resumed&&!item)throw Error('恢复记录未保留运行参数，请核对当前配置再运行');
    const target=item?.target||job.target;
    if(item){vars.TEST=item.test;vars.SEED=item.seed;}
    if(!s.rules.some(r=>r.name===target)&&s.target!==target)throw Error('原目标已不可用，请检查当前配方');
    if(job.resumed&&item){
      if(s.remote?.sessionId!==job.remote?.sessionId||s.directory!==job.directory||s.file!==job.file)throw Error('请重新载入该任务使用的远端 Makefile');
      return flow.run(target,{variables:vars,enqueue:true});
    }
    return flow.run(target,{origin:job,variables:vars,enqueue:true});
  }
  function comparisonView(job){
    if(!comparison){comparison=job;paintResults();SF.toast('再选择一次运行进行对比');return}
    const a=comparison;comparison=null;paintResults();if(a===job)return;
    const dialog=modal('运行对比',{wide:true});
    const keys=new Set([...Object.keys(a.variables),...Object.keys(job.variables)]);
    const rows=[['目标',a.target,job.target],['环境',a.remote?.label||'本地',job.remote?.label||'本地'],
      ['状态',a.stage,job.stage],['用时',a.duration,job.duration],...[...keys].map(k=>[k,a.variables[k],job.variables[k]]),
      ['产物',...[a,job].map(j=>j.artifacts.map(f=>f.name).join('\n'))]];
    for(const [k,x,y] of rows){
      const line=el('div','verify-diff');line.append(el('b','',k),el('span','',x??'—'),el('span',x===y?'':'vf-warn',y??'—'));
      dialog.body.append(line);
    }
    dialog.show();
  }

  const stateText=job=>job.live||job.detached?job.stage:job.status==='ok'?'通过':job.status==='cancelled'?'停止':job.status==='warning'?'警告':'失败';
  function paintResults(){
    if(!results)return;
    const records=history(),job=current(),oldTop=body.scrollTop;
    buttons.forEach((b,i)=>{b.setAttribute('aria-pressed',String(tab===i));b.textContent=tabNames[i]+(i===0&&records.length?' '+records.length:'')});
    if(tab===2&&SF.runLog?.has(owner())){SF.runLog.render(body,owner(),follow);return}
    SF.runLog?.detach?.(body);
    body.replaceChildren();
    if(!job){
      const hint=el('div','vf-empty');
      hint.append(el('strong','','暂无运行记录'),note('从 Makefile 选择目标，确认后运行。已有波形可直接打开。'),
        row(icon('载入 Makefile','files',()=>targetCommand('load')),icon('扫描 .sv','search',()=>targetCommand('scan')),
          icon('打开波形','deskWave',()=>SF.traceNative.pick()),icon('FSDB 读取器','link',()=>SF.traceAdapter.choose())));
      body.append(hint);return;
    }
    if(tab===0){
      const head=el('div','vf-run vf-head');
      for(const title of ['开始时间','目标','状态','用例','Seed','耗时','操作'])head.append(el('span','',title));
      body.append(head);
      for(const j of records){
        const line=el('div','vf-run');line.dataset.selected=String(job===j);
        line.dataset.status=j.status||'live';
        line.title=j.command+'\n'+(j.remote?.label||'本地')+' · '+j.directory+'\n'+j.stage;
        const values=[new Date(j.started).toLocaleTimeString('zh-CN',{hour12:false}),j.target,stateText(j),j.variables.TEST||j.variables.SUITE||'—',j.variables.SEED||'—',j.duration?j.duration+'s':'—'];
        for(const [i,t] of values.entries())line.append(el('span',i===2?'vf-stage':'',t));
        const tools=el('div','vf-actions');
        const wave=j.artifacts.find(a=>a.kind==='wave');
        if(j.cases.length)tools.append(icon('矩阵 '+j.cases.length,null,()=>openMatrix(j)));
        else if(wave)tools.append(icon('波形',null,()=>openProduct(j,wave)));
        else tools.append(icon('输出',null,()=>select(j,2)));
        tools.append(icon(j.live?'停止':'重跑',null,()=>j.live?flow.stop(j.id):repeat(j)),
          icon(comparison===j?'已选':'对比',null,()=>comparisonView(j)));
        line.append(tools);
        line.onclick=e=>{if(!e.target.closest('button'))select(j)};
        line.oncontextmenu=e=>{
          e.preventDefault();
          const actions=[['输出',()=>select(j,2)],['仿真产物',()=>select(j,3)],['比较记录',()=>comparisonView(j)],
            [j.live?'停止':'原参数重跑',()=>j.live?flow.stop(j.id):repeat(j)]];
          const popup=el('div','mb-pop open');document.body.append(popup);
          SF.actionMenu.show({root:popup,onClose:()=>popup.remove(),trigger:line,x:e.clientX,y:e.clientY,
            groups:[{items:actions.map(([label,run])=>({label,action:handle(run),run:handle(run)}))},
              {title:'AI 助手',items:SF.orb?.suggestions('log',()=>({title:'Log · '+j.target,text:j.text,temporary:true}))||[]}]});
        };
        body.append(line);
      }
    }else if(tab===1){
      body.append(note(job.stage,job.status==='error'));
      if(job.cases.length)body.append(icon('查看回归矩阵 · '+job.cases.length,null,()=>openMatrix(job)));
      if(job.issues.length){const list=el('div','vf-diagnostics');flow.renderIssues(job,list);body.append(list)}
      else if(job.text)body.append(icon('查看原始输出',null,()=>select(job,2)));
    }else if(tab===2){
      body.append(el('pre','vf-output',job.text));
    }else{
      body.append(note((job.remote?.label||'本地')+' · '+job.directory));
      if(job.inventoryError)body.append(note('产物清单不完整 · '+job.inventoryError,true));
      for(const a of job.artifacts){
        const li=icon(a.name,a.kind==='wave'?'deskWave':a.kind==='html'?'code':'files',()=>openProduct(job,a),'vf-product');
        li.title=a.declared?'由运行输出声明':'运行期间目录内新增或修改的文件';body.append(li);
      }
      if(!job.artifacts.length)body.append(note('没有记录到新产物。子目录中的文件可在构建日志输出 DW_ARTIFACT 相对路径。'));
    }
    body.scrollTop=tab===2&&follow?body.scrollHeight:oldTop;
  }
  function paintMatrix(force=false){
    if(!matrix)return;
    const job=current(),cases=job?.cases||[];
    if(!force&&gridKey===job?.id+':'+cases.length)return;
    gridKey=job?.id+':'+cases.length;
    gridTop?.disconnect();gridList?.dispose();matrix.replaceChildren();
    if(!cases.length){
      const latest=history().find(j=>j.cases.length);
      const empty=el('div','vf-empty');
      empty.append(el('strong','','本次运行尚无用例数据'),note('Make 目标可以逐行报告结果。每项包含用例名、种子和 PASS、FAIL 或 SKIP，支持附带波形和源码位置。'),
        el('code','make-command','DW_CASE {"test":"fifo_test","seed":"42","status":"PASS","target":"sim","wave":"out/fifo.vcd"}'));
      if(latest)empty.append(icon('打开最近一次回归',null,()=>openMatrix(latest)));
      matrix.append(empty);return;
    }
    const fail=cases.filter(c=>c.status==='FAIL').length,pass=cases.filter(c=>c.status==='PASS').length;
    const model=data.matrix(cases);
    const head=el('div','vf-matrix-title');
    head.append(el('strong','',job.target+' · '+model.rows.length+' 个用例'),el('span','vf-pass',pass+' PASS'),el('span','vf-fail',fail+' FAIL'),
      el('span','',(cases.length-pass-fail)+' SKIP'),icon(failedOnly?'显示全部':'仅看失败',null,()=>{failedOnly=!failedOnly;caseIndex=cases.findIndex(c=>c.status==='FAIL');paintMatrix(true)}));
    const box=el('div','vf-grid'),info=el('div','vf-info');
    matrix.append(head,box,info);
    const rows=failedOnly?model.rows.filter(([,map])=>[...map.values()].some(i=>cases[i].status==='FAIL')):model.rows;
    function details(){
      info.replaceChildren();
      const c=cases[caseIndex];if(!c||failedOnly&&c.status!=='FAIL')return;
      info.append(el('strong',c.status==='FAIL'?'vf-fail':'vf-pass',c.status+' · '+c.test+' · Seed '+c.seed));
      if(c.tick)info.append(el('span','','刻度 '+c.tick));
      if(c.issue)info.append(icon(c.issue.path+':'+c.issue.row,null,()=>openSource(job,c.issue)));
      if(c.wave)info.append(icon('查看波形','deskWave',()=>openProduct(job,job.artifacts.find(a=>a.name===c.wave),c.tick)));
      if(!job.live)info.append(icon('相同 Seed 重跑','run',()=>repeat(job,c),'wb-accent'));
    }
    // Virtualize tests vertically and render only the visible seed window.
    const legend=el('div','vf-seeds'),canvas=el('div','vf-cases');
    box.append(legend,canvas);
    let lo=0,hi=0;
    const step=64,left=194;
    function generate(index){
      const line=el('div','vf-line'),name=el('span','vf-test',index<0?'用例 / Seed':rows[index][0]);
      name.title=name.textContent;line.append(name);
      const at=index<0?null:rows[index][1];
      line.style.width=left+step*model.seeds.length+'px';
      for(let j=lo;j<hi;j++){
        const seed=model.seeds[j],i=at?.get(seed),c=cases[i];
        const visible=c&&(!failedOnly||c.status==='FAIL');
        const cell=index<0?el('span','vf-seed',seed):visible?btn(c.status,null,()=>{caseIndex=i;details();
          for(const old of box.querySelectorAll('.vf-current'))old.classList.remove('vf-current');cell.classList.add('vf-current')},'vf-cell vf-'+c.status.toLowerCase()):el('span','vf-none','·');
        if(visible){
          cell.title=c.test+' · Seed '+seed+' · '+c.status;
          if(i===caseIndex)cell.classList.add('vf-current');
          cell.ondblclick=handle(()=>c.wave?openProduct(job,job.artifacts.find(a=>a.name===c.wave),c.tick):c.issue?openSource(job,c.issue):showResults(2));
        }else if(index<0)cell.title=seed;
        cell.style.left=left+step*j+'px';line.append(cell);
      }
      return line;
    }
    const render=()=>{
      lo=Math.max(0,Math.floor(canvas.scrollLeft/step)-1);
      hi=Math.min(model.seeds.length,lo+Math.ceil(canvas.clientWidth/step)+2);
      const line=generate(-1);legend.replaceChildren(line);legend.scrollLeft=canvas.scrollLeft;
      gridList.set(rows.length,false);
    };
    gridList=virtual(canvas,generate,35);
    const width=left+step*model.seeds.length;
    canvas.firstElementChild.style.width=width+'px';
    canvas.onscroll=()=>{legend.scrollLeft=canvas.scrollLeft;if(Math.max(0,Math.floor(canvas.scrollLeft/step)-1)!==lo)render()};
    gridTop?.disconnect();
    if(window.ResizeObserver){gridTop=new ResizeObserver(render);gridTop.observe(canvas)}
    render();details();
  }
  function changed(){
    if(!pending)pending=requestAnimationFrame(()=>{
      pending=0;
      const latest=history()[0];
      if(mountKey!==latest?.id){selected=mountKey=latest?.id;caseIndex=0;comparison=null;follow=true;}
      renderRail();paintResults();paintMatrix(true);renderProducts();
    });
  }
  function update(job){
    if(outputFrame||!results&&!matrix)return;
    outputFrame=requestAnimationFrame(()=>{
      outputFrame=0;
      const j=current();
      if(tab===2&&body&&SF.runLog?.has(owner())&&SF.dock.isPanelVisible(resultsId))SF.runLog.render(body,owner(),follow);
      if(tab===2&&j&&body?.firstChild?.matches?.('.vf-output')){
        const pre=body.firstChild;
        pre.textContent=j.text;if(follow)body.scrollTop=body.scrollHeight;
      }
      if(matrix&&SF.dock.isPanelVisible(matrixId))paintMatrix();
    });
  }

  function renderRail(){
    if(!active()||!rail)return;
    const s=flow.state();
    const top=el('div','vf-tools');
    top.append(icon(s.remote?s.remote.label:s.builtin?'内置 Makefile':s.file,'code',()=>targetCommand('preview')),
      btn('运行配置','settings',handle(configure)),btn('载入 Makefile','files',handle(()=>targetCommand('load'))),
      btn('载入远端 Makefile','remote',handle(remoteFlow)));
    const target=el('div','vf-targets');
    const jobs=history();
    for(const rule of s.rules){
      const b=icon(rule.name,null,e=>{
        if(e.detail>1||lastTarget?.id===rule.name&&performance.now()-lastTarget.at<360){
          lastTarget=null;return flow.run(rule.name);
        }
        lastTarget={id:rule.name,at:performance.now()};flow.pickTarget(rule.name);
      });
      if(flow.localYosys(s,rule.name)){
        b.classList.add('vf-yosys');
        b.append(el('small','vf-goal-info','Yosys · 原理图'));
      }
      b.dataset.goal=rule.name;b.setAttribute('aria-pressed',String(rule.name===s.target));
      b.title=[rule.source||s.file,rule.help,rule.deps?'依赖 '+rule.deps:''].filter(Boolean).join(' · ');
      const last=jobs.find(j=>j.target===rule.name&&j.plan===s.plan);
      if(last)b.append(el('small','vf-stage',stateText(last)));
      b.dataset.status=last?.status||'';
      b.disabled=!!s.busy||!s.ready;
      b.dataset.role='make-target';
      b.oncontextmenu=e=>{
        e.preventDefault();
        const commands=[
          ['查看配方',()=>targetCommand('preview')],
          ['依赖 · '+(rule.deps||'无显式依赖'),()=>SF.toast(rule.deps||'没有静态依赖')],
          ['运行参数…',()=>{flow.pickTarget(rule.name);configure()}],
          ['历史记录',()=>{showResults(0);if(last)select(last,0)}],
          ['确认运行…',()=>flow.run(rule.name)]];
        const popup=el('div','mb-pop open');document.body.append(popup);
        SF.actionMenu.show({root:popup,trigger:b,onClose:()=>popup.remove(),zone:'flow',x:e.clientX,y:e.clientY,
          groups:[{items:commands.map(([label,run])=>({label,action:handle(run)}))}]});
      };
      if(last?.duration)b.append(el('small','',last.duration+'s'));
      target.append(b);
    }
    if(!s.rules.length)target.append(note(s.error||'未发现显式目标。可通过运行配置手动填写。'));
    const buttons=el('div','vf-tools');
    const run=icon(s.busy?'停止任务':flow.localYosys(s)?'生成原理图':'运行 '+(s.target||'目标'),s.busy?'pause':'run',()=>s.busy?flow.stop():flow.run(),'wb-accent');
    run.disabled=!s.busy&&(!s.ready||!s.target);run.id='vf-run';
    buttons.append(run,btn('刷新配方','refresh',handle(()=>flow.refresh())),btn('恢复内置 Makefile','back',handle(()=>flow.builtin())));
    const links=el('div','vf-shortcuts');
    links.append(icon('扫描 .sv','search',async()=>{await flow.scan();SF.deskNav.select('hierarchy');}),
      icon('回归矩阵','outline',()=>openMatrix()),icon('源码与波形','deskWave',split),icon('运行记录','terminal',()=>showResults(0)));
    const scroll=rail.querySelector('.vf-targets')?.scrollTop||0;
    rail.replaceChildren(top,buttons,target,links);target.scrollTop=scroll;
    if(s.error||s.stale||s.warnings?.length)rail.append(note(s.error||(s.stale?'流程已更改，请先刷新':'有包含文件未能读取'),true));
  }
  function attach(){
    const files=SF.layoutStudio?get('wb-view-lab-flow'):get('files-panel');
    if(!files||!active())return;
    if(!rail){rail=el('section','verify-rail');files.append(rail)}
    renderRail();
    const session=owner();
    if(session)handle(async()=>{
      await flow.ensure();
      if(active()&&owner()===session)changed();
    })();
  }
  wb.define({id:resultsId,title:'Log',glyph:'terminal',mount(node){
    results=node;node.classList.add('vf-results');
    const head=el('div','vf-tabs');
    buttons=tabNames.map((title,i)=>icon(title,null,()=>{tab=i;follow=true;paintResults()}));
    head.append(...buttons,icon('回归矩阵','outline',()=>openMatrix()),btn('运行配置','settings',handle(configure)));
    body=el('div','vf-results-body');
    body.onscroll=()=>{if(tab===2)follow=body.scrollTop+body.clientHeight>=body.scrollHeight-16};
    head.append(icon('后台任务','terminal',()=>SF.remoteRuns.show()));
    node.append(head,body);paintResults();
  }});
  wb.define({id:matrixId,title:'回归矩阵',glyph:'outline',mount(node){
    matrix=node;matrix.classList.add('vf-matrix');paintMatrix(true);
  }});
  const commands=()=>[
    ['desk','进入 HDL IDE','hdl',()=>SF.dock.selectDesk('hdl')],
    ['configure','Make 运行参数…','settings',configure],
    ['remote','载入远端 Makefile…','remote',remoteFlow],
    ['runs','运行记录','terminal',()=>showResults(0)],
    ['matrix','回归矩阵','outline',()=>openMatrix()],
    ['outputs','本次仿真产物','files',()=>showResults(3)]
  ].map(([id,label,glyph,fn])=>({id:'verification.'+id,label,glyph,action:handle(fn)}));
  wb.provide('hdl',commands);
  document.addEventListener('sf:desk-changed',e=>{
    if(e.detail.after==='hdl'){
      attach();
      changed();
    }
  });
  document.addEventListener('sf:workspace-changed',()=>{
    selected=comparison=mountKey=null;caseIndex=0;tab=2;changed();attach();
    if(!SF.layoutStudio&&active())SF.deskState.restoreNavigation();
  });
  document.addEventListener('DOMContentLoaded',()=>requestAnimationFrame(attach));
  let artifacts;
  function renderProducts(){
    if(!artifacts)return;
    const list=history().filter(j=>j.artifacts.length);
    const fragment=document.createDocumentFragment();
    for(const j of list){
      const section=el('details','log-products');
      section.open=j===list[0];section.append(el('summary','',j.target+' · '+new Date(j.started).toLocaleTimeString()));
      for(const a of j.artifacts)section.append(icon(a.name,a.kind==='wave'?'deskWave':'files',()=>openProduct(j,a),'vf-product'));
      fragment.append(section);
    }
    if(!list.length)fragment.append(note('任务产物将在这里按运行分组。'));
    artifacts.replaceChildren(fragment);
  }
  wb.define({id:'lab-artifacts',title:'仿真产物',glyph:'files',mount(n){artifacts=n;renderProducts()}});
  SF.verification={attachFlow(node){
    rail=el('section','verify-rail');node.append(rail);attach();
  },attach,snapshot,products,openSource,changed,update,showJob:id=>{selected=id;mountKey=history()[0]?.id;showResults(2)},showResults,openMatrix,toggle,configure,remoteFlow,commands};
})(window.SF);
