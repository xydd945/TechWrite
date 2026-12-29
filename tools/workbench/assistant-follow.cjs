'use strict';
const assert=require('node:assert/strict');
module.exports=async({page,ev,wait,shot,native=false})=>{
  page.setDefaultTimeout(15500);
  const ball=page.locator('#assistant-ball'),dialog=page.locator('.orb-dialog:visible');
  const bounds=()=>dialog.boundingBox();
  const close=async()=>{await ev('SF.orb.close()');await wait(200)};
  const hit=()=>ball.evaluate(b=>{
    const rect=b.getBoundingClientRect();
    for(let h=.19;h<=.86;h+=.05)for(const fx of [.5,.43,.56,.29,.68]){
      const x=rect.x+rect.width*fx,y=rect.y+rect.height*h;
      if(b.contains(document.elementFromPoint(x,y)))return [x,y];
    }
  });
  async function move(point,dx,dy){
    assert(point,'missing pointer target');
    await page.mouse.move(...point);await page.mouse.down();
    await page.mouse.move(point[0]+dx,point[1]+dy,{steps:14});await page.mouse.up();await wait(210);
  }
  const near=(x,y,k)=>assert(Math.abs(x-y)<3,k+' '+x+' vs '+y);
  try{
    await page.locator('.tree-row[data-path$="capture_lane.sv"]').first().click();
    await wait(730);
    if(process.env.DW_OFFICE_PACK)await ball.locator('iframe.ready').waitFor();
    const doc=page.locator('#workspace');
    const original=await doc.boundingBox();
    await page.mouse.click(...await hit());await dialog.waitFor();await wait(240);
    await page.locator('#agent-input').fill('Atlas · check enable');
    const before=await bounds(),b=await ball.boundingBox();
    await move(await hit(),-105,-238);
    const follow=await bounds(),bb=await ball.boundingBox();
    near(follow.x-before.x,bb.x-b.x,'horizontal follow');
    assert(follow.y<before.y-10,'vertical follow');
    assert.deepEqual(await doc.boundingBox(),original,'chat must not reflow editor');
    await page.mouse.move(38,68);await wait(280);await shot('assistant-follow');
    // Moving the header freely allows the 8 grips to be tested away from the edges.
    const initial=await dialog.locator('header.orb-bar').boundingBox();
    await move([initial.x+28,initial.y+15],338-initial.x,138-initial.y);
    for(const dir of ['n','e','s','w','nw','se','sw','ne']){
      const a=await bounds(),grip=dialog.locator('[data-edge="'+dir+'"]'),g=await grip.boundingBox();
      const dx=dir.includes('w')?-13:dir.includes('e')?13:0;
      const dy=dir.includes('n')?-11:dir.includes('s')?11:0;
      await move([g.x+g.width/2,g.y+g.height/2],dx,dy);
      const next=await bounds();
      near(next.width-a.width,Math.abs(dx),dir+' width');
      near(next.height-a.height,Math.abs(dy),dir+' height');
      near(next.x+(dir.includes('w')?next.width:0),a.x+(dir.includes('w')?a.width:0),dir+' opposite X');
      near(next.y+(dir.includes('n')?next.height:0),a.y+(dir.includes('n')?a.height:0),dir+' opposite Y');
    }
    const sized=await bounds();
    await close();await ev('SF.agent.open()');await wait(320);
    const reopened=await bounds();
    near(sized.width,reopened.width,'width persisted');near(sized.height,reopened.height,'height persisted');
    assert.equal(await page.locator('#agent-input').inputValue(),'Atlas · check enable');
    await dialog.getByRole('button',{name:'固定对话框位置'}).click();
    const fixed=await bounds();
    await move(await hit(),-50,90);assert.deepEqual(await bounds(),fixed);
    await dialog.getByRole('button',{name:'恢复跟随精灵'}).click();
    const pos=await ball.boundingBox();
    await move(await hit(),50-pos.x,175-pos.y);
    const flipped=await bounds(),orb=await ball.boundingBox();
    assert(flipped.x>=orb.x+orb.width-1,'move to other side');
    await page.mouse.move(1200,112);await wait(280);await shot('assistant-resized');
    if(!native){
      await page.setViewportSize({width:620,height:500});await wait(340);
      const small=await bounds();
      assert(small.width+small.x<=620&&small.height+small.y<=500);
      await shot('assistant-narrow');
    }
    console.log('PASS anchored chat, 8 resize handles, content continuity, pin, reopen and flip');
  }catch(e){await shot('assistant-follow-error');throw e}
};
