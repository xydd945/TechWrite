/* Navigate using the actual DOM selection. WebView2 targets the editable
 * article for keydown even when the caret is inside a highlighted token. */
(function(SF){
  'use strict';
  function create(doc,isEditing){
    const viewport=doc.closest('#workspace');
    const windowDoc=()=>doc.ownerDocument;
    let active,hover,frame=0;
    const control=windowDoc().createElement('button');
    control.type='button';control.className='md-code-exit';control.hidden=true;
    control.textContent='续写正文 ↵';
    control.title='下方续写正文 · Ctrl+Enter　上方插入 · Ctrl+Shift+Enter';
    control.setAttribute('aria-label','在代码块下方续写正文');
    control.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
    function block(node){
      const parent=node?.nodeType===3?node.parentElement:node;
      const pre=parent?.closest?.('pre');
      if(!pre||!doc.contains(pre)||pre.closest('[contenteditable=false]'))return null;
      return pre;
    }
    function selection(){
      const sel=windowDoc().getSelection();
      if(!sel?.rangeCount)return null;
      const r=sel.getRangeAt(0),pre=block(r.startContainer);
      if(!pre||pre!==block(r.endContainer))return null;
      return {pre,r};
    }
    function hide(){
      control.hidden=true;active=null;
    }
    function move(){
      frame=0;
      if(!isEditing()||!doc.getClientRects().length)return hide();
      const pre=hover&&doc.contains(hover)?hover:windowDoc().activeElement===doc?selection()?.pre:null;
      if(!pre||!pre.getClientRects().length)return hide();
      const p=pre.getBoundingClientRect(),v=viewport.getBoundingClientRect();
      if(p.bottom<v.top+18||p.top>v.bottom-18||p.width<110)return hide();
      active=pre;
      if(control.ownerDocument!==windowDoc()||!control.isConnected)windowDoc().body.append(control);
      control.hidden=false;
      const right=Math.min(p.right,v.right)-7;
      control.style.left=Math.round(right-control.offsetWidth)+'px';
      control.style.top=Math.round(Math.min(p.bottom-control.offsetHeight-3,Math.max(v.top+3,p.top-control.offsetHeight/2)))+'px';
    }
    function schedule(){
      if(!frame)frame=requestAnimationFrame(move);
    }
    function exit(pre,before=false,enter=false){
      if(!pre||!doc.contains(pre)||!isEditing())return;
      const d=windowDoc();
      const candidate=before?pre.previousElementSibling:pre.nextElementSibling;
      // Navigation into existing body text never alters that paragraph.
      // An explicit insert creates room before any following content.
      const editable=candidate?.matches('p:not([contenteditable=false])')&&
        !candidate.querySelector('img,figure,video,[contenteditable=false]');
      let target=editable&&(!enter||!candidate.textContent)?candidate:null;
      if(!target){
        target=d.createElement('p');target.dataset.dwLanding='';target.append(d.createElement('br'));
        if(before)pre.before(target);else pre.after(target);
      }
      hover=null;hide();
      doc.focus({preventScroll:true});
      const caret=d.createRange();
      caret.selectNodeContents(target);
      caret.collapse(!before||!target.textContent);
      const sel=d.getSelection();
      sel.removeAllRanges();sel.addRange(caret);
      target.scrollIntoView?.({block:'nearest',inline:'nearest'});
      // An empty landing paragraph is only a caret host. The first actual
      // edit goes through the existing native input → undo/autosave pipeline.
    }
    // Visit only the text adjacent to the caret. Cloning a range to the
    // start/end of a highlighted file is expensive, especially after paste
    // when a WebView may represent a newline as a BR instead of a character.
    function* nearby(pre,r,before){
      const walk=windowDoc().createTreeWalker(pre,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
      const step=()=>before?walk.previousNode():walk.nextNode();
      let at=r.startContainer;
      const offset=r.startOffset;
      if(at.nodeType===3){
        const part=before?at.data.slice(0,offset):at.data.slice(offset);
        if(part)yield part;
        walk.currentNode=at;
        at=step();
      }else if(offset){
        // Start at the boundary immediately following the previous sibling.
        at=at.childNodes[offset-1];
        while(at.lastChild)at=at.lastChild;
        walk.currentNode=at;
        if(!before)at=step();
      }else{
        walk.currentNode=at;
        at=step();
      }
      for(;at;at=step()){
        if(at.nodeType===3&&at.length)yield at.data;
        else if(at.nodeName==='BR')yield '\n';
      }
    }
    function atBoundary(pre,r,key,before){
      let trailingBreak=false;
      for(const part of nearby(pre,r,before)){
        if(key==='ArrowLeft')return false;
        if(key==='ArrowUp'){if(part.includes('\n'))return false;continue}
        // Marked terminates a code block with one structural newline.
        // A BR placeholder in a new, empty block serves the same purpose.
        if(trailingBreak)return false;
        const nl=part.indexOf('\n');
        if(key==='ArrowRight'&&part!=='\n')return false;
        if(nl!==-1){
          if(nl<part.length-1)return false;
          trailingBreak=true;
        }
      }
      return true;
    }
    function indentation(pre,r){
      const line=[];
      for(const part of nearby(pre,r,true)){
        const nl=part.lastIndexOf('\n');
        line.push(part.slice(nl+1));
        if(nl!==-1)break;
      }
      return line.reverse().join('').match(/^[ \t\u00a0]*/)[0].replace(/\u00a0/g,' ');
    }
    function insert(text){
      // Keep paste and indentation in the browser's native undo history.
      // Any BR nodes are normalized on the detached serialization copy.
      return windowDoc().execCommand('insertText',false,text.replace(/\r\n?/g,'\n'));
    }
    function key(event){
      if(event.defaultPrevented||event.isComposing||event.keyCode===229||
         !isEditing()||event.altKey)return false;
      const {key,shiftKey}=event,mod=event.ctrlKey||event.metaKey;
      if(!['Escape','Enter','ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Tab'].includes(key))return false;
      const hit=selection();if(!hit)return false;
      const {r,pre}=hit;
      let before=false,newParagraph=false;
      if(key==='Enter'&&mod){before=shiftKey;newParagraph=true}
      else if(key==='Escape'&&!mod&&!shiftKey){/* move to the next paragraph */}
      else if(key.startsWith('Arrow')&&!mod&&!shiftKey&&r.collapsed){
        before=key==='ArrowLeft'||key==='ArrowUp';
        if(!atBoundary(pre,r,key,before))return false;
      }else if(key==='Enter'&&!mod){
        event.preventDefault();
        const indent=shiftKey?'':indentation(pre,r);
        insert('\n'+indent);
        return true;
      }else if(key==='Tab'&&!mod&&r.collapsed){
        if(shiftKey){event.preventDefault();exit(pre,true);return true}
        event.preventDefault();
        const lang=pre.dataset.dwFence||pre.querySelector(':scope > code')?.className||'';
        const make=/(?:^|\blanguage-)(?:makefile|make|mk)\b/i.test(lang);
        const style=make?null:SF.codeStyle?.resolve?.({path:'snippet',text:pre.textContent.slice(0,8192)});
        windowDoc().execCommand('insertText',false,make?'\t':style?.unit||'    ');
        return true;
      }else return false;
      event.preventDefault();exit(pre,before,newParagraph);return true;
    }
    control.addEventListener('mousedown',event=>event.preventDefault());
    control.addEventListener('click',event=>{event.preventDefault();exit(active,event.shiftKey,true)});
    // A fenced block may be the final child of nested heading sections.
    // A plain click in the page below it should be as useful as the key.
    viewport?.addEventListener('pointerdown',event=>{
      if(event.button!==0||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||
         !isEditing()||!event.target.matches?.('#doc,#wysiwyg-pane,#wysiwyg-pane > .doc-wrap,#doc .sf-collapse-body,#doc .sf-collapse'))return;
      let tail=doc;
      while(tail.lastElementChild&&
        (tail===doc||tail.matches('.sf-collapse,.sf-collapse-body,.dw-page-block')))tail=tail.lastElementChild;
      if(tail.tagName!=='PRE'||!block(tail)||!tail.getClientRects().length)return;
      const rect=tail.getBoundingClientRect();
      if(event.clientY<=rect.bottom||event.clientX<rect.left||event.clientX>rect.right)return;
      event.preventDefault();exit(tail,false,true);
    });
    doc.addEventListener('pointerover',event=>{
      const next=block(event.target);
      if(next!==hover){hover=next;schedule()}
    });
    doc.addEventListener('pointerout',event=>{
      if(event.relatedTarget===control||!hover||event.relatedTarget?.nodeType&&hover.contains(event.relatedTarget))return;
      hover=null;schedule();
    });
    control.addEventListener('pointerleave',()=>{hover=null;schedule()});
    doc.addEventListener('beforeinput',()=>{
      const hit=selection();if(!hit||hit.pre.hasAttribute('data-dw-fence'))return;
      const code=hit.pre.querySelector(':scope > code');
      if(code)hit.pre.dataset.dwFence=code.className.match(/\blanguage-([\w+#.-]+)/)?.[1]||'';
    },true);
    doc.addEventListener('input',()=>{
      const sel=windowDoc().getSelection();
      const node=sel?.anchorNode;
      const p=(node?.nodeType===3?node.parentElement:node)?.closest?.('p[data-dw-landing]');
      if(p&&doc.contains(p))p.removeAttribute('data-dw-landing');
    },true);
    doc.addEventListener('focusout',schedule);
    doc.addEventListener('keyup',schedule);
    (SF.surfaces?.uiDocument||document).addEventListener('selectionchange',()=>{
      if(active||windowDoc().activeElement===doc&&selection())schedule();
    });
    viewport?.addEventListener('scroll',()=>{if(active)schedule()},{passive:true});
    if(window.ResizeObserver&&viewport){
      const observer=new ResizeObserver(()=>{if(active)schedule()});
      observer.observe(viewport);observer.observe(doc);
    }
    return {key,exit,paste(event){
      if(!isEditing()||event.defaultPrevented||!selection())return false;
      const text=event.clipboardData?.getData('text/plain');
      if(!text)return false;
      event.preventDefault();insert(text);return true;
    },reset(){hover=null;hide()}};
  }
  SF.codeBlockInput={create};
})(window.SF=window.SF||{});
