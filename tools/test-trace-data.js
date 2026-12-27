'use strict';
const assert=require('node:assert/strict'),td=require('../ui/js/trace-data'),vcd=require('../ui/js/hdl-vcd');
const data=td.series([{t:0,a:1,b:0},{t:1,b:1},{t:4,b:0,a:'z'},{t:9,a:'1x01',b:1},{t:12,a:'0000'}],
  {a:4,b:1},{unit:'ps',seconds:1e-12,scope:'dut'});
const trace=td.index(data),a=trace.signal('dut.a'),b=trace.signal('dut.b');
assert.equal(td.word(a,3),'0001');
assert.equal(td.word(a,8),'zzzz');
assert.equal(td.word(a,9),'1x01');
assert.equal(td.format(td.word(a,4)),'0xZ');
assert.equal(td.number(td.word(a,8)),null);
assert.equal(td.integer('1'.repeat(128),true),-1n);
assert.equal(td.scaled(120000,1e-12),'120 ns');
assert.deepEqual([...td.changes([a,b])],[0,1,4,9,12]);
assert.deepEqual([...td.edges(b,'rising',1,9)],[1,9]);
assert.equal(td.edgeCount(b,'rising',1,9),1);
const signal=td.net('clk',1,Array.from({length:2000},(_,i)=>[i,i&1]));
const small={signals:[signal],times:signal.net.at};
vcd.transfer(small);
assert(signal.net.toggles);
for(const edge of ['rising','falling','both']){
  for(let i=0;i<100;i++){
    const start=i*8.5,end=start+42+i;
    assert.equal(td.edgeCount(signal,edge,start,end),[...td.edges(signal,edge,start,end,false)].length);
  }
}
assert.throws(()=>td.index({...data,signals:[a,a]}));
assert.throws(()=>td.net('bad',8,[[2,0],[1,3]]));
console.log('Sparse union, four-state, signed widths and measured clock edges passed');
