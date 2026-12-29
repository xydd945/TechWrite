/* A recorded column is immutable from the signal browser's point of view.
 * The roster owns only display order and visibility for one recording. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF=root.SF||{}).waveRoster=api;
})(globalThis,function(){
  'use strict';
  const DEFAULT_COUNT=6;
  const roles=[
    /^(?:clk|clock|ck|aclk|pclk|hclk|sclk)(?:_?[inpo])?$/i,
    /^(?:[aphs]?rst|[aphs]?reset|nrst|nreset|por)(?:_?[nb])?(?:_?i)?$/i,
    /^(?:[trw]?valid|vld|req|start)$/i,
    /^(?:[trw]?ready|rdy|ack|done)$/i,
    /^(?:[trw]?data|dout|din|sample|payload)$/i,
    /^(?:en|enable|wr|we|state|sel)$/i
  ];
  function pathOf(sig){
    if(sig.dir==='derived'||sig.formula)return '';
    if(typeof sig.scope==='string'&&sig.scope&&sig.name.startsWith(sig.scope+'.'))return sig.scope;
    const dot=sig.name.lastIndexOf('.');
    return dot<0?'':sig.name.slice(0,dot);
  }
  function label(sig){
    const path=pathOf(sig);
    return path?sig.name.slice(path.length+1):sig.name;
  }
  // One representative per role, stable declaration order and no hard
  // display limit. Use the same sample for native prefetch and first draw.
  // Feed native catalog pages as they arrive. Keeping just six indices
  // prevents an extra whole-directory scan at the first interactive frame.
  function picker(limit=DEFAULT_COUNT){
    const best=new Array(roles.length).fill(-1);
    let found=0;
    function push(signal,i){
      if(found>=Math.min(limit,roles.length))return;
      const local=label(signal).replace(/\[[^\]]+\]$/,'');
      const tail=local.slice(local.lastIndexOf('_')+1);
      for(let r=0;r<roles.length;r++){
        if(best[r]!==-1||!(roles[r].test(local)||roles[r].test(tail)))continue;
        best[r]=i;found++;break;
      }
    }
    function finish(signals){
      const chosen=new Set(best.filter(i=>i>=0).slice(0,limit));
      for(let i=0;i<signals.length&&chosen.size<limit;i++)chosen.add(i);
      return [...chosen].sort((a,b)=>a-b).map(i=>signals[i].name);
    }
    return {push,finish};
  }
  function initial(signals,limit=DEFAULT_COUNT){
    if(signals.length<=limit)return signals.map(s=>s.name);
    const pick=picker(limit);
    signals.forEach(pick.push);
    return pick.finish(signals);
  }

  class Roster {
    constructor(signals,opts,{start,order,initialIndices}={}){
      this.signals=signals;this.opts=opts;this.length=signals.length;
      this.version=0;this.indices=[];this.byName=null;this.listeners=new Set();
      // Native pages already prepared the hidden flags while being decoded.
      if(initialIndices&&!order){
        this.indices=initialIndices.slice();
        return;
      }
      const compact=signals.length>DEFAULT_COUNT||signals.reduce((n,s)=>n+s.bits,0)>DEFAULT_COUNT;
      const pick=start&&new Set(start);
      for(let i=0;i<signals.length;i++){
        const sig=signals[i];
        if(pick){
          const o=opts[sig.name]??={};
          if(compact)o.bus??=sig.bits>1;
          o.hidden=!pick.has(sig.name);
        }
        if(!opts[sig.name]?.hidden)this.indices.push(i);
      }
      if(order?.length){
        const rank=new Map(order.map((n,i)=>[n,i]));
        this.indices.sort((a,b)=>(rank.get(signals[a].name)??Infinity)-(rank.get(signals[b].name)??Infinity));
      }
    }
    get size(){return this.indices.length}
    listen(fn){this.listeners.add(fn);return ()=>this.listeners.delete(fn)}
    touch(){this.version++;for(const fn of this.listeners)fn()}
    names(){return this.indices.map(i=>this.signals[i].name)}
    has(i){return !!this.signals[i]&&!this.opts[this.signals[i].name]?.hidden}
    index(name){
      if(!this.byName){
        this.byName=new Map();
        this.signals.forEach((s,i)=>this.byName.set(s.name,i));
      }
      return this.byName.get(name);
    }
    // Appending preserves the order in which the user probes signals.
    // Removing a lane retains its radix, height, group, data and edits.
    change(names,action){
      const add=action!=='remove',replace=action==='replace';
      const next=new Set(replace?[]:this.indices);
      if(replace)for(const i of this.indices)(this.opts[this.signals[i].name]??={}).hidden=true;
      let changed=replace;
      for(const name of names){
        const i=this.index(name);
        if(i==null||this.has(i)===add)continue;
        (this.opts[name]??={}).hidden=!add;
        if(add)next.add(i);else next.delete(i);
        changed=true;
      }
      if(!changed)return false;
      this.indices=[...next];
      this.touch();return true;
    }
    move(order){
      const visible=new Set(order);
      let i=0;
      this.indices=this.indices.map(k=>visible.has(k)?order[i++]:k);
      this.touch();
    }
  }

  // Each leaf stores the original index, including aliases with the same net.
  // A parent points to direct children only: no copies of wide buses, samples
  // or descendant lists at each level. The UI builds this in bounded batches.
  class Hierarchy {
    constructor(signals){
      this.signals=signals;this.nodes=[];this.roots=[];this.paths=new Map();
      this.parent=[];this.ready=0;
    }
    grow(count=Infinity){
      const to=Math.min(this.signals.length,this.ready+count);
      for(let i=this.ready;i<to;i++){
        const sig=this.signals[i],path=pathOf(sig);
        const virtual=sig.dir==='derived'||!!sig.formula;
        const key=path||(virtual?'\0virtual':'\0top');
        let node=this.paths.get(key);
        if(!node){
          let parent=null,full='';
          const names=path?path.split('.'):[virtual?'虚拟信号':'顶层信号'];
          for(const name of names){
            full=path?(full?full+'.':'')+name:key;
            node=this.paths.get(full);
            if(!node){
              node={key:full,name,path:path?full:'',parent,depth:parent?parent.depth+1:0,
                index:this.nodes.length,children:[],signals:[]};
              this.nodes.push(node);this.paths.set(full,node);
              (parent?parent.children:this.roots).push(node);
            }
            parent=node;
          }
        }
        node.signals.push(i);this.parent.push(node);
      }
      this.ready=to;
      return to===this.signals.length;
    }
    project(roster,shown,query=''){
      const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const counts=new Uint32Array(this.nodes.length),matches=new Map();
      const all=[];
      let other=0;
      for(const node of this.nodes){
        let hits;
        for(const i of node.signals){
          const member=roster.has(i);
          if(terms.length){
            const text=this.signals[i].name.toLowerCase();
            if(!terms.every(t=>text.includes(t)))continue;
          }
          if(member!==shown){other++;continue}
          (hits??=[]).push(i);all.push(i);
        }
        if(hits){matches.set(node,hits);counts[node.index]=hits.length}
      }
      for(let i=this.nodes.length-1;i>=0;i--){
        const p=this.nodes[i].parent;
        if(p)counts[p.index]+=counts[i];
      }
      const flatten=(collapsed,root)=>{
        const rows=[],stack=root?[root]:this.roots.slice().reverse();
        while(stack.length){
          const node=stack.pop();
          if(!counts[node.index])continue;
          if(collapsed){
            rows.push(node);
            if(collapsed.has(node.key))continue;
          }
          const items=matches.get(node);
          if(items)for(const id of items)rows.push(id);
          for(let i=node.children.length-1;i>=0;i--)stack.push(node.children[i]);
        }
        return rows;
      };
      return {all,other,counts,rows:closed=>flatten(closed),under:node=>flatten(null,node)};
    }
  }
  return {DEFAULT_COUNT,initial,picker,pathOf,label,Roster,Hierarchy};
});
