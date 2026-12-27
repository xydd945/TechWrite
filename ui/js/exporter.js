/* Standalone HTML export with built-in interactive annotations. */
window.SF = window.SF || {};
window.SF.exporter = (function () {
  'use strict';

  var SF = window.SF;

  var EXPORT_CSS = [
    '#progress{position:fixed;top:0;left:0;height:2px;width:0;background:var(--accent);z-index:100;transition:width .08s linear}',
    '@media print{#progress{display:none!important}}',
    'body{margin:0;background:var(--paper)}',
    '.hidden{display:none!important}',
    '#sidebar{position:fixed;top:0;left:0;bottom:0;width:var(--sbw);z-index:10;display:flex;',
    '  flex-direction:column;background:var(--sidebar);border-right:1px solid var(--line);',
    '  transition:transform .22s ease}',
    '.side-head{flex:0 0 auto;padding:18px 18px 13px;border-bottom:1px solid var(--line);',
    '  font-size:13px;font-weight:700;letter-spacing:.14em;color:var(--ink)}',
    '.side-head small{display:block;margin-top:6px;font-size:10.5px;font-weight:400;',
    '  letter-spacing:.03em;color:var(--ink-faint)}',
    '.side-tabs{display:flex;flex:0 0 auto;border-bottom:1px solid var(--line)}',
    '.side-tab{flex:1;border:0;background:none;cursor:pointer;font:600 12px/1 var(--font-serif);',
    '  color:var(--ink-faint);padding:11px 8px 9px;border-bottom:2px solid transparent}',
    '.side-tab:hover{color:var(--ink)}',
    '.side-tab.active{color:var(--accent);border-bottom-color:var(--accent)}',
    '#toc-panel,#notes-panel{flex:1;min-height:0;overflow-y:auto}',
    '#toc-panel::-webkit-scrollbar,#notes-panel::-webkit-scrollbar{width:10px}',
    '#toc-panel::-webkit-scrollbar-thumb,#notes-panel::-webkit-scrollbar-thumb{background:var(--line);',
    '  border-radius:6px;border:2px solid var(--sidebar)}',
    '#sidebar #toc{padding:8px 0 60px}',
    'main{margin-left:var(--sbw);min-height:100vh;transition:margin-left .22s ease}',
    '.doc-wrap{max-width:920px;margin:0 auto;padding:58px 56px 100px}',
    'body.sb-hidden #sidebar{transform:translateX(-100%)}',
    'body.sb-hidden main{margin-left:0}',
    '#sb-toggle{position:fixed;top:14px;left:calc(var(--sbw) - 44px);z-index:20;width:30px;height:30px;',
    '  padding:0;border:1px solid var(--line);border-radius:3px;background:var(--paper);',
    '  color:var(--ink-soft);cursor:pointer;transition:left .22s ease}',
    '#sb-toggle::before{content:"";position:absolute;left:10px;top:9px;width:7px;height:7px;',
    '  border-left:1.5px solid currentColor;border-bottom:1.5px solid currentColor;',
    '  transform:rotate(45deg)}',
    'body.sb-hidden #sb-toggle{left:14px}',
    'body.sb-hidden #sb-toggle::before{transform:rotate(-135deg)}',
    '.theme-switch{position:fixed;right:20px;bottom:20px;z-index:30;display:flex;align-items:center;gap:6px;',
    '  background:var(--paper);border:1px solid var(--line);border-radius:4px;padding:7px 9px;',
    '  box-shadow:0 4px 18px var(--shadow);font:11.5px/1 var(--font-serif);color:var(--ink-soft)}',
    '.theme-switch select{border:1px solid var(--line);background:var(--paper);color:var(--ink-soft);',
    '  font:600 11.5px/1 var(--font-serif);border-radius:2px;padding:5px 4px}',
    '.notes-tip{padding:10px 12px;color:var(--ink-faint);font-size:11.5px;line-height:1.65;',
    '  border-bottom:1px solid var(--line-soft)}',
    '#ann-list{list-style:none;margin:0;padding:6px 6px 50px}',
    '.ann-item{position:relative;padding:8px 26px 8px 10px;border-radius:3px;cursor:pointer;',
    '  border-left:2px solid transparent}',
    '.ann-item:hover{background:var(--paper-2)}',
    '.ann-item.is-hl{border-left-color:var(--hl-line)}',
    '.ann-item.is-note{border-left-color:var(--note-line)}',
    '.ann-item .q{font-size:12.5px;line-height:1.65;color:var(--ink);display:-webkit-box;',
    '  -webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.ann-item .n{margin-top:3px;font-size:11.5px;color:var(--note-line);line-height:1.6;',
    '  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.ann-del{position:absolute;right:4px;top:5px;border:0;background:none;color:var(--ink-faint);',
    '  cursor:pointer;font-size:14px;line-height:1;padding:3px 5px;opacity:0;border-radius:2px}',
    '.ann-item:hover .ann-del{opacity:1}',
    '.ann-del:hover{color:var(--accent);background:var(--accent-bg)}',
    '#ann-empty{padding:24px 14px;color:var(--ink-faint);font-size:12px;text-align:center;line-height:1.8}',
    '#ann-toolbar{position:fixed;z-index:42;display:flex;gap:3px;background:var(--ink);',
    '  border-radius:4px;padding:4px;box-shadow:0 6px 22px var(--shadow)}',
    '#ann-toolbar button{border:0;background:none;color:var(--paper);font:600 12.5px/1 var(--font-serif);',
    '  padding:7px 11px;border-radius:2px;cursor:pointer}',
    '#ann-toolbar button:hover{background:var(--accent);color:#fff}',
    '#ann-editor{position:fixed;right:20px;bottom:72px;z-index:45;width:330px;max-width:calc(100vw - 24px);',
    '  background:var(--paper);border:1px solid var(--line);border-radius:5px;',
    '  box-shadow:0 14px 44px var(--shadow);padding:12px;font-family:var(--font-serif)}',
    '#ann-editor.hidden,#ann-toolbar.hidden{display:none}',
    '#ann-editor .title{font-size:13px;font-weight:700;color:var(--accent);margin-bottom:6px}',
    '#ann-editor .quote{font-size:12px;color:var(--ink-soft);line-height:1.65;background:var(--paper-2);',
    '  border-left:2px solid var(--hl-line);padding:6px 8px;margin-bottom:8px;max-height:88px;overflow:auto}',
    '#ann-editor textarea{width:100%;height:96px;resize:vertical;border:1px solid var(--line);',
    '  background:var(--paper);padding:8px;font:13px/1.7 var(--font-serif);color:var(--ink);',
    '  border-radius:3px;box-sizing:border-box}',
    '#ann-editor .btns{display:flex;gap:8px;margin-top:9px;justify-content:flex-end}',
    '#ann-editor .btns button{font:600 12.5px/1 var(--font-serif);padding:7px 12px;border-radius:3px;',
    '  cursor:pointer;border:1px solid var(--line);background:var(--paper);color:var(--ink-soft)}',
    '#ann-save{background:var(--accent);border-color:var(--accent);color:#fff}',
    '#ann-save:hover{filter:brightness(1.08)}',
    '#ann-del{color:var(--accent)}',
    '#ann-del:hover,#ann-cancel:hover{background:var(--accent-bg)}',
    '#ann-toast{position:fixed;left:50%;bottom:132px;transform:translateX(-50%);z-index:50;',
    '  background:var(--ink);color:var(--paper);font:12.5px/1.4 var(--font-serif);padding:9px 14px;',
    '  border-radius:3px;opacity:0;pointer-events:none;transition:opacity .18s;max-width:calc(100vw - 40px)}',
    '#ann-toast.show{opacity:.96}',
    '@media(max-width:1000px){#sidebar{transform:translateX(-100%);box-shadow:0 0 30px rgba(0,0,0,.25)}',
    '  body.sb-open #sidebar{transform:none}',
    '  main,body.sb-hidden main{margin-left:0}',
    '  .doc-wrap{padding:44px 22px 80px}',
    '  #sb-toggle{left:14px}',
    '  body.sb-open #sb-toggle{left:calc(100vw - 44px)}}',
    '.term-mark{font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
    '  font-weight:700;font-style:italic;color:var(--accent,#6f1d1b);cursor:help}',
    '[data-term-font="serif"] .term-mark{font-family:var(--font-serif,serif)}',
    '[data-term-font="sans"] .term-mark{font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
    '[data-term-font="mono"] .term-mark{font-family:var(--font-mono,monospace)}',
    '[data-term-font="kai"] .term-mark{font-family:"KaiTi","STKaiti","楷体",var(--font-serif,serif)}',
    '[data-term-weight="normal"] .term-mark{font-weight:400}',
    '[data-term-weight="medium"] .term-mark{font-weight:600}',
    '[data-term-weight="bold"] .term-mark{font-weight:700}',
    '[data-term-style="normal"] .term-mark{font-style:normal}',
    '[data-term-style="italic"] .term-mark{font-style:italic}',
    '[data-term-size="sm"] .term-mark{font-size:.94em}',
    '[data-term-size="lg"] .term-mark{font-size:1.08em}',
    '[data-term-color="red"] .term-mark{color:var(--term-red,#8a3b26)}',
    '[data-term-color="blue"] .term-mark{color:var(--term-blue,#2f5d8a)}',
    '[data-term-color="green"] .term-mark{color:var(--term-green,#2f6b4f)}',
    '[data-term-color="purple"] .term-mark{color:var(--term-purple,#6b3e8a)}',
    '[data-term-color="ochre"] .term-mark{color:var(--term-ochre,#8a6a1f)}',
    '[data-term-color="slate"] .term-mark{color:var(--term-slate,#4f5f6e)}',
    '[data-term-color="ink"] .term-mark{color:var(--ink,#1d1c19)}',
    'html .term-mark.term-mark-alt{font-weight:400;font-style:normal;',
    '  color:var(--ink-faint,#7a756c)}',
    '.term-off-marker,.term-off-marker-block{display:none}',
    '[data-term-display="both"] .term-mark[data-term-alt]::after{content:attr(data-term-alt);',
    '  font-family:var(--font-serif,serif);font-style:normal;font-weight:400;font-size:.82em;',
    '  color:var(--ink-faint,#7a756c);letter-spacing:0;margin-left:.08em}',
    '.glossary{margin-top:64px;padding-top:10px;border-top:1px solid var(--line)}',
    '.glossary h2{border-bottom:0;margin:1.4em 0 .5em}',
    '.glossary .glossary-meta{margin:0 0 14px;font-size:12px;color:var(--ink-faint)}',
    '.glossary table{width:100%;border-collapse:collapse;font-size:13.5px}',
    '.glossary th,.glossary td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}',
    '.glossary th{background:var(--paper-2);font-weight:700}',
    '.glossary td.g-term{font-weight:700;color:var(--accent);white-space:nowrap}',
    '.sf-anchor{display:inline-block;width:0;height:1em;vertical-align:baseline;',
    '  scroll-margin-top:70px;position:relative}',
    'article a[href^="#"]{cursor:pointer}',
    'article figure.sf-fig{margin:1.5em 0;text-align:center}',
    'article figure.sf-fig figcaption{margin-top:.45em;font-size:13px;color:var(--ink-soft);line-height:1.7}',
    'article figure.sf-fig[data-fig-kind="table"] figcaption{font-size:12.5px}',
    '.link-flash{animation:linkFlash 1.2s ease;border-radius:2px}',
    '@keyframes linkFlash{0%,100%{background-color:transparent}25%,70%{background-color:var(--accent-bg)}}',
    '#link-tip{position:fixed;left:0;top:0;z-index:60;max-width:360px;padding:8px 10px;',
    '  background:var(--paper);border:1px solid var(--line);border-radius:4px;',
    '  box-shadow:0 10px 28px var(--shadow);font:12px/1.65 var(--font-serif);color:var(--ink);',
    '  white-space:pre-line;pointer-events:none;opacity:0;transform:translateY(3px);',
    '  transition:opacity .08s ease,transform .08s ease}',
    '#link-tip.show{opacity:1;transform:none}',
    '#note-tip{position:fixed;left:0;top:0;z-index:61;max-width:320px;padding:8px 10px;',
    '  background:var(--paper);border:1px solid var(--line);border-left:3px solid var(--note-line);',
    '  border-radius:4px;box-shadow:0 10px 28px var(--shadow);font:12px/1.65 var(--font-serif);',
    '  color:var(--ink);white-space:pre-line;pointer-events:none;opacity:0;transform:translateY(3px);',
    '  transition:opacity .08s ease,transform .08s ease}',
    '#note-tip.show{opacity:1;transform:none}',
    '.sf-math[data-display="1"]{display:block;text-align:center;margin:.9em 0}',
    '.sf-math math{font-size:1.06em}',
    'article figure.sf-wavedrom{margin:.85em 0;overflow-x:auto;text-align:center}',
    'figure.sf-wavedrom .sf-wavedrom-canvas{display:inline-block;background:#fff;padding:4px 6px;border-radius:7px}',
    'figure.sf-wavedrom svg{max-width:100%;height:auto}',
    'figure.sf-wavedrom-invalid .sf-wavedrom-error{color:#b42318;font-size:12.5px;margin-bottom:6px}',
    '.sf-wavedrom-source{margin:0;padding:8px 10px;border:1px solid var(--line);border-radius:4px;',
    '  font-size:12px;line-height:1.6;white-space:pre;overflow:auto}',
    '@media print{#sidebar,#sb-toggle,.theme-switch,#ann-toolbar,#ann-editor,#link-tip,#note-tip{display:none!important}',
    '  main{margin:0!important}.doc-wrap{max-width:none;padding:0}}'
  ].join('\n');

  var EXPORT_SCRIPT = String.raw`
(function(){
  var root=document.documentElement;
  var article=document.querySelector('article');
  var nav=document.getElementById('toc');
  var bar=document.getElementById('progress');
  var toolbar=document.getElementById('ann-toolbar');
  var editor=document.getElementById('ann-editor');
  var quoteEl=editor.querySelector('.quote');
  var textEl=editor.querySelector('textarea');
  var delBtn=document.getElementById('ann-del');
  var listEl=document.getElementById('ann-list');
  var emptyEl=document.getElementById('ann-empty');
  var countEl=document.getElementById('ann-count');
  var tocPanel=document.getElementById('toc-panel');
  var notesPanel=document.getElementById('notes-panel');
  var BLOCK='p,li,td,th,h1,h2,h3,h4,h5,h6,figcaption,div.note,blockquote';
  var KEY='sf-desk-export-annots-v1:'+(document.title||'doc');
  var SEEDED=KEY+':seeded';
  var list=[],pending=null,editing=null;

  function read(){
    try{var raw=localStorage.getItem(KEY);var parsed=raw?JSON.parse(raw):[];return Array.isArray(parsed)?parsed:[];}
    catch(e){return [];}
  }
  function write(){try{localStorage.setItem(KEY,JSON.stringify(list));}catch(e){}}
  function shorten(s,n){s=String(s||'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n)+'…':s;}
  function blockOf(node){
    var el=node&&node.nodeType===3?node.parentNode:node;
    if(!el||el.nodeType!==1) el=el?el.parentNode:null;
    var block=el&&el.closest?el.closest(BLOCK):null;
    return block&&article.contains(block)?block:null;
  }
  function pathOf(el){
    var path=[];
    while(el&&el!==article){
      var parent=el.parentNode;
      if(!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children,el));
      el=parent;
    }
    return el===article?path:null;
  }
  function elAt(path){
    if(!path) return null;
    var el=article;
    for(var i=0;i<path.length;i++) el=el&&el.children[path[i]];
    return el||null;
  }
  function offsetIn(block,node,offset){
    var range=document.createRange();
    range.selectNodeContents(block);
    try{range.setEnd(node,offset);}catch(e){return 0;}
    return range.toString().length;
  }
  function applyMark(block,start,end,cls,id){
    var walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT,null,false);
    var pos=0,targets=[],node;
    while((node=walker.nextNode())){
      var len=node.nodeValue.length;
      var s=Math.max(start-pos,0);
      var e=Math.min(end-pos,len);
      if(e>s) targets.push([node,s,e]);
      pos+=len;
      if(pos>=end) break;
    }
    targets.forEach(function(target){
      var textNode=target[0],ts=target[1],te=target[2];
      if(te<textNode.nodeValue.length) textNode.splitText(te);
      if(ts>0) textNode=textNode.splitText(ts);
      var mark=document.createElement('mark');
      mark.className='annot '+cls;
      mark.setAttribute('data-annot-id',id);
      textNode.parentNode.insertBefore(mark,textNode);
      mark.appendChild(textNode);
    });
  }
  function refreshNoteIcons(){
    var marks=article.querySelectorAll('mark.annot-note[data-annot-id]');
    if(!marks.length) return;
    var last=Object.create(null);
    for(var i=0;i<marks.length;i++) last[marks[i].getAttribute('data-annot-id')]=marks[i];
    for(var j=0;j<marks.length;j++){
      if(last[marks[j].getAttribute('data-annot-id')]===marks[j]) marks[j].setAttribute('data-annot-icon','1');
      else marks[j].removeAttribute('data-annot-icon');
    }
  }
  function findBlockByQuote(quote){
    if(!quote) return null;
    var blocks=article.querySelectorAll(BLOCK);
    for(var i=0;i<blocks.length;i++){
      if(blocks[i].textContent.indexOf(quote)>=0) return blocks[i];
    }
    return null;
  }
  function applyAnn(a){
    var block=elAt(a.path);
    if(!block) block=findBlockByQuote(a.quote);
    if(!block) return false;
    var path=pathOf(block);
    if(!path) return false;
    var text=block.textContent;
    var s=a.start,e=a.end;
    if(text.slice(s,e)!==a.quote){
      var idx=text.indexOf(a.quote);
      if(idx<0){
        var alt=findBlockByQuote(a.quote);
        if(!alt||alt===block) return false;
        block=alt;path=pathOf(block);text=block.textContent;idx=text.indexOf(a.quote);
        if(!path||idx<0) return false;
      }
      s=idx;e=idx+a.quote.length;a.start=s;a.end=e;
    }
    if(JSON.stringify(path)!==JSON.stringify(a.path)) a.path=path;
    applyMark(block,s,e,a.type==='note'?'annot-note':'annot-hl',a.id);
    refreshNoteIcons();
    return true;
  }
  function marksOf(id){return article.querySelectorAll('mark.annot[data-annot-id="'+id+'"]');}
  function unwrapMark(mark){
    var parent=mark.parentNode;
    if(!parent) return;
    while(mark.firstChild) parent.insertBefore(mark.firstChild,mark);
    parent.removeChild(mark);
    parent.normalize();
  }
  function compare(a,b){
    var pa=a.path||[],pb=b.path||[];
    for(var i=0;i<Math.min(pa.length,pb.length);i++){if(pa[i]!==pb[i]) return pa[i]-pb[i];}
    if(pa.length!==pb.length) return pa.length-pb.length;
    return (a.start||0)-(b.start||0);
  }
  function render(){
    if(countEl) countEl.textContent=String(list.length);
    if(!listEl) return;
    listEl.innerHTML='';
    if(emptyEl) emptyEl.style.display=list.length?'none':'block';
    list.slice().sort(compare).forEach(function(a){
      var li=document.createElement('li');
      li.className='ann-item '+(a.type==='note'?'is-note':'is-hl');
      var q=document.createElement('div');
      q.className='q';
      q.textContent='“'+shorten(a.quote,70)+'”';
      li.appendChild(q);
      if(a.note){
        var n=document.createElement('div');
        n.className='n';
        n.textContent=a.note;
        li.appendChild(n);
      }
      var del=document.createElement('button');
      del.type='button';del.className='ann-del';del.textContent='×';del.title='删除该标注';
      del.addEventListener('click',function(event){event.stopPropagation();removeAnn(a.id);});
      li.appendChild(del);
      li.addEventListener('click',function(){jump(a.id);});
      listEl.appendChild(li);
    });
  }
  function add(type,note){
    if(!pending) return;
    var ann={id:'a'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),
      path:pending.path,start:pending.start,end:pending.end,quote:pending.quote,
      type:type,note:note||'',created:Date.now()};
    if(!applyAnn(ann)){toast('无法定位所选文字，请重新选择');return;}
    list.push(ann);
    pending=null;
    hideToolbar();
    render();
    write();
    toast(type==='note'?'笔记已保存':'已添加高亮');
  }
  function jump(id){
    var marks=marksOf(id);
    if(!marks.length){
      var target=null;
      for(var i=0;i<list.length;i++){if(list[i].id===id){target=list[i];break;}}
      if(target&&applyAnn(target)) marks=marksOf(id);
    }
    if(!marks.length){toast('未能在正文中定位该标注');return;}
    marks[0].scrollIntoView({behavior:'smooth',block:'center'});
    for(var j=0;j<marks.length;j++){
      marks[j].classList.remove('annot-flash');
      void marks[j].offsetWidth;
      marks[j].classList.add('annot-flash');
    }
  }
  function removeAnn(id){
    for(var i=list.length-1;i>=0;i--){if(list[i].id===id) list.splice(i,1);}
    var marks=marksOf(id);
    for(var j=0;j<marks.length;j++) unwrapMark(marks[j]);
    if(editing&&editing.id===id) closeEditor();
    refreshNoteIcons();
    render();write();toast('已删除标注');
  }
  function anchorRectOf(range,pointer){
    var rects=range.getClientRects?range.getClientRects():null,best=null;
    if(rects&&rects.length){
      if(pointer){
        var bestScore=Infinity;
        for(var i=0;i<rects.length;i++){
          var r=rects[i];
          if(!r.width&&!r.height) continue;
          var v=pointer.y<r.top?r.top-pointer.y:(pointer.y>r.bottom?pointer.y-r.bottom:0);
          var h=pointer.x<r.left?r.left-pointer.x:(pointer.x>r.right?pointer.x-r.right:0);
          var score=v*4+h;
          if(score<bestScore){bestScore=score;best=r;}
        }
      }
      if(!best){
        for(var j=rects.length-1;j>=0;j--){if(rects[j].width||rects[j].height){best=rects[j];break;}}
      }
    }
    if(!best||(!best.width&&!best.height)) best=range.getBoundingClientRect();
    return best;
  }
  function showToolbar(range,pointer){
    var rect=anchorRectOf(range,pointer);
    toolbar.classList.remove('hidden');
    var tw=toolbar.offsetWidth||132,th=toolbar.offsetHeight||34,gap=6;
    var left=Math.min(window.innerWidth-tw-8,Math.max(8,rect.left+rect.width/2-tw/2));
    var top=rect.top-th-gap;
    if(top<8) top=Math.min(window.innerHeight-th-8,rect.bottom+gap);
    toolbar.style.left=Math.round(left)+'px';
    toolbar.style.top=Math.round(top)+'px';
  }
  function hideToolbar(){toolbar.classList.add('hidden');}
  function openEditor(ann){
    editing=ann||null;
    if(ann&&ann.quote){
      quoteEl.textContent='“'+shorten(ann.quote,120)+'”';
      textEl.value=ann.note||'';
      delBtn.style.display='';
    }else if(pending){
      quoteEl.textContent='“'+shorten(pending.quote,120)+'”';
      textEl.value='';
      delBtn.style.display='none';
    }else return;
    editor.classList.remove('hidden');
    hideToolbar();
    setTimeout(function(){textEl.focus();},30);
  }
  function closeEditor(){editor.classList.add('hidden');editing=null;pending=null;}
  function toast(message){
    var el=document.getElementById('ann-toast');
    if(!el) return;
    el.textContent=message;
    el.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer=setTimeout(function(){el.classList.remove('show');},2200);
  }

  var seed=window.__SF_SEED_ANNOTS__||[];
  var stored=read();
  if(!localStorage.getItem(SEEDED)&&seed.length){
    var byId={};
    stored.forEach(function(a){byId[a.id]=a;});
    seed.forEach(function(a){if(!byId[a.id]) byId[a.id]=a;});
    list=Object.keys(byId).map(function(k){return byId[k];});
    write();
    try{localStorage.setItem(SEEDED,'1');}catch(e){}
  }else{
    list=stored;
  }
  list.forEach(function(a){applyAnn(a);});
  render();

  document.addEventListener('mouseup',function(event){
    if(event.target&&event.target.closest&&
      event.target.closest('#ann-toolbar,#ann-editor,#sidebar,#sb-toggle')) return;
    var pointer={x:event.clientX,y:event.clientY};
    setTimeout(function(){
      var sel=window.getSelection();
      if(!sel||sel.isCollapsed||sel.rangeCount===0){hideToolbar();return;}
      var range=sel.getRangeAt(0);
      if(!article.contains(range.commonAncestorContainer)){hideToolbar();return;}
      var b1=blockOf(range.startContainer);
      var b2=blockOf(range.endContainer);
      if(!b1||!b2){hideToolbar();return;}
      if(b1!==b2){toast('请在同一段落内选择文字');hideToolbar();return;}
      var quote=range.toString();
      if(!quote||!quote.trim()){hideToolbar();return;}
      var start=offsetIn(b1,range.startContainer,range.startOffset);
      pending={path:pathOf(b1),start:start,end:start+quote.length,quote:quote};
      showToolbar(range,pointer);
    },10);
  });
  document.addEventListener('mousedown',function(event){
    if(!toolbar.classList.contains('hidden')){
      if(!event.target.closest||!event.target.closest('#ann-toolbar')) hideToolbar();
    }
  });
  window.addEventListener('scroll',function(){
    if(!toolbar.classList.contains('hidden')) hideToolbar();
  },{passive:true});
  document.addEventListener('keydown',function(event){
  if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
    if(event.key==='Escape'){
      hideToolbar();
      if(!editor.classList.contains('hidden')) closeEditor();
    }
  });
  toolbar.addEventListener('mousedown',function(event){event.preventDefault();});
  toolbar.addEventListener('click',function(event){
    var button=event.target.closest?event.target.closest('button'):null;
    if(!button) return;
    var act=button.getAttribute('data-act');
    if(act==='hl') add('hl','');
    else if(act==='note') openEditor(null);
  });
  article.addEventListener('click',function(event){
    var mark=event.target.closest?event.target.closest('mark.annot'):null;
    if(!mark) return;
    var id=mark.getAttribute('data-annot-id');
    for(var i=0;i<list.length;i++){
      if(list[i].id===id){openEditor(list[i]);return;}
    }
  });
  document.getElementById('ann-save').addEventListener('click',function(){
    var value=textEl.value.trim();
    if(editing){
      editing.note=value;
      editing.type=value?'note':'hl';
      var marks=marksOf(editing.id);
      for(var i=0;i<marks.length;i++){
        marks[i].classList.toggle('annot-note',!!value);
        marks[i].classList.toggle('annot-hl',!value);
      }
      refreshNoteIcons();
      render();write();toast(value?'笔记已更新':'已改为高亮');closeEditor();
    }else{
      if(value) add('note',value); else add('hl','');
      if(!value) closeEditor(); else closeEditor();
    }
  });
  document.getElementById('ann-cancel').addEventListener('click',closeEditor);
  delBtn.addEventListener('click',function(){if(editing) removeAnn(editing.id);});

  [].slice.call(document.querySelectorAll('.side-tab')).forEach(function(tab){
    tab.addEventListener('click',function(){
      var name=tab.getAttribute('data-panel');
      [].slice.call(document.querySelectorAll('.side-tab')).forEach(function(t){
        t.classList.toggle('active',t===tab);
      });
      tocPanel.classList.toggle('hidden',name!=='toc');
      notesPanel.classList.toggle('hidden',name!=='notes');
    });
  });

  var heads=[].slice.call(article.querySelectorAll('h1,h2,h3,h4'));
  var links={};
  [].slice.call(nav.querySelectorAll('a')).forEach(function(a){var h=a.getAttribute('href')||'';if(h.length>1)links[h.slice(1)]=a;});
  var active=null;
  function setActive(h){
    var link=links[h.id];if(!link||link===active) return;
    if(active) active.classList.remove('active');
    active=link;link.classList.add('active');
    var p=link.parentNode;
    while(p&&p!==nav){
      if(p.className&&(' '+p.className+' ').indexOf(' node ')>-1&&(' '+p.className+' ').indexOf(' collapsed ')>-1){
        p.classList.remove('collapsed');
        var tg=p.querySelector('.row>.tg');if(tg&&tg.tagName==='BUTTON') tg.setAttribute('aria-expanded','true');
      }
      p=p.parentNode;
    }
    var r=link.getBoundingClientRect(),b=tocPanel.getBoundingClientRect();
    if(r.top<b.top||r.bottom>b.bottom) tocPanel.scrollTop+=(r.top+r.height/2)-(b.top+b.height/2);
  }
  var ticking=false;
  function update(){
    ticking=false;
    var max=root.scrollHeight-root.clientHeight;
    if(bar) bar.style.width=(max>0?Math.min(100,window.scrollY/max*100):0)+'%';
    var cur=null;
    for(var i=0;i<heads.length;i++){
      if(heads[i].getBoundingClientRect().top<=120) cur=heads[i]; else break;
    }
    if(cur) setActive(cur);
  }
  window.addEventListener('scroll',function(){if(!ticking){ticking=true;requestAnimationFrame(update);}},{passive:true});
  window.addEventListener('resize',update);
  window.addEventListener('load',update);
  [].slice.call(nav.querySelectorAll('.tg')).forEach(function(tg){
    if(tg.tagName!=='BUTTON') return;
    tg.addEventListener('click',function(){
      var node=tg.closest('.node');node.classList.toggle('collapsed');
      tg.setAttribute('aria-expanded',node.classList.contains('collapsed')?'false':'true');
    });
  });
  nav.addEventListener('click',function(e){
    var a=e.target.closest?e.target.closest('a'):null;
    if(!a) return;
    var href=a.getAttribute('href')||'';if(href.length<2) return;
    var t=findById(href.slice(1));
    if(!t) return;
    e.preventDefault();
    window.scrollTo({top:t.getBoundingClientRect().top+window.scrollY-40,behavior:'smooth'});
  });
  document.getElementById('sb-toggle').addEventListener('click',function(){
    if(window.innerWidth<=1000) document.body.classList.toggle('sb-open');
    else document.body.classList.toggle('sb-hidden');
  });
  var sel=document.getElementById('export-theme');
  if(sel){
    sel.value=root.getAttribute('data-theme')||(window.SF&&SF.DEFAULT_THEME)||'dark-modern';
    sel.addEventListener('change',function(){root.setAttribute('data-theme',sel.value);});
  }

  var linkTip=document.getElementById('link-tip');
  var noteTip=document.getElementById('note-tip');
  var linkTimer=0;
  var noteTimer=0;
  var tipAnchor={x:0,y:0};
  var tipOrder=[];
  function layoutTips(){
    var nodes=[];
    if(linkTip&&linkTip.classList.contains('show')) nodes.push({k:'link',el:linkTip});
    if(noteTip&&noteTip.classList.contains('show')) nodes.push({k:'note',el:noteTip});
    if(!nodes.length) return;
    nodes.sort(function(a,b){
      return (tipOrder.indexOf(a.k)+1||0)-(tipOrder.indexOf(b.k)+1||0);
    });
    var maxWidth=0;
    var heights=[];
    for(var i=0;i<nodes.length;i++){
      var r=nodes[i].el.getBoundingClientRect();
      if((r.width||0)>maxWidth) maxWidth=r.width||0;
      heights.push(r.height||0);
    }
    var left=Math.max(8,Math.min(tipAnchor.x+10,window.innerWidth-maxWidth-8));
    var total=0;
    for(var k=0;k<heights.length;k++) total+=heights[k];
    total+=2*(nodes.length-1);
    var upward=tipAnchor.y-10-total>=8;
    var edge=upward?tipAnchor.y-10:tipAnchor.y+18;
    for(var j=nodes.length-1;j>=0;j--){
      var node=nodes[j].el;
      var top=upward?edge-heights[j]:edge;
      node.style.left=Math.round(left)+'px';
      node.style.top=Math.round(top)+'px';
      edge=upward?top-2:top+heights[j]+2;
    }
  }
  function placeTip(el,x,y){
    if(!el) return;
    tipAnchor.x=x;
    tipAnchor.y=y;
    var kind=el.id==='link-tip'?'link':'note';
    var at=tipOrder.indexOf(kind);
    if(at>=0) tipOrder.splice(at,1);
    tipOrder.push(kind);
    layoutTips();
  }
  function hideLinkTip(){
    clearTimeout(linkTimer);
    if(linkTip) linkTip.classList.remove('show');
    var at=tipOrder.indexOf('link');
    if(at>=0) tipOrder.splice(at,1);
    layoutTips();
  }
  function findById(id){
    var el=document.getElementById(id);
    if(!el){try{el=document.getElementById(decodeURIComponent(id));}catch(e){}}
    return el;
  }
  function linkTargetOf(a){
    var href=a.getAttribute('href')||'';
    if(href.charAt(0)!=='#') return null;
    var id=href.slice(1);
    var el=findById(id);
    if(!el) return null;
    var label=el.classList&&el.classList.contains('sf-anchor')
      ?(el.getAttribute('data-anchor-label')||'锚点')
      :shorten(el.textContent,150);
    return {el:el,label:label||'锚点'};
  }
  function placeLinkTip(x,y){
    placeTip(linkTip,x,y);
  }
  article.addEventListener('mouseover',function(event){
    if(!linkTip) return;
    var a=event.target.closest?event.target.closest('a[href]'):null;
    if(!a){hideLinkTip();return;}
    var target=linkTargetOf(a);
    if(!target){hideLinkTip();return;}
    var x=event.clientX,y=event.clientY;
    clearTimeout(linkTimer);
    linkTimer=setTimeout(function(){
      linkTip.textContent='链接到：'+target.label;
      linkTip.classList.add('show');
      placeLinkTip(x,y);
    },30);
  });
  article.addEventListener('mouseout',function(event){
    var a=event.target.closest?event.target.closest('a[href]'):null;
    if(!a) return;
    var related=event.relatedTarget;
    if(related&&a.contains(related)) return;
    hideLinkTip();
  });
  window.addEventListener('scroll',hideLinkTip,true);
  document.addEventListener('mousedown',hideLinkTip,true);

  function hideNoteTip(){
    clearTimeout(noteTimer);
    if(noteTip) noteTip.classList.remove('show');
    var at=tipOrder.indexOf('note');
    if(at>=0) tipOrder.splice(at,1);
    layoutTips();
  }
  function noteOf(id){
    for(var i=0;i<list.length;i++){if(list[i].id===id) return list[i];}
    return null;
  }
  function placeNoteTip(x,y){
    placeTip(noteTip,x,y);
  }
  article.addEventListener('mouseover',function(event){
    if(!noteTip) return;
    var mark=event.target.closest?event.target.closest('mark.annot[data-annot-id]'):null;
    if(!mark){hideNoteTip();return;}
    var ann=noteOf(mark.getAttribute('data-annot-id'));
    if(!ann||!ann.note){hideNoteTip();return;}
    var x=event.clientX,y=event.clientY;
    clearTimeout(noteTimer);
    noteTimer=setTimeout(function(){
      noteTip.textContent='笔记：'+ann.note;
      noteTip.classList.add('show');
      placeNoteTip(x,y);
    },60);
  });
  article.addEventListener('mouseout',function(event){
    var mark=event.target.closest?event.target.closest('mark.annot[data-annot-id]'):null;
    if(!mark) return;
    var related=event.relatedTarget;
    if(related&&mark.contains(related)) return;
    hideNoteTip();
  });
  window.addEventListener('scroll',hideNoteTip,true);
  document.addEventListener('mousedown',hideNoteTip,true);
  article.addEventListener('click',function(event){
    var a=event.target.closest?event.target.closest('a[href]'):null;
    if(!a) return;
    var href=a.getAttribute('href')||'';
    if(href.charAt(0)!=='#') return;
    var el=findById(href.slice(1));
    if(!el) return;
    event.preventDefault();
    el.scrollIntoView({behavior:'smooth',block:'center'});
    var flashEl=el.classList&&el.classList.contains('sf-anchor')&&el.parentElement?el.parentElement:el;
    if(flashEl&&flashEl.classList){
      flashEl.classList.remove('link-flash');
      void flashEl.offsetWidth;
      flashEl.classList.add('link-flash');
      setTimeout(function(){flashEl.classList.remove('link-flash');},1300);
    }
  },true);

  update();
})();
`;

  function quoteShort(text, n) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function termDisplay(term, display) {
    var zh = String((term && term.zh) || '').trim();
    var en = String((term && term.en) || '').trim();
    if (!zh && !en) {
      var legacy = String((term && term.term) || '').trim();
      if (/[\u3400-\u9fff]/.test(legacy)) zh = legacy; else en = legacy;
    }
    if (display === 'zh') return zh || en;
    if (display === 'en') return en || zh;
    if (zh && en) return zh + '（' + en + '）';
    return zh || en;
  }

  function glossaryHtml(terms, termStyle, tableName) {
    var display = (termStyle && termStyle.display) || 'both';
    var rows = terms.slice().sort(function (a, b) {
      return termDisplay(a, display).localeCompare(termDisplay(b, display), 'zh');
    }).map(function (term) {
      return '<tr><td class="g-term">' + SF.escapeHtml(termDisplay(term, display)) + '</td>' +
        '<td>' + SF.escapeHtml(term.def || term.definition || '') + '</td>' +
        '<td>' + SF.escapeHtml(term.category || '') + '</td>' +
        '<td>' + SF.escapeHtml(term.source || '') + '</td></tr>';
    }).join('');
    return '<h2 id="glossary">术语表</h2>' +
      '<p class="glossary-meta">' + (tableName ? SF.escapeHtml(tableName) + ' · ' : '') +
      '共 ' + terms.length + ' 条</p>' +
      '<table><thead><tr><th>术语</th><th>释义</th><th>分类</th><th>来源</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>';
  }

  function prepareArticle(articleHtml, annotations, terms, termStyle, tableName) {
    var holder = document.createElement('div');
    holder.innerHTML = articleHtml;
    /* 层级折叠是屏幕视图态：导出件要展开并剥掉切换按钮/包裹。 */
    SF.$$('.sf-collapse-toggle', holder).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    var collapseWraps = SF.$$('section.sf-collapse, .sf-collapse-body', holder);
    for (var cwi = collapseWraps.length - 1; cwi >= 0; cwi--) {
      var wrap = collapseWraps[cwi];
      if (!wrap.parentNode) continue;
      while (wrap.firstChild) wrap.parentNode.insertBefore(wrap.firstChild, wrap);
      wrap.parentNode.removeChild(wrap);
    }
    /* v1.17 D1：折叠提示块是屏幕上的视图态，导出件必须展开（唯一一处 D1 调用点）。 */
    SF.markdown.expandAlerts(holder);
    SF.$$('mark.annot-flash', holder).forEach(function (m) { m.classList.remove('annot-flash'); });
    SF.$$('[contenteditable]', holder).forEach(function (el) { el.removeAttribute('contenteditable'); });
    SF.$$('a[href]', holder).forEach(function (link) {
      var href = link.getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(href)) {
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener');
      }
    });
    SF.markdown.unwrapMarks(holder);
    SF.$$('.term-off-marker, .term-off-marker-block', holder).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    SF.$$('sup.sf-cite', holder).forEach(function (sup) {
      sup.removeAttribute('class');
      sup.removeAttribute('data-cite-key');
    });
    SF.$$('img[data-rel-src]', holder).forEach(function (img) {
      img.setAttribute('src', img.getAttribute('data-rel-src'));
      img.removeAttribute('data-rel-src');
    });
    SF.$$('.term-mark[data-term-tip]', holder).forEach(function (mark) {
      if (!mark.getAttribute('title')) mark.setAttribute('title', mark.getAttribute('data-term-tip'));
    });
    SF.markdown.ensureHeadingIds(holder);
    var hasGlossary = false;
    SF.$$('h1,h2,h3,h4,h5,h6', holder).forEach(function (heading) {
      if (heading.textContent.trim() === '术语表') hasGlossary = true;
    });
    if (terms && terms.length && !hasGlossary) {
      var section = document.createElement('section');
      section.className = 'glossary';
      section.innerHTML = glossaryHtml(terms, termStyle, tableName);
      if (holder.querySelector('#glossary')) {
        var heading = section.querySelector('h2');
        if (heading) heading.id = 'glossary-terms';
      }
      holder.appendChild(section);
    }
    return { holder: holder, tocHtml: SF.outline.staticHtml(holder, true) };
  }

  function mimeOfPath(path) {
    var ext = String(path || '').split('.').pop().toLowerCase();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'bmp') return 'image/bmp';
    if (ext === 'svg') return 'image/svg+xml';
    return 'application/octet-stream';
  }

  /* 导出默认把本地图片内联成 base64，生成的单文件 HTML 可独立分发或邮件发送，
     不再依赖同级的 assets/ 目录。外部链接与已内联图片保持原样。 */
  async function inlineLocalImages(holder, docPath) {
    var api = window.SF && SF.api;
    var images = SF.$$('img', holder);
    var failed = 0;
    for (var i = 0; i < images.length; i++) {
      var img = images[i];
      var src = img.getAttribute('src') || '';
      if (!src || /^(https?:|data:|blob:)/i.test(src)) continue;
      var rel = img.getAttribute('data-rel-src') || src;
      if (/^(https?:|data:|blob:)/i.test(rel)) { img.setAttribute('src', rel); continue; }
      rel = rel.replace(/^file:\/\/\//i, '').replace(/^asset:\/\/[^/]*\//i, '');
      if (!api || !api.available || !docPath) { img.setAttribute('src', rel); continue; }
      try {
        var asset = await api.readAsset(docPath, rel);
        if (asset && asset.data) {
          img.setAttribute('src', 'data:' + (asset.mime || mimeOfPath(rel)) + ';base64,' + asset.data);
        } else {
          img.setAttribute('src', rel);
          failed += 1;
        }
      } catch (e) {
        img.setAttribute('src', rel);
        failed += 1;
      }
    }
    return failed;
  }

  async function buildHtml(options) {
    var title = options.title || '未命名文档';
    var theme = options.theme || (window.SF && SF.DEFAULT_THEME) || 'dark-modern';
    var termStyle = options.termStyle || {};
    var prepared = prepareArticle(
      options.html || '',
      options.annotations || [],
      options.terms || [],
      termStyle,
      options.termTableName || ''
    );
    var inlinedFailed = 0;
    if (options.inlineImages !== false) {
      inlinedFailed = await inlineLocalImages(prepared.holder, options.docPath || '');
    }
    var body = prepared.holder.innerHTML;
    var seed = JSON.stringify(options.annotations || [])
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    var themeOptions = SF.THEMES.map(function (t) {
      return '<option value="' + t.id + '"' + (t.id === theme ? ' selected' : '') + '>' +
        SF.escapeHtml(t.label) + '</option>';
    }).join('');
    var termAttrs = ' data-term-font="' + SF.escapeHtml(termStyle.font || 'sans') + '"' +
      ' data-term-weight="' + SF.escapeHtml(termStyle.weight || 'bold') + '"' +
      ' data-term-style="' + SF.escapeHtml(termStyle.style || 'italic') + '"' +
      ' data-term-size="' + SF.escapeHtml(termStyle.size || 'md') + '"' +
      ' data-term-display="' + SF.escapeHtml(termStyle.display || 'both') + '"';
    if (termStyle.color && termStyle.color !== 'accent') {
      termAttrs += ' data-term-color="' + SF.escapeHtml(termStyle.color) + '"';
    }

    return '<!DOCTYPE html>\n<html lang="zh-CN" data-theme="' + SF.escapeHtml(theme) + '"' +
      termAttrs + '>\n' +
      '<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<meta name="generator" content="DigWriter">\n' +
      '<!-- 图片已内联为 base64，本文件可独立分发，无需附带 assets 目录。 -->\n' +
      '<title>' + SF.escapeHtml(title) + '</title>\n' +
      '<style>\n' + (options.docCss || '') + '\n' + EXPORT_CSS + '\n</style>\n</head>\n' +
      '<body>\n<div id="progress"></div>\n' +
      '<button id="sb-toggle" type="button" aria-label="收起或展开目录" title="收起或展开目录"></button>\n' +
      '<aside id="sidebar"><div class="side-head">' + SF.escapeHtml(title) +
      '<small>DigWriter · 可标注导出</small></div>' +
      '<div class="side-tabs"><button class="side-tab active" type="button" data-panel="toc">目录</button>' +
      '<button class="side-tab" type="button" data-panel="notes">标注 <span id="ann-count">0</span></button></div>' +
      '<div id="toc-panel"><nav id="toc">' + prepared.tocHtml + '</nav></div>' +
      '<div id="notes-panel" class="hidden"><div class="notes-tip">选中正文文字可高亮或写笔记；标注保存在本机浏览器。</div>' +
      '<ol id="ann-list"></ol><div id="ann-empty">还没有标注。选中一段文字试试。</div></div>' +
      '</aside>\n' +
      '<main><div class="doc-wrap"><article>' + body + '</article></div></main>\n' +
      '<div class="theme-switch"><span>主题</span><select id="export-theme">' + themeOptions + '</select></div>\n' +
      '<div id="ann-toolbar" class="hidden"><button type="button" data-act="hl">高亮</button>' +
      '<button type="button" data-act="note">笔记</button></div>\n' +
      '<div id="ann-editor" class="hidden"><div class="title">笔记</div><div class="quote"></div>' +
      '<textarea placeholder="写点什么…"></textarea>' +
      '<div class="btns"><button id="ann-del" type="button">删除</button>' +
      '<button id="ann-cancel" type="button">取消</button>' +
      '<button id="ann-save" type="button">保存</button></div></div>\n' +
      '<div id="ann-toast"></div>\n' +
      '<div id="link-tip" role="tooltip"></div>\n' +
      '<div id="note-tip" role="tooltip"></div>\n' +
      '<script>window.__SF_SEED_ANNOTS__=' + seed + ';</' + 'script>\n' +
      '<script>\n' + EXPORT_SCRIPT + '\n' +
      (SF.regmap && SF.regmap.hoverScript ? SF.regmap.hoverScript() : '') +
      '\n</' + 'script>\n</body>\n</html>\n';
  }

  return { buildHtml: buildHtml, inlineLocalImages: inlineLocalImages };
})();
