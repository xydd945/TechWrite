/* The expression editor can reference the complete trace, including lanes
   outside the visible roster. Only result indices are retained. */
(function(SF){
  'use strict';
  const {el,field,virtual,modal}=SF.lab;
  let uid=0;
  function create(signals,dialog,onInsert){
    const root=el('aside','wave-picker'),head=el('div','wave-pick-head');
    const status=el('span'),title=el('strong','','查找信号');
    const search=field('搜索波形信号','',null,{type:'search',placeholder:'模块路径、信号名…',autocomplete:'off',spellcheck:false});
    const list=el('div','wave-pick-list'),empty=el('div','wave-pick-empty','未找到信号');
    const help=el('small','','↑ ↓ 选择，Enter 插入完整名称');
    list.id='wave-pick-'+(++uid);list.setAttribute('role','listbox');
    list.setAttribute('aria-label','波形信号');
    search.setAttribute('role','combobox');search.setAttribute('aria-controls',list.id);
    search.setAttribute('aria-expanded','true');search.setAttribute('aria-autocomplete','list');
    status.setAttribute('role','status');
    head.append(title,status);root.append(head,search,list,empty,help);
    let hits=null,active=-1,serial=0,timer=0,busy=false;
    const size=()=>hits?hits.length:signals.length;
    const signal=i=>signals[hits?hits[i]:i];
    const key=i=>list.id+'-'+i;
    const view=virtual(list,i=>{
      const sig=signal(i);
      if(!sig)return;
      const name=SF.waveRoster.label(sig),mod=SF.waveRoster.pathOf(sig);
      const row=el('div','wave-pick-row');
      row.id=key(i);row.title=sig.name;row.setAttribute('role','option');
      row.setAttribute('aria-selected',String(active===i));
      row.setAttribute('aria-setsize',String(size()));row.setAttribute('aria-posinset',String(i+1));
      row.append(el('strong','',name),el('span','',sig.bits+' bit'),
        el('small','',mod||(sig.dir==='derived'?'虚拟信号':'顶层')));
      return row;
    },44);
    function select(i,reveal=true){
      active=Math.max(-1,Math.min(size()-1,i));
      view.select(active,reveal&&active>=0);
      if(active<0)search.removeAttribute('aria-activedescendant');
      else search.setAttribute('aria-activedescendant',key(active));
      for(const row of list.querySelectorAll('[role=option]'))row.setAttribute('aria-selected',String(+row.dataset.row===active));
    }
    function publish(results){
      busy=false;hits=results;active=size()?0:-1;
      list.removeAttribute('aria-busy');empty.hidden=!!size();list.hidden=!size();
      status.textContent=size().toLocaleString()+' 路';
      view.set(size(),true);select(active,false);
    }
    function scan(){
      clearTimeout(timer);
      const token=++serial;
      const q=search.value.trim().toLowerCase();
      if(!q){publish(null);return;}
      const terms=q.split(/\s+/),exact=[],prefix=[],rest=[];
      let i=0;busy=true;
      list.setAttribute('aria-busy','true');status.textContent='搜索中';
      function slice(){
        if(token!==serial)return;
        const start=performance.now();
        while(i<signals.length){
          const id=i++,sig=signals[id],text=sig.name.toLowerCase();
          if(terms.every(term=>text.includes(term))){
            const leaf=SF.waveRoster.label(sig).toLowerCase();
            if(text===q||leaf===q)exact.push(id);
            else if(leaf.startsWith(terms.at(-1)))prefix.push(id);
            else rest.push(id);
          }
          if(i%512===0&&performance.now()-start>4)break;
        }
        if(i<signals.length)timer=setTimeout(slice,0);
        else publish(exact.concat(prefix,rest));
      }
      if(signals.length>4096)timer=setTimeout(slice,55);
      else slice();
    }
    function insert(index){
      if(busy||index<0||index>=size())return;
      select(index,false);
      onInsert(signal(index));
    }
    list.addEventListener('pointerdown',e=>{if(e.target.closest('[role=option]'))e.preventDefault();});
    list.addEventListener('click',e=>{
      const row=e.target.closest('[role=option]');
      if(row&&e.detail<2)insert(+row.dataset.row);
    });
    search.addEventListener('input',e=>{e.stopPropagation();if(!e.isComposing)scan();});
    search.addEventListener('compositionend',scan);
    search.addEventListener('change',e=>e.stopPropagation());
    search.addEventListener('keydown',e=>{
      if(e.isComposing)return;
      const step=Math.max(1,Math.floor(list.clientHeight/44));
      if(e.key==='Escape'&&search.value){search.value='';scan();}
      else if(e.key==='Enter')insert(active);
      else if(!busy&&['ArrowUp','ArrowDown','PageUp','PageDown'].includes(e.key)){
        const delta=({ArrowDown:1,ArrowUp:-1,PageDown:step,PageUp:-step})[e.key];
        select(Math.max(0,active+delta));
      }else return;
      e.preventDefault();e.stopPropagation();
    });
    dialog.addEventListener('close',()=>{serial++;clearTimeout(timer);view.dispose();},{once:true});
    publish(null);
    return {root,search,list,refresh:view.refresh};
  }
  function popup(signals,expression){
    const dlg=modal('插入波形信号',{owner:expression.ownerDocument});
    const chooser=create(signals,dlg.dialog,sig=>{
      dlg.close();
      expression.setRangeText(JSON.stringify(sig.name),expression.selectionStart,expression.selectionEnd,'end');
      expression.focus();expression.dispatchEvent(new Event('input',{bubbles:true}));
    });
    dlg.dialog.classList.add('wave-pick-dialog');
    dlg.body.append(chooser.root);dlg.show(chooser.search);chooser.refresh();
  }
  SF.wavePicker={create,popup};
})(window.SF);
