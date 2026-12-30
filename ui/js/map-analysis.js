// Bounded document chunks in, compact per-line measurements and sparse
// navigation records out. No loading files, DOM, network, or full-text cache.
(function(root){
  'use strict';
  const K={plain:0,heading:1,code:2,table:3,image:4,math:5,diagram:6,unit:7,block:8,comment:9,blank:10,variable:11};
  const hdl=lang=>/^(systemverilog|verilog|sv|svh|vh|v)$/.test(lang);
  const types=new Set('logic wire reg signed unsigned bit integer int longint shortint byte localparam parameter type const automatic static var input output inout ref genvar realtime time real string tri wand uwire supply0 supply1'.split(' '));
  const role=/\b(input|output|inout|ref|parameter|localparam)\b/;
  const id=/[A-Za-z_$][\w$]*/g;
  const pad=s=>s.replace(/[^\n]/g,' ');
  function clean(raw,state,lang){
    // Keep source columns stable across comments and quoted strings.
    let line=raw;
    if(state.stop){
      const end=line.indexOf(state.stop);
      if(end<0)return '';
      const pos=end+state.stop.length;
      line=' '.repeat(pos)+line.slice(pos);state.stop='';
    }
    if(lang==='python'){
      const at=line.match(/"""|'''/);
      if(at&&!line.includes(at[0],at.index+3)){
        state.stop=at[0];line=line.slice(0,at.index);
      }
      return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#.*/g,pad);
    }
    return line.replace(/"(?:[^"\\]|\\.)*"|\/\/.*|\/\*.*?(?:\*\/|$)/g,s=>{
      if(s.startsWith('/*')&&!s.endsWith('*/'))state.stop='*/';
      return pad(s);
    });
  }
  function hdlLine(line,s,push){
    const scope=/\b(?:end(?:module|interface|package|class|function|task|program)|module|interface|package|class|function|task|program)\b/g;
    let token,unit=false;
    while((token=scope.exec(line))){
      const kind=token[0];
      if(kind.startsWith('end')){s.depth=Math.max(0,(s.depth||0)-1);s.port='';continue}
      const until=line.slice(scope.lastIndex).split(/[;(#]/,1)[0].replace(/\[[^\]]*\]/g,pad);
      const names=Array.from(until.matchAll(id));
      const name=/function|task/.test(kind)?names.at(-1):names.find(m=>!types.has(m[0]));
      if(name){
        push(kind,name[0],s.depth||0,scope.lastIndex+name.index);
        s.depth=(s.depth||0)+1;unit=true;
      }
    }
    // Only split declarations on top-level delimiters. Parameter defaults
    // may call nested functions or contain concatenations, even across lines.
    if(s.port||role.test(line)){
      let first=0,nest=s.nest||0,valueAt=s.inDefault?0:-1;
      function part(to,delimiter){
        const text=line.slice(first,valueAt>=0?valueAt:to);
        const decl=text.match(role);
        if(decl)s.port=decl[1];
        let found=false;
        if(s.port){
          const offset=decl?decl.index+decl[0].length:0;
          const field=text.slice(offset).replace(/\[[^\]]*\]/g,pad);
          let name;
          for(const token of field.matchAll(id))if(!types.has(token[0]))name=token;
          if(name){
            push(s.port,name[0],s.depth||0,first+offset+name.index);
            found=true;
          }
        }
        if(delimiter===')'||delimiter===';'||(!delimiter&&!nest&&(found||valueAt>=0)))s.port='';
        first=to+1;
        if(delimiter)valueAt=-1;
      }
      for(let i=0;i<line.length;i++){
        const c=line[i];
        if(c==='='&&!nest&&valueAt<0)valueAt=i;
        if(c==='['||c==='{'||c==='('&&(nest>0||valueAt>=0))nest++;
        else if(nest&&(c===']'||c==='}'||c===')'))nest--;
        else if(!nest&&(c===','||c===';'||c===')'))part(i,c);
      }
      if(first<line.length)part(line.length,'');
      s.nest=s.port?nest:0;s.inDefault=!!(s.port&&nest&&valueAt>=0);
    }
    return unit?K.unit:/^\s*(?:always(?:_ff|_comb|_latch)?|generate|initial|begin|case|endgenerate)\b/.test(line)?K.block:K.plain;
  }
  function analyze(text,lang='',prior={},variables=false){
    const state={...prior},symbols=[],rows=text.split('\n');
    const metrics=new Uint16Array(rows.length*3);
    const md=lang==='markdown',make=lang==='makefile',sv=hdl(lang),py=lang==='python';
    if(py)state.levels=[...(state.levels||[])];
    function classify(raw,lineNumber,indent){
      let m,style=K.plain;
      const push=(kind,name,depth=0,col=raw.indexOf(name))=>{
        if(name)symbols.push({kind,name:name.slice(0,240),line:lineNumber,col:Math.max(0,col),depth:Math.min(depth,32)});
      };
      if(md){
        const start=raw.match(/^ {0,3}([\x60]{3,}|~{3,})\s*(.*)$/);
        if(state.fence){
          const result=state.diagram?K.diagram:K.code;
          if(start&&start[1][0]===state.fence[0]&&start[1].length>=state.fence.length&&!start[2]){state.fence='';state.diagram=false}
          return result;
        }
        if(start){
          state.fence=start[1];state.diagram=/^(mermaid|wavedrom|dot|plantuml|graphviz)\b/i.test(start[2]);
          push('fence',start[2].trim()||'代码块',0,0);
          return state.diagram?K.diagram:K.code;
        }
        if(/^\s*\$\$/.test(raw)){if(!/^\s*\$\$.*\$\$\s*$/.test(raw))state.math=!state.math;return K.math}
        if(state.math||/\$[^$\s][^$]*\$/.test(raw))return K.math;
        if(/^\s{0,3}#{1,6}\s/.test(raw))return K.heading;
        if(/!\[.*?\]\(|<img\b/i.test(raw))return K.image;
        if(/^\s*\||\|.*\|/.test(raw))return K.table;
        if(/^(?: {4}|\t)/.test(raw))return K.code;
        return raw.trim()?K.plain:K.blank;
      }
      if(make){
        if(raw.startsWith('\t'))return K.code;
        const line=raw.replace(/(^|[^\\])#.*/,'$1');
        if((m=line.match(/^\s*(?:(?:override|export|private)\s+)*([\w.$()/-]+)\s*(?:[?:+!]?=|::=)/))){
          push('variable',m[1]);return K.variable;
        }
        const colon=line.indexOf(':');
        if(colon>0&&!line.slice(0,colon).includes('=')){
          for(const target of line.slice(0,colon).trim().split(/\s+/))push('target',target);
        }
        if(colon>0||state.dependencies){
          const deps=line.slice(colon+1).split(';',1)[0].replace(/^:/,'').replace(/\\\s*$/,'').trim();
          for(const dep of deps.split(/\s+/))if(dep&&dep!=='|')push('dependency',dep,1,raw.indexOf(dep,colon+1));
          state.dependencies=/\\\s*$/.test(line);
          return colon>0?K.unit:K.plain;
        }
        return /^\s*#/.test(raw)?K.comment:K.plain;
      }
      if(lang==='vhdl'){
        if((m=raw.replace(/--.*/,'').match(/^\s*(entity|architecture|package|function|procedure|signal|constant)\s+([\w]+)/i))){
          push(m[1].toLowerCase(),m[2],/^(?:signal|constant)/i.test(m[1])?1:0);return K.unit;
        }
        if((m=raw.match(/^\s*(\w+)\s*:\s*(inout|in|out)\s+/i))){push(m[2].toLowerCase(),m[1],1);return K.variable}
        return /^\s*--/.test(raw)?K.comment:K.plain;
      }
      const line=clean(raw,state,lang);
      if(!line.trim())return raw.trim()?K.comment:K.blank;
      if(sv)return hdlLine(line,state,push);
      if(py){
        const stack=state.levels;
        while(stack.length&&indent<=stack.at(-1))stack.pop();
        if((m=line.match(/^\s*(?:async\s+)?(class|def)\s+([\p{L}_][\p{L}\p{N}_]*)/u))){
          push(m[1],m[2],stack.length);stack.push(indent);return K.unit;
        }
        if((m=line.match(/^\s*([\p{L}_][\p{L}\p{N}_]*)(?:\s*:[^:=]+)?\s*=(?!=)/u))){
          push('variable',m[1],stack.length);return K.variable;
        }
        return style;
      }
      if(/^(?:c|cpp|objectivec|csharp|java|javascript|typescript|tsx|jsx|go|rust)$/.test(lang)){
        const depth=state.braces||0;
        if((m=line.match(/^\s*(?:template\s*<[^>]*>\s*)?(?:(?:export|public|private|typedef|static|abstract|async)\s+)*(class|struct|union|enum|namespace|interface|function|fn|func)\s+(?:class\s+)?([\w$]+)/))){
          push(m[1],m[2],depth);style=K.unit;
        }else if(!/^\s*(?:if|for|switch|while|return|catch|throw|else|#|case)\b/.test(line)){
          const signature=line.slice(0,line.indexOf('(')).trimEnd();
          if(line.includes('(')&&!/[=;,]/.test(signature)&&(m=signature.match(/(?:^|(?<=[^\w$~:]))([~\w$]+(?:::[~\w$]+)*)$/))&&
              (signature.slice(0,m.index).trim()||/\)\s*(?:const\s*)?\{/.test(line))&&!/[.>]\s*$/.test(signature.slice(0,m.index))){
            push('function',m[1],depth,m.index);style=K.unit;
          }
        }
        state.braces=Math.max(0,depth+(line.match(/\{/g)||[]).length-(line.match(/\}/g)||[]).length);
      }
      return style;
    }
    for(let i=0;i<rows.length;i++){
      const line=rows[i],indent=line.search(/\S/),n=i*3;
      metrics[n]=indent<0?0:Math.min(65535,indent);
      metrics[n+1]=Math.min(65535,line.length);
      metrics[n+2]=classify(line.slice(0,16384),i,indent);
    }
    if(sv)symbols.sort((a,b)=>a.line-b.line||a.col-b.col);
    const result={state,symbols,metrics};
    if(variables){
      // Share the existing row split and worker message with the overview.
      try{
        const compiled=root.SF?.variableIndex?.compile(rows,lang,prior.variables);
        if(compiled){state.variables=compiled.state;result.variables=compiled.data}
      }catch(error){
        // A malformed source must not take down the overview or outline.
        delete state.variables;
        console.warn('Variable index unavailable for this block',error.name);
      }
    }
    return result;
  }

  function references(text,lang,prior,word){
    const hits=[],state={...prior},sv=hdl(lang);
    if(!/^[a-zA-Z_$][\w$]*$/.test(word))return hits;
    const boundary=/[\w$]/;
    for(const [n,raw] of text.split('\n').entries()){
      const line=clean(raw,state,lang);
      if(!line.includes(word))continue;
      let i=-1;
      while((i=line.indexOf(word,i+1))>=0){
        if(boundary.test(line[i-1]||'')||boundary.test(line[i+word.length]||''))continue;
        let kind='reference';
        if(sv){
          const before=line.slice(Math.max(0,i-512),i),after=line.slice(i+word.length,i+word.length+256);
          const decl=before.slice(Math.max(before.lastIndexOf(';'),before.lastIndexOf('('))+1);
          if(/\.\s*$/.test(before)||/^\s*\./.test(after)||/\.\w+\s*\(\s*$/.test(before))kind='reference';
          else if(/\b(input|output|inout|logic|bit|wire|reg|var|int|integer|parameter|localparam|genvar|tri)\b/.test(decl)&&
            !/[=]/.test(decl.slice(decl.lastIndexOf(',')+1))&&!/\[[^\]]*$/.test(before))kind='definition';
          else if(/^\s*(?:\[[^\]]*\]\s*)*(?:<=|=(?!=)|[-+*/|&^]=|\+\+|--)/.test(after)&&
            !/\b(?:if|while|assert|for)\s*\([^)]*$/.test(before))kind='assignment';
          else kind='read';
        }
        hits.push([n,i,kind]);
      }
    }
    return hits;
  }
  function process(data){
    const {op,text,lang,prior,word}=data;
    return op==='refs'?references(text,lang,prior,word):analyze(text,lang,prior,data.variables);
  }
  const api={K,analyze,hdl,references,process};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else if(typeof document==='undefined'){
    if(typeof importScripts==='function')importScripts('variable-index.js');
    root.onmessage=e=>{
      const {ticket}=e.data;
      try{
        const result=process(e.data);
        const transfer=result.metrics?[result.metrics.buffer]:[];
        const vars=result.variables;
        if(vars){transfer.push(vars.rows.buffer,vars.edges.buffer);if(vars.blocks)transfer.push(vars.blocks.buffer)}
        root.postMessage({ticket,result},transfer);
      }catch(error){root.postMessage({ticket,error:String(error)})}
    };
  }else root.SF.mapAnalysis=api;
})(globalThis);
