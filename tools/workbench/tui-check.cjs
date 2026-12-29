'use strict';
const assert=require('node:assert/strict');
module.exports=async args=>{
  const {page,port,ev,wait,shot,output}=args;
  await require('./preset-sftp-check.cjs')({...args,tui:async read=>{
    await page.waitForFunction(()=>SF.terminal.activeTerm()?.term.modes.mouseTrackingMode==='drag');
    const id=await ev('SF.terminal.activeTerm().uid');
    const logs=[];
    async function press(phase){
      await wait(370);
      const last=await read();
      const geometry=await page.evaluate(()=>{
        const {term,el,uid}=SF.terminal.activeTerm();
        const doc=el.ownerDocument,rect=el.querySelector('.xterm-screen').getBoundingClientRect();
        const cw=rect.width/term.cols,ch=rect.height/term.rows;
        return {uid,url:doc.URL,doc:doc===document,owner:term.element.ownerDocument===doc&&term.options.documentOverride?.defaultView===doc.defaultView,tracking:term.modes.mouseTrackingMode,
          x:rect.left+cw*5.5,y:rect.top+ch*3.5,dx:cw*3,dy:ch*2};
      });
      assert.equal(geometry.uid,id);
      const {x,y,dx,dy}=geometry;
      if(geometry.doc){
        await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy);
        await page.mouse.up();await page.mouse.wheel(0,-120);
      }else{
        await require('./child-input.cjs')(port,geometry.url,async mouse=>{
          await mouse.move(x,y);await mouse.down(x,y);await mouse.move(x+dx,y+dy,true);
          await mouse.up(x+dx,y+dy);await mouse.wheel(x+dx,y+dy,-120);
          await wait(120);
          await mouse.shot(require('node:path').join(output,'tui-window.png'));
        });
      }
      await wait(330);
      const data=await read(),events=Buffer.from(data.mouse.slice(last.mouse.length),'hex').toString('ascii');
      const parts=events.match(/\x1b\[<\d+;\d+;\d+[Mm]/g)||[];
      console.log(phase,geometry.owner?'owner':'original','CDP',JSON.stringify(parts));
      logs.push(parts);assert.equal(data.sessions,1);assert.equal(data.shells,1);
    }
    await press('docked');await shot('tui-docked');
    assert(await ev('SF.screens.detach("terminal")'));
    try{await press('detached')}finally{await ev('SF.screens.collect("terminal")')}
    await press('reattached');
    assert.deepEqual(logs[0],['\x1b[<0;6;4M','\x1b[<32;9;6M','\x1b[<0;9;6m','\x1b[<64;9;6M']);
    assert.deepEqual(logs[1],logs[0]);assert.deepEqual(logs[2],logs[0]);
    console.log('PASS xterm SGR press, drag, release and wheel over SSH across window transfers');
  }});
};
