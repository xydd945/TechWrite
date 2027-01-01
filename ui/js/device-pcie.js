/* PCIe capabilities are negotiated per device. A DMA handle is never an
   implicit link analyzer or packet generator. Samples always carry provenance. */
(function(SF){
  'use strict';
  const {wb,project,modal,btn,row,label,field,note,options,el,reason}=SF.lab;
  const hub=SF.deviceHub;
  const families={xdma:'AMD / Xilinx XDMA',qdma:'AMD / Xilinx QDMA',intel:'Intel / Altera FPGA',
    endpoint:'自研 Endpoint',analyzer:'协议分析仪'};
  const features={dmaRead:'DMA 接收',dmaWrite:'DMA 发送',transactions:'设备事务记录',tlp:'链路 TLP 记录',
    dllp:'链路 DLLP 记录',generate:'测试报文生成'};
  const api='digwriter.pcie/1',known=key=>Object.hasOwn(features,key);
  function check(info){
    if(info?.protocol!==api||!Object.hasOwn(families,info.family)||!info.device||!Array.isArray(info.capabilities)||
      !info.capabilities.every(known)||typeof info.virtual!=='boolean')throw Error('PCIe 适配器声明无效');
    return {...info,capabilities:[...new Set(info.capabilities)]};
  }
  function virtual(family='analyzer'){
    const analyzer=family==='analyzer',events=[];
    const caps=analyzer?['transactions','tlp','dllp','generate']:['dmaRead','dmaWrite'];
    const info=check({protocol:api,device:'Atlas · '+families[family],family,driver:'内置模拟器',virtual:true,capabilities:caps});
    const stamp=1700000000000000000n;
    return {
      info,can:k=>caps.includes(k),writable:!analyzer,async open(s){
        s.endpoint=info;
        if(analyzer)events.push(
          {kind:'rx',link:148,protocol:'tlp',channel:'link',time:stamp+120n,bytes:SF.wire.unhex('40 00 00 01 12 34 56 0F 40 00 00 08 DE AD BE EF')},
          {kind:'tx',link:149,protocol:'dllp',channel:'link',time:stamp+140n,bytes:SF.wire.unhex('00 00 0A BC')});
      },
      async read(){return {items:events.splice(0)};},
      async send(bytes){
        if(analyzer)throw Error('请使用测试报文生成命令');
        const time=BigInt(Date.now())*1000000n;
        events.push({kind:'rx',link:147,bytes:bytes.slice(),time:time+1000n,channel:'dma'});
        return {time,link:147};
      },
      async generate(bytes,protocol){
        if(!analyzer)throw Error('此适配器不支持测试报文生成');
        const time=BigInt(Date.now())*1000000n,link=protocol==='tlp'?148:149;
        events.push({kind:'tx',time,bytes,protocol,link,channel:'generator'},
          {kind:'rx',time:time+100n,bytes:bytes.slice(),protocol,link,channel:'virtual-peer'});
        return true;
      },
      async close(){events.length=0;}
    };
  }
  function external(options){
    let connection,info,closed=false,id='';
    const linkOnly=!!options.linkOnly;
    const can=k=>!!info?.capabilities.includes(k);
    const request=(key,data={})=>{
      if(!connection||closed)throw Error('适配器已关闭');
      return connection.request('pcie.'+key,{...data,id},{timeout:10000});
    };
    const requireFeature=key=>{if(!can(key))throw Error('当前设备没有开放 '+features[key]);};
    return {get info(){return info;},get writable(){return can('dmaWrite');},can,
      async open(s){
        closed=false;
        connection=await SF.stdio.open({program:options.program,arguments:options.args||[],protocol:'device',workspace:project()});
        const hello=check(await request('hello',{protocol:api,device:options.device,family:options.family}));
        if(hello.family!==options.family)throw Error('适配器返回的硬件类型与选择不一致');
        if(options.strictId&&hello.device!==options.device)throw Error('设备标识发生变化，请刷新后重新选择');
        id=String(hello.device);
        if(linkOnly){
          hello.capabilities=hello.capabilities.filter(k=>k==='tlp'||k==='dllp');
          if(!hello.capabilities.length)throw Error('设备未开放 TLP / DLLP 跟踪，无法进行链路抓包');
          hello.linkCapture=true;
        }
        info=s.endpoint=hello;
        const response=await request('open',{inputOnly:true,...(linkOnly?{channels:['link'],protocols:hello.capabilities}:{})});
        if(response===false||response?.opened===false)throw Error('驱动拒绝打开此接收通道');
      },
      async send(bytes){
        requireFeature('dmaWrite');
        const result=await request('write',{data:hub.encode(bytes)});
        if(result?.written!==bytes.length)throw Error('DMA 写入未完整确认');
        return {time:result.time,link:147};
      },
      async generate(bytes,protocol){
        requireFeature('generate');
        const result=await request('generate',{protocol,data:hub.encode(bytes)});
        if(result?.accepted!==true)throw Error('生成器未确认接收');
        return true;
      },
      async read(){
        const raw=await request('read',{maxBytes:393216});
        if(!Array.isArray(raw?.records))throw Error('设备返回的记录无效');
        const records=linkOnly?raw.records.filter(r=>r?.channel==='link'):raw.records;
        const items=records.map(r=>{
          if(!['dma','transaction','link','generator'].includes(r.channel)||!['rx','tx'].includes(r.direction))
            throw Error('无效记录来源或方向');
          if(!['tlp','dllp','raw'].includes(r.protocol)||r.channel==='link'&&r.protocol==='raw')throw Error('未知的记录层');
          const capability=r.channel==='link'?r.protocol:r.channel==='transaction'?'transactions':r.channel==='generator'?'generate':'dmaRead';
          requireFeature(capability);
          if(r.channel==='dma'&&r.protocol!=='raw')throw Error('DMA 字节不能标记为链路抓包');
          if(r.time!=null&&(typeof r.time!=='string'||!/^\d+$/.test(r.time)))throw Error('设备时间必须为纳秒字符串或空');
          return {kind:r.direction,channel:r.channel,protocol:r.protocol,time:r.time,data:r.data,link:({tlp:148,dllp:149,raw:147})[r.protocol]};
        });
        if(records.length!==raw.records.length)items.push({kind:'status',message:'本批跳过 '+(raw.records.length-records.length)+' 条非链路记录'});
        return {items,closed:!!raw.closed,pending:raw.pending||0,error:raw.error};
      },
      async close(){
        if(!connection)return;
        closed=true;
        await connection.request('pcie.close',{id},{timeout:900}).catch(()=>{});
        await connection.close();
      }
    };
  }
  async function create(bridge,name,remote=''){
    const s=new hub.Session('lab-pcie',name,{kind:'pcie'},remote);
    s.bridge=bridge;
    try{await s.connect();return s;}
    catch(e){await s.dispose();throw e;}
  }
  // Receive only. An endpoint or analyzer has to provide packet boundaries.
  // The UDP sender and host arrival time never imply PCIe link direction.
  function stream({bind,format,remote=''}){
    const caps=format==='json'?['tlp','dllp']:[format];
    const info={protocol:api,device:'PCIe 报文流',family:'analyzer',virtual:false,driver:'UDP',stream:true,capabilities:caps};
    let token='',rejected=0;
    return {info,writable:false,can:k=>caps.includes(k),
      async open(s){
        const key=token=crypto.randomUUID();
        const result=await hub.request(remote,'open',key,{options:{kind:'udp',bind}});
        if(key!==token){await hub.request(remote,'close',key).catch(()=>{});return;}
        info.local=result.local;rejected=0;s.endpoint=info;
      },
      async read(){
        const data=await hub.request(remote,'read',token),items=[];
        let lastError='';
        for(const raw of data.items){
          if(raw.kind!=='rx'){items.push(raw);continue;}
          try{
            const r=SF.pcieTrace.datagram(hub.decode(raw.data),format,raw.time);
            items.push({...r,kind:'rx',peer:raw.peer});
          }catch(e){lastError=reason(e);rejected++;}
        }
        if(lastError)items.push({kind:'status',message:'累计忽略 '+rejected+' 个格式错误的数据报 · '+lastError});
        return {...data,items};
      },
      async close(){
        const key=token;token='';
        if(key)await hub.request(remote,'close',key);
      }
    };
  }
  function streamDialog(){
    const scope=project();
    const hosts=()=>SF.remote?.listSessions?.().filter(s=>s.connected&&s.mode==='agent')||[];
    const host=field('接收位置','',[['','本机'],...hosts().map(s=>[s.sessionId,s.label])]);
    const ip=field('接收网卡','127.0.0.1',[['127.0.0.1','127.0.0.1 · 仅本机']]);
    const port=field('监听端口',9099,null,{type:'number',min:0,max:65535,step:1});
    const format=field('每个 UDP 数据报的格式','tlp',[['tlp','单个 TLP · 二进制'],['dllp','单个 DLLP · 二进制'],['json','TLP / DLLP · JSON 记录']]);
    const help=note(''),address=note(''),warning=note('',true);
    const consent=field('已确认报文来源和接收接口的使用权限',false,null,{type:'checkbox'});
    const dlg=modal('接收 PCIe 报文流',{wide:true,apply:'开始接收',text:'由板端跟踪逻辑或协议分析仪导出报文，发送到这里的 UDP 地址。无需输入 DMA 地址。',submit:async()=>{
      if(scope!==project()||host.value&&!hosts().some(s=>s.sessionId===host.value))throw Error('工作区或连接已更改，请重新打开');
      if(!consent.checked||!ip.value||!port.value||!port.checkValidity())throw Error('请检查网卡、端口及接收授权');
      const remote=host.value;
      await create(stream({bind:local(),format:format.value,remote}),'PCIe · '+format.selectedOptions[0].text.split(' · ')[0],remote);
    }});
    const local=()=>(ip.value.includes(':')?'['+ip.value+']':ip.value)+':'+port.value;
    function explain(){
      consent.checked=false;
      address.textContent=(port.value==='0'?'启动后查看系统分配的端口':'发送到 '+local())+
        (ip.value==='127.0.0.1'||ip.value==='::1'?'　·　仅本机。接收板卡数据请改选与板卡相连的网卡。':'');
      help.textContent=format.value==='json'?'每包一条 UTF-8 记录。例如 {"protocol":"tlp","direction":"rx","time":"120","hex":"400000011234560F40000008DEADBEEF"}。时间单位为 ns。':
        format.value==='dllp'?'从 DLLP 类型字节开始，每个数据报承载一个 DLLP。显示 UDP 到达时间。':
        '从 TLP 的 DW0 开始，按每个双字高字节在前排列，不含链路序号和 LCRC。显示 UDP 到达时间。';
    }
    let version=0;
    async function refresh(){
      const turn=++version;
      options(ip,[['127.0.0.1','127.0.0.1 · 仅本机']]);explain();warning.hidden=true;
      try{
        const rows=await hub.request(host.value,'interfaces');
        if(turn!==version||!dlg.dialog.open)return;
        const found=new Map([['127.0.0.1','127.0.0.1 · 仅本机']]);
        for(const item of rows)if(item.ip&&!found.has(item.ip))found.set(item.ip,item.name+' · '+item.ip);
        options(ip,Array.from(found));
      }catch(e){if(turn===version){warning.textContent=reason(e);warning.hidden=false;}}
    }
    host.onchange=refresh;ip.onchange=port.oninput=format.onchange=explain;
    dlg.body.append(row(label(host),label(ip)),row(label(format),label(port)),address,help,warning,label(consent));
    dlg.show(ip);refresh();
  }
  function checkedList(raw,family,linkOnly=false){
    if(raw?.protocol!==api||!Array.isArray(raw.devices))throw Error('适配器没有返回有效的设备列表');
    const seen=new Set();
    return raw.devices.map(value=>{
      const info=check(value);
      if(info.family!==family||typeof info.device!=='string'||seen.has(info.device))throw Error('设备型号或标识冲突');
      seen.add(info.device);
      const caps=info.capabilities.filter(k=>(linkOnly?['tlp','dllp']:['dmaRead','transactions','tlp','dllp']).includes(k));
      return {id:info.device,label:String(value.label||info.device)+(info.virtual?' · 模拟':'')+' · '+caps.map(k=>features[k]).join(' / '),
        driver:String(info.driver||''),candidate:!!caps.length,note:caps.length?'由适配器声明':linkOnly?'未提供 TLP 或 DLLP 记录':'此设备未提供接收能力'};
    });
  }
  function choose(initial='link'){
    if(initial==='stream')return streamDialog();
    const scope=project();
    const remoteList=SF.remote?.listSessions?.().filter(s=>s.connected&&s.mode==='agent')||[];
    const mode=field('连接类型',initial,[['link','链路抓包 · TLP / DLLP'],['external','其他厂商设备'],['native','DMA 数据接收'],['virtual','虚拟设备']]);
    const remote=field('设备位置','',[['','本机'],...remoteList.map(s=>[s.sessionId,s.label])]);
    const family=field('设备系列','analyzer',Object.entries(families));
    const device=field('手动设备标识',''),program=field('适配器可执行文件','',null,{placeholder:'本机程序的绝对路径'});
    const args=field('命令行参数 · JSON 字符串数组','[]');
    const source=field('接收设备与通道','',[]);
    const block=field('单次读取上限','4096',[256,1024,4096,16384,65536,262144].map(n=>[String(n),n>=1024?n/1024+' KiB':n+' B']));
    const consent=field('已确认设备授权及 C2H 流模式，仅接收此通道',false,null,{type:'checkbox'});
    const extra=el('div','device-form'),native=el('div','device-form'),pick=el('div','device-form'),tip=note(''),status=note('');
    const all=field('显示其他 PCI 设备及不可用原因',false,null,{type:'checkbox'});
    const refresh=btn('刷新设备',null,()=>scan(true));
    const manual=field('手动输入设备标识',false,null,{type:'checkbox'});
    const auto=field('自动刷新',true,null,{type:'checkbox'});
    let version=0,flight=false,entries=[],connection=null,scheduled=false,last='',timer;
    function config(){
      let list;try{list=JSON.parse(args.value);}catch{}
      if(!program.value.trim()||!Array.isArray(list)||list.some(v=>typeof v!=='string'))throw Error('请指定信任的适配器和有效参数');
      return {family:family.value,program:program.value.trim(),args:list};
    }
    function release(){
      version++;const old=connection;connection=null;scheduled=false;flight=false;
      if(old)old.close().catch(()=>{});
    }
    const dlg=modal('PCIe 采集',{wide:true,apply:'连接',submit:async()=>{
      if(scope!==project())throw Error('工作区已切换，请重新选择');
      if(mode.value==='virtual')return create(virtual(family.value),'模拟 · '+families[family.value]);
      const current=entries.find(e=>e.id===source.value&&e.candidate);
      if(mode.value==='native'){
        if(!current||!consent.checked)throw Error('请先选择可接收的通道，并确认流模式和读取授权');
        const options={kind:'pcie',device:current.id,consent:true,blockBytes:Number(block.value)};
        const s=new hub.Session('lab-pcie',current.label,options,remote.value);
        try{await s.connect();}catch(e){await s.dispose();throw e;}
        return;
      }
      const id=manual.checked?device.value.trim():current?.id;
      if(!manual.checked&&!id)throw Error('请刷新并选择接收设备。旧版适配器可切换为手动输入');
      if(mode.value==='link'&&!id)throw Error('请指定分析仪的设备标识');
      const spec=config();release();
      return create(external({...spec,device:id,strictId:!manual.checked,linkOnly:mode.value==='link'}),id||families[family.value]);
    }});
    const location=label(remote),models=label(family),manualBox=label(device);
    const details=el('div','io-device-roster');
    function describe(){
      const item=entries.find(e=>e.id===source.value);
      tip.textContent=item?[item.driver,item.note].filter(Boolean).join(' · '):
        mode.value==='link'?'这里只列出可输出 TLP 或 DLLP 的设备。普通 PCI 功能和 DMA 通道没有通用链路抓包接口。':
        mode.value==='native'?'需要已发布接收接口的 XDMA 驱动或 Linux 流队列。其他驱动请选厂商适配器。':
        '支持 pcie.list 的适配器可枚举接收端点。未实现该接口时可手动指定标识。';
    }
    function render(keep=true){
      const before=keep?source.value:'',devices=entries.filter(e=>e.candidate);
      options(source,[['',devices.length?'请选择接收通道':'暂无可选通道'],...devices.map(e=>[e.id,e.label])],before);
      if(before!==source.value||!keep)consent.checked=false;
      status.textContent=(before&&!source.value?'原通道已移除，请重新选择。':'')+
        devices.length+' 个候选通道 · '+(entries.length-devices.length)+' 个未开放接收的设备';
      details.hidden=!all.checked;
      details.replaceChildren(...entries.filter(e=>!e.candidate&&all.checked).map(e=>{
        const line=el('div','io-device-row');line.append(el('strong','',e.label),el('small','',[e.driver,e.note].filter(Boolean).join(' · ')));return line;
      }));
      describe();
    }
    async function scan(force=false){
      if(flight||!dlg.dialog.open||project()!==scope)return;
      const local=mode.value==='native';
      if(!local&&(!['external','link'].includes(mode.value)||manual.checked||(!force&&!scheduled)))return;
      const v=version;
      flight=true;refresh.disabled=true;
      if(force)status.textContent='正在枚举设备…';
      try{
        let list;
        if(local){
          list=await hub.request(remote.value,'pcieDevices');
          if(!Array.isArray(list))throw Error('设备服务未提供 PCIe 列表，请检查本机或远端服务版本');
        }else{
          const spec=config();
          if(!connection){
            const next=await SF.stdio.open({program:spec.program,arguments:spec.args,protocol:'device',workspace:scope});
            if(version!==v){await next.close();return;}
            connection=next;
          }
          list=checkedList(await connection.request('pcie.list',{protocol:api,family:spec.family},{timeout:4000}),spec.family,mode.value==='link');
        }
        if(v!==version)return;
        scheduled=true;
        const sig=JSON.stringify(list);
        if(sig!==last||force){last=sig;entries=list;render();}
        delete status.dataset.error;
      }catch(e){
        if(v!==version)return;
        last='';entries=[];render(false);scheduled=false;
        if(connection){connection.close().catch(()=>{});connection=null;}
        status.textContent=reason(e)+(local?'':'。旧版适配器可使用手动输入');status.dataset.error='true';
      }finally{if(version===v){flight=false;refresh.disabled=false;}}
    }
    function update(){
      release();entries=[];last='';render(false);
      const local=mode.value==='native',external=['link','external'].includes(mode.value);
      intro.hidden=mode.value!=='link';
      dlg.confirm.textContent=mode.value==='link'?'开始抓包':'连接';
      location.hidden=native.hidden=!local;extra.hidden=!external;models.hidden=local;
      manualBox.hidden=!manual.checked;pick.hidden=mode.value==='virtual'||(external&&manual.checked);
      refresh.disabled=false;
      if(local)scan(true);
      else if(external)status.textContent='点击刷新设备才会启动所选程序';
      else tip.textContent=family.value==='analyzer'?'连接后接收两条示例记录，可生成虚拟 TLP / DLLP 回环。':'发送 DMA 字节后，虚拟设备将原样返回。';
    }
    const intro=note('连接协议分析仪或带跟踪接口的端点。选择实现 digwriter.pcie/1 的程序，刷新设备后即可选择链路。');
    const browse=btn('选择程序…',null,SF.lab.handle(async()=>{
      const path=await SF.api.invoke('plugin:dialog|open',{options:{directory:false,multiple:false,title:'选择 PCIe 报文适配器'}});
      if(typeof path==='string'&&dlg.dialog.open){program.value=path;update();}
    }));
    extra.append(row(label(program),browse),label(args),note('刷新和连接会运行该程序。仅选择信任的本机适配器。'),label(manual),manualBox);
    pick.append(label(source),row(refresh,label(auto)),status,label(all),details);
    native.append(label(block),label(consent,'仅连续读取流通道，不访问 BAR、内存映射或配置空间。'));
    dlg.body.append(row(label(mode),location,models),intro,extra,pick,tip,native);
    mode.onchange=family.onchange=remote.onchange=manual.onchange=program.oninput=args.oninput=update;
    all.onchange=()=>render();source.onchange=()=>{consent.checked=false;describe();};
    auto.onchange=()=>{if(auto.checked)scan();};
    dlg.dialog.addEventListener('close',()=>{clearInterval(timer);release();},{once:true});
    dlg.show(mode);update();
    timer=setInterval(()=>{if(!dlg.dialog.open){clearInterval(timer);return;}if(auto.checked&&!dlg.confirm.disabled)scan();},2200);
  }
  function capabilities(s){
    const info=s.bridge?.info||s.endpoint;
    if(!info)throw Error('请先连接适配器');
    const dlg=modal('PCIe 能力 · '+info.device,{text:info.virtual?'虚拟设备 · 仅供离线和仿真核对':'适配器声明 · 需结合驱动和设备记录核验'});
    dlg.body.append(note(families[info.family]+' · '+String(info.driver||'未报告驱动')));
    for(const [key,label] of Object.entries(features)){
      const on=info.capabilities.includes(key);
      dlg.body.append(row(SF.lab.el('strong','',label),note(on?'已开放':'设备没有提供该能力',!on)));
    }
    dlg.body.append(note('每种能力单独验证。发送端确认不代表对端已收到报文。'));dlg.show();
  }
  function generate(s){
    const mode=field('包类型','tlp',[['tlp','TLP'],['dllp','DLLP']]);
    const data=field('待发送字节 · HEX','',null,{rows:3});
    const apply=field('已确认所选测试设备及对应链路允许发送',false,null,{type:'checkbox'});
    const dlg=modal('生成测试报文',{text:'仅供已授权的隔离测试环境使用。请单独核对发送设备和对端的实际记录。',apply:'确认发送',
      submit:async()=>{
        if(!apply.checked)throw Error('请确认目标设备与测试授权');
        const packet=SF.wire.unhex(data.value),check=SF.wire.parse(mode.value,packet);
        if(!packet.length||check.errors.length)throw Error(check.errors.join(' · ')||'请填写数据');
        if(!s.streaming||!s.bridge.can('generate'))throw Error('设备未连接或未提供发送能力');
        await s.bridge.generate(packet,mode.value);wb.status('生成器已接受请求，请复核两端记录');
      }});
    dlg.body.append(label(mode),label(data),label(apply));dlg.show(data);
  }
  SF.pcie={families,features,check,checkedList,virtual,external,stream,create,choose,capabilities,generate};
})(window.SF);
