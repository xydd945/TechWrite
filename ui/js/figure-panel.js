/* The source owns every figure. Only mounted rows own thumbnails and buttons. */
window.SF=window.SF||{};
window.SF.figurePanel=(function(){
  'use strict';
  const names={all:'全部',image:'图片',circuit:'电路',timing:'时序图',mermaid:'Mermaid',table:'表格'};
  function create(makeRow,clearSelection) {
    const el=id=>document.getElementById(id);
    const panel=el('figures-panel'),list=el('fig-list'),filter=el('fig-query');
    const empty=el('figures-empty'),count=el('fig-matches');
    const tabs=Array.from(el('fig-tabs').querySelectorAll('[data-fig-filter]'));
    const mounted=new Map();
    let all=[],rows=[],category='all',selected=-1,cursor=0,frame=0;
    let windowed=false,stride=74,fullHeight=0;
    // Stay below the browser's scrollable layout extent. The logical range
    // and keyboard indices always include the entire filtered document.
    const extent=()=>Math.min(16000000,fullHeight);
    function measure() {
      const box=panel.getBoundingClientRect(),top=list.getBoundingClientRect().top;
      const start=box.top-top-6;
      const height=panel.clientHeight;
      const ratio=(fullHeight-height)/Math.max(1,extent()-height);
      const offset=Math.max(0,Math.min(start,Math.max(0,extent()-height)));
      const logical=offset*Math.max(1,ratio);
      return {height,start,logical,shift:offset-logical,ratio:Math.max(1,ratio)};
    }
    function markRow(item,index) {
      const active=rows[index].index===selected;
      item.classList.toggle('current',active);
      if(active)item.setAttribute('aria-current','true');
      else item.removeAttribute('aria-current');
      item.querySelector('.fig-item-body').tabIndex=index===cursor?0:-1;
      item.querySelector('.fig-item-actions button').tabIndex=index===cursor?0:-1;
    }
    function rowAt(index,shift) {
      let item=mounted.get(index);
      if(!item){
        item=makeRow(rows[index]);
        item.dataset.row=String(index);
        item.setAttribute('role','listitem');
        item.setAttribute('aria-setsize',String(rows.length));
        item.setAttribute('aria-posinset',String(index+1));
        markRow(item,index);
        mounted.set(index,item);
        // Preserve reading order when scrolling back into earlier rows.
        let next=list.lastElementChild;
        if(next && +next.dataset.row>index) {
          while(next.previousElementSibling && +next.previousElementSibling.dataset.row>index)
            next=next.previousElementSibling;
          list.insertBefore(item,next);
        } else list.appendChild(item);
      }
      if(windowed) {
        const top=(6+index*stride+shift)+'px';
        if(item.style.top!==top)item.style.top=top;
      }
      return item;
    }
    function draw() {
      frame=0;
      if(!windowed)return;
      const view=measure();
      if(!view.height)return;
      const first=Math.max(0,Math.floor(view.logical/stride)-6);
      const last=Math.min(rows.length,first+Math.ceil(view.height/stride)+14);
      const focused=document.activeElement;
      for(const [index,item] of mounted){
        if((index<first || index>=last) && !item.contains(focused)){
          item.remove();
          mounted.delete(index);
        }
      }
      if((cursor<first||cursor>=last) && !mounted.has(cursor))cursor=Math.min(rows.length-1,first+6);
      for(let i=first;i<last;i++)rowAt(i,view.shift);
    }
    function schedule(){
      if(windowed&&!frame)frame=requestAnimationFrame(draw);
    }
    function dimensions(){
      fullHeight=rows.length*stride;
      list.style.height=windowed?(extent()+12)+'px':'';
      schedule();
    }
    function update(reset) {
      const query=filter.value.trim().toLowerCase();
      rows=all.filter(item=>{
        if(category!=='all' && item.kind!==category)return false;
        if(!query)return true;
        item.searchText??=[item.caption,item.src,item.alt,item.id,item.displayNumber||('行 '+(item.line+1)),item.displayTitle,names[item.kind]]
          .filter(Boolean).join(' ').toLowerCase();
        return item.searchText.includes(query);
      });
      const totals=Object.create(null);
      for(const item of all)totals[item.kind]=(totals[item.kind]||0)+1;
      for(const button of tabs){
        const kind=button.dataset.figFilter;
        button.classList.toggle('active',kind===category);
        button.setAttribute('aria-pressed',String(kind===category));
        button.textContent=names[kind]+' '+(kind==='all'?all.length:totals[kind]||0);
      }
      count.textContent=rows.length+' / '+all.length;
      empty.style.display=rows.length?'none':'block';
      empty.textContent=query?'没有匹配的图表':category==='all'?'当前文档还没有图表':'当前文档还没有'+names[category];
      if(frame){cancelAnimationFrame(frame);frame=0;}
      mounted.clear();
      list.replaceChildren();
      cursor=Math.max(0,selected<0?-1:rows.findIndex(r=>r.index===selected));
      windowed=rows.length>96;
      list.classList.toggle('fig-window',windowed);
      dimensions();
      if(reset)panel.scrollTop=0;
      if(!windowed)rows.forEach((_,index)=>rowAt(index,0));
    }
    function focus(index) {
      if(!rows.length)return;
      const old=cursor;
      cursor=Math.max(0,Math.min(index,rows.length-1));
      if(mounted.has(old))markRow(mounted.get(old),old);
      if(windowed) {
        const view=measure();
        const y=cursor*stride;
        if(y<view.logical+45 || y+stride>view.logical+view.height-46) {
          const target=Math.max(0,y-Math.max(45,(view.height-stride)/2));
          panel.scrollTop+=target/view.ratio-view.start;
        }
        if(frame)cancelAnimationFrame(frame);
        draw();
      }
      const item=mounted.get(cursor);
      if(!item)return;
      markRow(item,cursor);
      item.querySelector('.fig-item-body').focus({preventScroll:true});
      item.querySelector('.fig-item-body').scrollIntoView({block:'nearest',inline:'nearest'});
    }
    function select(index){
      selected=index;
      for(const [i,item] of mounted)markRow(item,i);
    }
    list.addEventListener('focusin',e=>{
      const item=e.target.closest('.fig-item');
      if(!item||cursor===+item.dataset.row)return;
      const old=cursor;
      cursor=+item.dataset.row;
      if(mounted.has(old))markRow(mounted.get(old),old);
      markRow(item,cursor);
      schedule();
    });
    list.addEventListener('keydown',e=>{
      if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;
      const page=Math.max(1,Math.floor((panel.clientHeight-86)/stride));
      const key={ArrowUp:cursor-1,ArrowDown:cursor+1,Home:0,End:rows.length-1,
        PageUp:cursor-page,PageDown:cursor+page}[e.key];
      if(!Number.isInteger(key))return;
      e.preventDefault();
      e.stopPropagation();
      focus(key);
    });
    filter.addEventListener('input',()=>update(true));
    filter.addEventListener('keydown',e=>{
      if(e.isComposing || !rows.length)return;
      if(e.key==='Enter'||e.key==='ArrowDown'){
        e.preventDefault();e.stopPropagation();
        focus(0);
        if(e.key==='Enter')mounted.get(0)?.querySelector('.fig-item-body').click();
      }
    });
    for(const tab of tabs)tab.addEventListener('click',()=>{
      category=tab.dataset.figFilter;
      selected=-1;
      clearSelection();
      update(true);
    });
    panel.addEventListener('scroll',schedule,{passive:true});
    const observer=new ResizeObserver(changes=>{
      for(const {target,contentRect} of changes)if(target===el('fig-stride') && contentRect.height){
        stride=Math.ceil(contentRect.height);
        dimensions();
      }
      schedule();
    });
    observer.observe(panel);
    observer.observe(el('fig-stride'));
    return {
      select,
      set(items,index,reset){
        all=items;
        selected=index;
        if(reset)filter.value='';
        update(reset);
      }
    };
  }
  return {create};
})();
