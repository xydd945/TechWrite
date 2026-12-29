window.SF=window.SF||{};
SF.schematicOutline=(function() {
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  let job=null;
  const el=name=>document.getElementById('sheet-'+name);
  if(!el('tabs')) return {setContext(){}};
  const results=el('results'),spacer=results.firstElementChild;
  const {kinds}=SF.pdfLabels;
  for(const [key,name] of Object.entries(kinds)) {
    for(const id of ['kind','type']) el(id).add(new Option(name,key));
  }
  let file='',viewer=null,doc=null,session=null,selected=false;
  let scope=null,mode='page',collapsed=false,closed=new Set(),active='',edit=null;
  let rowHeight=32,stride=32,length=0,matchCount=0,queryId=0,windowId=0,raf=0,refreshTimer=0;
  let priorProgress=0,lastStatus=null,lastResult=null;
  const format=n=>n.toLocaleString();
  function message(text='') {
    el('warning').textContent=text;
    el('warning').hidden=!text;
  }
  function handle(error) {if(error?.name!=='AbortError') message(error.message||String(error));}
  function status(value) {
    const {running,settling,ready,done,count,empty,total,ocr,error,warning,tile}=value;
    if(running&&session&&!job){
      const owner=session;
      job=SF.jobs?.start({title:'原理图标签',file:SF.basename(file),panel:'files',owner:'pdf.labels',
        unit:'页',cancel:()=>{if(owner===session&&owner.stats().running)owner.cancel();},
        retry:()=>{if(owner===session&&!owner.stats().running)return owner.scan(el('ocr').checked);}});
    }
    if(job){
      if(error){job.fail(error);job=null;}
      else if(running||settling)job.update({stage:tile?'OCR':settling?'保存索引':'提取',processed:done,total:count,cancellable:!settling});
      else{const ended=job;job=null;if(done===count)ended.done();else ended.invalidate('已暂停');}
    }
    const more=done<count || (empty && el('ocr').checked);
    const button=el('scan');
    lastStatus=value;
    button.disabled=!ready||settling||(!running&&!more);
    button.textContent=running?'暂停':!done?'识别标签':done<count?'继续识别':more?'补扫图像':'已完成';
    el('ocr').disabled=el('clear').disabled=!!(running||settling);
    el('progress').max=count||1;
    el('progress').value=done||0;
    el('status').textContent=tile||(!ready?'正在打开图纸…':
      done+' / '+count+' 页  ·  '+format(total)+' 处'+(ocr?'  ·  OCR '+ocr+' 页':'')+(empty?'  ·  无文本 '+empty+' 页':''));
    message(error||warning);
    if(!ready) return;
    const now=performance.now();
    if(!running || now-priorProgress>400) {
      priorProgress=now;
      refresh(false).catch(handle);
    }
  }
  function resetPosition() {
    results.scrollTop=0;
    active='';
    closed.clear();
    collapsed=false;
    foldTitle();
  }
  function foldTitle() {
    el('fold').textContent=collapsed?'⊞':'⊟';
    el('fold').title=collapsed?'全部展开':'全部折叠';
    el('fold').setAttribute('aria-label',el('fold').title);
  }
  function describe() {
    const total=lastStatus?.total||0;
    el('count').textContent='匹配 '+format(matchCount)+' / '+format(total)+' 处'+(lastStatus?.edited?'  ·  校对 '+lastStatus.edited+' 处':'');
    el('info').hidden=length>0;
    el('info').textContent=!lastStatus?.done?'识别图纸中的器件位号、网络名和电源。结果仅在本地保存。':
      !total && lastStatus?.empty?'此图缺少可用文字。可勾选扫描页 OCR 识别英文和数字。':
      mode==='cross'?'没有在多页出现的同名标签。':mode==='edits'?'在标签右侧选择校对，可在这里还原。':'没有匹配的电路标签。';
  }
  let readyQuery=0;
  function invalidate() {
    ++queryId;++windowId;++jumpId;
    lastResult=null;
    results.inert=true;
    results.setAttribute('aria-busy','true');
    el('count').textContent='正在筛选…';
  }
  async function refresh(reset=true) {
    clearTimeout(refreshTimer);
    if(!session) return;
    if(reset) {invalidate();resetPosition();}
    const id=++queryId;
    const filters={query:el('search').value,kind:el('kind').value,mode,closed:[...closed],collapsed};
    if(scope) Object.assign(filters,{query:'='+scope.key,onlyPage:scope.page,mode:'page'});
    const data=await session.query(filters);
    if(id!==queryId || !session) return;
    readyQuery=id;
    length=data.length;
    matchCount=data.matches;
    describe();
    layout();
    await paint();
  }
  function layout() {
    rowHeight=Math.max(30,Math.ceil((parseFloat(getComputedStyle(results).fontSize)||12)*2.6))+(SF.panelOptions?.step('files')||0);
    // A compressed scrollbar also works past Chromium's physical height limit.
    stride=Math.min(rowHeight,16000000/Math.max(1,length));
    spacer.style.height=Math.ceil(length*stride)+'px';
  }
  function button(cls,label,action) {
    const b=document.createElement('button');
    b.type='button';b.className=cls;b.textContent=label;
    b.addEventListener('click',action);
    return b;
  }
  function append(parent,tag,text,cls) {
    const e=document.createElement(tag);
    e.textContent=text;
    if(cls) e.className=cls;
    parent.appendChild(e);
    return e;
  }
  function rowId(row) {return row.page+'/'+row.slot;}
  let jumpId=0;
  async function jump(row,detail=false) {
    const token=++jumpId;
    const origin=session,v=viewer;
    if(!origin||!v||results.inert) return false;
    const visible=SF.appActions?.withVisibleEditor ? SF.appActions.withVisibleEditor(()=>true) : true;
    const [r,ready]=await Promise.all([origin.locate(row),visible]);
    if(!ready)return false;
    if(token!==jumpId || origin!==session || v!==viewer) return false;
    active=rowId(row);
    schedule();
    return v.goToDestination([r.page-1,{name:'FitR',left:r.x,top:r.height-r.y,width:r.w,height:r.h}],{
      schematicLabel:!detail, exactLabel:true, labelText:r.text, ocr:r.source==='ocr'
    });
  }
  function editRow(row) {
    edit=row;
    el('edit').hidden=false;
    el('name').value=row.text;
    el('type').value=row.kind;
    el('edit').querySelector('p').textContent='校对 · 第 '+row.page+' 页'+(row.confidence!=null?' · OCR 置信度 '+row.confidence+'%':'');
    el('reset').disabled=!row.change;
    el('ignore').disabled=row.change===2;
    el('name').select();
  }
  async function saveEdit(action) {
    if(!session||!edit) return;
    const origin=session;
    await origin.correct({...edit,text:el('name').value,kind:el('type').value,hide:action==='hide',reset:action==='reset'});
    if(origin!==session) return;
    edit=null;
    el('edit').hidden=true;
    await refresh(false);
  }
  function render(row) {
    const line=document.createElement('div');
    line.className='sheet-row';
    line.setAttribute('role','listitem');
    line.setAttribute('aria-posinset',row.row+1);
    line.setAttribute('aria-setsize',length);
    line.style.height=rowHeight+'px';
    if(row.group!=null) {
      const label=row.pages?row.group:'第 '+row.page+' 页';
      const b=button('sheet-group',row.closed?'▸':'▾',()=>{
        if(closed.has(row.group)) closed.delete(row.group);else closed.add(row.group);
        refresh(false).catch(handle);
      });
      append(b,'em',label);
      append(b,'small',(row.pages?row.pages+' 页 · ':'')+format(row.count)+' 处');
      b.setAttribute('aria-expanded',!row.closed);
      line.appendChild(b);
      return line;
    }
    const b=button('sheet-jump','',event=>jump(row,event.shiftKey).catch(handle));
    b.title=row.text+' · 第 '+row.page+' 页'+(row.confidence!=null?' · OCR '+row.confidence+'%':'');
    b.title+=' · Shift + 点击放大细节';
    line.dataset.id=rowId(row);
    if(active===rowId(row)) line.classList.add('is-active');
    if(row.change===2) line.classList.add('is-ignored');
    append(b,'span',kinds[row.kind],'sheet-tag').dataset.kind=row.kind;
    append(b,'em',row.text);
    append(b,'small',(row.change?'✓ ':row.confidence!=null?'OCR ':'')+row.page);
    const pencil=button('sheet-icon','✎',()=>editRow(row));
    pencil.title='校对 '+row.text;pencil.setAttribute('aria-label',pencil.title);
    line.appendChild(b);
    if(row.copies>1) {
      const copies=button('sheet-copies','×'+format(row.copies),()=>{
        scope={page:row.page,key:row.key,top:results.scrollTop};
        el('scope').hidden=false;
        el('scope').textContent='← 返回跨页 · '+row.text+' · 第 '+row.page+' 页';
        refresh().catch(handle);
      });
      copies.title='查看第 '+row.page+' 页全部 '+row.copies+' 处';
      line.appendChild(copies);
    }
    line.appendChild(pencil);
    return line;
  }
  async function paint() {
    if(!session || readyQuery!==queryId) return;
    const id=++windowId,current=queryId;
    const top=results.scrollTop,visible=Math.ceil(results.clientHeight/rowHeight);
    const first=Math.max(0,Math.min(Math.floor(top/stride),length-visible));
    const start=Math.max(0,first-6);
    const rows=length?await session.rows(start,visible+14):[];
    if(id!==windowId||current!==queryId||!session) return;
    const fragment=document.createDocumentFragment();
    const focus=document.activeElement;
    const focused=focus?.closest?.('.sheet-row')?.dataset.id;
    const selector=focus?.classList.contains('sheet-icon')?'.sheet-icon':'.sheet-jump';
    for(const row of rows) {
      const line=render(row);
      line.style.top=((stride===rowHeight?first*rowHeight:top)+(row.row-first)*rowHeight)+'px';
      fragment.appendChild(line);
    }
    lastResult=rows;
    spacer.replaceChildren(fragment);
    results.inert=false;
    results.removeAttribute('aria-busy');
    if(focused) spacer.querySelector('[data-id="'+focused+'"] '+selector)?.focus({preventScroll:true});
  }
  function schedule() {
    if(raf||results.inert) return;
    raf=requestAnimationFrame(()=>{raf=0;paint().catch(handle);});
  }
  function stop() {
    job?.invalidate('图纸已关闭');job=null;
    ++queryId;++windowId;++jumpId;
    results.inert=false;
    results.removeAttribute('aria-busy');
    clearTimeout(refreshTimer);
    if(session) session.close();
    clearScope();
    session=null;lastStatus=null;edit=null;lastResult=null;
    length=matchCount=0;
    el('edit').hidden=true;
    spacer.replaceChildren();
    spacer.style.height='0';
    resetPosition();
  }
  function start() {
    if(session || !doc || !selected) return;
    status({count:doc.numPages});
    describe();
    try {
      const current=session=SF.schematicSession.open(file,doc,{onChange:status});
      current.ready.catch(error=>{if(current===session)handle(error);});
    } catch(error) {handle(error);}
  }
  function select(value) {
    selected=value && !!file;
    el('panel').hidden=!selected;
    for(const b of el('tabs').children)b.setAttribute('aria-pressed',b.dataset.sheet===(selected?'labels':'bookmarks'));
    if(selected) start();else stop();
  }
  function setContext(path,v) {
    const next=v?.getDocument?.();
    if(file===path && viewer===v && doc===next) return;
    stop();
    file=path;viewer=v;doc=next;
    el('tabs').hidden=!file;
    el('search').value='';
    el('kind').value='';
    el('ocr').checked=false;
    changeMode('page');
    if(!file) {select(false);return;}
    status({count:next?.numPages});
    start();
  }
  function clearScope() {
    scope=null;
    el('scope').hidden=true;
  }
  el('scope').onclick=async()=>{
    const top=scope?.top||0;
    clearScope();
    try {await refresh();results.scrollTop=top;}catch(error){handle(error);}
  };
  function changeMode(value) {
    clearScope();
    mode=value;
    for(const b of el('mode').children) b.setAttribute('aria-pressed',b.dataset.mode===mode);
    refresh().catch(handle);
  }
  el('tabs').addEventListener('click',e=>{
    if(!e.target.dataset.sheet)return;
    select(e.target.dataset.sheet==='labels');
    SF.fileOutline?.sheet(e.target.dataset.sheet);
  });
  el('mode').addEventListener('click',e=>{if(e.target.dataset.mode)changeMode(e.target.dataset.mode);});
  el('fold').onclick=()=>{closed.clear();collapsed=!collapsed;foldTitle();refresh(false).catch(handle);};
  el('scan').onclick=()=>{
    if(!session) return;
    if(session.stats().running) session.cancel();else session.scan(el('ocr').checked).catch(handle);
  };
  el('clear').onclick=async()=>{
    const s=session;
    if(!s||s.stats().running) return;
    try {await s.clear();if(s===session) {stop();start();}}catch(error){handle(error);}
  };
  el('ocr').onchange=()=>{if(lastStatus)status(lastStatus);};
  el('kind').onchange=()=>{clearScope();refresh().catch(handle);};
  el('search').oninput=()=>{
    invalidate();
    clearScope();
    clearTimeout(refreshTimer);
    refreshTimer=setTimeout(()=>refresh().catch(handle),90);
  };
  el('search').addEventListener('keydown',async e=>{
    if(e.key!=='Enter') return;
    e.preventDefault();
    try {
      const refreshing=refresh(),id=queryId;
      await refreshing;
      if(id!==queryId || results.inert)return;
      const row=lastResult?.find(r=>r.slot!=null);
      if(row) await jump(row,e.shiftKey);
    } catch(error) {handle(error);}
  });
  el('edit').onsubmit=e=>{e.preventDefault();saveEdit('save').catch(handle);};
  el('ignore').onclick=()=>saveEdit('hide').catch(handle);
  el('reset').onclick=()=>saveEdit('reset').catch(handle);
  el('dismiss').onclick=()=>{edit=null;el('edit').hidden=true;};
  results.addEventListener('scroll',schedule,{passive:true});
  document.addEventListener('sf:panel-options',e=>{
    if(e.detail?.id!=='files'||!session)return;
    const index=results.scrollTop/stride;
    layout();
    results.scrollTop=index*stride;
    lastResult=null;
    schedule();
  });
  if(typeof ResizeObserver!=='undefined') new ResizeObserver(()=>{if(session) {layout();schedule();}}).observe(results);
  function suspendForMove(){
    if(!session)return null;
    if(edit)throw Error('请先保存或取消正在编辑的电路标签');
    const owner=doc,running=lastStatus?.running,useOcr=el('ocr').checked;
    stop();
    // A failed rename leaves the original viewer attached. Reopen its
    // index and continue work only if the user was still scanning.
    return ()=>{
      if(doc!==owner || session)return;
      start();
      if(running && session)session.scan(useOcr).catch(handle);
    };
  }
  return {setContext,select,suspendForMove,stats:()=>({...lastStatus,length,matchCount})};
})();
