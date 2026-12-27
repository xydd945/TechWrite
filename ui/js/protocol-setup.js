/* Mapping and schema editor. The initial recommendation stays editable until
   the user confirms it. A hierarchy or width mismatch never silently rebinds. */
(function(SF){
  'use strict';
  const {wb,el,btn,field,label,row,note,read,save,options,modal,download,file,handle,project}=SF.lab;
  const api=SF.protocol,roles=SF.protocolMap,wave=SF.scope,tracks=SF.tracks;
  const key=()=> 'schemas.'+project(),schemas=()=>read(key(),[]);
  function fields(done,initial){
    const stored=schemas();
    const schema=initial||stored[0]||SF.samples.adcSchema;
    const chosen=field('已保存的协议','',[['','新协议'],...stored.map(s=>s.title)]);
    const name=field('协议名',schema.title),prefix=field('帧头 HEX',schema.prefix||'',null,{placeholder:'可选，例如 A5'});
    const frame=field('每帧字节数',schema.frameBytes||1,null,{type:'number',min:1,step:1});
    const check=field('校验',schema.check||'none',[['none','无'],['xor','异或值为 0'],['sum8','和模 256 为 0'],['modbus','Modbus CRC16']]);
    const sample=field('测试报文 HEX','A5 11 FF 80 CB'),preview=el('pre','lab-console'),list=el('div','protocol-fields');
    const specs=[];
    function add(item={}){
      const id=field('字段名',item.name||''),offset=field('偏移',item.offset??0,null,{type:'number',min:0});
      const length=field('字节',item.length??1,null,{type:'number',min:1});
      const type=field('类型',item.type||'uint',[['uint','无符号'],['int','补码'],['float','浮点'],['hex','HEX'],['text','UTF-8']]);
      const endian=field('字节序',item.endian||'be',[['be','大端'],['le','小端']]);
      const factor=field('倍率',item.scale??'',null,{type:'number',step:'any',placeholder:'1'});
      const entry=el('div','protocol-field');
      const spec={name:id,offset,length,type,endian,scale:factor};
      entry.append(...Object.values(spec).map(x=>label(x)),btn('删除字段','close',()=>{specs.splice(specs.indexOf(spec),1);entry.remove();}));
      list.append(entry);specs.push(spec);
    }
    function collect(){
      const result={title:name.value.trim(),prefix:prefix.value.trim(),frameBytes:Number(frame.value),check:check.value,fields:[]};
      if(!result.title||!specs.length||!Number.isSafeInteger(result.frameBytes)||result.frameBytes<1)throw Error('需要协议名、帧长和字段');
      const seen=new Set(),head=SF.wire.unhex(result.prefix);
      if(head.length>result.frameBytes)throw Error('帧头长于整帧');
      for(const spec of specs){
        const f={name:spec.name.value.trim(),offset:+spec.offset.value,length:+spec.length.value,type:spec.type.value,endian:spec.endian.value};
        if(!f.name||seen.has(f.name)||!Number.isInteger(f.offset)||!Number.isInteger(f.length)||f.offset<0||f.length<1||
          f.offset+f.length>result.frameBytes||f.type==='float'&&![4,8].includes(f.length))
          throw Error('请检查字段名、偏移和宽度 '+f.name);
        seen.add(f.name);
        if(spec.scale.value!=='')f.scale=Number(spec.scale.value);
        result.fields.push(f);
      }
      return result;
    }
    function test(){
      const data=SF.wire.unhex(sample.value);
      const result=SF.wire.packets('fields',data,collect());
      preview.textContent=result.length?result.map(r=>JSON.stringify(r.fields)+' '+r.errors.join(' · ')).join('\n'):'没有找到帧头';
    }
    function fill(schema){
      name.value=schema.title;prefix.value=schema.prefix||'';frame.value=schema.frameBytes;check.value=schema.check||'none';
      list.replaceChildren();specs.length=0;
      for(const item of schema.fields)add(item);
    }
    chosen.value=stored.some(s=>s.title===schema.title)?schema.title:'';
    chosen.onchange=()=>fill(stored.find(s=>s.title===chosen.value)||{title:'',frameBytes:1,fields:[{}]});
    const dlg=modal('自定义报文 · 字段布局',{wide:true,apply:'保存并使用',text:'偏移从 0 开始，单位为字节。预览只读取下方的测试数据。',submit(){
      const spec=collect(),bank=schemas().filter(s=>s.title!==spec.title);bank.push(spec);
      if(!save(key(),bank))return false;
      done?.(spec);
    }});
    fill(schema);
    dlg.body.append(row(label(chosen),label(name)),row(label(prefix),label(frame),label(check)),list,
      row(btn('＋ 字段',null,()=>add()),btn('恢复 ADC 示例',null,()=>fill(SF.samples.adcSchema))),
      row(label(sample),btn('测试解码',null,handle(test))),preview);
    if(schema===SF.samples.adcSchema)test();
    dlg.show(name);
  }
  function script(done){
    const name=field('名称','ADC 字节演示'),id=field('标识','adc-check'),version=field('版本','1.0.0');
    const code=field('JavaScript 函数体',
      "return bytes.map((value,i) => ({\n  label: 'Sample', start: times[i], end: times[i],\n  fields: {index: i, value}, bytes: [value], errors: []\n}));",null,{rows:9,spellcheck:false});
    const dlg=modal('脚本解码器',{wide:true,apply:'允许读取选定字节并安装',
      text:'将此代码安装为独立面板插件。脚本在隔离的 Worker 运行。只授予 protocol.decode 权限。不得粘贴不信任的代码。',
      submit:async()=>{
        const key='local-'+id.value.trim();
        const meta={id:key,title:name.value.trim(),version:version.value.trim(),permissions:['protocol.decode'],
          description:'本机自定义字节解析器',decoders:[{id:'parse',title:name.value.trim(),input:'bytes'}]};
        const spec={format:'digwriter.panel/1',manifest:meta,css:'',html:'<p>从协议映射的第二层或报文工具选择这个解析器。</p>',
          main:"DW.decoder('parse',({bytes=[],times=[]})=>{\n"+code.value+"\n});"};
        await SF.extensions.install(spec,meta.permissions);
        done?.('plugin.'+key+'.parse');
      }});
    dlg.body.append(row(label(name),label(id),label(version)),label(code,'输入 bytes 和 times 数组，返回含 label、fields、start、end 的记录数组。'));
    dlg.show(name);
  }
  function templates(){
    const dlg=modal('工程 · 信号映射模板',{wide:true,
      text:'映射保存在本机，按工作区分别管理。导入后核对信号并点击应用。脚本或插件映射每次须主动确认。'});
    const list=el('div');
    const draw=()=>{
      const all=api.templates(),current=wave.info(),trace={lookup:new Map(current.signals.map(s=>[s.name,s]))};
      list.replaceChildren();
      if(!all.length)list.append(note('此工程尚无保存的映射。'));
      for(const spec of all){
        const decoder=api.def(spec.protocol),issues=roles.restore(spec,trace,decoder);
        const load=btn('检查并应用',null,()=>{dlg.close();open({spec,id:api.idOf(spec)});});
        load.disabled=!decoder||!current.signals.length;
        const box=el('section','wb-package');
        box.append(row(el('strong','',decoder?.title||spec.protocol),el('code','',spec.instance),load,
          btn('移除模板',null,handle(()=>{api.store([spec],true);draw();}))),
          note(issues.length?issues.join(' · '):'名称和位宽匹配',!!issues.length));
        list.append(box);
      }
    };
    dlg.body.append(row(btn('导入 JSON',null,()=>file('.json',async f=>{
      const rows=api.validate(await f.text());api.store(rows);draw();
    })),btn('导出 JSON',null,()=>download('digwriter-signals.json',JSON.stringify({format:'digwriter.mapping/1',items:api.templates()},null,2),'application/json'))),list);
    draw();dlg.show();
  }
  function pickSignal(role,signals,onPick){
    const filter=field('搜索信号','',null,{type:'search',placeholder:'层级、总线名或端口'});
    const dlg=modal(role.title+' · 绑定信号');
    const box=el('div','scope-picker');
    let matches=signals;
    const list=SF.lab.virtual(box,i=>{
      const s=matches[i],b=btn(s.name+' · '+s.bits+'b',null,()=>{onPick(s.name);dlg.close();},'scope-option');
      return b;
    },32);
    dlg.dialog.addEventListener('close',()=>list.dispose(),{once:true});
    filter.oninput=()=>{
      const text=filter.value.toLowerCase();
      matches=signals.filter(s=>roles.compatible(role,s)&&s.name.toLowerCase().includes(text));
      list.set(matches.length,true);
    };
    dlg.body.append(filter,box);dlg.show(filter);filter.oninput();
  }
  function open(track,preferred){
    const info=wave.info();
    if(!info.signals.length)return wave.demo();
    const selected=wave.names(),all=info.signals;
    const signals=selected.length>1?all.filter(s=>selected.includes(s.name)):all;
    const lookup=new Map(all.map(s=>[s.name,s]));
    const labs=api.catalog('signals'),proto=track?.spec.protocol||preferred||
      (signals.some(s=>s.name.endsWith('tvalid'))?'axis':signals.some(s=>s.name.includes('csr_wr'))?'csr':'uart');
    const protocol=field('协议',proto,labs.map(d=>[d.id,d.title]));
    const instance=field('候选实例','',[]),alias=field('轨道名称','');
    const bulk=field('同时添加完整实例',false,null,{type:'checkbox'});
    const remember=field('按工程保存',!!project()&&(!info.origin||info.origin!=='synthetic'||!!track),null,{type:'checkbox',disabled:!project()});
    const inputs=el('div','protocol-inputs'),specific=el('div','lab-row'),tips=note(''),footer=el('div','protocol-follow');
    const next=field('第二层解析','',[]),schema=field('字段模板','',[]);
    const schemaButton=btn('字段配置',null,()=>fields(chosen=>{
      updateSchemas(chosen.title);next.value='fields';second();
    },schemaValue()));
    const scriptButton=btn('脚本解析器',null,()=>script(id=>{updateNext(id);second();}));
    let candidates=[],decoder,bindings,controls,activeOptions={},schemaList=[];
    const restore=track?.spec;
    const dlg=modal(track?'编辑协议轨道':'波形 · 协议解码',{wide:true,apply:'确认并解码',
      text:'按实例、端口名和位宽推荐角色。确认前可以逐项修改，星号为必需信号。'+(selected.length>1?' 当前优先匹配已选信号。':''),
      submit:async()=>{
        if(info.id!==wave.info().id)throw Error('记录已切换，请重新检查映射');
        const spec=specification();
        const additions=[spec];
        if(bulk.checked)for(const c of candidates){
          if(c===candidates[+instance.value]||c.missing.length||c.uncertain.length)continue;
          const other=roles.template(decoder,{lookup},c,spec.options);
          if(spec.next)other.next=spec.next;
          additions.push(other);
        }
        if(new Set(additions.map(api.idOf)).size!==additions.length)throw Error('实例名称重复，请修改轨道名称');
        if(remember.checked)api.store(additions);
        if(track&&track.id!==api.idOf(spec)){
          if(remember.checked)api.store([track.spec],true);
          tracks.remove(track.id);
        }
        // Commit the reviewed mapping, then let the worker report progress
        // on the waveform. Closing/removing a track can cancel a long job.
        const owner=info.id;
        handle(async()=>{
          for(const item of additions){
            if(owner!==wave.info().id)return;
            const lane=await tracks.add(item);
            if(lane?.error)SF.toast(lane.error);
          }
        })();
      }});
    dlg.dialog.classList.add('protocol-modal');
    function updateSchemas(preferred){
      schemaList=schemas();
      if(!schemaList.some(s=>s.title===SF.samples.adcSchema.title))schemaList.unshift(SF.samples.adcSchema);
      const saved=restore?.next?.options;
      if(saved?.title&&!schemaList.some(s=>s.title===saved.title))schemaList.push(saved);
      options(schema,schemaList.map(s=>s.title),preferred||schemaList[0].title);
    }
    const schemaValue=()=>schemaList.find(s=>s.title===schema.value);
    function updateNext(id){
      const optionsList=[['','不叠加'],...api.catalog('bytes').map(d=>[d.id,d.title]),
        ...api.catalog('transactions').map(d=>[d.id,d.title+' · 事务'])];
      options(next,optionsList,id);
    }
    function second(){
      schema.closest('label').hidden=next.value!=='fields';
      if(next.value==='fields'&&!schemaList.length)updateSchemas();
      const extra=footer.querySelector('.protocol-second-options');
      extra?.replaceChildren();
      if(next.value==='fields'||!next.value||next.value.startsWith('plugin.'))return;
      const frame=field('第二层帧长',restore?.next?.options?.frameBytes||0,null,{type:'number',min:0,step:1});
      extra.append(label(frame,'0 表示把当前波形范围作为一帧。'));
    }
    function specification(){
      const mapping=Object.fromEntries([...bindings].filter(([,c])=>c.value).map(([id,c])=>[id,c.value]));
      const opts={...activeOptions};
      for(const [name,input] of controls){
        if(input.type==='checkbox')opts[name]=input.checked;
        else if(input.type==='number'){
          if(!input.value){delete opts[name];continue;}
          if(!input.checkValidity())throw Error('参数超出范围 '+input.title);
          opts[name]=+input.value;
        }else opts[name]=input.value;
      }
      if(opts.atlas)opts.registers=SF.samples.registers;
      else if(controls.has('atlas'))delete opts.registers;
      if(opts.addressBase){opts.addressBase=opts.addressBase.trim();if(!/^(0x[0-9a-f]+|[0-9]+)$/i.test(opts.addressBase))throw Error('基地址应当是十进制或 0x 十六进制');}
      const spec=roles.template(decoder,{lookup},{instance:alias.value,mapping},opts);
      if(next.value){
        const frame=footer.querySelector('.protocol-second-options input');
        if(frame&&!frame.checkValidity())throw Error('第二层帧长无效');
        spec.next={id:next.value,options:next.value==='fields'?schemaValue():{frameBytes:Number(frame?.value)||0}};
      }
      return spec;
    }
    function showCandidate(){
      const i=+instance.value,c=candidates[i]||{instance:'总线 1',mapping:{}};
      alias.value=c.instance;
      inputs.replaceChildren();bindings=new Map();
      for(const role of decoder.roles){
        const caption=role.title+(role.optional?'':' *')+' · '+(role.width?role.width+'b':'总线');
        let control;
        if(all.length<220){
          const items=[['','未绑定'],...all.filter(s=>roles.compatible(role,s)).map(s=>[s.name,s.name+' · '+s.bits+'b'])];
          control=field(caption,c.mapping[role.id]||'',items);
        }else{
          control=field(caption,c.mapping[role.id]||'',null,{placeholder:'完整信号名'});
        }
        control.dataset.role=role.id;bindings.set(role.id,control);
        const line=el('div','protocol-input');
        const browse=btn('选择 '+role.title,'search',()=>pickSignal(role,all,name=>{control.value=name;update();}));
        line.append(label(control),browse);inputs.append(line);control.oninput=control.onchange=update;
      }
      update();
    }
    function update(){
      const mapping=Object.fromEntries([...bindings].map(([k,c])=>[k,c.value]));
      const issues=roles.problems(decoder,mapping,lookup);
      for(const role of decoder.roles){
        const c=bindings.get(role.id);
        c.classList.toggle('lab-invalid',c.value?!roles.compatible(role,lookup.get(c.value)):!role.optional);
      }
      tips.textContent=issues.length?issues.join(' · '):decoder.description||'角色和位宽匹配，确认后将显示在波形时间轴。';
      tips.dataset.error=String(!!issues.length);
      dlg.confirm.disabled=issues.length>0;
    }
    function choose(){
      const id=protocol.value;
      decoder=api.def(id);
      candidates=roles.guess(decoder,signals);
      const saved=restore?.protocol===id?restore:null;
      if(saved){
        candidates=candidates.filter(c=>c.instance!==saved.instance);
        candidates.unshift({...saved,uncertain:[],missing:roles.restore(saved,{lookup},decoder)});
      }else{
        const top=selected.at(-1);
        const score=g=>Number(g.missing.length===0)*100+Number(g.instance.toLowerCase().endsWith(id))*5+
          Number(top&&Object.values(g.mapping).includes(top))*2+Object.values(g.mapping).length*.01;
        candidates.sort((a,b)=>score(b)-score(a));
      }
      candidates.push({instance:'手动 '+decoder.title,mapping:{},missing:['手动'],uncertain:[]});
      options(instance,candidates.map((g,i)=>[String(i),g.instance+(g.missing.length?' · 待绑定':'')]),'0');
      const complete=candidates.filter(g=>!g.missing.length&&!g.uncertain.length).length;
      bulk.disabled=complete<2;bulk.checked=false;
      bulk.parentElement.lastChild.textContent=' 同时添加完整实例 ('+complete+')';
      specific.replaceChildren();controls=new Map();
      activeOptions=saved?.options||{};
      function opt(name,caption,value,choices=null,args={}){
        const c=field(caption,activeOptions[name]??value,choices,args);
        controls.set(name,c);specific.append(args.type==='checkbox'?cb(c,' '+caption):label(c));return c;
      }
      const num=(key,caption,value,min=1,max=1e12,step=1)=>opt(key,caption,value,null,{type:'number',min,max,step});
      const check=(key,caption,on=false)=>opt(key,caption,on,null,{type:'checkbox'});
      if(id==='uart'){
        num('baud','波特率',115200,1);num('bitTicks','每位刻度（优先）',info.origin==='synthetic'?10:'',0,1e12,'any');
        num('dataBits','数据位',8,5,9);opt('parity','校验','none',['none','odd','even','mark','space']);
        num('stopBits','停止位',1,1,2,.5);
      }else if(id==='spi'||id==='qspi'){
        num('mode','SPI 模式',0,0,3);num('wordBits','每字位数',8,1,4096);check('lsbFirst','低位优先');
        if(id==='spi')opt('input','送入下层','mosi',['mosi','miso']);
      }else if(id==='i2s')num('wordBits','每声道位数',16,1,4096);
      else if(id==='onewire')num('ticksPerUs','刻度 / µs','',0,1e12,'any');
      if(decoder.byteStream||id==='axis'){
        check('msbFirst','高字节优先');
        if(id!=='axis')num('frameBytes','无末拍信号时每帧字节数',0,0);
        if(id==='jesd'){
          num('containerBits','N′ 容器',16,8,32,8);num('sampleBits','N 有效位',12,1,32);
          num('converters','转换器数',2,1,256);check('signed','补码',true);
        }
      }
      if(['csr','apb','ahb','axi','axil','wishbone'].includes(id))check('atlas','Atlas 寄存器偏移',id==='csr'&&(info.origin==='synthetic'||all.some(s=>s.name.includes('atlas')||s.name.includes('u_csr'))));
      if(['csr','apb','ahb','axi','axil','wishbone','tlp'].includes(id))opt('addressBase','地址基址（可选）','',null,{placeholder:'绝对地址留空'});
      if(!['uart','spi','qspi','onewire','i2c'].includes(id)&&!id.startsWith('plugin.'))opt('edge','采样沿','rising',[['rising','上升沿'],['falling','下降沿']]);
      updateSchemas(saved?.next?.options?.title);
      updateNext(saved?.next?.id||(id==='uart'&&info.origin==='synthetic'?'fields':''));
      showCandidate();second();
    }
    const cb=(c,s)=>{const box=el('label','scope-check');box.append(c,s);return box;};
    footer.append(row(label(next),label(schema),schemaButton,scriptButton),el('div','protocol-second-options'));
    dlg.body.append(row(label(protocol),label(instance),label(alias)),tips,inputs,specific,footer,
      row(cb(remember,' 按工程保存'),cb(bulk,' 同时添加完整实例'),btn('管理模板',null,templates)));
    protocol.onchange=choose;instance.onchange=showCandidate;next.onchange=second;
    choose();dlg.show(protocol);
  }
  SF.protocolSetup={open,templates,fields,schemas,script};
})(window.SF);
