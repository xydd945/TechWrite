/* A stable status slot, transient corner progress and an opt-in history popover.
   All live documents consume the same snapshots. No animation on the UI thread. */
(function(SF){
  'use strict';
  const {Registry,amount,end,progress}=SF.jobModel;
  const bars=new Set();
  const stats={count:0,totalMs:0,maxMs:0};
  const manager=new Registry({notify:update});
  function make(doc,tag,className,text){
    const node=doc.createElement(tag);
    if(className)node.className=className;
    if(text!=null)node.textContent=text;
    return node;
  }
  function control(doc,label,run){
    const node=make(doc,'button','',label);
    node.type='button';
    node.addEventListener('click',e=>{
      e.stopPropagation();
      try{Promise.resolve(run()).catch(error=>SF.toast(String(error.message||error)));}catch(err){SF.toast(String(err.message||err));}
    });
    return node;
  }
  function indicator(doc){
    const track=make(doc,'span','job-meter');
    const fill=make(doc,'i');track.append(fill);track.setAttribute('role','progressbar');
    track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax','100');
    return track;
  }
  function paint(track,entry){
    const ratio=progress(entry.processed,entry.total);
    track.hidden=end(entry.state);
    track.classList.toggle('unknown',ratio==null);
    track.setAttribute('aria-label',entry.stage||entry.title);
    if(ratio==null)track.removeAttribute('aria-valuenow');
    else{
      track.setAttribute('aria-valuenow',String(Math.floor(ratio*100)));
      track.firstChild.style.transform='scaleX('+ratio+')';
    }
    return ratio;
  }
  function showDetails(bar){
    const {doc,popup,body}=bar;
    const all=manager.list(true),seen=new Set();
    const visible=all.filter(j=>!end(j.state)||j.state==='failed');
    const recent=all.filter(j=>end(j.state)&&j.state!=='failed').sort((a,b)=>b.finished-a.finished);
    bar.count.textContent=visible.length?visible.length+' 项待处理':'没有正在进行的任务';
    if(!bar.expanded)return;
    let index=0;
    for(const job of [...visible,...recent]){
      seen.add(job.id);
      let item=bar.rows.get(job.id);
      if(!item){
        const card=make(doc,'section','job-card'),name=make(doc,'strong','',job.title),file=make(doc,'span','job-file');
        const actions=make(doc,'div','job-actions'),summary=make(doc,'div','job-summary');
        const group=make(doc,'div','job-title');
        const active=control(doc,'关注',()=>{manager.focus=job.id;manager.flush();});
        const go=control(doc,'定位',()=>{popup.hidePopover();return job.locate?.()??(job.panel&&SF.dock.revealPanel(job.panel));});
        const stop=control(doc,'取消',()=>job.cancel());
        const retry=control(doc,'重试',async()=>{const fn=job.retry;manager.dismiss(job.id);return fn?.();});
        const hide=control(doc,'移除',()=>manager.dismiss(job.id));
        const track=indicator(doc);
        group.append(name,file);actions.append(active,go,stop,retry,hide);
        card.append(group,summary,track,actions);
        item={card,file,summary,track,active,go,stop,retry,hide};
        bar.rows.set(job.id,item);
      }
      const {card,file,summary,track,active,go,stop,retry,hide}=item;
      if(body.children[index]!==card)body.insertBefore(card,body.children[index]||null);
      index++;
      const short=SF.basename(job.workspace||'');
      file.textContent=[short,job.file].filter(Boolean).join(' / ');file.title=file.textContent;
      const status=({running:job.stage||'处理中',done:'已完成',cancelled:'已取消',failed:'失败'})[job.state];
      summary.textContent=[status,amount(job),job.message].filter(Boolean).join(' · ');
      card.dataset.state=job.state;paint(track,job);
      active.hidden=end(job.state)||manager.focus===job.id;
      go.hidden=!job.locate&&!job.panel;stop.hidden=!job.cancellable;
      retry.hidden=job.state!=='failed'||!job.retry;hide.hidden=!end(job.state);
      if(job.file&&job.cancellable)stop.setAttribute('aria-label','取消 '+job.file);
    }
    for(const [id,item] of bar.rows)if(!seen.has(id)){item.card.remove();bar.rows.delete(id);}
  }
  // A non-modal surface outside the dock. The existing task registry owns
  // cancellation, lifetimes and throttling in the main and detached windows.
  function activity(bar){
    const {doc,popup}=bar,win=doc.defaultView;
    const box=make(doc,'section','job-float');
    box.setAttribute('aria-label','加载进度');
    box.hidden=true;
    const label=make(doc,'strong'),value=make(doc,'span','job-percent');
    const detail=make(doc,'span','job-float-file'),phase=make(doc,'span','job-float-phase');
    const more=make(doc,'span','job-float-more'),track=indicator(doc);
    const open=control(doc,'',()=>popup.showPopover());
    open.className='job-float-show';open.setAttribute('aria-haspopup','true');
    label.setAttribute('aria-live','polite');
    const top=make(doc,'span','job-float-title'),secondary=make(doc,'span','job-float-detail');
    top.append(label,more,value);secondary.append(detail,phase);
    open.append(top,secondary);
    let job=null,quiet=0,raf=0,watching=false;
    const stop=control(doc,'取消',()=>job?.cancel());
    const fold=control(doc,'−',()=>{quiet=manager.serial;sync(manager.list());});
    stop.className='job-float-stop';fold.className='job-float-fold';
    fold.title='收起进度，任务继续在后台运行';
    fold.setAttribute('aria-label','收起进度');
    const actions=make(doc,'div','job-float-actions');
    actions.append(stop,fold);box.append(open,actions,track);doc.body.append(box);
    function position(){
      if(raf||box.hidden||!win?.requestAnimationFrame)return;
      raf=win.requestAnimationFrame(()=>{
        raf=0;
        if(box.hidden)return;
        const right=win.innerWidth,base=win.innerHeight-36;
        let edge=right-14,foot=base;
        const w=box.offsetWidth,h=box.offsetHeight;
        for(const object of doc.querySelectorAll('#assistant-ball,.orb-dialog')){
          if(!object.getClientRects().length)continue;
          const r=object.getBoundingClientRect();
          if(r.top>=foot||r.left>=edge||r.bottom<=foot-h||r.right<=edge-w)continue;
          if(r.left>=w+26)edge=r.left-12;
          else if(r.top>=h+50)foot=r.top-12;
        }
        box.style.right=Math.round(right-edge)+'px';
        box.style.bottom=Math.round(win.innerHeight-foot)+'px';
      });
    }
    function watch(on){
      if(on===watching)return;
      watching=on;
      const action=on?'addEventListener':'removeEventListener';
      win?.[action]('resize',position);
      doc[action]('pointerup',position,true);
      doc[action]('transitionend',onTransition,true);
    }
    function onTransition(e){if(e.target.matches?.('.orb-dialog,#assistant-ball'))position();}
    function sync(live){
      const running=live.filter(j=>!end(j.state));
      const next=running[0];
      const hide=bar.expanded||!next||!running.some(j=>j.id>quiet);
      const place=box.hidden||job!==next;
      box.hidden=hide;watch(!hide);
      bar.button.classList.toggle('job-summary-only',!hide);
      job=next;
      if(hide)return;
      const ratio=paint(track,job);
      const title=[job.title,job.stage].filter(Boolean).join(' · ');
      if(label.textContent!==title)label.textContent=title;
      detail.textContent=job.file||(!amount(job)?'后台处理中':'');
      phase.textContent=amount(job);
      more.textContent=running.length>1?'+'+(running.length-1):'';
      more.hidden=running.length<2;
      value.textContent=ratio==null?'':Math.floor(100*ratio)+'%';
      stop.hidden=!job.cancellable;
      stop.setAttribute('aria-label','取消 '+(job.file||job.title));
      open.title=[title,job.file,amount(job),'查看全部后台任务'].filter(Boolean).join('\n');
      if(place)position();
    }
    return {sync,dispose(){
      watch(false);if(raf)win?.cancelAnimationFrame(raf);
      job=null;box.remove();
    }};
  }
  function render(bar,live){
    bar.activity.sync(live);
    const j=live[0];
    bar.button.classList.toggle('active',!!j);
    bar.button.classList.toggle('failed',j?.state==='failed');
    if(!j){
      bar.label.textContent='后台任务';bar.button.title='查看后台任务与最近记录';
      bar.indicator.hidden=true;bar.file.textContent='';bar.value.textContent='';bar.more.textContent='';
      return;
    }
    const ratio=paint(bar.indicator,j);
    const status=j.state==='failed'?'失败':j.stage;
    bar.label.textContent=bar.button.classList.contains('job-summary-only')?'后台任务 · '+live.filter(x=>!end(x.state)).length:[j.title,status].filter(Boolean).join(' · ');
    bar.file.textContent=amount(j);
    bar.value.textContent=ratio==null||end(j.state)?'':Math.floor(100*ratio)+'%';
    bar.more.textContent=live.length>1?'另有 '+(live.length-1)+' 项':'';
    bar.button.title=[j.file,j.title,status,amount(j),j.message].filter(Boolean).join(' · ');
  }
  function update(){
    const begin=performance.now(),live=manager.list();
    for(const bar of bars){
      render(bar,live);
      if(bar.expanded)showDetails(bar);
    }
    const elapsed=performance.now()-begin;stats.count++;stats.totalMs+=elapsed;stats.maxMs=Math.max(stats.maxMs,elapsed);
  }
  function mount(host){
    if(!host)return;
    const doc=host.ownerDocument;
    const popup=make(doc,'section','job-popover');
    popup.setAttribute('popover','auto');popup.setAttribute('aria-label','后台任务');
    const head=make(doc,'header'),count=make(doc,'span','job-count');
    const close=control(doc,'关闭',()=>popup.hidePopover());
    const clear=control(doc,'清除已结束',()=>{
      for(const r of manager.list(true))if(end(r.state))manager.rows.delete(r.id);
      manager.flush();
    });
    head.append(make(doc,'strong','','后台任务'),count,clear,close);
    const body=make(doc,'div','job-list');
    popup.append(head,body);
    const bar={doc,popup,body,count,rows:new Map(),expanded:false};
    bar.activity=activity(bar);
    const b=bar.button=control(doc,'',()=>popup.togglePopover());
    b.className='job-main';b.setAttribute('aria-label','查看后台任务');b.setAttribute('aria-haspopup','true');
    bar.label=make(doc,'span','job-label');bar.file=make(doc,'span','job-amount');bar.indicator=indicator(doc);
    bar.value=make(doc,'span','job-percent');bar.more=make(doc,'span','job-more');
    b.append(bar.label,bar.file,bar.indicator,bar.value,bar.more,make(doc,'span','job-arrow','▴'));
    popup.addEventListener('toggle',event=>{
      bar.expanded=event.newState==='open';
      render(bar,manager.list());
      b.setAttribute('aria-expanded',String(bar.expanded));
      if(bar.expanded)showDetails(bar);
      else{body.replaceChildren();bar.rows.clear();}
    });
    if(!popup.showPopover){
      const toggle=show=>{
        popup.hidden=!show;
        const event=new doc.defaultView.Event('toggle');
        Object.defineProperty(event,'newState',{value:show?'open':'closed'});
        popup.dispatchEvent(event);
      };
      popup.hidden=true;popup.showPopover=()=>toggle(true);
      popup.hidePopover=()=>toggle(false);popup.togglePopover=()=>toggle(!bar.expanded);
    }
    host.append(b,popup);bars.add(bar);render(bar,manager.list());
    return ()=>{bars.delete(bar);bar.activity.dispose();b.remove();popup.remove();bar.rows.clear();};
  }
  function start(opts){
    return manager.start({workspace:SF.appActions?.getWorkspaceRoot?.()||'',...opts});
  }
  // Observe an existing promise without changing its result or keeping a
  // reference to the request (notably SSH options) in task history.
  function track(promise,opts){
    const job=start(opts);
    Promise.resolve(promise).then(()=>job.done(),e=>{
      if(e?.name==='AbortError')job.invalidate();
      else job.fail(e);
    });
    return promise;
  }
  function open(){
    const doc=SF.surfaces?.here()||document;
    const bar=[...bars].find(x=>x.doc===doc)||[...bars][0];
    bar?.popup.showPopover();
  }
  document.addEventListener('sf:workspace-changed',e=>manager.workspace(e.detail.root));
  mount(document.getElementById('task-area'));
  SF.jobs={start,track,open,mount,release:key=>manager.release(key),list:(all=false)=>manager.list(all),
    stats:()=>({...stats,retained:manager.rows.size,active:manager.list(true).filter(j=>j.active()).length})};
})(window.SF);
