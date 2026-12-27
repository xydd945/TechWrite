/* Conservative SV state-machine recognition on the shared declaration
   tokens. Missing guards, default branches and unresolved constants stay
   unclassified. No inference of unreachable states. */
(function(root,make){
  const api=make();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).fsmSyntax=api;
})(globalThis,function(){
  'use strict';
  const ident=s=>/^[a-zA-Z_$][\w$]*$/.test(s||'');
  function literal(raw,scope=new Map()){
    const s=String(raw||'').replaceAll('_','').trim();
    if(scope.has(raw))return scope.get(raw);
    if(/^(?:\d+|0[xX][\da-fA-F]+|0b[01]+)$/.test(s))return BigInt(s);
    const m=/^(\d*)'s?([dboh])([0-9a-f]+)$/i.exec(s);
    if(!m)return null;
    try{
      const result=BigInt(({h:'0x',o:'0o',b:'0b',d:''})[m[2].toLowerCase()]+m[3]);
      if(m[1]&&+m[1]>1048576)return null;
      return m[1]?BigInt.asUintN(+m[1],result):result;
    }catch{return null;}
  }
  function encoding(keys){
    const n=keys.map(k=>BigInt(k.code));
    if(n.length<2)return 'custom';
    if(n.every(v=>v>0n&&(v&(v-1n))===0n))return 'onehot';
    if(n.every((v,i)=>v===BigInt(i)))return 'binary';
    if(n.every((v,i)=>v===(BigInt(i)^BigInt(i>>1))))return 'gray';
    return 'custom';
  }
  function machines(mod){
    const t=mod.file.t,word=i=>t[i]?.v;
    const location=i=>({...mod.file.locate(t[i].at),length:t[i].v.length});
    const text=(a,b)=>a>=b?'':mod.file.text.slice(t[a].at,t[b-1].at+t[b-1].v.length).trim();
    const values=new Map(),states=new Map(),aliases=new Map(),types=new Map(),decls=new Map();
    const results=[];
    function constant(a,b){
      if(a>=b)return null;
      while(t[a]?.v==='('&&t[a].pair===b-1){a++;b--;}
      if(b-a===1)return literal(word(a),values);
      const sym=word(a+1),shift=sym==='<'&&word(a+2)==='<';
      if(!['+','-'].includes(sym)&&!shift)return null;
      const left=literal(word(a),values),right=literal(word(a+(shift?3:2)),values);
      if(b-a!==(shift?4:3)||left==null||right==null||right>1048576n)return null;
      return shift?left<<right:sym==='+'?left+right:left-right;
    }
    function names(from,to,group=null){
      let current=0n;
      for(let i=from;i<to;){
        let end=i;
        while(end<to&&word(end)!==','){if(t[end]?.pair>end)end=t[end].pair;end++;}
        let equals=i;while(equals<end&&word(equals)!=='=')equals++;
        const name=equals<end?equals-1:i;
        const value=equals<end?constant(equals+1,end):group?current:null;
        if(ident(word(name))&&value!=null&&value>=0){
          const key=word(name),def={name:key,code:String(value),loc:location(name)};
          values.set(key,value);states.set(key,def);group?.push(def);current=value+1n;
        }else if(group)current=null;
        i=end+1;
      }
    }
    for(let i=mod.start;i<mod.end;i++){
      const v=word(i);
      if(v==='enum'){
        let j=i+1;while(j<mod.end&&word(j)!=='{'&&word(j)!==';')j++;
        const close=t[j]?.pair;if(!close)continue;
        const group=[];names(j+1,close,group);
        const type=word(close+1);
        if(ident(type)){
          if(word(i-1)==='typedef')types.set(type,group);
          else decls.set(type,group);
        }
        i=close;
      }else if(types.has(v)){
        for(let j=i+1;j<mod.end&&word(j)!==';';j++){
          if(ident(word(j))&&(j===i+1||word(j-1)===','))decls.set(word(j),types.get(v));
        }
      }else if(v==='localparam'||v==='parameter'){
        let end=i+1;
        while(end<mod.end&&![';',')'].includes(word(end))){
          if(t[end].pair>end)end=t[end].pair;end++;
        }
        names(i+1,end);
      }
      if(ident(v)&&word(i+1)==='<='&&ident(word(i+2))&&word(i+3)===';'){
        if(!aliases.has(v))aliases.set(v,new Set());aliases.get(v).add(word(i+2));
      }
    }
    for(let i=mod.head;i<mod.end;i++){
      if(!['case','casez','casex'].includes(word(i))||word(i+1)!=='('||t[i+1].pair!==i+3)continue;
      const signal=word(i+2);if(!ident(signal))continue;
      const refs=new Set([signal,...(aliases.get(signal)||[])]);
      const choices=new Set(),edges=[],warn=new Set();
      let k=i+4;
      function statement(pos,from,conditions=[],depth=0){
        if(depth>96||pos>=mod.end)return mod.end;
        if(word(pos)==='begin'){
          let j=pos+(word(pos+1)===':'?3:1);
          while(j<mod.end&&!['end','endcase'].includes(word(j))){
            const more=statement(j,from,conditions,depth+1);if(more<=j)break;
            j=more;
          }
          return word(j)==='end'?j+1:j;
        }
        if(word(pos)==='if'&&word(pos+1)==='('&&t[pos+1].pair>pos){
          const end=t[pos+1].pair,cond=text(pos+2,end);
          const yes=statement(end+1,from,[...conditions,cond],depth+1);
          return word(yes)==='else'?statement(yes+1,from,[...conditions,'!('+cond+')'],depth+1):yes;
        }
        if(['case','casez','casex'].includes(word(pos))){
          warn.add('含嵌套 case');let d=1;
          while(d&&++pos<mod.end){if(word(pos)==='endcase')d--;else if(['case','casez','casex'].includes(word(pos)))d++;}
          return pos+1;
        }
        let end=pos;
        while(end<mod.end&&![';','end','endcase'].includes(word(end)))end++;
        const assignment=['<=','='].includes(word(pos+1));
        if(assignment&&refs.has(word(pos))){
          const add=(j,extra)=>{
            const to=word(j);if(!states.has(to)){if(to!==signal)warn.add('部分目标无法静态解析');return;}
            const cond=[...conditions,extra].filter(Boolean).join(' && ');
            choices.add(to);
            for(const source of from)edges.push({from:source,to,guard:cond||'无条件',loc:location(j)});
          };
          let ternary=pos+2;while(ternary<end&&word(ternary)!=='?')ternary++;
          if(ternary<end&&word(ternary+2)===':'&&ternary+4===end){
            const cond=text(pos+2,ternary);add(ternary+1,cond);add(ternary+3,'!('+cond+')');
          }else if(pos+3===end)add(pos+2,'');
          else warn.add('部分赋值为复杂表达式');
        }
        return word(end)===';'?end+1:end;
      }
      while(k<mod.end&&word(k)!=='endcase'){
        const from=[];
        if(word(k)==='default'){warn.add('默认分支仅能静态定位');k++;}
        else{
          while(ident(word(k))){
            const name=word(k++);
            if(states.has(name)){from.push(name);choices.add(name);}else warn.add('状态值未解析');
            if(word(k)!==',')break;k++;
          }
        }
        if(word(k)!==':'){warn.add('未完整识别 case');break;}
        const next=statement(k+1,from);
        if(next<=k)break;
        k=next;
      }
      const labels=decls.get(signal)||[...states.values()].filter(v=>choices.has(v.name));
      if(labels.length<2||!edges.length&&!decls.has(signal))continue;
      const unique=new Set(labels.map(v=>v.code));
      if(unique.size!==labels.length)warn.add('存在重复编码');
      const symbol=mod.symbols.get(signal);
      results.push({module:mod.name,signal,encoding:encoding(labels),states:labels,edges,
        loc:location(symbol?.token?.i??i+2),notes:[...warn]});
    }
    for(const [key,labels] of decls){
      if(labels.length<2||results.some(r=>r.signal===key)||!/(?:state|fsm)/i.test(key))continue;
      if([...aliases.values()].some(others=>others.has(key)))continue;
      const index=t.findIndex((p,k)=>k>=mod.start&&k<mod.end&&p.v===key);
      results.push({module:mod.name,signal:key,encoding:encoding(labels),states:labels,edges:[],
        loc:location(index<0?mod.start:index),notes:['仅识别到类型声明']});
    }
    return results;
  }
  return {extract:mods=>mods.flatMap(machines),encoding,literal};
});
