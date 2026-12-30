/* One independent pair of canvas layers per viewport. No mutation of editor
   text or native selections while following, dragging or previewing. */
(function(SF){
  'use strict';
  const {el,read,save}=SF.lab,draw=SF.overviewDraw;
  const key='document.map.v1',prefs={map:true,ruler:true,auto:true,style:'blocks',widths:{},...read(key,{})};
  const views=new Set();
  let avoidFrame=0;
  function avoid(){
    if(!avoidFrame)avoidFrame=requestAnimationFrame(()=>{avoidFrame=0;SF.orb?.place?.()});
  }
  function clearance(doc,x,y,w,h){
    let left=x;
    for(const rail of views){
      if(!rail.visible||rail.node.ownerDocument!==doc)continue;
      const box=rail.node.getBoundingClientRect();
      if(box.width&&box.top<y+h&&box.bottom>y&&box.right>x&&box.left<x+w)
        left=Math.min(left,Math.max(0,box.left-w-5));
    }
    return left;
  }
  const stats={paint:0,partial:0,markers:0,viewport:0};
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const names={blocks:'色块',chars:'字符',structure:'结构'};
  function change(name,value){
    if(name==='auto'&&value)prefs.widths={};
    prefs[name]=value;save(key,prefs);
    for(const rail of views)rail.configure(true);
    if(name==='ruler')SF.overview?.rulerChanged();
  }
  function actions(){
    return [
      {id:'map-visible',label:'全局缩略图',glyph:'figures',check:prefs.map,run:()=>change('map',!prefs.map)},
      {id:'map-ruler',label:'概览标尺',glyph:'outline',check:prefs.ruler,run:()=>change('ruler',!prefs.ruler)},
      {id:'map-style',label:'缩略图样式',glyph:'tune',sub:()=>Object.entries(names).map(([value,label])=>({
        id:'map-'+value,label,check:prefs.style===value,run:()=>change('style',value)
      }))},
      {id:'map-auto',label:'按面板宽度自动适配',check:prefs.auto,run:()=>change('auto',!prefs.auto)},
      {id:'map-reset',label:'恢复缩略图宽度',run:()=>{prefs.widths={};change('auto',true)}}
    ];
  }
  class Rail{
    constructor(name,host,scroller,source,sticky=false){
      this.name=name;this.host=host;this.source=source;this.scroll=scroller;
      this.height=this.width=this.rulerWidth=0;this.hits=[];this.dpr=1;this.style=prefs.style;
      this.running=true;
      this.node=el('aside','dw-overview');this.node.dataset.rail=name;
      this.node.setAttribute('aria-label','文档全局预览');this.node.dataset.ownContextMenu='';
      this.canvas=el('canvas','map-code');this.canvas.setAttribute('aria-label','全局缩略图');
      this.ruler=el('canvas','map-ruler');this.ruler.setAttribute('aria-label','概览标尺');
      this.viewport=el('div','map-viewport');this.cursor=el('i','map-cursor');
      this.grip=el('div','map-grip');this.grip.setAttribute('role','separator');
      this.grip.setAttribute('aria-orientation','vertical');this.grip.setAttribute('aria-label','调整缩略图宽度');
      this.grip.tabIndex=0;
      this.node.append(this.canvas,this.viewport,this.cursor,this.ruler,this.grip);
      if(sticky){
        this.slot=el('div','map-slot');this.slot.append(this.node);host.prepend(this.slot);
      }else host.append(this.node);
      this.events();
      this.onScroll=()=>this.move();
      scroller.addEventListener('scroll',this.onScroll,{passive:true});
      this.observer=window.ResizeObserver?new ResizeObserver(()=>this.configure()):null;
      this.observer?.observe(host);
      views.add(this);this.configure(true);
    }
    configure(force=false){
      if(!this.running)return;
      const w=this.host.clientWidth,h=this.host.clientHeight;
      const width=prefs.map?Math.min(Math.max(0,w-100),prefs.widths[this.name]||(prefs.auto?(w>=1000?100:w>=700?64:w>=450?32:0):100)):0;
      const ruler=prefs.ruler&&w>10?12:0;
      const visible=!!(w&&h&&(width||ruler)&&!this.host.ownerDocument.hidden&&this.host.getClientRects().length);
      const dpr=clamp(this.host.ownerDocument.defaultView?.devicePixelRatio||1,1,3);
      const changed=this.width!==width||this.rulerWidth!==ruler||this.height!==h||this.visible!==visible||this.dpr!==dpr;
      if(!force&&!changed&&!this.pending)return;
      this.visible=visible;this.width=width;this.rulerWidth=ruler;this.height=h;this.dpr=dpr;this.style=prefs.style;
      if(!ruler)this.hits=[];
      this.node.hidden=!visible;this.grip.hidden=!width;this.canvas.hidden=!width;this.ruler.hidden=!ruler;
      this.node.dataset.style=this.style;
      // Leave room for the borderless window's east resize handle.
      const span=visible?width+ruler+4:0;
      this.host.style.setProperty('--map-width',span+'px');
      this.node.style.setProperty('--map-code',width+'px');
      this.node.style.setProperty('--map-ruler',ruler+'px');
      this.node.style.height=h+'px';
      this.grip.setAttribute('aria-valuenow',String(width));
      if(changed)avoid();
      if(!visible){this.hidePreview();return}
      if(force||changed)this.source.reflow?.();
      this.invalidate();
    }
    span(){
      const lines=this.source.count();
      return !this.width?this.height:Math.min(this.height,Math.max(1,lines*3.5));
    }
    invalidate(range){
      this.pending=true;
      if(!this.visible||!this.running||this.paintFrame){
        if(this.paintFrame)this.partial=null;
        return;
      }
      this.partial=range;
      this.paintFrame=requestAnimationFrame(()=>{
        this.paintFrame=0;
        if(!this.running||!this.visible||!this.host.isConnected||!this.host.getClientRects().length)return;
        this.pending=false;
        if(this.width){
          draw.paint(this,this.partial);stats.paint++;
          if(this.partial)stats.partial++;
        }
        this.mark();this.move();
      });
    }
    mark(){
      if(!this.running||!this.visible||!this.rulerWidth||this.markFrame)return;
      this.markFrame=requestAnimationFrame(()=>{
        this.markFrame=0;
        if(this.running&&this.visible&&this.rulerWidth){draw.markers(this);stats.markers++}
      });
    }
    move(){
      if(!this.visible||!this.running||this.frame)return;
      this.frame=requestAnimationFrame(()=>{
        this.frame=0;if(!this.visible||!this.running)return;
        const [first,last]=this.source.viewport();
        const span=this.span(),length=Math.max(1,this.source.count());
        const size=Math.min(span,Math.max(8,span*(last-first)/length));
        const top=clamp(first*span/length,0,span-size);
        this.box={top,size};
        this.viewport.style.transform='translate3d(0,'+top+'px,0)';
        this.viewport.style.height=size+'px';
        this.viewport.hidden=!this.width||!this.source.count();
        const caret=this.source.caret?.();
        this.cursor.hidden=caret==null;
        if(caret!=null)this.cursor.style.transform='translateY('+Math.min(this.height-2,span*caret/length)+'px)';
        stats.viewport++;
      });
    }
    at(e){
      const box=this.node.getBoundingClientRect();
      const y=clamp((e.clientY-box.top)*this.height/box.height,0,this.span());
      const x=(e.clientX-box.left)*(this.width+this.rulerWidth)/box.width;
      const n=this.source.count();
      let line=clamp(Math.floor(n*y/this.span()),0,Math.max(0,n-1)),mark;
      if(this.rulerWidth&&x>=this.width){
        const lane=Math.floor((x-this.width)*4/this.rulerWidth);
        let best=Infinity;
        for(const hit of this.hits){
          const end=hit.mark.end,lo=hit.y,hi=end!=null?(end+1)*this.span()/n:lo+1;
          const delta=y<lo?lo-y:y>hi?y-hi:0;
          const score=delta+Math.abs(lane-hit.lane)*1.5;
          if(delta<=4&&score<best){mark=hit.mark;best=score}
        }
        if(mark)line=mark.line;
      }
      return {x,y,line,mark};
    }
    hidePreview(){
      clearTimeout(this.timer);this.timer=0;this.tip?.remove();this.tip=null;
    }
    preview(e){
      if(this.drag||!this.source.count()||e.target===this.grip||e.buttons)return;
      const hit=this.at(e);
      this.lastHit=hit;
      if(this.timer&&!this.tip)return;
      const show=()=>{
        if(!this.running||!this.visible)return;
        const {mark,line,y}=this.lastHit,doc=this.node.ownerDocument;
        const tip=this.tip||el('div','map-peek');this.tip=tip;
        const title=el('div','map-peek-top');
        title.textContent=(mark?draw.kinds[mark.kind][0]+'  ·  ':'')+'第 '+(line+1)+(this.source.domIndex?' 块':' 行');
        if(mark)title.style.color=draw.kinds[mark.kind][1];
        tip.replaceChildren(title);
        if(mark?.message)tip.append(el('div','map-peek-note',String(mark.message).slice(0,200)));
        for(let n=Math.max(0,line-3);n<Math.min(this.source.count(),line+4);n++){
          const row=el('div',n===line?'current':'');
          row.append(el('small','',String(n+1)),el('code','',this.source.text(n,152)));
          tip.append(row);
        }
        if(!tip.isConnected)doc.body.append(tip);
        const box=this.node.getBoundingClientRect();
        const left=box.left-tip.offsetWidth-9;
        tip.style.left=clamp(left>0?left:box.right+9,6,doc.documentElement.clientWidth-tip.offsetWidth-6)+'px';
        tip.style.top=clamp(box.top+y-tip.offsetHeight/2,6,doc.documentElement.clientHeight-tip.offsetHeight-6)+'px';
      };
      if(this.tip){
        if(!this.tipFrame)this.tipFrame=requestAnimationFrame(()=>{this.tipFrame=0;if(this.tip)show()});
      }else this.timer=setTimeout(()=>{this.timer=0;show()},230);
    }
    resize(width){
      prefs.widths[this.name]=Math.round(clamp(width,24,270));this.configure(true);
    }
    context(e){
      e.preventDefault();e.stopPropagation();this.hidePreview();
      const point=this.at(e);
      const root=el('div','dw-menu');
      this.node.ownerDocument.body.append(root);
      const options=actions(),convert=i=>({id:i.id,label:i.label,glyph:i.glyph,checked:i.check,action:i.run});
      const groups=[];
      if(this.source.toggleBookmark&&this.source.count()){
        groups.push({items:[{id:'rail-mark',label:this.source.hasBookmark(point.line)?'删除此行书签':'在此行添加书签',glyph:'pin',action:()=>{
          this.source.toggleBookmark(point.line);this.mark();
        }}]});
      }
      groups.push({title:'显示',items:[options[0],options[1],options[3]].map(convert)},
        {title:'缩略图样式',items:options[2].sub().map(convert)},{items:[convert(options[4])]});
      SF.actionMenu.show({root,trigger:this.node,x:e.clientX,y:e.clientY,zone:'document-map',groups,onClose:()=>root.remove()});
    }
    events(){
      const node=this.node;
      node.addEventListener('contextmenu',e=>this.context(e));
      node.addEventListener('pointerleave',()=>this.hidePreview());
      node.addEventListener('wheel',e=>{
        e.preventDefault();e.stopPropagation();this.hidePreview();
        const dy=e.deltaY*(e.deltaMode===1?22:e.deltaMode===2?this.height:1);
        if(this.source.wheel)this.source.wheel(dy);else this.scroll.scrollTop+=dy;
      },{passive:false});
      this.grip.addEventListener('keydown',e=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
        e.preventDefault();this.resize(e.key==='Home'?24:e.key==='End'?270:this.width+(e.key==='ArrowLeft'?8:-8));
        save(key,prefs);
      });
      this.grip.ondblclick=()=>{delete prefs.widths[this.name];save(key,prefs);this.configure(true)};
      node.addEventListener('pointerdown',e=>{
        if(e.button!==0)return;
        e.preventDefault();e.stopPropagation();this.hidePreview();
        const hit=this.at(e);
        this.drag={hit,x:e.clientX,y:e.clientY,resize:e.target===this.grip,initial:this.width,
          offset:this.box&&hit.y>=this.box.top&&hit.y<=this.box.top+this.box.size?hit.y-this.box.top:(this.box?.size||0)/2};
        (this.drag.resize?this.grip:node).setPointerCapture(e.pointerId);
      });
      const apply=()=>{
        this.motion=0;
        const p=this.drag;if(!p?.last)return;
        if(p.resize)this.resize(p.initial+p.x-p.last.clientX);
        else{
          const frac=clamp((this.at(p.last).y-p.offset)/Math.max(1,this.span()-(this.box?.size||0)),0,1);
          this.source.pan(frac);this.move();
        }
      };
      node.addEventListener('pointermove',e=>{
        const p=this.drag;
        if(!p){this.preview(e);return}
        if(!p.last&&Math.hypot(e.clientX-p.x,e.clientY-p.y)<3)return;
        p.last=e;
        if(!this.motion)this.motion=requestAnimationFrame(apply);
      });
      node.addEventListener('pointerup',e=>{
        const p=this.drag;if(!p)return;
        if(this.motion)cancelAnimationFrame(this.motion);
        if(p.last){p.last=e;apply()}
        this.drag=null;
        if(p.resize){if(p.last)save(key,prefs);return}
        if(!p.last&&this.source.count()){
          const {line,mark}=p.hit;this.source.go(line,mark);this.move();
        }
      });
      node.addEventListener('lostpointercapture',()=>{this.drag=null});
    }
    dispose(){
      if(!this.running)return;
      this.running=false;this.hidePreview();this.observer?.disconnect();
      for(const id of [this.frame,this.motion,this.paintFrame,this.markFrame,this.tipFrame])cancelAnimationFrame(id||0);
      this.scroll.removeEventListener('scroll',this.onScroll);
      (this.slot||this.node).remove();this.host.style.removeProperty('--map-width');
      this.source.dispose?.();views.delete(this);avoid();
    }
  }
  document.addEventListener('visibilitychange',()=>{for(const v of views)v.configure()});
  new MutationObserver(()=>{for(const v of views)v.invalidate()}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-vscode-theme','data-syntax']});
  SF.mapRail={Rail,prefs,actions,change,views,stats,clearance};
})(window.SF);
