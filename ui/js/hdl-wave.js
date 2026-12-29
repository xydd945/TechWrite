/* HDL port semantics, bit order and virtual signal geometry.
   Samples store bit zero first. Text entered by a human is MSB first. */
(function (root) {
  'use strict';
  const HEIGHT={bit:20,bus:24,analog:28}, TOP=20, BOTTOM=8;
  const CLOCK=/(?:^|_)(?:clk|clock|ck)(?:_i|_in)?$/i;
  const RESET=/(?:^|_)(?:[as]?rst|[as]?reset|nrst|nreset|por)(?:_?[nb])?(?:_i|_in)?$/i;
  const LOW=/(?:^|_)n(?:rst|reset)$|(?:rst|reset|por)_?[nb]$/i;

  function oneBit(s) { return s.dir==='in' && s.bits===1; }
  function select(signals,kind,choice) {
    const match=kind==='clock'?CLOCK:RESET;
    if (choice==='@none') return {index:-1,reason:'disabled'};
    let index=-1;
    for(let i=0;i<signals.length;i++){
      const signal=signals[i];
      if(!oneBit(signal)) continue;
      if(choice ? signal.name!==choice : !match.test(signal.name)) continue;
      if(index>=0) return {index:-1,reason:'ambiguous'};
      index=i;
    }
    return {index,reason:index<0?'missing':choice?'explicit':'auto'};
  }
  function activeLow(name,polarity) {
    if(polarity==='low'||polarity==='high') return polarity==='low';
    return LOW.test(name.replace(/_(i|in)$/i,''));
  }

  function busText(bits,radix) {
    if (!bits?.length) return 'x';
    let text='';
    for(let i=bits.length-1;i>=0;i--) {
      const bit=bits[i];
      if(bit!==0 && bit!==1) return 'x';
      text+=bit;
    }
    if(radix==='bin') return text;
    const value=BigInt('0b'+text);
    if(radix==='signed') return BigInt.asIntN(bits.length,value).toString();
    if(radix==='dec') return value.toString();
    return value.toString(16).padStart(Math.ceil(bits.length/4),'0');
  }

  // The recurrence is bounded even for a bus wider than a Number exponent.
  function analogNorm(bits,radix) {
    if (!bits?.length) return null;
    let value=0;
    for (const bit of bits) {
      if (bit!==0 && bit!==1) return null;
      value=(value+bit)/2;
    }
    if(radix==='signed') return value+(bits[bits.length-1]?-0.5:0.5);
    return value/(1-2**-bits.length);
  }

  function parseDrive(raw,width) {
    if (!Number.isSafeInteger(width) || width<1) throw Error('端口位宽无效');
    const text=String(raw).trim().toLowerCase().replace(/_/g,'');
    if(!/^(?:0b[01]+|0x[0-9a-f]+|-?[0-9]+)$/.test(text)) throw Error('请输入整数、0b 二进制或 0x 十六进制');
    const value=BigInt(text), n=BigInt(width);
    if(value<-(1n<<(n-1n)) || value>=(1n<<n)) throw Error('数值超出 '+width+' 位端口的范围');
    return BigInt.asUintN(width,value).toString(2).padStart(width,'0').split('').reverse().map(Number);
  }

  // A group holds the position of the entire port, even for an expanded
  // thousand-bit bus. Only rows in the requested window are materialized.
  function layout(signals,opts,withInputs,filter,indices) {
    const groups=[];
    let y=TOP, rows=0;
    const needle=(filter||'').trim().toLowerCase();
    const length=indices?indices.length:signals.length;
    for(let p=0;p<length;p++) {
      const i=indices?indices[p]:p;
      const s=signals[i], o=opts[s.name]||{};
      if(o.hidden || (s.dir==='in'&&!withInputs) ||
          (needle && !s.name.toLowerCase().includes(needle))) continue;
      const kind=s.bits>1 && o.bus ? (o.analog?'analog':'bus') : 'bit';
      const count=kind==='bit'?s.bits:1, step=Number.isFinite(o.height)?Math.max(18,Math.min(240,o.height)):HEIGHT[kind];
      const bottom=y+count*step;
      groups.push({sig:i,signal:s,kind,count,step,radix:o.radix||'hex',top:y,bottom});
      rows+=count;
      y=bottom;
    }
    return {groups,rows,height:y+BOTTOM};
  }
  function lowerBound(groups,top) {
    let lo=0,hi=groups.length;
    while(lo<hi){
      const m=(lo+hi)>>>1;
      if(groups[m].bottom<=top)lo=m+1;
      else hi=m;
    }
    return lo;
  }
  function rows(model,from=0,to=Infinity) {
    const list=[], groups=model.groups;
    for(let i=lowerBound(groups,from);i<groups.length;i++){
      const g=groups[i], s=g.signal;
      if(g.top>=to)break;
      const first=Math.max(0,Math.floor((from-g.top)/g.step));
      const end=Math.min(g.count,Math.ceil((to-g.top)/g.step));
      for(let b=first;b<end;b++){
        const single=g.kind==='bit', expanded=single && s.bits>1;
        const lane={sig:g.sig,kind:g.kind,bits:single?1:s.bits,radix:single?'bin':g.radix,
          name:expanded?s.name+'['+b+']':s.name};
        if(single)lane.bit=expanded?b:-1;
        const top=g.top+b*g.step;
        list.push({lane,top,bottom:top+g.step});
      }
    }
    return list;
  }
  function hit(model,y) {
    return y<TOP?null:rows(model,y,y+1)[0]?.lane||null;
  }
  // Scale the hexagon along with its lane, including on the comparison canvas.
  const busHalf=height=>Math.max(5,height*.5-Math.min(9,height*.25));
  const resizeHeight=(height,delta)=>Math.max(18,Math.min(240,height-6*Math.sign(delta)));
  // Both the SVG viewer and the comparison canvas use the time window
  // and plot bounds from pointerdown. Drag feedback never reads new samples.
  function boxZoom(event,{host,container=host,left,width,top,height,view,format,commit,tap,done}){
    const doc=host.ownerDocument,win=doc.defaultView;
    let box=container.querySelector('.hdl-wave-sel');
    if(!box){
      box=doc.createElement('div');
      box.className='hdl-wave-sel';box.setAttribute('aria-hidden','true');
      container.appendChild(box);
    }
    box.hidden=true;
    const local=left-container.getBoundingClientRect().left;
    const scroll=container.scrollTop;
    box.style.top=top+scroll+'px';
    box.style.height=height+'px';
    const x=ev=>Math.max(0,Math.min(width,ev.clientX-left));
    const start=x(event),pointer=event.pointerId;
    let moved=false,finished=false;
    event.preventDefault();
    try{host.setPointerCapture(pointer);}catch{}
    function move(ev){
      if(ev.pointerId!==pointer)return;
      const end=x(ev),distance=Math.abs(end-start);
      if(distance<6){box.hidden=true;return;}
      moved=true;
      const first=Math.min(start,end);
      box.style.left=local+first+'px';
      box.style.width=distance+'px';
      box.dataset.duration='Δ '+format((view.b-view.a)*distance/width);
      box.style.setProperty('--sel-label',Math.max(60-first,Math.min(distance/2,width-first-60))+'px');
      box.hidden=false;
    }
    function finish(ev){
      if(finished||(ev?.pointerId!==undefined&&ev.pointerId!==pointer))return;
      finished=true;
      host.removeEventListener('pointermove',move);
      for(const type of ['pointerup','pointercancel','lostpointercapture'])host.removeEventListener(type,finish);
      win.removeEventListener('keydown',escape,true);
      win.removeEventListener('blur',cancel);
      box.hidden=true;
      try{host.releasePointerCapture(pointer);}catch{}
      done();
      if(ev?.type!=='pointerup')return;
      const end=x(ev);
      if(Math.abs(end-start)>=6)commit(Math.min(start,end)/width,Math.max(start,end)/width);
      else if(!moved&&Math.abs(ev.clientY-event.clientY)<6)tap(ev);
    }
    function cancel(){finish();}
    function escape(e){
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();cancel();}
    }
    host.addEventListener('pointermove',move);
    for(const type of ['pointerup','pointercancel','lostpointercapture'])host.addEventListener(type,finish);
    win.addEventListener('keydown',escape,true);
    win.addEventListener('blur',cancel);
    return cancel;
  }
  // Decide by gesture, never by hit column, panel density or overflow.
  function wheel(event){
    const x=event.deltaX||0,y=event.deltaY||0;
    const delta=Math.abs(x)>Math.abs(y)?x:y;
    if(!delta)return {kind:'none',delta:0};
    if(event.ctrlKey)return {kind:'zoom',delta:y||x};
    if(event.shiftKey&&!event.altKey)return {kind:'shift',delta};
    if(event.altKey||Math.abs(x)>Math.abs(y))return {kind:'pan',delta};
    return {kind:'scroll',delta:y};
  }
  // Share the same speculative lane budget between the primary SVG viewer
  // and independent comparison canvases. Never discard a required lane.
  function signalBand(ids,candidates,loaded,height,pixels,span){
    const seen=new Set(ids);
    const limit=Math.min(4096,ids.length+Math.min(192,Math.max(12,Math.ceil(height*2/18))));
    const samples=Math.min(4*pixels+2,span+2);
    let spare=6*1024*1024,refresh=false;
    candidates.sort((a,b)=>a.distance-b.distance);
    for(const {signal,distance} of candidates){
      const id=signal?.id;
      if(!Number.isInteger(id)||seen.has(id)||signal.dir==='derived')continue;
      const bytes=samples*(16+Math.ceil(signal.bits/4));
      if(bytes>spare)continue;
      seen.add(id);spare-=bytes;
      if(!loaded?.has(id)&&distance<height*.6)refresh=true;
      if(seen.size>=limit)break;
    }
    return {ids:[...seen],refresh};
  }
  const api={signalBand,wheel,boxZoom,TOP,BOTTOM,HEIGHT,busHalf,resizeHeight,oneBit,select,activeLow,busText,analogNorm,parseDrive,layout,rows,hit};
  if(typeof module==='object' && module.exports) module.exports=api;
  else (root.SF=root.SF||{}).hdlWave=api;
})(globalThis);
