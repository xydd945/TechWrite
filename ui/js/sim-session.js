/* The workbench owns transport lifetimes, not the individual dock surface.
   Offline samples, controlled simulations and editable stimuli are distinct. */
(function(SF){
  'use strict';
  const w=SF.scope,wb=SF.workbench,sd=SF.simData,services=new Map(),clients=new Set();
  const {el,field,signalField,label,modal,row,note,btn,handle,reason,project}=SF.lab;
  const id='lab-simulation',show=()=>wb.open(id,{referencePanel:'hdl',direction:'right'});
  const local={until:null,breaks:new Map(),matched:new Set(),reason:''};
  let selection='',ui,inc=0,frame=0,errorText='',nextModel='';
  const active=()=>services.get(w.info().stream);
  const embedded=()=>!w.info().stream&&!w.info().offline&&w.info().circuit;
  const report=e=>{if(e?.name!=='AbortError'){errorText=reason(e);wb.status(errorText);refresh();}};
  const safe=fn=>handle(fn,report);
  const abort=()=>new DOMException('仿真会话已结束','AbortError');
  const drive=(name,value,bits)=>SF.hdlWave.parseDrive(value,bits).reverse().join('');
  const capability=key=>{
    const s=active();
    if(s)return !!(s.client&&!s.closed&&!s.status.finished&&s.ctx.can[key]);
    return !!embedded()&&['step','pause','resume','until','breakpoint','force','write'].includes(key);
  };
  const changed=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;refresh();wb.refresh();});};
  function queue(s,fn){
    const client=s.client;
    const result=s.pipe.then(()=>{
      if(!client||s.client!==client||s.closed)throw abort();
      return fn(client);
    });
    s.pipe=result.catch(()=>{});return result;
  }
  function failed(s,client,error){
    if(client)clients.delete(client);
    if(!s||s.closed||s.client!==client)return;
    clearTimeout(s.timer);s.client=null;
    s.status={...s.status,running:false,error:reason(error||'适配器连接已结束')};
    s.tape.commit({...s.status,more:true});
    if(active()===s)w.source.stream(s.tape.record,false,false);
    changed();
  }
  function schedule(s,ms){
    clearTimeout(s.timer);
    if(s.closed||!s.client)return;
    s.timer=setTimeout(()=>{
      const client=s.client;
      queue(s,()=>pull(s,client)).catch(e=>{if(s.client===client){failed(s,client,e);client.close().catch(()=>{});}});
    },ms);
  }
  function watchable(s,ids){
    const pins=Array.from(new Set(ids));
    if(pins.some(i=>!s.ctx.signals.has(i)||s.ctx.signals.get(i).array))throw Error('未知信号，存储器请先选择单元');
    if(!pins.length)throw Error('请至少选择一个信号');
    return pins;
  }
  function present(s){
    if(s&&s.owner!==project())throw Error('请先切回仿真所在工程');
    if(!s?.tape.record.signals.length)throw Error('未收到第一帧');
    selection=s.ctx.id;
    wb.open('hdl');SF.hdl.show('wave');
    if(active()!==s){
      const before=active();
      if(before)before.view=w.source.checkpoint();
      if(s.view){
        w.source.restore(s.view);
        s.view=null;
        w.source.stream(s.tape.record,false,true);
      }else w.open(s.tape.record);
    }
    changed();
  }
  async function pull(s,client){
    const tape=s.tape,after=tape.after;
    if(!client||s.client!==client||s.closed)throw abort();
    const data=await client.request('session.poll',{after});
    if(s.client!==client||s.closed)throw abort();
    if(!Array.isArray(data?.frames)||!Array.isArray(data?.watched))throw Error('适配器的采样数据不完整');
    let stamp=performance.now(),count=0;
    for(const frame of data.frames){
      if(tape.append(frame))count++;
      if(count%32===0&&performance.now()-stamp>4){
        await new Promise(resolve=>setTimeout(resolve,0));
        if(s.client!==client||s.closed)throw abort();
        stamp=performance.now();
      }
    }
    tape.commit(data);
    const {frames,...status}=data;
    const limit=SF.traceNative.settings().memoryMib*1048576;
    if(status.running&&tape.bytes>=limit){
      const pause=await client.request('session.pause');
      Object.assign(status,pause,{budget:true});tape.commit(status);
      s.warning='采样达到内存预算，仿真已暂停。可导出记录后另开采样段。';
    }
    const previous=s.status;
    s.status=status;
    if(s.lastTrigger&&status.reason?.kind!=='condition'){s.lastTrigger='';if(active()===s)wb.status('');}
    if(active()===s){
      const follow=s.follow&&!wb.locked('hdl')&&(!!count||previous.time!==status.time);
      w.source.stream(tape.record,follow,!!count);
      if(follow&&tape.last!=null)w.setTime(tape.record.to);
      if(!data.running&&status.reason?.kind==='condition'){
        const pin=s.ctx.signals.get(status.reason.signal);
        if(pin&&s.lastTrigger!==status.time+'/'+pin.id){
          s.lastTrigger=status.time+'/'+pin.id;
          wb.status('条件命中 · '+pin.name+' · '+status.time+' × '+tape.record.unit);
          if(follow){w.source.locate(tape.record.to);w.pick(pin.name);}
        }
      }
    }
    if(status.error)report(Error(status.error));
    if(s.client===client){
      if(status.more||status.running||frames.length)schedule(s,status.more?0:active()===s?22:120);
      else if(s.options.method==='attach')schedule(s,20000);
    }
    if(previous.running!==status.running||previous.finished!==status.finished||count||s.forceRender){s.forceRender=false;changed();}
    return status;
  }
  async function tunnel(route,port){
    const sessions=SF.remote.listSessions().filter(c=>c.connected&&c.mode==='agent');
    const identity=c=>[c.label,c.port,c.fingerprint].join('\n');
    let target=sessions.find(c=>c.sessionId===route.sessionId);
    if(!target&&route.identity){
      const matches=sessions.filter(c=>c.fingerprint&&identity(c)===route.identity);
      if(matches.length===1)target=matches[0];
    }
    if(!target||route.identity&&identity(target)!==route.identity)throw Error('原 SSH 工作区未连接或身份已变化，请核对主机后再附加');
    const sessionId=target.sessionId;
    const rule=await SF.api.remoteForwardAdd(sessionId,0,'127.0.0.1',port);
    let removed;
    const release=()=>removed??=SF.api.remoteForwardRemove(sessionId,rule.ruleId)
      .catch(()=>{if(SF.remote.sessionInfo(sessionId).connected)report('临时转发未能关闭，请在远程面板检查端口');});
    if(!Number.isInteger(rule.localPort)||!rule.localPort||!SF.remote.sessionInfo(sessionId).connected){
      await release();throw Error('未建立仿真转发，请检查 SSH 连接和远端端口');
    }
    return {port:rule.localPort,release,host:target.label,route:{sessionId,identity:identity(target)}};
  }
  async function start(options,old=null){
    const workspace=project();if(!workspace)throw Error('请先打开工作区');
    const attached=options.method==='attach',bridge=options.method==='verilator';
    const own=inc;
    const spec={program:attached?'':options.program,protocol:bridge?'verilator':'trace',arguments:attached||bridge?[]:options.arguments||[],workspace,
      localPort:attached?Number(options.port):undefined};
    if(!attached&&!spec.program)throw Error('请选择可信的仿真程序');
    if(attached&&(!Number.isInteger(spec.localPort)||spec.localPort<1||spec.localPort>65535||!options.key))throw Error('请填入端口和本次会话控制密钥');
    const controller=new AbortController();
    let s,client,route;
    const job=SF.jobs.start({owner:'sim.open.'+crypto.randomUUID(),panel:id,title:'仿真连接',
      stage:attached?'附加':'启动',cancel:()=>controller.abort(),locate:show});
    try{
      if(attached&&options.remote){
        route=await tunnel(options.remote,spec.localPort);
        options={...options,remote:route.route,label:options.label||'远端仿真 · '+route.host};
        spec.localPort=route.port;
        if(controller.signal.aborted||own!==inc||workspace!==project())throw abort();
      }
      client=await SF.stdio.open(spec,{closed:e=>{route?.release();failed(s,client,e);},warning:report});
      if(route){
        const close=client.close;
        client.close=async()=>{try{await close();}finally{await route.release();}};
      }
      clients.add(client);
      if(controller.signal.aborted)throw abort();
      const hello=await client.request('session.hello',{protocol:'digwriter.sim/1',...(attached?{key:options.key}:{})},{signal:controller.signal,timeout:12000});
      const ctx=sd.hello(hello);
      if(own!==inc||workspace!==project()||controller.signal.aborted)throw abort();
      if(old&&ctx.id!==old.ctx.id)throw Error('对端已切换为新的仿真任务，旧记录保持不变');
      if(!old&&services.has(ctx.id))throw Error('该会话已存在，请用重新连接');
      const previous=old?.tape;
      if(previous){
        if(hello.acknowledged>previous.after||hello.serial<previous.after)throw Error('双方记录进度不一致，请检查目标任务');
        for(const [key,col] of previous.columns){
          const actual=ctx.signals.get(key);
          if(!actual||actual.bits!==col.signal.bits||actual.name!==col.signal.name)throw Error('仿真信号目录已改变，请单独打开该任务');
        }
      }
      const tape=previous||new sd.Tape(ctx,hello.acknowledged||0);
      tape.context=ctx;
      tape.record.name=options.label||old?.tape.record.name||(bridge?'Verilator':attached?'已附加仿真':'外部仿真');
      s=old||{pipe:Promise.resolve(),follow:true,closed:false};
      Object.assign(s,{owner:workspace,ctx,client,tape,status:hello,options:{...options},clock:hello.clock,
        half:hello.halfPeriod||1,breaks:hello.breakpoints||[],warning:'',forceRender:true});
      services.set(ctx.id,s);
      let ids=hello.watched;
      if(!ids?.length)ids=Array.from(ctx.signals.values()).filter(v=>!v.array).slice(0,12).map(v=>v.id);
      if(!previous||!tape.record.signals.length)await client.request('session.watch',{ids:watchable(s,ids)});
      await queue(s,()=>pull(s,client));
      if(own!==inc||controller.signal.aborted||s.client!==client)throw abort();
      if(!tape.record.signals.length)throw Error('仿真接口未提供采样信号');
      errorText='';present(s);show();job.done();return s;
    }catch(e){
      if(s&&!old&&services.get(s.ctx.id)===s){services.delete(s.ctx.id);s.closed=true;}
      if(old&&old.client===client)old.client=null;
      if(client){clients.delete(client);await client.close().catch(()=>{});}
      else if(route)await route.release();
      if(controller.signal.aborted||own!==inc||e.name==='AbortError'){job.invalidate('连接已取消');throw abort();}
      job.fail(e);throw e;
    }
  }
  function send(s,method,args={}){
    return queue(s,async client=>{
      clearTimeout(s.timer);s.forceRender=true;
      let response;
      try{response=await client.request('session.'+method,args);}
      catch(e){schedule(s,0);throw e;}
      if(method==='watch')s.tape.subscription(response.serial,response.time,args.ids);
      if(method==='breakpoints')s.breaks=args.items;
      if(method==='clock'){s.clock=args.pin;s.half=args.halfPeriod;}
      if(method==='memory'){
        const pin=sd.descriptor(response),exist=s.ctx.signals.get(pin.id);
        if(exist&&(exist.bits!==pin.bits||exist.name!==pin.name))throw Error('存储器信号编号冲突');
        s.ctx.signals.set(pin.id,pin);s.ctx.names.set(pin.name,pin);
      }
      await pull(s,client);return response;
    });
  }
  async function disconnect(s,terminate=false){
    if(!s)return;
    const client=s.client;
    s.client=null;clearTimeout(s.timer);
    s.status={...s.status,running:false};
    s.tape.record.running=false;
    if(client){
      clients.delete(client);
      await client.request(terminate?'session.close':'session.detach',{},{timeout:2000}).catch(()=>{});
      await client.close().catch(()=>{});
    }
    if(s.options.method!=='attach'||terminate){
      services.delete(s.ctx.id);s.closed=true;s.options={};
      if(w.info().stream===s.ctx.id)w.source.live();
    }
    changed();
  }
  function reconnect(s){if(s.client||s.closed||s.options.method!=='attach')throw Error('请先选择已断开的附加任务');return start(s.options,s);}
  function watch(s,ids){return send(s,'watch',{ids:watchable(s,ids)});}
  function presentLocal(){
    if(active())active().view=w.source.checkpoint();
    selection='';wb.open('hdl');SF.hdl.show('wave');w.source.live();changed();
  }
  const ctl=(op,name,value)=>{
    const s=active();
    if(!capability(op==='release'?'force':op))throw Error('当前数据源不支持该控制操作');
    if(s){
      const pin=s.ctx.names.get(name);
      if(!pin||pin.array||!(op==='write'?pin.write:pin.force))throw Error('信号未开放此控制能力');
      const bits=op==='release'?null:drive(name,value,pin.bits);
      return send(s,op,{pin:pin.id,bits});
    }
    w.source.control(op,name,value);changed();
  };
  function act(cmd,time){
    const s=active();
    if(!capability(cmd==='resume'&&time!=null?'until':cmd))throw Error('当前会话不支持此操作');
    if(cmd==='resume'&&time!=null){
      const target=sd.tick(time);
      if(target<=BigInt(s?.status.time??w.info().to))throw Error('目标应晚于当前时刻');
      if(s)return send(s,'resume',{until:String(target)});
      local.until=target;
    }
    if(s){
      if(cmd==='resume'&&s.tape.bytes>=SF.traceNative.settings().memoryMib*1048576)throw Error('请先另开采样段或调整内存预算');
      return send(s,cmd);
    }
    if(cmd!=='resume'||time==null)local.until=null;
    if(cmd==='resume'){local.reason='';return w.source.run();}
    if(cmd==='step'){local.reason='单步';return w.source.step();}
    if(cmd==='pause')return w.source.stop();
  }
  function breakOn(name,value){
    if(!capability('breakpoint'))throw Error('条件断点需要可控制的仿真');
    const s=active();
    if(s){
      const pin=s.ctx.names.get(name);
      if(!pin||pin.array)throw Error('未找到此实例信号');
      const items=s.breaks.filter(b=>b.pin!==pin.id);
      if(value!=null)items.push({pin:pin.id,bits:drive(name,value,pin.bits)});
      return send(s,'breakpoints',{items});
    }
    const pin=w.info().signals.find(p=>p.name===name);
    if(!pin)throw Error('未找到采样信号');
    if(value==null)local.breaks.delete(name);else local.breaks.set(name,drive(name,value,pin.bits));
    local.matched.delete(name);changed();
  }
  function held(t){
    if(!embedded())return;
    let hit=local.until!=null&&BigInt(t)>=local.until?'运行到 '+t:'';
    for(const [name,bits] of local.breaks){
      if(w.source.latest(name)===bits){
        if(!local.matched.has(name)){hit='条件命中 · '+name;local.matched.add(name);}
      }else local.matched.delete(name);
    }
    if(hit){
      local.reason=hit;local.until=null;w.source.stop();
      if(!wb.locked('hdl'))w.setTime(t);
      wb.status(hit+' · '+t+' 刻度');
    }
    changed();
  }
  async function addWord(group,index,value){
    const s=active(),memory=s?.ctx.names.get(group);
    if(!memory?.array)throw Error('未找到仿真器里的存储数组');
    const pin=await send(s,'memory',{pin:memory.id,index:Number(index)});
    if(!s.status.watched.includes(pin.id))await watch(s,[...s.status.watched,pin.id]);
    if(value!=null)await ctl('write',pin.name,value);
    return pin;
  }
  function memoryDialog(group,cell){
    const s=active();if(!s)throw Error('请选择可控制的仿真任务');
    const arrays=Array.from(s.ctx.signals.values()).filter(p=>p.array);
    if(!arrays.length)throw Error('仿真器没有公布可索引数组');
    const pick=field('数组',group?.name||arrays[0].name,arrays.map(p=>[p.name,p.name+' ['+p.low+' … '+p.high+']']));
    const index=field('元素下标',cell?.indices?.[0]??arrays[0].low,null,{type:'number',step:1});
    const value=field('在线写入值','',null,{placeholder:'留空只订阅，或输入 0x2A'});
    const dlg=modal('仿真器内存',{text:'填写写入值会改变运行中的模型。请先暂停。仅订阅时不会修改模型。',apply:'确认',async submit(){
      if(s!==active())throw Error('会话已切换');
      const target=s.ctx.names.get(pick.value),i=Number(index.value);
      if(!index.value||!Number.isSafeInteger(i)||i<target.low||i>target.high)throw Error('无效下标');
      if(value.value.trim()&&(!target.write||!capability('memoryWrite')||s.status.running))throw Error('当前数组不可写或尚未暂停');
      const pin=await addWord(pick.value,i,value.value.trim()||null);
      w.source.showLanes([pin.name]);w.pick(pin.name);
      if(SF.memory){const a=SF.memory.arrays().find(g=>g.name===pick.value);if(a)await SF.memory.direct(a);}
    }});
    pick.onchange=()=>{index.value=s.ctx.names.get(pick.value).low;};
    dlg.body.append(label(pick),row(label(index),label(value)));dlg.show(index);
  }
  function stateBreak(machine){
    const pin=machine.pin,states=machine.definition.states;
    const state=field('进入状态时暂停',states[0].code,states.map(v=>[v.code,v.name+' · '+v.code]));
    const dlg=modal('状态条件断点',{text:pin,submit:()=>breakOn(pin,state.value)});
    dlg.body.append(label(state));dlg.show(state);
  }
  async function demo(){
    const root=project();if(!root)throw Error('请先打开本地工作区');
    const path=await SF.api.invoke('hdl_simulation_example',{workspace:root});
    nextModel=path.replace(/[\\/]+$/,'')+'/obj_dw/Vdw'+(/^[A-Za-z]:/.test(path)?'.exe':'');
    await SF.hdlWorkflow.selectBuild(path,'dw-model');
    wb.status('示例已创建 · 请核对 Makefile，构建 dw-model 后启动 '+nextModel.split('/').at(-1));
    return path;
  }
  function exampleDialog(){
    const dlg=modal('创建 Verilator 调试示例',{text:'在当前工作区新建 DigWriter-Sim 子目录，包含 RTL、Makefile 与调试桥。已有同名目录会保留。创建后可在工程页审查再构建。',apply:'新建示例',submit:demo});
    dlg.show();
  }
  function connect(method='verilator'){
    const type=field('会话方式',method,[['verilator','启动 Verilator 模型'],['attach','附加本机或远端端口'],['adapter','启动自定义适配器']]);
    const exe=field('程序完整路径',method==='verilator'?nextModel:'');
    const browse=btn('浏览…',null,handle(async()=>{
      const path=await SF.api.invoke('plugin:dialog|open',{options:{multiple:false,directory:false,title:'选择受信任的调试程序'}});
      if(typeof path==='string')exe.value=path;
    }));
    const port=field('回环端口','',null,{type:'number',min:1,max:65535});
    const key=field('会话控制密钥','',null,{type:'password',autocomplete:'off',spellcheck:false});
    const args=field('参数字符串数组','[]',null,{rows:2,spellcheck:false});
    const title=field('会话名','');
    const remotes=SF.remote.listSessions().filter(c=>c.connected&&c.mode==='agent');
    const remote=field('仿真所在位置','',[['','本机回环'],...remotes.map(c=>[c.sessionId,c.label])]);
    const launch=row(label(exe),browse),custom=label(args),attach=el('div','device-form');
    attach.append(label(remote,'远端会话通过当前 SSH 工作区建立临时转发。调试程序须主动监听回环端口。'),row(label(port),label(key)));
    const hint=note('');
    const dlg=modal('打开仿真会话',{text:'仅启动可信程序。它将以当前账户访问工程。控制密钥仅用于本次连接和重连。',apply:'连接',async submit(){
      const values=type.value==='adapter'?JSON.parse(args.value):[];
      if(!Array.isArray(values)||values.some(v=>typeof v!=='string'))throw Error('需要 JSON 字符串数组');
      await start({method:type.value,label:title.value.trim(),program:exe.value.trim(),port:port.value,key:type.value==='attach'?key.value:'',arguments:values,
        remote:type.value==='attach'&&remote.value?{sessionId:remote.value}:null});
      key.value='';
    }});
    type.onchange=()=>{
      launch.hidden=type.value==='attach';attach.hidden=!launch.hidden;custom.hidden=type.value!=='adapter';
      hint.textContent=type.value==='attach'?'使用 session.py --listen 输出的回环端口和控制密钥。':type.value==='verilator'?
        '选择由调试模板生成的 obj_dw/Vdw 可执行文件。无需提供额外参数。':'程序需实现 digwriter.sim/1 协议，通过标准输入输出提供服务。';
    };
    dlg.body.append(row(label(type),label(title)),launch,custom,attach,hint);
    type.onchange();dlg.show(type);
  }
  function inputDialog(op,preferred){
    const s=active(),list=s?Array.from(s.ctx.signals.values()):w.info().signals;
    const eligible=list.filter(p=>!p.array&&(op==='breakpoint'||(s?op==='write'?p.write:p.force:p.dir==='in')));
    if(!eligible.length)throw Error('当前仿真器没有可用的信号');
    const first=eligible.find(v=>v.name===preferred)||eligible[0];
    const pin=signalField('信号',first.name,eligible);
    const value=field(op==='breakpoint'?'匹配值':'目标值','',null,{placeholder:'整数、0b1010 或 0x0A'});
    const labelText=op==='breakpoint'?'条件断点':op==='force'?'强制赋值':'修改输入激励';
    const dlg=modal(labelText,{text:op==='breakpoint'?'进入指定值时暂停。再次配置同名信号将替换原条件。':
      '这会改变未来仿真结果。已采集的历史记录不会改写。',apply:'应用',submit(){
        if(s!==active()||!eligible.some(p=>p.name===pin.input.value))throw Error('请选择适用信号');
        return op==='breakpoint'?breakOn(pin.input.value,value.value):ctl(op,pin.input.value,value.value);
      }});
    dlg.body.append(pin.control,label(value));dlg.show(value);
  }
  function untilDialog(){
    const s=active(),t=BigInt(s?.status.time??w.info().to);
    const input=field('目标原始刻度',String(t+10n));
    const dlg=modal('运行到时刻',{text:'当前 '+t+' · '+w.info().unit,apply:'运行',submit:()=>act('resume',input.value)});
    dlg.body.append(label(input));dlg.show(input);input.select();
  }

  function clockDialog(){
    const s=active();if(!s)throw Error('请先打开外部仿真');
    const pins=[...s.ctx.signals.values()].filter(p=>p.write&&p.bits===1&&!p.array);
    const pin=field('外部时钟',s.clock==null?'':String(s.clock),[['','由测试平台提供'],...pins.map(p=>[String(p.id),p.name])]);
    const half=field('半周期 · 原始刻度',String(s.half),null,{type:'number',min:1});
    const dlg=modal('时钟驱动',{text:'若已有延时测试平台，请关闭外部时钟，避免重复驱动。',submit:()=>{
      if(!half.value||!Number.isSafeInteger(+half.value)||+half.value<=0)throw Error('需要正整数半周期');
      return send(s,'clock',{pin:pin.value===''?null:Number(pin.value),halfPeriod:+half.value});
    }});
    dlg.body.append(row(label(pin),label(half)));dlg.show(pin);
  }
  function watches(){
    const s=active();if(!s)throw Error('请先打开外部仿真');
    const pins=[...s.ctx.signals.values()].filter(p=>!p.array);
    const set=new Set(s.status.watched),q=field('筛选信号','',null,{type:'search',placeholder:'信号或实例名…'});
    let shown=pins;
    const box=el('div','scope-picker');
    const list=virtual(box,i=>{
      const item=shown[i],check=field(item.name,set.has(item.id),null,{type:'checkbox'});
      check.onchange=()=>{if(check.checked)set.add(item.id);else set.delete(item.id);};
      const line=el('label','scope-row');
      line.append(check,el('code','',item.name),el('small','',item.bits+' b'));return line;
    },32);
    const dlg=modal('选择实时信号',{wide:true,text:'新信号从订阅时刻开始记录。停止订阅后，已有历史仍会保留。',submit:async()=>{
      await watch(s,[...set]);w.source.showLanes([...set].map(i=>s.ctx.signals.get(i).name));
    }});
    q.oninput=()=>{shown=pins.filter(s=>s.name.toLowerCase().includes(q.value.toLowerCase()));list.set(shown.length,true);};
    dlg.body.append(row(q,btn('全选匹配',null,()=>{shown.forEach(p=>set.add(p.id));list.refresh();}),
      btn('清空',null,()=>{set.clear();list.refresh();})),box);
    dlg.dialog.addEventListener('close',()=>list.dispose(),{once:true});dlg.show(q);q.oninput();
  }
  function endDialog(s){
    const attached=s.options.method==='attach';
    const dlg=modal(attached?'结束外部仿真进程':'结束本次仿真',{text:'该操作将关闭仿真器并释放当前采样。'+
      (attached?'如果还要重连，请取消后点击“断开”。':'请先导出需要保留的数据。'),apply:'结束仿真',submit:()=>disconnect(s,true)});
    dlg.show();
  }
  async function fresh(s){
    if(s.status.running)throw Error('请先暂停仿真');
    const held=s.tape;
    await queue(s,async client=>{
      let response;
      do {
        response=await client.request('session.poll',{after:held.after});
        for(const frame of response.frames)held.append(frame);
      }while(response.more);
      await client.request('session.watch',{ids:s.status.watched});
      const next=new sd.Tape(s.ctx,held.after);next.record.name=held.record.name;
      try{
        s.tape=next;await pull(s,client);
        if(!next.record.signals.length)throw Error('采样为空');
        s.warning='';s.view=null;w.open(next.record);
      }catch(e){s.tape=held;throw e;}
    });
  }
  function freshDialog(s){
    const dlg=modal('另开采样段',{text:'模型状态、时钟和断点保持不变。现有记录将释放，请先导出。',apply:'开始新记录',submit:()=>fresh(s)});
    dlg.show();
  }
  function flags(s){
    if(!s)return embedded()?w.info().running?'运行中':'内置仿真':'离线记录';
    if(!s.client)return '已断开';
    const data=s.status;
    if(data.error)return '故障';
    if(data.finished)return '已结束';
    if(data.blocked)return '等待接收';
    if(data.running)return '运行中';
    return data.reason?.kind==='condition'?'条件命中':'已暂停';
  }
  function currentPins(s){
    if(!s&&!embedded())return [];
    return s?s.status.watched.map(k=>s.ctx.signals.get(k)).filter(p=>p&&!p.array&&s.tape.columns.has(p.id)):w.info().signals;
  }
  function pinsPage(){
    const s=active(),pins=currentPins(s),needle=ui.search.value.trim().toLowerCase();
    ui.shown=needle?pins.filter(p=>p.name.toLowerCase().includes(needle)):pins;
    ui.list.set(ui.shown.length);
  }
  function refresh(){
    if(!ui)return;
    const s=active(),data=w.info(),attached=s?.options.method==='attach',live=!!s||embedded();
    const update=(button,dis,why)=>{button.disabled=!!dis;button.title=dis?why:button.getAttribute('aria-label');};
    const names=[['',data.offline?'离线 · '+data.name:'内置仿真'],...[...services.values()].filter(v=>v.owner===project()).map(v=>[v.ctx.id,v.tape.record.name+' · '+flags(v)])];
    if(ui.listKey!==JSON.stringify(names)||ui.choose.value!==(s?.ctx.id||'')){
      ui.listKey=JSON.stringify(names);
      SF.lab.options(ui.choose,names,s?.ctx.id||'');
    }
    ui.time.textContent=live?(s?.status.time??data.to)+' × '+data.unit:'—';
    ui.phase.textContent=flags(s);ui.phase.dataset.status=s&&!s.client?'lost':data.running?'running':'paused';
    ui.count.textContent=s?s.status.watched.length+' 路 · '+s.tape.after.toLocaleString()+' 帧 · '+(s.tape.bytes/1048576).toFixed(2)+' MiB':
      embedded()?data.count+' 个采样点':'打开记录、启动模型或附加已有会话';
    const why='需要可控制的仿真会话';
    ui.run.textContent=data.running?'暂停':'继续';
    update(ui.run,!capability(data.running?'pause':'resume'),why);
    update(ui.step,!capability('step')||data.running,'须先暂停仿真');
    update(ui.until,!capability('until')||data.running,'须先暂停仿真');
    ui.live.hidden=ui.stop.hidden=!s;ui.detach.hidden=!attached;ui.switcher.hidden=!s;
    if(s){
      ui.live.setAttribute('aria-pressed',String(s.follow));
      ui.detach.textContent=s.client?'断开':'重连';
      ui.stop.textContent=s.client?'结束':'移除';
    }
    ui.tools.hidden=!live;ui.watch.hidden=!s;ui.clock.hidden=!s;ui.search.hidden=!live;
    update(ui.clock,data.running||!s?.client,'先连接并暂停外部模型');
    update(ui.watch,!capability('watch'),why);
    update(ui.drive,!capability('write')||data.running,'请先暂停可写会话');
    update(ui.memory,!capability('memoryWrite')||data.running,'当前模型未公布可写存储器或未暂停');
    update(ui.breaks,!capability('breakpoint'),why);
    const forced=s?s.status.forced.map(k=>s.ctx.signals.get(k)?.name).filter(Boolean):w.source.forced();
    const breaks=s?s.breaks.map(it=>({name:s.ctx.signals.get(it.pin)?.name,bits:it.bits})):Array.from(local.breaks,([name,bits])=>({name,bits}));
    ui.tags.replaceChildren();
    if(live){
      for(const item of breaks)ui.tags.append(btn(item.name+' = '+item.bits+'  ×',null,safe(()=>breakOn(item.name,null)),'sim-break'));
      for(const name of forced)ui.tags.append(btn('解除 '+name,null,safe(()=>ctl('release',name)),'sim-held'));
    }
    const status=errorText||s?.status.error||s?.warning||(!s&&embedded()?local.reason:'');
    ui.problem.hidden=!status;ui.problem.textContent=status||'';
    ui.problem.dataset.error=String(!!(errorText||s?.status.error));
    pinsPage();
  }
  function renderPin(i){
    const pin=ui.shown[i],s=active(),line=el('div','sim-pin');
    const button=btn(pin.name,null,()=>{wb.open('hdl');SF.hdl.show('wave');w.source.showLanes([pin.name]);w.pick(pin.name);});
    const bits=s?s.tape.columns.get(pin.id)?.word:w.source.latest(pin.name);
    const value=el('code','',bits?SF.traceData.format(bits):'—');
    value.title=bits||'暂无记录';line.append(button,value);
    if(s?.status.forced.includes(pin.id))line.append(btn('解除',null,safe(()=>ctl('release',pin.name))));
    else if(s?pin.force:pin.dir==='in')line.append(btn('强制',null,safe(()=>inputDialog('force',pin.name))));
    return line;
  }
  async function exportTape(s){
    if(!s||s.status.running)throw Error('请先暂停采样');
    const controller=new AbortController(),file='DigWriter-simulation.vcd';
    let output,job;
    try{
      if(window.showSaveFilePicker){
        const ref=await window.showSaveFilePicker({suggestedName:file});output=await ref.createWritable();
      }
      job=SF.jobs.start({title:'导出仿真记录',file,owner:'sim.export',panel:id,cancel:()=>controller.abort()});
      const chunks=[];
      for await(const part of sd.vcd(s.tape,controller.signal,(processed,total)=>job.update({stage:'写入 VCD',unit:'事件',processed,total}))){
        if(output)await output.write(part);else chunks.push(new Blob([part]));
      }
      if(controller.signal.aborted)throw abort();
      if(output)await output.close();else SF.lab.download(file,new Blob(chunks));
      job.done();
    }catch(e){
      if(output)await output.abort().catch(()=>{});
      if(e.name==='AbortError')job?.invalidate('导出已取消');else{job?.fail(e);throw e;}
    }
  }
  function mount(node,{signal}){
    const choose=field('当前仿真会话','',[]),selector=row(choose,btn('新建…',null,()=>connect(),'wb-accent'));
    choose.onchange=safe(()=>choose.value?present(services.get(choose.value)):presentLocal());
    const time=el('strong','sim-now'),phase=el('span','sim-phase'),count=el('span','sim-count'),problem=note('');
    const head=el('div','sim-summary');head.append(phase,time,count);
    const run=btn('切换运行状态',null,safe(()=>act(w.info().running?'pause':'resume')),'wb-accent');
    const step=btn('单步',null,safe(()=>act('step'))),until=btn('运行到…',null,safe(untilDialog));
    const live=btn('跟随',null,toggleFollow);
    const watch=btn('信号…',null,safe(watches)),clock=btn('时钟…',null,safe(clockDialog)),driveButton=btn('激励…',null,safe(()=>inputDialog('write')));
    const memory=btn('内存…',null,safe(()=>memoryDialog())),breaks=btn('断点…',null,safe(()=>inputDialog('breakpoint')));
    const tools=row(watch,clock,driveButton,memory,breaks);
    const detach=btn('断开',null,safe(()=>active()?.client?disconnect(active()):reconnect(active()))),
      stop=btn('结束',null,safe(()=>active()?.client?endDialog(active()):disconnect(active(),true)));
    const switcher=row(btn('导出 VCD',null,safe(()=>exportTape(active()))),btn('另开采样段',null,()=>freshDialog(active())),detach,stop);
    const search=field('筛选已采集的信号','',null,{type:'search',placeholder:'查找已订阅信号…'}),tags=row();
    const body=el('div','sim-list'),list=SF.lab.virtual(body,renderPin,32);
    const actions=row(run,step,until,live);
    for(const box of [selector,actions,tools,tags,switcher])box.classList.add('sim-tools');
    search.oninput=pinsPage;
    node.append(selector,head,actions,tools,tags,problem,search,body,switcher);
    const help=row(btn('创建调试示例…',null,safe(exampleDialog)),btn('附加…',null,()=>connect('attach')));
    help.classList.add('sim-tools');node.append(help);
    ui={choose,time,phase,count,problem,run,step,until,live,watch,clock,drive:driveButton,memory,breaks,tools,search,list,tags,detach,stop,switcher,shown:[]};
    signal.addEventListener('abort',()=>{list.dispose();ui=null;},{once:true});refresh();
  }
  const actions=()=>{
    const s=active(),info=w.info(),running=info.running;
    const control=(cmd,label,fn,glyph,core=0,cap=cmd,paused=false)=>({
      id:'sim.'+cmd,label,action:safe(fn),glyph,core,disabled:!capability(cap)||paused&&running,
      reason:paused&&running?'请先暂停仿真':'当前会话不支持此操作'
    });
    return [
      {id:'sim.connect',label:'新建仿真会话…',action:()=>connect(),glyph:'add',core:1},
      {id:'sim.attach',label:'附加到已有仿真…',action:()=>connect('attach'),glyph:'link'},
      {id:'sim.template',label:'创建 Verilator 调试示例…',action:safe(exampleDialog),glyph:'files',disabled:!project(),reason:'请先打开本地工程'},
      control('run',running?'暂停仿真':'继续仿真',()=>act(running?'pause':'resume'),running?'pause':'run',2,running?'pause':'resume'),
      control('step','单步',()=>act('step'),'scopeStep',running?0:3,'step',true),
      control('until','运行到指定时刻…',untilDialog,'hdl',running?0:4,'until',true),
      control('watch','实时采样信号…',watches,'tune',s?5:0),
      control('breakpoint','添加条件断点…',()=>inputDialog('breakpoint'),'pause'),
      control('write','修改输入激励…',()=>inputDialog('write'),'edit',0,'write',true),
      control('force','强制信号…',()=>inputDialog('force'),'tune',0,'force',true),
      control('memoryWrite','在线查看与修改数组…',()=>memoryDialog(),'tune',0,'memoryWrite',true),
      {id:'sim.export',label:'导出仿真 VCD…',action:safe(()=>exportTape(s)),disabled:!s||running,reason:'需要暂停的仿真记录'}
    ];
  };
  function toggleFollow(){
    const s=active();if(!s)return;
    s.follow=!s.follow;
    if(s.follow)w.setTime(s.tape.record.to);
    refresh();wb.refresh();
  }
  function destroy(){
    inc++;errorText='';nextModel='';selection='';
    for(const s of services.values()){
      clearTimeout(s.timer);s.closed=true;s.options={};
    }
    services.clear();
    for(const c of clients)c.close().catch(()=>{});
    clients.clear();changed();
  }
  wb.define({id,title:'仿真会话',group:'tools',glyph:'hdl',mount,actions});
  wb.provide('hdl',()=>[{id:'wave.sessions',label:'仿真会话…',glyph:'hdl',action:show},...actions().filter(a=>a.id!=='sim.run').map(a=>({...a,id:'wave.'+a.id,core:0}))]);
  w.when('bind',()=>{
    local.until=null;local.breaks.clear();local.matched.clear();local.reason='';
    changed();
  });
  w.when('state',changed);w.when('sample',held);
  w.when('menu:control',({sig,item,menu})=>{
    if(!sig||w.info().offline)return;
    const s=active(),pin=s?.ctx.names.get(sig.name);
    const forced=s?s.status.forced.includes(pin?.id):w.source.forced().includes(sig.name);
    if(capability('breakpoint')&&(!s||pin))menu.append(item('在此信号上设置条件断点…',false,safe(()=>inputDialog('breakpoint',sig.name))));
    if(forced)menu.append(item('解除强制',false,safe(()=>ctl('release',sig.name))));
    else if(s?pin?.force:sig.dir==='in')menu.append(item('强制信号…',false,safe(()=>inputDialog('force',sig.name))));
    if(pin?.write)menu.append(item('修改激励…',false,safe(()=>inputDialog('write',sig.name))));
  });
  document.addEventListener('sf:workspace-changed',()=>{
    inc++;selection='';errorText='';nextModel='';
    if(active()?.owner&&active().owner!==project())w.source.live();
    changed();
  });
  window.addEventListener('pagehide',destroy);
  SF.simSession={toggleFollow,start,show,active,reconnect,disconnect,capability,send,watch,act,ctl,breakOn,stateBreak,addWord,
    editMemory:memoryDialog,demo,connect,exportTape,present,presentLocal,exampleDialog,watches,untilDialog,inputDialog,
    sessions:()=>[...services.values()]};
})(window.SF);
