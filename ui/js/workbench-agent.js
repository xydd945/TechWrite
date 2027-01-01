/* The UI end of the DSH bridge. Commands are resolved on the live panel,
 * never from a model-supplied script, selector, event name or Tauri command. */
(function(SF){
  'use strict';
  const MAX=18000,commands=()=>SF.workbench;
  const short=(s,n=180)=>String(s??'').slice(0,n);
  const check=(ok,why)=>{if(!ok)throw Error(why);};
  const clean=p=>String(p||'').replace(/\\/g,'/').replace(/^\/\/\?\//,'').replace(/\/+$/,'');
  function relative(path,root){
    const base=clean(root)+'/',name=clean(path);
    return name.startsWith(base)?name.slice(base.length):'';
  }
  const windows=()=>/Windows/i.test(navigator.userAgent);
  const norm=p=>windows()?clean(p).toLowerCase():clean(p);
  function slice(value,offset=0){
    const text=String(value||''),part=text.slice(offset,offset+MAX);
    return {text:part,offset,nextOffset:offset+part.length<text.length?offset+part.length:null};
  }
  function view(id,titles=panels()){
    const d=SF.dock,p=d.panelState(id);
    return {id,title:titles.get(id),open:d.isPanelOpen(id),visible:d.isPanelVisible(id),
      locked:commands().locked(id),floating:!!p?.floating,detached:!!p?.detached,closable:p?.closable!==false};
  }
  const panels=()=>SF.layoutStudio.panels();
  const presets=()=>SF.layoutStudio.commands().filter(p=>p.id.startsWith('preset-')&&!['preset-save','preset-manage','preset-reset','preset-undo'].includes(p.id));
  function surface(id){
    const doc=SF.surfaces?.root(id)||document;
    const host=doc.querySelector('.dock-pane[data-panel-id="'+CSS.escape(id)+'"]');
    return host||((doc!==document&&SF.screens?.has(id))?doc.querySelector('.panel-window-body,.dock-pane-body,[data-panel-id]'):null);
  }
  const blocked='.agent-card,#agent-panel,.orb-host,.eng-hub,dialog,.dw-menu,.xterm,.cm-editor,.monaco-editor,[contenteditable=true],[hidden],[inert],[aria-hidden="true"],[type=password],[type=file],[autocomplete=current-password],[autocomplete=new-password]';
  const sensitive=/token|password|secret|private.?key|credential|api.?key|口令|密码|令牌|密钥|凭据|授权|批准|允许本次|自动确认|自动允许/i;
  function describeControl(node){
    if(!node?.isConnected||node.closest(blocked)||node.closest('form')?.querySelector('input[type=password]')||
      node.disabled||node.getAttribute('aria-disabled')==='true'||!node.getClientRects().length||
      node.checkVisibility?.({visibilityProperty:true})===false)return;
    const label=short(node.getAttribute('aria-label')||node.title||node.placeholder||node.textContent,100).trim();
    if(!label||sensitive.test(label+' '+node.id+' '+(node.name||'')))return;
    const kind=node.tagName==='BUTTON'?'button':node.tagName==='SELECT'?'select':node.type;
    if(!['button','select','checkbox','search','text','number','range'].includes(kind))return;
    const info={kind,label};
    if(kind==='select')info.choices=Array.from(node.options).filter(o=>!o.disabled).slice(0,60).map(o=>({label:short(o.text),value:short(o.value)}));
    if(kind==='checkbox')info.checked=node.checked;
    return info;
  }
  function create({state,el,node,removeEmpty,scrollToBottom}){
    const pending=new Map(),handles=new Map();
    function revoke(){
      for(const abort of pending.values())abort.abort();
      pending.clear();handles.clear();
    }
    function confirm(reason,detail,signal,mandatory=false){
      if(!mandatory&&state.authorization?.autoApprove)return Promise.resolve();
      check(!signal.aborted,'操作已撤销');
      return new Promise((resolve,reject)=>{
        const card=node('div','agent-card agent-control-request');
        const title=node('div','agent-card-title',reason);
        const body=node('pre','agent-card-text',short(detail,14000));
        const choices=node('div','agent-card-actions');
        const yes=node('button','agent-btn primary','允许一次'),no=node('button','agent-btn','拒绝');
        yes.type=no.type='button';
        const finish=ok=>{
          signal.removeEventListener('abort',cancel);
          choices.remove();body.remove();
          title.textContent=reason+(ok?' · 已允许':signal.aborted?' · 已撤销':' · 已拒绝');
          if(ok)resolve();else reject(Error(signal.aborted?'操作已撤销':'用户拒绝了这次操作，请勿重试或绕过'));
        };
        const cancel=()=>finish(false);
        signal.addEventListener('abort',cancel,{once:true});
        yes.onclick=()=>finish(true);no.onclick=cancel;
        choices.append(yes,no);card.append(title,body,choices);
        removeEmpty();el.log.append(card);scrollToBottom();SF.orb?.state('waiting');
      });
    }
    async function dispatch(context,tool,a){
      const {root,active,permit,file}=context;
      const app=SF.appActions,dock=SF.dock,wb=commands();
      const tabs=()=>app.agentTabs?.()||[];
      if(tool==='catalog'){
        const titles=panels();
        const presetsList=presets().map(p=>({id:p.id.slice(7),title:p.label}));
        return {preset:SF.layoutStudio.current(),presets:presetsList,activePanel:dock.currentPanel(),
          panels:[...titles.keys()].map(id=>view(id,titles)),
          documents:tabs().map(t=>({...t,path:relative(t.path,root)})).filter(t=>t.path)};
      }
      if(tool==='layout'){
        const undo=a.preset==='undo';
        const target=presets().find(p=>p.id==='preset-'+a.preset);
        check(undo||target,'请先从 catalog 确认预设 ID');
        await permit('切换布局',undo?'撤销上次布局切换':target.label);active();
        const ok=await (undo?SF.layoutStudio.undo():target.run());
        check(ok!==false,'布局切换未完成');
        return {current:SF.layoutStudio.current()};
      }
      if(tool==='wave')return waveform(a,context);
      if(tool==='files'){
        check(!SF.remoteWorkspace?.primary?.(),'请先切回授权的本地工程');
        return file(false);
      }
      if(tool==='editor'){
        const content=await app.assistantSource(a.selection?'selection':'document');active();
        check(content?.text&&!content.temporary&&relative(content.path,root),'当前没有可读取的本地文档或选区');
        return {...slice(content.text,a.offset),path:relative(content.path,root),kind:content.kind,location:content.hit};
      }
      if(['read_file','open_file','write_file','replace_text'].includes(tool)){
        check(!SF.remoteWorkspace?.primary?.(),'请先切回授权的本地工程，避免误用同名远端文件');
        const safe=SF.engineering.data.safeSource(a.path);
        check(safe,'请提供工程内的相对路径');
        const tab=()=>tabs().find(t=>norm(t.path)===norm(root+'/'+safe));
        const info=await file(false);active();
        if(tool==='open_file'){
          const opened=await app.openDocAtLine(info.path,(a.line||1)-1,a.page?{kind:'pdf',page:a.page}:a.line?{kind:'code',line:a.line}:{kind:'file'});
          check(opened,'未能定位文件或页面');return {path:safe,line:a.line,page:a.page};
        }
        if(tool==='read_file'){
          if(!tab()?.dirty)return {...info,dirty:false};
          const t=tab(),text=await app.comparisonText(t.path);active();
          check(typeof text==='string'&&tab()?.dirty,'文档状态有变化，请重新读取');
          const first=(a.line||1)-1,lines=text.split(/\r?\n/),limit=Math.min(400,a.count||160);
          const rows=lines.slice(first,first+limit);
          if(rows.length&&a.column>1)rows[0]=Array.from(rows[0]).slice(a.column-1).join('');
          const content=rows.join('\n'),part=content.slice(0,MAX);
          let nextLine=first+rows.length<lines.length?first+rows.length+1:null,nextColumn=null;
          if(part.length<content.length){
            const segments=part.split('\n');nextLine=first+segments.length;
            nextColumn=(segments.length===1?a.column||1:1)+Array.from(segments.at(-1)).length;
          }
          return {path:safe,revision:null,dirty:true,text:part,line:first+1,column:a.column||1,nextLine,nextColumn};
        }
        const cleanTab=()=>check(!tab()?.dirty,'文件有未保存改动，保留当前编辑。请先由用户保存再读取新版本');
        cleanTab();
        const c=info.change;
        await permit(info.create?'创建工程文件':'修改工程文件',
          safe+' · '+c.bytes+' B\n首个变更位于第 '+c.firstLine+' 行。以下是局部预览。\n\n原文\n'+(c.before||'（空）')+'\n\n修改后\n'+(c.after||'（空）'));
        active();cleanTab();
        const saved=await file(true);active();
        try{await app.agentCommitted(info.path,root);}
        catch{return {...saved,notice:'已写盘，面板未能刷新，请重新检查文件'};}
        return saved;
      }
      const id=a.panel;
      check(panels().has(id),'面板未注册或已被卸载，请查询 catalog');
      if(tool==='panel'){
        const action=a.action;
        if(['close','detach','dock'].includes(action))await permit('改变面板位置或显隐',view(id).title+' · '+action);
        active();
        let ok=true;
        if(action==='open'||action==='focus'){
          if(a.reference)check(a.reference!==id&&panels().has(a.reference)&&dock.isPanelOpen(a.reference),'参考面板未打开');
          ok=await wb.open(id,a.reference?{referencePanel:a.reference,direction:a.direction||'within'}:undefined);
          if(dock.isPanelOpen(id))SF.screens?.has(id)?await SF.screens.focus(id):dock.revealPanel(id);
        }else if(action==='close'){
          check(view(id).closable,'该面板不可关闭');
          if(SF.screens?.has(id))await SF.screens.collect(id);
          if(dock.isPanelOpen(id))ok=dock.closePanel(id);
        }else if(action==='lock'||action==='unlock')wb.lock(id,action==='lock');
        else if(action==='detach')ok=await SF.screens.detach(id);
        else if(action==='dock'){if(SF.screens.has(id))await SF.screens.collect(id);}
        else if(action==='toggleMaximize'){
          check(dock.isPanelOpen(id)&&!SF.screens?.has(id),'请先停靠并显示面板');
          wb.open(id);dock.toggleGroupMax(id);
        }else throw Error('未知面板操作');
        check(ok!==false,'面板操作未完成，请查看工作台提示');
        return view(id);
      }
      const container=surface(id),v=view(id);
      if(tool==='inspect'){
        const filter=short(a.query).toLowerCase(),matches=x=>!filter||x.toLowerCase().includes(filter);
        const actions=Array.from(wb.actions(id).values()).filter(x=>matches(x.id+' '+x.label));
        for(const [key,ref] of handles)if(ref.panel===id||ref.expires<Date.now())handles.delete(key);
        const controls=[];
        if(container&&v.visible){
          const pool=container.querySelectorAll('button,select,input');
          for(let i=0;i<pool.length&&i<2000&&controls.length<60;i++){
            const target=pool[i],info=describeControl(target);
            if(!info||!matches(info.label))continue;
            const handle=crypto.randomUUID();
            handles.set(handle,{target,panel:id,label:info.label,expires:Date.now()+90000,
              still:wb.commandTarget(id),value:target.value,checked:target.checked});
            controls.push({handle,...info});
          }
        }
        const start=a.offset||0;
        const result={panel:v,commandCount:actions.length,
          commands:actions.slice(start,start+100).map(c=>({id:c.id,label:c.label,disabled:!!c.disabled,reason:c.disabled?c.reason:undefined})),
          nextOffset:start+100<actions.length?start+100:null,controls};
        if(a.includeText&&v.visible&&container){
          await permit('读取面板可见文本',v.title+' · 最多 '+MAX+' 字符。终端和设备记录可能包含敏感资料。',true);
          active();check(container===surface(id)&&dock.isPanelVisible(id),'面板已切换');
          result.visibleText=short(container.innerText,MAX);
        }
        return result;
      }
      if(tool==='invoke'){
        const cmd=wb.actions(id).get(a.command),still=wb.commandTarget(id);
        check(cmd&&!cmd.disabled&&cmd.id!=='panel.ask-assistant',cmd?.reason||'未找到可用的面板命令');
        await permit('执行面板命令',v.title+' → '+cmd.label+' ('+cmd.id+')',!!cmd.danger);
        active();const latest=wb.actions(id).get(a.command);
        check(still()&&latest&&!latest.disabled&&latest.label===cmd.label,'命令目标已经改变，请重新 inspect');
        check(wb.invoke(id,a.command),'未能执行命令');
        return {dispatched:true,command:a.command,notice:'已分派，可能仍需用户操作或后台任务完成'};
      }
      if(tool==='control'){
        const op=handles.get(a.handle);handles.delete(a.handle);
        check(op&&op.panel===id&&v.visible,'请先在可见面板执行 inspect 获取最新控件');
        const t=op.target;
        const verify=()=>{
          const info=describeControl(t);
          check(op.still()&&container===surface(id)&&container?.contains(t)&&info&&info.label===op.label&&
            op.expires>Date.now()&&t.value===op.value&&t.checked===op.checked,'控件状态或操作目标已改变，请重新 inspect');
          return info.kind;
        };
        const kind=verify(),toggle=kind==='button'||kind==='checkbox';
        check(toggle?a.value==null:typeof a.value==='string','按钮操作省略 value，输入和选择操作需要 value');
        if(!toggle){
          check(a.value.length<=2048&&!sensitive.test(a.value)&&!dataRisk(a.value),'请检查表单值的长度和敏感信息');
          if(kind==='select')check(Array.from(t.options).some(o=>!o.disabled&&o.value===a.value),'选项不可用');
        }
        await permit('操作面板控件',v.title+' → '+op.label+(toggle?'':'\n'+a.value),true);
        active();verify();
        if(toggle)t.click();
        else{
          t.value=a.value;
          if(!t.checkValidity()||t.value!==a.value){t.value=op.value;throw Error('控件不接受该值');}
          for(const name of ['input','change'])t.dispatchEvent(new (t.ownerDocument.defaultView.Event)(name,{bubbles:true}));
        }
        return {dispatched:true,label:op.label};
      }
      throw Error('未识别的工作台操作');
    }

    function dataRisk(value){return !!SF.engineering.data.exposure(value).length;}
    function waveform(a,context){
      const w=SF.scope,h=SF.hdl,info=w.info(),board=w.source.roster?.(),action=a.action;
      check(board&&info.signals?.length,'尚未打开波形');
      const offset=a.offset||0,names=[...new Set(a.names||[])],signalList=board.signals;
      if(action==='find'){
        const available=[],q=short(a.query,256).toLowerCase();
        let count=0;
        for(let i=0;i<signalList.length;i++){
          const s=signalList[i];if(!s.name.toLowerCase().includes(q))continue;
          if(count++>=offset&&available.length<80)available.push({name:s.name,bits:s.bits,displayed:board.has(i)});
        }
        return {total:count,signals:available,nextOffset:offset+available.length<count?offset+available.length:null};
      }
      if(action!=='state'){
        context.active();
        check(SF.dock.isPanelVisible('hdl')&&info.active,'请先将波形面板置于前台');
        if(['add','remove','select','color'].includes(action)){
          check(names.length&&names.every(n=>board.index(n)!=null),'需要精确的完整信号名称。请先用 find 查询');
          if(action!=='add')check(names.every(n=>board.has(board.index(n))),'该信号尚未加入浏览列表');
        }
        if(action==='selectAll')w.selectAdded();
        else if(action==='select')w.selectMany(names);
        else if(action==='color')SF.waveStyle.color(names,a.color);
        else if(action==='add'||action==='remove')w.source.changeLanes(names,action);
        else if(action==='cursor'){
          check(Number.isFinite(a.time)&&a.time>=info.from&&a.time<=info.to,'时间不在当前记录内');
          w.setTime(a.time);
        }else if(action==='fit')h.resetWaveView();
        else if(action==='zoom'){
          check(a.time>=info.from&&a.end<=info.to&&a.end>a.time,'请给出记录内有效的起止时刻');
          h.setWaveView(a.time,a.end);
        }else throw Error('不支持的波形操作');
      }
      const selection=w.names(),rows=board.indices.slice(offset,offset+80).map(i=>signalList[i].name);
      return {view:h.waveView(),time:w.cursor(),from:info.from,to:info.to,unit:info.unit,signals:signalList.length,
        displayed:board.size,names:rows,selected:selection.length,selection:selection.slice(offset,offset+80),
        nextOffset:offset+80<Math.max(board.size,selection.length)?offset+80:null};
    }
    async function receive(payload){
      const {call,runId,tool,args}=payload;
      if(payload.type==='workbench_cancel'){pending.get(call)?.abort();return;}
      if(!call||pending.has(call)||state.mode!=='tools'||!runId||runId!==state.runId)return;
      const controller=new AbortController(),signal=controller.signal;
      pending.set(call,controller);
      const root=state.authorization?.workspace;
      const active=()=>{
        check(!signal.aborted&&state.mode==='tools'&&state.runId===runId&&state.authorization?.workspace===root&&
          !!root&&root===payload.workspace&&root===SF.appActions.getWorkspaceRoot(),'工作区、授权或操作已变更');
      };
      const permit=(title,body,force=false)=>{active();return confirm(title,body,signal,force);};
      const file=apply=>{active();return SF.api.invoke('agent_workbench_file',{runId,call,apply});};
      let error,result;
      try{
        active();
        result=await dispatch({root,active,permit,file},tool,args||{});
        active();
        if(dataRisk(JSON.stringify(result))){
          await permit('结果可能含凭据',tool+' 的结果中发现可能的凭据。仅在确认可以发给当前模型时继续。',true);
          active();
        }
      }catch(e){error=short(e?.message||e,800);result=null;}
      finally{pending.delete(call);}
      if(signal.aborted||state.runId!==runId)return;
      try{await SF.api.invoke('agent_workbench_reply',{call,runId,result:result??null,error:error||null});}
      catch(e){if(state.runId===runId)SF.toast?.('工作台请求已过期，请查看实际面板状态');}
    }
    return {receive,revoke};
  }
  SF.workbenchAgent={create};
})(window.SF);
