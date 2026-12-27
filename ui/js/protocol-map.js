/* Roles match one instance, bus prefix and width. Guesses are never installed
   automatically. Saved mappings retain their exact fully qualified signal keys. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).protocolMap=api;
})(globalThis,function(){
  'use strict';
  const catalog=new Map();
  // role[:width]?[=comma-separated aliases]. A star accepts any positive width.
  function add(id,title,spec,description=''){
    const roles=spec.split(/\s+/).filter(Boolean).map(token=>{
      const [lhs,synonyms]=token.split('='),optional=lhs.includes('?');
      const [name,size='1']=lhs.replace('?','').split(':');
      return {id:name,title:name.toUpperCase(),width:size==='*'?0:Number(size),optional,aliases:[name,...(synonyms?.split(',')||[])]};
    });
    catalog.set(id,{id,title,roles,description,input:'signals'});
  }
  const clock='clk=aclk,clock,axis_clk,adc_clk,clk_i reset_n?=rst_n,aresetn,resetn';
  const axi='awvalid? awready? awaddr:*? wvalid? wready? wdata:*? wstrb:*? bvalid? bready? bresp:2? arvalid? arready? araddr:*? rvalid? rready? rdata:*? rresp:2?';
  add('csr','CSR · 寄存器写入',clock+' wr=csr_wr,write,wen,wr_en addr:*=csr_addr,address,waddr data:*=csr_wdata,wdata,wr_data strb:*?=wstrb,byte_en','仅从明确的写入条件产生事务');
  add('axis','AXI4-Stream',clock+' tvalid tready tdata:* tkeep:*? tstrb:*? tlast? tid:*? tdest:*? tuser:*?');
  add('axil','AXI4-Lite',clock+' '+axi);
  add('axi','AXI4',clock+' '+axi+' awid:*? awlen:8? awsize:3? awburst:2? wlast? bid:*? arid:*? arlen:8? arsize:3? arburst:2? rlast? rid:*?');
  add('ahb','AHB-Lite','hclk=clk hresetn?=rst_n hsel? htrans:2 hready=hreadyout hwrite haddr:* hwdata:*? hrdata:*? hresp:*? hsize:3? hburst:3?');
  add('apb','APB','pclk=clk presetn?=rst_n psel=psel0 penable pready? pwrite paddr:* pwdata:*? prdata:*? pstrb:*? pslverr?');
  add('wishbone','Wishbone Classic','clk=clk_i,wb_clk_i rst?=rst_i,wb_rst_i cyc=cyc_o,cyc_i stb=stb_o,stb_i we=we_o,we_i ack=ack_i,ack_o adr:*=addr,adr_o,adr_i wdata:*?=dat_o,dat_w rdata:*?=dat_i,dat_r err?=err_i rty?=rty_i sel:*?=sel_o');
  add('uart','UART','line=rx,tx,rxd,txd,serial_in,serial_out','按波特率或每位刻度数取样');
  add('spi','SPI','sclk=sck,clk cs_n?=ss_n,csn,csb mosi?=sdo,dout miso?=sdi,din');
  add('qspi','QSPI','sclk=sck,clk cs_n?=ss_n,csn,csb io0=dq0,io_0 io1=dq1,io_1 io2=dq2,io_2 io3=dq3,io_3');
  add('i2c','I²C','scl sda');
  add('i2s','I²S','bclk=sck,bitclk ws=lrclk,lrck sd=sdin,sdout,sdata');
  add('onewire','1-Wire','dq=ow,onewire,one_wire');
  // These are clocked post-PHY records, not a wire-level link receiver.
  const stream=clock+' valid=tvalid,rxvalid data:*=tdata,rxdata ready?=tready,rxready last?=tlast,eop keep:*?=tkeep,byte_en';
  add('tlp','PCIe TLP · 接口字节',stream);
  add('dllp','PCIe DLLP · 接口字节',stream);
  add('usb','USB 2.0 · PID 起始字节',stream);
  add('jesd','JESD204B · 对齐样本',stream);
  add('can','CAN · 控制器记录',stream);
  add('canfd','CAN FD · 控制器记录',stream);
  for(const [id,title] of Object.entries({ethernet:'Ethernet II / VLAN',arp:'ARP',ipv4:'IPv4',ipv6:'IPv6',
    tcp:'TCP',udp:'UDP',icmp:'ICMP',icmp6:'ICMPv6',modbusRtu:'Modbus RTU',modbusTcp:'Modbus TCP'})){
    add(id,title,stream,'时钟同步接口字节。串口线路请选择 UART 并在第二层选择报文协议。');
  }
  add('bytes','自定义字节流',stream);
  for(const d of catalog.values())d.byteStream=d.roles.some(r=>r.id==='valid'&&r.aliases.includes('rxvalid'));
  const identity=info=>typeof info==='string'?catalog.get(info):info;
  const compatible=(role,sig)=>!!sig&&(!role.width||sig.bits===role.width);
  function problems(info,mapping,signals){
    const def=identity(info);
    if(!def)throw Error('找不到解码器');
    const map=signals instanceof Map?signals:new Map(signals.map(x=>[x.name,x]));
    const errors=[];
    for(const role of def.roles){
      const value=mapping[role.id];
      if(!value&&!role.optional)errors.push(role.title+' 未指定');
      else if(value&&!compatible(role,map.get(value)))errors.push(role.title+' 不存在或位宽不匹配');
    }
    if(def.id==='spi'&&!mapping.miso&&!mapping.mosi)errors.push('至少选择一条 SPI 数据线');
    if(['apb','ahb','wishbone'].includes(def.id)&&!def.roles.some(r=>/data$/.test(r.id)&&mapping[r.id]))errors.push('需要读或写数据');
    if(['axi','axil'].includes(def.id)){
      const write=['awvalid','awready','awaddr','wvalid','wready','wdata'],read=['arvalid','arready','araddr','rvalid','rready','rdata'];
      if(![write,read].some(keys=>keys.every(k=>mapping[k])))errors.push('需要完整的读或写通道');
      for(const keys of [write,read,['bvalid','bready']])if(keys.some(k=>mapping[k])&&!keys.every(k=>mapping[k]))errors.push(keys.filter(k=>!mapping[k]).join('、')+' 未绑定');
    }
    return errors;
  }
  function guess(info,signals){
    const def=identity(info);
    if(!def)throw Error('找不到解码器');
    const groups=new Map(),map=new Map(),sharedRoles=/^(?:clk|rst|reset_n|hclk|hresetn|pclk|presetn)$/;
    const aliases=def.roles.flatMap(r=>(r.aliases||[r.id]).map((word,i)=>({role:r,word:word.toLowerCase(),priority:i?1:2})))
      .sort((a,b)=>b.word.length-a.word.length);
    for(const sig of signals){
      map.set(sig.name,sig);
      const at=sig.name.lastIndexOf('.'),scope=at<0?'':sig.name.slice(0,at);
      const ref=sig.name.slice(at+1).replace(/\[\d+(?::\d+)?\]$/,'').toLowerCase();
      for(const {role,word,priority} of aliases){
        if(!compatible(role,sig))continue;
        const match=ref===word||ref.endsWith('_'+word);
        if(!match)continue;
        const prefix=ref.slice(0,ref.length-word.length).replace(/_$/,'');
        const group=def.roles.length===1?sig.name:[scope,prefix].filter(Boolean).join('.')||'$top';
        if(!groups.has(group))groups.set(group,{scope,prefix,group,roles:new Map()});
        const roles=groups.get(group).roles;
        if(!roles.has(role.id))roles.set(role.id,[]);
        roles.get(role.id).push({name:sig.name,priority});
        break;
      }
    }
    const result=[];
    for(const g of groups.values()){
      if([...g.roles.keys()].every(id=>sharedRoles.test(id)))continue;
      const mapping={},uncertain=[];
      for(const role of def.roles){
        let rows=g.roles.get(role.id);
        if(!rows?.length&&sharedRoles.test(role.id)){
          let scope=g.scope;
          while(true){
            rows=groups.get(scope||'$top')?.roles.get(role.id);
            // A reset at a parent scope can belong to another domain.
            // Only clock candidates may cross hierarchy boundaries.
            if(rows?.length||!scope||!role.id.endsWith('clk'))break;
            const dot=scope.lastIndexOf('.');scope=dot<0?'':scope.slice(0,dot);
          }
        }
        if(!rows?.length)continue;
        const best=Math.max(...rows.map(x=>x.priority)),hits=rows.filter(x=>x.priority===best);
        if(hits.length>1){uncertain.push(role.id);continue;}
        mapping[role.id]=hits[0].name;
      }
      const missing=problems(def,mapping,map);
      result.push({protocol:def.id,instance:g.group,mapping,missing,uncertain});
    }
    return result.sort((a,b)=>a.missing.length-b.missing.length||a.instance.localeCompare(b.instance,undefined,{numeric:true}));
  }
  function template(def,trace,candidate,options={}){
    def=identity(def);
    const errors=problems(def,candidate.mapping,trace.lookup);
    if(errors.length)throw Error(errors.join('，'));
    const keys={},widths={};
    for(const r of def.roles){
      const key=candidate.mapping[r.id];if(!key)continue;
      keys[r.id]=key;widths[r.id]=trace.lookup.get(key).bits;
    }
    const instance=String(candidate.instance||'').trim();
    if(!instance)throw Error('请为总线实例命名');
    return {protocol:def.id,instance,mapping:keys,widths,options};
  }
  function validate(bundle,defFor=identity){
    if(!bundle||bundle.format!=='digwriter.mapping/1'||!Array.isArray(bundle.items))throw Error('无效的信号映射模板');
    const used=new Set();
    for(const spec of bundle.items){
      const def=defFor(spec?.protocol);
      if(!def||!def.roles||typeof spec.instance!=='string'||!spec.instance.trim()||!spec.mapping||!spec.widths)throw Error('映射条目不完整或解码器未安装');
      const name=spec.protocol+'\0'+spec.instance;
      if(used.has(name))throw Error('重复的实例映射 '+spec.instance);
      used.add(name);
      const map=new Map();
      for(const [id,path] of Object.entries(spec.mapping)){
        if(typeof path!=='string'||!def.roles.some(r=>r.id===id)||!Number.isInteger(spec.widths[id])||spec.widths[id]<1)throw Error('信号角色无效 '+id);
        map.set(path,{bits:spec.widths[id]});
      }
      const errors=problems(def,spec.mapping,map);
      if(errors.length)throw Error(errors.join('，'));
    }
    return bundle.items;
  }
  function restore(spec,trace,def=identity(spec.protocol)){
    if(!def)return ['解码器未安装'];
    const issues=problems(def,spec.mapping,trace.lookup);
    for(const [id,path] of Object.entries(spec.mapping))if(trace.lookup.get(path)?.bits!==spec.widths?.[id])
      issues.push(id+' 的信号名或位宽已更改');
    return issues;
  }
  return {catalog,compatible,guess,problems,template,restore,validate};
});
