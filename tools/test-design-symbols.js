'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const symbols=require('../ui/js/design-symbols');
const rtl=path.join(__dirname,'../docs/example/Atlas/rtl');
const files=fs.readdirSync(rtl).filter(x=>x.endsWith('.sv')).map(file=>({path:file,text:fs.readFileSync(path.join(rtl,file),'utf8')}));
const index=symbols.build(files);
const target=index.resolve('capture_lane.sv',6,27);
assert.deepEqual(target,{module:'capture_lane',name:'enable'});
assert.deepEqual(index.resolve('atlas_top.sv',22,5),target);
assert.deepEqual(index.resolve('atlas_top.sv',22,13),{module:'atlas_top',name:'enable'});
assert.equal(index.resolve('atlas_top.sv',31,5).module,'atlas_csr');
const change=index.collect(target,'capture_en');
assert.equal(change.refs.length,4);
assert.equal(change.changes.length,2);
for(const item of change.changes){
  if(item.path==='atlas_top.sv')assert.equal(item.content,item.expected.replace('.enable(enable)','.capture_en(enable)'));
  else{
    assert.equal(item.path,'capture_lane.sv');assert.equal(item.content,item.expected.replaceAll('enable','capture_en'));
  }
}
assert.throws(()=>index.collect(target,'source'),/冲突/);
assert.throws(()=>index.collect(target,'assign'),/合法/);
assert.equal(index.collect({module:'capture_lane',name:'WIDTH'},'LEN').refs.filter(r=>r.role==='实例参数').length,1);
const sample=text=>symbols.build([{path:'test.sv',text}]);
const top='module top; logic enable, b; lane #(.W(1)) a(.enable),z(.*); other b0(.enable(enable)); endmodule';
const def='module lane #(parameter W=4)(input logic enable); // enable\n string s="enable"; assign a=enable; endmodule : lane\n';
const foo={module:'lane',name:'enable'},p=sample(def+top);
const a=p.collect(foo,'start_i').changes[0].content;
assert(a.includes('a(.start_i(enable)),z(.start_i(enable), .*)'));
assert(a.includes('other b0(.enable(enable))'));
assert(a.includes('// enable')&&a.includes('"enable"'));
assert(p.collect({module:'lane',name:'lane',moduleName:true},'core').changes[0].content.includes('endmodule : core'));
assert.throws(()=>sample(def+def+top).collect(foo,'on'),/重名/);
assert.throws(()=>sample(def.replace('assign a=enable;', 'begin logic enable; end')+top).collect(foo,'on'),/遮蔽/);
assert.throws(()=>sample(def+top.replace('logic enable,','logic')).collect(foo,'on'),/通配/);
const split=sample('module lane(enable, foo);input enable; output foo; assign foo=enable; endmodule');
assert.equal(split.collect(foo,'gate').refs.length,3);
console.log('Atlas, instance binding, implicit connections, declarations, shadow and ambiguity checks passed');
