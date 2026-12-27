#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const { Network, tileTree } = require('../ui/js/graph-index.js');
const Store = require('../ui/js/graph-store.js');
const node=(id, props={})=>({ id,title:id,type:'heading',...props });
const edge=(a,b,props={})=>({ id:a+'-'+b,from:a,to:{id:b},...props });
// Relayout of tall trees must preserve child offsets, separate branches and
// leave small (or already linear) drawings alone.
{
  const cell=(x,y,children=[])=>({x,y,w:140,h:36,children});
  const arms=Array.from({length:17},(_,i)=>cell(0,i*900,
    Array.from({length:11},(_,j)=>cell(220,i*900+j*56))));
  const joint=cell(0,0,arms),root=cell(-220,0,[joint]);
  assert.equal(tileTree(root,80),false);
  assert.equal(tileTree(root,206),true);
  assert.equal(tileTree(cell(0,0,[]),1000),false);
  const points=[root,joint,...arms.flatMap(x=>[x,...x.children])];
  for (let i=0;i<points.length;i++) for (let j=0;j<i;j++){
    const a=points[i],b=points[j];
    assert(Math.abs(a.x-b.x)>=140 || Math.abs(a.y-b.y)>=36);
  }
  for(const arm of arms)assert.equal(arm.children[10].y-arm.y,560);
  const snapshot=JSON.stringify(root);
  assert(tileTree(root,206));
  assert.equal(JSON.stringify(root),snapshot);
}
const doc=node('root',{type:'doc',root:true});
const nodes=[doc,node('x',{type:'anchor'}),node('y',{type:'url'}),node('z',{type:'doc'}),node('detached')];
const rels=[edge('root','x',{tree:true}),edge('x','y',{explicit:true}),edge('root','y',{shared:true}),
  edge('y','z'),edge('y','x',{citation:true}),edge('y','none'),edge('y','y'),edge('root','x',{treeDuplicate:true})];
const model=new Network(nodes,rels);
assert.deepEqual(model.trace('root','z').ids,['root','y','z']);
assert.deepEqual(model.trace('z','root').ids,['z','y','root']);
assert.equal(model.trace('z','root','','out'),null);
assert.deepEqual(model.trace('root','root').ids,['root']);
assert.equal(model.trace('x','detached'),null);
assert.equal(model.trace('x','root','cross'),null);
assert.deepEqual(Array.from(model.around('y',1,'','in').keys()),['y','x','root']);
assert.equal(model.around('root',2).size,4);
assert.equal(model.search('Ｙ','url','reference').length,1);
assert.equal(model.search('','doc').length,2);
assert.equal(model.arcs.length,6);
assert.equal(model.project({type:'doc'}).size,2);
assert.equal(model.project({kind:'tree'}).count,1);
assert.equal(model.project({path:model.trace('z','root')}).links[0].a.node.id,'y');

{
  const chain=Array.from({length:41},(_,i)=>node('clk-'+i));
  const arrows=chain.slice(1).map((n,i)=>i%2?edge(n.id,chain[i].id):edge(chain[i].id,n.id));
  const net=new Network(chain,arrows);
  const route=net.trace(chain[0].id,chain.at(-1).id);
  const projection=net.project({path:route});
  assert(projection.tracing);
  assert.equal(projection.links.length,40);
  const points=new Set(projection.cells.map(c=>c.x+':'+c.y));
  assert.equal(points.size,chain.length);
  for(const [i,link] of projection.links.entries()){
    assert.equal(link.a.step,i%2?i+1:i);
    assert.equal(link.b.step,i%2?i:i+1);
    assert.ok((Math.abs(link.a.x-link.b.x)===300&&link.a.y===link.b.y)||
      (Math.abs(link.a.y-link.b.y)===178&&link.a.x===link.b.x));
  }
  assert.equal(net.project().tracing,false);
}
function validate(network, members) {
  const scene=network.project({members});
  assert.equal(scene.owner.size,members.length);
  const represented=new Set(scene.cells.flatMap(c=>c.rows.map(n=>n.id)));
  assert.deepEqual(represented,new Set(members));
  assert.equal(scene.count,scene.cells.reduce((s,c)=>s+c.internal,0)+scene.links.reduce((s,c)=>s+c.count,0));
  assert.equal(new Set(scene.cells.map(c=>c.x+','+c.y)).size,scene.cells.length);
  if (scene.size>1) assert.ok(scene.cells.length>1);
  return scene;
}
const headings=[doc], edges=[];
for(let k=0;k<96;k++){
  const id='h-'+k;
  headings.push(node(id,{headingLevel:2,parentId:'root'}));
  edges.push(edge('root',id,{tree:true}));
  for(let i=0;i<128;i++){
    const leaf=id+'-'+i;
    headings.push(node(leaf,{headingLevel:3,parentId:id}));
    edges.push(edge(id,leaf,{tree:true}),edge(leaf,'root',{explicit:true}));
  }
}
const big=new Network(headings,edges);
let s=validate(big,headings.map(n=>n.id));
assert.equal(s.count,edges.length);
assert.ok(s.cells.length<30);
const stable=scene=>scene.cells.map(c=>[c.id,c.x,c.y]);
assert.deepEqual(stable(s),stable(big.project()));
const id=headings.at(-1).id;
let depth=0;
while(s.owner.get(id).rows.length>1) {
  const cohort=s.owner.get(id).rows.map(n=>n.id);
  s=validate(big,cohort);
  assert.ok(++depth<12);
}
assert.equal(s.owner.get(id).node.id,id);
const files=Array.from({length:15001},(_,i)=>node('f'+i,{type:'file',path:'C:/design/cpu/'+i+'.v'}));
const dir=new Network(files,[]);
assert.ok(validate(dir,files.map(n=>n.id)).cells.length>1);
assert.equal(dir.search('15000','file').length,1);
assert.equal(dir.project({members:['missing']}).size,0);

