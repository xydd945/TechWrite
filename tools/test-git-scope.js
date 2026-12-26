#!/usr/bin/env node
// Deterministic panel races. All Git replies are synthetic; no real repository.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const read=file=>fs.readFileSync(path.join(__dirname,'../ui/',file),'utf8');
async function run(){
  const dom=new JSDOM(read('index.html'),{url:'http://tauri.localhost/',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,$=id=>w.document.getElementById(id);
  let root='demo',folder='board',hold,release,fail=false;
  const names=Array.from({length:20000},(_,i)=>({path:'other/file-'+i+'.sv',untracked:true}));
  const here={path:'board/adc[0].sv'};
  const calls=[];
  const api={available:true,
    async gitRepoInfo(){return {root,workspace:folder,branch:'lab',head:'8ac5',isRepo:true};},
    async gitStatus(){
      if(fail)throw Error('status canceled');
      if(hold){const cb=hold;hold=null;cb();return new Promise(r=>release=r);}
      return panel.target().includeParent ? [here,...names] : [here];
    },
    async gitLog(){return [];},
    async gitBranches(){calls.push('branches');return [];},
    async gitStashList(){calls.push('stash');return [];},
    async gitConflictState(){calls.push('conflicts');return null;},
    async gitFetch(){calls.push('fetch');},
    async gitCleanCheck(){calls.push('clean');return true;}
  };
  w.SF={api};
  w.eval(read('js/git.js'));
  const panel=w.SF.git;
  const show=()=>panel.refresh({force:true});
  const tick=()=>new Promise(r=>w.requestAnimationFrame(r));
  try {
    await tick();await show();
    assert.equal($('git-change-count').textContent,'1');
    assert.deepEqual(calls,[]);
    assert.equal(panel.target().includeParent,false);
    assert.ok($('git-pull').disabled&&$('git-stash').disabled);
    $('git-scope-toggle').click();await tick();
    assert.equal($('git-change-count').textContent,'20001');
    assert.ok($('git-changes').querySelectorAll('.git-check-file').length<50);
    assert.equal($('git-changes').querySelectorAll('.git-check-file:checked').length,1);
    assert.equal($('git-select-all').indeterminate,true);
    assert.ok(!$('git-push').disabled);
    assert.equal(calls.length,3);
    $('git-message').value='draft for demo';
    let reached;
    const started=new Promise(r=>reached=r);
    hold=reached;const old=show();await started;
    root='second';panel.onWorkspaceChanged();
    assert.equal($('git-message').value,'');
    assert.equal($('git-changes').children.length,0);
    await show();release([{path:'stale.sv'}]);await old;
    assert.equal(panel.target().root,'second');
    assert.ok(!panel.target().includeParent);
    assert.equal($('git-changes').querySelector('.git-check-file').dataset.path,here.path);
    assert.ok(!$('git-changes').textContent.includes('stale'));
    root='demo';panel.onWorkspaceChanged();await show();
    assert.equal($('git-message').value,'draft for demo');
    assert.equal(panel.target().includeParent,false);
    fail=true;await show();
    assert.equal($('git-changes').children.length,0);
    fail=false;folder='';panel.onWorkspaceChanged();await show();
    assert.equal($('git-scope').hidden,true);
    assert.equal($('git-pull').disabled,false);
    console.log('PASS scoped Git reads, explicit full view, virtual selection, delayed reply, message ownership and error clearing');
  } finally {w.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
