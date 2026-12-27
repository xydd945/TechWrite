/* Deterministic, generated teaching captures. Never sourced from a live
   device, a private project or an implicit network connection. */
(function(root,factory){
  const node=typeof module==='object'&&module.exports;
  const api=node?factory(require('./trace-data')):factory(root.SF.traceData);
  if(node)module.exports=api;else root.SF.samples=api;
})(globalThis,function(td){
  'use strict';
  const registers=[
    {name:'CAP_CTRL',address:0,fields:[{name:'enable',lsb:0,width:1},{name:'source',lsb:1,width:2}],source:{module:'atlas_csr',name:'CAP_CTRL'}},
    {name:'IRQ_MASK',address:64,fields:[{name:'irq_enable',lsb:0,width:1}],source:{module:'atlas_csr',name:'IRQ_MASK'}}
  ];
  const adcSchema={title:'Atlas ADC',prefix:'A5',frameBytes:5,check:'xor',fields:[
    {name:'sequence',type:'uint',offset:1,length:1},{name:'sample',type:'int',offset:2,length:2}]};
  const uartBytes=[0xa5,0x11,0xff,0x80,0xcb,0xa5,0x12,0,0x20,0x96];
  const options={seconds:1e-9,unit:'1ns'};
  function wrap(data,name){
    return {...data,name:'模拟 · '+name,origin:'synthetic'};
  }
  function clocked(steps,widths,clk='clk',scope='top',stride=10){
    const rows=[{t:0,...Object.fromEntries(Object.keys(widths).map(k=>[k,0])),[clk]:0}];
    for(let i=0;i<steps.length;i++){
      const t=(i+1)*stride;
      rows.push({t:t-1,...steps[i]},{t,[clk]:1},{t:t+Math.floor(stride/2),[clk]:0});
    }
    return td.series(rows,{[clk]:1,...widths},{...options,scope});
  }
  function atlas(){
    const steps=Array.from({length:40},(_,i)=>{
      const t=(i+1)*10,write=t===120||t===160||t===220;
      return {rst_n:t>=30?1:0,csr_wr:+write,csr_addr:t===160?64:0,csr_wdata:write?t===120?5:t===160?1:3:0,
        adc_valid:+(i%4!==0),adc_data:100+i,enable:+(t>120),source:t>220?1:t>120?2:0};
    });
    const data=clocked(steps,{rst_n:1,csr_wr:1,csr_addr:13,csr_wdata:32,adc_valid:1,adc_data:16,enable:1,source:2},'adc_clk','atlas_top');
    const gate=[[0,0]];
    for(const t of [30,40,70,110,120,130,160,170,200,240,300,340])gate.push([t,1],[t+5,0]);
    data.signals.push(td.net('atlas_top.gated_clk',1,gate));
    for(const lane of [0,1]){
      const stream=clocked(steps.map((s,i)=>({tvalid:+(i>0&&i%5!==0),tready:+((i+lane)%3!==0),
        tdata:i+lane*256,tlast:+(i%8===7)})),{tvalid:1,tready:1,tdata:16,tlast:1},'aclk','atlas_top.u_stream'+lane);
      data.signals.push(...stream.signals);
    }
    data.signals.push(td.net('atlas_top.u_lane.state',2,[[0,0],[120,1],[220,2],[260,0],[320,3],[340,'x'],[350,0]]),
      td.net('atlas_top.ram[0]',8,[[0,'x'],[120,5],[220,3]]),
      td.net('atlas_top.ram[1]',8,[[0,'z'],[160,1]]),
      td.net('atlas_top.iq',128,[[0,0],[100,0x00800070006000500040003000200010n],[200,0x08000700060005000400030002000100n]],
        {dimensions:[[3,0],[1,0],[15,0]]}));
    data.times=Float64Array.from(td.changes(data.signals));
    return wrap(data,'Atlas · 寄存器与双通道');
  }
  function uart(bytes=uartBytes,invalid=-1){
    let t=50;
    const rows=[{t:0,rx:1}];
    for(const [i,v] of bytes.entries()){
      rows.push({t,rx:0});t+=10;
      for(let b=0;b<8;b++){rows.push({t,rx:(v>>b)&1});t+=10;}
      rows.push({t,rx:i===invalid?0:1},{t:t+10,rx:1});t+=20;
    }
    rows.push({t,rx:1});
    return wrap(td.series(rows,{rx:1},{...options,scope:'board.uart'}),'UART · 正确帧与校验错误');
  }
  function bus(id){
    if(id==='atlas'||id==='csr'||id==='axis')return atlas();
    if(id==='uart')return uart();
    if(id==='apb')return wrap(clocked([
      {psel:1,paddr:12,pwdata:5,pwrite:1},{penable:1},{pready:1},{penable:0,pwrite:0,paddr:16},{penable:1,prdata:66,pslverr:1}
    ],{psel:1,paddr:16,pwdata:32,pwrite:1,penable:1,pready:1,prdata:32,pslverr:1},'pclk'),'APB · 等待与错误');
    if(id==='ahb')return wrap(clocked([
      {htrans:2,hready:1,haddr:16,hwrite:1},{hready:0,hwdata:5},{hready:1,haddr:20,hwrite:0},
      {htrans:0,hrdata:82}
    ],{hready:1,htrans:2,haddr:32,hwrite:1,hrdata:32,hwdata:32},'hclk'),'AHB · 地址与数据流水');
    if(id==='wishbone')return wrap(clocked([
      {cyc:1,stb:1,we:1,adr:16,wdata:77},{ack:1},{we:0,adr:32,rdata:16},{cyc:0,stb:0,ack:0}
    ],{cyc:1,stb:1,we:1,adr:8,wdata:16,rdata:16,ack:1}),'Wishbone · 连续传输');
    if(id==='axi'||id==='axil'){
      const all=id==='axi';
      const widths={awvalid:1,awready:1,awaddr:32,wdata:32,wvalid:1,wready:1,bresp:2,bvalid:1,bready:1,
        araddr:32,arvalid:1,arready:1,rdata:32,rvalid:1,rready:1,rresp:2};
      if(all)Object.assign(widths,{awsize:3,awlen:8,awid:4,awburst:2,wlast:1,bid:4,arid:4,rid:4,rlast:1,arlen:8,arsize:3,arburst:2});
      const steps=[
        {wvalid:1,wready:1,wdata:5,awready:1,arvalid:1,arready:1,araddr:0x100,arid:1,arlen:0,arsize:2,arburst:1},
        {wvalid:0,awvalid:1,awaddr:0x40,awid:3,awsize:2,awlen:1,awburst:1,arvalid:+all,arid:2,araddr:0x200},
        {awvalid:0,wvalid:+all,wdata:9,wlast:1,arvalid:0,rvalid:1,rready:1,rdata:7,rid:all?2:1,rlast:1},
        {wvalid:0,bvalid:1,bready:1,bid:3,rvalid:+all,rdata:99,rid:1},
        {bvalid:0,rvalid:0}
      ];
      return wrap(clocked(steps,widths,'aclk'),all?'AXI4 · 先数据后地址和读 ID 交织':'AXI4-Lite · 独立读写');
    }
    if(id==='spi'||id==='qspi'){
      const quad=id==='qspi',values=[];
      for(let bit=7;bit>=0;bit-=quad?4:1){
        if(quad)values.push({cs_n:0,...Object.fromEntries([0,1,2,3].map(i=>['io'+i,(0xa5>>(bit-3+i))&1]))});
        else values.push({mosi:(0x53>>bit)&1,miso:(0xca>>bit)&1,cs_n:0});
      }
      return wrap(clocked(values,quad?{cs_n:1,io0:1,io1:1,io2:1,io3:1}:{mosi:1,miso:1,cs_n:1},'sclk'),id.toUpperCase());
    }
    if(id==='i2c'){
      const rows=[{t:0,scl:1,sda:1},{t:4,sda:0}];
      let t=10;
      for(const bit of '101000000001000010'){
        rows.push({t,scl:0},{t:t+2,sda:+bit},{t:t+5,scl:1});t+=10;
      }
      rows.push({t,scl:0,sda:0},{t:t+4,scl:1},{t:t+8,sda:1});
      return wrap(td.series(rows,{scl:1,sda:1},{...options,scope:'top'}),'I²C · 写 0x21');
    }
    if(id==='i2s'){
      const stream=[{ws:1,sd:0}];
      for(const [index,v] of [0xfffe,0x1234].entries())for(let i=15;i>=0;i--)stream.push({ws:i>0?1-index:index,sd:(v>>i)&1});
      return wrap(clocked(stream,{ws:1,sd:1},'bclk'),'I²S · 左右声道');
    }
    if(id==='onewire'){
      const rows=[{t:0,dq:1},{t:10,dq:0},{t:510,dq:1},{t:535,dq:0},{t:665,dq:1}];
      for(let i=0;i<8;i++){
        const t=720+i*70;
        rows.push({t,dq:0},{t:t+((0x33>>i)&1?5:60),dq:1});
      }
      return wrap(td.series(rows,{dq:1},{unit:'1us',seconds:1e-6,scope:'top'}),'1-Wire · 复位和读 ROM 命令');
    }
    throw Error('没有此示例 '+id);
  }
  function packet(input,name='接口记录'){
    const octets=Array.from(input),steps=[];
    for(let i=0;i<octets.length;i++){
      const beat={valid:1,ready:1,data:octets[i],last:+(i===octets.length-1)};
      if(i%3===1)steps.push({...beat,ready:0});
      steps.push(beat);
    }
    return wrap(clocked(steps,{valid:1,ready:1,data:8,last:1},'clk','top.rx'),name);
  }
  function vcd(data){
    const unit=/^(\d+)(\w+)$/.exec(data.unit);
    const text=['$comment DigWriter synthetic test only $end','$timescale '+(unit?unit[1]+' '+unit[2]:'1 ns')+' $end'];
    const changes=new Map();
    let last=[];
    for(const [i,s] of data.signals.entries()){
      const path=s.name.split('.'),name=path.pop(),token='s'+i;
      let common=0;
      while(common<path.length&&last[common]===path[common])common++;
      for(let n=last.length;n>common;n--)text.push('$upscope $end');
      for(const scope of path.slice(common))text.push('$scope module '+scope+' $end');
      last=path;
      const dims=(s.dimensions||[]).map(pair=>'['+pair.join(':')+']').join('')||(s.bits>1?'['+(s.bits-1)+':0]':'');
      text.push('$var wire '+s.bits+' '+token+' '+name+' '+dims+' $end');
      for(let j=0;j<s.net.at.length;j++){
        const t=s.net.at[j],v=td.raw(s,j);
        if(!changes.has(t))changes.set(t,[]);
        changes.get(t).push(s.bits===1?v+token:'b'+v+' '+token);
      }
    }
    for(const _ of last)text.push('$upscope $end');
    text.push('$enddefinitions $end');
    const end=data.times?.at(-1);
    if(end!=null&&!changes.has(end))changes.set(end,[]);
    for(const t of [...changes.keys()].sort((a,b)=>a-b))text.push('#'+t,...changes.get(t));
    return text.join('\n')+'\n';
  }
  const records={
    tlp:'400000011234560F40000008DEADBEEF',dllp:'00000ABC',usb:'C3313233343536373839C8B4',jesd:'1000FF007FF08000',
    ethernet:'0200000000010200000000028100006408004500001C0001400040114E99C0000201C63364021234567800080000',
    modbusRtu:'01030000000AC5CD',modbusTcp:'001100000006010600020005',
    can:'23010000040000001122334400000000',canfd:'674523810C010000000102030405060708090A0B'
  };
  function example(id){
    return Object.hasOwn(records,id)?packet(records[id].match(/../g).map(v=>parseInt(v,16)),id.toUpperCase()+' · 接口字节'):bus(id);
  }
  return {clocked,atlas,uart,uartBytes,registers,adcSchema,bus,packet,vcd,example};
});
