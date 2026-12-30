// Project source editing. Only matches in the visible ranges become DOM
// nodes. Diagnostics live at document positions and scroll with line numbers.
import {StateEffect, StateField, RangeSet, Compartment, Prec, EditorState, countColumn} from '@codemirror/state';
import {EditorView, Decoration, ViewPlugin, gutter, GutterMarker, keymap, drawSelection, rectangularSelection, crosshairCursor, highlightWhitespace} from '@codemirror/view';
import {indentLess, indentMore, copyLineUp, copyLineDown, moveLineUp, moveLineDown, deleteLine, addCursorAbove, addCursorBelow, toggleComment} from '@codemirror/commands';
import {StreamLanguage, HighlightStyle, syntaxHighlighting, indentUnit, foldService, foldGutter, foldKeymap, toggleFold} from '@codemirror/language';
import {selectNextOccurrence} from '@codemirror/search';
import {autocompletion, startCompletion, snippet, nextSnippetField, prevSnippetField, acceptCompletion} from '@codemirror/autocomplete';
import {tags} from '@lezer/highlight';
import {javascript} from '@codemirror/lang-javascript';
import {css} from '@codemirror/lang-css';
import {php} from '@codemirror/lang-php';
import {verilog} from '@codemirror/legacy-modes/mode/verilog';

export const hdl=StreamLanguage.define(verilog);
const languages=new Map([['verilog',hdl],['systemverilog',hdl]]);
const createMode = new Map([
  ['javascript',()=>javascript()],
  ['typescript',()=>javascript({typescript:true})],
  ['jsx',()=>javascript({jsx:true})],
  ['tsx',()=>javascript({typescript:true,jsx:true})],
  ['css',()=>css()],
  ['php',()=>php()]
]);
export function languageFor(name) {
  if (languages.has(name)) return languages.get(name);
  const make=createMode.get(name), mode=window.DigWriterCodeModes?.[name];
  if (!make && (!mode || typeof mode.token!=='function')) return [];
  const language=make ? make() : StreamLanguage.define(mode);
  languages.set(name,language);
  return language;
}
const syntax=HighlightStyle.define([
  {tag:[tags.meta,tags.processingInstruction,tags.macroName],color:'var(--syntax-meta, var(--term-blue))'},
  {tag:tags.comment,color:'var(--syntax-comment, var(--ink-faint))',fontStyle:'italic'},
  {tag:[tags.keyword,tags.tagName],color:'var(--syntax-keyword, var(--term-purple))',fontWeight:'600'},
  {tag:[tags.number,tags.bool,tags.atom],color:'var(--syntax-number, var(--term-ochre))'},
  {tag:[tags.string,tags.regexp,tags.character],color:'var(--syntax-string, var(--term-green))'},
  {tag:[tags.typeName,tags.className,tags.attributeName,tags.standard(tags.variableName)],
    color:'var(--syntax-type, var(--accent-link))'},
  {tag:[tags.function(tags.variableName),tags.function(tags.propertyName)],color:'var(--syntax-function, var(--ink))'},
  {tag:[tags.special(tags.variableName),tags.invalid],color:'var(--syntax-error, var(--term-red))'},
  {tag:[tags.separator,tags.labelName],color:'var(--syntax-meta, var(--term-blue))'}
]);

const wordMatch=Decoration.mark({class:'code-word-match'});
const isIdentifier=c=>/[A-Za-z0-9_$]/.test(c);
function occurrences(view) {
  const {doc,selection}=view.state;
  const {from,to}=selection.main;
  // A select-all must not flatten an entire file just to reject a multi-line selection.
  if (from===to || !view.contentDOM.contains(view.root.activeElement) || to>doc.lineAt(from).to) return Decoration.none;
  const word=doc.sliceString(from,to);
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(word)) return Decoration.none;
  const marks=[];
  for (const region of view.visibleRanges) {
    const start=Math.max(0,region.from-1);
    const text=doc.sliceString(start,Math.min(doc.length,region.to+1));
    for (let i=region.from-start;(i=text.indexOf(word,i))!==-1;i+=word.length) {
      if (i+word.length+start>region.to) break;
      if (!isIdentifier(text.charAt(i-1)) && !isIdentifier(text.charAt(i+word.length))) {
        marks.push(wordMatch.range(start+i,start+i+word.length));
      }
    }
  }
  return Decoration.set(marks);
}
const matchingWords=ViewPlugin.fromClass(class {
  constructor(view) { this.marks=occurrences(view); }
  update(u) {
    if (u.viewportChanged || u.selectionSet || u.docChanged || u.focusChanged)
      this.marks=occurrences(u.view);
  }
},{decorations:plugin=>plugin.marks});

