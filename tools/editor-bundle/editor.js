// Source editing stays local. No URL loader, language server, telemetry or network extension.
import {EditorState, EditorSelection, StateEffect, StateField} from '@codemirror/state';
import {EditorView, Decoration, lineNumbers, highlightActiveLine, highlightActiveLineGutter, keymap} from '@codemirror/view';
import {defaultKeymap, history, historyKeymap, undo, redo, undoDepth, redoDepth} from '@codemirror/commands';
import {HighlightStyle, syntaxHighlighting, bracketMatching, syntaxTree, foldedRanges} from '@codemirror/language';
import {tags,tagHighlighter,highlightTree} from '@lezer/highlight';
import {markdown, markdownLanguage} from '@codemirror/lang-markdown';
import {hdl,codeExtensions,languageFor,setDiagnostics,policy,inputPolicy,insertSnippet,codeActions,setBreakpoints,issues,points} from './code-view.js';
import {mountPatch} from './patch-view.js';
const colors = HighlightStyle.define([
  {tag:tags.heading, color:'var(--accent)', fontWeight:'650'},
  {tag:tags.strong, fontWeight:'700'},
  {tag:tags.emphasis, fontStyle:'italic'},
  {tag:[tags.link,tags.url,tags.labelName], color:'var(--syntax-type, var(--accent-link))', textDecoration:'underline'},
  {tag:[tags.meta,tags.processingInstruction,tags.comment], color:'var(--syntax-comment, var(--ink-faint))'},
  {tag:[tags.keyword,tags.tagName],color:'var(--syntax-keyword, var(--term-purple))'},
  {tag:[tags.number,tags.bool,tags.atom],color:'var(--syntax-number, var(--term-ochre))'},
  {tag:[tags.string,tags.quote],color:'var(--syntax-string, var(--term-green))'},
  {tag:[tags.monospace,tags.attributeName],color:'var(--syntax-type, var(--accent-link))'}
]);
// A find input owns keyboard focus. Keep its active match visible even
// when the browser stops painting the inactive native selection.
const setMatch=StateEffect.define();
const matchMark=Decoration.mark({class:'dw-search-match'});
const activeMatch=StateField.define({
  create:()=>Decoration.none,
  update(previous,tr) {
    for (const change of tr.effects) if (change.is(setMatch)) return change.value;
    return tr.selection || tr.docChanged ? Decoration.none : previous;
  },
  provide:field=>EditorView.decorations.from(field)
});
// Search navigation changes the active selection. The original editing
// ranges stay visible until explicitly released or the document changes.
const setScope=StateEffect.define();
const scopeMark=Decoration.mark({class:'dw-search-scope'});
const searchScope=StateField.define({
  create:()=>Decoration.none,
  update(previous,tr) {
    for (const change of tr.effects) if (change.is(setScope)) return change.value;
    return tr.docChanged ? Decoration.none : previous;
  },
  provide:field=>EditorView.decorations.from(field)
});
const common = [
  searchScope,activeMatch,
  lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), bracketMatching(),
  history(), keymap.of([...historyKeymap,...defaultKeymap])
];
const mdExtensions=[
  EditorState.tabSize.of(2),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({'aria-label':'Markdown 源码',spellcheck:'false', autocapitalize:'off'}),
  markdown({base:markdownLanguage,codeLanguages:info=>/^(?:v|sv|verilog|systemverilog)\b/i.test(info)?hdl:null}),
  syntaxHighlighting(colors)
];

