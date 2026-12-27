/// <reference path="../digwriter.d.ts" />
let count = 0;
async function render() {
  const samples=Array.from({length:96},(_,i)=>Math.round(2048*Math.sin((i+count)*Math.PI/17)));
  DW.text('value',samples[95]);
  DW.text('count',count);
  DW.plot('trace',samples);
}
async function change(next:number) {
  count=next;
  await DW.storage.set('count',count);
  await render();
  DW.status('示例帧 '+count);
  return count;
}
DW.ready(async()=>{count=Number(await DW.storage.get('count'))||0;await render();});
DW.onAction('sample',()=>change(count+1));
DW.onCommand('sample',()=>change(count+1));
DW.onAction('clear',()=>change(0));
DW.onCommand('clear',()=>change(0));
DW.onSelection(e=>DW.text('selected',e.title||e.kind||'—'));

// A5, sequence, signed 16-bit sample (MSB first), XOR of the first four bytes.
DW.decoder('adc',({bytes=[],times=[]})=>{
  const out:WireRecord[]=[];
  for(let i=0;i<bytes.length;){
    if(bytes[i]!==0xa5){i++;continue;}
    const row=bytes.slice(i,i+5),errors:string[]=[];
    if(row.length<5)errors.push('帧不完整');
    else if(row.reduce((a,b)=>a^b,0)!==0)errors.push('校验失败');
    out.push({label:'ADC',start:times[i],end:times[i+row.length-1],bytes:row,errors,
      fields:{sequence:row[1],sample:row.length>=4?((row[2]<<24 | row[3]<<16)>>16):null}});
    i+=row.length;
  }
  return out;
});
