'use strict';
const assert=require('node:assert/strict');
const memory=require('../ui/js/memory-data'),sample=require('../ui/js/lab-samples');
const fixture=sample.atlas(),p=key=>'atlas_top.'+key;
const live=memory.syncLog(fixture,{clock:p('adc_clk'),enable:p('csr_wr'),address:p('csr_addr'),data:p('csr_wdata')});
assert.equal(live.writes,3);
assert.equal(live.at(0,100).value,null);
assert.equal(BigInt('0b'+live.at(0,120).value),5n);
assert.equal(live.at(0,200).event,120n);assert.equal(live.at(0,240).event,220n);
const snap=memory.snapshot(live,[0n,64n],240,200);
assert(snap[0].changed&&!snap[1].changed);
const array=memory.directArrays(fixture.signals).find(s=>s.name===p('ram'));
assert.equal(array.width,8);assert.equal(array.end,1n);
const multi=memory.directArrays([{name:'a[2][1]',bits:8},{name:'a[1][2]',bits:8}])[0];
assert.equal(multi.lookup.get(2n).name,'a[2][1]');
const log=new memory.History(16);
const word=n=>BigInt(n).toString(2).padStart(16,'0');
log.event(0,12,word(0x13),'01');
assert.equal(log.at(12,1).value,'????????00010011');
log.event(2,12,'zzzzxxxx00000000','10');assert.equal(log.at(12,2).value,'zzzzxxxx00010011');
log.event(5,null,word(1));assert.equal(log.at(12,6).origin,'missing');
log.event(7,12,word(2),'01');assert.equal(log.at(12,7).value,'????????00000010');
let held='????????00000010';const answers=[];
for(let i=0;i<260;i++){
 const text=word((i*773)%65536);log.event(10+i,12,text,i%2?'10':'01');
 held=i%2?text.slice(0,8)+held.slice(8):held.slice(0,8)+text.slice(8);answers.push(held);
}
for(let n=259;n>=0;n--)assert.equal(log.at(12,10+n).value,answers[n]);
const ref=Array.from({length:80},(_,n)=>({address:BigInt(n),value:word((n*3321)%65536),origin:'capture'}));
for(const kind of ['hex','bin','coe','mif','csv']){
 for(const endian of ['big','little']){
    const serialized=memory.serialize(kind,ref,16,{endian});
    const read=memory.parse(kind,serialized,{width:16,endian});
    for(const {address,value} of ref)assert.equal(read.at(address,0).value,value);
 }
}
const input=memory.parse('hex',':020000040001F9\n:0400000001020304F2\n:00000001FF\n',{width:16});
assert.equal(input.at(0x8000,0).value,word(0x0201));
assert.equal(input.at(0x8001,0).value,word(0x0403));
assert.throws(()=>memory.parse('hex',':0400000001020304F3\n:00000001FF'));
const sparse=memory.parse('mif','WIDTH=8; DEPTH=4294967296; ADDRESS_RADIX=HEX; DATA_RADIX=HEX; CONTENT BEGIN [00..ffffffff] : 0a 0b; 0f : 5c; END;');
assert.equal(sparse.at(0xffffffff,0).value,'00001011');assert.equal(sparse.at(15,1).value,'01011100');
assert.equal(sparse.lines.size,1);
assert.equal(sparse.find('00001011',0xfffffffen,0xffffffffn,0n),0xffffffffn);
assert.equal(sparse.find('01011100',0n,0xffffffffn,0n),15n);
const ragged=[{address:0,value:'0000z10x',origin:'capture'},{address:1,value:null}];
for(const kind of ['hex','bin','coe','mif'])assert.throws(()=>memory.serialize(kind,ragged,8));
const fromCsv=memory.parse('csv',memory.serialize('csv',ragged,8));
assert.equal(fromCsv.at(0,0).value,'0000z10x');assert.equal(fromCsv.at(1,0).value,'????????');
console.log('memory history checkpoints, Atlas, address holes, masks, X/Z, byte order and formats passed');
