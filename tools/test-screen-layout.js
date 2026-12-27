'use strict';
const assert=require('node:assert/strict');
const layout=require('../ui/js/screen-layout');
function monitor(name,x,y,w,h,dpi){
  return {name,scaleFactor:dpi,workArea:{position:{x,y},size:{width:w,height:h}}};
}
const data={screens:[monitor('main',0,0,1920,1040,1),monitor('high',-3840,-980,3840,2050,2),
  monitor('above',420,-2560,1400,2560,1.5)],primary:'main',main:{x:110,y:80,width:1200,height:810,monitor:'main'}};
const monitors=layout.monitors(data);
const [main,high,above]=monitors;
const old={x:300,y:60,width:920,height:665};
const record=layout.snapshot(old,main);
assert.deepEqual(layout.fit(main,record),old);
const big=layout.fit(high,record);
assert.equal(big.width/2,920);
assert.equal(big.height/2,665);
assert.equal(layout.screen(monitors,big).id,'high');
assert.equal(layout.destination(data,record,{x:600,y:-160}).id,'above');
assert.equal(layout.destination(data,record,{x:-3000,y:1}).id,'high');
assert.equal(layout.destination(data,{display:'removed'}).id,'main');
assert(!layout.reachable(big,[main]));
assert(layout.reachable(big,monitors));
const smaller=layout.fit(above,{width:3000,height:760,left:123,top:-44});
assert.equal(smaller.x,420);assert.equal(smaller.y,-2560);assert.equal(smaller.width,1400);
assert.deepEqual(layout.snapshot({...old,minimized:true},main,record),record);
assert.equal(layout.snapshot({...old,maximized:true},high,record).height,record.height);
for(let i=0;i<120;i++){
  const screen=monitors[i%monitors.length];
  const b=layout.fit(screen,{width:210+i*15,height:400+i*7},{x:100*i-2700,y:2000-50*i});
  assert(b.x>=screen.x&&b.y>=screen.y);
  assert(b.x+b.width<=screen.x+screen.width&&b.y+b.height<=screen.y+screen.height);
}
console.log('Mixed DPI, negative desktop coordinates, removal, work area and 120 placements passed');
