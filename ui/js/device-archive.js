/* A live recording writes only acknowledged PCAPNG sections to a file
   chosen by the user. Disk backpressure is independent of list refresh. */
(function(SF){
  'use strict';
  const {lab,deviceHub:hub,captureFile:cap}=SF;
  const invoke=(action,data)=>SF.api.invoke('device_archive',{action,...data});
  const refresh=session=>SF.devicePanels?.refresh(session.panel,true);
  class Writer{
    constructor(session,file,settings){
      this.session=session;this.file=file;this.settings=settings;
      this.consumed=settings.includeSession?0:session.raw.length;
      this.saved=0;this.timer=0;this.closed=false;this.error='';
    }
    notify(){
      if(this.closed||this.closing||this.pass||this.timer)return;
      this.timer=setTimeout(()=>{
        this.timer=0;
        this.drain().catch(()=>this.stop().catch(()=>{}));
      },140);
    }
    async drain(){
      if(this.pass)return this.pass;
      if(this.error)throw Error(this.error);
      const s=this.session;
      const send=async()=>{
        while(this.consumed<(this.end??s.raw.length)){
          const slice=[];let len=0,i=this.consumed;
          while(i<(this.end??s.raw.length)&&len<384*1024&&slice.length<512){
            const row=s.raw[i++];len+=row.bytes.length;slice.push(row);
          }
          const data=cap.join([...cap.write(slice,'pcapng')]);
          const offset=this.file.bytes;
          const written=await invoke('append',{id:this.file.id,offset,data:hub.encode(data)});
          if(written!==offset+data.length)throw Error('未确认写入的完整长度');
          this.file.bytes=written;this.saved+=slice.length;this.consumed=i;
          if(this.settings.segment&&this.consumed>=this.settings.segment&&!s.rebuild&&!s.job&&!s.matcher.pending()&&this.consumed===s.raw.length&&this.end==null){
            // User-selected bounded preview. All earlier bytes are on disk.
            this.consumed=0;
            s.raw=[];s.items=[];s.matches=[];s.active=-1;s.store.clear();
            s.filterId=(s.filterId||0)+1;s.scanning=false;
            s.metrics=new SF.deviceData.Metrics(s.spec.sequence);s.waveRef=null;
            s.reportRevision=null;s.rxBytes=0;s.txBytes=0;
          }
          refresh(s);
          if(i<(this.end??s.raw.length))await new Promise(resolve=>setTimeout(resolve,0));
        }
      };
      this.pass=send();
      try{await this.pass;}
      catch(e){this.error=lab.reason(e);throw e;}
      finally{this.pass=null;}
    }
    stop(){
      if(this.closing)return this.closing;
      clearTimeout(this.timer);
      this.end=this.session.raw.length;
      this.closing=(async()=>{
        try{
          await this.drain();
          if(this.consumed!==this.end)await this.drain();
        }catch(e){this.error=lab.reason(e);}
        try{await invoke('finish',{id:this.file.id});}
        catch(e){this.error||=lab.reason(e);}
        this.closed=true;
        const s=this.session;
        if(s.writer===this)s.writer=null;
        s.message=this.error?'写盘已停止 · '+this.error:'录制完成 · '+this.saved.toLocaleString()+' 条 · '+this.file.path;
        if(this.error)SF.toast(s.message);
        lab.wb.status(s.message);refresh(s);
        return {saved:this.saved,bytes:this.file.bytes,error:this.error};
      })();
      return this.closing;
    }
  }
  async function start(s,settings){
    if(!s.streaming||s.writer||s.openingArchive)throw Error('请先连接一个没有录制任务的设备');
    s.openingArchive=true;
    const epoch=s.runId;
    try{
      const file=await invoke('create',{reserveMib:settings.reserveMib,limitMib:settings.limitMib});
      if(!file)return;
      if(!s.streaming||epoch!==s.runId||!s.registered){
        await invoke('finish',{id:file.id});throw Error('会话已经变化，已关闭新文件');
      }
      s.message='';const writer=s.writer=new Writer(s,file,settings);
      writer.notify();refresh(s);return writer;
    }finally{s.openingArchive=false;}
  }
  function choose(s){
    if(s.writer)return s.writer.stop();
    const reserve=lab.field('最低磁盘余量 MiB',SF.traceNative.settings().reserveMib,null,{type:'number',min:512,max:1048576});
    const limit=lab.field('本次文件上限 MiB',4096,null,{type:'number',min:1,max:1048576});
    const include=lab.field('包含会话中已收到的数据',true,null,{type:'checkbox'});
    const segment=lab.field('每 50,000 条写盘后清空该段预览',false,null,{type:'checkbox'});
    const dlg=lab.modal('录制原始字节',{text:'选择一个新 PCAPNG 文件。达到容量或余量限制时停止写盘并保留已写内容。断开会话会结束录制。',
      apply:'选择新文件…',submit:async()=>{
        if(![reserve,limit].every(x=>x.value&&x.checkValidity()))throw Error('请检查磁盘限制');
        if(segment.checked&&!include.checked)throw Error('按段预览需先保存当前记录');
        return !!(await start(s,{reserveMib:+reserve.value,limitMib:+limit.value,includeSession:include.checked,segment:segment.checked?50000:0}));
      }});
    dlg.body.append(lab.row(lab.label(limit),lab.label(reserve)),lab.label(include),lab.label(segment,'仅清理已写入文件的内存预览。每段重新统计，完整数据可离线打开。'));
    dlg.show(limit);
  }
  SF.deviceArchive={start,choose};
})(window.SF);
