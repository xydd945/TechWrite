// Project source editing. Only matches in the visible ranges become DOM
// nodes. Diagnostics live at document positions and scroll with line numbers.
import {StateEffect, StateField, RangeSet} from '@codemirror/state';
import {EditorView, Decoration, ViewPlugin, gutter, GutterMarker, keymap} from '@codemirror/view';
import {indentLess, indentMore} from '@codemirror/commands';
import {StreamLanguage, HighlightStyle, syntaxHighlighting} from '@codemirror/language';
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
  {tag:[tags.meta,tags.processingInstruction,tags.macroName],color:'var(--term-blue)'},
  {tag:tags.comment,color:'var(--ink-faint)',fontStyle:'italic'},
  {tag:[tags.keyword,tags.tagName],color:'var(--term-purple)',fontWeight:'600'},
  {tag:[tags.number,tags.bool,tags.atom],color:'var(--term-ochre)'},
  {tag:[tags.string,tags.regexp,tags.character],color:'var(--term-green)'},
  {tag:[tags.typeName,tags.className,tags.attributeName,tags.standard(tags.variableName)],
    color:'var(--accent-link)'},
  {tag:[tags.special(tags.variableName),tags.invalid],color:'var(--term-red)'},
  {tag:[tags.separator,tags.labelName],color:'var(--term-blue)'}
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
const issues=StateField.define({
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
export const codeExtensions=[
  EditorView.contentAttributes.of({'aria-label':'代码编辑器',spellcheck:'false',autocapitalize:'off'}),
  matchingWords,issues,
  gutter({class:'code-issues',markers:view=>view.state.field(issues)}),
  syntaxHighlighting(syntax),keymap.of([{
    key:'Tab',shift:indentLess,run(view) {
      const state=view.state;
      if (!state.selection.main.empty) return indentMore(view);
      view.dispatch(state.replaceSelection('  '),{scrollIntoView:true,userEvent:'input'});
      return true;
    }
  }])
];
