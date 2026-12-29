'use strict';
const assert=require('node:assert/strict');
const {attach,fit,resize,limits}=require('../ui/js/assistant-bounds.js');
for(const [w,h] of [[172,144],[320,240],[620,490],[782,620],[1370,910],[3440,1480]]){
  const {top,bottom,margin,right,minW,minH}=limits(w,h);
  const inside=b=>{
    assert(b.left>=margin-.01&&b.top>=top-.01&&b.width>=minW-.01&&b.height>=minH-.01);
    assert(b.left+b.width<=right+.01&&b.top+b.height<=bottom+.01);
  };
  for(const size of [{width:46,height:46},{width:180,height:240}]){
    for(const dx of [0,.5,1])for(const dy of [0,.5,1]){
      const orb={left:(w-size.width)*dx,top:(h-size.height)*dy,...size};
      const preferred={width:496,height:610};
      const placed=attach(w,h,orb,preferred);
      inside(placed);
      if(w>=1370)assert(placed.left>=orb.left+orb.width||placed.left+placed.width<=orb.left);
      inside(fit(w,h,{left:-600,top:4000,width:3500,height:909}));
      for(const edge of ['n','s','w','e','nw','ne','sw','se']){
        for(const delta of [6,-75,2000,-2000]){
          const b=resize(w,h,placed,edge,delta,-delta);
          inside(b);
          if(edge.includes('w'))assert(Math.abs(placed.left+placed.width-b.left-b.width)<.01);
          if(edge.includes('n'))assert(Math.abs(placed.top+placed.height-b.top-b.height)<.01);
          if(!edge.includes('w'))assert.equal(b.left,placed.left);
          if(!edge.includes('n'))assert.equal(b.top,placed.top);
        }
      }
    }
  }
}
// A small drag near the edge must move the dialog too, with and without
// a local model pack. A full-size dialog has no cross-axis travel to map.
for(const size of [{width:46,height:46},{width:180,height:240}]){
  const screen=[1500,946],dialog={width:496,height:610};
  const tops=[8,48,400,screen[1]-size.height-77,screen[1]-size.height-37];
  const placed=tops.map(top=>attach(...screen,{left:1280,top,...size},dialog));
  for(let i=1;i<placed.length;i++)assert(placed[i].top>placed[i-1].top,'no dead zone while moving up or down');
}
console.log('PASS avatar placement, window bounds and all eight resize grips');
