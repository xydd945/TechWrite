// A layout is data only. References are relative and never open programs,
// shell commands, devices, remote connections, scripts or external paths.
(function(SF){
  'use strict';
  const {field,label,modal,project,note,handle}=SF.lab;
  const mode=SF.deskState.mode;
  const slot=()=>SF.layoutRecords(localStorage,'dw.desk.project.1.'+JSON.stringify([SF.sessionStore.key(project()),mode()]),
    value=>value?.version===1&&Array.isArray(value.items));
  const list=()=>slot().read()?.items||[];
  const check=(name,value)=>field(name,value,null,{type:'checkbox'});
  const scope=()=>[project(),mode()].join('\n');
  function recording(){
    const native=SF.traceNative.active(),info=SF.scope.info();
    if(native?.localPath&&SF.traceNative.settings().disk){
      const file=SF.sessionStore.relative(project(),native.localPath);
      if(file)return {file,version:native.version};
    }
    if(info.origin==='desk-atlas')return {example:'Atlas'};
    return null;
  }
  function analysis(){
    const book=SF.measures.book();
    const tracks=SF.tracks.list().filter(t=>!t.spec.protocol.startsWith('plugin.')&&!t.spec.next?.id?.startsWith('plugin.'));
    return {points:[...book.points.values()].map(({id,t,index})=>({id,index,t:String(t)})),
      pairs:book.pairs,mode:book.mode,reference:book.reference,fft:book.fft,
      clocks:[...book.intervals.values()],tracks:tracks.map(t=>({id:t.id,spec:t.spec}))};
  }
  function save(name,flags){
    if(!project()||!name.trim())throw Error('请打开工程并填写布局名称');
    const items=list(),entry={name:name.trim()},app=SF.appActions;
    const doc=app.captureDeskFiles(true);
    if(flags.layout)entry.layout=SF.deskState.flat(SF.dock.captureWorkspaceLayout());
    if(flags.files)entry.files=doc.items.map(x=>x.file);
    if(flags.position)entry.position=doc;
    const source=recording();
    if(source&&(flags.analysis||flags.position||flags.files)){
      entry.source=source;
      if(flags.analysis)entry.analysis=analysis();
      if(flags.position)entry.display=SF.hdl.traceSource.captureDisplay();
    }
    if(Object.keys(entry).length===1)throw Error('请选择可保存的内容');
    slot().write({version:1,items:[...items.filter(x=>x.name!==entry.name),entry]});
  }
  function prompt(){
    const owner=scope(),name=field('方案名称',''),fields={
      layout:check('面板排布',true),files:check('本地文件',false),
      position:check('文件位置与波形视野',false),analysis:check('游标、测量、FFT 与协议映射',false)};
    fields.analysis.disabled=!recording();
    const dlg=modal('保存工程布局',{text:'仅供本工程当前模式使用。分析配置需要匹配的本地波形或 Atlas 示例。',apply:'保存',submit(){
      if(owner!==scope())throw Error('工程或工作台已更改');
      if(list().some(v=>v.name===name.value.trim())&&!confirm('更新同名工程布局？'))return false;
      save(name.value,Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.checked])));
    }});
    dlg.body.append(label(name),...Object.values(fields).map(f=>label(f)));dlg.show(name);
  }
  function changes(current,desired){
    const rows=[];
    function compare(type,key,before,after){
      if(JSON.stringify(before)===JSON.stringify(after))return;
      rows.push({type,key,before,after,conflict:before!=null});
    }
    for(const point of desired.points)compare('游标',point.id,current.points.find(p=>p.id===point.id)?.t,point.t);
    for(const k of ['pairs','mode','reference','fft','clocks'])compare('测量',k,current[k],desired[k]);
    for(const t of desired.tracks)compare('协议',t.id,current.tracks.find(p=>p.id===t.id)?.spec,t.spec);
    return rows;
  }
  function review(rows){
    const conflicts=rows.filter(r=>r.conflict);
    if(!conflicts.length)return Promise.resolve(rows);
    return new Promise(resolve=>{
      const dlg=modal('分析配置差异',{text:'只覆盖勾选的冲突项。已锁定的编辑区间保持原样。',apply:'恢复所选',submit(){
        resolve(rows.filter(r=>!r.conflict||r.choice.checked));
      }});
      for(const r of conflicts){
        r.choice=check(r.type+' · '+r.key,false);
        dlg.body.append(label(r.choice),note(JSON.stringify(r.before)+' → '+JSON.stringify(r.after)));
      }
      dlg.body.closest('dialog').addEventListener('close',()=>resolve(null),{once:true});
      dlg.show(conflicts[0].choice);
    });
  }
  async function applyAnalysis(desired){
    const book=SF.measures.book(),version=book.version;
    const rows=await review(changes(analysis(),desired));
    if(!rows||book!==SF.measures.book()||book.version!==version)return;
    const missing=[];
    for(const r of rows.filter(x=>x.type==='游标')){
      const p=desired.points.find(p=>p.id===r.key);
      book.points.set(p.id,{...p,t:BigInt(p.t)});book.serial=Math.max(book.serial,p.index+1);
    }
    for(const {type,key,after} of rows){
      try{
        if(type==='协议'){
          if(after.protocol.startsWith('plugin.')||after.next?.id?.startsWith('plugin.'))continue;
          await SF.tracks.add(after,{reveal:false});
          if(book!==SF.measures.book())return;
        }
        if(type!=='测量')continue;
        if(key==='fft'){if(after)book.attach(after.a,after.b);else book.fft=null;}
        if(key==='pairs')book.pairs=after.filter(p=>book.points.has(p.a)&&book.points.has(p.b));
        if(key==='mode'||key==='reference'){
          const value=key==='mode'?after:book.mode;
          const ref=rows.find(x=>x.key==='reference')?.after??book.reference;
          if(value!=='reference'||ref!=null)book.compare(value,ref);else missing.push('参考游标');
        }
        if(key==='clocks')for(const c of after){
          if(!SF.scope.info().signals.some(s=>s.name===c.signal)){missing.push(c.signal);continue;}
          book.clock(c.a,c.b,c);
        }
      }catch{missing.push(key);}
    }
    book.version++;SF.measures.restore(book);
    if(missing.length)SF.toast('待绑定 · '+missing.join('、'));
  }
  async function apply(entry){
    const owner=scope();
    if(entry.layout){
      SF.dock.saveUndo();
      if(!SF.dock.restoreWorkspaceLayout(entry.layout))return;
    }
    if(entry.files)SF.appActions.mergeDeskFiles(entry.files);
    if(entry.position)SF.appActions.restoreDeskFiles(entry.position,{merge:true});
    if(!entry.source)return;
    if(entry.files&&entry.source.file&&!SF.traceNative.active()){
      const path=SF.sessionStore.resolve(project(),entry.source.file);
      if(path&&/\.(vcd|fst)$/i.test(path)){
        const current=await SF.traceNative.open(path);await SF.traceNative.waitComplete(current);
      }
    }
    if(scope()!==owner)return;
    if(JSON.stringify(entry.source)!==JSON.stringify(recording())){SF.toast('波形来源或版本不同，分析配置待绑定');return;}
    if(entry.display)SF.hdl.traceSource.restoreDisplay(entry.display);
    if(entry.analysis)await applyAnalysis(entry.analysis);
  }
  function items(){
    const owner=scope();
    return [{id:'project-presets',label:'工程布局',enabled:!!project(),sub:()=>{
      const entries=list();
      return entries.length?entries.map((item,i)=>({id:'project-layout-'+i,label:item.name,
        run:handle(()=>owner===scope()&&apply(item)),del:()=>{if(owner===scope())slot().write({version:1,items:list().filter(x=>x.name!==item.name)});}
      })):[{id:'no-project-layout',label:'尚未保存工程布局',enabled:false}];
    }},{id:'save-project-layout',label:'选择内容并保存工程布局…',enabled:!!project(),run:prompt}];
  }
  SF.deskPresets={items,list,apply,save,analysis,changes};
})(window.SF);
