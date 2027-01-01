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
  let noteId=0;
  function label(input,tip){
    const choice=input.type==='checkbox'||input.type==='radio';
    const wrap=el('label',choice?'lab-field lab-choice':'lab-field');
    const caption=el('span','',input.getAttribute('aria-label'));
    if(choice)wrap.append(input,caption);
    else wrap.append(caption,input);
    if(tip){
      const hint=el('small','',tip);
      hint.id='lab-hint-'+(++noteId);
      input.setAttribute('aria-describedby',[input.getAttribute('aria-describedby'),hint.id].filter(Boolean).join(' '));
      wrap.append(hint);
    }
    return wrap;
  }
  function row(...items){const r=el('div','lab-row');r.append(...items.filter(Boolean));return r;}
  function note(text,error=false){const n=el('div','wb-note',text);if(error)n.dataset.error='true';return n;}
  const reason=e=>String(e?.message||e);
  function handle(fn,onError=e=>SF.toast(reason(e))){
    return (...args)=>{try{return Promise.resolve(fn(...args)).catch(onError);}catch(e){return onError(e);}};
  }
  function modal(title,{text='',apply='应用',wide=false,submit,reset,owner}={}){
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
    (owner||SF.surfaces?.here()||document).body.append(dialog);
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
  // Fixed-height lists keep only a viewport of elements alive. The scroll
  // range is scaled when the backing record count exceeds DOM pixel limits.
  function virtual(container,render,height=32){
    const layer=el('div','lab-spacer'),strip=el('div','lab-strip');
    container.classList.add('lab-scroll','lab-virtual');layer.append(strip);container.replaceChildren(layer);
    let count=0,from=-1,to=-1,scale=1,frame=0,active=-1;
    function paint(force=false){
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      const h=container.clientHeight,top=container.scrollTop;
      const full=Math.max(0,count*height-h),max=Math.max(1,Math.min(12000000,count*height)-h);
      scale=Math.max(1,full/max);
      const actual=top*scale;
      const start=Math.max(0,Math.floor(actual/height)-5),end=Math.min(count,Math.ceil((actual+h)/height)+5);
      strip.style.transform='translateY('+(start*height+(top-actual))+'px)';
      if(!force&&start===from&&end===to)return;
      from=start;to=end;
      const children=[];
      for(let n=start;n<end;n++){
        const item=render(n);
        if(!item)continue;
        item.dataset.row=String(n);item.style.height=height+'px';item.classList.toggle('is-active',active===n);
        children.push(item);
      }
      strip.replaceChildren(...children);
    }
    const resize=()=>{if(!frame)frame=requestAnimationFrame(()=>paint());};
    container.addEventListener('scroll',resize,{passive:true});
    const observer=window.ResizeObserver&&new ResizeObserver(resize);
    observer?.observe(container);
    return {set(n,reset=false){
      count=Math.max(0,Math.trunc(n));layer.style.height=Math.min(count*height,12000000)+'px';
      if(reset){container.scrollTop=0;active=-1;}
      paint(true);
    },select(i,reveal=true){
      active=i;
      if(reveal&&(i*height<container.scrollTop*scale||i*height+height>container.scrollTop*scale+container.clientHeight)){
        container.scrollTop=Math.max(0,(i*height-container.clientHeight*.35)/scale);paint();
      }
      for(const child of strip.children)child.classList.toggle('is-active',+child.dataset.row===active);
    },refresh(){paint(true);},dispose(){
      observer?.disconnect();container.removeEventListener('scroll',resize);
      if(frame)cancelAnimationFrame(frame);
    }};
  }
  let signalSeq=0;
  // Use a bounded suggestion list even for a hierarchy with millions of nets.
  // The text value always accepts any full name in the catalog.
  function signalField(caption,value,available,{optional=false,bit=false}={}){
    const input=field(caption,value||'',null,{autocomplete:'off',spellcheck:false,placeholder:optional?'留空不使用':'输入层级或信号名'});
    const data=el('datalist'),control=label(input);
    data.id='lab-sig-'+(++signalSeq);input.setAttribute('list',data.id);control.append(data);
    let delay=0,serial=0;
    function search(){
      clearTimeout(delay);
      const token=++serial;
      const list=typeof available==='function'?available():available;
      const term=input.value.trim().toLowerCase();
      let i=0;const seen=[];
      function extend(){
        if(token!==serial||!input.isConnected)return;
        const start=performance.now();
        while(i<list.length&&seen.length<96){
          const item=list[i++];
          if((!bit||item.bits===1)&&(!term||item.name.toLowerCase().includes(term)))seen.push(new Option(item.bits+' bit',item.name));
          if(!(i%256)&&performance.now()-start>3)break;
        }
        if(i===list.length||seen.length===96)data.replaceChildren(...seen);
        else delay=setTimeout(extend,1);
      }
      extend();
    }
    input.onfocus=search;input.oninput=search;
    return {input,control};
  }
  SF.lab={signalField,virtual,wb,el,btn,field,options,label,row,note,reason,handle,modal,read,save,download,file,project};
})(window.SF);
