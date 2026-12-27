'use strict';
const assert=require('node:assert/strict'),wire=require('../ui/js/wire-formats');
const vectors=require('../docs/example/Protocols/records.json');
for(const item of vectors){
  const data=wire.unhex(item.hex),p=wire.parse(item.protocol,{bytes:data,start:40,end:44,direction:'RX'},item.options);
  assert.equal(p.start,40);assert.equal(p.end,44);
  if(item.error)assert(p.errors.some(msg=>msg.includes(item.error)),item.label+' expected '+item.error);
  else assert.equal(p.errors.length,0,item.label+' '+p.errors.join(', '));
  for(const [name,value] of Object.entries(item.fields||{}))assert.deepEqual(p.fields[name],value,item.label+' '+name);
  if(item.layers)assert.deepEqual(p.layers.map(x=>x.protocol),item.layers);
  for(const part of p.layers)for(const [off,len] of Object.values(part.ranges))assert(off>=0&&off+len<=data.length);
  // All prefixes, including empty packet, must be displayable and retain their original bytes.
  for(let i=0;i<data.length;i++){
    const partial=wire.parse(item.protocol,data.subarray(0,i),item.options);
    assert.equal(partial.bytes.length,i);
  }
}
const fields=[{name:'header',type:'hex',offset:0,length:2},{name:'sample',type:'int',offset:2,length:2,endian:'le'}];
const encoded=wire.encode(fields,{header:'A5 5A',sample:-10},4);
assert.equal(wire.hex(encoded),'A5 5A F6 FF');
assert.equal(wire.parse('fields',encoded,{fields}).fields.sample,-10);
assert.throws(()=>wire.encode(fields,{header:'0000',sample:-65536},4));
assert.throws(()=>wire.unhex('0G 11'));
assert.equal(wire.crc16(new TextEncoder().encode('123456789')),0x4b37);
assert.equal(wire.integer(wire.unhex('FF'.repeat(8)),false,false),'18446744073709551615');
const spec={...vectors.at(-1).options,frameBytes:5,prefix:'A5'};
const records=wire.packets('fields',{bytes:wire.unhex('FF A511FF80CB A511FF80CA A5'),times:Array.from({length:12},(_,i)=>10*i)},spec);
assert.deepEqual(records.map(row=>[row.start,row.end,row.errors.length>0]),[[10,50,false],[60,100,true],[110,110,true]]);
assert.equal(wire.packets('fields',{bytes:wire.unhex('A511FF80CB'),start:500},spec)[0].start,500);
console.log(vectors.length+' byte records, all incomplete prefixes, field offsets and timed framing passed');
