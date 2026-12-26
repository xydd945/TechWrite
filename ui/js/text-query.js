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
  function execute(text,job) {
    const re=new RegExp(job.source,job.flags);
    if (!re.global) throw Error('查找需要全局匹配');
    const result={count:0,index:-1,pages:[]};
    let requested=job.startAt || 0;
    if (job.edit) {
      const {all,replacement,from,to,caret,count}=job.edit;
      if (all) {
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
    let m,page;
    while ((m=re.exec(text))!==null) {
      if (!m[0].length) re.lastIndex+=(re.unicode || re.unicodeSets) && text.codePointAt(re.lastIndex)>0xffff ? 2 : 1;
      if (result.index<0 && m.index>=requested) result.index=result.count;
      const offset=(result.count%pageSize)*2;
      if (!offset) {
        page=new Uint32Array(pageSize*2);
        result.pages.push(page);
      }
      page[offset]=m.index;
      page[offset+1]=m.index+m[0].length;
      result.count++;
    }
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
