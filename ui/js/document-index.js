/* A CodeMirror Text is immutable. Retain its reference, not a second string
   or a DOM clone. Analysis jobs see one contiguous block at a time. */
(function(SF){
  'use strict';
  const model=SF.mapAnalysis,cache=new WeakMap();
  const stats={blocks:0,lines:0,changed:0,hits:0,worker:false};
  const chunks=768;
  let worker,off=false,ticket=0,scheduled=0,active=null;
  const pending=new Map();
  function failWorker(){
    off=true;stats.worker=false;worker?.terminate();worker=null;
    for(const [key,request] of pending){pending.delete(key);request.local()}
  }
  function analyze(job){
    return new Promise((resolve,reject)=>{
      const local=()=>setTimeout(()=>{
        try{resolve(model.process(job))}catch(e){reject(e)}
      },0);
      if(off||!window.Worker)return local();
      const id=++ticket;
      try{
        if(!worker){
          worker=new Worker('js/map-analysis.js',{name:'document overview'});
          worker.onmessage=({data})=>{
            const callback=pending.get(data.ticket);if(!callback)return;
            pending.delete(data.ticket);
            if(data.error)callback.reject(Error(data.error));else callback.resolve(data.result);
          };
          worker.onerror=failWorker;stats.worker=true;
        }
        pending.set(id,{resolve,reject,local});
        worker.postMessage({...job,ticket:id});
      }catch{pending.delete(id);failWorker();local()}
    });
  }
  function fallback(text,known){
    const starts=known||[0];
    if(!known)for(let n=0;(n=text.indexOf('\n',n))!==-1;)starts.push(++n);
    return {lines:starts.length,length:text.length,
      line(n){
        const from=starts[n-1],to=n<starts.length?starts[n]-1:text.length;
        return {from,to,number:n,get text(){return text.slice(from,to)}};
      },
      lineAt(pos){return this.line(upper(starts,pos,x=>x)+1)},
      sliceString(a,b){return text.slice(a,b)}
    };
  }
  function upper(list,x,value){
    let a=0,b=list.length;
    while(a<b){const m=(a+b)>>>1;if(value(list[m])<=x)a=m+1;else b=m}
    return Math.max(0,a-1);
  }
  function partition(start,count){
    const items=[];
    for(let i=0;i<count;i+=chunks)items.push({start:start+i,size:Math.min(chunks,count-i)});
    return items;
  }
  function slice(doc,b){
    return doc.sliceString(doc.line(b.start+1).from,doc.line(b.start+b.size).to);
  }
  const enabled=lang=>!!lang&&lang!=='markdown'&&lang!=='log'&&SF.tips?.enabled('variable')===true;
  class Index{
    constructor(doc,lang,{variables=enabled(lang)}={}){
      this.variables=variables;
      this.doc=doc;this.lang=lang;this.blocks=partition(0,doc.lines);
      this.symbols=[];this.units=[];this.revision=0;this.subs=new Set();this.refsTicket=0;
    }
    subscribe(fn){this.subs.add(fn);return ()=>{this.subs.delete(fn);if(!this.subs.size)this.pause()}}
    pause(){this.revision++;this.refsTicket++;clearTimeout(this.timer);this.running=false}
    edit(doc,change){
      if(doc===this.doc)return;
      this.pause();
      const prev=this.blocks;
      if(!change||doc.lines!==this.doc.lines+change.delta){
        this.blocks=partition(0,doc.lines);
      }else{
        const a=upper(prev,change.from,r=>r.start),b=upper(prev,change.to-1,r=>r.start);
        const first=prev[a].start,last=prev[b].start+prev[b].size;
        const next=partition(first,last-first+change.delta);
        const tail=prev.slice(b+1);
        if(change.delta)for(const block of tail)block.start+=change.delta;
        this.blocks=prev.slice(0,a).concat(next,tail);
      }
      this.doc=doc;this.done=false;stats.changed++;
      this.timer=setTimeout(()=>this.start(),75);
    }
    start(){
      if(this.running||this.done||!this.subs.size)return;
      this.running=true;
      this.build(this.revision).catch(e=>{this.running=false;console.warn('Document map:',e.message)});
    }
    async build(rev){
      let prior={},from=Infinity,to=-1;
      for(const block of this.blocks){
        if(rev!==this.revision)return;
        const before=JSON.stringify(prior);
        if(!block.result||before!==block.before){
          const text=slice(this.doc,block);
          const result=await analyze({text,lang:this.lang,prior,variables:this.variables});
          if(rev!==this.revision)return;
          block.result=result;block.before=before;block.prior=prior;
          stats.blocks++;stats.lines+=block.size;
          from=Math.min(from,block.start);to=Math.max(to,block.start+block.size);
        }
        prior=block.result.state;
      }
      if(rev!==this.revision)return;
      // Rows inside unchanged blocks keep their identity. Reuse their
      // absolute line positions after a same-length edit.
      this.symbols=[];this.units=[];
      const isHdl=model.hdl(this.lang);
      for(const b of this.blocks){
        if(b.base!==b.start||b.symbols!==b.result.symbols){
          b.base=b.start;b.symbols=b.result.symbols;
          b.entries=b.symbols.map(sym=>({...sym,line:b.start+sym.line}));
          if(isHdl)b.units=b.entries.filter(sym=>/^(module|interface|package|program)$/.test(sym.kind));
        }
        for(const sym of b.entries)this.symbols.push(sym);
        if(b.units?.length)this.units.push(...b.units);
      }
      this.done=true;this.running=false;
      for(const fn of this.subs)fn(this,{from,to});
    }
    at(number){
      const b=this.blocks[upper(this.blocks,number,r=>r.start)],metrics=b?.result?.metrics;
      if(!metrics)return null;
      const i=(number-b.start)*3;
      return {indent:metrics[i],length:metrics[i+1],kind:metrics[i+2]};
    }
    text(n,limit=180){
      if(n<0||n>=this.doc.lines)return '';
      const line=this.doc.line(n+1);
      return this.doc.sliceString(line.from,Math.min(line.to,line.from+limit));
    }
    scope(at){
      if(!this.units.length||at<this.units[0].line)return [0,this.doc.lines];
      const pos=upper(this.units,at,x=>x.line);
      return [this.units[pos].line,this.units[pos+1]?.line??this.doc.lines];
    }
    async references(word,bounds=[0,this.doc.lines]){
      const rev=++this.refsTicket,output=[];
      if(!this.done||!word)return output;
      for(const b of this.blocks){
        if(rev!==this.refsTicket)return null;
        if(b.start>=bounds[1])break;
        if(b.start+b.size<=bounds[0])continue;
        const text=slice(this.doc,b);
        if(!text.includes(word))continue;
        const list=await analyze({op:'refs',word,text,lang:this.lang,prior:b.prior});
        if(rev!==this.refsTicket)return null;
        for(const [line,col,kind] of list){
          const absolute=b.start+line;
          if(absolute>=bounds[0]&&absolute<bounds[1])output.push({line:absolute,col,kind,width:word.length});
        }
      }
      return output;
    }
  }
  function sync(){
    scheduled=0;
    const ctx=SF.appActions?.mapContext?.();if(!ctx)return;
    const kind=ctx.path?ctx.kind:'empty',host=kind==='code'?ctx.codeSource:
      kind==='md'&&ctx.view!=='wysiwyg'?ctx.source:null;
    let index=null;
    if(host){
      const doc=host.editor?.textDocument||fallback(host.value);
      index=cache.get(ctx.tab);
      if(!index||index.lang!==ctx.lang||index.doc!==doc||index.variables!==enabled(ctx.lang)){
        index=new Index(doc,ctx.lang);cache.set(ctx.tab,index);
      }else stats.hits++;
    }
    if(active?.index!==index){
      active?.stop?.();
      active={index};
      if(index)active.stop=index.subscribe(finish);
    }
    active.ctx=ctx;
    SF.fileOutline?.bind(ctx,index);
    SF.overview?.bind(ctx,index);
    if(index)index.start();
  }
  function finish(index,delta){
    if(active?.index!==index)return;
    SF.fileOutline?.indexed(index);
    SF.overview?.indexed(index,delta);
  }
  function refresh(){
    if(!scheduled)scheduled=requestAnimationFrame(sync);
  }
  function mount(){
    for(const id of ['code-source','source']){
      const host=document.getElementById(id);
      if(!host)continue;
      host.addEventListener('dw:bound',refresh);
      host.addEventListener('dw:edit',e=>{
        const index=active?.index,ctx=active?.ctx;
        if(!index||host!==(ctx.kind==='code'?ctx.codeSource:ctx.source)||ctx.path!==SF.appActions.activeDocument())return;
        index.edit(host.editor.textDocument,e.detail);
        SF.overview?.edited(host,e.detail);
      });
      host.addEventListener('input',e=>{if(!host.editor&&e.target.closest('textarea'))refresh()});
      for(const type of ['select','dw:cursor','scroll','dw:markers'])host.addEventListener(type,()=>{
        if(active?.index&&host===(active.ctx.kind==='code'?active.ctx.codeSource:active.ctx.source)){
          if(type!=='dw:markers')SF.fileOutline?.follow(host,type==='scroll');
          SF.overview?.cursor(host,type);
        }
      },{passive:true});
    }
    refresh();
  }
  SF.documentIndex={refresh,upper,Index,fallback,active:()=>active,stats:()=>({...stats})};
  document.addEventListener('DOMContentLoaded',mount);
})(window.SF);
