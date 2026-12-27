/* Shared controls for dock tools. All text (including tool output) is inert. */
(function(SF){
  'use strict';
  const wb=SF.workbench,{el,btn}=wb;
  function read(key,fallback=null){
    try{return JSON.parse(localStorage.getItem('dw.lab.'+key))??fallback;}catch{return fallback;}
  }
  function save(key,value){
    try{
      if(value==null)localStorage.removeItem('dw.lab.'+key);
      else localStorage.setItem('dw.lab.'+key,JSON.stringify(value));
      return true;
    }catch{SF.toast('设置存储已满，无法保留本次更改');return false;}
  }
  function options(control,items,value=control.value){
    const fragment=document.createDocumentFragment();
    for(const entry of items){
      const opt=Array.isArray(entry)?new Option(entry[1],entry[0]):new Option(String(entry),String(entry));
      if(Array.isArray(entry)&&entry[2]){opt.disabled=true;opt.title=entry[2];}
      fragment.append(opt);
    }
    control.replaceChildren(fragment);
    if(value!=null)control.value=value;
    if(control.selectedIndex<0)control.selectedIndex=0;
    return control;
  }
  function field(name,value,choices=null,args={}){
    const node=el(choices?'select':args.rows?'textarea':'input','lab-control');
    node.setAttribute('aria-label',name);node.title=name;
    Object.assign(node,args);
    if(choices)options(node,choices,value);
    else if(args.type==='checkbox')node.checked=!!value;
    else node.value=value??'';
    return node;
  }
  function label(input,tip){
    const wrap=el('label','lab-field');
    wrap.append(el('span','',input.getAttribute('aria-label')),input);
    if(tip)wrap.append(el('small','',tip));
    return wrap;
  }
  function row(...items){const r=el('div','lab-row');r.append(...items.filter(Boolean));return r;}
  function note(text,error=false){const n=el('div','wb-note',text);if(error)n.dataset.error='true';return n;}
  const reason=e=>String(e?.message||e);
  function handle(fn,onError=e=>SF.toast(reason(e))){
    return (...args)=>{try{return Promise.resolve(fn(...args)).catch(onError);}catch(e){return onError(e);}};
  }
  function modal(title,{text='',apply='应用',wide=false,submit,reset}={}){
    const dialog=el('dialog','wb-settings lab-modal'+(wide?' lab-wide':''));
    dialog.setAttribute('aria-label',title);
    const head=el('header'),body=el('div','lab-body'),foot=el('footer'),error=note('',true);
    error.setAttribute('role','alert');error.hidden=true;
    let busy=false;
    const close=()=>{if(!busy)dialog.close();};
    const cancel=btn(submit?'取消':'关闭',null,close);
    head.append(el('strong','',title),btn('关闭','close',close));
    if(reset)foot.append(btn('恢复默认',null,handle(reset)));else foot.append(el('span'));
    foot.append(cancel);
    const confirm=btn(apply,null,async()=>{
      if(busy||!submit)return;
      busy=true;confirm.disabled=cancel.disabled=true;error.hidden=true;
      try{if(await submit()!==false)dialog.close();}
      catch(err){error.hidden=false;error.textContent=reason(err);}
      finally{busy=false;confirm.disabled=cancel.disabled=false;}
    },'wb-accent');
    if(submit)foot.append(confirm);
    dialog.append(head);
    if(text)dialog.append(el('p','',text));
    dialog.append(body,error,foot);
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.append(dialog);
    return {dialog,body,head,foot,confirm,close,show(focus){dialog.showModal();focus?.focus();}};
  }
  function download(name,data,type='application/octet-stream'){
    const url=URL.createObjectURL(data instanceof Blob?data:new Blob([data],{type}));
    const a=el('a');a.download=name;a.href=url;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function file(accept,callback,multiple=false){
    const input=el('input');input.type='file';input.accept=accept;input.multiple=multiple;
    input.onchange=handle(()=>input.files.length&&callback(multiple?[...input.files]:input.files[0]));
    input.click();
  }
  function project(){return SF.appActions?.getWorkspaceRoot?.()||'';}
  SF.lab={wb,el,btn,field,options,label,row,note,reason,handle,modal,read,save,download,file,project};
})(window.SF);
