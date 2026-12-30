/* Keep one file explorer and its original PDF/Markdown controllers.
   The virtual branch renders only viewport rows, including page-only PDFs. */
(function(SF){
  'use strict';
  const {field,virtual,el,read,save}=SF.lab;
  const $=id=>(SF.surfaces?.uiDocument||document).getElementById(id);
  const key='files.outline.v1',settings={fraction:.38,fold:false,tree:false,follow:true,...read(key,{})};
  const remember=()=>save(key,settings);
  let ctx,index,mode='',page=1,pageCount=0,rows=[],items=[],active=-1,virtualList,frame=0,ready=false;
  let host,section,panel,grip,treeFold,outlineFold,followButton,filter,body,list,mdTabs,kind;
  function layout(){
    if(!host)return;
    const noTree=settings.tree&&(!host.dataset.deskNav||host.dataset.deskNav==='files');
    host.classList.toggle('tree-folded',!!settings.tree);
    section.classList.toggle('outline-folded',!!settings.fold);
    const fraction=mode==='labels'?settings.labelsFraction??Math.max(.59,settings.fraction):settings.fraction;
    host.style.setProperty('--outline-height',Math.round(fraction*10000)/100+'%');
    treeFold.setAttribute('aria-expanded',String(!settings.tree));
    treeFold.title=settings.tree?'展开工作区':'折叠工作区';
    treeFold.setAttribute('aria-label',treeFold.title);
    outlineFold.setAttribute('aria-expanded',String(!settings.fold));
    grip.hidden=!!settings.fold||!!noTree;
    grip.setAttribute('aria-valuenow',String(Math.round(fraction*100)));
    followButton.setAttribute('aria-pressed',String(settings.follow));
    followButton.title=settings.follow?'停止跟随当前位置':'跟随当前位置';
  }
  function collapse(value){
    settings.fold=!!value;layout();remember();
    if(!value)follow();
  }
  function reveal(){
    if(!SF.dock.revealPanel('files'))return false;
    collapse(false);outlineFold?.focus({preventScroll:true});return true;
  }
  function size(frac){
    settings[mode==='labels'?'labelsFraction':'fraction']=Math.max(.14,Math.min(.83,frac));
    layout();
  }
  function bindGrip(){
    grip.setAttribute('aria-valuemin','14');grip.setAttribute('aria-valuemax','83');
    grip.addEventListener('keydown',e=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
      e.preventDefault();size(e.key==='Home'?.14:e.key==='End'?.83:Number(grip.getAttribute('aria-valuenow'))/100+(e.key==='ArrowUp'?.04:-.04));remember();
    });
    grip.ondblclick=()=>{size(mode==='labels'?.59:.38);remember()};
    grip.addEventListener('pointerdown',event=>{
      if(event.button!==0)return;
      event.preventDefault();grip.setPointerCapture(event.pointerId);
      const box=host.getBoundingClientRect(),start=event.clientY,initial=section.getBoundingClientRect().height;
      let raf=0,last=start;
      function move(){raf=0;size((initial+start-last)/Math.max(1,box.height))}
      grip.onpointermove=e=>{last=e.clientY;if(!raf)raf=requestAnimationFrame(move)};
      grip.onlostpointercapture=()=>{if(raf){cancelAnimationFrame(raf);move()}grip.onpointermove=null;remember()};
    });
  }
  function rowAt(n){
    if(mode==='pages'&&!filter.value.trim())return {kind:'page',line:n,name:'第 '+(n+1)+' 页'};
    return rows[n];
  }
  function go(item){
    if(!item)return;
    if(item.kind==='page')return ctx.jumpPage(item.line+1);
    if(item.node)return ctx.jumpElement(item.node);
    const current=ctx,editor=kind==='code'?ctx.codeSource:ctx.source;
    return current.withEditor(()=>{
      if(ctx.path!==current.path||!editor)return;
      const row=index?.doc.line(item.line+1);
      if(!row)return;
      const start=Math.min(row.to,row.from+item.col);
      const end=item.kind==='fence'?row.to:Math.min(row.to,start+item.name.length);
      if(editor.editor)editor.editor.reveal(start,end);
      else{editor.setSelectionRange(start,end);editor.scrollTop=item.line*(parseFloat(getComputedStyle(editor).lineHeight)||20)}
      editor.focus({preventScroll:true});follow(editor,false);
    });
  }
  const typeLabel={module:'M',class:'C',def:'ƒ',function:'ƒ',task:'T',target:'▶',dependency:'↳',variable:'V',
    input:'IN',output:'OUT',inout:'I/O',ref:'REF',parameter:'P',localparam:'LP',fence:'</>',struct:'S',page:'#'};
  function render(i){
    const item=rowAt(i);if(!item)return null;
    const b=el('button','outline-symbol');
    b.type='button';b.dataset.symbol=item.kind;b.title=item.kind+' · '+item.name;
    if(['module','interface','entity'].includes(item.kind)){
      b.dataset.rtlUnit=item.name;b.dataset.rtlLine=String(item.line+1);
    }
    b.style.paddingLeft=Math.min(75,10+item.depth*12||10)+'px';
    b.append(el('small','',typeLabel[item.kind]||item.kind),el('span','',item.name));
    if(item.kind!=='page'&&!item.node)b.append(el('small','',''+(item.line+1)));
    b.onclick=()=>go(item);
    return b;
  }
  function draw(reset=false){
    if(!ready)return;
    const symbols=mode==='symbols'||mode==='blocks'||mode==='pages';
    body.hidden=!symbols;panel.classList.toggle('nav-symbols',symbols);
    panel.dataset.outlineKind=kind||'empty';
    mdTabs.hidden=kind!=='md';
    for(const b of mdTabs.children)b.setAttribute('aria-pressed',String(b.dataset.mdOutline===mode));
    if(!symbols)return;
    const q=filter.value.trim().toLowerCase();
    const pages=mode==='pages';
    let count;
    if(pages){
      rows=[];
      if(q)for(let i=1;i<=pageCount;i++)if(String(i).includes(q))rows.push({kind:'page',line:i-1,name:'第 '+i+' 页'});
      count=q?rows.length:pageCount;
    }else{
      rows=q?items.filter(o=>(o.kind+' '+o.name+' '+(o.line+1)).toLowerCase().includes(q)):items;
      count=rows.length;
    }
    const none=$('outline-no-symbols');
    none.hidden=count>0;
    none.textContent=q?'没有匹配项':pages?'正在读取页数…':mode==='blocks'?'当前文档没有代码块':index&&!index.done?'正在分析符号…':'未发现可导航的符号';
    filter.placeholder=pages?'查找页码…':mode==='blocks'?'筛选代码块…':'筛选符号或行号…';
    virtualList.set(count,reset);active=-1;
    if(pages)select(q?rows.findIndex(r=>r.line===page-1):page-1);
    else follow();
  }
  function select(n){
    if(!settings.follow||settings.fold||n<0||active===n)return;
    active=n;virtualList.select(n,true);
  }
  function sheet(name){
    if(!ready||kind!=='pdf')return;
    mode=name;filter.value='';layout();
    for(const b of $('sheet-tabs').children)b.setAttribute('aria-pressed',String(b.dataset.sheet===name));
    draw(true);
  }
  function pdf(viewer,path){
    if(!ready||ctx?.path!==path||kind!=='pdf'||!viewer)return;
    const n=viewer.getDocument?.()?.numPages||0;
    page=viewer.getPage?.()||1;
    if(n!==pageCount){pageCount=n;draw(true)}
    else if(mode==='pages')select(filter.value?rows.findIndex(r=>r.line===page-1):page-1);
  }
  function collectBlocks(){
    if(kind!=='md'||ctx.view!=='wysiwyg'||mode!=='blocks')return;
    items=Array.from(ctx.doc.querySelectorAll('pre,figure.sf-wavedrom,figure.sf-mermaid')).map((node,i)=>{
      const tag=node.dataset.lang||node.firstElementChild?.className?.match?.(/language-([\w#+.-]+)/)?.[1]||'代码块';
      const start=node.firstElementChild?.firstChild||node.firstChild;
      const text=(start?.nodeValue||start?.textContent||'').trim().slice(0,52).replace(/\s+/g,' ');
      return {kind:'fence',name:(i+1)+' · '+tag+(text?'  '+text:''),line:i,node,depth:0};
    });
    draw();
  }
  function indexed(next){
    if(!ready||next!==index)return;
    items=kind==='md'?index.symbols.filter(s=>s.kind==='fence'):index.symbols;
    draw();
  }
  function bind(current,next){
    if(!ready)return;
    const changed=current.path!==ctx?.path||ctx?.view!==current.view||current.kind!==ctx?.kind;
    const update=index!==next;ctx=current;index=next;
    if(!changed&&!update){if(kind==='pdf')pdf(ctx.pdf,ctx.path);return}
    kind=ctx.path?ctx.kind:'empty';
    $('nav-outline-type').textContent=kind==='code'?ctx.lang||ctx.ext:kind==='md'?'Markdown':kind==='pdf'?'PDF':'';
    items=[];page=1;pageCount=0;filter.value='';active=-1;panel.scrollTop=0;
    if(kind==='pdf'){
      mode=$('sheet-panel').hidden?'bookmarks':'labels';
      sheet(mode);pdf(ctx.pdf,ctx.path);
    }else{
      mode=kind==='code'?'symbols':kind==='md'?'headings':'empty';layout();
      if(next?.done)indexed(next);
      draw(true);
    }
    follow();
  }
  function follow(host,scroll=false){
    if(!ready||!settings.follow||settings.fold||filter.value&&mode!=='headings')return;
    if(kind==='pdf'){select(page-1);return}
    if(!index)return;
    if(frame)cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      frame=0;
      if(!index||!ctx)return;
      const el=host||(kind==='code'?ctx.codeSource:ctx.source);
      const line=scroll&&el.editor?Math.floor(el.editor.topLine()):index.doc.lineAt(Math.min(index.doc.length,el.selectionStart||0)).number-1;
      if(mode==='headings'){
        const heads=ctx.outline?.getHeadings()||[];
        if(heads.length)ctx.outline.setActive(SF.documentIndex.upper(heads,line,h=>h.line));
      }else if(rows.length&&mode!=='pages')select(SF.documentIndex.upper(rows,line,r=>r.line));
    });
  }
  function mount(){
    host=$('files-panel');section=$('file-outline');panel=$('outline-panel');grip=$('nav-outline-grip');
    if(!section)return;
    treeFold=$('nav-tree-fold');outlineFold=$('nav-outline-fold');followButton=$('nav-outline-follow');
    body=$('outline-symbols');filter=$('outline-filter');list=$('outline-rows');mdTabs=$('outline-md-tabs');
    followButton.append(SF.glyph.icon('locate'));
    treeFold.onclick=()=>{settings.tree=!settings.tree;layout();remember()};
    outlineFold.onclick=()=>collapse(!settings.fold);
    followButton.onclick=()=>{settings.follow=!settings.follow;layout();remember();follow();if(settings.follow&&kind==='md')ctx.outline.updateActive()};
    bindGrip();virtualList=virtual(list,render,29);
    filter.oninput=()=>draw(true);
    filter.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go(rowAt(0))}};
    for(const b of mdTabs.children)b.onclick=()=>{
      mode=b.dataset.mdOutline;filter.value='';panel.scrollTop=0;
      if(ctx.view==='wysiwyg')collectBlocks();
      draw(true);
    };
    let timer;
    $('doc').addEventListener('input',()=>{clearTimeout(timer);if(mode==='blocks')timer=setTimeout(collectBlocks,220)});
    document.addEventListener('selectionchange',()=>{
      if(kind!=='md'||ctx?.view!=='wysiwyg'||!settings.follow||settings.fold)return;
      const node=ctx.doc.ownerDocument.getSelection()?.focusNode;
      if(!node||!ctx.doc.contains(node))return;
      const elements=mode==='blocks'?items:ctx.outline.getHeadings();
      if(!elements.length)return;
      let a=0,b=elements.length;
      while(a<b){const m=(a+b)>>>1,e=elements[m].el||elements[m].node;
        if(e&&(e.contains(node)||e.compareDocumentPosition(node)&4))a=m+1;else b=m}
      if(mode==='blocks')select(Math.max(0,a-1));else ctx.outline.setActive(Math.max(0,a-1));
    });
    new MutationObserver(layout).observe(host,{attributes:true,attributeFilter:['data-desk-nav']});
    ready=true;layout();
  }
  document.addEventListener('DOMContentLoaded',mount);
  SF.fileOutline={bind,indexed,follow,collapse,reveal,pdf,sheet,following:()=>settings.follow,expanded:()=>!settings.fold};
})(window.SF);
