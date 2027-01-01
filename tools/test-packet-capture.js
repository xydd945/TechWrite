#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const cap=require('../ui/js/capture-file');
const trace=require('../ui/js/pcie-trace');
const data=require('../ui/js/device-data');
const wire=require('../ui/js/wire-formats');
const hex='400000011234560F40000008DEADBEEF';
async function parse(name,text,signal=new AbortController().signal){
  const out=[],file=Object.assign(new Blob([text]),{name});
  const stream=trace.parseFile(file,signal);
  for await(const rows of stream)out.push(...rows);
  return out;
}

(async()=>{
  const packet=trace.record({time:'1799257198400123456',direction:'RX',protocol:'TLP',hex});
  assert.equal(data.parse(packet).fields.address,'0x40000008');
  assert.equal(packet.direction,'rx');
  assert.equal(packet.time,1799257198400123456n);
  const ack=trace.record({direction:'tx',protocol:'dllp',hex:'00000ABC'});
  assert.equal(data.parse(ack).fields.sequence,2748);
  const stream=cap.join([...cap.write([packet,ack,packet])]);
  const decoder=new cap.Decoder(),rows=[];
  for(let i=0;i<stream.length;i+=11)rows.push(...decoder.feed(stream.slice(i,i+11)));
  decoder.feed(null,true);
  assert.deepEqual(rows.map(r=>[r.direction,r.protocol,r.channel,r.time]),
    [['rx','tlp','link',packet.time],['tx','dllp','link',null],['rx','tlp','link',packet.time]]);
  assert.equal(data.parse(rows[1]).fields.kind,'ACK');
  assert.deepEqual(rows[0].bytes,packet.bytes);
  assert.throws(()=>trace.record({protocol:'tlp',channel:'dma',hex}));
  assert.throws(()=>trace.record({protocol:'tlp',direction:'out',hex}));
  assert.throws(()=>trace.record({protocol:'tlp',time:1800000000000000123,hex}));
  assert.throws(()=>trace.record({protocol:'dllp',channel:'transaction',hex:'00000001'}));
  assert.throws(()=>trace.datagram(Buffer.from('{"protocol":"tlp","hex":"00abx"}'),'json'));
  const simple=trace.datagram(packet.bytes,'tlp','125');
  assert.equal(simple.direction,'');assert.equal(simple.time,125n);
  assert.match(simple.annotation,/UDP/);
  const line=JSON.stringify({time:'120',protocol:'tlp',direction:'rx',hex});
  assert.equal(trace.datagram(Buffer.from(line),'json').time,120n);
  const text='time_ns,direction,protocol,hex\r\n120,rx,tlp,'+hex+'\n,tx,dllp,00 00 0A BC';
  assert.deepEqual((await parse('export.csv',text)).map(r=>r.time),[120n,null]);
  assert.equal((await parse('trace.tlp','# one packet per line\n'+hex))[0].link,148);
  assert.equal((await parse('trace.dllp','00 00 0A BC'))[0].time,null);
  const many=await parse('capture.jsonl',(line+'\n').repeat(2400)+line);
  assert.equal(many.length,2401);assert.deepEqual(many.at(-1).bytes,packet.bytes);
  await assert.rejects(()=>parse('test.csv','1,rx,tlp,'+hex+'\ninvalid'),/第 2 行/);
  const abort=new AbortController();abort.abort();
  await assert.rejects(()=>parse('test.jsonl',line,abort.signal),{name:'AbortError'});

  // New packet sources keep their original offsets for field/hex selection.
  const ip=wire.unhex('45 00 00 1E 00 00 00 00 40 11 7C CD 7F000001 7F000001 1234 ABCD 000A 0000 BEEF');
  for(const [link,header] of [[0,'02000000'],[108,'00000002'],[113,'00000001000600000000000000000800'],[276,'0800000000000001000100060000000000000000']]){
    const head=wire.unhex(header),bytes=cap.join([head,ip]);
    const rec=data.parse({link,bytes});
    assert.deepEqual(rec.errors,[]);assert.equal(rec.layers.at(-1).protocol,'udp');
    assert.deepEqual(rec.layers.at(-1).ranges.destinationPort,[head.length+22,2]);
    assert.equal(rec.fields.destinationPort,0xabcd);assert.equal(rec.payload,head.length+28);
    assert.equal(wire.hex(bytes.slice(rec.payload)),'BE EF');
    for(let n=0;n<head.length;n++)assert(data.parse({link,bytes:bytes.slice(0,n)}).errors.length>0);
  }
  assert.equal(data.parse({link:148,bytes:packet.bytes}).protocol,'raw','Private DLT is not proof of a TLP');
  console.log('PASS real packet boundaries, mixed PCIe log replay, unknown timestamps, frame offsets, fragmented PCAPNG, cancellation');
})().catch(e=>{console.error(e);process.exitCode=1});
