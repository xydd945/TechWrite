'use strict';
const assert=require('node:assert/strict');
const {execute,range}=require('../ui/js/text-query.js');
const match=(text,at,source='X')=>execute(text,{source,flags:'g',startAt:at,nearest:true});
assert.equal(match('X....X..........X',8).index,1);
assert.equal(match('X....X..........X',3).index,1,'prefer forward on equal distance');
assert.equal(match('..........X....X.',0).index,0);
assert.equal(match('X....X..........X',17).index,2);
assert.equal(match('abcdef__abcdef',4,'abcdef').index,0,'in match');
const text='a-123-a / b-456-b / c-789-c';
const ranges=[[2,5],[22,25]];
function replace(text,source,ranges,replacement,all=true){
  const opts={source,flags:'gm',ranges,nearest:true,startAt:0};
  const hits=execute(text,opts);
  assert(hits.count>0);
  const [from,to]=range(hits,0);
  return execute(text,{...opts,edit:{replacement,from,to,all,count:hits.count,caret:from}});
}
const twice=replace(text,'(?<=-)(?<num>\\d+)(?=-)',ranges,'[$<num>]');
assert.equal(twice.value,'a-[123]-a / b-456-b / c-[789]-c');
assert.deepEqual(twice.ranges,[[2,7],[24,29]]);
assert.equal(twice.replaced,2);
assert.deepEqual(ranges,[[2,5],[22,25]],'no mutation of the anchor');
const one=replace('clk clk clk clk','clk',[[4,11]],'clk_en',false);
assert.equal(one.value,'clk clk_en clk clk');
assert.deepEqual(one.ranges,[[4,14]]);
assert.equal(one.index,1);
assert.deepEqual(range(one,1),[11,14]);
assert.deepEqual(replace('LaaR','aa',[[1,3]],'').ranges,[[1,1]]);
assert.equal(replace('aaa','aa',[[1,3]],'b').value,'ab');
assert.equal(replace('x\nx\nx','^',[[2,4]],'!').value,'x\n!x\nx');
assert.equal(execute('wordword',{source:'\\bword\\b',flags:'g',ranges:[[4,8]]}).count,0);
assert.equal(execute('ababa',{source:'aba',flags:'g',ranges:[[0,2],[3,5]]}).count,0);
assert.throws(()=>execute('ab',{source:'a',flags:'g',ranges:[[0,3]]}),/选区/);
assert.throws(()=>execute('abc',{source:'a',flags:'g',ranges:[[0,2],[1,3]]}),/选区/);
assert.throws(()=>execute('aba',{source:'a',flags:'g',ranges:[[0,1]],edit:{count:2,all:true,replacement:''}}),/选区/);
for(const template of ['$&','$$','$1-$2','$0 $01 $12 $09 $30','$+ $<v> $<bad> $<opt>',"$"+String.fromCharCode(96)+"-$'","$$8","$$$&"]){
  const re=/(?<v>abc)(?<opt>def)?/gm;
  const original='|abcdef::abc |';
  const output=replace(original,re.source,[[1,12]],template);
  assert.equal(output.value,original.replace(re,template),template);
}
const many='OUT\n'+'sig\n'.repeat(100000)+'OUT\n';
const r=replace(many,'sig',[[4,many.length-4]],'signal');
assert.equal(r.replaced,100000);
assert.equal(r.value,'OUT\n'+'signal\n'.repeat(100000)+'OUT\n');
assert.equal(r.ranges[0][1],r.value.length-4);
console.log('PASS nearest, selection boundaries, multi-ranges, native captures, zero width and 100,000 scoped replacements');
