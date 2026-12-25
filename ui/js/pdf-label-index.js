/* Compact per-page label dictionary. Bounding boxes stay in IndexedDB.
   Queries only materialize the requested rows, never a document-sized DOM. */
(function(root,factory) {
  if(typeof module==='object' && module.exports) module.exports=factory(require('./pdf-labels.js'));
  else root.SF.LabelIndex=factory(root.SF.pdfLabels);
})(globalThis,function(labels) {
  'use strict';
  const order=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
  function lowerBound(groups,start) {
    let lo=0,hi=groups.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(groups[mid].offset<=start) lo=mid+1;
      else hi=mid;
    }
    return Math.max(0,lo-1);
  }
  return class LabelIndex {
    constructor() {
      this.pages=new Map();
      this.words=[];
      this.ids=new Map();
      this.groups=[];
      this.total=0;
      this.length=0;
      this.edited=0;
      this.empty=0;
      this.ocr=0;
    }
    put(record,changes) {
      const {page,labels,source,letters}=record;
      const previous=this.pages.get(page);
      if(previous) {
        this.total-=previous.count;
        this.edited-=previous.edits;
        this.ocr-=+(previous.source==='ocr');
        this.empty-=+previous.empty;
      }
      const ids=new Uint32Array(labels.length);
      const flags=new Uint8Array(labels.length);
      const confidence=source==='ocr'?new Uint8Array(labels.length):null;
      let count=0,edits=0;
      for(let i=0;i<labels.length;i++) {
        const l=labels[i],patch=changes?.get(i);
        const {text,key,kind}=patch||l;
        const code=kind+':'+text;
        let id=this.ids.get(code);
        if(id==null) {
          this.ids.set(code,id=this.words.length);
          this.words.push({text,key,kind});
        }
        if(patch) {edits++;flags[i]=patch.hide?2:1;}
        if(!patch?.hide) count++;
        ids[i]=id;
        if(confidence) confidence[i]=l.confidence;
      }
      const empty=source==='text' && !labels.length && letters<96;
      this.pages.set(page,{page,ids,flags,confidence,source,count,edits,empty});
      this.total+=count;
      this.edited+=edits;
      this.ocr+=+(source==='ocr');
      this.empty+=+empty;
    }
    progress() {
      return {done:this.pages.size,total:this.total,edited:this.edited,empty:this.empty,ocr:this.ocr};
    }
    remaining(numPages,ocr) {
      const pages=[];
      for(let n=1;n<=numPages;n++) {
        const state=this.pages.get(n);
        if(!state || (state.empty && ocr)) pages.push(n);
      }
      return pages;
    }
    query({mode='page',query='',kind='',closed=[],collapsed=false,onlyPage=0}={}) {
      const q=labels.plain(query.trim()),exact=q.startsWith('=');
      const text=exact?q.slice(1):q, selected=new Set(closed);
      const valid=new Uint8Array(this.words.length);
      for(let i=0;i<this.words.length;i++) {
        const word=this.words[i];
        valid[i]=(!kind || word.kind===kind) && (exact?word.key===text:word.key.includes(text));
      }
      const byWord=mode==='name'||mode==='cross';
      const groups=[],names=byWord?new Map():null;
      let length=0,matches=0;
      function add(group) {
        if(!group.count) return;
        group.header=!byWord || group.count>1;
        group.closed=group.header && (selected.has(group.id)!==collapsed);
        group.offset=length;
        groups.push(group);
        matches+=group.count;
        length+=+group.header+(group.closed?0:group.byPage?group.pages:group.count);
      }
      const parts=[...this.pages.values()].sort((a,b)=>a.page-b.page);
      for(const {page,ids,flags} of parts) {
        if(onlyPage && onlyPage!==page) continue;
        const positions=byWord?null:new Uint32Array(ids.length);
        let count=0;
        for(let i=0;i<ids.length;i++) {
          if(!valid[ids[i]] || (mode==='edits'?!flags[i]:flags[i]===2)) continue;
          if(!byWord) {positions[count++]=i;continue;}
          const word=this.words[ids[i]];
          let group=names.get(word.key);
          if(!group) {
            group={id:word.key,page,first:i,count:1,last:page,pages:1};
            if(mode==='cross') group.byPage=[{page,slot:i,count:1}];
            names.set(word.key,group);
          } else {
            if(group.byPage) {
              if(group.last!==page) group.byPage.push({page,slot:i,count:1});
              else group.byPage[group.byPage.length-1].count++;
            } else {
              if(!group.more) group.more=[];
              group.more.push(page,i);
            }
            if(group.last!==page) {group.last=page;group.pages++;}
            group.count++;
          }
        }
        if(count) add({id:String(page),page,count,positions});
      }
      if(byWord) {
        const list=[...names.values()].filter(g=>mode!=='cross' || g.pages>1);
        list.sort((a,b)=>order.compare(a.id,b.id));
        for(const group of list) add(group);
      }
      this.groups=groups;
      this.length=length;
      return {length,matches,groups:groups.length};
    }
    window(start,n) {
      const rows=[];
      const end=Math.min(this.length,start+n);
      for(let i=lowerBound(this.groups,start);i<this.groups.length;i++) {
        const group=this.groups[i];
        if(group.offset>=end) break;
        if(group.header && group.offset>=start) rows.push({
          group:group.id,page:group.page,pages:group.pages,count:group.count,closed:group.closed,row:group.offset
        });
        if(group.closed) continue;
        const offset=group.offset+Number(group.header);
        const count=group.byPage?group.pages:group.count;
        for(let j=Math.max(0,start-offset);j<count && offset+j<end;j++) {
          const item=group.byPage?.[j];
          const page=item ? item.page : group.positions||!j ? group.page : group.more[(j-1)*2];
          const slot=item ? item.slot : group.positions ? group.positions[j] : !j ? group.first : group.more[(j-1)*2+1];
          const part=this.pages.get(page);
          if(slot>=part.ids.length) continue;
          rows.push({...this.words[part.ids[slot]],row:offset+j,page,slot,
             confidence:part.confidence?.[slot],change:part.flags[slot],copies:item?.count});
        }
      }
      return rows;
    }
  };
});