async function writes(){
  const fs=new Map(), messages=[];
  const api={readGraph:p=>fs.get(p),saveGraph:async(p,content,base)=>{
    assert.equal(base,fs.get(p)??null);await new Promise(resolve=>setImmediate(resolve));
    fs.set(p,content);
  }};
  const store=()=>new Store('file',api,m=>messages.push(m));
  const empty=()=>({version:2,docs:{},links:[],views:{}});
  const migrate=()=>({...empty(),docs:{hello:{}},extra:1});
  const start=store();
  const g=await start.load(x=>x,migrate,empty);
  assert.equal(Store.parse(fs.get('file')).extra,1);
  const next=store();
  const current=await next.load(x=>x,()=>{throw Error('unexpected');},empty);
  assert.deepEqual(current,g);
  const writes=[next.save({...current,n:1})];
  await Promise.resolve();
  writes.push(next.save({...current,n:2}),next.save({...current,n:3}));
  await Promise.all(writes);assert.ok(await next.flush());
  assert.equal(Store.parse(fs.get('file')).n,3);
  assert.equal(messages.length,0);
  fs.set('file.bak',fs.get('file'));
  for(const bad of ['','{}','not json','{"version":8}','[]',JSON.stringify({...empty(),links:[null]})]){
    fs.set('file',bad);
    const damaged=store();
    assert.equal((await damaged.load(x=>x,migrate,empty)).n,3);
    assert.ok(damaged.readOnly);
    assert.equal(await damaged.save(empty()),false);
    assert.equal(fs.get('file'),bad);
  }
  fs.delete('file.bak');
  const damaged=store();assert.deepEqual(await damaged.load(x=>x,migrate,empty),empty());
  assert.ok(damaged.readOnly);
  console.log('Graph projection, search, direction, identity, grouping, backups and ordered writes OK');
}
writes().catch(e=>{console.error(e);process.exitCode=1;});

const { Segments }=require('../ui/js/graph-curves.js');
const pen=new Segments(()=>({color:0x56deca,alpha:.72}));
pen.reset(1600,900,1.5);pen.lineWidth=2;pen.globalAlpha=.6;pen.setLineDash([4,4]);
assert.ok(!pen.curve(-200,20,-310,300,-160,800,-400,220));
assert.ok(pen.curve(-1e6,200,0,200,0,200,1e6,200));
assert.ok(pen.count<10,'offscreen dashes must not inflate the vertex buffer');
assert.equal(pen.data[6],4);
pen.reset(1600,900,2);
const coords=[30,25,140,670,1375,695,1500,50];
assert.ok(pen.curve(...coords));
assert.ok(pen.count>1 && pen.count<512);
for(let i=0;i<=1000;i++){
  const t=i/1000, v=1-t;
  const at=k=>v**3*coords[k]+3*t*v*v*coords[k+2]+3*v*t*t*coords[k+4]+t**3*coords[k+6];
  const px=at(0),py=at(1);let error=Infinity;
  for(let n=0;n<pen.count;n++){
    const idx=n*12;
    const x=pen.data[idx],y=pen.data[idx+1],dx=pen.data[idx+2]-x,dy=pen.data[idx+3]-y;
    const w=Math.min(1,Math.max(0,((px-x)*dx+(py-y)*dy)/(dx*dx+dy*dy)));
    error=Math.min(error,Math.hypot(x+w*dx-px,y+w*dy-py));
  }
  assert.ok(error*2<.19,'subpixel cubic deviation');
}
pen.arrow(1500,50,1.1);
assert.ok(pen.data[(pen.count-1)*12+4]<0);

const graphStyle=require('../ui/js/graph-style.js');
// Independently check the implicit boundary at every degree, including
// tiny overview nodes and pixels on the transitions into rounded corners.
for(const shape of ['rect','circle','triangle','diamond']) {
  for(const k of [.06,.18,.75,1,1.5,4.5]) {
    const hw=(shape==='rect'?81:20)*k,hh=20*k,r=10*k;
    for(let angle=0;angle<360;angle++){
      const dx=Math.cos(angle*Math.PI/180),dy=Math.sin(angle*Math.PI/180);
      const {x,y}=graphStyle.boundary(shape,hw,hh,r,dx,dy);
      const a=Math.abs(x)/hw,b=y/hh;
      const distance=shape==='triangle'?Math.max(2*a-b,b)-1:
        shape==='circle'?a*a+b*b-1:shape==='diamond'?a+Math.abs(b)-1:
        Math.hypot(Math.max(0,Math.abs(x)-hw+r),Math.max(0,Math.abs(y)-hh+r))-r;
      assert.ok(Math.abs(distance)<1e-7,shape+' zoom '+k+' degrees '+angle);
      assert.ok(x*dx+y*dy>0 && Math.abs(x*dy-y*dx)<1e-8);
    }
  }
}
pen.reset(800,600,1.5);
graphStyle.arrow(pen,40,55,0,3);
assert.equal(pen.data[2],37);
assert.ok(pen.data[4]<0 && pen.data[4]>-1.3);
