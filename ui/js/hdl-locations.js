// The WASM AST omits coordinates. Slang decides semantics. This small
// source index supplies navigation coordinates for the names it reports.
import {safeRelative} from './hdl-synth.script.js';

function locate(starts, at) {
  let lo=0,hi=starts.length;
  while (lo+1<hi) {
    const mid=(lo+hi)>>1;
    if (starts[mid]>at) hi=mid; else lo=mid;
  }
  return {line:lo+1,col:at-starts[lo]+1};
}

// Diagnostic positions are byte offsets. DOM text selection uses UTF-16.
export function fromBytes(text,start,column) {
  let pos=start,remaining=Math.max(0,column-1);
  while (remaining>0 && pos<text.length && text[pos]!=='\n') {
    const cp=text.codePointAt(pos);
    const bytes=cp<128?1:cp<2048?2:cp<65536?3:4;
    if (remaining<bytes) break;
    pos+=cp>65535?2:1;
    remaining-=bytes;
  }
  return pos-start+1;
}

const OPEN=/^(?:macromodule|module|package|interface|program|primitive)$/;
const CLOSE=/^end(?:module|package|interface|program|primitive)$/;
export function scanDeclarations(text) {
  const starts=[0],units=[];
  for (let i=text.indexOf('\n');i>=0;i=text.indexOf('\n',i+1)) starts.push(i+1);
  // Escaped identifiers run to whitespace. Ignore text inside strings,
  // escaped quotes, preprocessor definitions and both comment styles.
  const tokens=/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"?|\x60define\b(?:[^\n\\]|\\[\s\S])*|\\\S+|[a-zA-Z_][\w$]*|[.;()]/g;
  let last='',head='',unit=null,tok;
  while ((tok=tokens.exec(text))) {
    const token=tok[0],ch=token[0];
    if (ch==='/'||ch==='"'||ch==='\x60') continue;
    const name=ch==='\\'?token.slice(1):token;
    if (OPEN.test(token) && !/^(?:virtual|extern|typedef)$/.test(last)) {
      head=token;
    } else if (head && !/^(?:automatic|static)$/.test(token)) {
      unit={name,kind:head,...locate(starts,tok.index+(ch==='\\'?1:0)),positions:new Map()};
      units.push(unit);
      head='';
    } else if (CLOSE.test(token)) {
      unit=null;head='';
    } else if (unit && !/[.;()]/.test(ch) && last!=='.' && !unit.positions.has(name)) {
      unit.positions.set(name,tok.index+(ch==='\\'?1:0));
    }
    last=token;
  }
  return {starts,units};
}

export function sourceIndex(sources,cache) {
  const visited=new Set(),definitions=new Map(),byPath=new Map(),byFile=[];
  for (const [file,entry] of sources.entries()) {
    const path=safeRelative(entry.rel||entry.name);
    let index=cache.get(path);
    if (!index || entry.text!==index.text) {
      index={text:entry.text,...scanDeclarations(entry.text)};
      cache.set(path,index);
    }
    visited.add(path);
    byPath.set(path,file);
    byFile.push(index);
    for (const unit of index.units) if (!definitions.has(unit.name)) definitions.set(unit.name,{unit,file});
  }
  for (const key of cache.keys()) if (!visited.has(key)) cache.delete(key);
  return {definitions,byPath,byFile};
}

export function symbolPosition(index,definition,name) {
  if (!definition) return {};
  const {unit,file}=definition;
  const offset=unit.positions.get(name);
  return {file,...(offset==null?{line:unit.line,col:unit.col}:locate(index.byFile[file].starts,offset))};
}

export function diagnostics(raw,index) {
  return raw.map(d=>{
    const pos=String(d.location||'').match(/^(.+):(\d+):(\d+)$/);
    const start=d.ranges?.[0]?.start,end=d.ranges?.[0]?.end;
    const name=String(start?.file||pos?.[1]||'').replace(/\\/g,'/').replace(/^(?:\.\/|\/)+/,'');
    const file=index.byPath.get(name),row=index.byFile[file];
    const line=start?.line||Number(pos?.[2])||1;
    const toCol=col=>row?fromBytes(row.text,row.starts[line-1]||0,col):col;
    const col=toCol(start?.column||Number(pos?.[3])||1);
    return {file,line,col,end_line:end?.line||line,end_col:end?.line===line?toCol(end.column):col+1,
      severity:d.severity==='fatal'?'error':d.severity,code:d.code,message:d.message,scope:d.symbolPath||''};
  });
}
