#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const {detectPage,classify}=require('../ui/js/pdf-labels.js');
const Index=require('../ui/js/pdf-label-index.js');
const row=(str,left=25,top=34,width=48,height=9,angle=0)=>({str,left,top,width,height,fontSize:8,angle});
const page=detectPage([row('Ｒ１０１   NA(1k)'),row('R101   NA(1k)',25.1),row('GND',10,20),row('GND',40,70),
  row('SYS_RST_N'),row('VCC_3V3'),row('U2B',0,0,12,60,-90),
  row('R48 C20',31,33,10,70,-90),row('DDR_DQ[7:0]'),row('2026-11-20'),row('1.8V'),row('3.3uF')],
  {width:595,height:842});
const one=text=>page.labels.filter(x=>x.text===text);
assert.equal(one('R101').length,1);
assert.equal(one('GND').length,2);
assert.equal(one('DDR_DQ[7:0]')[0].kind,'net');
assert.equal(one('SYS_RST_N')[0].kind,'net');
assert.equal(one('VCC_3V3')[0].kind,'power');
assert.equal(one('1.8V')[0].kind,'power');
assert.equal(one('3.3uF').length,0);
assert.equal(one('2026-11-20').length,0);
assert.equal(one('U2B')[0].kind,'ref');
assert.ok(one('R48')[0].y>one('C20')[0].y);
assert.equal(one('R48')[0].h,30);
assert.equal(classify('ADC_DATA_1199'),'net');
const prose=detectPage([
  row('ADC_CLK',4,10),
  row('Sample data on the rising edge of ADC_CLK.',4,50,310),
  row('ADC_CLK 信号上升沿保持稳定。',4,90,214),
  row('VCC_3V3 GND CS CLK',4,130,180)
],{page:1});
assert.deepEqual(prose.labels.filter(l=>l.key==='ADC_CLK').map(l=>l.kind),['net','note','note']);
assert.equal(prose.labels.filter(l=>l.context==='prose'&&l.key==='ADC_CLK').length,2);
assert.equal(prose.labels.find(l=>l.key==='GND').kind,'power');
assert.equal(prose.labels.find(l=>l.key==='CLK').kind,'net');
const pins=detectPage(['A1','B1','C1','D1','E1','F1','K1'].map((s,i)=>row(s,40,i*13)));
assert.ok(pins.labels.every(l=>l.kind==='pin'));
const parts=detectPage(['R1','R2','R3','R4','R5'].map((s,i)=>row(s,40,i*13)));
assert.ok(parts.labels.every(l=>l.kind==='ref'));
const idx=new Index();
idx.put(page);
idx.put({...parts,page:3});
idx.put(detectPage([],{page:2}));
assert.deepEqual(idx.remaining(4,false),[4]);
assert.deepEqual(idx.remaining(4,true),[2,4]);
assert.equal(idx.query({query:'=GND'}).matches,2);
assert.equal(idx.query({mode:'cross'}).matches,0);
assert.equal(idx.query({mode:'name',query:'=r1'}).matches,1);
assert.equal(idx.window(0,4)[0].text,'R1');
idx.put({...parts,page:4});
assert.equal(idx.query({mode:'cross'}).matches,10);
assert.deepEqual(idx.window(0,3).map(x=>x.page),[3,3,4]);
assert.equal(idx.query({mode:'cross',closed:['R1']}).length,13);
assert.equal(idx.query({mode:'cross',collapsed:true}).length,5);
assert.equal(idx.query({mode:'cross',collapsed:true,closed:['R1']}).length,7);
idx.put({...parts,page:4},new Map([[0,{kind:'net',text:'SCRUB',key:'SCRUB',hide:true}]]));
assert.equal(idx.query({mode:'edits'}).matches,1);
assert.equal(idx.window(1,1)[0].change,2);
assert.equal(idx.query({query:'SCRUB'}).matches,0);
idx.put({...parts,page:4});
assert.equal(idx.query({mode:'edits'}).matches,0);
for(const mode of ['page','name','cross']) {
  const {length}=idx.query({mode});
  const all=idx.window(0,length);
  assert.equal(all.length,length);
  for(let i=0;i<length;i++) assert.deepEqual(idx.window(i,3),all.slice(i,i+3));
}
console.log('PASS schematic detection, orientation, grouping, corrections, resume and virtual boundaries');

const store=require('../ui/js/pdf-label-store.js');
const documentKey=path=>JSON.stringify([4,path,['312899','6543','a2'],128]);
const from='C:\\设计\\A.1',to='C:\\设计\\A[2]';
const old=documentKey(from+'\\Sub\\Signal.pdf'),fresh=documentKey(to+'\\Sub\\Signal.pdf');
const moved=store.remap(old,from,to,true);
assert.equal(moved.key,fresh);
assert.equal(moved.path,to+'\\Sub\\Signal.pdf');
assert.equal(store.remap(old,from,to,false),null);
assert.equal(store.remap(old.replace('A.1','A.11'),from,to,true),null);
assert.equal(store.remap('not JSON',from,to,true),null);
assert.equal(store.remap(documentKey('C:\\X\\A.pdf'),'c:/x/a.pdf','C:\\X\\B.pdf',false).key,documentKey('C:\\X\\B.pdf'));
assert.equal(store.pageKey([{key:old}],old),old);
const catalog=[{key:fresh,pageKey:old}];
assert.equal(store.pageKey(catalog,fresh),old);
const copy=store.pageKey(catalog,old);
assert.notEqual(copy,old);
catalog.push({key:'other',pageKey:copy});
assert.notEqual(store.pageKey(catalog,old),copy);
assert.equal(store.pageKey(catalog,fresh),old);
console.log('Label storage keeps legacy keys, path boundaries and independent copies OK');

const {targetIndex,targetKey}=require('../ui/js/pdf-labels.js');
for (const [title,key] of [['U2','U2'],['Ｕ２','U2'],['R 1045','R1045'],['U10B - FPGA','U10B'],
  ['Designator: C1','C1'],['ADC_CLK','ADC_CLK'],['元件说明',''],['Introduction','']])
  assert.equal(targetKey(title),key,title);
const anchors=targetIndex();
anchors.add(row('WW  U2',10,12,46,9),
  [10,12,24,21, 24,12,38,21, 38,12,42,21, 42,12,46,21, 46,13,52,20, 52,13,56,20]);
anchors.add(row('U20',39,30,14,7));
anchors.add(row('GND',10,44,18,8));
anchors.add(row('GND',90,42,18,8));
anchors.add(row('R 1045',70,16,25,7));
const rect={left:7,top:10,width:90,height:30};
assert.deepEqual(anchors.locate({key:'U2',rect}),{left:46,top:13,width:10,height:7});
assert.equal(anchors.locate({key:'U',rect}),null);
assert.equal(anchors.locate({key:'GND',rect}),null,'do not choose a net outside the viewport');
assert.equal(anchors.locate({key:'GND'}),null,'ambiguous page-only target');
assert.equal(anchors.locate({key:'GND',point:{x:83,y:41}}).left,90);
assert.equal(anchors.locate({key:'R1045',rect}).left,70);
assert.equal(anchors.locate({source:{left:46,top:11,width:14,height:11}}),'U2');
assert.equal(anchors.locate({source:{left:0,top:0,width:200,height:100}}),'');
console.log('Label matches use glyph boxes, viewport and complete tokens OK');
