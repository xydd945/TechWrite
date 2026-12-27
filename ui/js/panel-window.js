/* Only the matching workbench may populate this window. */
(function(){
  'use strict';
  const label=new URL(location.href).searchParams.get('slot');
  if(!/^panel-[a-f0-9]{32}$/.test(label))return;
  window.dwPanelViewer=(frame,message,port)=>{
    if(frame.ownerDocument!==document||!frame.matches('iframe.wb-sandbox')||!message.viewer)return;
    frame.contentWindow.postMessage(message,'*',[port]);
  };
  if(window.opener&&!window.opener.closed){
    window.opener.SF?.screens?.ready(label,window);
  }
})();
