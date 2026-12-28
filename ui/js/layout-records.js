// Separate key for new writes. A damaged primary must never overwrite its backup.
(function(host){
  'use strict';
  function records(storage,key,valid,legacy){
    function decode(raw){
      try{const data=JSON.parse(raw);return valid(data)?data:null;}catch{return null;}
    }
    function read(){
      const main=storage.getItem(key),old=storage.getItem(key+'.previous');
      const data=decode(main)||decode(old);
      if(data)return data;
      if(main!==null||old!==null)throw Error('布局记录损坏，已保留原始数据');
      return legacy?decode(storage.getItem(legacy)):null;
    }
    function write(data){
      const text=JSON.stringify(data),old=storage.getItem(key);
      if(!decode(text))throw Error('布局校验失败');
      if(old!==null&&!decode(old))throw Error('记录异常，已暂停覆盖');
      if(old===text)return;
      if(old!==null)storage.setItem(key+'.previous',old);
      storage.setItem(key,text);
      if(storage.getItem(key)!==text)throw Error('写入后校验失败');
    }
    return {read,write};
  }
  if(typeof module==='object'&&module.exports)module.exports=records;
  else host.SF.layoutRecords=records;
})(globalThis);
