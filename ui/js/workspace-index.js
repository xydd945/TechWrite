/* Incremental workspace search. File text is volatile. Paging bounds IPC
   size, never the number of files or matches a query may reach. */
(function(root,factory) {
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.WorkspaceIndex=factory();
})(globalThis,function() {
  'use strict';
  const BUDGET=128*1024*1024, BATCH=1024*1024, MASK_BUDGET=24*1024*1024;
  const names={document:'文档',hdl:'HDL',register:'寄存器',graph:'知识关联',code:'代码',pdf:'PDF',label:'电路标签',file:'文件名'};
  const basename=path=>path.split(/[\\/]/).pop();
  function kindOf(path) {
    if(/\.pdf$/i.test(path)) return 'pdf';
    if(/\.(?:v|sv|vh|svh|svt|sva|vhdl?|vho|vqm|sdc|xdc|ucf|qsf|f)$/i.test(path)) return 'hdl';
    if(/\.(?:md|markdown|mdown|txt)$/i.test(path)) return 'document';
    return 'code';
  }
  function eligible(kind,filter) {
    if(!filter||filter==='file'||kind===filter) return true;
    if(kind==='pdf') return filter==='label';
    return kind==='document' && (filter==='graph'||filter==='register');
  }
  function lineKind(kind,line,state) {
    const t=line.trimStart();
    if(state.fence) {
      const cat=state.register?'register':kind;
      if(t.startsWith(state.fence) && !t.trimEnd().split(state.fence[0]).join('')) state.fence='';
      return cat;
    }
    const fence=/^(~{3,}|\x60{3,})\s*(.*)/.exec(t);
    if(fence) {
      state.fence=fence[1];state.register=/^regmap(?:\s|$)/i.test(fence[2]);
      return state.register?'register':kind;
    }
    if(/^#{1,6}\s/.test(t) || /(?:\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|\[@[^\]]+\])/.test(t)) return 'graph';
    return kind;
  }
  function smallMask(fold) {
    // A false positive only costs an ordinary string check. Short queries
    // always bypass this prefilter. These masks are not used for integrity.
    let bits=256;
    while(bits<fold.length*4 && bits<32768) bits*=2;
    const mask=new Uint32Array(bits>>>5);
    for(let i=2;i<fold.length;i++) {
      const n=((fold.charCodeAt(i-2)*193+fold.charCodeAt(i-1))*193+fold.charCodeAt(i))&(bits-1);
      mask[n>>>5]|=1<<(n&31);
    }
    return mask;
  }
  function mayContain(mask,word) {
    for(let i=2;i<word.length;i++) {
      const n=((word.charCodeAt(i-2)*193+word.charCodeAt(i-1))*193+word.charCodeAt(i))&(mask.length*32-1);
      if(!(mask[n>>>5]&(1<<(n&31)))) return false;
    }
    return true;
  }
  function fuzzy(line,needle) {
    const pos=line.indexOf(needle);
    if(pos>=0) return [pos,needle.length];
    // Ordered abbreviation within a token or short phrase.
    let i=0,first=-1;
    const distance=Math.max(18,needle.length*4);
    for(let p=0;p<line.length;p++) {
      if(first>=0 && p-first>=distance) {i=0;first=-1;}
      if(line[p]!==needle[i]) continue;
      if(!i) first=p;
      if(++i===needle.length) return [first,p-first+1];
    }
    return null;
  }
  function matcher(input,mode) {
    const q=input.trim(),fold=q.toLowerCase();
    if(mode==='regex') {
      const re=new RegExp(input,'i');
      return {find(line) {const m=re.exec(line);return m&&[m.index,m[0].length];}};
    }
    if(mode==='symbol') {
      const escaped=q.replace(/[.*+?^{}()|[\]\\$]/g,'\\$&');
      const re=new RegExp('(^|[^A-Za-z0-9_$])'+escaped+'(?=$|[^A-Za-z0-9_$])');
      return {terms:[fold],find(line) {const m=re.exec(line);return m&&[m.index+m[1].length,q.length];}};
    }
    if(mode==='fuzzy') {
      const short=fold.replace(/\s/g,'');
      return {find:(_,low)=>fuzzy(low,short)};
    }
    const terms=Array.from(new Set(fold.split(/\s+/)));
    return {terms,all:true,find:(_,low)=>{
      let best=null;
      for(const term of terms) {
        const pos=low.indexOf(term);
        if(pos>=0 && (!best || pos<best[0])) best=[pos,term.length];
      }
      return best;
    }};
  }
  function snippet(line,match) {
    const [start,len]=match;
    let from=Math.max(0,start-56),to=Math.min(line.length,Math.max(start+len+80,from+196));
    if(to-from>512) to=from+512;
    if(from && /[\uDC00-\uDFFF]/.test(line[from])) from--;
    if(to<line.length && /[\uDC00-\uDFFF]/.test(line[to])) to++;
    return {text:(from?'…':'')+line.slice(from,to)+(to<line.length?'…':''),column:start,
      mark:start-from+Number(from>0),width:len};
  }
  function makeBlock(raw,start,kind,state={},extra={}) {
    const text=raw.replace(/\r\n?/g,'\n'),fold=text.toLowerCase();
    const block={text,fold,start,kind,mask:smallMask(fold),...extra};
    if(kind==='document') {
      const types=new Map();
      let i=0;
      for(const line of text.split('\n')) {
        const type=lineKind(kind,line,state);
        if(type!==kind) types.set(i,type);
        i++;
      }
      block.types=types;
    }
    block.cost=2*(text.length+fold.length)+block.mask.byteLength+(block.boxes?.byteLength||0)+
      (block.types?.size||0)*40+(block.originals?.size||0)*384+192;
    return block;
  }
  function permitted(kind,filter) {
    return !filter || filter===kind || (filter==='pdf' && kind==='label') ||
      (filter==='document' && (kind==='graph'||kind==='register'));
  }
  class Collector {
    constructor(match,options,root) {
      this.match=match;
      this.filter=options.filter||'';
      this.offset=Math.max(0,options.offset||0);
      this.size=Math.max(1,options.limit||80);
      this.result={root,files:[],total:0,offset:this.offset,limit:this.size,matchedFiles:0,
        filesScanned:0,skippedFiles:0,updated:0,reused:0,categories:{},truncated:false};
    }
    begin(file) {
      this.group={name:basename(file.path),path:file.path,matches:[],total:0};
      this.seen=new Set();
      this.categories={};
    }
    push(kind,build) {
      if(!permitted(kind,this.filter)) return;
      const at=this.result.total+this.group.total++;
      this.categories[kind]=(this.categories[kind]||0)+1;
      if(at>=this.offset&&at<this.offset+this.size) this.group.matches.push({kind,...build()});
    }
    consume(block) {
      const {match}=this;
      if(match.terms && !match.terms.some(term=>mayContain(block.mask,term))) return;
      if(match.all) {
        let present=false;
        for(const term of match.terms) if(block.fold.includes(term)) {present=true;this.seen.add(term);}
        if(!present) return;
      }
      const lines=block.text.split('\n'),fold=block.fold.split('\n');
      for(let i=0;i<lines.length;i++) {
        const m=match.find(lines[i],fold[i]);
        if(!m) continue;
        const kind=block.types?.get(i)||block.kind;
        this.push(kind,()=>{
          const hit={line:block.start+i,...snippet(lines[i],m)};
          if(block.page) {
            hit.page=block.page;
            hit.box=Array.from(block.boxes.subarray(i*4,i*4+4));
            hit.height=block.height;
            if(kind==='label') {
              // A corrected caption is searchable. The PDF still contains
              // its original glyphs and shares the original page coordinates.
              hit.labelText=block.originals?.get(i)||lines[i].trim();
              if(block.ocr) hit.ocr=true;
            }
          }
          return hit;
        });
      }
    }
    end() {
      const g=this.group;
      if(this.match.all && this.seen.size!==this.match.terms.length) {
        g.matches=[];g.total=0;this.categories={};
      }
      if(!g.total&&(!this.filter||this.filter==='file')) {
        const low=g.name.toLowerCase();
        const hit=this.match.find(g.name,low);
        if(hit && (!this.match.all||this.match.terms.every(t=>low.includes(t)))) {
          this.push('file',()=>({line:1,...snippet(g.name,hit)}));
        }
      }
      if(!g.total) return;
      this.result.matchedFiles++;
      this.result.total+=g.total;
      if(g.matches.length) this.result.files.push(g);
      for(const [kind,n] of Object.entries(this.categories)) {
        this.result.categories[kind]=(this.result.categories[kind]||0)+n;
      }
    }
  }
  class Engine {
    constructor(source,budget=BUDGET) {
      this.source=source;
      this.budget=budget;
      this.reset();
    }
    reset() {
      this.cache=new Map();this.cost=0;this.root='';
      this.filters=new Map();this.filterCost=0;
    }
    forget(path) {
      const old=this.cache.get(path);
      if(old) {this.cost-=old.cost;this.cache.delete(path);}
      const info=this.filters.get(path);
      if(info) {this.filterCost-=info.cost;this.filters.delete(path);}
    }
    retainFilter(path,entry) {
      if(!entry.stamp || !entry.masks) return;
      const cost=entry.maskCost+256+2*path.length;
      if(cost>MASK_BUDGET) return;
      this.filters.set(path,{cost,masks:entry.masks,stamp:entry.stamp});
      this.filterCost+=cost;
      while(this.filterCost>MASK_BUDGET) this.forget(this.filters.keys().next().value);
    }
    remember(path,entry) {
      this.forget(path);
      if(entry.cost>this.budget) {this.retainFilter(path,entry);return;}
      this.cost+=entry.cost;
      this.cache.set(path,entry);
      while(this.cost>this.budget && this.cache.size) {
        const [name,evicted]=this.cache.entries().next().value;
        this.forget(name);this.retainFilter(name,evicted);
      }
    }
    async query(snapshot,options,ctx) {
      if(this.root!==snapshot.root) {this.reset();this.root=snapshot.root;}
      const current=new Set(snapshot.files.map(f=>f.path));
      for(const path of this.cache.keys()) if(!current.has(path)) this.forget(path);
      for(const path of this.filters.keys()) if(!current.has(path)) this.forget(path);
      const run=new Collector(matcher(options.query,options.mode),options,snapshot.root);
      const result=run.result;
      result.skippedFiles=snapshot.skipped||0;
      const text=[],pdfs=[];
      for(const file of snapshot.files) {
        file.kind=kindOf(file.path);
        if(!eligible(file.kind,options.filter)) continue;
        if(file.kind==='pdf' && options.includePdf===false) continue;
        (file.kind==='pdf'?pdfs:text).push(file);
      }
      const filename=options.filter==='file';
      const cached=file=>{
        if(!file.stamp) return null;
        const entry=this.cache.get(file.path);
        if(entry?.stamp===file.stamp) return entry;
        const info=this.filters.get(file.path);
        if(info && info.stamp===file.stamp && run.match.terms?.some(
            term=>!info.masks.some(mask=>mayContain(mask,term)))) return {negative:true};
        return null;
      };
      const visit=async(file,supplied,cachedEntry)=>{
        ctx.check();
        run.begin(file);
        result.filesScanned++;
        try {
          if(filename) {run.end();return;}
          if(cachedEntry) {
            result.reused++;
            if(!cachedEntry.negative) {
              this.remember(file.path,cachedEntry);
              for(const b of cachedEntry.blocks) run.consume(b);
            }
          } else {
            this.forget(file.path);
            const entry={cost:0,blocks:[],stamp:file.stamp,masks:[],maskCost:0};
            const consume=block=>{
              ctx.check();run.consume(block);
              entry.cost+=block.cost;
              entry.maskCost+=block.mask.byteLength+32;
              if(entry.maskCost>MASK_BUDGET) entry.masks=null;
              else entry.masks.push(block.mask);
              if(entry.cost<=this.budget) entry.blocks.push(block);
              else if(entry.blocks.length) entry.blocks=[];
            };
            if(supplied!=null) {
              if(supplied.includes('\0')) throw Error('binary file');
              consume(makeBlock(supplied,1,file.kind));
            } else if(file.kind==='pdf') await this.source.pdf(file,consume,ctx);
            else await this.source.stream(file,consume,ctx);
            this.remember(file.path,entry);
            result.updated++;
          }
          run.end();
        } catch(error) {
          if(error.name==='AbortError') throw error;
          result.skippedFiles++;
          if(!result.failure) result.failure=String(error.message||error).slice(0,160);
        }
      };
      const total=text.length+pdfs.length;
      let cursor=0;
      while(cursor<text.length) {
        // Pin this batch. A large new entry may evict a hit between planning
        // and consumption; a hit must never turn into an unread file.
        const first=cursor,pending=[],pinned=new Map();
        let bytes=0;
        while(cursor<text.length && cursor-first<192) {
          const f=text[cursor];
          const hit=cached(f);
          if(hit) pinned.set(f.path,hit);
          if(!filename && !hit && f.bytes<=BATCH && f.overlay==null) {
            if(bytes+f.bytes>BATCH && pending.length) break;
            pending.push(f);bytes+=f.bytes;
          }
          cursor++;
        }
        ctx.check();
        const batch=pending.length?await this.source.batch(pending,ctx):new Map();
        for(let i=first;i<cursor;i++) await visit(text[i],text[i].overlay??batch.get(text[i].path),pinned.get(text[i].path));
        await ctx.progress(result,total);
      }
      if(pdfs.length && text.length) await ctx.progress(result,total,true);
      for(const file of pdfs) {
        await visit(file,null,cached(file));
        await ctx.progress(result,total);
      }
      result.indexBytes=this.cost+this.filterCost;
      return result;
    }
  }
  return {Engine,makeBlock,kindOf,matcher,smallMask,mayContain,names};
});
