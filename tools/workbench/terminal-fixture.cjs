#!/usr/bin/env node
// Child of the real local ConPTY integration test. No filesystem or network access.
'use strict';
const readline = require('node:readline').createInterface({input:process.stdin,terminal:false});
console.log('ATLAS-PTY-READY');
readline.on('line',line=>{
  if (/^P[0-9]+$/.test(line)) {
    console.log('OK-' + line);
  } else if(line==='BURST') {
    for(let k=0;k<30000;k+=500) {
      let data='';
      for(let i=k;i<k+500;i++)data+='\x1b[36m'+String(i).padStart(5,'0')+'\x1b[0m • ADC lane 3 │ data 0x1fff_03A9 • payload 64 B • 数据有效\r\n';
      process.stdout.write(data);
    }
    console.log('ATLAS-PTY-END');
  } else if(line==='STOP') {
    console.log('ATLAS-PTY-FIN');
    readline.close();
    process.stdin.unref();
  }
});
