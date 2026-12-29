'use strict';
const assert=require('node:assert/strict');
module.exports=async args=>{
  const {page,port,ev,wait,shot,output}=args;
  await require('./preset-sftp-check.cjs')({...args,tui:async read=>{
    await page.waitForFunction(()=>SF.terminal.activeTerm()?.term.modes.mouseTrackingMode==='drag');
    const id=await ev('SF.terminal.activeTerm().uid');
    const logs=[];
    async function press(phase,expected=id,shells=1){
      await wait(370);
      const last=await read();
      const geometry=await page.evaluate(()=>{
        const {term,el,uid}=SF.terminal.activeTerm();
        const doc=el.ownerDocument,rect=el.querySelector('.xterm-screen').getBoundingClientRect();
        const cw=rect.width/term.cols,ch=rect.height/term.rows;
        return {uid,url:doc.URL,doc:doc===document,owner:term.element.ownerDocument===doc&&term.options.documentOverride?.defaultView===doc.defaultView,tracking:term.modes.mouseTrackingMode,
          x:rect.left+cw*5.5,y:rect.top+ch*3.5,dx:cw*3,dy:ch*2};
      });
      assert.equal(geometry.uid,expected);
      const {x,y,dx,dy}=geometry;
      if(geometry.doc){
        await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy);
        await page.mouse.up();await page.mouse.wheel(0,-120);
      }else{
        await require('./child-input.cjs')(port,geometry.url,async mouse=>{
          await mouse.move(x,y);await mouse.down(x,y);await mouse.move(x+dx,y+dy,true);
          await mouse.up(x+dx,y+dy);await mouse.wheel(x+dx,y+dy,-120);
          await wait(220);
          await mouse.shot(require('node:path').join(output,'tui-window.png'));
        });
      }
      await wait(330);
      const data=await read(),events=Buffer.from(data.mouse.slice(last.mouse.length),'hex').toString('ascii');
      const parts=events.match(/\x1b\[<\d+;\d+;\d+[Mm]/g)||[];
      await page.waitForFunction(()=>{
        const t=SF.terminal.activeTerm().term.buffer.active;
        return ['PRESS','DRAG','RELEASE','WHEEL'].every((s,i)=>t.getLine(3+i)?.translateToString(true).startsWith(s));
      },null,{timeout:2600});
      console.log(phase,geometry.owner?'owner':'original','CDP',JSON.stringify(parts));
      logs.push(parts);assert.equal(data.sessions,1);assert.equal(data.shells,shells);
    }
    await press('docked');await shot('tui-docked');
    assert(await ev('SF.screens.detach("terminal")'));
    try{await press('detached')}finally{await ev('SF.screens.collect("terminal")')}
    await press('reattached');
    assert.deepEqual(logs[0],['\x1b[<0;6;4M','\x1b[<32;9;6M','\x1b[<0;9;6m','\x1b[<64;9;6M']);
    assert.deepEqual(logs[1],logs[0]);assert.deepEqual(logs[2],logs[0]);
    console.log('PASS xterm SGR press, drag, release and wheel over SSH across window transfers');
    assert(await ev('SF.screens.detach("terminal")'));
    try{
      const other=await ev('(async()=>{const t=await SF.terminal.openRemote(SF.remote.currentSessionId(),{x11:false});return t?.uid})()');
      assert(other&&other!==id);
      await page.waitForFunction(()=>SF.terminal.activeTerm()?.term.modes.mouseTrackingMode==='drag');
      await press('new-in-detached',other,2);
      const at=await read();
      const pointer=await page.evaluate(()=>{
        const {el,term}=SF.terminal.activeTerm(),r=el.querySelector('.xterm-screen').getBoundingClientRect();
        return {url:el.ownerDocument.URL,x:r.left+r.width/term.cols*5.5,y:r.top+r.height/term.rows*3.5};
      });
      await require('./child-input.cjs')(port,pointer.url,async mouse=>{
        await mouse.click(pointer.x,pointer.y);await mouse.right(pointer.x,pointer.y);
      });
      await wait(260);
      const click=Buffer.from((await read()).mouse.slice(at.mouse.length),'hex').toString('ascii');
      const blocked=await ev('SF.actionMenu.isOpen()');
      console.log('Stationary left/right',JSON.stringify(click),'desktop menu',!!blocked);
      assert.deepEqual(click.match(/\x1b\[<\d+;\d+;\d+[Mm]/g),['\x1b[<0;6;4M','\x1b[<0;6;4m','\x1b[<2;6;4M','\x1b[<2;6;4m']);
      assert(!blocked,'TUI owns right-click while mouse tracking is active');
      await require('./child-input.cjs')(port,pointer.url,mouse=>mouse.right(pointer.x,pointer.y,8));
      await wait(160);
      assert(await ev('!!SF.actionMenu.isOpen()'),'Shift+right-click opens the local terminal menu');
      await ev('SF.actionMenu.hide()');
      assert.deepEqual(logs.at(-1),logs[0]);
      await page.evaluate(uid=>SF.terminal.select(uid),id);
      await press('original-tab',id,2);
      assert.deepEqual(logs.at(-1),logs[0]);
      await page.evaluate(uid=>SF.terminal.select(uid),other);
    }finally{await ev('SF.screens.collect("terminal")')}
    await press('new-after-return',await ev('SF.terminal.activeTerm().uid'),2);
    assert.deepEqual(logs.at(-1),logs[0]);
    // Add output only to the isolated test terminal. Never send a test
    // command to a real shell or change the user's system clipboard.
    const result=await page.evaluate(async()=>{
      const {term,el}=SF.terminal.activeTerm();
      const rows=Array.from({length:750},(_,i)=>i%20===0?'STATUS_SAMPLE '+i:'line '+i);
      const data='\x1b[?1002l\x1b[?1006l\x1b[?1049l\x1b[2J\x1b[H'+rows.join('\r\n');
      await new Promise(r=>term.write(data,r));
      term.scrollToLine(428);
      const origin=term.buffer.active.viewportY+Math.floor(term.rows/2);
      SF.find.open(SF.terminal.findTargetFor(el),'STATUS_SAMPLE');
      const found=term.getSelectionPosition()?.start?.y;
      let text=term.getSelection();
      const n=SF.find.state().results.count;
      SF.find.close();
      return {origin,found,text,n};
    });
    console.log('Terminal scrollback',JSON.stringify(result));
    assert.match(result.text,/STATUS_SAMPLE/);assert(Math.abs(result.origin-result.found)<=10);assert(result.n>=35);
    console.log('PASS two SSH shell channels, new tab opened in child, tab switching and scrollback anchor');
  }});
};
