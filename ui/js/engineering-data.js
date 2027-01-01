/* Plain data only. Shared by the import worker and the local assistant.
 * Imported IDs, source names and evidence are never script, HTML or CLI flags. */
(function(root,make){
  'use strict';
  const api=make();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.DWEngineering=api;
})(globalThis,function(){
  'use strict';
  const str=v=>typeof v==='string'||typeof v==='number'?String(v):'';
  const txt=(v,n=360)=>str(v).replace(/[\0-\x1f]/g,' ').slice(0,n);
  const short=(s,n)=>s.length<=n?s:s.slice(0,n)+'\n…（预览已截取）';
  const raw=v=>JSON.stringify(v,null,2);
  function safeSource(input){
    const path=str(input).replaceAll('\\','/').replace(/^\.\//,'');
    if(!path||/[\x00-\x1f:\x7f]/.test(path)||path.split('/').some(p=>!p||p==='.'||p==='..'||
      /^(?:\.git|\.ssh|\.digwriter|\.env(?:\.|$))/i.test(p)||/[. ]$/.test(p)))return '';
    return path;
  }
  function exposure(input){
    const flags=[];
    for(const [label,re] of [
      ['私钥',/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i],
      ['访问令牌',/\b(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{25,}|sk-[a-z0-9_-]{18,}|AKIA[A-Z0-9]{16}|Bearer\s+[a-z0-9._~+/=-]{12,})/i],
      ['疑似凭据',/(?:^|[\s"',{])(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|private[_-]?key)["']?\s*[:=]\s*["']?[^\s"',{}]{5,}/im],
      ['含账号密码的地址',/\b(?:https?|ssh|postgres(?:ql)?|mysql|sftp):\/\/[^\s/:@]+:[^\s/@]+@/i]
    ])if(re.test(input))flags.push(label);
    return flags;
  }
  function estimate(text){
    const bytes=new TextEncoder().encode(text).byteLength;
    return {bytes,tokens:Math.ceil(bytes/3.5),flags:exposure(text)};
  }
  // Explicit local reduction. Keep line numbers and factual source text;
  // never silently replace a submitted prompt or edit a project document.
  function excerpt(text,limit,focus=''){
    const budget=Math.max(240,Number(limit)||4000);
    if(text.length<=budget)return text;
    const lines=text.split(/\r?\n/),words=focus.toLowerCase().split(/\s+/).filter(Boolean).slice(0,16);
    const selected=new Set(),rank=[];
    lines.forEach((s,i)=>{
      const lower=s.toLowerCase();
      const score=words.reduce((n,w)=>n+Number(lower.includes(w))*10,0)+
        (/^#{1,5} |^module |^entity |^class |^def |error|fatal|assert|failed|失败|异常/i.test(s)?5:0)+(i<2||i>=lines.length-2?2:0);
      if(score)rank.push([i,score]);
    });
    rank.sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
    let used=36;
    function take(i){
      if(i<0||i>=lines.length||selected.has(i)||!lines[i].trim())return;
      const cost=lines[i].length+String(i+1).length+5;
      if(cost+used<=budget){selected.add(i);used+=cost;}
    }
    for(const [i] of rank)take(i);
    for(const [i] of rank){take(i-1);take(i+1);}
    for(let i=0;i<lines.length&&used<budget;i++)take(i);
    const out=[...selected].sort((a,b)=>a-b).map(i=>'L'+(i+1)+' · '+lines[i]).join('\n');
    return '[摘录，已省略部分原文]\n'+(out||text.slice(0,budget-40));
  }
  function design(text){
    if(!text.trim())throw Error('设计规范为空');
    const colors=[],seen=new Set(),titles=[];
    for(const line of text.split(/\r?\n/)){
      if(/^#{1,5} /.test(line))titles.push(txt(line.replace(/^#+\s+/,''),100));
      for(const found of line.matchAll(/#([a-f\d]{6}|[a-f\d]{3})(?![a-f\d])/ig)){
        let hex=found[1].toLowerCase();
        if(hex.length===3)hex=hex.replace(/./g,m=>m+m);
        if(seen.has(hex))continue;
        seen.add(hex);
        const label=line.slice(0,found.index).replace(/[\s|:='"*#\x60-]+$/g,'').trim().slice(-45);
        colors.push({hex:'#'+hex,label});
      }
    }
    return {colors,titles,credit:text.split(/\r?\n/).slice(0,36).filter(s=>/^(?:license|source|author|analyzedBy)\s*:/i.test(s)).join('\n')};
  }
  function slim(node){
    const {index,id,label,kind,file,line,community}=node;
    return {index,id:txt(id),label,kind,file,line,community,count:node.adj.length};
  }
  class Index{
    constructor(mode,raw){
      this.mode=mode;this.nodes=[];this.byId=new Map();this.edges=[];this.skipped=0;
      if(mode==='graph')this.graph(raw);
      else if(mode==='evidence')this.evidence(raw);
      else throw Error('无法识别的记录类型');
      if(!this.nodes.length)throw Error('没有可显示的记录');
    }
    add(id,label,kind,file,line,community,data){
      const index=this.nodes.length;
      if(!str(id)||this.byId.has(id))throw Error('记录 ID 缺失或重复，请检查输入来源');
      const name=txt(label||id),source=txt(file,1024);
      const node={index,id,label:name,kind:txt(kind,90),file:source,line:Math.max(1,parseInt(line,10)||1),community:txt(community,120),
        terms:[name,id,kind,source,community].map(v=>txt(v,1024)).join(' ').toLowerCase(),adj:[],data};
      this.nodes.push(node);this.byId.set(id,node);
    }
    link(a,b,label,confidence,source){
      const u=this.byId.get(a),v=this.byId.get(b);
      if(!u||!v){this.skipped++;return;}
      const i=this.edges.length;
      this.edges.push({u:u.index,v:v.index,label:txt(label,120),confidence:txt(confidence,90),source:txt(source)});
      u.adj.push(i);if(u!==v)v.adj.push(i);
    }
    graph(raw){
      const edges=raw?.links??raw?.edges;
      if(!Array.isArray(raw?.nodes)||!Array.isArray(edges))throw Error('Graphify 需要含 nodes 和 links 或 edges 的 graph.json');
      for(const n of raw.nodes){
        this.add(n.id,n.label||n.name,n.node_type||n.type||n.file_type||n.kind||'symbol',n.source_file||n.file,n.line||n.start_line||str(n.source_location).match(/\d+/)?.[0],n.community,n);
      }
      for(const e of edges)this.link(e.source,e.target,e.relation||e.type||e.label||'关联',e.confidence||e.confidence_score,e.source_file);
    }
    evidence(json){
      const data=json?.evidence??json?.result?.evidence??json?.result??json;
      const records=data?.records??(Array.isArray(data)?data:[data]);
      if(!Array.isArray(records))throw Error('需要 REA Evidence 或 records 证据包');
      for(const r of records){
        if(!r||!str(r.evidence_id)||!str(r.operation)||!Object.hasOwn(r,'normalized_result'))throw Error('缺少 evidence_id、operation 或 normalized_result，请导入 REA 导出的证据');
        const name=txt(r.subject?.name||r.subject?.identity?.name||r.subject?.target?.name);
        this.add(r.evidence_id,(name?name+' · ':'')+r.operation,r.confidence||'未标记',null,1,r.provider?.name||r.provider?.id,r);
      }
      for(const r of records)if(Array.isArray(r.evidence_links))for(const id of r.evidence_links)this.link(r.evidence_id,id,'依据',r.confidence);
    }
    summary(){return {mode:this.mode,nodes:this.nodes.length,edges:this.edges.length,skipped:this.skipped};}
    search(query='',offset=0,limit=80){
      const tokens=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
      const rows=[];let total=0;
      for(const n of this.nodes){
        if(!tokens.every(t=>n.terms.includes(t)))continue;
        if(total++>=offset&&rows.length<limit)rows.push(slim(n));
      }
      return {total,rows,offset};
    }
    detail(i,offset=0){
      const n=this.nodes[i];if(!n)throw Error('没有这条记录');
      const links=n.adj.slice(offset,offset+40).map(index=>{
        const e=this.edges[index],out=e.u===i;
        return {...e,out,target:slim(this.nodes[out?e.v:e.u])};
      });
      const data=n.data;
      const subject=typeof data.subject==='object'&&data.subject?{...data.subject}:data.subject;
      if(subject&&typeof subject==='object')delete subject.local_path;
      const value=this.mode==='evidence'?{
        operation:data.operation,evidence_id:data.evidence_id,confidence:data.confidence,provider:data.provider,
        subject,limitations:data.limitations,locations:data.locations,normalized_result:data.normalized_result
      }:data;
      const source=safeSource(n.file);
      return {...slim(n),links,offset,source,text:short(raw(value),20000)};
    }
    path(a,b){
      if(!this.nodes[a]||!this.nodes[b])throw Error('请检查路径端点');
      const via=new Int32Array(this.nodes.length).fill(-1),q=[a];via[a]=-2;
      for(let j=0;j<q.length&&via[b]===-1;j++){
        const at=q[j];
        for(const index of this.nodes[at].adj){
          const e=this.edges[index],next=e.u===at?e.v:e.u;
          if(via[next]!==-1)continue;
          via[next]=index;q.push(next);
        }
      }
      if(via[b]===-1)return [];
      const steps=[];
      for(let i=b;i!==a;){
        const edge=this.edges[via[i]],out=edge.v===i;
        steps.push({node:slim(this.nodes[i]),via:edge,out});
        i=out?edge.u:edge.v;
      }
      steps.push({node:slim(this.nodes[a])});return steps.reverse();
    }
  }
  function unpack(value){
    if(typeof value!=='string')return value;
    const data=value.trim().replace(/^\uFEFF/,'');
    try{return JSON.parse(data);}catch{
      const lines=data.split(/\r?\n/).filter(l=>l.trim());
      if(!lines.length)throw Error('没有可导入的数据');
      try{return lines.map(l=>JSON.parse(l));}catch{throw Error('不是可解析的 JSON 或 JSONL 记录');}
    }
  }
  function report(type,body){
    const input=unpack(body),result=input?.result??input?.data??input;
    if(input?.ok===false)throw Error(txt(input?.error?.message||input?.error)||'命令失败');
    if(type==='claw'){
      const events=Array.isArray(result)?result:[result];
      return events.map(item=>{
        const message=item?.message||item?.content||item?.text||item?.response;
        return {id:txt(item?.session_id||item?.sessionId),label:txt(item?.role||item?.type||item?.model||'Claw'),
          text:short(str(message)||raw(item),20000),usage:item?.usage};
      });
    }
    const items=Array.isArray(result)?result:result?.agents??result?.hosts??result?.sessions??result?.messages??[result];
    if(!Array.isArray(items))throw Error('无法解析 Orca 记录');
    return items.map(t=>({id:txt(t?.selector||t?.orcaSessionId||t?.orca_session_id||t?.sessionId||t?.id),
      label:txt(t?.name||t?.title||t?.agent||t?.host||t?.type||'Orca'),
      state:txt(t?.status||t?.state||''),text:short(raw(t),20000)}));
  }
  return {Index,unpack,report,design,exposure,estimate,excerpt,safeSource};
});
