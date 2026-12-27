/* High-DPI map. Repaint only on projection, selection, theme or camera changes. */
(function (SF) {
  'use strict';
  SF.graphLens = function (canvas, hooks) {
    const ctx = canvas.getContext('2d');
    const view = { scale:1, x:0, y:0 };
    let graph, hovered, current, marked, drag, saved, handle, w=0, h=0, dpr=1;
    let hits = [], palette, fitScale, bounds, verticalMap=false, duration = 0;
    const type = SF.graphIndex.types;
    const limit = (x, min, max) => Math.max(min,Math.min(max,x));
    function theme() {
      const style = getComputedStyle(canvas);
      const val = (name, alt) => style.getPropertyValue('--'+name).trim() || alt;
      const accent = val('accent','#37ac98'), text = val('ink','#aaa');
      const green = val('term-green',accent), blue = val('term-blue','#5799f9');
      const muted = val('ink-3','#8999ab'), violet = val('term-purple','#9c7ede');
      const amber = val('term-ochre','#bd8539'), pink = val('term-red','#db786e');
      return { accent,text,muted,green,blue,amber,pink,violet,
        bg:val('paper','#192431'),border:val('line','#536579'),
        font:style.fontFamily, mono:val('font-mono','monospace'),
        edge:{ tree:green, cross:blue, explicit:amber, reference:violet, shared:pink, link:muted } };
    }
    function color(cell) {
      const n = cell.node, p = palette;
      if (n.missing) return p.pink;
      if (n.root) return p.accent;
      if (n.type === 'heading') return (n.headingLevel || n.level) === 1 ? p.blue : p.green;
      if (n.type === 'note' || n.type === 'anchor') return p.amber;
      if (n.type === 'cite' || n.type === 'url') return p.pink;
      return p.violet;
    }
    // Project the same stable coordinates top-down in narrow, tall panels.
    // A user-positioned camera keeps its orientation until the next fit.
    function mapX(c) {return verticalMap?c.y*3:c.x;}
    function mapY(c) {return verticalMap?c.x*.48:c.y;}
    function fit() {
      if (!bounds || !w || !h) return;
      const padX = w < 380 ? 16 : 34, padY = h < 200 ? 42 : 80;
      const dx=bounds.r-bounds.l,dy=bounds.b-bounds.t;
      const across=Math.min((w-padX)/(dx+190),(h-padY)/(dy+52),1.18);
      const down=Math.min((w-padX)/(dy*3+190),(h-padY)/(dx*.48+52),1.18);
      verticalMap=down>1.18*across;
      fitScale=Math.max(.001,verticalMap?down:across);
      view.scale=fitScale;
      const center={x:(bounds.l+bounds.r)*.5,y:(bounds.t+bounds.b)*.5};
      view.x=w/2-mapX(center)*fitScale;
      view.y=h/2-mapY(center)*fitScale-(h<200?15:0);
      save(true);
      request();
    }
    function save(fitted=false) {
      saved = { fitted, scale:view.scale, dx:(view.x-w/2)/view.scale, dy:(view.y-h/2)/view.scale };
    }
    // The backing store must not be reallocated on every split movement.
    // Retain the same pixels and pick up the final CSS size on release.
    let pending=false, retry=0;
    function resume() {
      if (!pending) return;
      pending=false;
      clearTimeout(retry); retry=0;
      resize();
      request();
    }
    function suspended() {
      if (hooks.visible?.()===false) return true;
      const cl=document.body.classList;
      if (!cl.contains('sash-dragging') && !cl.contains('window-resizing') && !cl.contains('dock-dragging')) return false;
      pending=true;
      if (!retry) retry=setTimeout(resume,150);
      return true;
    }
    document.addEventListener('sf:sash-drag-end',resume);
    function resize() {
      if (suspended()) return;
      if (!canvas.offsetWidth || !canvas.offsetHeight) return;
      const ratio = window.devicePixelRatio || 1;
      if (w === canvas.clientWidth && h === canvas.clientHeight && ratio === dpr) return;
      w = canvas.clientWidth; h = canvas.clientHeight; dpr = ratio;
      canvas.width = Math.round(w*dpr);
      canvas.height = Math.round(h*dpr);
      const old=saved;
      if (!old || old.fitted) fit();
      else if (bounds) {
        view.scale = old.scale;
        view.x = w/2 + old.dx * old.scale;
        view.y = h/2 + old.dy * old.scale;
        save();
        request();
      }
    }
    function scene(next, keep) {
      const fitted = !saved || saved.fitted;
      if (hovered) hooks.hover?.(null);
      graph = next;
      hovered = null;
      bounds = null;
      for (const c of graph.cells) {
        if (!bounds) bounds = { l:Infinity, r:-Infinity, t:Infinity, b:-Infinity };
        bounds.l = Math.min(bounds.l, c.x);
        bounds.r = Math.max(bounds.r, c.x);
        bounds.t = Math.min(bounds.t, c.y);
        bounds.b = Math.max(bounds.b, c.y);
      }
      if (!keep) saved = null;
      resize();
      if (!keep || !saved || fitted) fit();
      request();
    }
    function focus(c) {
      if (!c) return;
      view.scale = Math.min(2.2,Math.max(view.scale,.97));
      view.x = w/2 - mapX(c) * view.scale;
      view.y = h/2 - mapY(c) * view.scale;
      save();
      request();
    }
    function zoom(factor, x=w/2, y=h/2) {
      const k = limit(view.scale * factor, Math.min(fitScale || .1,.15)*.6, 4.5)/view.scale;
      view.x = x - (x - view.x)*k;
      view.y = y - (y - view.y)*k;
      view.scale *= k;
      save();
      request();
    }
    function crop(label, max) {
      label = label.replace(/\s+/g, ' ');
      if (ctx.measureText(label).width <= max) return label;
      const chars = Array.from(label);
      let a=0, b=chars.length;
      while (a+1<b) {
        const m = (a+b)>>1;
        if (ctx.measureText(chars.slice(0,m).join('') + '…').width <= max) a=m;
        else b=m;
      }
      return chars.slice(0,a).join('') + '…';
    }
    function box(x,y,width,height,r) {
      ctx.beginPath();
      ctx.roundRect(x,y,width,height,r);
    }
    function disk(x,y,r,fill) {
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
    }
    function route(link,strong,dim,labels) {
      const a=link.a,b=link.b,s=view.scale;
      const dx=b.sx-a.sx,dy=b.sy-a.sy,vertical=verticalMap?Math.abs(dy)>2:Math.abs(dx)<2;
      const sign=Math.sign(vertical?dy:dx)||1;
      const ax=a.sx+(vertical?0:sign*a.hw),ay=a.sy+(vertical?sign*a.hh:0);
      const bx=b.sx-(vertical?0:sign*b.hw),by=b.sy-(vertical?sign*b.hh:0);
      if(Math.max(ax,bx)<-96 || Math.min(ax,bx)>w+96 || Math.max(ay,by)<-8 || Math.min(ay,by)>h+8) return;
      const ink=palette.edge[link.kind]||palette.muted;
      const turn=vertical && !verticalMap && Math.abs(dy)>100*s ? Math.min(96,Math.abs(dy)*.35) : 0;
      const bend=vertical ? turn : (bx-ax)*.5;
      const rise=vertical ? (by-ay)*.42 : 0;
      const cx=vertical?bx+turn:bx-bend,cy=by-rise;
      const k=limit(Math.sqrt(s),.6,1.45);
      ctx.save();
      ctx.globalAlpha=strong?1:dim ? .12:graph.links.length>60 ? .36:.7;
      ctx.lineWidth=limit((strong?2.1:1.35)*k+Math.log2(link.count)*.3,.8,4);
      ctx.strokeStyle=ink;
      if(link.kind!=='tree') ctx.setLineDash(link.kind==='cross'?[5*k,4*k]:[2*k,3*k]);
      ctx.beginPath();ctx.moveTo(ax,ay);
      // Keep long diagonal references in the gutter at intermediate levels.
      if (verticalMap && Math.abs(dy)>210*s && Math.abs(dx)>180*s) {
        const mid=(ax+bx)/2, shoulder=sign*48*s;
        ctx.bezierCurveTo(ax,ay+shoulder*.65,mid,ay+shoulder*.35,mid,ay+shoulder);
        ctx.lineTo(mid,by-shoulder);
        ctx.bezierCurveTo(mid,by-shoulder*.35,bx,by-shoulder*.65,bx,by);
      } else ctx.bezierCurveTo(ax+bend,ay+rise,cx,cy,bx,by);
      ctx.stroke();
      ctx.setLineDash([]);
      if(s>.3 || strong) {
        const angle=Math.atan2(by-cy,bx-cx);
        if(link.kind!=='tree' || graph.tracing || strong)
          SF.graphStyle.arrow(ctx,bx-Math.cos(angle),by-Math.sin(angle),angle,7*k);
        else SF.graphStyle.port(ctx,bx,by,2.7*k,ink,palette.bg);
        SF.graphStyle.port(ctx,ax,ay,2.7*k,ink,palette.bg);
      }
      ctx.restore();
      const x=(ax+bx)/2+turn*.75,y=(ay+by)/2;
      if(graph.tracing && s>.52) labels.push({x,y,text:SF.graphIndex.kinds[link.kind]||'连接',ink});
      else if(link.count>1 && (strong || (!dim && graph.links.length<20)) && s>.57)
        labels.push({x,y,text:'×'+link.count,ink});
    }
    function paintCell(c,selected,direct,dim) {
      const x=c.sx,y=c.sy,hw=c.hw,hh=c.hh;
      if(x+hw<-2 || x-hw>w+2 || y+hh<0 || y-hh>h) return;
      const p=palette,tone=color(c),n=c.node;
      const alpha=dim && !selected ? .52:1;
      ctx.save();
      ctx.globalAlpha=alpha;
      if(hw<22) {
        const r=Math.max(2,hh);
        disk(x,y,r,tone);
        if(selected){ctx.strokeStyle=p.text;ctx.lineWidth=1.4;ctx.stroke();}
        ctx.restore();return;
      }
      const wide=hw>=76,size=limit(hw/6.9,10,20),r=limit(hh*.4,4,15);
      if(selected) {
        box(x-hw-4,y-hh-4,hw*2+8,hh*2+8,r+4);
        ctx.fillStyle=tone;ctx.globalAlpha=.16;ctx.fill();
        ctx.globalAlpha=alpha;
      }
      box(x-hw,y-hh,hw*2,hh*2,r);
      ctx.fillStyle=p.bg;ctx.fill();
      ctx.fillStyle=tone;ctx.globalAlpha=alpha*(selected ? .16:n.root ? .13:.05);ctx.fill();
      ctx.strokeStyle=tone;ctx.lineWidth=selected?1.8:1;
      ctx.globalAlpha=alpha*(selected?1:direct||n.root ? .78:.38);
      if(n.missing)ctx.setLineDash([4,3]);
      ctx.stroke();ctx.globalAlpha=alpha;
      const inset=limit(hw*.1,4,14),left=x-hw+inset;
      const grouped=c.rows.length>1;
      const code=n.missing?'!':grouped?'stack':n.root||n.type==='doc'?'doc':
        n.type==='heading'?'H'+(n.headingLevel||n.level||1):
        ({note:'N',file:'F',url:'↗',anchor:'#',cite:'[ ]'})[n.type]||'•';
      const badge=hw<38?0:Math.min(hh*1.35,wide?32:22);
      if(badge) SF.graphStyle.mark(ctx,left+badge/2,y,badge,code,tone);
      const offset=badge?badge+inset*.85:0;
      const avail=hw*2-inset*2-offset;
      ctx.font='600 '+size+'px '+p.font;
      ctx.fillStyle=p.text;
      ctx.fillText(crop(hw<42 && grouped?String(c.rows.length):c.title,avail),left+offset,wide?y-hh*.32:y);
      if(wide) {
        const tag=graph.tracing?(c.step===0?'起点':c.step===graph.size-1?'终点':'第 '+c.step+' 跳'):
          grouped?c.rows.length+' 节点':n.root?'当前文档':type[n.type]||type.misc;
        const sub=graph.tracing?type[n.type]||type.misc:grouped?c.internal+' 条内部关系':(n.links?.length||0)+' 条关系';
        ctx.font='500 '+limit(size*.8,10.5,14)+'px '+p.font;
        ctx.fillStyle=p.muted;
        ctx.fillText(crop(ctx.measureText(tag+'  ·  '+sub).width<=avail?tag+'  ·  '+sub:tag,avail),left+offset,y+hh*.4);
      }
      ctx.restore();
    }
    function paint() {
      handle=0;
      if (!graph || !w || !h || suspended() || !canvas.offsetWidth) return;
      const start=performance.now();
      if (!palette) palette = theme();
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,w,h);
      ctx.textBaseline='middle';
      const s = view.scale;
      const active=hovered || graph.owner.get(current);
      const near=new Set();
      const labels=[];
      hits=[];
      for (const c of graph.cells) {
        c.sx=mapX(c)*s+view.x;
        c.sy=mapY(c)*s+view.y;
        c.hw=94*s;
        c.hh=25*s;
        hits.push(c);
      }
      const high=[];
      for (const l of graph.links) {
        if (graph.tracing || (active && (l.a===active || l.b===active))) {
          near.add(l.a); near.add(l.b);
          high.push(l);
        } else route(l,false,!!active,labels);
      }
      for (const l of high) route(l,true,false,labels);
      for (const c of graph.cells) {
        const mark = marked?.has(c);
        const endpoint=graph.tracing && (c.step===0 || c.step===graph.size-1);
        paintCell(c,endpoint || c===active || mark,near.has(c),!graph.tracing && (active&&!near.has(c) || marked&&!mark));
      }
      // Avoid placing a multiplicity label over another annotation or node.
      const occupied=[];
      ctx.font='600 11px '+palette.font;
      ctx.textAlign='center';
      for (const l of labels) {
        const half=ctx.measureText(l.text).width/2+4;
        if (occupied.some(o => Math.abs(o.x-l.x)<half+o.half+2 && Math.abs(o.y-l.y)<18) ||
          hits.some(c => Math.abs(c.sx-l.x)<c.hw+half+1 && Math.abs(c.sy-l.y)<c.hh+9)) continue;
        occupied.push({ ...l,half });
        box(l.x-half,l.y-8,half*2,16,4);
        ctx.fillStyle=palette.bg; ctx.fill(); ctx.fillStyle=l.ink;
        ctx.fillText(l.text,l.x,l.y);
      }
      ctx.textAlign='start';
      hooks.zoom(Math.round(100*s)+'%');
      duration=performance.now()-start;
    }
    function request() {
      if (!handle) handle=requestAnimationFrame(paint);
    }
    function local(e,rect=canvas.getBoundingClientRect()) {
      const x=(e.clientX-rect.left)*w/(rect.width||w||1);
      const y=(e.clientY-rect.top)*h/(rect.height||h||1);
      return {x,y};
    }
    function at(e) {
      const {x,y}=local(e);
      return hits.find(c=>Math.abs(c.sx-x) <= Math.max(4,c.hw) && Math.abs(c.sy-y)<=Math.max(4,c.hh));
    }
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();
      const {x,y}=local(e);
      zoom(Math.exp(-limit(e.deltaY*(e.deltaMode?16:1),-250,250)*.0017),x,y);
    },{ passive:false });
    canvas.addEventListener('pointerdown', e => {
      if (e.button!==0) return;
      if(hovered)hooks.hover?.(null);
      hovered=null;
      canvas.focus({ preventScroll:true });
      canvas.setPointerCapture(e.pointerId);
      const rect=canvas.getBoundingClientRect();
      drag={ id:e.pointerId, rect, ...local(e,rect), vx:view.x, vy:view.y };
    });
    canvas.addEventListener('pointermove', e => {
      if (drag) {
        if (drag.id!==e.pointerId) return;
        const point=local(e,drag.rect);
        const dx=point.x-drag.x, dy=point.y-drag.y;
        if (!drag.moved && Math.hypot(dx,dy)<4) return;
        drag.moved=true;
        hovered=null;
        canvas.style.cursor='grabbing';
        view.x=drag.vx+dx; view.y=drag.vy+dy; save(); request();
      } else {
        const next=at(e);
        if (hovered===next) return;
        hovered=next;
        canvas.style.cursor=next?'pointer':'grab';
        if(!next)hooks.hover?.(null);
        else hooks.hover?.(next,{source:canvas,point:{x:e.clientX,y:e.clientY},rect:()=>{
          const r=canvas.getBoundingClientRect(),sx=r.width/(w||1),sy=r.height/(h||1);
          return {left:r.left+(next.sx-next.hw)*sx,top:r.top+(next.sy-next.hh)*sy,
            width:next.hw*2*sx,height:next.hh*2*sy};
        }});
        request();
      }
    });
    canvas.addEventListener('pointerleave', () => { if(hovered)hooks.hover?.(null);hovered=null; request(); });
    canvas.addEventListener('pointerup', e => {
      if (!drag || e.pointerId!==drag.id) return;
      const hit=at(e), moved=drag.moved;
      drag=null;
      canvas.style.cursor=hit?'pointer':'grab';
      if (!moved) hooks.select(hit);
    });
    function cancelDrag(event) {
      if (!drag || event.pointerId!==drag.id) return;
      drag=null;
      canvas.style.cursor='grab';
    }
    canvas.addEventListener('lostpointercapture',cancelDrag);
    canvas.addEventListener('pointercancel',cancelDrag);
    canvas.addEventListener('dblclick',e=>{ const c=at(e); if (c?.rows.length===1) hooks.open(c.node); });
    canvas.addEventListener('keydown', e=>{
      switch(e.key) {
        case '+':case '=': zoom(1.22); break;
        case '-': zoom(.82); break;
        case '0': fit(); break;
        case 'ArrowLeft': view.x+=42; break;
        case 'ArrowRight': view.x-=42; break;
        case 'ArrowUp': view.y+=42; break;
        case 'ArrowDown': view.y-=42; break;
        default:return;
      }
      e.preventDefault();e.stopPropagation();save();request();
    });
    new ResizeObserver(resize).observe(canvas);
    document.addEventListener('sf-theme',()=>{palette=null;request();});
    return { scene,view,fit,request,resize,focus,zoom,at,
      mark(id, results) { current=id;marked=results?.length ? new Set(results.map(n=>graph.owner.get(n.id))) : null;request(); },
      clear() {
        if(handle) cancelAnimationFrame(handle);
        pending=false;clearTimeout(retry);retry=0;
        handle=0;graph=hovered=marked=drag=bounds=saved=null;
        hits=[];w=h=0;canvas.width=canvas.height=1;
      },
      stats:()=>({ drawMs:duration, visibleNodes:hits.length, visibleEdges:graph?.links.length || 0 }) };
  };
})(window.SF);
