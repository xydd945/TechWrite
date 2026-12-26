'use strict';
const assert=require('node:assert/strict');
const {caption,prepare,alignInputs,width,localPin,usePinAnchors}=require('../ui/js/hdl-display.js');

const moduleId="$paramod\\capture_lane\\WIDTH=s32'"+(16).toString(2).padStart(32,'0');
assert.equal(caption(moduleId),'capture_lane · WIDTH=16');
assert.equal(caption("$paramod\\m\\D=s8'11111111\\Q=4'1001"),'m · D=-1, Q=9');
assert.equal(caption("$paramod\\m\\UNSIGNED=64'"+"1".repeat(64)),'m · UNSIGNED=18446744073709551615');
assert.equal(caption("$paramod$4ca12\\capture_lane"),'capture_lane');
assert.equal(caption("$paramod\\m\\UNKNOWN=2'1x"),'m');
assert.equal(caption("$paramod\\m\\INVALID=32'11"),'m');
assert.equal(caption("$paramod\\m\\WIDE=65'"+"1".repeat(65)),'m');
assert.equal(caption("$paramod\\m\\"+'LONG'.repeat(13)+"=1'0"),'m · 1 参数');
for(const plain of ['top','u_lane','$paramod\\','$paramodd\\f','','\\foo',null])assert.equal(caption(plain),plain);
const cell={
  data:{celltype:moduleId,size:{width:78,height:120}},
  get(key){return this.data[key];},set(key,v){this.data[key]=v;},
  attr(key,value){this.attrs={key,value};},
  initialize(ports){this._preprocessPorts(ports);},
  _preprocessPorts(ports){for(const port of ports)port.attrs={iolabel:{text:port.name}};}
};
const ports=[{name:'clk',group:'in',bits:1},{name:'sample',group:'out',bits:128}];
prepare(cell);
prepare(cell);
cell.initialize(ports);
assert.deepEqual(ports.map(p=>p.attrs.iolabel.refX),[31,-31]);
assert.equal(cell.data.celltype,moduleId);
assert.equal(cell.attrs.value.title,moduleId);
assert.equal(cell.attrs.value['aria-label'],moduleId);
assert.equal(cell.attrs.value.text,'capture_lane · WIDTH=16');
assert.deepEqual(cell.data.size,{width:78,height:162});
const label={getBBox:()=>({width:239})};
assert.equal(width({model:cell,el:{querySelector:()=>label}},110),263);
assert.equal(width({model:cell},110),172);
assert.equal(width({model:{}},104),104);
assert.equal(width({model:{get:k=>k==='type'?'Input':2}},96),124);
const old={xAlignment:'center',yAlignment:'middle',preserve:true};
const attrs={valinput:old};
alignInputs({Input:{prototype:{defaults:{attrs}}}});
assert.equal(old.xAlignment,'center');
assert.deepEqual(attrs.valinput,{preserve:true,refX:4,refY:4,refWidth:-34,refHeight:-8});

const root={};
const affine=(parentElement,...matrices)=>({
  parentElement,transform:{baseVal:{numberOfItems:matrices.length,getItem:i=>({matrix:matrices[i]})}}
});
const parent=affine(root,{a:0,b:1,c:-1,d:0,e:40,f:5});
const pin=affine(parent,{a:1,b:0,c:0,d:1,e:7,f:3},{a:2,b:0,c:0,d:3,e:0,f:0});
pin.cx={baseVal:{value:1}};
pin.cy={baseVal:{value:2}};
assert.deepEqual(localPin(pin,root),{x:31,y:14});
assert.equal(localPin(pin,{}),null);
let fallback=0;
const args={rotate:true},ctx={};
const options={defaultAnchor:{name:'center',args},anchorNamespace:{center(_view,_magnet,_ref,params){
  assert.equal(this,ctx);
  assert.equal(params,args);
  return ++fallback;
}}};
const link={model:{get:key=>key==='source'?{port:0}:null},options:{}};
usePinAnchors({options,getLayerView:n=>n==='labels',model:{getLinks:()=>[42]},findViewByModel:id=>id===42?link:null});
assert.equal(link.options.labelsLayer,'labels');
assert.equal(options.labelsLayer,true);
const view={el:root,findPortNode:p=>p===0?{querySelector:()=>pin}:null,model:{
  angle:()=>0,getBBox:()=>({center:()=>({x:0,y:0})}),position:()=>({x:100,y:200})
}};
const anchor=end=>options.defaultAnchor.call(ctx,view,null,null,{},end,link);
assert.deepEqual(anchor('source'),{x:131,y:214});
assert.equal(anchor('target'),1);
view.model.angle=()=>90;
assert.equal(anchor('source'),2);
const custom={defaultAnchor:{name:'left'}};
usePinAnchors({options:custom});
assert.equal(custom.defaultAnchor.name,'left');
console.log('HDL display helpers verified');
