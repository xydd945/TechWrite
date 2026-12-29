// Keep help local and searchable, including when the active file is remote.
// Build the index on first use and never add its text to the workspace index.
(function(SF) {
  'use strict';
  const modal=document.getElementById('help-editor');
  if (!modal) return;
  const input=modal.querySelector('#help-search'),status=modal.querySelector('#help-status');
  const body=modal.querySelector('.help-body'),nav=modal.querySelector('.help-toc');
  const history=modal.querySelector('details.help-changes');
  let entries,previous,historyOpen=false,searching=false;
  const visible=()=>!modal.classList.contains('hidden');
  const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
  function go(id) {
    const section=document.getElementById(id);
    if (!section || !body.contains(section)) return false;
    if (history && section.contains(history)) history.open=true;
    section.tabIndex=-1;
    section.focus({preventScroll:true});
    section.scrollIntoView?.({block:'start'});
    return true;
  }
  function index() {
    entries=Array.from(body.querySelectorAll('.settings-section:not(#help-sec-start)'),section=>{
      const title=normalize(section.querySelector('.settings-section-title')?.textContent||'');
      const items=Array.from(section.querySelectorAll('.help-table tr,.release-item'));
      const lines=items.length?items:[section];
      return {section,rows:lines.map(line=>({line,search:title+normalize(line.textContent)}))};
    });
    nav.addEventListener('click',event=>{
      const link=event.target.closest('a[href^="#"]');
      if (!link) return;
      if(go(link.hash.slice(1))) event.preventDefault();
    });
    input.addEventListener('input',filter);
  }
  function filter() {
    const words=input.value.trim().split(/\s+/).map(normalize).filter(Boolean);
    const active=words.length>0;
    if (active && !searching) historyOpen=history.open;
    let count=0;
    for (const {section,rows} of entries) {
      let matches=0;
      for (const {line,search} of rows) {
        const found=words.every(w=>search.includes(w));
        if (found) matches++;
        line.classList.toggle('hidden',!found);
      }
      section.classList.toggle('hidden',!matches);
      count+=matches;
    }
    if (active) history.open=true;
    else if (searching) history.open=historyOpen;
    searching=active;
    nav.classList.toggle('hidden',active);
    status.classList.toggle('hidden',!active);
    status.textContent=!active?'':count?('找到 '+count+' 条帮助'):'没有找到相关帮助，试试“寄存器”或“快捷键”';
    body.scrollTop=0;
  }
  function show() {
    if (!entries) index();
    if (!modal.contains(document.activeElement)) previous=document.activeElement;
    if (!modal.open) modal.showModal?.();
    input.value='';
    if (searching) filter();
    body.scrollTop=0;
    input.focus({preventScroll:true});
  }
  function dismiss() {
    if (modal.open) modal.close();
    if (previous?.isConnected) previous.focus({preventScroll:true});
    previous=null;
  }
  modal.addEventListener('close',()=>{
    if (!modal.open && visible()) {
      modal.classList.add('hidden');
      dismiss();
    }
  });
  window.addEventListener('keydown',event=>{
    if (!visible() || event.isComposing || event.keyCode===229) return;
    if (event.key==='Escape' && input.value) {
      input.value='';
      filter();
      input.focus();
    } else if ((event.ctrlKey||event.metaKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='f') {
      input.focus();
      input.select();
    } else if (event.key==='Tab') {
      const elements=Array.from(modal.querySelectorAll('input,button,a[href],summary'))
        .filter(el=>!el.disabled && el.getClientRects().length);
      const first=elements[0],last=elements.at(-1);
      if (!first) return;
      const current=document.activeElement;
      if (event.shiftKey && current===first) last.focus();
      else if (!event.shiftKey && current===last) first.focus();
      else if (!modal.contains(current)) input.focus();
      else return;
    } else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  SF.help={show,dismiss,go};
})(window.SF=window.SF||{});
