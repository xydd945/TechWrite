/* Local text search core. The same code runs offline in the editor, in a
 * dedicated worker for large files and regular expressions, and in tests. */
(function(host) {
  'use strict';
  const pageSize=2048;
  function range(result,index) {
    if (!(index>=0 && index<result.count)) return null;
    const page=result.pages[Math.floor(index/pageSize)],offset=(index%pageSize)*2;
    return [page[offset],page[offset+1]];
  }
  function segments(text,ranges) {
    if (!ranges) return;
    let last=0;
    if(!Array.isArray(ranges)||!ranges.length)throw Error('选区已失效，请重新选择');
    for(const pair of ranges){
      if(!Array.isArray(pair)||pair.length!==2||!Number.isInteger(pair[0])||!Number.isInteger(pair[1])||
        pair[0]<last||pair[1]<pair[0]||pair[1]>text.length)throw Error('选区已更改，请重新选择');
      last=pair[1];
    }
    return ranges.map(([from,to])=>[from,to]);
  }
  // Keep the entire input for lookbehind, word/line boundaries and captures.
  // A match must fit wholly inside a selected half-open interval.
  function scan(text,re,ranges,visit) {
    for(let i=0;i<(ranges?.length||1);i++){
      const from=ranges?.[i][0]??0,to=ranges?.[i][1]??text.length;
      re.lastIndex=from;
      let m;
      while((m=re.exec(text))!==null){
        if(ranges&&m.index>=to)break;
        if(!m[0].length)re.lastIndex+=(re.unicode||re.unicodeSets)&&text.codePointAt(re.lastIndex)>0xffff?2:1;
        if(m.index>=from&&m.index+m[0].length<=to)visit(m,i);
      }
    }
  }
  // Equivalent to JS replacement-string expansion, with the original
  // (not sliced) input for prefix/suffix and named group references.
  function expand(template,m,text) {
    if(!template.includes('$'))return template;
    return template.replace(/\$([$&'\x60]|\d{1,2}|<[^>]*>)/g,(literal,token)=>{
      if(token==='$')return '$';
      if(token==='&')return m[0];
      if(token==="'")return text.slice(m.index+m[0].length);
      if(token==='\x60')return text.slice(0,m.index);
      if(token[0]==='<')return m.groups?m.groups[token.slice(1,-1)]??'':literal;
      if(+token&&+token<m.length)return m[+token]??'';
      if(token.length===2&&+token[0]&&+token[0]<m.length)return (m[+token[0]]??'')+token[1];
      return literal;
    });
  }
  function execute(text,job) {
    const re=new RegExp(job.source,job.flags);
    if (!re.global) throw Error('查找需要全局匹配');
    const result={count:0,index:-1,pages:[]};
    const ranges=segments(text,job.ranges);
    let requested=job.startAt??0;
    if (job.edit) {
      const {all,replacement,from,to,caret,count}=job.edit;
      if(ranges){
        const changes=ranges.map(()=>0),parts=[];
        let cursor=0,matched=0;
        scan(text,re,ranges,(m,i)=>{
          const stop=m.index+m[0].length;
          if(!all&&(m.index!==from||stop!==to))return;
          const next=expand(replacement,m,text);
          parts.push(text.slice(cursor,m.index),next);
          cursor=stop;changes[i]+=next.length-m[0].length;matched++;
          if(!all)result.caret=m.index+next.length;
        });
        if(matched!==(all?count:1))throw Error('选区匹配已变化，已取消本次替换');
        parts.push(text.slice(cursor));
        text=parts.join('');
        let shift=0;
        for(let i=0;i<ranges.length;i++){
          ranges[i][0]+=shift;
          shift+=changes[i];
          ranges[i][1]+=shift;
        }
        result.ranges=ranges;
        result.replaced=matched;
        if(all)result.caret=ranges[0][0];
        else requested=result.caret+(from===to?1:0);
      } else if (all) {
        text=text.replace(re,replacement);
        result.caret=Math.min(caret,text.length);
        result.replaced=count;
      } else {
        // Sticky matching keeps captures, anchors and lookarounds in the
        // original string. Re-matching only the selected bytes loses them.
        const one=new RegExp(job.source,job.flags.replace('g','y'));
        one.lastIndex=from;
        const before=text.length;
        text=text.replace(one,replacement);
        result.caret=to+text.length-before;
        result.replaced=1;
        requested=result.caret+(from===to?1:0);
      }
      result.value=text;
    }
    let page,distance=Infinity;
    scan(text,re,ranges,m=>{
      if(job.nearest&&!job.edit){
        const d=Math.max(0,m.index-requested,requested-m.index-m[0].length);
        if(d<distance||d===distance&&m.index>=requested){
          result.index=result.count;distance=d;
        }
      }else if(result.index<0&&m.index>=requested)result.index=result.count;
      const offset=(result.count%pageSize)*2;
      if (!offset) {
        page=new Uint32Array(pageSize*2);
        result.pages.push(page);
      }
      page[offset]=m.index;
      page[offset+1]=m.index+m[0].length;
      result.count++;
    });
    if (result.count && result.index<0) result.index=0;
    return result;
  }
  const core={execute,range};
  if (typeof module==='object' && module.exports) module.exports=core;
  else if (host.document) {
    host.SF=host.SF||{};
    host.SF.textQuery=core;
  } else {
    // A worker belongs to one open find bar. Keep a single source snapshot
    // until the next edit, so each keystroke only sends the query.
    let text='';
    host.onmessage=({data})=>{
      if (data.value!==undefined) text=data.value;
      try {
        const result=execute(text,data.job);
        if (result.value!==undefined) text=result.value;
        host.postMessage(result,result.pages.map(page=>page.buffer));
      } catch (error) {
        host.postMessage({count:0,index:-1,error:error.message});
      }
    };
  }
})(typeof self==='object'?self:globalThis);
