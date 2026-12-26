// The WebView2 renderer shares one thread with CodeMirror's idle parser.
// Adapt only its idle cadence, never its parser, highlighting, synchronous
// initial parse, lookahead distance or aggregate parsing budget.
const fs=require('node:fs');
const crypto=require('node:crypto');
const expected='3ee82597686d97904b1c0df409661c2e6386e206b9122ac309622e225a0075ff';
function adapt(source) {
  const digest=crypto.createHash('sha256').update(source).digest('hex');
  if(digest!==expected)throw Error('Review @codemirror/language scheduling before updating its pinned version');
  function change(marker,total,budget) {
    const key='100 /* Work.'+marker+' */';
    if(source.split(key).length!==total+1)throw Error('Unexpected parser marker '+marker);
    source=source.replaceAll(key,budget+' /* Work.'+marker+' */');
  }
  // Spend at most 8 ms to catch up with a visible jump. Once the
  // viewport has tokens, leave the remaining frame time for the user.
  change('Slice',1,'Math.min(field.context.treeLen < vpTo ? 8 : 4, deadline && !deadline.didTimeout ? Math.max(1,deadline.timeRemaining()-1) : 8)');
  change('MinPause',2,0);
  return source;
}
module.exports={
  name:'editor-idle-scheduling',
  setup(build) {
    let applied=false;
    build.onLoad({filter:/[\\/]@codemirror[\\/]language[\\/]dist[\\/]index\.js$/},({path})=>{
      const contents=adapt(fs.readFileSync(path,'utf8'));
      applied=true;
      return {contents,loader:'js'};
    });
    build.onEnd(result=>{
      if(!applied&&!result.errors.length)throw Error('Missing CodeMirror idle parser in editor bundle');
    });
  }
};
