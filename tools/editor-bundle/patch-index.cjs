// Parse unified diff coordinates directly from Git. Keep each source line,
// including trailing whitespace, for lossless selection in the read-only view.
'use strict';
module.exports=async function indexPatch(text,yieldIfNeeded) {
  const rows=text.split('\n'),hunks=[];
  const before=new Uint32Array(rows.length),after=new Uint32Array(rows.length);
  const kind=new Uint8Array(rows.length);
  let prior=0,next=0,deletions=0,additions=0,oldLeft=0,newLeft=0;
  for(let i=0;i<rows.length;i++){
    if (i && !(i%4096) && yieldIfNeeded && !await yieldIfNeeded())return null;
    const line=rows[i];
    if (line.startsWith('diff --git ')) {
      oldLeft=newLeft=0;
      kind[i]=4;
    } else if (line.startsWith('@@ ')) {
      const block=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if(!block){oldLeft=newLeft=0;continue;}
      prior=Number(block[1]);oldLeft=Number(block[2]??1);
      next=Number(block[3]);newLeft=Number(block[4]??1);
      hunks.push(i+1);
      kind[i]=3;
    } else if(oldLeft || newLeft) {
      if (line[0]==='-' && oldLeft) {
        before[i]=prior++;oldLeft--;deletions++;kind[i]=2;
      } else if (line[0]==='+' && newLeft) {
        after[i]=next++;newLeft--;additions++;kind[i]=1;
      } else if(line[0]===' ' && oldLeft && newLeft) {
        before[i]=prior++;after[i]=next++;oldLeft--;newLeft--;
      }
    } else if (line.startsWith('--- ') || line.startsWith('+++ '))kind[i]=4;
  }
  return {rows,hunks,before,after,kind,additions,deletions};
};
