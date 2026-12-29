// One serializable split tree feeds layout application, preview and import.
// Only geometry and view identifiers belong here. Never embed tab contents.
(function(root){
  'use strict';
  const families=['通用','文档与知识','HDL 设计与验证','硬件与通信','软件开发'];
  const groups=[
    ['文件与编辑','files editor lab-search figures annot terms annex'],
    ['设计与仿真','lab-flow lab-design lab-objects lab-schematic hdl lab-simulation lab-debug'],
    ['日志与分析','lab-verification lab-artifacts lab-regression lab-transactions lab-measure lab-spectrum lab-memory lab-fsm'],
    ['工程资料','kb registers lab-address refs git'],
    ['连接与设备','terminal lab-serial lab-network lab-pcie'],
    ['辅助与扩展','calc ziro lab-properties lab-symbols lab-services lab-snippets lab-extensions']
  ];
  const labels={'lab-flow':'流程','lab-design':'设计结构','lab-objects':'对象','lab-schematic':'HDL 原理图',hdl:'波形',
    'lab-verification':'Log','lab-regression':'回归矩阵','lab-artifacts':'仿真产物','lab-search':'搜索','lab-address':'地址空间',
    'lab-memory':'MDA 内存','lab-fsm':'FSM 状态机','lab-network':'网络','lab-serial':'串口','lab-pcie':'PCIe','lab-measure':'测量',
    'lab-transactions':'事务','lab-spectrum':'FFT 频谱',terminal:'终端',editor:'编辑器',kb:'知识图谱',refs:'参考文献'};
  const leaf=ids=>({ids:ids.split(' '),active:ids.split(' ')[0]});
  const split=(axis,weights,...parts)=>({axis,weights,parts:parts.map(n=>typeof n==='string'?leaf(n):n)});
  const h=(w,...p)=>split('x',w,...p),v=(w,...p)=>split('y',w,...p);
  const objects=v([58,42],'lab-design files','lab-objects');
  const traces='hdl editor lab-schematic';
  const presets=[
    ['content','内容工作台',0,'文档与工具按类别合并。',h([19,81],'files','editor')],
    ['focus','专注工作',0,'只显示当前内容，再次选择恢复原布局。',leaf('editor')],
    ['studio','综合工作台',0,'左侧文件，右侧辅助工具，底部终端。',h([18,60,22],'files',v([72,28],'editor','terminal lab-verification'),'lab-properties calc refs')],
    ['write','Markdown 写作',1,'并排查看正文源码和实时预览。',h([18,82],'files','editor')],
    ['pdf','PDF 阅读',1,'从大纲跳转，在右侧查看标注。',h([18,63,19],'files','editor','annot')],
    ['circuit','原理图阅读',1,'主区域浏览 PDF 电路图，右侧查标签与关联资料。',h([17,63,20],'files','editor','lab-search refs annot')],
    ['research','知识研究',1,'并排阅读文档、知识图谱和参考文献。',h([16,42,42],'files','editor','kb refs')],
    ['hdl','HDL IDE',2,'选择 Make 目标，浏览实例和波形，底部查看输出。',h([16,20,64],'lab-flow',objects,v([72,28],'editor lab-schematic hdl','lab-verification terminal'))],
    ['rtl','RTL 设计',2,'左侧设计层级与对象，源码与原理图并排。',h([20,40,40],objects,'editor','lab-schematic')],
    ['wave','波形调试',2,'专注波形，按需查看事务、测量与频谱。',h([21,79],objects,v([74,26],traces,'lab-transactions lab-measure lab-spectrum'))],
    ['joint','联合调试',2,'上方对照源码和原理图，下方测量波形。',h([20,80],objects,v([52,48],h([50,50],'editor','lab-schematic'),'hdl'))],
    ['regress','回归验证',2,'运行测试，核对矩阵、日志与产物。',h([19,81],'lab-flow',v([65,35],'lab-regression',h([62,38],'lab-verification','lab-artifacts')))],
    ['hardware','硬件设计',3,'编辑电路，对照器件资料与设计文档。',h([17,53,30],'files refs','ziro','editor')],
    ['registers','寄存器分析',3,'核对地址分布、寄存器和位域说明。',h([22,44,34],'lab-address','registers','editor lab-properties')],
    ['links','通信调试',3,'在串口、网络、PCIe 会话旁解码协议和波形。',h([47,53],'lab-serial lab-network lab-pcie',v([64,36],'hdl','lab-transactions'))],
    ['signal','信号分析',3,'选择信号，对照时域波形、FFT 和测量结果。',h([21,79],'lab-objects',v([59,41],'hdl',h([58,42],'lab-spectrum','lab-measure')))],
    ['code','代码开发',4,'文件与源码居中，右侧 Git，下方终端。',h([17,62,21],'files',v([74,26],'editor','terminal'),'git')],
    ['terminal','终端工作台',4,'在主文件树旁管理 Shell、连接和多会话分屏。',h([20,80],'files','terminal')]
  ].map(([id,name,group,description,tree])=>({id,name,group,description,tree}));
  const walk=(n,fn)=>n.ids?fn(n):n.parts.forEach(c=>walk(c,fn));
  const ids=n=>{const items=[];walk(n,x=>items.push(...x.ids));return items};
  const first=n=>n.ids?n.ids[0]:first(n.parts[0]);
  const clean=id=>id==='outline'?'files':id==='agent'?null:id==='remote'?'terminal':id==='lab-make-output'?'lab-verification':id;
  function hasFiles(node,depth=0){
    if(!node||depth>48)return false;
    return Array.isArray(node.ids)?node.ids.includes('files'):Array.isArray(node.parts)&&node.parts.some(n=>hasFiles(n,depth+1));
  }
  function normalize(tree,allowed,strict=false,used=new Set(),depth=0,hasTree=hasFiles(tree)){
    if(!tree||depth>48)throw Error('布局层级无效');
    if(Array.isArray(tree.ids)){
      const keep=[];
      for(const raw of tree.ids){
        if(raw==='outline'&&(hasTree||used.has('files')))continue;
        const id=clean(raw);if(!id)continue;
        if(typeof id!=='string'||!allowed.has(id)||used.has(id)){
          if(strict)throw Error('布局包含重复或不可用的面板 '+String(id));continue;
        }
        keep.push(id);used.add(id);
      }
      if(!keep.length)return null;
      return {ids:keep,active:keep.includes(clean(tree.active))?clean(tree.active):keep[0]};
    }
    if(!['x','y'].includes(tree.axis)||!Array.isArray(tree.parts)||tree.weights?.length!==tree.parts.length)throw Error('无效的分区');
    const parts=[],weights=[];
    tree.parts.forEach((p,i)=>{
      const n=normalize(p,allowed,strict,used,depth+1,hasTree);if(!n)return;
      const w=tree.weights[i];
      if(!Number.isFinite(w)||w<=0||w>1e7)throw Error('无效的分区尺寸');
      parts.push(n);weights.push(w);
    });
    return !parts.length?null:parts.length===1?parts[0]:{axis:tree.axis,parts,weights};
  }
  // Surface layouts can put Files in a floating group while the old
  // Outline is docked, or the other way around. Prefer the actual file
  // panel irrespective of traversal order. Preserve independent windows.
  function normalizeGroups(value,allowed,strict=false){
    const seen=new Set(),floats=[];
    const entries=value.floats||[];
    if(!Array.isArray(entries))throw Error('无效的浮动分组');
    const present=hasFiles(value.tree)||entries.some(f=>hasFiles(f));
    let tree=normalize(value.tree,allowed,strict,seen,0,present);
    for(const entry of entries){
      const group=normalize(entry,allowed,strict,seen,0,present);
      if(group?.ids)floats.push({...group,position:entry.position});
    }
    if(!tree&&present&&floats.length){
      const index=floats.findIndex(group=>group.ids.includes('files'));
      if(index>=0){
        const [{ids,active}]=floats.splice(index,1);
        tree={ids,active};
      }
    }
    const max=clean(value.maximized);
    return {tree,floats,maximized:seen.has(max)?max:null};
  }
  function capture(record){
    const grid=record?.grid?.grid;if(!grid?.root)return null;
    function node(n,axis){
      if(n.type==='leaf')return {ids:n.data.views.slice(),active:n.data.activeView};
      return {axis,parts:n.data.map(k=>node(k,axis==='x'?'y':'x')),weights:n.data.map(k=>Math.max(1,k.size||1))};
    }
    const tree=node(grid.root,grid.orientation==='VERTICAL'?'y':'x');
    const floats=(record.grid.floatingGroups||[]).map(f=>({ids:f.data.views,active:f.data.activeView,position:f.position}));
    return {tree,floats,maximized:record.maximized||null};
  }
  function rects(tree,x=0,y=0,w=1,h=1,out=[]){
    if(tree.ids)out.push({x,y,w,h,ids:tree.ids,active:tree.active});
    else{
      const sum=tree.weights.reduce((a,b)=>a+b,0);
      tree.parts.forEach((c,i)=>{
        const a=tree.weights[i]/sum,dx=tree.axis==='x'?w*a:w,dy=tree.axis==='x'?h:h*a;
        rects(c,x,y,dx,dy,out);if(tree.axis==='x')x+=dx;else y+=dy;
      });
    }
    return out;
  }
  // Dockview stores the previous grid and floating groups verbatim. Migrate a
  // copy so an old saved snapshot remains available for undo and recovery.
  function mergeLegacyOutline(saved){
    if(!saved?.panels?.outline||!saved.grid?.root)return saved;
    const panels={...saved.panels},replace=!panels.files;
    if(replace)panels.files={...panels.outline,id:'files',title:'文件'};
    delete panels.outline;
    let filesGroup;
    function group(node){
      if(!Array.isArray(node?.views))return node;
      const views=node.views.flatMap(id=>id==='outline'?(replace?['files']:[]):[id]);
      if(!views.length)return null;
      if(views.includes('files'))filesGroup=node.id;
      const activeView=node.activeView==='outline'?(views.includes('files')?'files':views[0]):node.activeView;
      return {...node,views,activeView};
    }
    const live=new Set();
    function fold(node,depth=0){
      if(!node||depth>48)return null;
      if(node.type==='leaf'){
        const data=group(node.data);
        if(!data)return null;
        live.add(data.id);return {...node,data};
      }
      if(!Array.isArray(node.data))return null;
      const data=node.data.map(n=>fold(n,depth+1)).filter(Boolean);
      return data.length||!depth?{...node,data}:null;
    }
    const root=fold(saved.grid.root);
    const floatingGroups=(saved.floatingGroups||[]).flatMap(g=>{
      const data=group(g.data);
      if(!data)return [];
      live.add(data.id);return [{...g,data}];
    });
    return {...saved,panels,grid:{...saved.grid,root},floatingGroups,
      activeGroup:live.has(saved.activeGroup)?saved.activeGroup:filesGroup||live.values().next().value};
  }
  const api={normalizeGroups,mergeLegacyOutline,families,groups,labels,presets,walk,ids,first,clean,normalize,capture,rects,leaf};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.SF.layoutModel=api;
})(globalThis);
