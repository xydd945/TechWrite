// Loaded for project source files only. Export plain StreamParser specs so
// the Markdown and code views always use the same CodeMirror runtime.
import {vhdl} from '@codemirror/legacy-modes/mode/vhdl';
import {tcl} from '@codemirror/legacy-modes/mode/tcl';
import {json} from '@codemirror/legacy-modes/mode/javascript';
import {c,cpp,java,csharp,kotlin,objectiveC} from '@codemirror/legacy-modes/mode/clike';
import {shell} from '@codemirror/legacy-modes/mode/shell';
import {powerShell} from '@codemirror/legacy-modes/mode/powershell';
import {go} from '@codemirror/legacy-modes/mode/go';
import {rust} from '@codemirror/legacy-modes/mode/rust';
import {python} from '@codemirror/legacy-modes/mode/python';
import {ruby} from '@codemirror/legacy-modes/mode/ruby';
import {r} from '@codemirror/legacy-modes/mode/r';
import {xml} from '@codemirror/legacy-modes/mode/xml';
import {sCSS,less} from '@codemirror/legacy-modes/mode/css';
import {standardSQL} from '@codemirror/legacy-modes/mode/sql';
import {toml} from '@codemirror/legacy-modes/mode/toml';
import {properties} from '@codemirror/legacy-modes/mode/properties';
import {yaml} from '@codemirror/legacy-modes/mode/yaml';
import {lua} from '@codemirror/legacy-modes/mode/lua';

const batch = {
  name:'batch',
  token(s) {
    if (s.eatSpace()) return null;
    if (s.match(/^(?:rem\b|::)/i)) { s.skipToEnd(); return 'comment'; }
    if (s.match(/^:[\w.-]+/)) return 'labelName';
    if (s.match(/^"[^"]*"?/)) return 'string';
    if (s.match(/^%[^%\s]+%|^%~?\d|^%%\w|^![^!\s]+!/)) return 'variableName';
    if (s.match(/^(?:set|setlocal|endlocal|call|echo|off|if|not|else|exist|goto|for|in|do|errorlevel|exit|pause|cd|pushd|popd|type|shift|start)\b/i)) return 'keyword';
    if (s.match(/^\d+\b/)) return 'number';
    if (s.match(/^[|&<>]+/)) return 'operator';
    if (!s.match(/^[\w.-]+/)) s.next();
    return null;
  }
};
const filelist = {
  name:'filelist',
  token(s) {
    if (s.eatSpace()) return null;
    if (s.match(/^(?:#|\/\/)/)) { s.skipToEnd(); return 'comment'; }
    if (s.match(/^(?:\+\w+\+|-\w+)/)) return 'keyword';
    if (s.match(/^"[^"]*"?/)) return 'string';
    s.match(/^\S+/);
    return null;
  }
};
function table(separator) {
  return {
    name:separator===','?'csv':'tsv',
    startState:()=>({quoted:false}),
    token(s,state) {
      if (!state.quoted) {
        if (s.eat(separator)) return 'separator';
        if (!s.eat('"')) {
          while (!s.eol() && s.peek()!==separator) s.next();
          return /^[-+]?\d+(\.\d*)?([eE][-+]?\d+)?$/.test(s.current())?'number':null;
        }
        state.quoted=true;
      }
      while (!s.eol()) {
        if (s.next()==='"' && !s.eat('"')) {state.quoted=false;break;}
      }
      return 'string';
    }
  };
}
const makefile={
  name:'makefile',languageData:{commentTokens:{line:'#'}},
  token(s){
    if(s.sol()&&s.match(/^\t/))return 'meta';
    if(s.sol()&&s.match(/^[^#:=\t ]+(?=\s*:(?!=))/))return 'def';
    if(s.sol()&&s.match(/^\s*(?:include|-include|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|export|override|unexport)\b/))return 'keyword';
    if(s.match(/^#.*/))return 'comment';
    if(s.match(/^\$(?:\([^)]+\)|\{[^}]+\}|.)/))return 'variableName';
    if(s.match(/^(?:[:?+]?=|::?)/))return 'operator';
    if(s.match(/^[^#:=?$+]+/))return null;
    s.next();return null;
  }
};
window.DigWriterCodeModes=Object.freeze({
  makefile,
  vhdl,tcl,json,c,cpp,java,csharp,kotlin,objectivec:objectiveC,
  bash:shell,powershell:powerShell,go,rust,python,ruby,r,xml,
  scss:sCSS,less,sql:standardSQL,toml,ini:properties,yaml,lua,
  batch,filelist,csv:table(','),tsv:table('\t')
});
