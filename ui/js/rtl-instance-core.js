/* Collect module signatures on demand. This worker has no file, network or
 * compiler access. In particular it never expands includes or runs a Makefile.
 * Token objects are retained only for the header or declaration being parsed. */
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports){module.exports=api;return}
  let project;
  root.onmessage=({data})=>{
    try{
      const {id,op}=data;
      if(op==='inspect'){
        project=api.inspect(data);
        root.postMessage({id,units:project.units,preferred:project.preferred,parent:project.parent});
      }else if(op==='render'&&project){
        root.postMessage({id,...api.render(project,data.items,data.options)});
      }else throw Error('请重新选择 RTL 文件');
    }catch(e){root.postMessage({id:data.id,error:e.message})}
  };
})(globalThis,function(){
  'use strict';
  const idSV=/^(?:[a-zA-Z_][\w$]*|\\[^\s]+)$/;
  const idVHDL=/^(?:[a-zA-Z](?:[a-zA-Z0-9]|_[a-zA-Z0-9])*|\\[^\\\r\n]+\\)$/;
  const dirs=new Set(['input','output','inout','ref']);
  const svTypes=new Set(('wire logic bit int reg signed unsigned const var integer shortint longint byte real shortreal '+
    'realtime time string tri tri0 tri1 wand wor triand trior uwire supply0 supply1 interconnect type struct union enum packed interface').split(' '));
  const svWords=new Set([...dirs,...svTypes,...('module macromodule endmodule interface endinterface class endclass package endpackage import typedef automatic static '+
    'function endfunction task endtask assign begin end default generate endgenerate parameter localparam genvar always always_comb always_ff always_latch initial final '+
    'for foreach if else case endcase while repeat do return break continue input output or and not nor nand xor xnor buf bufif0 bufif1 '+
    'posedge negedge edge new this program endprogram clocking endclocking fork join join_none join_any virtual modport extern priority unique '+
    'assert property specify endspecify primitive endprimitive event void null alias bind wait disable force release timeunit timeprecision '+
    'inout protected local rand randc constraint cover covergroup endgroup context sequence endsequence inside matches dist implements extends '+
    'checker endchecker endproperty coverpoint randcase endgenerate config endconfig table endtable generate parameter casez casex defparam '+
    'packed assume before intersect tagged union design library forkjoin uwire randsequence export struct enum let type genvar specify '+
    'default deassign forever pulldown pullup time tran tranif0 tranif1 rtran').split(' ')]);
  const vhdlWords=new Set(('abs access after alias all and architecture array assert attribute begin block body buffer bus case component configuration constant context disconnect '+
    'downto else elsif end entity exit file for function generate generic group guarded if impure in inertial inout is label library linkage literal loop '+
    'map mod nand new next nor not null of on open or others out package port postponed procedure process protected pure range record register reject rem report return '+
    'rol ror select severity shared signal sla sll sra srl subtype then to transport type unaffected units until use variable wait when while with xnor xor').split(' '));
  const norm=(v,vhdl)=>vhdl&&!v.startsWith('\\')?v.toLowerCase():v;
  const ident=(v,vhdl=false)=>!!v&&(vhdl?idVHDL:idSV).test(v)&&!(vhdl?vhdlWords:svWords).has(norm(v,vhdl));
  const escaped=v=>v.startsWith('\\')?v+' ':v;
  const isDirective=v=>/^\x60(?:ifn?def|elsif|else|endif|include)$/.test(v);
  const pairs={'(':')','[':']','{':'}'};
  function* lex(text,vhdl,expression=false){
    const sv=/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$)|\\\S+|\x60\w+|[a-zA-Z_$][\w$]*|(?:\d[\d_]*)?'[sS]?[bBoOdDhH][\da-fA-F_xXzZ?]+|\d[\w']*|::|<=|==|=>|!=|>=|[^\s]/g;
    const vh=/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"]|"")*(?:"|$)|'[^'\n]'|\\[^\\\n]+\\|[a-zA-Z][\w]*|\d[\w]*|:=|=>|[^\s]/g;
    const re=vhdl?vh:sv;
    let line=1,next=text.indexOf('\n'),m;
    while((m=re.exec(text))){
      const v=m[0],at=m.index;
      if(v.startsWith('/*')||v.startsWith(vhdl?'--':'//')){
        if(expression)throw Error('连接表达式中不能包含注释');
        continue;
      }
      if(expression&&v.startsWith('"')&&(v.length===1||!v.endsWith('"')))throw Error('字符串缺少结束引号');
      // A macro body can itself contain whole module declarations.
      if(!vhdl&&/^\x60(?:define|undef|timescale|default_nettype|line|pragma|resetall|celldefine|endcelldefine|unconnected_drive|nounconnected_drive)$/.test(v)){
        let end=text.indexOf('\n',at);
        while(end!==-1&&text[end-(text[end-1]==='\r'?2:1)]==='\\')end=text.indexOf('\n',end+1);
        re.lastIndex=end<0?text.length:end+1;continue;
      }
      if(!vhdl&&v==='('&&text[at+1]==='*'&&!/^\s*\)/.test(text.slice(at+2,at+34))){
        const end=text.indexOf('*)',at+2);
        if(end>=0){re.lastIndex=end+2;continue}
      }
      while(next>=0&&next<at){line++;next=text.indexOf('\n',next+1)}
      yield {v,at,line};
    }
  }
  function advance(stack,value){
    if(value==='('||value==='['||value==='{')stack.push(pairs[value]);
    else if(value===')'||value===']'||value==='}'){
      if(stack.pop()!==value)throw Error('接口括号未配对');
    }
  }
  // Keep expression spelling, including quoted strings and escaped names,
  // without copying a comment from a formal declaration into an association.
  function spelling(tokens){
    let text='',end=-1;
    for(const t of tokens){
      if(end!==-1&&t.at!==end)text+=' ';
      text+=t.v;end=t.at+t.v.length;
    }
    return text;
  }
  function split(tokens,delimiter){
    const parts=[],stack=[];let start=0;
    for(let i=0;i<tokens.length;i++){
      const {v}=tokens[i];
      if(v===delimiter&&!stack.length){parts.push(tokens.slice(start,i));start=i+1;continue}
      advance(stack,v);
    }
    if(stack.length)throw Error('接口括号未闭合');
    if(start<tokens.length)parts.push(tokens.slice(start));
    return parts;
  }
  function group(tokens,from){
    if(tokens[from]?.v!=='(')throw Error('缺少接口列表的左括号');
    const stack=[];
    for(let i=from;i<tokens.length;i++){
      advance(stack,tokens[i].v);
      if(!stack.length)return {tokens:tokens.slice(from+1,i),end:i+1};
    }
    throw Error('接口括号未闭合');
  }
  function unit(token,dialect,kind){
    return {name:token.v,kind,dialect,line:token.line,at:token.at,params:[],ports:[],error:''};
  }
  function validate(m){
    const seen=new Set();
    for(const f of [...m.params,...m.ports]){
      const key=norm(f.name,m.dialect==='vhdl');
      if(seen.has(key)){m.error='接口名称重复 · '+f.name;return}
      seen.add(key);
    }
  }
  function svList(tokens,params){
    let dir='',type='',local=false;
    const rows=[];
    for(const field of split(tokens,',')){
      if(!field.length)throw Error('不支持没有名称的位置端口');
      if(field.some(t=>isDirective(t.v)))throw Error('接口包含条件编译或 include，请先展开对应的接口声明');
      if(!params&&field[0].v==='.'){
        if(!ident(field[1]?.v)||group(field,2).end!==field.length)throw Error('无法识别外部端口名');
        rows.push({name:field[1].v,dir:'',type:'',unpacked:'',value:'',alias:true});continue;
      }
      let name=-1,equals=field.length,first=0;
      const stack=[];
      for(let i=0;i<field.length;i++){
        const v=field[i].v;
        if(!stack.length){
          if(v==='='){equals=i;break}
          if(params&&(v==='parameter'||v==='localparam')){
            local=v==='localparam';first=i+1;type='';continue;
          }
          if(!params&&dirs.has(v)){
            dir=v;type='';first=i+1;continue;
          }
          if(idSV.test(v))name=i;
          if(v==='('&&name>=0&&field[i-1].v[0]!=='\x60')throw Error('不支持以表达式作为端口名');
        }
        advance(stack,v);
      }
      if(local)continue;
      if(name<first||!ident(field[name]?.v))throw Error('无法确定接口名称 · '+spelling(field).slice(0,90));
      if(name>first)type=spelling(field.slice(first,name));
      const suffix=field.slice(name+1,equals);
      if(suffix.length&&suffix[0].v!=='[')throw Error('端口名称后有无法识别的语法 · '+field[name].v);
      const value=spelling(field.slice(equals+1));
      rows.push({name:field[name].v,dir:params?'parameter':dir,type,unpacked:spelling(suffix),value});
    }
    return rows;
  }
  function svHeader(m,tokens){
    let i=0;
    if(tokens[i]?.v==='#'){
      const list=group(tokens,i+1);
      m.params=svList(list.tokens,true);
      i=list.end;
    }
    if(tokens[i]?.v==='('){
      const list=group(tokens,i);
      m.ports=svList(list.tokens,false);i=list.end;
    }
    if(i!==tokens.length)throw Error('无法解析模块头 · '+spelling(tokens.slice(i)).slice(0,90));
    return {hasParams:tokens[0]?.v==='#',ports:new Map(m.ports.map(p=>[p.name,p]))};
  }
  function parseSV(text){
    const units=[],iter=lex(text,false);
    let m=null,last='',entry=null,statement=null,skip='',start=true,pending=null,nested=0;
    for(;;){
      const token=pending||iter.next().value;pending=null;
      if(!token)break;
      const {v,at}=token;
      if((v==='module'||v==='macromodule'||v==='interface')&&last!=='extern'&&(!m||v!=='interface')){
        let tag=iter.next().value;
        if(v==='interface'&&tag?.v==='class')continue;
        if(tag?.v==='automatic'||tag?.v==='static')tag=iter.next().value;
        if(!tag||!ident(tag.v))continue;
        if(m){m.end=at;m.error||='未找到模块结束标记'}
        m=unit(tag,'sv',v==='interface'?'interface':'module');
        m.at=at;m.line=token.line;units.push(m);entry=null;statement=null;skip='';last='';start=true;nested=0;
        const header=[],brackets=[];
        try{
          let done=false,importing=false;
          for(let next=iter.next();!next.done;next=iter.next()){
            const t=next.value;
            // Recover at explicit module boundaries, even if the previous
            // declaration is still being edited and an opening '(' remains.
            if(['module','macromodule','endmodule','endinterface'].includes(t.v)){
              pending=t;break;
            }
            if(!header.length&&t.v==='import')importing=true;
            if(importing){if(t.v===';')importing=false;continue}
            if(!brackets.length&&t.v===';'){done=true;break}
            advance(brackets,t.v);header.push(t);
          }
          if(!done)throw Error('模块头缺少分号');
          entry=svHeader(m,header);
        }catch(e){m.error=e.message}
        continue;
      }
      last=v;
      if(!m)continue;
      if(v===(m.kind==='module'?'endmodule':'endinterface')){
        m.end=at+v.length;validate(m);m=null;continue;
      }
      if(!entry||m.error)continue;
      if(skip){if(v===skip){skip='';start=true}continue}
      if(['function','task','class','covergroup','specify','clocking'].includes(v)){
        skip=v==='covergroup'?'endgroup':'end'+v;statement=null;continue;
      }
      if(isDirective(v)){start=true;continue}
      if(v==='begin'||v==='generate'){nested++;start=false;continue}
      if(v==='end'||v==='endgenerate'){nested=Math.max(0,nested-1);start=true;continue}
      if(nested)continue;
      if(v===';'){
        if(statement){
          try{
            if(statement[0].v==='parameter'){
              m.params.push(...svList(statement,true));
            }else for(const row of svList(statement,false)){
              const port=entry.ports.get(row.name);
              if(port&&!port.dir)Object.assign(port,row);
            }
          }catch(e){m.error=e.message}
        }
        statement=null;start=true;continue;
      }
      if(start&&(dirs.has(v)||(v==='parameter'&&!entry.hasParams)))statement=[];
      if(statement)statement.push(token);
      start=false;
    }
    if(m){m.end=text.length;m.error||='未找到模块结束标记'}
    return units;
  }
  function vhList(tokens,generic){
    const rows=[];
    for(const part of split(tokens,';')){
      if(!part.length)continue;
      let i=0;
      if(/^(constant|signal|variable|file)$/i.test(part[0].v))i++;
      const colon=part.findIndex(t=>t.v===':');
      if(colon<=i)throw Error('无法确定 VHDL 接口名称 · '+spelling(part).slice(0,90));
      const names=split(part.slice(i,colon),',');
      i=colon+1;
      let dir=generic?'generic':'in';
      if(/^(in|out|inout|buffer|linkage)$/i.test(part[i]?.v||'')){
        if(!generic)dir=part[i].v.toLowerCase();i++;
      }
      const assign=part.findIndex(t=>t.v===':=');
      const type=spelling(part.slice(i,assign<0?part.length:assign));
      const value=assign<0?'':spelling(part.slice(assign+1));
      for(const name of names){
        if(name.length!==1||!ident(name[0]?.v,true))throw Error('无法识别 VHDL 接口 · '+spelling(name));
        rows.push({name:name[0].v,dir,type,value,unpacked:''});
      }
    }
    return rows;
  }
  function parseVhdl(text){
    const units=[];
    let pending=null,m=null,list=null,block='',finish=false;
    const stack=[];
    for(const token of lex(text,true)){
      const v=token.v.toLowerCase();
      if(!m){
        if(pending){
          if(pending.tag&&v==='is'){
            m=unit(pending.tag,'vhdl','entity');m.at=pending.at;units.push(m);
            pending=null;block='';list=null;stack.length=0;finish=false;continue;
          }
          if(!pending.tag&&ident(token.v,true)){pending.tag=token;continue}
          pending=null;
        }
        if(v==='entity')pending={at:token.at};
        continue;
      }
      if(finish){
        if(v===';'){m.end=token.at+1;validate(m);m=null;finish=false;continue}
        if(v==='entity'||norm(token.v,true)===norm(m.name,true))continue;
        finish=false;
      }
      if(!block){
        if(v==='end')finish=true;
        if(v==='port'||v==='generic')block=v;
        continue;
      }
      if(!list){
        if(v!=='('){block='';continue}
        list=[];stack.push(')');continue;
      }
      if(v===')'&&stack.length===1){
        try{m[block==='generic'?'params':'ports']=vhList(list,block==='generic')}
        catch(err){m.error=err.message}
        list=null;block='';stack.length=0;continue;
      }
      try{advance(stack,v)}catch(err){m.error=err.message}
      list.push(token);
    }
    if(m){m.end=text.length;m.error||='未找到实体结束标记'}
    return units;
  }
  // Select by source offset and line as well as name. Separate definitions
  // behind different compilation guards may legitimately have the same name.
  function choose(units,{preferred,caret}){
    if(preferred){
      const hit=units.findIndex(m=>(!preferred.name||norm(m.name,m.dialect==='vhdl')===norm(preferred.name,m.dialect==='vhdl'))&&
        (!preferred.line||preferred.line===m.line));
      if(hit>=0)return hit;
      const named=units.filter(m=>m.name===preferred.name);
      if(named.length===1)return units.indexOf(named[0]);
      throw Error('定义位置已发生变化，请从文件树重新选择 RTL 文件');
    }
    if(caret!=null){
      const i=units.findIndex(m=>m.at<=caret&&caret<m.end);
      if(i>=0)return i;
    }
    return Math.max(0,units.findIndex(m=>!m.error));
  }
  function targetNames(text,vhdl,offset){
    let name='',unitName='',step=0,inside=false,previous='';
    const names=new Set();
    for(const t of lex(text,vhdl)){
      const v=norm(t.v,vhdl);
      if(vhdl){
        if(t.at<=offset){
          if(v==='architecture')step=1;
          else if(step===1)step=2;
          else if(step===2&&v==='of')step=3;
          else if(step===3){step=0;name=v}
          else step=0;
        }
      }else{
        if(['module','macromodule','interface'].includes(v)){
          if(t.at>offset)break;
          names.clear();inside=true;step=1;unitName='';
        }else if(step===1&&v!=='automatic'&&v!=='static'){unitName=v;step=0}
        if(v==='endmodule'||v==='endinterface'){
          if(t.at>=offset){name=unitName;break}
          names.clear();inside=false;unitName='';
        }
      }
      if(vhdl||inside){
        if(v.startsWith('u_'))names.add(v);
        if(v===(vhdl?':':'(')&&ident(previous,vhdl))names.add(previous);
      }
      previous=v;
      if(inside&&t.at<=offset&&unitName)name=unitName;
    }
    return {name:vhdl||inside?name:'',names};
  }
  function inspect({text,dialect,caret,preferred,target}){
    if(typeof text!=='string')throw Error('无法读取 RTL 源码');
    const vh=dialect==='vhdl';
    const units=vh?parseVhdl(text):parseSV(text);
    if(!units.length)throw Error(vh?'没有找到 entity 声明':'没有找到可例化的 module 或 interface 声明');
    const dest=target?targetNames(target.text??text,vh,target.offset):{name:'',names:new Set()};
    const used=new Set(dest.names),suffix=new Map();
    for(const m of units){
      const stem='u_'+m.name.replace(/^\\|\\$/g,'').replace(/[^a-zA-Z0-9_]/g,'_').replace(/_+/g,'_').replace(/^_+|_+$/g,'');
      const base=stem==='u_'?'u_inst':stem;
      const key=norm(base,vh);
      let n=suffix.get(key)||0;
      while(used.has(n?key+'_'+n:key))n++;
      for(const p of m.params)p.initial=defaultValue(p,'literal',vh);
      m.suggest=n?base+'_'+n:base;used.add(norm(m.suggest,vh));suffix.set(key,n+1);
    }
    return {units,preferred:choose(units,{caret,preferred}),parent:dest.name,names:dest.names};
  }
  const scalar=/^(?:[+-]?(?:\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|(?:\d[\d_]*)?'[sS]?[bBoOdDhH][\da-fA-FxXzZ?_]+|'[01xXzZ])|"(?:[^"\\]|\\.)*"|'[^']')$/;
  function defaultValue(p,mode,vh){
    if(mode==='same'||!p.value)return p.name;
    if(mode==='literal'&&(scalar.test(p.value)||(vh&&/^(true|false)$/i.test(p.value))))return p.value;
    return '';
  }
  function checkExpression(value,vh){
    const stack=[];
    for(const t of lex(value,vh,true)){
      if(!stack.length&&(t.v===','||t.v===';'))throw Error('多余的分隔符');
      advance(stack,t.v);
    }
    if(stack.length)throw Error('括号未闭合');
    if(/[\r\n]/.test(value))throw Error('请使用单行表达式');
  }
  function emit(m,edit,{indent,comments},warnings){
    const vh=m.dialect==='vhdl';
    const label=name=>vh?name:escaped(name);
    const lines=[],params=[],ports=[];
    const get=(values,i,def)=>Object.hasOwn(values||{},i)?String(values[i]).trim():def;
    function verify(p,value){
      try{checkExpression(value,vh)}catch(e){throw Error(p.name+' · '+e.message)}
    }
    for(let i=0;i<m.params.length;i++){
      const p=m.params[i];
      const fallback=defaultValue(p,edit.paramMode||'literal',vh);
      const value=get(edit.params,i,fallback);
      if(!value){
        if(!p.value)throw Error('参数 '+p.name+' 没有默认值，请填写参数');
        continue;
      }
      if(!p.value&&value===p.name)warnings.add('必填参数使用同名映射，请核对上层定义');
      verify(p,value);params.push({p,value});
    }
    let empty=0;
    for(let i=0;i<m.ports.length;i++){
      const p=m.ports[i];
      const same=edit.prefix?edit.prefix+p.name:p.name;
      const value=get(edit.ports,i,edit.portMode==='open'?'':same);
      if(!value)empty++;
      if(vh&&(!value||/^open$/i.test(value))&&p.dir==='in'&&!p.value)
        throw Error('输入 '+p.name+' 没有默认值，不能设为 open');
      if(value)verify(p,value);
      ports.push({p,value:value||(vh?'open':'')});
    }
    if(empty)warnings.add(m.name+' 有 '+empty+' 个未连接端口');
    const name=label(edit.instance);
    function list(rows,level){
      let width=0;
      for(const {p} of rows)width=Math.max(width,Math.min(60,label(p.name).length));
      rows.forEach(({p,value},i)=>{
        const formal=label(p.name).padEnd(width);
        const actual=vh?value:escaped(value);
        const association=vh?formal+' => '+actual:'.'+formal+' ('+actual+')';
        const sep=i===rows.length-1?'':',';
        const spec=[p.dir,p.type,p.unpacked].filter(Boolean).join(' ');
        const note=comments&&spec?'  '+(vh?'-- ':'// ')+spec.replace(/[\r\n]+/g,' '):'';
        lines.push(indent.repeat(level)+association+sep+note);
      });
    }
    if(vh){
      lines.push(name+' : entity work.'+m.name);
      if(params.length){lines.push(indent+'generic map (');list(params,2);lines.push(indent+')')}
      if(ports.length){lines.push(indent+'port map (');list(ports,2);lines.push(indent+')')}
      lines[lines.length-1]+=';';
    }else{
      let head=label(m.name);
      if(params.length){lines.push(head+' #(');list(params,1);head=')'}
      if(ports.length){lines.push(head+' '+name+' (');list(ports,1);lines.push(');')}
      else lines.push(head+' '+name+' ();');
    }
    return lines.join('\n');
  }
  function render(project,items,{indent='    ',comments=false}={}){
    if(!items?.length)throw Error('请选择要例化的模块');
    if(!/^[ \t]+$/.test(indent))indent='    ';
    const names=new Set(),definitions=new Map(),warnings=new Set(),parts=[];
    let recursive=false,count=0;
    for(const edit of items){
      const m=project.units[edit.id];
      if(!m||m.error)throw Error(m?.error||'模块不存在');
      const vh=m.dialect==='vhdl',instance=String(edit.instance??m.suggest).trim();
      if(!ident(instance,vh))throw Error('实例名无效或使用了保留字 · '+m.name);
      const key=norm(instance,vh),moduleKey=norm(m.name,vh);
      if(definitions.has(moduleKey)&&definitions.get(moduleKey)!==m)
        throw Error('同名模块 '+m.name+' 有多处定义，请按起始行选择其中一处');
      definitions.set(moduleKey,m);
      if(names.has(key))throw Error('本次例化的实例名重复 · '+instance);
      if(project.names.has(key))warnings.add('当前作用域中已使用 '+instance+'，请核对名称');
      names.add(key);
      if(norm(m.name,vh)===project.parent)recursive=true;
      parts.push(emit(m,{...edit,instance},{indent,comments},warnings));count+=m.ports.length;
    }
    return {code:parts.join('\n\n'),recursive,warnings:[...warnings],count};
  }
  return {inspect,render,defaultValue,parseSV,parseVhdl,ident};
});
