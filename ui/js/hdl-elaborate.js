// SystemVerilog analysis in the same offline Yosys worker as synthesis.
import {sourcesToTree,slangList,slangCommand,stripAnsi} from './hdl-synth.script.js';
import {symbolPosition,sourceIndex,diagnostics} from './hdl-locations.js';
import {clean,connectionText,packedBits} from './hdl-types.js';

const directions={In:'input',Out:'output',InOut:'inout',Ref:'ref'};
const membersOf=item=>item?.body?.members||item?.members||[];
function gatherAliases(root,aliases) {
  for (const part of membersOf(root)) {
    if (part.kind==='TypeAlias') aliases.set(String(part.addr),part.target);
    if (part.body?.members||part.members) gatherAliases(part,aliases);
  }
}

// Numeric parent and child links. Both the hierarchy and the signal list in
// the UI point into this table. AST addresses never survive the request.
function compact(ast,index) {
  const modules=new Map(),nodes=[],roots=[],aliases=new Map();
  gatherAliases(ast,aliases);
  for (const [name,{unit,file}] of index.definitions) {
    modules.set(name,{name,file,line:unit.line,col:unit.col,kind:unit.kind,ports:[]});
  }

  function add(item,parent,caller,scope='') {
    if (item.isUninstantiated) return;
    if (item.kind==='CompilationUnit') {
      for (const child of membersOf(item)) add(child,parent,caller);
      return;
    }
    if (item.kind==='GenerateBlockArray'||item.kind==='InstanceArray') {
      const range=/^\[(-?\d+):(-?\d+)\]$/.exec(item.range||'');
      const first=range?Number(range[1]):0,step=range&&first>Number(range[2])?-1:1;
      membersOf(item).forEach((child,i)=>{
        const block=child.kind==='GenerateBlock';
        const v=block?membersOf(child).find(m=>m.kind==='Parameter'&&m.isLocal)?.value:null;
        add(child,parent,caller,(item.name||'genblk'+(item.constructIndex||''))+'['+(v??(first+i*step))+']');
      });
      return;
    }
    const group=item.kind==='GenerateBlock',pkg=item.kind==='Package';
    if (!group&&!pkg&&item.kind!=='Instance'&&item.kind!=='UninstantiatedDef') return;
    const type=group?'generate':item.body?.name||item.definitionName||item.name;
    const name=scope||item.name||type;
    const def=group?caller:index.definitions.get(type);
    const id=nodes.length;
    const at=parent==null?{}:symbolPosition(index,caller,item.name||name.split('[')[0]);
    const node={name,type,parent,kind:group?'group':pkg?'package':item.kind==='UninstantiatedDef'?'missing':'instance',
      children:[],signals:[],at,def:def?{file:def.file,line:def.unit.line,col:def.unit.col}:at};
    nodes.push(node);
    if (parent==null) roots.push(id); else nodes[parent].children.push(id);
    const pins=new Map((item.connections||[]).map(c=>[c.port?.name,connectionText(c.expr)]));
    const all=membersOf(item);
    const ports=new Set(all.filter(m=>m.kind==='Port'||m.kind==='InterfacePort').map(m=>m.name));
    const signature=modules.get(type);
    const collect=signature&&!signature.ports.length;
    for (const m of all) {
      const k=m.kind;
      if (k==='Port'||k==='InterfacePort'||k==='Parameter'||k==='Net'||k==='Variable'||k==='TypeAlias'||k==='TypeParameter') {
        if (!m.name || ((k==='Variable'||k==='Net')&&ports.has(m.name))) continue;
        const raw=m.type||m.target||m.typeAlias?.target||'';
        const sig={name:m.name,kind:k,type:clean(raw),bits:packedBits(raw,aliases),...symbolPosition(index,def,m.name)};
        if (k==='Port'||k==='InterfacePort') {
          sig.dir=directions[m.direction]||m.direction||'interface';
          if (pins.has(m.name)) sig.net=pins.get(m.name);
          if (collect) signature.ports.push({dir:sig.dir,name:m.name});
        } else if (k==='Parameter'||k==='TypeParameter') {
          sig.value=String(m.value??m.initializer?.constant??'');
          sig.local=!!m.isLocal;
        }
        node.signals.push(sig);
      } else if (m.body?.members||m.members||m.kind==='UninstantiatedDef') {
        add(m,id,def);
      }
    }
  }
  for (const item of membersOf(ast)) add(item,null,null);
  return {roots,nodes,modules:[...modules.values()]};
}

export async function elaborate(sources,top,runYosys,cache=new Map()) {
  const start=performance.now();
  const index=sourceIndex(sources,cache);
  const inputs=sourcesToTree(sources);
  inputs['design.f']=slangList(sources.map(f=>f.rel||f.name));
  inputs['analyze.ys']=slangCommand(top,true);
  const decoder=new TextDecoder();
  let output='',error='',files,failed=false;
  try {
    files=await runYosys(['-q','-p','script analyze.ys'],inputs,{
      stdout:buf=>{if(buf) output+=decoder.decode(buf,{stream:true});},
      stderr:buf=>{if(buf) error+=stripAnsi(buf);}
    });
  } catch(e) {
    if (!e.files) throw e;
    failed=true;
    files=e.files;
  }
  output+=decoder.decode();
  const raw=stripAnsi(files['diag.json']);
  const messages=raw?diagnostics(JSON.parse(raw),index):[];
  if (failed&&!messages.some(d=>d.severity==='error')) throw Error(error.trim()||'Slang 编译器没有返回有效结果');
  const a=output.indexOf('{'),b=output.lastIndexOf('}');
  const tree=a>=0&&b>a?JSON.parse(output.slice(a,b+1)):null;
  if (!tree&&!messages.length) throw Error(error.trim()||'没有解析出 SystemVerilog 结构');
  const result=compact(tree,index);
  return {...result,diagnostics:messages,ms:Math.round(performance.now()-start)};
}
