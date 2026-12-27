#!/usr/bin/env node
// Deterministic disk captures. No global temp files or real designs.
// Generate sequentially. Only link this run's own file into a private workspace.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const GiB=1024**3,base=fs.realpathSync(path.resolve(__dirname,'../..'));
const dir=path.join(base,'.tmp-workbench','wave-fixtures-v1');
const configs={history:9951720,medium:64*1024**2,board1g:GiB,board10g:10*GiB};
function guard(remaining=0){
  const stat=fs.statfsSync(base),free=stat.bsize*stat.bavail;
  if(free<28*GiB+remaining)throw Error('Storage guard: less than 28 GiB free after remaining writes');
}
function directory(){
  guard();
  for(const item of [path.dirname(dir),dir]){
    if(!fs.existsSync(item))fs.mkdirSync(item);
    if(fs.lstatSync(item).isSymbolicLink()||fs.realpathSync(item)!==item)throw Error('Unsafe fixture location');
  }
  const tag=path.join(dir,'.owner'),name='DigWriter generated test waves v1';
  if(!fs.existsSync(tag)&&!fs.readdirSync(dir).length)fs.writeFileSync(tag,name,{flag:'wx'});
  if(fs.readFileSync(tag,'utf8')!==name)throw Error('Not a benchmark fixture directory');
}
function fixtures(id){
  if(!Object.hasOwn(configs,id))throw Error('Expected '+Object.keys(configs).join(', '));
  directory();
  return [path.join(dir,id+'.vcd'),path.join(dir,id+'.json')];
}
function* history(){
  const parts=['$timescale 1ns $end\n$scope module capture $end\n'];
  for(let j=0;j<256;j++)parts.push('$var wire 1 s'+j+' '+(j?'lane'+j:'adc_clk')+' $end\n');
  yield parts.join('')+'$upscope $end\n$enddefinitions $end\n';
  for(let offset=0;offset<350000;offset+=8192){
    const lines=[];
    for(let i=offset;i<Math.min(350000,offset+8192);i++){
      const a=1+i%85,v=(i/85|0)%2;
      lines.push('#'+i+'\n'+(i%2)+'s0\n'+v+'s'+a+'\n'+v+'s'+(a+85)+'\n'+v+'s'+(a+170)+'\n');
    }
    yield lines.join('');
  }
}
function* board(total,stats){
  const binary=(value,n)=>value.toString(2).padStart(n,'0');
  const defs=['$timescale 1ps $end\n$scope module capture $end\n',
    '$var wire 1 c clk $end\n$var wire 1 v tvalid $end\n$var wire 1 r tready $end\n$var wire 16 d tdata [15:0] $end\n',
    '$var wire 1 x unknown $end\n$var wire 1 p pulse $end\n'];
  for(let i=0;i<248;i++)defs.push('$var wire 1 q'+i+' lane'+i+' $end\n');
  defs.push('$var wire 512 w payload [511:0] $end\n$var wire 1 c clock_alias $end\n$upscope $end\n$enddefinitions $end\n');
  const header=defs.join('');
  yield header;
  // 512-bit stream at every half-cycle plus periodic four-state changes,
  // low activity controls, real idle/ready gaps and simultaneous updates.
  const pattern=Array.from({length:1024},(_,i)=>{
    let s='',value=i+1;
    for(let j=0;j<16;j++){value=(Math.imul(value,1664525)+1013904223)>>>0;s+=binary(value,32);}
    return 'b'+s+' w\n';
  });
  let size=header.length,i=0,events=0,parts=[];
  while(size+780<total){
    const level=i%2,index=(i>>1)%248;
    let text='#'+i+'\n'+level+'c\n'+pattern[i%1024];
    events+=2;
    if(!level){
      text+=(+(i%10!==0))+'v\n'+(+(i%14!==0))+'r\nb'+binary((i>>>1)&65535,16)+' d\n'+((i/496|0)%2)+'q'+index+'\n';events+=4;
    }
    if(!(i%1024)){
      text+=((i%2048)?'z':'x')+'x\n0p\n';events+=2;
    }else if(i%1024===4){text+='1p\n0p\n';events+=2;}
    parts.push(text);size+=text.length;i++;
    if(parts.length===4096){yield parts.join('');parts=[];}
  }
  if(parts.length)yield parts.join('');
  stats.timestamps=i;stats.updates=events;
  // A comment, not an invented timestamp. Every fixture has an exact byte count.
  const suffix='$comment '+'.'.repeat(total-size-15)+' $end\n';
  yield suffix;
}
function make(id){
  const [file,meta]=fixtures(id),total=configs[id];
  if(fs.existsSync(meta)){
    const info=JSON.parse(fs.readFileSync(meta,'utf8'));
    if(!fs.lstatSync(file).isFile()||info.bytes!==total||info.bytes!==fs.statSync(file).size)throw Error('Refusing to reuse unverified fixture');
    return info;
  }
  guard(total);
  const stats={format:'digwriter.bench-wave/1',id,bytes:total,signals:256,visible:80,timestamps:350000,updates:1400000};
  const hash=crypto.createHash('sha256'),fd=fs.openSync(file,'wx');
  let bytes=0,checkpoint=0;
  try{
    for(const chunk of id==='history'?history():board(total,stats)){
      if(bytes>=checkpoint){guard(total-bytes);checkpoint=bytes+128*1024**2;}
      const buffer=Buffer.from(chunk,'ascii');hash.update(buffer);
      let offset=0;
      while(offset<buffer.length)offset+=fs.writeSync(fd,buffer,offset,buffer.length-offset);
      bytes+=buffer.length;
    }
    if(bytes!==total)throw Error('Fixture length mismatch '+bytes+' vs '+total);
    fs.fsyncSync(fd);
  }catch(err){fs.closeSync(fd);fs.unlinkSync(file);throw err;}
  fs.closeSync(fd);
  stats.sha256=hash.digest('hex');
  fs.writeFileSync(meta,JSON.stringify(stats,null,2)+'\n',{flag:'wx'});return stats;
}
function clean(id){
  const [file,meta]=fixtures(id);
  if(!fs.existsSync(meta))return;
  const manifest=JSON.parse(fs.readFileSync(meta,'utf8')),stat=fs.lstatSync(file);
  if(manifest.format!=='digwriter.bench-wave/1'||manifest.id!==id||!stat.isFile()||
    stat.nlink!==1||stat.size!==manifest.bytes||!fs.lstatSync(meta).isFile())throw Error('Unexpected or in-use fixture');
  fs.unlinkSync(file);fs.unlinkSync(meta);
}
if(require.main===module){
  const [id,mode]=process.argv.slice(2);
  if(mode==='--clean')clean(id);
  else console.log(JSON.stringify(make(id)));
}
module.exports={fixtures,make,clean,guard,configs};
