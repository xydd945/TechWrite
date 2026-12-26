#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const capture=require('../ui/js/circuit-snapshot.js');
const resistor=(name,selected=false)=>({
  getType:()=> 'ResistorElm',getInfo:()=>['resistor','10 kΩ'],getPostCount:()=>2,
  getLabelName:()=>name,getVoltageDiff:()=>1.65,getCurrent:()=>.000165,selected
});
const label={
  getType:()=> 'TextElm',getInfo:()=>['divider'],getPostCount:()=>0,
  getVoltageDiff(){throw Error('not connected');},getCurrent(){return NaN;}
};
const rails=[resistor('CLK'),resistor('CLK'),resistor('constructor',true)];
const list=[...rails,...Array(5000).fill(label),resistor('LAST')];
let reads=0;
const sim={
  getElements(){reads++;return list;},
  isRunning:()=>true,getNodeVoltage:()=>3.3,
  getSelectedElement(){throw Error('unnecessary second pass');}
};
const snapshot=capture(sim,'Divider.cir');
assert.equal(reads,1);
assert.equal(snapshot.elements.length,list.length);
assert.equal(snapshot.running,true);
assert.equal(snapshot.selected,snapshot.elements[2]);
assert.deepEqual(snapshot.nodes.map(item=>item.name),['CLK','constructor','LAST']);
assert.equal(snapshot.elements.at(-1).voltageDiff,1.65);
assert.deepEqual(snapshot.elements.at(-2),{type:'TextElm',info:['divider'],posts:0,current:null,voltageDiff:null});
assert.equal(JSON.parse(JSON.stringify(snapshot)).elements.length,5004);
const unavailable={...resistor('test'),getInfo(){throw Error('no text');},getCurrent:()=>NaN};
const legacy=capture({
  getElements:()=>[unavailable],getSelectedElement:()=>label,isSimRunning:()=>false
},'Legacy.cir');
assert.equal(legacy.selected.type,'TextElm');
assert.equal(legacy.elements[0].type,'ResistorElm');
assert.equal(legacy.elements[0].current,null);
assert.equal(legacy.nodes[0].voltage,null);
assert.equal(legacy.running,false);
assert.throws(()=>capture({...sim,getElements:()=>undefined},'invalid.cir'),/仿真/);
assert.throws(()=>capture({...sim,getElements(){throw Error('unavailable');}},'error.cir'),/unavailable/);
console.log('PASS full circuit snapshot, legacy state, absent probes, shared nodes and selection');
