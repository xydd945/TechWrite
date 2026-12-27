/* Indentation preferences are display/input policy. Never rewrite existing text. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).codeStyle=api;
})(globalThis,function(){
  'use strict';
  const normalize=s=>String(s||'').replace(/\\/g,'/').replace(/^\/\/\?\//,'');
  const makefile=path=>/(?:^|\/)(?:gnumakefile|makefile|[^/]+\.mk|[^/]+\.mak)$/i.test(normalize(path));
  const width=v=>/^\d+$/.test(String(v))&&+v>=1&&+v<=64?+v:undefined;
  function detect(text){
    let tabs=0,spaces=0,last=0;
    const votes=new Map();
    // Only sample the beginning. A very long generated line shouldn't force a copy of the file.
    for(const line of text.slice(0,65536).split('\n',1000)){
      const m=/^([ \t]*)(\S)/.exec(line);
      if(!m)continue;
      const n=m[1].length;
      if(m[1][0]==='\t')tabs++;
      else if(n){
        spaces++;
        const inc=n-last;
        if(inc>0&&inc<=16)votes.set(inc,(votes.get(inc)||0)+2);
        if(n<=16)votes.set(n,(votes.get(n)||0)+1);
      }
      last=n;
    }
    if(tabs>spaces)return {style:'tab'};
    if(!spaces)return {};
    return {style:'space',size:[...votes.keys()].sort((a,b)=>votes.get(b)-votes.get(a)||a-b)[0]||4};
  }
  // Match EditorConfig globs with sets of offsets, avoiding backtracking in project-controlled patterns.
  function matches(pattern,path){
    if(!pattern.includes('/'))path=path.slice(path.lastIndexOf('/')+1);
    else pattern=pattern.replace(/^\//,'');
    let pos=new Set([0]);
    for(let i=0;i<pattern.length&&pos.size;i++){
      let ch=pattern[i],next=new Set();
      if(ch==='*'){
        const deep=pattern[i+1]==='*';
        if(deep)i++;
        const tree=deep&&pattern[i+1]==='/';
        if(tree)i++;
        for(let j=0,active=false;j<=path.length;j++){
          if(pos.has(j))active=true;
          if(active&&(!tree||pos.has(j)||path[j-1]==='/'))next.add(j);
          if(!deep&&path[j]==='/')active=false;
        }
      }else if(ch==='{'&&pattern.indexOf('}',i+1)>0){
        const end=pattern.indexOf('}',i+1),body=pattern.slice(i+1,end);
        const range=/^(-?\d+)\.\.(-?\d+)$/.exec(body);
        if(range)for(const j of pos){
          const m=/^-?\d+/.exec(path.slice(j));
          if(m&&+m[0]>=Math.min(+range[1],+range[2])&&+m[0]<=Math.max(+range[1],+range[2]))next.add(j+m[0].length);
        }else{
          const words=body.includes(',')?body.split(','):['{'+body+'}'];
          for(const j of pos)for(const word of words)if(path.startsWith(word,j))next.add(j+word.length);
        }
        i=end;
      }else if(ch==='['&&pattern.indexOf(']',i+1)>0){
        const end=pattern.indexOf(']',i+1),neg=pattern[i+1]==='!',set=pattern.slice(i+(neg?2:1),end);
        for(const j of pos)if(j<path.length&&set.includes(path[j])!==neg)next.add(j+1);
        i=end;
      }else{
        const literal=ch==='\\'&&i+1<pattern.length;
        if(literal)ch=pattern[++i];
        for(const j of pos)if(j<path.length&&(ch==='?'&&!literal||path[j]===ch))next.add(j+1);
      }
      pos=next;
    }
    return pos.has(path.length);
  }
  function parse(text,path){
    let active=false,top=true,root=false;
    const values={};
    for(const raw of text.split(/\r?\n/)){
      const line=raw.trim();
      if(!line||/^[#;]/.test(line))continue;
      if(line.startsWith('[')&&line.endsWith(']')){
        top=false;active=matches(line.slice(1,-1),path);continue;
      }
      const eq=line.indexOf('=');
      if(eq<=0)continue;
      const key=line.slice(0,eq).trim().toLowerCase(),v=line.slice(eq+1).trim().toLowerCase();
      if(top&&key==='root')root=v==='true';
      if(active&&['indent_style','indent_size','tab_width'].includes(key))values[key]=v;
    }
    return {root,values};
  }
  async function editorconfig(root,path,read){
    const base=normalize(root).replace(/\/+$/,'')+'/',file=normalize(path);
    if(!root||!file.startsWith(base)||file.slice(base.length).split('/').includes('..'))return {};
    let dir=file.slice(0,file.lastIndexOf('/')+1);
    const values={};
    while(dir.length>=base.length){
      const cfg=await read(dir+'.editorconfig');
      if(typeof cfg==='string'){
        const block=parse(cfg,file.slice(dir.length));
        for(const [k,v] of Object.entries(block.values))if(!(k in values))values[k]=v;
        if(block.root)break;
      }
      if(dir===base)break;
      dir=dir.slice(0,dir.lastIndexOf('/',dir.length-2)+1);
    }
    const result={};
    if(['tab','space'].includes(values.indent_style))result.style=values.indent_style;
    const tab=width(values.tab_width),size=width(values.indent_size);
    if(size)result.size=size;
    if(tab)result.tab=tab;
    if(values.indent_size==='tab'&&tab)result.size=tab;
    return result;
  }
  function resolve({path,text='',detected=detect(text),config,language,workspace,file}){
    const make=makefile(path);
    let style='space',size=4,tab,visible=true,origin='默认';
    const layers=[['自动识别',detected],['语言',language],['工作区',workspace],
      ['.editorconfig',config],['Makefile 配方',make?{style:'tab'}:null],['当前文件',file]];
    for(const [label,o] of layers){
      if(!o)continue;
      if(o.style==='tab'||o.style==='space'){style=o.style;origin=label;}
      if(width(o.size)){size=+o.size;origin=label;}
      if(width(o.tab))tab=+o.tab;
      if(typeof o.visible==='boolean')visible=o.visible;
    }
    return {style,size,tab:tab||size,visible,origin,unit:style==='tab'?'\t':' '.repeat(size)};
  }
  return Object.freeze({makefile,detect,matches,parse,editorconfig,resolve});
});
