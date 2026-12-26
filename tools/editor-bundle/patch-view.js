// The same virtual text surface as source mode, without an editable model,
// language parser or undo history. Only visible lines need decorations.
import {EditorState,Text} from '@codemirror/state';
import {EditorView,Decoration,GutterMarker,gutter,keymap,ViewPlugin} from '@codemirror/view';
import {defaultKeymap} from '@codemirror/commands';
import indexPatch from './patch-index.cjs';

const marks=['','add','del','hunk','file'].map(name=>
  name?Decoration.line({class:'dw-patch-'+name}):null);
class LinePair extends GutterMarker {
  constructor(before,after) {super();this.before=before;this.after=after;}
  eq(other) {return this.before===other.before && this.after===other.after;}
  toDOM(){
    const pair=document.createElement('span');
    for (const n of [this.before,this.after]) {
      const col=document.createElement('span');
      col.textContent=n?String(n):'';
      pair.appendChild(col);
    }
    return pair;
  }
}

export async function mountPatch(parent,text,stale=()=>false,changed=()=>{}){
  let deadline=performance.now()+6;
  const data=await indexPatch(text,async()=>{
    if(stale())return false;
    if(performance.now()>=deadline){
      if(window.scheduler?.yield)await window.scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      deadline=performance.now()+6;
    }
    return !stale();
  });
  if(!data || stale())return null;
  const {before,after,hunks,kind,additions,deletions}=data;
  const doc=Text.of(data.rows);
  function lines(view){
    const set=[];
    let prior=0;
    for(const {from,to} of view.visibleRanges){
      const last=doc.lineAt(to).number;
      for(let n=Math.max(prior+1,doc.lineAt(from).number);n<=last;n++){
        const mark=marks[kind[n-1]];
        if(mark)set.push(mark.range(doc.line(n).from));
      }
      prior=last;
    }
    return Decoration.set(set);
  }
  parent.style.setProperty('--patch-lines',String(doc.lines));
  parent.replaceChildren();
  const view=new EditorView({
    parent,
    state:EditorState.create({doc,extensions:[
      EditorState.readOnly.of(true),
      EditorState.changeFilter.of(()=>false),
      EditorState.lineSeparator.of('\n'),
      EditorView.contentAttributes.of({'aria-label':'Git 差异','aria-readonly':'true',spellcheck:'false'}),
      keymap.of(defaultKeymap),
      gutter({class:'dw-patch-nums',renderEmptyElements:true,
        lineMarker(_view,block){
          const i=doc.lineAt(block.from).number-1;
          return new LinePair(before[i],after[i]);
        }
      }),
      ViewPlugin.fromClass(class {
        constructor(instance){this.decorations=lines(instance);}
        update(change){if(change.viewportChanged)this.decorations=lines(change.view);}
      },{decorations:plugin=>plugin.decorations})
    ]})
  });
  let current=0,scheduled=0;
  function locate(){
    scheduled=0;
    if(!hunks.length || stale())return;
    const top=view.scrollDOM.scrollTop;
    const line=doc.lineAt(view.lineBlockAtHeight(top+view.defaultLineHeight).from).number;
    let low=0,high=hunks.length;
    while(low<high){
      const middle=(low+high)>>>1;
      if(hunks[middle]<=line)low=middle+1;
      else high=middle;
    }
    const atEnd=top>0 && view.scrollDOM.scrollHeight-top-view.scrollDOM.clientHeight<=2;
    const visible=atEnd?hunks.length-1:Math.max(0,low-1);
    if(visible!==current){
      // A requested hunk near the end may fit without aligning to the top.
      const selected=view.state.selection.main.head;
      if(doc.line(hunks[current]).from===selected){
        const box=view.lineBlockAt(selected);
        if(box.top>=top && box.bottom<=top+view.scrollDOM.clientHeight)return;
      }
      current=visible;
      changed(current+1);
    }
  }
  function schedule(){if(!scheduled)scheduled=requestAnimationFrame(locate);}
  view.scrollDOM.addEventListener('scroll',schedule,{passive:true});
  function jump(number){
    if(!hunks.length || !Number.isSafeInteger(number) || number<1 || number>hunks.length)return current+1;
    current=number-1;
    const pos=doc.line(hunks[current]).from;
    view.dispatch({selection:{anchor:pos},effects:EditorView.scrollIntoView(pos,{y:'start',yMargin:8,x:'start'})});
    return number;
  }
  return {
    additions,deletions,count:hunks.length,lines:doc.lines,
    jump,
    step(delta) {return jump((current+delta+hunks.length)%hunks.length+1);},
    focus(){view.focus();},
    text(){return doc.toString();},
    destroy(){
      view.scrollDOM.removeEventListener('scroll',schedule);
      if(scheduled)cancelAnimationFrame(scheduled);
      view.destroy();
    }
  };
}
