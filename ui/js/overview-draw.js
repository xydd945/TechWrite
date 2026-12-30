/* Paint one representative line per physical pixel when zoomed out. The
   viewport and marker layer are independent of the expensive text layer. */
(function(SF){
  'use strict';
  const K=SF.mapAnalysis.K;
  const kinds={
    error:['错误','#ee646e',3],warning:['警告','#ed9e4a',3],search:['查找匹配','#e8c542',2],
    added:['Git 新增','#49b97a',0],modified:['Git 修改','#4b9df5',0],removed:['Git 删除','#dc627a',0],
    edit:['编辑中','#679eea',0],bookmark:['书签','#31cbb7',1],fold:['已折叠','#8191a7',1],
    definition:['定义','#ce8efa',1],assignment:['赋值','#f18acd',1],read:['读取','#807ff5',1],reference:['引用','#9d78db',1]
  };
  function palette(node){
    const css=node.ownerDocument.defaultView.getComputedStyle(node);
    const pick=(key,alt)=>css.getPropertyValue('--'+key).trim()||alt;
    const syntax=(token,key,fallback)=>pick('syntax-'+token,pick(key,fallback));
    return {ink:pick('ink','#92a5bb'),keyword:syntax('keyword','term-purple','#af81dc'),type:syntax('type','accent-link','#60acd8'),
      string:syntax('string','term-green','#52bb8f'),number:syntax('number','term-ochre','#d6a059'),blue:syntax('meta','term-blue','#518ad4'),
      comment:syntax('comment','ink-faint','#718197'),accent:pick('accent','#42c6b1'),error:syntax('error','term-red','#ef6976')};
  }
  const colorByKind={
    [K.heading]:'accent',[K.code]:'string',[K.table]:'type',[K.image]:'keyword',[K.math]:'number',
    [K.diagram]:'accent',[K.unit]:'keyword',[K.block]:'type',[K.comment]:'comment',[K.variable]:'blue'
  };
  const keyword=/^(?:module|endmodule|input|output|inout|logic|wire|reg|assign|always(?:_ff|_comb|_latch)?|begin|end|case|endcase|default|posedge|negedge|function|task|class|struct|typedef|enum|int|if|else|for|while|void|return|def|const|let|var|localparam|parameter|generate|endgenerate|import|from|async|await|static|true|false)$/;
  function fallback(text,kind){
    const tokens=[];
    if(kind===K.comment)return [[0,text.length,'comment']];
    const pattern=/\/\/.*|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"|[0-9][\d'hbxz_]*|[\w$]+/gi;
    for(const m of text.matchAll(pattern)){
      const s=m[0],color=s.startsWith('/')?'comment':s[0]==='"'?'string':/^\d/.test(s)?'number':keyword.test(s)?'keyword':'';
      if(color)tokens.push([m.index,m.index+s.length,color]);
    }
    return tokens;
  }
  function surface(canvas,w,h,dpr){
    const cw=Math.max(1,Math.round(w*dpr)),ch=Math.max(1,Math.round(h*dpr));
    const resize=cw!==canvas.width||ch!==canvas.height;
    if(resize){canvas.width=cw;canvas.height=ch}
    const ctx=canvas.getContext('2d');
    if(ctx){ctx.setTransform(dpr,0,0,dpr,0,0);ctx.imageSmoothingEnabled=false}
    return {ctx,resize};
  }
  function paint(rail,range){
    const {canvas,width:w,height:h,dpr,source,style}=rail;
    const {ctx,resize}=surface(canvas,w,h,dpr);
    if(!ctx)return;
    const n=source.count(),total=rail.span();
    // Characters need a glyph cell even on a high-density, long document.
    // Sample fewer rows here instead of silently drawing blocks in that mode.
    const rows=Math.min(n,style==='chars'?Math.ceil(total/3.5):Math.ceil(total*dpr));
    const step=total/Math.max(1,rows);
    let a=0,b=rows;
    if(!resize&&range&&range.to>range.from&&rail.painted===n){
      a=Math.max(0,Math.floor(range.from*rows/n)-1);
      b=Math.min(rows,Math.ceil(range.to*rows/n)+1);
      ctx.clearRect(0,a*step,w,(b-a)*step);
    }else ctx.clearRect(0,0,w,h);
    rail.painted=n;
    if(!rows)return;
    const colors=palette(rail.node);
    const unit=Math.max(.65,Math.min(1.9,(w-5)/57)),font=Math.max(2,Math.min(3.6,unit*1.65));
    ctx.font=font+'px monospace';ctx.textBaseline='top';
    const height=Math.max(1/dpr,step*.69);
    const structure=source.structure?.()||[];
    let sym=structure.length?SF.documentIndex.upper(structure,Math.floor(a*n/rows),s=>s.line):0;
    for(let pixel=a;pixel<b;pixel++){
      const start=Math.floor(pixel*n/rows),end=Math.floor((pixel+1)*n/rows);
      let i=start;
      while(sym<structure.length&&structure[sym].line<start)sym++;
      if(sym<structure.length&&structure[sym].line<end)i=structure[sym].line;
      else if(end-start>1)i=source.sample?.(start,end)??start;
      const y=pixel*step,metric=source.metric(i);
      if(!metric||!metric.length||metric.kind===K.blank)continue;
      const k=metric.kind,emphasis=k===K.unit||k===K.heading||k===K.block;
      const special=source.color?.(i);
      const x=3+Math.min(metric.indent*unit,w*.61),len=Math.max(1,Math.min((metric.length-metric.indent)*unit,w-x-2));
      const base=special||colors[colorByKind[k]]||colors.ink;
      const markdown=source.markdown;
      ctx.globalAlpha=emphasis||special?1:step<=1?.56:.72;
      if(style==='structure'){
        const significant=emphasis||special||markdown&&k!==K.plain&&k!==K.comment;
        const indent=markdown?(k===K.heading?0:5):Math.min(w*.45,metric.indent*1.5);
        const dx=4+indent;
        ctx.globalAlpha=significant ? .96 : .25;
        ctx.fillStyle=base;
        if(significant)ctx.fillRect(1,y,2,Math.max(height,step*.92));
        const blockWidth=significant?Math.max(w*.47,len):Math.min(w*.62,len);
        ctx.fillRect(dx,y,Math.max(1,Math.min(w-2-dx,blockWidth)),significant?step*.91:height);
        continue;
      }
      if(markdown&&style==='blocks'){
        ctx.fillStyle=base;
        const dx=3;
        if(k===K.table||k===K.image||k===K.diagram||k===K.math){
          const width=Math.max(len,w*.58);
          ctx.fillRect(dx,y,width,height);
          ctx.globalAlpha=.55;ctx.fillStyle=colors.ink;
          const ticks=k===K.table?4:k===K.image?2:3;
          for(let x=1;x<ticks;x++)ctx.clearRect(dx+width*x/ticks,y,1,height);
        }else{
          ctx.fillRect(dx,y,emphasis?Math.max(len,w*.54):len,emphasis?Math.max(height,step*.9):height);
        }
        continue;
      }
      const text=source.text(i,Math.max(140,Math.ceil(w/unit)));
      const tokens=special||markdown?[]:source.tokens?.(i,text.length)||[];
      const spans=special||markdown?[]:tokens.length?tokens:fallback(text,k);
      let index=0;
      for(const m of text.matchAll(/\S+/g)){
        const last=m.index+m[0].length;
        let start=m.index;
        while(start<last){
          const left=3+start*unit;
          if(left>=w)break;
          while(index<spans.length&&spans[index][1]<=start)index++;
          const t=spans[index],inside=t&&t[0]<=start;
          const stop=Math.max(start+1,Math.min(last,t?t[inside?1:0]:last));
          ctx.fillStyle=inside&&colors[t[2]]?colors[t[2]]:base;
          if(style==='chars'){
            ctx.fillText(text.slice(start,stop),left,y,(stop-start)*unit);
          }else{
            ctx.fillRect(left,y,Math.max(1/dpr,(stop-start)*unit-.26),height);
          }
          start=stop;
        }
      }
    }
    ctx.globalAlpha=1;
  }
  function markers(rail){
    const {ruler,width,height:h,dpr,source}=rail;
    const {ctx}=surface(ruler,rail.rulerWidth,h,dpr);
    if(!ctx)return;
    const combined=source.markers?.()||[],n=Math.max(1,source.count()),span=rail.span();
    const distinct=new Map(),track=Math.max(2,rail.rulerWidth/4);
    ctx.clearRect(0,0,rail.rulerWidth,h);
    for(const mark of combined){
      const data=kinds[mark.kind];
      if(!data||mark.line<0||mark.line>=n)continue;
      const lane=data[2],y=Math.max(0,Math.min(span-2,Math.round(mark.line*span/n)));
      let key=y*4+lane,known=distinct.get(key),top=y;
      if(known&&known.mark.kind!==mark.kind){
        // Separate nearby semantic roles in the same lane, preserving the
        // real source position for click-through. Never spread a dense
        // single-color run across neighboring lines.
        for(const delta of [2,-2,1,-1,3,-3]){
          const next=y+delta;
          if(next>=0&&next<span&&!distinct.has(next*4+lane)){
            top=next;key=next*4+lane;known=null;break;
          }
        }
      }
      if(known){
        known.count++;
        if(known.mark.kind==='error'||mark.kind!=='error'&&mark.kind!=='definition')continue;
      }
      distinct.set(key,{mark,y:top,lane,count:known?.count||1});
    }
    rail.hits=Array.from(distinct.values()).sort((a,b)=>a.y-b.y);
    for(const {mark,y,lane} of rail.hits){
      ctx.fillStyle=kinds[mark.kind][1];
      const height=Math.min(h-y,Math.max(3,((mark.end??mark.line)-mark.line+1)*span/n));
      ctx.fillRect(lane*track,y,track,height);
    }
    rail.node.dataset.markers=String(rail.hits.length);
  }
  SF.overviewDraw={paint,markers,kinds,palette};
})(window.SF);
