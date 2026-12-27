'use strict';
// The same deterministic vector and frequency bin are used by the Rust example.
// Kernel times exclude source generation, transport and drawing.
const { Worker,isMainThread,workerData,parentPort }=require('node:worker_threads');
const {performance}=require('node:perf_hooks');
const legacy=require('../../ui/js/wave-signal');
const assert=require('node:assert/strict');
const round=n=>Number(n.toFixed(3));
function direct(n){
  const t=performance.now(),input=new Float64Array(n);
  for(let i=0;i<n;i++)input[i]=(3<<11)+Math.round(16384*Math.sin(2*Math.PI*127*i/n));
  const prepared=performance.now();
  const {bins,peak}=legacy.fft(input,1e6,true);
  const end=performance.now();assert.equal(peak,127);assert(Math.abs(bins[peak]-16384)<.1);
  return {count:n,sourceMs:round(prepared-t),fftMs:round(end-prepared),peak,amplitude:round(bins[peak])};
}
if(isMainThread){
  const input=new Worker(__filename,{workerData:[4096,262144,1048576]});
  input.on('message',result=>console.log(JSON.stringify(result)));
  input.on('error',e=>{console.error(e);process.exitCode=1;});
}else{
  const transform=legacy.compile('(a + b) ^ a',[{name:'a',bits:8},{name:'b',bits:8}]);
  const lut=Array.from({length:256},(_,i)=>legacy.literal(String(i),8));
  function virtual(n){
    const start=performance.now();let sum=0,expect=0;
    for(let i=0;i<n;i++){
      const a=i&255,b=(i>>4)&255;
      const row=transform.get(name=>lut[name==='a'?a:b]);
      sum+=Number(legacy.number(row));expect+=((a+b)&255)^a;
    }
    const end=performance.now();assert.equal(sum,expect);
    return {rows:n,result:sum,ms:round(end-start)};
  }
  direct(1024);virtual(1024);
  parentPort.postMessage({node:process.version,fft:workerData.map(direct),virtual:virtual(65536)});
}
