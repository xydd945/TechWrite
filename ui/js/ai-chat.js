/* One active request. Stream stable Markdown blocks and reparse finalized
 * output once for cross-block references. Persist only committed turns. */
(function(SF) {
  'use strict';
  const refs=SF.assistantRefs;
  const history=query=>SF.api.invoke('agent_chat_history',{query});
  const uid=()=>crypto.randomUUID();
  function create({state,el,attachments,node,setBusy,append,render,resetStats,updateUsage,refresh,reset,fail}) {
    let active=null, previous=null, stopping=null, version=0;
    function row(author,text) {
      const container=node('div','agent-msg '+author);
      const meta=node('div','agent-msg-meta',author==='assistant'?'助手':'你');
      const bubble=node('div','agent-bubble');
      if(text)bubble.append(render(text,{compact:author==='user'}));
      container.append(meta,bubble);
      return {container,meta,bubble};
    }
    function errorText(exception) {
      return String(exception?.message||exception||'请求失败');
    }
    function still(turn) {
      return active===turn && state.mode==='chat' && state.sessionId===turn.id;
    }
    function pinned() {
      return el.log.scrollHeight-el.log.clientHeight-el.log.scrollTop<60;
    }
    function pin() {el.log.scrollTop=el.log.scrollHeight;}
    function paint(turn) {
      if(!still(turn))return;
      turn.frame=0;
      const end=pinned();
      if(turn.pending){
        turn.raw+=turn.pending;
        if(turn.preview)turn.preview.append(turn.pending);
        else turn.body.appendData(turn.pending);
        turn.pending='';
      }
      turn.meta.textContent='助手 · '+turn.phase;
      if(end)pin();
    }
    function event(data){
      const turn=active;
      if(!turn||!still(turn)||turn.requestId!==data.requestId||turn.id!==data.sessionId)return;
      switch(data.type) {
        case 'context': turn.phase='已附 '+data.history+' 轮历史，等待响应';break;
        case 'thinking': turn.phase='正在推理';break;
        case 'retry': turn.phase='服务繁忙，'+data.ms/1000+' 秒后重试一次';break;
        case 'delta': SF.orb?.state('stream');turn.phase='正在回答';turn.pending+=data.text||'';break;
        default:return;
      }
      if(!turn.frame&&!turn.timer){
        const delay=turn.preview?Math.max(0,turn.nextPaint-performance.now()):0;
        const enqueue=()=>{
          turn.timer=0;
          if(still(turn))turn.frame=requestAnimationFrame(()=>{
            paint(turn);turn.nextPaint=performance.now()+80;
          });
        };
        if(delay)turn.timer=setTimeout(enqueue,delay);
        else enqueue();
      }
    }
    function finish(turn) {
      clearTimeout(turn.timer);cancelAnimationFrame(turn.frame);
      turn.preview=turn.body=null;turn.raw=turn.pending='';
      active=null;
      setBusy(false);
    }
    function interrupted(turn,reason) {
      if(!still(turn))return;
      const wasPinned=pinned();
      clearTimeout(turn.timer);cancelAnimationFrame(turn.frame);
      if(turn.preview){
        const raw=turn.raw+turn.pending;
        if(raw)turn.bubble.replaceChildren(format(raw,turn.items));
        else turn.bubble.replaceChildren();
      }else paint(turn);
      turn.meta.textContent='助手 · 未加入历史';
      turn.container.classList.remove('streaming');
      turn.container.classList.add('ai-interrupted');
      turn.bubble.append(node('p','ai-warning',reason));
      previous?.retry.remove();
      const retry=node('button','agent-btn ai-retry','重新编辑');
      retry.type='button';
      retry.title='将原问题和引用放回输入框，确认后再发送';
      retry.addEventListener('click',()=>{
        if(state.busy||state.sessionId!==turn.id||state.mode!=='chat')return;
        if(el.input.value.trim()||attachments.count) return fail('请先处理输入框里的问题或引用');
        if(turn.root!==SF.appActions.getWorkspaceRoot() || refs.destination(state.config)!==turn.destination) {
          return fail('工作区或服务已切换，请重新选择引用');
        }
        el.input.value=turn.question;
        attachments.restore(turn.items);
        retry.remove();previous=null;
        refresh();el.input.focus();
      });
      previous={retry};
      turn.bubble.append(retry);
      finish(turn);
      if(wasPinned)pin();
    }
    function stop(reason='已停止，已收到的文字保留在这里。') {
      const turn=active;
      if(!turn)return stopping||Promise.resolve();
      // UI feedback is immediate, but the next prompt waits until the native
      // slot has been released. Tauri can deliver two consecutive IPC calls
      // in the opposite order.
      const wasStopping=stopping;
      const cancel=SF.api.invoke('agent_stop',{requestId:turn.requestId})
        .catch(err=>fail('停止请求失败 · '+errorText(err)));
      const barrier=stopping=Promise.all([wasStopping,cancel]);
      interrupted(turn,reason);
      return barrier.finally(()=>{if(stopping===barrier)stopping=null;});
    }
    function forget(){
      version++;
      previous?.retry.remove();previous=null;
      if(active)stop();
    }
    function format(answer,source=[]){
      let markup;
      try{markup=render(answer);refs.linkSources(markup,source);}
      catch{markup=node('div','agent-text',answer);}
      return markup;
    }
    function trim() {
      // Each message stays reachable via the paged local log. Never discard a
      // turn that failed to persist or an interrupted, partial answer.
      const rows=el.log.querySelectorAll('.ai-saved');
      if(rows.length<=120)return;
      const hidden=rows.length-80;
      for(let i=0;i<hidden;i++)rows[i].remove();
      el.log.querySelector('.ai-previous')?.remove();
      el.log.querySelector('.ai-reopen')?.remove();
      const load=node('button','ai-reopen agent-btn','查看完整对话历史');
      load.type='button';
      load.onclick=()=>{if(!state.busy)resume({id:state.sessionId,title:state.title,turns:state.totalTurns}).catch(fail);};
      el.log.prepend(load);
    }
    async function send(question) {
      if(active||state.busy||!question.trim()||state.readOnly)return;
      const root=SF.appActions.getWorkspaceRoot();
      if(!root)return fail('请先打开工作区');
      const config=state.config;
      const id=state.sessionId ||= uid();
      const requestId=uid();
      const destination=refs.destination(config);
      const items=attachments.take();
      const text=refs.compose(question,items);
      const chat={question,requestId,destination,workspace:root,history:attachments.history};
      el.input.value='';
      const user=append('user',question,null,true);
      if(items.length)user.append(refs.chips(items));
      const turn=active={...row('assistant'),root,requestId,id,question,items,destination,
        body:document.createTextNode(''),preview:SF.chatMarkdown?.stream(el.log.ownerDocument),
        pending:'',raw:'',phase:'整理上下文',frame:0,timer:0,nextPaint:0};
      turn.container.classList.add('streaming');
      turn.bubble.append(turn.preview?.host||turn.body);
      el.log.append(turn.container);
      state.requestStartedAt=state.stepStartedAt=Date.now();
      turn.meta.textContent='助手 · '+turn.phase;
      setBusy(true);
      // Never force a full log layout before dispatching the model request.
      requestAnimationFrame(()=>{if(still(turn))pin();turn.scrollReady=true;});
      try{
        if(stopping){
          turn.meta.textContent='助手 · 正在结束上一轮';
          await stopping;
          if(!still(turn))return;
        }
        const answer=await SF.api.invoke('agent_prompt',{sessionId:id,chat,text});
        if(!still(turn))return;
        if(answer?.kind==='partial'){
          if(answer.text){
            turn.body.data=turn.raw=answer.text;
            turn.pending='';
          }
          interrupted(turn,answer.warning);
          return;
        }
        const end=!turn.scrollReady||pinned();
        if(!answer?.text) throw Error('模型未返回文本');
        turn.bubble.replaceChildren(format(answer.text,items));
        turn.container.classList.remove('streaming');
        turn.meta.textContent='助手 · 历史 '+answer.history+' 轮'+(answer.omitted?' · 未附 '+answer.omitted+' 轮':'');
        if(answer.saved) {
          turn.container.classList.add('ai-saved');user.classList.add('ai-saved');
        } else {
          turn.bubble.append(node('p','ai-warning','未保存到本机 · '+(answer.warning||'无法写入历史')));
        }
        if(answer.finish==='length')turn.bubble.append(node('p','ai-warning','已到输出上限，可以继续提问或调高输出预算。'));
        if(answer.finish==='content_filter')turn.bubble.append(node('p','ai-warning','模型服务限制了部分输出。'));
        if(!state.title)state.title=answer.title||question.slice(0,28);
        state.totalTurns++;state.totalSteps++;
        state.model=config.modelId;state.provider=refs.endpoint(config);
        state.lastUsage=null;
        if(answer.usage)updateUsage(answer.usage);
        trim();finish(turn);
        if(end)pin();
      }catch(err){interrupted(turn,errorText(err));}
    }
    async function resume(item) {
      if(state.busy)return;
      const start=++version;
      const root=SF.appActions.getWorkspaceRoot();
      const first=await history({op:'page',id:item.id,before:null});
      if(version!==start||root!==SF.appActions.getWorkspaceRoot()||state.mode!=='chat'||state.busy)return;
      reset(item.id,item.title);
      const ticket=version;
      state.readOnly=!first.canContinue;
      resetStats();state.totalTurns=item.turns||first.items.length;
      el.log.replaceChildren();
      function prependPage(result){
        const list=document.createDocumentFragment();
        if (result.before!=null) {
          const more=node('button','agent-btn ai-previous','加载更早的问答');
          more.type='button';
          more.onclick=async()=>{
            more.disabled=true;
            try{
              const page=await history({op:'page',id:item.id,before:result.before});
              if(version!==ticket||!more.isConnected)return;
              const after=more.nextElementSibling;
              const top=after?.getBoundingClientRect().top;
              more.remove();prependPage(page);
              if(after)el.log.scrollTop+=after.getBoundingClientRect().top-top;
            }catch(e){fail(errorText(e));}finally{more.disabled=false;}
          };
          list.append(more);
        }
        for (const entry of result.items) {
          const q=row('user',entry.question),a=row('assistant');
          a.bubble.append(format(entry.answer));
          if(entry.truncated)a.meta.textContent+=' · 已到输出上限';
          a.container.classList.add('ai-saved');q.container.classList.add('ai-saved');
          list.append(q.container,a.container);
        }
        el.log.prepend(list);
      }
      prependPage(first);
      if(state.readOnly)append('system','模型或地址已变更。此会话只供查阅，请新建会话后发送。');
      refresh();pin();
      return true;
    }
    return {send,event,stop,forget,resume};
  }
  SF.plainChat={create,history};
})(window.SF=window.SF||{});
