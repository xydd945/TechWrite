// Plain data only. Makefiles and simulator transcripts are untrusted text.
(function(root){
  'use strict';
  const token=/^[\w.+,@/:-]*$/;
  const key=s=>/^[A-Za-z_]\w*$/.test(s)&&!/^(?:MAKE.*|GNUMAKEFLAGS|MFLAGS|SHELL|COMSPEC|PATH|PATHEXT|BASH_ENV|ENV|IFS|CDPATH|LD_.*|__proto__|constructor|prototype)$/i.test(s);
  function defaults(text){
    const map=new Map();let define=0;
    for(const line of String(text).replace(/\\\r?\n[ \t]*/g,' ').split(/\r?\n/)){
      if(line.startsWith('\t'))continue;
      if(/^\s*define\s/.test(line)){define++;continue}
      if(/^\s*endef\b/.test(line)){define=Math.max(0,define-1);continue}
      if(define)continue;
      const m=line.match(/^ *(?:export +)?(\w+)\s*\?=\s*([^#]*?)(?:\s*#.*)?$/);
      if(m&&key(m[1])&&!map.has(m[1])&&token.test(m[2].trim())&&!/SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY/i.test(m[1]))
        map.set(m[1],m[2].trim());
    }
    return map;
  }
  function parameters(vars){
    const pairs=Object.entries(vars||{});
    for(const [k,v] of pairs)if(!key(k)||typeof v!=='string'||!token.test(v))throw Error('无效的 Make 参数 '+k+'。仅支持简单变量和不含空格、引号或展开式的值。');
    return Object.fromEntries(pairs);
  }
  const path=s=>typeof s==='string'&&!/[:\x00-\x1f]/.test(s)&&s.replace(/\\/g,'/').split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/[. ]$/.test(p));
  const kind=name=>/\.fsdb$/i.test(name)||/\.(vcd|fst)$/i.test(name)?'wave':/\.html?$/i.test(name)?'html':/\.(log|txt|rpt|csv|json)$/i.test(name)?'log':'';
  function stream(){
    const cases=[],products=new Set();let pending='',error='',first=null;
    function add(s){
      if(!path(s)||!kind(s))return;
      products.add(s.replace(/\\/g,'/'));
    }
    function line(raw){
      const s=raw.replace(/\x1b\[[\d;]*m/g,'').trim();
      if(!s)return;
      const severity=/^(UVM_(?:ERROR|FATAL))\b(?:\s*:\s*(\d+)\s*$)?/.exec(s);
      if(!error&&severity&&(severity[2]==null||Number(severity[2])>0))error=severity[1];
      if(!error&&/^(?:Fatal:|Fatal-\[|Error-\[|%Error)/.test(s))error='仿真器错误';
      const issue=/^UVM_(?:ERROR|FATAL)\s+([^()]+\.s?vh?)\((\d+)\)/i.exec(s);
      if(issue&&!first&&path(issue[1])&&+issue[2]>0)first={path:issue[1],row:+issue[2],column:1};
      if(s.startsWith('DW_ARTIFACT ')){add(s.slice(12).trim());return}
      if(!s.startsWith('DW_CASE '))return;
      let c;try{c=JSON.parse(s.slice(8))}catch{return}
      if(typeof c?.test!=='string'||!c.test||!token.test(c.test)||!['PASS','FAIL','SKIP'].includes(c.status)||
          !(typeof c.seed==='string'||Number.isSafeInteger(c.seed))||!/^\d+$/.test(c.seed))return;
      const item={test:c.test,seed:String(c.seed),status:c.status};
      if(typeof c.target==='string'&&/^[a-zA-Z0-9_][\w.+/@-]*$/.test(c.target))item.target=c.target;
      if(path(c.wave)&&kind(c.wave)==='wave'){item.wave=c.wave.replace(/\\/g,'/');add(c.wave)}
      if(path(c.source)&&Number.isSafeInteger(c.line)&&c.line>0){item.issue={path:c.source,row:c.line,column:1}}
      if(c.tick!=null&&/^\d+$/.test(c.tick)&&(typeof c.tick==='string'||Number.isSafeInteger(c.tick)))item.tick=String(c.tick);
      if(c.status==='FAIL'&&!error)error='回归存在失败用例';
      cases.push(item);
    }
    return {cases,products,push(chunk){
      const parts=(pending+chunk).split(/\r?\n/);pending=parts.pop().slice(-65536);
      for(const s of parts)line(s);
    },finish(){line(pending);pending='';return {cases,products:[...products],error,first}}};
  }
  function matrix(cases){
    const tests=new Map(),seeds=new Set();
    cases.forEach((c,i)=>{
      if(!tests.has(c.test))tests.set(c.test,new Map());
      tests.get(c.test).set(c.seed,i);seeds.add(c.seed);
    });
    return {rows:[...tests],seeds:[...seeds]};
  }
  const api={defaults,parameters,stream,matrix,path,kind};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.SF.verificationData=api;
})(globalThis);
