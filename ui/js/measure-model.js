/* Measurements use absolute source ticks. A locked edit interval copies
   its boundaries. FFT and clock bindings instead retain point identities. */
(function(root,make){
  if(typeof module==='object'&&module.exports)module.exports=make();
  else root.SF.measureModel=make();
})(globalThis,function(){
  'use strict';
  const exact=t=>{
    if(typeof t==='number'&&!Number.isSafeInteger(t))throw Error('请用整数文本指定精确刻度');
    if(!/^\d+$/.test(String(t).trim()))throw Error('请输入非负整数刻度');
    return BigInt(t);
  };
  function letter(i){
    let result='';
    for(let k=i+1;k>0;k=Math.floor((k-1)/26))result=String.fromCharCode(65+(k-1)%26)+result;
    return result;
  }
  function limits(a,b){return a<=b?[a,b]:[b,a];}
  class Book{
    constructor(){
      this.points=new Map();this.serial=0;this.mode='adjacent';
      this.reference=null;this.pairs=[];this.active=null;
      this.intervals=new Map();this.fft=null;this.edit=null;this.version=0;
    }
    add(t){
      const id=letter(this.serial),entry={id,t:exact(t),index:this.serial};
      this.serial++;this.active=id;this.points.set(id,entry);
      this.version++;return id;
    }
    place(id,t){
      if(this.points.has(id))return this.move(id,t);
      if(id!=='A'&&id!=='B')throw Error('仅支持快速定位 A 和 B 游标');
      const index=id==='A'?0:1;
      this.points.set(id,{id,t:exact(t),index});
      this.serial=Math.max(this.serial,index+1);this.active=id;this.version++;
    }
    move(id,t){
      const pin=this.point(id);pin.t=exact(t);this.active=id;this.version++;
      if(this.edit&&!this.edit.locked)this.edit={...this.span(this.edit.a,this.edit.b),locked:false};
    }
    point(id){const p=this.points.get(id);if(!p)throw Error('测量游标已移除');return p;}
    remove(id){
      if(!this.points.delete(id))return;
      if(this.active===id)this.active=this.points.keys().next().value??null;
      if(this.reference===id){this.mode='adjacent';this.reference=null;}
      if(this.fft?.a===id||this.fft?.b===id)this.fft=null;
      if(this.edit&&(this.edit.a===id||this.edit.b===id))this.edit.locked=true;
      const related=p=>p.a===id||p.b===id;
      this.pairs=this.pairs.filter(p=>!related(p));
      for(const [key,group] of this.intervals)if(related(group))this.intervals.delete(key);
      this.version++;
    }
    compare(mode,reference){
      if(mode==='reference')this.point(reference);
      if(!['adjacent','reference','custom'].includes(mode))throw Error('请选择测量模式');
      this.mode=mode;this.reference=mode==='reference'?reference:null;
    }
    span(a,b){
      if(a===b)throw Error('请选择不同的游标');
      const left=this.point(a).t,right=this.point(b).t;
      const [from,to]=limits(left,right);
      return {a,b,from,to,delta:right-left};
    }
    order(){return [...this.points.values()].sort((a,b)=>a.t===b.t?a.index-b.index:a.t<b.t?-1:1);}
    spans(){
      if(this.mode==='custom')return this.pairs.map(({a,b})=>this.span(a,b));
      const list=this.order();
      return this.mode==='reference'?list.filter(p=>p.id!==this.reference).map(p=>this.span(this.reference,p.id)):
        list.slice(1).map((q,i)=>this.span(list[i].id,q.id));
    }
    pair(a,b){
      this.span(a,b);
      if(!this.pairs.some(p=>p.a===a&&p.b===b))this.pairs.push({a,b});
      this.mode='custom';
    }
    unpair(a,b){this.pairs=this.pairs.filter(p=>p.a!==a||p.b!==b);}
    clock(a,b,{signal,edge='rising',hz=0}){
      this.span(a,b);
      if(!signal||!['rising','falling','both'].includes(edge)||!Number.isFinite(hz)||hz<0)throw Error('请指定时钟、边沿和非负标称频率');
      const key=JSON.stringify([a,b,signal,edge]);this.intervals.set(key,{key,a,b,signal,edge,hz});
      return key;
    }
    groups(seconds){
      return [...this.intervals.values()].map(g=>{
        const v=this.span(g.a,g.b);
        return {...g,...v,nominal:g.hz>0&&seconds>0?Number(v.to-v.from)*seconds*g.hz:null};
      });
    }
    select(a,b,locked=true){return this.edit={...this.span(a,b),locked};}
    attach(a,b){this.span(a,b);this.fft={a,b};}
    frequency(){return this.fft?this.span(this.fft.a,this.fft.b):null;}
  }
  return {Book,letter,exact};
});
