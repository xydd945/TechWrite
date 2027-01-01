'use strict';
// Optimized previews must not share the installed app's process, data
// directory or output files. Keep packaging and desktop tests in sync.
const editions=[
  ['engpreview','Engineering','Engineering','engineering-preview'],
  ['rtlpreview','Rtl','RTL','rtl-preview'],
  ['fsdbpreview','Fsdb','Workbench','desktop-preview'],
  ['mdpreview','Markdown','Markdown','markdown-preview'],
  ['uxpreview','Interaction','Interaction','interaction-preview'],
  ['wavepreview','Wave','Wave','wave-preview']
];
module.exports=label=>{
  const match=editions.find(([prefix])=>label.startsWith(prefix));
  if(!match)return null;
  const [prefix,kind,name,guide]=match;
  // A local revision gets new output filenames, but shares the original
  // installer identity, settings and upgrade path.
  const revision=prefix==='wavepreview'?(process.env.DW_WAVE_PREVIEW_REVISION||''):
    prefix==='engpreview'?(process.env.DW_ENGINEERING_PREVIEW_REVISION||''):
    prefix==='rtlpreview'?(process.env.DW_RTL_PREVIEW_REVISION||''):'';
  if(revision&&!/^r[1-9][0-9]{0,5}$/.test(revision))throw Error('Expected a preview revision such as r2');
  const suffix=revision?'-'+revision:'';
  return {
    prefix,suffix,identity:kind+'Preview',binary:'digwriter-'+kind.toLowerCase()+'-preview',
    guide:'docs/engineering/'+guide+'.md',
    directory:version=>'DigWriter-'+version+'-'+name+'-Preview'+suffix
  };
};
