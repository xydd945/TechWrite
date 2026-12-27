/* PCIe capabilities are negotiated per device. A DMA handle is never an
   implicit link analyzer or packet generator. Samples always carry provenance. */
(function(SF){
  'use strict';
  const {wb,project,modal,btn,row,label,field,note}=SF.lab;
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
    const can=k=>info?.capabilities.includes(k)??false;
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
        info=s.endpoint=hello;id=String(hello.device);
        await request('open',{inputOnly:true});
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
        const items=raw.records.map(r=>{
          if(!['dma','transaction','link','generator'].includes(r.channel)||!['rx','tx'].includes(r.direction))
            throw Error('无效记录来源或方向');
          if(!['tlp','dllp','raw'].includes(r.protocol)||r.channel==='link'&&r.protocol==='raw')throw Error('未知的记录层');
          const capability=r.channel==='link'?r.protocol:r.channel==='transaction'?'transactions':r.channel==='generator'?'generate':'dmaRead';
          requireFeature(capability);
          if(r.channel==='dma'&&r.protocol!=='raw')throw Error('DMA 字节不能标记为链路抓包');
          if(r.time!=null&&(typeof r.time!=='string'||!/^\d+$/.test(r.time)))throw Error('设备时间必须为纳秒字符串或空');
          return {kind:r.direction,channel:r.channel,protocol:r.protocol,time:r.time,data:r.data,link:({tlp:148,dllp:149,raw:147})[r.protocol]};
        });
        return {items,closed:!!raw.closed,pending:raw.pending||0};
      },
      async close(){
        if(!connection)return;
        closed=true;
        await connection.request('pcie.close',{id},{timeout:900}).catch(()=>{});
        await connection.close();
      }
    };
  }
  async function create(bridge,name){
    const s=new hub.Session('lab-pcie',name,{kind:'pcie'});
    s.bridge=bridge;
    await s.connect();return s;
  }
  function choose(){
    const mode=field('连接类型','virtual',[['virtual','虚拟设备'],['external','本地适配器']]);
    const family=field('设备系列','analyzer',Object.entries(families));
    const device=field('设备标识',''),program=field('适配器可执行文件','',null,{placeholder:'本机程序的绝对路径'});
    const args=field('命令行参数 · JSON 字符串数组','[]');
    const extra=SF.lab.el('div','device-form'),tip=note('');
    const dialog=modal('连接 PCIe 设备',{text:'独立协商 DMA、事务、链路采集与测试发送能力。虚拟模式只生成已知字节，不会访问驱动。',
      apply:'打开',submit:async()=>{
        if(mode.value==='virtual')return create(virtual(family.value),'模拟 · '+families[family.value]);
        let list;try{list=JSON.parse(args.value);}catch{}
        if(!program.value||!Array.isArray(list)||list.some(v=>typeof v!=='string'))throw Error('请指定信任的适配器和有效参数');
        return create(external({family:family.value,device:device.value,program:program.value,args:list}),device.value||families[family.value]);
      }});
    extra.append(label(device),label(program),label(args),note('只运行你信任的本机适配器。程序具有当前用户权限，连接后开始接收已授权的设备记录。'));
    mode.onchange=family.onchange=()=>{
      extra.hidden=mode.value!=='external';
      tip.textContent=!extra.hidden?'需要厂商驱动、相应许可和 digwriter.pcie/1 接口':
        family.value==='analyzer'?'模拟 TLP、DLLP 与测试回环':'仅模拟 DMA 收发，不提供链路记录';
    };
    mode.onchange();dialog.body.append(row(label(mode),label(family)),tip,extra);dialog.show(mode);
  }
  function capabilities(s){
    const info=s.bridge?.info;
    if(!info)throw Error('请先连接适配器');
    const dlg=modal('PCIe 能力 · '+info.device,{text:info.virtual?'虚拟设备 · 仅供离线和仿真核对':'适配器声明 · 需结合驱动和设备记录核验'});
    dlg.body.append(note(families[info.family]+' · '+String(info.driver||'未报告驱动')));
    for(const [key,label] of Object.entries(features)){
      const on=s.bridge.can(key);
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
  SF.pcie={families,features,check,virtual,external,create,choose,capabilities,generate};
})(window.SF);
