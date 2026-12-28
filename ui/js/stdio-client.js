/* Transport-independent request tracker. A rejected adapter request cannot
   start a terminal, launch another program or edit files on the client's behalf. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SF.stdio=api;
})(globalThis,function(){
  'use strict';
  const uri=p=>{
    const s=String(p).replace(/\\/g,'/').replace(/^\/\/\?\//,'').replace(/^[A-Z]:/,v=>v.toLowerCase());
    if(s.startsWith('//')||!/^([A-Za-z]:\/|\/)/.test(s))throw Error('仅支持本地绝对路径');
    return 'file://'+(s.startsWith('/')?'':'/')+s.split('/').map((part,i)=>!i&&/^[A-Za-z]:$/.test(part)?part:encodeURIComponent(part)).join('/');
  };
  function localPath(value,root){
    const u=new URL(value);
    if(u.protocol!=='file:'||u.host||u.search||u.hash||/%(?:2f|5c|00)/i.test(u.pathname))throw Error('工具返回了非本地文档');
    const p=decodeURIComponent(u.pathname).replace(/^\/([a-zA-Z]:)/,'$1');
    const base=decodeURIComponent(new URL(uri(root)).pathname).replace(/^\/([a-zA-Z]:)/,'$1').replace(/\/+$/,'')+'/';
    const windows=/^[A-Za-z]:/.test(p),norm=v=>windows?v.toLowerCase():v;
    if(!norm(p).startsWith(norm(base))||p.includes('\0')||p.split('/').includes('..'))throw Error('文档不属于当前工程');
    return windows?(root.replace(/^\\\\\?\\/,'').replace(/[\\/]+$/,'')+'\\'+p.slice(base.length)).replace(/\//g,'\\'):p;
  }
  class Client{
    constructor(proto,write,event=()=>{},reply=()=>undefined){
      this.proto=proto;this.dap=proto==='dap';this.sequence=0;this.pending=new Map();
      this.write=write;this.event=event;this.reply=reply;this.closed=false;
    }
    notify(method,params){
      if(this.closed)return Promise.reject(Error('工具连接已关闭'));
      return Promise.resolve(this.write({jsonrpc:'2.0',method,params}));
    }
    request(method,params={},options={}){
      const {timeout=15000,signal}=options;
      if(this.closed||signal?.aborted)return Promise.reject(Error('工具请求已取消'));
      const id=++this.sequence;
      return new Promise((resolve,reject)=>{
        const finish=(err,result)=>{
          if(!this.pending.delete(id))return;
          clearTimeout(timer);signal?.removeEventListener('abort',cancel);
          if(err)reject(err);else resolve(result);
        };
        const cancel=()=>{
          finish(Error(method+' 已取消'));
          if(!this.dap&&!this.closed)this.notify('$/cancelRequest',{id}).catch(()=>{});
        };
        const timer=setTimeout(()=>{
          finish(Error(method+' 等待超时'));
          if(!this.dap&&!this.closed)this.notify('$/cancelRequest',{id}).catch(()=>{});
        },timeout);
        this.pending.set(id,finish);signal?.addEventListener('abort',cancel,{once:true});
        Promise.resolve().then(()=>this.pending.has(id)&&this.write(this.dap?{type:'request',seq:id,command:method,arguments:params}:
          {jsonrpc:'2.0',id,method,params})).catch(e=>finish(e instanceof Error?e:Error(String(e))));
      });
    }
    async receive(body){
      if(this.closed)return;
      if(this.dap){
        if(body.type==='response'){
          this.pending.get(body.request_seq)?.(body.success?null:Error(body.message||'调试请求被拒绝'),body.body);return;
        }
        if(body.type==='request'){
          await this.write({type:'response',seq:++this.sequence,request_seq:body.seq,command:body.command,success:false,message:'Unsupported reverse request'});
          return;
        }
        if(body.type==='event')return this.event(body.event,body.body||{});
        return;
      }
      if(body.method&&body.id!=null){
        const value=await this.reply(body.method,body.params);
        return this.write({jsonrpc:'2.0',id:body.id,...(value===undefined?
          {error:{code:-32601,message:'Unsupported client request'}}:{result:value})});
      }
      if(body.method)return this.event(body.method,body.params||{});
      this.pending.get(body.id)?.(body.error?Error(body.error.message||'工具错误'):null,body.result);
    }
    end(reason='工具已关闭'){
      this.closed=true;
      for(const reject of this.pending.values())reject(Error(reason));
      this.pending.clear();
    }
  }
  async function open(spec,{event,reply,closed,warning}={}){
    const core=window.__TAURI__?.core;
    if(!core)throw Error('需要桌面版工具服务');
    let id,queued=[],ended=false;
    const events=new core.Channel();
    const client=new Client(spec.protocol,message=>core.invoke('studio_tool_send',{id,message,owner:spec.workspace}),event,reply);
    const deliver=msg=>{
      if(!id){queued.push(msg);return;}
      if(ended)return;
      if(msg.kind==='closed'){
        ended=true;client.end(msg.error||undefined);
        closed?.(msg.error,msg.detail);return;
      }
      if(msg.kind==='packet')client.receive(msg.body).catch(e=>warning?.(e));
    };
    events.onmessage=deliver;
    id=await core.invoke('studio_tool_open',{...spec,events});
    client.close=async()=>{
      if(ended)return;
      ended=true;client.end();await core.invoke('studio_tool_close',{id});
    };
    queued.forEach(deliver);queued=[];
    if(client.closed)throw Error('工具在启动期间退出');
    return client;
  }
  function linesOf(raw){
    const starts=[0];
    for(let i=raw.indexOf('\n');i>=0;i=raw.indexOf('\n',i+1))starts.push(i+1);
    return (line,character=0)=>{
      const start=starts[line];
      if(!Number.isSafeInteger(line)||!Number.isSafeInteger(character)||character<0||start==null)throw Error('无效的工具位置');
      const text=raw.slice(start,starts[line+1]??raw.length).replace(/\r?\n$/,'');
      if(character>text.length)throw Error('工具返回的位置超出了行长度');
      return {text,offset:start+character};
    };
  }
  function edits(file,raw,items){
    const locate=linesOf(raw),refs=[],parts=[];
    let offset=0;
    const changes=items.map(({range,newText})=>{
      const {line,character:column}=range.start;
      const {text,offset:at}=locate(line,column);
      const end=locate(range.end.line,range.end.character).offset;
      if(end<at||typeof newText!=='string')throw Error('工具返回的文本替换无效');
      return {path:file,text,line,column,at,length:end-at,role:'语言服务',before:raw.slice(at,end),after:newText};
    }).sort((a,b)=>a.at-b.at);
    for(const item of changes){
      if(item.at<offset)throw Error('工具返回的更改范围发生重叠');
      parts.push(raw.slice(offset,item.at),item.after);offset=item.at+item.length;refs.push(item);
    }
    parts.push(raw.slice(offset));
    return {refs,change:{path:file,expected:raw,content:parts.join('')}};
  }
  return {Client,open,uri,localPath,linesOf,edits};
});
