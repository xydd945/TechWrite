'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const plan=require('../../ui/js/logic-plan');
const lines=fs.readFileSync('reference.out','utf8').split(/\r?\n/).filter(x=>x.startsWith('DATA '));
assert.equal(lines.length,128);
const pins=['a','b','lhs','rhs','iq'].map((name,id)=>({name,id,bits:id===4?128:8,signed:[2,3].includes(id),dimensions:id===4?[[3,0],[1,0],[15,0]]:[]}));
const tests=[['a+b'],['a+b',{width:9}],['a*b',{width:16}],['lhs+rhs'],['lhs >>> 3'],['{b[1:0],a[7:3],b[7]} ^ (a & ~b)'],['(lhs<rhs) ? a : b'],['iq[1][0]']].map(([expr,opts])=>plan.compile(expr,pins,opts));
const bits=n=>parseInt(n,16).toString(2).padStart(8,'0');
for(const line of lines){
  const [,x,y,...want]=line.split(/\s+/);
  const input={a:bits(x),b:bits(y),lhs:bits(x),rhs:bits(y),iq:0x00800070006000500040003000200010n.toString(2).padStart(128,'0')};
  for(const [i,formula] of tests.entries())assert.equal(parseInt(formula.read(k=>input[k]),2),parseInt(want[i],16),formula.expression+' '+line);
}
console.log('Verilator matched '+lines.length*tests.length+' known expression values');