// Read the parser's existing tree without forcing parsing past its budget.
const mapColors=tagHighlighter([
  {tag:[tags.meta,tags.processingInstruction,tags.separator,tags.labelName],class:'blue'},
  {tag:[tags.comment,tags.lineComment,tags.blockComment],class:'comment'},
  {tag:[tags.keyword,tags.tagName,tags.heading],class:'keyword'},
  {tag:[tags.number,tags.bool,tags.atom],class:'number'},
  {tag:[tags.string,tags.regexp,tags.character,tags.quote],class:'string'},
  {tag:[tags.typeName,tags.className,tags.attributeName,tags.monospace],class:'type'},
  {tag:[tags.special(tags.variableName),tags.invalid],class:'error'}
]);
function mount(parent, input, select, {code=false}={}) {
  const signal=(type,detail)=>parent.dispatchEvent(new CustomEvent(type,{detail}));
  let language='';
  let muted = 0;
  let value = '';
  let owner,binding=0;
  // Histories follow the tab object. Closing a tab releases its state without a path cache.
  const states = new WeakMap();
  const extensions = [common,EditorView.updateListener.of(update=>{
    if(update.docChanged){
      let from=update.startState.doc.length,end=0;
      update.changes.iterChangedRanges((a,b)=>{from=Math.min(from,a);end=Math.max(end,b)});
      const before=update.startState.doc;
      signal('dw:edit',{from:before.lineAt(from).number-1,to:before.lineAt(end).number,
        delta:update.state.doc.lines-before.lines,changes:update.changes});
    }
    if(foldedRanges(update.startState)!==foldedRanges(update.state)||
      (code&&(update.startState.field(issues)!==update.state.field(issues)||update.startState.field(points)!==update.state.field(points))))
      signal('dw:markers');
    if(muted&&update.selectionSet)signal('dw:cursor');
    if (muted) return;
    if (update.docChanged) {
      // Compute just the changed spans. CM offsets, the bridge and JS strings all use UTF-16.
      let end=0, first=value.length, pieces=[];
      update.changes.iterChanges((a,b,_c,_d,text)=>{
        first=Math.min(first,a);
        pieces.push(value.slice(end,a),text.toString());
        end=b;
      });
      pieces.push(value.slice(end));
      value=pieces.join('');
      input(first);
    }
    if (update.selectionSet) select();
  })];
  const make = doc=>EditorState.create({
    doc,extensions:[extensions,code ? [codeExtensions,languageFor(language)] : mdExtensions]
  });
  const view = new EditorView({parent,state:make('')});
  function silent(fn) {
    muted++;
    try { fn(); } finally { muted--; }
  }
  function bind(tab, text, nextLang='') {
    text = String(text ?? '').replace(/\r\n?/g, '\n');
    if (owner === tab && language===nextLang && value === text) {
      view.requestMeasure();
      return;
    }
    binding++;
    clearMatch();
    setSearchScope(null);
    if (owner && owner !== tab) states.set(owner,{value,language,state:view.state});
    const cached = tab && states.get(tab);
    if (tab) states.delete(tab);
    language=nextLang;
    const next = cached && cached.language===language && cached.value===text ? cached.state : make(text);
    owner = tab;
    value = text;
    silent(()=>view.setState(next));
    signal('dw:bound');
    if (code && cached) setDiagnostics(view,[]);
    view.requestMeasure();
  }
  const clamp = i=>Math.min(Math.max(0,Number(i)||0),value.length);
  function range(start,end,dir) {
    const to=clamp(end), from=Math.min(to,clamp(start));
    const selection=dir==='backward'?EditorSelection.single(to,from):EditorSelection.single(from,to);
    silent(()=>view.dispatch({selection}));
  }
  function replace(text, start, end, mode='preserve') {
    const old=view.state.selection.main;
    const from=clamp(start ?? old.from), to=clamp(end ?? old.to);
    if (from>to) throw new DOMException('Invalid range','IndexSizeError');
    const insert=String(text).replace(/\r\n?/g, '\n');
    const last=from+insert.length;
    const change=view.state.changes({from,to,insert});
    let anchor=from, head=last;
    if (mode==='start') head=from;
    else if (mode==='end') anchor=last;
    else if (mode==='preserve') {
      anchor=old.from<=from?old.from:old.from>to?old.from+last-to:from;
      head=old.to<=from?old.to:old.to>to?old.to+last-to:last;
    }
    silent(()=>view.dispatch({changes:change,selection:{anchor,head},userEvent:'input.replace'}));
    value=value.slice(0,from)+insert+value.slice(to);
  }
  function reveal(from,to=from) {
    const selection=EditorSelection.range(clamp(from),clamp(to));
    view.dispatch({selection,effects:EditorView.scrollIntoView(selection,{y:'center'})});
  }
  function showMatch(from,to) {
    const selection=EditorSelection.range(clamp(from),clamp(to));
    const marks=selection.empty ? Decoration.none :
      Decoration.set([matchMark.range(selection.from,selection.to)]);
    view.dispatch({selection,effects:[setMatch.of(marks),EditorView.scrollIntoView(selection,{y:'center'})]});
  }
  function clearMatch() {
    if (view.state.field(activeMatch).size)
      view.dispatch({effects:setMatch.of(Decoration.none)});
  }
  function setSearchScope(ranges) {
    const marks=ranges?.filter(([from,to])=>from<to&&to<=view.state.doc.length)
      .map(([from,to])=>scopeMark.range(from,to));
    if (!marks?.length && !view.state.field(searchScope).size)return;
    view.dispatch({effects:setScope.of(marks?.length?Decoration.set(marks,true):Decoration.none)});
  }
  function searchAnchor(){
    const {from,head,empty}=view.state.selection.main;
    const pos=empty?head:from;
    const rect=view.scrollDOM.getBoundingClientRect();
    const cursor=view.coordsAtPos(pos);
    if(cursor&&cursor.bottom>rect.top&&cursor.top<rect.bottom&&cursor.right>=rect.left&&cursor.left<rect.right)return pos;
    const midY=rect.top+rect.height/2;
    return view.posAtCoords({x:rect.left+Math.max(1,rect.width*.33),y:midY},false)??
      view.lineBlockAtHeight(view.scrollDOM.scrollTop+rect.height/2).from;
  }
  function atLine(index) {
    if (index<0 || index>=view.state.doc.lines) return;
    const line=view.state.doc.line(index+1);
    view.focus();
    reveal(line.from,line.to);
  }
  function offsetAtTop() {
    const top=view.scrollDOM.scrollTop;
    const block=view.lineBlockAtHeight(top);
    return {pos:block.from,ratio:(top-block.top)/Math.max(1,block.height)};
  }
  function scrollToOffset(pos,ratio=0) {
    const line=view.lineBlockAt(clamp(pos));
    view.scrollDOM.scrollTop=line.top+Math.max(0,Math.min(1,ratio))*line.height;
  }
  return {
    rehome(){
      const doc=view.dom.ownerDocument;
      if(view.root!==doc)view.setRoot(doc);
      view.requestMeasure();
    },
    release(tab) {
      const cached=states.get(tab);
      if (owner===tab || (cached && (undoDepth(cached.state)||redoDepth(cached.state)))) return false;
      states.delete(tab);
      return true;
    },
    bind, range, replace, reveal, showMatch, clearMatch, setSearchScope, searchAnchor, atLine, offsetAtTop, scrollToOffset, focus:()=>view.focus(),
    configure(style){if(code)view.dispatch({effects:inputPolicy.reconfigure(policy(style))});},
    action(id){if(!code||!Object.hasOwn(codeActions,id))return false;view.focus();return codeActions[id](view);},
    snippet(text){if(code)insertSnippet(view,text);},
    get textDocument(){return view.state.doc;},
    mapTokens(index,maxChars){
      const state=view.state;
      if(index<0||index>=state.doc.lines)return [];
      const line=state.doc.line(index+1),tree=syntaxTree(state),result=[];
      if(line.from>=tree.length)return result;
      highlightTree(tree,mapColors,(a,b,cls)=>result.push([a-line.from,b-line.from,cls.split(' ')[0]]),
        line.from,Math.min(line.to,line.from+maxChars));
      return result;
    },
    mapMarkers(){
      const {state}=view,doc=state.doc,out=[];
      const line=pos=>doc.lineAt(pos).number-1;
      foldedRanges(state).between(0,doc.length,(a,b)=>{out.push({kind:'fold',line:line(a),end:line(b),message:'折叠区域'})});
      if(code){
        state.field(issues).between(0,doc.length,(a,_,i)=>{
          out.push({kind:i.severity==='error'?'error':'warning',line:line(a),message:i.title})});
        state.field(points).between(0,doc.length,(a,_,p)=>{
          out.push({kind:'bookmark',line:line(a),message:p.current?'当前执行位置':'断点'})});
      }
      return out;
    },
    get ranges(){return view.state.selection.ranges;},
    get tabSize(){return view.state.tabSize;},
    breaks(lines,verified,paused){if(code)setBreakpoints(view,lines,verified,paused);},
    diagnostics(list){ if (code) setDiagnostics(view,list); },
    coordsAtPos:pos=>view.coordsAtPos(clamp(pos)),
    posAtCoords:(x,y)=>view.posAtCoords({x,y}),
    goto(line,col=1) {
      if (!Number.isInteger(line) || line<1 || line>view.state.doc.lines) return false;
      const row=view.state.doc.line(line);
      view.focus();
      reveal(Math.min(row.to,row.from+Math.max(0,col-1)));
      return true;
    },
    lineOf:pos=>view.state.doc.lineAt(clamp(pos)).number-1,
    mapWindow(){
      const top=view.scrollDOM.scrollTop,doc=view.state.doc;
      function row(y){
        if(y>=view.contentHeight)return doc.lines;
        const block=view.lineBlockAtHeight(Math.max(0,y));
        return doc.lineAt(block.from).number-1+Math.max(0,Math.min(1,(y-block.top)/Math.max(1,block.height)));
      }
      return [row(top),row(top+view.scrollDOM.clientHeight)];
    },
    topLine(){
      const top=offsetAtTop();
      return view.state.doc.lineAt(top.pos).number - 1 + top.ratio;
    },
    scrollToLine(line){
      const i=Math.max(0,Math.min(Math.floor(line),view.state.doc.lines-1));
      scrollToOffset(view.state.doc.line(i+1).from,line-i);
    },
    undo:()=>undo(view), redo:()=>redo(view), scroll:view.scrollDOM,
    get selection(){return view.state.selection.main;},
    get binding(){return binding;},
    get lines(){return view.state.doc.lines;},
    get value(){return value;},
    set value(text){
      if (value===text) return;
      const next=String(text??'').replace(/\r\n?/g,'\n');
      let a=0,b=value.length,d=next.length;
      while(a<b && a<d && value.charCodeAt(a)===next.charCodeAt(a)) a++;
      while(a<b && a<d && value.charCodeAt(b-1)===next.charCodeAt(d-1)){b--;d--;}
      replace(next.slice(a,d),a,b,'preserve');
    },
    reset(text){
      binding++;
      value=String(text??'').replace(/\r\n?/g,'\n');
      silent(()=>view.setState(make(value)));signal('dw:bound');
    },
    destroy(){view.destroy();owner=null;value='';}
  };
}
window.DigWriterSource = {mount,mountPatch};
