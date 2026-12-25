#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const target=path.resolve(process.argv[2]);
const root=path.resolve(__dirname,'../../.tmp-workbench/profiles');
if(!target.startsWith(root+path.sep)) throw Error('Only isolated test profiles are permitted');
const spec=[
  ['模拟采样','ADC','INA • 输入保护','REF • 基准电压','LVDS • 采样时钟'],
  ['数字处理','DSP','FIR • 抗混叠','NCO • 频率控制','FFT • 频谱'],
  ['时钟与同步','CLK','PLL • 频率合成','SYSREF • 时钟同步','CDC • 跨时钟域'],
  ['数据搬运','DMA','FIFO • 缓冲','AXI • 总线接口','DDR • 存储控制'],
  ['控制接口','CSR','APB • 地址译码','IRQ • 中断','I²C • 板级管理'],
  ['验证与调试','SIM','JTAG • 在线调试','SVA • 接口约束','UVM • 环境']
];
const files=['Atlas.md','Registers.md','Excerpt.md','Design.md'];
const pad=i=>String(i).padStart(4,'0');
function graph(name,banks,size){
  const lines=['# Atlas · 信号链','', '从模拟前端到验证环境。每个环节的约束均可回溯到设计说明。',''];
  for(let block=0;block<banks;block++){
    const [label,symbol,...stages]=spec[block%spec.length];
    lines.push('## '+symbol+' · '+label+(banks>6?' '+pad(block):''),'');
    for(let i=0;i<size;i++) {
      const id=block*size+i,key=symbol+'_'+pad(id);
      lines.push('### '+(size>3?key:stages[i%3]),'',
        '数据链路 '+key+'，参见 [接口定义]('+files[block%4]+')、[时序约束]('+files[(block+i+1)%4]+')。','');
    }
  }
  fs.writeFileSync(path.join(target,name),lines.join('\n'));
}
graph('SignalPath.md',6,3);
graph('System.md',32,64);
if(process.argv.includes('--wide')) graph('Chassis.md',96,128);

graph('Module.md',6,12);

if(process.argv.includes('--picker')){
  const many=path.join(target,'Verify');
  fs.mkdirSync(many,{recursive:true});
  for(let i=0;i<3020;i++) fs.writeFileSync(path.join(many,'Zed-'+pad(i)+'.v'),'// '+i);
  fs.writeFileSync(path.join(target,'Channels','late.md'),'# Last\n');
  fs.writeFileSync(path.join(target,'Channels','late.nodes.json'),JSON.stringify({
    version:1,colors:{'note:legacy':'#43b4ae'},authors:{'note:legacy':{name:'Atlas'}},
    positions:{'note:legacy':{x:93,y:17}},links:[],files:[]
  }));
}
if(process.argv.includes('--damage')){
  const dir=path.join(target,'.digwriter');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'graph.json'),'{"broken":');
  fs.writeFileSync(path.join(dir,'graph.json.bak'),JSON.stringify({
    version:2,docs:{},links:[],views:{ [path.join(target,'Atlas.md')]:{colors:{'note:legacy':'#43b4ae'}}}
  }));
}
