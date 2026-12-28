// Workspace-scoped source snapshots. The editor, analysis and synthesis all
// see the same unsaved edits. Never cache an editor overlay as disk content.
(function (SF) {
  'use strict';
  const disk=new Map(),key=p=>p.startsWith('remote://')?p:p.replace(/\\/g,'/').toLowerCase();
  const stats={reads:0,hits:0,overlays:0,batches:0};
  let generation=0;
  function reset() {
    generation++;
    disk.clear();
    for (const name of Object.keys(stats)) stats[name]=0;
  }
  function normalize(text) { return text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'); }
  function native(path) {return /^[a-z]:[\\/]|^\\\\/i.test(path)?path.replace(/\//g,'\\'):path;}

  async function batch(entries,token) {
    const paths=entries.map(r=>r.path),api=SF.api;
    const stamps=await api.workspaceStamps(paths);
    if (generation!==token) throw new DOMException('已切换工作区','AbortError');
    const pending=[];
    entries.forEach((row,i)=>{
      const id=key(row.path),stamp=stamps[i];
      if (!stamp) throw Error('源文件不存在或不在当前工作区，'+row.rel);
      const cached=disk.get(id);
      if (cached?.stamp===stamp) {
        row.text=cached.text;
        stats.hits++;
      } else pending.push({row,stamp,id});
    });
    if (!pending.length) return;
    const reply=await api.workspaceReadBatch(pending.map(p=>p.row.path));
    const view=new DataView(reply instanceof ArrayBuffer?reply:new Uint8Array(reply).buffer);
    const decoder=new TextDecoder('utf-8',{fatal:true});
    stats.batches++;
    let offset=0;
    for (const {row,stamp,id} of pending) {
      if (generation!==token) throw new DOMException('已切换工作区','AbortError');
      const n=view.getUint32(offset,true);
      offset+=4;
      if (n===0xffffffff) {
        // Bulk IPC uses a marker for files that need their own transfer.
        row.text=normalize(await api.readDoc(row.path));
      } else {
        try {row.text=normalize(decoder.decode(new Uint8Array(view.buffer,offset,n)));}
        catch(_) {throw Error('无法以 UTF-8 解码，'+row.rel);}
        offset+=n;
      }
      if (generation!==token) throw new DOMException('已切换工作区','AbortError');
      stats.reads++;
      disk.set(id,{stamp,text:row.text});
    }
    if (offset!==view.byteLength) throw Error('源文件批量读取结果不完整');
  }

  async function snapshot(entries) {
    const token=generation,retained=new Set(),pending=[],overlays=new Map();
    SF.appActions?.searchBuffers?.().forEach((text,path)=>overlays.set(key(path),text));
    const rows=entries.map(entry=>{
      const path=native(entry.path||''),id=key(path);
      const row={path,rel:entry.rel||entry.name,name:entry.name,text:entry.text};
      if (path) retained.add(id);
      if (typeof entry.text!=='string') {
        if (overlays.has(id)) {
          row.text=overlays.get(id);
          stats.overlays++;
        } else pending.push(row);
      }
      return row;
    });
    for (const name of disk.keys()) if (!retained.has(name)) disk.delete(name);
    const remote=pending.filter(row=>SF.remoteWorkspace?.owns(row.path));
    if(remote.length)await SF.remoteWorkspace.sources(remote);
    if(token!==generation)throw Error('源码目录已切换');
    const local=pending.filter(row=>!SF.remoteWorkspace?.owns(row.path));
    for (let i=0;i<local.length;i+=512) await batch(local.slice(i,i+512),token);
    return rows;
  }

  const same=(a,b)=>a===b||(a?.length===b?.length && a && a.every((row,i)=>{
    const other=b[i];
    return row.rel===other.rel && row.path===other.path && row.text===other.text;
  }));

  SF.hdlFiles={snapshot,reset,key,native,same,stats:()=>({...stats,cached:disk.size})};
})(window.SF=window.SF||{});
