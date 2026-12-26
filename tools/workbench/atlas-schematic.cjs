#!/usr/bin/env node
// Original signal-routing diagrams for the documentation project. Native
// PDF text keeps the pin names selectable, searchable and easy to verify.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const file=path.join(__dirname,'../../docs/example/Atlas/Board.pdf');
const W=1120,H=760;
const ink='0.035 0.145 0.215',gray='0.285 0.382 0.452',light='0.815 0.866 0.882';
const blue='0.082 0.335 0.651',teal='0.007 0.450 0.427',orange='0.677 0.305 0.065';
const white='1 1 1',pale='0.942 0.965 0.972';
const sheets=[
  ['Input channel','Parallel conversion and sample timing',
    ['U1','Converter','Digital output'],['U2','FPGA','Capture bank'],
    [['ADC_CLK','DCO','CLK_IN',blue],['ADC_DATA[15:0]','D[15:0]','DATA_IN',teal],
      ['ADC_VALID','VALID','SAMPLE_IN',orange],['ADC_EN','ENABLE','DRIVE_EN',orange,true]],
    'Input data and valid are sampled on the rising edge of ADC_CLK.'],
  ['Clock and reset','Reference source and synchronous reset',
    ['U3','Timing','Clock control'],['U2','FPGA','Clock inputs'],
    [['REF_CLK','REFERENCE','PLL_REF',blue],['RST_N','RESET_OUT','RESET_IN',orange],
      ['PLL_LOCK','LOCKED','LOCK_IN',orange],['ADC_CLK','MONITOR','CLOCK_OUT',blue,true]],
    'The ADC_CLK monitor is a copy of the converter clock on sheet 01.'],
  ['Register access','Local read and write interface',
    ['J1','Host','Control bridge'],['U2','FPGA','Register interface'],
    [['CSR_ADDR[12:0]','ADDR','ADDR_IN',teal],['CSR_WDATA[31:0]','WRITE','DATA_IN',teal],
      ['CSR_WR','STROBE','WR_IN',orange],['CSR_RDATA[31:0]','READ','DATA_OUT',teal,true]],
    'The local address uses a byte offset from 0x40000000.'],
  ['Observation points','Bring-up signals at the test header',
    ['U2','FPGA','Probe outputs'],['J8','Header','Logic analyzer'],
    [['ADC_CLK','PROBE_CLK','CLOCK',blue],['SAMPLE[15:0]','SAMPLE','VALUE',teal],
      ['SAMPLE_VALID','VALID','ENABLE',orange],['IRQ','IRQ_OUT','TRIGGER',orange]],
    'Compare the observed sample with CAP_LAST after a valid rising edge.']
];
function sheet([name,description,a,b,nets,note],index) {
  const ops=[];
  const paint=s=>ops.push(s);
  function text(x,y,s,size=12,font=1,color=ink) {
    const literal=s.replace(/([\\()])/g,'\\$1');
    paint('BT /F'+font+' '+size+' Tf '+color+' rg '+x+' '+(H-y)+' Td ('+literal+') Tj ET');
  }
  function rect(x,y,w,h,color) {
    paint(color+' rg '+x+' '+(H-y-h)+' '+w+' '+h+' re f');
  }
  function line(x1,y1,x2,y2,color=light,width=1) {
    paint(color+' RG '+width+' w '+x1+' '+(H-y1)+' m '+x2+' '+(H-y2)+' l S');
  }
  function arrow(x,y,back,color) {
    const tail=x+(back?10:-10);
    paint(color+' rg '+x+' '+(H-y)+' m '+tail+' '+(H-y+5)+' l '+tail+' '+(H-y-5)+' l h f');
  }
  function block(x,[ref,title,subtitle]) {
    rect(x,197,238,354,pale);
    rect(x,197,238,71,ink);
    rect(x+13,211,55,39,teal);
    text(x+27,236,ref,18,3,white);
    text(x+83,226,title,18,2,white);
    text(x+83,245,subtitle,12,1,white);
    for(let i=0;i<3;i++) line(x+14,342+66*i,x+224,342+66*i);
  }
  rect(0,0,W,H,white);
  rect(36,35,7,67,teal);
  text(63,52,'ATLAS   /   DIGITAL ACQUISITION',13,2,teal);
  text(63,91,name,31,2);
  text(63,123,description,15,1,gray);
  text(874,58,'SCHEMATIC    /    REV B',13,2,gray);
  text(941,102,'0'+(index+1)+' / 04',29,3);
  line(36,150,1084,150);
  block(65,a);block(817,b);
  nets.forEach(([key,left,right,color,back],i)=>{
    const y=309+i*66;
    text(89,y+5,'0'+(i+1),12,3,gray);
    text(167,y+5,left,14,3);
    text(841,y+5,right,14,3);
    text(1007,y+5,'0'+(i+1),12,3,gray);
    line(303,y,817,y,color,key.includes('[')?3:1.6);
    rect(300,y-4,8,8,color);rect(812,y-4,8,8,color);
    arrow(back?363:757,y,back,color);
    text(Math.round(560-key.length*5.1),y-12,key,17,3,color);
    if(index===3) {
      rect(711,y-4,8,8,color);
      line(715,y,715,y+16,color,1.5);
      text(702,y+32,'TP'+(i+1),12,3,color);
    }
  });
  text(66,608,'NOTES',12,2,teal);
  text(138,608,note,14,1,ink);
  for(const [i,[color,label]] of [[blue,'Timing'],[teal,'Data bus'],[orange,'Control']].entries()) {
    line(67+140*i,646,93+140*i,646,color,3);
    text(101+140*i,650,label,12,1,gray);
  }
  line(36,681,1084,681);
  text(38,711,'ATLAS LAB     /     DOCUMENTATION EXAMPLE',12,2,gray);
  text(675,711,'Functional connections only. Not for board fabrication.',13,1,gray);
  return ops.join('\n')+'\n';
}
function build(){
  const objects=[
    '', '<< /Type /Catalog /Pages 2 0 R >>', '',
    ...['Helvetica','Helvetica-Bold','Courier-Bold'].map(font=>'<< /Type /Font /Subtype /Type1 /BaseFont /'+font+' >>')
  ];
  const pages=[];
  for (const [i,data] of sheets.entries()) {
    const stream=sheet(data,i);
    if(/[^\x0a\x20-\x7e]/.test(stream)) throw Error('Use PDF standard font characters');
    const id=objects.length;
    pages.push(id+' 0 R');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+W+' '+H+'] /Resources '+
      '<< /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents '+(id+1)+' 0 R >>',
      '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
  }
  objects[2]='<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.join(' ')+'] >>';
  let doc='%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  let index='xref\n0 '+objects.length+'\n0000000000 65535 f \n';
  for (let i=1;i<objects.length;i++) {
    index+=String(doc.length).padStart(10,'0')+' 00000 n \n';
    doc+=i+' 0 obj\n'+objects[i]+'\nendobj\n';
  }
  return Buffer.from(doc+index+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+doc.length+'\n%%EOF\n','latin1');
}
if(require.main===module) {
  const bytes=build();
  if(process.argv.includes('--check')) {
    if (!bytes.equals(fs.readFileSync(file))) throw Error('Run node tools/workbench/atlas-schematic.cjs');
  } else fs.writeFileSync(file,bytes);
  console.log('Board.pdf: '+sheets.length+' sheets, '+bytes.length+' bytes');
}
module.exports={build,sheets};
