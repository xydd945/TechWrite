/* A reader selected by the user may expose digital columns through a
   Content-Length JSON-RPC transport. Never interpret an FSDB file as VCD. */
(function(root,factory){
  const impl=factory();
  if(typeof module==='object'&&module.exports)module.exports=impl;
  else impl.mount(root.SF);
})(globalThis,function(){
  'use strict';
  const protocol='digwriter.trace/1',MAX=(1n<<64n)-1n;
  function requireValid(ok,description){if(!ok)throw Error('外部波形读取器 · '+description);}
  function tick(n){
    requireValid(typeof n==='string'&&/^(0|[1-9]\d{0,19})$/.test(n)&&BigInt(n)<=MAX,'时间超出范围');
    return BigInt(n);
  }
  function header(data){
    requireValid(data?.protocol===protocol&&data.format&&typeof data.format==='string'&&typeof data.version==='string'&&data.version.length>0,'协议版本不兼容');
    requireValid(Number.isSafeInteger(data.count)&&data.count>0&&data.count<=4294967295&&Number.isSafeInteger(data.ticks)&&data.ticks>0,'目录无效');
    requireValid(typeof data.unit==='string'&&data.unit.length>0&&data.unit.length<80&&Number.isFinite(data.seconds)&&data.seconds>0,'时间单位无效');
    requireValid(tick(data.first)<=tick(data.last),'时间范围无效');
    return data;
  }
  function catalog(data,start,head,names){
    const entries=data?.signals;
    requireValid(data?.version===head.version&&Array.isArray(entries)&&entries.length&&entries.length<=2048&&entries.length+start<=head.count,'信号目录不完整或文件已变化');
    return entries.map((s,index)=>{
      requireValid(s.id===start+index&&Number.isSafeInteger(s.bits)&&s.bits>=1&&s.bits<=0x7fffffff,'信号编号或位宽无效');
      requireValid(typeof s.name==='string'&&s.name.length&&!names.has(s.name),'请提供唯一的层级信号名');
      names.add(s.name);
      return {name:s.name,bits:s.bits,id:s.id,net:s.id,signed:!!s.signed};
    });
  }
  function pack(response,q,record){
    const columns=response?.columns;
    requireValid(response?.version===record.version&&Array.isArray(columns)&&columns.length===q.signals.length,'波形已变更或信号数不匹配');
    const from=tick(q.from),to=tick(response.to),end=tick(q.to);
    requireValid(response.from===q.from&&to>=from&&to<=end,'返回范围与请求不匹配');
    const next=to<end;
    requireValid(!next||q.mode==='raw'&&tick(response.next)===to+1n,'缺少连续的下一段');
    let length=48;
    const layout=columns.map((col,i)=>{
      const def=record.signals[q.signals[i]],events=col?.events;
      requireValid(!!def&&col.id===def.id&&Array.isArray(events),'信号列与请求不匹配');
      const stride=Math.ceil(def.bits/4);
      const offset=length;
      length=Math.ceil((length+24+(8+stride)*events.length)/8)*8;
      requireValid(Number.isSafeInteger(length)&&length<=128*1024**2,'回答过大，请分段返回');
      return {offset,stride,width:def.bits};
    });
    const out=new ArrayBuffer(length),view=new DataView(out),bytes=new Uint8Array(out);
    const u32=(i,value)=>view.setUint32(i,value,true),u64=(i,value)=>view.setBigUint64(i,BigInt(value),true);
    view.setUint32(0,0x44575633);
    u32(4,q.request);u32(8,columns.length);
    u32(12,({view:1,raw:2,value:3}[q.mode]||0)+(next?256:0));
    u64(16,from);u64(24,to);if(next)u64(32,tick(response.next));
    for(const [i,col] of columns.entries()){
      const {offset:p,width,stride}=layout[i],n=col.events.length;
      const prior=n>0&&tick(col.events[0][0])<from;
      const count=n-Number(prior),total=col.total==null?count:col.total;
      requireValid(Number.isSafeInteger(total)&&total>=count&&(q.mode==='view'||count===total),'事件丢失');
      u32(p,col.id);u32(p+4,width);u32(p+8,n);u32(p+12,prior?1:0);u64(p+16,total);
      let last=-1n;
      for(const [j,row] of col.events.entries()){
        const [position,bits]=row,t=tick(position);
        requireValid((!j||t>=from)&&t>last&&t<=to&&t>=record.first,'事件时间未按顺序排列');
        requireValid(typeof bits==='string'&&bits.length===width&&/^[01xz]+$/i.test(bits),'四态字位宽不一致');
        u64(p+24+j*8,t);last=t;
        const end=p+24+8*n+stride*(j+1)-1;
        for(let k=0;k<width;k++){
          const code=bits.charCodeAt(width-1-k)|32;
          const pair=code===48?0:code===49?1:code===120?2:3;
          bytes[end-(k>>2)]|=pair<<(2*(k&3));
        }
      }
    }
    return out;
  }
  function mount(SF){
    const {wb,field,row,note,modal,project,label}=SF.lab;
    const missing='读取器未提供此操作。可用授权工具将记录导出为 VCD 或 FST 后打开。';
    function open(path,config){
      const workspace=project();
      if(!workspace||!SF.api.available)throw Error('请先在桌面端打开本地工作区');
      if(!path.trim())throw Error('请选择记录');
      if(config.arguments?.some(x=>typeof x!=='string'))throw Error('启动参数必须是字符串数组');
      async function attach(record,receive){
        if(workspace!==project())throw Error('工作区已切换，请重新确认读取器');
        const names=new Set();
        let transport,head;
        const controller=new AbortController();
        const send=(op,fields,opts={})=>transport.request('trace.'+op,fields,{signal:controller.signal,...opts});
        async function close(){
          controller.abort();
          if(transport){
            await transport.request('trace.close',{},{timeout:800}).catch(()=>{});
            await transport.close();
          }
        }
        async function call(op,fields){
          if(op==='abort'||op==='supersede')return;
          if(!head||!transport||record.closed)throw Error('读取器会话已结束');
          if(!['catalog','query','timeline'].includes(op))throw Error(missing);
          if(op==='timeline'&&!['time','index'].includes(fields.operation))throw Error(missing);
          const data=await send(op,{...fields,version:head.version});
          if(op==='catalog')return catalog(data,fields.start,head,names);
          if(op==='query')return pack(data,fields,record);
          requireValid(data?.version===head.version,'记录版本已改变');
          const position=tick(data.value);
          requireValid(fields.operation==='time'?position>=tick(head.first)&&position<=tick(head.last):position<BigInt(head.ticks),'索引越界');
          return data.value;
        }
        const adapter={call,close,readonly:true};
        const link=record.link={record,path,closed:false,edits:[],adapter};
        record.transport='binary';
        SF.traceRemote.readers.set(record.id,link);
        transport=await SF.stdio.open({program:config.localPort?'':config.program,arguments:config.localPort?[]:config.arguments||[],
          protocol:'trace',localPort:config.localPort||null,workspace},{closed:()=>{if(!record.closed)receive({kind:'error',message:'外部读取器意外退出'});}});
        if(record.closed){await close();return;}
        const greeting=await send('hello',{protocol});
        requireValid(greeting?.protocol===protocol,'协议不匹配');
        head=header(await send('open',{path,readonly:true},{timeout:60000}));
        if(record.closed)return;
        if(/\.fsdb$/i.test(path))requireValid(head.format.toLowerCase()==='fsdb','读取器未确认 FSDB 格式');
        const {first,last,seconds,unit,count,version,ticks,format}=head;
        link.version=version;
        receive({kind:'catalog',version,name:SF.basename(path),format,unit,seconds,count});
        receive({kind:'index',progress:{first,last,stage:'complete',ticks,events:0},elapsedUs:0});
      }
      return SF.traceNative.open(path,{adapter:attach});
    }
    // The same path can mean a different program for another account,
    // port or host key. Never use a project file as an execution preference.
    function remoteTool(dlg,sessionId,previous){
      const lookup=()=>sessionId?SF.remote.sessionInfo(sessionId):null;
      const key=c=>c?.host&&c.user&&c.fingerprint?
        'trace.fsdb.v1.'+JSON.stringify([c.host,c.port||22,c.user,c.fingerprint]):null;
      const savedKey=key(lookup());
      const stored=previous||(savedKey?SF.lab.read(savedKey,null):null);
      const env=field('运行环境',stored?.interactive?'interactive':'login',[
        ['login','登录 Bash'],['interactive','交互式 Bash']
      ]);
      const program=field('远端 fsdb2vcd 路径',typeof stored?.program==='string'?stored.program:'',null,{
        placeholder:'自动查找，也可输入 /opt/verdi/bin/fsdb2vcd',autocomplete:'off',spellcheck:false
      });
      const remember=field('记住这台主机的路径和环境',!!savedKey,null,{type:'checkbox'});
      const rememberLabel=SF.lab.el('label','fsdb-remember');
      rememberLabel.append(remember,' 仅在此主机和账号下记住设置');
      rememberLabel.hidden=!savedKey;
      const result=note('');result.classList.add('fsdb-probe-status');
      result.setAttribute('role','status');
      const check=SF.lab.btn('检测工具','search',()=>detect(true).catch(()=>{}));
      check.append(SF.lab.el('span','','检测工具'));
      const reset=SF.lab.btn('恢复自动查找',null,()=>{
        program.value='';env.value='login';if(savedKey)SF.lab.save(savedKey,null);
        reset.disabled=true;detect(true).catch(()=>{});
      });
      const tools=row(label(env),label(program),check);
      tools.classList.add('fsdb-tool-row');
      dlg.body.append(tools,result,row(rememberLabel,reset),
        note('查找 PATH、Verdi 安装目录及 verdi 所在目录。检测只检查路径和权限。'));
      const originNames={PATH:'PATH',sibling:'verdi 同目录',Verdi:'Verdi 安装目录',manual:'指定路径'};
      let serial=0,pending=null,verified=null;
      const settings=()=>({program:program.value.trim()||null,interactive:env.value==='interactive'});
      function validate(input){
        if(input.program&&(!input.program.startsWith('/')||!input.program.endsWith('/fsdb2vcd')||/[\x00-\x1f\x7f]/.test(input.program)))
          throw Error('请填写以 / 开头的远端 fsdb2vcd 绝对路径，不要包含命令行参数。');
      }
      function connected(){
        const c=lookup();
        if(!c?.connected||c.sessionId!==sessionId||savedKey!==key(c))throw Error('该远程会话已断开或主机身份已变化，请重新选择文件。');
      }
      function status(text,color){
        result.textContent=text;result.dataset.state=color;result.dataset.error=String(color==='error');
      }
      function invalidate(){
        ++serial;pending=verified=null;check.disabled=false;
        reset.disabled=!program.value&&env.value==='login'&&!stored;
        const alert=dlg.dialog.querySelector('[role=alert]');if(alert)alert.hidden=true;
        status('点击「检测工具」核对远端路径。','pending');
      }
      async function detect(force=false){
        try{connected()}catch(e){status(SF.lab.reason(e),'error');throw e}
        const input=settings(),signature=JSON.stringify(input);
        if(!force&&verified?.signature===signature)return verified;
        if(pending?.signature===signature)return pending.promise;
        const request=++serial;verified=null;
        status('正在当前 SSH 主机查找 fsdb2vcd…','pending');
        check.disabled=true;
        const promise=Promise.resolve().then(async()=>{
          validate(input);
          const response=await SF.api.invoke('trace_fsdb_probe',{sessionId,...input});
          if(request!==serial||!dlg.dialog.open)throw Error('检测已取消');
          connected();
          if(!response?.program||!Object.hasOwn(originNames,response.origin))throw Error('没有收到有效的工具路径');
          status('已找到 · '+originNames[response.origin]+'  '+response.program,'ready');
          return verified={...response,signature,input};
        }).catch(e=>{
          if(request===serial&&dlg.dialog.open)status(SF.lab.reason(e),'error');
          throw e;
        }).finally(()=>{if(request===serial){check.disabled=false;pending=null}});
        pending={promise,signature};
        return promise;
      }
      program.addEventListener('input',invalidate);
      env.addEventListener('change',()=>{invalidate();detect(true).catch(()=>{})});
      dlg.dialog.addEventListener('close',()=>{++serial},{once:true});
      reset.disabled=!program.value&&env.value==='login'&&!stored;
      return {
        detect,
        capture(){
          connected();
          const input=settings(),persist=remember.checked;
          validate(input);
          if(result.dataset.state==='error')throw Error('请先修正工具设置，或重新检测远端工具。');
          // Detection is advisory. The backend performs the same resolution
          // and permission checks on the authenticated host for every run.
          const match=verified?.signature===JSON.stringify(input)?verified:null;
          return {input,connected,program:match?.program||input.program,
            keep(){if(savedKey)SF.lab.save(savedKey,persist?input:null)}};
        }
      };
    }
    // Conversion is an explicit operation. Never upload local files or pass
    // remote paths to a local tool without a user-selected reader.
    function convert(source,remote=null,ticket=null,tick=null,previous=null){
      const sessionId=remote?.sessionId||null;
      const scope=field('信号或层级 · 可留空',previous?.scope||'',null,{placeholder:'/tb/dut/data'});
      const begin=field('起始时间',previous?.begin||'',null,{placeholder:'例如 100ns'});
      const end=field('结束时间',previous?.end||'',null,{placeholder:'例如 250ns'});
      const program=field('授权的 fsdb2vcd 程序',previous?.program||'',null,{placeholder:'本机可执行文件的完整路径'});
      const origin=project(),name=SF.basename(source);
      let tool;
      const dlg=modal('读取 FSDB · '+name,{wide:true,apply:'提取并打开',text:
        (remote?'远端 '+remote.label+' · 在原主机调用 fsdb2vcd。只传回提取的 VCD。':'本地 · 请选择已安装并信任的厂商工具。')+
        '不填时间和层级时转换全部数据。提取在后台运行，可从右下角取消。',submit:()=>{
          if(project()!==origin)throw Error('工程已切换，请重新选择文件');
          if(!SF.traceNative.settings().disk)throw Error('仅内存模式请使用外部读取器');
          if(!remote&&!program.value.trim())throw Error('请选择本机 fsdb2vcd 程序');
          const choice=tool?.capture();
          const fsdb={sessionId,program:choice?choice.program:program.value.trim(),begin:begin.value.trim(),
            end:end.value.trim(),scope:scope.value.trim()};
          if(choice)fsdb.interactive=choice.input.interactive;
          for(const time of [fsdb.begin,fsdb.end]){
            if(time&&!/^\d+(?:[munpf]?s)?$/.test(time))throw Error('请输入整数刻度或时间，例如 120ns');
          }
          if(fsdb.scope&&(!fsdb.scope.startsWith('/')||/[\x00-\x1f\x7f]/.test(fsdb.scope)))
            throw Error('信号层级应以 / 开头');
          const retry=()=>{
            if(project()!==origin)throw Error('工程已切换，请重新选择文件');
            choice?.connected();
            return convert(source,remote,null,tick,{...fsdb,...choice?.input});
          };
          // lab.modal disables Escape, cancel and close for the lifetime of
          // a returned promise. Only validation belongs to the modal. Opening,
          // indexing and optional time navigation belong to the reader job.
          const run=async()=>{
            const record=await SF.traceNative.open(ticket?null:source,{ticket,fsdb,name,
              retry:ticket?undefined:retry,checkImport:choice?.connected});
            if(record&&choice&&project()===origin)choice.keep();
            if(tick==null||!record)return;
            await SF.traceNative.waitComplete(record);
            if(SF.traceNative.active()!==record||record.closed||project()!==origin)return;
            const t=BigInt(tick),a=BigInt(record.first),b=BigInt(record.progress.last);
            if(t>=a&&t<=b)SF.traceNative.absoluteWindow(String(t-50n<a?a:t-50n),String(t+50n>b?b:t+50n));
          };
          run().catch(e=>{if(e?.name!=='AbortError'&&project()===origin)SF.toast(SF.lab.reason(e))});
        }});
      if(!remote){
        const browse=SF.lab.btn('选择程序…','files',SF.lab.handle(async()=>{
          const file=await SF.api.invoke('plugin:dialog|open',{options:{directory:false,multiple:false,title:'选择已授权的 fsdb2vcd'}});
          if(typeof file==='string')program.value=file;
        }));
        dlg.body.append(row(label(program),browse));
      }else tool=remoteTool(dlg,sessionId,previous);
      dlg.body.append(note(source),row(label(begin),label(end)),label(scope),
        note('只读提取。需要相应授权。远端临时分区保留至少 2 GiB，本机受波形缓存设置约束。'));
      if(!remote&&!ticket)dlg.body.append(SF.lab.btn('改用 digwriter.trace/1 外部读取器…',null,()=>{dlg.close();choose(source)}));
      dlg.show(remote?begin:program);
      if(tool)tool.detect().catch(()=>{});
    }
    function choose(source=''){
      const mode=field('连接方式','launch',[['launch','启动本地程序'],['attach','连接本机端口']]);
      const program=field('已信任的读取器程序','',null,{placeholder:'本地可执行文件的完整路径'});
      const args=field('参数 · JSON 字符串数组','[]');
      const port=field('本机端口','',null,{type:'number',min:1,max:65535});
      const path=field('记录路径',source,null,{placeholder:'工程记录的完整路径'});
      const dlg=modal('外部波形读取器',{wide:true,text:'需要支持 digwriter.trace/1 的已授权适配器。外部程序具有当前用户权限。确认后只传递所填的记录路径和读取请求，启动参数不会保存。',
        apply:'连接并只读打开',submit:()=>{
          const start=config=>open(path.value.trim(),config).catch(e=>{
            if(e?.name!=='AbortError')SF.toast(SF.lab.reason(e));
          });
          if(mode.value==='attach'){
            if(!port.value||!port.checkValidity())throw Error('请填写有效的端口号');
            start({localPort:+port.value});
          }else{
            let params;try{params=JSON.parse(args.value||'[]');}catch{}
            if(!Array.isArray(params))throw Error('请检查启动参数');
            if(!program.value.trim())throw Error('请选择已信任的读取器程序');
            start({program:program.value.trim(),arguments:params});
          }
        }});
      const local=row(label(program),label(args)),remote=row(label(port));
      mode.onchange=()=>{local.hidden=mode.value!=='launch';remote.hidden=!local.hidden;};
      dlg.body.append(label(mode),local,remote,label(path),note('商业 FSDB 解码由你提供的授权读取器完成。浏览、读值和分段原始事件可用，修改、原生采样和在线控制不由这个接口提供。'));
      mode.onchange();dlg.show(source?program:path);
    }
    SF.traceAdapter={open,choose,convert,readonly:()=>!!SF.traceNative?.active()?.link?.adapter?.readonly};
    wb.provide('hdl',()=>[{id:'trace.adapter',label:'外部读取器 · FSDB 等…',glyph:'link',action:()=>choose(),disabled:!project(),reason:'请先打开本地工作区'}]);
  }
  return {header,catalog,pack,mount};
});
