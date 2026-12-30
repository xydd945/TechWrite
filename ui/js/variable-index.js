/* Compact declaration catalog for the editor's existing block worker.
 * Only offsets and lexical scope events cross the worker boundary. Text and
 * comments stay in the immutable document, and are read for one hit only. */
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF||={}).variableIndex=api;
})(globalThis,function(){
  'use strict';
  const roles=['变量','常量','参数','输入端口','输出端口','双向端口','信号','模块','函数','类型','宏','属性','配置键','列','目标','元素'];
  const [VAR,CONST,PARAM,INPUT,OUTPUT,INOUT,SIGNAL,UNIT,FUNC,TYPE,MACRO,FIELD,KEY,COLUMN,TARGET,ELEMENT]=roles.map((_,i)=>i);
  const HDL=/^(systemverilog|verilog|svh?|vh?|sva)$/;
  const CLike=/^(c|cpp|csharp|objectivec|java|kotlin|go|rust|javascript|typescript|jsx|tsx|php)$/;
  const insensitive=/^(vhdl|sql|powershell|batch|ini)$/;
  const id=/[\p{L}_$][\p{L}\p{M}\p{N}_$]*/gu;
  const reserved=/^(?:return|if|else|switch|case|throw|raise|goto|break|continue|for|while|until|do|sizeof|typeid|using|delete|new|import|package|include|from|yield|await|assert|catch|default|finally|try|namespace|end|always|assign|endmodule|begin|initial|with|in|then|loop|and|or|not|typeof|pass|process|when|generate|wait|echo|print|print_r|include_once|always_ff|always_comb|always_latch)$/;
  const skipType=/^(input|output|inout|parameter|localparam|logic|reg|wire|signed|unsigned|integer|int|byte|time|bit|tri|real|shortint|longint|genvar|var|ref|automatic|static|const|typedef|enum|struct|union|string|type|void|task|function|virtual|class|local|public|private|protected|final|mut|unsigned|volatile|char|double|float|long|short|auto|bool|new|extern|inline|constexpr|signal|variable|constant)$/;
  const isSpecial=/^(?:python|ruby|r|yaml|toml|bash|tcl|makefile|filelist|powershell)$/;
  const normalize=(s,lang)=>insensitive.test(lang)?s.toLowerCase():s;
  // Bucket keys are only accelerators. A lookup always checks the source name.
  function keyOf(name){
    let value=0;
    for(let i=0;i<name.length;i++)value=(Math.imul(31,value)+name.charCodeAt(i))|0;
    return value>>>0;
  }
  const markers=['','*/','"""',"'''",'-->','\x60','#>'];
  function mask(raw,lang,ctx){
    // Preserve UTF-16 positions even for non-ASCII text and escaped literals.
    const hash=isSpecial.test(lang);
    const dash=lang==='vhdl'||lang==='sql'||lang==='lua';
    const xml=lang==='xml';
    const c=!hash&&!dash&&!xml;
    const single=lang!=='vhdl'&&!HDL.test(lang)&&lang!=='rust';
    if(lang==='batch'&&/^\s*(?:@?rem(?:\s|$)|::)/i.test(raw))return '';
    let pos=0,copy=0,result='';
    const re=/\/[*/]|--|<!--|<#|['"\x60#;]/g;
    function blank(begin,end){
      result+=raw.slice(copy,begin)+' '.repeat(end-begin);copy=end;pos=end;
    }
    if(ctx.stop){
      const end=raw.indexOf(markers[ctx.stop]);
      if(end<0)return '';
      blank(0,end+markers[ctx.stop].length);ctx.stop=0;
    }
    while(pos<raw.length){
      re.lastIndex=pos;
      const match=re.exec(raw);if(!match)break;
      const m=match[0],at=match.index;
      pos=re.lastIndex;
      if((m==='//'&&c&&lang!=='css')||(m==='--'&&dash)||(m==='#'&&(hash||lang==='ini'||lang==='php'))||
         (m===';'&&lang==='ini'))return result+raw.slice(copy,at);
      let stop=m==='/*'&&(c||lang==='sql')?1:m==='<!--'&&xml?4:m==='<#'&&lang==='powershell'?6:0;
      if(lang==='python'&&(m==='"'||m==="'")&&raw.startsWith(m.repeat(3),at)){
        stop=m==='"'?2:3;pos=at+3;
      }
      if(stop){
        const end=raw.indexOf(markers[stop],pos);
        if(end<0){ctx.stop=stop;return result+raw.slice(copy,at)}
        blank(at,end+markers[stop].length);continue;
      }
      if(m!=='"'&&!(m==="'"&&single)&&!(m==='\x60'&&/^(javascript|typescript|jsx|tsx|go|bash|rust)$/.test(lang)))continue;
      let closed=false;
      while(pos<raw.length){
        const ch=raw[pos++];
        if(ch==='\\'&&pos<raw.length){pos++;continue}
        if(ch===m){closed=true;break}
      }
      if(!closed&&m==='\x60')ctx.stop=5;
      if(ctx.at!=null&&at<ctx.at&&ctx.at<pos&&m!=="'")ctx.expandable=true;
      blank(at,pos);
    }
    return result+raw.slice(copy);
  }
  // Top-level comma separation, ignoring dimensions, expressions and calls.
  function fields(text,offset,fn,angle=false){
    let from=0,level=0;
    for(let i=0;i<=text.length;i++){
      const ch=text[i];
      if(ch==='('||ch==='['||ch==='{'||(angle&&ch==='<'))level++;
      else if(ch===')'||ch===']'||ch==='}'||(angle&&ch==='>'))level=Math.max(0,level-1);
      else if(i===text.length||(!level&&ch===',')){
        fn(text.slice(from,i),offset+from);from=i+1;
      }
    }
  }
  function parts(value,split,fn){
    let start=0;
    for(const m of value.matchAll(split)){
      fn(value.slice(start,m.index),start,m[0]);start=m.index+m[0].length;
    }
    if(start<value.length)fn(value.slice(start),start,'');
  }
  function matching(text,at){
    let depth=0;
    for(let i=at;i<text.length;i++){
      if(text[i]==='(')depth++;
      else if(text[i]===')'&&!--depth)return i;
    }
    return text.length;
  }
  const noAttr=s=>s.replace(/\[[^\]]*\]/g,m=>' '.repeat(m.length));
  const beforeValue=s=>{const i=s.indexOf('=');return i<0?s:s.slice(0,i)};
  const identifier=(s,first=false,hdl=true)=>{
    id.lastIndex=0;
    let token,chosen;
    while((token=id.exec(s))){
      if(hdl?skipType.test(token[0]):/^(mut|ref|const|static|readonly|final)$/.test(token[0]))continue;
      chosen=token;
      if(first)break;
    }
    return chosen;
  };
  const directions={input:INPUT,output:OUTPUT,inout:INOUT,in:INPUT,out:OUTPUT,buffer:OUTPUT,
    parameter:PARAM,localparam:CONST,genvar:VAR,ref:PARAM};
  const stride=6;
  function compile(rows,lang,prior={}){
    if(!lang||lang==='markdown'||lang==='log')return null;
    const ctx={...prior,levels:[...(prior.levels||[])]};
    const initial=ctx.depth||0;
    let depth=initial,min=depth,row=0,raw='',line='',columnBase=0;
    let blocks=null;
    const edges=[],defs=[];
    const sv=HDL.test(lang),braces=CLike.test(lang);
    const js=/^(?:javascript|typescript|jsx|tsx)$/.test(lang);
    const typed=/^(?:go|rust|kotlin|php)$/.test(lang)||js;
    function at(col,delta){
      depth=Math.max(0,depth+delta);min=Math.min(min,depth);
      edges.push(row,columnBase+col,depth);
    }
    function add(col,name,kind=VAR,level=depth){
      if(!name||col<0||name.length>512||col+name.length>raw.length)return;
      if(name[0]==='$'&&!js&&name.length>1){col++;name=name.slice(1)}
      defs.push([keyOf(normalize(name,lang)),row,columnBase+col,name.length,level,kind]);
    }
    function record(m,kind=VAR,base=0,n=1){
      if(m?.[n])add(base+m.index+m[0].lastIndexOf(m[n]),m[n],kind);
    }
    function parameters(text,col,first){
      fields(text,col,(value,offset)=>{
        const left=noAttr(value.split(/[=:]/,1)[0]);
        const m=identifier(left,first,false);
        if(m&&(first||m.index>0||!skipType.test(m[0])))add(offset+m.index,m[0],PARAM);
      },!first);
    }
    function verilog(){
      const macro=line.match(/^\s*\x60define\s+([\w$]+)/);
      if(macro){record(macro,MACRO);return}
      let mode=ctx.svMode||0;
      // Unit names are in the parent scope; ports and parameters belong to
      // the new scope. This also handles one-line modules with ANSI ports.
      const tokens=/\b(?:endmodule|endinterface|endpackage|endclass|endtask|endfunction|endprogram|endgenerate|end|module|interface|package|class|program|task|function|begin|generate)\b/g;
      function declarations(text,start){
        if(!text.trim())return;
        const re=/\b(input|output|inout|ref|parameter|localparam|genvar|wire|reg|logic|tri|bit|integer|int|shortint|longint|byte|real|time|string|var|uwire|wand|wor|event)\b|[;,]/g;
        let m,from=0,nested=0;
        function finish(end){
          if(!mode||end<=from)return;
          const piece=text.slice(from,end);
          const before=noAttr(beforeValue(piece).split(')',1)[0]);
          const nm=identifier(before);
          if(nm&&!reserved.test(nm[0]))add(start+from+nm.index,nm[0],mode-1);
        }
        while((m=re.exec(text))){
          const word=m[0];
          if(word===';'||word===','){
            if(word===','&&mode){
              for(let i=from;i<m.index;i++){
                if('({['.includes(text[i]))nested++;
                if(')}]'.includes(text[i]))nested=Math.max(0,nested-1);
              }
              if(nested){finish(m.index);mode=0}
            }
            finish(m.index);from=re.lastIndex;
            if(word===';'){mode=0;nested=0}
          }else{
            const role=directions[word];
            if(role!=null&&mode)finish(m.index);
            if(role!=null||!mode)mode=(role??SIGNAL)+1;
            from=re.lastIndex;
          }
        }
        finish(text.length);
        if(!/,\s*$/.test(text)&&!/\b(input|output|inout|wire|reg|logic|parameter|localparam|bit)\s*(?:\[[^\]]*\])?\s*$/.test(text))mode=0;
      }
      let from=0,m;
      while((m=tokens.exec(line))){
        declarations(line.slice(from,m.index),from);mode=0;from=tokens.lastIndex;
        const kind=m[0];
        if(kind.startsWith('end')){at(m.index,-1);continue}
        if(kind==='begin'||kind==='generate'){at(m.index,1);continue}
        const func=kind==='task'||kind==='function';
        const head=noAttr(line.slice(from).split(/[#(;]/,1)[0]);
        const nm=identifier(head,!func);
        if(nm){add(from+nm.index,nm[0],func?FUNC:UNIT);from+=nm.index+nm[0].length}
        at(from,1);
      }
      declarations(line.slice(from),from);ctx.svMode=mode;
    }
    function cFamily(){
      if(/^\s*#/.test(line)){record(line.match(/^\s*#\s*define\s+(\w+)/),MACRO);return}
      parts(line,/[;{}]/g,(segment,start,delimiter)=>{
        const trim=segment.trimStart(),pos=start+segment.length-trim.length;
        let opened=false;
        const named=trim.match(/^(?:(?:export|public|private|protected|abstract|sealed|static|typedef|pub|partial)\s+)*(class|struct|enum|union|namespace|interface|type|trait|record|object)\s+(?:class\s+)?([\p{L}_$][\p{L}\p{N}_$]*)/u);
        if(named)record(named,TYPE,pos,2);
        const open=trim.indexOf('(');
        const eq=trim.indexOf('=');
        const keyword=trim.split(/[^\w$]/,1)[0];
        const fn=/^(?:fn|fun|function|func)$/.test(keyword)||/^(?:(?:async|public|pub|private|export|inline|static|protected|default|unsafe)\s+)+(?:fn|func|function|fun)\b/.test(trim);
        const firstParen=open>=0&&eq!==open-1;
        const sig=open<0?'':trim.slice(0,open).trimEnd();
        const arrow=js&&trim.includes('=>');
        if(ctx.params&&trim){
          const close=trim.indexOf(')');
          parameters(close<0?trim:trim.slice(0,close),pos,typed);
          if(close>=0)ctx.params=false;
        }else if(!named&&trim&&!reserved.test(keyword)){
          const sigName=sig.match(/[\p{L}_$][\p{L}\p{N}_$]*$/u);
          const signature=firstParen&&(fn||(!js&&!typed&&sigName&&sigName.index>0&&
            !/[=+!?|()/%-]/.test(sig)&&!/^(?:const|auto|volatile)$/.test(sig.slice(0,sigName.index).trim())&&!sig.endsWith('.'+sigName[0])));
          if(signature||arrow){
            if(signature&&sigName)add(pos+sigName.index,sigName[0],FUNC);
            if(arrow)record(trim.match(/^(?:export\s+)?(?:let|const|var)\s+([\w$]+)/),FUNC,pos);
            const first=open>=0?open+1:Math.max(0,trim.indexOf('=')+1);
            const end=open>=0?matching(trim,open):trim.indexOf('=>');
            if(delimiter!==';'){
              at(pos+first,1);opened=true;ctx.pendingBody=delimiter!=='{';
              if(open>=0&&end===trim.length)ctx.params=true;
              parameters(trim.slice(first,end),pos+first,typed);
            }
          }else{
            const define=trim.match(/^(?:(?:export|public|private|static|protected|pub|readonly|final|lateinit|declare|async)\s+)*(const|let|var|val|static)\s+(?:mut\s+)?/);
            if(define){
              const kind=/^(const|val)$/.test(define[1])?CONST:VAR;
              fields(trim.slice(define[0].length),pos+define[0].length,(value,offset)=>{
                const left=beforeValue(value);
                const m=identifier((typed?left.split(':')[0]:noAttr(left)),typed,false);
                if(m)add(offset+m.index,m[0],kind);
              });
            }else if(lang==='go'&&trim.includes(':=')){
              fields(trim.slice(0,trim.indexOf(':=')),pos,(v,i)=>record(v.match(/^\s*(\w+)/),VAR,i));
            }else if(lang==='php'){
              record(trim.match(/^(?:(?:protected|public|private|static|global)\s+)*(?:\??\w+\s+)?\$([\p{L}_][\p{L}\p{N}_]*)\s*(?:=(?!=|>)|$)/u),VAR,pos);
            }else if(js||lang==='rust'||lang==='kotlin'){
              record(trim.match(/^(?:(?:public|private|static|readonly|pub)\s+)*([\p{L}_$][\p{L}\p{N}_$]*)\s*\??\s*:(?!:)/u),FIELD,pos);
            }else{
              // Strip array dimensions and templates before finding the name.
              let first=true,isDecl=false;
              const constant=/\b(?:constexpr|const|final|readonly)\b/.test(trim);
              fields(trim,pos,(value,offset)=>{
                const field=noAttr(beforeValue(value)).replace(/<[^<>]*>/g,v=>' '.repeat(v.length));
                const name=identifier(field,false,false);
                if(first){
                  first=false;
                  if(!name)return;
                  const prefix=field.slice(0,name.index);
                  isDecl=!!prefix.trim()&&!/[.()!?|/+%-]/.test(prefix)&&!prefix.trim().endsWith('::')&&
                    !reserved.test(prefix.trim().split(/\s+/,1)[0]);
                }
                if(isDecl&&name&&!/[()]/.test(field))add(offset+name.index,name[0],constant?CONST:VAR);
              },true);
            }
          }
        }
        if(delimiter==='{'){
          if(!opened&&!ctx.pendingBody)at(start+segment.length,1);
          ctx.pendingBody=false;
        }else if(delimiter==='}'){
          at(start+segment.length,-1);
        }else if(delimiter===';'&&ctx.pendingBody){
          at(start+segment.length,-1);ctx.pendingBody=false;ctx.params=false;
        }
      });
    }
    function python(){
      if(!line.trim())return;
      const indent=line.search(/\S/);
      while(ctx.levels.length&&indent<=ctx.levels.at(-1)&&!ctx.params){ctx.levels.pop();at(0,-1)}
      const fn=line.match(/^\s*(?:async\s+)?(def|class)\s+([\p{L}_][\p{L}\p{M}\p{N}_]*)/u);
      if(fn||ctx.params){
        const start=fn?line.indexOf('(',fn[0].length)+1:0;
        if(fn){
          record(fn,fn[1]==='def'?FUNC:TYPE,0,2);
          ctx.levels.push(indent);at(fn[0].length,1);
          if(!start||fn[1]==='class')return;
        }
        const end=line.indexOf(')',start);
        parameters(line.slice(start,end<0?line.length:end),start,true);
        ctx.params=end<0;return;
      }
      const target=line.match(/^\s*(?:for\s+)?([\p{L}_][\p{L}\p{M}\p{N}_]*(?:\s*,\s*[\p{L}_][\p{L}\p{M}\p{N}_]*)*)\s*(?::|=(?!=)|\bin\b)/u);
      if(target){
        const start=target[0].indexOf(target[1]);
        for(const tok of target[1].matchAll(id))add(start+tok.index,tok[0],/^[A-Z][A-Z0-9_]+$/.test(tok[0])?CONST:VAR);
      }else record(line.match(/^\s*(?:self|cls)\.([\w]+)\s*(?::|=(?!=))/),FIELD);
    }
    function vhdl(){
      const m=line.match(/^\s*(entity|architecture|package|function|procedure)\s+(\w+)/i);
      if(m)record(m,/^(function|procedure)$/i.test(m[1])?FUNC:UNIT,0,2);
      if(/^\s*end\s+(?:process|function|procedure)\b/i.test(line))at(0,-1);
      else if(/^\s*(?:[\w]+\s*:\s*)?(?:process|function|procedure)\b/i.test(line))at(m?.[0].length||0,1);
      parts(line,/[;(]/g,(part,start)=>{
        const match=part.match(/^\s*(?:(signal|constant|variable|shared\s+variable|file)\s+)?(\w+(?:\s*,\s*\w+)*)\s*:\s*(inout|in|out|buffer)?(?![=])/i);
        if(!match)return;
        const base=start+match[0].indexOf(match[2]);
        const kind=directions[match[3]?.toLowerCase()]??({signal:SIGNAL,constant:CONST,variable:VAR}[match[1]?.toLowerCase()]??PARAM);
        for(const name of match[2].matchAll(/\w+/g))add(base+name.index,name[0],kind);
      });
    }
    function other(){
      let m;
      switch(lang){
        case 'makefile':
          if(raw[0]!=='\t'){
            m=line.match(/^\s*(?:(?:override|export|private|unexport|define)\s+)*([\w.-]+)\s*(?:[+?!:]?=|::=)/);
            if(m)record(m,VAR);else record(line.match(/^\s*([\w.-]+)\s*:(?![=])/),TARGET);
          }
          break;
        case 'tcl':
          m=line.match(/^\s*(?:set|variable|global|upvar|incr|foreach|lassign)\s+(?:[^\s]*::)?([\w]+)/);
          if(m)record(m,VAR);else{
            m=line.match(/^\s*proc\s+([\w:]+)\s+\{([^}]*)\}/);
            if(m){
              record(m,FUNC);at(m[0].indexOf('{'),1);
              for(const p of m[2].matchAll(/\b[a-zA-Z_]\w*/g))add(m[0].indexOf('{')+1+p.index,p[0],PARAM);
            }
          }
          if(/^\s*}\s*$/.test(line)&&depth)at(0,-1);
          break;
        case 'bash':
          record(line.match(/^\s*(?:(?:export|declare|typeset|readonly|local|let)\s+(?:-\w+\s+)*)?([A-Za-z_]\w*)\s*\+?=(?!=)/),VAR);
          record(line.match(/^\s*(?:function\s+)?([A-Za-z_]\w*)\s*\(\s*\)/),FUNC);
          record(line.match(/^\s*(?:for|read)\s+(\w+)/),VAR);
          break;
        case 'powershell':
          record(line.match(/^\s*(?:\[[^\]]+\]\s*)?\$(?:(?:global|script|local|env):)?(\w+)\s*=(?!=)/i),VAR);
          record(line.match(/^\s*function\s+([\w-]+)/i),FUNC);break;
        case 'batch':
          record(raw.match(/^\s*@?set(?:\s+\/[ap])?\s+"?([\w.-]+)\s*=/i),VAR);break;
        case 'lua':case 'ruby':case 'r':
          m=line.match(/^\s*(?:local\s+)?(?:def|function)\s+([\w.]+)/);
          if(m)record(m,FUNC);
          else record(line.match(/^\s*(?:local\s+)?(?:@@?|\$)?([\p{L}_][\p{L}\p{N}_.]*)\s*(?:=(?!=)|<<?-)/u),VAR);
          break;
        case 'sql':
          record(line.match(/^\s*(?:declare|set|define|variable)\s*[@:]?([\w]+)\b/i),VAR);
          record(line.match(/^\s*(?:create\s+(?:temporary\s+)?(?:view|table|procedure)|with)\s+(\w+)/i),UNIT);
          break;
        case 'toml':case 'ini':case 'yaml':
          record(raw.match(/^\s*(?:-\s+)?["']?([\p{L}\p{N}_.-]+)["']?\s*[:=]/u),KEY);
          break;
        case 'json':
          for(const name of raw.matchAll(/"([^"\\\n]+)"\s*:/g))if(line[name.index+name[0].length-1]===':')record(name,KEY);
          break;
        case 'xml':
          record(line.match(/^\s*<([\w:.-]+)/),ELEMENT);
          for(const name of line.matchAll(/\s+([\w:.-]+)\s*=/g))record(name,FIELD);
          break;
        case 'csv':case 'tsv':
          if(!ctx.header&&raw.trim()){
            ctx.header=true;
            for(const name of raw.matchAll(/[\p{L}_][\p{L}\p{N}_.-]*/gu))add(name.index,name[0],COLUMN);
          }
          break;
        case 'css':case 'scss':case 'less':
          for(const name of line.matchAll(/(?:^|[;{\s])((?:--|[$@])[\w-]+)\s*:/g)){
            let token=name[1],col=name.index+name[0].indexOf(token);
            if(token.startsWith('@')){token=token.slice(1);col++}
            add(col,token,VAR);
          }
          break;
        case 'filelist':
          for(const name of line.matchAll(/(?:\+define\+|-D\s*|^)([a-zA-Z_]\w*)/g))record(name,MACRO);
          break;
        default:record(line.match(/^\s*([\w]+)\s*=(?!=)/),VAR);
      }
    }
    // Most generated RTL and register headers contain one ordinary declaration
    // per line. Avoid allocating a token stream or splitting the initializer.
    // Quoted/commented lines, lists, expressions with braces and multi-line
    // declarations still go through the grammar below.
    const wire=/^(\s*(?:logic|wire|reg|bit|tri|integer|int|shortint|longint|byte|time|genvar)\s+(?:(?:signed|unsigned)\s+)?(?:\[[^\]]+\]\s*)?)([A-Za-z_$][\w$]*)\s*(?:=[^,;{}]*)?;\s*$/;
    const primitive=/^(\s*(?:static\s+)?(const(?:expr)?\s+)?(?:(?:unsigned|signed)\s+)?(?:int|char|bool|short|long|double|float|auto|u?int(?:8|16|32|64)_t|size_t)\s+[*&]*)([A-Za-z_]\w*)\s*(?:=[^,;{}]*)?;\s*$/;
    const cTypes=/^(c|cpp|objectivec|csharp|java)$/.test(lang);
    function classify(){
      if(!line.trim()&&!(lang==='json'||lang==='batch'||lang==='yaml'))return;
      if(sv)verilog();
      else if(braces)cFamily();
      else if(lang==='python')python();
      else if(lang==='vhdl')vhdl();
      else other();
    }
    for(row=0;row<rows.length;row++){
      raw=rows[row];columnBase=0;
      if(!ctx.stop&&!ctx.svMode&&!ctx.params&&!ctx.pendingBody&&(sv||cTypes)&&!/[/"'\x60]/.test(raw)){
        const one=(sv?wire:primitive).exec(raw);
        if(one){add(one[1].length,sv?one[2]:one[3],sv?SIGNAL:one[2]?CONST:VAR);continue}
        if((sv?/^\s*assign\s+[^;{}]+;\s*$/:/^\s*(?:return|break|continue)\b[^;{}]*;\s*$/).test(raw))continue;
      }
      if(ctx.stop){blocks||=new Uint8Array(rows.length);blocks[row]=ctx.stop}
      line=mask(raw,lang,ctx);
      if(line.length<=16384){classify();continue}
      // Generated single-line sources still have declarations beyond 16 KiB.
      // Split the masked line at statement boundaries; offsets stay absolute.
      const masked=line,original=raw;
      while(columnBase<masked.length){
        const end=Math.min(columnBase+16384,masked.length);
        let next=end;
        if(end<masked.length){
          const segment=masked.slice(columnBase,end);
          const boundary=Math.max(segment.lastIndexOf(';'),segment.lastIndexOf('}'));
          if(boundary>0)next=columnBase+boundary+1;
        }
        line=masked.slice(columnBase,next);raw=original.slice(columnBase,next);
        classify();columnBase=next;
      }
    }
    ctx.depth=depth;
    defs.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]);
    const rowsByName=new Uint32Array(defs.length*stride);
    for(let i=0;i<defs.length;i++)rowsByName.set(defs[i],i*stride);
    return {state:ctx,data:{initial,min,blocks,rows:rowsByName,edges:Uint32Array.from(edges)}};
  }
  function blockAt(blocks,line){
    let a=0,b=blocks.length;
    while(a<b){const m=(a+b)>>>1;if(blocks[m].start<=line)a=m+1;else b=m}
    return Math.max(0,a-1);
  }
  function lineText(index,line,limit=16384){
    const row=index.doc.line(line+1);
    return index.doc.sliceString(row.from,Math.min(row.to,row.from+limit));
  }
  function token(index,row,col,edge=false){
    if(row<0||row>=index.doc.lines||col<0)return null;
    const lang=index.lang;
    const source=index.doc.line(row+1);
    if(col>source.to-source.from)return null;
    const base=col>=16384?Math.max(0,col-4096):0;
    const text=base?index.doc.sliceString(source.from+base,Math.min(source.to,source.from+col+4096)):lineText(index,row);
    col-=base;
    const block=blockAt(index.blocks,row);
    const b=index.blocks[block],start=b?.result?.variables?.blocks?.[row-b.start]||0;
    const word=/^(css|scss|less|xml|json|toml|ini|yaml|makefile|powershell|batch|csv|tsv|r)$/.test(lang)?
      (lang==='css'||lang==='scss'||lang==='less'?/[\p{L}\p{M}\p{N}_-]/u:/[\p{L}\p{M}\p{N}_.-]/u):
      /^(jsx|javascript|typescript|tsx)$/.test(lang)?/[\p{L}\p{M}\p{N}_$]/u:/[\p{L}\p{M}\p{N}_]/u;
    if(edge&&(col===text.length||!word.test(text[col])))col--;
    if(col<0||col>=text.length||!word.test(text[col]))return null;
    let from=col,to=col+1;
    while(from>0&&word.test(text[from-1]))from--;
    while(to<text.length&&word.test(text[to]))to++;
    const name=text.slice(from,to);
    if(name.length>512||!/[^\d.-]/.test(name))return null;
    const context={stop:start,at:from};
    const visible=mask(text,lang,context);
    if(!visible.slice(from,to).trim()){
      // Quoted data keys, environment substitutions, and Make variables.
      const prefix=text.slice(Math.max(0,from-4),from);
      const quoted=/^(json|yaml|ini|toml)$/.test(lang)&&/["']$/.test(prefix)&&/^["']\s*[:=]/.test(text.slice(to));
      const substitution=context.expandable&&/^(makefile|bash|powershell|php|tcl|batch|filelist|javascript|typescript|jsx|tsx)$/.test(lang)&&/(?:\$[({]?|%)$/.test(prefix);
      const batch=lang==='batch'&&/^\s*@?set\s+"/i.test(text);
      if(start||(!quoted&&!substitution&&!batch))return null;
      if(quoted&&!visible.slice(to).trimStart().match(/^[:=]/))return null;
    }
    return {line:row,col:from+base,end:to+base,name,lang,block};
  }
  function bound(a,stride,less){
    let left=0,right=a.length/stride;
    while(left<right){
      const m=(left+right)>>>1;
      if(less(a[m*stride],m*stride))left=m+1;else right=m;
    }
    return left*stride;
  }
  function find(index,t,forward=false){
    const {blocks,doc,lang}=index;
    const name=normalize(t.name,lang),key=keyOf(name);
    let floor=Infinity;
    for(let i=t.block;i>=0&&i<blocks.length;i+=forward?1:-1){
      const b=blocks[i],v=b.result?.variables;
      if(!v)break; // an edited or not-yet-indexed block is a scope barrier
      const {edges:e,rows:a}=v,first=i===t.block;
      const cursor=t.line-b.start;
      const past=(row,col)=>row>cursor||row===cursor&&col>t.col;
      const lo=bound(a,stride,k=>k<key);
      if(!first&&(a[lo]!==key)){
        floor=Math.min(floor,v.min);continue;
      }
      let edge=first?bound(e,3,(row,p)=>!past(row,e[p+1])):forward?0:e.length;
      const level=()=>edge>0?e[edge-1]:v.initial;
      floor=Math.min(floor,level());
      if(a[lo]===key){
        const hi=bound(a,stride,k=>k<=key);
        for(let p=forward?lo:hi-stride;p>=lo&&p<hi;p+=forward?stride:-stride){
          const n=a[p+1],col=a[p+2],len=a[p+3],type=a[p+5];
          if(first&&past(n,col)!==forward)continue;
          if(a[p+4]>floor||len!==name.length)continue;
          if(forward){
            while(edge<e.length&&(e[edge]<n||e[edge]===n&&e[edge+1]<=col)){
              edge+=3;floor=Math.min(floor,level());
            }
          }else{
            while(edge>0&&(e[edge-3]>n||e[edge-3]===n&&e[edge-2]>col)){
              edge-=3;floor=Math.min(floor,level());
            }
          }
          if(a[p+4]>floor)continue;
          const line=b.start+n,source=doc.line(line+1);
          const offset=source.from+col;
          if(normalize(doc.sliceString(offset,offset+len),lang)!==name)continue;
          const start=Math.max(source.from,offset-185);
          const text=doc.sliceString(start,Math.min(source.to,offset+len+300));
          const displayCol=offset-start-(text.length-text.trimStart().length);
          return {kind:roles[type],line,col,length:len,offset,displayCol,text:text.trim(),depth:a[p+4]};
        }
      }
      if(!first)floor=Math.min(floor,v.min);
      else if(forward){
        while(edge<e.length){edge+=3;floor=Math.min(floor,level())}
      }else{
        while(edge>0){edge-=3;floor=Math.min(floor,level())}
      }
    }
    return null;
  }
  function lookup(index,row,col,edge=false){
    const t=token(index,row,col,edge);
    if(!t)return null;
    const definition=find(index,t)||find(index,t,true);
    return {...t,definition};
  }
  // Show a concrete width only when every packed range is explicit. A
  // parameterized bound may be overridden by an instance; keep it symbolic.
  function dimensions(index,d){
    const source=lineText(index,d.line);
    if(index.lang==='vhdl'){
      const range=source.slice(d.col).split(';',1)[0].match(/\(\s*(\d+)\s+(?:downto|to)\s+(\d+)\s*\)/i);
      return range?(Math.abs(Number(range[1])-Number(range[2]))+1)+' bit':'';
    }
    if(!HDL.test(index.lang))return '';
    let prefix=source.slice(0,d.col).split(';').at(-1);
    // An ANSI port may share a direction and packed type with its siblings.
    for(let i=d.line-1;i>=0&&i>=d.line-4;i--){
      if(/\b(?:input|output|inout|wire|logic|reg|bit)\b/.test(prefix))break;
      const prev=lineText(index,i,600).replace(/\/\/.*/,'').trimEnd();
      if(!prev.endsWith(',')&&!prev.endsWith(']'))break;
      prefix=prev+' '+prefix;
    }
    const start=prefix.split(/\b(?:input|output|inout|wire|logic|reg|bit|parameter|localparam)\b/);
    if(start.length<2)return '';
    const before=start.at(-1).split(/[=,]/,1)[0];
    const spans=Array.from(before.matchAll(/\[([^\]]+)\]/g));
    if(!spans.length)return '';
    let bits=1;
    for(const m of spans){
      const dim=m[1].match(/^\s*(-?\d+)\s*:\s*(-?\d+)\s*$/);
      if(!dim)return spans.map(r=>r[0]).join('').slice(0,54);
      bits*=Math.abs(Number(dim[1])-Number(dim[2]))+1;
      if(!Number.isSafeInteger(bits))return '';
    }
    return bits+' bit';
  }
  function describe(index,hit){
    const d=hit?.definition;if(!d)return null;
    const comments=[];
    for(let n=d.line-1;n>=0&&n>=d.line-3;n--){
      const raw=lineText(index,n,360).trim();
      const m=raw.match(/^(?:\/\/[/!]?|--|#(?!\s*(?:define|if|elif|include)\b)|\/\*[*!]?|\*)\s*(.*?)(?:\*\/)?$/);
      if(!m)break;
      if(m[1])comments.unshift(m[1]);
    }
    return {...d,docs:comments.join('\n'),width:dimensions(index,d)};
  }
  return {compile,token,lookup,describe};
});
