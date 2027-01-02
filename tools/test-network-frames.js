#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const wire=require('../ui/js/wire-formats');
const network=require('../ui/js/network-frames');
const data=require('../ui/js/device-data');
const cap=require('../ui/js/capture-file');

// Reserved addresses only. Nothing here opens a network device.
function fixture(){
  const ethernet='02 00 00 00 00 02 02 00 00 00 00 01 ';
  const udp='0800 4500001e0000000040117ccd7f0000017f000001 1234abcd000a0000beef';
  const frames=[
    ethernet+'88B5 01020304deadbeef',
    ethernet+'0806 0001080006040001 020000000001 C0000201 000000000000 C0000202',
    ethernet+'88cc 020704020000000001 04050574657374 06020078 0000',
    ethernet+'8100 000a 88B5 10203040',
    ethernet+'88a8 000f 8100 000a '+udp,
    ethernet+'86dd 60000000 0008 1140 20010db8000000000000000000000001 20010db8000000000000000000000002 1234232800081212',
    ethernet+'88a4 05001011223344',
    ethernet+udp,
    ethernet+'88b6 112233445566',
    'ffff',
    '0123456789abcdef'
  ];
  const records=frames.map((v,index)=>({source:'Atlas Lab',direction:index%2?'tx':'rx',index,
    time:1700000000000000000n+BigInt(index)*20000n,link:index===10?65040:1,bytes:wire.unhex(v)}));
  return cap.join([...cap.write(records)]);
}
function test(){
  const rows=new cap.Decoder().feed(fixture(),true);
  rows.forEach((r,i)=>r.index=i);
  const infos=rows.map(r=>data.parse(r));
  const select=text=>{
    const predicate=network.compile(text);
    return rows.filter((r,i)=>predicate(r,infos[i])).map(r=>r.index);
  };
  assert.equal(rows.length,11);
  assert.equal(network.describe(rows[0],infos[0]).protocol,'0x88b5');
  assert.equal(network.describe(rows[2],infos[2]).protocol,'LLDP');
  assert.equal(network.describe(rows[6],infos[6]).protocol,'EtherCAT');
  assert.equal(network.describe(rows[10],infos[10]).protocol,'RAW');
  assert.equal(network.compile('normal text'),null);
  assert.deepEqual(select('eth.type == 0x88b5'),[0]);
  assert.deepEqual(select('vlan.id == 10 && vlan.etype == 0x88B5'),[3]);
  assert.deepEqual(select('vlan.id == 15 && udp.port == 43981'),[4]);
  assert.deepEqual(select('eth.addr == 02:00:00:00:00:01 && frame.number < 3'),[0,1]);
  assert.deepEqual(select('ip.src == 127.0.0.1 && udp.dstport == 43981'),[4,7]);
  assert.deepEqual(select('udp && !(ipv6 || vlan)'),[7]);
  assert.deepEqual(select('(ip and vlan) or (arp && frame.len >= 30)'),[1,4]);
  assert.deepEqual(select('ipv6.addr == 2001:db8::2 && udp.port == 9000'),[5]);
  assert.deepEqual(select('frame contains de:ad:be:ef'),[0]);
  assert.deepEqual(select('frame.link_type == 65040'),[10]);
  assert.deepEqual(select('frame.cap_len < 5'),[9]);
  for(const invalid of ['frame.len ==','eth.invalid == 42','udp.port == 1e4','eth.type == 0x88b5 &&', 'ip.src == nope','frame contains ff:z1','(udp || arp','alert(1) == 1'])assert.throws(()=>network.compile(invalid));
  const roundTrip=new cap.Decoder().feed(cap.join([...cap.write(rows)]),true);
  assert.deepEqual(roundTrip.map(v=>[v.link,v.bytes,v.time]),rows.map(v=>[v.link,v.bytes,v.time]));
  console.log('PASS 11 mixed frames, unknown EtherType, unknown link, truncation display, VLAN, comparisons, byte search and round trip');
}
if(require.main===module)test();
module.exports=fixture;
