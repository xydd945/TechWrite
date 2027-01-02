/* Link-layer inspection and display filters. Capture is independent of
   protocol support, display filters never change the recorded byte stream. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SF.networkFrames=factory();
})(globalThis,function(){
  'use strict';
  const aliases={eth:'ethernet',ip:'ipv4',icmpv6:'icmp6'};
  const protocols=new Set(['eth','ethernet','ip','ipv4','ipv6','icmp','icmpv6','icmp6','arp','udp','tcp','vlan','raw','sll','sll2','loopback']);
  const ethernetTypes=new Map([[0x88cc,'LLDP'],[0x888e,'EAPOL'],[0x88a4,'EtherCAT'],[0x8892,'PROFINET'],[0x88f7,'PTP'],
    [0x8847,'MPLS'],[0x8848,'MPLS'],[0x8808,'MAC Control'],[0x88b8,'GOOSE'],[0x88ba,'SV']]);
  const layer=(info,name)=>info.layers.find(v=>v.protocol===name);
  const tags=f=>f?Object.keys(f).filter(k=>/^vlan\d+$/.test(k)).map(k=>f[k]):[];
  function describe(row,info){
    const eth=layer(info,'ethernet')?.fields;
    const ip=layer(info,'ipv4')?.fields||layer(info,'ipv6')?.fields;
    const arp=layer(info,'arp')?.fields;
    const transport=layer(info,'tcp')?.fields||layer(info,'udp')?.fields;
    const from=ip?.source||arp?.senderIP||eth?.source||row.peer||'—';
    const to=ip?.destination||arp?.targetIP||eth?.destination||'—';
    const last=info.layers.at(-1);
    let protocol=last?.label||row.label||'RAW',color=last?.protocol||'raw',expr='';
    const summary=[],type=eth?.etherType;
    if(eth){
      if(eth.vlan0!=null)summary.push('VLAN '+tags(eth).join('/'));
      if(type){
        expr=(eth.vlan0!=null?'vlan.etype':'eth.type')+' == '+type;
        if(color==='ethernet')protocol=ethernetTypes.get(Number(type))||(Number(type)<=1500?'802.3':type);
        if(color==='ethernet'&&protocol!==type)summary.push(type);
      }
    }
    if(transport?.sourcePort!=null)summary.push(transport.sourcePort+' → '+transport.destinationPort);
    if(arp?.operation)summary.push(arp.operation===1?'Request':arp.operation===2?'Reply':'Op '+arp.operation);
    if(color==='raw'){
      protocol='RAW';summary.push('Link '+row.link);expr='frame.link_type == '+row.link;
    }else if(color!=='ethernet'&&protocols.has(color))expr=({ipv4:'ip',icmp6:'icmpv6'})[color]||color;
    if(color==='fields'&&row.summary)summary.push(row.summary);
    return {from,to,protocol,color,summary:summary.join('  ·  '),expr};
  }
  function addresses(f,field){
    if(!f)return [];
    return field==='src'?[f.source]:field==='dst'?[f.destination]:[f.source,f.destination];
  }
  function values(name,row,info){
    if(name==='frame.number')return [row.index+1];
    if(name==='frame.len')return [row.original??row.bytes.length];
    if(name==='frame.cap_len')return [row.bytes.length];
    if(name==='frame.link_type')return [row.link];
    const [proto,field]=name.split('.');
    const f=layer(info,aliases[proto]||proto)?.fields;
    if(name==='eth.type')return f&&row.bytes.length>=14?[(row.bytes[12]<<8)|row.bytes[13]]:[];
    if(proto==='vlan'){
      const eth=layer(info,'ethernet')?.fields;
      if(eth?.vlan0==null)return [];
      return field==='id'?tags(eth):[Number(eth.etherType)];
    }
    if(!f)return [];
    if(field==='port')return [f.sourcePort,f.destinationPort];
    if(field==='srcport')return [f.sourcePort];
    if(field==='dstport')return [f.destinationPort];
    if(name==='ip.proto')return [f.protocol];
    if(name==='ipv6.nxt')return [f.nextHeader];
    return addresses(f,field);
  }
  const numeric=/^(?:frame\.(?:number|len|cap_len|link_type)|eth\.type|vlan\.(?:id|etype)|(?:tcp|udp)\.(?:srcport|dstport|port)|ip\.proto|ipv6\.nxt)$/;
  const address=/^(?:eth|ip|ipv6)\.(?:src|dst|addr)$/;
  function normalize(field,v){
    if(field.startsWith('eth.')){
      if(!/^[a-f\d]{2}([:-][a-f\d]{2}){5}$/i.test(v))throw Error('请输入有效的 MAC 地址');
      return v.toLowerCase().replaceAll('-',':');
    }
    if(field.startsWith('ipv6.')){
      if(/^[\da-f:.]+$/i.test(v))try{return new URL('http://['+v+']/').hostname;}catch{}
      throw Error('请输入有效的 IPv6 地址');
    }
    const parts=v.split('.');
    if(parts.length!==4||!parts.every(p=>/^\d{1,3}$/.test(p)&&Number(p)<256))throw Error('请输入有效的 IPv4 地址');
    return parts.map(Number).join('.');
  }
  function matchField(name,op,arg){
    if(op==='contains'&&name==='frame'){
      const compact=(arg||'').replaceAll(':','');
      if(!/^(?:[a-f\d]{2})+$/.test(compact))throw Error('frame contains 后请填写字节，例如 de:ad:be:ef');
      const pattern=Uint8Array.from(compact.match(/../g),v=>parseInt(v,16));
      return row=>{
        let pos=0;
        while(pos<=row.bytes.length-pattern.length){
          pos=row.bytes.indexOf(pattern[0],pos);if(pos<0)return false;
          if(pattern.every((val,i)=>row.bytes[pos+i]===val))return true;
          pos++;
        }
        return false;
      };
    }
    const isNumber=numeric.test(name);
    if(!isNumber&&!address.test(name))throw Error('不支持的显示字段 '+name);
    if(!['==','!=','>','>=','<','<='].includes(op)||!isNumber&&!['==','!='].includes(op))throw Error('此字段不支持该比较方式');
    if(!arg)throw Error('请补全比较值');
    if(isNumber&&(!/^(?:0x[\da-f]+|\d+)$/.test(arg)||!Number.isSafeInteger(Number(arg))))throw Error('请填写十进制或十六进制整数');
    const wanted=isNumber?Number(arg):normalize(name,arg);
    return (row,info)=>{
      const actual=values(name,row,info).filter(v=>v!=null&&!Number.isNaN(v));
      if(!actual.length)return false;
      const compare=v=>{
        const x=isNumber?v:normalize(name,v);
        switch(op){
          case '>':return x>wanted;case '>=':return x>=wanted;
          case '<':return x<wanted;case '<=':return x<=wanted;
          default:return x===wanted;
        }
      };
      return op==='!='?!actual.some(compare):actual.some(compare);
    };
  }
  // Parse once when the display expression changes. Bare search terms
  // retain the original free-text and HEX search.
  function compile(input){
    const text=String(input||'').trim().toLowerCase();
    if(!text||!protocols.has(text)&&!/[=!<>]|&&|\|\||^not\s|^frame\s+contains\b|^(?:\w+|\))\s+(?:and|or)\s/.test(text))return null;
    const tokens=text.match(/!=|==|>=|<=|&&|\|\||[!><=|&()]|[^\s=!><|&()]+/g)||[];
    if(tokens.length>192)throw Error('显示表达式过长，请拆分条件');
    let pos=0;
    const take=(...choices)=>choices.includes(tokens[pos])&&tokens[pos++];
    function atom(){
      if(take('!','not')){const item=atom();return (r,i)=>!item(r,i);}
      if(take('(')){const item=or();if(!take(')'))throw Error('缺少右括号');return item;}
      const name=tokens[pos++];
      if(!name)throw Error('缺少显示条件');
      if(protocols.has(name))return (row,info)=>name==='vlan'?layer(info,'ethernet')?.fields.vlan0!=null:
        !!layer(info,aliases[name]||name)||row.transport===name;
      return matchField(name,tokens[pos++],tokens[pos++]);
    }
    function and(){
      const checks=[atom()];while(take('&&','and'))checks.push(atom());
      return (r,i)=>checks.every(fn=>fn(r,i));
    }
    function or(){
      const checks=[and()];while(take('||','or'))checks.push(and());
      return (r,i)=>checks.some(fn=>fn(r,i));
    }
    const result=or();
    if(pos!==tokens.length)throw Error('请检查显示条件 '+tokens[pos]);
    return result;
  }
  return {compile,describe};
});
