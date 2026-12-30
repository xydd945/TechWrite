/* Persist the tab strip separately from document data. Selecting a suspended tab
   is the only action that instantiates an editor, PDF worker or diagram. */
window.SF=window.SF||{};
window.SF.createSessions=function(host) {
  'use strict';
  const SF=window.SF, store=SF.sessionStore;
  const option='sf-desk-restore',last='sf-desk-last',folder='sf-desk-workspace';
  let enabled=true, state=null, timer=0, ceiling=0, save=Promise.resolve();
  let serial=0, restored=Promise.resolve(), warned=false;
  try { enabled=localStorage.getItem(option)!=='off'; } catch {}
  function put(key,value){
    try {
      if (value) localStorage.setItem(key,value);
      else localStorage.removeItem(key);
    } catch {warn();}
  }
  function warn() {
    if (warned) return;
    warned=true;
    SF.toast('工作区记录暂不可用，文档仍可正常保存');
  }
  function cancel() {
    clearTimeout(timer);
    timer=ceiling=0;
  }
  function active() {
    return enabled && state && !host.changing() && state.root===host.root();
  }
  function schedule() {
    if (!active() || state.cleared || state.unavailable) return;
    if (!ceiling) ceiling=Date.now()+4000;
    clearTimeout(timer);
    timer=setTimeout(()=>flush(false),Math.max(0,Math.min(600,ceiling-Date.now())));
  }
  function flush(force=true) {
    cancel();
    if (!enabled || !state || state.root!==host.root() || state.loading || state.cleared || state.unavailable) return save;
    if (force || SF.deskState) state.layout=SF.dock?.captureWorkspaceLayout?.() || state.layout;
    host.capture();
    const {root,layout,recent,closed}=state;
    const tabs=host.tabs().map(t=>store.capture(root,t)).filter(Boolean);
    let selected=store.relative(root,host.current());
    if (!selected) selected=state.last;
    const data={root,layout,recent,closed,tabs,active:selected,time:Date.now()};
    if (!tabs.length) put(last,null);
    save=save.then(()=>store.save(data)).catch(warn);
    return save;
  }
  // The first paint never waits on a scan of every tab. A real user action
  // during the asynchronous read takes precedence over the saved selection.
  async function prepare(root,legacy) {
    const token=++serial, progress=host.progress();
    cancel();
    state={root,recent:[],closed:[],last:'',layout:null,loading:true};
    put(folder,enabled?root:null);
    if (!enabled) {SF.dock?.beginWorkspace?.(null);state.loading=false;put(last,null);return;}
    let record,unavailable=false;
    try { record=await store.read(root); } catch {warn();unavailable=true;}
    if (token!==serial || root!==host.root()) return;
    state.unavailable=unavailable;
    const untouched=progress===host.progress() && !host.tabs().length;
    if (record) {
      if (record.recovered) SF.toast('已从上一次有效记录恢复工作区');
      state.recent=state.recent.length?state.recent:record.recent;
      state.closed=record.closed;
      state.layout=record.layout;
      if (untouched && record.layout&&!SF.dock?.beginWorkspace) SF.dock?.restoreWorkspaceLayout?.(record.layout);
    }
    if(untouched&&!unavailable){
      if(record?.layout||!legacy)SF.dock?.beginWorkspace?.(record?.layout||null);
    }
    state.loading=false;
    if (!untouched) {schedule();return;}
    if (record?.tabs.length) {
      state.last=record.active;
      await host.mount(root,record.tabs,record.active);
    } else if (!record && legacy && store.relative(root,legacy)) {
      await host.open(legacy);
    }
    if (token===serial && !unavailable) schedule();
  }
  function restore(root,legacy) {
    restored=prepare(root,legacy);
    return restored;
  }
  function opened(tab) {
    if (!active()) return;
    const item=store.capture(state.root,tab);
    if (!item) return;
    // Explicitly clearing history must survive idle autosaves and exit.
    // Start a new recording on the next user navigation only.
    if (state.cleared) {state.cleared=false;put(folder,state.root);}
    put(last,tab.path);
    state.last=item.file;
    state.recent=store.recent(state.root,state.recent,item);
    state.closed=state.closed.filter(t=>t.file!==item.file);
    schedule();
  }
  function closing(tab) {
    if (!active() || state.cleared) return;
    const item=store.capture(state.root,tab);
    if (!item) return;
    state.closed=store.recent(state.root,state.closed,item);
    state.recent=store.recent(state.root,state.recent,item);
    schedule();
  }
  function changedPath(from,to) {
    if (!active()) return;
    const old=store.relative(state.root,from),next=store.relative(state.root,to);
    if (!old) return;
    for (const k of ['closed','recent']) {
      state[k]=state[k].flatMap(t=>{
        if (t.file!==old && !t.file.startsWith(old+'/')) return [t];
        return next?[{...t,file:next+t.file.slice(old.length)}]:[];
      });
    }
    schedule();
  }
  async function openItem(item) {
    if (!active() || !item) return false;
    const path=store.resolve(state.root,item.file);
    if (!path) return false;
    return host.open(path,item);
  }
  async function reopen() {
    if (!active() || !state.closed.length) {SF.toast('没有可恢复的本地标签');return false;}
    return openItem(state.closed[0]);
  }
  async function clear() {
    ++serial;
    cancel();
    if (state) Object.assign(state,{closed:[],recent:[],last:'',loading:false,cleared:true,unavailable:false});
    put(last,null);put(folder,null);
    // Tab order keys include the workspace identity. Clear only those
    // records with browsing history and leave named layouts untouched.
    try{
      for(let i=localStorage.length-1;i>=0;i--){
        const key=localStorage.key(i);
        if(key?.startsWith('dw.lab.tab-order.v1.['))localStorage.removeItem(key);
      }
    }catch{warn();}
    await save;
    try {await store.forget();} catch {warn();return false;}
    return true;
  }
  async function setEnabled(value) {
    enabled=!!value;
    put(option,enabled?'on':'off');
    if (!enabled) return clear();
    if (state) state.cleared=false;
    put(folder,host.root());
    schedule();
    return true;
  }
  async function projects() {
    try {return enabled ? await store.list() : [];} catch {warn();return [];}
  }
  function cycle(offset) {
    if(SF.dock?.contentMode?.()&&SF.deskTabs?.cycle(offset))return;
    const tabs=host.visibleTabs?.()||host.tabs(),length=tabs.length;
    if (!length) return;
    const i=tabs.findIndex(t=>t.path===host.current());
    host.activate(tabs[(i+length+offset)%length].path);
  }
  function layout(record) {
    if (!active() || state.loading) return;
    state.layout=record;
    schedule();
  }
  const session={
    restore,flush,schedule,opened,closing,reopen,changedPath,openItem,layout,
    enabled:()=>enabled, setEnabled,clear,projects,cycle,
    current:()=>state,settled:async()=>{await SF.appActions?.workspaceSettled?.();await restored;},
    quick:()=>SF.openSessions?.(session,host)
  };
  window.addEventListener('pagehide',()=>{if(timer) flush();});
  document.addEventListener('scroll',event=>{
    if (event.target===document || event.target.matches?.('.pdfv-scroll,.cm-scroller,#source,#code-source,#preview-pane,#wysiwyg-pane,.dock-editor-scroll'))
      schedule();
  },{passive:true,capture:true});
  document.addEventListener('keydown',event=>{
    if (!(event.ctrlKey||event.metaKey) || event.altKey || event.defaultPrevented || event.isComposing ||
        event.target.closest?.('.xterm,.terminal-panel,dialog[open]')) return;
    const key=String(event.key).toLowerCase();
    let action;
    if (key==='tab') action=()=>cycle(event.shiftKey?-1:1);
    else if ((key==='t'||event.code==='KeyT') && event.shiftKey) action=reopen;
    else if ((key==='p'||event.code==='KeyP') && !event.shiftKey) action=session.quick;
    else return;
    // The calculator is also a permanent Dockview component. Its original
    // dialog class alone does not mean that input is blocked by a modal.
    if (document.querySelector('dialog[open],body > .reg-modal:not(.hidden),.git-modal:not(.hidden),.modal:not(.hidden)')) return;
    event.preventDefault();event.stopImmediatePropagation();action();
  },true);
  return session;
};
