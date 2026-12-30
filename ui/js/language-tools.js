/* Local tools are launched only after an explicit action. No command line,
   debug launch settings or server addresses are sourced from the project. */
(function(SF){
  'use strict';
  const document=globalThis.SF?.surfaces?.uiDocument||globalThis.document;
  const {wb,el,btn,row,label,field,note,modal,read,save,handle,project,reason}=SF.lab;
  const {open,uri,localPath,linesOf,edits}=SF.stdio;
  const view='lab-services',current=SF.codeDesk.current;
  const languages=[['systemverilog','SystemVerilog · UVM / SVA'],['verilog','Verilog'],['vhdl','VHDL'],
    ['c','C'],['cpp','C++'],['python','Python'],['tcl','Tcl · XDC / SDC'],['makefile','Makefile'],['bash','Shell'],
    ['rust','Rust'],['javascript','JavaScript'],['typescript','TypeScript']];
  const sessions=new Map(),breakpoints=new Map();
  let ui=null,debug=null,timer=0,lastError='',serial=0;
  const available=state=>state&&!state.temp&&!state.remote&&!!state.root;
  const linked=lang=>!!sessions.get(lang)?.ready;
  function error(e){lastError=reason(e).slice(-800);if(ui)draw();else SF.toast(lastError);}
  function safe(fn){return handle(fn,error);}
  function pathEq(a,b){
    const key=p=>p.replace(/\\/g,'/').replace(/^\/\/\?\//,'').replace(/^[A-Z]:/,v=>v.toLowerCase());
    return a&&b&&key(a)===key(b);
  }
  function consoleLine(info,text){
    info.output=(info.output+String(text)).slice(-32000);
    if(ui?.console&&info===debug){
      ui.console.textContent=info.output;
      ui.console.scrollTop=ui.console.scrollHeight;
    }
  }
  function notify(s,method,params){return s.client.notify(method,params);}
  function sync(s,state){
    const source=state?.editor?.textDocument;
    s.sync=(s.sync||Promise.resolve()).catch(()=>{}).then(async()=>{
      if(sessions.get(s.language)!==s||!s.ready||s.root!==project())return;
      const loc=available(state)&&state.language===s.language?uri(state.path):null;
      if(s.doc&&s.doc.uri!==loc){
        await notify(s,'textDocument/didClose',{textDocument:{uri:s.doc.uri}});
        s.doc=null;s.hoverSource=null;
      }
      if(!loc)return;
      const text=state.value;
      if(!s.doc){
        const doc={uri:loc,languageId:state.language==='bash'?'shellscript':state.language,version:++s.version,text};
        s.doc=doc;await notify(s,'textDocument/didOpen',{textDocument:doc});
      }else if(s.doc.text!==text){
        const previous=s.doc;
        const version=++s.version;
        let change={text};
        if(s.incremental){
          let start=0,end=previous.text.length,to=text.length;
          while(start<end&&start<to&&previous.text[start]===text[start])start++;
          while(end>start&&to>start&&previous.text[end-1]===text[to-1]){end--;to--;}
          // A UTF-16 edit must not split a surrogate pair.
          if(start&&/[\uD800-\uDBFF]/.test(previous.text[start-1]))start--;
          if(/[\uDC00-\uDFFF]/.test(previous.text[end]||'')){end++;to++;}
          const pos=i=>{
            const line=previous.text.slice(0,i).split('\n').length-1;
            return {line,character:i-previous.text.lastIndexOf('\n',i-1)-1};
          };
          change={range:{start:pos(start),end:pos(end)},text:text.slice(start,to)};
        }
        s.doc={...s.doc,text,version};
        await notify(s,'textDocument/didChange',{textDocument:{uri:loc,version},contentChanges:[change]});
      }
      s.hoverSource=source;
    });
    return s.sync;
  }
  // A hover may use an explicitly connected local server only after its
  // ordinary didOpen / didChange has finished for this immutable Text.
  // Never sync text, read a project file or launch a server on pointer motion.
  async function hover(ctx,pos,signal){
    const s=sessions.get(ctx.language);
    if(!s?.ready||!s.caps.hoverProvider||!available(ctx)||s.root!==ctx.root||signal.aborted)return null;
    const doc=s.doc;
    if(!doc||doc.uri!==uri(ctx.path)||s.hoverSource!==ctx.document)return null;
    const response=await s.client.request('textDocument/hover',query(s,pos),{signal,timeout:1200});
    if(signal.aborted||doc!==s.doc||s.hoverSource!==ctx.document||sessions.get(ctx.language)!==s)return null;
    const parts=Array.isArray(response?.contents)?response.contents:[response?.contents];
    const text=parts.slice(0,8).map(x=>typeof x==='string'?x:typeof x?.value==='string'?x.value:'')
      .map(x=>x.slice(0,2048)).filter(Boolean).join('\n').trim().slice(0,4096);
    return text?{text,title:s.title}:null;
  }
  function activate(ctx){
    clearTimeout(timer);
    const state=ctx?current():null;
    for(const s of sessions.values())if(s.ready)sync(s,state).catch(error);
    draw();
  }
  async function disconnect(lang){
    const s=sessions.get(lang);if(!s)return;
    sessions.delete(lang);s.ready=false;
    if(s.client){
      try{
        if(s.doc)await notify(s,'textDocument/didClose',{textDocument:{uri:s.doc.uri}});
        await s.client.request('shutdown',null,{timeout:1500});await notify(s,'exit',null);
      }catch{}finally{await s.client.close().catch(()=>{});}
    }
    if(current()?.language===lang)current().editor?.diagnostics([]);
    draw();
  }
  async function connect({program,arguments:args=[],language}){
    if(!project()||!languages.some(([lang])=>language===lang))throw Error('请选择工作区和对应语言');
    await disconnect(language);lastError='';
    const root=project(),folder={uri:uri(root),name:SF.basename(root)};
    const s={program,root,language,ready:false,version:0,doc:null,identity:++serial};
    sessions.set(language,s);draw();
    const same=()=>sessions.get(language)===s&&project()===root;
    try{
      s.client=await open({program,arguments:args,workspace:root,protocol:'lsp'},{
        warning:error,closed:(reason,log)=>{
          if(!same())return;
          sessions.delete(language);error(reason||log||'语言服务已退出');
        },
        reply:(method,params)=>{
          if(method==='workspace/configuration')return params.items.map(()=>null);
          if(method==='workspace/workspaceFolders')return [folder];
          if(method==='window/workDoneProgress/create'||method==='window/showMessageRequest')return null;
          return undefined;
        },
        event:(method,p)=>{
          if(!same())return;
          if(method==='textDocument/publishDiagnostics'&&s.doc?.uri===p.uri&&(p.version==null||p.version===s.doc.version)){
            const owner=current();
            if(owner&&owner.language===language&&uri(owner.path)===p.uri&&owner.value===s.doc.text){
              s.issues=p.diagnostics.map(d=>({line:d.range.start.line+1,col:d.range.start.character+1,
                severity:d.severity===1?'error':'warning',message:d.message}));
              owner.editor?.diagnostics(s.issues);draw();
            }
          }
          if(method==='window/showMessage'&&p.type<3)error(p.message);
        }
      });
      const welcome=await s.client.request('initialize',{
        processId:null,clientInfo:{name:'DigWriter'},rootUri:folder.uri,rootPath:root,workspaceFolders:[folder],
        capabilities:{general:{positionEncodings:['utf-16']},workspace:{workspaceFolders:true,configuration:true,
          workspaceEdit:{documentChanges:true}},textDocument:{synchronization:{didSave:true},hover:{contentFormat:['plaintext','markdown']},
          completion:{completionItem:{snippetSupport:false}},publishDiagnostics:{versionSupport:true}}}
      },{timeout:30000});
      if(!same())throw Error('启动期间切换了工作区');
      s.caps=welcome.capabilities||{};
      if(s.caps.positionEncoding&&s.caps.positionEncoding!=='utf-16')throw Error('服务未提供 UTF-16 字符位置');
      s.incremental=(s.caps.textDocumentSync?.change??s.caps.textDocumentSync)===2;
      s.title=welcome.serverInfo?.name||SF.basename(program);
      await notify(s,'initialized',{});
      s.ready=true;
      await sync(s,current());
      draw();return s;
    }catch(err){
      if(same())sessions.delete(language);
      await s.client?.close().catch(()=>{});draw();throw err;
    }
  }
  function query(s,position){
    return {textDocument:{uri:s.doc.uri},position:{line:position.line,character:position.column}};
  }
  async function suggest(state,offset){
    const s=sessions.get(state.language);
    if(!s?.ready||!available(state)||!s.caps.completionProvider)return [];
    s.completing?.abort();
    const controller=s.completing=new AbortController();
    try{
      await sync(s,state);
      if(!s.doc||controller.signal.aborted)return [];
      const p=SF.codeNavigation.position({...state,offset});
      const result=await s.client.request('textDocument/completion',query(s,p),{timeout:3500,signal:controller.signal});
      if(controller.signal.aborted||s.doc?.text!==state.value||state.path!==current()?.path)return [];
      return (result?.items||result||[]).filter(c=>c.insertTextFormat!==2&&!c.additionalTextEdits?.length).map(c=>({
        label:c.label,detail:c.detail||s.title,type:'text',apply:c.textEdit?.newText??c.insertText??c.label
      }));
    }catch{return [];}
  }
  async function references(state,pos,{rename,definition}){
    const s=sessions.get(state.language);
    if(!s?.ready||!available(state))return null;
    const method=definition?'definition':'references';
    if(!s.caps[method+'Provider']&&!(rename&&s.caps.renameProvider))return null;
    await sync(s,state);
    const q=query(s,pos),name=(state.value.slice(0,state.offset).match(/[\w$]*$/)[0]+state.value.slice(state.offset).match(/^[\w$]*/)[0]);
    const locations=s.caps[method+'Provider']?await s.client.request('textDocument/'+method,
      definition?q:{...q,context:{includeDeclaration:true}}):[];
    if(!s.doc||q.textDocument.uri!==s.doc.uri||s.doc.text!==state.value)return null;
    const refs=[],files=new Map();
    for(const loc of (Array.isArray(locations)?locations:locations?[locations]:[])){
      const range=loc.range||loc.targetSelectionRange;
      if(!range)continue;
      let path;
      try{path=localPath(loc.uri||loc.targetUri,s.root);}catch{continue;}
      if(!files.has(path)){
        const text=pathEq(state.path,path)?state.value:await SF.api.readDoc(path);
        files.set(path,linesOf(text));
      }
      const {line,character:column}=range.start,{text}=files.get(path)(line,column);
      const word=text.slice(column,range.end.line===line?range.end.character:undefined);
      refs.push({path,line,column,text,before:word,after:word,length:word.length,role:definition?'定义':'引用',scope:s.title});
    }
    if(rename&&!refs.length&&s.caps.renameProvider){
      const {text}=linesOf(state.value)(pos.line,pos.column);
      refs.push({path:state.path,...pos,text,before:name,after:name,length:name.length,role:'光标',scope:s.title});
    }
    return {refs,changes:[],issues:[],target:{module:s.title,name},kind:'LSP',readOnly:!s.caps.renameProvider,
      languageTarget:{language:s.language,identity:s.identity,version:s.version,q}};
  }
  async function rename(data,newName){
    if(!newName||newName===data.target.name)throw Error('请输入新的标识符');
    const {language,identity,version,q}=data.languageTarget,s=sessions.get(language);
    const valid=()=>s?.ready&&s.identity===identity&&s.version===version&&s.doc?.uri===q.textDocument.uri;
    if(!valid())throw Error('语言服务中的文档已更改，请重新查找');
    const result=await s.client.request('textDocument/rename',{...q,newName});
    if(!valid()||!result)throw Error('没有可用的重命名结果');
    const modifications=new Map(Object.entries(result.changes||{}));
    for(const doc of result.documentChanges||[]){
      if(doc.kind||!doc.textDocument||!doc.edits||modifications.has(doc.textDocument.uri))throw Error('不自动执行文件操作或重复的文档编辑');
      const docPath=localPath(doc.textDocument.uri,s.root);
      const same=pathEq(docPath,localPath(s.doc.uri,s.root));
      // Some adapters use zero as an unopened document's version. A
      // positive version always needs an exact match with our active buffer.
      if(doc.textDocument.version!=null&&doc.textDocument.version!==(same?version:0))
        throw Error('语言服务返回了其他文档版本 '+doc.textDocument.version+' / '+(same?version:'未打开'));
      modifications.set(doc.textDocument.uri,doc.edits);
    }
    const refs=[],changes=[];
    for(const [url,items] of modifications){
      const path=localPath(url,s.root);
      const raw=await SF.api.readDoc(path);
      if(pathEq(path,current()?.path)&&raw.replace(/\r\n?/g,'\n')!==current()?.value)throw Error('请先保存文件再预览');
      const plan=edits(path,raw,items);
      refs.push(...plan.refs);changes.push(plan.change);
    }
    if(!valid()||!refs.length)throw Error('未返回适用的更名结果');
    return {changes,refs};
  }
  function dapRequest(name,params={}){
    if(!debug?.client)throw Error('请先连接调试适配器');
    return debug.client.request(name,params);
  }
  async function setBreakpoints(session,path){
    const points=breakpoints.get(path)||[];
    const response=await session.client.request('setBreakpoints',{source:{name:SF.basename(path),path},
      lines:points,breakpoints:points.map(line=>({line})),sourceModified:false});
    session.points.set(path,response?.breakpoints||[]);draw();
  }
  async function toggleBreakpoint(at){
    const state=current();
    if(!available(state))throw Error('请打开可调试的本地源码');
    const line=Number.isSafeInteger(at)?at:SF.codeNavigation.position(state).line+1;
    const points=breakpoints.get(state.path)||[];
    breakpoints.set(state.path,points.includes(line)?points.filter(n=>n!==line):[...points,line].sort((a,b)=>a-b));
    if(debug?.initialized)await setBreakpoints(debug,state.path);
    draw();
    return breakpoints.get(state.path);
  }
  async function variables(ref){
    const response=await dapRequest('variables',{variablesReference:ref});
    return response?.variables||[];
  }
  async function selectFrame(frame,locate=false){
    const s=debug;
    if(!s||s.status!=='paused')return;
    const seq=++s.selected;
    s.frame=frame;s.variables=[];
    wb.status(s.adapterId+' · '+frame.name+' · '+SF.basename(frame.source?.path||'')+' '+frame.line);
    draw();
    if(frame.source?.path&&locate){
      let path;
      try{path=localPath(uri(frame.source.path),s.root);}catch{}
      if(path)wb.inspect({source:view,intent:'locate',kind:'调用栈',title:frame.name,rtl:{path,line:Math.max(0,frame.line-1),column:Math.max(0,frame.column-1)}});
    }
    const data=await s.client.request('scopes',{frameId:frame.id});
    if(debug!==s||seq!==s.selected||s.status!=='paused')return;
    for(const scope of (data?.scopes||[]).filter(x=>!x.expensive)){
      const values=await variables(scope.variablesReference);
      if(debug!==s||seq!==s.selected||s.status!=='paused')return;
      s.variables.push(...values.map(value=>({...value,scope:scope.name})));draw();
    }
  }
  async function loadStack(s,threadId,locate=true){
    s.threadId=threadId;
    const result=await s.client.request('stackTrace',{threadId,startFrame:0,levels:100});
    if(debug!==s||threadId!==s.threadId||s.status!=='paused')return;
    s.frames=result.stackFrames||[];draw();
    if(s.frames.length)await selectFrame(s.frames[0],locate);
  }
  function running(s,status){
    wb.status(s.adapterId+' · '+labels[status]);
    ++s.selected;s.frame=null;s.frames=[];s.variables=[];s.status=status;draw();
  }
  async function stop(){
    const s=debug;
    if(!s)return;
    debug=null;
    if(s.client){
      try{await s.client.request('disconnect',{terminateDebuggee:s.mode==='launch'},{timeout:2500});}catch{}
      await s.client.close().catch(()=>{});
    }
    draw();
  }
  async function start({program='',localPort,arguments:args=[],adapterId,mode='launch',config={}}){
    if(!project()||!['launch','attach'].includes(mode))throw Error('选择工程和调试模式');
    if(localPort!=null&&(mode!=='attach'||!Number.isInteger(localPort)||localPort<1||localPort>65535))
      throw Error('直连调试端口须为 1 到 65535 的整数');
    if(debug)await stop();
    lastError='';
    const s=debug={mode,adapterId,program,status:'starting',root:project(),initialized:false,output:'',selected:0,
      frames:[],points:new Map(),variables:[],threads:[]};
    draw();
    const event=async(name,p)=>{
      if(debug!==s){
        if(name==='output'&&p.category!=='telemetry')s.output=(s.output+(p.output||'')).slice(-160000);
        if(name==='stopped'){s.status='paused';s.threadId=p.threadId;}
        if(name==='continued')s.status='running';
        if(name==='terminated')s.status='ended';
        return;
      }
      if(name==='output'&&p.category!=='telemetry'){consoleLine(s,p.output||'');return;}
      if(name==='initialized'){
        s.initialized=true;
        try{
          for(const path of breakpoints.keys())await setBreakpoints(s,path);
          if(s.caps.supportsConfigurationDoneRequest)await s.client.request('configurationDone');
        }catch(err){error(err);await stop();}
      }else if(name==='stopped'){
        s.status='paused';s.reason=p.reason;
        const data=await s.client.request('threads');
        if(debug!==s||s.status!=='paused')return;
        s.threads=data.threads||[];
        const id=p.threadId??s.threads[0]?.id;
        if(id!=null)await loadStack(s,id);
      }else if(name==='continued')running(s,'running');
      else if(name==='exited'){s.exitCode=p.exitCode;draw();}
      else if(name==='terminated')running(s,'ended');
    };
    try{
      s.client=await open({program,localPort,arguments:args,workspace:s.root,protocol:'dap'},{
        event,warning:err=>{if(s===debug&&s.status!=='ended')error(err);},
        closed:(why,log)=>{
          if(s!==debug){s.status='ended';return;}
          if(s.status!=='ended')error(why||log||'调试适配器已退出');
          running(s,'ended');
        }
      });
      if(debug!==s)throw Error('调试已取消');
      s.caps=await s.client.request('initialize',{adapterID:adapterId,clientID:'digwriter',locale:'zh-CN',pathFormat:'path',
        linesStartAt1:true,columnsStartAt1:true,supportsVariableType:true,supportsRunInTerminalRequest:false})||{};
      await s.client.request(mode,config,{timeout:45000});
      if(debug!==s)throw Error('会话已切换');
      if(s.status==='starting')s.status='running';draw();
      return s;
    }catch(err){
      if(s===debug)debug=null;
      await s.client?.close().catch(()=>{});draw();throw err;
    }
  }
  async function move(command){
    if(!debug||!['pause','continue','next','stepIn','stepOut'].includes(command))throw Error('调试操作不可用');
    const s=debug;
    let threadId=s.threadId;
    if(command==='pause'){
      const threads=(await dapRequest('threads')).threads;
      if(!threads.some(t=>t.id===threadId))threadId=threads[0]?.id;
    }
    if(threadId==null||s!==debug)throw Error('未找到可用线程');
    const last=s.status;
    if(command!=='pause')running(s,'running');
    try{await s.client.request(command,{threadId});}
    catch(e){s.status=last;if(last==='paused')await loadStack(s,threadId,false);throw e;}
  }
  function configure(proto){
    const lsp=proto==='lsp';
    const language=field('源码语言',current()?.language||'systemverilog',languages);
    const key=()=>lsp?'lsp.'+language.value:'dap';
    const exe=field('本机可执行文件','',null,{placeholder:'选择或输入完整路径',spellcheck:false});
    const args=field('参数数组','[]',null,{spellcheck:false});
    const adapter=field('适配器 ID','debugpy'),mode=field('操作','launch',[['launch','启动 Launch'],['attach','适配器进程 · Attach'],['tcp','本机 DAP 端口 · Attach']]);
    const port=field('127.0.0.1 端口',5678,null,{type:'number',min:1,max:65535,step:1});
    const tcp=()=>!lsp&&mode.value==='tcp';
    const example=()=>({name:'DigWriter',type:adapter.value,request:tcp()?'attach':mode.value,
      ...(mode.value!=='launch'?{connect:{host:'127.0.0.1',port:+port.value}}:{program:current()?.path||'',cwd:project(),console:'internalConsole',stopOnEntry:true})});
    const config=field('适配器配置',JSON.stringify(example(),null,2),null,{rows:9,spellcheck:false});
    mode.onchange=()=>{
      config.value=JSON.stringify(example(),null,2);
      exe.closest('.lab-row').hidden=tcp();args.closest('label').hidden=tcp();
      port.closest('label').hidden=!tcp();
    };
    port.onchange=()=>{
      try{const v=JSON.parse(config.value);if(v.connect){v.connect.port=+port.value;config.value=JSON.stringify(v,null,2);}}catch{}
    };
    language.onchange=()=>{exe.value=read('tool.'+key(),'');};language.onchange();
    const dlg=modal(lsp?'连接本地语言服务器':'启动或附加调试会话',{wide:true,
      text:'仅运行可信的工具。工具以你的账户访问当前工程，能读取源码、加载工程配置或执行代码。仅保留程序路径，启动参数和调试配置不保存。',
      apply:lsp?'连接':'启动调试',submit:async()=>{
        const program=tcp()?'':exe.value.trim(),argv=tcp()?[]:JSON.parse(args.value);
        if((!tcp()&&!program)||!Array.isArray(argv)||argv.some(x=>typeof x!=='string'))throw Error('请提供完整路径和参数字符串数组');
        if(lsp)await connect({program,arguments:argv,language:language.value});
        else await start({program,localPort:tcp()?+port.value:undefined,arguments:argv,adapterId:adapter.value,
          mode:tcp()?'attach':mode.value,config:JSON.parse(config.value)});
        if(!tcp())save('tool.'+key(),program);wb.open(view);
      }});
    if(lsp)dlg.body.append(label(language));
    const pick=btn('浏览…',null,safe(async()=>{
      const path=await window.__TAURI__.core.invoke('plugin:dialog|open',{options:{multiple:false,directory:false,title:'选择可信的程序'}});
      if(typeof path==='string')exe.value=path;
    }));
    if(!window.__TAURI__?.core)pick.hidden=true;
    dlg.body.append(row(label(exe),pick),label(args,lsp?'例如 ["--stdio"]。必须使用标准输入输出通讯。':'适配器本身的参数。调试目标的参数填在下方配置中。'));
    if(!lsp){
      dlg.body.prepend(row(label(adapter),label(mode)),label(port,'仅连接已经开放 DAP 的本机或授权转发端口。断开时保留目标进程。'));
      dlg.body.append(label(config));mode.onchange();
    }
    dlg.show(exe);
  }
  const labels={running:'运行中',paused:'已暂停',starting:'连接中',ended:'已结束'};
  function actions(){
    const ready=!!project(),paused=debug?.status==='paused',running=debug?.status==='running';
    return [
      {id:'services.lsp',label:'连接语言服务器…',glyph:'link',action:()=>configure('lsp'),disabled:!ready,reason:'先打开工程',core:debug?0:1},
      {id:'services.dap',label:'启动或附加调试…',glyph:'run',action:()=>configure('dap'),
        disabled:!ready||!!debug&&debug.status!=='ended',reason:!ready?'先打开工程':'请先停止当前调试',core:debug?0:2},
      {id:'services.break',label:'切换当前行断点',hint:'F9',glyph:'pin',action:toggleBreakpoint,disabled:!available(current()),reason:'请打开源码',core:4},
      ...[['continue','继续','run'],['next','单步跳过','right'],['stepIn','步入','down'],['stepOut','步出','up'],['pause','暂停','pause']].map(([op,title,glyph],i)=>({
        id:'services.'+op,label:title,glyph,action:()=>move(op),disabled:op==='pause'?!running:!paused,
        core:op==='pause'?(running?1:0):(paused&&i<3?i+1:0),reason:op==='pause'?'仿真或调试未运行':'需要在断点处暂停'})),
      {id:'services.stop',label:debug?.mode==='attach'?'断开调试':'停止调试',glyph:'close',action:stop,disabled:!debug,core:debug?5:0,reason:'当前没有调试会话'}
    ];
  }
  function draw(){
    const doc=current();
    if(doc?.editor){
      const lines=breakpoints.get(doc.path)||[];
      const marked=lines.filter((n,i)=>debug?.points.get(doc.path)?.[i]?.verified);
      const paused=debug?.status==='paused'&&pathEq(debug.frame?.source?.path,doc.path)?debug.frame.line:0;
      doc.editor.breaks?.(lines,marked,paused);
    }
    wb.refresh();
    if(!ui)return;
    const frag=document.createDocumentFragment();
    const title=t=>el('h3','lab-subtitle',t);
    if(lastError)frag.append(note(lastError,true));
    frag.append(title('语言服务'),row(btn('连接 LSP',null,()=>configure('lsp'))));
    for(const s of sessions.values()){
      const list=row(el('span','lab-dot'+(s.ready?' lab-good':'')),el('strong','',s.language),
        el('span','',s.title||'连接中…'),btn('断开',null,safe(()=>disconnect(s.language))));
      list.classList.add('lab-service');frag.append(list);
      for(const issue of s.issues||[]){
        const target=s.doc?.uri;
        frag.append(btn('L'+issue.line+' · '+issue.message,null,safe(()=>SF.codeNavigation.goto({
          path:localPath(target,s.root),line:issue.line-1,column:issue.col-1})),'lab-item'));
      }
    }
    if(!sessions.size)frag.append(note('可连接本机的标准输入输出语言服务器。默认使用内置分析。'));
    frag.append(title('调试与断点'));
    const a=actions().slice(1).filter(x=>!x.disabled);
    frag.append(row(...a.map(x=>btn(x.label.replace('调试…','…'),null,safe(x.action)))));
    for(const [path,lines] of breakpoints)for(const [i,n] of lines.entries()){
      const mark=debug?.points.get(path)?.[i];
      const name=(mark?.verified?'● ':'○ ')+SF.basename(path)+' · '+n;
      const dest=btn(name,null,safe(()=>SF.codeNavigation.goto({path,line:n-1,column:0})),'lab-item');
      dest.title=mark?.message||name;
      const remove=btn('移除断点','close',safe(async()=>{
        breakpoints.set(path,lines.filter(line=>line!==n));
        if(debug?.initialized)await setBreakpoints(debug,path);
        draw();
      }));
      frag.append(row(dest,remove));
    }
    const s=debug;
    ui.console=null;
    if(s){
      frag.append(title([s.adapterId,labels[s.status],s.status==='paused'&&s.reason,s.exitCode!=null&&'退出码 '+s.exitCode].filter(Boolean).join(' · ')));
      if(s.status==='paused'){
        const thread=field('线程',s.threadId,s.threads.map(t=>[String(t.id),t.name]));
        thread.onchange=safe(()=>loadStack(s,+thread.value));
        frag.append(label(thread));
        for(const frame of s.frames){
          const b=btn(frame.name+' · '+(frame.source?.name||'')+':'+frame.line,null,safe(()=>selectFrame(frame,true)),'lab-item');
          b.setAttribute('aria-pressed',String(s.frame?.id===frame.id));frag.append(b);
        }
        const show=values=>{
          const list=el('div','lab-vars');
          for(const v of values){
            const line=el('details');
            const name=el('summary','',v.name+'  =  '+v.value);
            name.title=[v.scope,v.type].filter(Boolean).join(' · ');
            if(v.variablesReference){
              line.append(name);
              line.ontoggle=safe(async()=>{
                if(!line.open||line.children.length>1||debug!==s)return;
                line.ontoggle=null;
                line.append(show(await variables(v.variablesReference)));
              });
              list.append(line);
            }else list.append(el('div','',name.textContent));
          }
          return list;
        };
        frag.append(title('变量'),show(s.variables));
      }
      ui.console=el('pre','lab-console',s.output);
      frag.append(title('标准输出'),ui.console);
    }
    ui.body.replaceChildren(frag);
  }
  function mount(node){
    const body=el('div','lab-pad lab-tools');node.append(body);
    ui={body};draw();
    return ()=>{ui=null;};
  }
  wb.define({id:view,title:'语言与调试',group:'tools',mount,glyph:'code',actions});
  wb.provide('editor',()=>[{id:'code.services',label:'语言与调试…',glyph:'code',
    action:()=>wb.open(view,{referencePanel:'editor',direction:'right'})},
    {id:'code.breakpoint',label:'切换当前行断点',glyph:'pin',hint:'F9',action:safe(toggleBreakpoint),
      disabled:!available(current()),reason:'请先打开本地源码'}]);
  document.getElementById('code-source').addEventListener('input',()=>{
    if(!sessions.size)return;
    clearTimeout(timer);timer=setTimeout(()=>activate(current()),150);
  });
  document.addEventListener('keydown',e=>{
    if(!e.target.closest?.('#code-source')||e.isComposing||e.defaultPrevented)return;
    if(e.key==='F9'&&available(current())){
      e.preventDefault();e.stopPropagation();safe(toggleBreakpoint)();wb.open(view);
    }
  },true);
  document.addEventListener('sf:source-saved',async e=>{
    const state=current(),s=sessions.get(state?.language);
    if(!s?.ready||!pathEq(e.detail.path,state.path))return;
    try{
      await sync(s,state);
      const settings=s.caps.textDocumentSync?.save;
      if(settings&&s.doc)await notify(s,'textDocument/didSave',{textDocument:{uri:s.doc.uri},...(settings.includeText?{text:s.doc.text}:{})});
    }catch(err){error(err);}
  });
  const parkedDebug=new Map();
  document.addEventListener('sf:workspace-changed',()=>{
    for(const lang of [...sessions.keys()])safe(disconnect)(lang);
    if(debug&&debug.status!=='ended')parkedDebug.set(debug.root,{debug,points:[...breakpoints]});
    const back=parkedDebug.get(project());parkedDebug.delete(project());
    debug=back?.debug||null;breakpoints.clear();
    for(const [path,points] of back?.points||[])breakpoints.set(path,points);
    lastError='';draw();
    if(debug?.status==='paused'&&debug.threadId!=null)safe(loadStack)(debug,debug.threadId,false);
  });
  SF.languageTools={activate,linked,hover,suggest,references,rename,connect,disconnect,configure,
    start,stop,move,toggleBreakpoint,state:()=>debug};
})(window.SF);
