/* DWV3 columns use u64 absolute ticks. Convert to local rendering time only
   after subtracting an exact BigInt origin. Retain raw u64 for measurement. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else (root.SF ||= {}).traceWire=api;
})(globalThis,function(){
  'use strict';
  const symbols='01xz';
  const table=Array.from({length:256},(_,x)=>symbols[x>>6]+symbols[(x>>4)&3]+symbols[(x>>2)&3]+symbols[x&3]);
  function word(net,i){
    if(i<0||i>=net.at.length)return 'x';
    const start=i*net.stride;
    if(net.width===1)return symbols[net.values[start]&3];
    let s='';
    for(let k=start;k<start+net.stride;k++)s+=table[net.values[k]];
    return s.slice(-net.width);
  }
  function bit(net,i,j){
    if(i<0||i>=net.at.length)return 'x';
    const offset=(i+1)*net.stride-1-(j>>2);
    return symbols[(net.values[offset]>>(2*(j%4)))&3];
  }
  function decode(input,origin=0n){
    const data=input instanceof ArrayBuffer?input:input.buffer instanceof ArrayBuffer?
      input.buffer.slice(input.byteOffset,input.byteOffset+input.byteLength):Uint8Array.from(input).buffer;
    const v=new DataView(data);
    const u32=i=>v.getUint32(i,true),u64=i=>v.getBigUint64(i,true);
    if(data.byteLength<48||v.getUint32(0)!==0x44575633)throw Error('波形数据版本不兼容');
    const request=u32(4),count=u32(8),flags=u32(12),mode=flags&255;
    const from=u64(16),to=u64(24),next=(flags&256)?u64(32):null;
    const queryMs=Number(u64(40))*.001;
    let p=48;
    const columns=new Map();
    for(let c=0;c<count;c++){
      const id=u32(p),width=u32(p+4),n=u32(p+8),preceding=!!u32(p+12),total=u64(p+16);
      p+=24;
      const stride=Math.ceil(width/4),required=(stride+8)*n;
      if(!width||required>data.byteLength-p||columns.has(id))throw Error('无效的波形列');
      const ticks=new BigUint64Array(data,p,n),at=new Float64Array(n);
      if(n&&ticks[n-1]<=9007199254740991n&&origin===0n){
        const words=new Uint32Array(data,p,n*2);
        for(let i=0;i<n;i++)at[i]=words[2*i]+words[2*i+1]*4294967296;
      }else for(let i=0;i<n;i++)at[i]=Number(ticks[i]-origin);
      p+=n*8;
      const values=new Uint8Array(data,p,stride*n);
      p+=stride*n;p=Math.ceil(p/8)*8;
      let toggles=width===1&&n>0;
      if(toggles)for(let i=0;i<n;i++)if(values[i]>1||values[i]===values[i-1]){toggles=false;break;}
      columns.set(id,{width,at,ticks,values,packed:true,stride,total,preceding,toggles});
    }
    if(p!==data.byteLength)throw Error('多余的波形数据');
    return {request,mode,from,to,next,columns,queryMs,bytes:data.byteLength};
  }
  function plain(net){
    if(!net.packed)return net;
    return {at:net.at,values:net.width===1?net.values:Array.from(net.at,(_,i)=>word(net,i)),toggles:net.toggles};
  }
  // Empty typed arrays have no writable elements. Each net still owns
  // its descriptor so live sessions can replace buffers independently.
  const values=new Uint8Array(),at=new Float64Array(),ticks=new BigUint64Array();
  function empty(width){
    return {width,stride:Math.ceil(width/4),values,packed:true,at,ticks};
  }
  return {decode,word,bit,plain,empty};
});
