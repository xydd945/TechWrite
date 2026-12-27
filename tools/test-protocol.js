'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const td=require('../ui/js/trace-data'),bus=require('../ui/js/protocol-bus'),map=require('../ui/js/protocol-map');
const wire=require('../ui/js/wire-formats'),vcd=require('../ui/js/hdl-vcd'),samples=require('../ui/js/lab-samples');
const vectors=require('../docs/example/Protocols/records.json');
const capture=fs.readFileSync(__dirname+'/../docs/example/Protocols/capture.vcd','utf8');
function roundtrip(source){
  const parser=vcd.parser(),s=typeof source==='string'?source:samples.vcd(source);
  for(let i=0;i<s.length;i+=63)parser.feed(s.slice(i,i+63));
  const raw=parser.finish();vcd.transfer(raw);return td.index(raw);
}
function run(id,source=samples.bus(id),options={},instance=''){
  const trace=roundtrip(source),guess=map.guess(id,trace.signals).find(g=>!g.missing.length&&g.instance.endsWith(instance));
  assert(guess,'no match for '+id+' '+instance);
  const spec=map.template(id,trace,guess,options);
  assert.deepEqual(map.restore(spec,trace),[]);
  return bus.decode(trace,spec);
}
const top=roundtrip(samples.atlas());
const streams=map.guess('axis',top.signals);
assert.equal(streams.length,2);
const bundle={format:'digwriter.mapping/1',items:streams.map(c=>map.template('axis',top,c))};
const saved=map.validate(JSON.parse(JSON.stringify(bundle)));
assert.equal(saved[1].mapping.tvalid,'atlas_top.u_stream1.tvalid');
assert.equal(bus.decode(top,saved[0])[0].fields.data,1);
assert.equal(bus.decode(top,saved[1])[0].fields.data,257);
assert(bus.decode(top,saved[1]).every(r=>td.number(top.read(saved[1].mapping.tready,r.start))===1));
assert.throws(()=>map.validate({...bundle,items:[saved[0],saved[0]]}),/重复/);
const wrong={...saved[0],widths:{...saved[0].widths,tdata:8}};
assert.match(map.restore(wrong,top)[0],/更改/);
assert.equal(td.edgeCount(top.signal('atlas_top.gated_clk'),'rising',100,200),6);
const csr=run('csr',capture,{registers:samples.registers},'.dut');
assert.deepEqual(csr.map(x=>x.start),[120,160,220]);
assert.deepEqual(csr[0].fields,{address:0,data:5,write:true,enable:1,source:2});
assert.equal(csr[0].registers[0].name,'CAP_CTRL');
assert.deepEqual(run('apb').map(x=>[x.start,x.end,x.fields.data,x.errors[0]]),[[10,30,5,undefined],[40,50,66,'PSLVERR']]);
assert.deepEqual(run('ahb').map(x=>[x.start,x.end,x.fields.address,x.fields.data]),[[10,30,16,5],[30,40,20,82]]);
assert.deepEqual(run('wishbone').map(x=>x.fields.data),[77,16]);
for(const proto of ['axi','axil']){
  const rows=run(proto);
  assert(rows.every(r=>r.errors.length===0));assert.equal(rows[0].fields.ackTime,40);
  assert.deepEqual(rows.filter(x=>x.fields.write).map(x=>[x.fields.address,x.fields.data]),proto==='axi'?[[64,5],[68,9]]:[[64,5]]);
  if(proto==='axi')assert.deepEqual(rows.filter(r=>!r.fields.write).map(x=>[x.fields.id,x.fields.address,x.fields.data]),[[1,256,99],[2,512,7]]);
}
assert.deepEqual(run('spi')[0].fields,{mosi:83,miso:202});
assert.equal(run('qspi')[0].fields.data,165);
assert.deepEqual(run('i2c').map(x=>x.fields.data),[undefined,160,33,undefined]);
const nack=samples.bus('i2c');const sda=nack.signals.find(s=>s.reference==='sda');
sda.net.at.push(182);sda.net.values.push('1'); // change the ACK slot, preserving monotonic ordering below
const order=Array.from(sda.net.at,(_,i)=>i).sort((i,j)=>sda.net.at[i]-sda.net.at[j]);
sda.net={at:order.map(i=>sda.net.at[i]),values:order.map(i=>sda.net.values[i])};
assert(run('i2c',nack).some(r=>r.errors.includes('NACK')));
assert.deepEqual(run('i2s').map(r=>r.fields.signed),[-2,4660]);
assert.equal(run('onewire').at(-1).fields.data,0x33);
const rows=run('uart',samples.uart(),{bitTicks:10});
const packed=bus.flattened(rows);
assert.deepEqual(packed.bytes,samples.uartBytes);
const fromWave=wire.packets('fields',packed,samples.adcSchema),fromRead=wire.packets('fields',{bytes:samples.uartBytes,start:7},samples.adcSchema);
assert.deepEqual(fromWave.map(r=>[r.fields,r.errors]),fromRead.map(r=>[r.fields,r.errors]));
assert.deepEqual(fromWave.map(r=>[r.start,r.end,r.fields.sample,r.errors.length]),[[50,590,-128,0],[600,1140,32,1]]);
assert.deepEqual(fromRead.map(r=>r.start),[7,7]);
assert(run('uart',samples.uart([0x77],0),{bitTicks:10})[0].errors.includes('停止位错误'));
for(const item of vectors.filter(x=>['tlp','dllp','usb','jesd','can','canfd'].includes(x.protocol))){
  const r=run(item.protocol,samples.packet(wire.unhex(item.hex)),item.options)[0];
  for(const [name,v] of Object.entries(item.fields||{}))assert.deepEqual(r.fields[name],v);
  assert.equal(!!item.error,!!r.errors.length);
}
for(const i of [0,3,7,9]){
  const item=vectors[i],id=item.protocol;
  const row=run(id,capture,item.options,'u_'+id)[0];
  assert.equal(row.errors.length,0);
  assert.equal(row.start,10,'an unrelated parent reset must not swallow early bytes');
  assert.deepEqual(row.bytes,wire.unhex(item.hex));
  for(const [name,v] of Object.entries(item.fields))assert.deepEqual(row.fields[name],v);
}
console.log('Six buses, six serial decoders, both AXIS instances, UART layering, CAN/FD and Verilator TLP/DLLP/USB/JESD passed');
