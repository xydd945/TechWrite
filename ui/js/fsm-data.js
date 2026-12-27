/* State runs are indexed by exact clock ticks in fixed-size typed pages.
   Counts are observations. An absent RTL edge is not proof of illegality. */
(function(root,make){
  const node=typeof module==='object'&&module.exports;
  const api=node?make(require('./trace-data'),require('./fsm-syntax')):make(root.SF.traceData,root.SF.fsmSyntax);
  if(node)module.exports=api;else root.SF.fsmData=api;
})(globalThis,function(td,syntax){
  'use strict';
  function manual(text,width,kind='custom'){
    const states=[],names=new Set(),codes=new Set();
    for(const raw of text.split(/\r?\n/)){
      const s=raw.trim();if(!s||s.startsWith('#'))continue;
      const pair=s.split(/\s*[=:]\s*/);
      const name=pair.at(-1),i=BigInt(states.length);
      if(!name||names.has(name)||pair.length>2)throw Error('状态名为空或重复 · '+name);
      const code=kind==='binary'?i:kind==='gray'?i^(i>>1n):kind==='onehot'?1n<<i:
        pair.length===2?syntax.literal(pair[0]):null;
      if(code==null||code<0||code.toString(2).length>width||codes.has(String(code)))throw Error('编码无效、重复或越界 · '+s);
      names.add(name);codes.add(String(code));states.push({name,code:String(code)});
    }
    if(!states.length)throw Error('请定义至少一个状态');
    return {states,encoding:kind,edges:[],manual:true,notes:['仅有波形映射，未推断缺失的 RTL 转移']};
  }
  function example(){
    return {module:'capture_lane',signal:'state',encoding:'binary',example:true,
      states:[{name:'IDLE',code:'0'},{name:'ACQUIRE',code:'1'},{name:'COMMIT',code:'2'}],
      edges:[['IDLE','ACQUIRE','enable'],['ACQUIRE','COMMIT','ready'],['ACQUIRE','IDLE','cancel'],['COMMIT','IDLE','done']]
        .map(([from,to,guard])=>({from,to,guard})),notes:['模拟状态映射，未从工程 RTL 推断']};
  }
  function candidates(design,machines,signals){
    const byLeaf=new Map(),results=[];
    for(const signal of signals){
      const key=signal.name.split('.').at(-1);
      if(!byLeaf.has(key))byLeaf.set(key,[]);
      byLeaf.get(key).push(signal);
    }
    for(const m of machines){
      const scopes=new Set([m.module]);
      for(const d of design)for(const instance of d.instances||[])if(instance.type===m.module)scopes.add(instance.name);
      for(const sig of byLeaf.get(m.signal)||[]){
        if(m.states.some(s=>BigInt(s.code).toString(2).length>sig.bits))continue;
        const scope=sig.name.split('.').at(-2);
        results.push({pin:sig.name,match:scopes.has(scope),definition:m});
      }
    }
    const resolved=new Set(results.filter(v=>v.match).map(v=>v.pin));
    return results.filter(v=>v.match||!resolved.has(v.pin)).sort((a,b)=>Number(b.match)-Number(a.match)||a.pin.localeCompare(b.pin));
  }
  const size=4096;
  class RunIndex{
    constructor(definition,width,threshold=0n){
      this.width=width;this.threshold=BigInt(threshold);this.def=definition;
      if(this.threshold<0n)throw Error('停留阈值必须是非负刻度');
      this.lookup=new Map();this.names=new Map();this.expected=new Map();this.observed=new Map();
      this.states=definition.states.map((s,i)=>{
        const value=BigInt(s.code);if(value<0||value.toString(2).length>width)throw Error('编码超过状态信号位宽');
        const key=td.bits(value,width);
        if(this.lookup.has(key)||this.names.has(s.name))throw Error('状态名或状态码重复，请修正映射');
        this.lookup.set(key,i);this.names.set(s.name,i);
        return {...s,id:i,count:0,dwell:0n,first:null};
      });
      this.symbols=this.states.length;
      this.states.push({id:this.symbols,name:'未映射编码',count:0,dwell:0n,problem:'code'},
        {id:this.symbols+1,name:'未知值',count:0,dwell:0n,problem:'unknown'});
      for(const e of definition.edges||[]){
        const from=this.names.get(e.from),to=this.names.get(e.to);
        if(from==null||to==null)continue;
        const key=from+'/'+to;
        if(!this.expected.has(key))this.expected.set(key,[]);
        this.expected.get(key).push(e);
      }
      this.pages=[];this.count=0;this.alerts=[];this.alertCount=0;this.last=null;this.finished=false;
    }
    alert(type,t,raw){
      this.alertCount++;
      // Retain a compact ordinal. Descriptions are rebuilt for visible rows.
      const i=this.alertCount-1,k=i%size;
      if(k===0)this.alerts.push({at:new BigUint64Array(size),kind:new Uint8Array(size),index:new Uint32Array(size)});
      const a=this.alerts.at(-1);a.at[k]=t;a.kind[k]=type;a.index[k]=this.count?this.count-1:0;
    }
    dwell(until){
      if(!this.last)return;
      const {at,id}=this.last,delta=until-at;
      if(delta<0n)throw Error('状态事件时间倒序');
      this.states[id].dwell+=delta;
      if(this.threshold>0n&&delta>this.threshold)this.alert(4,at+this.threshold);
    }
    resume(){
      if(!this.finished)return;
      if(this.last){
        this.states[this.last.id].dwell-=this.end-this.last.at;
        if(this.threshold>0&&this.end-this.last.at>this.threshold){
          this.alertCount--;if(this.alertCount%size===0)this.alerts.pop();
        }
      }
      this.finished=false;this.end=null;
    }
    push(tick,raw){
      this.resume();
      const t=BigInt(tick);
      if(t<0n||t>0xffffffffffffffffn||this.last&&t<this.last.at)throw Error('无法表示状态时间');
      if(raw.length!==this.width)raw=td.bits(raw,this.width);
      if(this.last?.raw===raw)return;
      const id=this.lookup.get(raw)??this.symbols+Number(/[xz]/i.test(raw));
      const target=this.states[id],p=this.last;
      this.dwell(t);
      target.count++;target.first??=t;
      const idx=this.count%size;
      if(!idx)this.pages.push({times:new BigUint64Array(size),codes:new Uint32Array(size),unknown:new Map()});
      const page=this.pages.at(-1);page.times[idx]=t;page.codes[idx]=id;
      if(id>=this.symbols)page.unknown.set(idx,raw);
      this.count++;
      if(p){
        const key=p.id+'/'+id;
        let edge=this.observed.get(key);
        if(!edge){
          edge={from:p.id,to:id,count:0,first:t};this.observed.set(key,edge);
        }
        edge.last=t;edge.count++;
        if(this.expected.size&&p.id<this.symbols&&id<this.symbols&&!this.expected.has(key))this.alert(3,t);
      }
      if(id>=this.symbols)this.alert(id===this.symbols?1:2,t);
      this.last={id,raw,at:t};
    }
    add(sig){
      const col=sig.net;
      for(let i=Number(!!col.preceding);i<col.at.length;i++)this.push(col.ticks?.[i]??col.at[i],td.raw(sig,i));
    }
    finish(until){
      if(this.finished&&BigInt(until)!==this.end)this.resume();
      if(!this.finished){this.end=BigInt(until);this.dwell(this.end);this.finished=true;}
      const keys=new Set([...this.expected.keys(),...this.observed.keys()]);
      const edges=[...keys].map(key=>{
        const [from,to]=key.split('/').map(Number);
        return {key,from,to,count:0,expected:this.expected.get(key)||[],...this.observed.get(key)};
      });
      const paths=edges.filter(e=>e.expected.length);
      return {states:this.states.filter(s=>!s.problem||s.count),edges,count:this.count,alerts:this.alertCount,
        expected:paths.length,covered:paths.filter(e=>e.count).length,until:this.end};
    }
    get(i){
      if(i<0||i>=this.count)return null;
      const block=this.pages[Math.floor(i/size)],k=i%size,id=block.codes[k],state=this.states[id];
      return {at:block.times[k],index:i,id,name:state.name,code:block.unknown.get(k)||td.bits(BigInt(state.code),this.width)};
    }
    trace(tick){
      const t=BigInt(tick);if(this.end!=null&&t>this.end)return null;
      let lo=0,hi=this.count;
      while(lo<hi){const mid=Math.floor((lo+hi)/2);if(this.get(mid).at<=t)lo=mid+1;else hi=mid;}
      const item=this.get(lo-1);
      return item&&{...item,previous:this.get(lo-2),elapsed:t-item.at};
    }
    anomaly(i){
      if(i<0||i>=this.alertCount)return null;
      const a=this.alerts[Math.floor(i/size)],k=i%size,run=this.get(a.index[k]);
      const title=['','未映射或非法编码','X/Z 未知值','未列入已识别转移','停留超过阈值'][a.kind[k]];
      return {title,at:a.at[k],run,previous:this.get(a.index[k]-1)};
    }
  }
  return {manual,candidates,RunIndex,example};
});
