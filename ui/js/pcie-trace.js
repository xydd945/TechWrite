/* PCIe records from an analyzer or an instrumented endpoint. The transport
   is not a bus tap. Never probe BARs, configuration space or DMA buffers. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./wire-formats.js'));
  else root.SF.pcieTrace=factory(root.SF.wire);
})(globalThis,function(wire){
  'use strict';
  let decoder;
  function record(input){
    const protocol=String(input?.protocol||'').toLowerCase();
    if(!['tlp','dllp'].includes(protocol))throw Error('协议必须是 TLP 或 DLLP');
    const channel=input.channel??'link';
    if(!['link','transaction'].includes(channel)||channel==='transaction'&&protocol==='dllp')
      throw Error('仅接收链路报文或端点 TLP 记录');
    const direction=String(input.direction??'').toLowerCase();
    if(!['','rx','tx'].includes(direction))throw Error('方向必须是 RX、TX 或留空');
    const t=input.time;
    if(t!=null&&(!(typeof t==='string'||Number.isSafeInteger(t))||!/^\d{1,20}$/.test(t)||BigInt(t)>0xffffffffffffffffn))
      throw Error('时间必须是 64 位纳秒整数，长时间戳请用十进制字符串');
    const bytes=input.bytes instanceof Uint8Array?input.bytes:wire.unhex(input.hex??'');
    if(!bytes.length)throw Error('缺少报文字节');
    return {protocol,channel,direction,time:t==null?null:BigInt(t),bytes,transport:'pcie',link:protocol==='tlp'?148:149,
      annotation:typeof input.annotation==='string'?input.annotation.slice(0,512):''};
  }
  function datagram(bytes,format,arrival){
    if(format==='json'){
      decoder??=new TextDecoder('utf-8',{fatal:true});
      const value=JSON.parse(decoder.decode(bytes));
      return record(value);
    }
    const result=record({protocol:format,bytes,time:arrival});
    result.annotation='时间为 UDP 到达时刻，未提供 PCIe 链路方向';
    return result;
  }
  function parseLine(line,format){
    if(format==='jsonl')return record(JSON.parse(line));
    if(format==='tlp'||format==='dllp')return record({protocol:format,hex:line});
    // One complete packet per line. Keep delimiters in the final HEX column.
    const columns=line.split(',');
    if(columns.length<4)throw Error('CSV 需要 time_ns,direction,protocol,hex 四列');
    const [time,direction,protocol]=columns;
    return record({time:time.trim()||null,direction:direction.trim(),protocol:protocol.trim(),hex:columns.slice(3).join(' ')});
  }
  async function* parseFile(file,signal,progress){
    const extension=file.name.split('.').pop().toLowerCase();
    if(!['tlp','dllp','csv','jsonl','ndjson'].includes(extension))throw Error('不支持的 PCIe 文本格式');
    const format=extension==='ndjson'?'jsonl':extension;
    const reader=new TextDecoder('utf-8',{fatal:true});
    let pending='',lineNo=0,first=true,total=0;
    for(let pos=0;pos<file.size;){
      if(signal.aborted)throw new DOMException('操作已取消','AbortError');
      const data=await file.slice(pos,pos+65536).arrayBuffer();
      pos+=data.byteLength;
      const lines=(pending+reader.decode(data,{stream:pos<file.size})).split('\n');
      pending=pos<file.size?lines.pop():'';
      if(pending.length>1048576)throw Error('第 '+(lineNo+1)+' 行未找到分隔符，请检查文件格式');
      const batch=[];
      for(const raw of lines){
        lineNo++;
        const line=raw.trim();
        if(!line||line.startsWith('#'))continue;
        if(first&&format==='csv'&&/^time_ns\s*,\s*direction\s*,\s*protocol\s*,\s*hex$/i.test(line)){first=false;continue;}
        first=false;
        try{
          const entry=parseLine(line,format);
          batch.push({...entry,source:file.name});
        }catch(e){throw Error('PCIe 记录第 '+lineNo+' 行 · '+e.message);}
        total++;
        if(batch.length===256)yield batch.splice(0);
      }
      if(batch.length)yield batch;
      progress?.(pos,file.size);
    }
    if(!total)throw Error('文件中没有 PCIe 报文');
  }
  return {record,datagram,parseFile};
});