class Issue extends GutterMarker {
  constructor(severity,title) {
    super();
    this.severity=severity;
    this.title=title;
  }
  eq(other) { return this.severity===other.severity && this.title===other.title; }
  toDOM() {
    const marker=document.createElement('span');
    marker.className='code-issue '+(this.severity==='error'?'is-error':'is-warn');
    marker.title=this.title;
    return marker;
  }
}
const diagnostics=StateEffect.define();
export const issues=StateField.define({
  create:()=>RangeSet.empty,
  update(previous,tr) {
    for (const effect of tr.effects) if (effect.is(diagnostics)) return effect.value;
    return tr.docChanged ? RangeSet.empty : previous;
  }
});
export function setDiagnostics(view, list) {
  const {doc}=view.state;
  const byLine=new Map();
  for (const item of list) {
    if (!Number.isInteger(item.line) || item.line<1 || item.line>doc.lines) continue;
    let line=byLine.get(item.line);
    if (!line) byLine.set(item.line,line={severity:item.severity,messages:[]});
    if (item.severity==='error') line.severity='error';
    line.messages.push(item.message || item.code || '');
  }
  if (!byLine.size && !view.state.field(issues).size) return;
  const ranges=[];
  for (const [line,{severity,messages}] of byLine) {
    const marker=new Issue(severity,'第 '+line+' 行\n'+messages.join('\n'));
    ranges.push(marker.range(doc.line(line).from));
  }
  view.dispatch({effects:diagnostics.of(RangeSet.of(ranges,true))});
}
export const inputPolicy=new Compartment();
export const codeActions={
  copyLineUp,copyLineDown,moveLineUp,moveLineDown,deleteLine,addCursorAbove,addCursorBelow,
  toggleComment,selectNextOccurrence,toggleFold,startCompletion
};
const defaults={
  addCursorAbove:'Mod-Alt-ArrowUp',addCursorBelow:'Mod-Alt-ArrowDown',
  copyLineUp:'Alt-Shift-ArrowUp',copyLineDown:'Alt-Shift-ArrowDown',
  moveLineUp:'Alt-ArrowUp',moveLineDown:'Alt-ArrowDown',deleteLine:'Mod-Shift-k',
  selectNextOccurrence:'Mod-d',toggleComment:'Mod-/',toggleFold:'Mod-Shift-['
};
function indentationFold(state,start,end){
  const {doc,tabSize}=state;
  const line=doc.lineAt(start);
  if(!line.text.trim()||line.number===doc.lines)return null;
  const depth=countColumn(line.text,tabSize,line.text.search(/\S/));
  let to=end;
  for(let i=line.number+1;i<=doc.lines;i++){
    const next=doc.line(i),indent=next.text.search(/\S/);
    if(indent===-1)continue;
    if(countColumn(next.text,tabSize,indent)<=depth)break;
    to=next.to;
  }
  return to>end?{from:end,to}:null;
}
function tab(view) {
  if(acceptCompletion(view)||nextSnippetField(view))return true;
  const state=view.state;
  if(state.selection.ranges.some(r=>!r.empty))return indentMore(view);
  const unit=state.facet(indentUnit);
  const change=state.changeByRange(range=>{
    const row=state.doc.lineAt(range.head);
    const amount=unit.length-countColumn(row.text,state.tabSize,range.head-row.from)%unit.length;
    const insert=unit.slice(0,amount);
    return {changes:{from:range.head,insert},range:range.map(state.changes({from:range.head,insert}),1)};
  });
  view.dispatch(change,{scrollIntoView:true,userEvent:'input'});
  return true;
}
export function policy({tab:cols=4,unit='    ',visible=true,bindings={},make=false}={}){
  const keys=Object.entries(defaults).map(([id,d])=>({key:bindings[id]??d,run:codeActions[id]})).filter(b=>b.key);
  return [
    EditorState.tabSize.of(cols),indentUnit.of(unit),visible?highlightWhitespace():[],
    // A recipe already in progress must keep its literal tab even when the stream mode has no indent parser.
    make?EditorState.languageData.of(()=>[{commentTokens:{line:'#'}}]):[],
    Prec.highest(keymap.of([{key:'Tab',shift:v=>prevSnippetField(v)||indentLess(v),run:tab},...keys,...foldKeymap]))
  ];
}
export function insertSnippet(view,text,from=view.state.selection.main.from,to=view.state.selection.main.to){
  snippet(text)(view,{label:'片段'},from,to);
  view.focus();
}
async function completions(context){
  const word=context.matchBefore(/[\w$]+/);
  if(!context.explicit && (!word || word.text.length<2))return null;
  const options=await window.SF?.codeDesk?.complete(context.pos,word?.text||'',context.explicit);
  if(context.aborted||!options?.length)return null;
  return {from:word?.from??context.pos,options:options.map(opt=>opt.template?
    {...opt,apply:snippet(opt.template)}:opt),validFor:/[\w$]*/};
}
class Breakpoint extends GutterMarker {
  constructor(current,verified,point){
    super();this.current=current;this.verified=verified;this.point=point;
  }
  eq(other){return this.current===other.current&&this.verified===other.verified&&this.point===other.point;}
  toDOM(){
    const mark=document.createElement('span');
    mark.className='code-bp'+(this.current?' paused':'')+(this.verified?' verified':'');
    mark.textContent=this.current?'▸':this.verified?'●':'○';
    mark.title=this.current?'当前执行位置':this.verified?'调试器已确认断点':'待调试器确认';
    return mark;
  }
}
const updateBreakpoints=StateEffect.define();
export const points=StateField.define({
  create:()=>RangeSet.empty,
  update(prev,tr){
    for(const e of tr.effects)if(e.is(updateBreakpoints))return e.value;
    return tr.docChanged?prev.map(tr.changes):prev;
  }
});
export function setBreakpoints(view,lines,verified=[],paused=0){
  const doc=view.state.doc,markers=[];
  for(const line of new Set([...lines,paused])){
    if(!Number.isInteger(line)||line<1||line>doc.lines)continue;
    markers.push(new Breakpoint(line===paused,verified.includes(line),lines.includes(line)).range(doc.line(line).from));
  }
  if(markers.length||view.state.field(points).size)view.dispatch({effects:updateBreakpoints.of(RangeSet.of(markers,true))});
}
const debugGutter=gutter({
  class:'code-breaks',markers:view=>view.state.field(points),renderEmptyElements:true,
  domEventHandlers:{mousedown(view,line,event){
    if(event.button!==0||!window.SF?.languageTools)return false;
    const n=view.state.doc.lineAt(line.from).number;
    window.SF.languageTools.toggleBreakpoint(n).catch(e=>window.SF.toast(e.message));
    return true;
  }}
});
export const codeExtensions=[
  points,debugGutter,
  EditorState.allowMultipleSelections.of(true),drawSelection(),rectangularSelection({eventFilter:e=>e.altKey&&e.shiftKey&&e.button===0}),
  crosshairCursor({key:'Alt'}),foldGutter(),foldService.of(indentationFold),
  autocompletion({override:[completions],maxRenderedOptions:40,activateOnTypingDelay:160}),
  inputPolicy.of(policy()),
  EditorView.contentAttributes.of({'aria-label':'代码编辑器',spellcheck:'false',autocapitalize:'off'}),
  matchingWords,issues,
  gutter({class:'code-issues',markers:view=>view.state.field(issues)}),
  syntaxHighlighting(syntax)
];
