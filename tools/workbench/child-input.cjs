'use strict';
// WebView2 pop-outs can be absent from Playwright's page list. Drive the
// actual child WebView input pipeline, never the workstation's global mouse.
const {once}=require('node:events');
const fs=require('node:fs');
const assert=require('node:assert/strict');

module.exports=async function childInput(port,url,action){
  assert(Number.isInteger(port)&&port>0);
  const list=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
  const child=list.find(t=>t.type==='page'&&t.url===url);
  assert(child,'Detached test window is not reachable');
  const address=new URL(child.webSocketDebuggerUrl);
  assert(['localhost','127.0.0.1'].includes(address.hostname)&&address.port===String(port)&&address.protocol==='ws:');
  const ws=new WebSocket(address);
  await once(ws,'open');
  let id=0;
  const send=async(method,params={})=>new Promise((resolve,reject)=>{
    const number=++id;
    const timer=setTimeout(()=>done(Error('Child CDP timeout '+method)),5000);
    const receive=e=>{
      const msg=JSON.parse(e.data);
      if(msg.id===number)done(msg.error&&Error(msg.error.message),msg.result);
    };
    function done(err,result){
      clearTimeout(timer);ws.removeEventListener('message',receive);
      if(err)reject(err);else resolve(result);
    }
    ws.addEventListener('message',receive);
    ws.send(JSON.stringify({id:number,method,params}));
  });
  const mouse=(type,x,y,extra={})=>send('Input.dispatchMouseEvent',{type,x,y,...extra});
  try{
    await send('Page.bringToFront');
    await action({
      move:(x,y,pressed=false)=>mouse('mouseMoved',x,y,{buttons:pressed?1:0,button:pressed?'left':'none'}),
      down:(x,y)=>mouse('mousePressed',x,y,{button:'left',buttons:1,clickCount:1}),
      up:(x,y)=>mouse('mouseReleased',x,y,{button:'left',buttons:0,clickCount:1}),
      wheel:(x,y,deltaY,modifiers=0)=>mouse('mouseWheel',x,y,{deltaX:0,deltaY,modifiers}),
      async click(x,y){
        await this.move(x,y);await this.down(x,y);await this.up(x,y);
      },
      async right(x,y,modifiers=0){
        await mouse('mousePressed',x,y,{button:'right',buttons:2,clickCount:1,modifiers});
        await mouse('mouseReleased',x,y,{button:'right',buttons:0,clickCount:1,modifiers});
      },
      async shot(file){
        const {data}=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(file,Buffer.from(data,'base64'));
      }
    });
  }finally{ws.close();}
};
