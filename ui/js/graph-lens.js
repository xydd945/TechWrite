/* High-DPI map. Repaint only on projection, selection, theme or camera changes. */
(function (SF) {
  'use strict';
  SF.graphLens = function (canvas, hooks) {
    const ctx = canvas.getContext('2d');
    const view = { scale:1, x:0, y:0 };
    let graph, hovered, current, marked, drag, saved, handle, w=0, h=0, dpr=1;
    let hits = [], palette, fitScale, bounds, duration = 0;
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
      if (n.type === 'heading') return (n.headingLevel || n.level) <= 2 ? p.green : p.blue;
      if (n.type === 'note' || n.type === 'anchor') return p.amber;
      if (n.type === 'cite' || n.type === 'url') return p.pink;
      return p.violet;
    }
    function fit() {
      if (!bounds || !w || !h) return;
      const padX = w < 380 ? 16 : 34, padY = h < 200 ? 42 : 80;
      const s = Math.min((w-padX) / (bounds.r-bounds.l), (h-padY) / (bounds.b-bounds.t));
      fitScale = Math.max(.001, Math.min(s, 1.18));
      view.scale = fitScale;
      view.x = (w-(bounds.l+bounds.r)*view.scale)/2;
      view.y = (h-(bounds.t+bounds.b)*view.scale)/2-(h < 200 ? 15 : 0);
      save();
      request();
    }
    function save() {
      saved = { scale:view.scale, dx:(view.x-w/2)/view.scale, dy:(view.y-h/2)/view.scale };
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
      const old = saved, fitted = Math.abs((old?.scale||0) - fitScale)<.0001;
      fit();
      if (old && !fitted && bounds) {
        view.scale = old.scale;
        view.x = w/2 + old.dx * old.scale;
        view.y = h/2 + old.dy * old.scale;
        save();
        request();
      }
    }
    function scene(next, keep) {
      const fitted = !saved || Math.abs(view.scale-fitScale)<.0001;
      graph = next;
      hovered = null;
      bounds = null;
      for (const c of graph.cells) {
        if (!bounds) bounds = { l:Infinity, r:-Infinity, t:Infinity, b:-Infinity };
        bounds.l = Math.min(bounds.l, c.x - 95);
        bounds.r = Math.max(bounds.r, c.x + 95);
        bounds.t = Math.min(bounds.t, c.y - 26);
        bounds.b = Math.max(bounds.b, c.y + 26);
      }
      if (!keep) saved = null;
      resize();
      if (!keep || !saved || fitted) fit();
      request();
    }
    function focus(c) {
      if (!c) return;
      view.scale = Math.min(2.2,Math.max(view.scale,.97));
      view.x = w/2 - c.x * view.scale;
      view.y = h/2 - c.y * view.scale;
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
    function route(link, strong, dim, labels) {
      const a = link.a, b = link.b;
      const s = view.scale, dx = b.sx-a.sx, dy = b.sy-a.sy;
      const forward = Math.sign(dx) || 1;
      const vertical = Math.abs(dx) < 2;
      const pad = a.hw + 2, sign = Math.sign(dy) || 1;
      const ax = a.sx + (vertical ? 0 : forward*pad);
      const bx = b.sx - (vertical ? 0 : forward*(b.hw+2));
      const ay = a.sy + (vertical ? sign*(a.hh+2) : 0);
      const by = b.sy - (vertical ? sign*(b.hh+2) : 0);
      if (Math.max(ax,bx) < -90 || Math.min(ax,bx) > w+90 || Math.max(ay,by)<0 || Math.min(ay,by)>h) return;
      const hop = Math.min(90, Math.abs(dy)*.15);
      const r = vertical ? (Math.abs(dy) > 100*s ? hop : 0) : 0;
      const ink = palette.edge[link.kind], thick = Math.log2(link.count)*.32;
      ctx.save();
      ctx.globalAlpha = strong ? .95 : dim ? .075 : graph.links.length > 60 ? .29 : .53;
      ctx.lineWidth = limit((strong?2:1.15)*Math.sqrt(s)+thick,.75,4);
      ctx.strokeStyle = ctx.fillStyle = ink;
      if (link.kind !== 'tree') ctx.setLineDash(link.kind === 'cross' ? [6,4] : [2,3]);
      ctx.beginPath(); ctx.moveTo(ax,ay);
      if (vertical) ctx.bezierCurveTo(ax+r, ay+(by-ay)*.45,bx+r,by-(by-ay)*.45,bx,by);
      else ctx.bezierCurveTo(ax+(bx-ax)*.54,ay,bx-(bx-ax)*.54,by,bx,by);
      ctx.stroke();
      if (s>.4 || strong) {
        ctx.translate(bx,by);
        ctx.rotate(vertical ? Math.atan2((by-ay)*.45,-r) : forward===1?0:Math.PI);
        ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(-6,-3); ctx.lineTo(-6,3); ctx.fill();
      }
      ctx.restore();
      if (graph.tracing && s>.52) {
        labels.push({x:(ax+bx)/2+r*.75,y:(ay+by)/2,text:SF.graphIndex.kinds[link.kind]||'连接',ink});
      } else if (link.count>1 && (strong || (!dim && graph.links.length < 20)) && s>.57) {
        labels.push({ x:(ax+bx)/2+r*.75, y:(ay+by)/2, text:'×'+link.count, ink });
      }
    }
    function paintCell(c, selected, direct, dim) {
      const x=c.sx, y=c.sy, hw=c.hw, hh=c.hh;
      if (x+hw < -1 || x-hw>w || y+hh<0 || y-hh>h) return;
      const p=palette, tone=color(c), n=c.node;
      ctx.save();
      ctx.globalAlpha = dim && !selected ? .58 : 1;
      if (hw<22) {
        disk(x,y,Math.max(2,hh),tone);
        ctx.restore(); return;
      }
      const wide = hw>=76, size = limit(hw/7, 10, 18), r = limit(hh*.33,4,11);
      box(x-hw,y-hh,hw*2,hh*2,r);
      ctx.fillStyle=p.bg; ctx.fill();
      ctx.save(); ctx.fillStyle=tone;
      ctx.globalAlpha=selected ? .22 : direct ? .12 : .055;
      ctx.fill(); ctx.restore();
      ctx.strokeStyle=selected||direct ? tone:p.border;
      ctx.lineWidth=selected ? 2:1;
      ctx.stroke();
      const inset = Math.min(12,hw*.15);
      const left=x-hw+inset;
      const top=wide?y-hh*.31:y;
      disk(left+3,top,wide?3.6:2.8,tone);
      ctx.font='600 '+size+'px '+p.font;
      ctx.fillStyle=p.text;
      const label = hw < 42 && c.rows.length>1 ? String(c.rows.length) : c.title;
      ctx.fillText(crop(label,hw*2-inset*2-14),left+14,top);
      if (wide) {
        const tag = graph.tracing ? (c.step===0?'起点':c.step===graph.size-1?'终点':'第 '+c.step+' 跳') :
          c.rows.length>1 ? c.rows.length+' 节点' : n.root ? '当前文档' :
          n.type === 'heading' ? 'H'+(n.headingLevel||n.level||1) : type[n.type] || type.misc;
        const sub = graph.tracing ? type[n.type]||type.misc : c.rows.length>1 ? c.internal+' 条内部关系' : (n.links?.length||0)+' 条关系';
        ctx.fillStyle=tone;
        ctx.font='500 '+limit(size*.82,10.5,14)+'px '+p.font;
        ctx.fillText(tag,left+14,y+hh*.39);
        ctx.fillStyle=p.muted;
        ctx.textAlign='right';
        if (ctx.measureText(tag+'  '+sub).width <= hw*2-inset*2-14) ctx.fillText(sub,x+hw-inset,y+hh*.39);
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
        c.sx=c.x*s+view.x;
        c.sy=c.y*s+view.y;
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
        canvas.title=next ? next.title + (next.rows.length>1?' · 展开 '+next.rows.length+' 个节点':' · 双击定位') : '';
        request();
      }
    });
    canvas.addEventListener('pointerleave', () => { hovered=null; request(); });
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
