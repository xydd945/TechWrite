#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const cap=require('../ui/js/capture-file');
const rows=[
  {time:1789557198000123456n,source:'Desk · UDP',link:1,direction:'rx',bytes:Uint8Array.of(1,2,3,4,5),original:1500},
  {time:1789557198000123556n,source:'Desk · UDP',link:1,direction:'tx',bytes:Uint8Array.of(254,255),original:2},
  {time:1789557198000123557n,source:'Serial',link:147,direction:'rx',bytes:Uint8Array.of(255,127,128),original:3,peer:'fixture',protocol:'raw'}
];
function decode(data,n=1){
  const d=new cap.Decoder(),all=[];
  for(let i=0;i<data.length;i+=n)all.push(...d.feed(data.subarray(i,i+n)));
  return all.concat(d.feed(null,true));
}
const ng=cap.join([...cap.write(rows)]);
for(const size of [1,2,3,11,19,73,1000]){
  assert.deepEqual(decode(ng,size),rows.map((r,index)=>({...r,index})));
}
const classic=cap.join([...cap.write(rows.slice(0,2),'pcap')]);
assert.throws(()=>[...cap.write(rows,'pcap')],/链路类型/);
for(const [i,r] of decode(classic).entries()){
  assert.equal(r.time,rows[i].time);
  assert.equal(r.original,rows[i].original);
  assert.deepEqual(r.bytes,rows[i].bytes);
}
const spb=decode(cap.join([...cap.write([{...rows[0],time:null}])]));
assert.equal(spb[0].time,null);assert.equal(spb[0].original,1500);assert.equal(spb[0].bytes.length,5);
const be=Uint8Array.from(Buffer.from('a1b2c3d40002000400000000000000000000ffff00000001000000010007a1200000000300000006010203','hex'));
assert.equal(decode(be)[0].time,1500000000n);
assert.equal(decode(be)[0].original,6);
const broken=ng.slice();broken[broken.length-1]^=1;
assert.throws(()=>decode(broken),/块尾/);
assert.throws(()=>decode(classic.slice(0,-1)),/截断/);
assert.throws(()=>decode(ng.slice(0,25)),/截断/);
const meta=Uint8Array.from(Buffer.from('0a0d0d0a0000001c1a2b3c4d00010000ffffffffffffffff0000001c'+
  '000000010000002c000100000000ffff000900018a000000000e00080000000000000002000000000000002c'+
  '00000006000000240000000000000000000002000000000100000001ff00000000000024','hex'));
assert.equal(decode(meta)[0].time,2500000000n);
assert.equal(decode(cap.join([meta,ng])).length,4);
console.log('PASS PCAP/PCAPNG, both endians, ns timing, binary resolution, offsets, SPB, truncation, multi-source and byte splits');
