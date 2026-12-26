/* One writer per live native diagram or CircuitJS canvas. Do not look up
   "currentPath" after an await. Keep the disk text separate from the editor's
   normalized document so merely viewing a file never rewrites it. */
window.SF = window.SF || {};
window.SF.engineeringFile = function (options) {
  'use strict';
  const api=window.SF.api;
  let path=options.path,moving=false;
  let disk=options.raw, baseline=options.baseline, revision=0;
  let unsaved=false, blocked=false, pending=null, disposed=false, needsBackup=!!options.backup;
  function dirty(value) {
    if (unsaved===value) return;
    unsaved=value;
    if (!disposed) options.changed?.(value);
  }
  function edited() {
    if (disposed) return;
    ++revision;
    dirty(true);
  }
  async function persist(manual) {
    const start=revision;
    try {
      const text=options.serialize();
      if (typeof text!=='string' || !text.trim()) throw Error('未能导出有效内容');
      if (text!==baseline) {
        if (needsBackup) {
          // Back up the version actually opened, never a different file that
          // might have become active during an earlier save.
          await api.writeTextFile(path+'.bak',disk);
          needsBackup=false;
        }
        try {
          await api.writeDoc(path,text,disk);
        } catch(err) {
          if (!manual || !String(err).includes('DW_EDIT_CONFLICT')) throw err;
          if (!window.confirm('磁盘上的文件已更新或被删除。保留现有文件的备份，再写入当前编辑？取消将保留编辑现场。')) throw err;
          const copy=await api.writeDoc(path,text,disk,true);
          if (copy) window.SF.toast('已将磁盘版本另存为 '+copy);
        }
        baseline=disk=text;
        options.saved?.(text);
      }
      blocked=false;
      if (revision===start) dirty(false);
      return true;
    } catch(err) {
      blocked=true;
      if (!disposed) {
        const detail=String(err).includes('DW_EDIT_CONFLICT')?'磁盘版本已改变，请确认后保存':String(err.message || err);
        options.failed?.(detail);
        window.SF.toast(options.name+' 保存失败。'+detail);
      }
      return false;
    }
  }
  async function flush(manual=true) {
    if (disposed) return !unsaved;
    if (moving) return false;
    if (!manual && (blocked || pending)) return false;
    do {
      // A second flush shares the current write, then checks the revision
      // before allowing a tab or workspace switch.
      if (!pending) {
        if (!unsaved) return true;
        pending=Promise.resolve().then(()=>persist(manual)).finally(()=>{pending=null;});
      }
      if (!await pending) return false;
    } while (manual && unsaved && !disposed);
    return !unsaved;
  }
  return {
    get path(){return path;}, edited, flush,
    beginMove(expected) {
      if (pending || disposed || unsaved || moving || path!==expected) return null;
      moving=true;
      return function finish(next) {
        if (!moving || path!==expected) return;
        if (next) path=next;
        moving=false;
      };
    },
    get dirty() { return unsaved; },
    get pending() { return !!pending; },
    get blocked() { return blocked; },
    baseline(text) { if (!disposed && !unsaved && !revision) baseline=text; },
    dispose() {
      if (unsaved || pending || moving) return false;
      disposed=true;
      return true;
    }
  };
};
