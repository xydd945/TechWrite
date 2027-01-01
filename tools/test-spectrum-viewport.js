'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const source=['plot-surface','spectrum-chart'].map(name=>
  fs.readFileSync(path.resolve(__dirname,'../ui/js/'+name+'.js'),'utf8')).join('\n');

(async()=>{
  const frames=new Map(),pending=[],labels=[],paths=[],bars=[],errors=[],clears=[];
  let uid=0,current=[];
  class Path {
    closePath(){}
    moveTo(){}
    lineTo(){}
  }
  const ctx={
    setTransform(){},clearRect(...rect){clears.push(rect)},beginPath(){current=[]},moveTo(x,y){current.push([x,y])},
    lineTo(x,y){current.push([x,y])},fillRect(...args){bars.push(args)},stroke(){paths.push(current)},
    fillText(label){labels.push(label)},save(){},restore(){},rect(){},clip(){},fill(){},arc(){},setLineDash(){},
    measureText(){return {width:12}},createLinearGradient(){return {addColorStop(){}}}
  };
  const view={devicePixelRatio:1.5,getComputedStyle:()=>({getPropertyValue:()=>''}),
    requestAnimationFrame(cb){frames.set(++uid,cb);return uid},cancelAnimationFrame(id){frames.delete(id)}};
  const doc={defaultView:view};
  const el=()=>({ownerDocument:doc,style:{},setAttribute(){},addEventListener(){},getContext(){ctx.canvas=this;return ctx}});
  doc.createElement=el;
  const host={clientWidth:500,clientHeight:290,append(){}};
  const s={id:'ADC',color:'#15d285',bins:8193,info:{first:0,step:1,peak:null}};
  const state={lines:[s],active:s.id,span:120,units:'linear',markers:[]};
  const SF={lab:{el},sampleData:{visible:(_info,n,a,b)=>[Math.max(0,Math.floor(a)),Math.min(n,Math.ceil(b)+1)]},
    spectralEngine:{query(id,lo,hi,pixels){
      return new Promise(resolve=>pending.push({id,lo,hi,pixels,resolve}));
    }}};
  vm.runInNewContext(source,{window:{SF},ResizeObserver:class{observe(){}disconnect(){}},Path2D:Path,clearTimeout,setTimeout});
  const plot=SF.spectralChart.chart(host,state,{report:e=>errors.push(String(e)),inspect(){}});
  function paint(){
    const batch=[...frames.values()];frames.clear();
    for(const cb of batch)cb();
  }
  function batch(lo,hi){
    const data=new Float64Array((hi-lo)*2);
    for(let i=lo;i<hi;i++){
      data[(i-lo)*2]=i;
      data[(i-lo)*2+1]=i===4097?1:i===4096?0:.05;
    }
    return data;
  }
  async function answer(){
    const {lo,hi,resolve}=pending.shift();
    resolve(batch(lo,hi));await new Promise(r=>setImmediate(r));paint();
  }
  // A single narrow peak immediately adjacent to a zero must not disappear
  // when both are projected onto the same physical pixel.
  paint();
  assert.equal(pending.length,1);
  assert.equal(pending[0].pixels,641);
  await answer();assert.equal(pending.length,0);assert.equal(errors.length,0);
  assert.deepEqual(clears.at(-1),[0,0,750,435],'clear the full high-DPI backing store');
  const x=56+427*4097/8192,y=30+230*(1.07-1)/1.07;
  assert(paths.flat().some(([a,b])=>Math.abs(x-a)<1e-7&&Math.abs(y-b)<1e-7),'moved or dropped peak');
  assert(bars.some(([a,b,w,h])=>a===Math.floor(x*1.5)&&Math.abs(y-b)<1e-7&&w===1&&Math.abs(b+h-260)<1e-7),'lost adjacent valley');
  const count=()=>labels.filter(x=>x==='幅值').length;
  const before=count();
  for(let i=0;i<17;i++){
    state.zoom=[2048+i,4980+i];plot.schedule();paint();
  }
  assert.equal(pending.length,1,'unbounded requests in flight');
  assert.equal(count()-before,17,'pending refinement starved navigation');
  await answer();assert.equal(pending.length,1);
  assert.deepEqual([pending[0].lo,pending[0].hi],[2064,4997]);
  await answer();assert.equal(pending.length,0);
  // A new view with a few exact bins must fall back to the continuous curve.
  bars.length=0;
  state.zoom=[4085,4104];plot.schedule();paint();await answer();
  assert.equal(bars.length,0);assert.deepEqual(errors,[]);
  state.zoom=[4090,4115];plot.schedule();paint();
  plot.dispose();const drawn=count();await answer();
  assert.equal(count(),drawn);assert.equal(frames.size,0);
  console.log('PASS exact peak/valley positions, high DPI, redraw while pending, coalescing, close and stale results');
})().catch(e=>{console.error(e);process.exitCode=1});
