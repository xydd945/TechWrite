'use strict';
// Optimized previews must not share the installed app's process, data
// directory or output files. Keep packaging and desktop tests in sync.
const editions=[
  ['fsdbpreview','Fsdb','Workbench','desktop-preview'],
  ['mdpreview','Markdown','Markdown','markdown-preview'],
  ['uxpreview','Interaction','Interaction','interaction-preview'],
  ['wavepreview','Wave','Wave','wave-preview']
];
module.exports=label=>{
  const match=editions.find(([prefix])=>label.startsWith(prefix));
  if(!match)return null;
  const [prefix,kind,name,guide]=match;
  return {
    prefix,identity:kind+'Preview',binary:'digwriter-'+kind.toLowerCase()+'-preview',
    guide:'docs/engineering/'+guide+'.md',
    directory:version=>'DigWriter-'+version+'-'+name+'-Preview'
  };
};
