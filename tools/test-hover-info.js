'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {place}=require('../ui/js/hover-info.js');
const file=name=>fs.readFileSync(path.join(__dirname,'..','ui',name),'utf8');

// CSS pixel geometry including opposite edges, near-corner anchors,
// viewports smaller than a tall card, and a clear path to the controls.
let placements=0;
for(const [width,height] of [[320,460],[810,520],[1440,940],[1920,1080]]){
  for(const preferred of ['side','above',undefined])for(const x of [0,20,.37*width,.7*width,width-33]){
    for(const y of [0,15,.47*height,.79*height,height-21]){
      const a={left:x,right:x+30,top:y,bottom:y+20};
      for(const h of [150,365,455]){
        const size={width:Math.min(366,width-20),height:h};
        const pos=place({width,height},a,size,preferred);
        assert.ok(pos.left>=10 && pos.top>=9 && pos.left+size.width<=width-9 && pos.top+pos.height<=height-9);
        assert.ok(pos.left>=a.right+9 || pos.left+size.width<=a.left-9 ||
          pos.top>=a.bottom+9 || pos.top+pos.height<=a.top-9,'target covered');
        assert.ok(pos.notch>=18 && pos.height>100);
        placements++;
      }
    }
  }
}

const html=file('index.html');
const markup=html.match(/<aside id="hover-card"[\s\S]*?<\/aside>/)[0];
const dom=new JSDOM('<body><button id="origin">origin</button>'+markup+'</body>',{
  url:'https://example.invalid',runScripts:'outside-only',pretendToBeVisual:true
});
const w=dom.window,d=w.document,get=id=>d.getElementById(id),card=get('hover-card');
let owner={},copy='',motion=false;
const SF=w.SF={layoutViewport:()=>({width:800,height:600}),motion:{enabled:()=>motion}};
w.eval(file('js/glyph.js'));
w.eval(file('vendor/editor/purify.min.js'));
w.eval(file('js/hover-info.js'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const paint=()=>delay(10);
const anchor={left:250,top:180,width:48,height:23};
const value=(title='test')=>({kind:'术语',title,body:'操作说明',anchor,owner:'term'});
const check=async()=>{
  w.localStorage.setItem('sf-desk-hover-delay','1000');
  const info=SF.info=SF.createHoverInfo({context:()=>owner,copy:(s,msg,cb)=>{copy=s;cb();}});
  assert.equal(info.delay(),1000);
  info.setDelay(20);info.setDwell(0);
  assert.equal(w.localStorage.getItem('sf-desk-hover-open-delay'),'0');
  let seen=0;
  info.preview('graph',anchor,()=>{seen++;return value();},{delay:20});
  info.hideSoon(0,'graph');await delay(35);
  assert.equal(seen,0,'premature leave performed work');
  info.text('正文','<img src=x onerror=1>',null,'term',anchor);
  assert.ok(!card.querySelector('img'),'plain text was interpreted as HTML');
  assert.equal(card.getAttribute('aria-hidden'),'false');
  info.hide('link');assert.ok(info.ownedBy('term'));
  get('hover-card-copy').click();assert.equal(copy,'<img src=x onerror=1>');
  info.hide();assert.equal(card.hidden,true);
  info.html('详情','<script>alert(1)</script><b>ok</b><img onerror=alert(1)>','term',anchor);
  assert.ok(!card.querySelector('script,img') && card.querySelector('b').textContent==='ok');
  info.hide();
  let resolve;
  info.preview('cite',anchor,()=>new Promise(r=>resolve=r));
  info.preview('term',anchor,()=>value('latest'));
  resolve(value('stale'));await paint();
  assert.equal(get('hover-card-title').textContent,'latest');
  info.hideSoon(5,'term');
  info.preview('term',anchor,()=>new Promise(r=>resolve=r),{key:'other'});
  await delay(15);resolve(value('later'));await paint();
  assert.equal(get('hover-card-title').textContent,'later','old close cancelled successor');
  info.hide();
  info.preview('cite',anchor,()=>new Promise(r=>resolve=r));
  owner={};resolve(value());await paint();
  assert.ok(card.hidden,'stale document opened a card');
  const origin=get('origin');origin.focus();
  info.show(value());
  get('hover-card-pin').click();
  assert.ok(info.pinned());
  info.preview('cite',anchor,()=>{throw Error('pinned replacement');});
  info.hideSoon(0,'term');assert.ok(info.ownedBy('term'));
  get('hover-card-pin').focus();
  get('hover-card-pin').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.ok(!info.pinned() && card.hidden);assert.equal(d.activeElement,origin);
  let clicks=0;
  info.show({...value(),actions:[{label:'定位',id:'locate',onClick:()=>clicks++}]});
  owner={};
  card.querySelector('[data-action=locate]').click();assert.equal(clicks,0,'stale action ran');
  motion=true;info.show(value());info.hide();
  info.show(value('reopened'));await delay(140);
  assert.ok(!card.hidden && get('hover-card-title').textContent==='reopened','retirement erased new content');
  info.hide();await delay(140);
  assert.ok(card.hidden && !get('hover-card-body').firstChild && !get('hover-card-actions').firstChild);
  console.log(placements+' placements, focus, copy, HTML safety, ownership, pin and async cancellation passed');
};
check().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>dom.window.close());
