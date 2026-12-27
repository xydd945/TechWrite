/* Instance-aware navigation for ordinary SV modules, ANSI and split port
   declarations. Deliberately refuse ambiguous semantic rewrites. Project
   elaborators can provide richer symbols via an explicitly started LSP. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else if(typeof document==='undefined'){
    let project=null;
    root.onmessage=({data})=>{
      try{
        const {op,params,id}=data;
        if(op==='build')project=api.build(params);
        const result=op==='build'?project.summary():project[op](...params);
        root.postMessage({id,result});
      }catch(e){root.postMessage({id:data.id,error:e.message});}
    };
  }else root.SF.designSymbols=api;
})(globalThis,function(){
  'use strict';
  const id=/^[a-zA-Z_][\w$]*$/;
  const reserved=new Set(('always always_ff always_latch always_comb assign begin end default generate endgenerate module endmodule initial final automatic static interface endinterface logic bit int reg wire tri signed unsigned struct union instance input output inout ref parameter localparam package import class endclass default disable event for forever foreach function endfunction task endtask wait enum typedef time if else case endcase casez casex repeat break continue assert assume restrict property endproperty sequence endsequence return while join fork xnor xor nor and not buf or supply0 supply1 integer real string type shortint longint byte void var null new this program clocking posedge negedge').split(' '));
  const isName=t=>!!t&&id.test(t.v)&&!reserved.has(t.v);
  const directions=['input','output','inout','ref'];
  const decl=new Set([...directions,'wire','reg','logic','bit','tri','int','integer','genvar','time','parameter','localparam','byte','string','real','var','shortint','longint']);
  const pathKey=p=>p.replace(/\\/g,'/').replace(/^\/\/\?\//,'').replace(/^[A-Z]:/,v=>v.toLowerCase());
  function scan(file){
    const src=file.text,t=[],stack=[],lines=[0];
    for(let p=src.indexOf('\n');p!==-1;p=src.indexOf('\n',p+1))lines.push(p+1);
    const rx=/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$)|\\[^\s]*|\x60\w+|[a-zA-Z_$][\w$]*|\d[\w']*|::|<=|==|=>|!=|>=|[^\s]/g;
    let issue='';
    for(const match of src.matchAll(rx)){
      const v=match[0];
      if(v.startsWith('//')||v.startsWith('/*')||v.startsWith('"'))continue;
      const token={v,at:match.index,i:t.length};
      if(['(','[','{'].includes(v))stack.push(token);
      if([')',']','}'].includes(v)){
        const l=stack.pop();
        if(l&&'() [] {}'.includes(l.v+v)){l.pair=token.i;token.pair=l.i;}
        else issue='存在未配对括号';
      }
      t.push(token);
    }
    if(stack.length)issue='存在未闭合括号';
    function locate(at){
      let a=0,b=lines.length;
      while(a+1<b){const m=(a+b)>>1;if(lines[m]<=at)a=m;else b=m;}
      const text=src.slice(lines[a],(lines[a+1]??src.length+1)-1).replace(/\r$/,'');
      return {path:file.path,line:a,column:at-lines[a],text};
    }
    return {...file,t,locate,issue,lines};
  }
  function parts(t,from,end){
    const list=[];
    for(let i=from;i<end;i++){
      if(t[i].pair>i){i=t[i].pair;continue;}
      if(t[i].v===','){list.push([from,i]);from=i+1;}
    }
    if(from<end)list.push([from,end]);
    return list;
  }
  function findDecl(m,start,end,header=false){
    let dir='',kind=header?'端口':'信号',widths=[];
    const {t}=m.file;
    for(const [from,to] of parts(t,start,end)){
      let token=null,isType=false;
      for(let i=from;i<to;i++){
        const p=t[i],v=p.v;
        if(v==='=')break;
        if(directions.includes(v)){dir=v;kind='端口';isType=true;widths=[];continue;}
        if(v==='localparam'||v==='parameter'){kind='参数';isType=true;continue;}
        if(p.pair>i){
          if(v==='['&&!token){
            if(!isType){widths=[];isType=true;}
            widths.push(m.file.text.slice(p.at,t[p.pair].at+1));
          }
          i=p.pair;continue;
        }
        if(isName(p))token=p;
      }
      if(!token)continue;
      const name=token.v;
      const def={name,token,kind,dir,packed:widths.join('')};
      if(!m.symbols.has(name))m.symbols.set(name,def);
      else{
        const old=m.symbols.get(name);
        if(old.kind==='端口'&&dir&&!old.dir)Object.assign(old,{dir,packed:def.packed});
        else if(!header&&token!==old.token)m.shadow.add(name);
      }
      m.definitions.add(token.i);
    }
  }
  function modules(file){
    const {t}=file,items=[];
    for(let i=0;i<t.length;i++){
      if(!['module','interface'].includes(t[i].v))continue;
      const start=i,name=t[i+(['automatic','static'].includes(t[i+1]?.v)?2:1)];
      if(!isName(name))continue;
      const close=t[start].v==='module'?'endmodule':'endinterface';
      let end=name.i;
      while(end<t.length&&t[end].v!==close)end++;
      const m={file,name:name.v,token:name,start,end,symbols:new Map(),definitions:new Set(),shadow:new Set(),instances:[],slots:new Map(),unsafe:file.issue};
      if(end>=t.length)m.unsafe='模块没有结束标记';
      items.push(m);
      let h=name.i+1;
      if(t[h]?.v==='#'&&t[h+1]?.pair>h){
        findDecl(m,h+2,t[h+1].pair);h=t[h+1].pair+1;
      }
      if(t[h]?.v==='('&&t[h].pair>h){
        findDecl(m,h+1,t[h].pair,true);h=t[h].pair+1;
      }
      m.head=h;
      for(let j=h;j<end;j++){
        if(!decl.has(t[j].v))continue;
        if(['.','::'].includes(t[j-1]?.v))continue;
        let last=j+1;
        while(last<end&&![';',')'].includes(t[last].v)){
          if(t[last].pair>last)last=t[last].pair;
          last++;
        }
        findDecl(m,j,last);j=last;
      }
      i=end;
    }
    return items;
  }
  function bindInstances(m,byName){
    const {t}=m.file;
    for(let i=m.head;i<m.end;i++){
      if(!byName.has(t[i].v))continue;
      let j=i+1;
      const args=[];
      if(t[j]?.v==='#'&&t[j+1]?.pair>j){
        for(const [from,to] of parts(t,j+2,t[j+1].pair)){
          if(t[from].v==='.'&&from+1<to)args.push(t[from+1]);
        }
        j=t[j+1].pair+1;
      }
      const type=t[i];
      while(isName(t[j])){
        const instName=t[j++];
        while(t[j]?.v==='['&&t[j].pair>j)j=t[j].pair+1;
        if(t[j]?.v!=='('||!(t[j].pair>j))break;
        const last=t[j].pair,inst={type:type.v,token:type,name:instName.v,links:new Map(),args,at:instName};
        for(const token of args)m.slots.set(token.i,{instance:inst,token,parameter:true});
        for(const [from,to] of parts(t,j+1,last)){
          if(t[from]?.v!=='.'||from+1>=to)continue;
          const token=t[from+1];
          const arg=t[from+2];
          const item={token,instance:inst,implicit:from+2===to,
            actual:arg?.v==='('&&arg.pair===from+4&&isName(t[from+3])?t[from+3]:null};
          if(inst.links.has(token.v))m.unsafe='同一端口重复连接';
          inst.links.set(token.v,item);
          m.slots.set(token.i,item);
        }
        m.instances.push(inst);
        i=last;
        if(t[last+1]?.v!==',')break;
        j=last+2;
      }
    }
  }
  function build(files){
    const units=files.map(scan),all=units.flatMap(modules),byName=new Map();
    for(const m of all){
      if(!byName.has(m.name))byName.set(m.name,[]);
      byName.get(m.name).push(m);
    }
    for(const m of all)bindInstances(m,byName);
    function unique(name){
      const matches=byName.get(name)||[];
      if(matches.length!==1)throw Error(matches.length?'模块重名，请先选择唯一的工程源集':'无法确定所属模块 '+name);
      return matches[0];
    }
    function resolve(path,line,column){
      const file=units.find(x=>pathKey(x.path)===pathKey(path));
      if(!file)throw Error('该文件不属于当前分析源集');
      const at=file.lines[line]+column;
      const token=file.t.find(t=>isName(t)&&t.at<=at&&t.at+t.v.length>=at);
      if(!token)throw Error('将光标放在模块、端口或信号名称上');
      let m=all.find(x=>x.file===file&&x.start<=token.i&&x.end>token.i);
      if(!m)throw Error('标识符不在可识别的模块内');
      const slot=m.slots.get(token.i);
      if(slot)m=unique(slot.instance.type);
      else if(m.token===token||m.instances.some(inst=>inst.token===token)){
        return {module:token.v,name:token.v,moduleName:true};
      }else if(file.t[token.i-1]?.v==='.'){
        const inst=m.instances.filter(it=>it.name===file.t[token.i-2]?.v);
        if(inst.length!==1)throw Error('需要语言服务来确定成员的类型');
        m=unique(inst[0].type);
      }
      if(!m.symbols.has(token.v))throw Error('没有识别到 '+m.name+'.'+token.v+' 的声明');
      return {module:m.name,name:token.v};
    }
    function collect(target,next){
      const {name,moduleName}=target,m=unique(target.module);
      const symbol=moduleName?{kind:'模块',token:m.token}:m.symbols.get(name);
      if(!symbol)throw Error('声明已更改，请刷新工程');
      const rename=next!==undefined;
      const issues=new Set(),refs=[],seen=new Set();
      if(rename){
        if(!id.test(next)||reserved.has(next)||next===name)throw Error('请输入不同的合法标识符');
        if(m.symbols.has(next)||byName.has(next)||m.instances.some(x=>x.name===next))throw Error('新名称与已有声明冲突');
      }
      if(m.shadow.has(name))issues.add('模块内存在同名声明或局部遮蔽');
      function add(owner,token,role,replacement=next,instance=''){
        const file=owner.file,key=file.path+'\0'+token.at;
        if(seen.has(key))return;
        seen.add(key);
        if(owner.unsafe)issues.add(owner.name+' · '+owner.unsafe);
        const span=file.locate(token.at);
        refs.push({...span,at:token.at,length:token.v.length,role,instance,scope:owner.name,
          before:token.v,after:replacement??token.v});
      }
      add(m,symbol.token,'定义');
      if(moduleName&&m.file.t[m.end+1]?.v===':'&&m.file.t[m.end+2]?.v===m.name)add(m,m.file.t[m.end+2],'结束标签');
      if(!moduleName){
        const t=m.file.t;
        for(let i=m.start;i<m.end;i++){
          const p=t[i];
          if(p.v!==name||p===symbol.token)continue;
          const slot=m.slots.get(i);
          if(slot){
            if(slot.implicit)add(m,p,'简写实参',rename?name+'('+next+')':name,slot.instance.name);
            continue;
          }
          if(['.','::'].includes(t[i-1]?.v)||t[i+1]?.v==='::'||t[i-1]?.v?.startsWith('\x60'))continue;
          if(m.instances.some(inst=>p===inst.at||p===inst.token))continue;
          const kind=m.definitions.has(i)?'声明':(/^(?:<=|=)$/.test(t[i+1]?.v)?'驱动':'引用');
          add(m,p,kind);
        }
      }
      for(const owner of all){
        for(const inst of owner.instances){
          const match=inst.type===target.module;
          if(match&&moduleName)add(owner,inst.token,'实例',next,inst.name);
          else if(match&&symbol.kind==='参数'){
            for(const arg of inst.args)if(arg.v===name)add(owner,arg,'实例参数',next,inst.name);
          }
          else if(match&&symbol.kind==='端口'){
            const port=inst.links.get(name),wild=inst.links.get('*');
            if(port)add(owner,port.token,port.implicit?'简写端口':'实例端口',
              rename&&port.implicit?next+'('+name+')':next,inst.name);
            else if(wild){
              if(!owner.symbols.has(name))issues.add('无法证明通配连接的实参 '+owner.name+'.'+inst.name);
              else add(owner,wild.token,'通配端口',rename?next+'('+name+'), .*':'*',inst.name);
            }
          }
          if(!moduleName&&owner===m){
            const wild=inst.links.get('*');
            const child=byName.get(inst.type)||[];
            if(wild&&!inst.links.has(name)&&child.some(x=>x.symbols.get(name)?.kind==='端口')){
              add(owner,wild.token,'通配实参',rename?name+'('+next+'), .*':'*',inst.name);
            }
          }
        }
        const t=owner.file.t;
        for(let i=owner.start;i<owner.end;i++){
          if(t[i].v!=='\x60define'&&t[i].v!=='\x60include'&&t[i].v!=='\x60ifdef')continue;
          if(owner===m||owner.instances.some(v=>v.type===m.name))issues.add('涉及宏或条件编译，需使用完整语言服务确认');
        }
        if(!moduleName){
          for(let i=owner.head;i<owner.end;i++){
            const p=t[i];
            if(p.v!==name||t[i-1]?.v!=='.'||owner.slots.has(i))continue;
            const instances=owner.instances.filter(x=>x.name===t[i-2]?.v&&x.type===m.name);
            if(instances.length===1)add(owner,p,'层级引用',next,instances[0].name);
            else if(instances.length>1)issues.add('存在同名层级实例');
          }
        }
      }
      if(rename&&issues.size)throw Error([...issues].join('。'));
      const changes=[];
      if(rename)for(const file of units){
        const edits=refs.filter(x=>x.path===file.path).sort((a,b)=>a.at-b.at);
        if(!edits.length)continue;
        const pieces=[];let offset=0;
        for(const item of edits){
          if(item.at<offset||file.text.slice(item.at,item.at+item.length)!==item.before)throw Error('引用位置发生变化');
          pieces.push(file.text.slice(offset,item.at),item.after);
          offset=item.at+item.length;
        }
        pieces.push(file.text.slice(offset));
        changes.push({path:file.path,expected:file.text,content:pieces.join('')});
      }
      return {target,kind:symbol.kind,packed:symbol.packed,dir:symbol.dir,refs,changes,issues:[...issues]};
    }
    function summary(){
      return all.map(m=>({name:m.name,...m.file.locate(m.token.at),
        symbols:[...m.symbols.values()].map(d=>({name:d.name,kind:d.kind,dir:d.dir,packed:d.packed,...m.file.locate(d.token.at)})),
        instances:m.instances.map(it=>({type:it.type,name:it.name,...m.file.locate(it.at),
          connections:Object.fromEntries([...it.links].map(([key,v])=>[key,v.implicit?key:v.actual?.v]))}))}));
    }
    let stateMachines;
    function machines(){
      if(stateMachines)return stateMachines;
      if(typeof module==='object'&&module.exports)stateMachines=require('./fsm-syntax').extract(all);
      else{
        if(typeof importScripts==='function'&&!globalThis.SF?.fsmSyntax)importScripts('fsm-syntax.js');
        stateMachines=globalThis.SF.fsmSyntax.extract(all);
      }
      return stateMachines;
    }
    return {summary,resolve,collect,machines};
  }
  return {build,pathKey,scan};
});
