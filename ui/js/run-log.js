// One ordered journal, multiple views. Keep stdout/stderr bytes unmodified.
// Each event owns its line breaks once, regardless of which task is visible.
(function(SF){
  'use strict';
  const {el,field,btn,row,download}=SF.lab;
  const jobs=new Map(),all=[],panels=new WeakMap();
  const height=21;
  let filterId='',sequence=0;
  function write(job,stream,text){
    if(!text)return;
    if(!jobs.has(job.id))jobs.set(job.id,{label:SF.basename(job.owner)+' · '+job.target+' · '+job.id.slice(0,6),events:[]});
    const event={id:job.id,stream,text,order:++sequence};
    all.push(event);jobs.get(job.id).events.push(event);
  }
  function filter(id){filterId=jobs.has(id)?id:''}
  const error=/(?:\b(?:fatal|error|failed|failure|UVM_(?:FATAL|ERROR))\b|错误|失败|致命)/i;
  const warning=/(?:\b(?:warn(?:ing)?|UVM_WARNING)\b|警告)/i;
  const summary=/^\s*(?:UVM_)?(?:ERROR|FATAL|WARNING)S?\s*[:=]\s*0\s*$|^\s*0 (?:errors?|warnings?)\b/i;
  function severity(s){
    if(summary.test(s))return 0;
    return error.test(s)?2:warning.test(s)?1:0;
  }
  // Bound single-frame work for a giant burst. An unfinished line continues
  // in the next block instead of counting network chunks as line breaks.
  function build(event){
    const {text}=event,first=event.next||0,last=Math.min(text.length,first+131072);
    const range=text.slice(first,last),ends=[],levels=[];
    let from=event.from||0;
    const endRow=end=>{
      ends.push(end);
      levels.push(severity(text.slice(from,end)));
      from=end;
    };
    for(let i=range.indexOf('\n');i>=0;i=range.indexOf('\n',i+1))endRow(first+i+1);
    if(last===text.length&&from<last)endRow(last);
    event.next=last;
    if(ends.length){
      (event.blocks||(event.blocks=[])).push({start:event.from||0,ends:Uint32Array.from(ends),levels:Uint8Array.from(levels)});
      event.from=from;
    }
  }
  class Rows{
    constructor(events){
      this.events=events;this.blocks=[];this.alarms=[];this.n=0;this.event=0;this.block=0;
    }
    more(){
      const until=performance.now()+3;
      while(this.event<this.events.length){
        const event=this.events[this.event];
        if(!event.blocks?.[this.block]&&event.next!==event.text.length)build(event);
        const block=event.blocks?.[this.block];
        if(block){
          const {levels}=block;
          this.blocks.push({line:this.n,event,block});
          for(let i=0;i<levels.length;i++){
            if(levels[i])this.alarms.push({line:this.n+i,kind:levels[i]===2?'error':'warning'});
          }
          this.n+=levels.length;this.block++;
        }
        if(event.next===event.text.length&&this.block===event.blocks.length){
          this.event++;this.block=0;
        }
        if(performance.now()>=until)break;
      }
      return this.event<this.events.length;
    }
    get(i,limit=Infinity){
      const {line,event,block}=this.blocks[SF.documentIndex.upper(this.blocks,i,b=>b.line)];
      const k=i-line,start=k===0?block.start:block.ends[k-1],end=block.ends[k];
      return {text:event.text.slice(start,Math.min(end,start+limit)).replace(/\r?\n$/,''),event,level:block.levels[k]};
    }
  }
  function detach(body){
    panels.get(body)?.dispose();panels.delete(body);
    body.classList.remove('mapped-log');
  }
  function mount(body,owner){
    const panel=el('div','run-console');panel.dataset.owner=owner;
    const select=field('筛选任务','',[]);select.classList.add('run-log-filter');
    const search=field('查找输出','',null,{type:'search',placeholder:'查找输出',spellcheck:false});
    const info=el('small','run-count');
    const area=el('div','run-viewport'),list=el('div','run-stream');
    let index,frame=0,timer=0,follow=true,task,rail,matches=[],scanned=0,active=-1,query='',pending=false;
    let pattern,notify,selected=-1,selectFirst=false,origin=0;
    function capture(){
      const [a,b]=visible();
      origin=active>=a&&active<b?active:Math.floor((a+b)/2);
    }
    const meta=()=>({count:matches.length,index:selected,pending:scanned<index.n&&!!query,scanned,total:index.n,unit:'行'});
    const virtual=SF.lab.virtual(list,i=>{
      const {event,text,level}=index.get(i),line=el('div','run-chunk');
      line.dataset.event=event.order;line.dataset.source=event.stream;line.dataset.task=event.id;
      if(level)line.dataset.level=level===2?'error':'warning';
      const name=jobs.get(event.id)?.label||'输出';
      const prefix=el('span','',name+'  '+event.stream);
      prefix.title=name+' · '+event.stream+' · #'+event.order;
      const pre=el('pre','',text);
      const hit=query&&pattern?.exec(text);
      if(hit){
        const end=hit.index+hit[0].length;
        pre.replaceChildren(text.slice(0,hit.index),el('mark','',hit[0]),text.slice(end));
      }
      line.append(prefix,pre);return line;
    },height);
    function go(i){
      if(i<0||i>=index.n)return;
      follow=false;active=i;virtual.select(i);rail?.move();status();
    }
    const back=btn('较早输出',null,()=>go(Math.max(0,Math.floor(visible()[0])-Math.max(1,Math.floor(list.clientHeight/height)-1))));
    const last=btn('实时',null,()=>{follow=true;active=-1;virtual.select(-1,false);tail();status()});
    const copy=btn('导出原始输出',null,()=>{
      download('DigWriter-log.txt',new Blob(index.events.map(e=>e.text),{type:'text/plain;charset=utf-8'}),'text/plain');
    });
    select.onchange=()=>{filter(select.value);render(body,owner,true)};
    function tail(){list.scrollTop=list.scrollHeight;virtual.refresh();rail?.move()}
    function status(){
      last.disabled=follow;last.setAttribute('aria-pressed',String(follow));
      back.disabled=list.scrollTop<1;
      info.textContent=(query?matches.length+' 处':index.n.toLocaleString()+' 行')+(pending||query&&scanned<index.n?' …':'');
    }
    function visible(){
      const h=list.clientHeight,span=Math.max(1,list.scrollHeight-h);
      const first=list.scrollTop/span*Math.max(0,index.n-h/height);
      return [first,Math.min(index.n,first+h/height)];
    }
    function scan(){
      clearTimeout(timer);
      if(!query)return;
      const end=performance.now()+4;
      while(scanned<index.n){
        if(pattern?.test(index.get(scanned).text))matches.push({line:scanned,kind:'search'});
        scanned++;
        if(scanned%128===0&&performance.now()>end)break;
      }
      if(selectFirst&&matches.length){
        let lo=0,hi=matches.length;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(matches[mid].line<origin)lo=mid+1;else hi=mid;
        }
        const nearest=lo>0&&(lo===matches.length||origin-matches[lo-1].line<matches[lo].line-origin)?lo-1:lo;
        // A later batch could still contain a closer hit. Keep the list
        // stationary until the nearest line is known.
        if(scanned>=index.n||scanned>origin+Math.abs(matches[nearest].line-origin)){
          selected=nearest;selectFirst=false;go(matches[nearest].line);
        }
      }
      status();notify?.(meta());
      if(scanned<index.n)timer=setTimeout(scan,0);
      else rail?.mark();
    }
    list.addEventListener('scroll',()=>{
      follow=list.scrollTop+list.clientHeight>=list.scrollHeight-2;
      status();
    },{passive:true});
    function runQuery(text,opts,first=false){
      query=text;scanned=0;matches=[];active=-1;selected=-1;selectFirst=first;
      const re=SF.find?.buildRegExp(text,opts);
      pattern=re?new RegExp(re.source,re.flags.replace('g','')):null;
      virtual.select(-1,false);virtual.refresh();scan();status();rail?.mark();
      return meta();
    }
    const step=n=>{
      if(matches.length){
        selectFirst=false;selected=(selected+n+matches.length)%matches.length;go(matches[selected].line);
      }
      return meta();
    };
    search.onfocus=capture;
    search.oninput=()=>runQuery(search.value,{},true);
    list.tabIndex=0;
    // The shared find controller must search the journal, not just the
    // handful of virtual rows currently mounted in the DOM.
    const stopFind=body.isConnected&&SF.find?.registerSurface?.(panel,()=>({
      el:panel,viewport:panel,kind:'log',canReplace:false,begin:capture,
      search:(text,opts)=>runQuery(text,opts,true),
      clear(){notify=null;runQuery(search.value,{})},
      next:()=>step(1),prev:()=>step(-1),onResults(fn){notify=fn},
      focus:()=>list.focus({preventScroll:true})
    }));
    search.onkeydown=e=>{
      if(e.key!=='Enter'||!matches.length)return;
      e.preventDefault();
      const next=e.shiftKey?matches.findLast(m=>m.line<active)||matches.at(-1):matches.find(m=>m.line>active)||matches[0];
      go(next.line);
    };
    area.append(list);panel.append(row(select,search,info,back,last,copy),area);
    body.classList.add('mapped-log');body.replaceChildren(panel);
    const source={
      count:()=>index.n,text:(i,limit)=>index.get(i,limit).text,
      metric(i){
        const {text,event}=index.get(i,200);
        return {indent:Math.max(0,text.search(/\S/)),length:text.length,kind:event.stream==='command'?SF.mapAnalysis.K.unit:SF.mapAnalysis.K.plain};
      },
      color(i){
        const {level,event}=index.get(i,0);
        return level===2?'#ee646e':level===1?'#ed9e4a':event.stream==='stderr'?'#c97983':'';
      },
      sample(a,b){
        if(!index.alarms.length)return a;
        const mark=index.alarms[SF.documentIndex.upper(index.alarms,b-1,m=>m.line)];
        return mark?.line>=a?mark.line:a;
      },
      viewport:visible,pan:f=>{list.scrollTop=f*Math.max(0,list.scrollHeight-list.clientHeight)},
      go,caret:()=>active<0?null:active,markers:()=>matches.length?index.alarms.concat(matches):index.alarms
    };
    function sync(nextTask,events,initialFollow){
      const reset=task!==nextTask||index?.events!==events;
      if(reset){
        task=nextTask;index=new Rows(events);follow=initialFollow;active=-1;
        matches=[];scanned=0;selected=-1;selectFirst=!!notify;origin=0;
      }
      if(select.options.length!==jobs.size+1)
        SF.lab.options(select,[['','全部任务'],...Array.from(jobs,([id,j])=>[id,j.label])]);
      select.value=task;
      if(!rail&&body.isConnected&&window.ResizeObserver&&window.CanvasRenderingContext2D&&SF.mapRail){
        rail=new SF.mapRail.Rail('log',area,list,source);
      }
      if(!reset&&index.event>=events.length)return;
      if(frame){cancelAnimationFrame(frame);frame=0}
      const before=index.n;
      pending=index.more();
      if(before!==index.n||reset){
        virtual.set(index.n,reset);
        if(follow)tail();
        if(query)scan();
        rail?.invalidate();
      }
      status();
      if(pending)frame=requestAnimationFrame(()=>{frame=0;sync(task,index.events,follow)});
    }
    return {panel,owner,sync,dispose(){
      if(stopFind)stopFind();
      rail?.dispose();virtual.dispose();clearTimeout(timer);cancelAnimationFrame(frame);
    }};
  }
  function render(body,owner,follow){
    let p=panels.get(body);
    if(!p||body.firstChild!==p.panel||p.owner!==owner){
      detach(body);p=mount(body,owner);panels.set(body,p);
    }
    p.sync(filterId,jobs.get(filterId)?.events||all,follow);
  }
  SF.runLog={write,render,detach,filter,has:()=>all.length>0};
})(window.SF);
