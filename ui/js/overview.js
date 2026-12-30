/* Adapters read existing editor state, rendered DOM or a virtual read-only
   pane. They never open a document or send its contents across SSH. */
(function(SF){
  'use strict';
  const {Rail,actions,change,prefs,stats}=SF.mapRail;
  const {K,hdl}=SF.mapAnalysis;
  const rails=new Map(),searches=new WeakMap(),bookmarks=new WeakMap();
  const doc=SF.surfaces?.uiDocument||document;
  const local=id=>doc.getElementById(id);
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  let current=null,gitTimer,signalTimer,currentWord='',git=[],session=0;
  function viewport(el,n){
    const full=Math.max(el.clientHeight,el.scrollHeight,1);
    return [n*el.scrollTop/full,n*Math.min(1,(el.scrollTop+el.clientHeight)/full)];
  }
  function ranges(hunks,n){
    const result=[];
    for(const [start,old,now] of hunks||[]){
      const line=clamp(now?start-1:start,0,n-1),changed=Math.min(old,now);
      if(changed)result.push({kind:'modified',line,end:Math.min(n-1,line+changed-1),message:'Git · 修改 '+changed+' 行'});
      if(now>old)result.push({kind:'added',line:line+changed,end:Math.min(n-1,line+now-1),message:'Git · 新增内容'});
      if(old>now)result.push({kind:'removed',line:Math.min(n-1,line+changed),message:'Git · 删除 '+(old-now)+' 行'});
    }
    return result;
  }
  const primary=()=>rails.get('code')||rails.get('source');
  function updateGit(force=false){
    clearTimeout(gitTimer);
    if(!current||!prefs.ruler||!SF.api?.available)return;
    const {ctx}=current,token=++session,path=ctx.path;
    if(!path||ctx.tab?.temp||!['md','code'].includes(ctx.kind))return;
    gitTimer=setTimeout(async()=>{
      if(current?.ctx.path!==path||token!==session||!Array.from(rails.values()).some(r=>r.visible))return;
      try{
        let answer;
        if(SF.remoteWorkspace?.owns(path)){
          const {m,p}=SF.remoteWorkspace.resolve(path);
          // Compute ranges on the host; do not transfer a second file or diff.
          answer=await SF.remoteWorkspace.query(m,'git_line_hunks',{path:p.slice(m.root.replace(/\/+$/,'').length+1)});
        }else if(!ctx.remote)answer=await SF.api.invoke('git_line_hunks',{path});
        if(token!==session||current?.ctx.path!==path||!Array.isArray(answer))return;
        git=answer;for(const r of rails.values())r.mark();
      }catch{/* A non-Git or disconnected workspace still has local navigation. */}
    },force?50:420);
  }
  function bookmarkStore(tab,view){
    if(!tab)return new Set();
    let info=bookmarks.get(tab);
    if(!info){info=new Map();bookmarks.set(tab,info)}
    if(!info.has(view))info.set(view,new Set());
    return info.get(view);
  }
  function bookmarkActions(points){
    return {hasBookmark:line=>points.has(line),
      toggleBookmark(line){if(points.has(line))points.delete(line);else points.add(line)},
      points:()=>Array.from(points,line=>({line,kind:'bookmark',message:'文档书签'}))};
  }
  function sourceAdapter(ctx,index,host){
    const scroll=host.editor?.scroll||host,doc=()=>index.doc,n=()=>doc().lines;
    const marks=bookmarkActions(bookmarkStore(ctx.tab,'source'));
    const adapter={
      host,index,markdown:ctx.kind==='md',count:n,editMarks:[],signals:[],
      tokens:(i,limit)=>host.editor?.mapTokens(i,limit),text:(i,limit)=>index.text(i,limit),
      structure:()=>index.symbols,metric:i=>index.at(i),
      sample(a,b){
        let best=a,weight=0;
        for(let k=0;k<4;k++){
          const line=a+Math.floor((b-a)*k/4),entry=index.at(line);
          if(!entry)continue;
          if(entry.kind===K.heading||entry.kind===K.unit||entry.kind===K.block)return line;
          if(entry.length>weight){best=line;weight=entry.length}
        }
        return best;
      },
      viewport(){
        if(host.editor?.mapWindow)return host.editor.mapWindow();
        return viewport(scroll,n());
      },
      caret(){return doc().lineAt(Math.min(doc().length,host.selectionStart||0)).number-1},
      pan(ratio){scroll.scrollTop=ratio*Math.max(0,scroll.scrollHeight-scroll.clientHeight)},
      go(i,mark){
        const line=doc().line(i+1);
        const start=clamp(line.from+(mark?.col||0),line.from,line.to),end=clamp(start+(mark?.width||0),start,line.to);
        if(host.editor){host.editor.reveal(start,end);host.focus({preventScroll:true})}
        else{host.setSelectionRange(start,end);adapter.pan(i/n());host.focus({preventScroll:true})}
      },
      markers(){
        return [...ranges(git,n()),...adapter.editMarks,...(host.editor?.mapMarkers()||[]),
          ...marks.points(),...searchLines(host,index),...adapter.signals];
      },
      hasBookmark:marks.hasBookmark,toggleBookmark:marks.toggleBookmark,
      edited(detail){
        const map=line=>line<detail.from?line:line>=detail.to?line+detail.delta:Math.min(detail.to+detail.delta-1,line);
        const updated=[...marks.points()].map(m=>map(m.line));
        for(const m of marks.points())marks.toggleBookmark(m.line);
        for(const i of new Set(updated))marks.toggleBookmark(i);
        const edits=adapter.editMarks.map(e=>({...e,line:map(e.line),end:map(e.end)}));
        edits.push({kind:'edit',line:detail.from,end:detail.to+detail.delta-1,message:'编辑中的变更'});
        adapter.editMarks=[];
        for(const e of edits.sort((a,b)=>a.line-b.line)){
          const last=adapter.editMarks.at(-1);
          if(last&&last.end+1>=e.line)last.end=Math.max(last.end,e.end);
          else adapter.editMarks.push(e);
        }
      }
    };
    return adapter;
  }
  function searchLines(host,index){
    const result=searches.get(host);
    if(!result||result.revision!==index.revision)return [];
    return result.rows;
  }
  function search(host,hits,range){
    searches.delete(host);
    for(const rail of SF.mapRail.views){
      if(rail.source.host!==host)continue;
      const index=rail.source.index;
      if(hits?.count&&index){
        const result={revision:index.revision,rows:[]};
        searches.set(host,result);
        let next=0,prev=-1;
        const mark=()=>{
          if(searches.get(host)!==result||result.revision!==index.revision||!rail.running)return;
          const end=Math.min(hits.count,next+1500);
          for(;next<end;next++){
            const [from,to]=range(hits,next);
            if(from>index.doc.length){next=hits.count;break}
            const row=index.doc.lineAt(from);
            if(row.number===prev)continue;
            result.rows.push({line:row.number-1,col:from-row.from,width:to-from,kind:'search'});
            prev=row.number;
          }
          if(next<hits.count)setTimeout(mark,0);
          else rail.mark();
        };
        mark();
      }else if(Array.isArray(hits)&&hits.length&&rail.source.domIndex){
        const rows=[],used=new Set();
        for(const hit of hits){
          const i=rail.source.domIndex(hit);
          if(i>=0&&!used.has(i)){rows.push({line:i,kind:'search'});used.add(i)}
        }
        searches.set(host,{rows});
      }
      rail.mark();
    }
  }
  function renderedAdapter(ctx,root,scroll){
    let nodes=[],byNode=new WeakMap(),dirty=true,changed=new Set(),timer,first=true;
    const marks=bookmarkActions(bookmarkStore(ctx.tab,'render'));
    const data=new WeakMap();
    function topNode(node){
      while(node&&node!==root&&!byNode.has(node))node=node.parentNode;
      return node===root?null:node;
    }
    function renderInfo(node){
      if(!node)return {kind:K.blank,length:0,indent:0};
      let meta=data.get(node);if(meta)return meta;
      const tag=node.tagName,cl=node.className||'';
      const kind=/^H[1-6]$/.test(tag)?K.heading:
        /mermaid|wavedrom|diagram|chart|graphviz|circuit/i.test(cl)?K.diagram:
        tag==='TABLE'||/table|regmap/i.test(cl)?K.table:
        /math|formula|katex/i.test(cl)||node.querySelector?.('.katex,math,.sf-math')?K.math:
        tag==='PRE'||/code/.test(cl)?K.code:
        ['FIGURE','IMG'].includes(tag)||node.querySelector?.('img')?K.image:K.plain;
      let text='';
      if(kind===K.heading)text=SF.outline.headingText(node);
      else{
        const walker=root.ownerDocument.createTreeWalker(node,4);
        let child;while(text.length<170&&(child=walker.nextNode()))text+=child.nodeValue.slice(0,170-text.length);
      }
      text=text.replace(/\s+/g,' ').trim();
      if(!text&&kind!==K.plain)text=node.getAttribute('alt')||node.getAttribute('title')||
        ({[K.image]:'图片',[K.diagram]:'图表',[K.math]:'公式',[K.table]:'表格',[K.code]:'代码块'})[kind]||'';
      meta={kind,text,indent:/^(UL|OL|BLOCKQUOTE)$/.test(tag)?4:0,length:Math.min(150,Math.max(kind===K.plain?0:32,text.length))};
      data.set(node,meta);return meta;
    }
    function snapshot(){
      if(!dirty)return;
      nodes=[];byNode=new WeakMap();
      // Markdown headings are nested by the folding controller. Traverse only
      // its wrappers, never tokenize inline markup or every cell in a table.
      function walk(container){
        for(let node=container.firstElementChild;node;node=node.nextElementSibling){
          if(node.classList.contains('sf-collapse')||node.classList.contains('dw-page-block'))walk(node);
          else if(node.classList.contains('sf-collapse-body')){
            if(!container.classList.contains('sf-collapsed'))walk(node);
          }else{byNode.set(node,nodes.length);nodes.push(node)}
        }
      }
      walk(root);
      dirty=false;
    }
    function flush(){
      if(!adapter.rail?.visible)return;
      if(dirty){snapshot();adapter.rail.invalidate()}
      else if(changed.size){
        let a=nodes.length,b=0;
        for(const node of changed){
          const i=byNode.get(node);if(i==null)continue;
          a=Math.min(a,i);b=Math.max(b,i+1);
        }
        if(b>a)adapter.rail.invalidate({from:a,to:b});
      }
      changed.clear();
    }
    const observer=new MutationObserver(records=>{
      for(const record of records){
        if(record.type==='attributes'&&!record.target.classList.contains('sf-collapse'))continue;
        const node=topNode(record.target);
        if(node){data.delete(node);changed.add(node)}
        else dirty=true;
      }
      clearTimeout(timer);timer=setTimeout(flush,105);
    });
    observer.observe(root,{childList:true,subtree:true,characterData:true,attributeFilter:['class']});
    // Use the same block ordering for preview, hit tests and marker placement.
    function atY(y){
      let a=0,b=nodes.length;
      while(a<b){
        const mid=(a+b)>>>1;
        if(nodes[mid].getBoundingClientRect().bottom<=y)a=mid+1;else b=mid;
      }
      return a;
    }
    const adapter={
      host:root,markdown:true,count:()=>nodes.length,metric:i=>renderInfo(nodes[i]),
      text:(i,len)=>renderInfo(nodes[i]).text?.slice(0,len)||'',
      domIndex(node){snapshot();return byNode.get(topNode(node))??-1},
      sample(a,b){
        for(let i=a;i<b;i++)if(/^(H[1-6]|PRE|TABLE|FIGURE)$/.test(nodes[i]?.tagName))return i;
        return a;
      },
      viewport(){
        // Avoid forcing layout inside off-screen content-visibility subtrees.
        // Resolve the actual visible blocks when possible and use scroll
        // extent as a fallback if the viewport is covered by another panel.
        const box=scroll.getBoundingClientRect();
        if(nodes.length>1000){
          const x=box.left+(box.width-(adapter.rail?.width||0))/2;
          const near=y=>byNode.get(topNode(root.ownerDocument.elementFromPoint(x,y)));
          const start=near(box.top+Math.min(34,box.height/4)),end=near(box.bottom-4);
          if(start!=null&&end>=start)return [start,end+1];
          return viewport(scroll,nodes.length);
        }
        const a=atY(box.top),b=atY(box.bottom);
        return [a,Math.min(nodes.length,b+1)];
      },
      pan(f){scroll.scrollTop=f*Math.max(0,scroll.scrollHeight-scroll.clientHeight)},
      go(i){
        const node=nodes[i];if(!node)return;
        SF.previewCollapse?.reveal?.(node);
        if(ctx.view==='wysiwyg')ctx.jumpElement(node);
        else scroll.scrollTop+=node.getBoundingClientRect().top-scroll.getBoundingClientRect().top-36;
      },
      markers(){return [...marks.points(),...(searches.get(root)?.rows||[])]},
      hasBookmark:marks.hasBookmark,toggleBookmark:marks.toggleBookmark,
      reflow(){if(dirty)snapshot();if(!first)flush();first=false},
      dispose(){observer.disconnect();clearTimeout(timer);changed.clear();nodes=[]}
    };
    return adapter;
  }

  function bind(ctx,index){
    if(!window.ResizeObserver||!window.CanvasRenderingContext2D)return;
    const type=ctx.path?ctx.kind:'empty',view=type==='md'?ctx.view:type;
    if(current?.ctx.path===ctx.path&&current.view===view&&current.index===index){
      current.ctx=ctx;
      for(const r of rails.values())r.configure();
      return;
    }
    clearTimeout(signalTimer);currentWord='';
    for(const rail of rails.values()){searches.delete(rail.source.host);rail.dispose()}
    rails.clear();git=[];
    current={ctx,index,view};
    function add(name,container,scroll,adapter,sticky){
      if(!container||!scroll)return;
      const rail=new Rail(name,container,scroll,adapter,sticky);
      adapter.rail=rail;rails.set(name,rail);
    }
    if(index){
      const host=type==='code'?ctx.codeSource:ctx.source;
      add(type==='code'?'code':'source',host.closest('.source-wrap'),host.editor?.scroll||host,sourceAdapter(ctx,index,host),false);
    }
    if(view==='wysiwyg'||view==='split'){
      const preview=view==='split',root=preview?ctx.preview:ctx.doc;
      const scroll=local(preview?'preview-pane':'workspace');
      add(preview?'preview':'rendered',scroll,scroll,renderedAdapter(ctx,root,scroll),true);
    }
    if(rails.size)updateGit();
    if(index?.done)indexed(index);
  }
  function references(rail){
    if(!rail?.running||!rail.source.index?.done||!rail.visible)return;
    const {host,index}=rail.source;
    const from=host.selectionStart,to=host.selectionEnd;
    const word=to>from&&to-from<=180?index.doc.sliceString(from,to):'';
    const scope=word?index.scope(index.doc.lineAt(from).number-1):null;
    const key=word?word+'@'+scope[0]:'';
    if(key===currentWord)return;
    currentWord=key;
    index.refsTicket++;
    rail.source.signals=[];rail.mark();
    clearTimeout(signalTimer);
    if(!/^[\w$]+$/.test(word)||!prefs.ruler||!hdl(index.lang))return;
    signalTimer=setTimeout(async()=>{
      if(!rail.running||key!==currentWord)return;
      const results=await index.references(word,scope).catch(()=>null);
      if(!results||!rail.running||currentWord!==key)return;
      rail.source.signals=results;
      rail.mark();
    },100);
  }
  function cursor(host,event){
    const rail=primary();
    if(!rail||host!==rail.source.host||event==='scroll')return;
    if(event==='dw:markers')rail.mark();
    else{rail.move();references(rail)}
  }
  function edited(host,detail){
    const rail=primary();
    if(!rail||rail.source.host!==host)return;
    currentWord='';clearTimeout(signalTimer);searches.delete(host);
    rail.source.signals=[];rail.source.edited(detail);rail.mark();rail.move();
  }
  function indexed(index,range){
    const rail=primary();
    if(!rail||rail.source.index!==index)return;
    rail.invalidate(range);references(rail);
  }
  function saved(e){
    if(!current?.ctx.path||e.detail?.path&&e.detail.path!==current.ctx.path||
        e.detail?.paths&&!e.detail.paths.includes(current.ctx.path))return;
    const rail=primary();
    if(rail&&e.type!=='sf:git-refreshed'){rail.source.editMarks=[];rail.mark()}
    updateGit(true);
  }
  function pair(container,scroll,text,starts,lang,path,go){
    if(!window.ResizeObserver||!window.CanvasRenderingContext2D)return;
    const index=new SF.documentIndex.Index(SF.documentIndex.fallback(text,starts),lang);
    const adapter={index,host:scroll,count:()=>starts.length,markdown:lang==='markdown',
      markers:()=>searchLines(scroll,index),
      structure:()=>index.symbols,metric:i=>index.at(i),text:(i,max)=>index.text(i,max),
      viewport:()=>viewport(scroll,starts.length),
      pan:f=>{scroll.scrollTop=f*(scroll.scrollHeight-scroll.clientHeight)},
      go:i=>{scroll.scrollTop=Math.max(0,i*scroll.scrollHeight/starts.length-scroll.clientHeight*.35)}
    };
    const rail=new Rail('comparison',container,scroll,adapter);
    const stop=index.subscribe(()=>rail.invalidate());index.start();
    const disposeHover=path&&go?SF.variableHover?.comparison(scroll,index,path,go):null;
    return ()=>{disposeHover?.();stop();rail.dispose()};
  }
  const visible=()=>Array.from(SF.mapRail.views,rail=>({
    name:rail.name,width:rail.width,height:rail.height,ruler:rail.rulerWidth,visible:rail.visible,
    count:rail.source.count(),markers:rail.hits.map(h=>({line:h.mark.line,kind:h.mark.kind,y:h.y,lane:h.lane}))
  }));
  for(const name of ['sf:source-committed','sf:source-saved','sf:markdown-saved','sf:git-refreshed'])document.addEventListener(name,saved);
  document.addEventListener('sf:dock-panel-shown',e=>{
    if(e.detail?.id==='editor')for(const rail of rails.values())rail.configure();
  });
  SF.overview={bind,cursor,indexed,edited,search,pair,ranges,updateGit,visible,
    rulerChanged(){
      const rail=primary();
      clearTimeout(signalTimer);currentWord='';
      if(rail){rail.source.signals=[];rail.source.index.refsTicket++}
      if(prefs.ruler){if(rail)references(rail);updateGit(true)}
    },
    stats:()=>({...stats,...SF.documentIndex.stats()}),actions,change};
})(window.SF);
