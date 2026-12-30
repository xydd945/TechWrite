/* Information cards for editable source and read-only comparison panes.
 * Pointer motion only reschedules a dwell timer. No document serialization,
 * syntax-tree walk, DOM measurements or LSP request happens in that path. */
(function(SF){
  'use strict';
  const owner='variable',windows=new WeakMap();
  const stats={moves:0,probes:0,cards:0,requests:0};
  const element=(doc,tag,style,text)=>{
    const node=doc.createElement(tag);
    if(style)node.className=style;
    if(text!=null)node.textContent=text;
    return node;
  };
  function surface(doc){
    if(doc===document)return SF.info;
    let info=windows.get(doc);
    if(info)return info;
    // A detached editor needs a popover in its own top layer and viewport.
    if(!doc.getElementById('hover-card')){
      const shell=doc.createElement('template');
      shell.innerHTML=SF.exportHoverInfo().shell;
      doc.body.append(shell.content);
    }
    const services=Object.assign(Object.create(SF),{layoutViewport:()=>({
      width:doc.documentElement.clientWidth,height:doc.documentElement.clientHeight
    }),dock:{isPanelVisible:()=>true}});
    info=SF.createHoverInfo({ownerDocument:doc,services,copy:(s,msg,done)=>{
      doc.defaultView.navigator.clipboard.writeText(s).then(done).catch(()=>SF.toast('复制失败'));
    }});
    windows.set(doc,info);
    return info;
  }
  function inspectSource(host,point,keyboard){
    const active=SF.documentIndex.active();
    if(!active?.index?.variables||active.ctx?.codeSource!==host||active.ctx.kind!=='code')return;
    const {index,ctx}=active,editor=host.editor;
    if(!editor||editor.textDocument!==index.doc)return;
    const offset=keyboard?host.selectionStart:editor.posAtCoords(point.x,point.y);
    if(offset==null||offset<0||offset>index.doc.length)return;
    const row=index.doc.lineAt(offset);
    const hit=SF.variableIndex.lookup(index,row.number-1,offset-row.from,true);
    if(!hit)return;
    const left=editor.coordsAtPos(row.from+hit.col),right=editor.coordsAtPos(row.from+hit.end);
    if(!left||!right)return;
    const rect={left:Math.min(left.left,right.left),right:Math.max(right.right,left.right),top:left.top,bottom:left.bottom};
    if(!keyboard&&(point.x<rect.left-1||point.x>rect.right+1||point.y<rect.top-2||point.y>rect.bottom+2))return;
    if(rect.top<260&&row.to-row.from<=240){
      const tail=editor.coordsAtPos(row.to);
      if(tail&&Math.abs(tail.top-rect.top)<2&&tail.right>rect.right&&tail.right-rect.right<=300)
        rect.right=tail.right;
    }
    const text=index.doc;
    return {index,hit,path:ctx.path,rect,
      valid:()=>SF.documentIndex.active()?.index===index&&editor.textDocument===text&&SF.appActions.activeDocument()===ctx.path,
      go:where=>{editor.focus();editor.reveal(where.offset,where.offset+where.length)},
      languageContext:!ctx.remote&&!ctx.tab?.temp&&SF.languageTools?.linked(index.lang)?
        {language:index.lang,path:ctx.path,root:SF.appActions.getWorkspaceRoot(),document:text}:null};
  }
  function rendering(doc,hit,details,extra){
    const body=element(doc,'div','vi-content');
    if(details){
      const code=element(doc,'pre','vi-code'),s=details.text;
      const start=details.displayCol;
      if(start>=0&&start+details.length<=s.length){
        code.append(doc.createTextNode(s.slice(0,start)),element(doc,'mark','',s.slice(start,start+details.length)),
          doc.createTextNode(s.slice(start+details.length)));
      }else code.textContent=s;
      body.append(code);
      if(details.docs)body.append(element(doc,'p','vi-doc',details.docs));
    }
    function enrich(extra){
      if(!extra)return;
      const note=element(doc,'div','vi-lsp');
      // Plain text also for Markdown LSP responses. Do not load image URLs,
      // execute links or insert service-controlled HTML into the WebView.
      note.append(element(doc,'small','',extra.title||'语言服务器'),
        element(doc,'pre','',extra.text.replace(/^\x60\x60\x60[^\n]*$/gm,'').trim()));
      body.append(note);
    }
    enrich(extra);
    return {body,enrich};
  }
  function bind(host,get){
    let timer=0,current=null,probe=null,info,unsub=null,seq=0;
    const disposable=new AbortController(),options={signal:disposable.signal,passive:true};
    function cancel(){
      clearTimeout(timer);timer=0;
      unsub?.();unsub=null;
      if(probe){probe.abort();probe=null}
      seq++;
    }
    function dismiss(force=false){
      cancel();
      if(info&&(force||!info.pinned()))info.hide(owner);
      if(force)current=null;
    }
    function leave(e){
      if(e.relatedTarget?.closest?.('#hover-card')){
        clearTimeout(timer);timer=0;return;
      }
      cancel();info?.hideSoon(undefined,owner);
    }
    async function inspect(point,keyboard=false){
      timer=0;
      const serial=++seq;
      const doc=host.ownerDocument;
      if(doc.hidden||!host.isConnected||!SF.tips.enabled(owner)||SF.actionMenu?.isOpen()||
         doc.querySelector('dialog[open]')||doc.body.matches('.sash-dragging,.dock-dragging,.window-resizing'))return;
      info=surface(doc);
      if(!info||info.pinned()||info.hovered())return;
      if(!keyboard&&!host.contains(doc.elementFromPoint(point.x,point.y)))return leave({});
      stats.probes++;
      const view=get(host,point,keyboard);
      if(!view)return info.hideSoon(undefined,owner);
      const {hit,index,path,rect,go,languageContext}=view;
      const key=path+'\n'+hit.line+':'+hit.col;
      const valid=()=>view.valid()&&host.isConnected&&host.ownerDocument===doc&&SF.tips.enabled(owner);
      if(current?.key===key&&current.index===index&&info.ownedBy(owner)&&valid()){
        // Re-entering the same word cancels any pending close.
        info.preview(owner,rect,()=>null,{key,source:host,valid});
        return;
      }
      const details=SF.variableIndex.describe(index,hit);
      if(!details&&!index.done){
        // Subscribe just for the unresolved first hit. A move or edit drops it.
        unsub=index.subscribe(()=>{
          unsub?.();unsub=null;
          if(serial===seq&&valid())check(point,keyboard);
        });
      }
      if(!details&&!languageContext)return info.hideSoon(undefined,owner);
      const controller=probe=new AbortController(),signal=controller.signal;
      const query=()=>{
        stats.requests++;
        return SF.languageTools.hover(languageContext,{line:hit.line,column:hit.col},signal).catch(()=>null);
      };
      const extra=!details&&languageContext?await query():null;
      if(serial!==seq||signal.aborted||!valid())return;
      if(!extra&&!details)return info.hideSoon(undefined,owner);
      const {body,enrich}=rendering(doc,hit,details,extra);
      const display=SF.basename(path);
      const where=details?display+' · '+(details.line+1)+' 行':display;
      const actions=details?[{id:'variable-go',label:'跳转到声明',title:where,icon:'open',primary:true,onClick:()=>go(details)}]:[];
      const shown=info.show({owner,anchor:rect,key,source:host,valid,preferred:rect.top>=260?'above':'side',
        kind:details?.kind||'语言服务',icon:'code',type:'variable',title:hit.name,
        meta:[details?.width,where].filter(Boolean).join(' · '),body,actions,
        copyText:details?.text||extra.text,copyLabel:details?'复制声明':'复制说明',
        onClose:()=>{controller.abort();if(current?.controller===controller)current=null;}
      });
      if(!shown)return;
      current={controller,key,index};stats.cards++;
      if(keyboard)doc.getElementById('hover-card-pin')?.focus({preventScroll:true});
      if(details&&languageContext){
        const answer=await query();
        if(answer&&!signal.aborted&&valid()&&body.isConnected&&info.ownedBy(owner)){
          enrich(answer);info.layout();
        }
      }
    }
    function check(point,keyboard){
      inspect(point,keyboard).catch(e=>{if(e?.name!=='AbortError')console.warn('Variable hover unavailable',e)});
    }
    function move(e){
      stats.moves++;
      const hdlShortcut=(e.ctrlKey||e.metaKey)&&/^(?:systemverilog|verilog)$/.test(SF.documentIndex.active()?.index?.lang);
      if(e.pointerType==='touch'||e.buttons||hdlShortcut||e.altKey||e.shiftKey){
        if(timer||probe||current)dismiss();return;
      }
      if(info?.pinned())return;
      clearTimeout(timer);
      if(unsub||probe&&!current)cancel();
      const point={x:e.clientX,y:e.clientY};
      timer=setTimeout(()=>check(point),SF.info?.dwell?.()??160);
    }
    host.addEventListener('pointermove',move,options);
    host.addEventListener('pointerleave',leave,options);
    for(const type of ['dw:bound','dw:edit','input','compositionstart'])host.addEventListener(type,()=>dismiss(true),options);
    for(const type of ['pointerdown','scroll','contextmenu','wheel'])host.addEventListener(type,()=>dismiss(),options);
    host.addEventListener('keydown',e=>{
      if(e.defaultPrevented||e.isComposing)return;
      if(e.altKey&&!e.ctrlKey&&!e.shiftKey&&!e.metaKey&&e.key.toLowerCase()==='i'){
        if(SF.tips.enabled(owner)){e.preventDefault();cancel();check(null,true)}
      }else if(!info?.pinned())dismiss();
    },{signal:disposable.signal});
    return ()=>{dismiss(true);disposable.abort()};
  }
  function comparison(host,index,path,go){
    if(!index.lang||index.lang==='markdown')return;
    return bind(host,(node,point)=>{
      if(!point||!index.variables)return;
      const doc=node.ownerDocument;
      const caret=doc.caretPositionFromPoint?.(point.x,point.y);
      const range=doc.createRange();
      if(caret)range.setStart(caret.offsetNode,caret.offset);
      else{
        const p=doc.caretRangeFromPoint?.(point.x,point.y);if(!p)return;
        range.setStart(p.startContainer,p.startOffset);
      }
      const start=range.startContainer;
      const code=(start.nodeType===3?start.parentElement:start).closest('.pair-line code');
      if(!code||!node.contains(code))return;
      const row=Number(code.parentElement.firstElementChild.textContent)-1;
      if(!Number.isInteger(row)||row<0)return;
      range.collapse(true);range.setStart(code,0);
      const hit=SF.variableIndex.lookup(index,row,range.toString().length,true);
      if(!hit)return;
      return {hit,index,path,rect:{left:point.x-4,top:point.y-9,right:point.x+4,bottom:point.y+9},
        go,valid:()=>code.isConnected&&Number(code.parentElement.firstElementChild.textContent)===row+1};
    });
  }
  SF.variableHover={comparison,stats:()=>({...stats})};
  document.addEventListener('DOMContentLoaded',()=>{
    const host=document.getElementById('code-source');
    if(host)bind(host,inspectSource);
  });
})(window.SF);
