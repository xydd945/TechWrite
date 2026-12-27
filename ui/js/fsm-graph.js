/* Positions follow declaration order. Repaint state changes by toggling
   attributes on the existing SVG, without a force layout or random seeds. */
(function(SF){
  'use strict';
  function draw(holder,reading,handlers){
    const {summary,definition}=reading;
    const all=summary.states,chosen=handlers.pivot??all[0].id;
    const relevant=new Set([chosen]);
    for(const e of summary.edges)if(e.from===chosen||e.to===chosen){relevant.add(e.from);relevant.add(e.to);}
    const local=all.length>14;
    const nodes=local?all.filter(s=>relevant.has(s.id)):all;
    const allowed=new Set(nodes.map(n=>n.id));
    const edges=summary.edges.filter(e=>allowed.has(e.from)&&allowed.has(e.to));
    const ns='http://www.w3.org/2000/svg';
    const doc=holder.ownerDocument,svg=doc.createElementNS(ns,'svg');
    const make=(parent,tag,attrs,text)=>{
      const node=doc.createElementNS(ns,tag);
      for(const [key,v] of Object.entries(attrs))node.setAttribute(key,v);
      if(text!=null)node.textContent=text;parent.append(node);return node;
    };
    const W=Math.max(500,182*nodes.length+22),H=300,pane=holder;
    svg.setAttribute('viewBox','0 0 '+W+' '+H);
    svg.setAttribute('class','fsm-map');
    svg.setAttribute('aria-label',local?'所选状态的相邻转移':'状态与转移覆盖');
    svg.style.minWidth=Math.max(390,nodes.length*126)+'px';
    const byId=new Map();
    const shorten=(s,n)=>s.length>n?s.slice(0,n-1)+'…':s;
    const x=i=>W*(i+.5)/nodes.length;
    const y=H/2;
    const origin=make(svg,'g',{}),nodeRoot=make(svg,'g',{});
    function link(node,tip,action,focus){
      node.setAttribute('tabindex','0');
      node.setAttribute('role','button');
      node.setAttribute('aria-label',tip);
      make(node,'title',{},tip);
      node.onclick=()=>focus();
      node.ondblclick=e=>{e.stopPropagation();action();};
      node.onkeydown=e=>{
        if(e.key==='Enter'){e.preventDefault();action();}
        if(e.key===' '){e.preventDefault();focus();}
      };
    }
    nodes.forEach((s,i)=>{
      const g=make(nodeRoot,'g',{class:'fsm-state','data-node':s.id,
        transform:'translate('+x(i)+' '+y+')','data-hit':String(s.count>0),'data-problem':String(!!s.problem)});
      byId.set(s.id,{node:g,x:x(i)});
      make(g,'rect',{x:-68,y:-28,width:136,height:56,rx:13});
      make(g,'text',{x:0,y:-5,class:'fsm-caption'},shorten(s.name,15));
      make(g,'text',{x:0,y:15,class:'fsm-sub'},(s.code==null?'?':'0x'+BigInt(s.code).toString(16).toUpperCase())+' · '+s.count.toLocaleString()+' 次');
      link(g,s.name+' · '+s.count+' 次访问',()=>handlers.goto(s.loc??definition.loc,s.first),()=>handlers.select(s));
    });
    const arrows=[];
    for(const e of edges){
      const a=byId.get(e.from).x,b=byId.get(e.to).x;
      const sign=a<=b?-1:1;
      const gap=Math.abs(a-b),bend=Math.min(127,31+gap/4.5);
      const sy=y+sign*29;
      const sx=a+(a===b?-29:sign<0?24:-24),ex=b+(a===b?29:sign<0?-24:24);
      const sy2=sy+sign*bend;
      const control=a===b?85:0;
      const path='M '+sx+' '+sy+' C '+(sx-control)+' '+sy2+' '+(ex+control)+' '+sy2+' '+ex+' '+sy;
      const group=make(origin,'g',{class:'fsm-edge','data-edge':e.key,'data-hit':String(e.count>0),'data-source':e.expected.length?'rtl':'trace'});
      make(group,'path',{class:'fsm-edge-path',d:path});
      make(group,'path',{class:'fsm-arrow',d:'M '+(ex-4.2)+' '+(sy+sign*8)+' L '+ex+' '+sy+' L '+(ex+4.2)+' '+(sy+sign*8)+' Z'});
      const label=e.expected.length?e.expected.map(x=>x.guard).join(' / '):'记录';
      make(group,'text',{x:(a+b)/2,y:sy+sign*(bend*.75+(gap>214?10:-13))+4},shorten(label,20)+' · '+e.count);
      make(group,'path',{class:'fsm-hit',d:path});
      link(group,label+' · '+e.count+' 次',()=>handlers.edge(e),()=>handlers.select(e));
      arrows.push({edge:e,node:group});
    }
    if(local)make(svg,'text',{class:'fsm-local',x:W/2,y:19},'相邻状态 · 选择下方任一状态切换关注点');
    pane.replaceChildren(svg);
    return trace=>{
      for(const [id,item] of byId)item.node.classList.toggle('is-current',trace?.id===id);
      for(const {edge,node} of arrows)node.classList.toggle('is-current',trace?.previous?.id===edge.from&&trace?.id===edge.to);
    };
  }
  SF.fsmGraph={draw};
})(window.SF);
