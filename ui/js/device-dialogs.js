/* Configuration is edited in a draft. Only the user's explicit confirmation
   can open a port, run a sequence or share data with a third-party decoder. */
(function(SF){
  'use strict';
  const {lab,wire,deviceData:D,deviceHub:hub}=SF;
  const {modal,label,field,el,note,handle,reason,options,btn,row,project}=lab;
  const num=(caption,value,min=0,max=0xffffffff)=>field(caption,value,null,{type:'number',min,max,step:1});
  const check=(caption,value=false)=>field(caption,value,null,{type:'checkbox'});
  const labeled=(...nodes)=>row(...nodes.map(node=>label(node)));
  const modes=[['hex','HEX'],['ascii','ASCII'],['utf8','UTF-8'],['fields','结构化字段']];
  const form=(...items)=>{const x=el('div','device-form');x.append(...items);return x;};
  const key=name=>'io.'+name+'.'+project();
  const refs=()=>SF.remote?.listSessions?.().filter(r=>r.connected&&r.mode==='agent')||[];
  const aliases=()=>lab.read(key('aliases'),[]);
  const valid=(...nodes)=>{for(const f of nodes)if(f.value===''||!f.checkValidity())throw Error('请检查 '+f.getAttribute('aria-label'));};
  function connect(id,kind){
    if(id==='lab-pcie')return SF.pcie.choose();
    const serial=id==='lab-serial',sources=refs(),scope=project();
    const types=serial?[['serial','物理串口'],['loop','虚拟串口 · Modbus 回环']]:
      [['capture','网卡抓包'],['udp','UDP 收发'],['client','TCP 客户端'],['server','TCP 服务端']];
    const mode=field('连接方式',kind||types[0][0],types);
    const remote=field('运行位置','',[['','本机'],...sources.map(s=>[s.sessionId,s.label])]);
    const alias=field('会话别名','',null,{placeholder:'可选，便于区分多台设备'});
    const ip=field('绑定地址','127.0.0.1',[['127.0.0.1','127.0.0.1 · 本机回环']]);
    const local=num('本地端口',0,0,65535),target=field('目标 IP 与端口','',null,{placeholder:'例如 192.168.1.10:9000'});
    const port=field('串口','',[]),baud=num('波特率',115200,1);
    const bits=field('数据位','8',['8','7','6','5']),stop=field('停止位','1',['1','2']);
    const parity=field('校验','none',[['none','无'],['even','偶校验'],['odd','奇校验']]);
    const flow=field('流控','none',[['none','无'],['hardware','RTS / CTS'],['software','XON / XOFF']]);
    const reconnect=check('断线后尝试重新连接同一端口');
    const serialPanel=form(labeled(port,baud),labeled(bits,stop,parity,flow),label(reconnect,'热插拔后请核对设备身份。RS-485 需使用能自动控制方向的适配器。'));
    const bindHelp=note('');
    function explain(){
      bindHelp.textContent=(ip.value==='0.0.0.0'||ip.value==='::'?'监听所有网卡，请确认网络访问范围。':
        ip.value==='::1'||ip.value.startsWith('127.')?'仅本机回环。接收开发板数据请选连接板卡的网卡。':'请让对端发往本机地址 '+ip.value+'。')+
        (local.value==='0'?'端口 0 会随机分配，连接后可查看实际端口。':'接收端口 '+local.value+'。');
    }
    local.oninput=ip.onchange=explain;explain();
    const bind=form(labeled(ip,local),bindHelp);
    const dest=form(label(target,'例如 127.0.0.1:9000，IPv6 地址使用方括号。UDP 可稍后填写。'));
    const driver=note(''),interfaces=el('div','device-interfaces');
    const backend=field('采集来源','',[]),backendRow=label(backend);
    const protocol=field('采集协议','all',[['all','全部可见报文'],['udp','UDP'],['tcp','TCP'],['icmp','ICMP / ICMPv6'],['arp','ARP']]);
    const testPort=num('端口（可选）','',1,65535),portField=label(testPort);
    testPort.placeholder='留空不限 · 匹配源或目标';
    const confirm=check('已获授权采集以下范围的报文'),summary=note(''),warning=note('',true);
    const component=el('div','io-npcap'),componentText=el('div'),componentTitle=el('strong'),componentHint=el('small');
    const setup=btn('安装 Npcap',null,enableDriver);
    componentText.append(componentTitle,componentHint);component.append(componentText,setup);
    componentHint.setAttribute('role','status');component.hidden=true;
    const advanced=el('details','io-capture-options'),range=el('summary');
    advanced.append(range,row(label(protocol),portField));
    const capture=form(component,backendRow,driver,interfaces,advanced,warning,label(confirm),summary);
    capture.classList.add('io-capture-form');summary.classList.add('io-capture-scope');
    let catalog=null,installing=false,installHint='';
    async function updateDriver(snapshot){
      const missing=!snapshot.interfaces.some(([key])=>key.startsWith('npcap:'));
      component.hidden=!!remote.value||snapshot.builtinLayer!=='ipv4'||!missing;
      if(component.hidden)return;
      componentTitle.textContent='启用完整网卡抓包';
      componentHint.textContent='检测 Npcap 组件…';setup.disabled=true;
      try{
        const state=await SF.api.invoke('npcap_component',{action:'status'});
        if(snapshot!==catalog||!dialog.dialog.open||remote.value)return;
        if(!state){component.hidden=true;return;}
        setup.hidden=state.installed;setup.disabled=installing||state.busy;
        componentTitle.textContent=state.installed?'Npcap 未返回可用网卡':'启用完整网卡抓包';
        const origin=state.source==='oem'?'使用内置的 OEM 组件':state.source==='cache'?'使用本机已校验的安装包':'从 Npcap 官方下载';
        componentHint.textContent=installHint||snapshot.npcapError||(state.installed?'请检查服务和驱动权限后刷新设备。':
          setup.disabled?'正在等待安装向导…':'可读取以太网、IPv6、ARP、回环和自定义帧。'+origin+'。');
      }catch(e){
        if(snapshot===catalog)componentHint.textContent=snapshot.npcapError||'无法检测 Npcap，请检查组件后刷新。';
      }
    }
    async function enableDriver(){
      if(installing||remote.value||mode.value!=='capture'||!dialog.dialog.open)return;
      installing=true;setup.disabled=true;confirm.checked=false;
      componentHint.textContent='请在系统确认窗口中继续。安装完成后会重新列出接口。';
      installHint='';
      try{
        const value=await SF.api.invoke('npcap_component',{action:'install'});
        installHint=value?.result==='installed'?'':value?.result==='restart'?'重启系统后可使用 Npcap。':'已取消安装，网卡未启用。';
      }catch(e){installHint=reason(e);}
      finally{
        installing=false;
        if(dialog.dialog.open&&!remote.value&&mode.value==='capture')await load(true);
        document.dispatchEvent(new CustomEvent('sf:npcap-refresh',{detail:dialog.dialog}));
      }
    }
    const provider=id=>id.startsWith('builtin:')?'native':id.startsWith('npcap:')?'npcap':'external';
    const canPort=()=>!['icmp','arp'].includes(protocol.value);
    const legacy=()=>!!remote.value&&catalog?.filterVersion!==2;
    function scopeChanged(){
      confirm.checked=false;
      portField.hidden=!canPort();
      testPort.placeholder=legacy()?'此远端版本必须指定端口':'留空不限 · 匹配源或目标';
      const builtin=backend.value==='native',ip=builtin&&catalog?.builtinLayer==='ipv4';
      protocol.options[0].text=ip?'全部 IPv4 报文':'全部可见帧';
      const full=protocol.value==='all'&&!testPort.value&&!testPort.validity.badInput;
      range.textContent=full?'采集过滤　·　关闭（'+(ip?'仅 IPv4':'全部帧')+'）':
        '采集过滤　·　'+protocol.selectedOptions[0].text+(canPort()&&testPort.value?' / '+testPort.value:'');
      if(legacy())advanced.open=true;
      const count=devices().length;
      const invalid=builtin&&catalog?.builtinError||ip&&protocol.value==='arp'&&'ARP 需要支持以太网帧的接口。'||
        legacy()&&(!['tcp','udp'].includes(protocol.value)||!testPort.value)&&'旧远端服务只支持 UDP 或 TCP 加指定端口，请更新工作区服务或填写条件。';
      warning.hidden=!invalid;warning.textContent=invalid||'';
      const layer=ip?'兼容模式 · 仅 IPv4，不含以太网帧头':backend.value==='npcap'?'Npcap · 网卡及本机回环':builtin?'内置 · 链路帧':'外部采集工具';
      driver.textContent=layer+' · '+interfaces.childElementCount+' 个接口';
      summary.textContent='已选 '+count+' 个接口　·　'+(protocol.selectedOptions[0]?.text||'')+
        (canPort()?(testPort.value?'　·　'+(protocol.value==='all'?'TCP / UDP ':'')+'端口 '+testPort.value:'　·　不限端口'):'');
      tip.textContent=ip?'需要链路帧或本机回环时请选择 Npcap。':
        '默认保留所选网卡交付的每种帧。抓包后在列表中过滤，不会丢弃原始记录。';
    }
    function showInterfaces(keep=new Set()){
      const rows=(catalog?.interfaces||[]).filter(([id])=>provider(id)===backend.value);
      interfaces.replaceChildren(...rows.map(([id,name])=>{
        const input=check(name);input.value=id;input.checked=keep.has(id);return label(input);
      }));
      scopeChanged();
      if(!rows.length)driver.textContent='没有可用的采集接口，请检查网卡和权限后刷新。';
    }
    interfaces.onchange=protocol.onchange=testPort.oninput=scopeChanged;
    backend.onchange=()=>showInterfaces();
    const tip=note(''),refresh=btn('刷新设备',null,()=>load(true));
    const devices=()=>interfaces.querySelectorAll('input:checked');
    let token=0,latest='',loading=false;
    const dialog=modal(serial?'新建串口会话':'新建网络会话',{wide:true,apply:'连接',submit:async()=>{
      if(scope!==project())throw Error('工作区已切换，请重新确认');
      const kind=mode.value,cfg={kind};
      const destName=sources.find(s=>s.sessionId===remote.value)?.label||'local';
      if(remote.value&&!refs().some(s=>s.sessionId===remote.value))throw Error('远端工作区已断开');
      if(kind==='serial'){
        valid(port,baud);
        Object.assign(cfg,{port:port.value,baud:+baud.value,dataBits:+bits.value,stopBits:+stop.value,parity:parity.value,
          flow:flow.value,reconnect:reconnect.checked});
      }else if(kind==='capture'){
        if(!catalog)throw Error('请先刷新采集接口');
        if(!warning.hidden)return false;
        if(canPort()&&(testPort.value!==''||testPort.validity.badInput)){
          if(!testPort.checkValidity())advanced.open=true;
          valid(testPort);
        }
        if(!devices().length||!confirm.checked)throw Error('请先选择接口并确认授权');
        const portNumber=canPort()?Number(testPort.value):0;
        Object.assign(cfg,{interfaces:[...devices()].map(input=>input.value),captureProtocol:protocol.value,
          capturePort:portNumber,captureAllPorts:!portNumber,consent:true});
      }else if(kind!=='loop'){
        if(kind!=='client'){
          valid(ip,local);cfg.bind=(ip.value.includes(':')?'['+ip.value+']':ip.value)+':'+local.value;
        }
        if(kind!=='server')cfg.target=target.value.trim();
        if(kind==='client'&&!cfg.target)throw Error('请指定 TCP 服务端的 IP 和端口');
      }
      const name=alias.value.trim()||cfg.port||(kind==='client'?cfg.target:types.find(x=>x[0]===kind)[1]);
      const s=new hub.Session(id,name,cfg,remote.value);
      s.hostLabel=destName;
      try{await s.connect();}
      catch(e){await s.dispose();throw e;}
      if(kind==='serial'&&alias.value.trim()){
        const next=aliases().filter(o=>o.port!==port.value||o.host!==destName);
        lab.save(key('aliases'),[...next,{port:port.value,host:destName,name}]);
      }
    }});
    port.onchange=()=>{
      const from=sources.find(s=>s.sessionId===remote.value)?.label||'local';
      alias.value=aliases().find(a=>a.port===port.value&&a.host===from)?.name||'';
    };
    async function load(force=false){
      const t=++token;
      const type=mode.value;
      if(!serial){
        dialog.confirm.textContent=({udp:'绑定并接收',server:'开始监听',client:'连接',capture:'开始采集'})[type];
        target.placeholder=type==='udp'?'仅接收时留空':'服务端 IP:端口';
      }
      bind.hidden=!['server','udp'].includes(type);dest.hidden=!['client','udp'].includes(type);
      serialPanel.hidden=type!=='serial';capture.hidden=type!=='capture';
      refresh.hidden=type==='client'||type==='loop';
      if(force||type!=='capture')tip.textContent=type==='loop'?'不访问物理设备。功能码 03 和 06 模拟寄存器，其余字节原样返回。':'';
      if(refresh.hidden){loading=false;return;}
      if(force){latest='';confirm.checked=false;catalog=null;port.replaceChildren();interfaces.replaceChildren();
        component.hidden=backendRow.hidden=warning.hidden=true;driver.textContent='正在列出可用网卡…';summary.textContent='';}
      loading=true;
      try{
        const result=await hub.request(remote.value,type==='serial'?'ports':type==='capture'?'captureInterfaces':'interfaces');
        if(t!==token||!dialog.dialog.isConnected)return;
        const sig=JSON.stringify(result);
        if(type==='serial'){
          tip.textContent=result.length?'设备列表将自动更新':'未发现串口，可插入设备或选择虚拟串口';
          if(latest!==sig){
            const before=port.value;
            options(port,result.map(p=>[p.port,p.port+(p.usb?.name?' · '+p.usb.name:'')]));
            if(port.value!==before)port.onchange();
          }
        }else if(type==='capture'){
          if(sig===latest)return;
          const keep=new Set([...devices()].map(d=>d.value));
          if(!Array.isArray(result?.interfaces))throw Error('工作区服务不支持网卡枚举，请检查服务版本');
          catalog=result;
          const sources=[['npcap','Npcap · 链路帧与回环'],['external','dumpcap / tcpdump'],['native',result.driver||'内置抓包']];
          if(result.builtinLayer==='ethernet'&&!result.builtinError)sources.unshift(sources.pop());
          const available=sources.filter(([key])=>result.interfaces.some(([id])=>provider(id)===key));
          options(backend,available,force?'':backend.value);backendRow.hidden=available.length<2;
          delete tip.dataset.error;
          showInterfaces(keep);
          updateDriver(result);
        }else{
          if(sig===latest)return;
          const seen=new Set(['127.0.0.1','0.0.0.0','::']),prior=ip.value;
          options(ip,[['127.0.0.1','127.0.0.1 · 仅本机'],['0.0.0.0','0.0.0.0 · 全部 IPv4 网卡'],
            ...result.filter(v=>!seen.has(v.ip)&&seen.add(v.ip)).map(v=>[v.ip,v.ip+' · '+v.name]),['::','[::] · 全部 IPv6 网卡']]);
          explain();
          if(prior&&prior!==ip.value){ip.selectedIndex=-1;bindHelp.textContent='原网卡已移除，请重新选择监听地址';}
          tip.textContent=type==='udp'?'目标地址仅用于发送。接收端口由本地端口决定。':'服务端等待客户端连接后可以回复。';
        }
        latest=sig;
      }catch(e){if(t===token){latest='';tip.textContent=reason(e);tip.dataset.error='true';port.replaceChildren();interfaces.replaceChildren();
        if(type==='capture'){catalog=null;confirm.checked=false;driver.textContent='网卡枚举失败';summary.textContent='';}}}
      finally{if(t===token)loading=false;}
    }
    mode.onchange=remote.onchange=()=>{delete tip.dataset.error;tip.textContent='';load(true);};
    const top=labeled(remote,mode);
    dialog.body.append(top,bind,dest,serialPanel,capture,label(alias),row(refresh,tip));
    dialog.show(mode);load(true);
    const watcher=setInterval(()=>{
      if(!loading&&!installing&&dialog.dialog.open&&!dialog.confirm.disabled&&['serial','udp','server','capture'].includes(mode.value))load();
    },2200);
    const refreshLocal=e=>{if(e.detail!==dialog.dialog&&!remote.value&&mode.value==='capture')load(true);};
    document.addEventListener('sf:npcap-refresh',refreshLocal);
    dialog.dialog.addEventListener('close',()=>{document.removeEventListener('sf:npcap-refresh',refreshLocal);token++;clearInterval(watcher);},{once:true});
  }
  function decode(s){
    const spec=s.spec,fr=spec.framing||{};
    const types=[['auto','按链路识别'],...SF.protocol.catalog('bytes').filter(p=>p.id!=='fields').map(p=>[p.id,p.title])];
    const schemas=SF.protocolSetup.schemas();
    if(spec.settings?.title&&!schemas.some(schema=>schema.title===spec.settings.title))schemas.unshift(spec.settings);
    if(!schemas.some(schema=>schema.title===SF.samples.adcSchema.title))schemas.push(SF.samples.adcSchema);
    const choices=schemas.map((x,i)=>['schema.'+i,'自定义 · '+x.title]);
    const idFor=(k,v)=>k==='fields'?'schema.'+schemas.findIndex(x=>x.title===v?.title):k;
    const parser=field('字节解析器',idFor(spec.parser,spec.settings),[...types,...choices]);
    const next=field('继续解析载荷',idFor(spec.payloadParser,spec.payloadSettings)||'',[['','关闭'],...types.slice(1),...choices]);
    const mode=field('分帧方式',fr.mode||'packet',[['packet','逐条记录'],['fixed','固定长度'],['tail','帧头与帧尾'],['length','长度字段'],['modbusRtu','Modbus RTU 主站'],['modbusTcp','Modbus TCP']]);
    const head=field('帧头 HEX',fr.head||''),tail=field('帧尾 HEX',fr.tail||''),size=num('总字节数',fr.size||8,1);
    const offset=num('长度字段偏移',fr.offset||0),width=num('字段字节数',fr.width||1,1,4),add=num('长度附加量',fr.extra||0,-2147483648);
    const little=check('小端长度',fr.little),crc=check('校验 Modbus CRC16',fr.crc);
    const length=form(labeled(offset,width,add),label(little));
    const headTail=labeled(head,tail),fixed=label(size);
    const seq=check('检查序号连续性',!!spec.sequence),seqAt=num('序号偏移',spec.sequence?.offset||0);
    const seqWidth=field('序号宽度',String(spec.sequence?.size||2),[['1','8 bit'],['2','16 bit'],['4','32 bit']]);
    const start=check('相对有效载荷',spec.sequence?.payload??true),le=check('小端序号',spec.sequence?.little);
    const seqBox=form(labeled(seqAt,seqWidth),labeled(start,le));
    const warning=note('选择插件后，点击报文详情中的运行按钮才会传递该条数据。');
    const dlg=modal('解析与分帧',{wide:true,text:'从原始字节重新生成视图。输入和输出分开组帧，原始记录不变。',apply:'应用',submit:()=>{
      const resolve=id=>id.startsWith('schema.')?['fields',schemas[Number(id.slice(7))]]:[id,null];
      const [id,settings]=resolve(parser.value),[payloadParser,payloadSettings]=resolve(next.value);
      if(id.startsWith('plugin.')&&payloadParser)throw Error('请选择一个插件作为解析链的最后一级');
      const framing={mode:mode.value,head:head.value,tail:tail.value,size:+size.value,offset:+offset.value,width:+width.value,extra:+add.value,little:little.checked,crc:crc.checked};
      if(framing.mode==='packet'){framing.head='';framing.tail='';}
      return s.change({parser:id,settings,payloadParser,payloadSettings,framing,
        sequence:seq.checked?{offset:+seqAt.value,size:+seqWidth.value,payload:start.checked,little:le.checked}:null});
    }});
    function refresh(){
      seqBox.hidden=!seq.checked;fixed.hidden=mode.value!=='fixed';
      headTail.hidden=!['fixed','length','tail'].includes(mode.value);length.hidden=mode.value!=='length';
      warning.hidden=![parser.value,next.value].some(id=>id.startsWith('plugin.'));
    }
    parser.onchange=()=>{
      const id=parser.value;
      if(id.startsWith('schema.')){
        const schema=schemas[+id.slice(7)];
        mode.value='fixed';size.value=schema.frameBytes;head.value=schema.prefix||'';tail.value='';
      }else if(id==='modbusRtu'||id==='modbusTcp')mode.value=id;
      refresh();
    };
    next.onchange=mode.onchange=seq.onchange=refresh;
    dlg.body.append(labeled(parser,next),warning,row(label(mode),fixed,label(crc)),headTail,length,label(seq),seqBox,
      row(btn('设计字段…',null,()=>SF.protocolSetup.fields(def=>{
        const index=schemas.push(def)-1;parser.add(new Option(def.title,'schema.'+index));parser.value='schema.'+index;parser.onchange();
      })),btn('安装脚本解析器…',null,()=>SF.protocolSetup.script(id=>{
        parser.add(new Option(id,id));parser.value=id;refresh();
      }))));
    refresh();dlg.show(parser);
  }
  function modbus(s,compose){
    const unit=num('从机号',1,1,247),fn=field('功能码','3',[['3','03 读保持寄存器'],['4','04 读输入寄存器'],['6','06 写单个寄存器']]);
    const address=num('起始地址',0,0,65535),value=num('数量或写入值',1,0,65535);
    const link=field('传输格式',hub.serialTypes.has(s.kind)?'rtu':'tcp',[['rtu','RTU'],['tcp','TCP']]);
    const sequence=num('事务编号',1,0,65535);
    const dlg=modal('生成寄存器报文',{text:'只填入发送区。确认设备和写入内容后再点击发送。',apply:'填入发送区',submit(){
      valid(unit,address,value,sequence);
      compose(wire.hex(D.modbus(+unit.value,+fn.value,+address.value,+value.value,link.value,+sequence.value)),'hex');
    }});
    dlg.body.append(labeled(unit,fn),labeled(address,value),labeled(link,sequence));dlg.show(address);
  }
  function library(s,compose,value,mode){
    const slot=key('templates'),templates=lab.read(slot,[]);
    const name=field('当前报文名称',''),list=el('div','device-library');
    const dlg=modal('报文模板与历史',{wide:true,text:'发送历史只保存在当前会话。命名后主动保存的模板保存在本机，请勿保存凭据。'});
    function render(){
      list.replaceChildren();
      const use=(v,m)=>{compose(v,m);dlg.close();};
      for(const [i,t] of templates.entries()){
        list.append(row(btn(t.name,null,()=>use(t.value,t.mode)),el('code','',t.value.slice(0,72)),btn('移除','close',()=>{
          templates.splice(i,1);lab.save(slot,templates);render();
        })));
      }
      if(s.history.length)list.append(el('strong','','最近发送'));
      for(const bytes of s.history)list.append(btn(wire.hex(bytes.subarray(0,48))+(bytes.length>48?'…':''),null,()=>use(wire.hex(bytes),'hex')));
      if(!list.childElementCount)list.append(note('还没有保存模板或发送报文'));
    }
    dlg.body.append(row(label(name),btn('保存当前报文',null,handle(()=>{
      const title=name.value.trim();
      if(!title||!value)throw Error('请填写名称和报文');
      D.encode(value,mode);
      const i=templates.findIndex(t=>t.name===title);
      if(i>=0)throw Error('名称已存在，请另取一个名称');
      templates.unshift({name:title,value,mode});
      if(!lab.save(slot,templates))templates.shift();
      render();name.value='';
    }))),list);
    render();dlg.show(name);
  }
  function sequence(s,text,mode){
    const repeat=num('循环次数',1,0),delay=num('步骤间隔 ms',250,0,2147483647);
    const sample=s.kind==='loop'&&!text?[{label:'读取地址 0',send:'01 03 00 00 00 01 84 0A',expect:'01 03 02 00 00 B8 44',crc:true}]:
      [{label:'步骤 1',send:text,mode,expect:'',timeout:1000}];
    const editor=field('指令组 · JSON',s.plan||JSON.stringify(sample,null,2),null,{rows:8,spellcheck:false});
    const dlg=modal('定时发送与自动测试',{wide:true,apply:'开始序列',text:'每一步填写 send。expect 留空只发送，* 接受下一帧，也可以填入应答 HEX。crc 为 true 时检查 Modbus CRC16。循环次数为 0 时持续发送，使用面板停止按钮结束。',submit(){
      valid(repeat,delay);
      const steps=JSON.parse(editor.value);
      if(!Array.isArray(steps)||!steps.length)throw Error('指令组不能为空');
      s.plan=editor.value;
      handle(async()=>{
        try{await s.sequence(steps.map(q=>({...q,delay:q.delay??+delay.value})),+repeat.value);}
        finally{if(s.registered)SF.workbench.status(s.name+' · 已完成 '+s.report.length+' 步，可查看测试报告');}
      },err=>{if(err.name!=='AbortError')SF.toast(reason(err));})();
    }});
    dlg.body.append(labeled(repeat,delay),label(editor),
      row(btn('选取指令组…',null,()=>lab.file('.json',async file=>{editor.value=await file.text();})),
        btn('导出指令组',null,()=>lab.download('sequence.json',editor.value,'application/json'))));
    if(s.kind==='loop')dlg.body.append(btn('填入正常、校验失败与超时示例',null,()=>{
      editor.value=JSON.stringify(['ok','crc','timeout'].map(fault=>({label:fault,send:'01 03 00 00 00 01 84 0A',
        expect:'01 03 02 00 00 B8 44',crc:true,fault,timeout:400})),null,2);
    }));
    dlg.show(editor);
  }
  function report(s){
    const map={sent:'已发送',pass:'通过',crc:'校验失败',timeout:'超时',mismatch:'应答不符',failed:'发送失败',cancelled:'已取消'};
    const data=s.report.slice(),list=el('div','device-report');
    const dlg=modal('指令组报告',{wide:true,text:s.name+' · '+data.length+' 步 · '+data.filter(x=>x.status==='pass').length+' 次应答通过'});
    const table=lab.virtual(list,i=>{
      const r=data[i],button=btn('记录 '+(r.record||'—'),null,()=>{s.select(r.record-1);dlg.close();});
      button.disabled=!r.record||s.reportRevision!==s.spec;
      const state=note(map[r.status]||r.status,!['sent','pass'].includes(r.status));state.title=r.error||'';
      return row(el('span','',r.iteration+'.'+r.step+' '+r.title),state,el('code','',r.ms.toFixed(2)+' ms'),button);
    },36);
    dlg.body.append(list,btn('导出 JSON 报告',null,()=>lab.download('device-report.json',JSON.stringify(data,null,2),'application/json')));
    dlg.dialog.addEventListener('close',()=>table.dispose());dlg.show();table.set(data.length);
  }
  function channels(s){
    const fieldset=el('div','device-channels'),list=[];
    const sampleRate=num('真实采样率 Hz',s.rate||10000,0.0001,1e15);sampleRate.step='any';
    const direction=field('取样方向',s.channelDirection||'rx',[['rx','接收'],['tx','发送'],['','全部']]);
    const dlg=modal('通道与采样',{wide:true,text:'按记录顺序从每帧取一个样本。频率轴使用真实采样率。跳号时请核对是否仍可视为连续采样。',apply:'显示通道',submit(){
      valid(sampleRate);
      if(!list.length)throw Error('请添加通道');
      const specs=list.map(r=>{valid(r.name,r.offset);return {name:r.name.value.trim(),offset:+r.offset.value,size:+r.size.value,little:r.little.checked,signed:r.signed.checked,payload:r.payload.checked};});
      if(specs.some(r=>!r.name)||new Set(specs.map(x=>x.name)).size!==specs.length)throw Error('通道名称不能为空或重复');
      s.channels=specs;s.rate=+sampleRate.value;s.channelDirection=direction.value;s.showPlot=true;
      SF.devicePanels.refresh(s.panel);
    }});
    function add(p={}){
      const name=field('通道名称',p.name||'CH'+list.length),offset=num('字节偏移',p.offset||0);
      const size=field('位宽',String(p.size||2),[['1','8'],['2','16'],['3','24'],['4','32']]);
      const little=check('小端',p.little),signed=check('有符号',p.signed??true),payload=check('相对载荷',p.payload??true);
      const record={name,offset,size,little,signed,payload};list.push(record);
      const remove=btn('删除通道','close',()=>{node.remove();list.splice(list.indexOf(record),1);});
      const flags=row(label(little),label(signed),label(payload),remove);
      const node=row(label(name),label(offset),label(size),flags);
      fieldset.append(node);
    }
    (s.channels?.length?s.channels:[{}]).forEach(add);
    dlg.body.append(labeled(sampleRate,direction),fieldset,btn('添加通道',null,()=>add()));dlg.show(sampleRate);
  }
  function metrics(s){
    const info=s.metrics.summary(),dlg=modal('通信统计',{wide:true,text:'统计当前全部解析记录。间隔按记录的原始时间计算，TCP 接收块不代表链路包。'});
    const list=el('dl','wb-props'),entries=[['记录数',info.packets],['有效字节',info.bytes],['发 / 收',info.tx+' / '+info.rx],
      ['平均吞吐率',info.bps==null?'—':(info.bps/1e6).toPrecision(5)+' Mbit/s'],['平均记录速率',info.pps==null?'—':info.pps.toFixed(1)+' /s'],
      ['最短 / 最长间隔',(info.minGap??'—')+' / '+(info.maxGap??'—')+' ns'],['解析异常',info.errors],
      ['序号缺失 / 重复 / 乱序',s.spec.sequence?[info.missing,info.repeated,info.backwards].join(' / '):'解析设置中可开启序号检查']];
    for(const [label,v]of entries)list.append(el('dt','',label),el('dd','',v));
    dlg.body.append(list,el('strong','','长度分布 · 字节 × 条数'),note(info.lengths.slice(0,64).map(([n,v])=>n+' × '+v).join('，')||'无'));
    if(info.gaps.length){
      const gap=info.gaps[0];
      dlg.body.append(btn('定位首处缺口 · 预期 '+gap.expected+'，收到 '+gap.value,null,()=>{dlg.close();s.select(gap.index);}));
    }
    dlg.body.append(btn('导出全部统计',null,()=>lab.download('statistics.json',JSON.stringify(info,null,2),'application/json')));dlg.show();
  }
  function exportLog(s){
    const format=field('格式','pcapng',[['pcapng','PCAPNG · 时间、接口和方向'],['pcap','PCAP · 单一链路类型']]);
    const dlg=modal('导出原始记录',{text:'导出本次会话的全部原始字节。PCAP 不能保存收发方向和接口名称。套接字负载保留为用户数据，不伪造链路头。',apply:'导出',submit:async()=>{
      const blob=await s.exportFile(format.value);lab.download('capture.'+format.value,blob);
    }});
    dlg.body.append(label(format));dlg.show(format);
  }
  function replay(s){
    const speed=field('播放速度','1',[['0.25','0.25×'],['1','1×'],['4','4×'],['20','20×'],['100','100×']]);
    const dlg=modal('离线回放',{text:'按原始记录的相对时间回放。不向网络、端口或设备发送任何字节。',apply:'回放',submit(){
      s.paused=false;handle(()=>s.replayLog(+speed.value),e=>{if(e.name!=='AbortError')SF.toast(reason(e));})();
    }});
    dlg.body.append(label(speed));dlg.show(speed);
  }
  SF.deviceDialogs={connect,decode,modbus,library,modes,sequence,report,metrics,channels,exportLog,replay};
})(window.SF);
