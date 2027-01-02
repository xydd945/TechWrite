/* Packet, serial and PCIe views share session ownership and byte-level
   inspection. Rendering is virtualized independently of acquisition. */
(function(SF){
  'use strict';
  const {deviceHub:hub,deviceDialogs:dialog,deviceInspector:inspect,deviceData:data,lab,wire}=SF;
  const {wb,el,btn,field,row,options,note,modal,handle,reason,virtual}=lab;
  const panels={
    'lab-network':{name:'网络调试',icon:'ethPort',title:'网络抓包与收发',intro:'选择网卡查看本机可见报文，或单独建立 TCP / UDP 收发会话。',sample:'查看双通道 ADC 示例'},
    'lab-serial':{name:'串口调试',icon:'serialPort',title:'串口监测与测试序列',intro:'连接串口或创建模拟回环，按帧头、帧尾、长度和协议检查收发记录。',sample:'打开虚拟 Modbus 端口'},
    'lab-pcie':{name:'PCIe 调试',icon:'pciePort',title:'PCIe 报文分析',intro:'采集 TLP 和 DLLP 需要协议分析仪或端点跟踪源。可直接接收导出的报文，或打开已有记录。',sample:'查看虚拟分析仪'}
  };
  const stateLabels={offline:'离线',playing:'回放',online:'已连接',error:'已断开',opening:'连接中',loading:'导入中',retry:'等待重连'};
  const surfaces=new Map(),current=new Map();
  const list=id=>hub.sessions(id).filter(s=>s.project===SF.lab.project());
  document.addEventListener('sf:workspace-changed',()=>{
    for(const id of surfaces.keys())refresh(id,true);
  });
  const active=id=>list(id).find(s=>s.id===current.get(id))||list(id)[0];
  const attempt=fn=>handle(fn,e=>{if(e?.name!=='AbortError'){wb.status(reason(e));SF.toast(reason(e));}});
  function choose(s){current.set(s.panel,s.id);refresh(s.panel,true);}
  let checking=false;
  // Test the actual socket service on ephemeral localhost ports. No external
  // traffic, no capture privileges and no reuse of the user's live devices.
  async function loopback(){
    if(checking)return;
    const project=lab.project(),handles=[],records=[];
    const payload=Uint8Array.of(0x44,0x57,0x00,0xff,0x05,0xaa),encoded=hub.encode(payload);
    const call=(id,op,input)=>hub.request('',op,id,input);
    const connect=async(kind,target)=>{
      const id=crypto.randomUUID();
      const endpoint=await call(id,'open',{options:{kind,bind:'127.0.0.1:0',target:target||''}});
      handles.push(id);return {id,endpoint};
    };
    async function deliver(from,to,peer,transport,direction){
      if(project!==lab.project())throw Error('已切换工程，结束自检');
      await call(from,'send',{data:encoded,peer});
      const until=performance.now()+2400;let bytes=[],source='',time;
      do{
        const result=await call(to,'read');
        for(const packet of result.items){
          if(packet.kind!=='rx')continue;
          source=packet.peer;time=packet.time;bytes.push(...hub.decode(packet.data));
        }
        if(bytes.length>=payload.length)break;
        if(result.closed)throw Error(result.error||'回环端点已关闭');
        await new Promise(resolve=>setTimeout(resolve,16));
      }while(performance.now()<until);
      if(bytes.length!==payload.length||bytes.some((v,i)=>v!==payload[i]))throw Error(transport+' 回环未收到完整的预期字节');
      records.push({time:BigInt(time),transport,source:'本机回环',peer:direction==='tx'?peer:source,direction,bytes:Uint8Array.from(bytes)});
      return source;
    }
    checking=true;
    const task=SF.jobs?.start({title:'本机 TCP / UDP 收发自检',panel:'lab-network',owner:'lab-network.check'});
    try{
      for(const protocol of ['UDP','TCP']){
        const udp=protocol==='UDP';
        const sink=await connect(udp?'udp':'server'),source=await connect(udp?'udp':'client',sink.endpoint.local);
        const reply=await deliver(source.id,sink.id,'',protocol,'rx');
        await deliver(sink.id,source.id,reply,protocol,'tx');
      }
      if(project===lab.project()){
        const report=new hub.Session('lab-network','本机回环 · UDP / TCP');
        report.message='UDP 和 TCP 双向校验通过 · 回环端口已释放，仅验证本机收发';
        report.append(records);report.select(0);
      }
      task?.done();
    }catch(e){task?.fail(reason(e));throw e;}
    finally{
      await Promise.allSettled(handles.map(id=>call(id,'close')));
      checking=false;
    }
  }
  async function demo(id){
    if(id==='lab-pcie')return SF.pcie.create(SF.pcie.virtual(),'模拟 · PCIe 分析仪');
    if(id==='lab-serial'){
      const s=new hub.Session(id,'模拟 · Modbus RTU',{kind:'loop'});
      await s.change({framing:{mode:'modbusRtu'},parser:'modbusRtu'});await s.connect();
      s.draft='01 03 00 00 00 01 84 0A';
      await s.sequence(['ok','crc','timeout'].map(fault=>({send:s.draft,fault,crc:true,expect:'01 03 02 00 00 B8 44',timeout:420})));
      s.select(1);return s;
    }
    const s=new hub.Session(id,'Atlas · 双通道 UDP');
    s.channels=[{name:'ADC I',payload:true,size:2,offset:2,signed:true},{name:'ADC Q',payload:true,size:2,offset:4,signed:true}];
    s.channelDirection='rx';s.rate=10000;s.showPlot=true;
    await s.change({parser:'auto',framing:{mode:'packet'},sequence:{size:2,offset:0,payload:true},
      payloadParser:'fields',payloadSettings:{title:'ADC',fields:[{name:'sequence',type:'uint',offset:0,length:2},
        {name:'I',type:'int',offset:2,length:2},{name:'Q',type:'int',offset:4,length:2}]}});
    s.append(data.udpDemo());s.select(8);return s;
  }
  function openLog(id){
    lab.file(id==='lab-pcie'?'.pcap,.pcapng,.cap,.tlp,.dllp,.jsonl,.ndjson,.csv':'.pcap,.pcapng,.cap',async file=>{
      const s=new hub.Session(id,file.name,{packetFile:true});await s.importFile(file);if(s.items.length)s.select(0);
    });
  }
  function compose(s,value,mode='hex'){
    s.draft=value;s.draftMode=mode;
    const ui=surfaces.get(s.panel);
    if(ui&&active(s.panel)===s){ui.text.value=value;ui.mode.value=mode;ui.text.focus();}
  }
  function discard(s){
    if(!s.raw.length&&!s.streaming)return s.dispose();
    const ask=modal('关闭 '+s.name,{text:'关闭后该会话的内存记录会被释放。请先导出需要保留的数据。',apply:'关闭会话',submit:()=>s.dispose()});
    if(s.raw.length)ask.body.append(btn('先导出原始记录…',null,()=>dialog.exportLog(s)));ask.show();
  }
  function pause(s){
    s.paused=!s.paused;
    if(s.paused){s.frozen=s.matches.length;s.pausedAt=s.raw.length;}
    refresh(s.panel,true);
  }
  function commandList(id){
    const s=active(id),pcie=id==='lab-pcie',network=id==='lab-network';
    const ready=!!s,has=!!s?.raw.length,rows=!!s?.items.length,live=!!s?.streaming;
    const send=!!s?.writable&&!s.job&&(s.kind!=='server'||!!s.peer);
    const yes=feature=>!!(s?.bridge?.can(feature)||s?.endpoint?.capabilities?.includes(feature));
    const cmd=(key,label,glyph,run,enabled=true,why='请先打开会话',core=0)=>({
      id:id+'.'+key,label,glyph,core,action:attempt(run),disabled:!enabled,reason:why
    });
    const result=[
      cmd('connect',pcie?'抓取 PCIe 报文…':'新建会话…','plus',()=>dialog.connect(id),true,'',1),
      cmd('open',pcie?'打开 PCIe 记录…':'打开 PCAP / PCAPNG…','files',()=>openLog(id),true,'',2),
      cmd('demo',panels[id].sample,panels[id].icon,()=>demo(id),true,'',ready?0:3),
      cmd('pause',s?.paused?'恢复列表刷新':'暂停列表刷新',s?.paused?'run':'pause',()=>pause(s),ready,'请先打开记录',ready?3:0),
      cmd('decode','解析与分帧…','scopeDecode',()=>dialog.decode(s),ready&&!s.working,'打开会话并停止序列或回放',ready?4:0),
      cmd('stats','通信统计…','scopeSpectrum',()=>dialog.metrics(s),rows,'暂无解析记录',rows?5:0),
      cmd('stop','停止发送或回放','pause',()=>{s.job?.abort();s.replay?.abort();},!!s?.working,'没有运行的任务'),
      cmd('disconnect','断开会话，保留记录','close',()=>s.disconnect(),live||s?.state==='opening'||s?.state==='retry','会话未连接'),
      cmd('reconnect','重新连接','refresh',()=>s.connect(),ready&&!live&&s.kind!=='offline'&&!s.working&&s.kind!=='capture'&&s.state!=='opening','请先断开。采集接口需重新确认授权'),
      cmd('replay','离线回放…','run',()=>dialog.replay(s),has&&!live&&!s.working,'先断开设备，再回放原始记录'),
      cmd('record',s?.writer?'结束录制':'录制到新文件…','save',()=>SF.deviceArchive.choose(s),live&&!s.openingArchive,'请先连接设备或测试接口'),
      cmd('export','导出原始记录…','down',()=>dialog.exportLog(s),has,'暂无原始记录'),
      cmd('channels','配置采样通道…','tune',()=>dialog.channels(s),ready),
      cmd('plot',s?.showPlot?'收起通道图':'显示通道图','hdl',()=>{if(!s.channels?.length)return dialog.channels(s);s.showPlot=!s.showPlot;refresh(id,true);},ready),
      cmd('wave','发送到波形图…','hdl',()=>inspect.analyse(s,'wave'),rows,'暂无采样数据'),
      cmd('fft','采样 FFT…','scopeSpectrum',()=>inspect.analyse(s,'fft'),rows,'暂无采样数据')
    ];
    if(network)result.push(cmd('capture','网卡抓包…','ethPort',()=>dialog.connect(id,'capture')),
      cmd('selftest','本机收发自检','ethPort',loopback,!checking,'自检正在进行'));
    if(!pcie)result.push(cmd('modbus','生成 Modbus 寄存器报文…','registers',()=>dialog.modbus(s,(v,m)=>compose(s,v,m)),ready&&s.kind!=='offline'&&s.kind!=='capture','请打开可发送的端口'));
    if(pcie)result.push(
      cmd('trace-stream','接收 PCIe 报文流…','ethPort',()=>SF.pcie.choose('stream')),
      cmd('dma','DMA 数据接收…','pciePort',()=>SF.pcie.choose('native')),
      cmd('features','查看设备能力…','pciePort',()=>SF.pcie.capabilities(s),!!s?.endpoint?.capabilities,'请先连接 PCIe 适配器'),
      cmd('generate','生成测试报文…','up',()=>SF.pcie.generate(s),live&&yes('generate'),'需单独开放报文生成功能，DMA 不等于发包'),
      ...['transactions','tlp','dllp'].map(k=>cmd('only-'+k,'筛选'+SF.pcie.features[k],'search',()=>{
        const ui=surfaces.get(id);ui.search.value=k==='transactions'?'transaction':k;ui.search.oninput();
      },yes(k)||s?.kind==='offline','此设备未开放'+SF.pcie.features[k])));
    result.push(
      cmd('templates','报文模板与历史…','outline',()=>library(s),ready&&s.kind!=='offline'&&s.kind!=='capture','请选择收发会话'),
      cmd('binary','发送二进制文件…','up',()=>lab.file('',f=>{
        const wait=modal('发送文件 '+f.name,{text:s.name+' · '+f.size.toLocaleString()+' B。确认后开始向此会话写入。',apply:'发送',
          submit:()=>{attempt(()=>s.sendFile(f))();}});wait.show();
      }),send,'需要可发送的连接。服务端需选择客户端'),
      cmd('steps','指令组与定时发送…','clock',()=>dialog.sequence(s,s.draft||'',s.draftMode||'hex'),send,'需要可发送的连接，请先停止已有任务'),
      cmd('report','查看测试报告…','outline',()=>dialog.report(s),!!s?.report?.length,'请先执行测试序列'),
      cmd('close','关闭当前会话…','close',()=>discard(s),ready)
    );
    return result;
  }
  function library(s){dialog.library(s,(v,m)=>compose(s,v,m),s.draft||'',s.draftMode||'hex');}
  const formButton=(key,title,action)=>btn(title,key,action,'io-icon');
  function menu(s,e){
    const item=s.activeRow;if(!item)return;
    const frame=surfaces.get(s.panel)?.networkTable?SF.networkFrames.describe(item,s.inspect()):null;
    const list=commandList(s.panel),commands=(...keys)=>keys.map(k=>list.find(a=>a.id===s.panel+'.'+k)).filter(Boolean);
    const groups=[
      {title:s.name+' · #'+(item.index+1),items:[
        ...(frame?.expr?[{label:'只显示 '+frame.protocol,glyph:'search',action:()=>{
          const ui=surfaces.get(s.panel);if(ui?.bound!==s)return;
          ui.search.value=frame.expr;ui.search.oninput();
        }}]:[]),
        {label:'复制原始 HEX',glyph:'copy',action:attempt(()=>navigator.clipboard.writeText(wire.hex(item.bytes)))},
        {label:'复制已解析字段',glyph:'copy',action:attempt(()=>navigator.clipboard.writeText(JSON.stringify(s.inspect().fields,null,2)))},
        ...(s.kind==='udp'&&item.peer&&item.direction==='rx'?[{label:'将 '+item.peer+' 设为发送目标',glyph:'ethPort',action:()=>{
          s.peer=item.peer;const ui=surfaces.get(s.panel);if(ui?.bound===s){ui.udp.value=s.peer;ui.text.focus();refresh(s.panel,true);}
        }}]:[]),
        {label:'填入发送区',glyph:'edit',action:()=>compose(s,wire.hex(item.bytes)),disabled:!s.writable,title:'需要已连接的收发设备'}]},
      {items:commands('decode','stats','channels','wave','fft')},
      {items:commands('report','export')}
    ];
    SF.appActions.openContextMenu({groups,zone:'device-record',panel:s.panel,trigger:surfaces.get(s.panel)?.lines},e.clientX,e.clientY);
  }
  function renderLine(ui,i){
    const s=ui.bound;if(!s)return null;
    const index=s.matches[i],data=s.items[index];
    if(!data)return null;
    const b=el('button','io-line');b.type='button';b.dataset.ownContextMenu='';b.dataset.itemIndex=index;b.dataset.direction=data.direction||'';
    const bad=!!data.errors.length;
    const text=previewText(data.bytes,s.format);
    const dir=el('b','',data.direction==='tx'?'TX':data.direction==='rx'?'RX':'—');
    const bytes=el('code','',s.format==='hex'&&data.summary?data.summary+'   ·   '+text:text);
    const origin=data.channel||data.peer||(data.transport==='simulation'?'模拟数据':data.transport)||data.source||'—';
    const protocol=data.source==='本机回环'?data.transport:data.label;
    const instant=el('time','',ui.id==='lab-pcie'&&data.time!=null?String(BigInt(data.time)-s.firstPacketTime):inspect.time(data.time));
    if(data.time!=null)instant.title=data.time+' ns';
    if(ui.networkTable){
      const f=SF.networkFrames.describe(data,s.inspect(index));
      b.dataset.protocol=f.color;
      const endpoints=el('span','io-endpoints',f.from+' → '+f.to);
      const display=data.payload>0&&data.payload<data.bytes.length?previewText(data.bytes.subarray(data.payload),s.format):text;
      const detail=el('code','',s.format==='hex'&&f.summary?f.summary+'  ·  '+display:display);
      const source=el('span','',f.from),destination=el('span','',f.to);
      source.title=f.from;destination.title=f.to;
      b.append(el('span','',index+1),instant,dir,source,destination,el('strong','',f.protocol),
        el('span','',data.original??data.bytes.length),detail,endpoints);
    }else b.append(el('span','',index+1),instant,dir,el('span','',protocol),el('span','',data.bytes.length),bytes,el('span','io-origin',origin));
    if(bad){b.classList.add('is-error');b.title=data.errors.join(' · ');}
    else if(data.gap){b.classList.add('is-gap');b.title='序号缺失 '+data.gap+' · '+text;}
    else b.title=[origin,text].filter(Boolean).join(' · ');
    b.onclick=()=>s.select(index);
    b.ondblclick=()=>{
      if(s.waveRef?.revision===SF.scope.info().id){
        const t=s.waveRef.records.indexOf(index);
        if(t>=0&&!wb.locked('hdl')){wb.open('hdl');SF.hdl.show('wave');SF.scope.setTime(t);SF.scope.source.locate(t);return;}
      }
      if(s.writable)compose(s,wire.hex(data.bytes));
    };
    b.oncontextmenu=e=>{e.stopPropagation();e.preventDefault();s.select(index);menu(s,e);};
    return b;
  }
  function previewText(bytes,mode){return data.display(bytes.subarray(0,80),mode)+(bytes.length>80?' …':'');}
  const units=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB';
  function address(s){
    const p=s.endpoint||{};
    switch(s.kind){
      case 'udp':return 'UDP  '+(p.local||s.options.bind);
      case 'server':return 'TCP LISTEN  '+(p.local||s.options.bind)+'   ·   '+s.peers.length+' 客户端';
      case 'client':return 'TCP  '+(p.local||'…')+' → '+(p.target||s.options.target);
      case 'capture':return [p.driver,p.layer==='ipv4'?'IPv4':'',p.filter||'全部可见报文',s.options.interfaces.length+' 个接口'].filter(Boolean).join(' · ');
      case 'pcie':return [p.virtual?'模拟':'',p.device||s.name,p.driver,p.local].filter(Boolean).join(' · ');
      default:return s.name;
    }
  }
  function idle(s){
    if(s.error)return s.error;
    if(s.state==='opening')return '正在打开接收端…';
    if(!s.streaming)return s.state==='loading'?'正在读取记录…':'暂无记录';
    if(s.matcher.pending())return '已接收 '+s.matcher.pending()+' B，正在等待完整帧。检查帧长、帧头或分隔符';
    if(s.kind==='pcie'){
      if(s.endpoint?.stream)return '正在监听 '+s.endpoint.local+'，请让跟踪源将每条 PCIe 记录作为一个 UDP 数据报发送。';
      if(s.endpoint?.linkCapture)return '正在等待分析仪输出 '+s.endpoint.capabilities.join(' / ').toUpperCase()+'，请检查设备采集状态和触发条件。';
      return s.bridge?.info?.virtual&&s.writable?'虚拟 DMA 已就绪。发送字节后可在这里查看回环数据':'正在等待设备记录，检查接收队列与板端数据源';
    }
    if(s.kind==='capture'){
      if(s.captureStats?.filtered)return '网卡已收到 '+s.captureStats.observed.toLocaleString()+' 包，已过滤 '+s.captureStats.filtered.toLocaleString()+' 包。请核对协议和端口，或重新抓取全部可见报文。';
      if(s.endpoint?.layer==='ipv4')return '等待该网卡的 IPv4 报文。请确认地址与实际路由一致。ARP、IPv6 及本机回环请使用 Npcap。';
      return '等待网卡报文。请核对所选接口和流量来源。'+(s.endpoint?.filter?'采集过滤条件为 '+s.endpoint.filter:'');
    }
    if(s.kind==='udp'||s.kind==='server'){
      const local=s.endpoint?.local||'';
      if(s.kind==='server'&&s.peers.length)return '已有客户端连接，正在等待数据';
      return '监听 '+local+(/^(127\.|\[::1\])/.test(local)?' · 仅限本机，接收板卡数据请新建会话并选择物理网卡':' · 检查发送端目标地址和端口');
    }
    return '已连接，等待数据…';
  }
  function monitor(ui,s){
    const put=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
    const end=address(s);
    put(ui.endpoint,end);ui.endpoint.title=[end,...(s.endpoint?.names||[])].join(' · ');
    const capture=s.kind==='capture';
    ui.captured.hidden=!capture&&!s.unknownCount&&!s.endpoint?.linkCapture&&!s.endpoint?.stream;
    if(!ui.captured.hidden){
      put(ui.captured,(capture?'已捕获 ':'共 ')+s.raw.length.toLocaleString()+' 包'+
        (s.unknownCount?' · 未标方向 '+s.unknownCount.toLocaleString():'')+
        (s.captureStats?.filtered?' · 过滤 '+s.captureStats.filtered.toLocaleString():''));
      ui.captured.title='方向未知 '+s.unknownCount.toLocaleString()+' 包'+(s.captureStats?' · 接口收到 '+s.captureStats.observed.toLocaleString()+' 包':'');
    }
    ui.copy.hidden=!s.endpoint?.local;
    for(const d of ['rx','tx']){
      const n=s[d+'Count'],size=s[d+'Bytes'];
      ui[d].hidden=!!s.unknownCount&&!s.rxCount&&!s.txCount;
      put(ui[d],n.toLocaleString()+'  ·  '+units(size));
      ui[d].title=n+' 条记录，'+size+' 字节';
    }
    const count=s.raw.length;
    const now=performance.now();
    if(!ui.sample||ui.sample.session!==s||count<ui.sample.count)ui.sample={count,now,session:s,rate:'—'};
    const sample=ui.sample,delta=now-sample.now;
    if(delta>=600){
      sample.rate=Math.round((count-sample.count)*1000/delta).toLocaleString()+' 条/s';
      sample.count=count;sample.now=now;
    }
    put(ui.rate,s.streaming?sample.rate:'离线');
    ui.rate.hidden=!s.streaming;
    ui.pause.hidden=!s.streaming;
    put(ui.pause,s.paused?'恢复显示':'暂停显示');
    ui.pause.setAttribute('aria-label',ui.pause.textContent);
    ui.pause.setAttribute('aria-pressed',String(s.paused));
    ui.extra.hidden=s.kind!=='pcie'||!s.endpoint?.capabilities;
    ui.generate.hidden=!(s.streaming&&s.bridge?.can('generate'));
    ui.clear.hidden=!s.query.term&&!s.query.direction&&!s.query.errors&&ui.filterWarning.hidden;
    const hint=s.error||(
      s.paused?'列表暂停中 · 仍在接收，新增 '+Math.max(0,count-(s.pausedAt??count))+' 条':
      s.message?s.message:
      s.backlog?'正在处理积压记录':
      s.streaming&&s.kind==='udp'&&s.txCount&&!s.rxCount?'尚未收到回复，核对对端发送目标和本地端口':'');
    ui.notice.hidden=!hint;ui.notice.dataset.error=String(!!s.error);
    put(ui.alert,hint);ui.alert.title=hint;
    ui.reveal.hidden=!s.paused;ui.retry.hidden=!s.error||s.kind==='offline'||s.kind==='capture';
  }
  function refresh(id,force=false){
    const ui=surfaces.get(id);
    if(!ui)return;
    if(force){
      clearTimeout(ui.pending);ui.pending=null;draw(ui);wb.refresh();return;
    }
    if(!ui.pending)ui.pending=setTimeout(()=>{
      ui.pending=null;if(ui.node.isConnected&&ui.node.clientWidth)draw(ui);
    },70);
  }
  function tabs(ui,s){
    const sessions=list(ui.id);
    const sig=sessions.map(m=>[m.id,m.name,m.state]).join('/')+s?.id;
    if(sig===ui.tabsKey)return;
    ui.tabsKey=sig;
    ui.tabs.replaceChildren(...sessions.map(entry=>{
      const tab=btn(entry.name,null,()=>choose(entry),'io-tab');
      tab.setAttribute('aria-pressed',String(entry===s));tab.dataset.state=entry.state;
      tab.title=[entry.hostLabel,entry.name,entry.endpoint?.local].filter(Boolean).join(' · ');
      return tab;
    }),formButton('plus','新建会话',()=>dialog.connect(ui.id)));
    ui.tabs.querySelector('[aria-pressed=true]')?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }
  function draw(ui){
    const id=ui.id,s=active(id),change=ui.bound!==s;
    ui.empty.hidden=!!s;ui.desk.hidden=!s;
    if(!s){
      ui.table.set(0,true);ui.bound=null;ui.seen=null;ui.tabsKey='';
      ui.tabs.replaceChildren();ui.detail.replaceChildren();ui.plot.replaceChildren();
      ui.search.value=ui.text.value='';return;
    }
    tabs(ui,s);
    monitor(ui,s);
    if(change){
      ui.bound=s;ui.seen=undefined;ui.peerKey=null;ui.followTail=s.follow;ui.detail.scrollTop=0;
      ui.filterWarning.hidden=true;ui.search.removeAttribute('aria-invalid');
      ui.networkTable=id==='lab-network'&&(s.kind==='capture'||s.options.packetFile);
      ui.search.placeholder=ui.networkTable?'显示过滤 · eth.type == 0x88b5 或输入文本':'筛选字段、字节或文本';
      ui.search.title=ui.networkTable?'按协议、字段、HEX 或文本筛选已采集的帧':'查找字段、HEX 或文本';
      ui.lines.parentElement.classList.toggle('io-network-table',!!ui.networkTable);
      ui.search.classList.toggle('io-display-filter',!!ui.networkTable);
      ui.head.hidden=!!ui.networkTable;ui.netHead.hidden=!ui.networkTable;
      ui.filterExamples.hidden=!ui.networkTable;
      ui.originColumn.textContent=id==='lab-pcie'?'通道':s.kind==='capture'?'网卡':'对端';
      ui.search.value=s.query.term||'';ui.direction.value=s.query.errors?'error':s.query.direction||'';
      ui.display.value=s.format;ui.mode.value=s.draftMode||'hex';ui.text.value=s.draft||'';
      ui.udp.value=s.peer||'';
      ui.mode.onchange();
    }
    const m=s.metrics;
    ui.udp.placeholder=s.endpoint?.target||'目标 IP:端口';
    ui.status.dataset.state=s.state;ui.status.textContent=s.streaming&&(s.kind==='capture'||s.endpoint?.linkCapture)?'抓包中':stateLabels[s.state];
    ui.info.textContent=[s.error,s.paused?'列表已暂停':'',s.endpoint?.local,s.hostLabel&&s.hostLabel!=='local'?s.hostLabel:'',
      s.bridge?.info?.virtual?'虚拟设备':'',s.spec.parser==='auto'?'自动识别':wire.title[s.spec.parser]||s.spec.parser,
      s.matcher.pending()?s.matcher.pending()+' B 待组帧':'',s.message].filter(Boolean).join(' · ');
    ui.info.title=ui.info.textContent;
    ui.record.hidden=!s.streaming;ui.record.dataset.writing=String(!!s.writer);
    ui.record.textContent=s.writer?'停止录制 · '+s.writer.saved.toLocaleString():'录制';
    ui.readout.textContent=s.matches.length.toLocaleString()+' / '+m.packets.toLocaleString()+' 条 · '+m.bytes.toLocaleString()+' B';
    ui.stats.textContent=m.errors+' 异常'+(s.spec.sequence?' · '+m.missing+' 缺失':'');
    ui.stats.classList.toggle('is-error',!!(m.errors||m.missing));
    ui.report.hidden=!s.report.length;
    ui.report.textContent='报告 '+s.report.length;
    ui.stop.hidden=!s.working;
    ui.peer.hidden=s.kind!=='server';ui.udp.hidden=s.kind!=='udp';
    if(!ui.peer.hidden&&ui.peerKey!==s.peers.join()){
      options(ui.peer,[['','选择客户端'],...s.peers],s.peer);ui.peerKey=s.peers.join();
    }
    const noTarget=s.kind==='udp'&&!s.peer&&!s.endpoint?.target;
    ui.send.disabled=!s.writable||!!s.job||s.kind==='server'&&!s.peer||noTarget;
    ui.send.title=noTarget?'请填写 UDP 目标地址或右键回复接收端':ui.send.disabled?'请连接发送端并选择目标':'发送 · Ctrl+Enter';
    ui.editor.hidden=s.kind==='offline'||s.kind==='capture'||s.kind==='pcie'&&!s.bridge?.writable;
    ui.control.textContent=s.kind==='capture'?'停止抓包':s.streaming||s.state==='opening'||s.state==='retry'?'断开':'重新连接';
    ui.control.setAttribute('aria-label',ui.control.textContent);
    ui.control.hidden=s.kind==='offline'||s.kind==='capture'&&!s.streaming||s.working;
    ui.layout.dataset.plot=String(!!s.showPlot);
    if(change||!s.paused||ui.renderSelection||s.state==='error'){
      ui.renderSelection=false;
      const count=s.paused?Math.min(s.matches.length,s.frozen??0):s.matches.length;
      const follow=!wb.locked(id)&&s.follow&&!s.paused&&!s.scanning;
      const selected=s.active<0?-1:s.matches[s.active]===s.active?s.active:s.matches.indexOf(s.active);
      ui.table.set(count,change);
      if(selected>=0&&selected<count)ui.table.select(selected,ui.jump||change);
      if(follow&&!ui.jump&&count>0&&ui.followTail)ui.lines.scrollTop=ui.lines.scrollHeight;
      ui.jump=false;
      const entry=selected>=0?s.activeRow:count?s.items[s.matches[0]]:undefined;
      if(ui.seen!==entry){ui.seen=entry;ui.detail.scrollTop=0;inspect.inspect(ui.detail,s,entry);}
      ui.blank.hidden=!!count;
      ui.blank.textContent=s.scanning?'正在筛选…':s.paused?'显示已暂停，接收仍在继续':s.items.length?'没有匹配的记录，请清除筛选':idle(s);
      inspect.plot(ui.plot,s);
    }
    ui.follow.setAttribute('aria-pressed',String(s.follow&&!wb.locked(id)));
    ui.follow.title=wb.locked(id)?'此面板已锁定':'跟随最新记录';
    ui.follow.disabled=wb.locked(id);
  }
  function mount(node,id,signal){
    const model=panels[id];
    node.classList.add('io-view');
    const ui={id,node,empty:el('div','io-empty'),desk:el('div','io-desk'),tabs:el('div','io-tabs'),layout:el('div','io-layout'),
      plot:el('div','io-plot'),detail:el('div','io-details'),lines:el('div','io-stream'),blank:el('div','io-blank'),editor:el('div','io-editor'),
      status:el('span','io-status'),info:el('span','io-info'),readout:el('span','io-total')};
    surfaces.set(id,ui);const bound=()=>ui.bound;
    const run=k=>wb.invoke(id,id+'.'+k),on=(k,fn)=>{ui[k].onchange=fn;};
    const badge=el('span','io-illustration');badge.append(SF.glyph.icon(model.icon));
    const start=el('div','io-start'),choices=el('div','io-choices');
    const sources=id==='lab-network'?[
      ['capture','网卡抓包','选择网卡 · 默认采集全部可见报文'],
      ['udp','UDP 收发','绑定本地端口，收发独立数据报'],
      ['server','TCP 服务端','监听连接，选择客户端回复'],
      ['client','TCP 客户端','连接目标 IP 与端口']
    ]:id==='lab-pcie'?[
      ['link','抓取 PCIe 报文','协议分析仪 · 只列出 TLP / DLLP 跟踪源'],
      ['stream','接收报文流','从板卡或分析仪接收 UDP 封装的报文'],
      ['native','DMA 数据接收','单独读取设备数据，不作为链路报文'],
      ['external','其他适配器','厂商事务记录、测试发送与虚拟设备']
    ]:[['serial','串口连接','设置波特率、校验与流控'],['loop','虚拟串口','用已知数据检查 Modbus 链路']];
    for(const [kind,title,subtitle] of sources){
      const b=btn(title,null,()=>id==='lab-pcie'?SF.pcie.choose(kind):dialog.connect(id,kind),'io-choice');
      b.dataset.kind=kind;b.replaceChildren(el('strong','',title),el('span','',subtitle),SF.glyph.icon('forward'));choices.append(b);
    }
    start.append(badge,el('strong','',model.title),el('p','',model.intro),choices,
      row(btn('打开记录',null,()=>run('open')),id==='lab-network'&&btn('本机收发自检',null,()=>run('selftest')),btn(model.sample,null,()=>run('demo'),'io-example')));
    ui.empty.append(start);
    const strip=el('div','io-monitor');
    ui.endpoint=el('span','io-endpoint');
    ui.copy=formButton('copy','复制本地地址',attempt(()=>navigator.clipboard.writeText(bound().endpoint.local)));
    ui.rx=el('span','io-rx');ui.tx=el('span','io-tx');ui.rate=el('span','io-rate');
    ui.pause=btn('暂停显示',null,()=>pause(bound()));ui.pause.title='仅暂停列表，继续接收和录制';
    ui.extra=btn('设备能力',null,()=>run('features'));ui.generate=btn('生成报文',null,()=>run('generate'));
    ui.captured=el('span','io-captured');ui.captured.hidden=true;
    strip.append(ui.status,ui.endpoint,ui.copy,ui.captured,ui.rx,ui.tx,ui.rate,ui.extra,ui.generate,ui.pause);
    ui.notice=el('div','io-notice');ui.alert=el('span');ui.alert.setAttribute('role','status');
    ui.retry=btn('重新连接',null,()=>run('reconnect'));ui.reveal=btn('恢复显示',null,()=>pause(bound()));
    ui.notice.append(ui.alert,ui.reveal,ui.retry);
    const header=el('div','io-header');
    ui.search=field('查找字段、HEX 或文本','',null,{type:'search',placeholder:'筛选字段、字节或文本',spellcheck:false});
    ui.filterWarning=el('div','io-notice');ui.filterWarning.setAttribute('role','status');ui.filterWarning.hidden=true;
    ui.direction=field('收发方向','',[['','全部方向'],['rx','仅接收'],['tx','仅发送'],['error','异常']]);
    ui.display=field('显示格式','hex',dialog.modes.slice(0,3));
    ui.follow=formButton('scopeFollow','跟随最新记录',()=>{const s=bound();s.follow=!s.follow;ui.followTail=s.follow;refresh(id,true);});
    const applyFilter=()=>{
      const dir=ui.direction.value;
      const s=bound();if(!s)return;
      const term=ui.search.value.trim();
      try{
        s.filter({direction:dir==='error'?'':dir,errors:dir==='error',term,raw:true});
        ui.search.removeAttribute('aria-invalid');ui.filterWarning.hidden=true;
        ui.renderSelection=true;refresh(id);
      }catch(e){
        ui.search.setAttribute('aria-invalid','true');
        ui.filterWarning.textContent=reason(e)+' · 仍显示上次有效结果';
        ui.filterWarning.hidden=false;ui.clear.hidden=false;
      }
    };
    let filterTimer;
    ui.search.oninput=()=>{clearTimeout(filterTimer);const s=bound();filterTimer=setTimeout(()=>{if(bound()===s)applyFilter();},110);};
    ui.search.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();clearTimeout(filterTimer);applyFilter();}
    };
    ui.filterExamples=btn('示例',null,()=>{
      const dlg=modal('显示过滤',{text:'只改变列表显示，保留完整的采集与导出记录。也可直接搜索文本或十六进制字节。'});
      const list=el('div','io-filter-list');
      for(const [expr,title]of [['arp || ipv6','地址解析与 IPv6'],['eth.type == 0x88b5','自定义以太网帧'],['vlan.id == 10','VLAN 10'],
        ['udp.port == 9000','UDP 端口'],['ip.addr == 192.0.2.1 && tcp','指定主机的 TCP'],['frame.len > 1500','长帧'],['frame contains de:ad:be:ef','原始字节序列']]){
        const option=btn(title,null,()=>{dlg.close();ui.search.value=expr;ui.search.focus();ui.search.select();applyFilter();});
        option.replaceChildren(el('span','',title),el('code','',expr));list.append(option);
      }
      dlg.body.append(list);dlg.show();
    });
    on('direction',applyFilter);on('display',()=>{bound().format=ui.display.value;ui.renderSelection=true;refresh(id,true);});
    ui.clear=btn('清除筛选',null,()=>{clearTimeout(filterTimer);ui.search.value=ui.direction.value='';applyFilter();});
    header.append(ui.search,ui.filterExamples,ui.direction,ui.display,ui.clear,ui.follow,formButton('scopeDecode','解析与分帧',()=>run('decode')));
    const main=el('div','io-main'),head=el('div','io-columns');
    for(const title of ['#',id==='lab-pcie'?'Δt / ns':'时间 UTC','方向','协议','B','数据',id==='lab-pcie'?'通道':'对端'])head.append(el('span','',title));
    if(id==='lab-pcie')head.children[1].title='相对于第一条带时间戳的记录。悬停或选中查看原始纳秒时间。';
    ui.originColumn=head.lastElementChild;
    ui.head=head;ui.netHead=el('div','io-net-head');ui.netHead.hidden=true;
    for(const title of ['序号','时间 UTC','方向','源地址','目的地址','协议','字节','信息','通信双方'])ui.netHead.append(el('span','',title));
    main.append(head,ui.netHead,ui.lines,ui.blank);
    ui.table=virtual(ui.lines,i=>renderLine(ui,i),28);
    ui.lines.addEventListener('wheel',e=>{if(e.deltaY<0&&bound()?.follow){bound().follow=false;refresh(id);}}, {passive:true});
    ui.layout.append(main,ui.detail,ui.plot);
    const rail=el('div','io-rail');
    ui.stats=btn('统计',null,()=>run('stats'));ui.report=btn('报告',null,()=>run('report'));
    ui.record=btn('录制',null,()=>run('record'));ui.stop=btn('停止',null,()=>run('stop'));ui.control=btn('断开',null,()=>run(['opening','online','retry'].includes(bound().state)?'disconnect':'reconnect'));
    rail.append(ui.info,ui.readout,ui.stats,ui.report,ui.record,ui.stop,ui.control);
    const entry=el('div','io-entry');
    ui.mode=field('发送编码','hex',dialog.modes);
    ui.peer=field('客户端','',[]);ui.udp=field('UDP 目标','');
    on('peer',()=>{bound().peer=ui.peer.value;refresh(id,true);});
    ui.udp.oninput=()=>{const s=bound();s.peer=ui.udp.value.trim();ui.send.disabled=!s.writable||!!s.job||!s.peer&&!s.endpoint?.target;
      ui.send.title=ui.send.disabled?'请填写发送目标':'发送 · Ctrl+Enter';};
    ui.text=field('发送内容','',null,{rows:2,spellcheck:false});
    ui.text.oninput=()=>{bound().draft=ui.text.value;};
    on('mode',()=>{
      const s=bound();
      s.draftMode=ui.mode.value;ui.text.placeholder=({hex:'01 03 00 00 00 01 84 0A',utf8:'输入 UTF-8 文本',ascii:'输入 ASCII 文本',
        fields:'{"size":2,"fields":[{"name":"word","offset":0,"length":2}],"values":{"word":5}}'})[s.draftMode];
    });
    ui.send=btn('发送',null,attempt(async()=>{
      const s=bound();
      const bytes=data.encode(ui.text.value,ui.mode.value);
      if(!bytes.length)throw Error('请先填写发送内容');
      await s.transmit(bytes,{remember:true});
    }),'wb-accent');
    ui.text.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.stopPropagation();ui.send.click();}};
    entry.append(ui.mode,ui.peer,ui.udp,formButton('outline','模板和历史',()=>run('templates')),
      formButton('clock','测试序列',()=>run('steps')),formButton('up','发送文件',()=>run('binary')));
    if(id!=='lab-pcie')entry.append(formButton('registers','生成寄存器报文',()=>run('modbus')));
    const send=el('div','io-submit');send.append(ui.text,ui.send);
    ui.editor.append(entry,send);
    ui.desk.append(ui.tabs,strip,ui.notice,header,ui.filterWarning,ui.layout,ui.editor,rail);
    for(const area of [ui.editor,rail])SF.orb?.reserve(area,signal);
    node.replaceChildren(ui.empty,ui.desk);draw(ui);
    const resizer=window.ResizeObserver&&new ResizeObserver(()=>refresh(id));resizer?.observe(ui.layout);
    const meter=setInterval(()=>{if(ui.bound?.streaming&&node.isConnected&&node.clientWidth)monitor(ui,ui.bound);},1000);
    signal.addEventListener('abort',()=>{
      resizer?.disconnect();clearInterval(meter);clearTimeout(filterTimer);clearTimeout(ui.pending);ui.table.dispose();
      if(surfaces.get(id)===ui)surfaces.delete(id);
    },{once:true});
  }
  for(const [id,model] of Object.entries(panels)){
    wb.define({id,title:model.name,group:'tools',glyph:model.icon,
      keywords:'设备 网络 TCP UDP PCAP 串口 RS-485 Modbus PCIe TLP DLLP 接口调试',
      mount:(node,{signal})=>mount(node,id,signal),actions:()=>commandList(id),
      onClose:()=>setTimeout(()=>{
        if(SF.dock.isPanelOpen(id)||SF.screens?.has(id))return;
        for(const s of list(id))if(s.token||s.working||s.state==='retry')s.disconnect().catch(()=>{});
      },80)});
  }
  hub.listen((s,event)=>{
    const ui=surfaces.get(s.panel);
    if(event==='new')current.set(s.panel,s.id);
    if(ui){
      if(event==='selection'){ui.jump=true;ui.renderSelection=true;ui.followTail=false;s.follow=false;}
      if(event==='new')ui.followTail=true;
      if(event==='filter')ui.renderSelection=true;
    }
    if(event==='data'&&s!==active(s.panel))return;
    refresh(s.panel,event!=='data'&&event!=='filter');
    if(event!=='data')wb.refresh();
  });
  document.addEventListener('sf:view-lock',e=>{if(panels[e.detail?.panel])refresh(e.detail.panel,true);});
  SF.scope.when('time',t=>{
    for(const s of hub.sessions()){
      if(s.project!==SF.lab.project())continue;
      const i=s.waveRef?.records[Math.round(t)];
      if(s.waveRef?.revision===SF.scope.info().id&&i!=null&&!wb.locked(s.panel)&&s===active(s.panel))s.select(i);
    }
  });
  SF.devicePanels={panels,active,choose,refresh,demo,compose,open:id=>wb.open(id)};
})(window.SF);
