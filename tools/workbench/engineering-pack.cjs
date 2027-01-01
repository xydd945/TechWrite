/* Build a text-only catalog from *local* Git mirrors. No checkout, hooks,
 * post-install steps, network fetches or executables from these repositories.
 * Run from TechWrite. Each mirror is named owner-repo.git below argv[2]. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const sources=[
  ['mattpocock/skills','558baad362af1352fb24c7998d758ba15ed8d581','skills/engineering',[
    ['tdd','测试驱动开发','从外部行为出发，验证一条路径后再做下一步。',['tests.md','mocking.md']],
    ['diagnosing-bugs','故障定位','按复现、假设和反证组织诊断，留下回归用例。'],
    ['code-review','代码评审','核对行为变化，按风险和证据排列问题。'],
    ['domain-modeling','领域建模','统一术语，说明约束和设计决策。',['ADR-FORMAT.md','GLOSSARY-FORMAT.md']]
  ]],
  ['affaan-m/ECC','e9d7b7fea1f123b175ae11730b3ddb9af27930d9','skills',[
    ['verification-loop','交付验证','检查构建、测试和变更范围，区分通过、失败和未测。'],
    ['coding-standards','编码规范','检查可读性、边界、错误处理和依赖。'],
    ['unified-memory','记忆整理','审阅可复用的工程经验。保存项目记忆需要单独确认。']
  ]],
  ['multica-ai/andrej-karpathy-skills','2c606141936f1eeef17fa3043a72095b4765b9c2','skills',[
    ['karpathy-guidelines','最小改动与验收','明确假设，控制改动范围，用可验证结果验收。']
  ]],
  ['DietrichGebert/ponytail','c01848810e995f356b91dfcf5d1d24fa8c5dda67','skills',[
    ['ponytail','精简实现','先找现成实现或配置，减少重复代码。'],
    ['ponytail-review','简化评审','挑出可以删除或直接复用的逻辑。']
  ]]
];
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
if(!process.argv[2])throw Error('Expected a local mirror directory');
const mirrors=fs.realpathSync(process.argv[2]),dest=path.resolve(__dirname,'../../ui/assets/engineering');
fs.mkdirSync(dest,{recursive:true});
const catalog=[];
for(const [repo,rev,prefix,skills] of sources){
  const name=repo.replace('/','-'),dir=path.join(mirrors,name+'.git');
  function read(file){
    const args=['-C',dir,'--no-lazy-fetch','cat-file','blob',rev+':'+file];
    const bytes=cp.execFileSync('git',args,{env:{...process.env,GIT_TERMINAL_PROMPT:'0'},maxBuffer:256*1024});
    const value=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n/g,'\n');
    if(value.includes('\0'))throw Error(file);
    return value.trimEnd()+'\n';
  }
  if(name==='multica-ai-andrej-karpathy-skills'){
    if(!/## License\s+MIT\b/.test(read('README.md')))throw Error('Recheck Karpathy skills license');
  }else{
    const license=read('LICENSE');
    if(!license.startsWith('MIT License')||!license.includes('Permission is hereby granted'))throw Error('License changed for '+repo);
    fs.writeFileSync(path.join(dest,name+'.LICENSE.txt'),license);
  }
  for(const [id,title,description,refs=[]] of skills){
    const root=prefix+'/'+id+'/',source=root+'SKILL.md';
    const doc=read(source);
    if(!doc.includes('name: '+id+'\n')||!doc.startsWith('---\n'))throw Error('Unexpected skill metadata');
    const links=refs.map(file=>({file,body:read(root+file)}));
    const text=JSON.stringify({doc,links},null,2)+'\n';
    fs.writeFileSync(path.join(dest,id+'.json'),text);
    catalog.push({id,title,description,repo,rev,source,license:'MIT',bytes:Buffer.byteLength(text),sha256:hash(text)});
  }
}
fs.writeFileSync(path.join(dest,'index.json'),JSON.stringify(catalog,null,2)+'\n');
console.log('Catalog built from '+sources.length+' sources, '+catalog.length+' skills.');
