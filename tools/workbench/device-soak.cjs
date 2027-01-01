'use strict';
const assert=require('node:assert/strict');
// No network other than explicit ephemeral loopback sockets.
module.exports=async({page,ev,wait,native})=>{
  assert(native);
  await ev("SF.layoutStudio.apply('links');SF.workbench.open('lab-network');true");await wait(420);
  await page.evaluate(()=>{
    const hub=SF.deviceHub,invoke=SF.api.invoke;
    const events=new Map(),latency=[];
    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    SF.api.invoke=async(name,a,...rest)=>{
      if(name!=='device_request')return invoke(name,a,...rest);
      const {session,op}=a.payload,t=performance.now();
      const result=await invoke(name,a,...rest);
      if(op==='read'&&result.items.length){
        const list=events.get(session)||[];
        list.push(...result.items.map(x=>x.kind==='rx'?hub.decode(x.data)[2]:x.kind));events.set(session,list);
      }
      latency.push(performance.now()-t);
      return result;
    };
    window.batch=async(start,n)=>{
      const issues=[],delays=[0,1,4,13,36,40,80,95,98,99,100,103,107,156,182,198,200,202];
      for(let k=start;k<start+n;k++){
        const a=new hub.Session('lab-network','Check '+k,{kind:'udp',bind:'127.0.0.1:0'});
        await a.connect();
        const b=new hub.Session('lab-network','Second '+k,{kind:'udp',bind:'127.0.0.1:0',target:a.endpoint.local});
        await b.connect();
        SF.devicePanels.choose(a);
        const t=performance.now();await pause(delays[k%delays.length]);
        const actualDelay=Math.round(performance.now()-t);
        try{
          for(let i=0;i<15;i++)await b.transmit(Uint8Array.of(0,255,i,3));
          await a.transmit(Uint8Array.of(0,255,225,5),{peer:b.endpoint.local});
          const startWait=performance.now();
          while((a.rxCount<15||b.rxCount<1)&&performance.now()-startWait<640)await pause(10);
          const expected=Array.from({length:15},(_,i)=>i);
          const got=a.raw.filter(r=>r.direction==='rx').map(r=>r.bytes[2]);
          if(a.rxCount!==15||b.rxCount!==1||got.join()!==expected.join()||b.lastRx?.bytes?.[2]!==225){
            const unclaimed=await hub.request('','read',a.token);
            issues.push({k,actualDelay,got,unclaimed:unclaimed.items.length,fromHost:events.get(a.token),reply:events.get(b.token),replyCount:b.rxCount,
              state:[a.state,b.state],errors:[a.error,b.error],maxIPC:Math.round(Math.max(...latency))});
          }
        }finally{events.clear();latency.length=0;await a.dispose();await b.dispose();}
      }
      return issues;
    };
  });
  const failures=[];
  for(let b=0;b<6;b++){
    const issues=await ev('batch('+b*12+',12)');failures.push(...issues);
    console.log('UDP loopback rounds',12*(b+1),'failed',failures.length,JSON.stringify(issues.slice(0,2)));
  }
  assert.equal(failures.length,0);
  console.log('PASS 1152 UDP datagrams in 72 new desktop session pairs');
};
