/* DigWriter panel package v1. Shared by the desktop host and packager. */
(function(root){
  'use strict';
  const id=/^[a-z][a-z0-9-]{1,37}$/, member=/^[a-z][a-z0-9._-]{0,46}$/;
  const permissions=new Set(['storage','selection','protocol.decode']);
  function text(value,key,max=120) {
    if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f]/.test(value))
      throw Error('插件字段无效 · '+key);
    return value.trim();
  }
  function rows(items,key){
    if(!Array.isArray(items))throw Error('插件列表无效 · '+key);
    const seen=new Set();
    return items.map(o=>{
      const k=text(o?.id,'id');
      if(!member.test(k)||seen.has(k))throw Error('插件成员标识无效或重复 · '+k);
      seen.add(k);
      return {id:k,title:text(o.title||k,'title',80)};
    });
  }
  function manifest(raw){
    const m=raw?.manifest;
    if(raw?.format!=='digwriter.panel/1'||!m||!id.test(text(m.id,'id'))||!/^(\d+)\.(\d+)\.(\d+)$/.test(text(m.version,'version',30)))
      throw Error('不支持的面板包或版本号');
    if(!Array.isArray(m.permissions)||!m.permissions.every(p=>typeof p==='string'&&(permissions.has(p)||/^service:[a-z][a-z0-9.-]{0,49}$/.test(p))))throw Error('插件请求了未知权限');
    const grants=[...new Set(m.permissions)];
    const commands=rows(m.commands||[],'commands');
    const decoders=rows(m.decoders||[],'decoders').map((decoder,i)=>{
      const d=m.decoders[i];
      if(!grants.includes('protocol.decode')||!['bytes','signals','transactions'].includes(d.input))throw Error('解码器需要有效的输入类型与 protocol.decode 权限');
      const roles=rows(d.roles||[],'roles').map((role,j)=>{
        const source=d.roles[j];
        const width=source.width??1;
        if(!Number.isSafeInteger(width)||width<0)throw Error('无效信号位宽');
        return {...role,width,optional:!!source.optional};
      });
      if(d.input==='signals'&&!roles.length)throw Error('波形解码器缺少信号角色');
      return {...decoder,input:d.input,roles};
    });
    return {id:m.id,title:text(m.title,'title',80),version:m.version,description:text(m.description||m.title,'description',200),
      permissions:grants,commands,decoders};
  }
  function parse(source){
    const obj=typeof source==='string'?JSON.parse(source.replace(/^\uFEFF/,'')):source;
    const info=manifest(obj);
    if(typeof obj.main!=='string'||!obj.main.trim()||typeof obj.html!=='string'||typeof obj.css!=='string')throw Error('插件缺少脚本或界面文件');
    return {format:obj.format,manifest:info,main:obj.main,html:obj.html,css:obj.css};
  }
  const api={parse,manifest};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SF.panelPackage=api;
})(globalThis);
