'use strict';
const assert=require('node:assert/strict');
const D=require('../ui/js/verification-data');
const source='TEST ?= adc\nSEED ?= 42 # chosen\nSEED ?= 99\n\techo demo\nPORT ?= $(shell echo value)\ndefine TESTS\nX ?= 1\nendef\nPASSWORD ?= x\nPATH ?= /tmp\n';
assert.deepEqual([...D.defaults(source)],[['TEST','adc'],['SEED','42']]);
assert.deepEqual(D.parameters({TEST:'adc_smoke',SEED:'0123'}),{TEST:'adc_smoke',SEED:'0123'});
for(const input of [{SHELL:'bash'},{TEST:'one;echo'},{MAKEFLAGS:'-n'},{SEED:'$(shell pwd)'},{TEST:'foo\nbar'},{PATH:'test'}])assert.throws(()=>D.parameters(input));
for(const path of ['/etc/x','../a','a/../../x','a\\..\\x','C:\\tmp\\a','\\path','a\0b','a//b','./file'])assert(!D.path(path),path);
const r=D.stream();
r.push('UVM_ERROR : 0\nUVM_FATAL : 0\nDW_ARTIFACT logs/index.html\nDW_ARTIFACT ../outside.html\nDW_CA');
r.push('SE {"test":"adc","seed":"9","status":"PASS","wave":"dump.fsdb","tick":"9007199254740993"}\r\n');
r.push('DW_CASE {"test":"a","seed":1,"status":"FAIL","target":"sim","source":"rtl/core.sv","line":3}\n');
r.push('DW_CASE {"test":"b","seed":1,"status":"SKIP"}\nDW_CASE {"test":"a","seed":2,"status":"PASS"}');
const s=r.finish();assert.equal(s.cases.length,4);
assert.equal(s.cases[0].tick,'9007199254740993');
assert.equal(s.cases[1].target,'sim');assert.equal(s.cases[1].issue.row,3);
assert.deepEqual(s.products,['logs/index.html','dump.fsdb']);assert(s.error);
const m=D.matrix(s.cases);assert.deepEqual(m.seeds,['9','1','2']);assert.equal(m.rows[1][1].get('2'),3);
for(const [line,failed] of [['UVM_ERROR : 0\nUVM_FATAL : 0',false],['UVM_ERROR : 2',true],['UVM_FATAL monitor.sv(11) @ 2ns',true]]){
 const x=D.stream();x.push(line);assert.equal(!!x.finish().error,failed);
}
const x=D.stream();x.push('UVM_ERROR tb/check.sv(18) @ 0 ns\n'+('X'.repeat(180000))+'\nUVM_ERROR : 0');
const info=x.finish();assert.equal(info.first.path,'tb/check.sv');assert(info.error);
console.log('PASS: Make parameter boundaries, incremental UVM status, artifacts, regression matrix and exact time');
