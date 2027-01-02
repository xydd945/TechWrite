/* Device sessions are independent of panel DOM. Original bytes are stored
   once and may be reframed, filtered, replayed or exported without I/O. */
(function(SF){
  'use strict';
  const D=SF.deviceData,cap=SF.captureFile,{reason}=SF.lab;
  const controllers=new Map(),listeners=new Set();
  const now=()=>BigInt(Date.now())*1000000n;
  // Presentation errors must never terminate a healthy transport.
  const emit=(s,event='data')=>{for(const cb of listeners){
    try{cb(s,event);}catch(err){console.error('Device view update failed',err);}
  }};
  const cancelled=()=>new DOMException('操作已取消','AbortError');
  const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(t);reject(cancelled());};
    const t=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
    if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  });
  const decode=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  function encode(bytes){
    let text='';
    for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return btoa(text);
  }
  function request(remote,op,session='',payload={}){
    if(!SF.api.available)throw Error('请使用桌面版设备服务');
    return SF.api.invoke('device_request',{sessionId:remote||null,payload:{op,session,...payload}});
  }
  function route(record,spec){
    const p=spec.parser||'auto';
    const primary=p.startsWith('plugin.')?'raw':p;
    const info=D.parse(record,primary,spec.settings);
    const secondary=spec.payloadParser;
    if(secondary&&!secondary.startsWith('plugin.')){
      const payload=record.bytes.subarray(info.payload,info.payloadEnd);
      const nested=D.parse({...record,bytes:payload,errors:[]},secondary,spec.payloadSettings);
      for(const layer of nested.layers){
        layer.offset+=info.payload;
        for(const r of Object.values(layer.ranges))r[0]+=info.payload;
      }
      info.layers.push(...nested.layers);info.errors.push(...nested.errors);
      info.fields=nested.fields;info.label+=' › '+nested.label;
    }
    return info;
  }
  function readable(row,options){
    return (!options.direction||options.direction===row.direction)&&(!options.errors||row.errors?.length);
  }
  const serialTypes=new Set(['serial','loop']);
  class Session{
    constructor(panel,name,options={},remote=''){
      this.panel=panel;this.id=crypto.randomUUID();
      this.kind=options.kind||'offline';this.options=options;this.remote=remote;
      this.name=name;this.state='offline';this.error='';this.peers=[];this.peer='';
      this.raw=[];this.items=[];this.matches=[];this.active=-1;this.paused=false;this.follow=true;
      this.project=SF.lab.project();this.format='hex';this.rxBytes=0;this.txBytes=0;
      this.rxCount=0;this.txCount=0;this.unknownCount=0;this.lastRx=null;this.backlog=0;
      this.spec={parser:'auto',framing:{mode:'packet'}};
      this.matcher=new D.Frames();this.query={};this.pending=new Set();
      this.metrics=new D.Metrics();this.store=new Map();
      this.history=[];this.report=[];this.count=0;this.runId=0;this.retry=0;
      this.registered=true;controllers.set(this.id,this);emit(this,'new');
    }
    get streaming(){return this.state==='online'&&!!this.token;}
    get writable(){return this.streaming&&this.kind!=='capture'&&(this.kind!=='pcie'||!!this.bridge?.writable);}
    get activeRow(){return this.items[this.active];}
    get title(){return (this.remote?'远端 · ':'')+this.name;}
    get working(){return !!this.job||!!this.replay;}
    setState(next,error=''){this.state=next;this.error=error;emit(this,'state');}
    async connect(manual=true){
      if(!this.registered||this.streaming||this.state==='opening'||this.kind==='offline')return;
      if(this.project!==SF.lab.project())throw Error('工作区已经切换，请新建连接');
      if(manual){clearTimeout(this.timer);this.retry=0;}
      this.message='';this.backlog=0;this.captureStats=null;this.paused=false;this.connectedAt=this.raw.length;
      const token=this.token=crypto.randomUUID(),epoch=++this.runId;
      const obsolete=()=>this.runId!==epoch||this.token!==token;
      this.setState('opening');
      try{
        if(this.bridge)await this.bridge.open(this);
        else{
          const info=await request(this.remote,'open',token,{options:this.options});
          if(obsolete()){await request(this.remote,'close',token).catch(()=>{});return;}
          this.endpoint=info;
        }
        if(obsolete())return;
        this.retry=0;
        if(this.kind==='capture')this.decoder=new cap.Decoder();
        this.setState('online');this.poll(epoch);
      }catch(e){
        if(!obsolete())await this.lost(reason(e),epoch);
        if(manual)throw e;
      }
    }
    async poll(epoch){
      if(!this.streaming||this.runId!==epoch)return;
      try{
        const data=this.bridge?await this.bridge.read(this):await request(this.remote,'read',this.token);
        if(this.runId!==epoch)return;
        let changed=this.backlog!==(data.pending||0);
        this.backlog=data.pending||0;
        if(data.captureStats&&(data.captureStats.observed!==this.captureStats?.observed||
            data.captureStats.filtered!==this.captureStats?.filtered)){
          this.captureStats=data.captureStats;changed=true;
        }
        if(data.peers&&(this.peers.length!==data.peers.length||this.peers.some((p,i)=>p!==data.peers[i]))){
          changed=true;
          this.peers=data.peers;
          if(!this.peers.includes(this.peer))this.peer=this.peers.length===1?this.peers[0]:'';
        }
        let stamp=performance.now(),batch=[];
        for(const row of data.items){
          if(row.kind!=='rx'&&row.kind!=='tx'){
            this.message=row.message||({connected:'客户端已连接',disconnected:'客户端已断开'}[row.kind]||row.kind)+' · '+(row.peer||'');
            changed=true;continue;
          }
          const bytes=row.bytes||decode(row.data);
          if(this.decoder){
            const packets=this.decoder.feed(bytes);
            batch.push(...packets);
          }else{
            const source=this.title;
            batch.push({time:row.time==null?null:BigInt(row.time),source,direction:row.direction??row.kind,bytes,original:bytes.length,link:row.link??147,
              peer:row.peer||this.endpoint?.target||'',transport:this.kind,protocol:row.protocol,channel:row.channel||(this.kind==='pcie'?'dma':''),
              annotation:row.annotation});
          }
          if(batch.length>=48){this.append(batch);batch=[];}
          if(performance.now()-stamp>6){
            if(batch.length){this.append(batch);batch=[];}
            await sleep(0);if(this.runId!==epoch)return;
            stamp=performance.now();
          }
        }
        if(batch.length)this.append(batch);
        if(changed)emit(this);
        if(data.closed){await this.lost(data.error||'对端已断开',epoch);return;}
        if(this.runId===epoch)this.timer=setTimeout(()=>this.poll(epoch),
          data.pending||data.items.length>=48?0:data.items.length?6:this.remote?95:38);
      }catch(e){if(this.runId===epoch)await this.lost(reason(e),epoch);}
    }
    async lost(error,epoch){
      if(epoch!==this.runId)return;
      await this.disconnect(error);
      if(epoch+1!==this.runId||!this.options.reconnect||!this.registered||this.kind!=='serial')return;
      const delay=Math.min(30000,1000*2**Math.min(this.retry++,5));
      this.setState('retry',error);
      this.timer=setTimeout(()=>this.connect(false).catch(e=>this.setState('error',reason(e))),delay);
    }
    async disconnect(error=''){
      const token=this.token;
      this.token=null;const epoch=++this.runId;
      clearTimeout(this.timer);this.job?.abort();this.replay?.abort();
      this.peers=[];if(this.kind==='server')this.peer='';
      this.backlog=0;
      if(this.writer)await this.writer.stop();
      if(this.decoder){
        try{this.append(this.decoder.feed(null,true));}catch(e){error=error||reason(e);}
        this.decoder=null;
      }
      for(const item of this.matcher.flush())this.frame(item);
      this.setState(error?'error':'offline',error);
      if(!token)return;
      try{
        if(this.bridge)await this.bridge.close();
        else await request(this.remote,'close',token);
      }catch(e){if(epoch===this.runId&&!error)this.setState('error',reason(e));}
    }
    async dispose(){
      this.registered=false;this.rebuild?.abort();this.importing?.abort();this.filterId=(this.filterId||0)+1;
      controllers.delete(this.id);await this.disconnect();this.store.clear();emit(this,'remove');
    }
    matchesQuery(item,info){
      const q=this.query;if(!readable(item,q))return false;
      if(!q.term)return true;
      if(this.displayFilter)return this.displayFilter(item,info||this.inspect(item.index));
      if([item.label,item.summary,item.source,item.peer,item.direction,item.protocol,...(item.errors||[])].join(' ').toLowerCase().includes(q.term))return true;
      if(JSON.stringify(this.inspect(item.index).fields).toLowerCase().includes(q.term)||item.channel?.toLowerCase().includes(q.term))return true;
      if(!q.raw)return false;
      return D.display(item.bytes,'hex').toLowerCase().includes(q.term)||D.display(item.bytes,'utf8').toLowerCase().includes(q.term);
    }
    filter(input={}){
      const predicate=this.panel==='lab-network'?SF.networkFrames.compile(input.term):null;
      const id=this.filterId=(this.filterId||0)+1;
      this.displayFilter=predicate;
      this.query={...input,term:input.term?.trim().toLowerCase()||''};this.matches=[];
      this.scanning=true;
      const step=(at)=>{
        if(id!==this.filterId||!this.registered)return;
        const t=performance.now();
        for(;at<this.items.length;at++){
          if(this.matchesQuery(this.items[at]))this.matches.push(at);
          if((at&127)===127&&performance.now()-t>5){
            emit(this,'filter');setTimeout(()=>step(at+1),0);return;
          }
        }
        this.scanning=false;emit(this,'filter');
      };
      step(0);
    }
    inspect(i=this.active){
      const item=this.items[i];if(!item)return null;
      if(!this.store.has(i)){
        if(this.store.size>=160)this.store.delete(this.store.keys().next().value);
        this.store.set(i,route(item,this.spec));
      }
      return this.store.get(i);
    }
    async inspectExternal(i=this.active,signal){
      const item=this.items[i],spec=this.spec;
      if(!item)return [];
      const info=this.inspect(i);
      const id=[spec.parser,spec.payloadParser].find(p=>p?.startsWith('plugin.'));
      if(!id)return [];
      const bytes=id===spec.payloadParser?item.bytes.subarray(info.payload,info.payloadEnd):item.bytes;
      const rows=await SF.protocol.parse(id,{bytes,direction:item.direction,source:item.source});
      if(signal?.aborted||this.items[i]!==item||this.spec!==spec)throw cancelled();
      return rows;
    }
    frame(data){
      const item={...data,index:this.items.length,startIndex:data.index};
      // File metadata cannot run a plugin. Only explicit decoder choices can.
      const info=route(item,this.spec);item.label=info.label;
      item.payload=info.payload;item.payloadEnd=info.payloadEnd;
      const part=info.layers.at(-1);
      const ip=info.layers.find(l=>l.protocol==='ipv4'||l.protocol==='ipv6');
      if(ip?.fields.source&&ip.fields.destination){
        const ports=info.layers.find(l=>l.protocol==='tcp'||l.protocol==='udp')?.fields;
        const endpoint=(host,port)=>port==null?host:(host.includes(':')?'['+host+']':host)+':'+port;
        item.summary=endpoint(ip.fields.source,ports?.sourcePort)+' → '+endpoint(ip.fields.destination,ports?.destinationPort);
      }
      if(part&&part.protocol==='fields'){
        item.summary=Object.entries(part.fields).slice(0,5).map(([k,v])=>k+' '+String(v).slice(0,32)).join('   ');
      }
      if(part?.protocol==='tlp')item.summary=[part.fields.kind,part.fields.address,part.fields.payloadBytes!=null?part.fields.payloadBytes+' B':''].filter(Boolean).join('   ');
      if(part?.protocol==='dllp')item.summary=part.fields.kind+'   '+(part.fields.sequence??'');
      if(this.spec.sequence){
        const before=this.metrics.missing;
        this.metrics.add(item,info);
        if(this.metrics.missing>before)item.gap=this.metrics.missing-before;
      }else this.metrics.add(item,info);
      item.errors=info.errors;this.items.push(item);
      if(!this.scanning&&this.matchesQuery(item,info))this.matches.push(item.index);
      if(!this.rebuild&&item.direction==='rx')for(const fn of this.pending)fn(item);
    }
    append(rows){
      if(!rows.length)return;
      for(const r of rows){
        const bytes=r.bytes,record={...r,index:this.raw.length,link:r.link??147,original:r.original??bytes.length};
        this.raw.push(record);
        if(record.time!=null)this.firstPacketTime??=BigInt(record.time);
        if(r.direction==='tx'){this.txBytes+=bytes.length;this.txCount++;}
        else if(r.direction==='rx'){this.rxBytes+=bytes.length;this.rxCount++;this.lastRx=record;}
        else this.unknownCount++;
        if(this.rebuild)continue;
        for(const item of this.matcher.accept(record))this.frame(item);
      }
      this.writer?.notify();
      emit(this);
    }
    async change(spec){
      if(this.replay||this.job)throw Error('请先停止回放或测试序列');
      const matcher=new D.Frames(spec.framing);
      if(spec.sequence)D.extract({bytes:new Uint8Array(0)},spec.sequence);
      if(spec.parser==='fields')SF.wire.parse('fields',{bytes:new Uint8Array(0)},spec.settings);
      this.rebuild?.abort();const pending=this.rebuild=new AbortController();
      this.spec=spec;this.active=-1;this.matcher=matcher;this.items=[];this.matches=[];
      this.metrics=new D.Metrics(spec.sequence);this.store.clear();this.scanning=false;
      this.filterId=(this.filterId||0)+1;emit(this,'filter');
      try{
        let stamp=performance.now();
        for(let i=0;i<this.raw.length;i++){
          for(const packet of matcher.accept(this.raw[i]))this.frame(packet);
          if(!(i%128)&&performance.now()-stamp>7){
            emit(this);await sleep(0,pending.signal);stamp=performance.now();
          }
        }
        if(!this.streaming)for(const packet of matcher.flush())this.frame(packet);
      }finally{if(this.rebuild===pending){this.rebuild=null;emit(this,'filter');}}
    }
    async transmit(bytes,{fault,peer=this.peer,remember=false,signal}={}){
      if(!this.writable)throw Error('当前会话不可发送');
      const epoch=this.runId;
      if(!(bytes instanceof Uint8Array))throw Error('需要字节数据');
      if(this.kind==='udp'&&bytes.length>65507)throw Error('单个 UDP 数据报超出通用 IPv4 载荷长度');
      if(signal?.aborted)throw cancelled();
      if(remember&&bytes.length<=65536){
        this.history.unshift(bytes.slice());this.history.length=Math.min(64,this.history.length);
      }
      const result=this.bridge?await this.bridge.send(bytes):await request(this.remote,'send',this.token,
        {data:encode(bytes),peer,fault:this.kind==='loop'?fault:undefined});
      if(epoch!==this.runId)throw cancelled();
      this.append([{source:this.title,direction:'tx',bytes,time:result.time?BigInt(result.time):now(),link:result.link??147,original:bytes.length,
        peer:result.peer||this.endpoint?.target||'',transport:this.kind}]);
      return this.raw.at(-1);
    }
    async sendFile(file){
      if(this.job)throw Error('发送任务进行中');
      if(this.kind==='udp'&&file.size>65507)throw Error('UDP 文件应能放入一个数据报');
      const job=this.job=new AbortController(),signal=job.signal;
      const task=SF.jobs?.start({title:'发送二进制文件',owner:'send.'+this.id,file:file.name,panel:this.panel,cancel:()=>job.abort()});
      try{
        for(let i=0;i<file.size;i+=65536){
          const bytes=new Uint8Array(await file.slice(i,i+65536).arrayBuffer());
          await this.transmit(bytes,{signal});task?.update({processed:i+bytes.length,total:file.size,unit:'bytes'});
        }
        task?.done();
      }catch(e){if(signal.aborted)task?.invalidate();else task?.fail(reason(e));throw e;}
      finally{this.job=null;emit(this,'state');}
    }
    async sequence(steps,repeat=1){
      if(this.job||this.rebuild)throw Error('请等待当前任务完成');
      if(!steps.length||!Number.isInteger(repeat)||repeat<0||(!repeat&&steps.every(x=>!x.delay&&!x.expect)))
        throw Error('请提供有效步骤和次数，持续循环需设置间隔');
      const compiled=steps.map((s,index)=>{
        const bytes=D.encode(s.send,s.mode||'hex');
        if(!bytes.length)throw Error('第 '+(index+1)+' 步为空');
        const expected=s.expect&&s.expect!=='*'?D.encode(s.expect,s.expectMode||'hex'):null;
        const timeout=Number(s.timeout??1000),delay=Number(s.delay??0);
        if(!Number.isFinite(timeout)||timeout<=0||timeout>2147483647||!Number.isFinite(delay)||delay<0||delay>2147483647)
          throw Error('步骤超时或间隔无效');
        return {...s,bytes,expected,timeout,delay};
      });
      this.report=[];this.reportRevision=this.spec;const job=this.job=new AbortController(),signal=job.signal;emit(this,'state');
      try{
        for(let k=0;!repeat||k<repeat;k++){
          for(const [idx,test] of compiled.entries()){
            const start=performance.now();
            const result={iteration:k+1,step:idx+1,title:test.label||'步骤 '+(idx+1),status:'sent'};
            let receive;
            const response=new Promise(resolve=>{
              receive=row=>{
                if(test.peer&&row.peer!==test.peer)return;
                const crc=test.crc&&SF.wire.crc16(row.bytes)!==0;
                const match=!test.expected||test.expected.length===row.bytes.length&&row.bytes.every((v,i)=>test.expected[i]===v);
                if(!match&&test.ignoreOthers&&!crc)return;
                resolve({status:crc?'crc':match?'pass':'mismatch',record:row.index+1});
              };
            });
            if(test.expect)this.pending.add(receive);
            let timer,onAbort;
            try{
              const tx=await this.transmit(test.bytes,{signal,peer:test.peer||this.peer,fault:test.fault});
              result.tx=tx.index+1;
              if(test.expect){
                const deadline=new Promise((resolve,reject)=>{
                  onAbort=()=>reject(cancelled());
                  if(signal.aborted)return onAbort();
                  signal.addEventListener('abort',onAbort,{once:true});
                  timer=setTimeout(()=>resolve({status:'timeout'}),test.timeout);
                });
                Object.assign(result,await Promise.race([response,deadline]));
              }
            }catch(e){result.status=signal.aborted?'cancelled':'failed';result.error=reason(e);throw e;}
            finally{
              this.pending.delete(receive);clearTimeout(timer);
              if(onAbort)signal.removeEventListener('abort',onAbort);
              result.ms=Math.round((performance.now()-start)*1000)/1000;
              this.report.push(result);emit(this,'report');
            }
            if(test.delay)await sleep(test.delay,signal);
          }
        }
        return this.report;
      }finally{this.job=null;emit(this,'state');}
    }
    async replayLog(speed=1){
      if(this.streaming||this.replay||this.rebuild)throw Error('请先停止当前会话');
      const controller=this.replay=new AbortController(),history=this.raw;
      const matcher=this.matcher=new D.Frames(this.spec.framing);
      this.store.clear();this.metrics=new D.Metrics(this.spec.sequence);
      this.items=[];this.matches=[];this.active=-1;this.scanning=false;this.filterId=(this.filterId||0)+1;
      this.setState('playing');
      try{
        return await D.replay(history,{speed,signal:controller.signal,tick:row=>{
          for(const packet of matcher.accept(row))this.frame(packet);
          if(!this.paused)emit(this);
        }});
      }finally{
        this.replay=null;
        if(controller.signal.aborted&&this.registered)await this.change(this.spec);
        else for(const packet of matcher.flush())this.frame(packet);
        this.setState('offline');
      }
    }
    async importFile(file){
      if(this.streaming||this.raw.length||this.importing)throw Error('请在独立离线会话中导入');
      const controller=this.importing=new AbortController(),job=SF.jobs?.start({title:'打开抓包记录',panel:this.panel,
        owner:'import.'+this.id,file:file.name,cancel:()=>controller.abort()});
      try{
        this.setState('loading');
        const pcieText=this.panel==='lab-pcie'&&/\.(tlp|dllp|csv|jsonl|ndjson)$/i.test(file.name);
        const parseFile=pcieText?SF.pcieTrace.parseFile:cap.parseFile;
        for await(const batch of parseFile(file,controller.signal,(processed,total)=>job?.update({processed,total,unit:'bytes'}))){
          if(controller.signal.aborted||!this.registered)throw cancelled();
          this.append(batch);await sleep(0,controller.signal);
        }
        for(const packet of this.matcher.flush())this.frame(packet);
        job?.done();this.setState('offline');
      }catch(e){
        this.setState('error',reason(e));
        if(controller.signal.aborted)job?.invalidate();else job?.fail(reason(e));throw e;
      }finally{this.importing=null;}
    }
    async exportFile(format='pcapng'){
      const out=[],records=this.raw.slice();
      let parts=[],n=0,stamp=performance.now();
      for(const bytes of cap.write(records,format)){
        parts.push(bytes);n+=bytes.length;
        if(n>=1048576||parts.length>=2048){
          out.push(cap.join(parts));parts=[];n=0;
          if(performance.now()-stamp>8){await sleep(0);stamp=performance.now();}
        }
      }
      if(n)out.push(cap.join(parts));
      return new Blob(out,{type:'application/octet-stream'});
    }
    select(i){
      const row=this.items[i];if(!row)return;
      this.active=i;emit(this,'selection');
      const detail=this.inspect(i);
      SF.workbench.inspect({source:this.panel,kind:'报文',title:this.name+' · #'+(i+1),fields:{
        '方向':row.direction||'未知','记录时间 ns':row.time?.toString()||'未知','报文长度':row.bytes.length,'协议':detail.label,
        ...detail.fields,'异常':row.errors.join(' · ')||'无'}});
    }
  }
  // The original transport and append-only writer keep their project
  // identity until disconnect, even while another project's panel is active.
  window.addEventListener('pagehide',()=>{for(const s of controllers.values())s.dispose().catch(()=>{});});
  SF.deviceHub={Session,request,route,listen(fn){listeners.add(fn);return()=>listeners.delete(fn);},
    sessions:(panel)=>[...controllers.values()].filter(s=>!panel||s.panel===panel),serialTypes,encode,decode};
})(window.SF);
