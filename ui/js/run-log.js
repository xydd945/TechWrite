// Preserve input bytes as received per task; cap live DOM work to one page.
// No terminal transcript or command line is persisted by this viewer.
(function(SF){
  'use strict';
  const {el,field,btn,row,download}=SF.lab;
  const journal={jobs:new Map(),all:[],id:'',end:null};
  let sequence=0;
  const history=()=>journal;
  function write(job,stream,text){
    if(!text)return;
    const state=history(job.owner);
    if(!state.jobs.has(job.id))state.jobs.set(job.id,{label:SF.basename(job.owner)+' · '+job.target+' · '+job.id.slice(0,6),events:[]});
    const entry=state.jobs.get(job.id);
    const event={id:job.id,stream,text,order:++sequence};
    state.all.push(event);entry.events.push(event);
  }
  function filter(id,owner=SF.appActions.getWorkspaceRoot()){
    const state=history(owner);
    if(state){state.id=state.jobs.has(id)?id:'';state.end=null}
  }
  function render(body,owner,follow){
    const state=history(owner);if(!state)return;
    let panel=body.firstElementChild;
    if(!panel?.matches('.run-console')||panel.dataset.owner!==owner){
      panel=el('div','run-console');panel.dataset.owner=owner;
      const select=field('筛选任务','',[]);select.classList.add('run-log-filter');
      const list=el('div','run-stream'),back=btn('较早输出',null,()=>{state.end=panel.begin;render(body,owner,true)}),
        last=btn('实时',null,()=>{state.end=null;render(body,owner,true)});
      select.onchange=()=>{filter(select.value,owner);render(body,owner,true)};
      const copy=btn('导出原始输出',null,()=>{
        const events=state.jobs.get(state.id)?.events||state.all;
        download('DigWriter-log.txt',new Blob(events.map(e=>e.text),{type:'text/plain;charset=utf-8'}),'text/plain');
      });
      panel.append(row(select,back,last,copy),list);Object.assign(panel,{select,list,back,last});
      body.replaceChildren(panel);
    }
    const {select,list,back,last}=panel;
    if(select.options.length!==state.jobs.size+1)
      SF.lab.options(select,[['','全部任务'],...Array.from(state.jobs,([id,j])=>[id,j.label])]);
    select.value=state.id;
    const events=state.jobs.get(state.id)?.events||state.all;
    const end=state.end??events.length;
    if(panel.shown===end&&panel.task===state.id)return;
    const reset=panel.task!==state.id||panel.shown>end;
    const next=reset?0:panel.shown??0;
    let start=end,chars=0;
    while(start>0&&end-start<360&&chars<150000)chars+=events[--start].text.length;
    if(reset)list.replaceChildren();
    while(list.firstChild&&+list.firstChild.dataset.event<start)list.firstChild.remove();
    const fragment=document.createDocumentFragment();
    for(let i=Math.max(start,next);i<end;i++){
      const event=events[i],line=el('div','run-chunk');
      line.dataset.event=i;line.dataset.source=event.stream;line.dataset.task=event.id;
      const name=state.jobs.get(event.id).label;
      const prefix=el('span','',name+'  '+event.stream);
      prefix.title=name+' · '+event.stream+' · #'+event.order;
      line.append(prefix,el('pre','',event.text));fragment.append(line);
    }
    list.append(fragment);back.disabled=start===0;last.disabled=state.end===null;
    panel.shown=end;panel.begin=start;panel.task=state.id;
    if(follow||reset)body.scrollTop=body.scrollHeight;
  }
  SF.runLog={write,render,filter,has:()=>journal.all.length>0};
})(window.SF);
