/* One ordered writer per workspace. A missing file is distinct from a damaged one. */
(function(root, factory) {
  'use strict';
  if (typeof module==='object' && module.exports) module.exports=factory();
  else root.SF.GraphStore=factory();
})(globalThis,function() {
  'use strict';
  const record = v => !!v && typeof v==='object' && !Array.isArray(v);
  function parse(raw) {
    const value = JSON.parse(raw.replace(/^\uFEFF/,''));
    if (!record(value) || (value.version!=null && value.version!==2) ||
        !record(value.docs) || !record(value.views) || !Array.isArray(value.links) ||
        value.links.some(link=>!record(link) || !link.from || !link.to) ||
        Object.values(value.views).some(view=>!record(view))) throw Error('图谱版本或结构不受支持');
    return value;
  }
  class GraphStore {
    constructor(path, api, report) {
      this.path=path;
      this.api=api;
      this.report=report;
      this.expected=null;
      this.readOnly=false;
      this.future=null;
      this.pending=null;
      this.modified=false;
    }
    async load(normalize, migrate, empty) {
      let failed=false;
      for (const suffix of ['', '.bak']) {
        try {
          const raw=await this.api.readGraph(this.path+suffix);
          if (raw==null) continue;
          const value=normalize(parse(raw));
          if (!suffix) this.expected=raw;
          else {
            this.readOnly=true;
            this.report('主图谱缺失或无法解析，正在只读显示 graph.json.bak。原文件已保留。');
          }
          return value;
        } catch { failed=true; }
      }
      if (!failed) {
        try {
          const value=await migrate();
          if (Object.keys(value.docs).length || value.links.length) await this.save(value);
          return value;
        } catch { failed=true; }
      }
      this.readOnly=true;
      this.report('无法完整读取工作区图谱，当前显示临时视图。原文件已保留。');
      return empty();
    }
    save(graph) {
      if (this.readOnly) {
        this.report('图谱受保护，修改未写入。请先检查 .digwriter 目录中的图谱和备份。');
        this.modified=true;
        return Promise.resolve(false);
      }
      this.pending=graph;
      this.modified=true;
      if (!this.future) {
        this.future=Promise.resolve().then(async()=>{
          try {
            while (this.pending) {
              const content=JSON.stringify(this.pending,null,2)+'\n';
              this.pending=null;
              if (content!==this.expected) {
                await this.api.saveGraph(this.path,content,this.expected);
                this.expected=content;
              }
            }
            this.modified=false;
            return true;
          } catch (err) {
            this.pending=null;
            if (String(err).includes('DW_EDIT_CONFLICT')) {
              this.readOnly=true;
              this.report('其他应用已修改图谱，本次修改未写入。关闭前请先另存图谱副本。');
            } else this.report('图谱保存失败，'+String(err?.message||err));
            return false;
          } finally { this.future=null; }
        });
      }
      return this.future;
    }
    async flush() {
      while (this.future) await this.future;
      return !this.modified;
    }
  }
  GraphStore.parse=parse;
  return GraphStore;
});
