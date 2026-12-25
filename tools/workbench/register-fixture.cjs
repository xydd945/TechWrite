#!/usr/bin/env node
// Legacy files, generated only inside a dedicated test profile.
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../../.tmp-workbench/profiles');
const workspace=path.resolve(process.argv[2]);
if(!workspace.startsWith(root+path.sep)) throw Error('Unexpected profile');
const hex=n=>'0x'+n.toString(16).toUpperCase().padStart(4,'0');
function block(group) {
  return '~~~regmap\n'+JSON.stringify(group)+'\n~~~\n\n';
}
function group(i,count,wide=false) {
  return {id:'port-'+i,name:['ADC','DMA','SPI','UART'][i%4]+'_'+String(i).padStart(3,'0'),
    base:hex((wide?0x110000000:0x40000000)+i*0x1000),size:'0x400',width:32,
    description:'采样通道 · APB 控制与状态',tables:[
      {id:'csr-'+i,name:'控制与状态',base:'',registers:Array.from({length:count},(_,j)=>({
        name:'CH'+i+'_CTRL_'+j,offset:hex(j*8),width:32,access:'RW',reset:'0x00000000',
        description:'采样使能、触发方式与时钟分频',
        fields:[
          {name:'DIV',bits:'31:8',width:24,reset:'0x01',access:'RW',description:'采样分频系数'},
          {name:'TRIGGER',bits:'7:1',width:7,reset:'0',access:'RW',description:'选择触发源'},
          {name:'EN',bits:'0',width:1,reset:'0',access:'RW',description:'允许采样'}
        ]}))}]};
}
const generate=(name,groups)=>fs.writeFileSync(path.join(workspace,name),'# Atlas · 外设地址规划\n\n'+groups.map(block).join('')+'## 管脚检查记录\n');
generate('MapLab.md',Array.from({length:32},(_,i)=>group(i,48)));
if(process.argv.includes('--large')) generate('AddressSpace.md',Array.from({length:500},(_,i)=>group(i,80,true)));
const adc=group(0,4),dma=group(1,6),spi=group(2,3),uart=group(3,4);
adc.tables[0].registers[0].name='ADC_CTRL';
adc.tables[0].registers[0].fields[1].enums=[{name:'AUTO',value:'0',description:'连续采样'},{name:'GPIO',value:'1',description:'上升沿'}];
adc.vendor={module:'adc_ctl',revision:'B'};
adc.tables[0].registers[0].unit='cycles';
adc.tables[0].registers[0].fields[0].bits='29:8';
adc.tables[0].registers[0].fields[0].width=22;
adc.tables[0].registers[0].fields[0].signal='clk_div';
adc.tables[0].registers[1].offset='0x0002';
adc.tables[0].registers[2].offset='0x0011';
dma.base='0x40000200';
spi.tables[0].registers[1].offset='0x0410';
uart.base='';
generate('Fabric.md',[adc,dma,spi,uart]);
