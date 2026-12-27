/* Adapter for built-in decoders and independently installed panel parsers.
   Neither a saved mapping nor an incoming file can execute a script. */
(function(SF){
  'use strict';
  const {wire,bus,traceData:td,protocolMap:roles}=SF;
  const plugins=()=>SF.extensions?.decoders()||[];
  const def=id=>roles.catalog.get(id)||plugins().find(d=>d.id===id);
  function catalog(kind){
    if(kind==='signals')return [...roles.catalog.values(),...plugins().filter(d=>d.input==='signals')];
    if(kind==='transactions')return plugins().filter(d=>d.input==='transactions');
    return [...Object.entries(wire.title).map(([id,title])=>({id,title,input:'bytes'})),...plugins().filter(d=>d.input==='bytes')];
  }
  function checked(rows){
    if(!Array.isArray(rows))throw Error('解码结果必须是记录数组');
    return rows.map(row=>{
      if(!row||typeof row.label!=='string'||!row.fields||typeof row.fields!=='object'||
        row.start!=null&&!td.validTime(row.start)||row.end!=null&&(!td.validTime(row.end)||row.start>row.end)||
        row.errors!=null&&(!Array.isArray(row.errors)||row.errors.some(s=>typeof s!=='string')))throw Error('解码器返回无效记录');
      return {start:row.start,end:row.end??row.start,fields:row.fields,label:row.label,
        bytes:row.bytes==null?undefined:Array.from(wire.bytes(row.bytes)),errors:row.errors||[]};
    });
  }
  async function parse(id,record,options={}){
    if(!id.startsWith('plugin.'))return wire.packets(id,record,options);
    const decoder=def(id);
    if(decoder?.input!=='bytes')throw Error('找不到字节解析器');
    const result=checked(await decoder.decode({bytes:Array.from(wire.bytes(record.bytes)),times:Array.from(record.times||[])}));
    return result.map(r=>({...r,source:record.source,direction:record.direction,
      start:r.start??record.start,end:r.end??record.end??record.start,protocol:id}));
  }
  async function layer(rows,next){
    if(!next?.id)return rows;
    const decoder=def(next.id);
    if(decoder?.input==='transactions')return checked(await decoder.decode({records:rows.map(r=>({...r,bytes:r.bytes&&Array.from(r.bytes)}))}));
    return parse(next.id,bus.flattened(rows),next.options);
  }
  function builtin(raw,spec,signal,range){
    if(!window.Worker){
      const rows=bus.decode(raw,spec,range);return layer(rows,spec.next);
    }
    return new Promise((resolve,reject)=>{
      const worker=new Worker('js/protocol-worker.js',{name:'Decode '+spec.protocol});
      function done(error,rows){
        worker.terminate();signal?.removeEventListener('abort',cancel);
        if(error)reject(error);else resolve(rows);
      }
      function cancel(){done(new DOMException('取消解码','AbortError'));}
      if(signal?.aborted){cancel();return;}
      signal?.addEventListener('abort',cancel,{once:true});
      worker.onerror=e=>done(Error(e.message||'解码线程启动失败'));
      worker.onmessage=({data})=>{
        if(data.error){done(Error(data.error));return;}
        if(spec.next?.id?.startsWith('plugin.'))layer(data.rows,spec.next).then(rows=>done(null,rows),e=>done(e));
        else done(null,data.rows);
      };
      try{worker.postMessage({raw,spec,range});}catch(err){done(err);}
    });
  }
  async function decode(raw,spec,signal,range){
    const trace=td.index(raw),decoder=def(spec.protocol);
    const issues=roles.restore(spec,trace,decoder);
    if(issues.length)throw Error(issues.join('，'));
    if(!spec.protocol.startsWith('plugin.'))return builtin(raw,spec,signal,range);
    const signals={};
    for(const [id,name] of Object.entries(spec.mapping)){
      const s=trace.signal(name);
      signals[id]={width:s.bits,at:Array.from(s.net.at),values:Array.from(s.net.at,(_,i)=>td.bits(td.raw(s,i),s.bits))};
    }
    if(signal?.aborted)throw new DOMException('取消解码','AbortError');
    const rows=checked(await decoder.decode({signals}));
    return layer(rows,spec.next);
  }
  const key=()=>SF.lab.project()?'tracks.'+SF.lab.project():null;
  function templates(){const k=key(),value=k&&SF.lab.read(k,[]);return Array.isArray(value)?value:[];}
  const idOf=s=>s.protocol+'\0'+s.instance;
  function store(items,remove=false){
    const k=key();if(!k)throw Error('请先打开工程');
    const next=new Map(templates().map(t=>[idOf(t),t]));
    for(const item of items){
      if(remove)next.delete(idOf(item));else next.set(idOf(item),item);
    }
    if(!SF.lab.save(k,[...next.values()]))throw Error('映射未能保存');
  }
  function validate(text){
    const values=roles.validate(JSON.parse(text),def);
    for(const spec of values){
      if(spec.next?.id&&![...catalog('bytes'),...catalog('transactions')].some(d=>d.id===spec.next.id))throw Error('下游解码器不可用');
      if(spec.options?.registers&&!Array.isArray(spec.options.registers))throw Error('寄存器绑定无效');
      if(spec.options?.registers?.length){
        for(const r of spec.options.registers){
          // Imported templates may name symbols but never open an arbitrary local file.
          delete r.ref;delete r.source;
          for(const f of r.fields||[])if(!Number.isInteger(f.lsb)||!Number.isInteger(f.width)||f.lsb<0||f.width<1||f.lsb+f.width>4096)
            throw Error('寄存器位域无效');
        }
      }
    }
    return values;
  }
  SF.protocol={plugins,def,catalog,parse,layer,decode,templates,idOf,store,validate};
})(window.SF);
