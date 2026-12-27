/* Plugins may request one user-selected record or propose a draft. They
   never receive a device handle, credentials, or direct transmit access. */
(function(SF){
  'use strict';
  const {modal,note}=SF.lab;
  let requesting=false;
  async function ask(method,params,{plugin,signal}){
    if(signal.aborted||requesting)throw Error('已有共享请求，或插件已停用');
    const id=params?.panel;
    if(!Object.hasOwn(SF.devicePanels.panels,id))throw Error('未知的设备面板');
    const s=SF.devicePanels.active(id);
    const read=method==='selected';
    const record=s?.activeRow;
    if(!s||read&&!record)throw Error('请先在设备面板中选择记录');
    if(!read&&!s.writable)throw Error('会话不可写');
    const raw=read?record.bytes:SF.wire.bytes(params.bytes);
    if(raw.byteLength>1<<20)throw Error('单次共享最多 1 MiB，请先拆分记录');
    requesting=true;
    try{
      return await new Promise((resolve,reject)=>{
        const dlg=modal(read?'共享选中记录':'接收插件草稿',{
          text:'插件 '+plugin+' · '+s.name+' · '+raw.length.toLocaleString()+' B',
          apply:read?'仅共享这一条':'填入发送区',
          submit(){
            if(signal.aborted||!s.registered||SF.devicePanels.active(id)!==s||read&&record!==s.activeRow||!read&&!s.writable){
              reject(Error('会话或选区已变化'));return;
            }
            if(read)resolve({bytes:[...raw],time:record.time?.toString()??null,direction:record.direction||'',protocol:s.inspect().protocol});
            else{SF.devicePanels.compose(s,SF.wire.hex(raw));resolve(true);}
          }});
        dlg.body.append(note(read?'只提供原始字节、时间、方向和协议类型。':'只填入发送区，不发送。请核对内容。'),
          note(SF.wire.hex(raw.subarray(0,64))+(raw.length>64?' …':'')));
        const abort=()=>dlg.close();
        signal.addEventListener('abort',abort,{once:true});
        dlg.dialog.addEventListener('close',()=>{signal.removeEventListener('abort',abort);reject(Error('共享请求已取消'));},{once:true});
        dlg.show();
      });
    }finally{requesting=false;}
  }
  SF.extensions?.service('instruments',{
    selected:(params,caller)=>ask('selected',params,caller),
    draft:(params,caller)=>ask('draft',params,caller)
  });
})(window.SF);
