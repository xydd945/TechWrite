/* Keyboard-first document and project switcher. Paths are rendered as text. */
window.SF=window.SF||{};
window.SF.openSessions=function(session,host) {
  'use strict';
  if (document.getElementById('project-quick')) return;
  const store=SF.sessionStore, root=host.root(), dialog=document.createElement('dialog');
  dialog.id='project-quick';
  dialog.setAttribute('aria-label','快速打开');
  dialog.innerHTML=[
    '<header><strong>快速打开</strong><span class="pq-count" aria-live="polite"></span>',
    '<button type="button" class="pq-close" title="关闭（Esc）" aria-label="关闭">×</button></header>',
    '<div class="pq-find"><input autocomplete="off" spellcheck="false" role="combobox" aria-label="搜索名称或路径" ',
    'aria-controls="pq-results" aria-expanded="true" placeholder="输入文件名或路径，可用空格分隔"></div>',
    '<nav aria-label="快速打开范围"><button type="button" data-page="tabs">已打开</button>',
    '<button type="button" data-page="recent">最近文件</button><button type="button" data-page="roots">工作区</button></nav>',
    '<div class="pq-list"><div role="listbox" id="pq-results" aria-label="搜索结果"></div></div>',
    '<footer><label title="仅记录本地路径、视图位置和面板布局"><input type="checkbox" class="pq-save">记住工作区和标签</label>',
    '<button type="button" class="pq-clear">清除记录</button><span>↑ ↓ 选择　Enter 打开</span></footer>'
  ].join('');
  const $=selector=>dialog.querySelector(selector);
  const field=$('.pq-find input'), list=$('.pq-list'), rows=$('#pq-results'), count=$('.pq-count');
  const remember=$('.pq-save'), buttons=Array.from(dialog.querySelectorAll('button[data-page]'));
  const height=50;
  let index=0, page=host.tabs().length?'tabs':'recent', source=[], results=[], version=0;
  const text=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;return el;};
  let frame=0, range='';
  function schedule() {
    if (!frame && dialog.open) frame=requestAnimationFrame(()=>{frame=0;draw();});
  }
  function draw() {
    const start=Math.max(0,Math.floor(list.scrollTop/height)-2);
    const end=Math.min(results.length,start+Math.ceil(list.clientHeight/height)+6);
    const next=start+':'+end+':'+index;
    if (next===range) return;
    range=next;
    const fragment=document.createDocumentFragment();
    if (!results.length) {
      const msg=field.value?'没有匹配的记录':page==='tabs'?'当前没有打开的标签':'暂无记录';
      fragment.appendChild(text('p',msg));
    }
    for (let i=start;i<end;i++) {
      const item=results[i], el=document.createElement('div');
      el.className='pq-row';
      el.setAttribute('role','option');
      el.setAttribute('aria-selected',String(i===index));
      el.setAttribute('aria-posinset',String(i+1));
      el.setAttribute('aria-setsize',String(results.length));
      el.dataset.index=i;
      el.id='pq-row-'+i;
      el.style.top=i*height+'px';
      el.title=item.detail;
      const body=document.createElement('div');
      body.append(text('b',item.name),text('small',item.detail));
      el.append(text('span',item.kind),body,text('em',item.meta));
      fragment.appendChild(el);
    }
    rows.replaceChildren(fragment);
    if (index>=start && index<end) field.setAttribute('aria-activedescendant','pq-row-'+index);
    else field.removeAttribute('aria-activedescendant');
  }
  function filter() {
    range='';
    const words=field.value.toLowerCase().trim().replace(/\\/g,'/').split(/\s+/);
    results=source.filter(item=>words.every(w=>item.query.includes(w)));
    index=0;
    rows.style.height=(results.length*height)+'px';
    list.scrollTop=0;
    count.textContent=results.length+' 项';
    draw();
  }
  function fromFile(item) {
    return {name:SF.basename(item.file),detail:item.file,kind:SF.extname(item.file).toUpperCase(),
      meta:item.pdfState?'第 '+(item.pdfState.page+1)+' 页':'',open:()=>session.openItem(item)};
  }
  async function populate() {
    const token=++version;
    buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===page)));
    let entries;
    if (page==='roots') {
      source=[];filter();
      const projects=await session.projects();
      if (version!==token || !dialog.open) return;
      entries=projects.map(item=>({
        name:SF.basename(item.root)||item.root,
        detail:item.root.replace(/([\\/])Users[\\/][^\\/]+/i,'$1…'),
        kind:'工程',meta:store.key(item.root)===store.key(root)?'当前':item.tabs+' 标签',
        open:()=>SF.appActions.switchWorkspace(item.root)
      }));
    } else if (page==='tabs') {
      entries=host.tabs().map(tab=>({
        name:tab.title||SF.basename(tab.path),kind:tab.remote?'SSH':tab.temp?'临时':SF.extname(tab.path).toUpperCase(),
        detail:tab.remote?'远端 · '+SF.basename(tab.remote.path):tab.temp?'临时文件':store.relative(root,tab.path),
        meta:tab.dirty?'未保存':tab.path===host.current()?'当前':tab.suspended?'按需加载':'',
        open:()=>host.activate(tab.path)
      }));
    } else entries=(session.current()?.recent||[]).map(fromFile);
    if(page!=='roots'&&SF.remoteWorkspace?.primary()){
      try{
        const remote=await SF.remoteWorkspace.quick();
        if(version!==token||!dialog.open)return;
        entries=[...(page==='tabs'||SF.remoteWorkspace.mixed()?entries:[]),...remote];
      }catch(e){if(version!==token||!dialog.open)return;SF.toast(String(e.message||e));}
    }
    source=entries;
    for (const item of entries) item.query=(item.name+' '+item.detail+' '+item.kind).replace(/\\/g,'/').toLowerCase();
    filter();
  }
  function select(i) {
    const chosen=results[i];
    if (!chosen) return;
    dialog.close();
    chosen.open();
  }
  remember.checked=session.enabled();
  remember.addEventListener('change',async()=>{
    if (!remember.checked && !window.confirm('停止恢复工作区并清除这台设备上的工作区和标签记录？原文件、布局方案和恢复草稿均会保留。')) {
      remember.checked=true;
      return;
    }
    await session.setEnabled(remember.checked);populate();
  });
  $('.pq-clear').addEventListener('click',async()=>{
    if (!window.confirm('清除所有项目的标签、位置和工作区记录？当前文件不会关闭，已保存的命名布局和草稿会保留。')) return;
    if (await session.clear()) {SF.toast('已清除工作区记录');populate();}
  });
  list.addEventListener('scroll',schedule,{passive:true});
  const resize=window.ResizeObserver?new ResizeObserver(schedule):null;
  resize?.observe(list);
  rows.addEventListener('click',e=>{
    const el=e.target.closest('.pq-row');
    if (el) select(Number(el.dataset.index));
  });
  buttons.forEach(b=>b.addEventListener('click',()=>{page=b.dataset.page;populate();field.focus();}));
  field.addEventListener('input',filter);
  field.addEventListener('keydown',e=>{
    if (e.isComposing) return;
    if (e.key==='Enter') {e.preventDefault();select(index);return;}
    if (!results.length) return;
    const step=Math.max(1,Math.floor(list.clientHeight/height));
    const delta={ArrowDown:1,ArrowUp:-1,PageDown:step,PageUp:-step}[e.key];
    if (e.ctrlKey && e.key==='Home') index=0;
    else if (e.ctrlKey && e.key==='End') index=results.length-1;
    else if (!delta) return;
    else index=(index+Math.max(-results.length,delta)+results.length)%results.length;
    e.preventDefault();
    list.scrollTop=Math.max((index+1)*height-list.clientHeight,Math.min(index*height,list.scrollTop));
    draw();
  });
  $('.pq-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    ++version;
    if (frame) cancelAnimationFrame(frame);
    resize?.disconnect();
    dialog.remove();
  },{once:true});
  document.body.appendChild(dialog);
  dialog.showModal();
  field.focus();
  populate();
};
