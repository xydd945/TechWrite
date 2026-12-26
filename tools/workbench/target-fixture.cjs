// Text in red is the optical ground truth. Bookmarks intentionally describe
// much larger camera windows. All other text, including similar names, is blue.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const output=path.join(fs.realpathSync(process.argv[2]),'Targets.pdf');
const root=fs.realpathSync(path.resolve(__dirname,'../../.tmp-workbench/profiles'));
if(!output.startsWith(root+path.sep))throw Error('Use the isolated test runner');
const obj=[null,'<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>',null,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',null];
const pages=[],refs=[];
const red='0.87 0.04 0.02 rg',blue='0.04 0.25 0.58 rg';
function label(text,x,y,color=red,size=11,turn=false) {
  return 'BT /F '+size+' Tf '+color+' '+(turn?'0 1 -1 0 ':'1 0 0 1 ')+x+' '+y+' Tm ('+text+') Tj ET\n';
}
function page(title,content,camera,extras='') {
  const id=obj.length;
  pages.push(id+' 0 R');
  const body='0.15 0.38 0.45 RG 0.25 w 60 40 750 500 re S\n'+content;
  obj.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 920 660] '+extras+
    ' /Resources << /Font << /F 3 0 R >> >> /Contents '+(id+1)+' 0 R >>',
    '<< /Length '+body.length+' >>\nstream\n'+body+'endstream');
  refs.push('/Title ('+title+') /Dest ['+id+' 0 R '+camera+']');
}
page('U2',label('U2',310,365)+label('U20',398,339,blue)+label('GND',680,316,blue),'/FitR 120 102 649 524');
page('R1403',label('R1403',358,372)+label('R140',431,343,blue),'/FitR 150 90 733 581','/CropBox [40 20 882 615] /Rotate 90');
page('R47','BT /F 10 Tf 275 402 Td '+blue+' (WWWWWWWW  ) Tj '+red+' (R47) Tj '+blue+' (   1k) Tj ET\n',
  '/FitR 184 284 580 470');
page('GND',label('GND',170,455,blue)+label('GND',472,329)+label('AGND',465,300,blue),'/FitR 81 147 834 512');
page('ADC_CLK',label('ADC_CLK',418,271,red,8,true)+label('ADC_CLK_N',390,337,blue),'/XYZ 419 320 1.65');
page('C1',label('C1',332,607,red,3.35)+label('C10',351,598,blue,3.35),'/FitR 77 329 592 660');
page('TP93',label('TP93',241,359)+label('TP930',392,306,blue),'/FitR 90 105 723 522','/Rotate 270');
page('U7',label('U70',334,337,blue),'/FitR 140 159 680 495');
obj[2]='<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.join(' ')+'] >>';
// Source and destination have the same printed net, with no link title.
obj[5]=obj[5].slice(0,-2)+'/Annots ['+obj.length+' 0 R] >>';
obj.push('<< /Type /Annot /Subtype /Link /Rect [679 313 708 327] /Border [0 0 0] /Dest ['+pages[3]+' /FitR 81 147 834 512] >>');
const first=obj.length;
obj[4]='<< /Type /Outlines /Count '+refs.length+' /First '+first+' 0 R /Last '+(first+refs.length-1)+' 0 R >>';
refs.forEach((ref,i)=>{
  const id=obj.length;
  obj.push('<< /Parent 4 0 R '+ref+(i?' /Prev '+(id-1)+' 0 R':'')+(i+1<refs.length?' /Next '+(id+1)+' 0 R':'')+' >>');
});
let pdf='%PDF-1.6\n',xref='xref\n0 '+obj.length+'\n0000000000 65535 f \n';
for(let id=1;id<obj.length;id++) {
  xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
  pdf+=id+' 0 obj\n'+obj[id]+'\nendobj\n';
}
pdf+=xref+'trailer\n<< /Size '+obj.length+' /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n';
fs.writeFileSync(output,pdf,{flag:'wx'});
