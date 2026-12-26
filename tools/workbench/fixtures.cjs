// Deterministic, synthetic projects. No customer documents or cloud access.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const work = path.join(root,'.tmp-workbench');
const source = path.join(work, 'fixtures');
const out = (file,data) => {
  const target = path.join(source,file);
  fs.mkdirSync(path.dirname(target), {recursive:true});
  fs.writeFileSync(target,data);
};
const pad = n => String(n).padStart(3,'0');

function schematic(count, perPage, truthSet=true, withOutline=false) {
  const objects = [null, '<< /Type /Catalog /Pages 2 0 R >>', null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [], truth = [];
  for (let p = 0; p < count; p++) {
    const w = p % 5 === 2 ? 1224 : 1684, h = p % 5 === 2 ? 864 : 1190;
    const cmds = ['0.08 0.16 0.22 RG 0.5 w 18 18 '+(w-36)+' '+(h-36)+' re S',
      'BT /F 18 Tf 0.07 0.17 0.31 rg 36 '+(h-52)+' Td (Atlas / Signal routing   -   SHEET '+pad(p+1)+'   /   Rev B) Tj ET'];
    const columns = 20;
    for (let i = 0; i < perPage; i++) {
      const x = 34 + (i % columns) * Math.floor((w-60)/columns);
      const y = h-87-Math.floor(i/columns) * Math.floor((h-126)/Math.ceil(perPage/columns));
      const ref = ['R','C','U','L','D'][i%5]+(p*perPage+i+1);
      const net = ['ADC_CLK','SPI_MOSI','DDR_DQ'+(i%32),'VCC_3V3','SYS_RST_N'][i%5];
      cmds.push('0.18 0.45 0.35 RG '+x+' '+y+' m '+(x+48)+' '+y+' l S',
        '0.1 0.2 0.53 RG 1 1 1 rg '+(x+12)+' '+(y-4)+' 24 8 re B',
        'BT /F 7 Tf 0.04 0.15 0.51 rg '+(x+9)+' '+(y+6)+' Td ('+ref+') Tj ET',
        'BT /F 6 Tf 0.06 0.33 0.16 rg '+x+' '+(y-11)+' Td ('+net+') Tj ET');
      if (truthSet) truth.push([p+1,ref,net,x+9,y+6]);
    }
    cmds.push('BT /F 9 Tf 0.33 g '+(w-215)+' 31 Td (Atlas Lab    PAGE '+(p+1)+' OF '+count+') Tj ET');
    const s = cmds.join('\n')+'\n';
    const id = objects.length;
    kids.push(id+' 0 R');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /Font << /F 3 0 R >> >> /Contents '+(id+1)+' 0 R >>');
    objects.push('<< /Length '+s.length+' >>\nstream\n'+s+'endstream');
  }
  objects[2] = '<< /Type /Pages /Count '+count+' /Kids ['+kids.join(' ')+'] >>';
  if(withOutline){
    const index=objects.length,first=index+1;
    objects[1]='<< /Type /Catalog /Pages 2 0 R /Outlines '+index+' 0 R >>';
    objects.push('<< /Type /Outlines /Count 1 /First '+first+' 0 R /Last '+first+' 0 R >>',
      '<< /Title (Clock tree) /Parent '+index+' 0 R /Dest ['+kids[4]+' /Fit] >>');
  }
  let doc = '%PDF-1.4\n';
  let offset = 'xref\n0 '+objects.length+'\n0000000000 65535 f \n';
  for (let i = 1; i < objects.length; i++) {
    offset += String(doc.length).padStart(10,'0')+' 00000 n \n';
    doc += i+' 0 obj\n'+objects[i]+'\nendobj\n';
  }
  doc += offset+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+doc.length+'\n%%EOF\n';
  if (truthSet) fs.writeFileSync(path.join(work,'truth-'+count+'.json'),JSON.stringify(truth));
  return doc;
}
if(process.argv.includes('--bookmark')){
  fs.mkdirSync(work,{recursive:true});
  fs.writeFileSync(path.join(work,'Booklet.pdf'),schematic(8,180,false,true));
  process.exit(0);
}
if(process.argv.includes('--wide-sheet')){
  fs.mkdirSync(work,{recursive:true});
  const target=path.join(work,'Backplane.pdf');
  fs.writeFileSync(target,schematic(1056,600,false));
  console.log('Backplane.pdf',fs.statSync(target).size);
  process.exit(0);
}
const overview = [
  '# Atlas · 高速采集系统', '',
  '> 设计评审 / FPGA 与高速接口　·　Revision B', '',
  '## 01　信号链', '',
  'ADC 同步采样后通过 **LVDS** 接入 FPGA。每组数据经过跨时钟域 FIFO，再由 DMA 控制器写入 DDR4。','',
  '| 接口 | 方向 | 位宽 | 时钟域 | 说明 |','| --- | --- | ---: | --- | --- |',
  '| ADC_DATA | 输入 | 16 | ADC_CLK | 双通道采样 |','| AXI_WDATA | 输出 | 128 | SYS_CLK | 突发写入 |',
  '| SPI_MOSI | 输出 | 1 | CTRL_CLK | 外设配置 |','',
  '## 02　时钟与复位','',
  '输入时钟为 125 MHz。上电后先保持 SYS_RST_N 为低，等待 PLL 锁定，再按时钟域释放复位。','',
  '- [x] 校验差分终端电阻','- [x] 确认复位同步器级数','- [ ] 复核异步 FIFO 满空标志','',
  '### 数据通路','', '~~~systemverilog',
  'always_ff @(posedge adc_clk) begin',
  '    if (!rst_n) valid <= 1\\u0027b0;',
  '    else        valid <= adc_ready && !fifo_full;',
  'end','~~~','', '## 03　联调计划','', '参见 [采样控制器](capture.sv) 与 [板级互连](Atlas.pdf)。',
].join('\n').replace("\\u0027","'");
out('Atlas.md', overview);
out('capture.sv', [
  'module capture #(parameter int WIDTH = 16) (',
  '  input logic clk, rst_n, enable,', '  input logic [WIDTH-1:0] adc_data,',
  '  output logic [WIDTH-1:0] sample,', '  output logic valid', ');',
  '  logic ready;', '  capture_gate u_gate (.clk(clk), .rst_n(rst_n), .enable(enable), .ready(ready));',
  '  always_ff @(posedge clk) begin', "    if (!rst_n) begin sample <= '0; valid <= 0; end",
  '    else begin sample <= adc_data; valid <= ready; end', '  end', 'endmodule',''
].join('\n'));
out('capture_gate.sv', 'module capture_gate(input logic clk, rst_n, enable, output logic ready);\n  always_ff @(posedge clk) ready <= rst_n && enable;\nendmodule\n');
const sections = Array.from({length:1600}, (_,i)=>[
  '## 采集单元 '+pad(i),'',
  '通道 '+i+' 连接 **ADC_CLK**，采样周期为 8 ns。检查复位同步、边沿采样和 FIFO 水位。信号跨越多个时钟域时，在接收侧校验位宽与稳定性。','',
  '测量条目 '+i+'：地址 0x'+(4096+i*64).toString(16)+'，写入窗口 64 字节，最长传输突发 16 拍。','',
  '| 寄存器 | 偏移 | 权限 |','| --- | --- | --- |','| CTRL | 0x00 | RW |','| STATUS | 0x04 | RO |','',
  '~~~verilog','assign stream_'+i+' = enable && ready;','~~~','',
  '输出速率等于 $f_s \\times N$。详见 [系统说明](Atlas.md)。',''
].join('\n'));
out('Design.md','# Atlas 设计规格\n\n'+sections.join('\n'));
out('Excerpt.md','# Atlas 摘录\n\n'+sections.slice(0,120).join('\n'));
out('Atlas.pdf',schematic(8,180));
out('Routing.pdf',schematic(128,600));
out('IO.pdf',schematic(72,460));
out('Power.pdf',schematic(64,320));
fs.writeFileSync(path.join(work,'Analog.pdf'),schematic(320,60));
const reg = path.join(root,'docs/example/寄存器体系测试.md');
if (fs.existsSync(reg)) out('Registers.md',fs.readFileSync(reg));
for(let i=0; i<1200; i++) {
  const ref = j=>'[通道 '+j+'](../bank-'+pad(j%24)+'/ch-'+pad(j)+'.md)';
  out('Channels/bank-'+pad(i%24)+'/ch-'+pad(i)+'.md',
    '# ADC 通道 '+i+'\n\nADC_CLK 采样输出，接口 ADC_DATA_'+i+'。\n\n'+[ref((i+1)%1200),ref((i+24)%1200),ref((i+77)%1200)].join(' · ')+'\n');
}
console.log(fs.readdirSync(source).map(n=>[n,fs.statSync(path.join(source,n)).size]));
