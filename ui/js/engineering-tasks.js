/* External CLIs are optional. No discovery by launching programs on startup,
 * no shell strings, no silent background prompts and no implicit attachments. */
(function(SF){
  'use strict';
  const E=SF.engineering,{data,views,item,section,panel}=E;
  const {el,field,row,label,note,reason}=SF.lab;
  const ops=[
    ['dsh.tools','DeepSeek Harness · 工作区工具','打开已有助手，使用已授权的本机工作区、Skills 与 MCP 设置。'],
    ['orca.hosts','Orca · 列出主机','获取已配对主机及目标标识。不创建连接配置。'],
    ['orca.agents','Orca · 列出 Agent','查看本机或已配对主机上现有的 Agent 及状态。'],
    ['orca.read','Orca · 读取会话','从选定会话读取最近 20 条记录。'],
    ['orca.launch','Orca · 启动 Agent','使用 Orca 自身的权限及模型设置，目标工作树可能被修改。'],
    ['orca.send','Orca · 发送给会话','将下方的任务发送至指定会话。外部 Agent 可能修改目标工作树。'],
    ['claw.status','Claw Code · 查看状态','查看本机 CLI 的配置概况。'],
    ['claw.ask','Claw Code · 只读审阅','使用 claw 的 read-only 模式和 read、glob 工具。外部程序使用自己的凭据、插件及模型。'],
    ['graphify.update','Graphify · 更新代码图','执行 graphify update。将读取本地工作区，更新 graphify-out 中的图和分析文件。'],
    ['rea.tree','REA · 检查设备树','仅检查自己或已获授权的本地 .dtb 设备树，不执行目标文件。']
  ];
  const askOps=new Set(['orca.launch','orca.send','claw.ask']);
  const refresh=s=>s.changed?.();
  function retain(s,task){
    // Keep in-flight commands and only the recent, completed local previews.
    s.jobs.unshift(task);
    let n=0;
    s.jobs=s.jobs.filter(t=>t.running||++n<=20);refresh(s);
  }
  function start(s,spec){
    const id=crypto.randomUUID();
    const name=ops.find(o=>o[0]===spec.action)[1],start=performance.now();
    const task={id,action:spec.action,name,running:true,state:'运行中',environment:spec.environment};
    let cancelled=false;
    task.cancel=()=>{
      if(!task.running||cancelled)return;
      cancelled=true;task.state='正在取消';refresh(s);
      SF.api.invoke('engineering_cancel',{id}).catch(e=>{task.error=reason(e);cancelled=false;refresh(s);});
    };
    const job=SF.jobs?.start({title:name,owner:'engineering.'+id,cancel:task.cancel});
    retain(s,task);
    SF.api.invoke('engineering_run',{id,workspace:s.root,request:spec}).then(body=>{
      if(cancelled)return;
      task.result=body;
      task.state=spec.action==='orca.launch'||spec.action==='orca.send'?'已提交':'已完成';
      job?.done();
    }).catch(e=>{
      if(cancelled)return;
      task.state='失败';task.error=reason(e);job?.fail(task.error);
    }).finally(()=>{
      if(cancelled){task.state='已停止本地等待';job?.invalidate();}
      task.ms=Math.round(performance.now()-start);task.running=false;task.cancel=null;refresh(s);
    });
    return task;
  }
  views.set('tasks',async({s,valid,owner,guard,tell,button,split,attach,dlg,onLeave,go})=>{
    const {left,right}=split();
    const jobs=panel('list'),form=panel('task'),output=panel('output');
    right.append(form,output);
    let focus=s.jobs[0],page=0;
    const recent=section('strong','caption','本次工作区的任务');
    const read=el('input');read.type='file';read.hidden=true;read.accept='.json,.jsonl';
    const imp=button('导入外部记录',()=>read.click());
    const source=field('记录格式','claw',[['claw','Claw JSON / JSONL'],['orca','Orca JSON']]);
    read.onchange=guard(async()=>{
      const file=read.files?.[0];read.value='';if(!file)return;
      const mode=source.value,body=await file.text();if(!valid())return;
      const rows=data.report(mode,body);if(!rows.length)throw Error('没有记录');
      focus={id:crypto.randomUUID(),action:mode+'.import',result:body,rows,name:file.name,state:'已导入'};
      page=0;retain(s,focus);display();
    });
    left.append(recent,jobs,source,imp,read);
    const op=field('操作',s.nextTool||s.drafts.op||'dsh.tools',ops.map(([id,name])=>[id,name]));
    s.nextTool='';
    const program=field('可执行文件','',null,{placeholder:'已安装并信任的程序绝对路径',spellcheck:false});
    const node=field('Node.js 程序',s.drafts.node||'',null,{placeholder:'node.exe 的绝对路径',spellcheck:false});
    const runtime=row(label(node),button('选择 Node.js',async()=>{
      const p=await SF.api.invoke('plugin:dialog|open',{options:{directory:false,multiple:false,title:'选择本机 Node.js 运行时'}});
      if(p&&valid()){node.value=p;remember();}
    }));
    const choose=button('选择程序',async()=>{
      const file=await SF.api.invoke('plugin:dialog|open',{options:{directory:false,multiple:false,title:'选择本机可信工具'}});
      if(file&&valid()){program.value=file;remember();}
    });
    const location=field('Orca 环境',s.drafts.host||'',null,{placeholder:'留空为本机，或选用已配对主机标识'});
    const session=field('Orca 会话',s.drafts.session||'',null,{placeholder:'orca_session_id:…'});
    const worktree=field('远端工作树',s.drafts.tree||'',null,{placeholder:'已在目标主机打开的绝对路径'});
    const agent=field('Agent 名称',s.drafts.agent||'codex',null,{placeholder:'Orca 已安装的 Agent'});
    const model=field('外部模型','',null,{placeholder:'选填，留空使用工具已配置的模型',spellcheck:false});
    const modelBox=label(model);
    const prompt=field('任务内容',s.drafts.prompt||'',null,{rows:3,placeholder:'仅发送这里的文字，勿填凭据',spellcheck:false});
    const file=field('设备树',s.drafts.file||'',null,{placeholder:'相对工程根目录，例如 hw/board.dtb'});
    const info=note(''),dest=note('');
    const act=button('启动',run,true);
    const opts=button('配置模型与 MCP',()=>{dlg.close();SF.agent.open();SF.agent.openSettings();});
    const fields={file:label(file),prompt:label(prompt),host:label(location),session:label(session),agent:label(agent),tree:label(worktree)};
    const discover=button('检测本机',async()=>{
      const programs=await SF.api.invoke('engineering_programs');
      if(!valid())return;
      const tool=op.value.split('.')[0];
      if(!programs?.[tool])throw Error('未发现 '+tool+'，请手动选择可信的本机程序');
      program.value=programs[tool];
      if(tool==='rea'&&programs.node)node.value=programs.node;
      remember();tell('已填入检测结果。请核对路径，确认前不会运行程序。');
    });
    const runner=row(label(program),discover,choose);
    form.append(label(op),info,runner,runtime,fields.host,fields.agent,modelBox,fields.tree,fields.session,fields.file,fields.prompt,dest,row(act,opts));
    function remember(){
      const tool=op.value.split('.')[0];
      s.programs.set(tool,program.value);
      s.drafts.node=node.value;
      if(!modelBox.hidden)s.drafts[tool+'Model']=model.value;
      runtime.hidden=tool!=='rea'||!program.value.trim().endsWith('.mjs');
      Object.assign(s.drafts,{op:op.value,host:location.value,session:session.value,agent:agent.value,tree:worktree.value,file:file.value,prompt:prompt.value});
      fields.tree.hidden=op.value!=='orca.launch'||!location.value.trim();
    }
    function change(){
      const k=op.value,tool=k.split('.')[0],dsh=k==='dsh.tools';
      program.value=s.programs.get(tool)||'';program.placeholder='选择已安装的 '+tool+' 程序';
      if(tool==='rea')program.placeholder='rea.exe 或 rea-agents/scripts/rea.mjs';
      program.title='本次工程内记住路径，不自动执行';
      runner.hidden=dsh;opts.hidden=!dsh;
      fields.host.hidden=tool!=='orca'||k==='orca.hosts';
      fields.session.hidden=k!=='orca.send'&&k!=='orca.read';
      fields.agent.hidden=k!=='orca.launch';fields.prompt.hidden=!askOps.has(k);
      modelBox.hidden=k!=='orca.launch'&&k!=='claw.ask';model.value=s.drafts[tool+'Model']||'';
      fields.file.hidden=k!=='rea.tree';
      info.textContent=ops.find(o=>o[0]===k)[2];
      dest.textContent=dsh?'进入工具模式时需确认工作区和模型范围。':E.local()?'当前工程 · '+s.root:'请先打开本地工作区。也可导入已有记录。';
      act.disabled=!dsh&&!E.local();act.textContent=dsh?'打开工具模式':'检查并运行';
      act.setAttribute('aria-label',act.textContent);remember();
    }
    async function run(){
      if(op.value==='dsh.tools'){dlg.close();SF.agent.open();await SF.agent.toolMode();return;}
      if(!E.local())throw Error('外部命令需要明确的本地工程');
      const spec={action:op.value,program:program.value.trim(),node:runtime.hidden?'':node.value.trim(),environment:fields.host.hidden?'':location.value.trim(),
        session:fields.session.hidden?'':session.value.trim(),agent:fields.agent.hidden?'':agent.value.trim(),
        worktree:fields.tree.hidden?'':worktree.value.trim(),file:fields.file.hidden?'':file.value.trim(),
        model:modelBox.hidden?'':model.value.trim(),prompt:fields.prompt.hidden?'':prompt.value.trim(),confirmed:true};
      if(!spec.program)throw Error('请选择可信的外部程序');
      if(!runtime.hidden&&!spec.node)throw Error('请为 rea.mjs 选择本机 Node.js 程序');
      if(askOps.has(op.value)&&!spec.prompt)throw Error('请填写任务内容');
      if(spec.action==='graphify.update'&&s.jobs.some(j=>j.running&&j.action===spec.action))throw Error('本工程的代码图正在更新');
      if(data.exposure(spec.prompt).length)throw Error('任务可能包含凭据，请移除后再提交');
      const message=[op.selectedOptions[0].text,info.textContent,'程序  '+spec.program,spec.node&&'运行时  '+spec.node,'本地工程  '+s.root,
        spec.environment&&'环境  '+spec.environment,spec.worktree&&'工作树  '+spec.worktree,
        spec.session&&'会话  '+spec.session,spec.agent&&'Agent  '+spec.agent,spec.model&&'模型  '+spec.model,spec.file&&'文件  '+spec.file,
        spec.prompt&&'任务将作为本地进程参数传递，外部程序可能联网并按自身配置访问工程。',spec.prompt,
        '此程序以当前用户权限运行。确认继续？'].filter(Boolean).join('\n\n');
      if(!E.warn(message,owner)||!valid())return;
      page=0;focus=start(s,spec);display();
    }
    op.onchange=change;
    for(const input of [program,node,location,session,worktree,agent,model,prompt,file])input.oninput=remember;
    change();
    function display(){
      if(!valid())return;
      jobs.replaceChildren(...s.jobs.map(t=>item(t.name,[t.state,t.environment,t.ms!=null?t.ms+' ms':''].filter(Boolean).join(' · '),()=>{
        focus=t;page=0;display();output.scrollIntoView({block:'nearest'});
      },focus===t)));
      if(!s.jobs.length)jobs.append(note('暂无任务。可导入历史输出，或选择本机程序。'));
      output.replaceChildren();
      const t=focus;if(!t)return;
      output.append(section('strong','caption',t.name+' · '+t.state));
      if(t.running){output.append(button('停止本地命令',t.cancel));return;}
      if(t.error){output.append(note(t.error,true));return;}
      if(t.result==null)return;
      if(t.action==='graphify.update'){
        output.append(button('在代码关系中打开',()=>{s.importResult={page:'links',local:true};go('links');}));
      }
      if(t.action==='rea.tree'){
        output.append(button('打开分析证据',()=>{s.importResult={page:'evidence',name:'REA · DTB',text:t.result};go('evidence');}));
      }
      const format=t.action.split('.')[0];
      if(!t.rows){
        try{t.rows=['claw','orca'].includes(format)?data.report(format,t.result):[];}
        catch{t.rows=[];}
      }
      const entry=t.rows[page],text=entry?.text||t.result.slice(0,20000);
      if(t.rows.length){
        const select=field('选择结果',String(page),t.rows.slice(page<300?0:page-100,page<300?300:page+200).map((r,i)=>[String(page<300?i:i+page-100),[r.label,r.id,r.state].filter(Boolean).join(' · ')]));
        select.onchange=()=>{page=+select.value;display();};output.append(select);
        if(t.rows.length>300)output.append(row(button('上一批',()=>{page=Math.max(0,page-200);display();}),button('下一批',()=>{page=Math.min(t.rows.length-1,page+200);display();})));
      }
      if(format==='orca'&&entry?.id){
        if(t.action==='orca.hosts')output.append(button('使用此环境',()=>{location.value=entry.id;op.value='orca.agents';change();}));
        else output.append(button('设为会话目标',()=>{location.value=t.environment||'';session.value=entry.id;op.value='orca.read';change();}));
      }
      if(entry?.usage)output.append(note('用量 · '+JSON.stringify(entry.usage).slice(0,400)));
      if(text)output.append(section('pre','text',text),button('引用这份结果',()=>attach(t.name,text)));
      const done=s.jobs.filter(x=>!x.running&&x!==t&&x.result&&/^(claw\.ask|orca\.read|(?:claw|orca)\.import)$/.test(x.action));
      if(done.length&&text)output.append(button('与上一份结果一起审阅',()=>{
        const prior=done[0],other=prior.rows?.[0]?.text||prior.result.slice(0,20000);
        if(!E.warn('将所选结果与「'+prior.name+'」第一条结果加入待审阅引用，不会立即发送。',owner))return;
        attach('任务对照 · '+prior.name+' / '+t.name,prior.name+'\n'+other+'\n\n'+t.name+'\n'+text,'请核对两份结果的分歧、证据与需要补测的部分。');
      }));
    }
    s.changed=display;onLeave(()=>{if(s.changed===display)delete s.changed;});
    display();
  });
})(window.SF);
